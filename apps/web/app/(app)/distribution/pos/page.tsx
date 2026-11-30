'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Minus, Plus, ScanBarcode, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { ProductPicker } from '@/components/product-picker';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/field';
import { Alert, EmptyState, PageHeader, Section, Spinner } from '@/components/ui/misc';
import { useToast } from '@/components/ui/toast';
import { ApiError, get, openFile, post } from '@/lib/api';
import { type SessionDetail, useSellers, useTerminals } from '@/lib/distribution';
import { fmtMoney } from '@/lib/format';
import { useVatTaxes } from '@/lib/inventory';
import { useCustomers } from '@/lib/sales';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { cn } from '@/lib/utils';
import { PAY_METHODS } from '@/lib/verticals';

interface CartLine { productId: string; code: string; name: string; qty: number; price: number; taxRate: number }
interface Pay { method: 'cash' | 'card' | 'transfer'; amount: string; reference: string }
const r2 = (n: number) => Math.round(n * 100) / 100;

export default function PosPage() {
  const qc = useQueryClient();
  const terminals = useTerminals();
  const current = useQuery({ queryKey: ['pos-current'], queryFn: () => get<SessionDetail | null>('/distribution/pos/sessions/current') });
  if (current.isLoading || terminals.isLoading) return <Spinner />;
  if (!terminals.data?.length) return <><PageHeader title="Punto de venta" /><Alert tone="warn">No hay terminales configuradas (Distribución → Configuración).</Alert></>;
  return current.data
    ? <Counter session={current.data} onChange={() => void qc.invalidateQueries({ queryKey: ['pos-current'] })} />
    : <OpenSession onOpened={() => void qc.invalidateQueries({ queryKey: ['pos-current'] })} />;
}

