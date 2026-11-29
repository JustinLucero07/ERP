import { dec, type Decimal } from '@erp/kernel';

/**
 * Payroll formula language (safe, no code execution, exact decimals).
 *
 *   numbers 12.5 · strings 'ir' · VARIABLES (letters, digits, _) · + - * / % · comparisons == != < <= > >= · && || !
 *   functions: round(x[, n=2]) floor(x) ceil(x) abs(x) min(a, …) max(a, …) if(cond, a, b) impuesto_progresivo('tabla', base)
 *
 * Booleans are 1/0. if() only evaluates the chosen branch.
 */
export class FormulaError extends Error {
  constructor(message: string, readonly position?: number) { super(message); }
}

type Node =
  | { t: 'num'; v: Decimal }
  | { t: 'str'; v: string }
  | { t: 'var'; name: string; pos: number }
  | { t: 'un'; op: '-' | '!'; a: Node }
  | { t: 'bin'; op: string; a: Node; b: Node }
  | { t: 'call'; fn: string; args: Node[]; pos: number };

export type Value = Decimal | string;
export interface Bracket { from: string | number; to?: string | number | null; rate: string | number }
export interface EvalContext {
  vars: Record<string, Value | undefined>;
  /** progressive tables by name (e.g. income tax) */
  tables?: (name: string) => Bracket[] | undefined;
}

const FUNCTIONS: Record<string, [min: number, max: number]> = {
  round: [1, 2], floor: [1, 1], ceil: [1, 1], abs: [1, 1], min: [1, 50], max: [1, 50], if: [3, 3], impuesto_progresivo: [2, 2],
};

interface Tok { k: 'num' | 'str' | 'id' | 'op' | 'end'; v: string; pos: number }

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9.]/.test(c)) {
      const m = /^\d+(\.\d+)?|^\.\d+/.exec(src.slice(i));
      if (!m) throw new FormulaError(`Número inválido en la posición ${i + 1}`, i);
      out.push({ k: 'num', v: m[0], pos: i }); i += m[0].length; continue;
    }
    if (/[A-Za-z_áéíóúñÁÉÍÓÚÑ]/.test(c)) {
      const m = /^[A-Za-z_áéíóúñÁÉÍÓÚÑ][A-Za-z0-9_áéíóúñÁÉÍÓÚÑ]*/.exec(src.slice(i))!;
      out.push({ k: 'id', v: m[0], pos: i }); i += m[0].length; continue;
    }
    if (c === "'" || c === '"') {
      const end = src.indexOf(c, i + 1);
      if (end < 0) throw new FormulaError('Texto sin cerrar', i);
      out.push({ k: 'str', v: src.slice(i + 1, end), pos: i }); i = end + 1; continue;
    }
    const two = src.slice(i, i + 2);
    if (['==', '!=', '<=', '>=', '&&', '||'].includes(two)) { out.push({ k: 'op', v: two, pos: i }); i += 2; continue; }
    if ('+-*/%()<>,!'.includes(c)) { out.push({ k: 'op', v: c, pos: i }); i++; continue; }
    throw new FormulaError(`Carácter no permitido "${c}" en la posición ${i + 1}`, i);
  }
  out.push({ k: 'end', v: '', pos: src.length });
  return out;
}

/** Parses a formula; throws FormulaError with a Spanish message on syntax errors. */
export function parseFormula(src: string): Node {
  if (src.length > 2000) throw new FormulaError('La fórmula es demasiado larga');
  const toks = tokenize(src);
  let p = 0;
  const peek = () => toks[p]!;
  const eat = (v?: string) => {
    const t = toks[p]!;
    if (v !== undefined && t.v !== v) throw new FormulaError(`Se esperaba "${v}" en la posición ${t.pos + 1}`, t.pos);
    p++;
    return t;
  };
  const binary = (next: () => Node, ops: string[]) => (): Node => {
    let a = next();
    while (peek().k === 'op' && ops.includes(peek().v)) { const op = eat().v; a = { t: 'bin', op, a, b: next() }; }
    return a;
  };
  const primary = (): Node => {
    const t = peek();
    if (t.k === 'num') { eat(); return { t: 'num', v: dec(t.v) }; }
    if (t.k === 'str') { eat(); return { t: 'str', v: t.v }; }
    if (t.k === 'id') {
      eat();
      if (peek().v === '(') {
        const fn = t.v.toLowerCase();
        if (!FUNCTIONS[fn]) throw new FormulaError(`Función desconocida: ${t.v}`, t.pos);
        eat('(');
        const args: Node[] = [];
        if (peek().v !== ')') { args.push(expr()); while (peek().v === ',') { eat(','); args.push(expr()); } }
        eat(')');
        const [min, max] = FUNCTIONS[fn]!;
        if (args.length < min || args.length > max) throw new FormulaError(`${fn}() recibe ${min === max ? min : `${min} a ${max}`} argumentos`, t.pos);
        return { t: 'call', fn, args, pos: t.pos };
      }
      return { t: 'var', name: t.v, pos: t.pos };
    }
    if (t.v === '(') { eat('('); const e = expr(); eat(')'); return e; }
    throw new FormulaError(t.k === 'end' ? 'La fórmula está incompleta' : `Inesperado "${t.v}" en la posición ${t.pos + 1}`, t.pos);
  };
  const unary = (): Node => {
    if (peek().k === 'op' && (peek().v === '-' || peek().v === '!')) { const op = eat().v as '-' | '!'; return { t: 'un', op, a: unary() }; }
    return primary();
  };
  const mul = binary(unary, ['*', '/', '%']);
  const add = binary(mul, ['+', '-']);
  const cmp = binary(add, ['==', '!=', '<', '<=', '>', '>=']);
  const and = binary(cmp, ['&&']);
  const expr = binary(and, ['||']);
  if (!src.trim()) throw new FormulaError('La fórmula está vacía');
  const root = expr();
  if (peek().k !== 'end') throw new FormulaError(`Sobra "${peek().v}" en la posición ${peek().pos + 1}`, peek().pos);
  return root;
}

