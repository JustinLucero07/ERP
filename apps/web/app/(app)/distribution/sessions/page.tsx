'use client';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Badge, EmptyState, PageHeader, Section, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { get } from '@/lib/api';
import type { SessionDetail } from '@/lib/distribution';
import { fmtMoney } from '@/lib/format';
import { formatDateTime } from '@/lib/utils';
import { PAY_METHODS } from '@/lib/verticals';

export default function SessionsPage() {
  const q = useQuery({ queryKey: ['pos-sessions'], queryFn: () => get<SessionDetail[]>('/distribution/pos/sessions') });
  const [sel, setSel] = useState<string | null>(null);
  return (
    <>
      <PageHeader title="Turnos de caja" description="Apertura, ventas por medio de pago y arqueo de cada turno, con sobrantes y faltantes." />
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={q.data ?? []} onRowClick={(s) => setSel(s.id)} selectedId={sel} empty={<EmptyState title="Sin turnos" />} columns={[
          { key: 't', header: 'Terminal', cell: (s) => s.terminalName }, { key: 'u', header: 'Cajero', cell: (s) => s.userName },
          { key: 'o', header: 'Apertura', cell: (s) => formatDateTime(s.openedAt) }, { key: 'c', header: 'Cierre', cell: (s) => (s.closedAt ? formatDateTime(s.closedAt) : '—') },
          { key: 'v', header: 'Ventas', cell: (s) => fmtMoney(s.totals?.total ?? null), align: 'right' },
          { key: 'd', header: 'Diferencia', cell: (s) => (s.difference === null ? '—' : <span className={Number(s.difference) < 0 ? 'text-danger' : Number(s.difference) > 0 ? 'text-warn' : 'text-ok'}>{fmtMoney(s.difference)}</span>), align: 'right' },
          { key: 's', header: '', cell: (s) => <Badge tone={s.status === 'open' ? 'primary' : 'neutral'}>{s.status === 'open' ? 'Abierto' : 'Cerrado'}</Badge> },
        ]} />
      )}
      {sel && <SessionSheet id={sel} onClose={() => setSel(null)} />}
    </>
  );
}

function SessionSheet({ id, onClose }: { id: string; onClose(): void }) {
  const q = useQuery({ queryKey: ['pos-session', id], queryFn: () => get<SessionDetail>(`/distribution/pos/sessions/${id}`) });
  const s = q.data;
  return (
    <Sheet open onClose={onClose} wide title={s ? `Turno · ${s.terminalName}` : 'Turno'} description={s ? `${s.userName} · ${formatDateTime(s.openedAt)}${s.closedAt ? ` → ${formatDateTime(s.closedAt)}` : ''}` : undefined}>
      {!s ? <Spinner /> : (
        <div className="flex flex-col gap-4">
          <Section title={s.status === 'closed' ? 'Cierre (reporte Z)' : 'Resumen parcial (reporte X)'}>
            <dl className="grid grid-cols-4 gap-3 text-base">
              <div><dt className="text-sm text-ink-soft">Fondo inicial</dt><dd className="num">{fmtMoney(s.openingAmount)}</dd></div>
              {Object.entries(s.live.byMethod).map(([m, v]) => <div key={m}><dt className="text-sm text-ink-soft">{PAY_METHODS[m] ?? m}</dt><dd className="num">{fmtMoney(v)}</dd></div>)}
              <div><dt className="text-sm text-ink-soft">Efectivo esperado</dt><dd className="num">{fmtMoney(s.expectedCash ?? s.expectedCashNow)}</dd></div>
              {s.countedAmount !== null && <div><dt className="text-sm text-ink-soft">Contado</dt><dd className="num">{fmtMoney(s.countedAmount)}</dd></div>}
              {s.difference !== null && <div><dt className="text-sm text-ink-soft">Diferencia</dt><dd className={`num font-medium ${Number(s.difference) < 0 ? 'text-danger' : ''}`}>{fmtMoney(s.difference)}</dd></div>}
            </dl>
            {s.notes && <p className="mt-2 text-ink-soft">{s.notes}</p>}
          </Section>
          <DataTable rows={s.sales} empty={<EmptyState title="Sin ventas" />} columns={[
            { key: 'h', header: 'Hora', cell: (x) => formatDateTime(x.createdAt), className: 'w-40' },
            { key: 'f', header: 'Factura', cell: (x) => <a className="num text-primary hover:underline" href={`/sales/invoices?id=${x.invoiceId}`}>{x.invoiceNumber}</a> },
            { key: 'c', header: 'Cliente', cell: (x) => x.customerName }, { key: 'p', header: 'Pago', cell: (x) => x.payments.map((p) => `${PAY_METHODS[p.method] ?? p.method} ${fmtMoney(p.amount)}`).join(' + ') },
            { key: 't', header: 'Total', cell: (x) => fmtMoney(x.total), align: 'right' }, { key: 'v', header: 'Vuelto', cell: (x) => fmtMoney(x.changeAmount), align: 'right' },
          ]} />
        </div>
      )}
    </Sheet>
  );
}
