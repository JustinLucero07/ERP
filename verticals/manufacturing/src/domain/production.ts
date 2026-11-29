import { dec, type Decimal } from '@erp/kernel';

export interface BomHeader { baseQty: string; expectedYieldPct: string; laborCost: string; overheadPct: string; overheadPerUnit: string }
export interface BomLine { componentId: string; mode: 'qty' | 'pct'; qty: string; scrapPct: string }

/**
 * Component requirements to produce `plannedQty` (in the BOM unit). `qty` lines scale with plannedQty / baseQty; `pct` lines are a
 * percentage of the planned output. Each line adds its own scrap. Results keep 6 decimals (inventory precision).
 */
export function explode(bom: BomHeader, lines: BomLine[], plannedQty: string): Array<{ componentId: string; qty: Decimal; theoretical: Decimal }> {
  const planned = dec(plannedQty);
  if (planned.lte(0)) throw new Error('La cantidad a producir debe ser mayor que cero');
  const factor = planned.dividedBy(bom.baseQty);
  return lines.map((l) => {
    const theoretical = l.mode === 'pct' ? planned.times(l.qty).dividedBy(100) : dec(l.qty).times(factor);
    return { componentId: l.componentId, theoretical: theoretical.toDecimalPlaces(6), qty: theoretical.times(dec(1).plus(dec(l.scrapPct).dividedBy(100))).toDecimalPlaces(6) };
  });
}

/** Real cost of a production lot: actual materials + labor (per batch, scaled) + overhead (% of materials and/or per unit). */
export function lotCost(bom: BomHeader, input: { plannedQty: string; actualQty: string; materials: string }) {
  const actual = dec(input.actualQty);
  if (actual.lte(0)) throw new Error('La cantidad producida debe ser mayor que cero');
  const materials = dec(input.materials);
  const labor = dec(bom.laborCost).times(input.plannedQty).dividedBy(bom.baseQty).toDecimalPlaces(2);
  const overhead = materials.times(bom.overheadPct).dividedBy(100).plus(dec(bom.overheadPerUnit).times(actual)).toDecimalPlaces(2);
  const total = materials.toDecimalPlaces(2).plus(labor).plus(overhead);
  return {
    materials: materials.toDecimalPlaces(2), labor, overhead, total, unitCost: total.dividedBy(actual).toDecimalPlaces(6),
    yieldPct: actual.dividedBy(input.plannedQty).times(100).toDecimalPlaces(2),
    /** output below the expected yield of the formula */
    belowExpectedYield: actual.dividedBy(input.plannedQty).times(100).lt(bom.expectedYieldPct),
  };
}

export interface QualitySpec { id: string; parameter: string; min: string | null; max: string | null; required: boolean }
/** A result passes when it lies within [min, max] (open bounds allowed); the lot passes when every required spec has a passing value. */
export function evaluateQuality(specs: QualitySpec[], results: Array<{ specId: string; value: string }>) {
  const checks = specs.map((s) => {
    const r = results.find((x) => x.specId === s.id);
    if (!r) return { specId: s.id, parameter: s.parameter, value: null, passed: !s.required, missing: s.required };
    const v = dec(r.value);
    const passed = (s.min === null || v.gte(s.min)) && (s.max === null || v.lte(s.max));
    return { specId: s.id, parameter: s.parameter, value: r.value, passed, missing: false };
  });
  return { checks, passed: checks.every((c) => c.passed) };
}
