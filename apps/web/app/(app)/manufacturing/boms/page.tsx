'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Printer, X } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/field';
import { Alert, Badge, EmptyState, PageHeader, Section, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { ApiError, get, openFile, post, put } from '@/lib/api';
import { fmtMoney, fmtQty } from '@/lib/format';
import { useWarehouses } from '@/lib/inventory';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { useProducts } from '@/lib/verticals';

interface BomRow { id: string; code: string; name: string; version: number; productName: string; baseQty: string; uom: string; isActive: boolean; isDefault: boolean }
interface Bom extends BomRow { productId: string; expectedYieldPct: string; laborCost: string; overheadPct: string; overheadPerUnit: string; shelfLifeDays: number | null; instructions: string | null;
  lines: Array<{ componentId: string; componentName: string; kind: 'material' | 'packaging'; mode: 'qty' | 'pct'; qty: string; scrapPct: string; uom: string }> }
type EditLine = { componentId: string; kind: 'material' | 'packaging'; mode: 'qty' | 'pct'; qty: string; scrapPct: string };

function BomsPage() {
  const { can } = useSession();
  const params = useSearchParams();
  const q = useQuery({ queryKey: ['boms'], queryFn: () => get<BomRow[]>('/manufacturing/boms') });
  const [sel, setSel] = useState<string | 'new' | null>(params.get('id'));
  return (
    <>
      <PageHeader title="Fórmulas y listas de materiales" description="Componentes por cantidad (por lote base) o por porcentaje del producto, con merma; mano de obra por lote y costos indirectos para el costo real de cada lote."
        actions={can('manufacturing.bom.write') && <Button onClick={() => setSel('new')}><Plus className="size-4" />Nueva fórmula</Button>} />
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={q.data ?? []} onRowClick={(r) => setSel(r.id)} selectedId={sel} empty={<EmptyState title="Sin fórmulas" />} columns={[
          { key: 'c', header: 'Código', cell: (b) => <span className="num font-medium">{b.code}</span>, className: 'w-32' },
          { key: 'p', header: 'Producto', cell: (b) => b.productName },
          { key: 'n', header: 'Fórmula', cell: (b) => <>{b.name} <span className="text-sm text-ink-faint">v{b.version}</span></> },
          { key: 'b', header: 'Lote base', cell: (b) => `${fmtQty(b.baseQty)} ${b.uom}`, align: 'right' },
          { key: 's', header: '', cell: (b) => <span className="flex gap-1">{b.isDefault && <Badge tone="primary">Predeterminada</Badge>}{!b.isActive && <Badge>Inactiva</Badge>}</span>, className: 'w-48' },
        ]} />
      )}
      {sel && <BomSheet id={sel === 'new' ? null : sel} onClose={() => setSel(null)} onSaved={setSel} />}
    </>
  );
}
export default function Page() { return <Suspense><BomsPage /></Suspense>; }