function OpenSession({ onOpened }: { onOpened(): void }) {
  const terminals = useTerminals();
  const errorText = useErrorText();
  const [f, setF] = useState({ terminalId: terminals.data?.find((t) => t.isActive)?.id ?? '', openingAmount: '50' });
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <PageHeader title="Punto de venta" description="Abra su turno de caja con el fondo inicial para empezar a vender." />
      <div className="max-w-md">
        {error && <div className="mb-3"><Alert>{error}</Alert></div>}
        <div className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4">
          <Field label="Terminal">{(p) => <Select {...p} value={f.terminalId} onChange={(e) => setF({ ...f, terminalId: e.target.value })}>{terminals.data?.filter((t) => t.isActive).map((t) => <option key={t.id} value={t.id}>{t.code} · {t.name}</option>)}</Select>}</Field>
          <Field label="Fondo inicial en efectivo">{(p) => <Input {...p} className="num" value={f.openingAmount} onChange={(e) => setF({ ...f, openingAmount: e.target.value.replace(',', '.') })} />}</Field>
          <Button onClick={async () => { setError(null); try { await post('/distribution/pos/sessions/open', f); onOpened(); } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error'); } }}>Abrir turno</Button>
        </div>
      </div>
    </>
  );
}

function Counter({ session, onChange }: { session: SessionDetail; onChange(): void }) {
  const toast = useToast();
  const errorText = useErrorText();
  const taxes = useVatTaxes();
  const customers = useCustomers();
  const { can } = useSession();
  const sellers = useSellers(can('distribution.route.read'));
  const terminals = useTerminals();
  const terminal = terminals.data?.find((t) => t.id === session.terminalId);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [pickerKey, setPickerKey] = useState(0);
  const [code, setCode] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [sellerId, setSellerId] = useState('');
  const [pays, setPays] = useState<Pay[]>([{ method: 'cash', amount: '', reference: '' }]);
  const [last, setLast] = useState<{ invoiceId: string; invoiceNumber: string | null; total: string; change: string } | null>(null);
  const [closing, setClosing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const scan = useRef<HTMLInputElement>(null);
  const add = async (productId: string) => {
    const p = await get<{ id: string; code: string; name: string; salePrice: string | null; saleTaxId: string | null; type: string }>(`/inventory/products/${productId}`);
    const rate = Number(taxes.data?.find((t) => t.id === p.saleTaxId)?.rate ?? 0);
    setCart((c) => (c.some((l) => l.productId === p.id) ? c.map((l) => (l.productId === p.id ? { ...l, qty: l.qty + 1 } : l))
      : [...c, { productId: p.id, code: p.code, name: p.name, qty: 1, price: Number(p.salePrice ?? 0), taxRate: rate }]));
    setLast(null);
  };
  const byCode = async () => {
    if (!code.trim()) return;
    const r = await get<{ items: Array<{ id: string; code: string; barcode: string | null }> }>('/inventory/products', { q: code.trim(), limit: 5, active: true });
    const hit = r.items.find((p) => p.barcode === code.trim() || p.code.toLowerCase() === code.trim().toLowerCase()) ?? (r.items.length === 1 ? r.items[0] : undefined);
    if (hit) { await add(hit.id); setCode(''); } else toast(`No se encontró ${code}`, 'danger');
    scan.current?.focus();
  };
  const subtotal = r2(cart.reduce((a, l) => a + l.qty * l.price, 0));
  const tax = r2(cart.reduce((a, l) => a + r2(l.qty * l.price * l.taxRate / 100), 0));
  const total = r2(subtotal + tax);
  const paid = r2(pays.reduce((a, p) => a + (Number(p.amount) || 0), 0));
  const change = r2(paid - total);
  const charge = async () => {
    setError(null);
    try {
      const r = await post<{ invoiceId: string; invoiceNumber: string | null; total: string; change: string }>('/distribution/pos/sales', {
        sessionId: session.id, customerId: customerId || null, sellerId: sellerId || null, lines: cart.map((l) => ({ productId: l.productId, qty: String(l.qty) })),
        payments: pays.filter((p) => Number(p.amount) > 0).map((p) => ({ method: p.method, amount: p.amount, reference: p.reference || null })) });
      setLast(r); setCart([]); setPays([{ method: 'cash', amount: '', reference: '' }]); setCustomerId(''); onChange(); scan.current?.focus();
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  return (
    <>
      <PageHeader title={`Caja · ${session.terminalName}`} description={`Turno de ${session.userName} · ${session.live.sales} venta(s) · ${fmtMoney(session.live.total)}`}
        actions={<Button variant="secondary" onClick={() => setClosing(session.expectedCashNow)}>Cerrar turno</Button>} />
      {closing !== null && (
        <div className="mb-4 max-w-2xl"><Section title="Cierre de turno (arqueo)">
          <p className="mb-2 text-ink-soft">Efectivo esperado en caja: <span className="num font-medium text-ink">{fmtMoney(session.expectedCashNow)}</span> (fondo {fmtMoney(session.openingAmount)} + ventas en efectivo {fmtMoney(session.live.byMethod.cash ?? 0)})</p>
          <div className="flex items-end gap-2">
            <Field label="Efectivo contado">{(p) => <Input {...p} className="num w-40" value={closing} onChange={(e) => setClosing(e.target.value.replace(',', '.'))} />}</Field>
            <Button onClick={async () => {
              try { const s = await post<SessionDetail>(`/distribution/pos/sessions/${session.id}/close`, { countedAmount: closing });
                toast(Number(s.difference) === 0 ? 'Turno cerrado: caja cuadrada' : `Turno cerrado con ${Number(s.difference) > 0 ? 'sobrante' : 'faltante'} de ${fmtMoney(Math.abs(Number(s.difference)))}`, Number(s.difference) === 0 ? 'ok' : 'danger'); onChange(); }
              catch (e) { toast(e instanceof ApiError ? errorText(e) : 'Error', 'danger'); }
            }}>Cerrar turno</Button>
            <Button variant="ghost" onClick={() => setClosing(null)}>Cancelar</Button>
          </div>
        </Section></div>
      )}
      <div className="grid grid-cols-[1fr_24rem] gap-4">
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-[1fr_1fr] gap-2">
            <div className="relative"><ScanBarcode className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-ink-faint" />
              <Input ref={scan} autoFocus aria-label="Código de barras" placeholder="Escanee o escriba el código y Enter" className="pl-8" value={code} onChange={(e) => setCode(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void byCode(); } }} /></div>
            <ProductPicker key={pickerKey} ariaLabel="Buscar producto" types={['stockable', 'consumable', 'service', 'kit']} onSelect={(p) => { void add(p.id); setPickerKey((k) => k + 1); }} />
          </div>
          {cart.length === 0 ? <EmptyState title={last ? `Venta registrada · factura ${last.invoiceNumber ?? ''}` : 'Agregue productos'}>{last && <span>Total {fmtMoney(last.total)} · vuelto <b>{fmtMoney(last.change)}</b> <button type="button" className="ml-2 text-primary underline" onClick={() => void openFile(`/records/sales.invoice/${last.invoiceId}/print`)}>Imprimir</button></span>}</EmptyState> : (
            <table className="w-full rounded-lg border border-line bg-surface text-base">
              <thead><tr className="border-b border-line text-left text-sm text-ink-soft"><th className="p-2">Producto</th><th className="w-36 p-2 text-center">Cantidad</th><th className="w-28 p-2 text-right">Precio</th><th className="w-28 p-2 text-right">Total</th><th className="w-10" /></tr></thead>
              <tbody>
                {cart.map((l) => (
                  <tr key={l.productId} className="border-b border-line last:border-0">
                    <td className="p-2"><span className="num text-sm text-ink-soft">{l.code}</span> {l.name}</td>
                    <td className="p-2"><div className="flex items-center justify-center gap-1">
                      <button type="button" aria-label="Menos" className="rounded p-1 hover:bg-paper" onClick={() => setCart(cart.map((x) => (x.productId === l.productId ? { ...x, qty: Math.max(1, x.qty - 1) } : x)))}><Minus className="size-3.5" /></button>
                      <Input aria-label="Cantidad" className="num h-8 w-14 text-center" value={l.qty} onChange={(e) => setCart(cart.map((x) => (x.productId === l.productId ? { ...x, qty: Math.max(1, Number(e.target.value.replace(/\D/g, '')) || 1) } : x)))} />
                      <button type="button" aria-label="Más" className="rounded p-1 hover:bg-paper" onClick={() => setCart(cart.map((x) => (x.productId === l.productId ? { ...x, qty: x.qty + 1 } : x)))}><Plus className="size-3.5" /></button>
                    </div></td>
                    <td className="num p-2 text-right">{fmtMoney(l.price)}</td><td className="num p-2 text-right">{fmtMoney(l.qty * l.price)}</td>
                    <td className="p-2"><button type="button" aria-label="Quitar" className="text-ink-faint hover:text-danger" onClick={() => setCart(cart.filter((x) => x.productId !== l.productId))}><Trash2 className="size-4" /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4">
          {error && <Alert>{error}</Alert>}
          <Field label="Cliente">{(p) => <Select {...p} value={customerId} onChange={(e) => setCustomerId(e.target.value)}><option value="">{customers.data?.find((c) => c.id === terminal?.defaultCustomerId)?.legalName ?? 'Cliente por defecto'}</option>{customers.data?.filter((c) => c.id !== terminal?.defaultCustomerId).map((c) => <option key={c.id} value={c.id}>{c.legalName}</option>)}</Select>}</Field>
          {!!sellers.data?.length && <Field label="Vendedor">{(p) => <Select {...p} value={sellerId} onChange={(e) => setSellerId(e.target.value)}><option value="">—</option>{sellers.data?.filter((s) => s.isActive).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>}</Field>}
          <dl className="flex flex-col gap-1 border-y border-line py-3 text-base">
            <div className="flex justify-between"><dt className="text-ink-soft">Subtotal</dt><dd className="num">{fmtMoney(subtotal)}</dd></div>
            <div className="flex justify-between"><dt className="text-ink-soft">IVA</dt><dd className="num">{fmtMoney(tax)}</dd></div>
            <div className="flex justify-between text-2xl font-semibold"><dt>Total</dt><dd className="num">{fmtMoney(total)}</dd></div>
          </dl>
          {pays.map((p, i) => (
            <div key={i} className="grid grid-cols-[8rem_1fr] gap-2">
              <Select aria-label="Forma de pago" value={p.method} onChange={(e) => setPays(pays.map((x, j) => (j === i ? { ...x, method: e.target.value as Pay['method'] } : x)))}>
                {(['cash', 'card', 'transfer'] as const).filter((m) => m === 'cash' || (m === 'card' ? terminal?.cardAccountId : terminal?.transferAccountId)).map((m) => <option key={m} value={m}>{PAY_METHODS[m]}</option>)}
              </Select>
              <Input aria-label="Monto" className="num text-right text-lg" placeholder={i === 0 ? fmtMoney(total) : '0,00'} value={p.amount} onChange={(e) => setPays(pays.map((x, j) => (j === i ? { ...x, amount: e.target.value.replace(',', '.') } : x)))} />
              {p.method !== 'cash' && <Input aria-label="Referencia" placeholder="Voucher / referencia" className="col-span-2" value={p.reference} onChange={(e) => setPays(pays.map((x, j) => (j === i ? { ...x, reference: e.target.value } : x)))} />}
            </div>
          ))}
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" onClick={() => setPays([...pays, { method: 'card', amount: '', reference: '' }])}>Otro medio de pago</Button>
            <Button size="sm" variant="ghost" onClick={() => setPays([{ method: pays[0]!.method, amount: total.toFixed(2), reference: pays[0]!.reference }, ...pays.slice(1)])}>Monto exacto</Button>
          </div>
          <div className={cn('flex justify-between text-lg', change < 0 ? 'text-danger' : 'text-ok')}><span>{change < 0 ? 'Falta' : 'Vuelto'}</span><span className="num font-semibold">{fmtMoney(Math.abs(change))}</span></div>
          <Button className="h-12 text-lg" disabled={!cart.length || paid < total} onClick={charge}>Cobrar {fmtMoney(total)}</Button>
          <p className="text-xs text-ink-faint">El IVA se calcula en la factura; el total mostrado es una estimación con el precio de lista.</p>
        </div>
      </div>
    </>
  );
}
