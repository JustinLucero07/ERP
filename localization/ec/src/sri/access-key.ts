/**
 * SRI access key (clave de acceso), 49 digits:
 *   fecha ddmmaaaa (8) · tipo comprobante (2) · RUC (13) · ambiente (1) · establecimiento (3) · punto de emisión (3)
 *   · secuencial (9) · código numérico (8) · tipo de emisión (1) · dígito verificador módulo 11 (1)
 */
export const SRI_DOC_TYPES = { invoice: '01', liquidation: '03', creditNote: '04', debitNote: '05', waybill: '06', withholding: '07' } as const;

export function mod11CheckDigit(digits: string): number {
  let factor = 2;
  let sum = 0;
  for (let i = digits.length - 1; i >= 0; i--) {
    sum += Number(digits[i]) * factor;
    factor = factor === 7 ? 2 : factor + 1;
  }
  const r = 11 - (sum % 11);
  return r === 11 ? 0 : r === 10 ? 1 : r;
}

export interface AccessKeyParts {
  date: string; // YYYY-MM-DD
  docType: string;
  ruc: string;
  environment: '1' | '2';
  establishment: string;
  emissionPoint: string;
  sequential: string;
  numericCode: string; // 8 digits
}

export function buildAccessKey(p: AccessKeyParts): string {
  const [y, m, d] = p.date.split('-');
  const body = `${d}${m}${y}${p.docType}${p.ruc}${p.environment}${p.establishment}${p.emissionPoint}${p.sequential.padStart(9, '0')}${p.numericCode}1`;
  if (!/^\d{48}$/.test(body)) throw new Error(`Clave de acceso inválida: ${body}`);
  return `${body}${mod11CheckDigit(body)}`;
}

/** Splits a document number "001-002-000000123" into establishment, emission point and sequential. */
export function splitNumber(number: string): { establishment: string; emissionPoint: string; sequential: string } {
  const m = /^(\d{3})-(\d{3})-(\d{9})$/.exec(number);
  if (!m) throw new Error(`El número ${number} no tiene el formato 001-001-000000001; configure la serie con {branch}-{point}-{seq:9}`);
  return { establishment: m[1]!, emissionPoint: m[2]!, sequential: m[3]! };
}
