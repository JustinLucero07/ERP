'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CalendarClock, CheckCircle2, ChevronLeft, ChevronRight, Info, OctagonAlert, Undo2 } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Alert, PageHeader, Spinner } from '@/components/ui/misc';
import { useToast } from '@/components/ui/toast';
import { del, get, post } from '@/lib/api';
import { fmtMoney } from '@/lib/format';
import { today } from '@/lib/inventory';
import { useSession } from '@/lib/session';
import { cn, formatDate } from '@/lib/utils';

interface Obligation {
  code: '104' | '103' | 'ats'; label: string; period: string; periodLabel: string; due: string; daysLeft: number;
  amount: string | null; detail: string | null; filed: { at: string; reference: string | null } | null; light: 'ok' | 'warn' | 'danger';
}
interface TaxAlert { severity: 'info' | 'warn' | 'danger'; title: string; body: string; link: string | null }
interface Month { year: number; month: number; obligations: Obligation[]; alerts: TaxAlert[]; note: string }

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const LIGHT = {
  ok: { ring: 'border-ok/40', dot: 'bg-ok', text: 'text-ok' },
  warn: { ring: 'border-warn/50', dot: 'bg-warn', text: 'text-warn' },
  danger: { ring: 'border-danger/50', dot: 'bg-danger', text: 'text-danger' },
} as const;
const ALERT_ICON = { info: Info, warn: AlertTriangle, danger: OctagonAlert } as const;

