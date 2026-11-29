'use client';
import { useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select } from '@/components/ui/field';
import { Alert, Badge, PageHeader, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { type Account, ACCOUNT_TYPES, CASH_FLOW, useAccounts } from '@/lib/accounting';
import { ApiError, post, put } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { cn } from '@/lib/utils';

export default function AccountsPage() {
  const { can } = useSession();
  const q = useAccounts();
  const [search, setSearch] = useState('');
  const [sel, setSel] = useState<Account | 'new' | null>(null);
  const [parent, setParent] = useState<Account | null>(null);
  const rows = useMemo(() => {
    const s = search.trim().toLowerCase();
    return (q.data ?? []).filter((a) => !s || a.code.startsWith(s) || a.name.toLowerCase().includes(s));
  }, [q.data, search]);
  return (
    <>
      <PageHeader title="Plan de cuentas" description="Cuentas de grupo (en negrita) agrupan a las de detalle, que son las únicas que reciben movimientos. Vino de la plantilla de la localización y se adapta libremente."
        actions={can('accounting.account.manage') && <Button onClick={() => { setParent(null); setSel('new'); }}><Plus className="size-4" />Nueva cuenta</Button>} />
      <div className="mb-3 w-80"><Input aria-label="Buscar cuenta" placeholder="Buscar por código o nombre" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={rows} onRowClick={(a) => { setParent(null); setSel(a); }} columns={[
          { key: 'c', header: 'Código', cell: (a) => <span className={cn('num', !a.isPostable && 'font-semibold')} style={{ paddingLeft: (a.level - 1) * 14 }}>{a.code}</span>, className: 'w-48' },
          { key: 'n', header: 'Cuenta', cell: (a) => <span className={cn(!a.isPostable && 'font-semibold', !a.isActive && 'text-ink-faint line-through')}>{a.name}</span> },
          { key: 't', header: 'Tipo', cell: (a) => ACCOUNT_TYPES[a.type], className: 'w-36' },
          { key: 'f', header: '', cell: (a) => <span className="flex gap-1">{a.isCash && <Badge tone="primary">Efectivo</Badge>}{a.requiresCostCenter && <Badge>Centro de costo</Badge>}{a.hasMovements && <Badge tone="ok">Con movimientos</Badge>}</span> },
          { key: 'a', header: '', cell: (a) => (!a.hasMovements && can('accounting.account.manage') ? <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); setParent(a); setSel('new'); }}>+ Subcuenta</Button> : null), className: 'w-32' },
        ]} />
      )}
      {sel && <AccountSheet account={sel === 'new' ? null : sel} parent={parent} accounts={q.data ?? []} onClose={() => setSel(null)} />}
    </>
  );
}

function AccountSheet({ account, parent, accounts, onClose }: { account: Account | null; parent: Account | null; accounts: Account[]; onClose(): void }) {
  const { can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const children = (code: string) => accounts.filter((a) => a.code.startsWith(`${code}.`) && a.level === code.split('.').length + 1).length;
  const [f, setF] = useState(() => account
    ? { code: account.code, name: account.name, parentId: account.parentId ?? '', type: account.type, isPostable: account.isPostable, requiresCostCenter: account.requiresCostCenter,
      requiresParty: account.requiresParty, isCash: account.isCash, cashFlowCategory: account.cashFlowCategory ?? 'operating', isActive: account.isActive }
    : { code: parent ? `${parent.code}.${String(children(parent.code) + 1).padStart(2, '0')}` : '', name: '', parentId: parent?.id ?? '', type: parent?.type ?? 'expense', isPostable: true,
      requiresCostCenter: false, requiresParty: false, isCash: false, cashFlowCategory: 'operating' as const, isActive: true });
  const [error, setError] = useState<string | null>(null);
  const groupParent = accounts.find((a) => a.id === f.parentId);
  const save = async () => {
    setError(null);
    try {
      const body = { ...f, parentId: f.parentId || null, type: groupParent ? undefined : f.type, cashFlowCategory: f.isCash ? null : f.cashFlowCategory };
      if (account) await put(`/accounting/accounts/${account.id}`, body); else await post('/accounting/accounts', body);
      await qc.invalidateQueries({ queryKey: ['accounts'] });
      toast('Cuenta guardada');
      onClose();
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  return (
    <Sheet open onClose={onClose} title={account ? `${account.code} ${account.name}` : 'Nueva cuenta'} description={account?.hasMovements ? 'Tiene movimientos: código y tipo ya no se pueden cambiar' : undefined}
      footer={can('accounting.account.manage') ? <Button onClick={save}>Guardar</Button> : undefined}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      <fieldset disabled={!can('accounting.account.manage')} className="flex flex-col gap-3">
        <Field label="Cuenta de grupo (padre)">{(p) => <Select {...p} value={f.parentId} onChange={(e) => setF({ ...f, parentId: e.target.value })}>
          <option value="">— Sin padre (cuenta raíz) —</option>
          {accounts.filter((a) => !a.hasMovements && a.id !== account?.id).map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
        </Select>}</Field>
        <div className="grid grid-cols-3 gap-3">
          <Field label="Código" hint={groupParent ? `Empieza con ${groupParent.code}.` : undefined}>{(p) => <Input {...p} className="num" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.trim() })} />}</Field>
          <Field label="Nombre" className="col-span-2">{(p) => <Input {...p} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
        </div>
        <Field label="Tipo" hint={groupParent ? 'Lo hereda de la cuenta padre' : undefined}>{(p) => <Select {...p} disabled={Boolean(groupParent)} value={groupParent?.type ?? f.type} onChange={(e) => setF({ ...f, type: e.target.value as Account['type'] })}>
          {Object.entries(ACCOUNT_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>}</Field>
        <Checkbox label="De detalle (recibe movimientos)" checked={f.isPostable} onChange={(v) => setF({ ...f, isPostable: v })} />
        <Checkbox label="Es caja o bancos (efectivo)" checked={f.isCash} onChange={(v) => setF({ ...f, isCash: v })} />
        {!f.isCash && <Field label="Flujo de efectivo" hint="Cómo se clasifica en el estado de flujo de efectivo cuando es contrapartida de caja/bancos">{(p) => <Select {...p} value={f.cashFlowCategory} onChange={(e) => setF({ ...f, cashFlowCategory: e.target.value as 'operating' })}>
          {Object.entries(CASH_FLOW).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>}</Field>}
        <Checkbox label="Exige centro de costo" checked={f.requiresCostCenter} onChange={(v) => setF({ ...f, requiresCostCenter: v })} />
        <Checkbox label="Exige tercero" checked={f.requiresParty} onChange={(v) => setF({ ...f, requiresParty: v })} />
        <Checkbox label="Activa" checked={f.isActive} onChange={(v) => setF({ ...f, isActive: v })} />
      </fieldset>
    </Sheet>
  );
}
