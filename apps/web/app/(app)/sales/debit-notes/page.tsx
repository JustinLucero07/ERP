'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { VoidButton } from '@/components/doc-sheet';
import { DocStatus } from '@/components/doc-status';
import { EdocPanel } from '@/components/edoc-panel';
import { EntriesPanel } from '@/components/entries-panel';
import { Alert, EmptyState, PageHeader, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { ApiError, get, post } from '@/lib/api';
import { fmtMoney } from '@/lib/format';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { formatDate } from '@/lib/utils';

interface Row { id: string; number: string; docDate: string; status: string; total: string; reason: string; invoiceId: string; invoiceNumber: string; customerName: string }
interface Note extends Row { subtotal: string; taxTotal: string; voidReason: string | null; lines: Array<{ id: string; description: string; amount: string; subtotal: string }> }

function DebitNotesPage() {
  const params = useSearchParams();
  const [sel, setSel] = useState<string | null>(params.get('id'));
  const q = useQuery({ queryKey: ['debit-notes'], queryFn: () => get<Row[]>('/sales/debit-notes') });
  return (
    <>
      <PageHeader title="Notas de débito" description="Cargos posteriores a una factura emitida: intereses por mora, gastos de cobranza o diferencias de precio. Se emiten desde la factura y se suman a su saldo." />
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={q.data ?? []} onRowClick={(r) => setSel(r.id)} selectedId={sel} empty={<EmptyState title="Sin notas de débito">Emítalas desde una factura (botón «Nota de débito»).</EmptyState>} columns={[
          { key: 'n', header: 'Número', cell: (r) => <span className="num font-medium">{r.number}</span>, className: 'w-44' },
          { key: 'c', header: 'Cliente', cell: (r) => r.customerName },
          { key: 'f', header: 'Factura', cell: (r) => <span className="num">{r.invoiceNumber}</span> },
          { key: 'd', header: 'Fecha', cell: (r) => <span className="num">{formatDate(r.docDate)}</span> },
          { key: 'r', header: 'Motivo', cell: (r) => r.reason },
          { key: 't', header: 'Total', cell: (r) => fmtMoney(r.total), align: 'right' },
          { key: 's', header: 'Estado', cell: (r) => <DocStatus status={r.status === 'posted' ? 'issued' : r.status} />, className: 'w-32' },
        ]} />
      )}
      {sel && <NoteSheet id={sel} onClose={() => setSel(null)} />}
    </>
  );
}
export default function Page() { return <Suspense><DebitNotesPage /></Suspense>; }

function NoteSheet({ id, onClose }: { id: string; onClose(): void }) {
  const { can } = useSession();
  const toast = useToast();
  const errorText = useErrorText();
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const n = useQuery({ queryKey: ['debit-note', id], queryFn: () => get<Note>(`/sales/debit-notes/${id}`) });
  const d = n.data;
  const voidIt = async (reason: string) => {
    setError(null);
    try {
      await post(`/sales/debit-notes/${id}/void`, { reason });
      toast('Nota de débito anulada en el ERP');
      await Promise.all([n.refetch(), qc.invalidateQueries({ queryKey: ['debit-notes'] }), qc.invalidateQueries({ queryKey: ['edoc-for'] })]);
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  return (
    <Sheet open onClose={onClose} wide title={`Nota de débito ${d?.number ?? ''}`} description={d ? `${d.customerName} · ${formatDate(d.docDate)}${d.voidReason ? ` · Anulada: ${d.voidReason}` : ''}` : undefined}
      footer={d?.status === 'posted' && can('sales.invoice.post') ? <VoidButton onVoid={voidIt} /> : undefined}>
      {!d ? <Spinner /> : (
        <>
          {error && <div className="mb-3"><Alert>{error}</Alert></div>}
          <EdocPanel sourceId={d.id} />
          <p className="mb-3 text-base">Modifica la factura <Link className="num underline" href={`/sales/invoices?id=${d.invoiceId}`}>{d.invoiceNumber}</Link> · {d.reason}</p>
          <DataTable rows={d.lines} columns={[
            { key: 'd', header: 'Cargo', cell: (l) => l.description },
            { key: 's', header: 'Valor', cell: (l) => fmtMoney(l.subtotal), align: 'right' },
          ]} />
          <dl className="num ml-auto mt-3 grid w-72 grid-cols-[auto_8rem] gap-x-4 text-right">
            <dt className="text-ink-soft">Subtotal</dt><dd>{fmtMoney(d.subtotal)}</dd><dt className="text-ink-soft">IVA</dt><dd>{fmtMoney(d.taxTotal)}</dd>
            <dt className="font-semibold">Total</dt><dd className="font-semibold">{fmtMoney(d.total)}</dd>
          </dl>
          <EntriesPanel sourceId={d.id} />
        </>
      )}
    </Sheet>
  );
}
