import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { DatasetDef, WidgetData, WidgetProvider } from '@erp/module-sdk';
import { companyToday, DbService } from '@erp/core';

/** Last day of a month given as YYYY-MM. */
const monthEnd = (ym: string) => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).toISOString().slice(0, 10);

const rows = async <T>(db: DbService, q: ReturnType<typeof sql>) => (await db.q.execute(q)).rows as T[];

export const SALES_DATASETS: DatasetDef[] = [
  {
    code: 'sales.invoice_lines', label: 'Ventas (detalle por producto)', description: 'Líneas de facturas emitidas, con costo y margen', permission: 'sales.invoice.read', dateField: 'date',
    sql: `select i.doc_date as "date", i.number as "number", c.legal_name as "customer", c.id_number as "customerId", b.name as "branch",
      coalesce(p.code, l.code) as "productCode", l.description as "product", cat.name as "category", l.qty as "qty", l.unit_price as "unitPrice",
      l.subtotal as "subtotal", l.tax_amount as "tax", l.total as "total", l.cost_amount as "cost", l.subtotal - coalesce(l.cost_amount, 0) as "margin", i.payment_method as "paymentMethod"
      from sales.invoice_line l join sales.invoice i on i.id = l.invoice_id join core.party c on c.id = i.customer_id join core.branch b on b.id = i.branch_id
      left join inventory.product p on p.id = l.product_id left join inventory.product_category cat on cat.id = p.category_id where i.status = 'posted'`,
    fields: [
      { key: 'date', label: 'Fecha', type: 'date' }, { key: 'number', label: 'Factura', type: 'text' }, { key: 'customer', label: 'Cliente', type: 'text' },
      { key: 'customerId', label: 'Identificación del cliente', type: 'text' }, { key: 'branch', label: 'Sucursal', type: 'text' }, { key: 'productCode', label: 'Código', type: 'text' },
      { key: 'product', label: 'Producto', type: 'text' }, { key: 'category', label: 'Categoría', type: 'text' }, { key: 'qty', label: 'Cantidad', type: 'number', aggregate: 'sum' },
      { key: 'unitPrice', label: 'Precio unitario', type: 'money', aggregate: 'avg' }, { key: 'subtotal', label: 'Subtotal', type: 'money', aggregate: 'sum' },
      { key: 'tax', label: 'Impuestos', type: 'money', aggregate: 'sum' }, { key: 'total', label: 'Total', type: 'money', aggregate: 'sum' },
      { key: 'cost', label: 'Costo', type: 'money', aggregate: 'sum' }, { key: 'margin', label: 'Margen', type: 'money', aggregate: 'sum' }, { key: 'paymentMethod', label: 'Forma de pago', type: 'text' },
    ],
    assistant: {
      topic: 'ventas', description: 'Ventas facturadas: cuánto se vendió, a qué clientes, qué productos, por mes.',
      measures: [{ field: 'subtotal', label: 'Ventas sin IVA' }, { field: 'tax', label: 'IVA' }, { field: 'total', label: 'Total facturado con IVA' }, { field: 'qty', label: 'Unidades vendidas' }, { field: 'margin', label: 'Margen bruto' }],
      documents: { field: 'number', label: 'facturas' },
      groups: { cliente: 'customer', producto: 'product', categoria: 'category', mes: 'date', sucursal: 'branch', forma_de_pago: 'paymentMethod', factura: 'number' },
      search: ['customer', 'product', 'productCode', 'number', 'category'],
    },
  },
  {
    code: 'sales.receivables', label: 'Cartera de clientes', description: 'Facturas con saldo pendiente y días de vencimiento', permission: 'sales.receivable.read', dateField: 'dueDate',
    sql: `select c.legal_name as "customer", c.id_number as "customerId", i.number as "number", i.doc_date as "date", i.due_date as "dueDate", i.total as "total", i.paid_amount as "paid",
      i.credited_amount as "credited", i.balance as "balance", case when current_date > i.due_date then i.balance else 0 end as "overdue", greatest(0, current_date - i.due_date) as "daysOverdue",
      case when current_date <= i.due_date then 'Por vencer' when current_date - i.due_date <= 30 then '1 a 30 días' when current_date - i.due_date <= 60 then '31 a 60 días'
           when current_date - i.due_date <= 90 then '61 a 90 días' else 'Más de 90 días' end as "bucket"
      from sales.invoice i join core.party c on c.id = i.customer_id where i.status = 'posted' and i.balance > 0`,
    fields: [
      { key: 'customer', label: 'Cliente', type: 'text' }, { key: 'customerId', label: 'Identificación', type: 'text' }, { key: 'number', label: 'Factura', type: 'text' },
      { key: 'date', label: 'Fecha', type: 'date' }, { key: 'dueDate', label: 'Vencimiento', type: 'date' }, { key: 'total', label: 'Total', type: 'money', aggregate: 'sum' },
      { key: 'paid', label: 'Cobrado', type: 'money', aggregate: 'sum' }, { key: 'credited', label: 'Notas de crédito', type: 'money', aggregate: 'sum' },
      { key: 'balance', label: 'Saldo', type: 'money', aggregate: 'sum' }, { key: 'overdue', label: 'Saldo vencido', type: 'money', aggregate: 'sum' }, { key: 'daysOverdue', label: 'Días vencida', type: 'number', aggregate: 'max' },
      { key: 'bucket', label: 'Antigüedad', type: 'text' },
    ],
    assistant: {
      topic: 'cartera', description: 'Cuentas por cobrar: cuánto deben los clientes, facturas pendientes y vencidas.',
      measures: [{ field: 'balance', label: 'Saldo por cobrar' }, { field: 'overdue', label: 'Saldo vencido (atrasado)' }], row: ['balance', 'overdue'],
      documents: { field: 'number', label: 'facturas pendientes' }, defaultGroup: 'cliente',
      groups: { cliente: 'customer', antiguedad: 'bucket', factura: 'number' },
      search: ['customer', 'customerId', 'number'], snapshot: true,
    },
  },
];

