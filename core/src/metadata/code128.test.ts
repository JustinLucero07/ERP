import { describe, expect, it } from 'vitest';
import { CODE128_PATTERNS, code128Svg, code128Values } from './code128.js';

describe('Code 128', () => {
  it('has a consistent pattern table (11 modules per symbol, 13 for stop)', () => {
    expect(CODE128_PATTERNS).toHaveLength(107);
    CODE128_PATTERNS.forEach((p, i) => expect([...p].reduce((a, c) => a + Number(c), 0), `symbol ${i}`).toBe(i === 106 ? 13 : 11));
    expect(new Set(CODE128_PATTERNS).size).toBe(107);
  });
  it('encodes digits in set C and switches to B for an odd tail', () => {
    expect(code128Values('1234')).toEqual([105, 12, 34]);
    expect(code128Values('12345')).toEqual([105, 12, 34, 100, 21]);
    expect(code128Values('AB12')).toEqual([104, 33, 34, 17, 18]);
  });
  it('renders a 49-digit access key', () => {
    const svg = code128Svg('2811202601179271830900110010010000000011234567813');
    expect(svg.startsWith('<svg')).toBe(true);
    expect((svg.match(/<rect/g) ?? []).length).toBeGreaterThan(70);
  });
});
