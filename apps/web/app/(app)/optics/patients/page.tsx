'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { emptyPatient, PatientFields, type PatientForm, PatientSheet, patientBody } from '@/components/clinic/patient-sheet';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/field';
import { Alert, EmptyState, PageHeader, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { ApiError, get, post } from '@/lib/api';
import type { Patient } from '@/lib/clinic';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';

function PatientsPage() {
  const { can } = useSession();
  const params = useSearchParams();
  const [q, setQ] = useState('');
  const list = useQuery({ queryKey: ['patients', q], queryFn: () => get<Patient[]>('/optics/patients', { q: q || undefined }) });
  const [sel, setSel] = useState<string | null>(params.get('id'));
  const [creating, setCreating] = useState(params.get('new') === '1');
  return (
    <>
      <PageHeader title="Pacientes" description="Ficha, historia clínica, recetas, mediciones y órdenes de laboratorio de cada paciente."
        actions={can('optics.patient.write') && <Button onClick={() => setCreating(true)}><Plus className="size-4" />Nuevo paciente</Button>} />
      <div className="mb-3 w-96"><Input aria-label="Buscar" placeholder="Buscar por nombre, cédula o historia…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      {list.isLoading ? <Spinner /> : (
        <DataTable rows={list.data ?? []} onRowClick={(p) => setSel(p.id)} selectedId={sel} empty={<EmptyState title="Sin pacientes" />} columns={[
          { key: 'h', header: 'Historia', cell: (p) => <span className="num font-medium">{p.recordNumber}</span>, className: 'w-32' },
          { key: 'n', header: 'Nombre', cell: (p) => p.name }, { key: 'i', header: 'Identificación', cell: (p) => <span className="num">{p.idNumber}</span> },
          { key: 'a', header: 'Edad', cell: (p) => (p.age === null ? '—' : `${p.age} años`), className: 'w-24' }, { key: 't', header: 'Teléfono', cell: (p) => p.phone ?? '—' },
        ]} />
      )}
      {creating && <NewPatient onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); setSel(id); }} />}
      {sel && <PatientSheet id={sel} appointmentId={params.get('appointment')} onClose={() => setSel(null)} />}
    </>
  );
}
export default function Page() { return <Suspense><PatientsPage /></Suspense>; }

function NewPatient({ onClose, onCreated }: { onClose(): void; onCreated(id: string): void }) {
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [f, setF] = useState<PatientForm>(emptyPatient);
  const [error, setError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = async () => {
    setError(null);
    try { const p = await post<Patient>('/optics/patients', patientBody(f)); await qc.invalidateQueries({ queryKey: ['patients'] }); onCreated(p.id); }
    catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); setErrors(e instanceof ApiError ? e.fieldErrors : {}); }
  };
  return (
    <Sheet open onClose={onClose} wide title="Nuevo paciente" description="Se crea como tercero (cliente) para poder facturarle; si ya existe con esa identificación, se reutiliza."
      footer={<Button onClick={save} disabled={!f.legalName || !f.idNumber}>Registrar</Button>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      <PatientFields f={f} set={(k, v) => setF({ ...f, [k]: v })} errors={errors} />
    </Sheet>
  );
}
