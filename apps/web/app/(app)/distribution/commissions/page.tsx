'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { EntriesPanel } from '@/components/entries-panel';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/field';
import { Alert, Badge, EmptyState, PageHeader, Section, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { ApiError, get, post } from '@/lib/api';
import { fmtMoney } from '@/lib/format';
import { today } from '@/lib/inventory';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { fmtDate } from '@/lib/verticals';

interface Run { id: string; periodFrom: string; periodTo: string; status: string; total: string; voidReason: string | null; approvedAt: string | null;
  lines?: Array<{ id: string; sellerName: string; basis: string; baseAmount: string; commission: string; detail: Array<{ invoiceId: string; number: string | null; base: string; commission: string }> }> }
const STATUS: Record<string, [string, 'neutral' | 'ok' | 'danger']> = { draft: ['Borrador', 'neutral'], approved: ['Aprobada', 'ok'], voided: ['Anulada', 'danger'] };

export default function CommissionsPage() {
  const { can } = useSession();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const runs = useQuery({ queryKey: ['commission-runs'], queryFn: () => get<Run[]>('/distribution/commissions/runs') });
  const [p, setP] = useState({ from: `${today().slice(0, 7)}-01`, to: today() });
  const report = useQuery({ queryKey: ['sellers-report', p], queryFn: () => get<Array<{ sellerId: string; name: string; invoices: number; sold: string; collectedOnRoute: string; posTickets: number; visits: number; effectiveness: number | null }>>('/distribution/reports/sellers', p) });
  const [sel, setSel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <PageHeader title="Comisiones" description="Liquidación por período según el plan de cada vendedor (base facturada o cobrada, tasas por categoría o producto). Otro usuario aprueba y se contabiliza." />
      {error && <div className="mb-3 max-w-3xl"><Alert>{error}</Alert></div>}
      <div className="mb-4 flex items-end gap-2">
        <Input aria-label="Desde" type="date" className="w-44" value={p.from} onChange={(e) => setP({ ...p, from: e.target.value })} />
        <Input aria-label="Hasta" type="date" className="w-44" value={p.to} onChange={(e) => setP({ ...p, to: e.target.value })} />
        {can('distribution.commission.calculate') && <Button onClick={async () => {
          setError(null);
          try { const r = await post<Run>('/distribution/commissions/calculate', p); await qc.invalidateQueries({ queryKey: ['commission-runs'] }); setSel(r.id); }
          catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
        }}>Calcular comisiones del período</Button>}
      </div>
      <Section title="Desempeño de vendedores">
        <DataTable rows={(report.data ?? []).map((r) => ({ ...r, id: r.sellerId }))} empty={<EmptyState title="Sin ventas atribuidas en el período" />} columns={[
          { key: 'n', header: 'Vendedor', cell: (r) => r.name }, { key: 'i', header: 'Facturas', cell: (r) => r.invoices, align: 'right' },
          { key: 's', header: 'Vendido (sin IVA)', cell: (r) => fmtMoney(r.sold), align: 'right' }, { key: 'p', header: 'Tickets POS', cell: (r) => r.posTickets, align: 'right' },
          { key: 'v', header: 'Visitas', cell: (r) => r.visits, align: 'right' }, { key: 'e', header: 'Efectividad', cell: (r) => (r.effectiveness === null ? '—' : `${r.effectiveness} %`), align: 'right' },
          { key: 'c', header: 'Cobrado en ruta', cell: (r) => fmtMoney(r.collectedOnRoute), align: 'right' },
        ]} />
      </Section>
      <div className="mt-6"><Section title="Liquidaciones">
        {runs.isLoading ? <Spinner /> : (
          <DataTable rows={runs.data ?? []} onRowClick={(r) => setSel(r.id)} selectedId={sel} empty={<EmptyState title="Sin liquidaciones" />} columns={[
            { key: 'p', header: 'Período', cell: (r) => `${fmtDate(r.periodFrom)} – ${fmtDate(r.periodTo)}` }, { key: 't', header: 'Total', cell: (r) => fmtMoney(r.total), align: 'right' },
            { key: 's', header: 'Estado', cell: (r) => <Badge tone={STATUS[r.status]?.[1]}>{STATUS[r.status]?.[0]}</Badge> },
          ]} />
        )}
      </Section></div>
      {sel && <RunSheet id={sel} onClose={() => setSel(null)} />}
    </>
  );
}

function RunSheet({ id, onClose }: { id: string; onClose(): void }) {
  const { can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const q = useQuery({ queryKey: ['commission-run', id], queryFn: () => get<Run>(`/distribution/commissions/runs/${id}`) });
  const r = q.data;
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setError(null);
    try { await fn(); await qc.invalidateQueries({ queryKey: ['commission-run', id] }); await qc.invalidateQueries({ queryKey: ['commission-runs'] }); await qc.invalidateQueries({ queryKey: ['entries-for', id] }); toast(ok); }
    catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  return (
    <Sheet open onClose={onClose} wide title="Liquidación de comisiones" description={r ? `${fmtDate(r.periodFrom)} – ${fmtDate(r.periodTo)}` : undefined}
      footer={r && can('distribution.commission.approve') && <>
        {r.status === 'draft' && <Button onClick={() => void act(() => post(`/distribution/commissions/runs/${id}/approve`), 'Liquidación aprobada y contabilizada')}>Aprobar</Button>}
        {r.status !== 'voided' && <Button variant="danger" onClick={() => { const reason = prompt('Motivo de la anulación'); if (reason) void act(() => post(`/distribution/commissions/runs/${id}/void`, { reason }), 'Liquidación anulada'); }}>Anular</Button>}
      </>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      {!r ? <Spinner /> : (
        <div className="flex flex-col gap-4">
          <div className="flex gap-2"><Badge tone={STATUS[r.status]?.[1]}>{STATUS[r.status]?.[0]}</Badge><span className="num font-medium">Total {fmtMoney(r.total)}</span></div>
          {r.voidReason && <Alert tone="warn">Anulada: {r.voidReason}</Alert>}
          {r.status === 'draft' && <p className="text-sm text-ink-soft">Por control interno, la aprueba un usuario distinto de quien la calculó.</p>}
          <DataTable rows={r.lines ?? []} onRowClick={(l) => setOpen(open === l.id ? null : l.id)} empty={<EmptyState title="Ningún vendedor con ventas en el período" />} columns={[
            { key: 's', header: 'Vendedor', cell: (l) => l.sellerName }, { key: 'b', header: 'Base', cell: (l) => (l.basis === 'collected' ? 'Cobrado' : 'Facturado') },
            { key: 'a', header: 'Base (sin IVA)', cell: (l) => fmtMoney(l.baseAmount), align: 'right' }, { key: 'c', header: 'Comisión', cell: (l) => <span className="font-medium">{fmtMoney(l.commission)}</span>, align: 'right' },
          ]} />
          {open && <Section title="Detalle por factura">
            <DataTable rows={(r.lines?.find((l) => l.id === open)?.detail ?? []).map((d) => ({ ...d, id: d.invoiceId }))} columns={[
              { key: 'n', header: 'Factura', cell: (d) => <a className="num text-primary hover:underline" href={`/sales/invoices?id=${d.invoiceId}`}>{d.number}</a> },
              { key: 'b', header: 'Base', cell: (d) => fmtMoney(d.base), align: 'right' }, { key: 'c', header: 'Comisión', cell: (d) => fmtMoney(d.commission), align: 'right' },
            ]} />
          </Section>}
          {r.status !== 'draft' && <EntriesPanel sourceId={r.id} />}
        </div>
      )}
    </Sheet>
  );
}
