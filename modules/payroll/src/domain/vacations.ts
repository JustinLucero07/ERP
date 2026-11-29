import { dec, type Decimal } from '@erp/kernel';

export interface VacationRules {
  /** days per completed year of service */
  baseDays: number;
  /** extra day per year of service beyond this many years… */
  extraAfterYears: number;
  /** …up to this many extra days */
  extraMax: number;
}

const parse = (d: string) => { const [y, m, dd] = d.split('-').map(Number); return { y: y!, m: m!, d: dd! }; };

/** Whole months between two dates (commercial: a month is complete on the same day number). */
export function monthsBetween(from: string, to: string): number {
  const a = parse(from); const b = parse(to);
  let months = (b.y - a.y) * 12 + (b.m - a.m);
  if (b.d < a.d) months--;
  return Math.max(0, months);
}

/** Days between two dates counted on a 360-day commercial calendar (30-day months), inclusive of `from`. */
export function days360(from: string, to: string): number {
  const a = parse(from); const b = parse(to);
  const d1 = Math.min(a.d, 30); const d2 = Math.min(b.d, 30);
  return Math.max(0, (b.y - a.y) * 360 + (b.m - a.m) * 30 + (d2 - d1));
}

/** Entitlement of a given service year (1-based): base days plus one per year beyond `extraAfterYears`, capped. */
export const daysForServiceYear = (year: number, r: VacationRules) => r.baseDays + Math.min(r.extraMax, Math.max(0, year - r.extraAfterYears));

/** Vacation days earned from hire date to `asOf`: completed years in full plus the current year proportionally (2 decimals). */
export function accruedVacationDays(hireDate: string, asOf: string, r: VacationRules): Decimal {
  if (asOf < hireDate) return dec(0);
  const days = days360(hireDate, asOf);
  const years = Math.floor(days / 360);
  let total = dec(0);
  for (let y = 1; y <= years; y++) total = total.plus(daysForServiceYear(y, r));
  const rest = days - years * 360;
  total = total.plus(dec(daysForServiceYear(years + 1, r)).times(rest).dividedBy(360));
  return total.toDecimalPlaces(2, 4);
}
