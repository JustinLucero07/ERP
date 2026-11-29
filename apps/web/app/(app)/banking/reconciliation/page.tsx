'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Wand2, X } from 'lucide-react';
import { useState } from 'react';
import { AccountSelect } from '@/components/entries-panel';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/field';
import { Alert, Badge, EmptyState, PageHeader, Section, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { useAccounts, useBankAccounts } from '@/lib/accounting';
import { ApiError, get, post } from '@/lib/api';
import { fmtMoney } from '@/lib/format';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { cn, formatDate } from '@/lib/utils';

interface StatementRow { id: string; accountName: string; periodFrom: string; periodTo: string; closingBalance: string; status: string; lines: number; matched: number }
interface Statement {
  id: string; accountName: string; currency: string; periodFrom: string; periodTo: string; openingBalance: string; closingBalance: string; status: 'open' | 'reconciled';
  lines: Array<{ id: string; lineDate: string; description: string; reference: string | null; amount: string; movementId: string | null; movementNumber: string | null; movementDescription: string | null }>;
  outstanding: Array<{ id: string; number: string; movementDate: string; description: string; amount: string; checkNumber: string | null }>;
  summary: { bookBalance: string; outstandingTotal: string; unmatchedLines: number; unmatchedTotal: string; statementBalance: string; adjustedBookBalance: string; difference: string; canClose: boolean };
}

/** "dd/mm/yyyy;descripción;referencia;monto" or with debit/credit columns; also accepts tabs and commas as separators. */
function parseCsv(text: string) {
  const out: Array<{ date: string; description: string; reference: string | null; amount: string }> = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const cols = line.split(/[;\t]/).length > 1 ? line.split(/[;\t]/) : line.split(',');
    const m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(cols[0]!.trim()) ?? null;
    const iso = /^\d{4}-\d{2}-\d{2}$/.test(cols[0]!.trim()) ? cols[0]!.trim() : m ? `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}` : null;
    if (!iso) continue; // header or garbage
    const num = (v?: string) => (v ?? '').trim().replace(/\s/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.');
    const amount = cols.length >= 5 ? (Number(num(cols[4])) - Number(num(cols[3]))).toFixed(2) : num(cols[3] ?? cols[2]);
    if (!amount || Number.isNaN(Number(amount)) || Number(amount) === 0) continue;
    out.push({ date: iso, description: (cols[1] ?? '').trim() || 'Movimiento', reference: cols.length >= 4 ? (cols[2] ?? '').trim() || null : null, amount });
  }
  return out;
}

export default function ReconciliationPage() {
  const { can } = useSession();
  const q = useQuery({ queryKey: ['statements'], queryFn: () => get<StatementRow[]>('/banking/statements') });
  const [sel, setSel] = useState<string | null>(null);
  const [create, setCreate] = useState(false);
  return (
    <>
      <PageHeader title="Conciliación bancaria" description="Cargue el extracto del banco: el sistema empareja cada línea con los movimientos registrados (monto, fecha, referencia o número de cheque). Lo que solo aparece en el banco se registra desde aquí."
        actions={can('banking.statement.reconcile') && <Button onClick={() => setCreate(true)}><Plus className="size-4" />Cargar extracto</Button>} />
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={q.data ?? []} onRowClick={(r) => setSel(r.id)} empty={<EmptyState title="Sin extractos cargados" />} columns={[
          { key: 'a', header: 'Cuenta', cell: (r) => r.accountName },
          { key: 'p', header: 'Período', cell: (r) => <span className="num">{formatDate(r.periodFrom)} – {formatDate(r.periodTo)}</span> },
          { key: 'b', header: 'Saldo según banco', cell: (r) => fmtMoney(r.closingBalance), align: 'right' },
          { key: 'm', header: 'Líneas conciliadas', cell: (r) => `${r.matched} / ${r.lines}`, align: 'right' },
          { key: 's', header: 'Estado', cell: (r) => (r.status === 'reconciled' ? <Badge tone="ok">Conciliado</Badge> : <Badge tone="warn">En proceso</Badge>), className: 'w-32' },
        ]} />
      )}
      {create && <NewStatement onClose={() => setCreate(false)} onCreated={(id) => { setCreate(false); setSel(id); }} />}
      {sel && <StatementSheet id={sel} onClose={() => setSel(null)} />}
    </>
  );
}

