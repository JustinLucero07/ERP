'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import { useState } from 'react';
import { ProductPicker } from '@/components/product-picker';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select } from '@/components/ui/field';
import { Alert, Badge, EmptyState, PageHeader, Section } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { useBankAccounts } from '@/lib/accounting';
import { ApiError, get, post, put } from '@/lib/api';
import { type Plan, type Seller, type Terminal, useCategories, usePlans, useSellers, useTerminals } from '@/lib/distribution';
import { useWarehouses } from '@/lib/inventory';
import { useCustomers } from '@/lib/sales';
import type { Branch } from '@/lib/types';
import { useErrorText } from '@/lib/use-error-text';

type Edit = { kind: 'seller'; item: Seller | null } | { kind: 'terminal'; item: Terminal | null } | { kind: 'plan'; item: Plan | null };

export default function DistributionSetupPage() {
  const sellers = useSellers();
  const terminals = useTerminals();
  const plans = usePlans();
  const warehouses = useWarehouses();
  const [edit, setEdit] = useState<Edit | null>(null);
  return (
    <>
      <PageHeader title="Configuración comercial" description="Vendedores, terminales de punto de venta y planes de comisiones." />
      <div className="flex flex-col gap-6">
        <Section title="Vendedores" actions={<Button size="sm" onClick={() => setEdit({ kind: 'seller', item: null })}><Plus className="size-3.5" />Nuevo vendedor</Button>}>
          <DataTable rows={sellers.data ?? []} onRowClick={(s) => setEdit({ kind: 'seller', item: s })} empty={<EmptyState title="Sin vendedores" />} columns={[
            { key: 'c', header: 'Código', cell: (s) => <span className="num">{s.code}</span>, className: 'w-24' }, { key: 'n', header: 'Nombre', cell: (s) => s.name },
            { key: 'p', header: 'Plan', cell: (s) => s.planName ?? '—' }, { key: 'w', header: 'Bodega móvil', cell: (s) => warehouses.data?.find((w) => w.id === s.warehouseId)?.name ?? '—' },
            { key: 'u', header: 'App', cell: (s) => (s.userId ? <Badge tone="ok">Con usuario</Badge> : '—') }, { key: 'a', header: '', cell: (s) => !s.isActive && <Badge>Inactivo</Badge> },
          ]} />
        </Section>
        <Section title="Terminales de punto de venta" actions={<Button size="sm" onClick={() => setEdit({ kind: 'terminal', item: null })}><Plus className="size-3.5" />Nueva terminal</Button>}>
          <DataTable rows={terminals.data ?? []} onRowClick={(t) => setEdit({ kind: 'terminal', item: t })} empty={<EmptyState title="Sin terminales" />} columns={[
            { key: 'c', header: 'Código', cell: (t) => <span className="num">{t.code}</span>, className: 'w-24' }, { key: 'n', header: 'Nombre', cell: (t) => t.name },
            { key: 'w', header: 'Bodega', cell: (t) => warehouses.data?.find((w) => w.id === t.warehouseId)?.name ?? '—' }, { key: 'a', header: '', cell: (t) => !t.isActive && <Badge>Inactiva</Badge> },
          ]} />
        </Section>
        <Section title="Planes de comisiones" actions={<Button size="sm" onClick={() => setEdit({ kind: 'plan', item: null })}><Plus className="size-3.5" />Nuevo plan</Button>}>
          <DataTable rows={plans.data ?? []} onRowClick={(p) => setEdit({ kind: 'plan', item: p })} empty={<EmptyState title="Sin planes" />} columns={[
            { key: 'c', header: 'Código', cell: (p) => <span className="num">{p.code}</span>, className: 'w-24' }, { key: 'n', header: 'Nombre', cell: (p) => p.name },
            { key: 'b', header: 'Base', cell: (p) => (p.basis === 'collected' ? 'Cobrado' : 'Facturado') }, { key: 'r', header: 'Tasa general', cell: (p) => `${Number(p.defaultRate)} %` },
            { key: 'x', header: 'Tasas especiales', cell: (p) => p.rules.length },
          ]} />
        </Section>
      </div>
      {edit?.kind === 'seller' && <SellerSheet item={edit.item} onClose={() => setEdit(null)} />}
      {edit?.kind === 'terminal' && <TerminalSheet item={edit.item} onClose={() => setEdit(null)} />}
      {edit?.kind === 'plan' && <PlanSheet item={edit.item} onClose={() => setEdit(null)} />}
    </>
  );
}

function useSave(key: string, onDone: () => void) {
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const [error, setError] = useState<string | null>(null);
  return { error, save: async (fn: () => Promise<unknown>) => { setError(null); try { await fn(); await qc.invalidateQueries({ queryKey: [key] }); toast('Guardado'); onDone(); } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); } } };
}

