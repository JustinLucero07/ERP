'use client';
import { useQuery } from '@tanstack/react-query';
import { get } from './api';

export interface SupplierOption { id: string; legalName: string; idNumber: string; status: string }
export const useSuppliers = () => useQuery({
  queryKey: ['suppliers'], staleTime: 60_000,
  queryFn: async () => (await get<{ items: SupplierOption[] }>('/parties', { role: 'supplier', limit: 200 })).items,
});

/** Client-side preview of line totals (the server recalculates and is the source of truth). */
export function previewLine(qty: string, price: string, disc: string, rate: number) {
  const gross = Number(qty || 0) * Number(price || 0);
  const subtotal = Math.round((gross - gross * Number(disc || 0) / 100) * 100) / 100;
  const tax = Math.round(subtotal * rate) / 100;
  return { subtotal, tax, total: subtotal + tax };
}
