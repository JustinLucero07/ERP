/**
 * Bank statement ↔ book movement matching (pure). One-to-one, same amount to the cent, within `toleranceDays`.
 * Preference: matching reference / check number, then the closest date. A matching reference or check number widens the
 * window to `referenceToleranceDays` (checks are often cashed weeks after they are written).
 */
export interface StatementItem { id: string; date: string; amount: string; reference?: string | null; description?: string | null }
export interface BookItem { id: string; date: string; amount: string; reference?: string | null; checkNumber?: string | null }

const cents = (v: string) => Math.round(Number(v) * 100);
const days = (a: string, b: string) => Math.abs((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);
const norm = (v?: string | null) => (v ?? '').replace(/\s+/g, '').toUpperCase();

function refMatches(line: StatementItem, mv: BookItem): boolean {
  const keys = [norm(mv.reference), norm(mv.checkNumber)].filter((k) => k.length >= 3);
  if (!keys.length) return false;
  const hay = `${norm(line.reference)}|${norm(line.description)}`;
  return keys.some((k) => hay.includes(k));
}

export function autoMatch(lines: StatementItem[], book: BookItem[], toleranceDays = 7, referenceToleranceDays = 90): Array<{ lineId: string; movementId: string }> {
  const used = new Set<string>();
  const out: Array<{ lineId: string; movementId: string }> = [];
  // lines with a reference first, so they get their exact partner before a same-amount neighbour does
  const ordered = [...lines].sort((a, b) => Number(Boolean(norm(b.reference))) - Number(Boolean(norm(a.reference))) || a.date.localeCompare(b.date));
  for (const l of ordered) {
    const candidates = book.filter((m) => !used.has(m.id) && cents(m.amount) === cents(l.amount)
      && (days(m.date, l.date) <= toleranceDays || (refMatches(l, m) && days(m.date, l.date) <= referenceToleranceDays)));
    if (!candidates.length) continue;
    candidates.sort((a, b) => Number(refMatches(l, b)) - Number(refMatches(l, a)) || days(a.date, l.date) - days(b.date, l.date) || a.date.localeCompare(b.date));
    const best = candidates[0]!;
    used.add(best.id);
    out.push({ lineId: l.id, movementId: best.id });
  }
  return out;
}