function SellerSheet({ item, onClose }: { item: Seller | null; onClose(): void }) {
  const plans = usePlans();
  const warehouses = useWarehouses();
  const banks = useBankAccounts();
  const users = useQuery({ queryKey: ['users'], retry: false, queryFn: () => get<Array<{ id: string; fullName: string; email: string }>>('/users').catch(() => []) });
  const [f, setF] = useState({ code: item?.code ?? '', legalName: '', idNumber: '', userId: item?.userId ?? '', commissionPlanId: item?.commissionPlanId ?? '', warehouseId: item?.warehouseId ?? '',
    cashAccountId: item?.cashAccountId ?? '', isActive: item?.isActive ?? true });
  const { error, save } = useSave('dist-sellers', onClose);
  const body = { code: f.code, userId: f.userId || null, commissionPlanId: f.commissionPlanId || null, warehouseId: f.warehouseId || null, cashAccountId: f.cashAccountId || null, isActive: f.isActive,
    ...(item ? {} : { party: { idType: 'national_id', idNumber: f.idNumber, legalName: f.legalName } }) };
  return (
    <Sheet open onClose={onClose} title={item ? item.name : 'Nuevo vendedor'} footer={<Button onClick={() => void save(() => (item ? put(`/distribution/sellers/${item.id}`, body) : post('/distribution/sellers', body)))}>Guardar</Button>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      <div className="flex flex-col gap-3">
        {!item && <div className="grid grid-cols-2 gap-3">
          <Field label="Nombre completo">{(p) => <Input {...p} value={f.legalName} onChange={(e) => setF({ ...f, legalName: e.target.value })} />}</Field>
          <Field label="Cédula">{(p) => <Input {...p} value={f.idNumber} onChange={(e) => setF({ ...f, idNumber: e.target.value })} />}</Field>
        </div>}
        <Field label="Código">{(p) => <Input {...p} className="w-32" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} />}</Field>
        <Field label="Usuario (app y atribución de ventas)">{(p) => <Select {...p} value={f.userId} onChange={(e) => setF({ ...f, userId: e.target.value })}><option value="">Sin usuario</option>{users.data?.map((u) => <option key={u.id} value={u.id}>{u.fullName} · {u.email}</option>)}</Select>}</Field>
        <Field label="Plan de comisiones">{(p) => <Select {...p} value={f.commissionPlanId} onChange={(e) => setF({ ...f, commissionPlanId: e.target.value })}><option value="">Sin comisión</option>{plans.data?.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>}</Field>
        <Field label="Bodega móvil (autoventa)">{(p) => <Select {...p} value={f.warehouseId} onChange={(e) => setF({ ...f, warehouseId: e.target.value })}><option value="">—</option>{warehouses.data?.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select>}</Field>
        <Field label="Caja para cobros en efectivo">{(p) => <Select {...p} value={f.cashAccountId} onChange={(e) => setF({ ...f, cashAccountId: e.target.value })}><option value="">—</option>{banks.data?.filter((b) => b.kind === 'cash').map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select>}</Field>
        <Checkbox label="Activo" checked={f.isActive} onChange={(v) => setF({ ...f, isActive: v })} />
      </div>
    </Sheet>
  );
}

function TerminalSheet({ item, onClose }: { item: Terminal | null; onClose(): void }) {
  const warehouses = useWarehouses();
  const banks = useBankAccounts();
  const customers = useCustomers();
  const branches = useQuery({ queryKey: ['branches'], queryFn: () => get<Branch[]>('/branches') });
  const [f, setF] = useState({ code: item?.code ?? '', name: item?.name ?? '', branchId: item?.branchId ?? '', warehouseId: item?.warehouseId ?? '', cashAccountId: item?.cashAccountId ?? '',
    cardAccountId: item?.cardAccountId ?? '', transferAccountId: item?.transferAccountId ?? '', defaultCustomerId: item?.defaultCustomerId ?? '', isActive: item?.isActive ?? true });
  const { error, save } = useSave('dist-terminals', onClose);
  const body = { ...f, cardAccountId: f.cardAccountId || null, transferAccountId: f.transferAccountId || null };
  const sel = (k: keyof typeof f, label: string, opts: Array<{ id: string; name: string }>, optional = false) => (
    <Field label={label}>{(p) => <Select {...p} value={String(f[k])} onChange={(e) => setF({ ...f, [k]: e.target.value })}><option value="">{optional ? 'No acepta' : 'Seleccione…'}</option>{opts.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</Select>}</Field>);
  return (
    <Sheet open onClose={onClose} title={item ? `Terminal ${item.code}` : 'Nueva terminal'} footer={<Button onClick={() => void save(() => (item ? put(`/distribution/pos/terminals/${item.id}`, body) : post('/distribution/pos/terminals', body)))}>Guardar</Button>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-[8rem_1fr] gap-3">
          <Field label="Código">{(p) => <Input {...p} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} />}</Field>
          <Field label="Nombre">{(p) => <Input {...p} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
        </div>
        {sel('branchId', 'Sucursal (emite las facturas)', branches.data?.map((b) => ({ id: b.id, name: `${b.code} · ${b.name}` })) ?? [])}
        {sel('warehouseId', 'Bodega', warehouses.data?.map((w) => ({ id: w.id, name: w.name })) ?? [])}
        {sel('cashAccountId', 'Caja (efectivo)', banks.data?.filter((b) => b.kind === 'cash').map((b) => ({ id: b.id, name: b.name })) ?? [])}
        {sel('cardAccountId', 'Cuenta para tarjetas', banks.data?.filter((b) => b.kind === 'bank').map((b) => ({ id: b.id, name: b.name })) ?? [], true)}
        {sel('transferAccountId', 'Cuenta para transferencias', banks.data?.filter((b) => b.kind === 'bank').map((b) => ({ id: b.id, name: b.name })) ?? [], true)}
        {sel('defaultCustomerId', 'Cliente por defecto (consumidor final)', customers.data?.map((c) => ({ id: c.id, name: c.legalName })) ?? [])}
        <Checkbox label="Activa" checked={f.isActive} onChange={(v) => setF({ ...f, isActive: v })} />
      </div>
    </Sheet>
  );
}

function PlanSheet({ item, onClose }: { item: Plan | null; onClose(): void }) {
  const categories = useCategories();
  const [f, setF] = useState({ code: item?.code ?? '', name: item?.name ?? '', basis: item?.basis ?? 'invoiced', defaultRate: item ? String(Number(item.defaultRate)) : '3', isActive: item?.isActive ?? true });
  const [rules, setRules] = useState<Array<{ categoryId: string; productId: string; label: string; rate: string }>>(item?.rules.map((r) => ({ categoryId: r.categoryId ?? '', productId: r.productId ?? '', label: '', rate: String(Number(r.rate)) })) ?? []);
  const { error, save } = useSave('dist-plans', onClose);
  const body = { ...f, rules: rules.filter((r) => r.categoryId || r.productId).map((r) => ({ categoryId: r.categoryId || null, productId: r.productId || null, rate: r.rate })) };
  return (
    <Sheet open onClose={onClose} title={item ? item.name : 'Nuevo plan de comisiones'} footer={<Button onClick={() => void save(() => (item ? put(`/distribution/commission-plans/${item.id}`, body) : post('/distribution/commission-plans', body)))}>Guardar</Button>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-[8rem_1fr] gap-3">
          <Field label="Código">{(p) => <Input {...p} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} />}</Field>
          <Field label="Nombre">{(p) => <Input {...p} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
          <Field label="Tasa general %">{(p) => <Input {...p} className="num" value={f.defaultRate} onChange={(e) => setF({ ...f, defaultRate: e.target.value.replace(',', '.') })} />}</Field>
          <Field label="Base">{(p) => <Select {...p} value={f.basis} onChange={(e) => setF({ ...f, basis: e.target.value as 'invoiced' })}><option value="invoiced">Lo facturado (neto de notas de crédito)</option><option value="collected">Lo cobrado</option></Select>}</Field>
        </div>
        <p className="text-sm font-medium text-ink-soft">Tasas especiales (el producto manda sobre la categoría)</p>
        {rules.map((r, i) => (
          <div key={i} className="grid grid-cols-[1fr_1fr_6rem_auto] gap-2">
            <Select aria-label="Categoría" value={r.categoryId} onChange={(e) => setRules(rules.map((x, j) => (j === i ? { ...x, categoryId: e.target.value, productId: '', label: '' } : x)))}><option value="">Categoría…</option>{categories.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
            <ProductPicker ariaLabel="Producto" value={r.productId} label={r.label} onSelect={(p) => setRules(rules.map((x, j) => (j === i ? { ...x, productId: p.id, categoryId: '', label: `${p.code} · ${p.name}` } : x)))} />
            <Input aria-label="Tasa" className="num text-right" value={r.rate} onChange={(e) => setRules(rules.map((x, j) => (j === i ? { ...x, rate: e.target.value.replace(',', '.') } : x)))} />
            <button type="button" aria-label="Quitar" className="p-2 text-ink-faint hover:text-ink" onClick={() => setRules(rules.filter((_, j) => j !== i))}><X className="size-4" /></button>
          </div>
        ))}
        <Button size="sm" variant="ghost" className="self-start" onClick={() => setRules([...rules, { categoryId: '', productId: '', label: '', rate: '' }])}>Agregar tasa especial</Button>
        <Checkbox label="Activo" checked={f.isActive} onChange={(v) => setF({ ...f, isActive: v })} />
      </div>
    </Sheet>
  );
}
