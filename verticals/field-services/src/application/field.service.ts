import { Injectable, type OnModuleInit } from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, isNull, lt, lte, ne, sql, type SQL } from 'drizzle-orm';
import { AccountingPortToken } from '@erp/accounting/contracts';
import { coreTables, DbService, EntityRegistry, EventBus, NumberingService, PartiesService, PortRegistryService, RolesService, TemplatesService } from '@erp/core';
import { InventoryPortToken } from '@erp/inventory/contracts';
import { dec, DomainError, newId, notFound, todayIn } from '@erp/kernel';
import { SalesPortToken } from '@erp/sales/contracts';
import { ContractBillingDue, FIELD_ENTITIES, WorkOrderCompleted } from '../contracts/index.js';
import { billingPeriodsDue, conflicts, occurrences } from '../domain/scheduling.js';
import { addMinutes, zonedToUtc } from '../domain/time.js';
import {
  type CheckState, type ChecklistItem, checklistTemplate, contract, contractArea, contractBilling, crew, crewMember, technician, workOrder, workOrderSupply, workOrderTechnician,
} from '../infrastructure/schema.js';

export interface ContractInput {
  customerId: string; siteName: string; siteAddress?: string | null; serviceProductId: string; description?: string | null; frequencyUnit: 'day' | 'week' | 'month'; frequencyEvery: number;
  visitMinutes?: number; preferredTime?: string; startDate: string; endDate?: string | null; amount: string; billingEveryMonths?: number; nextBillingDate?: string | null;
  defaultCrewId?: string | null; checklistTemplateId?: string | null; warehouseId?: string | null; areas?: Array<{ name: string; size?: string | null; unit?: string | null; notes?: string | null }>;
}
export interface CompleteInput {
  checklist?: Array<{ key: string; done: boolean; notes?: string | null }>; observations?: string | null; laborHours: string;
  supplies?: Array<{ productId: string; qty: string }>; signature: { name: string; idNumber?: string | null; image: string };
  extra?: { productId: string; amount: string; description?: string | null } | null;
}

/** Field services: technicians, crews, checklists, contracts, scheduling without overlaps, work orders, recurring billing. */
const CERTIFICATE_TEMPLATE = `<header class="head">
  <div><h1>{{company.legalName}}</h1><p>RUC {{company.taxId}}</p></div>
  <div class="doc"><h2>CERTIFICADO DE SERVICIO</h2><p class="num">{{record.number}}</p><p>{{date record.completedAt}}</p></div>
</header>
<p>Certificamos que realizamos el servicio descrito a continuación:</p>
<table class="info">
  <tr><th>Cliente</th><td>{{record.customerName}}</td></tr>
  {{#if record.siteAddress}}<tr><th>Lugar</th><td>{{record.siteAddress}}</td></tr>{{/if}}
  <tr><th>Servicio</th><td>{{record.description}}</td></tr>
  {{#if record.contractNumber}}<tr><th>Contrato</th><td>{{record.contractNumber}}</td></tr>{{/if}}
  <tr><th>Técnicos</th><td>{{record.technicianNames}}</td></tr>
  <tr><th>Inicio · fin</th><td>{{date record.startedAt}} · {{date record.completedAt}}</td></tr>
</table>
{{#if record.checklist.length}}<h3>Actividades realizadas</h3><ul class="checks">{{#each record.checklist}}<li>{{#if done}}✔{{else}}—{{/if}} {{label}}{{#if notes}} · {{notes}}{{/if}}</li>{{/each}}</ul>{{/if}}
{{#if record.supplies.length}}<h3>Productos aplicados</h3><table class="lines"><thead><tr><th>Producto</th><th class="r">Cantidad</th></tr></thead><tbody>
{{#each record.supplies}}<tr><td>{{productName}}{{#if lotCode}} · lote {{lotCode}}{{/if}}</td><td class="r">{{number qty}} {{uom}}</td></tr>{{/each}}</tbody></table>{{/if}}
{{#if record.observations}}<h3>Observaciones</h3><p>{{record.observations}}</p>{{/if}}
<div class="sign">{{#if record.signature}}<img src="{{record.signature}}" alt="Firma">{{/if}}<p>{{record.signedByName}}{{#if record.signedById}} · {{record.signedById}}{{/if}}</p><p class="muted">Recibido conforme por el cliente</p></div>`;
const CERTIFICATE_CSS = `body { font-family: Helvetica, Arial, sans-serif; font-size: 10pt; color: #1d2733; }
.head { display: flex; justify-content: space-between; border-bottom: 2px solid #0e5a6b; padding-bottom: 8px; margin-bottom: 12px; }
h1 { font-size: 13pt; margin: 0; } h2 { font-size: 12pt; margin: 0; color: #0e5a6b; } h3 { font-size: 10.5pt; margin: 14px 0 4px; color: #0e5a6b; }
.doc { text-align: right; } .num { font-weight: bold; margin: 2px 0; }
table.info { border-collapse: collapse; width: 100%; } .info th { text-align: left; width: 120px; padding: 4px 8px 4px 0; color: #4a5868; font-weight: 500; } .info td { padding: 4px 0; }
table.lines { width: 100%; border-collapse: collapse; } .lines th { background: #e6f0f2; text-align: left; padding: 5px; } .lines td { padding: 5px; border-bottom: 1px solid #dce2e8; } .r { text-align: right; }
.checks { list-style: none; padding: 0; margin: 0; } .checks li { padding: 2px 0; }
.sign { margin-top: 36px; width: 260px; text-align: center; } .sign img { max-height: 90px; max-width: 240px; } .sign p { margin: 2px 0; border-top: 1px solid #1d2733; padding-top: 4px; }
.sign p + p { border: 0; } .muted { color: #4a5868; font-size: 8.5pt; }`;