/** Variables referenced by a formula (to validate them when the concept is saved). */
export function variablesOf(node: Node, acc = new Set<string>()): Set<string> {
  if (node.t === 'var') acc.add(node.name);
  else if (node.t === 'un') variablesOf(node.a, acc);
  else if (node.t === 'bin') { variablesOf(node.a, acc); variablesOf(node.b, acc); }
  else if (node.t === 'call') node.args.forEach((a) => variablesOf(a, acc));
  return acc;
}

const num = (v: Value, what: string): Decimal => {
  if (typeof v === 'string') throw new FormulaError(`${what}: se esperaba un número y se encontró el texto '${v}'`);
  return v;
};
const bool = (v: Value) => (typeof v === 'string' ? v !== '' : !v.isZero());
const B = (b: boolean) => dec(b ? 1 : 0);

/** Tax over a progressive table: each bracket taxes the part of `base` that falls inside it. */
export function progressiveTax(brackets: Bracket[], base: Decimal): Decimal {
  let tax = dec(0);
  for (const b of brackets) {
    const from = dec(b.from);
    if (base.lte(from)) continue;
    const top = b.to === null || b.to === undefined ? base : Decimal_min(base, dec(b.to));
    tax = tax.plus(top.minus(from).times(b.rate).dividedBy(100));
  }
  return tax;
}
const Decimal_min = (a: Decimal, b: Decimal) => (a.lt(b) ? a : b);

export function evaluateFormula(node: Node, ctx: EvalContext): Value {
  const ev = (n: Node): Value => {
    switch (n.t) {
      case 'num': return n.v;
      case 'str': return n.v;
      case 'var': {
        const v = ctx.vars[n.name];
        if (v === undefined) throw new FormulaError(`Variable desconocida: ${n.name}`, n.pos);
        return v;
      }
      case 'un': return n.op === '-' ? num(ev(n.a), 'Signo').negated() : B(!bool(ev(n.a)));
      case 'bin': {
        if (n.op === '&&') return B(bool(ev(n.a)) && bool(ev(n.b)));
        if (n.op === '||') return B(bool(ev(n.a)) || bool(ev(n.b)));
        const a = ev(n.a); const b = ev(n.b);
        if (n.op === '==' || n.op === '!=') {
          const eq = typeof a === 'string' || typeof b === 'string' ? String(a) === String(b) : a.equals(b);
          return B(n.op === '==' ? eq : !eq);
        }
        const x = num(a, n.op); const y = num(b, n.op);
        switch (n.op) {
          case '+': return x.plus(y);
          case '-': return x.minus(y);
          case '*': return x.times(y);
          case '/': if (y.isZero()) throw new FormulaError('División para cero'); return x.dividedBy(y);
          case '%': if (y.isZero()) throw new FormulaError('División para cero'); return x.mod(y);
          case '<': return B(x.lt(y));
          case '<=': return B(x.lte(y));
          case '>': return B(x.gt(y));
          case '>=': return B(x.gte(y));
        }
        throw new FormulaError(`Operador desconocido ${n.op}`);
      }
      case 'call': {
        if (n.fn === 'if') return bool(ev(n.args[0]!)) ? ev(n.args[1]!) : ev(n.args[2]!);
        const args = n.args.map(ev);
        switch (n.fn) {
          case 'round': return num(args[0]!, 'round').toDecimalPlaces(args[1] ? num(args[1], 'round').toNumber() : 2, 4 /* ROUND_HALF_UP */);
          case 'floor': return num(args[0]!, 'floor').floor();
          case 'ceil': return num(args[0]!, 'ceil').ceil();
          case 'abs': return num(args[0]!, 'abs').abs();
          case 'min': return args.map((a) => num(a, 'min')).reduce((m, x) => (x.lt(m) ? x : m));
          case 'max': return args.map((a) => num(a, 'max')).reduce((m, x) => (x.gt(m) ? x : m));
          case 'impuesto_progresivo': {
            const name = String(args[0]);
            const table = ctx.tables?.(name);
            if (!table) throw new FormulaError(`No hay tabla "${name}" vigente`);
            return progressiveTax(table, num(args[1]!, 'impuesto_progresivo'));
          }
        }
        throw new FormulaError(`Función desconocida ${n.fn}`, n.pos);
      }
    }
  };
  return ev(node);
}

/** Convenience: parse + evaluate to a number. */
export function evaluateNumber(src: string, ctx: EvalContext): Decimal {
  const v = evaluateFormula(parseFormula(src), ctx);
  if (typeof v === 'string') throw new FormulaError('La fórmula debe dar un número');
  // 1000 / 30 * 30 must be 1000: drop the last digits of repeating divisions (far below a cent)
  return v.toDecimalPlaces(10, 4);
}
