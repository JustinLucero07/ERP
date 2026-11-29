export type FrequencyUnit = 'day' | 'week' | 'month';
export interface Frequency { unit: FrequencyUnit; every: number }

const toDate = (iso: string) => new Date(`${iso}T00:00:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Adds `n` units to a date; months keep the day of the month when possible (31 → last day of shorter months). */
export function addUnits(date: string, f: Frequency, n = 1): string {
  const d = toDate(date);
  if (f.unit === 'day') d.setUTCDate(d.getUTCDate() + f.every * n);
  else if (f.unit === 'week') d.setUTCDate(d.getUTCDate() + 7 * f.every * n);
  else {
    const day = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + f.every * n);
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(day, last));
  }
  return iso(d);
}

/** Visit dates from `start` every frequency, within [from, until] (and before `end` when the contract ends). */
export function occurrences(start: string, f: Frequency, from: string, until: string, end?: string | null): string[] {
  if (f.every < 1) throw new Error('La frecuencia debe ser al menos 1');
  const out: string[] = [];
  for (let i = 0, d = start; d <= until && (!end || d <= end) && i < 1000; i++, d = addUnits(start, f, i)) {
    if (d >= from) out.push(d);
  }
  return out;
}

export interface Slot { id: string; technicianId: string; start: string; end: string }
/** Two time slots overlap when one starts before the other ends (touching edges do not overlap). */
export const overlaps = (a: { start: string; end: string }, b: { start: string; end: string }) => a.start < b.end && b.start < a.end;

/** Conflicts of a proposed slot against the existing ones of the same technicians. */
export function conflicts(proposed: { start: string; end: string; technicianIds: string[]; excludeId?: string }, existing: Slot[]): Slot[] {
  return existing.filter((s) => s.id !== proposed.excludeId && proposed.technicianIds.includes(s.technicianId) && overlaps(proposed, s));
}

/** Billing periods due up to `date`: [start, end] slices of `every` months starting at `nextBilling`. */
export function billingPeriodsDue(nextBilling: string, everyMonths: number, date: string, contractEnd?: string | null) {
  const out: Array<{ start: string; end: string }> = [];
  let start = nextBilling;
  while (start <= date && (!contractEnd || start <= contractEnd) && out.length < 120) {
    const next = addUnits(start, { unit: 'month', every: everyMonths });
    const endDate = toDate(next); endDate.setUTCDate(endDate.getUTCDate() - 1);
    out.push({ start, end: iso(endDate) });
    start = next;
  }
  return { periods: out, nextBilling: start };
}
