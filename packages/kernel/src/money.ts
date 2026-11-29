import { Decimal, dec, type DecimalInput } from './decimal.js';
import { DomainError } from './errors.js';

/** Immutable money value. Arithmetic is exact; rounding only happens when explicitly requested. */
export class Money {
  private constructor(
    readonly amount: Decimal,
    readonly currency: string,
  ) {}

  static of(amount: DecimalInput, currency: string): Money {
    if (!/^[A-Z]{3}$/.test(currency)) {
      throw new DomainError('INVALID_CURRENCY', `Código de moneda inválido: ${currency}`, 'validation');
    }
    return new Money(dec(amount), currency);
  }

  static zero(currency: string): Money {
    return Money.of(0, currency);
  }

  add(other: Money): Money {
    this.assertSameCurrency(other);
    return new Money(this.amount.plus(other.amount), this.currency);
  }

  subtract(other: Money): Money {
    this.assertSameCurrency(other);
    return new Money(this.amount.minus(other.amount), this.currency);
  }

  multiply(factor: DecimalInput): Money {
    return new Money(this.amount.times(dec(factor)), this.currency);
  }

  /** Converts to another currency with the given rate (1 this.currency = rate target). */
  convert(target: string, rate: DecimalInput): Money {
    return Money.of(this.amount.times(dec(rate)), target);
  }

  round(places: number): Money {
    return new Money(this.amount.toDecimalPlaces(places, Decimal.ROUND_HALF_UP), this.currency);
  }

  isZero(): boolean {
    return this.amount.isZero();
  }

  isNegative(): boolean {
    return this.amount.isNegative();
  }

  equals(other: Money): boolean {
    return this.currency === other.currency && this.amount.equals(other.amount);
  }

  toFixed(places: number): string {
    return this.amount.toFixed(places, Decimal.ROUND_HALF_UP);
  }

  toJSON(): { amount: string; currency: string } {
    return { amount: this.amount.toString(), currency: this.currency };
  }

  /**
   * Splits the amount into parts proportional to `weights`, rounded to `places`,
   * guaranteeing that the parts add up exactly to the rounded total (remainder goes to the largest parts).
   */
  allocate(weights: DecimalInput[], places: number): Money[] {
    if (weights.length === 0) throw new DomainError('ALLOCATE_EMPTY', 'No hay pesos para distribuir', 'validation');
    const ws = weights.map((w) => dec(w));
    const totalWeight = ws.reduce((a, b) => a.plus(b), dec(0));
    if (totalWeight.isZero()) throw new DomainError('ALLOCATE_ZERO', 'La suma de pesos es cero', 'validation');
    const total = this.amount.toDecimalPlaces(places, Decimal.ROUND_HALF_UP);
    const unit = dec(1).dividedBy(dec(10).pow(places));
    const raw = ws.map((w) => total.times(w).dividedBy(totalWeight));
    const parts = raw.map((r) => r.toDecimalPlaces(places, Decimal.ROUND_DOWN));
    let remainder = total.minus(parts.reduce((a, b) => a.plus(b), dec(0)));
    const order = raw
      .map((r, i) => ({ i, frac: r.minus(parts[i]!) }))
      .sort((a, b) => b.frac.comparedTo(a.frac));
    for (let k = 0; remainder.greaterThan(0); k = (k + 1) % order.length) {
      const idx = order[k]!.i;
      parts[idx] = parts[idx]!.plus(unit);
      remainder = remainder.minus(unit);
    }
    return parts.map((p) => new Money(p, this.currency));
  }

  private assertSameCurrency(other: Money): void {
    if (other.currency !== this.currency) {
      throw new DomainError('CURRENCY_MISMATCH', `No se puede operar ${this.currency} con ${other.currency}`, 'validation');
    }
  }
}
