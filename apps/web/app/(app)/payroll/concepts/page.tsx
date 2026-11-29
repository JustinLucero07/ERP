'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/field';
import { Alert, Badge, PageHeader, Section, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { ApiError, get, post, put } from '@/lib/api';
import { CONCEPT_KIND, RUN_KIND, useInputs } from '@/lib/payroll';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';

interface Concept { id: string; code: string; name: string; kind: string; formula: string; isIessBase: boolean; isTaxable: boolean; runKinds: string[]; sortOrder: number;
  debitRole: string | null; creditRole: string | null; provisionOf: string | null; showOnPayslip: boolean; isActive: boolean; isSystem: boolean }

export default function ConceptsPage() {
  const { can } = useSession();
  const q = useQuery({ queryKey: ['payroll-concepts'], queryFn: () => get<Concept[]>('/payroll/concepts') });
  const inputs = useInputs();
  const [sel, setSel] = useState<Concept | 'new' | null>(null);
  const [newInput, setNewInput] = useState(false);
  return (
    <>
      <PageHeader title="Conceptos de nómina" description="Cada ingreso, descuento, aporte y provisión es una fórmula editable. Se calculan en el orden indicado; los legales vienen de la localización con los valores vigentes como parámetros."
        actions={can('payroll.concept.manage') && <Button onClick={() => setSel('new')}><Plus className="size-4" />Nuevo concepto</Button>} />
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={q.data ?? []} onRowClick={setSel} columns={[
          { key: 'o', header: 'Orden', cell: (c) => <span className="num">{c.sortOrder}</span>, className: 'w-16', align: 'right' },
          { key: 'c', header: 'Código', cell: (c) => <span className="num font-medium">{c.code}</span>, className: 'w-44' },
          { key: 'n', header: 'Concepto', cell: (c) => <>{c.name} {!c.isActive && <Badge>Inactivo</Badge>}</> },
          { key: 'k', header: 'Tipo', cell: (c) => CONCEPT_KIND[c.kind], className: 'w-36' },
          { key: 'f', header: 'Fórmula', cell: (c) => <code className="line-clamp-1 text-sm text-ink-soft">{c.formula}</code> },
          { key: 'r', header: 'Roles', cell: (c) => <span className="text-sm">{c.runKinds.map((k) => RUN_KIND[k]).join(', ')}</span>, className: 'w-48' },
        ]} />
      )}
      <div className="mt-6 max-w-4xl"><Section title="Variables de novedades" actions={can('payroll.concept.manage') && <Button size="sm" variant="ghost" onClick={() => setNewInput(true)}>Nueva variable</Button>}>
        <DataTable rows={(inputs.data ?? []).map((i) => ({ ...i, id: i.code }))} columns={[
          { key: 'c', header: 'Variable', cell: (i) => <code className="text-sm">{i.code}</code> }, { key: 'n', header: 'Nombre', cell: (i) => i.name },
          { key: 'u', header: 'Unidad', cell: (i) => ({ hours: 'Horas', days: 'Días', amount: 'Valor', count: 'Cantidad' })[i.unit] },
        ]} />
      </Section></div>
      {sel && <ConceptSheet concept={sel === 'new' ? null : sel} onClose={() => setSel(null)} />}
      {newInput && <InputSheet onClose={() => setNewInput(false)} />}
    </>
  );
}

