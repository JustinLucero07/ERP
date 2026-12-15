import { describe, expect, it } from 'vitest';
import { daysBetween, dueDate, lightFor, shiftMonth } from './tax-calendar.js';

const TABLE = { 1: 10, 2: 12, 3: 14, 4: 16, 5: 18, 6: 20, 7: 22, 8: 24, 9: 26, 0: 28 };
const HOLIDAYS = ['01-01', '05-01', '12-25', '2026-02-16', '2026-02-17'];

describe('SRI due dates', () => {
  it('day by the 9th digit of the RUC', () => {
    expect(dueDate(2026, 12, '1790011674001', TABLE, HOLIDAYS)).toBe('2026-12-22'); // 9th digit 7 → day 22 (Tuesday)
  });
  it('a weekend moves it to Monday', () => {
    expect(dueDate(2026, 11, '0992765437001', TABLE, HOLIDAYS)).toBe('2026-11-16'); // digit 3 → Saturday 14 → Monday 16
  });
  it('holidays too, even several in a row (Carnaval)', () => {
    expect(dueDate(2026, 2, '1790011640001', TABLE, HOLIDAYS)).toBe('2026-02-18'); // digit 4 → 16 and 17 Carnaval → 18
  });
  it('day 28 on a Saturday passes into the next month', () => {
    expect(dueDate(2026, 2, '1790011600001', TABLE, HOLIDAYS)).toBe('2026-03-02');
  });
  it('month arithmetic, days left and the traffic light', () => {
    expect(shiftMonth(2026, 1, -2)).toEqual({ year: 2025, month: 11 });
    expect(shiftMonth(2026, 12, 1)).toEqual({ year: 2027, month: 1 });
    expect(daysBetween('2026-12-15', '2026-12-22')).toBe(7);
    expect([lightFor(7, false), lightFor(3, false), lightFor(-1, false), lightFor(-1, true)]).toEqual(['ok', 'warn', 'danger', 'ok']);
  });
});
