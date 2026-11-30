'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react';
import { useState } from 'react';
import { ProductPicker } from '@/components/product-picker';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select } from '@/components/ui/field';
import { Alert, Badge, EmptyState, PageHeader, Section, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { ApiError, get, post, put } from '@/lib/api';
import { type RouteRow, useSellers } from '@/lib/distribution';
import { fmtMoney } from '@/lib/format';
import { today, useWarehouses } from '@/lib/inventory';
import { useCustomers } from '@/lib/sales';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { cn } from '@/lib/utils';
import { WEEKDAYS } from '@/lib/verticals';

interface DayPlan { date: string; sellerId: string; routes: Array<{ id: string; code: string; name: string; stops: Array<{ customerId: string; name: string; seq: number; balance: string;
  visit: { status: string; invoiceNumber: string | null; amount: string | null; collected: string | null; noSaleReason: string | null } | null }> }> }
const VISIT: Record<string, [string, 'ok' | 'warn' | 'primary']> = { sold: ['Venta', 'ok'], no_sale: ['Sin venta', 'warn'], collected: ['Cobro', 'primary'] };

export default function RoutesPage() {
  const { can } = useSession();
  const [tab, setTab] = useState<'plan' | 'routes'>('plan');
  return (
    <>
      <PageHeader title="Rutas de venta" description="Clientes por ruta en orden de visita, plan del día del vendedor con su saldo, autoventa y cobros. La app móvil usa la misma API." />
      <div role="tablist" className="mb-4 flex gap-1 border-b border-line">
        {([['plan', 'Plan del día'], ['routes', 'Rutas']] as const).map(([k, l]) => <button key={k} role="tab" type="button" aria-selected={tab === k} onClick={() => setTab(k)}
          className={cn('-mb-px border-b-2 px-3 py-2 text-sm font-medium', tab === k ? 'border-primary text-primary' : 'border-transparent text-ink-soft hover:text-ink')}>{l}</button>)}
      </div>
      {tab === 'plan' ? <Plan /> : <Routes editable={can('distribution.route.manage')} />}
    </>
  );
}

function Plan() {
  const sellers = useSellers();
  const [f, setF] = useState({ sellerId: '', date: today() });
  const sellerId = f.sellerId || sellers.data?.[0]?.id || '';
  const q = useQuery({ queryKey: ['day-plan', sellerId, f.date], enabled: !!sellerId, retry: false, queryFn: () => get<DayPlan>('/distribution/mobile/day-plan', { date: f.date, sellerId }) });
  const [visit, setVisit] = useState<{ routeId: string; customerId: string; name: string } | null>(null);
  return (
    <>
      <div className="mb-3 flex gap-2">
        <Select aria-label="Vendedor" className="w-64" value={sellerId} onChange={(e) => setF({ ...f, sellerId: e.target.value })}>{sellers.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>
        <Input aria-label="Fecha" type="date" className="w-44" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
      </div>
      {q.isLoading ? <Spinner /> : !q.data?.routes.length ? <EmptyState title="El vendedor no tiene rutas ese día" /> : q.data.routes.map((r) => (
        <div key={r.id} className="mb-4"><Section title={`${r.code} · ${r.name}`}>
          <DataTable rows={r.stops.map((x) => ({ ...x, id: x.customerId }))} columns={[
            { key: 'o', header: '#', cell: (x) => x.seq, className: 'w-12' }, { key: 'c', header: 'Cliente', cell: (x) => x.name },
            { key: 'b', header: 'Saldo pendiente', cell: (x) => <span className={Number(x.balance) > 0 ? 'text-warn' : ''}>{fmtMoney(x.balance)}</span>, align: 'right' },
            { key: 'v', header: 'Visita', cell: (x) => (x.visit ? <span className="flex items-center gap-2"><Badge tone={VISIT[x.visit.status]?.[1]}>{VISIT[x.visit.status]?.[0]}</Badge>
              <span className="text-sm text-ink-soft">{x.visit.invoiceNumber ? `Factura ${x.visit.invoiceNumber} · ${fmtMoney(x.visit.amount)}` : x.visit.noSaleReason ?? ''}{x.visit.collected ? ` · cobró ${fmtMoney(x.visit.collected)}` : ''}</span></span>
              : <Button size="sm" variant="secondary" onClick={() => setVisit({ routeId: r.id, customerId: x.customerId, name: x.name })}>Registrar visita</Button>) },
          ]} />
        </Section></div>
      ))}
      {visit && <VisitSheet {...visit} date={f.date} onClose={() => setVisit(null)} />}
    </>
  );
}

function VisitSheet({ routeId, customerId, name, date, onClose }: { routeId: string; customerId: string; name: string; date: string; onClose(): void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const [f, setF] = useState({ status: 'sold' as 'sold' | 'no_sale' | 'collected', noSaleReason: '', payMethod: 'cash', payAmount: '' });
  const [lines, setLines] = useState<Array<{ productId: string; label: string; qty: string }>>([{ productId: '', label: '', qty: '1' }]);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setError(null);
    try {
      await post('/distribution/visits', { routeId, customerId, date, status: f.status, noSaleReason: f.status === 'no_sale' ? f.noSaleReason : null,
        lines: f.status === 'sold' ? lines.filter((l) => l.productId).map((l) => ({ productId: l.productId, qty: l.qty })) : undefined,
        payment: Number(f.payAmount) > 0 ? { method: f.payMethod, amount: f.payAmount } : null });
      await qc.invalidateQueries({ queryKey: ['day-plan'] }); toast('Visita registrada'); onClose();
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  return (
    <Sheet open onClose={onClose} title={`Visita a ${name}`} footer={<Button onClick={save}>Registrar</Button>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      <div className="flex flex-col gap-3">
        <Field label="Resultado">{(p) => <Select {...p} value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as 'sold' })}><option value="sold">Venta (autoventa)</option><option value="collected">Solo cobro</option><option value="no_sale">Sin venta</option></Select>}</Field>
        {f.status === 'no_sale' && <Field label="Motivo">{(p) => <Select {...p} value={f.noSaleReason} onChange={(e) => setF({ ...f, noSaleReason: e.target.value })}><option value="">Seleccione…</option>{['Local cerrado', 'Tiene stock suficiente', 'Sin dinero', 'Prefiere a la competencia', 'Otro'].map((x) => <option key={x}>{x}</option>)}</Select>}</Field>}
        {f.status === 'sold' && <div className="flex flex-col gap-2">
          {lines.map((l, i) => <div key={i} className="grid grid-cols-[1fr_6rem_auto] gap-2">
            <ProductPicker ariaLabel="Producto" types={['stockable', 'consumable']} value={l.productId} label={l.label} onSelect={(p) => setLines(lines.map((x, j) => (j === i ? { ...x, productId: p.id, label: `${p.code} · ${p.name}` } : x)))} />
            <Input aria-label="Cantidad" className="num text-right" value={l.qty} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))} />
            <button type="button" aria-label="Quitar" className="p-2 text-ink-faint hover:text-ink" onClick={() => setLines(lines.filter((_, j) => j !== i))}><X className="size-4" /></button>
          </div>)}
          <Button size="sm" variant="ghost" className="self-start" onClick={() => setLines([...lines, { productId: '', label: '', qty: '1' }])}>Agregar producto</Button>
        </div>}
        <div className="grid grid-cols-2 gap-2">
          <Field label="Cobro">{(p) => <Input {...p} className="num" placeholder="0 = a crédito" value={f.payAmount} onChange={(e) => setF({ ...f, payAmount: e.target.value.replace(',', '.') })} />}</Field>
          <Field label="Forma">{(p) => <Select {...p} value={f.payMethod} onChange={(e) => setF({ ...f, payMethod: e.target.value })}><option value="cash">Efectivo</option><option value="transfer">Transferencia</option><option value="check">Cheque</option></Select>}</Field>
        </div>
        <p className="text-sm text-ink-soft">El cobro se aplica primero a esta venta y luego a las facturas más antiguas del cliente.</p>
      </div>
    </Sheet>
  );
}

