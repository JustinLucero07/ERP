'use client';
import { Badge, EmptyState } from '@/components/ui/misc';
import { DataTable } from '@/components/ui/table';
import { fmtMoney } from '@/lib/format';
import { INST_STATUS, type Installment } from '@/lib/real-estate';
import { fmtDate } from '@/lib/verticals';

/** Rent schedule or amortization table with the invoice and balance of each installment. */
export function InstallmentsTable({ rows, kind }: { rows: Installment[]; kind: 'lease' | 'sale' }) {
  return (
    <DataTable rows={rows} empty={<EmptyState title="Sin cuotas" />} columns={[
      { key: 's', header: '#', cell: (i) => (i.seq === 0 ? 'Entrada' : i.seq), className: 'w-16' },
      { key: 'd', header: 'Vence', cell: (i) => fmtDate(i.dueDate), className: 'w-28' },
      ...(kind === 'lease'
        ? [{ key: 'p', header: 'Período', cell: (i: Installment) => (i.periodStart ? `${fmtDate(i.periodStart)} – ${fmtDate(i.periodEnd)}` : '—') }]
        : [{ key: 'c', header: 'Capital', cell: (i: Installment) => fmtMoney(i.principal), align: 'right' as const }, { key: 'in', header: 'Interés', cell: (i: Installment) => fmtMoney(i.interest), align: 'right' as const }]),
      { key: 'a', header: 'Cuota', cell: (i) => fmtMoney(i.amount), align: 'right' },
      { key: 'f', header: 'Factura', cell: (i) => (i.invoiceId ? <a className="num text-primary hover:underline" href={`/sales/invoices?id=${i.invoiceId}`}>{i.invoiceNumber}</a> : '—') },
      { key: 'b', header: 'Saldo', cell: (i) => (i.status === 'invoiced' ? <span className={Number(i.balance) > 0 && i.overdueDays > 0 ? 'text-danger' : ''}>{fmtMoney(i.balance)}</span> : '—'), align: 'right' },
      { key: 'st', header: '', cell: (i) => <span className="flex gap-1"><Badge tone={INST_STATUS[i.status]?.tone}>{i.status === 'invoiced' && Number(i.balance) === 0 ? 'Pagada' : INST_STATUS[i.status]?.label}</Badge>
        {i.overdueDays > 0 && <Badge tone="danger">{i.overdueDays} días</Badge>}{i.lateFeeAmount && <Badge tone="warn">Mora {fmtMoney(i.lateFeeAmount)}</Badge>}</span> },
    ]} />
  );
}
