'use client';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { LeaseSheet } from '@/components/contract-sheets';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/field';
import { Badge, EmptyState, PageHeader, Spinner } from '@/components/ui/misc';
import { DataTable } from '@/components/ui/table';
import { get } from '@/lib/api';
import { fmtMoney } from '@/lib/format';
import { CONTRACT_STATUS } from '@/lib/real-estate';
import { useSession } from '@/lib/session';
import { fmtDate } from '@/lib/verticals';

interface Row { id: string; number: string; propertyCode: string; propertyName: string; tenantName: string; startDate: string; endDate: string; rent: string; status: string }
function LeasesPage() {
  const { can } = useSession();
  const params = useSearchParams();
  const [status, setStatus] = useState('');
  const q = useQuery({ queryKey: ['re-leases', status], queryFn: () => get<Row[]>('/real-estate/leases', { status: status || undefined }) });
  const [sel, setSel] = useState<string | 'new' | null>(params.get('id'));
  return (
    <>
      <PageHeader title="Contratos de arriendo" description="Canon con incremento anual, garantía, mora y cronograma de cuotas que se factura con la corrida de cobranza."
        actions={can('real_estate.contract.write') && <Button onClick={() => setSel('new')}><Plus className="size-4" />Nuevo arriendo</Button>} />
      <div className="mb-3 w-56"><Select aria-label="Estado" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Todos</option>{['draft', 'active', 'ended', 'terminated'].map((k) => <option key={k} value={k}>{CONTRACT_STATUS[k]!.label}</option>)}</Select></div>
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={q.data ?? []} onRowClick={(r) => setSel(r.id)} selectedId={sel} empty={<EmptyState title="Sin contratos" />} columns={[
          { key: 'n', header: 'Número', cell: (r) => <span className="num font-medium">{r.number}</span>, className: 'w-28' },
          { key: 'p', header: 'Propiedad', cell: (r) => `${r.propertyCode} · ${r.propertyName}` }, { key: 't', header: 'Inquilino', cell: (r) => r.tenantName },
          { key: 'v', header: 'Vigencia', cell: (r) => `${fmtDate(r.startDate)} – ${fmtDate(r.endDate)}` }, { key: 'r', header: 'Canon', cell: (r) => fmtMoney(r.rent), align: 'right' },
          { key: 's', header: 'Estado', cell: (r) => <Badge tone={CONTRACT_STATUS[r.status]?.tone}>{CONTRACT_STATUS[r.status]?.label}</Badge> },
        ]} />
      )}
      {sel && <LeaseSheet id={sel === 'new' ? null : sel} onClose={() => setSel(null)} onSaved={setSel} />}
    </>
  );
}
export default function Page() { return <Suspense><LeasesPage /></Suspense>; }
