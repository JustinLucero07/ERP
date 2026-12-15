import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { DatasetDef, SampleDataProvider, WidgetData, WidgetProvider } from '@erp/module-sdk';
import { CoreSampleData, DbService, PortRegistryService } from '@erp/core';
import { InventoryPortToken } from '@erp/inventory/contracts';
import { RealEstateService } from './application/real-estate.service.js';

export const REAL_ESTATE_DATASETS: DatasetDef[] = [{
  code: 'real_estate.installments', label: 'Cuotas de arriendos y ventas', description: 'Cánones y cuotas con su factura, por contrato y propiedad', permission: 'real_estate.report.read', dateField: 'dueDate',
  sql: `select i.due_date as "dueDate", case i.contract_kind when 'lease' then 'Arriendo' else 'Venta' end as "kind", coalesce(l.number, s.number) as "contract",
    p.code as "propertyCode", p.name as "property", c.legal_name as "customer", i.seq as "seq", i.amount as "amount", i.principal as "principal", i.interest as "interest",
    i.status as "status", i.invoice_number as "invoice", i.late_fee_amount as "lateFee"
    from real_estate.installment i left join real_estate.lease l on l.id = i.contract_id and i.contract_kind = 'lease'
    left join real_estate.sale_contract s on s.id = i.contract_id and i.contract_kind = 'sale' join real_estate.property p on p.id = coalesce(l.property_id, s.property_id)
    join core.party c on c.id = coalesce(l.tenant_id, s.buyer_id) where i.status <> 'cancelled'`,
  fields: [
    { key: 'dueDate', label: 'Vencimiento', type: 'date' }, { key: 'kind', label: 'Tipo de contrato', type: 'text' }, { key: 'contract', label: 'Contrato', type: 'text' },
    { key: 'propertyCode', label: 'Código de propiedad', type: 'text' }, { key: 'property', label: 'Propiedad', type: 'text' }, { key: 'customer', label: 'Inquilino / comprador', type: 'text' },
    { key: 'seq', label: 'Cuota', type: 'number' }, { key: 'amount', label: 'Valor', type: 'money', aggregate: 'sum' }, { key: 'principal', label: 'Capital', type: 'money', aggregate: 'sum' },
    { key: 'interest', label: 'Intereses', type: 'money', aggregate: 'sum' }, { key: 'status', label: 'Estado', type: 'text' }, { key: 'invoice', label: 'Factura', type: 'text' },
    { key: 'lateFee', label: 'Mora', type: 'money', aggregate: 'sum' },
  ],
  assistant: {
    topic: 'cuotas inmobiliarias', description: 'Cánones de arriendo y cuotas de venta de inmuebles: valores, intereses, mora y estado por contrato, propiedad o inquilino.',
    measures: [{ field: 'amount', label: 'Valor de las cuotas' }, { field: 'interest', label: 'Intereses' }, { field: 'lateFee', label: 'Mora' }],
    documents: { field: 'contract', label: 'contratos' },
    groups: { propiedad: 'property', inquilino: 'customer', contrato: 'contract', tipo: 'kind', estado: 'status', mes: 'dueDate' },
    search: ['customer', 'property', 'propertyCode', 'contract', 'status', 'kind'],
  },
}];

@Injectable()
export class OccupancyWidget implements WidgetProvider {
  constructor(private readonly re: RealEstateService, private readonly db: DbService) {}
  async load(): Promise<WidgetData> {
    const o = await this.re.occupancy();
    const [late] = (await this.db.q.execute(sql`select count(*)::int as n from real_estate.installment where status = 'invoiced' and due_date < current_date`)).rows as Array<{ n: number }>;
    return { kind: 'kpi', format: 'pct', value: o.occupancyPct, caption: `${o.rented} de ${o.units - o.sold} unidades arrendadas · renta mensual ${new Intl.NumberFormat('es-EC', { style: 'currency', currency: 'USD' }).format(Number(o.monthlyRentRoll))}${late!.n ? ` · ${late!.n} cuota(s) facturada(s) vencida(s)` : ''}`,
      link: '/real-estate/properties' };
  }
}

/** Example portfolio: a building with two apartments, a house for sale, the rent service and a tenant. */
@Injectable()
export class RealEstateSample implements SampleDataProvider {
  constructor(private readonly core: CoreSampleData, private readonly ports: PortRegistryService, private readonly re: RealEstateService) {}
  async load() {
    await this.core.load();
    const inv = await this.ports.resolve(InventoryPortToken);
    await inv.ensureProduct({ code: 'ARR-EJ', name: 'Arriendo de vivienda (ejemplo)', type: 'service', uomCode: 'UND', saleTaxCode: 'IVA0' });
    await inv.ensureProduct({ code: 'MORA-EJ', name: 'Recargo por mora (ejemplo)', type: 'service', uomCode: 'UND', saleTaxCode: 'IVA0' });
    const b = await this.re.saveProperty(null, { code: 'ED-EJ', name: 'Edificio de ejemplo', kind: 'building', address: 'Av. Principal 100' });
    await this.re.saveProperty(null, { code: 'EJ-101', name: 'Departamento 101', kind: 'apartment', parentId: b.id, area: '85', bedrooms: 2, bathrooms: '2', rentPrice: '650' });
    await this.re.saveProperty(null, { code: 'EJ-102', name: 'Departamento 102', kind: 'apartment', parentId: b.id, area: '95', bedrooms: 3, bathrooms: '2', rentPrice: '750' });
    await this.re.saveProperty(null, { code: 'CASA-EJ', name: 'Casa de ejemplo', kind: 'house', area: '160', bedrooms: 3, bathrooms: '3', listPrice: '85000' });
  }
}