@Injectable()
export class FieldService implements OnModuleInit {
  constructor(
    private readonly db: DbService, private readonly ports: PortRegistryService, private readonly numbering: NumberingService, private readonly events: EventBus,
    private readonly parties: PartiesService, private readonly entities: EntityRegistry, private readonly roles: RolesService, private readonly templates: TemplatesService,
  ) {}

  onModuleInit(): void {
    this.entities.register({
      entity: FIELD_ENTITIES.workOrder, moduleCode: 'field-services', label: 'Orden de trabajo', readPermission: 'field_services.work_order.read', writePermission: 'field_services.work_order.execute',
      fields: [{ key: 'number', label: 'Número', type: 'text' }, { key: 'customerName', label: 'Cliente', type: 'text' }, { key: 'scheduledStart', label: 'Programada', type: 'text' }],
      load: async (id) => this.getWorkOrder(id).catch(() => null), title: (r) => `Orden de trabajo ${String(r.number ?? '')}`, link: (id) => `/field-services/work-orders?id=${id}`,
    });
    this.entities.register({
      entity: FIELD_ENTITIES.contract, moduleCode: 'field-services', label: 'Contrato de servicio', readPermission: 'field_services.contract.read', writePermission: 'field_services.contract.write',
      fields: [{ key: 'number', label: 'Número', type: 'text' }, { key: 'customerName', label: 'Cliente', type: 'text' }, { key: 'amount', label: 'Valor', type: 'money' }],
      load: async (id) => this.getContract(id).catch(() => null), title: (r) => `Contrato ${String(r.number ?? '')}`, link: (id) => `/field-services/contracts?id=${id}`,
    });
  }

  private async company() {
    return this.db.memo(`fs:company:${this.db.companyId}`, async () => {
      const [c] = await this.db.q.select({ tz: coreTables.company.timezone }).from(coreTables.company).where(eq(coreTables.company.id, this.db.companyId));
      return { tz: c?.tz ?? 'America/Guayaquil' };
    });
  }
  async today() { return todayIn((await this.company()).tz); }
  private async nextNumber(entity: string, date: string) {
    const t = await this.numbering.typeForEntity(entity);
    if (!t) throw new DomainError('NO_SERIES', 'Configure la numeración del documento', 'business_rule');
    return (await this.numbering.next(t.id, { date })).number;
  }

  // ---------- setup ----------
  async seed() {
    for (const [entity, code, name, pattern] of [[FIELD_ENTITIES.contract, 'FS-CTR', 'Contrato de servicio', 'CTR-{seq:5}'], [FIELD_ENTITIES.workOrder, 'FS-OT', 'Orden de trabajo', 'OT-{yyyy}-{seq:5}']] as const) {
      if (await this.numbering.typeForEntity(entity)) continue;
      const t = await this.numbering.createType({ entity, code, name });
      await this.numbering.createSeries(t.id, { code: 'GEN', pattern, isDefault: true, gapless: false });
    }
    const existing = (await this.roles.list()).map((r) => r.code);
    for (const [code, name, description, permissions] of [
      ['service_coordinator', 'Coordinador de servicios', 'Contratos, calendario, asignación y facturación recurrente', ['core.party.read', 'core.party.write', 'inventory.product.read', 'field_services.*']],
      ['field_technician', 'Técnico de campo', 'Ve sus órdenes y las completa desde la app', ['field_services.work_order.read', 'field_services.work_order.execute', 'inventory.product.read']],
    ] as const) {
      if (!existing.includes(code)) await this.roles.create({ code, name, description, permissions: [...permissions] }).catch(() => undefined);
    }
    await this.installAccounting();
  }

  async installAccounting() {
    let accounting;
    try { accounting = await this.ports.resolve(AccountingPortToken); } catch { return; }
    await accounting.ensureRole({ code: 'service_supplies_expense', name: 'Insumos de servicios prestados', description: 'Costo de los insumos consumidos en órdenes de trabajo.' }, 'cost_of_sales');
    await accounting.ensureRule({
      code: 'FS_SUPPLIES', eventType: 'inventory.movement.posted', name: 'Servicios: insumos consumidos', sortOrder: 77,
      description: 'Insumos usados en órdenes de trabajo: costo del servicio contra inventario.',
      definition: {
        condition: { and: [{ '==': [{ var: 'doc.reason' }, 'consumption'] }, { '==': [{ var: 'doc.detail' }, 'field_service'] }] },
        description: 'Insumos orden de trabajo {number}',
        lines: [{ side: 'debit', account: 'inventory', amount: 'item.amount', per: 'moves' }, { side: 'credit', account: 'service_supplies_expense', amount: 'item.amount', per: 'moves' }],
      },
    });
  }

  // ---------- technicians, crews, checklists ----------
  async listTechnicians() {
    const rows = await this.db.q.select({ t: technician, name: coreTables.party.legalName, idNumber: coreTables.party.idNumber, email: coreTables.party.email }).from(technician)
      .innerJoin(coreTables.party, eq(coreTables.party.id, technician.partyId)).where(eq(technician.companyId, this.db.companyId)).orderBy(asc(coreTables.party.legalName));
    return rows.map((r) => ({ ...r.t, name: r.name, idNumber: r.idNumber, email: r.email }));
  }

