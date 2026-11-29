'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { Alert, Badge, PageHeader, Section, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { get, post } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { useForm } from '@/lib/use-form';
import { formatDate, todayISO } from '@/lib/utils';

interface Param { namespace: string; key: string; value: unknown; validFrom: string; validTo: string | null; scope: 'company' | 'global'; source: string }
interface HistoryRow { id: string; companyId: string | null; value: unknown; validFrom: string; validTo: string | null }

/** Friendly names; unknown keys are shown as-is. */
const LABELS: Record<string, string> = {
  'ec.tax/vat_general_rate': 'Tarifa general de IVA (%)',
  'ec.tax/final_consumer_max_invoice': 'Monto máximo de factura a consumidor final (USD)',
  'ec.identification/final_consumer_id': 'Identificación de consumidor final',
};
const show = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v));

export default function ParametersPage() {
  const { can } = useSession();
  const [at, setAt] = useState(todayISO());
  const [editing, setEditing] = useState<Param | null>(null);
  const q = useQuery({ queryKey: ['parameters', at], queryFn: () => get<Param[]>('/parameters', { at }) });
  const rows = (q.data ?? []).map((p) => ({ ...p, id: `${p.namespace}/${p.key}` }));
  return (
    <>
      <PageHeader title="Parámetros legales y de negocio"
        description="Valores que cambian con el tiempo, como tarifas o montos máximos. Cada valor tiene fecha de vigencia y los documentos usan el valor vigente a su fecha." />
      <div className="mb-3 flex items-end gap-3">
        <Field label="Valores vigentes al">{(p) => <Input {...p} type="date" value={at} onChange={(e) => setAt(e.target.value)} className="w-44" />}</Field>
        <Button variant="ghost" onClick={() => setAt(todayISO())}>Hoy</Button>
      </div>
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={rows} onRowClick={can('core.parameter.write') ? setEditing : undefined} columns={[
          { key: 'k', header: 'Parámetro', cell: (p) => <><span className="font-medium">{LABELS[p.id] ?? p.key}</span><span className="ml-2 text-sm text-ink-faint">{p.namespace}</span></> },
          { key: 'v', header: 'Valor', cell: (p) => <span className="num">{show(p.value)}</span>, align: 'right' },
          { key: 'f', header: 'Vigencia', cell: (p) => <span className="num">{formatDate(p.validFrom)}{p.validTo ? ` – ${formatDate(p.validTo)}` : ' en adelante'}</span> },
          { key: 's', header: 'Origen', cell: (p) => (p.scope === 'company' ? <Badge tone="primary">Propio de la empresa</Badge> : <Badge>Localización</Badge>) },
        ]} />
      )}
      {editing && <ParamSheet param={editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function ParamSheet({ param, onClose }: { param: Param; onClose(): void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const history = useQuery({ queryKey: ['param-history', param.namespace, param.key], queryFn: () => get<HistoryRow[]>('/parameters/history', { namespace: param.namespace, key: param.key }) });
  const form = useForm({ value: show(param.value), validFrom: todayISO() });
  const save = () => form.submit(async (v) => {
    let value: unknown = v.value;
    try { value = JSON.parse(v.value); } catch { /* plain text */ }
    await post('/parameters', { namespace: param.namespace, key: param.key, value, validFrom: v.validFrom });
    await qc.invalidateQueries({ queryKey: ['parameters'] });
    await qc.invalidateQueries({ queryKey: ['param-history'] });
    toast('Nuevo valor registrado');
    onClose();
  }, errorText);
  return (
    <Sheet open onClose={onClose} title={LABELS[`${param.namespace}/${param.key}`] ?? param.key} description="El valor nuevo aplica desde la fecha indicada; el anterior se conserva para documentos de fechas previas."
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button onClick={save} disabled={form.submitting}>Registrar valor</Button></>}>
      {form.formError && <div className="mb-3"><Alert>{form.formError}</Alert></div>}
      <div className="mb-5 grid grid-cols-2 gap-4">
        <Field label="Nuevo valor" error={form.errors.value}>{(p) => <Input {...p} className="num" value={form.values.value} onChange={(e) => form.set('value', e.target.value)} />}</Field>
        <Field label="Vigente desde" error={form.errors.validFrom}>{(p) => <Input {...p} type="date" value={form.values.validFrom} onChange={(e) => form.set('validFrom', e.target.value)} />}</Field>
      </div>
      <Section title="Historial de valores">
        {!history.data ? <Spinner /> : (
          <ul className="flex flex-col gap-1.5 text-base">
            {history.data.map((h) => (
              <li key={h.id} className="flex justify-between gap-3">
                <span className="num">{formatDate(h.validFrom)}{h.validTo ? ` – ${formatDate(h.validTo)}` : ' en adelante'}</span>
                <span><span className="num font-medium">{show(h.value)}</span> <span className="text-sm text-ink-faint">{h.companyId ? 'empresa' : 'localización'}</span></span>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </Sheet>
  );
}
