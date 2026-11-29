'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { AccountSelect } from '@/components/entries-panel';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Select, Textarea } from '@/components/ui/field';
import { Alert, Badge, PageHeader, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { useToast } from '@/components/ui/toast';
import { useAccounts, useBankAccounts } from '@/lib/accounting';
import { ApiError, get, post, put } from '@/lib/api';
import { useSession } from '@/lib/session';
import type { Branch, Warehouse } from '@/lib/types';
import { useErrorText } from '@/lib/use-error-text';
import { cn } from '@/lib/utils';

interface Role { code: string; name: string; description: string | null; isSystem: boolean }
interface Mapping { id: string; role: string; scopeType: string; scopeId: string; accountId: string; accountCode: string; accountName: string }
interface Rule { id: string; eventType: string; code: string; name: string; description: string | null; definition: unknown; isActive: boolean; isCustom: boolean }
const SCOPES: Record<string, string> = { product_category: 'Categoría de producto', tax: 'Impuesto', party: 'Tercero', bank_account: 'Cuenta bancaria / caja', payment_method: 'Forma de pago', warehouse: 'Bodega', branch: 'Sucursal' };
const METHODS: Record<string, string> = { cash: 'Efectivo', transfer: 'Transferencia', check: 'Cheque', card: 'Tarjeta', withholding: 'Retención recibida', credit: 'Crédito', other: 'Otro' };
const KINDS: Record<string, string> = { 'kind:vat': 'Todo IVA', 'kind:withholding_income': 'Retenciones de renta', 'kind:withholding_vat': 'Retenciones de IVA', 'kind:excise': 'ICE' };

export default function MatrixPage() {
  const [tab, setTab] = useState<'accounts' | 'rules'>('accounts');
  return (
    <>
      <PageHeader title="Matriz contable" description="Define qué cuentas usa cada asiento automático. Cada rol tiene una cuenta por defecto y excepciones más específicas (por categoría, impuesto, tercero, banco, forma de pago, bodega o sucursal); gana la más específica." />
      <div role="tablist" className="mb-4 flex gap-1 border-b border-line">
        {([['accounts', 'Cuentas por rol'], ['rules', 'Reglas de contabilización']] as const).map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cn('-mb-px border-b-2 px-3 py-2', tab === k ? 'border-primary font-medium' : 'border-transparent text-ink-soft')}>{l}</button>
        ))}
      </div>
      {tab === 'accounts' ? <RoleAccounts /> : <Rules />}
    </>
  );
}

function useScopeOptions() {
  const cats = useQuery({ queryKey: ['categories'], queryFn: () => get<Array<{ id: string; name: string }>>('/inventory/categories').catch(() => []) });
  const taxes = useQuery({ queryKey: ['taxes', 'all'], queryFn: () => get<Array<{ id: string; code: string; name: string }>>('/taxes') });
  const parties = useQuery({ queryKey: ['parties-all'], queryFn: async () => (await get<{ items: Array<{ id: string; legalName: string }> }>('/parties', { limit: 200 })).items });
  const banks = useBankAccounts();
  const whs = useQuery({ queryKey: ['warehouses'], queryFn: () => get<Warehouse[]>('/warehouses') });
  const branches = useQuery({ queryKey: ['branches'], queryFn: () => get<Branch[]>('/branches') });
  return useMemo<Record<string, Array<[string, string]>>>(() => ({
    product_category: (cats.data ?? []).map((c) => [c.id, c.name]),
    tax: [...Object.entries(KINDS), ...(taxes.data ?? []).map((t) => [t.id, `${t.code} · ${t.name}`] as [string, string])],
    party: (parties.data ?? []).map((p) => [p.id, p.legalName]),
    bank_account: (banks.data ?? []).map((b) => [b.id, b.name]),
    payment_method: Object.entries(METHODS),
    warehouse: (whs.data ?? []).map((w) => [w.id, w.name]),
    branch: (branches.data ?? []).map((b) => [b.id, b.name]),
  }), [cats.data, taxes.data, parties.data, banks.data, whs.data, branches.data]);
}

