'use client';
import { Plus, X } from 'lucide-react';
import { useState } from 'react';
import { fetchProduct, ProductPicker, type ProductOption } from '@/components/product-picker';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/field';

export interface StockLine {
  productId: string; label: string; uomId: string; uoms: Array<{ uomId: string; code: string }>; tracking: string; trackExpiry: boolean;
  qty: string; unitCost: string; lotCode: string; lotExpiry: string; serials: string;
}
export const emptyStockLine = (): StockLine => ({ productId: '', label: '', uomId: '', uoms: [], tracking: 'none', trackExpiry: false, qty: '', unitCost: '', lotCode: '', lotExpiry: '', serials: '' });

/** Editable lines for inventory documents. `withCost`: show unit cost (entries). `signed`: allow negative quantities. */
export function StockLinesEditor({ lines, onChange, withCost, signed, disabled }: { lines: StockLine[]; onChange(l: StockLine[]): void; withCost?: boolean; signed?: boolean; disabled?: boolean }) {
  const [, force] = useState(0);
  const set = (i: number, patch: Partial<StockLine>) => onChange(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const pick = async (i: number, p: ProductOption) => {
    const d = await fetchProduct(p.id);
    set(i, { productId: p.id, label: `${p.code} · ${p.name}`, uomId: d.baseUomId, uoms: d.uoms.length ? [{ uomId: d.baseUomId, code: p.baseUom }, ...d.uoms] : [{ uomId: d.baseUomId, code: p.baseUom }], tracking: d.tracking, trackExpiry: d.trackExpiry, unitCost: d.lastPurchaseCost ? String(Number(d.lastPurchaseCost)) : '' });
    force((x) => x + 1);
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-[1fr_6rem_7rem_7rem_9rem_auto] gap-2 text-sm font-medium text-ink-soft">
        <span>Producto</span><span>Unidad</span><span>Cantidad</span><span>{withCost ? 'Costo unit.' : ''}</span><span>Lote / series</span><span />
      </div>
      {lines.map((l, i) => (
        <div key={i} className="grid grid-cols-[1fr_6rem_7rem_7rem_9rem_auto] items-start gap-2">
          <ProductPicker value={l.productId} label={l.label} types={['stockable', 'kit', 'consumable']} onSelect={(p) => void pick(i, p)} />
          <Select aria-label="Unidad" disabled={disabled} value={l.uomId} onChange={(e) => set(i, { uomId: e.target.value })}>{l.uoms.map((u) => <option key={u.uomId} value={u.uomId}>{u.code}</option>)}</Select>
          <Input aria-label="Cantidad" className="num" disabled={disabled} placeholder={signed ? '+ entra / − sale' : ''} value={l.qty} onChange={(e) => set(i, { qty: e.target.value.replace(',', '.') })} />
          {withCost ? <Input aria-label="Costo unitario" className="num" disabled={disabled || (signed && Number(l.qty) < 0)} value={signed && Number(l.qty) < 0 ? '' : l.unitCost} placeholder={signed && Number(l.qty) < 0 ? 'al promedio' : ''} onChange={(e) => set(i, { unitCost: e.target.value.replace(',', '.') })} /> : <span />}
          <div className="flex flex-col gap-1">
            {l.tracking === 'lot' && <Input aria-label="Lote" placeholder={signed && Number(l.qty) < 0 ? 'Lote (vacío = FEFO)' : 'Lote'} value={l.lotCode} onChange={(e) => set(i, { lotCode: e.target.value })} />}
            {l.tracking === 'lot' && l.trackExpiry && !(Number(l.qty) < 0) && <Input aria-label="Caducidad" type="date" value={l.lotExpiry} onChange={(e) => set(i, { lotExpiry: e.target.value })} />}
            {l.tracking === 'serial' && <Input aria-label="Series" placeholder="Series separadas por coma" value={l.serials} onChange={(e) => set(i, { serials: e.target.value })} />}
          </div>
          <button type="button" aria-label="Quitar línea" className="p-2 text-ink-faint hover:text-ink" onClick={() => onChange(lines.filter((_, j) => j !== i))}><X className="size-4" /></button>
        </div>
      ))}
      {!disabled && <Button size="sm" variant="ghost" className="self-start" onClick={() => onChange([...lines, emptyStockLine()])}><Plus className="size-3.5" />Agregar línea</Button>}
    </div>
  );
}

export const toApiLine = (l: StockLine, withCost: boolean) => ({
  productId: l.productId, uomId: l.uomId, qty: l.qty,
  unitCost: withCost && Number(l.qty) > 0 && l.unitCost ? l.unitCost : null,
  lotCode: l.lotCode || null, lotExpiry: l.lotExpiry || null,
  serials: l.serials ? l.serials.split(',').map((s) => s.trim()).filter(Boolean) : null,
});
