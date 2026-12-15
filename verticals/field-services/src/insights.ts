import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { DatasetDef, SampleDataProvider, WidgetData, WidgetProvider } from '@erp/module-sdk';
import { companyToday, CoreSampleData, DbService, PortRegistryService } from '@erp/core';
import { InventoryPortToken } from '@erp/inventory/contracts';
import { FieldService } from './application/field.service.js';

export const FIELD_DATASETS: DatasetDef[] = [{
  code: 'field_services.work_orders', label: 'Órdenes de trabajo', description: 'Visitas con horas, insumos y costo por cliente', permission: 'field_services.report.read', dateField: 'date',
  sql: `select (w.scheduled_start at time zone (select timezone from core.company where id = w.company_id))::date as "date", w.number as "number", c.legal_name as "customer",
    ct.number as "contract", w.status as "status", w.labor_hours as "hours", w.supplies_cost as "supplies", w.labor_cost as "labor", w.supplies_cost + w.labor_cost as "cost",
    w.billable_amount as "extraBilled" from field_services.work_order w join core.party c on c.id = w.customer_id left join field_services.contract ct on ct.id = w.contract_id`,
  fields: [
    { key: 'date', label: 'Fecha', type: 'date' }, { key: 'number', label: 'Orden', type: 'text' }, { key: 'customer', label: 'Cliente', type: 'text' }, { key: 'contract', label: 'Contrato', type: 'text' },
    { key: 'status', label: 'Estado', type: 'text' }, { key: 'hours', label: 'Horas', type: 'number', aggregate: 'sum' }, { key: 'supplies', label: 'Insumos', type: 'money', aggregate: 'sum' },
    { key: 'labor', label: 'Mano de obra', type: 'money', aggregate: 'sum' }, { key: 'cost', label: 'Costo total', type: 'money', aggregate: 'sum' },
    { key: 'extraBilled', label: 'Facturado adicional', type: 'money', aggregate: 'sum' },
  ],
  assistant: {
    topic: 'ordenes de trabajo', description: 'Visitas de servicio en campo: horas, insumos y costo por cliente, contrato o estado.',
    measures: [{ field: 'hours', label: 'Horas' }, { field: 'supplies', label: 'Insumos' }, { field: 'labor', label: 'Mano de obra' }, { field: 'cost', label: 'Costo total' }, { field: 'extraBilled', label: 'Facturado adicional' }],
    documents: { field: 'number', label: 'órdenes' },
    groups: { cliente: 'customer', contrato: 'contract', estado: 'status', mes: 'date' }, search: ['customer', 'contract', 'number', 'status'],
  },
}];

@Injectable()
export class FieldTodayWidget implements WidgetProvider {
  constructor(private readonly db: DbService) {}
  async load(): Promise<WidgetData> {
    const today = await companyToday(this.db);
    const r = (await this.db.q.execute(sql`select w.number, c.legal_name as customer, w.status, to_char(w.scheduled_start at time zone co.timezone, 'HH24:MI') as at,
      exists (select 1 from field_services.work_order_technician t where t.work_order_id = w.id) as assigned
      from field_services.work_order w join core.party c on c.id = w.customer_id join core.company co on co.id = w.company_id
      where (w.scheduled_start at time zone co.timezone)::date = ${today}::date and w.status <> 'cancelled' order by w.scheduled_start limit 10`)).rows as Array<{ number: string; customer: string; status: string; at: string; assigned: boolean }>;
    return { kind: 'list', empty: 'No hay visitas programadas hoy', link: '/field-services/calendar',
      items: r.map((x) => ({ label: `${x.at} · ${x.customer}`, value: x.status === 'completed' ? 'Completada' : x.status === 'in_progress' ? 'En curso' : x.assigned ? 'Programada' : 'Sin técnico',
        tone: x.status === 'completed' ? 'ok' as const : !x.assigned ? 'danger' as const : 'neutral' as const })) };
  }
}

/** Example service company: a billed service, a supply, two technicians in a crew and a checklist. */
@Injectable()
export class FieldSample implements SampleDataProvider {
  constructor(private readonly core: CoreSampleData, private readonly ports: PortRegistryService, private readonly field: FieldService) {}
  async load() {
    await this.core.load();
    const inv = await this.ports.resolve(InventoryPortToken);
    await inv.ensureProduct({ code: 'SRV-EJ-01', name: 'Servicio de mantenimiento (ejemplo)', type: 'service', uomCode: 'UND', saleTaxCode: 'IVA15', salePrice: '80' });
    await inv.ensureProduct({ code: 'INS-EJ-01', name: 'Insumo de servicio (ejemplo)', type: 'stockable', uomCode: 'UND', purchaseTaxCode: 'IVA15' });
    const a = await this.field.saveTechnician(null, { code: 'T01', party: { idType: 'national_id', idNumber: '0924567811', legalName: 'Técnico de Ejemplo Uno' }, hourlyCost: '5' });
    const b = await this.field.saveTechnician(null, { code: 'T02', party: { idType: 'national_id', idNumber: '1309876546', legalName: 'Técnico de Ejemplo Dos' }, hourlyCost: '4.5' });
    await this.field.saveCrew(null, { code: 'C1', name: 'Cuadrilla 1', technicianIds: [a.id, b.id] });
    await this.field.saveChecklist(null, { code: 'GEN', name: 'Visita estándar', items: [
      { key: 'ins', label: 'Inspección inicial', required: true }, { key: 'trab', label: 'Trabajo realizado', required: true }, { key: 'rec', label: 'Recomendaciones al cliente', required: false }] });
  }
}
