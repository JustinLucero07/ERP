'use client';
import { useQuery } from '@tanstack/react-query';
import { get } from './api';
import { statusMap } from './verticals';

export interface Property {
  id: string; code: string; name: string; kind: string; parentId: string | null; parentName?: string | null; address: string | null; area: string | null; bedrooms: number | null;
  bathrooms: string | null; parkingSpots: number | null; cadastralCode: string | null; ownerPartyId: string | null; ownerName?: string | null; status: string; listPrice: string | null;
  rentPrice: string | null; notes: string | null; activeLease?: { id: string; number: string; tenantName: string; rent: string; endDate: string } | null;
}
export interface Installment { id: string; seq: number; dueDate: string; periodStart: string | null; periodEnd: string | null; amount: string; principal: string; interest: string; status: string;
  invoiceId?: string | null; invoiceNumber: string | null; balance: string; overdueDays: number; lateFeeAmount?: string | null }
export const useProperties = () => useQuery({ queryKey: ['re-properties'], queryFn: () => get<Property[]>('/real-estate/properties') });
export const KIND: Record<string, string> = { building: 'Edificio', project: 'Proyecto', house: 'Casa', apartment: 'Departamento', office: 'Oficina', store: 'Local comercial', land: 'Terreno',
  warehouse: 'Bodega', parking: 'Parqueadero' };
export const PROPERTY_STATUS = statusMap({ available: ['Disponible', 'ok'], reserved: ['Reservada', 'warn'], rented: ['Arrendada', 'primary'], sold: ['Vendida', 'neutral'], inactive: ['Inactiva', 'neutral'] });
export const CONTRACT_STATUS = statusMap({ draft: ['Borrador', 'neutral'], active: ['Vigente', 'ok'], ended: ['Finalizado', 'neutral'], terminated: ['Terminado', 'warn'], paid: ['Pagado', 'primary'], cancelled: ['Anulado', 'danger'] });
export const INST_STATUS = statusMap({ preview: ['Proyectada', 'neutral'], pending: ['Por facturar', 'neutral'], invoiced: ['Facturada', 'primary'], cancelled: ['Cancelada', 'danger'] });
export const MNT_STATUS = statusMap({ open: ['Abierta', 'warn'], in_progress: ['En curso', 'primary'], done: ['Terminada', 'ok'], cancelled: ['Cancelada', 'danger'] });
export const PRIORITY = statusMap({ low: ['Baja', 'neutral'], medium: ['Media', 'primary'], high: ['Alta', 'warn'], urgent: ['Urgente', 'danger'] });
export const CHARGE_TO: Record<string, string> = { tenant: 'Inquilino', owner: 'Propietario', company: 'Empresa' };
