/**
 * Dictated documents ("factúrale a Andes 10 detergentes a 5 dólares y 3 ácidos, a crédito 30 días"): a deterministic
 * reading that works without the AI model; with the model, its structured answer is used instead. Either way the
 * result is only a PROPOSAL: the user reviews it and creates the draft.
 */
export interface DictatedItem { product: string; qty: number; unitPrice: number | null }
export interface Dictation { customer: string | null; items: DictatedItem[]; paymentTermsDays: number | null; notes: string | null }

const WORDS: Record<string, number> = {
  un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12, quince: 15,
  veinte: 20, treinta: 30, cuarenta: 40, cincuenta: 50, cien: 100, ciento: 100, docena: 12, decena: 10,
};
const QTY = `(\\d+(?:[.,]\\d+)?|media docena|${Object.keys(WORDS).join('|')})`;

const num = (v: string): number => {
  const t = v.trim().toLowerCase();
  if (t === 'media docena') return 6;
  if (t in WORDS) return WORDS[t]!;
  return Number(t.replace(',', '.'));
};

export function parseDictation(raw: string): Dictation {
  let s = ` ${raw.replace(/\s+/g, ' ').trim()} `;
  // payment terms: "a crédito 30 días", "a 30 días", "de contado"
  let paymentTermsDays: number | null = null;
  const terms = /\s(?:a\s+)?(?:cr[eé]dito\s+(?:de\s+|a\s+)?)?(\d+)\s*d[ií]as(?:\s+de\s+cr[eé]dito)?/i.exec(s);
  if (terms) { paymentTermsDays = Number(terms[1]); s = s.replace(terms[0], ' '); }
  else if (/\s(?:de\s+|al\s+)?contado/i.test(s)) { paymentTermsDays = 0; s = s.replace(/\s(?:de\s+|al\s+)?contado/i, ' '); }
  // the order itself ("factúrale", "hazme una cotización para")
  s = s.replace(/\s(?:fact[uú]rale|facturar(?:le)?|haz(?:me|le)?\s+una\s+(?:factura|cotizaci[oó]n)|cot[ií]zale|cotizaci[oó]n|factura|vende(?:le)?|por\s+favor)\b/gi, ' ');
  // customer: after "a"/"para", until the first quantity
  let customer: string | null = null;
  const c = new RegExp(`\\s(?:a|al|para)\\s+(.+?)(?=\\s${QTY}\\s|,|:|$)`, 'i').exec(s);
  if (c) { customer = c[1]!.replace(/[.,;:]+$/, '').trim() || null; s = s.replace(c[0], ' '); }
  // items: "<qty> [de] <product> [a $<price>]" separated by commas or "y"
  const items: DictatedItem[] = [];
  const re = new RegExp(`${QTY}\\s+(?:de\\s+)?(.+?)(?:\\s+a\\s+\\$?\\s*(\\d+(?:[.,]\\d+)?)(?:\\s*(?:d[oó]lares|c/u|cada\\s+un[oa]))?)?(?=\\s*(?:,|\\sy\\s+${QTY}\\s|$))`, 'gi');
  for (const m of s.matchAll(re)) {
    const qty = num(m[1]!);
    const product = m[2]!.replace(/^\s*(?:unidades?|cajas?\s+de)\s+/i, '').replace(/[.,;]+$/, '').trim();
    if (!product || !Number.isFinite(qty) || qty <= 0) continue;
    items.push({ product, qty, unitPrice: m[3] ? Number(m[3].replace(',', '.')) : null });
  }
  return { customer, items, paymentTermsDays, notes: null };
}
