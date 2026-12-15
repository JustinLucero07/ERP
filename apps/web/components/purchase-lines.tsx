'use client';
import { Plus, X } from 'lucide-react';
import { fetchProduct, ProductPicker } from '@/components/product-picker';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/field';
import { fmtMoney } from '@/lib/format';
import { useVatTaxes } from '@/lib/inventory';
import { previewLine } from '@/lib/purchasing';

export interface PurchaseLine {
  productId: string; label: string; description: string; uomId: string; uoms: Array<{ uomId: string; code: string }>; qty: string; unitPrice: string; discountPct: string; taxId: string;
  receiptLineId?: string | null; orderLineId?: string | null;
  /** the supplier's own product code (electronic invoices): kept so the pairing is learned when posting */
  supplierCode?: string | null;
}
export const emptyPurchaseLine = (): PurchaseLine => ({ productId: '', label: '', description: '', uomId: '', uoms: [], qty: '', unitPrice: '', discountPct: '', taxId: '' });

/** Lines with price, discount and VAT and a live totals preview. `freeText` allows lines without product (expenses). */
export function PurchaseLinesEditor({ lines, onChange, disabled, freeText }: { lines: PurchaseLine[]; onChange(l: PurchaseLine[]): void; disabled?: boolean; freeText?: boolean }) {
  const taxes = useVatTaxes();
  const rate = (id: string) => Number(taxes.data?.find((t) => t.id === id)?.rate ?? 0);
  const set = (i: number, patch: Partial<PurchaseLine>) => onChange(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const pick = async (i: number, p: { id: string; code: string; name: string; baseUom: string }) => {
    const d = await fetchProduct(p.id);
    const uoms = [{ uomId: d.baseUomId, code: p.baseUom }, ...d.uoms.map((u) => ({ uomId: u.uomId, code: u.code }))];
    const purchaseUom = d.uoms.find((u) => u.isPurchaseDefault);
    const factor = purchaseUom ? Number(purchaseUom.factor) : 1;
    set(i, { productId: p.id, label: `${p.code} · ${p.name}`, description: p.name, uoms, uomId: purchaseUom?.uomId ?? d.baseUomId, taxId: d.purchaseTaxId ?? '',
      unitPrice: d.lastPurchaseCost ? String(Math.round(Number(d.lastPurchaseCost) * factor * 10000) / 10000) : '' });
  };
  const totals = lines.reduce((a, l) => { const r = previewLine(l.qty, l.unitPrice, l.discountPct, rate(l.taxId)); return { subtotal: a.subtotal + r.subtotal, tax: a.tax + r.tax }; }, { subtotal: 0, tax: 0 });
  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-[1fr_5.5rem_6rem_7rem_5rem_8rem_7rem_auto] gap-2 text-sm font-medium text-ink-soft">
        <span>Producto / descripción</span><span>Unidad</span><span>Cantidad</span><span>Precio unit.</span><span>Desc. %</span><span>IVA</span><span className="text-right">Subtotal</span><span />
      </div>
      {lines.map((l, i) => (
        <div key={i} className="grid grid-cols-[1fr_5.5rem_6rem_7rem_5rem_8rem_7rem_auto] items-start gap-2">
          <div className="flex flex-col gap-1">
            {(!freeText || l.productId || !l.description) && !disabled && <ProductPicker value={l.productId} label={l.label} onSelect={(p) => void pick(i, p)} />}
            {(freeText || disabled) && <Input aria-label="Descripción" placeholder={freeText ? 'Descripción (gastos sin producto)' : ''} value={l.description} onChange={(e) => set(i, { description: e.target.value })} />}
          </div>
          <Select aria-label="Unidad" value={l.uomId} disabled={!l.productId || !!l.receiptLineId} onChange={(e) => set(i, { uomId: e.target.value })}>
            {!l.productId && <option value="">—</option>}{l.uoms.map((u) => <option key={u.uomId} value={u.uomId}>{u.code}</option>)}
          </Select>
          <Input aria-label="Cantidad" className="num" value={l.qty} onChange={(e) => set(i, { qty: e.target.value.replace(',', '.') })} />
          <Input aria-label="Precio unitario" className="num" value={l.unitPrice} onChange={(e) => set(i, { unitPrice: e.target.value.replace(',', '.') })} />
          <Input aria-label="Descuento" className="num" value={l.discountPct} onChange={(e) => set(i, { discountPct: e.target.value.replace(',', '.') })} />
          <Select aria-label="IVA" value={l.taxId} onChange={(e) => set(i, { taxId: e.target.value })}><option value="">Sin IVA</option>{taxes.data?.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select>
          <span className="num pt-2 text-right">{fmtMoney(previewLine(l.qty, l.unitPrice, l.discountPct, rate(l.taxId)).subtotal)}</span>
          {!disabled ? <button type="button" aria-label="Quitar línea" className="p-2 text-ink-faint hover:text-ink" onClick={() => onChange(lines.filter((_, j) => j !== i))}><X className="size-4" /></button> : <span />}
        </div>
      ))}
      <div className="flex items-start justify-between">
        {!disabled ? <Button size="sm" variant="ghost" onClick={() => onChange([...lines, emptyPurchaseLine()])}><Plus className="size-3.5" />Agregar línea</Button> : <span />}
        <dl className="num grid grid-cols-[auto_8rem] gap-x-4 text-right text-base">
          <dt className="text-ink-soft">Subtotal</dt><dd>{fmtMoney(totals.subtotal)}</dd>
          <dt className="text-ink-soft">IVA</dt><dd>{fmtMoney(totals.tax)}</dd>
          <dt className="font-semibold">Total</dt><dd className="font-semibold">{fmtMoney(totals.subtotal + totals.tax)}</dd>
        </dl>
      </div>
    </div>
  );
}

export const toApiPurchaseLine = (l: PurchaseLine) => ({
  productId: l.productId || null, description: l.description || l.label || 'Ítem', uomId: l.uomId || null, qty: l.qty, unitPrice: l.unitPrice || '0',
  discountPct: l.discountPct || null, taxId: l.taxId || null, receiptLineId: l.receiptLineId ?? null, orderLineId: l.orderLineId ?? null, supplierCode: l.supplierCode ?? null,
});
