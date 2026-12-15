import { Injectable } from '@nestjs/common';
import { and, eq, inArray, type SQL, sql } from 'drizzle-orm';
import { coreTables, DbService, PartiesService, PortRegistryService } from '@erp/core';
import { DomainError } from '@erp/kernel';
import { type IncomingPurchaseDocument, IncomingPurchaseReaderPortToken } from '../contracts/index.js';
import { supplierItemMap } from '../infrastructure/schema.js';
import { PayablesService } from './payables.service.js';

export interface ImportWarning { level: 'info' | 'warn'; message: string }
export interface ImportResult { invoiceId: string; supplier: { id: string; name: string; created: boolean }; matched: number; lines: number; documentTotal: number; warnings: ImportWarning[] }

const list = (values: string[]) => sql.join(values.map((v) => sql`${v}`), sql`, `);

const round = (v: number, d = 6) => Math.round(v * 10 ** d) / 10 ** d;

/**
 * Registers a supplier invoice from its electronic document (access key or XML): finds or creates the supplier, pairs
 * each line with a product (remembered pairing → product code → barcode), takes the VAT by its rate and leaves a DRAFT
 * for the user to review (withholdings, products not found) and post.
 */
@Injectable()
export class ElectronicImportService {
  private async rows<T>(q: SQL): Promise<T[]> { return (await this.db.q.execute(q)).rows as T[]; }

  constructor(private readonly db: DbService, private readonly ports: PortRegistryService, private readonly parties: PartiesService, private readonly payables: PayablesService) {}

  private async reader() {
    try { return await this.ports.resolve(IncomingPurchaseReaderPortToken); } catch {
      throw new DomainError('NOT_SUPPORTED', 'La localización de la empresa no permite registrar compras desde el comprobante electrónico', 'business_rule');
    }
  }

  async read(input: { accessKey?: string | null; xml?: string | null }): Promise<IncomingPurchaseDocument> {
    return (await this.reader()).read(input);
  }

