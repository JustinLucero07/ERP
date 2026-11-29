/**
 * Safe evaluator for a closed subset of JsonLogic (https://jsonlogic.com), used by rules, workflow conditions
 * and approval steps. Data is only read through `var` with own-property lookups (no prototype access), and
 * expressions are validated before being stored.
 *
 * Supported: var, missing, ==, !=, ===, !==, >, >=, <, <= (incl. between), !, !!, and, or, if, in,
 *            +, -, *, /, %, min, max, cat, some, all, none.
 */
export type Logic = unknown;
export type Data = Record<string, unknown>;

const FORBIDDEN_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
const MAX_DEPTH = 40;

export const OPERATORS = [
  'var', 'missing', '==', '!=', '===', '!==', '>', '>=', '<', '<=', '!', '!!', 'and', 'or', 'if', 'in',
  '+', '-', '*', '/', '%', 'min', 'max', 'cat', 'some', 'all', 'none',
] as const;
const OPS = new Set<string>(OPERATORS);

export class LogicError extends Error {}

const isOperation = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x) && Object.keys(x).length === 1;

/** Reads `a.b.0.c` from data using own properties only. */
export function readPath(data: unknown, path: string): unknown {
  if (path === '') return data;
  let cur: unknown = data;
  for (const part of path.split('.')) {
    if (FORBIDDEN_KEYS.has(part)) throw new LogicError(`Ruta no permitida: ${path}`);
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
    if (!Object.prototype.hasOwnProperty.call(cur, part)) return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

const numeric = (v: unknown): number | null => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '' && /^-?\d+(\.\d+)?$/.test(v.trim())) return Number(v);
  return null;
};

/** JsonLogic truthiness: like JS, except that an empty array is false. */
const truthy = (v: unknown): boolean => (Array.isArray(v) ? v.length > 0 : Boolean(v));

function looseEquals(a: unknown, b: unknown): boolean {
  const na = numeric(a);
  const nb = numeric(b);
  if (na !== null && nb !== null) return na === nb;
  if (a === null || b === null || a === undefined || b === undefined) return (a ?? null) === (b ?? null);
  if (typeof a === 'boolean' || typeof b === 'boolean') return a === b;
  return String(a) === String(b);
}

