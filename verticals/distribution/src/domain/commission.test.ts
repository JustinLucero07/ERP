import { describe, expect, it } from 'vitest';
import { cashUp, commissionFor, type InvoiceForCommission, rateFor, settle, visitsOn } from './commission.js';

const plan = { basis: 'invoiced' as const, defaultRate: '3', rules: [{ categoryId: 'cat-premium', rate: '5' }, { productId: 'p-promo', rate: '1' }] };
const inv = (o: Partial<InvoiceForCommission>): InvoiceForCommission => ({ id: 'i1', number: '001-001-1', sellerId: 's1', status: 'posted', subtotal: '200', total: '230', creditedAmount: '0',
  paidAmount: '0', lines: [{ productId: 'p-std', subtotal: '100' }, { productId: 'p-prem', subtotal: '100' }], ...o });
const cat = (p: string | null) => (p === 'p-prem' || p === 'p-promo' ? 'cat-premium' : 'cat-std');

describe('commissions', () => {
  it('picks the product rule, then the category rule, then the default rate', () => {
    expect(rateFor(plan, 'p-promo', 'cat-premium').toString()).toBe('1');
    expect(rateFor(plan, 'p-prem', 'cat-premium').toString()).toBe('5');
    expect(rateFor(plan, 'p-std', 'cat-std').toString()).toBe('3');
  });

  it('computes on the invoiced subtotal, net of credit notes, ignoring voided invoices', () => {
    expect(commissionFor(plan, [inv({})], cat)).toMatchObject({ base: '200.00', commission: '8.00' });  // 100×3 % + 100×5 %
    // a credit note for 23 (10 % of the 230 total) reduces the base 10 %
    expect(commissionFor(plan, [inv({ creditedAmount: '23' })], cat)).toMatchObject({ base: '180.00', commission: '7.20' });
    expect(commissionFor(plan, [inv({ status: 'voided' })], cat)).toMatchObject({ base: '0.00', commission: '0.00' });
  });

  it('with the collected basis only the paid share earns commission', () => {
    const collected = { ...plan, basis: 'collected' as const };
    expect(commissionFor(collected, [inv({ paidAmount: '115' })], cat)).toMatchObject({ base: '100.00', commission: '4.00' });
    expect(commissionFor(collected, [inv({ paidAmount: '230' })], cat)).toMatchObject({ base: '200.00', commission: '8.00' });
  });
});

describe('POS', () => {
  it('settles mixed payments and gives change only from cash', () => {
    expect(settle('23.50', [{ method: 'card', amount: '10' }, { method: 'cash', amount: '20' }])).toEqual({ change: '6.50', byMethod: { cash: '13.50', card: '10.00' } });
    expect(settle('23.50', [{ method: 'card', amount: '30' }])).toEqual({ error: 'Los pagos con tarjeta o transferencia superan el total' });
    expect(settle('23.50', [{ method: 'cash', amount: '20' }])).toEqual({ error: 'Faltan 3.50 por pagar' });
  });
  it('cashes up the drawer', () => {
    expect(cashUp('50', ['13.50', '40'], '100')).toEqual({ expected: '103.50', difference: '-3.50' });
  });
  it('knows the route days', () => {
    expect(visitsOn([1, 4], '2026-12-07')).toBe(true);   // Monday
    expect(visitsOn([1, 4], '2026-12-08')).toBe(false);
  });
});
