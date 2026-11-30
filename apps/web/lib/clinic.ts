'use client';
import { useQuery } from '@tanstack/react-query';
import { get } from './api';
import { statusMap } from './verticals';

export type FieldType = 'text' | 'textarea' | 'number' | 'select' | 'boolean' | 'date' | 'refraction' | 'vitals';
export interface FieldDef { key: string; label: string; type: FieldType; unit?: string | null; options?: string[] | null; required?: boolean; min?: number | null; max?: number | null }
export interface Section { key: string; title: string; fields: FieldDef[] }
export interface EyeRx { sphere?: string | null; cylinder?: string | null; axis?: string | null; add?: string | null; prism?: string | null; va?: string | null }
export interface OpticalRx { od: EyeRx; oi: EyeRx; pd?: string | null; lensType?: string | null; use?: string | null }
export interface Practitioner { id: string; name: string; code: string; specialty: string; licenseNumber: string | null; color: string; userId: string | null; isActive: boolean;
  partyId: string; schedule: Array<{ weekday: number; startTime: string; endTime: string }> }
export interface ApptType { id: string; code: string; name: string; minutes: number; serviceProductId: string | null; recordTemplateId: string | null; color: string | null; isActive: boolean }
export interface RecordTemplate { id: string; code: string; name: string; specialty: string | null; sections: Section[]; isActive: boolean; version: number }
export interface Appointment {
  id: string; patientId: string; practitionerId: string; appointmentTypeId: string; startsAt: string; endsAt: string; status: string; reason: string | null; notes: string | null;
  cancelReason: string | null; invoiceId: string | null; invoiceNumber: string | null; patientName: string; recordNumber: string; typeName: string; color?: string | null;
}
export interface Patient {
  id: string; partyId: string; recordNumber: string; name: string; idNumber: string; idType?: string; phone: string | null; email: string | null; birthDate: string | null; age: number | null;
  sex: string | null; bloodType: string | null; allergies: string | null; occupation: string | null; emergencyContact: string | null; insurance: string | null; notes: string | null; isActive: boolean;
}
export interface Encounter {
  id: string; patientId: string; practitionerId: string; appointmentId: string | null; templateSnapshot: Section[]; encounterDate: string; chiefComplaint: string | null;
  values: Record<string, unknown>; diagnosisCode: string | null; diagnosis: string | null; plan: string | null; status: 'draft' | 'signed'; signedAt: string | null;
  templateName: string; practitionerName: string; addenda?: Array<{ id: string; text: string; createdAt: string }>;
}
export interface Prescription {
  id: string; number: string; kind: 'optical' | 'medication'; issuedDate: string; validUntil: string | null; optical: OpticalRx | null; status: string; voidReason: string | null;
  items: Array<{ drug: string; presentation?: string | null; dose?: string | null; frequency?: string | null; duration?: string | null; instructions?: string | null }>;
  notes: string | null; practitionerName: string; patientName: string;
}
export interface LabOrder {
  id: string; number: string; kind: 'optical' | 'clinical'; patientId: string; patientName: string; recordNumber: string; labName: string | null; labPartyId: string | null; orderDate: string;
  dueDate: string | null; status: string; items: Array<{ kind: string; description: string; productId?: string | null }>; instructions: string | null; labCost: string | null; results: string | null;
  invoiceId: string | null; invoiceNumber: string | null; overdue: boolean; prescriptionId: string | null;
  prescription?: { id: string; number: string; optical: OpticalRx | null; issuedDate: string } | null;
}

export const usePractitioners = () => useQuery({ queryKey: ['clinic-practitioners'], staleTime: 60_000, queryFn: () => get<Practitioner[]>('/optics/practitioners') });
export const useApptTypes = () => useQuery({ queryKey: ['clinic-types'], staleTime: 60_000, queryFn: () => get<ApptType[]>('/optics/appointment-types') });
export const useTemplates = () => useQuery({ queryKey: ['clinic-templates'], staleTime: 60_000, queryFn: () => get<RecordTemplate[]>('/optics/record-templates') });

export const APPT_STATUS = statusMap({ scheduled: ['Programada', 'neutral'], confirmed: ['Confirmada', 'primary'], attended: ['Atendida', 'ok'], no_show: ['No asistió', 'warn'], cancelled: ['Cancelada', 'danger'] });
export const LAB_STATUS = statusMap({ draft: ['Borrador', 'neutral'], sent: ['Enviada al laboratorio', 'primary'], received: ['Recibida', 'warn'], delivered: ['Entregada', 'ok'], cancelled: ['Anulada', 'danger'] });
export const SEX: Record<string, string> = { female: 'Femenino', male: 'Masculino', other: 'Otro' };
export const FIELD_TYPES: Record<FieldType, string> = { text: 'Texto corto', textarea: 'Texto largo', number: 'Número', select: 'Lista de opciones', boolean: 'Sí / no', date: 'Fecha',
  refraction: 'Refracción (OD/OI)', vitals: 'Signos vitales' };
export const VITALS: Array<[string, string, string]> = [['weight', 'Peso', 'kg'], ['height', 'Talla', 'cm'], ['systolic', 'P. sistólica', 'mmHg'], ['diastolic', 'P. diastólica', 'mmHg'],
  ['heartRate', 'Frec. cardiaca', 'lpm'], ['temperature', 'Temperatura', '°C'], ['spo2', 'Saturación', '%']];
