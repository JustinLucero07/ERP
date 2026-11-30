import { addMinutes, zonedToUtc } from './time.js';

export interface Interval { start: string; end: string }
export interface WorkBlock { weekday: number; startTime: string; endTime: string }

export const overlaps = (a: Interval, b: Interval) => Date.parse(a.start) < Date.parse(b.end) && Date.parse(b.start) < Date.parse(a.end);
/** ISO weekday (1 = Monday) of a calendar date. */
export const isoWeekday = (date: string) => { const w = new Date(`${date}T12:00:00Z`).getUTCDay(); return w === 0 ? 7 : w; };

/** Is [start, end) inside one of the practitioner's working blocks of that local day? */
export function withinSchedule(blocks: WorkBlock[], date: string, iv: Interval, tz: string): boolean {
  return blocks.filter((b) => b.weekday === isoWeekday(date)).some((b) => Date.parse(zonedToUtc(date, b.startTime, tz)) <= Date.parse(iv.start)
    && Date.parse(iv.end) <= Date.parse(zonedToUtc(date, b.endTime, tz)));
}

/** Free start times of a day for an appointment of `minutes`, stepping `step` minutes inside the working blocks. */
export function freeSlots(blocks: WorkBlock[], date: string, minutes: number, busy: Interval[], tz: string, step = 15): Interval[] {
  const out: Interval[] = [];
  for (const b of blocks.filter((x) => x.weekday === isoWeekday(date)).sort((x, y) => x.startTime.localeCompare(y.startTime))) {
    const blockEnd = Date.parse(zonedToUtc(date, b.endTime, tz));
    for (let start = zonedToUtc(date, b.startTime, tz); Date.parse(addMinutes(start, minutes)) <= blockEnd; start = addMinutes(start, step)) {
      const slot = { start, end: addMinutes(start, minutes) };
      if (!busy.some((x) => overlaps(slot, x))) out.push(slot);
    }
  }
  return out;
}

/** Age in whole years at a date. */
export function ageAt(birthDate: string, date: string): number {
  const [by, bm, bd] = birthDate.split('-').map(Number);
  const [y, m, d] = date.split('-').map(Number);
  return y! - by! - (m! < bm! || (m === bm && d! < bd!) ? 1 : 0);
}
