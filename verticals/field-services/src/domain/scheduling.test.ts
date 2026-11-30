import { describe, expect, it } from 'vitest';
import { addUnits, billingPeriodsDue, conflicts, occurrences, overlaps } from './scheduling.js';
import { zonedToUtc } from './time.js';

describe('field services scheduling', () => {
  it('generates visits by day, week and month (end of month safe)', () => {
    expect(occurrences('2026-03-02', { unit: 'week', every: 2 }, '2026-03-01', '2026-04-15')).toEqual(['2026-03-02', '2026-03-16', '2026-03-30', '2026-04-13']);
    expect(occurrences('2026-01-31', { unit: 'month', every: 1 }, '2026-01-01', '2026-05-31')).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31']);
    expect(occurrences('2026-03-01', { unit: 'day', every: 10 }, '2026-03-15', '2026-04-01', '2026-03-25')).toEqual(['2026-03-21']);
    expect(addUnits('2024-02-29', { unit: 'month', every: 12 })).toBe('2025-02-28');
  });

  it('detects schedule conflicts per technician (touching slots do not clash)', () => {
    const existing = [
      { id: 'a', technicianId: 't1', start: '2026-03-02T08:00', end: '2026-03-02T10:00' },
      { id: 'b', technicianId: 't2', start: '2026-03-02T09:00', end: '2026-03-02T11:00' },
    ];
    expect(overlaps({ start: '2026-03-02T10:00', end: '2026-03-02T11:00' }, existing[0]!)).toBe(false);
    expect(conflicts({ start: '2026-03-02T09:30', end: '2026-03-02T10:30', technicianIds: ['t1'] }, existing).map((s) => s.id)).toEqual(['a']);
    expect(conflicts({ start: '2026-03-02T09:30', end: '2026-03-02T10:30', technicianIds: ['t3'] }, existing)).toEqual([]);
    expect(conflicts({ start: '2026-03-02T08:30', end: '2026-03-02T09:30', technicianIds: ['t1'], excludeId: 'a' }, existing)).toEqual([]);
  });

  it('lists the billing periods due and the next billing date', () => {
    expect(billingPeriodsDue('2026-01-01', 1, '2026-03-15')).toEqual({
      periods: [{ start: '2026-01-01', end: '2026-01-31' }, { start: '2026-02-01', end: '2026-02-28' }, { start: '2026-03-01', end: '2026-03-31' }], nextBilling: '2026-04-01',
    });
    expect(billingPeriodsDue('2026-01-15', 3, '2026-01-14').periods).toEqual([]);
    expect(billingPeriodsDue('2026-01-01', 1, '2026-12-31', '2026-02-15').periods).toHaveLength(2);
  });

  it('converts local visit times to UTC', () => {
    expect(zonedToUtc('2026-03-02', '08:30', 'America/Guayaquil')).toBe('2026-03-02T13:30:00.000Z');
    expect(zonedToUtc('2026-07-01', '08:00', 'Europe/Madrid')).toBe('2026-07-01T06:00:00.000Z');
  });
});