  async saveTechnician(id: string | null, input: { partyId?: string | null; party?: { idType: 'national_id' | 'passport' | 'foreign_id'; idNumber: string; legalName: string; email?: string | null } | null;
    code: string; userId?: string | null; hourlyCost: string; skills?: string[]; isActive?: boolean }) {
    const values = { code: input.code, userId: input.userId ?? null, hourlyCost: input.hourlyCost, skills: input.skills ?? [], isActive: input.isActive ?? true, updatedAt: new Date().toISOString() };
    if (id) {
      const rows = await this.db.q.update(technician).set({ ...values, version: sql`${technician.version} + 1` }).where(and(eq(technician.id, id), eq(technician.companyId, this.db.companyId))).returning();
      if (!rows.length) throw notFound('Técnico', id);
      return (await this.listTechnicians()).find((t) => t.id === id)!;
    }
    let partyId = input.partyId ?? null;
    if (!partyId) {
      if (!input.party) throw new DomainError('VALIDATION', 'Indique la persona', 'validation', { issues: [{ path: 'party', message: 'Obligatorio' }] });
      const [found] = await this.db.q.select({ id: coreTables.party.id }).from(coreTables.party)
        .where(and(eq(coreTables.party.companyId, this.db.companyId), eq(coreTables.party.idNumber, input.party.idNumber), isNull(coreTables.party.deletedAt)));
      partyId = found?.id ?? (await this.parties.create({ kind: 'person', ...input.party, roles: ['employee'] })).id;
    }
    const newIdv = newId();
    try {
      await this.db.q.insert(technician).values({ id: newIdv, companyId: this.db.companyId, partyId, ...values });
    } catch (e) {
      if (JSON.stringify(e).includes('23505')) throw new DomainError('DUPLICATE', 'Ya existe un técnico con ese código o esa persona', 'conflict');
      throw e;
    }
    return (await this.listTechnicians()).find((t) => t.id === newIdv)!;
  }

  async listCrews() {
    const crews = await this.db.q.select().from(crew).where(eq(crew.companyId, this.db.companyId)).orderBy(asc(crew.name));
    const members = await this.db.q.select().from(crewMember).where(eq(crewMember.companyId, this.db.companyId));
    return crews.map((c) => ({ ...c, technicianIds: members.filter((m) => m.crewId === c.id).map((m) => m.technicianId) }));
  }

  async saveCrew(id: string | null, input: { code: string; name: string; technicianIds: string[]; isActive?: boolean }) {
    const crewId = id ?? newId();
    if (id) await this.db.q.update(crew).set({ code: input.code, name: input.name, isActive: input.isActive ?? true }).where(and(eq(crew.id, id), eq(crew.companyId, this.db.companyId)));
    else await this.db.q.insert(crew).values({ id: crewId, companyId: this.db.companyId, code: input.code, name: input.name, isActive: input.isActive ?? true });
    await this.db.q.delete(crewMember).where(eq(crewMember.crewId, crewId));
    if (input.technicianIds.length) await this.db.q.insert(crewMember).values(input.technicianIds.map((t) => ({ companyId: this.db.companyId, crewId, technicianId: t })));
    return (await this.listCrews()).find((c) => c.id === crewId)!;
  }

  listChecklists() {
    return this.db.q.select().from(checklistTemplate).where(eq(checklistTemplate.companyId, this.db.companyId)).orderBy(asc(checklistTemplate.name));
  }

  async saveChecklist(id: string | null, input: { code: string; name: string; items: ChecklistItem[]; isActive?: boolean }) {
    const values = { code: input.code, name: input.name, items: input.items, isActive: input.isActive ?? true };
    if (id) {
      const rows = await this.db.q.update(checklistTemplate).set(values).where(and(eq(checklistTemplate.id, id), eq(checklistTemplate.companyId, this.db.companyId))).returning();
      if (!rows.length) throw notFound('Checklist', id);
      return rows[0]!;
    }
    const [row] = await this.db.q.insert(checklistTemplate).values({ id: newId(), companyId: this.db.companyId, ...values }).returning();
    return row!;
  }

  // ---------- contracts ----------
  async listContracts(q: { status?: string; customerId?: string }) {
    const conds: SQL[] = [eq(contract.companyId, this.db.companyId)];
    if (q.status) conds.push(eq(contract.status, q.status as 'active'));
    if (q.customerId) conds.push(eq(contract.customerId, q.customerId));
    const rows = await this.db.q.select({ c: contract, customerName: coreTables.party.legalName }).from(contract).innerJoin(coreTables.party, eq(coreTables.party.id, contract.customerId))
      .where(and(...conds)).orderBy(desc(contract.createdAt));
    return rows.map((r) => ({ ...r.c, customerName: r.customerName }));
  }

  async getContract(id: string) {
    const [r] = await this.db.q.select({ c: contract, customerName: coreTables.party.legalName }).from(contract).innerJoin(coreTables.party, eq(coreTables.party.id, contract.customerId))
      .where(and(eq(contract.id, id), eq(contract.companyId, this.db.companyId)));
    if (!r) throw notFound('Contrato', id);
    const areas = await this.db.q.select().from(contractArea).where(eq(contractArea.contractId, id));
    const billing = await this.db.q.select().from(contractBilling).where(eq(contractBilling.contractId, id)).orderBy(desc(contractBilling.periodStart));
    return { ...r.c, customerName: r.customerName, areas, billing };
  }

