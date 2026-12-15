import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { DatasetDef, SampleDataProvider, WidgetData, WidgetProvider } from '@erp/module-sdk';
import { companyToday, CoreSampleData, DbService, PartiesService, PortRegistryService } from '@erp/core';
import { InventoryPortToken } from '@erp/inventory/contracts';
import { SellersService } from './application/sellers.service.js';

export const DISTRIBUTION_DATASETS: DatasetDef[] = [{
  code: 'distribution.pos_sales', label: 'Ventas de punto de venta', description: 'Tickets por terminal, cajero y vendedor', permission: 'distribution.commission.read', dateField: 'date',
  sql: `select (s.created_at at time zone (select timezone from core.company where id = s.company_id))::date as "date", t.name as "terminal", u.full_name as "cashier",
    pp.legal_name as "seller", c.legal_name as "customer", s.invoice_number as "invoice", s.total as "total", s.change_amount as "change"
    from distribution.pos_sale s join distribution.pos_session se on se.id = s.session_id join distribution.pos_terminal t on t.id = se.terminal_id
    join core.user_account u on u.id = se.user_id join core.party c on c.id = s.customer_id left join distribution.seller sl on sl.id = s.seller_id left join core.party pp on pp.id = sl.party_id`,
  fields: [
    { key: 'date', label: 'Fecha', type: 'date' }, { key: 'terminal', label: 'Terminal', type: 'text' }, { key: 'cashier', label: 'Cajero', type: 'text' }, { key: 'seller', label: 'Vendedor', type: 'text' },
    { key: 'customer', label: 'Cliente', type: 'text' }, { key: 'invoice', label: 'Factura', type: 'text' }, { key: 'total', label: 'Total', type: 'money', aggregate: 'sum' },
    { key: 'change', label: 'Vuelto', type: 'money', aggregate: 'sum' },
  ],
  assistant: {
    topic: 'ventas de caja', description: 'Tickets del punto de venta por terminal, cajero, vendedor o cliente.',
    measures: [{ field: 'total', label: 'Total cobrado' }], documents: { field: 'invoice', label: 'tickets' },
    groups: { terminal: 'terminal', cajero: 'cashier', vendedor: 'seller', cliente: 'customer', mes: 'date' }, search: ['customer', 'seller', 'cashier', 'terminal', 'invoice'],
  },
}];

@Injectable()
export class PosTodayWidget implements WidgetProvider {
  constructor(private readonly db: DbService) {}
  async load(): Promise<WidgetData> {
    const today = await companyToday(this.db);
    const [r] = (await this.db.q.execute(sql`select coalesce(sum(s.total), 0) as total, count(*)::int as n,
      (select count(*)::int from distribution.pos_session where status = 'open') as open from distribution.pos_sale s join core.company co on co.id = s.company_id
      where (s.created_at at time zone co.timezone)::date = ${today}::date`)).rows as Array<{ total: string; n: number; open: number }>;
    return { kind: 'kpi', format: 'money', value: Number(r!.total), caption: `${r!.n} ticket(s) hoy · ${r!.open} turno(s) de caja abierto(s)`, link: '/distribution/sessions' };
  }
}

/** Example store: products with barcode, the final consumer and a commission plan. */
@Injectable()
export class DistributionSample implements SampleDataProvider {
  constructor(private readonly core: CoreSampleData, private readonly ports: PortRegistryService, private readonly parties: PartiesService, private readonly sellers: SellersService) {}
  async load() {
    await this.core.load();
    const inv = await this.ports.resolve(InventoryPortToken);
    await inv.ensureProduct({ code: 'PRD-EJ-01', name: 'Producto de ejemplo A', type: 'stockable', uomCode: 'UND', saleTaxCode: 'IVA15', purchaseTaxCode: 'IVA15', salePrice: '4.50', barcode: '7860000000011' });
    await inv.ensureProduct({ code: 'PRD-EJ-02', name: 'Producto de ejemplo B', type: 'stockable', uomCode: 'UND', saleTaxCode: 'IVA15', purchaseTaxCode: 'IVA15', salePrice: '9.90', barcode: '7860000000028' });
    await this.parties.create({ kind: 'person', idType: 'final_consumer', idNumber: '9999999999999', legalName: 'CONSUMIDOR FINAL', roles: ['customer'] }).catch(() => undefined);
    await this.sellers.savePlan(null, { code: 'STD', name: 'Comisión estándar', basis: 'invoiced', defaultRate: '3', rules: [] });
  }
}
