'use client';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Input } from '@/components/ui/field';
import { get } from '@/lib/api';
import { cn } from '@/lib/utils';

export interface ProductOption { id: string; code: string; name: string; type: string; baseUomId: string; baseUom: string; tracking: string; lastPurchaseCost: string | null }
interface ProductDetail { id: string; uoms: Array<{ uomId: string; code: string; factor: string; isPurchaseDefault: boolean }>; baseUomId: string; purchaseTaxId: string | null; saleTaxId?: string | null; salePrice?: string | null; lastPurchaseCost: string | null; trackExpiry: boolean; tracking: string }

/** Search-as-you-type product selector (code, name or barcode). */
export function ProductPicker({ value, label, onSelect, types, ariaLabel }: {
  value?: string | null; label?: string | null; onSelect(p: ProductOption): void; types?: string[]; ariaLabel?: string;
}) {
  const [q, setQ] = useState(label ?? '');
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => setQ(label ?? ''), [label]);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  const results = useQuery({
    queryKey: ['product-search', q],
    queryFn: () => get<{ items: ProductOption[] }>('/inventory/products', { q, limit: 12, active: true }),
    enabled: open,
  });
  const items = (results.data?.items ?? []).filter((p) => !types || types.includes(p.type));
  return (
    <div ref={ref} className="relative">
      <Input aria-label={ariaLabel ?? 'Producto'} value={q} placeholder="Buscar producto…" onFocus={() => setOpen(true)} onChange={(e) => { setQ(e.target.value); setOpen(true); }}
        className={cn(!value && q && 'border-warn')} />
      {open && (
        <ul role="listbox" className="absolute inset-x-0 top-full z-30 mt-1 max-h-64 overflow-y-auto rounded-md border border-line bg-surface py-1 shadow-lg">
          {!items.length && <li className="px-3 py-2 text-sm text-ink-faint">{results.isLoading ? 'Buscando…' : 'Sin resultados'}</li>}
          {items.map((p) => (
            <li key={p.id}>
              <button type="button" role="option" aria-selected={p.id === value} className="flex w-full items-baseline gap-2 px-3 py-1.5 text-left text-base hover:bg-paper"
                onClick={() => { onSelect(p); setQ(`${p.code} · ${p.name}`); setOpen(false); }}>
                <span className="num text-sm text-ink-soft">{p.code}</span><span className="truncate">{p.name}</span><span className="ml-auto text-xs text-ink-faint">{p.baseUom}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export const fetchProduct = (id: string) => get<ProductDetail>(`/inventory/products/${id}`);
export type { ProductDetail };