  async saveContract(id: string | null, input: ContractInput) {
    const p = await this.parties.get(input.customerId);
    if (!p.roles.includes('customer')) throw new DomainError('VALIDATION', 'El tercero no es cliente', 'validation', { issues: [{ path: 'customerId', message: 'No es cliente' }] });
    const [svc] = await (await this.ports.resolve(InventoryPortToken)).getProducts([input.serviceProductId]);
    if (!svc || svc.type !== 'service') throw new DomainError('VALIDATION', 'Elija un producto de tipo servicio para facturar el contrato', 'validation', { issues: [{ path: 'serviceProductId', message: 'Debe ser un servicio' }] });
    if (input.endDate && input.endDate < input.startDate) throw new DomainError('VALIDATION', 'La fecha de fin es anterior al inicio', 'validation');
    const values = {
      customerId: input.customerId, siteName: input.siteName, siteAddress: input.siteAddress ?? null, serviceProductId: input.serviceProductId, description: input.description ?? null,
      frequencyUnit: input.frequencyUnit, frequencyEvery: input.frequencyEvery, visitMinutes: input.visitMinutes ?? 60, preferredTime: input.preferredTime ?? '08:00', startDate: input.startDate,
      endDate: input.endDate ?? null, amount: input.amount, billingEveryMonths: input.billingEveryMonths ?? 1, nextBillingDate: input.nextBillingDate ?? input.startDate,
      defaultCrewId: input.defaultCrewId ?? null, checklistTemplateId: input.checklistTemplateId ?? null, warehouseId: input.warehouseId ?? null,
      updatedBy: this.db.ctx.userId, updatedAt: new Date().toISOString(),
    };
    const contractId = id ?? newId();
    if (id) {
      const cur = await this.getContract(id);
      if (cur.status === 'ended') throw new DomainError('CONTRACT_ENDED', 'El contrato terminó', 'business_rule');
      await this.db.q.update(contract).set({ ...values, version: sql`${contract.version} + 1` }).where(eq(contract.id, id));
      await this.db.q.delete(contractArea).where(eq(contractArea.contractId, id));
    } else {
      await this.db.q.insert(contract).values({ id: contractId, companyId: this.db.companyId, number: await this.nextNumber(FIELD_ENTITIES.contract, input.startDate), ...values, createdBy: this.db.ctx.userId });
    }
    if (input.areas?.length) {
      await this.db.q.insert(contractArea).values(input.areas.map((a) => ({ id: newId(), companyId: this.db.companyId, contractId, name: a.name, size: a.size ?? null, unit: a.unit ?? null, notes: a.notes ?? null })));
    }
    return this.getContract(contractId);
  }

  async setContractStatus(id: string, status: 'active' | 'suspended' | 'ended') {
    const c = await this.getContract(id);
    const allowed: Record<string, string[]> = { active: ['draft', 'suspended'], suspended: ['active'], ended: ['active', 'suspended', 'draft'] };
    if (!allowed[status]!.includes(c.status)) throw new DomainError('INVALID_TRANSITION', `No se puede pasar de ${c.status} a ${status}`, 'business_rule');
    await this.db.q.update(contract).set({ status, endDate: status === 'ended' ? c.endDate ?? (await this.today()) : c.endDate, updatedAt: new Date().toISOString() }).where(eq(contract.id, id));
    if (status === 'ended' || status === 'suspended') {
      // future visits that have not started are cancelled
      await this.db.q.update(workOrder).set({ status: 'cancelled', cancelReason: status === 'ended' ? 'Contrato terminado' : 'Contrato suspendido' })
        .where(and(eq(workOrder.contractId, id), eq(workOrder.status, 'scheduled'), gte(workOrder.scheduledStart, new Date().toISOString())));
    }
    return this.getContract(id);
  }

  /**
   * Creates the work orders of an active contract up to `until`, at the preferred time, assigned to the default crew. Visits
   * whose crew is busy at that time are created unassigned and reported (never double-booked).
   */
  async schedule(id: string, until: string) {
    const c = await this.getContract(id);
    if (c.status !== 'active') throw new DomainError('CONTRACT_NOT_ACTIVE', 'Active el contrato para programar visitas', 'business_rule');
    const from = c.scheduledUntil ? addDays(c.scheduledUntil, 1) : c.startDate;
    const dates = occurrences(c.startDate, { unit: c.frequencyUnit, every: c.frequencyEvery }, from, until, c.endDate);
    const crewMembers = c.defaultCrewId ? (await this.db.q.select().from(crewMember).where(eq(crewMember.crewId, c.defaultCrewId))).map((m) => m.technicianId) : [];
    const template = c.checklistTemplateId ? (await this.db.q.select().from(checklistTemplate).where(eq(checklistTemplate.id, c.checklistTemplateId)))[0] : undefined;
    const tz = (await this.company()).tz;
    const created: string[] = [];
    const unassigned: Array<{ date: string; conflicts: string[] }> = [];
    for (const date of dates) {
      const start = zonedToUtc(date, c.preferredTime, tz);
      const end = addMinutes(start, c.visitMinutes);
      const clash = crewMembers.length ? await this.conflictsFor(start, end, crewMembers) : [];
      const woId = newId();
      await this.db.q.insert(workOrder).values({
        id: woId, companyId: this.db.companyId, number: await this.nextNumber(FIELD_ENTITIES.workOrder, date), contractId: c.id, customerId: c.customerId,
        siteAddress: c.siteAddress ?? c.siteName, description: `${c.siteName}${c.description ? ` · ${c.description}` : ''}`, scheduledStart: start, scheduledEnd: end,
        checklist: (template?.items ?? []).map((i) => ({ ...i, done: false })), warehouseId: c.warehouseId, createdBy: this.db.ctx.userId, updatedBy: this.db.ctx.userId,
      });
      if (clash.length) unassigned.push({ date, conflicts: clash.map((x) => x.number) });
      else if (crewMembers.length) await this.db.q.insert(workOrderTechnician).values(crewMembers.map((t) => ({ companyId: this.db.companyId, workOrderId: woId, technicianId: t })));
      created.push(woId);
    }
    await this.db.q.update(contract).set({ scheduledUntil: until > (c.scheduledUntil ?? '') ? until : c.scheduledUntil }).where(eq(contract.id, c.id));
    return { created: created.length, unassigned };
  }

