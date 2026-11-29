'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Landmark, Plus, Wallet } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { AccountSelect } from '@/components/entries-panel';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select } from '@/components/ui/field';
import { Alert, Badge, EmptyState, PageHeader, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { useToast } from '@/components/ui/toast';
import { useAccounts } from '@/lib/accounting';
import { ApiError, get, post, put } from '@/lib/api';
import { fmtMoney } from '@/lib/format';
import { today } from '@/lib/inventory';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';

interface BankAccount { id: string; kind: 'bank' | 'cash'; code: string; name: string; bankName: string | null; accountNumber: string | null; accountType: 'checking' | 'savings' | null;
  currency: string; nextCheckNumber: number | null; isActive: boolean; balance: string; unreconciled: number; glAccountId: string | null; glAccount: string | null }

export default function BankAccountsPage() {
  const { can } = useSession();
  const q = useQuery({ queryKey: ['bank-accounts'], queryFn: () => get<BankAccount[]>('/banking/accounts') });
  const [sel, setSel] = useState<BankAccount | 'new' | null>(null);
  return (
    <>
      <PageHeader title="Cuentas bancarias y cajas" description="Cada cuenta está ligada a una cuenta contable. Los cobros y pagos que indiquen la cuenta se registran aquí automáticamente."
        actions={can('banking.account.manage') && <Button onClick={() => setSel('new')}><Plus className="size-4" />Nueva cuenta o caja</Button>} />
      {q.isLoading ? <Spinner /> : !q.data?.length ? <EmptyState title="Sin cuentas bancarias ni cajas" /> : (
        <div className="grid max-w-6xl grid-cols-3 gap-3">
          {q.data.map((a) => (
            <button key={a.id} type="button" onClick={() => setSel(a)} className="rounded-lg border border-line bg-surface p-4 text-left hover:border-ink-faint">
              <div className="mb-2 flex items-center gap-2">{a.kind === 'bank' ? <Landmark className="size-4 text-ink-soft" /> : <Wallet className="size-4 text-ink-soft" />}
                <span className="font-medium">{a.name}</span>{!a.isActive && <Badge>Inactiva</Badge>}</div>
              <p className="num text-2xl font-semibold">{fmtMoney(a.balance)} <span className="text-sm font-normal text-ink-soft">{a.currency}</span></p>
              <p className="text-sm text-ink-soft">{a.kind === 'bank' ? `${a.bankName ?? ''} · ${a.accountNumber ?? ''}` : 'Caja'}</p>
              <p className="num text-sm text-ink-soft">{a.glAccount ?? 'Sin cuenta contable'}</p>
              <p className="mt-2 text-sm"><Link className="underline" href={`/banking/movements?account=${a.id}`} onClick={(e) => e.stopPropagation()}>Movimientos</Link>{a.unreconciled > 0 && a.kind === 'bank' && <span className="text-ink-soft"> · {a.unreconciled} sin conciliar</span>}</p>
            </button>
          ))}
        </div>
      )}
      {sel && <AccountSheet account={sel === 'new' ? null : sel} onClose={() => setSel(null)} />}
    </>
  );
}

function AccountSheet({ account, onClose }: { account: BankAccount | null; onClose(): void }) {
  const { can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const accounts = useAccounts();
  const [f, setF] = useState({ kind: account?.kind ?? 'bank', code: account?.code ?? '', name: account?.name ?? '', bankName: account?.bankName ?? '', accountNumber: account?.accountNumber ?? '',
    accountType: account?.accountType ?? 'checking', glAccountId: account?.glAccountId ?? '', nextCheckNumber: account?.nextCheckNumber ? String(account.nextCheckNumber) : '', isActive: account?.isActive ?? true,
    openingBalance: '', openingDate: today() });
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setError(null);
    try {
      const body = { ...f, bankName: f.bankName || null, accountNumber: f.accountNumber || null, accountType: f.kind === 'bank' ? f.accountType : null,
        nextCheckNumber: f.nextCheckNumber ? Number(f.nextCheckNumber) : null, openingBalance: f.openingBalance || null, openingDate: f.openingBalance ? f.openingDate : null };
      if (account) await put(`/banking/accounts/${account.id}`, body); else await post('/banking/accounts', body);
      await qc.invalidateQueries({ queryKey: ['bank-accounts'] });
      toast('Cuenta guardada'); onClose();
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  return (
    <Sheet open onClose={onClose} title={account ? account.name : 'Nueva cuenta bancaria o caja'} footer={can('banking.account.manage') ? <Button onClick={save}>Guardar</Button> : undefined}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      <fieldset disabled={!can('banking.account.manage')} className="flex flex-col gap-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Tipo">{(p) => <Select {...p} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as 'bank' })}><option value="bank">Cuenta bancaria</option><option value="cash">Caja</option></Select>}</Field>
          <Field label="Código">{(p) => <Input {...p} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} />}</Field>
        </div>
        <Field label="Nombre">{(p) => <Input {...p} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
        {f.kind === 'bank' && <>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Banco">{(p) => <Input {...p} value={f.bankName} onChange={(e) => setF({ ...f, bankName: e.target.value })} />}</Field>
            <Field label="Número de cuenta">{(p) => <Input {...p} className="num" value={f.accountNumber} onChange={(e) => setF({ ...f, accountNumber: e.target.value })} />}</Field>
            <Field label="Tipo de cuenta">{(p) => <Select {...p} value={f.accountType} onChange={(e) => setF({ ...f, accountType: e.target.value as 'checking' })}><option value="checking">Corriente</option><option value="savings">Ahorros</option></Select>}</Field>
            <Field label="Próximo cheque" hint="Numera los cheques automáticamente">{(p) => <Input {...p} className="num" value={f.nextCheckNumber} onChange={(e) => setF({ ...f, nextCheckNumber: e.target.value.replace(/\D/g, '') })} />}</Field>
          </div>
        </>}
        <Field label="Cuenta contable" hint="Cuenta de activo de detalle; se marca como efectivo para el flujo de caja">{() => <AccountSelect value={f.glAccountId} onChange={(v) => setF({ ...f, glAccountId: v })} accounts={accounts.data} filter={(a) => a.type === 'asset'} />}</Field>
        {!account && <div className="grid grid-cols-2 gap-3">
          <Field label="Saldo inicial" hint="Contra saldos iniciales (patrimonio)">{(p) => <Input {...p} className="num" value={f.openingBalance} onChange={(e) => setF({ ...f, openingBalance: e.target.value.replace(',', '.') })} />}</Field>
          <Field label="Fecha del saldo">{(p) => <Input {...p} type="date" value={f.openingDate} onChange={(e) => setF({ ...f, openingDate: e.target.value })} />}</Field>
        </div>}
        <Checkbox label="Activa" checked={f.isActive} onChange={(v) => setF({ ...f, isActive: v })} />
      </fieldset>
    </Sheet>
  );
}
