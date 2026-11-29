import { dec, type DecimalInput, DomainError } from '@erp/kernel';

export interface PriceItem { uomId: string; minQty: DecimalInput; price: DecimalInput }

/** Best list price for a quantity: the item of the same unit with the highest minimum quantity not above `qty`. */
export function pickPrice(items: PriceItem[], uomId: string, qty: DecimalInput): string | null {
  const q = dec(qty);
  const candidates = items.filter((i) => i.uomId === uomId && dec(i.minQty).lessThanOrEqualTo(q)).sort((a, b) => dec(b.minQty).comparedTo(dec(a.minQty)));
  return candidates[0] ? dec(candidates[0].price).toString() : null;
}

/**
 * Credit control for sales on credit: open balance (+ the new document) must stay within the customer's limit.
 * `null` limit = no limit. Cash sales are not checked.
 */
export function assertCreditAvailable(limit: DecimalInput | null, openBalance: DecimalInput, newAmount: DecimalInput, onCredit: boolean): void {
  if (!onCredit || limit === null) return;
  const after = dec(openBalance).plus(newAmount);
  if (after.greaterThan(limit)) {
    throw new DomainError('CREDIT_LIMIT_EXCEEDED',
      `El cliente supera su cupo de crédito: cupo ${dec(limit).toFixed(2)}, saldo ${dec(openBalance).toFixed(2)}, esta venta ${dec(newAmount).toFixed(2)}`,
      'business_rule', { limit: dec(limit).toFixed(2), openBalance: dec(openBalance).toFixed(2), amount: dec(newAmount).toFixed(2) });
  }
}