  /** Existing work orders of these technicians that overlap [start, end). */
  private async conflictsFor(start: string, end: string, technicianIds: string[], excludeId?: string) {
    const rows = await this.db.q.select({ id: workOrder.id, number: workOrder.number, technicianId: workOrderTechnician.technicianId, start: workOrder.scheduledStart, end: workOrder.scheduledEnd })
      .from(workOrderTechnician).innerJoin(workOrder, eq(workOrder.id, workOrderTechnician.workOrderId))
      .where(and(eq(workOrder.companyId, this.db.companyId), inArray(workOrderTechnician.technicianId, technicianIds), ne(workOrder.status, 'cancelled'),
        lt(workOrder.scheduledStart, end), sql`${workOrder.scheduledEnd} > ${start}`));
    const slots = rows.map((r) => ({ id: r.id, technicianId: r.technicianId, start: new Date(r.start).toISOString(), end: new Date(r.end).toISOString(), number: r.number }));
    return conflicts({ start, end, technicianIds, excludeId }, slots) as Array<(typeof slots)[number]>;
  }

  // ---------- work orders ----------
  async listWorkOrders(q: { from?: string; to?: string; technicianId?: string; status?: string; customerId?: string; contractId?: string }) {
    const conds: SQL[] = [eq(workOrder.companyId, this.db.companyId)];
    if (q.from) conds.push(gte(workOrder.scheduledStart, zonedToUtc(q.from, '00:00', (await this.company()).tz)));
    if (q.to) conds.push(lt(workOrder.scheduledStart, zonedToUtc(addDays(q.to, 1), '00:00', (await this.company()).tz)));
    if (q.status) conds.push(eq(workOrder.status, q.status as 'scheduled'));
    if (q.customerId) conds.push(eq(workOrder.customerId, q.customerId));
    if (q.contractId) conds.push(eq(workOrder.contractId, q.contractId));
    if (q.technicianId) conds.push(sql`exists (select 1 from field_services.work_order_technician x where x.work_order_id = ${workOrder.id} and x.technician_id = ${q.technicianId})`);
    const rows = await this.db.q.select({ w: workOrder, customerName: coreTables.party.legalName }).from(workOrder).innerJoin(coreTables.party, eq(coreTables.party.id, workOrder.customerId))
      .where(and(...conds)).orderBy(asc(workOrder.scheduledStart)).limit(1000);
    const techs = rows.length ? await this.db.q.select().from(workOrderTechnician).where(inArray(workOrderTechnician.workOrderId, rows.map((r) => r.w.id))) : [];
    return rows.map((r) => ({ ...r.w, signature: undefined, signed: Boolean(r.w.signature), customerName: r.customerName,
      technicianIds: techs.filter((t) => t.workOrderId === r.w.id).map((t) => t.technicianId) }));
  }

  async getWorkOrder(id: string) {
    const [r] = await this.db.q.select({ w: workOrder, customerName: coreTables.party.legalName }).from(workOrder).innerJoin(coreTables.party, eq(coreTables.party.id, workOrder.customerId))
      .where(and(eq(workOrder.id, id), eq(workOrder.companyId, this.db.companyId)));
    if (!r) throw notFound('Orden de trabajo', id);
    const techs = await this.db.q.select().from(workOrderTechnician).where(eq(workOrderTechnician.workOrderId, id));
    const supplies = await this.db.q.select().from(workOrderSupply).where(eq(workOrderSupply.workOrderId, id));
    const products = supplies.length ? await (await this.ports.resolve(InventoryPortToken)).getProducts(supplies.map((s) => s.productId)) : [];
    const [ctr] = r.w.contractId ? await this.db.q.select({ number: contract.number }).from(contract).where(eq(contract.id, r.w.contractId)) : [];
    const techNames = techs.length ? await this.db.q.select({ name: coreTables.party.legalName }).from(technician).innerJoin(coreTables.party, eq(coreTables.party.id, technician.partyId))
      .where(inArray(technician.id, techs.map((t) => t.technicianId))) : [];
    return { ...r.w, customerName: r.customerName, contractNumber: ctr?.number ?? null, technicianIds: techs.map((t) => t.technicianId), technicianNames: techNames.map((t) => t.name).join(', '),
      supplies: supplies.map((s) => ({ ...s, productName: products.find((p) => p.id === s.productId)?.name ?? '—', uom: products.find((p) => p.id === s.productId)?.baseUomCode ?? '' })) };
  }

