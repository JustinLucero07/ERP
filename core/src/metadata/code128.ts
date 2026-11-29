/**
 * Code 128 barcode as inline SVG (no dependencies). Digit runs use set C (two digits per symbol), anything else set B.
 * Used by print templates, e.g. the 49-digit access key on Ecuadorian RIDEs.
 */
export const CODE128_PATTERNS = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213', '221312', '231212', '112232', '122132', '122231', '113222',
  '123122', '123221', '223211', '221132', '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211', '212123', '212321',
  '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313', '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121',
  '313121', '211331', '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111', '314111', '221411', '431111', '111224',
  '111422', '121124', '121421', '141122', '141221', '112214', '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141', '214121', '412121', '111143', '111341', '131141', '114113',
  '114311', '411113', '411311', '113141', '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
];
const START_B = 104, START_C = 105, CODE_B = 100, CODE_C = 99, STOP = 106;

/** Symbol values (without checksum/stop). */
export function code128Values(text: string): number[] {
  const values: number[] = [];
  let i = 0;
  let set: 'B' | 'C' | null = null;
  const digitRun = (from: number) => { let n = 0; while (from + n < text.length && /\d/.test(text[from + n]!)) n++; return n; };
  while (i < text.length) {
    const run = digitRun(i);
    if (run >= 4 || (set === 'C' && run >= 2)) {
      const pairs = Math.floor(run / 2);
      values.push(set === null ? START_C : set === 'C' ? -1 : CODE_C);
      set = 'C';
      for (let k = 0; k < pairs; k++, i += 2) values.push(Number(text.slice(i, i + 2)));
      continue;
    }
    const code = text.charCodeAt(i);
    if (code < 32 || code > 126) throw new Error('Code128: carácter no soportado');
    if (set !== 'B') values.push(set === null ? START_B : CODE_B);
    set = 'B';
    values.push(code - 32);
    i++;
  }
  return values.filter((v) => v >= 0);
}

export function code128Svg(text: string, opts: { height?: number; moduleWidth?: number } = {}): string {
  const values = code128Values(text);
  const checksum = values.reduce((acc, v, idx) => acc + (idx === 0 ? v : v * idx), 0) % 103;
  const all = [...values, checksum, STOP];
  const mw = opts.moduleWidth ?? 1;
  const h = opts.height ?? 40;
  let x = 10 * mw;
  const bars: string[] = [];
  for (const v of all) {
    const pattern = CODE128_PATTERNS[v]!;
    for (let k = 0; k < pattern.length; k++) {
      const w = Number(pattern[k]) * mw;
      if (k % 2 === 0) bars.push(`<rect x="${x}" y="0" width="${w}" height="${h}"/>`);
      x += w;
    }
  }
  const width = x + 10 * mw;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${h}" width="${width}" height="${h}" preserveAspectRatio="none" fill="#000">${bars.join('')}</svg>`;
}
