'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Mail, Plus, Send, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/field';
import { Alert, Badge, PageHeader, Section, Spinner } from '@/components/ui/misc';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { ApiError, get, post, put } from '@/lib/api';
import { useCustomers } from '@/lib/sales';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { formatDateTime } from '@/lib/utils';

interface Step { days: number; subject: string; message: string }
interface Policy { enabled: boolean; steps: Step[]; excludedPartyIds: string[]; version: number }
interface LogRow { id: string; sent_at: string; step_days: number; email: string | null; status: 'sent' | 'skipped' | 'failed'; message: string | null; invoice_id: string; number: string; customer: string }

const when = (d: number) => (d < 0 ? `${-d} ${d === -1 ? 'día' : 'días'} antes del vencimiento` : d === 0 ? 'El día del vencimiento' : `${d} ${d === 1 ? 'día' : 'días'} después del vencimiento`);
const STATUS = { sent: { tone: 'ok', label: 'Enviado' }, skipped: { tone: 'neutral', label: 'Omitido' }, failed: { tone: 'danger', label: 'Falló' } } as const;
const PLACEHOLDERS = ['cliente', 'factura', 'vence', 'saldo', 'dias', 'empresa'];

/** Automatic collection reminders: steps relative to the due date, customers left out, and what was sent. */
export default function DunningPage() {
  const { can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const editable = can('sales.dunning.manage');
  const q = useQuery({ queryKey: ['dunning-policy'], queryFn: () => get<Policy>('/sales/dunning/policy') });
  const log = useQuery({ queryKey: ['dunning-log'], queryFn: () => get<LogRow[]>('/sales/dunning/log') });
  const customers = useCustomers();
  const [p, setP] = useState<Policy | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (q.data) setP(q.data); }, [q.data]);
  if (!p) return <Spinner />;
  const setStep = (i: number, patch: Partial<Step>) => setP({ ...p, steps: p.steps.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  const save = async () => {
    setError(null); setSaving(true);
    try {
      setP(await put<Policy>('/sales/dunning/policy', { enabled: p.enabled, steps: p.steps, excludedPartyIds: p.excludedPartyIds }));
      await qc.invalidateQueries({ queryKey: ['dunning-policy'] });
      toast('Cobranza automática guardada');
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'No se pudo guardar'); } finally { setSaving(false); }
  };
  const runNow = async () => {
    const r = await post<{ sent: number; skipped: number; failed: number }>('/sales/dunning/run');
    await qc.invalidateQueries({ queryKey: ['dunning-log'] });
    toast(r.sent ? `Se ${r.sent === 1 ? 'envió 1 recordatorio' : `enviaron ${r.sent} recordatorios`}` : 'No había recordatorios pendientes hoy');
  };
  const dirty = JSON.stringify(p) !== JSON.stringify(q.data);
  return (
    <>
      <PageHeader title="Cobranza automática" description="El sistema envía por correo recordatorios de pago antes y después del vencimiento, con el estado de cuenta del cliente. Cada recordatorio se envía una sola vez por factura."
        actions={editable && <span className="flex gap-2">
          <Button variant="secondary" onClick={() => void runNow()} disabled={!q.data?.enabled || dirty}><Send className="size-4" />Enviar ahora</Button>
          <Button onClick={() => void save()} disabled={saving || !dirty}>Guardar</Button>
        </span>} />
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}
      <fieldset disabled={!editable} className="flex flex-col gap-4">
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-surface p-4">
          <div>
            <p className="font-semibold">{p.enabled ? 'Activada' : 'Desactivada'}</p>
            <p className="text-sm text-ink-soft">{p.enabled ? 'Revisa cada media hora y envía los recordatorios del día.' : 'Actívela cuando los textos estén listos.'}</p>
          </div>
          <Checkbox label="Enviar recordatorios automáticamente" checked={p.enabled} onChange={(v) => setP({ ...p, enabled: v })} />
        </section>
        <Section title="Pasos" actions={editable && p.steps.length < 8 && <Button size="sm" variant="ghost" onClick={() => setP({ ...p, steps: [...p.steps, { days: (p.steps.at(-1)?.days ?? 0) + 15, subject: 'Aviso de pago: factura {{factura}}', message: 'Estimado(a) {{cliente}}:\n\nLa factura {{factura}} mantiene un saldo de {{saldo}}.' }] })}><Plus className="size-4" />Agregar paso</Button>}>
          <p className="mb-3 text-sm text-ink-soft">En el asunto y el mensaje puede usar {PLACEHOLDERS.map((k) => <code key={k} className="mx-0.5 rounded bg-paper px-1 text-xs">{`{{${k}}}`}</code>)}. Si el servidor estuvo apagado, un recordatorio atrasado se envía hasta 3 días después; nunca dos el mismo día.</p>
          <ol className="flex flex-col gap-3">
            {p.steps.map((s, i) => (
              <li key={i} className="rounded-md border border-line p-3">
                <div className="mb-2 flex flex-wrap items-end gap-3">
                  <Field label="Cuándo" className="w-72">{(f) => (
                    <Select {...f} value={s.days} onChange={(e) => setStep(i, { days: Number(e.target.value) })}>
                      {[-7, -5, -3, -1, 0, 1, 3, 7, 15, 30, 45, 60, 90].concat([s.days]).filter((v, k, a) => a.indexOf(v) === k).sort((a, b) => a - b).map((d) => <option key={d} value={d}>{when(d)}</option>)}
                    </Select>
                  )}</Field>
                  <Field label="Asunto" className="min-w-64 flex-1">{(f) => <Input {...f} value={s.subject} onChange={(e) => setStep(i, { subject: e.target.value })} />}</Field>
                  {editable && <button type="button" onClick={() => setP({ ...p, steps: p.steps.filter((_, j) => j !== i) })} className="mb-1.5 rounded p-1.5 text-ink-faint hover:bg-danger-wash hover:text-danger" aria-label={`Quitar el paso ${i + 1}`}><Trash2 className="size-4" /></button>}
                </div>
                <Field label="Mensaje">{(f) => <Textarea {...f} rows={4} value={s.message} onChange={(e) => setStep(i, { message: e.target.value })} />}</Field>
              </li>
            ))}
          </ol>
        </Section>
        <Section title="Clientes que no reciben recordatorios">
          <div className="flex flex-wrap items-center gap-2">
            {p.excludedPartyIds.map((id) => {
              const c = customers.data?.find((x) => x.id === id);
              return (
                <span key={id} className="inline-flex items-center gap-1 rounded-full border border-line bg-paper px-3 py-1 text-sm">
                  {c?.legalName ?? 'Cliente'}
                  {editable && <button type="button" aria-label={`Volver a incluir a ${c?.legalName ?? 'este cliente'}`} onClick={() => setP({ ...p, excludedPartyIds: p.excludedPartyIds.filter((x) => x !== id) })}><X className="size-3.5" /></button>}
                </span>
              );
            })}
            {editable && (
              <Select aria-label="Excluir un cliente" className="w-72" value="" onChange={(e) => e.target.value && setP({ ...p, excludedPartyIds: [...p.excludedPartyIds, e.target.value] })}>
                <option value="">Excluir un cliente…</option>
                {customers.data?.filter((c) => !p.excludedPartyIds.includes(c.id)).map((c) => <option key={c.id} value={c.id}>{c.legalName}{c.email ? '' : ' (sin correo)'}</option>)}
              </Select>
            )}
          </div>
          <p className="mt-2 text-sm text-ink-faint">Los clientes sin correo se omiten y quedan anotados abajo, para que los llame.</p>
        </Section>
      </fieldset>
      <div className="mt-4">
        <Section title="Últimos recordatorios">
          <DataTable rows={log.data ?? []} empty={<p className="py-6 text-center text-ink-faint">Todavía no se han enviado recordatorios.</p>} columns={[
            { key: 'w', header: 'Fecha', cell: (r) => <span className="num">{formatDateTime(r.sent_at)}</span> },
            { key: 'c', header: 'Cliente', cell: (r) => r.customer },
            { key: 'n', header: 'Factura', cell: (r) => <span className="num">{r.number}</span> },
            { key: 'd', header: 'Paso', cell: (r) => when(r.step_days) },
            { key: 'e', header: 'Correo', cell: (r) => (r.email ? <span className="inline-flex items-center gap-1 text-ink-soft"><Mail className="size-3.5" />{r.email}</span> : '—') },
            { key: 's', header: 'Estado', cell: (r) => <span title={r.message ?? undefined}><Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge>{r.message && <span className="ml-2 text-sm text-ink-faint">{r.message}</span>}</span> },
          ]} />
        </Section>
      </div>
    </>
  );
}