  /** Service certificate (PDF) of a completed work order, with the customer's signature. Editable template. */
  async certificatePdf(id: string): Promise<Buffer> {
    const w = await this.getWorkOrder(id);
    if (w.status !== 'completed') throw new DomainError('NOT_COMPLETED', 'El certificado se emite cuando la orden está completada', 'business_rule');
    let tpl = (await this.templates.list(FIELD_ENTITIES.workOrder)).find((t) => t.code === 'CERTIFICADO');
    tpl ??= await this.templates.create({ entity: FIELD_ENTITIES.workOrder, code: 'CERTIFICADO', name: 'Certificado de servicio', content: CERTIFICATE_TEMPLATE, css: CERTIFICATE_CSS,
      isDefault: !(await this.templates.defaultFor(FIELD_ENTITIES.workOrder)) });
    return this.templates.renderPdf(await this.templates.get(tpl.id), id);
  }

  async createWorkOrder(input: { customerId: string; contractId?: string | null; siteAddress?: string | null; description: string; scheduledStart: string; scheduledEnd: string;
    technicianIds?: string[]; checklistTemplateId?: string | null; warehouseId?: string | null }) {
    if (input.scheduledEnd <= input.scheduledStart) throw new DomainError('VALIDATION', 'La hora de fin debe ser posterior al inicio', 'validation');
    const start = new Date(input.scheduledStart).toISOString(); const end = new Date(input.scheduledEnd).toISOString();
    await this.assertFree(start, end, input.technicianIds ?? []);
    const template = input.checklistTemplateId ? (await this.db.q.select().from(checklistTemplate).where(eq(checklistTemplate.id, input.checklistTemplateId)))[0] : undefined;
    const id = newId();
    await this.db.q.insert(workOrder).values({ id, companyId: this.db.companyId, number: await this.nextNumber(FIELD_ENTITIES.workOrder, start.slice(0, 10)), contractId: input.contractId ?? null,
      customerId: input.customerId, siteAddress: input.siteAddress ?? null, description: input.description, scheduledStart: start, scheduledEnd: end,
      checklist: (template?.items ?? []).map((i) => ({ ...i, done: false })), warehouseId: input.warehouseId ?? null, createdBy: this.db.ctx.userId, updatedBy: this.db.ctx.userId });
    if (input.technicianIds?.length) await this.db.q.insert(workOrderTechnician).values(input.technicianIds.map((t) => ({ companyId: this.db.companyId, workOrderId: id, technicianId: t })));
    return this.getWorkOrder(id);
  }

  private async assertFree(start: string, end: string, technicianIds: string[], excludeId?: string) {
    if (!technicianIds.length) return;
    const clash = await this.conflictsFor(start, end, technicianIds, excludeId);
    if (clash.length) {
      const names = (await this.listTechnicians()).filter((t) => clash.some((c) => c.technicianId === t.id)).map((t) => t.name);
      throw new DomainError('SCHEDULE_CONFLICT', `Cruce de horario: ${[...new Set(names)].join(', ')} ya tiene(n) ${[...new Set(clash.map((c) => c.number))].join(', ')} en ese horario`, 'business_rule',
        { workOrders: clash.map((c) => c.id) });
    }
  }

  /** Reschedules and/or reassigns a pending work order, checking every technician's calendar. */
  async assign(id: string, input: { scheduledStart: string; scheduledEnd: string; technicianIds: string[] }) {
    const w = await this.getWorkOrder(id);
    if (w.status !== 'scheduled') throw new DomainError('WO_LOCKED', 'Solo se reprograman órdenes pendientes', 'business_rule');
    const start = new Date(input.scheduledStart).toISOString(); const end = new Date(input.scheduledEnd).toISOString();
    if (end <= start) throw new DomainError('VALIDATION', 'La hora de fin debe ser posterior al inicio', 'validation');
    await this.assertFree(start, end, input.technicianIds, id);
    await this.db.q.update(workOrder).set({ scheduledStart: start, scheduledEnd: end, updatedAt: new Date().toISOString(), updatedBy: this.db.ctx.userId }).where(eq(workOrder.id, id));
    await this.db.q.delete(workOrderTechnician).where(eq(workOrderTechnician.workOrderId, id));
    if (input.technicianIds.length) await this.db.q.insert(workOrderTechnician).values(input.technicianIds.map((t) => ({ companyId: this.db.companyId, workOrderId: id, technicianId: t })));
    return this.getWorkOrder(id);
  }

  async start(id: string) {
    const w = await this.getWorkOrder(id);
    if (w.status !== 'scheduled') throw new DomainError('WO_LOCKED', 'La orden ya fue iniciada o cerrada', 'business_rule');
    if (!w.technicianIds.length) throw new DomainError('WO_UNASSIGNED', 'Asigne técnicos antes de iniciar', 'business_rule');
    await this.assertMine(w.technicianIds);
    await this.db.q.update(workOrder).set({ status: 'in_progress', startedAt: new Date().toISOString() }).where(eq(workOrder.id, id));
    return this.getWorkOrder(id);
  }

