import { describe, expect, it } from 'vitest';
import { checkCedula, checkRuc } from './identification.js';
import { EcTaxIdValidator } from './ec-tax-id.validator.js';

describe('Cédula ecuatoriana', () => {
  it('accepts valid numbers', () => {
    expect(checkCedula('1710034065').valid).toBe(true);
    expect(checkCedula('0926687856').valid).toBe(true);
  });
  it('rejects wrong check digit, province or length', () => {
    expect(checkCedula('1710034066').reason).toMatch(/verificador/);
    expect(checkCedula('2510034065').reason).toMatch(/provincia/);
    expect(checkCedula('171003406').valid).toBe(false);
    expect(checkCedula('1770034065').reason).toMatch(/tercer dígito/);
  });
});

describe('RUC ecuatoriano', () => {
  it('natural person RUC = cédula + establishment', () => {
    expect(checkRuc('1710034065001')).toMatchObject({ valid: true, kind: 'person' });
    expect(checkRuc('1710034065000').valid).toBe(false);
    expect(checkRuc('1710034066001').valid).toBe(false);
  });
  it('private company RUC (third digit 9, module 11)', () => {
    expect(checkRuc('1790011674001')).toMatchObject({ valid: true, kind: 'organization', warnings: [] });
    // module-11 mismatch is accepted with a warning (SRI issues such numbers)
    const r = checkRuc('1790011675001');
    expect(r.valid).toBe(true);
    expect(r.warnings.length).toBe(1);
  });
  it('public entity RUC (third digit 6)', () => {
    expect(checkRuc('1760001550001')).toMatchObject({ valid: true, kind: 'public_entity', warnings: [] });
  });
  it('rejects invalid third digit', () => {
    expect(checkRuc('1780011674001').valid).toBe(false);
  });
});

describe('EcTaxIdValidator', () => {
  const v = new EcTaxIdValidator();
  it('normalizes separators', () => {
    expect(v.validate('national_id', '171003406-5')).toMatchObject({ valid: true, normalized: '1710034065' });
  });
  it('final consumer must be 13 nines', () => {
    expect(v.validate('final_consumer', '9999999999999').valid).toBe(true);
    expect(v.validate('final_consumer', '9999999999').valid).toBe(false);
  });
  it('passports are alphanumeric', () => {
    expect(v.validate('passport', 'ab123456')).toMatchObject({ valid: true, normalized: 'AB123456' });
  });
});
