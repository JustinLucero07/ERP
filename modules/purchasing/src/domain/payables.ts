import { Decimal, dec, type DecimalInput, DomainError } from '@erp/kernel';

export const AGING_BUCKETS = ['current', 'd1_30', 'd31_60', 'd61_90', 'd90_plus'] as const;
export type AgingBucket = (typeof AGING_BUCKETS)[number];

const days = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** Bucket of an open balance by days past due as of `asOf`. Not yet due = current. */
export function agingBucket(dueDate: string, asOf: string): AgingBucket {
  const overdue = days(dueDate, asOf);
  if (overdue <= 0) return 'current';
  if (overdue <= 30) return 'd1_30';
  if (overdue <= 60) return 'd31_60';
  if (overdue <= 90) return 'd61_90';
  return 'd90_plus';
}

export function paymentStatus(total: DecimalInput, paid: DecimalInput): 'open' | 'partial' | 'paid' {
  const p = dec(paid);
  if (p.isZero()) return 'open';
  return p.greaterThanOrEqualTo(total) ? 'paid' : 'partial';
}

export interface AllocationCheck {
  invoiceId: string;
  amount: DecimalInput;
  balance: DecimalInput;
  supplierId: string;
}

/** Validates payment allocations: positive, within each invoice balance, same supplier, not above the available amount. */
export function validateAllocations(supplierId: string, available: DecimalInput, allocations: AllocationCheck[]): Decimal {
  let sum = dec(0);
  const seen = new Set<string>();
  for (const a of allocations) {
    if (seen.has(a.invoiceId)) throw new DomainError('DUPLICATE_ALLOCATION', 'Una factura aparece dos veces en el pago', 'validation');
    seen.add(a.invoiceId);
    const amt = dec(a.amount);
    if (amt.lessThanOrEqualTo(0)) throw new DomainError('INVALID_AMOUNT', 'Los montos asignados deben ser positivos', 'validation');
    if (a.supplierId !== supplierId) throw new DomainError('WRONG_SUPPLIER', 'La factura es de otro proveedor', 'validation', { invoiceId: a.invoiceId });
    if (amt.greaterThan(a.balance)) throw new DomainError('OVERPAYMENT', `El monto asignado supera el saldo de la factura (${dec(a.balance).toFixed(2)})`, 'business_rule', { invoiceId: a.invoiceId });
    sum = sum.plus(amt);
  }
  if (sum.greaterThan(available)) throw new DomainError('ALLOCATION_EXCEEDS_PAYMENT', 'Lo asignado supera el monto disponible del pago', 'business_rule');
  return sum;
}

export interface MatchLine {
  description: string;
  invoicedQty: DecimalInput;
  unitPrice: DecimalInput; // net, base currency, per receipt unit
  receivedQty: DecimalInput;
  alreadyInvoicedQty: DecimalInput;
  receiptUnitCost: DecimalInput;
}

/**
 * 3-way match (order ↔ receipt ↔ invoice). Invoicing more than was received is an error;
 * a price different from the received cost beyond the tolerance is a warning.
 */
export function threeWayMatch(lines: MatchLine[], priceTolerancePct: DecimalInput = 0): string[] {
  const warnings: string[] = [];
  for (const l of lines) {
    const pending = dec(l.receivedQty).minus(l.alreadyInvoicedQty);
    if (dec(l.invoicedQty).greaterThan(pending)) {
      throw new DomainError('OVER_INVOICED', `${l.description}: se factura ${dec(l.invoicedQty).toString()} pero solo quedan ${pending.toString()} recibidos sin facturar`, 'business_rule');
    }
    const cost = dec(l.receiptUnitCost);
    if (cost.greaterThan(0)) {
      const diffPct = dec(l.unitPrice).minus(cost).abs().dividedBy(cost).times(100);
      if (diffPct.greaterThan(priceTolerancePct)) {
        warnings.push(`${l.description}: precio facturado ${dec(l.unitPrice).toFixed(4)} distinto del costo recibido ${cost.toFixed(4)}`);
      }
    }
  }
  return warnings;
}
