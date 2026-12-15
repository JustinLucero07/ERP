'use client';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ChevronDown, TrendingDown, TrendingUp, Wallet } from 'lucide-react';
import Link from 'next/link';
import { Fragment, useState } from 'react';
import { BarChart } from '@/components/charts';
import { Checkbox } from '@/components/ui/field';
import { Alert, PageHeader, Spinner } from '@/components/ui/misc';
import { get } from '@/lib/api';
import { fmtMoney } from '@/lib/format';
import { cn, formatDate } from '@/lib/utils';

interface Item { date: string; amount: number; label: string; kind: string; overdue?: boolean; link?: string | null; source: string }
interface Week { start: string; end: string; inflows: number; outflows: number; net: number; closing: number; items: Item[] }
interface Forecast {
  today: string; opening: number; weeks: Week[]; firstNegative: string | null; lowest: { week: string; balance: number } | null;
  overdueReceivables: number; overduePayables: number; sources: string[]; hidden: string[]; delayDays: number; includeOverdue: boolean;
}

const money = (v: number) => `${v < 0 ? '−' : ''}$ ${fmtMoney(Math.abs(v))}`;
const short = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const DELAYS = [0, 15, 30, 45];

/** Weekly cash forecast: today's money plus what is expected to come in and go out, with "what if" controls. */
export default function CashFlowPage() {
  const [delayDays, setDelay] = useState(0);
  const [includeOverdue, setOverdue] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['cash-forecast', delayDays, includeOverdue], queryFn: () => get<Forecast>('/banking/cash-forecast', { weeks: 8, delayDays, includeOverdue: String(includeOverdue) }) });
  const f = q.data;
  return (
    <>
      <PageHeader title="Flujo de caja" description="Saldo de hoy en caja y bancos, más lo que se espera cobrar y menos lo que hay que pagar en las próximas 8 semanas." />
      <div className="mb-4 flex flex-wrap items-center gap-4 rounded-lg border border-line bg-surface px-4 py-3">
        <span className="text-sm font-medium">¿Y si los clientes pagan tarde?</span>
        <div className="flex overflow-hidden rounded-md border border-line" role="radiogroup" aria-label="Retraso de los cobros">
          {DELAYS.map((d) => (
            <button key={d} type="button" role="radio" aria-checked={delayDays === d} onClick={() => setDelay(d)}
              className={cn('px-3 py-1.5 text-sm', delayDays === d ? 'bg-primary text-white' : 'text-ink-soft hover:bg-ink/5')}>{d === 0 ? 'A tiempo' : `+${d} días`}</button>
          ))}
        </div>
        <Checkbox label="Contar los cobros ya vencidos" checked={includeOverdue} onChange={setOverdue} />
      </div>
      {!f ? <Spinner /> : (
        <>
          {f.firstNegative && <div className="mb-4"><Alert tone="danger">El dinero no alcanza desde la semana del {formatDate(f.firstNegative)}: el saldo llegaría a {money(f.lowest!.balance)}. Adelante cobros, negocie plazos o prevea financiamiento.</Alert></div>}
          {f.hidden.length > 0 && <div className="mb-4"><Alert tone="warn">Su rol no puede ver: {f.hidden.join(', ')}. Este flujo no los incluye.</Alert></div>}
          <div className="stagger mb-4 grid grid-cols-1 gap-4 md:grid-cols-4">
            <Card icon={Wallet} label="Saldo de hoy" value={money(f.opening)} caption="Caja y bancos registrados" />
            <Card icon={TrendingUp} label="Entradas esperadas" value={money(f.weeks.reduce((a, w) => a + w.inflows, 0))} caption={`${f.overdueReceivables ? `Además ${money(f.overdueReceivables)} vencidos por cobrar` : 'Cobros por vencimiento'}`} />
            <Card icon={TrendingDown} label="Salidas esperadas" value={money(f.weeks.reduce((a, w) => a + w.outflows, 0))} caption={f.overduePayables ? `Incluye ${money(f.overduePayables)} ya vencidos` : 'Proveedores, nómina e impuestos'} />
            <Card icon={AlertTriangle} label="Saldo más bajo" value={f.lowest ? money(f.lowest.balance) : '—'} caption={f.lowest ? `Semana del ${formatDate(f.lowest.week)}` : ''} danger={(f.lowest?.balance ?? 0) < 0} />
          </div>
          <section className="mb-4 rounded-lg border border-line bg-surface p-4">
            <h2 className="mb-2 text-base font-semibold">Saldo al final de cada semana</h2>
            <BarChart title="Saldo al final de cada semana" format="money" width={1100} height={220} points={f.weeks.map((w) => ({ label: `Sem. ${short(w.start)}`, value: w.closing }))} />
          </section>
          <div className="overflow-x-auto rounded-lg border border-line bg-surface">
            <table className="w-full text-base">
              <thead><tr className="border-b border-line bg-paper text-xs font-semibold tracking-wide text-ink-faint uppercase">
                <th className="h-9 px-3 text-left">Semana</th><th className="px-3 text-right">Entradas</th><th className="px-3 text-right">Salidas</th><th className="px-3 text-right">Neto</th><th className="px-3 text-right">Saldo final</th><th className="w-10" />
              </tr></thead>
              <tbody>
                {f.weeks.map((w) => (
                  <Fragment key={w.start}>
                    <tr className={cn('cursor-pointer border-b border-line hover:bg-primary-wash/40', open === w.start && 'bg-primary-wash/40')} onClick={() => setOpen(open === w.start ? null : w.start)}
                      tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') setOpen(open === w.start ? null : w.start); }} aria-expanded={open === w.start}>
                      <td className="num h-9 px-3">{short(w.start)} – {short(w.end)}</td>
                      <td className="num px-3 text-right text-ok">{w.inflows ? money(w.inflows) : '—'}</td>
                      <td className="num px-3 text-right">{w.outflows ? money(-w.outflows) : '—'}</td>
                      <td className={cn('num px-3 text-right', w.net < 0 && 'text-danger')}>{money(w.net)}</td>
                      <td className={cn('num px-3 text-right font-semibold', w.closing < 0 && 'text-danger')}>{money(w.closing)}</td>
                      <td className="px-3 text-ink-faint"><ChevronDown className={cn('size-4 transition-transform', open === w.start && 'rotate-180')} /></td>
                    </tr>
                    {open === w.start && (
                      <tr className="border-b border-line bg-paper/60"><td colSpan={6} className="px-6 py-2">
                        {w.items.length ? (
                          <ul className="divide-y divide-line">
                            {w.items.map((i, k) => (
                              <li key={k} className="flex items-center gap-3 py-1.5 text-sm">
                                <span className="num w-14 text-ink-faint">{short(i.date)}</span>
                                <span className="flex-1">{i.link ? <Link href={i.link} className="hover:text-primary hover:underline">{i.label}</Link> : i.label}{i.overdue && <span className="ml-2 text-xs text-danger">vencido</span>}</span>
                                <span className="text-xs text-ink-faint">{i.source}</span>
                                <span className={cn('num w-28 text-right', i.amount > 0 ? 'text-ok' : '')}>{money(i.amount)}</span>
                              </li>
                            ))}
                          </ul>
                        ) : <p className="py-2 text-sm text-ink-faint">Sin movimientos esperados esta semana.</p>}
                      </td></tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-sm text-ink-faint">Fuentes: {f.sources.join(', ') || 'ninguna'}. La nómina de los meses sin rol se estima con la última aprobada; los impuestos, con las declaraciones aún no marcadas como presentadas.</p>
        </>
      )}
    </>
  );
}

function Card({ icon: Icon, label, value, caption, danger }: { icon: typeof Wallet; label: string; value: string; caption: string; danger?: boolean }) {
  return (
    <section className="flex flex-col gap-1 rounded-lg border border-line bg-surface p-4">
      <span className="flex items-center gap-2 text-sm text-ink-soft"><Icon className="size-4" />{label}</span>
      <span className={cn('num text-xl font-semibold', danger && 'text-danger')}>{value}</span>
      <span className="text-sm text-ink-faint">{caption}</span>
    </section>
  );
}
