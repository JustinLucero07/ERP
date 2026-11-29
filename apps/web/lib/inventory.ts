'use client';
import { useQuery } from '@tanstack/react-query';
import { get } from './api';
import type { Warehouse } from './types';

export interface Uom { id: string; code: string; name: string; decimals: number; isActive: boolean }
export interface TaxOption { id: string; code: string; name: string; rate: string; kind: string; isActive: boolean }

export const useUoms = () => useQuery({ queryKey: ['uoms'], queryFn: () => get<Uom[]>('/inventory/uoms'), staleTime: 300_000 });
export const useWarehouses = () => useQuery({ queryKey: ['warehouses'], queryFn: () => get<Warehouse[]>('/warehouses'), staleTime: 300_000 });
export const useVatTaxes = () => useQuery({ queryKey: ['taxes', 'vat'], queryFn: () => get<TaxOption[]>('/taxes', { kind: 'vat', active: true }), staleTime: 300_000 });
export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Guayaquil' }).format(new Date());
