'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeftRight, Plus } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { VoidButton } from '@/components/doc-sheet';
import { DocStatus } from '@/components/doc-status';
import { AccountSelect, EntriesPanel } from '@/components/entries-panel';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/field';
import { Alert, Badge, EmptyState, PageHeader, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { useAccounts, useBankAccounts } from '@/lib/accounting';
import { ApiError, get, post } from '@/lib/api';
import { fmtMoney } from '@/lib/format';
import { today } from '@/lib/inventory';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { cn, formatDate } from '@/lib/utils';

const KIND: Record<string, string> = { opening: 'Saldo inicial', deposit: 'Depósito', withdrawal: 'Retiro', charge: 'Nota de débito / comisión', interest: 'Intereses', check: 'Cheque',
  transfer_in: 'Transferencia recibida', transfer_out: 'Transferencia enviada', collection: 'Cobro', payment: 'Pago', other: 'Otro' };
interface Movement { id: string; number: string; bankAccountId: string; accountName: string; movementDate: string; kind: string; amount: string; description: string; reference: string | null;
  checkNumber: string | null; partyName: string | null; status: string; statementLineId: string | null; transferId: string | null; sourceEntity: string | null; voidReason: string | null }

function MovementsPage() {
  const { can } = useSession();
  const params = useSearchParams();
  const banks = useBankAccounts();
  const [account, setAccount] = useState(params.get('account') ?? '');
  const [sel, setSel] = useState<Movement | null>(null);
  const [form, setForm] = useState<'movement' | 'transfer' | null>(null);
  const q = useQuery({ queryKey: ['bank-movements', account], queryFn: () => get<Movement[]>('/banking/movements', { bankAccountId: account || undefined }) });
  return (
    <>
      <PageHeader title="Movimientos bancarios" description="Depósitos, retiros, comisiones, cheques y transferencias. Cada movimiento propio genera su asiento; los de cobros y pagos ya vienen contabilizados por su documento."
        actions={can('banking.movement.write') && <div className="flex gap-2"><Button variant="secondary" onClick={() => setForm('transfer')}><ArrowLeftRight className="size-4" />Transferencia</Button><Button onClick={() => setForm('movement')}><Plus className="size-4" />Movimiento</Button></div>} />
      <div className="mb-3 w-80"><Field label="Cuenta">{(p) => <Select {...p} value={account} onChange={(e) => setAccount(e.target.value)}><option value="">Todas</option>{banks.data?.map((b) => <option key={b.id} value={b.id}>{b.name} · {fmtMoney(b.balance)}</option>)}</Select>}</Field></div>
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={q.data ?? []} onRowClick={setSel} empty={<EmptyState title="Sin movimientos" />} columns={[
          { key: 'n', header: 'Número', cell: (m) => <span className="num font-medium">{m.number}</span>, className: 'w-28' },
          { key: 'd', header: 'Fecha', cell: (m) => <span className="num">{formatDate(m.movementDate)}</span>, className: 'w-28' },
          { key: 'a', header: 'Cuenta', cell: (m) => m.accountName },
          { key: 'k', header: 'Tipo', cell: (m) => `${KIND[m.kind] ?? m.kind}${m.checkNumber ? ` ${m.checkNumber}` : ''}` },
          { key: 'c', header: 'Concepto', cell: (m) => <span className="line-clamp-1 text-sm">{m.description}{m.partyName ? ` · ${m.partyName}` : ''}</span> },
          { key: 'v', header: 'Monto', cell: (m) => <span className={cn('num', Number(m.amount) < 0 && 'text-danger', m.status === 'voided' && 'line-through')}>{fmtMoney(m.amount)}</span>, align: 'right' },
          { key: 's', header: '', cell: (m) => (m.status === 'voided' ? <DocStatus status="voided" /> : m.statementLineId ? <Badge tone="ok">Conciliado</Badge> : null), className: 'w-28' },
        ]} />
      )}
      {sel && <MovementSheet m={sel} onClose={() => setSel(null)} />}
      {form === 'movement' && <NewMovement defaultAccount={account} onClose={() => setForm(null)} />}
      {form === 'transfer' && <NewTransfer onClose={() => setForm(null)} />}
    </>
  );
}
export default function Page() { return <Suspense><MovementsPage /></Suspense>; }

