'use client';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/field';
import { Alert, PageHeader, Section, Spinner } from '@/components/ui/misc';
import { DataTable } from '@/components/ui/table';
import { ApiError, get } from '@/lib/api';
import { fmtMoney, fmtQty } from '@/lib/format';
import { today } from '@/lib/inventory';
import { useErrorText } from '@/lib/use-error-text';
import { fmtDate, useProducts } from '@/lib/verticals';

interface TraceNode {
  productId: string; productCode: string; productName: string; lotCode: string; qty?: string;
  origin: { kind: string; entity: string; id: string; number: string | null; date: string | null; party: string | null; title?: string } | null;
  components: TraceNode[];
  destinations: Array<{ kind: string; entity: string; id: string; number: string | null; date: string; qty: string; party: string | null; title: string }>;
}
const REASON: Record<string, string> = { production: 'Producción', receipt: 'Compra', receipt_void: 'Anulación de compra', delivery: 'Venta', delivery_void: 'Anulación de venta',
  consumption: 'Consumo', adjustment: 'Ajuste', transfer: 'Transferencia', count: 'Toma física', other: 'Otro' };

function Node({ n, root }: { n: TraceNode; root?: boolean }) {
  return (
    <li className={root ? '' : 'ml-5 border-l border-line pl-4'}>
      <div className="py-1.5">
        <span className="font-medium">{n.productName}</span> <span className="num text-ink-soft">lote {n.lotCode}</span>
        {n.qty && <span className="num text-sm text-ink-faint"> · {fmtQty(n.qty)} usados</span>}
        {n.origin && <div className="text-sm text-ink-soft">
          {REASON[n.origin.kind] ?? n.origin.kind}{n.origin.number && <> · {n.origin.entity === 'manufacturing.order'
            ? <Link className="text-primary hover:underline" href={`/manufacturing/orders?id=${n.origin.id}`}>{n.origin.number}</Link> : n.origin.number}</>}
          {n.origin.date && <> · {fmtDate(n.origin.date)}</>}{n.origin.party && <> · {n.origin.party}</>}
        </div>}
      </div>
      {n.components.length > 0 && <ul>{n.components.map((c, i) => <Node key={i} n={c} />)}</ul>}
    </li>
  );
}

function TracePage() {
  const params = useSearchParams();
  const errorText = useErrorText();
  const products = useProducts(['stockable']);
  const [f, setF] = useState({ productId: params.get('productId') ?? '', lot: params.get('lot') ?? '' });
  const [query, setQuery] = useState(f.productId && f.lot ? f : null);
  const q = useQuery({ queryKey: ['trace', query], enabled: !!query, retry: false, queryFn: () => get<TraceNode>('/manufacturing/trace', query!) });
  const [range, setRange] = useState({ from: `${today().slice(0, 7)}-01`, to: today() });
  const y = useQuery({ queryKey: ['yield', range], queryFn: () => get<Array<{ id: string; number: string; date: string; productName: string; lotCode: string | null; plannedQty: string; actualQty: string; yieldPct: string; unitCost: string; totalCost: string;
    components: Array<{ componentName: string; variancePct: string | null }> }>>('/manufacturing/reports/yield', range) });
  return (
    <>
      <PageHeader title="Trazabilidad y rendimiento" description="De un lote producido hacia atrás (qué lotes de materia prima usó y de qué proveedor) y hacia adelante (a qué clientes se despachó)." />
      <div className="mb-4 grid max-w-3xl grid-cols-[1fr_14rem_auto] items-end gap-2">
        <Field label="Producto">{(p) => <Select {...p} value={f.productId} onChange={(e) => setF({ ...f, productId: e.target.value })}><option value="">Seleccione…</option>{products.data?.filter((x) => x.tracking === 'lot').map((o) => <option key={o.id} value={o.id}>{o.code} · {o.name}</option>)}</Select>}</Field>
        <Field label="Lote">{(p) => <Input {...p} value={f.lot} onChange={(e) => setF({ ...f, lot: e.target.value.toUpperCase() })} />}</Field>
        <Button disabled={!f.productId || !f.lot} onClick={() => setQuery({ ...f })}>Rastrear</Button>
      </div>
      {q.isError && <div className="mb-4 max-w-3xl"><Alert>{q.error instanceof ApiError ? errorText(q.error) : 'Error'}</Alert></div>}
      {q.isFetching ? <Spinner /> : q.data && (
        <div className="mb-6 grid grid-cols-2 gap-6">
          <Section title="Origen (hacia atrás)"><ul className="rounded-lg border border-line bg-surface p-3"><Node n={q.data} root /></ul></Section>
          <Section title="Destino (hacia adelante)">
            {q.data.destinations.length === 0 ? <p className="text-ink-soft">El lote no ha salido de bodega.</p> : (
              <DataTable rows={q.data.destinations.map((d, i) => ({ ...d, id: String(i) }))} columns={[
                { key: 'd', header: 'Fecha', cell: (d) => fmtDate(d.date), className: 'w-28' }, { key: 'k', header: 'Movimiento', cell: (d) => REASON[d.kind] ?? d.kind },
                { key: 'n', header: 'Documento', cell: (d) => <span className="num">{d.number ?? d.title}</span> }, { key: 'p', header: 'Cliente', cell: (d) => d.party ?? '—' },
                { key: 'q', header: 'Cantidad', cell: (d) => fmtQty(d.qty), align: 'right' },
              ]} />
            )}
          </Section>
        </div>
      )}
      <Section title="Rendimiento y merma por lote">
        <div className="mb-2 flex gap-2"><Input aria-label="Desde" type="date" className="w-44" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /><Input aria-label="Hasta" type="date" className="w-44" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></div>
        <DataTable rows={y.data ?? []} columns={[
          { key: 'n', header: 'Orden', cell: (r) => <Link className="num text-primary hover:underline" href={`/manufacturing/orders?id=${r.id}`}>{r.number}</Link>, className: 'w-36' },
          { key: 'd', header: 'Fecha', cell: (r) => fmtDate(r.date), className: 'w-28' }, { key: 'p', header: 'Producto', cell: (r) => r.productName },
          { key: 'l', header: 'Lote', cell: (r) => <span className="num">{r.lotCode ?? '—'}</span> },
          { key: 'q', header: 'Plan / real', cell: (r) => `${fmtQty(r.plannedQty)} / ${fmtQty(r.actualQty)}`, align: 'right' },
          { key: 'y', header: 'Rendimiento', cell: (r) => <span className="num">{fmtQty(r.yieldPct)} %</span>, align: 'right' },
          { key: 'v', header: 'Desvío de consumo', cell: (r) => r.components.filter((c) => c.variancePct && Number(c.variancePct) !== 0).map((c) => `${c.componentName} ${Number(c.variancePct) > 0 ? '+' : ''}${c.variancePct}%`).join(' · ') || '—' },
          { key: 'c', header: 'Costo total', cell: (r) => fmtMoney(r.totalCost), align: 'right' },
        ]} />
      </Section>
    </>
  );
}
export default function Page() { return <Suspense><TracePage /></Suspense>; }
