import { Injectable, type OnModuleInit } from '@nestjs/common';
import { and, asc, desc, eq, inArray, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { coreTables, DbService, EntityRegistry, EventBus, NumberingService, PartiesService, PortRegistryService } from '@erp/core';
import { dec, DomainError, newId, notFound } from '@erp/kernel';
import { defineEvent } from '@erp/module-sdk';
import { InventoryPortToken } from '@erp/inventory/contracts';
import { SalesPortToken } from '@erp/sales/contracts';
import { waybill, waybillLine, waybillRecipient } from '../infrastructure/schema.js';
import { EcContext, formatAddress } from './ec-context.service.js';
import { EdocumentsService, SOURCE } from './edocuments.service.js';

export const WAYBILL_ENTITY = 'ec.waybill';

export const WaybillIssued = defineEvent({
  type: 'ec.waybill.issued', aggregateType: WAYBILL_ENTITY,
  schema: z.object({ waybillId: z.uuid(), number: z.string() }),
});
export const WaybillVoided = defineEvent({
  type: 'ec.waybill.voided', aggregateType: WAYBILL_ENTITY,
  schema: z.object({ waybillId: z.uuid(), number: z.string(), reason: z.string() }),
});

export interface WaybillInput {
  branchId: string;
  issueDate: string;
  startDate: string;
  endDate: string;
  departureAddress: string;
  carrier: { partyId?: string | null; idType: 'tax_id' | 'national_id' | 'passport' | 'foreign_id'; idNumber: string; name: string; plate: string };
  sourceKind?: 'manual' | 'delivery' | 'invoice';
  sourceId?: string | null;
  notes?: string | null;
  recipients: Array<{
    partyId?: string | null; idNumber: string; name: string; address: string; reason: string; route?: string | null; destEstablishment?: string | null;
    support?: { number: string; date: string; authorization?: string | null } | null;
    lines: Array<{ productId?: string | null; code?: string | null; auxCode?: string | null; description: string; qty: string }>;
  }>;
}

/**
 * Guía de remisión: the document that must travel with goods in transit (sales deliveries, transfers between
 * establishments, consignments). It belongs to the localization because it is an SRI document, not a business one;
 * it can be prefilled from a delivery or a direct invoice through the SalesPort.
 */
@Injectable()
export class WaybillsService implements OnModuleInit {
  constructor(
    private readonly db: DbService,
    private readonly ec: EcContext,
    private readonly edocs: EdocumentsService,
    private readonly numbering: NumberingService,
    private readonly parties: PartiesService,
    private readonly ports: PortRegistryService,
    private readonly events: EventBus,
    private readonly entities: EntityRegistry,
  ) {}

  onModuleInit(): void {
    this.entities.register({
      entity: WAYBILL_ENTITY, moduleCode: 'loc-ec', label: 'Guía de remisión', readPermission: 'ec.waybill.read', writePermission: 'ec.waybill.write',
      fields: [{ key: 'number', label: 'Número', type: 'text' }, { key: 'carrierName', label: 'Transportista', type: 'text' }, { key: 'plate', label: 'Placa', type: 'text' }],
      load: async (id) => this.get(id).catch(() => null), title: (r) => `Guía de remisión ${String(r.number ?? 'borrador')}`, link: (id) => `/ec/waybills?id=${id}`,
    });
  }

  async list(q: { status?: string; search?: string }) {
    const conds: SQL[] = [eq(waybill.companyId, this.db.companyId)];
    if (q.status) conds.push(eq(waybill.status, q.status as 'draft'));
    const rows = await this.db.q.select().from(waybill).where(and(...conds)).orderBy(desc(waybill.id)).limit(300);
    const recipients = rows.length ? await this.db.q.select({ waybillId: waybillRecipient.waybillId, name: waybillRecipient.name }).from(waybillRecipient)
      .where(inArray(waybillRecipient.waybillId, rows.map((r) => r.id))) : [];
    const out = rows.map((r) => ({ ...r, recipients: recipients.filter((x) => x.waybillId === r.id).map((x) => x.name) }));
    const s = q.search?.toLowerCase();
    return s ? out.filter((r) => [r.number, r.carrierName, r.plate, ...r.recipients].some((v) => v?.toLowerCase().includes(s))) : out;
  }

  async get(id: string) {
    const [h] = await this.db.q.select().from(waybill).where(and(eq(waybill.id, id), eq(waybill.companyId, this.db.companyId)));
    if (!h) throw notFound('Guía de remisión', id);
    const recipients = await this.db.q.select().from(waybillRecipient).where(eq(waybillRecipient.waybillId, id)).orderBy(asc(waybillRecipient.sortOrder));
    const lines = await this.db.q.select().from(waybillLine).where(eq(waybillLine.waybillId, id)).orderBy(asc(waybillLine.sortOrder));
    const [edoc] = await this.edocs.list({ sourceEntity: SOURCE.waybill, sourceId: id, limit: 1 });
    return { ...h, recipients: recipients.map((r) => ({ ...r, lines: lines.filter((l) => l.recipientId === r.id) })), edocument: edoc ?? null };
  }

  /** A ready-to-edit draft (not saved) for the goods of a delivery or a direct invoice. */
  async prefill(src: { deliveryId: string } | { invoiceId: string }): Promise<WaybillInput> {
    const sales = await this.ports.resolve(SalesPortToken);
    const sh = await sales.shipment(src);
    if (sh.status !== 'posted') throw new DomainError('NOT_POSTED', 'El documento de origen no está emitido', 'business_rule');
    const customer = await this.parties.get(sh.customerId);
    const products = await (await this.ports.resolve(InventoryPortToken)).getProducts(sh.lines.filter((l) => l.productId).map((l) => l.productId!));
    let branchId = sh.branchId;
    if (!branchId) {
      const [b] = await this.db.q.select({ id: coreTables.branch.id }).from(coreTables.branch).where(eq(coreTables.branch.companyId, this.db.companyId)).orderBy(asc(coreTables.branch.code)).limit(1);
      branchId = b!.id;
    }
    const [branch] = await this.db.q.select().from(coreTables.branch).where(eq(coreTables.branch.id, branchId));
    const today = await this.ec.today();
    let support: { number: string; date: string; authorization: string | null } | null = null;
    if (sh.invoice?.number) {
      const [inv] = await this.edocs.list({ sourceEntity: SOURCE.invoice, sourceId: sh.invoice.id, limit: 1 });
      support = { number: sh.invoice.number, date: sh.invoice.docDate, authorization: inv?.accessKey ?? null };
    }
    const addr = customer.addresses.find((a) => a.isDefault) ?? customer.addresses[0];
    return {
      branchId, issueDate: today, startDate: today, endDate: today, departureAddress: formatAddress(branch?.address as Record<string, unknown>) ?? '',
      carrier: { idType: sh.carrier.idNumber?.length === 13 ? 'tax_id' : 'national_id', idNumber: sh.carrier.idNumber ?? '', name: sh.carrier.name ?? '', plate: sh.carrier.plate ?? '' },
      sourceKind: sh.source, sourceId: sh.id,
      recipients: [{
        partyId: customer.id, idNumber: customer.idNumber, name: customer.legalName, address: sh.shipTo ?? addr?.line1 ?? '', reason: 'Venta', support,
        lines: sh.lines.map((l) => {
          const p = products.find((x) => x.id === l.productId);
          return { productId: l.productId, code: p?.code ?? null, auxCode: (p?.custom.sri_aux_code as string | undefined) ?? null, description: l.description ?? p?.name ?? 'Mercadería', qty: dec(l.qty).toString() };
        }),
      }],
    };
  }

  async save(id: string | null, input: WaybillInput) {
    if (!input.recipients.length) throw new DomainError('VALIDATION', 'Agregue al menos un destinatario', 'validation', { issues: [{ path: 'recipients', message: 'Requerido' }] });
    for (const [i, r] of input.recipients.entries()) {
      if (!r.lines.length) throw new DomainError('VALIDATION', `${r.name}: agregue la mercadería que se traslada`, 'validation', { issues: [{ path: `recipients.${i}.lines`, message: 'Sin mercadería' }] });
    }
    if (input.endDate < input.startDate) throw new DomainError('VALIDATION', 'La fecha de fin del traslado es anterior al inicio', 'validation', { issues: [{ path: 'endDate', message: 'Anterior al inicio' }] });
    const header = {
      branchId: input.branchId, issueDate: input.issueDate, startDate: input.startDate, endDate: input.endDate, departureAddress: input.departureAddress.trim(),
      carrierPartyId: input.carrier.partyId ?? null, carrierIdType: input.carrier.idType, carrierIdNumber: input.carrier.idNumber.trim(), carrierName: input.carrier.name.trim(),
      plate: input.carrier.plate.trim().toUpperCase(), sourceKind: input.sourceKind ?? 'manual', sourceId: input.sourceId ?? null, notes: input.notes ?? null,
    };
    const docId = id ?? newId();
    if (id) {
      const cur = await this.get(id);
      if (cur.status !== 'draft') throw new DomainError('NOT_DRAFT', 'Solo se editan guías en borrador', 'business_rule');
      await this.db.q.update(waybill).set({ ...header, updatedAt: new Date().toISOString(), updatedBy: this.db.ctx.userId }).where(eq(waybill.id, id));
      await this.db.q.delete(waybillLine).where(eq(waybillLine.waybillId, id));
      await this.db.q.delete(waybillRecipient).where(eq(waybillRecipient.waybillId, id));
    } else {
      await this.db.q.insert(waybill).values({ id: docId, companyId: this.db.companyId, ...header, createdBy: this.db.ctx.userId, updatedBy: this.db.ctx.userId });
    }
    for (const [i, r] of input.recipients.entries()) {
      const rid = newId();
      await this.db.q.insert(waybillRecipient).values({
        id: rid, companyId: this.db.companyId, waybillId: docId, sortOrder: i, partyId: r.partyId ?? null, idNumber: r.idNumber.trim(), name: r.name.trim(),
        address: r.address.trim(), reason: r.reason.trim(), route: r.route ?? null, destEstablishment: r.destEstablishment ?? null,
        supportNumber: r.support?.number ?? null, supportDate: r.support?.date ?? null, supportAuthorization: r.support?.authorization ?? null,
      });
      await this.db.q.insert(waybillLine).values(r.lines.map((l, j) => ({
        id: newId(), companyId: this.db.companyId, waybillId: docId, recipientId: rid, sortOrder: j, productId: l.productId ?? null, code: l.code ?? null,
        auxCode: l.auxCode ?? null, description: l.description.trim(), qty: l.qty,
      })));
    }
    return this.get(docId);
  }

  /** Numbers the guía with the branch's fiscal series and registers the electronic document (sent to the SRI after commit). */
  async issue(id: string) {
    const w = await this.get(id);
    if (w.status !== 'draft') throw new DomainError('NOT_DRAFT', 'La guía ya fue emitida', 'business_rule');
    await this.ensureSeries();
    const type = (await this.numbering.typeForEntity(WAYBILL_ENTITY))!;
    const { number } = await this.numbering.next(type.id, { branchId: w.branchId, date: w.issueDate });
    await this.db.q.update(waybill).set({ status: 'posted', number, postedAt: new Date().toISOString(), postedBy: this.db.ctx.userId }).where(eq(waybill.id, id));
    const [branch] = await this.db.q.select().from(coreTables.branch).where(eq(coreTables.branch.id, w.branchId));
    const first = w.recipients[0]!;
    await this.edocs.registerWaybill(id, {
      number, date: w.issueDate, branch: { address: formatAddress(branch?.address as Record<string, unknown>) }, departureAddress: w.departureAddress,
      carrier: { idType: w.carrierIdType, idNumber: w.carrierIdNumber, legalName: w.carrierName, email: null, address: null, plate: w.plate },
      startDate: w.startDate, endDate: w.endDate,
      recipients: w.recipients.map((r) => ({
        idNumber: r.idNumber, name: r.name, address: r.address, reason: r.reason, route: r.route, destinationEstablishment: r.destEstablishment,
        support: r.supportNumber && r.supportDate ? { number: r.supportNumber, date: r.supportDate, authorization: r.supportAuthorization } : null,
        lines: r.lines.map((l) => ({ code: l.code, auxCode: l.auxCode, description: l.description, qty: l.qty })),
      })),
      additionalInfo: w.notes ? { Observaciones: w.notes } : {},
      recipientName: w.recipients.length > 1 ? `${first.name} y ${w.recipients.length - 1} más` : first.name, recipientIdNumber: first.idNumber,
    });
    await this.events.publish(WaybillIssued, { aggregateId: id, payload: { waybillId: id, number } });
    return this.get(id);
  }

  async void(id: string, reason: string) {
    const w = await this.get(id);
    if (w.status !== 'posted') throw new DomainError('NOT_POSTED', 'Solo se anulan guías emitidas', 'business_rule');
    await this.edocs.markSourceVoided(SOURCE.waybill, id, reason);
    await this.db.q.update(waybill).set({ status: 'voided', voidedAt: new Date().toISOString(), voidedBy: this.db.ctx.userId, voidReason: reason }).where(eq(waybill.id, id));
    await this.events.publish(WaybillVoided, { aggregateId: id, payload: { waybillId: id, number: w.number!, reason } });
    return this.get(id);
  }

  private async ensureSeries() {
    if (await this.numbering.typeForEntity(WAYBILL_ENTITY)) return;
    const t = await this.numbering.createType({ entity: WAYBILL_ENTITY, code: 'EC-GR', name: 'Guía de remisión' });
    const branches = await this.db.q.select().from(coreTables.branch).where(eq(coreTables.branch.companyId, this.db.companyId));
    for (const b of branches.filter((x) => !x.deletedAt)) {
      await this.numbering.createSeries(t.id, { code: `${b.code}-001`, branchId: b.id, emissionPoint: '001', pattern: '{branch}-{point}-{seq:9}', isDefault: true, gapless: true });
    }
  }
}
