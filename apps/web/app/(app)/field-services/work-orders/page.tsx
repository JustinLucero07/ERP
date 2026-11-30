'use client';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { NewWorkOrderSheet, type WorkOrder, WorkOrderSheet } from '@/components/work-order-sheet';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/field';
import { Badge, EmptyState, PageHeader, Spinner } from '@/components/ui/misc';
import { DataTable } from '@/components/ui/table';
import { get } from '@/lib/api';
import { fmtMoney } from '@/lib/format';
import { today } from '@/lib/inventory';
import { useSession } from '@/lib/session';
import { fmtDay, fmtTime, useTechnicians, WO_STATUS } from '@/lib/verticals';

function WorkOrdersPage() {
  const { can } = useSession();
  const params = useSearchParams();
  const techs = useTechnicians();
  const [f, setF] = useState({ from: `${today().slice(0, 7)}-01`, to: '', status: '', technicianId: '' });
  const q = useQuery({ queryKey: ['work-orders', f], queryFn: () => get<Array<WorkOrder & { signed: boolean }>>('/field-services/work-orders', { from: f.from || undefined, to: f.to || undefined, status: f.status || undefined, technicianId: f.technicianId || undefined }) });
  const [sel, setSel] = useState<string | null>(params.get('id'));
  const [creating, setCreating] = useState(false);
  const techName = (id: string) => techs.data?.find((t) => t.id === id)?.name ?? '';
  return (
    <>
      <PageHeader title="Órdenes de trabajo" description="Visitas de los contratos y trabajos puntuales: checklist, insumos, horas, fotos y firma de conformidad del cliente."
        actions={can('field_services.work_order.schedule') && <Button onClick={() => setCreating(true)}><Plus className="size-4" />Nueva orden</Button>} />
      <div className="mb-3 flex gap-2">
        <Input aria-label="Desde" type="date" className="w-44" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} />
        <Input aria-label="Hasta" type="date" className="w-44" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} />
        <Select aria-label="Estado" className="w-48" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="">Todos los estados</option>{Object.entries(WO_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</Select>
        <Select aria-label="Técnico" className="w-60" value={f.technicianId} onChange={(e) => setF({ ...f, technicianId: e.target.value })}><option value="">Todos los técnicos</option>{techs.data?.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select>
      </div>
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={q.data ?? []} onRowClick={(r) => setSel(r.id)} selectedId={sel} empty={<EmptyState title="Sin órdenes de trabajo en el rango" />} columns={[
          { key: 'n', header: 'Número', cell: (w) => <span className="num font-medium">{w.number}</span>, className: 'w-36' },
          { key: 'd', header: 'Fecha', cell: (w) => <span className="capitalize">{fmtDay(w.scheduledStart)} {fmtTime(w.scheduledStart)}</span>, className: 'w-40' },
          { key: 'c', header: 'Cliente', cell: (w) => w.customerName },
          { key: 'j', header: 'Trabajo', cell: (w) => <span className="line-clamp-1">{w.description}</span> },
          { key: 't', header: 'Técnicos', cell: (w) => w.technicianIds.map(techName).join(', ') || <span className="text-warn">Sin asignar</span> },
          { key: 'k', header: 'Costo', cell: (w) => (w.status === 'completed' ? fmtMoney(Number(w.suppliesCost) + Number(w.laborCost)) : '—'), align: 'right' },
          { key: 's', header: 'Estado', cell: (w) => <span className="flex gap-1"><Badge tone={WO_STATUS[w.status]?.tone}>{WO_STATUS[w.status]?.label}</Badge>{w.signed && <Badge tone="ok">Firmada</Badge>}</span> },
        ]} />
      )}
      {creating && <NewWorkOrderSheet onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); setSel(id); }} />}
      {sel && <WorkOrderSheet id={sel} onClose={() => setSel(null)} />}
    </>
  );
}
export default function Page() { return <Suspense><WorkOrdersPage /></Suspense>; }
