'use client';
import { useQuery } from '@tanstack/react-query';
import { get } from './api';

export interface Seller { id: string; code: string; name: string; idNumber: string; userId: string | null; commissionPlanId: string | null; planName: string | null; warehouseId: string | null;
  cashAccountId: string | null; isActive: boolean }
export interface Terminal { id: string; code: string; name: string; branchId: string; warehouseId: string; cashAccountId: string; cardAccountId: string | null; transferAccountId: string | null;
  defaultCustomerId: string; isActive: boolean }
export interface Plan { id: string; code: string; name: string; basis: 'invoiced' | 'collected'; defaultRate: string; rules: Array<{ categoryId?: string | null; productId?: string | null; rate: string }>; isActive: boolean }
export interface SessionDetail {
  id: string; terminalId: string; terminalName: string; userId: string; userName: string; openedAt: string; openingAmount: string; closedAt: string | null; countedAmount: string | null;
  expectedCash: string | null; difference: string | null; status: 'open' | 'closed'; notes: string | null; expectedCashNow: string;
  live: { sales: number; total: string; byMethod: Record<string, string>; change: string };
  totals?: { total?: string } | null;
  sales: Array<{ id: string; invoiceId: string; invoiceNumber: string | null; customerName: string; total: string; changeAmount: string; createdAt: string; payments: Array<{ method: string; amount: string }> }>;
}
export interface RouteRow { id: string; code: string; name: string; sellerId: string; sellerName: string; weekdays: number[]; warehouseId: string | null; isActive: boolean;
  customers: Array<{ customerId: string; name: string; seq: number; notes: string | null }> }
export const useSellers = (enabled = true) => useQuery({ queryKey: ['dist-sellers'], staleTime: 60_000, enabled, queryFn: () => get<Seller[]>('/distribution/sellers') });
export const useTerminals = () => useQuery({ queryKey: ['dist-terminals'], staleTime: 60_000, queryFn: () => get<Terminal[]>('/distribution/pos/terminals') });
export const usePlans = () => useQuery({ queryKey: ['dist-plans'], staleTime: 60_000, queryFn: () => get<Plan[]>('/distribution/commission-plans') });
export const useCategories = () => useQuery({ queryKey: ['categories'], staleTime: 300_000, queryFn: () => get<Array<{ id: string; code: string; name: string }>>('/inventory/categories') });
