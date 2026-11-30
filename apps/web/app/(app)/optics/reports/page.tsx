'use client';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Input } from '@/components/ui/field';
import { EmptyState, PageHeader, Spinner } from '@/components/ui/misc';
import { DataTable } from '@/components/ui/table';
import { get } from '@/lib/api';
import { today } from '@/lib/inventory';

interface Row { practitionerId: string; name: string; specialty: string; total: number; attended: number; noShow: number; cancelled: number; pending: number; attendanceRate: number | null; invoiced: number }

export default function ClinicReportsPage() {
  const [r, setR] = useState({ from: `${today().slice(0, 7)}-01`, to: today() });
  const q = useQuery({ queryKey: ['clinic-agenda-report', r], queryFn: () => get<Row[]>('/optics/reports/agenda', r) });
  return (
    <>
      <PageHeader title="Indicadores de agenda" description="Citas por profesional: atendidas, inasistencias, cancelaciones y facturadas." />
      <div className="mb-3 flex gap-2"><Input aria-label="Desde" type="date" className="w-44" value={r.from} onChange={(e) => setR({ ...r, from: e.target.value })} /><Input aria-label="Hasta" type="date" className="w-44" value={r.to} onChange={(e) => setR({ ...r, to: e.target.value })} /></div>
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={(q.data ?? []).map((x) => ({ ...x, id: x.practitionerId }))} empty={<EmptyState title="Sin citas en el período" />} columns={[
          { key: 'n', header: 'Profesional', cell: (x) => <>{x.name} <span className="text-sm text-ink-soft">· {x.specialty}</span></> },
          { key: 't', header: 'Citas', cell: (x) => x.total, align: 'right' }, { key: 'a', header: 'Atendidas', cell: (x) => x.attended, align: 'right' },
          { key: 'ns', header: 'No asistió', cell: (x) => x.noShow, align: 'right' }, { key: 'c', header: 'Canceladas', cell: (x) => x.cancelled, align: 'right' },
          { key: 'p', header: 'Pendientes', cell: (x) => x.pending, align: 'right' }, { key: 'r', header: 'Asistencia', cell: (x) => (x.attendanceRate === null ? '—' : `${x.attendanceRate} %`), align: 'right' },
          { key: 'f', header: 'Facturadas', cell: (x) => x.invoiced, align: 'right' },
        ]} />
      )}
    </>
  );
}
