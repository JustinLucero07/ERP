import { describe, expect, it } from 'vitest';
import { buildForecast, weekStart } from './cash-forecast.service.js';

const TODAY = '2026-12-16'; // Wednesday
const items = [
  { date: '2026-12-16', amount: 100, label: 'cobro hoy', kind: 'receivable' as const, source: 'Cobros' },
  { date: '2026-11-20', amount: 50, label: 'cobro vencido', kind: 'receivable' as const, overdue: true, source: 'Cobros' },
  { date: '2026-12-01', amount: -30, label: 'pago vencido', kind: 'payable' as const, overdue: true, source: 'Pagos' },
  { date: '2026-12-31', amount: -400, label: 'nómina', kind: 'payroll' as const, source: 'Nómina' },
  { date: '2027-03-01', amount: -1, label: 'fuera de rango', kind: 'other' as const, source: 'Otros' },
];

describe('cash-flow forecast', () => {
  it('weeks start on Monday', () => { expect(weekStart(TODAY)).toBe('2026-12-14'); });

  it('places movements by week, owes overdue payables now, leaves overdue collections out unless asked', () => {
    const f = buildForecast({ today: TODAY, opening: 200, weeks: 4, items, delayDays: 0, includeOverdue: false });
    expect(f.weeks.map((w) => w.start)).toEqual(['2026-12-14', '2026-12-21', '2026-12-28', '2027-01-04']);
    expect(f.weeks[0]).toMatchObject({ inflows: 100, outflows: 30, net: 70, closing: 270 });
    expect(f.weeks[2]).toMatchObject({ outflows: 400, closing: -130 });
    expect(f.firstNegative).toBe('2026-12-28');
    expect(f.lowest).toEqual({ week: '2026-12-28', balance: -130 });
    expect(f.overdueReceivables).toBe(50);
    expect(f.overduePayables).toBe(30);
    const all = buildForecast({ today: TODAY, opening: 200, weeks: 4, items, delayDays: 0, includeOverdue: true });
    expect(all.weeks[0]!.inflows).toBe(150);
  });

  it('what-if: customers paying late move the collections, not the payments', () => {
    const late = buildForecast({ today: TODAY, opening: 200, weeks: 4, items, delayDays: 14, includeOverdue: false });
    expect(late.weeks[0]).toMatchObject({ inflows: 0, outflows: 30 });
    expect(late.weeks[2]).toMatchObject({ inflows: 100, outflows: 400 }); // 16 Dec + 14 = 30 Dec
  });
});
