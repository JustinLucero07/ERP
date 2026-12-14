import { Injectable } from '@nestjs/common';
import { eq, isNull, and } from 'drizzle-orm';
import { type CompanyCreated, coreTables, DbService, type ModuleEnabled, NumberingService, RolesService, TemplatesService } from '@erp/core';
import type { DomainEvent, EventHandler, EventPayload } from '@erp/module-sdk';
import { newId } from '@erp/kernel';
import { SALES_ENTITIES } from '../contracts/index.js';
import { priceList } from '../infrastructure/schema.js';

const INVOICE_TEMPLATE = `<header class="head">
  <div><h1>{{company.legalName}}</h1><p>RUC {{company.taxId}}</p></div>
  <div class="doc"><h2>FACTURA</h2><p class="num">{{record.number}}</p><p>{{date record.docDate}}</p></div>
</header>
<p><strong>Cliente:</strong> {{record.customerName}} · {{record.customerIdNumber}}</p>
<table class="lines"><thead><tr><th>Código</th><th>Descripción</th><th class="r">Cant.</th><th class="r">Precio</th><th class="r">Desc.</th><th class="r">Subtotal</th></tr></thead><tbody>
{{#each record.lines}}<tr><td>{{code}}</td><td>{{description}}</td><td class="r">{{number qty}}</td><td class="r">{{money unitPrice 4}}</td><td class="r">{{money discount}}</td><td class="r">{{money subtotal}}</td></tr>{{/each}}
</tbody></table>
<table class="totals"><tr><th>Subtotal</th><td>{{money record.subtotal}}</td></tr>
{{#each record.taxes}}<tr><th>{{code}}</th><td>{{money amount}}</td></tr>{{/each}}
<tr class="grand"><th>Total</th><td>{{money record.total}}</td></tr></table>`;
export const QUOTATION_TEMPLATE = `<header class="head">
  <div><h1>{{company.legalName}}</h1><p>RUC {{company.taxId}}</p></div>
  <div class="doc"><h2>COTIZACIÓN</h2><p class="num">{{record.number}}</p><p>{{date record.docDate}}</p></div>
</header>
<p><strong>Cliente:</strong> {{record.customerName}} · {{record.customerIdNumber}}</p>
{{#if record.validUntil}}<p><strong>Válida hasta:</strong> {{date record.validUntil}}</p>{{/if}}
<table class="lines"><thead><tr><th>Código</th><th>Descripción</th><th class="r">Cant.</th><th class="r">Precio</th><th class="r">Subtotal</th></tr></thead><tbody>
{{#each record.lines}}<tr><td>{{productCode}}</td><td>{{description}}</td><td class="r">{{number qty}}</td><td class="r">{{money unitPrice 4}}</td><td class="r">{{money subtotal}}</td></tr>{{/each}}
</tbody></table>
<table class="totals"><tr><th>Subtotal</th><td>{{money record.subtotal}}</td></tr><tr><th>Impuestos</th><td>{{money record.taxTotal}}</td></tr>
<tr class="grand"><th>Total</th><td>{{money record.total}}</td></tr></table>
{{#if record.notes}}<p class="notes">{{record.notes}}</p>{{/if}}
<p class="foot">Precios en dólares de los Estados Unidos. Esta cotización no es un comprobante de venta.</p>`;
export const INVOICE_CSS = `body { font-family: Helvetica, Arial, sans-serif; font-size: 10pt; color: #1d2733; }
.head { display: flex; justify-content: space-between; border-bottom: 2px solid #0e5a6b; padding-bottom: 8px; margin-bottom: 10px; }
h1 { font-size: 13pt; margin: 0; } h2 { font-size: 12pt; margin: 0; color: #0e5a6b; } .doc { text-align: right; } .num { font-weight: bold; margin: 2px 0; }
table.lines { width: 100%; border-collapse: collapse; margin-top: 8px; } .lines th { background: #e6f0f2; text-align: left; padding: 5px; }
.lines td { padding: 5px; border-bottom: 1px solid #dce2e8; } .r { text-align: right; }
table.totals { margin-left: auto; margin-top: 10px; } .totals th { text-align: left; padding: 3px 12px; font-weight: 500; } .totals td { text-align: right; min-width: 90px; }
.grand th, .grand td { font-weight: bold; border-top: 1px solid #1d2733; }
.notes { margin-top: 14px; white-space: pre-wrap; } .foot { margin-top: 18px; font-size: 8.5pt; color: #4a5868; }`;

/** Numbering (fiscal series per branch and emission point), default price list, roles and invoice template. Idempotent. */
@Injectable()
export class SalesSetup {
  constructor(private readonly db: DbService, private readonly numbering: NumberingService, private readonly roles: RolesService, private readonly templates: TemplatesService) {}

