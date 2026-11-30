import { dec, Decimal, type DecimalInput } from '@erp/kernel';

const D = (v: DecimalInput) => dec(v);
const round2 = (v: Decimal) => v.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

/** Adds months keeping the day, clamped to the month's last day (31 Jan + 1 month = 28/29 Feb). */
export function addMonths(date: string, months: number, anchorDay?: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const total = (y! * 12 + (m! - 1)) + months;
  const ny = Math.floor(total / 12), nm = total % 12;
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return `${ny}-${String(nm + 1).padStart(2, '0')}-${String(Math.min(anchorDay ?? d!, last)).padStart(2, '0')}`;
}
export function addDays(date: string, days: number): string {
  const x = new Date(`${date}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + days);
  return x.toISOString().slice(0, 10);
}
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

export interface Installment { seq: number; dueDate: string; periodStart: string | null; periodEnd: string | null; amount: string; principal: string; interest: string }

/**
 * Rent schedule: one installment per month from the start date, due on the first day of each period (rent is paid in advance).
 * The rent grows `increasePct` every `increaseEveryMonths`; a last partial period is prorated by days.
 */
export function leaseSchedule(l: { startDate: string; endDate: string; rent: string; increasePct?: string | null; increaseEveryMonths?: number | null }): Installment[] {
  const out: Installment[] = [];
  const startDay = Number(l.startDate.slice(8, 10));
  const every = l.increaseEveryMonths ?? 12;
  for (let i = 0; ; i++) {
    const start = addMonths(l.startDate, i, startDay);
    if (start > l.endDate) break;
    const fullEnd = addDays(addMonths(l.startDate, i + 1, startDay), -1);
    const end = fullEnd > l.endDate ? l.endDate : fullEnd;
    let rent = D(l.rent).times(D(1).plus(D(l.increasePct || 0).dividedBy(100)).pow(Math.floor(i / every)));
    if (end < fullEnd) rent = rent.times(daysBetween(start, end) + 1).dividedBy(daysBetween(start, fullEnd) + 1);
    const amount = round2(rent).toFixed(2);
    out.push({ seq: i + 1, dueDate: start, periodStart: start, periodEnd: end, amount, principal: amount, interest: '0.00' });
  }
  return out;
}

/**
 * Sale on installments: down payment (seq 0) on the contract date, then `n` fixed installments every `everyMonths`
 * (French amortization with the annual rate; a zero rate gives equal installments). The last one absorbs rounding.
 */
export function saleSchedule(s: { contractDate: string; price: string; downPayment: string; installments: number; annualRatePct: string; firstDueDate: string; everyMonths?: number }): Installment[] {
  const out: Installment[] = [];
  const down = D(s.downPayment || 0);
  if (down.gt(0)) out.push({ seq: 0, dueDate: s.contractDate, periodStart: null, periodEnd: null, amount: down.toFixed(2), principal: down.toFixed(2), interest: '0.00' });
  const financed = D(s.price).minus(down);
  if (financed.lte(0) || s.installments < 1) return out;
  const every = s.everyMonths ?? 1;
  const r = D(s.annualRatePct || 0).dividedBy(100).times(every).dividedBy(12);
  const n = s.installments;
  const payment = r.isZero() ? financed.dividedBy(n) : financed.times(r).dividedBy(D(1).minus(D(1).plus(r).pow(-n)));
  const fixed = round2(payment);
  let balance = financed;
  const day = Number(s.firstDueDate.slice(8, 10));
  for (let k = 1; k <= n; k++) {
    const interest = round2(balance.times(r));
    let principal = fixed.minus(interest);
    if (k === n) principal = balance;              // last installment closes the balance exactly
    balance = balance.minus(principal);
    out.push({ seq: k, dueDate: addMonths(s.firstDueDate, (k - 1) * every, day), periodStart: null, periodEnd: null, amount: principal.plus(interest).toFixed(2),
      principal: principal.toFixed(2), interest: interest.toFixed(2) });
  }
  return out;
}

/** Late fee of an overdue installment: once, a percentage of the unpaid balance after the grace days. */
export function lateFee(balance: string, dueDate: string, asOf: string, rule: { pct?: string | null; graceDays?: number | null }): string | null {
  if (!rule.pct || D(rule.pct).lte(0) || D(balance).lte(0)) return null;
  if (daysBetween(dueDate, asOf) <= (rule.graceDays ?? 0)) return null;
  const fee = round2(D(balance).times(rule.pct).dividedBy(100));
  return fee.gt(0) ? fee.toFixed(2) : null;
}

export const agingBucket = (days: number) => (days <= 0 ? 'current' : days <= 30 ? 'd1_30' : days <= 60 ? 'd31_60' : days <= 90 ? 'd61_90' : 'd90_plus');
