import { describe, expect, it } from 'vitest';
import { base32Decode, base32Encode, hotp, totp, verifyTotp } from './totp.js';

describe('TOTP (RFC 6238 / RFC 4226 vectors)', () => {
  const rfcKey = Buffer.from('12345678901234567890');
  const secret = base32Encode(rfcKey);

  it('base32 round-trips', () => {
    expect(secret).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(base32Decode(secret).equals(rfcKey)).toBe(true);
  });

  it('matches RFC 4226 HOTP values', () => {
    expect(hotp(rfcKey, 0)).toBe('755224');
    expect(hotp(rfcKey, 1)).toBe('287082');
    expect(hotp(rfcKey, 9)).toBe('520489');
  });

  it('matches RFC 6238 TOTP at T=59s (last 6 digits of 94287082)', () => {
    expect(totp(secret, 59_000)).toBe('287082');
    expect(totp(secret, 1_111_111_109_000)).toBe('081804');
  });

  it('accepts ±1 step drift and rejects others', () => {
    const now = 1_700_000_000_000;
    expect(verifyTotp(secret, totp(secret, now - 30_000), now)).toBe(true);
    expect(verifyTotp(secret, totp(secret, now + 30_000), now)).toBe(true);
    expect(verifyTotp(secret, totp(secret, now - 90_000), now)).toBe(false);
    expect(verifyTotp(secret, 'abc123', now)).toBe(false);
  });
});