  async fromElectronic(input: { accessKey?: string | null; xml?: string | null; branchId?: string | null }): Promise<ImportResult> {
    const doc = await this.read(input);
    const warnings: ImportWarning[] = [];
    const [company] = await this.db.q.select({ taxId: coreTables.company.taxId }).from(coreTables.company).where(eq(coreTables.company.id, this.db.companyId));
    if (doc.buyerId && company && doc.buyerId !== company.taxId) {
      warnings.push({ level: 'warn', message: `La factura está emitida a ${doc.buyerId}, no al RUC de la empresa (${company.taxId}). Revise que corresponda.` });
    }
    // duplicates: same access key, or same supplier and number
    const dup = (await this.db.q.execute(sql`select i.id from purchasing.supplier_invoice i join core.party p on p.id = i.supplier_id
      where i.status <> 'voided' and (i.auth_number = ${doc.accessKey} or (p.id_number = ${doc.supplier.idNumber} and i.supplier_number = ${doc.number})) limit 1`)).rows as Array<{ id: string }>;
    if (dup.length) throw new DomainError('DUPLICATE_PURCHASE', `La factura ${doc.number} de ${doc.supplier.legalName} ya está registrada`, 'conflict', { invoiceId: dup[0]!.id });

    // supplier: by identification; created (or given the supplier role) when needed
    const [existing] = await this.db.q.select({ id: coreTables.party.id, name: coreTables.party.legalName }).from(coreTables.party)
      .where(and(eq(coreTables.party.idNumber, doc.supplier.idNumber), sql`${coreTables.party.deletedAt} is null`)).limit(1);
    let supplier: ImportResult['supplier'];
    if (existing) {
      const roles = await this.db.q.select({ r: coreTables.partyRole.roleCode }).from(coreTables.partyRole).where(eq(coreTables.partyRole.partyId, existing.id));
      if (!roles.some((r) => r.r === 'supplier')) await this.parties.addRole(existing.id, 'supplier');
      supplier = { id: existing.id, name: existing.name, created: false };
      const simple = (v: string) => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
      if (simple(existing.name) !== simple(doc.supplier.legalName)) {
        warnings.push({ level: 'warn', message: `El RUC ${doc.supplier.idNumber} está registrado como «${existing.name}», pero el comprobante dice «${doc.supplier.legalName}». Revise los datos del proveedor.` });
      }
    } else {
      const kind: 'person' | 'organization' = Number(doc.supplier.idNumber.charAt(2)) < 6 ? 'person' : 'organization';
      const p = await this.parties.create({
        kind, idType: 'tax_id', idNumber: doc.supplier.idNumber, legalName: doc.supplier.legalName, tradeName: doc.supplier.tradeName ?? null, roles: ['supplier'],
      }) as { id: string };
      supplier = { id: p.id, name: doc.supplier.legalName, created: true };
      warnings.push({ level: 'info', message: `Se creó el proveedor ${doc.supplier.legalName}.` });
    }

    // branch: the given one or the main one
    const branchId = input.branchId ?? ((await this.rows<{ id: string }>(sql`select id from core.branch where company_id = ${this.db.companyId} and deleted_at is null order by is_main desc, code limit 1`))[0]?.id);
    if (!branchId) throw new DomainError('VALIDATION', 'La empresa no tiene sucursales', 'validation');

    // taxes: the VAT of the same rate
    const vats = (await this.rows<{ id: string; rate: string }>(sql`select id, rate from core.tax where company_id = ${this.db.companyId} and kind = 'vat' and is_active
      and deleted_at is null and valid_from <= ${doc.issueDate}::date and (valid_to is null or valid_to >= ${doc.issueDate}::date)`));
    const vatFor = (rate: number | null) => (rate === null ? null : vats.find((v) => Number(v.rate) === rate)?.id ?? null);

    // products: remembered pairing for this supplier, then our code, then the barcode
    const codes = doc.lines.flatMap((l) => [l.code, l.auxCode]).filter((c): c is string => Boolean(c));
    const remembered = codes.length ? await this.db.q.select({ code: supplierItemMap.supplierCode, productId: supplierItemMap.productId }).from(supplierItemMap)
      .where(and(eq(supplierItemMap.supplierId, supplier.id), inArray(supplierItemMap.supplierCode, codes))) : [];
    const products = codes.length ? await this.rows<{ id: string; code: string; barcode: string | null; uom: string }>(sql`select id, code, barcode, base_uom_id as uom from inventory.product
      where deleted_at is null and (code in (${list(codes)}) or barcode in (${list(codes)}))`) : [];
    const productFor = (l: IncomingPurchaseDocument['lines'][number]) => {
      for (const c of [l.code, l.auxCode]) {
        if (!c) continue;
        const r = remembered.find((x) => x.code === c);
        if (r) return products.find((p) => p.id === r.productId) ?? { id: r.productId, uom: null as string | null };
      }
      return products.find((p) => p.code === l.code) ?? products.find((p) => p.barcode && (p.barcode === l.code || p.barcode === l.auxCode)) ?? null;
    };
    let matched = 0;
    const lines = doc.lines.map((l) => {
      const p = productFor(l);
      if (p) matched++;
      const taxId = vatFor(l.vatRate);
      if (l.vatRate !== null && !taxId) warnings.push({ level: 'warn', message: `No hay un IVA del ${l.vatRate} % configurado: revise el impuesto de «${l.description}».` });
      // the net unit price keeps the line total exact even with discounts
      return {
        productId: p?.id ?? null, uomId: p ? (p as { uom: string | null }).uom : null, description: l.description.slice(0, 500), qty: String(l.qty),
        unitPrice: String(l.qty ? round(l.subtotal / l.qty) : l.unitPrice), discountPct: '0', taxId, supplierCode: l.code ?? l.auxCode,
      };
    });
    if (matched < lines.length) {
      warnings.push({ level: 'info', message: `${lines.length - matched} de ${lines.length} líneas no se emparejaron con un producto: asígnelos antes de contabilizar si deben entrar al inventario; el sistema recordará la elección para las próximas facturas de este proveedor.` });
    }
    const saved = await this.payables.saveInvoice(null, {
      docKind: 'invoice', supplierId: supplier.id, branchId, supplierNumber: doc.number, authorization: doc.accessKey, docDate: doc.issueDate,
      notes: `Registrada desde el comprobante electrónico ${doc.accessKey}`, lines,
    } as never) as { id: string; total: string };
    if (Math.abs(Number(saved.total) - doc.total) > 0.02) {
      warnings.push({ level: 'warn', message: `El total calculado (${Number(saved.total).toFixed(2)}) difiere del comprobante (${doc.total.toFixed(2)}): revise impuestos y descuentos.` });
    }
    warnings.push({ level: 'info', message: 'Revise y agregue la retención que corresponda antes de contabilizar.' });
    return { invoiceId: saved.id, supplier, matched, lines: lines.length, documentTotal: doc.total, warnings };
  }
}
