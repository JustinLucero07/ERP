/**
 * Document number patterns. Tokens:
 *   {branch} branch code · {point} emission point · {yyyy} {yy} {mm} {dd} document date · {seq} or {seq:N} sequence padded to N.
 * Example (Ecuador): "{branch}-{point}-{seq:9}" -> "001-002-000000123".
 */
const TOKEN_RE = /\{(branch|point|yyyy|yy|mm|dd|seq(?::(\d{1,2}))?)\}/g;

export interface NumberContext {
  seq: number;
  date: string; // YYYY-MM-DD
  branchCode?: string | null;
  emissionPoint?: string | null;
}

export function validatePattern(pattern: string): string | null {
  const seqTokens = pattern.match(/\{seq(?::\d{1,2})?\}/g) ?? [];
  if (seqTokens.length !== 1) return 'El patrón debe contener exactamente un {seq} o {seq:N}';
  const unknown = pattern.replace(TOKEN_RE, '').match(/\{[^}]*\}/g);
  if (unknown) return `Marcadores desconocidos: ${unknown.join(', ')}`;
  if (pattern.length > 60) return 'El patrón es demasiado largo';
  return null;
}

export function formatNumber(pattern: string, ctx: NumberContext): string {
  const [yyyy, mm, dd] = ctx.date.split('-');
  return pattern.replace(TOKEN_RE, (_, token: string, pad?: string) => {
    switch (token) {
      case 'branch': return ctx.branchCode ?? '';
      case 'point': return ctx.emissionPoint ?? '';
      case 'yyyy': return yyyy!;
      case 'yy': return yyyy!.slice(2);
      case 'mm': return mm!;
      case 'dd': return dd!;
      default: return String(ctx.seq).padStart(pad ? Number(pad) : 1, '0');
    }
  });
}
