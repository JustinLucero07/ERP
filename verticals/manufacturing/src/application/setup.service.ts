import { Injectable } from '@nestjs/common';
import { AccountingPortToken } from '@erp/accounting/contracts';
import { NumberingService, PortRegistryService, RolesService, TemplatesService } from '@erp/core';
import { MANUFACTURING_ENTITIES } from '../contracts/index.js';

/** Technical sheet of a formula (printable; editable per company in Personalización → Plantillas). */
const SHEET_TEMPLATE = `<header class="head"><div><h1>{{company.legalName}}</h1><p>RUC {{company.taxId}}</p></div>
<div class="doc"><h2>FICHA TÉCNICA</h2><p>{{record.code}} · versión {{record.version}}</p></div></header>
<h3>{{record.productName}}</h3>
<table class="info"><tr><th>Lote base</th><td>{{number record.baseQty}} {{record.uom}}</td><th>Rendimiento esperado</th><td>{{number record.expectedYieldPct}} %</td></tr>
<tr><th>Vida útil</th><td>{{default record.shelfLifeDays "—"}} días</td><th>Registro sanitario</th><td>{{default record.registration "—"}}</td></tr></table>
<h4>Composición</h4>
<table class="lines"><thead><tr><th>Componente</th><th>Tipo</th><th class="r">Cantidad</th><th class="r">Merma</th></tr></thead><tbody>
{{#each record.lines}}<tr><td>{{componentName}}</td><td>{{kindLabel}}</td><td class="r">{{quantityLabel}}</td><td class="r">{{number scrapPct}} %</td></tr>{{/each}}</tbody></table>
<h4>Especificaciones de calidad</h4>
<table class="lines"><thead><tr><th>Parámetro</th><th class="r">Mínimo</th><th class="r">Máximo</th><th>Unidad</th><th>Método</th></tr></thead><tbody>
{{#each record.specs}}<tr><td>{{parameter}}</td><td class="r">{{default minValue "—"}}</td><td class="r">{{default maxValue "—"}}</td><td>{{default unit ""}}</td><td>{{default method ""}}</td></tr>{{/each}}</tbody></table>
{{#if record.instructions}}<h4>Instrucciones</h4><p class="pre">{{record.instructions}}</p>{{/if}}`;
const SHEET_CSS = `body{font-family:Helvetica,Arial,sans-serif;font-size:10pt;color:#1d2733}.head{display:flex;justify-content:space-between;border-bottom:2px solid #0e5a6b;margin-bottom:10px}
h1{font-size:13pt;margin:0}h2{font-size:12pt;margin:0;color:#0e5a6b}.doc{text-align:right}h3{margin:6px 0}h4{margin:14px 0 4px;color:#0e5a6b}
table{border-collapse:collapse;width:100%}.info th{text-align:left;color:#4a5868;font-weight:500;padding:3px}.lines th{background:#e6f0f2;text-align:left;padding:4px}
.lines td{padding:3px 4px;border-bottom:1px solid #dce2e8}.r{text-align:right}.pre{white-space:pre-wrap}`;

/** Roles and rules this vertical brings to the accounting matrix (installed only through AccountingPort). */
export const ACCOUNTING_ROLES = [
  { role: { code: 'production_wip', name: 'Producción en proceso', description: 'Insumos consumidos, mano de obra e indirectos hasta que el lote entra a bodega.' }, fallback: 'inventory' },
  { role: { code: 'production_labor_absorbed', name: 'Mano de obra aplicada a la producción', description: 'Contrapartida de la mano de obra incluida en el costo de los lotes.' }, fallback: 'cost_of_sales' },
  { role: { code: 'production_overhead_absorbed', name: 'Costos indirectos aplicados', description: 'Contrapartida de los indirectos incluidos en el costo de los lotes.' }, fallback: 'cost_of_sales' },
];
export const ACCOUNTING_RULES = [
  {
    code: 'MFG_STOCK', eventType: 'inventory.movement.posted', name: 'Producción: consumo e ingreso de lotes', sortOrder: 75,
    description: 'Los insumos consumidos pasan a producción en proceso; el lote terminado entra a inventario desde producción en proceso.',
    definition: {
      condition: { and: [{ in: [{ var: 'doc.reason' }, ['consumption', 'production']] }, { '==': [{ var: 'doc.detail' }, 'production'] }] },
      description: 'Producción {number}',
      lines: [
        { side: 'debit', account: 'inventory', amount: 'item.amount', per: 'moves' },
        { side: 'credit', account: 'production_wip', amount: 'item.amount', per: 'moves' },
      ],
    },
  },
  {
    code: 'MFG_ABSORPTION', eventType: 'manufacturing.order.completed', name: 'Producción: mano de obra e indirectos aplicados', sortOrder: 76,
    description: 'Mano de obra e indirectos incluidos en el costo del lote.',
    definition: {
      description: 'Costos aplicados · orden {number}',
      lines: [
        { side: 'debit', account: 'production_wip', amount: 'labor' }, { side: 'credit', account: 'production_labor_absorbed', amount: 'labor' },
        { side: 'debit', account: 'production_wip', amount: 'overhead' }, { side: 'credit', account: 'production_overhead_absorbed', amount: 'overhead' },
      ],
    },
  },
];

@Injectable()
export class ManufacturingSetup {
  constructor(private readonly numbering: NumberingService, private readonly roles: RolesService, private readonly templates: TemplatesService, private readonly ports: PortRegistryService) {}

  async seed() {
    if (!(await this.numbering.typeForEntity(MANUFACTURING_ENTITIES.order))) {
      const t = await this.numbering.createType({ entity: MANUFACTURING_ENTITIES.order, code: 'MFG-OP', name: 'Orden de producción' });
      await this.numbering.createSeries(t.id, { code: 'GEN', pattern: 'OP-{yyyy}-{seq:5}', isDefault: true, gapless: true });
    }
    const existing = (await this.roles.list()).map((r) => r.code);
    for (const [code, name, description, permissions] of [
      ['production_manager', 'Jefe de producción', 'Fórmulas, órdenes de producción, costos y trazabilidad', ['inventory.product.read', 'inventory.stock.read', 'manufacturing.*']],
      ['quality_analyst', 'Analista de calidad', 'Registra resultados de control de calidad', ['inventory.product.read', 'manufacturing.order.read', 'manufacturing.quality.write', 'manufacturing.bom.read']],
    ] as const) {
      if (!existing.includes(code)) await this.roles.create({ code, name, description, permissions: [...permissions] }).catch(() => undefined);
    }
    if (!(await this.templates.defaultFor(MANUFACTURING_ENTITIES.bom))) {
      await this.templates.create({ entity: MANUFACTURING_ENTITIES.bom, code: 'FICHA_TECNICA', name: 'Ficha técnica', content: SHEET_TEMPLATE, css: SHEET_CSS, isDefault: true });
    }
    await this.installAccounting();
  }

  /** Idempotent; also runs when accounting is enabled after this vertical. */
  async installAccounting() {
    let accounting;
    try { accounting = await this.ports.resolve(AccountingPortToken); } catch { return; }
    for (const r of ACCOUNTING_ROLES) await accounting.ensureRole(r.role, r.fallback);
    for (const rule of ACCOUNTING_RULES) await accounting.ensureRule(rule);
  }
}
