'use client';
import { Bell, BookOpen, Bot, Briefcase, Building2, CheckSquare, BarChart3, ChevronRight, ChevronsUpDown, CornerDownRight, Download, Eye, Factory, FileCheck2, FileText, Home, Landmark, LogOut, Menu, Moon, Package, Plus, Receipt, Search, Settings, ShoppingCart, SlidersHorizontal, Sparkles, Store, Sun, UserRound, Users, Wrench, Building } from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { get, post } from '@/lib/api';
import { formatDateTime } from '@/lib/utils';
import { useSession } from '@/lib/session';
import type { MenuItem } from '@/lib/types';
import { useInstallApp } from '@/lib/pwa';
import { useTheme } from '@/lib/theme';

// the assistant loads on first use: it is not needed to paint the screen
const AssistantPanel = dynamic(() => import('@/components/assistant/panel').then((m) => m.AssistantPanel), { ssr: false });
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

interface SearchGroup { code: string; label: string; hits: Array<{ id: string; title: string; subtitle?: string | null; link: string }> }
interface PaletteAction { id: string; label: string; hint?: string; icon: typeof Home; keywords: string; run(): void }
type PaletteOption =
  | { kind: 'action'; key: string; label: string; group: string; icon: typeof Home; run(): void }
  | { kind: 'go'; key: string; label: string; group: string; route: string }
  | { kind: 'hit'; key: string; label: string; group: string; subtitle?: string | null; route: string }
  | { kind: 'ask'; key: string; label: string; group: string };

const normText = (v: string) => v.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/**
 * Ctrl+K: actions ("nueva factura", "tema oscuro"), screens of the menu, records of every module (global search,
 * each with its permission) and, as the last option, asking the assistant.
 */
