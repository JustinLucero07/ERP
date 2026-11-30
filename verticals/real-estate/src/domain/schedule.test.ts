import { describe, expect, it } from 'vitest';
import { addMonths, lateFee, leaseSchedule, saleSchedule } from './schedule.js';

describe('real estate schedules', () => {
  it('adds months clamping the day', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2026-11-15', 3)).toBe('2027-02-15');
  });

  it('builds a lease schedule with the yearly increase and a prorated last period', () => {
    const s = leaseSchedule({ startDate: '2026-01-15', endDate: '2027-02-28', rent: '800', increasePct: '5' });
    expect(s).toHaveLength(14);
    expect(s[0]).toMatchObject({ seq: 1, dueDate: '2026-01-15', periodStart: '2026-01-15', periodEnd: '2026-02-14', amount: '800.00' });
    expect(s[11]!.amount).toBe('800.00');            // month 12 still at the original rent
    expect(s[12]).toMatchObject({ dueDate: '2027-01-15', amount: '840.00' }); // second year: +5 %
    // 2027-02-15 → 2027-02-28 is 14 of 28 days
    expect(s[13]).toMatchObject({ periodStart: '2027-02-15', periodEnd: '2027-02-28', amount: '420.00' });
  });

  it('amortizes a sale with the French method; the last installment closes the balance', () => {
    const s = saleSchedule({ contractDate: '2026-12-01', price: '60000', downPayment: '12000', installments: 12, annualRatePct: '10', firstDueDate: '2027-01-05' });
    expect(s[0]).toMatchObject({ seq: 0, dueDate: '2026-12-01', amount: '12000.00' });
    expect(s[1]).toMatchObject({ seq: 1, dueDate: '2027-01-05', amount: '4219.96', interest: '400.00', principal: '3819.96' });
    const principal = s.slice(1).reduce((a, x) => a + Number(x.principal), 0);
    expect(Math.round(principal * 100) / 100).toBe(48000);
    expect(s.at(-1)!.dueDate).toBe('2027-12-05');
  });

  it('splits a zero-rate sale into equal installments', () => {
    const s = saleSchedule({ contractDate: '2026-12-01', price: '1000', downPayment: '0', installments: 3, annualRatePct: '0', firstDueDate: '2027-01-01' });
    expect(s.map((x) => x.amount)).toEqual(['333.33', '333.33', '333.34']);
  });

  it('charges a late fee once past the grace days', () => {
    expect(lateFee('800', '2026-11-01', '2026-11-05', { pct: '2', graceDays: 5 })).toBeNull();
    expect(lateFee('800', '2026-11-01', '2026-11-10', { pct: '2', graceDays: 5 })).toBe('16.00');
    expect(lateFee('0', '2026-11-01', '2026-12-10', { pct: '2', graceDays: 5 })).toBeNull();
  });
});