function MovementSheet({ m, onClose }: { m: Movement; onClose(): void }) {
  const { can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const [error, setError] = useState<string | null>(null);
  const canVoid = m.status === 'posted' && !m.sourceEntity && !m.statementLineId && m.kind !== 'opening' && can('banking.movement.write');
  return (
    <Sheet open onClose={onClose} title={`Movimiento ${m.number}`} description={`${m.accountName} · ${formatDate(m.movementDate)}`}
      footer={canVoid ? <VoidButton onVoid={async (reason) => { setError(null); try { await post(`/banking/movements/${m.id}/void`, { reason }); await qc.invalidateQueries({ queryKey: ['bank-movements'] }); await qc.invalidateQueries({ queryKey: ['bank-accounts'] }); toast(m.transferId ? 'Transferencia anulada' : 'Movimiento anulado'); onClose(); } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error'); } }} /> : undefined}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      <dl className="grid grid-cols-[9rem_1fr] gap-y-1 text-base">
        <dt className="text-ink-soft">Tipo</dt><dd>{KIND[m.kind]}{m.checkNumber ? ` · cheque ${m.checkNumber}` : ''}</dd>
        <dt className="text-ink-soft">Monto</dt><dd className="num">{fmtMoney(m.amount)}</dd>
        <dt className="text-ink-soft">Concepto</dt><dd>{m.description}</dd>
        {m.reference && <><dt className="text-ink-soft">Referencia</dt><dd>{m.reference}</dd></>}
        {m.partyName && <><dt className="text-ink-soft">Tercero</dt><dd>{m.partyName}</dd></>}
        <dt className="text-ink-soft">Estado</dt><dd>{m.status === 'voided' ? `Anulado: ${m.voidReason}` : m.statementLineId ? 'Conciliado' : 'Pendiente de conciliar'}</dd>
      </dl>
      {m.sourceEntity && <p className="mt-3 text-sm text-ink-soft">Viene de un {m.sourceEntity === 'sales.collection' ? 'cobro' : 'pago'}: se anula desde ese documento.</p>}
      <EntriesPanel sourceId={m.transferId ?? m.id} />
    </Sheet>
  );
}

function NewMovement({ defaultAccount, onClose }: { defaultAccount: string; onClose(): void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const banks = useBankAccounts();
  const accounts = useAccounts();
  const [f, setF] = useState({ bankAccountId: defaultAccount, date: today(), kind: 'charge', direction: 'out', amount: '', description: '', reference: '', checkNumber: '', counterpartAccountId: '' });
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setError(null);
    try {
      await post('/banking/movements', { ...f, reference: f.reference || null, checkNumber: f.checkNumber || null, direction: f.kind === 'other' ? f.direction : undefined });
      for (const k of ['bank-movements', 'bank-accounts']) await qc.invalidateQueries({ queryKey: [k] });
      toast('Movimiento registrado y contabilizado'); onClose();
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  return (
    <Sheet open onClose={onClose} title="Nuevo movimiento" footer={<Button onClick={save} disabled={!f.bankAccountId || !Number(f.amount) || !f.counterpartAccountId}>Registrar</Button>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      <div className="flex flex-col gap-3">
        <Field label="Cuenta o caja">{(p) => <Select {...p} value={f.bankAccountId} onChange={(e) => setF({ ...f, bankAccountId: e.target.value })}><option value="">Seleccione…</option>{banks.data?.filter((b) => b.isActive).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select>}</Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Tipo">{(p) => <Select {...p} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{['deposit', 'withdrawal', 'charge', 'interest', 'check', 'other'].map((k) => <option key={k} value={k}>{KIND[k]}</option>)}</Select>}</Field>
          {f.kind === 'other' ? <Field label="Sentido">{(p) => <Select {...p} value={f.direction} onChange={(e) => setF({ ...f, direction: e.target.value })}><option value="in">Entrada</option><option value="out">Salida</option></Select>}</Field>
            : <Field label="Fecha">{(p) => <Input {...p} type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />}</Field>}
          <Field label="Monto">{(p) => <Input {...p} className="num" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value.replace(',', '.') })} />}</Field>
          {f.kind === 'check' ? <Field label="N.º de cheque" hint="Vacío = siguiente de la chequera">{(p) => <Input {...p} className="num" value={f.checkNumber} onChange={(e) => setF({ ...f, checkNumber: e.target.value })} />}</Field>
            : <Field label="Referencia">{(p) => <Input {...p} value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} />}</Field>}
        </div>
        <Field label="Concepto">{(p) => <Input {...p} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />}</Field>
        <Field label="Contrapartida contable" hint="Ej.: gastos bancarios, intereses ganados, préstamos, gasto pagado con cheque">{() => <AccountSelect value={f.counterpartAccountId} onChange={(v) => setF({ ...f, counterpartAccountId: v })} accounts={accounts.data} />}</Field>
      </div>
    </Sheet>
  );
}

function NewTransfer({ onClose }: { onClose(): void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const banks = useBankAccounts();
  const [f, setF] = useState({ fromBankAccountId: '', toBankAccountId: '', date: today(), amount: '', description: '', reference: '' });
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setError(null);
    try {
      await post('/banking/transfers', { ...f, description: f.description || null, reference: f.reference || null });
      for (const k of ['bank-movements', 'bank-accounts']) await qc.invalidateQueries({ queryKey: [k] });
      toast('Transferencia registrada'); onClose();
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  const opts = banks.data?.filter((b) => b.isActive) ?? [];
  return (
    <Sheet open onClose={onClose} title="Transferencia entre cuentas" description="Incluye depósitos de caja al banco y retiros del banco a caja" footer={<Button onClick={save} disabled={!f.fromBankAccountId || !f.toBankAccountId || !Number(f.amount)}>Registrar</Button>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      <div className="flex flex-col gap-3">
        <Field label="Desde">{(p) => <Select {...p} value={f.fromBankAccountId} onChange={(e) => setF({ ...f, fromBankAccountId: e.target.value })}><option value="">Seleccione…</option>{opts.map((b) => <option key={b.id} value={b.id}>{b.name} · {fmtMoney(b.balance)}</option>)}</Select>}</Field>
        <Field label="Hacia">{(p) => <Select {...p} value={f.toBankAccountId} onChange={(e) => setF({ ...f, toBankAccountId: e.target.value })}><option value="">Seleccione…</option>{opts.filter((b) => b.id !== f.fromBankAccountId).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select>}</Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Fecha">{(p) => <Input {...p} type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />}</Field>
          <Field label="Monto">{(p) => <Input {...p} className="num" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value.replace(',', '.') })} />}</Field>
        </div>
        <Field label="Concepto">{(p) => <Input {...p} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />}</Field>
        <Field label="Referencia">{(p) => <Input {...p} value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} />}</Field>
      </div>
    </Sheet>
  );
}