function CommandPalette({ open, onClose, items, actions, onAsk }: { open: boolean; onClose(): void; items: Array<{ label: string; group: string; route: string }>; actions: PaletteAction[]; onAsk(q: string): void }) {
  const router = useRouter();
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [sel, setSel] = useState(0);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (open) { setQ(''); setDebounced(''); setSel(0); setTimeout(() => ref.current?.focus(), 10); } }, [open]);
  useEffect(() => { const t = setTimeout(() => setDebounced(q.trim()), 180); return () => clearTimeout(t); }, [q]);
  const search = useQuery({ queryKey: ['global-search', debounced], queryFn: () => get<SearchGroup[]>('/search', { q: debounced }), enabled: open && debounced.length >= 2, staleTime: 30_000 });
  const words = normText(q).split(/\s+/).filter(Boolean);
  const match = (text: string) => words.every((w) => normText(text).includes(w));
  const options: PaletteOption[] = [
    ...actions.filter((a) => (words.length ? match(`${a.label} ${a.keywords}`) : true)).slice(0, words.length ? 4 : 6)
      .map((a) => ({ kind: 'action' as const, key: `a-${a.id}`, label: a.label, group: 'Acciones', icon: a.icon, run: a.run })),
    ...(words.length ? items.filter((i) => match(`${i.label} ${i.group}`)).slice(0, 6).map((i) => ({ kind: 'go' as const, key: `g-${i.route}`, label: i.label, group: i.group || 'Pantallas', route: i.route })) : []),
    ...(search.data ?? []).flatMap((g) => g.hits.map((h) => ({ kind: 'hit' as const, key: `h-${g.code}-${h.id}`, label: h.title, subtitle: h.subtitle, group: g.label, route: h.link }))),
    ...(q.trim().length > 2 ? [{ kind: 'ask' as const, key: 'ask', label: q.trim(), group: 'Asistente' }] : []),
  ];
  const pick = (o: PaletteOption) => {
    onClose();
    if (o.kind === 'action') o.run();
    else if (o.kind === 'ask') onAsk(o.label);
    else router.push(o.route);
  };
  if (!open) return null;
  const active = options[Math.min(sel, options.length - 1)];
  let lastGroup = '';
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-ink/30 px-4 pt-[12vh]" onMouseDown={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Buscar o ejecutar" className="palette w-full max-w-xl overflow-hidden rounded-xl border border-line bg-surface shadow-2xl" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-line px-4">
          <Search className="size-4 text-ink-faint" />
          <input ref={ref} autoFocus value={q} onChange={(e) => { setQ(e.target.value); setSel(0); }} placeholder="Buscar clientes, productos, facturas, pantallas o escribir una acción…"
            role="combobox" aria-expanded="true" aria-controls="palette-list" aria-activedescendant={active ? `opt-${active.key}` : undefined} aria-autocomplete="list"
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose();
              else if (e.key === 'ArrowDown') { e.preventDefault(); setSel((v) => Math.min(v + 1, options.length - 1)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((v) => Math.max(v - 1, 0)); }
              else if (e.key === 'Enter' && active) { e.preventDefault(); pick(active); }
            }}
            className="h-12 flex-1 bg-transparent text-lg outline-none placeholder:text-ink-faint" />
          {search.isFetching && <span className="size-3.5 animate-spin rounded-full border-2 border-line border-t-primary" aria-hidden />}
          <kbd className="rounded border border-line px-1.5 py-0.5 text-xs text-ink-faint">Esc</kbd>
        </div>
        <ul id="palette-list" role="listbox" aria-label="Resultados" className="max-h-[60vh] overflow-y-auto p-2">
          {!options.length && <li className="px-3 py-6 text-center text-base text-ink-faint">{debounced.length >= 2 && search.isFetching ? 'Buscando…' : 'Sin resultados. Pruebe con el nombre de un cliente, un producto o un número de factura.'}</li>}
          {options.map((o, i) => {
            const header = o.group !== lastGroup ? o.group : null;
            lastGroup = o.group;
            const Icon = o.kind === 'action' ? o.icon : o.kind === 'ask' ? Sparkles : o.kind === 'hit' ? FileText : CornerDownRight;
            return (
              <li key={o.key} role="presentation">
                {header && <div className="px-3 pt-2 pb-1 text-xs font-medium tracking-wide text-ink-faint uppercase">{header}</div>}
                <button type="button" id={`opt-${o.key}`} role="option" aria-selected={o === active} tabIndex={-1} onMouseEnter={() => setSel(i)} onClick={() => pick(o)}
                  className={cn('flex w-full items-center gap-3 rounded-md px-3 py-2 text-left', o === active && 'bg-primary-wash')}>
                  <Icon className={cn('size-4 shrink-0', o.kind === 'ask' || o.kind === 'action' ? 'text-primary' : 'text-ink-faint')} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-base">{o.kind === 'ask' ? <>Preguntar al asistente: <span className="font-medium">«{o.label}»</span></> : o.label}</span>
                    {o.kind === 'hit' && o.subtitle && <span className="num block truncate text-sm text-ink-faint">{o.subtitle}</span>}
                  </span>
                  {o === active && <kbd className="hidden rounded border border-line px-1.5 text-xs text-ink-faint sm:inline">Enter</kbd>}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

/** User block at the bottom of the sidebar: account, theme and sign-out. */
function UserMenu() {
  const { me, logout } = useSession();
  const { dark, setTheme } = useTheme();
  return (
    <div className="flex items-center gap-1 border-t border-line px-3 py-3 pl-4">
      <Link href="/account" className="flex min-w-0 flex-1 items-center gap-2 rounded-md p-1 hover:bg-ink/5" title="Mi cuenta">
        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-primary-wash text-xs font-semibold text-primary">{initials(me.user.fullName)}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{me.user.fullName}</span>
          <span className="block truncate text-xs text-ink-faint">{me.user.email}</span>
        </span>
      </Link>
      <button type="button" onClick={() => setTheme(dark ? 'light' : 'dark')} className="rounded p-1.5 text-ink-faint hover:bg-ink/5 hover:text-ink" aria-label={dark ? 'Usar tema claro' : 'Usar tema oscuro'} title={dark ? 'Tema claro' : 'Tema oscuro'}>
        {dark ? <Sun className="size-4" /> : <Moon className="size-4" />}
      </button>
      <button type="button" onClick={() => void logout()} className="rounded p-1.5 text-ink-faint hover:bg-ink/5 hover:text-ink" aria-label="Cerrar sesión" title="Cerrar sesión">
        <LogOut className="size-4" />
      </button>
    </div>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const { me, can } = useSession();
  const router = useRouter();
  const { dark, setTheme } = useTheme();
  const installApp = useInstallApp();
  const t = useTranslations();
  const pathname = usePathname();
  const menu = useQuery({ queryKey: ['menu', me.activeCompany?.id], queryFn: () => get<MenuItem[]>('/meta/menu') });
  const spine = companyColor(me.activeCompany?.id);
  const [assistant, setAssistant] = useState(false);
  const [palette, setPalette] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [pendingQuestion, setPendingQuestion] = useState<string | null>(null);
  // loaded on first use and then kept mounted, so closing the panel does not lose the conversation
  const [assistantUsed, setAssistantUsed] = useState(false);
  useEffect(() => { if (assistant || pendingQuestion) setAssistantUsed(true); }, [assistant, pendingQuestion]);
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
  const go = (route: string) => () => router.push(route);
  const actions: PaletteAction[] = [
    ...(can('sales.invoice.write') && me.modules.includes('sales') ? [{ id: 'new-invoice', label: 'Nueva factura de venta', icon: Plus, keywords: 'crear emitir facturar vender', run: go('/sales/invoices?id=new') }] : []),
    ...(can('core.party.write') ? [{ id: 'new-party', label: 'Nuevo cliente o proveedor', icon: Plus, keywords: 'crear tercero cliente proveedor', run: go('/parties?id=new') }] : []),
    ...(can('inventory.product.write') && me.modules.includes('inventory') ? [{ id: 'new-product', label: 'Nuevo producto o servicio', icon: Plus, keywords: 'crear producto servicio articulo', run: go('/inventory/products?id=new') }] : []),
    ...(can('purchasing.invoice.write') && me.modules.includes('purchasing') ? [{ id: 'new-purchase', label: 'Registrar factura de proveedor', icon: Plus, keywords: 'crear compra gasto proveedor', run: go('/purchasing/invoices?id=new') }] : []),
    { id: 'theme', label: dark ? 'Usar tema claro' : 'Usar tema oscuro', icon: dark ? Sun : Moon, keywords: 'tema oscuro claro modo noche apariencia', run: () => setTheme(dark ? 'light' : 'dark') },
    { id: 'account', label: 'Mi cuenta', icon: UserRound, keywords: 'perfil contraseña seguridad dos pasos sesiones', run: go('/account') },
    ...(installApp.available ? [{ id: 'install', label: 'Instalar aplicación', icon: Download, keywords: 'instalar app escritorio celular', run: () => void installApp.install() }] : []),
  ];

  const sidebar = (
    <>
      <div className="border-b border-line px-3 py-3 pl-4"><CompanySwitcher /></div>
      <nav className="flex-1 overflow-y-auto px-3 py-3 pl-4" aria-label="Navegación principal">
        <NavItem item={{ id: 'home', label: 'menu.home', icon: 'home', route: '/' }} />
        {/* day-to-day work first, administration last */}
        {sorted.map((item) => <NavItem key={item.id} item={item} />)}
      </nav>
      <UserMenu />
    </>
  );

  return (
    <div className="flex min-h-dvh">
      <a href="#main" className="skip-link">Saltar al contenido</a>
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
        <main id="main" tabIndex={-1} key={pathname} className="page-enter min-w-0 flex-1 px-4 py-6 outline-none lg:px-8">{children}</main>
      </div>
      {assistantUsed && <AssistantPanel open={assistant} onClose={() => setAssistant(false)} initialQuestion={pendingQuestion} onConsumed={() => setPendingQuestion(null)} />}
      <CommandPalette open={palette} onClose={() => setPalette(false)} items={flat} actions={actions} onAsk={(q) => { setPendingQuestion(q); setAssistant(true); }} />
    </div>
  );
}
