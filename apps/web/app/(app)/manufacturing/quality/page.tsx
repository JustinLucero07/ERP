'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select } from '@/components/ui/field';
import { Alert, Badge, EmptyState, PageHeader } from '@/components/ui/misc';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { ApiError, get, post, put } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { useProducts } from '@/lib/verticals';

interface Spec { id: string; productId: string; parameter: string; unit: string | null; minValue: string | null; maxValue: string | null; method: string | null; required: boolean; isActive: boolean }
const n = (v: string | null) => (v === null ? '—' : String(Number(v)));

export default function QualityPage() {
  const { can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const products = useProducts(['stockable', 'consumable']);
  const [productId, setProductId] = useState('');
  const q = useQuery({ queryKey: ['specs', productId], enabled: !!productId, queryFn: () => get<Spec[]>('/manufacturing/quality-specs', { productId }) });
  const [f, setF] = useState({ parameter: '', unit: '', minValue: '', maxValue: '', method: '', required: true });
  const [error, setError] = useState<string | null>(null);
  const add = async () => {
    setError(null);
    try {
      await post('/manufacturing/quality-specs', { productId, parameter: f.parameter, unit: f.unit || null, minValue: f.minValue || null, maxValue: f.maxValue || null, method: f.method || null, required: f.required });
      setF({ parameter: '', unit: '', minValue: '', maxValue: '', method: '', required: true });
      await qc.invalidateQueries({ queryKey: ['specs', productId] }); toast('Parámetro agregado');
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  const toggle = async (s: Spec) => { await put(`/manufacturing/quality-specs/${s.id}`, { ...s, isActive: !s.isActive }); await qc.invalidateQueries({ queryKey: ['specs', productId] }); };
  return (
    <>
      <PageHeader title="Especificaciones de calidad" description="Parámetros que se miden en cada lote producido (pH, densidad, viscosidad…). Un lote no se cierra si un parámetro obligatorio está fuera de rango." />
      <div className="mb-4 w-96"><Field label="Producto">{(p) => <Select {...p} value={productId} onChange={(e) => setProductId(e.target.value)}><option value="">Seleccione…</option>{products.data?.map((o) => <option key={o.id} value={o.id}>{o.code} · {o.name}</option>)}</Select>}</Field></div>
      {error && <div className="mb-3 max-w-4xl"><Alert>{error}</Alert></div>}
      {productId && <>
        <DataTable rows={q.data ?? []} empty={<EmptyState title="Sin parámetros de calidad" />} columns={[
          { key: 'p', header: 'Parámetro', cell: (s) => <>{s.parameter} {!s.isActive && <Badge>Inactivo</Badge>}</> }, { key: 'u', header: 'Unidad', cell: (s) => s.unit ?? '—' },
          { key: 'mi', header: 'Mínimo', cell: (s) => n(s.minValue), align: 'right' }, { key: 'ma', header: 'Máximo', cell: (s) => n(s.maxValue), align: 'right' },
          { key: 'm', header: 'Método', cell: (s) => s.method ?? '—' }, { key: 'r', header: 'Obligatorio', cell: (s) => (s.required ? 'Sí' : 'No') },
          { key: 'a', header: '', cell: (s) => can('manufacturing.bom.write') && <Button size="sm" variant="ghost" onClick={() => void toggle(s)}>{s.isActive ? 'Desactivar' : 'Activar'}</Button>, className: 'w-28' },
        ]} />
        {can('manufacturing.bom.write') && (
          <div className="mt-4 grid max-w-5xl grid-cols-[1fr_6rem_7rem_7rem_1fr_auto_auto] items-end gap-2">
            <Field label="Parámetro">{(p) => <Input {...p} value={f.parameter} onChange={(e) => setF({ ...f, parameter: e.target.value })} />}</Field>
            <Field label="Unidad">{(p) => <Input {...p} value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })} />}</Field>
            <Field label="Mínimo">{(p) => <Input {...p} className="num" value={f.minValue} onChange={(e) => setF({ ...f, minValue: e.target.value.replace(',', '.') })} />}</Field>
            <Field label="Máximo">{(p) => <Input {...p} className="num" value={f.maxValue} onChange={(e) => setF({ ...f, maxValue: e.target.value.replace(',', '.') })} />}</Field>
            <Field label="Método">{(p) => <Input {...p} value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })} />}</Field>
            <div className="pb-2"><Checkbox label="Obligatorio" checked={f.required} onChange={(v) => setF({ ...f, required: v })} /></div>
            <Button onClick={add} disabled={!f.parameter}>Agregar</Button>
          </div>
        )}
      </>}
    </>
  );
}
