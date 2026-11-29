import { Decimal, dec, type DecimalInput } from '@erp/kernel';

export interface LineTaxInput {
  taxId: string;
  code: string;
  rate: DecimalInput; // percentage, e.g. 15
  includedInPrice?: boolean;
  /** 'excise' taxes (ICE) are computed first; taxes with calcBase 'subtotal_plus_excise' (IVA in Ecuador) include them in their base */
  kind?: string;
  calcBase?: string;
}

export interface LineInput {
  qty: DecimalInput;
  unitPrice: DecimalInput;
  discountPct?: DecimalInput;
  taxes: LineTaxInput[];
}

export interface LineTaxResult {
  taxId: string;
  code: string;
  rate: string;
  base: string;
  amount: string;
}

export interface LineResult {
  gross: string;
  discount: string;
  subtotal: string;
  taxes: LineTaxResult[];
  taxTotal: string;
  total: string;
}

const r = (v: Decimal, places: number) => v.toDecimalPlaces(places, Decimal.ROUND_HALF_UP);

/**
 * Commercial line math, rounded per line (what tax authorities such as the SRI expect on each line):
 *   gross = qty × unitPrice; discount = gross × pct; subtotal = gross − discount; tax = subtotal × rate.
 * Taxes flagged `includedInPrice` are first extracted from the price.
 */
export function calculateLine(line: LineInput, places = 2): LineResult {
  const qty = dec(line.qty);
  let price = dec(line.unitPrice);
  const included = line.taxes.filter((t) => t.includedInPrice).reduce((a, t) => a.plus(dec(t.rate)), dec(0));
  if (included.greaterThan(0)) price = price.dividedBy(dec(1).plus(included.dividedBy(100)));
  const gross = qty.times(price);
  const discount = gross.times(dec(line.discountPct ?? 0)).dividedBy(100);
  const subtotal = r(gross.minus(discount), places);
  const taxOf = (t: LineTaxInput, base: Decimal) => ({
    taxId: t.taxId, code: t.code, rate: dec(t.rate).toString(), base: base.toFixed(places),
    amount: r(base.times(dec(t.rate)).dividedBy(100), places).toFixed(places),
  });
  const simple = line.taxes.filter((t) => t.calcBase !== 'subtotal_plus_excise').map((t) => taxOf(t, subtotal));
  const excise = line.taxes.filter((t) => t.kind === 'excise').reduce((a, t) => a.plus(simple.find((x) => x.taxId === t.taxId)!.amount), dec(0));
  const compound = line.taxes.filter((t) => t.calcBase === 'subtotal_plus_excise').map((t) => taxOf(t, subtotal.plus(excise)));
  const taxes = line.taxes.map((t) => [...simple, ...compound].find((x) => x.taxId === t.taxId)!);
  const taxTotal = taxes.reduce((a, t) => a.plus(t.amount), dec(0));
  return {
    gross: r(gross, places).toFixed(places), discount: r(discount, places).toFixed(places), subtotal: subtotal.toFixed(places),
    taxes, taxTotal: taxTotal.toFixed(places), total: subtotal.plus(taxTotal).toFixed(places),
  };
}

export interface DocumentTotals {
  subtotal: string;
  discount: string;
  taxTotal: string;
  total: string;
  taxes: LineTaxResult[]; // grouped by tax
}

export function summarizeLines(lines: LineResult[], places = 2): DocumentTotals {
  const sum = (f: (l: LineResult) => string) => lines.reduce((a, l) => a.plus(f(l)), dec(0)).toFixed(places);
  const byTax = new Map<string, LineTaxResult>();
  for (const t of lines.flatMap((l) => l.taxes)) {
    const prev = byTax.get(t.taxId);
    byTax.set(t.taxId, prev
      ? { ...prev, base: dec(prev.base).plus(t.base).toFixed(places), amount: dec(prev.amount).plus(t.amount).toFixed(places) }
      : { ...t });
  }
  return { subtotal: sum((l) => l.subtotal), discount: sum((l) => l.discount), taxTotal: sum((l) => l.taxTotal), total: sum((l) => l.total), taxes: [...byTax.values()] };
}
