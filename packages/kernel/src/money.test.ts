import { describe, expect, it } from 'vitest';
import { Money } from './money.js';
import { roundToString } from './decimal.js';
import { addDays, isDateOnly } from './dates.js';

describe('Money', () => {
  it('does exact decimal arithmetic (no float errors)', () => {
    const a = Money.of('0.1', 'USD').add(Money.of('0.2', 'USD'));
    expect(a.toFixed(2)).toBe('0.30');
    expect(a.amount.toString()).toBe('0.3');
  });

  it('rounds half up', () => {
    expect(Money.of('2.345', 'USD').round(2).toFixed(2)).toBe('2.35');
    expect(roundToString('1.005', 2)).toBe('1.01');
    expect(Money.of('-2.345', 'USD').round(2).toFixed(2)).toBe('-2.35');
  });

  it('rejects mixed currencies', () => {
    expect(() => Money.of(1, 'USD').add(Money.of(1, 'EUR'))).toThrow(/USD/);
  });

  it('allocates without losing cents', () => {
    const parts = Money.of('100', 'USD').allocate([1, 1, 1], 2);
    expect(parts.map((p) => p.toFixed(2))).toEqual(['33.34', '33.33', '33.33']);
    const sum = parts.reduce((a, b) => a.add(b), Money.zero('USD'));
    expect(sum.toFixed(2)).toBe('100.00');
  });

  it('allocates proportionally to weights', () => {
    const parts = Money.of('10', 'USD').allocate([70, 30], 2);
    expect(parts.map((p) => p.toFixed(2))).toEqual(['7.00', '3.00']);
  });
});

describe('dates', () => {
  it('validates YYYY-MM-DD strictly', () => {
    expect(isDateOnly('2026-02-28')).toBe(true);
    expect(isDateOnly('2026-02-30')).toBe(false);
    expect(isDateOnly('2026-2-3')).toBe(false);
  });
  it('adds days across months', () => {
    expect(addDays('2026-01-31', 1)).toBe('2026-02-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });
});
