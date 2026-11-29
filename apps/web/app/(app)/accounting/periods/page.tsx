'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock, LockOpen } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { Alert, Badge, PageHeader, Section, Spinner } from '@/components/ui/misc';
import { useToast } from '@/components/ui/toast';
import { ApiError, get, post } from '@/lib/api';
import { today } from '@/lib/inventory';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { cn } from '@/lib/utils';

interface Period { id: string; number: number; startDate: string; endDate: string; status: 'open' | 'closed'; entries: number; drafts: number }
interface Year { id: string; year: number; status: 'open' | 'closed'; closingEntryId: string | null; periods: Period[] }
const MONTHS = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

export default function PeriodsPage() {
  const { can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const q = useQuery({ queryKey: ['fiscal-years'], queryFn: () => get<Year[]>('/accounting/fiscal-years') });
  const [error, setError] = useState<string | null>(null);
  const [range, setRange] = useState({ from: `${today().slice(0, 4)}-01-01`, to: today() });
  const [repost, setRepost] = useState<{ events: number; entries: number; failed: Array<{ type: string; error: string }> } | null>(null);
  const manage = can('accounting.period.manage');
  const run = async (fn: () => Promise<unknown>, msg: string) => {
    setError(null);
    try { await fn(); await qc.invalidateQueries({ queryKey: ['fiscal-years'] }); toast(msg); } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  return (
    <>
      <PageHeader title="Períodos contables" description="Un período cerrado no admite documentos con esa fecha en ningún módulo (ventas, compras, inventario, bancos). El cierre del ejercicio traslada ingresos y gastos al resultado del año." />
      {error && <div className="mb-3 max-w-4xl"><Alert>{error}</Alert></div>}
      {q.isLoading ? <Spinner /> : (
        <div className="flex max-w-4xl flex-col gap-6">
          {!q.data?.length && <p className="text-ink-soft">Los ejercicios se crean solos con el primer asiento del año.</p>}
          {q.data?.map((y) => (
            <Section key={y.id} title={`Ejercicio ${y.year}`} actions={manage && (y.status === 'open'
              ? <Button size="sm" variant="secondary" onClick={() => { if (confirm(`¿Cerrar el ejercicio ${y.year}? Se genera el asiento de cierre y se cierran todos sus períodos.`)) void run(() => post(`/accounting/fiscal-years/${y.id}/close`), `Ejercicio ${y.year} cerrado`); }}>Cerrar ejercicio</Button>
              : <Button size="sm" variant="ghost" onClick={() => run(() => post(`/accounting/fiscal-years/${y.id}/reopen`), `Ejercicio ${y.year} reabierto`)}>Reabrir ejercicio</Button>)}>
              {y.status === 'closed' && <p className="mb-2 text-sm text-ink-soft">Cerrado: ingresos y gastos trasladados al resultado del ejercicio.</p>}
              <div className="grid grid-cols-4 gap-2">
                {y.periods.map((p) => (
                  <div key={p.id} className={cn('rounded-md border px-3 py-2', p.status === 'closed' ? 'border-line bg-paper' : 'border-line bg-surface')}>
                    <div className="flex items-center justify-between">
                      <span className="font-medium">{MONTHS[p.number - 1]}</span>
                      {p.status === 'closed' ? <Badge><Lock className="mr-1 inline size-3" />Cerrado</Badge> : <Badge tone="ok">Abierto</Badge>}
                    </div>
                    <p className="text-sm text-ink-soft">{p.entries} asientos{p.drafts ? ` · ${p.drafts} borradores` : ''}</p>
                    {manage && y.status === 'open' && (p.status === 'open'
                      ? <Button size="sm" variant="ghost" className="mt-1 px-0" onClick={() => run(() => post(`/accounting/periods/${p.id}/close`), `${MONTHS[p.number - 1]} cerrado`)}><Lock className="size-3.5" />Cerrar</Button>
                      : <Button size="sm" variant="ghost" className="mt-1 px-0" onClick={() => run(() => post(`/accounting/periods/${p.id}/reopen`), `${MONTHS[p.number - 1]} reabierto`)}><LockOpen className="size-3.5" />Reabrir</Button>)}
                  </div>
                ))}
              </div>
            </Section>
          ))}
          {manage && (
            <Section title="Re-contabilizar desde el historial">
              <p className="mb-3 text-sm text-ink-soft">Genera los asientos que falten a partir de los eventos registrados (por ejemplo, si activó la contabilidad después de operar o corrigió una regla). Los asientos ya generados no se duplican.</p>
              <div className="flex items-end gap-3">
                <Field label="Desde">{(p) => <Input {...p} type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} />}</Field>
                <Field label="Hasta">{(p) => <Input {...p} type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} />}</Field>
                <Button variant="secondary" onClick={() => run(async () => setRepost(await post('/accounting/repost', range)), 'Re-contabilización terminada')}>Re-contabilizar</Button>
              </div>
              {repost && (
                <div className="mt-3 text-sm">
                  <p>{repost.events} eventos revisados · {repost.entries} asientos nuevos · {repost.failed.length} con error</p>
                  {repost.failed.slice(0, 20).map((f, i) => <p key={i} className="text-danger">{f.type}: {f.error}</p>)}
                </div>
              )}
            </Section>
          )}
        </div>
      )}
    </>
  );
}
