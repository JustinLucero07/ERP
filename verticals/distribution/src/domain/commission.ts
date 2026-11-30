import { dec, Decimal } from '@erp/kernel';

export interface PlanRule { categoryId?: string | null; productId?: string | null; rate: string }
export interface Plan { basis: 'invoiced' | 'collected'; defaultRate: string; rules: PlanRule[] }
export interface InvoiceForCommission {
  id: string; number: string | null; sellerId: string; status: string; subtotal: string; total: string; creditedAmount: string; paidAmount: string;
  lines: Array<{ productId: string | null; subtotal: string }>;
}
export interface CommissionDetail { invoiceId: string; number: string | null; base: string; commission: string }

/** Rate of a product: product rule, then category rule, then the plan's default rate. */
export function rateFor(plan: Plan, productId: string | null, categoryId: string | null): Decimal {
  const byProduct = productId ? plan.rules.find((r) => r.productId === productId) : undefined;
  const byCategory = categoryId ? plan.rules.find((r) => !r.productId && r.categoryId === categoryId) : undefined;
  return dec((byProduct ?? byCategory)?.rate ?? plan.defaultRate);
}

/**
 * Commission of one seller's invoices. The base is the line subtotal (taxes excluded) reduced by credit notes; with the
 * "collected" basis it is further scaled by the share of the invoice actually paid. Voided invoices earn nothing.
 */
export function commissionFor(plan: Plan, invoices: InvoiceForCommission[], categoryOf: (productId: string | null) => string | null) {
  let base = dec(0);
  let commission = dec(0);
  const detail: CommissionDetail[] = [];
  for (const inv of invoices) {
    if (inv.status !== 'posted' || dec(inv.total).lte(0)) continue;
    const total = dec(inv.total);
    let factor = dec(1).minus(dec(inv.creditedAmount).dividedBy(total));
    if (plan.basis === 'collected') factor = factor.times(Decimal.min(dec(1), dec(inv.paidAmount).dividedBy(total.minus(inv.creditedAmount).gt(0) ? total.minus(inv.creditedAmount) : total)));
    if (factor.lte(0)) continue;
    let invBase = dec(0);
    let invCommission = dec(0);
    for (const l of inv.lines) {
      const lb = dec(l.subtotal).times(factor);
      invBase = invBase.plus(lb);
      invCommission = invCommission.plus(lb.times(rateFor(plan, l.productId, categoryOf(l.productId))).dividedBy(100));
    }
    base = base.plus(invBase);
    commission = commission.plus(invCommission);
    detail.push({ invoiceId: inv.id, number: inv.number, base: invBase.toFixed(2), commission: invCommission.toFixed(2) });
  }
  return { base: base.toFixed(2), commission: commission.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2), detail };
}

export type PayMethod = 'cash' | 'card' | 'transfer' | 'other';
/**
 * POS payments for a sale: non-cash payments may not exceed the total (no change is given on cards), and the sum must cover it.
 * Returns the change (always from cash) and the net amount per method.
 */
export function settle(total: string, payments: Array<{ method: PayMethod; amount: string }>) {
  const t = dec(total);
  const sum = (m?: PayMethod) => payments.filter((p) => !m || p.method === m).reduce((a, p) => a.plus(p.amount), dec(0));
  const nonCash = sum().minus(sum('cash'));
  if (payments.some((p) => dec(p.amount).lte(0))) return { error: 'Los montos de pago deben ser mayores que cero' } as const;
  if (nonCash.gt(t)) return { error: 'Los pagos con tarjeta o transferencia superan el total' } as const;
  if (sum().lt(t)) return { error: `Faltan ${t.minus(sum()).toFixed(2)} por pagar` } as const;
  const change = sum().minus(t);
  const byMethod: Partial<Record<PayMethod, string>> = {};
  for (const m of ['cash', 'card', 'transfer', 'other'] as const) {
    const v = m === 'cash' ? sum('cash').minus(change) : sum(m);
    if (v.gt(0)) byMethod[m] = v.toFixed(2);
  }
  return { change: change.toFixed(2), byMethod } as const;
}

/** Cash count at closing: opening float + net cash sales − expected = difference (positive = surplus). */
export function cashUp(opening: string, cashSales: string[], counted: string) {
  const expected = cashSales.reduce((a, v) => a.plus(v), dec(opening));
  return { expected: expected.toFixed(2), difference: dec(counted).minus(expected).toFixed(2) };
}

/** ISO weekday (1 = Monday) of a calendar date and whether a route is visited that day. */
export const isoWeekday = (date: string) => { const w = new Date(`${date}T12:00:00Z`).getUTCDay(); return w === 0 ? 7 : w; };
export const visitsOn = (weekdays: number[], date: string) => weekdays.includes(isoWeekday(date));