  async seed() {
    const branches = await this.db.q.select().from(coreTables.branch).where(and(eq(coreTables.branch.companyId, this.db.companyId), isNull(coreTables.branch.deletedAt)));
    const simple = [
      [SALES_ENTITIES.quotation, 'VEN-COT', 'Cotización', 'COT-{seq:6}', false],
      [SALES_ENTITIES.order, 'VEN-PED', 'Pedido de venta', 'PED-{seq:6}', false],
      [SALES_ENTITIES.delivery, 'VEN-DES', 'Despacho', 'DES-{seq:6}', true],
      [SALES_ENTITIES.collection, 'VEN-COB', 'Cobro', 'COB-{seq:6}', true],
    ] as const;
    for (const [entity, code, name, pattern, gapless] of simple) {
      if (await this.numbering.typeForEntity(entity)) continue;
      const t = await this.numbering.createType({ entity, code, name });
      await this.numbering.createSeries(t.id, { code: 'GEN', pattern, isDefault: true, gapless });
    }
    // fiscal documents: one series per branch (establishment) and emission point 001, sequential without gaps
    for (const [entity, code, name] of [[SALES_ENTITIES.invoice, 'VEN-FAC', 'Factura'], [SALES_ENTITIES.creditNote, 'VEN-NC', 'Nota de crédito'], [SALES_ENTITIES.debitNote, 'VEN-ND', 'Nota de débito']] as const) {
      if (await this.numbering.typeForEntity(entity)) continue;
      const t = await this.numbering.createType({ entity, code, name });
      for (const b of branches) {
        await this.numbering.createSeries(t.id, { code: `${b.code}-001`, branchId: b.id, emissionPoint: '001', pattern: '{branch}-{point}-{seq:9}', isDefault: true, gapless: true });
      }
    }
    const [c] = await this.db.q.select({ currency: coreTables.company.baseCurrency }).from(coreTables.company).where(eq(coreTables.company.id, this.db.companyId));
    await this.db.q.insert(priceList).values({ id: newId(), companyId: this.db.companyId, code: 'GENERAL', name: 'Lista general', currency: c!.currency, isDefault: true }).onConflictDoNothing();
    const existing = (await this.roles.list()).map((r) => r.code);
    for (const [code, name, description, permissions] of [
      ['sales_rep', 'Vendedor comercial', 'Cotiza, toma pedidos y factura', ['core.party.read', 'core.party.write', 'inventory.product.read', 'inventory.stock.read',
        'sales.order.read', 'sales.order.write', 'sales.invoice.read', 'sales.invoice.write', 'sales.invoice.post', 'sales.receivable.read']],
      ['cashier', 'Cajero', 'Registra cobros', ['core.party.read', 'sales.invoice.read', 'sales.collection.read', 'sales.collection.write', 'sales.receivable.read']],
      ['sales_manager', 'Jefe de ventas', 'Gestión comercial completa', ['core.party.read', 'core.party.write', 'inventory.product.read', 'inventory.stock.read', 'sales.*']],
    ] as const) {
      if (!existing.includes(code)) await this.roles.create({ code, name, description, permissions: [...permissions] }).catch(() => undefined);
    }
    if (!(await this.templates.defaultFor(SALES_ENTITIES.quotation))) {
      await this.templates.create({ entity: SALES_ENTITIES.quotation, code: 'COTIZACION', name: 'Cotización', content: QUOTATION_TEMPLATE, css: INVOICE_CSS, isDefault: true });
    }
    if (!(await this.templates.defaultFor(SALES_ENTITIES.invoice))) {
      await this.templates.create({ entity: SALES_ENTITIES.invoice, code: 'FACTURA', name: 'Factura (impresión interna)', content: INVOICE_TEMPLATE, css: INVOICE_CSS, isDefault: true });
    }
  }
}

@Injectable()
export class SalesCompanyCreated implements EventHandler<EventPayload<typeof CompanyCreated>> {
  constructor(private readonly setup: SalesSetup) {}
  async handle(e: DomainEvent<EventPayload<typeof CompanyCreated>>) { if (e.payload.enabledModules.includes('sales')) await this.setup.seed(); }
}

@Injectable()
export class SalesModuleEnabled implements EventHandler<EventPayload<typeof ModuleEnabled>> {
  constructor(private readonly setup: SalesSetup) {}
  async handle(e: DomainEvent<EventPayload<typeof ModuleEnabled>>) { if (e.payload.moduleCode === 'sales') await this.setup.seed(); }
}
