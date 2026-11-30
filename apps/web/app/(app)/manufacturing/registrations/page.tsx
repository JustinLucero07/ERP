'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/field';
import { Alert, Badge, EmptyState, PageHeader, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { ApiError, get, post, put } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { fmtDate, useProducts } from '@/lib/verticals';

interface Reg { id: string; productId: string; productName: string; number: string; authority: string; issuedDate: string | null; expiryDate: string; notes: string | null; expired: boolean; daysLeft: number }
type Form = { productId: string; number: string; authority: string; issuedDate: string; expiryDate: string; notes: string };

export default function RegistrationsPage() {
  const { can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const products = useProducts(['stockable']);
  const [within, setWithin] = useState('');
  const q = useQuery({ queryKey: ['registrations', within], queryFn: () => get<Reg[]>('/manufacturing/registrations', { expiringWithin: within || undefined }) });
  const [edit, setEdit] = useState<{ id: string | null; f: Form } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    if (!edit) return;
    setError(null);
    try {
      const body = { ...edit.f, issuedDate: edit.f.issuedDate || null, notes: edit.f.notes || null };
      await (edit.id ? put(`/manufacturing/registrations/${edit.id}`, body) : post('/manufacturing/registrations', body));
      await qc.invalidateQueries({ queryKey: ['registrations'] }); toast('Registro guardado'); setEdit(null);
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  const set = (k: keyof Form, v: string) => setEdit(edit && { ...edit, f: { ...edit.f, [k]: v } });
  return (
    <>
      <PageHeader title="Registros sanitarios" description="Notificaciones y registros sanitarios por producto, con su vencimiento."
        actions={can('manufacturing.bom.write') && <Button onClick={() => { setError(null); setEdit({ id: null, f: { productId: '', number: '', authority: 'ARCSA', issuedDate: '', expiryDate: '', notes: '' } }); }}><Plus className="size-4" />Nuevo registro</Button>} />
      <div className="mb-3 w-64"><Select aria-label="Filtro" value={within} onChange={(e) => setWithin(e.target.value)}><option value="">Todos</option><option value="0">Vencidos</option><option value="30">Vencen en 30 días</option><option value="90">Vencen en 90 días</option></Select></div>
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={q.data ?? []} empty={<EmptyState title="Sin registros" />} onRowClick={can('manufacturing.bom.write') ? (r) => { setError(null); setEdit({ id: r.id, f: { productId: r.productId, number: r.number, authority: r.authority, issuedDate: r.issuedDate ?? '', expiryDate: r.expiryDate, notes: r.notes ?? '' } }); } : undefined}
          columns={[
            { key: 'p', header: 'Producto', cell: (r) => r.productName }, { key: 'n', header: 'Registro', cell: (r) => <span className="num">{r.number}</span> },
            { key: 'a', header: 'Entidad', cell: (r) => r.authority }, { key: 'i', header: 'Emisión', cell: (r) => fmtDate(r.issuedDate) },
            { key: 'e', header: 'Vencimiento', cell: (r) => fmtDate(r.expiryDate) },
            { key: 's', header: '', cell: (r) => (r.expired ? <Badge tone="danger">Vencido</Badge> : r.daysLeft <= 90 ? <Badge tone="warn">Vence en {r.daysLeft} días</Badge> : <Badge tone="ok">Vigente</Badge>), className: 'w-40' },
          ]} />
      )}
      {edit && (
        <Sheet open onClose={() => setEdit(null)} title={edit.id ? 'Registro sanitario' : 'Nuevo registro sanitario'} footer={<Button onClick={save}>Guardar</Button>}>
          {error && <div className="mb-3"><Alert>{error}</Alert></div>}
          <div className="flex flex-col gap-3">
            <Field label="Producto">{(p) => <Select {...p} value={edit.f.productId} onChange={(e) => set('productId', e.target.value)}><option value="">Seleccione…</option>{products.data?.map((o) => <option key={o.id} value={o.id}>{o.code} · {o.name}</option>)}</Select>}</Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Número de registro">{(p) => <Input {...p} value={edit.f.number} onChange={(e) => set('number', e.target.value)} />}</Field>
              <Field label="Entidad emisora">{(p) => <Input {...p} value={edit.f.authority} onChange={(e) => set('authority', e.target.value)} />}</Field>
              <Field label="Fecha de emisión">{(p) => <Input {...p} type="date" value={edit.f.issuedDate} onChange={(e) => set('issuedDate', e.target.value)} />}</Field>
              <Field label="Fecha de vencimiento">{(p) => <Input {...p} type="date" value={edit.f.expiryDate} onChange={(e) => set('expiryDate', e.target.value)} />}</Field>
            </div>
            <Field label="Notas">{(p) => <Textarea {...p} value={edit.f.notes} onChange={(e) => set('notes', e.target.value)} />}</Field>
          </div>
        </Sheet>
      )}
    </>
  );
}