function Routes({ editable }: { editable: boolean }) {
  const q = useQuery({ queryKey: ['dist-routes'], queryFn: () => get<RouteRow[]>('/distribution/routes') });
  const [sel, setSel] = useState<RouteRow | 'new' | null>(null);
  return (
    <>
      {editable && <Button className="mb-3" onClick={() => setSel('new')}><Plus className="size-4" />Nueva ruta</Button>}
      <DataTable rows={q.data ?? []} onRowClick={editable ? setSel : undefined} empty={<EmptyState title="Sin rutas" />} columns={[
        { key: 'c', header: 'Código', cell: (r) => <span className="num">{r.code}</span>, className: 'w-28' }, { key: 'n', header: 'Ruta', cell: (r) => r.name },
        { key: 's', header: 'Vendedor', cell: (r) => r.sellerName }, { key: 'd', header: 'Días', cell: (r) => r.weekdays.map((w) => WEEKDAYS[w - 1]![1]).join(', ') },
        { key: 'k', header: 'Clientes', cell: (r) => r.customers.length, align: 'right' }, { key: 'a', header: '', cell: (r) => !r.isActive && <Badge>Inactiva</Badge> },
      ]} />
      {sel && <RouteSheet item={sel === 'new' ? null : sel} onClose={() => setSel(null)} />}
    </>
  );
}

