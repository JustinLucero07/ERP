import { Injectable } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { type CompanyCreated, coreTables, DbService, type ModuleEnabled, NumberingService, RolesService, TemplatesService, WorkflowService } from '@erp/core';
import type { DomainEvent, EventHandler, EventPayload } from '@erp/module-sdk';
import { PURCHASING_ENTITIES } from '../contracts/index.js';
import { supplierProfile } from '../infrastructure/schema.js';

const ORDER_TEMPLATE = `<header class="head">
  <div><h1>{{company.legalName}}</h1><p>RUC {{company.taxId}}</p></div>
  <div class="doc"><h2>ORDEN DE COMPRA</h2><p class="num">{{record.number}}</p><p>{{date record.docDate}}</p></div>
</header>
<section class="parties">
  <p><strong>Proveedor:</strong> {{record.supplierName}} · {{record.supplierTaxId}}</p>
  <p><strong>Entregar en:</strong> {{record.warehouseName}}{{#if record.expectedDate}} · hasta el {{date record.expectedDate}}{{/if}}</p>
</section>
<table class="lines">
  <thead><tr><th>Código</th><th>Descripción</th><th class="r">Cant.</th><th>Unidad</th><th class="r">Precio</th><th class="r">Desc. %</th><th class="r">Subtotal</th></tr></thead>
  <tbody>
  {{#each record.lines}}
    <tr><td>{{productCode}}</td><td>{{productName}}{{#if description}}<br><small>{{description}}</small>{{/if}}</td><td class="r">{{number qty}}</td><td>{{uom}}</td>
    <td class="r">{{money unitPrice 4}}</td><td class="r">{{number discountPct}}</td><td class="r">{{money subtotal}}</td></tr>
  {{/each}}
  </tbody>
</table>
<table class="totals">
  <tr><th>Subtotal</th><td>{{money record.subtotal}}</td></tr>
  <tr><th>Impuestos</th><td>{{money record.taxTotal}}</td></tr>
  <tr class="grand"><th>Total {{record.currency}}</th><td>{{money record.total}}</td></tr>
</table>
{{#if record.notes}}<p class="notes">{{record.notes}}</p>{{/if}}
<p class="sign">Autorizado por: ______________________</p>`;

const ORDER_CSS = `body { font-family: Helvetica, Arial, sans-serif; font-size: 10pt; color: #1d2733; }
.head { display: flex; justify-content: space-between; border-bottom: 2px solid #0e5a6b; padding-bottom: 8px; }
h1 { font-size: 13pt; margin: 0; } h2 { font-size: 12pt; margin: 0; color: #0e5a6b; } .doc { text-align: right; } .num { font-size: 12pt; font-weight: bold; margin: 2px 0; }
.parties { margin: 12px 0; } .parties p { margin: 2px 0; }
table.lines { width: 100%; border-collapse: collapse; } .lines th { background: #e6f0f2; text-align: left; padding: 5px; font-weight: 600; }
.lines td { padding: 5px; border-bottom: 1px solid #dce2e8; vertical-align: top; } .r { text-align: right; }
table.totals { margin-left: auto; margin-top: 10px; } .totals th { text-align: left; padding: 3px 12px; font-weight: 500; } .totals td { text-align: right; padding: 3px 0; min-width: 90px; }
.grand th, .grand td { font-weight: bold; border-top: 1px solid #1d2733; } .sign { margin-top: 60px; } .notes { margin-top: 12px; color: #4a5868; }`;

/** Seeds numbering, roles, the default PO approval workflow and the PO print template. Idempotent. */
@Injectable()
export class PurchasingSetup {
  constructor(private readonly db: DbService, private readonly numbering: NumberingService, private readonly roles: RolesService, private readonly workflows: WorkflowService, private readonly templates: TemplatesService) {}

