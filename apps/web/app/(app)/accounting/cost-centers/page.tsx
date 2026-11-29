'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select } from '@/components/ui/field';
import { Alert, Badge, EmptyState, PageHeader, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { useCostCenters } from '@/lib/accounting';
import { ApiError, get, post, put } from '@/lib/api';
import { useSession } from '@/lib/session';
import type { Branch } from '@/lib/types';
import { useErrorText } from '@/lib/use-error-text';

type CC = { id: string; code: string; name: string; branchId: string | null; isActive: boolean };

export default function CostCentersPage() {
  const { can } = useSession();
  const q = useCostCenters();
  const branches = useQuery({ queryKey: ['branches'], queryFn: () => get<Branch[]>('/branches') });
  const [sel, setSel] = useState<CC | 'new' | null>(null);
  return (
    <>
      <PageHeader title="Centros de costo" description="Ingresos y gastos se asignan al centro de costo de la sucursal del documento; en asientos manuales se elige. Sirven para filtrar el estado de resultados."
        actions={can('accounting.account.manage') && <Button onClick={() => setSel('new')}><Plus className="size-4" />Nuevo centro</Button>} />
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={q.data ?? []} onRowClick={setSel} empty={<EmptyState title="Sin centros de costo" />} columns={[
          { key: 'c', header: 'Código', cell: (r) => <span className="num font-medium">{r.code}</span>, className: 'w-40' },
          { key: 'n', header: 'Nombre', cell: (r) => r.name },
          { key: 'b', header: 'Sucursal (por defecto)', cell: (r) => branches.data?.find((b) => b.id === r.branchId)?.name ?? '—' },
          { key: 's', header: '', cell: (r) => (r.isActive ? null : <Badge>Inactivo</Badge>), className: 'w-28' },
        ]} />
      )}
      {sel && <CcSheet cc={sel === 'new' ? null : sel} branches={branches.data ?? []} onClose={() => setSel(null)} />}
    </>
  );
}

function CcSheet({ cc, branches, onClose }: { cc: CC | null; branches: Branch[]; onClose(): void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const [f, setF] = useState({ code: cc?.code ?? '', name: cc?.name ?? '', branchId: cc?.branchId ?? '', isActive: cc?.isActive ?? true });
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setError(null);
    try {
      const body = { ...f, branchId: f.branchId || null };
      if (cc) await put(`/accounting/cost-centers/${cc.id}`, body); else await post('/accounting/cost-centers', body);
      await qc.invalidateQueries({ queryKey: ['cost-centers'] });
      toast('Centro de costo guardado'); onClose();
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  return (
    <Sheet open onClose={onClose} title={cc ? cc.name : 'Nuevo centro de costo'} footer={<Button onClick={save}>Guardar</Button>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      <div className="flex flex-col gap-3">
        <Field label="Código">{(p) => <Input {...p} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} />}</Field>
        <Field label="Nombre">{(p) => <Input {...p} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
        <Field label="Centro por defecto de la sucursal">{(p) => <Select {...p} value={f.branchId} onChange={(e) => setF({ ...f, branchId: e.target.value })}><option value="">— Ninguna —</option>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select>}</Field>
        <Checkbox label="Activo" checked={f.isActive} onChange={(v) => setF({ ...f, isActive: v })} />
      </div>
    </Sheet>
  );
}
