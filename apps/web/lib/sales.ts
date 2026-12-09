'use client';
import { useQuery } from '@tanstack/react-query';
import { get } from './api';

export interface CustomerOption { id: string; legalName: string; idNumber: string; idType: string; email: string | null; status: string }
export const useCustomers = () => useQuery({
  queryKey: ['customers'], staleTime: 60_000,
  queryFn: async () => (await get<{ items: CustomerOption[] }>('/parties', { role: 'customer', limit: 200 })).items,
});

export interface Edoc {
  id: string; docType: string; number: string; status: 'pending' | 'signed' | 'sent' | 'authorized' | 'rejected' | 'error'; accessKey: string; environment: string;
  authorizationNumber: string | null; authorizedAt: string | null; recipientName: string | null; recipientIdNumber: string | null; recipientEmail: string | null; total: string;
  issueDate: string; attempts: number; emailedAt: string | null; emailedTo?: string | null; sourceVoidedAt: string | null; sourceEntity: string; sourceId: string;
  annulmentStatus?: 'pending' | 'annulled' | 'rejected' | null; annulmentDeadline?: string | null; annulmentNote?: string | null;
  lastMessage?: string | null; messages?: Array<{ at: string; stage: string; code?: string; type?: string; message: string; detail?: string }>;
}
export const EDOC_TYPES: Record<string, string> = { '01': 'Factura', '03': 'Liquidación de compra', '04': 'Nota de crédito', '05': 'Nota de débito', '06': 'Guía de remisión', '07': 'Retención' };
export const EDOC_STATUS: Record<string, { label: string; tone: 'neutral' | 'primary' | 'ok' | 'warn' | 'danger' }> = {
  pending: { label: 'Pendiente', tone: 'neutral' }, signed: { label: 'Firmado · por enviar', tone: 'warn' }, sent: { label: 'En proceso SRI', tone: 'primary' },
  authorized: { label: 'Autorizado', tone: 'ok' }, rejected: { label: 'Rechazado', tone: 'danger' }, error: { label: 'Con error', tone: 'danger' },
};

/** Electronic document attached to a source record (invoice, credit note, withholding). Polls while it is in flight. */
export const useEdocFor = (sourceId: string | null | undefined, enabled = true) => useQuery({
  queryKey: ['edoc-for', sourceId], enabled: !!sourceId && enabled,
  queryFn: async () => {
    const [row] = await get<Edoc[]>('/ec/documents', { sourceId: sourceId! });
    return row ? get<Edoc>(`/ec/documents/${row.id}`) : null;
  },
  refetchInterval: (q) => (q.state.data && ['pending', 'signed', 'sent'].includes(q.state.data.status) ? 2500 : false),
});
