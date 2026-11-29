import { describe, expect, it } from 'vitest';
import { assertCreditAvailable, pickPrice } from './pricing.js';

describe('sales pricing & credit', () => {
  const items = [{ uomId: 'u', minQty: 1, price: '3.00' }, { uomId: 'u', minQty: 12, price: '2.80' }, { uomId: 'u', minQty: 100, price: '2.50' }, { uomId: 'box', minQty: 1, price: '30' }];
  it('uses volume breaks', () => {
    expect(pickPrice(items, 'u', 5)).toBe('3');
    expect(pickPrice(items, 'u', 12)).toBe('2.8');
    expect(pickPrice(items, 'u', 500)).toBe('2.5');
    expect(pickPrice(items, 'box', 2)).toBe('30');
    expect(pickPrice(items, 'kg', 2)).toBeNull();
  });
  it('checks credit only for credit sales with a limit', () => {
    expect(() => assertCreditAvailable('1000', '800', '150', true)).not.toThrow();
    expect(() => assertCreditAvailable('1000', '800', '250', true)).toThrow(/cupo de crédito/);
    expect(() => assertCreditAvailable('1000', '800', '250', false)).not.toThrow();
    expect(() => assertCreditAvailable(null, '800', '250', true)).not.toThrow();
  });
});
