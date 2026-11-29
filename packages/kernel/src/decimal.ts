import { Decimal as DecimalJs } from 'decimal.js';

/**
 * Arbitrary-precision decimal used for every monetary amount, quantity, rate and percentage.
 * Floats are never used for business numbers. Rounding is HALF_UP (commercial rounding),
 * which is what tax authorities in LATAM (incl. SRI) expect.
 */
export const Decimal = DecimalJs.clone({ precision: 40, rounding: DecimalJs.ROUND_HALF_UP });
export type Decimal = DecimalJs;
export type DecimalInput = DecimalJs | string | number;

export function dec(value: DecimalInput): DecimalJs {
  return new Decimal(value);
}

/** Rounds to `places` decimals using HALF_UP and returns the canonical string (as stored in Postgres numeric). */
export function roundToString(value: DecimalInput, places: number): string {
  return dec(value).toDecimalPlaces(places, Decimal.ROUND_HALF_UP).toFixed(places);
}