function BomSheet({ id, onClose, onSaved }: { id: string | null; onClose(): void; onSaved(id: string): void }) {
  const { can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const products = useProducts(['stockable', 'consumable', 'kit']);
  const warehouses = useWarehouses();
  const q = useQuery({ queryKey: ['bom', id], queryFn: () => get<Bom>(`/manufacturing/boms/${id}`), enabled: !!id });
  const [h, setH] = useState<Record<string, string | boolean> | null>(null);
  const [lines, setLines] = useState<EditLine[]>([]);
  const [sim, setSim] = useState({ qty: '', warehouseId: '' });
  const [error, setError] = useState<string | null>(null);
  const b = q.data;
  if (!h && (!id || b)) {
    setH(b ? { productId: b.productId, code: b.code, name: b.name, baseQty: String(Number(b.baseQty)), expectedYieldPct: String(Number(b.expectedYieldPct)), laborCost: String(Number(b.laborCost)),
      overheadPct: String(Number(b.overheadPct)), overheadPerUnit: String(Number(b.overheadPerUnit)), shelfLifeDays: b.shelfLifeDays ? String(b.shelfLifeDays) : '', instructions: b.instructions ?? '', isDefault: b.isDefault, isActive: b.isActive }
      : { productId: '', code: '', name: '', baseQty: '100', expectedYieldPct: '100', laborCost: '0', overheadPct: '0', overheadPerUnit: '0', shelfLifeDays: '', instructions: '', isDefault: true, isActive: true });
    setLines(b ? b.lines.map((l) => ({ componentId: l.componentId, kind: l.kind, mode: l.mode, qty: String(Number(l.qty)), scrapPct: String(Number(l.scrapPct)) })) : [{ componentId: '', kind: 'material', mode: 'qty', qty: '', scrapPct: '0' }]);
    setSim({ qty: b ? String(Number(b.baseQty)) : '', warehouseId: '' });
  }
  const reqs = useQuery({ queryKey: ['bom-req', id, sim], enabled: !!id && Number(sim.qty) > 0,
    queryFn: () => get<Array<{ componentName: string; uom: string; required: string; available: string; shortage: string }>>(`/manufacturing/boms/${id}/requirements`, { qty: sim.qty, warehouseId: sim.warehouseId || undefined }) });
  const s = (k: string) => String(h?.[k] ?? '');
  const set = (k: string, v: string | boolean) => setH({ ...h!, [k]: v });
  const setLine = (i: number, patch: Partial<EditLine>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const save = async () => {
    setError(null);
    try {
      const body = { ...h, shelfLifeDays: s('shelfLifeDays') ? Number(s('shelfLifeDays')) : null, instructions: s('instructions') || null, lines: lines.filter((l) => l.componentId) };
      const r = id ? await put<Bom>(`/manufacturing/boms/${id}`, body) : await post<Bom>('/manufacturing/boms', body);
      await qc.invalidateQueries({ queryKey: ['boms'] }); await qc.invalidateQueries({ queryKey: ['bom', r.id] });
      toast('Fórmula guardada'); setH(null);
      if (!id) onSaved(r.id);
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  const editable = can('manufacturing.bom.write');
  const options = products.data ?? [];
  return (
    <Sheet open onClose={onClose} wide title={b ? `${b.code} · ${b.name}` : 'Nueva fórmula'} description={b ? `${b.productName} · versión ${b.version}` : undefined}
      footer={<>{b && <Button variant="ghost" className="mr-auto" onClick={() => void openFile(`/records/manufacturing.bom/${b.id}/print`)}><Printer className="size-4" />Ficha técnica</Button>}{editable && <Button onClick={save}>Guardar</Button>}</>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      {!h ? <Spinner /> : (
        <fieldset disabled={!editable} className="flex flex-col gap-4">
          <div className="grid grid-cols-4 gap-3">
            <Field label="Producto que se fabrica" className="col-span-2">{(p) => <Select {...p} value={s('productId')} onChange={(e) => set('productId', e.target.value)}><option value="">Seleccione…</option>{options.map((o) => <option key={o.id} value={o.id}>{o.code} · {o.name}</option>)}</Select>}</Field>
            <Field label="Código">{(p) => <Input {...p} value={s('code')} onChange={(e) => set('code', e.target.value.toUpperCase())} />}</Field>
            <Field label="Nombre">{(p) => <Input {...p} value={s('name')} onChange={(e) => set('name', e.target.value)} />}</Field>
            <Field label="Lote base" hint="Unidad base del producto">{(p) => <Input {...p} className="num" value={s('baseQty')} onChange={(e) => set('baseQty', e.target.value.replace(',', '.'))} />}</Field>
            <Field label="Rendimiento esperado %">{(p) => <Input {...p} className="num" value={s('expectedYieldPct')} onChange={(e) => set('expectedYieldPct', e.target.value.replace(',', '.'))} />}</Field>
            <Field label="Vida útil (días)" hint="Vencimiento del lote">{(p) => <Input {...p} className="num" value={s('shelfLifeDays')} onChange={(e) => set('shelfLifeDays', e.target.value.replace(/\D/g, ''))} />}</Field>
            <div />
            <Field label="Mano de obra por lote base">{(p) => <Input {...p} className="num" value={s('laborCost')} onChange={(e) => set('laborCost', e.target.value.replace(',', '.'))} />}</Field>
            <Field label="Indirectos (% de materiales)">{(p) => <Input {...p} className="num" value={s('overheadPct')} onChange={(e) => set('overheadPct', e.target.value.replace(',', '.'))} />}</Field>
            <Field label="Indirectos por unidad">{(p) => <Input {...p} className="num" value={s('overheadPerUnit')} onChange={(e) => set('overheadPerUnit', e.target.value.replace(',', '.'))} />}</Field>
          </div>
          <Section title="Componentes">
            <div className="flex flex-col gap-2">
              <div className="grid grid-cols-[1fr_10rem_9rem_7rem_6rem_auto] gap-2 text-sm text-ink-soft"><span>Componente</span><span>Tipo</span><span>Cantidad por</span><span className="text-right">Cantidad</span><span className="text-right">Merma %</span><span /></div>
              {lines.map((l, i) => (
                <div key={i} className="grid grid-cols-[1fr_10rem_9rem_7rem_6rem_auto] gap-2">
                  <Select aria-label="Componente" value={l.componentId} onChange={(e) => setLine(i, { componentId: e.target.value })}><option value="">Seleccione…</option>{options.map((o) => <option key={o.id} value={o.id}>{o.code} · {o.name} ({o.baseUom})</option>)}</Select>
                  <Select aria-label="Tipo" value={l.kind} onChange={(e) => setLine(i, { kind: e.target.value as 'material' })}><option value="material">Materia prima</option><option value="packaging">Envase / empaque</option></Select>
                  <Select aria-label="Modo" value={l.mode} onChange={(e) => setLine(i, { mode: e.target.value as 'qty' })}><option value="qty">Lote base</option><option value="pct">% del producto</option></Select>
                  <Input aria-label="Cantidad" className="num text-right" value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value.replace(',', '.') })} />
                  <Input aria-label="Merma" className="num text-right" value={l.scrapPct} onChange={(e) => setLine(i, { scrapPct: e.target.value.replace(',', '.') })} />
                  <button type="button" aria-label="Quitar" className="p-2 text-ink-faint hover:text-ink" onClick={() => setLines(lines.filter((_, j) => j !== i))}><X className="size-4" /></button>
                </div>
              ))}
              <Button size="sm" variant="ghost" className="self-start" onClick={() => setLines([...lines, { componentId: '', kind: 'material', mode: 'qty', qty: '', scrapPct: '0' }])}><Plus className="size-3.5" />Agregar componente</Button>
            </div>
          </Section>
          <Field label="Instrucciones de fabricación">{(p) => <Textarea {...p} value={s('instructions')} onChange={(e) => set('instructions', e.target.value)} />}</Field>
          <div className="flex gap-6"><Checkbox label="Fórmula predeterminada del producto" checked={Boolean(h.isDefault)} onChange={(v) => set('isDefault', v)} /><Checkbox label="Activa" checked={Boolean(h.isActive)} onChange={(v) => set('isActive', v)} /></div>
        </fieldset>
      )}
      {b && (
        <div className="mt-5"><Section title="Simular requerimientos">
          <div className="mb-2 grid grid-cols-[10rem_16rem] gap-2">
            <Input aria-label="Cantidad a producir" className="num" value={sim.qty} onChange={(e) => setSim({ ...sim, qty: e.target.value.replace(',', '.') })} />
            <Select aria-label="Bodega" value={sim.warehouseId} onChange={(e) => setSim({ ...sim, warehouseId: e.target.value })}><option value="">Sin verificar stock</option>{warehouses.data?.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select>
          </div>
          <DataTable rows={(reqs.data ?? []).map((r, i) => ({ ...r, id: String(i) }))} columns={[
            { key: 'c', header: 'Componente', cell: (r) => r.componentName }, { key: 'r', header: 'Requerido', cell: (r) => `${fmtQty(r.required)} ${r.uom}`, align: 'right' },
            ...(sim.warehouseId ? [{ key: 'a', header: 'Disponible', cell: (r: { available: string }) => fmtQty(r.available), align: 'right' as const },
              { key: 's', header: 'Faltante', cell: (r: { shortage: string }) => (Number(r.shortage) ? <span className="text-danger">{fmtQty(r.shortage)}</span> : '—'), align: 'right' as const }] : []),
          ]} />
          <p className="mt-2 text-sm text-ink-soft">Mano de obra estimada: {fmtMoney(Number(b.laborCost) * Number(sim.qty || 0) / Number(b.baseQty))}</p>
        </Section></div>
      )}
    </Sheet>
  );
}
