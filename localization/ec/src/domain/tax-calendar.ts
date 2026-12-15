/**
 * Due dates of the SRI obligations. The day comes from the 9th digit of the RUC (table in the parameters); when it
 * falls on a weekend or a national holiday it moves to the next business day.
 */
export type DueTable = Record<string, number>;

const iso = (d: Date) => d.toISOString().slice(0, 10);

export function isHoliday(date: string, holidays: string[]): boolean {
  return holidays.includes(date) || holidays.includes(date.slice(5));
}

/** Due date in the given month (year, 1–12) for a RUC. */
export function dueDate(year: number, month: number, ruc: string, table: DueTable, holidays: string[]): string {
  const digit = ruc.charAt(8);
  const day = table[digit] ?? 28;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const d = new Date(Date.UTC(year, month - 1, Math.min(day, last)));
  for (let i = 0; i < 10; i++) {
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6 && !isHoliday(iso(d), holidays)) break;
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return iso(d);
}

/** Month (year, 1–12) shifted by n months. */
export function shiftMonth(year: number, month: number, n: number): { year: number; month: number } {
  const t = year * 12 + (month - 1) + n;
  return { year: Math.floor(t / 12), month: (t % 12) + 1 };
}

export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** Traffic light: filed → ok; overdue → danger; within 5 days → warn; later → ok. */
export function lightFor(daysLeft: number, filed: boolean): 'ok' | 'warn' | 'danger' {
  if (filed) return 'ok';
  if (daysLeft < 0) return 'danger';
  return daysLeft <= 5 ? 'warn' : 'ok';
}

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
export const monthName = (year: number, month: number) => `${MONTHS[month - 1]} ${year}`;