function NewStatement({ onClose, onCreated }: { onClose(): void; onCreated(id: string): void }) {
  const qc = useQueryClient();
  const errorText = useErrorText();
  const banks = useBankAccounts();
  const [f, setF] = useState({ bankAccountId: '', periodFrom: '', periodTo: '', openingBalance: '', closingBalance: '', csv: '' });
  const [error, setError] = useState<string | null>(null);
  const lines = parseCsv(f.csv);
  const sum = lines.reduce((a, l) => a + Number(l.amount), 0);
  const save = async () => {
    setError(null);
    try {
      const r = await post<{ id: string }>('/banking/statements', { bankAccountId: f.bankAccountId, periodFrom: f.periodFrom, periodTo: f.periodTo, openingBalance: f.openingBalance || '0', closingBalance: f.closingBalance || '0', lines });
      await qc.invalidateQueries({ queryKey: ['statements'] });
      onCreated(r.id);
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  return (
    <Sheet open onClose={onClose} wide title="Cargar extracto bancario" footer={<Button onClick={save} disabled={!f.bankAccountId || !f.periodFrom || !f.periodTo}>Cargar y emparejar</Button>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      <div className="mb-3 grid grid-cols-5 gap-3">
        <Field label="Cuenta" className="col-span-2">{(p) => <Select {...p} value={f.bankAccountId} onChange={(e) => setF({ ...f, bankAccountId: e.target.value })}><option value="">Seleccione…</option>{banks.data?.filter((b) => b.kind === 'bank').map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select>}</Field>
        <Field label="Desde">{(p) => <Input {...p} type="date" value={f.periodFrom} onChange={(e) => setF({ ...f, periodFrom: e.target.value })} />}</Field>
        <Field label="Hasta">{(p) => <Input {...p} type="date" value={f.periodTo} onChange={(e) => setF({ ...f, periodTo: e.target.value })} />}</Field>
        <div />
        <Field label="Saldo inicial (banco)">{(p) => <Input {...p} className="num" value={f.openingBalance} onChange={(e) => setF({ ...f, openingBalance: e.target.value.replace(',', '.') })} />}</Field>
        <Field label="Saldo final (banco)">{(p) => <Input {...p} className="num" value={f.closingBalance} onChange={(e) => setF({ ...f, closingBalance: e.target.value.replace(',', '.') })} />}</Field>
      </div>
      <Field label="Movimientos del extracto" hint="Pegue desde Excel o el CSV del banco: fecha; descripción; referencia; monto (negativo = débito) — o fecha; descripción; referencia; débito; crédito">
        {(p) => <Textarea {...p} className="num min-h-48 text-sm" placeholder={'03/02/2026;COMISION MANTENIMIENTO;;-2.50\n06/02/2026;TRANSFERENCIA;TRX-1;-200.00'} value={f.csv} onChange={(e) => setF({ ...f, csv: e.target.value })} />}
      </Field>
      <p className={cn('num mt-2 text-sm', Math.abs(Number(f.openingBalance || 0) + sum - Number(f.closingBalance || 0)) > 0.005 ? 'text-danger' : 'text-ok')}>
        {lines.length} líneas · suma {fmtMoney(sum)} · saldo inicial + movimientos = {fmtMoney(Number(f.openingBalance || 0) + sum)} (extracto: {fmtMoney(f.closingBalance || 0)})
      </p>
    </Sheet>
  );
}

function StatementSheet({ id, onClose }: { id: string; onClose(): void }) {
  const { can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const accounts = useAccounts();
  const q = useQuery({ queryKey: ['statement', id], queryFn: () => get<Statement>(`/banking/statements/${id}`) });
  const [error, setError] = useState<string | null>(null);
  const [create, setCreate] = useState<{ lineId: string; kind: string; counterpartAccountId: string } | null>(null);
  const s = q.data;
  const editable = s?.status === 'open' && can('banking.statement.reconcile');
  const run = async (fn: () => Promise<unknown>, msg?: string) => {
    setError(null);
    try { await fn(); await q.refetch(); await qc.invalidateQueries({ queryKey: ['statements'] }); await qc.invalidateQueries({ queryKey: ['bank-movements'] }); if (msg) toast(msg); }
    catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  return (
    <Sheet open onClose={onClose} wide title={s ? `Conciliación ${s.accountName}` : 'Conciliación'} description={s ? `${formatDate(s.periodFrom)} – ${formatDate(s.periodTo)}` : undefined}
      footer={!s ? undefined : s.status === 'open'
        ? editable && <><Button variant="secondary" className="mr-auto" onClick={() => run(() => post(`/banking/statements/${id}/auto-match`), 'Emparejamiento automático aplicado')}><Wand2 className="size-4" />Emparejar automáticamente</Button>
          <Button disabled={!s.summary.canClose} onClick={() => run(() => post(`/banking/statements/${id}/close`), 'Extracto conciliado')}>Cerrar conciliación</Button></>
        : can('banking.statement.reconcile') && <Button variant="ghost" onClick={() => run(() => post(`/banking/statements/${id}/reopen`), 'Conciliación reabierta')}>Reabrir</Button>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      {!s ? <Spinner /> : (
        <>
          <div className="mb-4 grid grid-cols-4 gap-2">
            {[['Saldo en libros', s.summary.bookBalance], ['(−) Partidas en tránsito', s.summary.outstandingTotal], ['(+) Solo en el banco', s.summary.unmatchedTotal], ['Saldo según banco', s.summary.statementBalance]].map(([l, v]) => (
              <div key={l} className="rounded-md border border-line px-3 py-2"><p className="text-sm text-ink-soft">{l}</p><p className="num text-lg font-semibold">{fmtMoney(v)}</p></div>
            ))}
          </div>
          <p className="mb-3 text-sm">{s.status === 'reconciled' ? <Badge tone="ok">Conciliado</Badge> : s.summary.canClose ? <Badge tone="ok">Listo para cerrar</Badge>
            : <Badge tone="warn">{s.summary.unmatchedLines ? `${s.summary.unmatchedLines} líneas sin explicar` : `Diferencia ${fmtMoney(s.summary.difference)} con lo conciliado antes`}</Badge>}</p>
          <Section title="Extracto del banco">
            <DataTable rows={s.lines} columns={[
              { key: 'd', header: 'Fecha', cell: (l) => <span className="num">{formatDate(l.lineDate)}</span>, className: 'w-28' },
              { key: 'c', header: 'Descripción', cell: (l) => <span className="text-sm">{l.description}{l.reference ? ` · ${l.reference}` : ''}</span> },
              { key: 'a', header: 'Monto', cell: (l) => <span className={cn('num', Number(l.amount) < 0 && 'text-danger')}>{fmtMoney(l.amount)}</span>, align: 'right', className: 'w-32' },
              { key: 'm', header: 'En libros', className: 'w-80', cell: (l) => l.movementId
                ? <span className="flex items-center gap-2 text-sm"><Badge tone="ok">{l.movementNumber}</Badge><span className="truncate">{l.movementDescription}</span>
                  {editable && <button type="button" aria-label="Deshacer emparejamiento" className="text-ink-faint hover:text-ink" onClick={() => run(() => post(`/banking/statements/${id}/unmatch`, { lineId: l.id }))}><X className="size-3.5" /></button>}</span>
                : editable ? <span className="flex gap-1">
                  <Select aria-label="Emparejar con" className="h-8 text-sm" value="" onChange={(e) => e.target.value && void run(() => post(`/banking/statements/${id}/match`, { lineId: l.id, movementId: e.target.value }))}>
                    <option value="">Emparejar con…</option>{s.outstanding.filter((m) => Number(m.amount) === Number(l.amount)).map((m) => <option key={m.id} value={m.id}>{m.number} · {formatDate(m.movementDate)} · {m.description}</option>)}
                  </Select>
                  <Button size="sm" variant="ghost" onClick={() => setCreate({ lineId: l.id, kind: Number(l.amount) < 0 ? 'charge' : 'interest', counterpartAccountId: '' })}>Registrar</Button></span>
                : <Badge tone="warn">Sin explicar</Badge> },
            ]} />
          </Section>
          <div className="mt-4"><Section title={`Partidas en tránsito (en libros, aún no en el banco): ${s.outstanding.length}`}>
            <DataTable rows={s.outstanding} empty={<p className="p-3 text-ink-soft">Ninguna.</p>} columns={[
              { key: 'n', header: 'Número', cell: (m) => <span className="num">{m.number}</span>, className: 'w-28' },
              { key: 'd', header: 'Fecha', cell: (m) => <span className="num">{formatDate(m.movementDate)}</span>, className: 'w-28' },
              { key: 'c', header: 'Concepto', cell: (m) => <span className="text-sm">{m.description}{m.checkNumber ? ` · cheque ${m.checkNumber}` : ''}</span> },
              { key: 'a', header: 'Monto', cell: (m) => fmtMoney(m.amount), align: 'right' },
            ]} />
          </Section></div>
        </>
      )}
      {create && (
        <Sheet open onClose={() => setCreate(null)} title="Registrar movimiento del extracto" footer={<Button disabled={!create.counterpartAccountId} onClick={() => run(async () => { await post(`/banking/statements/${id}/lines/${create.lineId}/create-movement`, { kind: create.kind, counterpartAccountId: create.counterpartAccountId }); setCreate(null); }, 'Movimiento registrado y emparejado')}>Registrar</Button>}>
          <div className="flex flex-col gap-3">
            <Field label="Tipo">{(p) => <Select {...p} value={create.kind} onChange={(e) => setCreate({ ...create, kind: e.target.value })}>
              <option value="charge">Nota de débito / comisión</option><option value="withdrawal">Retiro</option><option value="interest">Intereses</option><option value="deposit">Depósito</option><option value="other">Otro</option></Select>}</Field>
            <Field label="Contrapartida contable">{() => <AccountSelect value={create.counterpartAccountId} onChange={(v) => setCreate({ ...create, counterpartAccountId: v })} accounts={accounts.data} />}</Field>
          </div>
        </Sheet>
      )}
    </Sheet>
  );
}