@Injectable()
export class SalesMonthWidget implements WidgetProvider {
  constructor(private readonly db: DbService) {}
  async load(): Promise<WidgetData> {
    const today = await companyToday(this.db);
    const [r] = await rows<{ cur: string; prev: string }>(this.db, sql`select
      coalesce(sum(subtotal - credited_amount * subtotal / nullif(total, 0)) filter (where doc_date >= date_trunc('month', ${today}::date)), 0) as cur,
      coalesce(sum(subtotal - credited_amount * subtotal / nullif(total, 0)) filter (where doc_date >= date_trunc('month', ${today}::date) - interval '1 month'
        and doc_date <= ${today}::date - interval '1 month'), 0) as prev
      from sales.invoice where status = 'posted' and doc_date >= date_trunc('month', ${today}::date) - interval '1 month'`);
    return { kind: 'kpi', format: 'money', value: Number(r!.cur), previous: Number(r!.prev), caption: 'Ventas del mes sin impuestos, frente al mismo período del mes anterior', link: '/sales/invoices' };
  }
}

@Injectable()
export class SalesTrendWidget implements WidgetProvider {
  constructor(private readonly db: DbService) {}
  async load(): Promise<WidgetData> {
    const today = await companyToday(this.db);
    const r = await rows<{ m: string; v: string }>(this.db, sql`select to_char(m, 'YYYY-MM') as m, coalesce((select sum(subtotal - credited_amount * subtotal / nullif(total, 0)) from sales.invoice
      where status = 'posted' and date_trunc('month', doc_date) = m), 0) as v from generate_series(date_trunc('month', ${today}::date) - interval '11 months', date_trunc('month', ${today}::date), interval '1 month') m order by m`);
    return { kind: 'series', format: 'money', points: r.map((x) => ({ label: x.m, value: Number(x.v), link: `/sales/invoices?from=${x.m}-01&to=${monthEnd(x.m)}&status=posted` })),
      link: '/reporting/builder?dataset=sales.invoice_lines' };
  }
}

@Injectable()
export class TopCustomersWidget implements WidgetProvider {
  constructor(private readonly db: DbService) {}
  async load(): Promise<WidgetData> {
    const today = await companyToday(this.db);
    const r = await rows<{ customer: string; invoices: number; sold: string }>(this.db, sql`select c.legal_name as customer, count(*)::int as invoices,
      round(sum(i.subtotal - i.credited_amount * i.subtotal / nullif(i.total, 0)), 2) as sold from sales.invoice i join core.party c on c.id = i.customer_id
      where i.status = 'posted' and i.doc_date >= date_trunc('year', ${today}::date) group by c.legal_name order by sold desc limit 5`);
    return { kind: 'table', columns: [{ key: 'customer', label: 'Cliente', type: 'text' }, { key: 'invoices', label: 'Facturas', type: 'number' }, { key: 'sold', label: 'Vendido', type: 'money' }], rows: r };
  }
}

@Injectable()
export class ReceivablesWidget implements WidgetProvider {
  constructor(private readonly db: DbService) {}
  async load(): Promise<WidgetData> {
    const today = await companyToday(this.db);
    const r = await rows<{ bucket: string; amount: string; n: number }>(this.db, sql`select case when ${today}::date <= due_date then '0' when ${today}::date - due_date <= 30 then '1'
      when ${today}::date - due_date <= 60 then '2' when ${today}::date - due_date <= 90 then '3' else '4' end as bucket, sum(balance) as amount, count(*)::int as n
      from sales.invoice where status = 'posted' and balance > 0 group by 1 order by 1`);
    const labels = ['Por vencer', 'Vencida 1–30 días', 'Vencida 31–60 días', 'Vencida 61–90 días', 'Vencida más de 90 días'];
    const fmt = (v: number) => new Intl.NumberFormat('es-EC', { style: 'currency', currency: 'USD' }).format(v);
    return { kind: 'list', link: '/sales/receivables', empty: 'Sin cartera pendiente',
      items: r.map((x) => ({ label: `${labels[Number(x.bucket)]} (${x.n})`, value: fmt(Number(x.amount)), tone: x.bucket === '0' ? 'ok' as const : x.bucket === '1' ? 'warn' as const : 'danger' as const })) };
  }
}
