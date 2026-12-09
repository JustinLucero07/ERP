'use client';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { EdocActions, EdocBadge } from '@/components/edoc-panel';
import { Field, Input, Select } from '@/components/ui/field';
import { EmptyState, PageHeader, Section, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { get } from '@/lib/api';
import { fmtMoney } from '@/lib/format';
import { EDOC_STATUS, EDOC_TYPES, type Edoc } from '@/lib/sales';
import { cn, formatDate, formatDateTime } from '@/lib/utils';

const SOURCE_LINK: Record<string, (id: string) => string> = {
  'sales.invoice': (id) => `/sales/invoices?id=${id}`, 'sales.credit_note': (id) => `/sales/credit-notes?id=${id}`, 'sales.debit_note': (id) => `/sales/debit-notes?id=${id}`,
  'purchasing.withholding': (id) => `/purchasing/invoices?id=${id}`, 'purchasing.purchase_settlement': (id) => `/purchasing/invoices?id=${id}`, 'ec.waybill': (id) => `/ec/waybills?id=${id}`,
};
const STAGE: Record<string, string> = { validation: 'Validación', reception: 'Recepción SRI', authorization: 'Autorización SRI', email: 'Correo' };

function DocumentsPage() {
  const params = useSearchParams();
  const [sel, setSel] = useState<string | null>(params.get('id'));
  const [f, setF] = useState({ status: params.get('status') ?? '', docType: '', search: '' });
  const summary = useQuery({ queryKey: ['edocs', 'summary'], queryFn: () => get<Record<string, number>>('/ec/documents/summary'), refetchInterval: 10_000 });
  const q = useQuery({ queryKey: ['edocs', f], queryFn: () => get<Edoc[]>('/ec/documents', { status: f.status || undefined, docType: f.docType || undefined, search: f.search || undefined }), refetchInterval: 10_000 });
  return (
    <>
      <PageHeader title="Comprobantes electrónicos" description="Facturas, notas de crédito y débito, liquidaciones de compra, guías de remisión y retenciones enviadas al SRI. Se firman y envían solos al emitir; aquí ve su estado, reintenta los pendientes y descarga XML y RIDE." />
      <div className="mb-4 flex flex-wrap gap-2">
        {Object.entries(EDOC_STATUS).map(([k, s]) => (
          <button key={k} type="button" onClick={() => setF({ ...f, status: f.status === k ? '' : k })}
            className={cn('rounded-lg border px-3 py-2 text-left', f.status === k ? 'border-ink bg-surface' : 'border-line bg-surface/60 hover:border-ink-faint')}>
            <p className="text-sm text-ink-soft">{s.label}</p>
            <p className={cn('num text-lg font-semibold', (k === 'rejected' || k === 'error') && (summary.data?.[k] ?? 0) > 0 && 'text-danger')}>{summary.data?.[k] ?? 0}</p>
          </button>
        ))}
      </div>
      <div className="mb-3 grid max-w-3xl grid-cols-3 gap-3">
        <Field label="Tipo">{(p) => <Select {...p} value={f.docType} onChange={(e) => setF({ ...f, docType: e.target.value })}><option value="">Todos</option>{Object.entries(EDOC_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>}</Field>
        <Field label="Buscar" className="col-span-2">{(p) => <Input {...p} placeholder="Número, cliente, identificación o clave de acceso" value={f.search} onChange={(e) => setF({ ...f, search: e.target.value })} />}</Field>
      </div>
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={q.data ?? []} onRowClick={(r) => setSel(r.id)} selectedId={sel} empty={<EmptyState title="Sin comprobantes electrónicos">Se crean al emitir facturas, notas de crédito o retenciones.</EmptyState>} columns={[
          { key: 't', header: 'Tipo', cell: (r) => EDOC_TYPES[r.docType] ?? r.docType, className: 'w-36' },
          { key: 'n', header: 'Número', cell: (r) => <span className="num font-medium">{r.number}</span>, className: 'w-44' },
          { key: 'd', header: 'Emisión', cell: (r) => <span className="num">{formatDate(r.issueDate)}</span> },
          { key: 'r', header: 'Receptor', cell: (r) => <>{r.recipientName}<span className="num ml-2 text-sm text-ink-faint">{r.recipientIdNumber}</span></> },
          { key: 'v', header: 'Total', cell: (r) => fmtMoney(r.total), align: 'right' },
          { key: 'm', header: 'Último mensaje', cell: (r) => <span className="line-clamp-1 text-sm text-ink-soft">{r.status === 'authorized' ? (r.emailedAt ? 'Enviado al receptor' : '') : r.lastMessage ?? ''}</span> },
          { key: 's', header: 'Estado', cell: (r) => <EdocBadge status={r.status} />, className: 'w-44' },
        ]} />
      )}
      {sel && <DocSheet id={sel} onClose={() => setSel(null)} />}
    </>
  );
}
export default function Page() { return <Suspense><DocumentsPage /></Suspense>; }

function DocSheet({ id, onClose }: { id: string; onClose(): void }) {
  const q = useQuery({ queryKey: ['edocs', 'one', id], queryFn: () => get<Edoc>(`/ec/documents/${id}`),
    refetchInterval: (s) => (s.state.data && ['pending', 'signed', 'sent'].includes(s.state.data.status) ? 2500 : false) });
  const d = q.data;
  return (
    <Sheet open onClose={onClose} wide title={d ? `${EDOC_TYPES[d.docType]} ${d.number}` : 'Comprobante'} description={d ? `${d.recipientName ?? ''} · ${fmtMoney(d.total)}` : undefined}>
      {!d ? <Spinner /> : (
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-3"><EdocBadge status={d.status} /><span className="text-sm text-ink-soft">Ambiente {d.environment === '2' ? 'producción' : 'pruebas'} · {d.attempts} envío(s)</span></div>
          <dl className="grid grid-cols-[12rem_1fr] gap-y-1 text-base">
            <dt className="text-ink-soft">Clave de acceso</dt><dd className="num break-all">{d.accessKey}</dd>
            <dt className="text-ink-soft">Autorización</dt><dd className="num break-all">{d.authorizationNumber ?? '—'}{d.authorizedAt ? ` · ${formatDateTime(d.authorizedAt)}` : ''}</dd>
            <dt className="text-ink-soft">Receptor</dt><dd>{d.recipientName} · <span className="num">{d.recipientIdNumber}</span>{d.recipientEmail ? ` · ${d.recipientEmail}` : ''}</dd>
            <dt className="text-ink-soft">Correo</dt><dd>{d.emailedAt ? `Enviado a ${d.emailedTo} el ${formatDateTime(d.emailedAt)}` : 'No enviado'}</dd>
            <dt className="text-ink-soft">Documento de origen</dt><dd>{SOURCE_LINK[d.sourceEntity] ? <Link className="underline" href={SOURCE_LINK[d.sourceEntity]!(d.sourceId)}>Abrir</Link> : d.sourceEntity}</dd>
          </dl>
          <EdocActions doc={d} onChanged={() => void q.refetch()} />
          <Section title="Historial con el SRI">
            {!d.messages?.length ? <p className="text-ink-soft">Sin mensajes.</p> : (
              <ol className="flex flex-col gap-2">
                {[...d.messages].reverse().map((m, i) => (
                  <li key={i} className="rounded-md border border-line px-3 py-2">
                    <p className="text-sm text-ink-soft">{formatDateTime(m.at)} · {STAGE[m.stage] ?? m.stage}{m.type ? ` · ${m.type}` : ''}{m.code ? ` · código ${m.code}` : ''}</p>
                    <p className={cn('text-base', m.type === 'ERROR' && 'text-danger')}>{m.message}</p>
                    {m.detail && <p className="text-sm text-ink-soft">{m.detail}</p>}
                  </li>
                ))}
              </ol>
            )}
          </Section>
        </div>
      )}
    </Sheet>
  );
}
