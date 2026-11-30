'use client';
import { useQuery } from '@tanstack/react-query';
import { get } from './api';
import { useSession } from './session';

export interface Account {
  id: string; code: string; name: string; parentId: string | null; level: number; type: 'asset' | 'liability' | 'equity' | 'income' | 'expense'; nature: 'debit' | 'credit';
  isPostable: boolean; requiresCostCenter: boolean; requiresParty: boolean; isCash: boolean; cashFlowCategory: 'operating' | 'investing' | 'financing' | null; isActive: boolean; hasMovements: boolean;
}
export const ACCOUNT_TYPES: Record<string, string> = { asset: 'Activo', liability: 'Pasivo', equity: 'Patrimonio', income: 'Ingresos', expense: 'Costos y gastos' };
export const CASH_FLOW: Record<string, string> = { operating: 'Operación', investing: 'Inversión', financing: 'Financiamiento' };

export const useAccounts = () => useQuery({ queryKey: ['accounts'], queryFn: () => get<Account[]>('/accounting/accounts'), staleTime: 60_000 });
export const useCostCenters = () => useQuery({ queryKey: ['cost-centers'], queryFn: () => get<Array<{ id: string; code: string; name: string; branchId: string | null; isActive: boolean }>>('/accounting/cost-centers'), staleTime: 60_000 });

export interface BankAccountOption { id: string; kind: 'bank' | 'cash'; code: string; name: string; currency: string; isActive: boolean; balance: string }
/** Bank accounts and cash boxes; empty when the banking module is not active for the company. */
export function useBankAccounts() {
  const { can, me } = useSession();
  return useQuery({ queryKey: ['bank-accounts'], enabled: can('banking.account.read') && me.modules.includes('banking'), retry: false, staleTime: 30_000,
    queryFn: () => get<BankAccountOption[]>('/banking/accounts').catch(() => [] as BankAccountOption[]) });
}

export interface EntryLine { id: string; accountId: string; accountCode: string; accountName: string; description: string | null; debit: string; credit: string; partyName: string | null; costCenterCode: string | null }
export interface Entry {
  id: string; number: string | null; entryDate: string; kind: string; status: string; description: string; reference: string | null; totalDebit: string; totalCredit: string;
  sourceEntity: string | null; sourceId: string | null; sourceNumber: string | null; sourceEventType: string | null; reversalOf: string | null; reversedBy: string | null; lines: EntryLine[];
}
export const ENTRY_KIND: Record<string, string> = { auto: 'Automático', manual: 'Manual', reversal: 'Reverso', closing: 'Cierre', opening: 'Apertura' };
export const SOURCE_LINK: Record<string, (id: string) => string> = {
  'sales.invoice': (id) => `/sales/invoices?id=${id}`, 'sales.credit_note': (id) => `/sales/credit-notes?id=${id}`, 'sales.collection': (id) => `/sales/collections`,
  'sales.delivery': (id) => `/sales/deliveries?id=${id}`, 'purchasing.invoice': (id) => `/purchasing/invoices?id=${id}`, 'purchasing.payment': () => '/purchasing/payments',
  'purchasing.receipt': (id) => `/purchasing/receipts?id=${id}`, 'inventory.adjustment': () => '/inventory/adjustments', 'inventory.count': () => '/inventory/counts',
  'banking.movement': (id) => `/banking/movements?id=${id}`, 'banking.transfer': () => '/banking/movements',
};
export const SOURCE_LABEL: Record<string, string> = {
  'sales.invoice': 'Factura de venta', 'sales.credit_note': 'Nota de crédito', 'sales.collection': 'Cobro', 'sales.delivery': 'Despacho', 'purchasing.invoice': 'Factura de proveedor',
  'purchasing.payment': 'Pago a proveedor', 'purchasing.receipt': 'Recepción', 'inventory.adjustment': 'Ajuste de inventario', 'inventory.count': 'Toma física',
  'inventory.transfer': 'Transferencia', 'banking.movement': 'Movimiento bancario', 'banking.transfer': 'Transferencia bancaria',
};