function RouteSheet({ item, onClose }: { item: RouteRow | null; onClose(): void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const sellers = useSellers();
  const customers = useCustomers();
  const warehouses = useWarehouses();
  const [f, setF] = useState({ code: item?.code ?? '', name: item?.name ?? '', sellerId: item?.sellerId ?? '', weekdays: item?.weekdays ?? [1], warehouseId: item?.warehouseId ?? '', isActive: item?.isActive ?? true });
  const [stops, setStops] = useState(item?.customers.map((c) => c.customerId) ?? []);
  const [add, setAdd] = useState('');
  const [error, setError] = useState<string | null>(null);
  const move = (i: number, d: number) => { const s = [...stops]; [s[i], s[i + d]] = [s[i + d]!, s[i]!]; setStops(s); };
  const save = async () => {
    setError(null);
    const body = { ...f, warehouseId: f.warehouseId || null, customers: stops.map((customerId) => ({ customerId })) };
    try { await (item ? put(`/distribution/routes/${item.id}`, body) : post('/distribution/routes', body)); await qc.invalidateQueries({ queryKey: ['dist-routes'] }); toast('Ruta guardada'); onClose(); }
    catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  const nameOf = (id: string) => customers.data?.find((c) => c.id === id)?.legalName ?? item?.customers.find((c) => c.customerId === id)?.name ?? id;
  return (
    <Sheet open onClose={onClose} title={item ? `Ruta ${item.code}` : 'Nueva ruta'} footer={<Button onClick={save}>Guardar</Button>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-[8rem_1fr] gap-3">
          <Field label="Código">{(p) => <Input {...p} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} />}</Field>
          <Field label="Nombre">{(p) => <Input {...p} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Vendedor">{(p) => <Select {...p} value={f.sellerId} onChange={(e) => setF({ ...f, sellerId: e.target.value })}><option value="">Seleccione…</option>{sellers.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>}</Field>
          <Field label="Bodega (si el vendedor no tiene)">{(p) => <Select {...p} value={f.warehouseId} onChange={(e) => setF({ ...f, warehouseId: e.target.value })}><option value="">—</option>{warehouses.data?.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select>}</Field>
        </div>
        <div><p className="mb-1 text-sm font-medium text-ink-soft">Días de visita</p><div className="flex gap-3">{WEEKDAYS.map(([n, l]) => <Checkbox key={n} label={l} checked={f.weekdays.includes(n)}
          onChange={(v) => setF({ ...f, weekdays: v ? [...f.weekdays, n] : f.weekdays.filter((x) => x !== n) })} />)}</div></div>
        <p className="text-sm font-medium text-ink-soft">Clientes en orden de visita</p>
        <ol className="flex flex-col gap-1">{stops.map((c, i) => <li key={c} className="flex items-center gap-2 rounded-md bg-paper px-2 py-1"><span className="num w-6 text-ink-faint">{i + 1}</span><span className="flex-1">{nameOf(c)}</span>
          <button type="button" aria-label="Subir" disabled={i === 0} className="p-1 text-ink-faint hover:text-ink disabled:opacity-30" onClick={() => move(i, -1)}><ArrowUp className="size-3.5" /></button>
          <button type="button" aria-label="Bajar" disabled={i === stops.length - 1} className="p-1 text-ink-faint hover:text-ink disabled:opacity-30" onClick={() => move(i, 1)}><ArrowDown className="size-3.5" /></button>
          <button type="button" aria-label="Quitar" className="p-1 text-ink-faint hover:text-ink" onClick={() => setStops(stops.filter((x) => x !== c))}><X className="size-3.5" /></button></li>)}</ol>
        <div className="flex gap-2"><Select aria-label="Agregar cliente" value={add} onChange={(e) => setAdd(e.target.value)}><option value="">Agregar cliente…</option>{customers.data?.filter((c) => !stops.includes(c.id)).map((c) => <option key={c.id} value={c.id}>{c.legalName}</option>)}</Select>
          <Button variant="secondary" disabled={!add} onClick={() => { setStops([...stops, add]); setAdd(''); }}>Agregar</Button></div>
        <Checkbox label="Activa" checked={f.isActive} onChange={(v) => setF({ ...f, isActive: v })} />
      </div>
    </Sheet>
  );
}
