export type Frequency = 'daily' | 'weekly' | 'monthly';
export interface ScheduleRule { frequency: Frequency; time: string; weekday?: number | null; monthDay?: number | null }

/** Local date + HH:MM in a time zone → UTC instant (no libraries). */
export function zonedToUtc(date: string, time: string, timeZone: string): Date {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  const guess = Date.UTC(y!, m! - 1, d!, hh!, mm!);
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    .formatToParts(new Date(guess)).filter((p) => p.type !== 'literal').map((p) => [p.type, Number(p.value)]));
  return new Date(guess - (Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!) - guess));
}
const localDate = (d: Date, tz: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(d);
const addDays = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

/** First run strictly after `after`: daily at `time`, weekly on an ISO weekday, or monthly on a day 1–28 (all in the company's zone). */
export function nextRun(rule: ScheduleRule, after: Date, tz: string): Date {
  let day = localDate(after, tz);
  for (let i = 0; i < 400; i++, day = addDays(day, 1)) {
    const at = zonedToUtc(day, rule.time, tz);
    if (at <= after) continue;
    const wd = ((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;
    if (rule.frequency === 'weekly' && wd !== (rule.weekday ?? 1)) continue;
    if (rule.frequency === 'monthly' && Number(day.slice(8, 10)) !== (rule.monthDay ?? 1)) continue;
    return at;
  }
  throw new Error('No se pudo calcular la próxima ejecución');
}
