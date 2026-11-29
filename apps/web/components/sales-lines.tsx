'use client';
import { Plus, X } from 'lucide-react';
import { fetchProduct, ProductPicker } from '@/components/product-picker';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/field';
import { get } from '@/lib/api';
import { fmtMoney } from '@/lib/format';
import { useVatTaxes } from '@/lib/inventory';
import { previewLine } from '@/lib/purchasing';

export interface SalesLine {
  productId: string; label: string; description: string; uomId: string; uoms: Array<{ uomId: string; code: string }>; qty: string; unitPrice: string; discountPct: string; taxId: string;
  orderLineId?: string | null; deliveryLineId?: string | null;
}
export const emptySalesLine = (): SalesLine => ({ productId: '', label: '', description: '', uomId: '', uoms: [], qty: '1', unitPrice: '', discountPct: '', taxId: '' });

/**
 * Sales lines. The price comes from the customer's price list (quantity breaks), the default list or the product,
 * and can be overridden. The server always recalculates totals.
 */
export function SalesLinesEditor({ lines, onChange, customerId, disabled }: { lines: SalesLine[]; onChange(l: SalesLine[]): void; customerId: string; disabled?: boolean }) {
  const taxes = useVatTaxes();
  const rate = (id: string) => Number(taxes.data?.find((t) => t.id === id)?.rate ?? 0);
  const set = (i: number, patch: Partial<SalesLine>) => onChange(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const priceFor = async (productId: string, uomId: string, qty: string) => {
    try {
      const r = await get<{ price: string }>('/sales/prices', { productId, uomId, qty: Number(qty) > 0 ? qty : '1', customerId: customerId || undefined });
      return String(Number(r.price));
    } catch { return ''; }
  };
  const pick = async (i: number, p: { id: string; code: string; name: string; baseUom: string }) => {
    const d = await fetchProduct(p.id);
    const uoms = [{ uomId: d.baseUomId, code: p.baseUom }, ...d.uoms.map((u) => ({ uomId: u.uomId, code: u.code }))];
    const qty = lines[i]!.qty || '1';
    set(i, { productId: p.id, label: `${p.code} · ${p.name}`, description: p.name, uoms, uomId: d.baseUomId, taxId: d.saleTaxId ?? '', qty, unitPrice: await priceFor(p.id, d.baseUomId, qty) });
  };
  const reprice = async (i: number, patch: Partial<SalesLine>) => {
    const l = { ...lines[i]!, ...patch };
    set(i, l.productId && l.uomId ? { ...patch, unitPrice: await priceFor(l.productId, l.uomId, l.qty) } : patch);
  };
  const totals = lines.reduce((a, l) => { const r = previewLine(l.qty, l.unitPrice, l.discountPct, rate(l.taxId)); return { subtotal: a.subtotal + r.subtotal, tax: a.tax + r.tax }; }, { subtotal: 0, tax: 0 });
  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-[1fr_5.5rem_6rem_7rem_5rem_8rem_7rem_auto] gap-2 text-sm font-medium text-ink-soft">
        <span>Producto</span><span>Unidad</span><span>Cantidad</span><span>Precio unit.</span><span>Desc. %</span><span>IVA</span><span className="text-right">Subtotal</span><span />
      </div>
      {lines.map((l, i) => (
        <div key={i} className="grid grid-cols-[1fr_5.5rem_6rem_7rem_5rem_8rem_7rem_auto] items-start gap-2">
          {disabled || l.orderLineId ? <Input aria-label="Producto" value={l.label || l.description} disabled /> : <ProductPicker value={l.productId} label={l.label} onSelect={(p) => void pick(i, p)} />}
          <Select aria-label="Unidad" value={l.uomId} disabled={!l.productId || !!l.orderLineId} onChange={(e) => void reprice(i, { uomId: e.target.value })}>
            {!l.productId && <option value="">—</option>}{l.uoms.map((u) => <option key={u.uomId} value={u.uomId}>{u.code}</option>)}
          </Select>
          <Input aria-label="Cantidad" className="num" value={l.qty} onChange={(e) => set(i, { qty: e.target.value.replace(',', '.') })} onBlur={() => !l.orderLineId && void reprice(i, {})} />
          <Input aria-label="Precio unitario" className="num" value={l.unitPrice} onChange={(e) => set(i, { unitPrice: e.target.value.replace(',', '.') })} />
          <Input aria-label="Descuento" className="num" value={l.discountPct} onChange={(e) => set(i, { discountPct: e.target.value.replace(',', '.') })} />
          <Select aria-label="IVA" value={l.taxId} onChange={(e) => set(i, { taxId: e.target.value })}><option value="">Sin IVA</option>{taxes.data?.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select>
          <span className="num pt-2 text-right">{fmtMoney(previewLine(l.qty, l.unitPrice, l.discountPct, rate(l.taxId)).subtotal)}</span>
          {!disabled ? <button type="button" aria-label="Quitar línea" className="p-2 text-ink-faint hover:text-ink" onClick={() => onChange(lines.filter((_, j) => j !== i))}><X className="size-4" /></button> : <span />}
        </div>
      ))}
      <div className="flex items-start justify-between">
        {!disabled ? <Button size="sm" variant="ghost" onClick={() => onChange([...lines, emptySalesLine()])}><Plus className="size-3.5" />Agregar línea</Button> : <span />}
        <dl className="num grid grid-cols-[auto_8rem] gap-x-4 text-right text-base">
          <dt className="text-ink-soft">Subtotal</dt><dd>{fmtMoney(totals.subtotal)}</dd>
          <dt className="text-ink-soft">IVA</dt><dd>{fmtMoney(totals.tax)}</dd>
          <dt className="font-semibold">Total</dt><dd className="font-semibold">{fmtMoney(totals.subtotal + totals.tax)}</dd>
        </dl>
      </div>
    </div>
  );
}

export const toApiSalesLine = (l: SalesLine) => ({
  productId: l.productId || null, description: l.description || null, uomId: l.uomId || null, qty: l.qty, unitPrice: l.unitPrice === '' ? null : l.unitPrice,
  discountPct: l.discountPct || null, taxIds: l.taxId ? [l.taxId] : [], orderLineId: l.orderLineId ?? null, deliveryLineId: l.deliveryLineId ?? null,
});

/** Converts API lines (orders / invoices) back to editor lines. */
export const fromApiSalesLine = (l: { productId: string | null; description: string | null; productName?: string | null; productCode?: string | null; uomId: string | null; uom?: string | null; qty: string; unitPrice: string; discountPct: string | null; taxIds: string[] | null; orderLineId?: string | null; deliveryLineId?: string | null }): SalesLine => ({
  productId: l.productId ?? '', label: l.productCode ? `${l.productCode} · ${l.productName ?? ''}` : (l.description ?? ''), description: l.description ?? l.productName ?? '',
  uomId: l.uomId ?? '', uoms: l.uomId ? [{ uomId: l.uomId, code: l.uom ?? '' }] : [], qty: String(Number(l.qty)), unitPrice: String(Number(l.unitPrice)),
  discountPct: Number(l.discountPct ?? 0) ? String(Number(l.discountPct)) : '', taxId: l.taxIds?.[0] ?? '', orderLineId: l.orderLineId ?? null, deliveryLineId: l.deliveryLineId ?? null,
});
