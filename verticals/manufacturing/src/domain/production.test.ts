import { describe, expect, it } from 'vitest';
import { evaluateQuality, explode, lotCost } from './production.js';

const bom = { baseQty: '100', expectedYieldPct: '98', laborCost: '40', overheadPct: '10', overheadPerUnit: '0.05' };

describe('manufacturing', () => {
  it('explodes a formula by quantity and by percentage, adding scrap', () => {
    const req = explode(bom, [
      { componentId: 'sls', mode: 'pct', qty: '12', scrapPct: '0' },        // 12 % of the output
      { componentId: 'acid', mode: 'qty', qty: '0.8', scrapPct: '5' },      // 0.8 per 100 units + 5 % scrap
      { componentId: 'bottle', mode: 'qty', qty: '100', scrapPct: '2' },    // one bottle per unit + 2 %
    ], '250');
    expect(req.map((r) => [r.componentId, r.theoretical.toString(), r.qty.toString()])).toEqual([
      ['sls', '30', '30'], ['acid', '2', '2.1'], ['bottle', '250', '255'],
    ]);
    expect(() => explode(bom, [], '0')).toThrow(/mayor que cero/);
  });

  it('computes the real cost of a lot with labor, overhead and yield', () => {
    const c = lotCost(bom, { plannedQty: '250', actualQty: '240', materials: '412.3456' });
    // labor 40 × 2.5 = 100 ; overhead 10 % × 412.35 + 0.05 × 240 = 41.23 + 12 = 53.23
    expect([c.materials.toFixed(2), c.labor.toFixed(2), c.overhead.toFixed(2), c.total.toFixed(2)]).toEqual(['412.35', '100.00', '53.23', '565.58']);
    expect(c.unitCost.toString()).toBe('2.356583');
    expect(c.yieldPct.toString()).toBe('96');
    expect(c.belowExpectedYield).toBe(true);
  });

  it('evaluates quality specs with open bounds and required parameters', () => {
    const specs = [
      { id: 'ph', parameter: 'pH', min: '6.5', max: '7.5', required: true },
      { id: 'den', parameter: 'Densidad', min: '1.01', max: null, required: true },
      { id: 'col', parameter: 'Color', min: null, max: null, required: false },
    ];
    expect(evaluateQuality(specs, [{ specId: 'ph', value: '7.0' }, { specId: 'den', value: '1.05' }]).passed).toBe(true);
    const bad = evaluateQuality(specs, [{ specId: 'ph', value: '7.8' }]);
    expect(bad.passed).toBe(false);
    expect(bad.checks.map((c) => [c.specId, c.passed, c.missing])).toEqual([['ph', false, false], ['den', false, true], ['col', true, false]]);
  });
});