  /**
   * Completes the visit: checklist (required items done), observations, hours, supplies (leave the warehouse at cost),
   * customer's signature of conformity and, optionally, extra work invoiced right away.
   */
  async complete(id: string, input: CompleteInput) {
    const w = await this.getWorkOrder(id);
    if (w.status !== 'in_progress' && w.status !== 'scheduled') throw new DomainError('WO_LOCKED', 'La orden ya está cerrada', 'business_rule');
    if (!w.technicianIds.length) throw new DomainError('WO_UNASSIGNED', 'La orden no tiene técnicos asignados', 'business_rule');
    await this.assertMine(w.technicianIds);
    const checklist: CheckState[] = w.checklist.map((c) => { const u = input.checklist?.find((x) => x.key === c.key); return u ? { ...c, done: u.done, notes: u.notes ?? null } : c; });
    const pending = checklist.filter((c) => c.required && !c.done);
    if (pending.length) throw new DomainError('CHECKLIST_INCOMPLETE', `Faltan ítems obligatorios: ${pending.map((p) => p.label).join(', ')}`, 'validation', { issues: [{ path: 'checklist', message: 'Incompleto' }] });
    if (!/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(input.signature.image) || input.signature.image.length > 400_000) {
      throw new DomainError('VALIDATION', 'Firma inválida (imagen PNG o JPEG)', 'validation', { issues: [{ path: 'signature', message: 'Firma inválida' }] });
    }
    let suppliesCost = dec(0);
    // one line per product (the same product typed twice is added up)
    const byProduct = new Map<string, ReturnType<typeof dec>>();
    for (const x of input.supplies ?? []) if (dec(x.qty).gt(0)) byProduct.set(x.productId, (byProduct.get(x.productId) ?? dec(0)).plus(x.qty));
    await this.db.q.delete(workOrderSupply).where(eq(workOrderSupply.workOrderId, id));
    if (byProduct.size) {
      const warehouseId = w.warehouseId ?? (await this.defaultWarehouse());
      const posted = await (await this.ports.resolve(InventoryPortToken)).postMoves({
        date: await this.today(), reason: 'consumption', detail: 'field_service', sourceEntity: FIELD_ENTITIES.workOrder, sourceId: id, sourceNumber: w.number,
        moves: [...byProduct].map(([productId, qty]) => ({ productId, warehouseId, qty: qty.negated().toString() })),
      });
      for (const [productId, qty] of byProduct) {
        const cost = posted.filter((m) => m.productId === productId).reduce((a, m) => a.plus(dec(m.totalCost).abs()), dec(0));
        suppliesCost = suppliesCost.plus(cost);
        await this.db.q.insert(workOrderSupply).values({ id: newId(), companyId: this.db.companyId, workOrderId: id, productId, qty: qty.toString(), cost: cost.toString() });
      }
    }
    const techs = await this.db.q.select().from(technician).where(inArray(technician.id, w.technicianIds));
    const laborCost = techs.reduce((a, t) => a.plus(dec(t.hourlyCost).times(input.laborHours)), dec(0)).toDecimalPlaces(2);
    let invoiceId: string | null = null;
    if (input.extra && dec(input.extra.amount).gt(0)) {
      const inv = await (await this.ports.resolve(SalesPortToken)).createInvoice({ customerId: w.customerId, docDate: await this.today(), paymentMethod: 'credit', issue: true,
        notes: `Orden de trabajo ${w.number}`, lines: [{ productId: input.extra.productId, description: input.extra.description ?? `Trabajo adicional ${w.number}`, qty: '1', unitPrice: input.extra.amount }] });
      invoiceId = inv.id;
    }
    const now = new Date().toISOString();
    await this.db.q.update(workOrder).set({
      status: 'completed', checklist, observations: input.observations ?? null, laborHours: input.laborHours, startedAt: w.startedAt ?? now, completedAt: now,
      signedByName: input.signature.name, signedById: input.signature.idNumber ?? null, signature: input.signature.image, signedAt: now, suppliesCost: suppliesCost.toString(),
      laborCost: laborCost.toString(), billableAmount: input.extra?.amount ?? null, invoiceId, updatedAt: now, updatedBy: this.db.ctx.userId,
    }).where(eq(workOrder.id, id));
    await this.events.publish(WorkOrderCompleted, { aggregateId: id, payload: { workOrderId: id, number: w.number, customerId: w.customerId, contractId: w.contractId, completedAt: now,
      suppliesCost: suppliesCost.toString(), laborCost: laborCost.toString() } });
    return this.getWorkOrder(id);
  }

  async cancel(id: string, reason: string) {
    const w = await this.getWorkOrder(id);
    if (w.status === 'completed' || w.status === 'cancelled') throw new DomainError('WO_LOCKED', 'La orden ya está cerrada', 'business_rule');
    await this.db.q.update(workOrder).set({ status: 'cancelled', cancelReason: reason, updatedAt: new Date().toISOString() }).where(eq(workOrder.id, id));
    return this.getWorkOrder(id);
  }

  private async defaultWarehouse() {
    const [wh] = await this.db.q.select({ id: coreTables.warehouse.id }).from(coreTables.warehouse)
      .where(and(eq(coreTables.warehouse.companyId, this.db.companyId), isNull(coreTables.warehouse.deletedAt))).orderBy(asc(coreTables.warehouse.code)).limit(1);
    if (!wh) throw new DomainError('NO_WAREHOUSE', 'Indique la bodega de la que salen los insumos', 'business_rule');
    return wh.id;
  }

  /** Technicians logged in through the mobile app may only act on their own orders (coordinators may act on any). */
  private async assertMine(technicianIds: string[]) {
    const me = await this.myTechnician();
    if (me && !technicianIds.includes(me.id)) throw new DomainError('NOT_ASSIGNED', 'Esta orden no está asignada a usted', 'forbidden');
  }

  async myTechnician() {
    if (!this.db.ctx.userId) return null;
    const [t] = await this.db.q.select().from(technician).where(and(eq(technician.companyId, this.db.companyId), eq(technician.userId, this.db.ctx.userId)));
    return t ?? null;
  }

  /** Mobile app: the technician's orders for a day (default: today). */
  async myOrders(date?: string) {
    const me = await this.myTechnician();
    if (!me) throw new DomainError('NOT_A_TECHNICIAN', 'Su usuario no está vinculado a un técnico', 'business_rule');
    const day = date ?? (await this.today());
    return this.listWorkOrders({ from: day, to: day, technicianId: me.id });
  }

