'use client';
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { put } from './api';
import { THEME_KEY as KEY } from './theme-boot';

export type ThemeChoice = 'light' | 'dark' | 'system';
const listeners = new Set<() => void>();

const stored = (): ThemeChoice => {
  if (typeof window === 'undefined') return 'system';
  const v = localStorage.getItem(KEY);
  return v === 'light' || v === 'dark' ? v : 'system';
};
const systemDark = () => typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches;

/** Writes the effective theme on <html data-theme>; the inline script in the layout does the same before the first paint. */
export function applyTheme(choice: ThemeChoice) {
  const dark = choice === 'dark' || (choice === 'system' && systemDark());
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0f151b' : '#f5f7f9');
}

/** Adopts the theme saved on the server (another device changed it) without saving it back. */
export function adoptTheme(choice: ThemeChoice) {
  if (choice === stored()) return;
  localStorage.setItem(KEY, choice);
  applyTheme(choice);
  listeners.forEach((l) => l());
}

/**
 * Theme of the user: light, dark or the system's. Saved in the browser (instant) and in the user's preferences
 * (follows them to other devices).
 */
export function useTheme() {
  const choice = useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, stored, () => 'system' as ThemeChoice);
  useEffect(() => {
    if (choice !== 'system') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const on = () => applyTheme('system');
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [choice]);
  const setTheme = useCallback((next: ThemeChoice, sync = true) => {
    localStorage.setItem(KEY, next);
    // colors glide for a moment, then transitions are removed so they never slow down normal rendering
    document.documentElement.classList.add('theme-anim');
    applyTheme(next);
    window.setTimeout(() => document.documentElement.classList.remove('theme-anim'), 260);
    listeners.forEach((l) => l());
    if (sync) void put('/me/preferences/theme', { value: next }).catch(() => undefined);
  }, []);
  const dark = choice === 'dark' || (choice === 'system' && systemDark());
  return { choice, dark, setTheme };
}

/** The company's brand color drives the primary family; the wash mixes with the surface, so it works in both themes. */
export function applyBrand(color: string | null | undefined) {
  const root = document.documentElement.style;
  const props = ['--color-primary', '--color-primary-strong', '--color-primary-wash', '--color-chart'];
  if (!color || !/^#[0-9a-fA-F]{6}$/.test(color)) { props.forEach((p) => root.removeProperty(p)); return; }
  root.setProperty('--color-primary', color);
  root.setProperty('--color-primary-strong', `color-mix(in oklab, ${color} 80%, black)`);
  root.setProperty('--color-primary-wash', `color-mix(in oklab, ${color} 14%, var(--color-surface))`);
  root.setProperty('--color-chart', color);
}

/** Readable text (white or near-black) on top of a color, by its relative luminance. */
export function onColor(hex: string): string {
  const n = Number.parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  const lum = 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!;
  return lum > 0.4 ? '#1d2733' : '#ffffff';
}
