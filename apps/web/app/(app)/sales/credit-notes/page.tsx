'use client';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { DocStatus } from '@/components/doc-status';
import { EdocPanel } from '@/components/edoc-panel';
import { EntriesPanel } from '@/components/entries-panel';
import { EmptyState, PageHeader, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { get } from '@/lib/api';
import { fmtMoney, fmtQty } from '@/lib/format';
import { formatDate } from '@/lib/utils';

interface Row { id: string; number: string; docDate: string; status: string; total: string; reason: string; invoiceId: string; customerName: string; unapplied: string }
interface Note { id: string; number: string; docDate: string; reason: string; invoiceId: string; invoiceNumber: string; customerName: string; returnStock: boolean; subtotal: string; taxTotal: string; total: string; applied: string; unapplied: string;
  lines: Array<{ id: string; description: string; qty: string; unitPrice: string; subtotal: string }> }

function CreditNotesPage() {
  const params = useSearchParams();
  const [sel, setSel] = useState<string | null>(params.get('id'));
  const q = useQuery({ queryKey: ['credit-notes'], queryFn: () => get<Row[]>('/sales/credit-notes') });
  return (
    <>
      <PageHeader title="Notas de crédito" description="Devoluciones, descuentos y correcciones sobre facturas emitidas. Se crean desde la factura; reducen su saldo y lo excedente queda a favor del cliente." />
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={q.data ?? []} onRowClick={(r) => setSel(r.id)} selectedId={sel} empty={<EmptyState title="Sin notas de crédito">Ábralas desde una factura emitida.</EmptyState>} columns={[
          { key: 'n', header: 'Número', cell: (r) => <span className="num font-medium">{r.number}</span>, className: 'w-44' },
          { key: 'c', header: 'Cliente', cell: (r) => r.customerName },
          { key: 'd', header: 'Fecha', cell: (r) => <span className="num">{formatDate(r.docDate)}</span> },
          { key: 'r', header: 'Motivo', cell: (r) => r.reason },
          { key: 't', header: 'Total', cell: (r) => fmtMoney(r.total), align: 'right' },
          { key: 'u', header: 'A favor del cliente', cell: (r) => (Number(r.unapplied) ? fmtMoney(r.unapplied) : '—'), align: 'right' },
          { key: 's', header: 'Estado', cell: (r) => <DocStatus status={r.status === 'posted' ? 'issued' : r.status} />, className: 'w-32' },
        ]} />
      )}
      {sel && <NoteSheet id={sel} onClose={() => setSel(null)} />}
    </>
  );
}
export default function Page() { return <Suspense><CreditNotesPage /></Suspense>; }

function NoteSheet({ id, onClose }: { id: string; onClose(): void }) {
  const n = useQuery({ queryKey: ['credit-note', id], queryFn: () => get<Note>(`/sales/credit-notes/${id}`) });
  const d = n.data;
  return (
    <Sheet open onClose={onClose} wide title={`Nota de crédito ${d?.number ?? ''}`} description={d ? `${d.customerName} · ${formatDate(d.docDate)}` : undefined}>
      {!d ? <Spinner /> : (
        <>
          <EdocPanel sourceId={d.id} />
          <p className="mb-3 text-base">Modifica la factura <Link className="num underline" href={`/sales/invoices?id=${d.invoiceId}`}>{d.invoiceNumber}</Link> · {d.reason}{d.returnStock ? ' · con devolución a bodega' : ''}</p>
          <DataTable rows={d.lines} columns={[
            { key: 'd', header: 'Descripción', cell: (l) => l.description },
            { key: 'q', header: 'Cantidad', cell: (l) => fmtQty(l.qty), align: 'right' },
            { key: 'p', header: 'Precio', cell: (l) => fmtMoney(l.unitPrice), align: 'right' },
            { key: 's', header: 'Subtotal', cell: (l) => fmtMoney(l.subtotal), align: 'right' },
          ]} />
          <dl className="num ml-auto mt-3 grid w-72 grid-cols-[auto_8rem] gap-x-4 text-right">
            <dt className="text-ink-soft">Subtotal</dt><dd>{fmtMoney(d.subtotal)}</dd><dt className="text-ink-soft">IVA</dt><dd>{fmtMoney(d.taxTotal)}</dd>
            <dt className="font-semibold">Total</dt><dd className="font-semibold">{fmtMoney(d.total)}</dd>
            <dt className="text-ink-soft">Aplicado a la factura</dt><dd>{fmtMoney(d.applied)}</dd><dt className="text-ink-soft">A favor del cliente</dt><dd>{fmtMoney(d.unapplied)}</dd>
          </dl>
          <EntriesPanel sourceId={d.id} />
        </>
      )}
    </Sheet>
  );
}
