import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { DatasetDef, WidgetData, WidgetProvider } from '@erp/module-sdk';
import { companyToday, DbService } from '@erp/core';

export const PURCHASING_DATASETS: DatasetDef[] = [{
  code: 'purchasing.invoice_lines', label: 'Compras (detalle por producto)', description: 'Líneas de facturas de proveedor contabilizadas', permission: 'purchasing.invoice.read', dateField: 'date',
  sql: `select i.doc_date as "date", i.supplier_number as "number", s.legal_name as "supplier", s.id_number as "supplierId", p.code as "productCode", l.description as "description",
    cat.name as "category", l.qty as "qty", l.unit_price as "unitPrice", l.subtotal as "subtotal", l.tax_amount as "tax", l.total as "total"
    from purchasing.supplier_invoice_line l join purchasing.supplier_invoice i on i.id = l.invoice_id join core.party s on s.id = i.supplier_id
    left join inventory.product p on p.id = l.product_id left join inventory.product_category cat on cat.id = p.category_id where i.status = 'posted'`,
  fields: [
    { key: 'date', label: 'Fecha', type: 'date' }, { key: 'number', label: 'Factura del proveedor', type: 'text' }, { key: 'supplier', label: 'Proveedor', type: 'text' },
    { key: 'supplierId', label: 'Identificación', type: 'text' }, { key: 'productCode', label: 'Código', type: 'text' }, { key: 'description', label: 'Descripción', type: 'text' },
    { key: 'category', label: 'Categoría', type: 'text' }, { key: 'qty', label: 'Cantidad', type: 'number', aggregate: 'sum' }, { key: 'unitPrice', label: 'Precio unitario', type: 'money', aggregate: 'avg' },
    { key: 'subtotal', label: 'Subtotal', type: 'money', aggregate: 'sum' }, { key: 'tax', label: 'Impuestos', type: 'money', aggregate: 'sum' }, { key: 'total', label: 'Total', type: 'money', aggregate: 'sum' },
  ],
  assistant: {
    topic: 'compras', description: 'Compras a proveedores (facturas de proveedor): cuánto se compró, a quién, qué productos, por mes.',
    measures: [{ field: 'subtotal', label: 'Compras sin IVA' }, { field: 'tax', label: 'IVA' }, { field: 'total', label: 'Total con IVA' }, { field: 'qty', label: 'Unidades compradas' }],
    documents: { field: 'number', label: 'facturas de proveedor' },
    groups: { proveedor: 'supplier', producto: 'description', categoria: 'category', mes: 'date' }, search: ['supplier', 'supplierId', 'description', 'productCode', 'number'],
  },
}];

@Injectable()
export class PayablesDueWidget implements WidgetProvider {
  constructor(private readonly db: DbService) {}
  async load(): Promise<WidgetData> {
    const today = await companyToday(this.db);
    const [r] = (await this.db.q.execute(sql`select coalesce(sum(balance) filter (where due_date <= ${today}::date + 7), 0) as due, coalesce(sum(balance) filter (where due_date < ${today}::date), 0) as overdue,
      count(*) filter (where due_date <= ${today}::date + 7)::int as n from purchasing.supplier_invoice where status = 'posted' and balance > 0`)).rows as Array<{ due: string; overdue: string; n: number }>;
    const fmt = (v: string) => new Intl.NumberFormat('es-EC', { style: 'currency', currency: 'USD' }).format(Number(v));
    return { kind: 'kpi', format: 'money', value: Number(r!.due), caption: `${r!.n} factura(s) vencen en 7 días o ya vencieron (vencido: ${fmt(r!.overdue)})`, link: '/purchasing/payables' };
  }
}
