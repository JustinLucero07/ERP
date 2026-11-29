import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs));

/**
 * Stable identity color per company (hue from its id). It tints the sidebar spine and the company switcher so the
 * user always knows in which company they are recording — the costliest mistake in a multi-company ERP.
 */
export function companyHue(id: string | null | undefined): number {
  if (!id) return 210;
  let h = 0;
  for (const ch of id.replace(/-/g, '')) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return h;
}
export const companyColor = (id: string | null | undefined, l = 42) => `hsl(${companyHue(id)} 55% ${l}%)`;

export const initials = (name: string) =>
  name.split(/\s+/).filter((w) => /^[A-Za-zÁÉÍÓÚÑáéíóúñ]/.test(w)).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');

export const formatDateTime = (iso: string) =>
  new Intl.DateTimeFormat('es-EC', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Guayaquil' }).format(new Date(iso));

export const formatDate = (d: string) => {
  const [y, m, day] = d.split('-');
  return `${day}/${m}/${y}`;
};

export const todayISO = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Guayaquil' }).format(new Date());

/** Minimal permission check on the client (UI only — the API enforces it for real). */
export function can(grants: { permission: string }[], required: string): boolean {
  return grants.some(({ permission: g }) => g === '*' || g === required || (g.endsWith('.*') && required.startsWith(g.slice(0, -1))));
}