  // ---------- recurring billing ----------
  /** Invoices every billing period due up to `date` of the active contracts (idempotent per contract and period). */
  async runBilling(date: string, opts: { issue?: boolean } = {}) {
    const due = await this.db.q.select().from(contract).where(and(eq(contract.companyId, this.db.companyId), eq(contract.status, 'active'), lte(contract.nextBillingDate, date)));
    const sales = await this.ports.resolve(SalesPortToken).catch(() => { throw new DomainError('SALES_REQUIRED', 'Active el módulo de ventas para facturar contratos', 'business_rule'); });
    const out: Array<{ contractId: string; number: string; periodStart: string; periodEnd: string; invoiceId: string; invoiceNumber: string | null; total: string }> = [];
    for (const c of due) {
      const { periods, nextBilling } = billingPeriodsDue(c.nextBillingDate, c.billingEveryMonths, date, c.endDate);
      for (const p of periods) {
        const [already] = await this.db.q.select({ id: contractBilling.id }).from(contractBilling).where(and(eq(contractBilling.contractId, c.id), eq(contractBilling.periodStart, p.start)));
        if (already) continue;
        const inv = await sales.createInvoice({ customerId: c.customerId, docDate: p.start > date ? date : p.start, paymentMethod: 'credit', issue: opts.issue ?? true,
          notes: `Contrato ${c.number} · período ${p.start} a ${p.end}`,
          lines: [{ productId: c.serviceProductId, description: `${c.siteName} · servicio ${p.start} a ${p.end} (contrato ${c.number})`, qty: '1', unitPrice: dec(c.amount).toString() }] });
        await this.db.q.insert(contractBilling).values({ id: newId(), companyId: this.db.companyId, contractId: c.id, periodStart: p.start, periodEnd: p.end, amount: c.amount, invoiceId: inv.id, invoiceNumber: inv.number });
        await this.events.publish(ContractBillingDue, { aggregateId: c.id, payload: { contractId: c.id, number: c.number, periodStart: p.start, periodEnd: p.end, amount: dec(c.amount).toString(), invoiceId: inv.id } });
        out.push({ contractId: c.id, number: c.number, periodStart: p.start, periodEnd: p.end, invoiceId: inv.id, invoiceNumber: inv.number, total: inv.total });
      }
      await this.db.q.update(contract).set({ nextBillingDate: nextBilling }).where(eq(contract.id, c.id));
    }
    return out;
  }

  // ---------- profitability ----------
  /** Per customer: contract billing + extra work billed vs. supplies and labor of the completed visits in the range. */
  async profitability(from: string, to: string) {
    const tz = (await this.company()).tz;
    const billed = await this.db.q.select({ customerId: contract.customerId, amount: sql<string>`sum(${contractBilling.amount})` }).from(contractBilling)
      .innerJoin(contract, eq(contract.id, contractBilling.contractId))
      .where(and(eq(contractBilling.companyId, this.db.companyId), gte(contractBilling.periodStart, from), lte(contractBilling.periodStart, to))).groupBy(contract.customerId);
    const visits = await this.db.q.select({ customerId: workOrder.customerId, visits: sql<number>`count(*)::int`, supplies: sql<string>`sum(${workOrder.suppliesCost})`,
      labor: sql<string>`sum(${workOrder.laborCost})`, extra: sql<string>`coalesce(sum(${workOrder.billableAmount}), 0)`, hours: sql<string>`coalesce(sum(${workOrder.laborHours}), 0)` })
      .from(workOrder).where(and(eq(workOrder.companyId, this.db.companyId), eq(workOrder.status, 'completed'),
        // a visit counts in the period it was performed (its scheduled date), not when it was closed in the system
        gte(workOrder.scheduledStart, zonedToUtc(from, '00:00', tz)), lt(workOrder.scheduledStart, zonedToUtc(addDays(to, 1), '00:00', tz)))).groupBy(workOrder.customerId);
    const ids = [...new Set([...billed.map((b) => b.customerId), ...visits.map((v) => v.customerId)])];
    const names = ids.length ? await this.db.q.select({ id: coreTables.party.id, name: coreTables.party.legalName }).from(coreTables.party).where(inArray(coreTables.party.id, ids)) : [];
    const rows = ids.map((id) => {
      const b = billed.find((x) => x.customerId === id); const v = visits.find((x) => x.customerId === id);
      const revenue = dec(b?.amount ?? 0).plus(v?.extra ?? 0);
      const cost = dec(v?.supplies ?? 0).plus(v?.labor ?? 0);
      return { customerId: id, customerName: names.find((n) => n.id === id)?.name ?? '—', visits: v?.visits ?? 0, hours: dec(v?.hours ?? 0).toFixed(2), revenue: revenue.toFixed(2),
        supplies: dec(v?.supplies ?? 0).toFixed(2), labor: dec(v?.labor ?? 0).toFixed(2), margin: revenue.minus(cost).toFixed(2),
        marginPct: revenue.gt(0) ? revenue.minus(cost).dividedBy(revenue).times(100).toFixed(1) : null };
    }).sort((a, b) => Number(b.margin) - Number(a.margin));
    return { from, to, rows, totals: { revenue: rows.reduce((a, r) => a + Number(r.revenue), 0).toFixed(2), margin: rows.reduce((a, r) => a + Number(r.margin), 0).toFixed(2) } };
  }
}

function addDays(date: string, days: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