function ConceptSheet({ concept, onClose }: { concept: Concept | null; onClose(): void }) {
  const { can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const vars = useQuery({ queryKey: ['payroll-variables'], queryFn: () => get<{ employee: Record<string, string>; parameters: Record<string, string>; inputs: Array<{ code: string; name: string }> }>('/payroll/variables') });
  const [f, setF] = useState(concept ?? { code: '', name: '', kind: 'earning', formula: '', isIessBase: true, isTaxable: true, runKinds: ['regular'], sortOrder: 40,
    debitRole: 'payroll_expense', creditRole: null, provisionOf: null, showOnPayslip: true, isActive: true } as Omit<Concept, 'id' | 'isSystem'>);
  const [sample, setSample] = useState('SALARIO=1000');
  const [test, setTest] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const editable = can('payroll.concept.manage');
  const save = async () => {
    setError(null);
    try {
      const body = { ...f, debitRole: f.debitRole || null, creditRole: f.creditRole || null, provisionOf: f.provisionOf || null };
      if (concept) await put(`/payroll/concepts/${concept.id}`, body); else await post('/payroll/concepts', body);
      await qc.invalidateQueries({ queryKey: ['payroll-concepts'] }); toast('Concepto guardado'); onClose();
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  const runTest = async () => {
    setTest(null); setError(null);
    try {
      const s = Object.fromEntries(sample.split(/[,;\n]/).map((x) => x.split('=').map((y) => y.trim())).filter((x) => x.length === 2 && x[0] && x[1]));
      const r = await post<{ result: string }>('/payroll/concepts/test', { formula: f.formula, sample: s });
      setTest(r.result);
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  return (
    <Sheet open onClose={onClose} wide title={concept ? `${concept.code} · ${concept.name}` : 'Nuevo concepto'} description={concept?.isSystem ? 'Concepto legal de la localización: puede ajustarse, con cuidado' : undefined}
      footer={editable ? <Button onClick={save}>Guardar</Button> : undefined}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      <fieldset disabled={!editable} className="flex flex-col gap-3">
        <div className="grid grid-cols-4 gap-3">
          <Field label="Código">{(p) => <Input {...p} className="num" value={f.code} disabled={Boolean(concept)} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} />}</Field>
          <Field label="Nombre" className="col-span-2">{(p) => <Input {...p} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
          <Field label="Orden de cálculo">{(p) => <Input {...p} className="num" value={String(f.sortOrder)} onChange={(e) => setF({ ...f, sortOrder: Number(e.target.value.replace(/\D/g, '') || 0) })} />}</Field>
          <Field label="Tipo">{(p) => <Select {...p} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{Object.entries(CONCEPT_KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>}</Field>
          <Field label="Rol contable al debe" hint="Gasto (o pasivo que cancela)">{(p) => <Input {...p} value={f.debitRole ?? ''} onChange={(e) => setF({ ...f, debitRole: e.target.value })} />}</Field>
          <Field label="Rol contable al haber" hint="Pasivo (IESS, provisión…)">{(p) => <Input {...p} value={f.creditRole ?? ''} onChange={(e) => setF({ ...f, creditRole: e.target.value })} />}</Field>
          <Field label="Paga la provisión">{(p) => <Input {...p} value={f.provisionOf ?? ''} placeholder="Ej. PROV_D13" onChange={(e) => setF({ ...f, provisionOf: e.target.value.toUpperCase() })} />}</Field>
        </div>
        <Field label="Fórmula" hint="Ej.: round(SALARIO / 30 * DIAS, 2) · if(MESES_SERVICIO >= 12, BASE_IESS * PCT_FONDO_RESERVA / 100, 0)">
          {(p) => <Textarea {...p} className="num min-h-20" spellCheck={false} value={f.formula} onChange={(e) => setF({ ...f, formula: e.target.value })} />}
        </Field>
        <div className="flex items-end gap-2">
          <div className="flex-1"><Field label="Probar con valores (VARIABLE=valor, separados por coma)">{(p) => <Input {...p} className="num" value={sample} onChange={(e) => setSample(e.target.value)} />}</Field></div>
          <Button variant="secondary" onClick={runTest} disabled={!f.formula}>Probar</Button>
          {test !== null && <span className="num pb-2 text-lg font-semibold">= {test}</span>}
        </div>
        <div className="flex flex-wrap gap-5">
          {f.kind === 'earning' && <><Checkbox label="Aporta al IESS (BASE_IESS)" checked={f.isIessBase} onChange={(v) => setF({ ...f, isIessBase: v })} />
            <Checkbox label="Gravado con renta (BASE_RENTA)" checked={f.isTaxable} onChange={(v) => setF({ ...f, isTaxable: v })} /></>}
          <Checkbox label="Se muestra en el rol individual" checked={f.showOnPayslip} onChange={(v) => setF({ ...f, showOnPayslip: v })} />
          <Checkbox label="Activo" checked={f.isActive} onChange={(v) => setF({ ...f, isActive: v })} />
        </div>
        <div className="flex flex-wrap gap-5"><span className="text-sm text-ink-soft">Se calcula en:</span>
          {Object.entries(RUN_KIND).map(([k, v]) => <Checkbox key={k} label={v} checked={f.runKinds.includes(k)} onChange={(c) => setF({ ...f, runKinds: c ? [...f.runKinds, k] : f.runKinds.filter((x) => x !== k) })} />)}
        </div>
      </fieldset>
      {vars.data && (
        <div className="mt-5 grid grid-cols-2 gap-4 text-sm">
          <div><p className="mb-1 font-medium">Variables del empleado</p>{Object.entries(vars.data.employee).map(([k, v]) => <p key={k}><code>{k}</code> <span className="text-ink-soft">— {v}</span></p>)}</div>
          <div>
            <p className="mb-1 font-medium">Parámetros legales vigentes</p>{Object.entries(vars.data.parameters).map(([k, v]) => <p key={k}><code>{k}</code> <span className="text-ink-soft">= {v}</span></p>)}
            <p className="mb-1 mt-3 font-medium">Novedades</p>{vars.data.inputs.map((i) => <p key={i.code}><code>{i.code}</code> <span className="text-ink-soft">— {i.name}</span></p>)}
            <p className="mt-3 text-ink-soft">También: el código de cualquier concepto calculado antes, <code>ACUM_</code>+código de una provisión (saldo pendiente) y <code>impuesto_progresivo(&apos;ir&apos;, base)</code>.</p>
          </div>
        </div>
      )}
    </Sheet>
  );
}

function InputSheet({ onClose }: { onClose(): void }) {
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [f, setF] = useState({ code: '', name: '', unit: 'amount', description: '' });
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setError(null);
    try { await post('/payroll/inputs', { ...f, description: f.description || null }); await qc.invalidateQueries({ queryKey: ['payroll-inputs'] }); onClose(); }
    catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  return (
    <Sheet open onClose={onClose} title="Nueva variable de novedades" footer={<Button onClick={save}>Guardar</Button>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      <div className="flex flex-col gap-3">
        <Field label="Variable" hint="Mayúsculas, ej. HORAS_NOCTURNAS">{(p) => <Input {...p} className="num" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '') })} />}</Field>
        <Field label="Nombre">{(p) => <Input {...p} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
        <Field label="Unidad">{(p) => <Select {...p} value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })}><option value="amount">Valor</option><option value="hours">Horas</option><option value="days">Días</option><option value="count">Cantidad</option></Select>}</Field>
      </div>
    </Sheet>
  );
}
