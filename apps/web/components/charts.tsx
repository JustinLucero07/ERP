'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';

export type ValueFormat = 'money' | 'number' | 'pct';
export const formatValue = (v: number | null | undefined, f: ValueFormat, compact = false) => {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  if (f === 'pct') return `${new Intl.NumberFormat('es-EC', { maximumFractionDigits: 1 }).format(v)} %`;
  const opts: Intl.NumberFormatOptions = compact && Math.abs(v) >= 10_000 ? { notation: 'compact', maximumFractionDigits: 1 } : { maximumFractionDigits: f === 'money' ? 2 : 2, minimumFractionDigits: f === 'money' ? 2 : 0 };
  return `${f === 'money' ? '$ ' : ''}${new Intl.NumberFormat('es-EC', opts).format(v)}`;
};
const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
/** "2026-03" → "mar 26"; other labels unchanged. */
export const shortLabel = (l: string) => (/^\d{4}-\d{2}$/.test(l) ? `${MONTHS[Number(l.slice(5)) - 1]} ${l.slice(2, 4)}` : l);

const niceMax = (v: number) => {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((m) => m >= v)!;
};

/**
 * Single-series bar chart: one validated hue, thin bars with 4px rounded data-ends on a zero baseline, 2px gaps, a recessive grid,
 * hover tooltip with a hit area taller than the bar, and a visually hidden table with the same numbers.
 */
export function BarChart({ points, format, title, height = 180, width = 600 }: { points: Array<{ label: string; value: number; link?: string }>; format: ValueFormat; title: string; height?: number; width?: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const router = useRouter();
  if (!points.length || points.every((p) => !p.value)) return <p className="py-8 text-center text-sm text-ink-faint">Todavía no hay movimientos en este período</p>;
  const W = width, H = height, padL = 80, padB = 22, padT = 8;
  const max = niceMax(Math.max(...points.map((p) => p.value), 0));
  const min = Math.min(0, ...points.map((p) => p.value));
  const span = max - min || 1;
  const y = (v: number) => padT + (H - padT - padB) * (1 - (v - min) / span);
  const slot = (W - padL) / points.length;
  const bw = Math.max(2, Math.min(36, slot - 2));
  const every = Math.ceil(points.length / 12);
  const ticks = [0, 0.5, 1].map((t) => min + t * span);
  const r = 4;
  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={`${title}: gráfico de barras`} onMouseLeave={() => setHover(null)}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={padL} x2={W} y1={y(t)} y2={y(t)} stroke="var(--color-line)" strokeWidth={1} />
            <text x={padL - 6} y={y(t) + 4} textAnchor="end" className="fill-ink-faint" fontSize={11}>{formatValue(t, format, true)}</text>
          </g>
        ))}
        {points.map((p, i) => {
          const x = padL + i * slot + (slot - bw) / 2;
          const top = y(Math.max(p.value, 0)), base = y(Math.min(p.value, 0)) ;
          const h = Math.max(base - top, p.value === 0 ? 0 : 1);
          const pos = p.value >= 0;
          const rr = Math.min(r, h, bw / 2);
          // rounded only at the data end (away from the zero baseline)
          const d = pos
            ? `M${x},${top + h} V${top + rr} Q${x},${top} ${x + rr},${top} H${x + bw - rr} Q${x + bw},${top} ${x + bw},${top + rr} V${top + h} Z`
            : `M${x},${top} V${top + h - rr} Q${x},${top + h} ${x + rr},${top + h} H${x + bw - rr} Q${x + bw},${top + h} ${x + bw},${top + h - rr} V${top} Z`;
          return (
            <g key={p.label} onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)} tabIndex={0}
              aria-label={`${shortLabel(p.label)}: ${formatValue(p.value, format)}${p.link ? '. Enter para ver el detalle' : ''}`} role={p.link ? 'link' : undefined}
              className={p.link ? 'cursor-pointer outline-none' : 'outline-none'} onClick={p.link ? () => router.push(p.link!) : undefined}
              onKeyDown={p.link ? (e) => { if (e.key === 'Enter') router.push(p.link!); } : undefined}>
              <rect x={padL + i * slot} y={padT} width={slot} height={H - padT - padB} fill="transparent" />
              {h > 0 && <path d={d} fill="var(--color-chart)" opacity={hover === null || hover === i ? 1 : 0.55} />}
              {i % every === 0 && <text x={x + bw / 2} y={H - 6} textAnchor="middle" className="fill-ink-faint" fontSize={11}>{shortLabel(p.label)}</text>}
            </g>
          );
        })}
        <line x1={padL} x2={W} y1={y(0)} y2={y(0)} stroke="var(--color-line-strong)" strokeWidth={1} />
      </svg>
      {hover !== null && (
        <div className="pointer-events-none absolute top-0 rounded-md border border-line bg-surface px-2 py-1 text-sm shadow-md"
          style={{ left: `${((padL + hover * slot + slot / 2) / W) * 100}%`, transform: 'translateX(-50%)' }}>
          <span className="text-ink-soft">{shortLabel(points[hover]!.label)}</span> <span className="num font-medium text-ink">{formatValue(points[hover]!.value, format)}</span>
          {points[hover]!.link && <span className="block text-xs text-primary">Clic para ver el detalle</span>}
        </div>
      )}
      <table className="sr-only"><caption>{title}</caption><tbody>{points.map((p) => <tr key={p.label}><th>{p.label}</th><td>{formatValue(p.value, format)}</td></tr>)}</tbody></table>
    </div>
  );
}

/** Headline number with the change against the previous period (arrow + words, not color alone). */
export function Kpi({ value, previous, format, caption }: { value: number | null; previous?: number | null; format: ValueFormat; caption?: string }) {
  const delta = previous !== undefined && previous !== null && previous !== 0 && value !== null ? ((value - previous) / Math.abs(previous)) * 100 : null;
  return (
    <div className="flex flex-col gap-1">
      <span className="num text-3xl font-semibold tracking-tight text-ink">{formatValue(useCountUp(value), format)}</span>
      {delta !== null && (
        <span className={cn('text-sm', delta >= 0 ? 'text-ok' : 'text-danger')}>
          {delta >= 0 ? '▲' : '▼'} {new Intl.NumberFormat('es-EC', { maximumFractionDigits: 1 }).format(Math.abs(delta))} % {delta >= 0 ? 'más' : 'menos'} que el período anterior
        </span>
      )}
      {caption && <span className="text-sm text-ink-soft">{caption}</span>}
    </div>
  );
}

/** Number that rolls up to its value once (500 ms, ease-out); immediate with "reduce motion". */
export function useCountUp(value: number | null): number | null {
  const [shown, setShown] = useState<number | null>(value === null ? null : 0);
  const from = useRef(0);
  useEffect(() => {
    if (value === null || typeof window === 'undefined' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) { setShown(value); return; }
    const start = performance.now(); const a = from.current; const b = value;
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - start) / 500);
      const e = 1 - (1 - k) ** 3;
      setShown(k < 1 ? a + (b - a) * e : b);
      if (k < 1) raf = requestAnimationFrame(step); else from.current = b;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return shown;
}
