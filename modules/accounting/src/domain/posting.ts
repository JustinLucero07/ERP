import { dec, type Decimal } from '@erp/kernel';

/**
 * Posting engine (pure): turns a normalized accounting document and a posting rule into journal lines.
 *
 *   document  = header values (amounts, ids, texts) + collections of items (lines, taxes, moves, withholdings…)
 *   rule line = side + account (role code, `@field` holding an account id, or `%field` holding a role code)
 *               + amount (`field` or `item.field`)
 *               [+ per: collection] [+ when: condition] [+ description template]
 *
 * Negative amounts swap the side (reversals, returns, outgoing stock); zero amounts produce nothing.
 */

export type Values = Record<string, string | null | undefined>;

export interface PostingDoc {
  eventType: string;
  date: string;
  currency: string;
  /** document currency -> company base currency */
  rate: string;
  sourceEntity: string;
  sourceId: string;
  sourceNumber: string | null;
  description?: string;
  header: Values;
  collections: Record<string, Values[]>;
}

export interface RuleLine {
  side: 'debit' | 'credit';
  account: string;
  amount: string;
  per?: string;
  /** JsonLogic over { doc, item } */
  when?: unknown;
  description?: string;
  /** attach the document's third party to the line (receivables / payables) */
  party?: boolean;
}

export interface RuleDefinition {
  /** JsonLogic over { doc } (header values) */
  condition?: unknown;
  description: string;
  lines: RuleLine[];
}

/** Ids available to pick the most specific account for a role. */
export interface ResolveContext {
  productId?: string | null;
  categoryId?: string | null;
  taxId?: string | null;
  taxKind?: string | null;
  partyId?: string | null;
  bankAccountId?: string | null;
  paymentMethod?: string | null;
  warehouseId?: string | null;
  branchId?: string | null;
}
const CONTEXT_KEYS: Array<keyof ResolveContext> = ['productId', 'categoryId', 'taxId', 'taxKind', 'partyId', 'bankAccountId', 'paymentMethod', 'warehouseId', 'branchId'];

export interface DraftLine {
  /** role to resolve, or explicit account id */
  role: string | null;
  accountId: string | null;
  ctx: ResolveContext;
  side: 'debit' | 'credit';
  /** positive amount in document currency */
  amount: Decimal;
  description: string;
  partyId: string | null;
}

export type Matcher = (logic: unknown, data: Record<string, unknown>) => boolean;

const fill = (template: string, ...sources: Values[]) =>
  template.replace(/\{(\w+)\}/g, (_, k: string) => {
    for (const s of sources) if (s[k] !== undefined && s[k] !== null) return String(s[k]);
    return '';
  }).replace(/\s+·\s*$/, '').trim();

function contextOf(header: Values, item?: Values): ResolveContext {
  const ctx: ResolveContext = {};
  for (const k of CONTEXT_KEYS) ctx[k] = (item?.[k] ?? header[k]) ?? null;
  return ctx;
}

function amountOf(expr: string, header: Values, item?: Values): Decimal {
  const raw = expr.startsWith('item.') ? item?.[expr.slice(5)] : header[expr];
  if (raw === undefined || raw === null || raw === '') return dec(0);
  return dec(raw);
}

export function ruleApplies(doc: PostingDoc, def: RuleDefinition, matches: Matcher): boolean {
  return def.condition === undefined || def.condition === null || matches(def.condition, { doc: doc.header });
}

/** Expands a rule into draft lines (document currency). */
export function expandRule(doc: PostingDoc, def: RuleDefinition, matches: Matcher): DraftLine[] {
  const out: DraftLine[] = [];
  for (const rl of def.lines) {
    const items: Array<Values | undefined> = rl.per ? (doc.collections[rl.per] ?? []) : [undefined];
    for (const item of items) {
      if (rl.when !== undefined && rl.when !== null && !matches(rl.when, { doc: doc.header, item: item ?? {} })) continue;
      const amount = amountOf(rl.amount, doc.header, item);
      if (amount.isZero()) continue;
      const side = amount.isNegative() ? (rl.side === 'debit' ? 'credit' : 'debit') : rl.side;
      const explicit = rl.account.startsWith('@') ? (item?.[rl.account.slice(1)] ?? doc.header[rl.account.slice(1)] ?? null) : null;
      if (rl.account.startsWith('@') && !explicit) throw new Error(`La regla usa la cuenta ${rl.account} pero el documento no la trae`);
      // `%field`: the role comes from the item (e.g. each payroll concept knows its expense / liability role); empty = no line
      const dynamicRole = rl.account.startsWith('%') ? (item?.[rl.account.slice(1)] ?? doc.header[rl.account.slice(1)] ?? '') : null;
      if (dynamicRole === '') continue;
      out.push({
        role: explicit ? null : dynamicRole ?? rl.account, accountId: explicit, ctx: contextOf(doc.header, item), side, amount: amount.abs(),
        description: fill(rl.description ?? def.description, item ?? {}, doc.header), partyId: rl.party ? (doc.header.partyId ?? null) : null,
      });
    }
  }
  return out;
}

export interface ResolvedLine extends Omit<DraftLine, 'amount'> { accountId: string; amount: Decimal }
export interface EntryLine { accountId: string; role: string | null; side: 'debit' | 'credit'; amount: string; amountCurrency: string | null; description: string; partyId: string | null; ctx: ResolveContext }

/**
 * Converts resolved lines to base currency, rounds each one and merges equal lines.
 * Returns the lines plus the rounding difference (debit − credit) the caller books to the `rounding` role.
 */
export function buildEntryLines(lines: ResolvedLine[], rate: string, decimals = 2, foreign = false): { lines: EntryLine[]; difference: Decimal } {
  const merged = new Map<string, EntryLine & { raw: Decimal; rawCur: Decimal }>();
  for (const l of lines) {
    const key = [l.accountId, l.side, l.partyId ?? '', l.ctx.branchId ?? '', l.description].join('|');
    const cur = merged.get(key);
    if (cur) { cur.raw = cur.raw.plus(l.amount.times(rate)); cur.rawCur = cur.rawCur.plus(l.amount); continue; }
    merged.set(key, { accountId: l.accountId, role: l.role, side: l.side, amount: '0', amountCurrency: null, description: l.description, partyId: l.partyId, ctx: l.ctx,
      raw: l.amount.times(rate), rawCur: l.amount });
  }
  let debit = dec(0);
  let credit = dec(0);
  const result: EntryLine[] = [];
  for (const m of merged.values()) {
    const amount = m.raw.toDecimalPlaces(decimals);
    if (amount.isZero()) continue;
    if (m.side === 'debit') debit = debit.plus(amount); else credit = credit.plus(amount);
    result.push({ accountId: m.accountId, role: m.role, side: m.side, amount: amount.toFixed(decimals), description: m.description, partyId: m.partyId, ctx: m.ctx,
      amountCurrency: foreign ? (m.side === 'debit' ? m.rawCur : m.rawCur.negated()).toDecimalPlaces(6).toString() : null });
  }
  return { lines: result, difference: debit.minus(credit) };
}

/** Largest rounding difference absorbed automatically (base currency); anything bigger is a configuration error. */
export const ROUNDING_TOLERANCE = '0.10';
