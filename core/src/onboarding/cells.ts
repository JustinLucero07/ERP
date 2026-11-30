import type { ImportColumn } from '@erp/module-sdk';

/** Lowercase, no accents, single spaces: used to match headers and enum options typed by people. */
export const norm = (s: unknown) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[\s_]+/g, ' ').trim();

/** Plain value of an exceljs cell (rich text, formulas, hyperlinks, dates). */
export function cellValue(v: unknown): unknown {
  if (v === null || v === undefined) return null;
  if (v instanceof Date || typeof v !== 'object') return v;
  const o = v as Record<string, unknown>;
  if ('result' in o) return cellValue(o.result);
  if (Array.isArray(o.richText)) return (o.richText as Array<{ text: string }>).map((r) => r.text).join('');
  if ('text' in o) return o.text;
  if ('error' in o) return null;
  return String(v);
}

const isoDate = (y: number, m: number, d: number) => {
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
};

/** "1.234,56", "1,234.56", "1234,5", "$ 12" → "1234.56" etc. */
export function parseNumber(v: unknown): string | null {
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : null;
  let s = String(v).replace(/[\s$€]/g, '');
  if (!s) return null;
  const lastComma = s.lastIndexOf(','), lastDot = s.lastIndexOf('.');
  if (lastComma >= 0 && lastDot >= 0) s = lastComma > lastDot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if (lastComma >= 0) s = (s.match(/,/g)!.length > 1 ? s.replace(/,/g, '') : s.replace(',', '.'));
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  return s.replace(/^(-?)0+(\d)/, '$1$2');   // drop leading zeros, keep every decimal
}

/** Date cells (Date objects, Excel serial numbers, dd/mm/yyyy, yyyy-mm-dd) → yyyy-mm-dd. */
export function parseDate(v: unknown): string | null {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
  if (typeof v === 'number') {
    if (v < 1 || v > 2_958_465) return null;
    return new Date(Math.round((v - 25_569) * 86_400_000)).toISOString().slice(0, 10);   // Excel epoch 1899-12-30
  }
  const s = String(v).trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (m) return isoDate(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
  if (m) return isoDate(Number(m[3]), Number(m[2]), Number(m[1]));
  return null;
}

const TRUE = ['si', 's', 'x', 'true', 'verdadero', '1', 'yes', 'y'];
const FALSE = ['no', 'n', 'false', 'falso', '0'];

/** Converts one cell to the column type; `error` explains what is wrong in words a user understands. */
export function parseCell(raw: unknown, col: ImportColumn): { value: unknown; error?: string } {
  const v = cellValue(raw);
  const empty = v === null || v === undefined || (typeof v === 'string' && v.trim() === '');
  if (empty) return col.required ? { value: null, error: `${col.header} es obligatorio` } : { value: null };
  switch (col.type) {
    case 'number': {
      const n = parseNumber(v);
      return n === null ? { value: null, error: `${col.header}: "${String(v)}" no es un número` } : { value: n };
    }
    case 'date': {
      const d = parseDate(v);
      return d === null ? { value: null, error: `${col.header}: "${String(v)}" no es una fecha (use dd/mm/aaaa)` } : { value: d };
    }
    case 'boolean': {
      const n = norm(v);
      if (typeof v === 'boolean') return { value: v };
      if (TRUE.includes(n)) return { value: true };
      if (FALSE.includes(n)) return { value: false };
      return { value: null, error: `${col.header}: use Sí o No` };
    }
    case 'enum': {
      const hit = (col.options ?? []).find((o) => norm(o) === norm(v));
      return hit ? { value: hit } : { value: null, error: `${col.header}: "${String(v)}" no es una opción válida (${(col.options ?? []).join(', ')})` };
    }
    default: {
      const s = (v instanceof Date ? v.toISOString().slice(0, 10) : String(v)).trim();
      return s.length > 2000 ? { value: null, error: `${col.header}: texto demasiado largo` } : { value: s };
    }
  }
}

/** Maps the header row to column keys by header text or key (accent/case insensitive). */
export function mapHeaders(headers: unknown[], columns: ImportColumn[]) {
  const byText = new Map(columns.flatMap((c) => [[norm(c.header), c.key], [norm(c.key), c.key]] as Array<[string, string]>));
  const index: Record<string, number> = {};
  headers.forEach((h, i) => {
    const key = byText.get(norm(cellValue(h)));
    if (key && index[key] === undefined) index[key] = i;
  });
  const missing = columns.filter((c) => c.required && index[c.key] === undefined).map((c) => c.header);
  return { index, missing };
}