  async seed() {
    // liquidaciones de compra: the company's own fiscal series per branch
    if (!(await this.numbering.typeForEntity(PURCHASING_ENTITIES.purchaseSettlement))) {
      const t = await this.numbering.createType({ entity: PURCHASING_ENTITIES.purchaseSettlement, code: 'PUR-LC', name: 'Liquidación de compra' });
      const branches = await this.db.q.select().from(coreTables.branch).where(and(eq(coreTables.branch.companyId, this.db.companyId), isNull(coreTables.branch.deletedAt)));
      for (const b of branches) await this.numbering.createSeries(t.id, { code: `${b.code}-001`, branchId: b.id, emissionPoint: '001', pattern: '{branch}-{point}-{seq:9}', isDefault: true, gapless: true });
    }
    // withholding vouchers: fiscal series per branch and emission point
    if (!(await this.numbering.typeForEntity(PURCHASING_ENTITIES.withholding))) {
      const t = await this.numbering.createType({ entity: PURCHASING_ENTITIES.withholding, code: 'PUR-RET', name: 'Comprobante de retención' });
      const branches = await this.db.q.select().from(coreTables.branch).where(and(eq(coreTables.branch.companyId, this.db.companyId), isNull(coreTables.branch.deletedAt)));
      for (const b of branches) await this.numbering.createSeries(t.id, { code: `${b.code}-001`, branchId: b.id, emissionPoint: '001', pattern: '{branch}-{point}-{seq:9}', isDefault: true, gapless: true });
    }
    for (const [entity, code, name, pattern, gapless] of [
      [PURCHASING_ENTITIES.request, 'PUR-SOL', 'Solicitud de compra', 'SOL-{seq:6}', false],
      [PURCHASING_ENTITIES.order, 'PUR-OC', 'Orden de compra', 'OC-{yyyy}-{seq:5}', false],
      [PURCHASING_ENTITIES.receipt, 'PUR-REC', 'Recepción de mercadería', 'REC-{seq:6}', true],
      [PURCHASING_ENTITIES.invoice, 'PUR-FP', 'Factura de proveedor (registro interno)', 'FP-{seq:6}', true],
      [PURCHASING_ENTITIES.payment, 'PUR-PAG', 'Pago a proveedor', 'PAG-{seq:6}', true],
    ] as const) {
      if (await this.numbering.typeForEntity(entity)) continue;
      const t = await this.numbering.createType({ entity, code, name });
      await this.numbering.createSeries(t.id, { code: 'GEN', pattern, isDefault: true, gapless });
    }
    const existing = (await this.roles.list()).map((r) => r.code);
    const roles = [
      ['purchasing_manager', 'Jefe de compras', 'Aprueba órdenes y proveedores', ['core.party.read', 'core.party.write', 'inventory.product.read', 'inventory.stock.read', 'purchasing.*']],
      ['buyer', 'Comprador', 'Crea solicitudes, órdenes y facturas', ['core.party.read', 'core.party.write', 'inventory.product.read', 'inventory.stock.read',
        'purchasing.request.read', 'purchasing.request.write', 'purchasing.order.read', 'purchasing.order.write', 'purchasing.receipt.read', 'purchasing.receipt.write',
        'purchasing.receipt.post', 'purchasing.invoice.read', 'purchasing.invoice.write', 'purchasing.payable.read']],
    ] as const;
    for (const [code, name, description, permissions] of roles) {
      if (existing.includes(code)) continue;
      await this.roles.create({ code, name, description, permissions: [...permissions] }).catch(() => undefined);
    }
    if (!(await this.workflows.listDefs(PURCHASING_ENTITIES.order)).length) {
      const wf = await this.workflows.createDef({
        entity: PURCHASING_ENTITIES.order, code: 'purchase_order_approval', name: 'Aprobación de órdenes de compra',
        definition: {
          initialState: 'draft',
          states: [
            { code: 'draft', label: 'Borrador', kind: 'draft', color: 'neutral' },
            { code: 'approved', label: 'Aprobada', kind: 'done', color: 'ok' },
            { code: 'rejected', label: 'Rechazada', kind: 'cancelled', color: 'danger' },
          ],
          transitions: [
            { code: 'approve', label: 'Confirmar orden', from: ['draft'], to: 'approved', effects: ['approve'], permission: 'purchasing.order.write',
              approval: { steps: [{ role: 'purchasing_manager', label: 'Jefe de compras (más de 1.000)', when: { '>': [{ var: 'total' }, 1000] } }] } },
            { code: 'reject', label: 'Rechazar', from: ['draft'], to: 'rejected', requireComment: true, effects: ['cancel'], permission: 'purchasing.order.approve' },
          ],
        },
      });
      await this.workflows.setActive(wf.id, true);
    }
    if (!(await this.templates.defaultFor(PURCHASING_ENTITIES.order))) {
      await this.templates.create({ entity: PURCHASING_ENTITIES.order, code: 'OC', name: 'Orden de compra', content: ORDER_TEMPLATE, css: ORDER_CSS, isDefault: true });
    }
  }
}

@Injectable()
export class PurchasingCompanyCreated implements EventHandler<EventPayload<typeof CompanyCreated>> {
  constructor(private readonly setup: PurchasingSetup) {}
  async handle(e: DomainEvent<EventPayload<typeof CompanyCreated>>) {
    if (e.payload.enabledModules.includes('purchasing')) await this.setup.seed();
  }
}

@Injectable()
export class PurchasingModuleEnabled implements EventHandler<EventPayload<typeof ModuleEnabled>> {
  constructor(private readonly setup: PurchasingSetup) {}
  async handle(e: DomainEvent<EventPayload<typeof ModuleEnabled>>) {
    if (e.payload.moduleCode === 'purchasing') await this.setup.seed();
  }
}

@Injectable()
export class SupplierProfiles {
  constructor(private readonly db: DbService) {}
  async get(partyId: string) {
    const [p] = await this.db.q.select().from(supplierProfile).where(eq(supplierProfile.partyId, partyId));
    return p ?? { partyId, paymentTermsDays: 0, currency: null, notes: null };
  }
  async save(partyId: string, input: { paymentTermsDays: number; currency?: string | null; notes?: string | null }) {
    await this.db.q.insert(supplierProfile).values({ partyId, companyId: this.db.companyId, paymentTermsDays: input.paymentTermsDays, currency: input.currency ?? null, notes: input.notes ?? null, updatedBy: this.db.ctx.userId })
      .onConflictDoUpdate({ target: supplierProfile.partyId, set: { paymentTermsDays: input.paymentTermsDays, currency: input.currency ?? null, notes: input.notes ?? null, updatedAt: new Date().toISOString(), updatedBy: this.db.ctx.userId } });
    return this.get(partyId);
  }
}
