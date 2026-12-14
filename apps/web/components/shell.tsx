'use client';
import { Bell, BookOpen, Bot, Briefcase, Building2, CheckSquare, BarChart3, ChevronRight, ChevronsUpDown, CornerDownRight, Eye, Factory, FileCheck2, Home, Landmark, LogOut, Menu, Package, Receipt, Search, Settings, ShoppingCart, SlidersHorizontal, Sparkles, Store, Users, Wrench, Building } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { get, post } from '@/lib/api';
import { formatDateTime } from '@/lib/utils';
import { useSession } from '@/lib/session';
import type { MenuItem } from '@/lib/types';
import { AssistantPanel } from '@/components/assistant/panel';
import { cn, companyColor, initials } from '@/lib/utils';

const ADMIN_GROUPS = ['settings', 'customize'];
const icons: Record<string, typeof Home> = { users: Users, settings: Settings, home: Home, approvals: CheckSquare, customize: SlidersHorizontal, inventory: Package, purchasing: ShoppingCart, sales: Receipt, einvoicing: FileCheck2, accounting: BookOpen, banking: Landmark, payroll: Briefcase, manufacturing: Factory, field: Wrench, optics: Eye, realEstate: Building, distribution: Store, reporting: BarChart3, assistant: Bot };

function CompanySwitcher() {
  const { me, switchCompany } = useSession();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const active = me.activeCompany;
  useEffect(() => {
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="listbox"
        className="flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left hover:bg-ink/5"
      >
        <span className="grid size-8 shrink-0 place-items-center rounded-md text-sm font-semibold text-white" style={{ background: companyColor(active?.id) }}>
          {active ? initials(active.tradeName ?? active.legalName) : '—'}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-base font-semibold">{active?.tradeName ?? active?.legalName ?? 'Sin empresa'}</span>
          <span className="num block truncate text-xs text-ink-faint">{active ? `RUC ${active.taxId}` : 'Cree o seleccione una empresa'}</span>
        </span>
        <ChevronsUpDown className="size-4 shrink-0 text-ink-faint" />
      </button>
      {open && me.companies.length > 0 && (
        <ul role="listbox" className="absolute inset-x-0 top-full z-20 mt-1 max-h-80 overflow-y-auto rounded-md border border-line bg-surface py-1 shadow-lg">
          {me.companies.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                role="option"
                aria-selected={c.id === active?.id}
                onClick={() => { setOpen(false); if (c.id !== active?.id) void switchCompany(c.id); }}
                className={cn('flex w-full items-center gap-2 px-3 py-2 text-left text-base hover:bg-paper', c.id === active?.id && 'font-semibold')}
              >
                <span className="size-2.5 shrink-0 rounded-full" style={{ background: companyColor(c.id) }} />
                <span className="truncate">{c.tradeName ?? c.legalName}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Sidebar entry; groups collapse and remember their state (the group of the current page always opens). */
function NavItem({ item }: { item: MenuItem }) {
  const t = useTranslations();
  const pathname = usePathname();
  const label = t.has(item.label) ? t(item.label) : item.label;
  const Icon = item.icon ? icons[item.icon] ?? Building2 : null;
  const containsActive = item.children?.some((c) => c.route && pathname.startsWith(c.route));
  const [open, setOpen] = useState(true);
  useEffect(() => {
    if (!item.children) return;
    const saved = localStorage.getItem(`nav:${item.id}`);
    setOpen(saved === null ? true : saved === '1');
  }, [item.id, item.children]);
  if (item.children) {
    const expanded = open || containsActive;
    return (
      <div className="mt-1">
        <button type="button" aria-expanded={expanded} onClick={() => { const v = !expanded; setOpen(v); localStorage.setItem(`nav:${item.id}`, v ? '1' : '0'); }}
          className={cn('group flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm font-medium text-ink-faint hover:bg-ink/5 hover:text-ink', containsActive && 'text-ink')}>
          {Icon && <Icon className="size-4" />}
          <span className="flex-1 truncate">{label}</span>
          <ChevronRight className={cn('size-3.5 transition-transform duration-150', expanded && 'rotate-90')} />
        </button>
        {expanded && <div className="mb-1 ml-[15px] border-l border-line pl-2">{item.children.map((c) => <NavItem key={c.id} item={c} />)}</div>}
      </div>
    );
  }
  const active = item.route === '/' ? pathname === '/' : pathname.startsWith(item.route ?? '#');
  return (
    <Link
      href={item.route ?? '#'}
      aria-current={active ? 'page' : undefined}
      className={cn('relative flex h-8 items-center gap-2 rounded-md px-2 text-base text-ink-soft hover:bg-ink/5 hover:text-ink',
        active && 'bg-surface font-medium text-ink shadow-[inset_0_0_0_1px_var(--color-line)] before:absolute before:inset-y-1.5 before:-left-[9px] before:w-[2px] before:rounded-full before:bg-primary')}
    >
      {Icon && <Icon className="size-4" />}
      <span className="truncate">{label}</span>
    </Link>
  );
}

interface Notification { id: string; title: string; body: string | null; link: string | null; readAt: string | null; createdAt: string }

/** Bell with unread count; polls every 30 s. */
function Notifications() {
  const { me } = useSession();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const company = me.activeCompany?.id;
  const count = useQuery({ queryKey: ['notif-count', company], queryFn: () => get<{ unread: number }>('/notifications/count'), refetchInterval: 30_000, enabled: !!company });
  const list = useQuery({ queryKey: ['notif-list', company], queryFn: () => get<Notification[]>('/notifications'), enabled: open });
  useEffect(() => {
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  const unread = count.data?.unread ?? 0;
  const read = async (n?: Notification) => {
    await post(n ? `/notifications/${n.id}/read` : '/notifications/read-all');
    await count.refetch();
    await list.refetch();
  };
  if (!company) return null;
  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-label={`Notificaciones${unread ? ` (${unread} sin leer)` : ''}`}
        className="relative grid size-9 place-items-center rounded-md text-ink-soft hover:bg-ink/5 hover:text-ink">
        <Bell className="size-4" />
        {unread > 0 && <span className="num absolute -top-0.5 -right-0.5 grid min-w-4 place-items-center rounded-full bg-danger px-1 text-[10px] font-semibold text-white">{unread > 99 ? '99+' : unread}</span>}
      </button>
      {open && (
        <div className="absolute top-full right-0 z-30 mt-2 w-96 max-w-[calc(100vw-2rem)] rounded-md border border-line bg-surface shadow-lg">
          <div className="flex items-center justify-between border-b border-line px-3 py-2">
            <span className="text-sm font-semibold">Notificaciones</span>
            {unread > 0 && <button type="button" className="text-sm text-primary hover:underline" onClick={() => void read()}>Marcar todo como leído</button>}
          </div>
          <ul className="max-h-96 overflow-y-auto">
            {!list.data?.length && <li className="px-3 py-6 text-center text-sm text-ink-faint">No tiene notificaciones.</li>}
            {list.data?.map((n) => (
              <li key={n.id} className={cn('border-b border-line last:border-0', !n.readAt && 'bg-primary-wash/40')}>
                <Link href={n.link ?? '#'} onClick={() => { void read(n); setOpen(false); }} className="block px-3 py-2 hover:bg-paper">
                  <span className="block text-sm font-medium">{n.title}</span>
                  {n.body && <span className="block text-sm text-ink-soft">{n.body}</span>}
                  <span className="num block text-xs text-ink-faint">{formatDateTime(n.createdAt)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Ctrl+K: jump to any screen of the menu, or ask the assistant. */
function CommandPalette({ open, onClose, items, onAsk }: { open: boolean; onClose(): void; items: Array<{ label: string; group: string; route: string }>; onAsk(q: string): void }) {
  const router = useRouter();
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (open) { setQ(''); setSel(0); setTimeout(() => ref.current?.focus(), 10); } }, [open]);
  const norm = (v: string) => v.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const words = norm(q).split(/\s+/).filter(Boolean);
  const results = items.filter((i) => words.every((w) => norm(`${i.label} ${i.group}`).includes(w))).slice(0, 8);
  const options = [...results.map((r) => ({ kind: 'go' as const, ...r })), ...(q.trim().length > 2 ? [{ kind: 'ask' as const, label: q.trim(), group: 'Asistente', route: '' }] : [])];
  const pick = (o: (typeof options)[number]) => { onClose(); if (o.kind === 'go') router.push(o.route); else onAsk(o.label); };
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-ink/30 px-4 pt-[12vh]" onMouseDown={onClose}>
      <div role="dialog" aria-label="Buscar" className="palette w-full max-w-xl overflow-hidden rounded-xl border border-line bg-surface shadow-2xl" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-line px-4">
          <Search className="size-4 text-ink-faint" />
          <input ref={ref} autoFocus value={q} onChange={(e) => { setQ(e.target.value); setSel(0); }} placeholder="Ir a una pantalla o preguntar al asistente…" aria-label="Buscar"
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose();
              else if (e.key === 'ArrowDown') { e.preventDefault(); setSel((v) => Math.min(v + 1, options.length - 1)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((v) => Math.max(v - 1, 0)); }
              else if (e.key === 'Enter' && options[sel]) { e.preventDefault(); pick(options[sel]!); }
            }}
            className="h-12 flex-1 bg-transparent text-lg outline-none placeholder:text-ink-faint" />
          <kbd className="rounded border border-line px-1.5 py-0.5 text-xs text-ink-faint">Esc</kbd>
        </div>
        <ul className="max-h-80 overflow-y-auto p-2">
          {!options.length && <li className="px-3 py-6 text-center text-base text-ink-faint">Escriba el nombre de una pantalla, por ejemplo «facturas» o «kardex».</li>}
          {options.map((o, i) => (
            <li key={`${o.kind}-${o.route}-${o.label}`}>
              <button type="button" onMouseEnter={() => setSel(i)} onClick={() => pick(o)}
                className={cn('flex w-full items-center gap-3 rounded-md px-3 py-2 text-left', i === sel && 'bg-primary-wash')}>
                {o.kind === 'ask' ? <Sparkles className="size-4 text-primary" /> : <CornerDownRight className="size-4 text-ink-faint" />}
                <span className="flex-1 truncate text-base">{o.kind === 'ask' ? <>Preguntar: <span className="font-medium">«{o.label}»</span></> : o.label}</span>
                <span className="text-sm text-ink-faint">{o.group}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const { me, logout, can } = useSession();
  const t = useTranslations();
  const pathname = usePathname();
  const menu = useQuery({ queryKey: ['menu', me.activeCompany?.id], queryFn: () => get<MenuItem[]>('/meta/menu') });
  const spine = companyColor(me.activeCompany?.id);
  const [assistant, setAssistant] = useState(false);
  const [palette, setPalette] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [pendingQuestion, setPendingQuestion] = useState<string | null>(null);
  const canAsk = can('assistant.chat.use');
  useEffect(() => setDrawer(false), [pathname]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette((v) => !v); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'j' && canAsk) { e.preventDefault(); setAssistant((v) => !v); }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [canAsk]);
  const label = (l: string) => (t.has(l) ? t(l) : l);
  const flat = (menu.data ?? []).flatMap((g) => (g.children ?? [g]).filter((c) => c.route).map((c) => ({ label: label(c.label), group: g.children ? label(g.label) : '', route: c.route! })));
  const sorted = [...(menu.data ?? [])].sort((a, b) => Number(ADMIN_GROUPS.includes(a.id)) - Number(ADMIN_GROUPS.includes(b.id)));

  const sidebar = (
    <>
      <div className="border-b border-line px-3 py-3 pl-4"><CompanySwitcher /></div>
      <nav className="flex-1 overflow-y-auto px-3 py-3 pl-4" aria-label="Navegación principal">
        <NavItem item={{ id: 'home', label: 'menu.home', icon: 'home', route: '/' }} />
        {/* day-to-day work first, administration last */}
        {sorted.map((item) => <NavItem key={item.id} item={item} />)}
      </nav>
      <div className="flex items-center gap-2 border-t border-line px-3 py-3 pl-4">
        <span className="grid size-8 place-items-center rounded-full bg-primary-wash text-xs font-semibold text-primary">{initials(me.user.fullName)}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{me.user.fullName}</span>
          <span className="block truncate text-xs text-ink-faint">{me.user.email}</span>
        </span>
        <button type="button" onClick={() => void logout()} className="rounded p-1.5 text-ink-faint hover:bg-ink/5 hover:text-ink" aria-label="Cerrar sesión" title="Cerrar sesión">
          <LogOut className="size-4" />
        </button>
      </div>
    </>
  );

  return (
    <div className="flex min-h-dvh">
      <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col border-r border-line bg-paper lg:flex" style={{ boxShadow: `inset 4px 0 0 ${spine}` }}>{sidebar}</aside>
      {drawer && (
        <div className="fixed inset-0 z-40 lg:hidden" onMouseDown={() => setDrawer(false)}>
          <div className="absolute inset-0 bg-ink/30" />
          <aside className="drawer absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col bg-paper shadow-2xl" style={{ boxShadow: `inset 4px 0 0 ${spine}` }} onMouseDown={(e) => e.stopPropagation()}>{sidebar}</aside>
        </div>
      )}
      <div className={cn('flex min-w-0 flex-1 flex-col transition-[padding] duration-200', assistant && 'xl:pr-[440px]')}>
        <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-line bg-paper/85 px-4 backdrop-blur supports-[backdrop-filter]:bg-paper/70 lg:px-8">
          <button type="button" className="grid size-9 place-items-center rounded-md text-ink-soft hover:bg-ink/5 lg:hidden" aria-label="Abrir menú" onClick={() => setDrawer(true)}><Menu className="size-5" /></button>
          <button type="button" onClick={() => setPalette(true)}
            className="flex h-9 w-full max-w-md items-center gap-2 rounded-md border border-line bg-surface px-3 text-left text-base text-ink-faint shadow-[0_1px_0_rgb(29_39_51/0.03)] hover:border-line-strong">
            <Search className="size-4" /><span className="flex-1 truncate">Buscar pantalla o preguntar…</span>
            <kbd className="hidden rounded border border-line px-1.5 text-xs sm:inline">Ctrl K</kbd>
          </button>
          <div className="ml-auto flex items-center gap-1">
            {canAsk && (
              <button type="button" onClick={() => setAssistant((v) => !v)} aria-pressed={assistant} title="Asistente (Ctrl J)"
                className={cn('flex h-9 items-center gap-2 rounded-md px-3 text-base font-medium transition-colors', assistant ? 'bg-primary text-white' : 'text-primary hover:bg-primary-wash')}>
                <Sparkles className="size-4" /><span className="hidden sm:inline">Asistente</span>
              </button>
            )}
            <Notifications />
          </div>
        </header>
        <main className="min-w-0 flex-1 px-4 py-6 lg:px-8">{children}</main>
      </div>
      <AssistantPanel open={assistant} onClose={() => setAssistant(false)} initialQuestion={pendingQuestion} onConsumed={() => setPendingQuestion(null)} />
      <CommandPalette open={palette} onClose={() => setPalette(false)} items={flat} onAsk={(q) => { setPendingQuestion(q); setAssistant(true); }} />
    </div>
  );
}
