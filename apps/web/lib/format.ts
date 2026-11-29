/** Number formatting for documents (es-EC: 1.234,56). Values arrive as decimal strings from the API. */
const nf = (min: number, max: number) => new Intl.NumberFormat('es-EC', { minimumFractionDigits: min, maximumFractionDigits: max });
const money2 = nf(2, 2);
const qtyFmt = nf(0, 6);

export const fmtMoney = (v: string | number | null | undefined) => (v === null || v === undefined || v === '' ? '—' : money2.format(Number(v)));
export const fmtQty = (v: string | number | null | undefined) => (v === null || v === undefined || v === '' ? '—' : qtyFmt.format(Number(v)));
export const fmtCost = (v: string | number | null | undefined) => (v === null || v === undefined || v === '' ? '—' : nf(2, 6).format(Number(v)));