function compare(a: unknown, b: unknown): number {
  const na = numeric(a);
  const nb = numeric(b);
  if (na !== null && nb !== null) return na - nb;
  // dates (YYYY-MM-DD / ISO) and other strings compare lexicographically
  const sa = String(a ?? '');
  const sb = String(b ?? '');
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

function num(v: unknown): number {
  const n = numeric(v);
  if (n === null) throw new LogicError(`Se esperaba un número y se recibió ${JSON.stringify(v)}`);
  return n;
}

export function evaluate(logic: Logic, data: Data, depth = 0): unknown {
  if (depth > MAX_DEPTH) throw new LogicError('Expresión demasiado profunda');
  if (Array.isArray(logic)) return logic.map((l) => evaluate(l, data, depth + 1));
  if (!isOperation(logic)) return logic;

  const op = Object.keys(logic)[0]!;
  if (!OPS.has(op)) throw new LogicError(`Operador no soportado: ${op}`);
  const rawArgs = logic[op];
  const args: unknown[] = Array.isArray(rawArgs) ? rawArgs : [rawArgs];
  const ev = (i: number) => evaluate(args[i], data, depth + 1);

  switch (op) {
    case 'var': {
      const path = ev(0);
      const value = readPath(data, path === null || path === undefined ? '' : String(path));
      return value === undefined || value === null ? (args.length > 1 ? ev(1) : value ?? null) : value;
    }
    case 'missing': {
      const keys = (Array.isArray(ev(0)) ? (ev(0) as unknown[]) : args.map((_, i) => ev(i))).map(String);
      return keys.filter((k) => {
        const v = readPath(data, k);
        return v === undefined || v === null || v === '';
      });
    }
    case 'if': {
      let i = 0;
      for (; i + 1 < args.length; i += 2) if (truthy(ev(i))) return ev(i + 1);
      return i < args.length ? ev(i) : null;
    }
    case 'and': {
      let last: unknown = true;
      for (let i = 0; i < args.length; i++) { last = ev(i); if (!truthy(last)) return last; }
      return last;
    }
    case 'or': {
      let last: unknown = false;
      for (let i = 0; i < args.length; i++) { last = ev(i); if (truthy(last)) return last; }
      return last;
    }
    case '!': return !truthy(ev(0));
    case '!!': return truthy(ev(0));
    case '==': return looseEquals(ev(0), ev(1));
    case '!=': return !looseEquals(ev(0), ev(1));
    case '===': return ev(0) === ev(1);
    case '!==': return ev(0) !== ev(1);
    case '>': return compare(ev(0), ev(1)) > 0;
    case '>=': return compare(ev(0), ev(1)) >= 0;
    case '<': return args.length === 3 ? compare(ev(0), ev(1)) < 0 && compare(ev(1), ev(2)) < 0 : compare(ev(0), ev(1)) < 0;
    case '<=': return args.length === 3 ? compare(ev(0), ev(1)) <= 0 && compare(ev(1), ev(2)) <= 0 : compare(ev(0), ev(1)) <= 0;
    case 'in': {
      const needle = ev(0);
      const hay = ev(1);
      if (Array.isArray(hay)) return hay.some((h) => looseEquals(h, needle));
      if (typeof hay === 'string') return hay.includes(String(needle));
      return false;
    }
    case '+': return args.reduce<number>((acc, _, i) => acc + num(ev(i)), 0);
    case '*': return args.reduce<number>((acc, _, i) => acc * num(ev(i)), 1);
    case '-': return args.length === 1 ? -num(ev(0)) : num(ev(0)) - num(ev(1));
    case '/': {
      const d = num(ev(1));
      if (d === 0) throw new LogicError('División para cero');
      return num(ev(0)) / d;
    }
    case '%': return num(ev(0)) % num(ev(1));
    case 'min': return Math.min(...args.map((_, i) => num(ev(i))));
    case 'max': return Math.max(...args.map((_, i) => num(ev(i))));
    case 'cat': return args.map((_, i) => String(ev(i) ?? '')).join('');
    case 'some':
    case 'all':
    case 'none': {
      const list = ev(0);
      const items = Array.isArray(list) ? list : [];
      const test = (item: unknown) => truthy(evaluate(args[1], (typeof item === 'object' && item !== null ? item : { '': item }) as Data, depth + 1));
      if (op === 'some') return items.some(test);
      if (op === 'all') return items.length > 0 && items.every(test);
      return !items.some(test);
    }
    default:
      throw new LogicError(`Operador no soportado: ${op}`);
  }
}

/** Boolean evaluation; a null/undefined condition means "always". */
export const matches = (condition: Logic | null | undefined, data: Data): boolean =>
  condition === null || condition === undefined ? true : truthy(evaluate(condition, data));

/** Structural validation before storing an expression. Returns a list of problems (empty = valid). */
export function validateLogic(logic: Logic, depth = 0): string[] {
  if (depth > MAX_DEPTH) return ['Expresión demasiado profunda'];
  if (Array.isArray(logic)) return logic.flatMap((l) => validateLogic(l, depth + 1));
  if (logic === null || typeof logic !== 'object') return [];
  const keys = Object.keys(logic);
  if (keys.length !== 1) return ['Cada operación debe tener exactamente un operador'];
  const op = keys[0]!;
  if (!OPS.has(op)) return [`Operador no soportado: ${op}`];
  const arg = (logic as Record<string, unknown>)[op];
  if (op === 'var') {
    const path = Array.isArray(arg) ? arg[0] : arg;
    if (typeof path === 'string' && path.split('.').some((p) => FORBIDDEN_KEYS.has(p))) return [`Ruta no permitida: ${path}`];
  }
  return validateLogic(arg, depth + 1);
}
