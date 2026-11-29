import { describe, expect, it } from 'vitest';
import { calculateLine, summarizeLines } from './line-math.js';

const IVA15 = { taxId: 't15', code: 'IVA15', rate: 15 };
const IVA0 = { taxId: 't0', code: 'IVA0', rate: 0 };

describe('line math', () => {
  it('computes discount, subtotal and VAT rounded per line', () => {
    const l = calculateLine({ qty: '3', unitPrice: '10.335', discountPct: 10, taxes: [IVA15] });
    expect(l).toMatchObject({ gross: '31.01', discount: '3.10', subtotal: '27.90', taxTotal: '4.19', total: '32.09' });
  });
  it('extracts taxes included in the price', () => {
    const l = calculateLine({ qty: 1, unitPrice: '11.50', taxes: [{ ...IVA15, includedInPrice: true }] });
    expect(l).toMatchObject({ subtotal: '10.00', taxTotal: '1.50', total: '11.50' });
  });
  it('summarizes by tax', () => {
    const a = calculateLine({ qty: 2, unitPrice: 50, taxes: [IVA15] });
    const b = calculateLine({ qty: 1, unitPrice: 20, taxes: [IVA0] });
    const c = calculateLine({ qty: 1, unitPrice: '0.33', taxes: [IVA15] });
    const t = summarizeLines([a, b, c]);
    expect(t).toMatchObject({ subtotal: '120.33', taxTotal: '15.05', total: '135.38' });
    expect(t.taxes.find((x) => x.code === 'IVA15')).toMatchObject({ base: '100.33', amount: '15.05' });
    expect(t.taxes.find((x) => x.code === 'IVA0')).toMatchObject({ base: '20.00', amount: '0.00' });
  });

  it('computes excise (ICE) first and includes it in the VAT base', () => {
    const ice = { taxId: 'ice', code: 'ICE', rate: 10, kind: 'excise' };
    const iva = { ...IVA15, calcBase: 'subtotal_plus_excise' };
    const l = calculateLine({ qty: 1, unitPrice: 100, taxes: [iva, ice] });
    expect(l.taxes).toEqual([
      { taxId: 't15', code: 'IVA15', rate: '15', base: '110.00', amount: '16.50' },
      { taxId: 'ice', code: 'ICE', rate: '10', base: '100.00', amount: '10.00' },
    ]);
    expect(l.total).toBe('126.50');
  });
});
