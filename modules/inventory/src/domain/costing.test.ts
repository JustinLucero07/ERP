import { describe, expect, it } from 'vitest';
import { dec } from '@erp/kernel';
import { applyIn, applyOutAverage, applyOutFifo, emptyValuation, type Layer } from './costing.js';

const s = (v: { qty: unknown; value: unknown; avgCost: unknown }) => ({ qty: String(v.qty), value: String(v.value), avgCost: String(v.avgCost) });

describe('weighted average cost', () => {
  it('blends incoming costs', () => {
    let v = applyIn(emptyValuation(), 100, '2.50').valuation;
    v = applyIn(v, 50, '3.10').valuation;
    expect(s(v)).toEqual({ qty: '150', value: '405', avgCost: '2.7' });
    const out = applyOutAverage(v, 60, false);
    expect(out.totalCost.toString()).toBe('162');
    expect(s(out.valuation)).toEqual({ qty: '90', value: '243', avgCost: '2.7' });
  });

  it('never leaves residual value when stock reaches zero', () => {
    let v = applyIn(emptyValuation(), 3, '1').valuation;
    v = applyIn(v, 3, '2').valuation; // avg 1.5
    v = applyIn(v, 1, '1.37').valuation; // value 10.37 / 7 = 1.481429
    const a = applyOutAverage(v, 4, false);
    const b = applyOutAverage(a.valuation, 3, false);
    expect(a.totalCost.plus(b.totalCost).toString()).toBe('10.37');
    expect(b.valuation.value.toString()).toBe('0');
  });

  it('rejects negative stock unless allowed, and restarts the average after it', () => {
    const v = applyIn(emptyValuation(), 5, 10).valuation;
    expect(() => applyOutAverage(v, 6, false)).toThrow(/Stock insuficiente/);
    const neg = applyOutAverage(v, 8, true);
    expect(neg.valuation.qty.toString()).toBe('-3');
    const back = applyIn(neg.valuation, 10, 12).valuation;
    expect(s(back)).toEqual({ qty: '7', value: '84', avgCost: '12' });
  });

  it('validates quantities and costs', () => {
    expect(() => applyIn(emptyValuation(), 0, 1)).toThrow(/positiva/);
    expect(() => applyIn(emptyValuation(), 1, -1)).toThrow(/negativo/);
  });
});

describe('FIFO cost', () => {
  it('consumes the oldest layers first', () => {
    const layers: Layer[] = [
      { id: 'a', qtyRemaining: dec(10), unitCost: dec(2) },
      { id: 'b', qtyRemaining: dec(10), unitCost: dec(3) },
    ];
    const v = { qty: dec(20), value: dec(50), avgCost: dec('2.5') };
    const out = applyOutFifo(v, layers, 15);
    expect(out.totalCost.toString()).toBe('35');
    expect(out.unitCost.toString()).toBe('2.333333');
    expect(out.consumed.map((c) => [c.layerId, c.qty.toString()])).toEqual([['a', '10'], ['b', '5']]);
    expect(s(out.valuation)).toEqual({ qty: '5', value: '15', avgCost: '3' });
  });

  it('never allows negative stock', () => {
    expect(() => applyOutFifo({ qty: dec(1), value: dec(1), avgCost: dec(1) }, [{ id: 'a', qtyRemaining: dec(1), unitCost: dec(1) }], 2)).toThrow(/insuficiente/);
  });
});
