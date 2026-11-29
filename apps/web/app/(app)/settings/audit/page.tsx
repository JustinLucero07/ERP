'use client';
import { useState } from 'react';
import { AuditTimeline } from '@/components/audit-timeline';
import { Field, Select } from '@/components/ui/field';
import { PageHeader } from '@/components/ui/misc';

const TABLES: Array<[string, string]> = [
  ['', 'Todo'], ['core.party', 'Terceros'], ['core.branch', 'Sucursales'], ['core.warehouse', 'Bodegas'], ['core.role', 'Roles'],
  ['core.role_permission', 'Permisos de roles'], ['core.user_role', 'Asignación de roles'], ['core.tax', 'Impuestos'],
  ['core.parameter', 'Parámetros'], ['core.company', 'Empresa'], ['core.company_module', 'Módulos'],
];

export default function AuditPage() {
  const [table, setTable] = useState('');
  return (
    <>
      <PageHeader title="Auditoría" description="Registro de cada cambio: quién lo hizo, cuándo, y el valor anterior y el nuevo. Nadie puede editarlo ni borrarlo." />
      <div className="mb-4 w-64">
        <Field label="Mostrar cambios en">{(p) => <Select {...p} value={table} onChange={(e) => setTable(e.target.value)}>{TABLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>}</Field>
      </div>
      <div className="rounded-lg border border-line bg-surface p-5"><AuditTimeline key={table} table={table || undefined} /></div>
    </>
  );
}