/** "Semáforo tributario": what is due with the SRI this month, how much, and what to fix before filing. */
export default function ObligationsPage() {
  const now = today();
  const [ym, setYm] = useState({ year: Number(now.slice(0, 4)), month: Number(now.slice(5, 7)) });
  const q = useQuery({ queryKey: ['tax-calendar', ym], queryFn: () => get<Month>('/ec/tax-calendar', ym) });
  const move = (n: number) => setYm(({ year, month }) => { const t = year * 12 + month - 1 + n; return { year: Math.floor(t / 12), month: (t % 12) + 1 }; });
  return (
    <>
      <PageHeader title="Obligaciones del mes" description="Lo que vence con el SRI, cuánto calcula el sistema y qué conviene corregir antes de declarar." />
      <div className="mb-4 flex items-center gap-2">
        <Button size="sm" variant="ghost" onClick={() => move(-1)} aria-label="Mes anterior"><ChevronLeft className="size-4" /></Button>
        <span className="min-w-44 text-center text-lg font-semibold capitalize">{MONTHS[ym.month - 1]} {ym.year}</span>
        <Button size="sm" variant="ghost" onClick={() => move(1)} aria-label="Mes siguiente"><ChevronRight className="size-4" /></Button>
      </div>
      {!q.data ? <Spinner /> : (
        <>
          <div className="stagger mb-5 grid grid-cols-1 gap-4 lg:grid-cols-3">
            {q.data.obligations.map((o) => <ObligationCard key={`${o.code}-${o.period}`} o={o} />)}
          </div>
          {q.data.alerts.length > 0 && (
            <section className="mb-5 rounded-lg border border-line bg-surface p-4" aria-labelledby="tax-alerts">
              <h2 id="tax-alerts" className="mb-3 text-base font-semibold">Antes de declarar</h2>
              <ul className="flex flex-col gap-2">
                {q.data.alerts.map((a, i) => {
                  const Icon = ALERT_ICON[a.severity];
                  return (
                    <li key={i} className={cn('flex items-start gap-3 rounded-md p-3', a.severity === 'danger' ? 'bg-danger-wash' : a.severity === 'warn' ? 'bg-warn-wash' : 'bg-paper')}>
                      <Icon className={cn('mt-0.5 size-4 shrink-0', a.severity === 'danger' ? 'text-danger' : a.severity === 'warn' ? 'text-warn' : 'text-primary')} />
                      <span className="flex-1">
                        <span className="block font-medium">{a.title}</span>
                        <span className="block text-sm text-ink-soft">{a.body}</span>
                      </span>
                      {a.link && <Link href={a.link} className="shrink-0 text-sm text-primary hover:underline">Revisar</Link>}
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
          <p className="text-sm text-ink-faint">{q.data.note}</p>
        </>
      )}
    </>
  );
}

function ObligationCard({ o }: { o: Obligation }) {
  const { can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const [ref, setRef] = useState('');
  const [marking, setMarking] = useState(false);
  const l = LIGHT[o.light];
  const mark = async () => { await post('/ec/tax-calendar/filed', { code: o.code, period: o.period, reference: ref.trim() || null }); setMarking(false); await qc.invalidateQueries({ queryKey: ['tax-calendar'] }); toast('Marcada como presentada'); };
  const unmark = async () => { await del(`/ec/tax-calendar/filed/${o.code}/${o.period}`); await qc.invalidateQueries({ queryKey: ['tax-calendar'] }); };
  const when = o.filed ? 'Presentada' : o.daysLeft < 0 ? `Vencida hace ${-o.daysLeft} ${o.daysLeft === -1 ? 'día' : 'días'}` : o.daysLeft === 0 ? 'Vence hoy' : `Faltan ${o.daysLeft} ${o.daysLeft === 1 ? 'día' : 'días'}`;
  return (
    <section className={cn('flex flex-col gap-3 rounded-lg border-2 bg-surface p-4', l.ring)}>
      <header className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">{o.label}</h2>
          <p className="text-sm text-ink-soft capitalize">{o.periodLabel}</p>
        </div>
        <span className={cn('inline-flex items-center gap-1.5 text-sm font-medium', l.text)}>
          <span className={cn('size-2.5 rounded-full', l.dot)} aria-hidden />{when}
        </span>
      </header>
      <div className="flex items-baseline justify-between gap-2">
        <span className="flex items-center gap-1.5 text-sm text-ink-soft"><CalendarClock className="size-4" />Vence el <span className="num font-medium text-ink">{formatDate(o.due)}</span></span>
        {o.amount !== null && <span className="num text-2xl font-semibold">$ {fmtMoney(o.amount)}</span>}
      </div>
      {o.detail && <p className="text-sm text-ink-soft">{o.detail}</p>}
      {o.amount === null && o.code !== 'ats' && <p className="text-sm text-ink-faint">El valor se calcula cuando termine el mes declarado.</p>}
      {o.code === 'ats' && <Link href="/ec/filings" className="text-sm text-primary hover:underline">Generar el ATS</Link>}
      <footer className="mt-auto border-t border-line pt-3">
        {o.filed ? (
          <div className="flex items-center justify-between gap-2 text-sm">
            <span className="flex items-center gap-1.5 text-ok"><CheckCircle2 className="size-4" />Presentada {o.filed.reference ? `· ${o.filed.reference}` : ''}</span>
            {can('ec.filing.read') && <button type="button" onClick={() => void unmark()} className="inline-flex items-center gap-1 text-ink-faint hover:text-ink"><Undo2 className="size-3.5" />Deshacer</button>}
          </div>
        ) : marking ? (
          <div className="flex items-center gap-2">
            <input value={ref} onChange={(e) => setRef(e.target.value)} placeholder="N.º de comprobante (opcional)" maxLength={60} aria-label="Número de comprobante de la declaración"
              className="h-8 min-w-0 flex-1 rounded border border-line-strong bg-surface px-2 text-sm" />
            <Button size="sm" onClick={() => void mark()}>Guardar</Button>
          </div>
        ) : (
          <Button size="sm" variant="secondary" onClick={() => setMarking(true)}><CheckCircle2 className="size-4" />Ya la presenté</Button>
        )}
      </footer>
      {o.light === 'danger' && !o.filed && <Alert tone="danger">Si aún no la presentó, hágalo cuanto antes: el SRI cobra multa e intereses por cada mes de retraso.</Alert>}
    </section>
  );
}
