import { describe, expect, it } from 'vitest';
import { buildAccessKey, mod11CheckDigit, splitNumber } from './access-key.js';

describe('SRI access key', () => {
  it('computes the module-11 check digit with weights 2..7 from the right', () => {
    // 2 weighted 2 = 4 -> 11 - 4 = 7
    expect(mod11CheckDigit('2')).toBe(7);
    // remainder 0 -> 11 -> 0 ; remainder 1 -> 10 -> 1
    expect(mod11CheckDigit('00')).toBe(0);
    expect(mod11CheckDigit('5')).toBe(1); // 5*2=10, 11-10=1
  });
  it('builds a 49-digit key in the SRI layout', () => {
    const key = buildAccessKey({ date: '2026-11-28', docType: '01', ruc: '1792718309001', environment: '1', establishment: '001', emissionPoint: '001', sequential: '000000001', numericCode: '12345678' });
    expect(key).toHaveLength(49);
    expect(key.slice(0, 8)).toBe('28112026');
    expect(key.slice(8, 10)).toBe('01');
    expect(key.slice(10, 23)).toBe('1792718309001');
    expect(key.slice(23, 24)).toBe('1');
    expect(key.slice(24, 39)).toBe('001001000000001');
    expect(key.slice(39, 47)).toBe('12345678');
    expect(key[47]).toBe('1');
    expect(Number(key[48])).toBe(mod11CheckDigit(key.slice(0, 48)));
  });
  it('splits fiscal numbers', () => {
    expect(splitNumber('002-010-000000123')).toEqual({ establishment: '002', emissionPoint: '010', sequential: '000000123' });
    expect(() => splitNumber('FAC-1')).toThrow(/formato/);
  });
});
