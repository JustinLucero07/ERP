'use client';
import { useQuery } from '@tanstack/react-query';
import { FileSpreadsheet, FileText } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { AccountSelect } from '@/components/entries-panel';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/field';
import { Alert, Badge, Spinner } from '@/components/ui/misc';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { useAccounts, useCostCenters } from '@/lib/accounting';
import { ApiError, get, openFile } from '@/lib/api';
import { fmtMoney } from '@/lib/format';
import { today } from '@/lib/inventory';
import { cn, formatDate } from '@/lib/utils';

type Tab = 'trial-balance' | 'ledger' | 'journal' | 'balance-sheet' | 'income-statement' | 'cash-flow';
const TABS: Array<[Tab, string]> = [['balance-sheet', 'Balance general'], ['income-statement', 'Estado de resultados'], ['cash-flow', 'Flujo de efectivo'],
  ['trial-balance', 'Balance de comprobación'], ['ledger', 'Libro mayor'], ['journal', 'Libro diario']];
interface SRow { accountId: string; code: string; name: string; level: number; isPostable: boolean; amount: string }

export default function ReportsPage() {
  const toast = useToast();
  const accounts = useAccounts();
  const ccs = useCostCenters();
  const [tab, setTab] = useState<Tab>('balance-sheet');
  const [p, setP] = useState({ from: `${today().slice(0, 4)}-01-01`, to: today(), level: '', accountId: '', costCenterId: '' });
  const params: Record<string, string | undefined> = tab === 'balance-sheet' ? { asOf: p.to, level: p.level || undefined }
    : { from: p.from, to: p.to, level: p.level || undefined, costCenterId: p.costCenterId || undefined, accountId: tab === 'ledger' ? p.accountId : undefined };
  const ready = tab !== 'ledger' || Boolean(p.accountId);
  const q = useQuery({ queryKey: ['report', tab, params], enabled: ready, retry: false, queryFn: () => get<Record<string, unknown>>(`/accounting/reports/${tab}`, params) });
  const download = async (format: 'xlsx' | 'pdf') => {
    try {
      const qs = new URLSearchParams(Object.entries({ ...params, format }).filter(([, v]) => v) as Array<[string, string]>).toString();
      await openFile(`/accounting/reports/${tab}?${qs}`, format === 'xlsx' ? { download: `${tab}.xlsx` } : {});
    } catch (e) { toast(e instanceof ApiError ? e.message : 'No se pudo exportar', 'danger'); }
  };
  return (
    <>
      <div className="mb-4 flex items-end justify-between gap-4">
        <div><h1 className="text-2xl font-semibold">Reportes contables</h1><p className="text-base text-ink-soft">Calculados en línea desde los asientos contabilizados.</p></div>
        <div className="flex gap-2">
          <Button variant="secondary" disabled={!ready} onClick={() => download('xlsx')}><FileSpreadsheet className="size-4" />Excel</Button>
          <Button variant="secondary" disabled={!ready} onClick={() => download('pdf')}><FileText className="size-4" />PDF</Button>
        </div>
      </div>
      <div role="tablist" className="mb-4 flex flex-wrap gap-1 border-b border-line">
        {TABS.map(([k, label]) => <button key={k} role="tab" aria-selected={tab === k} type="button" onClick={() => setTab(k)}
          className={cn('-mb-px border-b-2 px-3 py-2 text-base', tab === k ? 'border-primary font-medium text-ink' : 'border-transparent text-ink-soft hover:text-ink')}>{label}</button>)}
      </div>
      <div className="mb-4 flex flex-wrap items-end gap-3">
        {tab !== 'balance-sheet' && <div className="w-44"><Field label="Desde">{(f) => <Input {...f} type="date" value={p.from} onChange={(e) => setP({ ...p, from: e.target.value })} />}</Field></div>}
        <div className="w-44"><Field label={tab === 'balance-sheet' ? 'Al' : 'Hasta'}>{(f) => <Input {...f} type="date" value={p.to} onChange={(e) => setP({ ...p, to: e.target.value })} />}</Field></div>
        {['balance-sheet', 'income-statement', 'trial-balance'].includes(tab) && <div className="w-40"><Field label="Nivel de detalle">{(f) => <Select {...f} value={p.level} onChange={(e) => setP({ ...p, level: e.target.value })}>
          <option value="">Todas las cuentas</option>{[1, 2, 3, 4].map((n) => <option key={n} value={n}>Hasta nivel {n}</option>)}</Select>}</Field></div>}
        {['income-statement', 'trial-balance', 'ledger'].includes(tab) && <div className="w-52"><Field label="Centro de costo">{(f) => <Select {...f} value={p.costCenterId} onChange={(e) => setP({ ...p, costCenterId: e.target.value })}>
          <option value="">Todos</option>{ccs.data?.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</Select>}</Field></div>}
        {tab === 'ledger' && <div className="w-96"><Field label="Cuenta">{() => <AccountSelect value={p.accountId} onChange={(v) => setP({ ...p, accountId: v })} accounts={accounts.data?.map((a) => ({ ...a, isPostable: true }))} />}</Field></div>}
      </div>
      {!ready ? <p className="text-ink-soft">Elija una cuenta.</p> : q.isLoading ? <Spinner /> : q.error ? <Alert>{(q.error as Error).message}</Alert> : q.data && <Report tab={tab} data={q.data} />}
    </>
  );
}

function Statement({ rows, total, label }: { rows: SRow[]; total: string; label: string }) {
  return (
    <table className="w-full text-base">
      <tbody>
        {rows.map((r) => (
          <tr key={r.accountId} className="border-b border-line/60">
            <td className="num w-36 py-1 text-sm text-ink-soft">{r.code}</td>
            <td className={cn('py-1', !r.isPostable && 'font-semibold')} style={{ paddingLeft: (r.level - 1) * 14 }}>{r.name}</td>
            <td className={cn('num py-1 text-right', !r.isPostable && 'font-semibold')}>{fmtMoney(r.amount)}</td>
          </tr>
        ))}
        <tr><td /><td className="py-2 font-semibold">{label}</td><td className="num py-2 text-right font-semibold">{fmtMoney(total)}</td></tr>
      </tbody>
    </table>
  );
}

function Report({ tab, data }: { tab: Tab; data: Record<string, unknown> }) {
  const d = data as never as Record<string, never>;
  if (tab === 'balance-sheet') {
    const r = data as { assets: SRow[]; liabilities: SRow[]; equity: SRow[]; totalAssets: string; totalLiabilities: string; totalEquity: string; unclosedResult: string; totalLiabilitiesAndEquity: string; balanced: boolean };
    return (
      <div className="grid max-w-6xl grid-cols-2 gap-8">
        <div><h2 className="mb-2 text-lg font-semibold">Activo</h2><Statement rows={r.assets} total={r.totalAssets} label="TOTAL ACTIVO" /></div>
        <div>
          <h2 className="mb-2 text-lg font-semibold">Pasivo</h2><Statement rows={r.liabilities} total={r.totalLiabilities} label="TOTAL PASIVO" />
          <h2 className="mb-2 mt-4 text-lg font-semibold">Patrimonio</h2><Statement rows={r.equity} total={r.totalEquity} label="Patrimonio registrado" />
          <p className="num flex justify-between border-b border-line py-1"><span>Resultado del ejercicio (no cerrado)</span><span>{fmtMoney(r.unclosedResult)}</span></p>
          <p className="num flex justify-between py-2 font-semibold"><span>TOTAL PASIVO Y PATRIMONIO</span><span>{fmtMoney(r.totalLiabilitiesAndEquity)}</span></p>
          <Badge tone={r.balanced ? 'ok' : 'danger'}>{r.balanced ? 'Cuadra' : 'No cuadra'}</Badge>
        </div>
      </div>
    );
  }
  if (tab === 'income-statement') {
    const r = data as { income: SRow[]; expenses: SRow[]; totalIncome: string; totalExpenses: string; netResult: string };
    return (
      <div className="max-w-3xl">
        <Statement rows={r.income} total={r.totalIncome} label="TOTAL INGRESOS" />
        <div className="mt-4"><Statement rows={r.expenses} total={r.totalExpenses} label="TOTAL COSTOS Y GASTOS" /></div>
        <p className={cn('num mt-2 flex justify-between border-t-2 border-ink py-2 text-lg font-semibold', Number(r.netResult) < 0 && 'text-danger')}>
          <span>{Number(r.netResult) >= 0 ? 'UTILIDAD DEL PERÍODO' : 'PÉRDIDA DEL PERÍODO'}</span><span>{fmtMoney(r.netResult)}</span></p>
      </div>
    );
  }
  if (tab === 'cash-flow') {
    const r = data as { opening: string; closing: string; netChange: string; operating: SRow[]; investing: SRow[]; financing: SRow[]; totalOperating: string; totalInvesting: string; totalFinancing: string; reconciles: boolean };
    const sec = (title: string, rows: SRow[], total: string) => <div className="mt-3"><h3 className="font-semibold">{title}</h3><Statement rows={rows.map((x) => ({ ...x, level: 2 }))} total={total} label={`Total ${title.toLowerCase()}`} /></div>;
    return (
      <div className="max-w-3xl">
        <p className="num flex justify-between py-1 font-semibold"><span>Efectivo al inicio</span><span>{fmtMoney(r.opening)}</span></p>
        {sec('Actividades de operación', r.operating, r.totalOperating)}{sec('Actividades de inversión', r.investing, r.totalInvesting)}{sec('Actividades de financiamiento', r.financing, r.totalFinancing)}
        <p className="num mt-3 flex justify-between py-1"><span>Variación neta</span><span>{fmtMoney(r.netChange)}</span></p>
        <p className="num flex justify-between border-t-2 border-ink py-2 font-semibold"><span>Efectivo al final</span><span>{fmtMoney(r.closing)}</span></p>
        <Badge tone={r.reconciles ? 'ok' : 'danger'}>{r.reconciles ? 'Cuadra con los saldos de caja y bancos' : 'No cuadra'}</Badge>
      </div>
    );
  }
  if (tab === 'trial-balance') {
    const r = data as { rows: Array<{ accountId: string; code: string; name: string; level: number; isPostable: boolean; openingDebit: string; openingCredit: string; debit: string; credit: string; closingDebit: string; closingCredit: string }>; totals: Record<string, string>; balanced: boolean };
    const m = (v: string) => (Number(v) ? fmtMoney(v) : '');
    return (
      <>
        <DataTable rows={r.rows.map((x) => ({ ...x, id: x.accountId }))} columns={[
          { key: 'c', header: 'Código', cell: (x) => <span className={cn('num', !x.isPostable && 'font-semibold')} style={{ paddingLeft: (x.level - 1) * 10 }}>{x.code}</span>, className: 'w-40' },
          { key: 'n', header: 'Cuenta', cell: (x) => <span className={cn(!x.isPostable && 'font-semibold')}>{x.name}</span> },
          { key: 'od', header: 'Inicial deudor', cell: (x) => m(x.openingDebit), align: 'right' }, { key: 'oc', header: 'Inicial acreedor', cell: (x) => m(x.openingCredit), align: 'right' },
          { key: 'd', header: 'Debe', cell: (x) => m(x.debit), align: 'right' }, { key: 'h', header: 'Haber', cell: (x) => m(x.credit), align: 'right' },
          { key: 'cd', header: 'Final deudor', cell: (x) => m(x.closingDebit), align: 'right' }, { key: 'cc', header: 'Final acreedor', cell: (x) => m(x.closingCredit), align: 'right' },
        ]} />
        <p className="num mt-2 text-right font-semibold">Totales: debe {fmtMoney(r.totals.debit)} · haber {fmtMoney(r.totals.credit)} · <Badge tone={r.balanced ? 'ok' : 'danger'}>{r.balanced ? 'Cuadra' : 'No cuadra'}</Badge></p>
      </>
    );
  }
  if (tab === 'ledger') {
    const r = data as { account: { code: string; name: string }; opening: string; closing: string; totals: { debit: string; credit: string };
      lines: Array<{ entryId: string; number: string; date: string; description: string; partyName: string | null; debit: string; credit: string; balance: string }> };
    return (
      <>
        <p className="mb-2 font-semibold">{r.account.code} {r.account.name} · saldo inicial {fmtMoney(r.opening)}</p>
        <DataTable rows={r.lines.map((l, i) => ({ ...l, id: `${l.entryId}-${i}` }))} empty={<p className="p-3 text-ink-soft">Sin movimientos en el período.</p>} columns={[
          { key: 'd', header: 'Fecha', cell: (l) => <span className="num">{formatDate(l.date)}</span>, className: 'w-28' },
          { key: 'n', header: 'Asiento', cell: (l) => <Link className="num underline" href={`/accounting/entries?id=${l.entryId}`}>{l.number}</Link>, className: 'w-36' },
          { key: 'c', header: 'Concepto', cell: (l) => <span className="text-sm">{l.description}{l.partyName ? ` · ${l.partyName}` : ''}</span> },
          { key: 'db', header: 'Debe', cell: (l) => (Number(l.debit) ? fmtMoney(l.debit) : ''), align: 'right' },
          { key: 'cr', header: 'Haber', cell: (l) => (Number(l.credit) ? fmtMoney(l.credit) : ''), align: 'right' },
          { key: 'b', header: 'Saldo', cell: (l) => fmtMoney(l.balance), align: 'right' },
        ]} />
        <p className="num mt-2 text-right font-semibold">Debe {fmtMoney(r.totals.debit)} · Haber {fmtMoney(r.totals.credit)} · Saldo final {fmtMoney(r.closing)}</p>
      </>
    );
  }
  const r = d as unknown as { entries: Array<{ id: string; number: string; date: string; description: string; lines: Array<{ accountCode: string; accountName: string; description: string | null; debit: string; credit: string }> }>; totals: { debit: string; credit: string } };
  return (
    <div className="max-w-5xl">
      {!r.entries.length && <p className="text-ink-soft">Sin asientos en el período.</p>}
      {r.entries.map((e) => (
        <div key={e.id} className="mb-3 rounded-md border border-line">
          <div className="flex justify-between border-b border-line bg-paper px-3 py-1.5 text-sm"><span><Link className="num font-semibold underline" href={`/accounting/entries?id=${e.id}`}>{e.number}</Link> · {e.description}</span><span className="num">{formatDate(e.date)}</span></div>
          <table className="w-full text-sm"><tbody>{e.lines.map((l, i) => (
            <tr key={i}><td className="num w-32 px-3 py-0.5 text-ink-soft">{l.accountCode}</td><td className={cn('py-0.5', Number(l.credit) && 'pl-8')}>{l.accountName}</td>
              <td className="num w-32 px-3 text-right">{Number(l.debit) ? fmtMoney(l.debit) : ''}</td><td className="num w-32 px-3 text-right">{Number(l.credit) ? fmtMoney(l.credit) : ''}</td></tr>
          ))}</tbody></table>
        </div>
      ))}
      <p className="num text-right font-semibold">Totales: {fmtMoney(r.totals.debit)} · {fmtMoney(r.totals.credit)}</p>
    </div>
  );
}
