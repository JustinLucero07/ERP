import { Decimal, dec, DomainError, type DecimalInput } from '@erp/kernel';

/**
 * Inventory valuation, pure and framework-free. Valuation is kept per product at company level.
 *   - average: weighted average cost; outgoing moves leave at the current average.
 *   - fifo: incoming moves create cost layers; outgoing moves consume the oldest layers first.
 * Quantities are in the product's base unit. Costs keep 6 decimals.
 */
export type CostingMethod = 'average' | 'fifo';

export interface Layer {
  id: string;
  qtyRemaining: Decimal;
  unitCost: Decimal;
}

export interface Valuation {
  qty: Decimal;
  value: Decimal;
  avgCost: Decimal;
}

export interface OutResult {
  valuation: Valuation;
  unitCost: Decimal;
  totalCost: Decimal;
  consumed: Array<{ layerId: string; qty: Decimal }>;
}

const P = 6;
const r = (v: Decimal) => v.toDecimalPlaces(P, Decimal.ROUND_HALF_UP);
export const emptyValuation = (): Valuation => ({ qty: dec(0), value: dec(0), avgCost: dec(0) });

export function applyIn(v: Valuation, qtyIn: DecimalInput, unitCostIn: DecimalInput): { valuation: Valuation; totalCost: Decimal } {
  const qty = dec(qtyIn);
  const unitCost = dec(unitCostIn);
  if (qty.lessThanOrEqualTo(0)) throw new DomainError('INVALID_QTY', 'La cantidad de entrada debe ser positiva', 'validation');
  if (unitCost.isNegative()) throw new DomainError('INVALID_COST', 'El costo no puede ser negativo', 'validation');
  const totalCost = r(qty.times(unitCost));
  const newQty = v.qty.plus(qty);
  // when stock was negative or zero the incoming cost becomes the new average (no blending with a negative value)
  const avgCost = v.qty.lessThanOrEqualTo(0) || newQty.isZero() ? unitCost : r(v.value.plus(totalCost).dividedBy(newQty));
  const value = v.qty.lessThanOrEqualTo(0) ? r(newQty.times(avgCost)) : r(v.value.plus(totalCost));
  return { valuation: { qty: newQty, value, avgCost: r(avgCost) }, totalCost };
}

export function applyOutAverage(v: Valuation, qtyOut: DecimalInput, allowNegative: boolean): OutResult {
  const qty = dec(qtyOut);
  if (qty.lessThanOrEqualTo(0)) throw new DomainError('INVALID_QTY', 'La cantidad de salida debe ser positiva', 'validation');
  const newQty = v.qty.minus(qty);
  if (newQty.isNegative() && !allowNegative) {
    throw new DomainError('INSUFFICIENT_STOCK', `Stock insuficiente: disponible ${v.qty.toString()}, requerido ${qty.toString()}`, 'business_rule', { available: v.qty.toString(), required: qty.toString() });
  }
  const unitCost = v.avgCost;
  // the last unit takes the remaining value so the valuation never drifts by rounding
  const totalCost = newQty.isZero() ? r(v.value) : r(qty.times(unitCost));
  const value = newQty.isZero() ? dec(0) : r(v.value.minus(totalCost));
  return { valuation: { qty: newQty, value, avgCost: v.avgCost }, unitCost, totalCost, consumed: [] };
}

export function applyOutFifo(v: Valuation, layers: Layer[], qtyOut: DecimalInput): OutResult {
  const qty = dec(qtyOut);
  if (qty.lessThanOrEqualTo(0)) throw new DomainError('INVALID_QTY', 'La cantidad de salida debe ser positiva', 'validation');
  if (qty.greaterThan(v.qty)) {
    throw new DomainError('INSUFFICIENT_STOCK', `Stock insuficiente: disponible ${v.qty.toString()}, requerido ${qty.toString()}`, 'business_rule', { available: v.qty.toString(), required: qty.toString() });
  }
  let pending = qty;
  let totalCost = dec(0);
  const consumed: OutResult['consumed'] = [];
  for (const layer of layers) {
    if (pending.isZero()) break;
    if (layer.qtyRemaining.lessThanOrEqualTo(0)) continue;
    const take = Decimal.min(pending, layer.qtyRemaining);
    consumed.push({ layerId: layer.id, qty: take });
    totalCost = totalCost.plus(take.times(layer.unitCost));
    pending = pending.minus(take);
  }
  if (pending.greaterThan(0)) throw new DomainError('FIFO_LAYERS_MISMATCH', 'Las capas de costo no cubren el stock', 'business_rule');
  totalCost = r(totalCost);
  const newQty = v.qty.minus(qty);
  const value = newQty.isZero() ? dec(0) : r(v.value.minus(totalCost));
  return {
    valuation: { qty: newQty, value, avgCost: newQty.isZero() ? v.avgCost : r(value.dividedBy(newQty)) },
    unitCost: r(totalCost.dividedBy(qty)), totalCost, consumed,
  };
}
