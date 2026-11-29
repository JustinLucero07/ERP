import { describe, expect, it } from 'vitest';
import { formatNumber, validatePattern } from './numbering-format.js';

describe('document number patterns', () => {
  it('formats the SRI establishment-point-sequence pattern', () => {
    expect(formatNumber('{branch}-{point}-{seq:9}', { seq: 123, date: '2026-11-29', branchCode: '001', emissionPoint: '002' })).toBe('001-002-000000123');
  });
  it('formats date tokens and unpadded sequences', () => {
    expect(formatNumber('OP-{yyyy}{mm}-{seq}', { seq: 7, date: '2026-03-05' })).toBe('OP-202603-7');
    expect(formatNumber('{yy}/{dd}/{seq:3}', { seq: 1234, date: '2026-03-05' })).toBe('26/05/1234');
  });
  it('validates patterns', () => {
    expect(validatePattern('PROV-{seq:5}')).toBeNull();
    expect(validatePattern('PROV-{yyyy}')).toMatch(/exactamente un/);
    expect(validatePattern('{seq}-{seq}')).toMatch(/exactamente un/);
    expect(validatePattern('X-{foo}-{seq}')).toMatch(/desconocidos/);
  });
});
