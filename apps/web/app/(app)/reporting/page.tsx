'use client';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Badge, EmptyState, PageHeader, Spinner } from '@/components/ui/misc';
import { DataTable } from '@/components/ui/table';
import { get } from '@/lib/api';
import { type SavedReport, useDatasets } from '@/lib/reporting';
import { formatDateTime } from '@/lib/utils';

export default function ReportsPage() {
  const router = useRouter();
  const q = useQuery({ queryKey: ['saved-reports'], queryFn: () => get<SavedReport[]>('/reporting/reports') });
  const ds = useDatasets();
  return (
    <>
      <PageHeader title="Reportes" description="Reportes guardados por usted y los compartidos con la empresa. Ábralos para filtrarlos, exportarlos o programar su envío por correo."
        actions={<Link href="/reporting/builder"><Button><Plus className="size-4" />Nuevo reporte</Button></Link>} />
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={q.data ?? []} onRowClick={(r) => router.push(`/reporting/builder?id=${r.id}`)} empty={<EmptyState title="Todavía no hay reportes guardados"><Link className="text-primary hover:underline" href="/reporting/builder">Cree el primero</Link></EmptyState>} columns={[
          { key: 'n', header: 'Reporte', cell: (r) => <><span className="font-medium">{r.name}</span>{r.description && <span className="block text-sm text-ink-soft">{r.description}</span>}</> },
          { key: 'd', header: 'Fuente', cell: (r) => ds.data?.find((d) => d.code === r.dataset)?.label ?? r.dataset },
          { key: 'o', header: 'Autor', cell: (r) => (r.mine ? 'Usted' : r.ownerName) },
          { key: 's', header: '', cell: (r) => r.shared && <Badge tone="primary">Compartido</Badge>, className: 'w-32' },
          { key: 'u', header: 'Actualizado', cell: (r) => formatDateTime(r.updatedAt), className: 'w-44' },
        ]} />
      )}
    </>
  );
}
