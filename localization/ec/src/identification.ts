/**
 * Ecuadorian identification numbers.
 *  - Cédula (10 digits): province 01-24 or 30, third digit < 6, module-10 check digit.
 *  - RUC (13 digits):
 *      third digit 0-5 -> natural person: valid cédula + establishment (last 3 digits) != 000
 *      third digit 6   -> public entity: module-11 with coefficients 3,2,7,6,5,4,3,2 (check digit = 9th), last 4 != 0000
 *      third digit 9   -> private company: module-11 with coefficients 4,3,2,7,6,5,4,3,2 (check digit = 10th), last 3 != 000
 */

export interface EcIdCheck {
  valid: boolean;
  kind?: 'person' | 'public_entity' | 'organization';
  reason?: string;
  warnings: string[];
}

const digits = (s: string) => [...s].map(Number);
const validProvince = (p: number) => (p >= 1 && p <= 24) || p === 30;

export function checkCedula(value: string): EcIdCheck {
  if (!/^\d{10}$/.test(value)) return { valid: false, reason: 'La cédula debe tener 10 dígitos', warnings: [] };
  const d = digits(value);
  if (!validProvince(d[0]! * 10 + d[1]!)) return { valid: false, reason: 'Código de provincia inválido', warnings: [] };
  if (d[2]! >= 6) return { valid: false, reason: 'El tercer dígito de la cédula debe ser menor a 6', warnings: [] };
  let sum = 0;
  for (let i = 0; i < 9; i++) {
    let v = d[i]! * (i % 2 === 0 ? 2 : 1);
    if (v > 9) v -= 9;
    sum += v;
  }
  const check = (10 - (sum % 10)) % 10;
  if (check !== d[9]) return { valid: false, reason: 'Dígito verificador de la cédula incorrecto', warnings: [] };
  return { valid: true, kind: 'person', warnings: [] };
}

function module11(d: number[], coefficients: number[]): number {
  const sum = coefficients.reduce((acc, c, i) => acc + c * d[i]!, 0);
  const rem = sum % 11;
  return rem === 0 ? 0 : 11 - rem;
}

export function checkRuc(value: string): EcIdCheck {
  if (!/^\d{13}$/.test(value)) return { valid: false, reason: 'El RUC debe tener 13 dígitos', warnings: [] };
  const d = digits(value);
  if (!validProvince(d[0]! * 10 + d[1]!)) return { valid: false, reason: 'Código de provincia inválido', warnings: [] };
  const third = d[2]!;

  if (third < 6) {
    const ced = checkCedula(value.slice(0, 10));
    if (!ced.valid) return { valid: false, reason: `RUC de persona natural: ${ced.reason}`, warnings: [] };
    if (value.slice(10) === '000') return { valid: false, reason: 'Código de establecimiento inválido (000)', warnings: [] };
    return { valid: true, kind: 'person', warnings: [] };
  }
  if (third === 6) {
    if (value.slice(9) === '0000') return { valid: false, reason: 'Código de establecimiento inválido', warnings: [] };
    if (module11(d, [3, 2, 7, 6, 5, 4, 3, 2]) !== d[8]) {
      return { valid: true, kind: 'public_entity', warnings: ['El dígito verificador no cumple el módulo 11; verifique el RUC en el SRI'] };
    }
    return { valid: true, kind: 'public_entity', warnings: [] };
  }
  if (third === 9) {
    if (value.slice(10) === '000') return { valid: false, reason: 'Código de establecimiento inválido (000)', warnings: [] };
    // The SRI has issued company RUCs that do not satisfy module 11, so a mismatch is a warning, not an error.
    if (module11(d, [4, 3, 2, 7, 6, 5, 4, 3, 2]) !== d[9]) {
      return { valid: true, kind: 'organization', warnings: ['El dígito verificador no cumple el módulo 11; verifique el RUC en el SRI'] };
    }
    return { valid: true, kind: 'organization', warnings: [] };
  }
  return { valid: false, reason: 'Tercer dígito del RUC inválido', warnings: [] };
}

export const FINAL_CONSUMER_ID = '9999999999999';
