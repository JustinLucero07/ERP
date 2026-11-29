'use client';
import { useQuery } from '@tanstack/react-query';
import { get } from './api';

export interface EmployeeRow { id: string; code: string; partyId: string; name: string; idNumber: string; email: string | null; hireDate: string; terminationDate: string | null;
  status: 'active' | 'terminated'; salary: string; branchId: string; branchName: string; positionId: string | null; positionName: string | null }
export const useEmployees = (status: 'active' | 'terminated' | '' = 'active') => useQuery({
  queryKey: ['employees', status], queryFn: () => get<EmployeeRow[]>('/payroll/employees', { status: status || undefined }), staleTime: 30_000,
});
export const usePositions = () => useQuery({ queryKey: ['positions'], queryFn: () => get<Array<{ id: string; code: string; name: string; department: string | null; isActive: boolean }>>('/payroll/positions') });
export const useInputs = () => useQuery({ queryKey: ['payroll-inputs'], queryFn: () => get<Array<{ code: string; name: string; unit: string; description: string | null }>>('/payroll/inputs') });

export const RUN_KIND: Record<string, string> = { regular: 'Rol mensual', d13: 'Décimo tercero', d14: 'Décimo cuarto', settlement: 'Liquidación' };
export const RUN_STATUS: Record<string, { label: string; tone: 'neutral' | 'primary' | 'ok' | 'warn' | 'danger' }> = {
  draft: { label: 'Borrador', tone: 'neutral' }, calculated: { label: 'Calculado · por aprobar', tone: 'warn' }, posted: { label: 'Aprobado', tone: 'ok' }, voided: { label: 'Anulado', tone: 'danger' },
};
export const CONCEPT_KIND: Record<string, string> = { earning: 'Ingreso', deduction: 'Descuento', employer: 'Aporte patronal', provision: 'Provisión', info: 'Informativo' };
export const LEAVE_KIND: Record<string, string> = { vacation: 'Vacaciones', sick: 'Enfermedad', maternity: 'Maternidad', paternity: 'Paternidad', calamity: 'Calamidad doméstica', personal: 'Permiso personal', unpaid: 'Permiso sin sueldo' };
export const CONTRACT_KIND: Record<string, string> = { indefinite: 'Indefinido', fixed_term: 'Plazo fijo', seasonal: 'Por temporada', occasional: 'Ocasional', part_time: 'Tiempo parcial', other: 'Otro' };
export const SETTLEMENT_REASON: Record<string, string> = { resignation: 'Renuncia voluntaria', dismissal: 'Despido intempestivo', notice: 'Desahucio', mutual: 'Mutuo acuerdo',
  contract_end: 'Terminación del contrato', death: 'Fallecimiento', other: 'Otra' };
