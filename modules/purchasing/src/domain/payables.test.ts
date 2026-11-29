import { describe, expect, it } from 'vitest';
import { agingBucket, paymentStatus, threeWayMatch, validateAllocations } from './payables.js';

describe('payables', () => {
  it('buckets balances by days overdue', () => {
    expect(agingBucket('2026-03-31', '2026-03-31')).toBe('current');
    expect(agingBucket('2026-03-01', '2026-03-31')).toBe('d1_30');
    expect(agingBucket('2026-01-31', '2026-03-31')).toBe('d31_60');
    expect(agingBucket('2026-01-01', '2026-03-31')).toBe('d61_90');
    expect(agingBucket('2025-12-01', '2026-03-31')).toBe('d90_plus');
  });

  it('derives payment status', () => {
    expect(paymentStatus('100', '0')).toBe('open');
    expect(paymentStatus('100', '40')).toBe('partial');
    expect(paymentStatus('100', '100.00')).toBe('paid');
  });

  it('validates allocations', () => {
    const inv = (id: string, balance: string, supplierId = 's1') => ({ invoiceId: id, balance, supplierId });
    expect(validateAllocations('s1', 100, [{ ...inv('a', '60'), amount: '60' }, { ...inv('b', '80'), amount: '30' }]).toString()).toBe('90');
    expect(() => validateAllocations('s1', 100, [{ ...inv('a', '60'), amount: '61' }])).toThrow(/saldo/);
    expect(() => validateAllocations('s1', 50, [{ ...inv('a', '60'), amount: '60' }])).toThrow(/disponible/);
    expect(() => validateAllocations('s1', 100, [{ ...inv('a', '60', 's2'), amount: '10' }])).toThrow(/otro proveedor/);
    expect(() => validateAllocations('s1', 100, [{ ...inv('a', '60'), amount: '10' }, { ...inv('a', '60'), amount: '5' }])).toThrow(/dos veces/);
  });

  it('matches invoice against receipt', () => {
    const line = { description: 'Ácido', invoicedQty: '10', unitPrice: '2.50', receivedQty: '10', alreadyInvoicedQty: '0', receiptUnitCost: '2.50' };
    expect(threeWayMatch([line])).toEqual([]);
    expect(threeWayMatch([{ ...line, unitPrice: '2.60' }])).toHaveLength(1);
    expect(threeWayMatch([{ ...line, unitPrice: '2.52' }], 1)).toEqual([]);
    expect(() => threeWayMatch([{ ...line, alreadyInvoicedQty: '4' }])).toThrow(/quedan 6/);
  });
});
