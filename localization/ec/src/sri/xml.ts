/**
 * Minimal XML writer that emits documents directly in Canonical XML form (C14N 1.0): no insignificant
 * whitespace, explicit end tags, sorted attributes, C14N escaping. Because the string IS the canonical form,
 * digests for the XAdES signature can be computed over it without a canonicalization library.
 */
export type Node = string | null | undefined | false | Node[];

export const escText = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r/g, '&#xD;');
export const escAttr = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;').replace(/\t/g, '&#x9;').replace(/\n/g, '&#xA;').replace(/\r/g, '&#xD;');

const flatten = (n: Node): string => (Array.isArray(n) ? n.map(flatten).join('') : n ? n : '');

/** Element with attributes (namespace declarations first, then attributes, each group sorted as C14N requires). */
export function el(name: string, attrs: Record<string, string> | null, ...children: Node[]): string {
  const entries = Object.entries(attrs ?? {});
  const ns = entries.filter(([k]) => k === 'xmlns' || k.startsWith('xmlns:')).sort(([a], [b]) => a.localeCompare(b));
  const plain = entries.filter(([k]) => !(k === 'xmlns' || k.startsWith('xmlns:'))).sort(([a], [b]) => a.localeCompare(b));
  const attrStr = [...ns, ...plain].map(([k, v]) => ` ${k}="${escAttr(v)}"`).join('');
  return `<${name}${attrStr}>${flatten(children)}</${name}>`;
}

/** Leaf element with escaped text; omitted when the value is null/undefined/''. */
export const leaf = (name: string, value: string | number | null | undefined): string =>
  value === null || value === undefined || value === '' ? '' : `<${name}>${escText(String(value))}</${name}>`;

/** SRI text fields only accept a limited character set; remove control characters and collapse spaces. */
export const clean = (v: string | null | undefined, max = 300) => (v ?? '').replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