function RoleAccounts() {
  const { can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const accounts = useAccounts();
  const roles = useQuery({ queryKey: ['acc-roles'], queryFn: () => get<Role[]>('/accounting/roles') });
  const maps = useQuery({ queryKey: ['acc-mappings'], queryFn: () => get<Mapping[]>('/accounting/mappings') });
  const options = useScopeOptions();
  const [open, setOpen] = useState<string | null>(null);
  const [add, setAdd] = useState({ scopeType: 'product_category', scopeId: '', accountId: '' });
  const editable = can('accounting.matrix.manage');
  const set = async (role: string, scopeType: string, scopeId: string, accountId: string | null) => {
    try {
      await put('/accounting/mappings', { role, scopeType, scopeId, accountId });
      await qc.invalidateQueries({ queryKey: ['acc-mappings'] });
      toast('Matriz actualizada');
      return true;
    } catch (e) { toast(e instanceof ApiError ? errorText(e) : 'Error inesperado', 'danger'); return false; }
  };
  const label = (m: Mapping) => options[m.scopeType]?.find(([id]) => id === m.scopeId)?.[1] ?? m.scopeId;
  if (roles.isLoading || maps.isLoading) return <Spinner />;
  return (
    <div className="flex max-w-5xl flex-col divide-y divide-line rounded-lg border border-line bg-surface">
      {roles.data?.map((r) => {
        const def = maps.data?.find((m) => m.role === r.code && m.scopeType === 'default');
        const exceptions = maps.data?.filter((m) => m.role === r.code && m.scopeType !== 'default') ?? [];
        const expanded = open === r.code;
        return (
          <div key={r.code} className="px-4 py-3">
            <div className="grid grid-cols-[1.5rem_1fr_24rem] items-center gap-3">
              <button type="button" aria-label={expanded ? 'Ocultar excepciones' : 'Ver excepciones'} onClick={() => setOpen(expanded ? null : r.code)}>{expanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}</button>
              <div>
                <p className="font-medium">{r.name} {exceptions.length > 0 && <Badge tone="primary">{exceptions.length} excepciones</Badge>}</p>
                <p className="text-sm text-ink-soft">{r.description}</p>
              </div>
              {editable ? <AccountSelect ariaLabel={`Cuenta por defecto de ${r.name}`} value={def?.accountId ?? ''} accounts={accounts.data} onChange={(v) => v && void set(r.code, 'default', '', v)} placeholder="Sin cuenta" />
                : <span className="num">{def ? `${def.accountCode} · ${def.accountName}` : '—'}</span>}
            </div>
            {expanded && (
              <div className="ml-9 mt-3 flex flex-col gap-2">
                {exceptions.map((m) => (
                  <div key={m.id} className="grid grid-cols-[14rem_1fr_auto] items-center gap-2 text-sm">
                    <span><span className="text-ink-soft">{SCOPES[m.scopeType]}:</span> {label(m)}</span>
                    <span className="num">{m.accountCode} · {m.accountName}</span>
                    {editable && <button type="button" aria-label="Quitar excepción" className="p-1 text-ink-faint hover:text-ink" onClick={() => void set(r.code, m.scopeType, m.scopeId, null)}><X className="size-4" /></button>}
                  </div>
                ))}
                {editable && (
                  <div className="grid grid-cols-[12rem_14rem_1fr_auto] gap-2">
                    <Select aria-label="Tipo de excepción" value={add.scopeType} onChange={(e) => setAdd({ ...add, scopeType: e.target.value, scopeId: '' })}>{Object.entries(SCOPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
                    <Select aria-label="Aplica a" value={add.scopeId} onChange={(e) => setAdd({ ...add, scopeId: e.target.value })}><option value="">Seleccione…</option>{(options[add.scopeType] ?? []).map(([id, l]) => <option key={id} value={id}>{l}</option>)}</Select>
                    <AccountSelect ariaLabel="Cuenta de la excepción" value={add.accountId} accounts={accounts.data} onChange={(v) => setAdd({ ...add, accountId: v })} />
                    <Button size="sm" disabled={!add.scopeId || !add.accountId} onClick={async () => { if (await set(r.code, add.scopeType, add.scopeId, add.accountId)) setAdd({ ...add, scopeId: '', accountId: '' }); }}>Agregar</Button>
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function Rules() {
  const { can } = useSession();
  const rules = useQuery({ queryKey: ['acc-rules'], queryFn: () => get<Rule[]>('/accounting/rules') });
  const events = useQuery({ queryKey: ['acc-events'], queryFn: () => get<Array<{ type: string; label: string }>>('/accounting/events') });
  const [sel, setSel] = useState<Rule | null>(null);
  if (rules.isLoading) return <Spinner />;
  return (
    <>
      <div className="flex max-w-5xl flex-col divide-y divide-line rounded-lg border border-line bg-surface">
        {rules.data?.map((r) => (
          <button key={r.id} type="button" className="flex items-center gap-4 px-4 py-3 text-left hover:bg-paper" onClick={() => setSel(r)}>
            <div className="flex-1">
              <p className="font-medium">{r.name} {!r.isActive && <Badge>Inactiva</Badge>} {r.isCustom && <Badge tone="warn">Modificada</Badge>}</p>
              <p className="text-sm text-ink-soft">{r.description}</p>
            </div>
            <span className="text-sm text-ink-soft">{events.data?.find((e) => e.type === r.eventType)?.label ?? r.eventType}</span>
          </button>
        ))}
      </div>
      {sel && <RuleSheet rule={sel} editable={can('accounting.matrix.manage')} onClose={() => setSel(null)} />}
    </>
  );
}

function RuleSheet({ rule, editable, onClose }: { rule: Rule; editable: boolean; onClose(): void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const [text, setText] = useState(JSON.stringify(rule.definition, null, 2));
  const [active, setActive] = useState(rule.isActive);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>, msg: string) => {
    setError(null);
    try { await fn(); await qc.invalidateQueries({ queryKey: ['acc-rules'] }); toast(msg); onClose(); } catch (e) { setError(e instanceof ApiError ? errorText(e) : (e as Error).message); }
  };
  const save = () => run(async () => {
    let definition: unknown;
    try { definition = JSON.parse(text); } catch { throw new Error('El JSON no es válido'); }
    await put(`/accounting/rules/${rule.id}`, { name: rule.name, description: rule.description, definition, isActive: active });
  }, 'Regla guardada');
  return (
    <Sheet open onClose={onClose} wide title={rule.name} description={rule.description ?? undefined}
      footer={editable ? <>{!rule.isCustom ? null : <Button variant="ghost" className="mr-auto" onClick={() => run(() => post(`/accounting/rules/${rule.id}/reset`), 'Regla restaurada')}>Restaurar original</Button>}<Button onClick={save}>Guardar</Button></> : undefined}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      <div className="mb-3"><Checkbox label="Activa" checked={active} onChange={setActive} /></div>
      <Field label="Definición" hint="side: debit/credit · account: rol de la matriz o @campo con el id de una cuenta · amount: campo del documento (total) o del ítem (item.subtotal) · per: lines, taxes, moves, withholdings · when / condition: condición JsonLogic. Montos negativos invierten el lado.">
        {(p) => <Textarea {...p} readOnly={!editable} className="num min-h-96 text-sm" value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} />}
      </Field>
    </Sheet>
  );
}
