import { describe, expect, it } from 'vitest';
import { autoMatch } from './matching.js';

describe('bank statement auto-matching', () => {
  const book = [
    { id: 'm1', date: '2026-03-02', amount: '-150.00', checkNumber: '000123' },
    { id: 'm2', date: '2026-03-03', amount: '-150.00', checkNumber: '000124' },
    { id: 'm3', date: '2026-03-05', amount: '1200.5', reference: 'TRX-778' },
    { id: 'm4', date: '2026-02-01', amount: '75.00' },
  ];

  it('matches by amount and prefers the reference / check number over the closest date', () => {
    const pairs = autoMatch([
      { id: 'l1', date: '2026-03-03', amount: '-150', description: 'CHEQUE 000124 PAGADO' },
      { id: 'l2', date: '2026-03-06', amount: '1200.50', reference: 'trx-778' },
      { id: 'l3', date: '2026-03-04', amount: '-150.00', description: 'CHEQUE 123' },
    ], book);
    expect(pairs).toEqual(expect.arrayContaining([{ lineId: 'l1', movementId: 'm2' }, { lineId: 'l2', movementId: 'm3' }, { lineId: 'l3', movementId: 'm1' }]));
    expect(pairs).toHaveLength(3);
  });

  it('never reuses a movement and respects the date tolerance and exact cents', () => {
    expect(autoMatch([{ id: 'a', date: '2026-03-20', amount: '75.00' }], book)).toEqual([]); // m4 is 47 days away
    // …unless the check number matches: checks are cashed weeks later
    expect(autoMatch([{ id: 'c', date: '2026-04-10', amount: '-150', description: 'CHQ 000124' }], book)).toEqual([{ lineId: 'c', movementId: 'm2' }]);
    expect(autoMatch([{ id: 'a', date: '2026-03-05', amount: '1200.49' }], book)).toEqual([]);
    const two = autoMatch([{ id: 'a', date: '2026-03-02', amount: '-150' }, { id: 'b', date: '2026-03-02', amount: '-150' }, { id: 'c', date: '2026-03-02', amount: '-150' }], book);
    expect(new Set(two.map((p) => p.movementId)).size).toBe(2);
  });
});
