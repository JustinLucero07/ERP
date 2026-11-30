'use client';
import { Bell, BookOpen, Briefcase, Building2, CheckSquare, BarChart3, ChevronsUpDown, Eye, Factory, FileCheck2, Home, Landmark, LogOut, Package, Receipt, Settings, ShoppingCart, SlidersHorizontal, Store, Users, Wrench, Building } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { get, post } from '@/lib/api';
import { formatDateTime } from '@/lib/utils';
import { useSession } from '@/lib/session';
import type { MenuItem } from '@/lib/types';
import { cn, companyColor, initials } from '@/lib/utils';

const ADMIN_GROUPS = ['settings', 'customize'];
const icons: Record<string, typeof Home> = { users: Users, settings: Settings, home: Home, approvals: CheckSquare, customize: SlidersHorizontal, inventory: Package, purchasing: ShoppingCart, sales: Receipt, einvoicing: FileCheck2, accounting: BookOpen, banking: Landmark, payroll: Briefcase, manufacturing: Factory, field: Wrench, optics: Eye, realEstate: Building, distribution: Store, reporting: BarChart3 };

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

function NavItem({ item, depth = 0 }: { item: MenuItem; depth?: number }) {
  const t = useTranslations();
  const pathname = usePathname();
  const Icon = item.icon ? icons[item.icon] ?? Building2 : null;
  if (item.children) {
    return (
      <div className="mt-4">
        <p className="px-2 pb-1 text-sm font-medium text-ink-faint">{t.has(item.label) ? t(item.label) : item.label}</p>
        {item.children.map((c) => <NavItem key={c.id} item={c} depth={depth + 1} />)}
      </div>
    );
  }
  const active = item.route === '/' ? pathname === '/' : pathname.startsWith(item.route ?? '#');
  return (
    <Link
      href={item.route ?? '#'}
      aria-current={active ? 'page' : undefined}
      className={cn('flex h-8 items-center gap-2 rounded-md px-2 text-base text-ink-soft hover:bg-ink/5 hover:text-ink', active && 'bg-surface font-medium text-ink shadow-[inset_0_0_0_1px_var(--color-line)]')}
    >
      {Icon && <Icon className="size-4" />}
      {t.has(item.label) ? t(item.label) : item.label}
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
        className="relative rounded p-1.5 text-ink-faint hover:bg-ink/5 hover:text-ink">
        <Bell className="size-4" />
        {unread > 0 && <span className="num absolute -top-0.5 -right-0.5 grid min-w-4 place-items-center rounded-full bg-danger px-1 text-[10px] font-semibold text-white">{unread > 99 ? '99+' : unread}</span>}
      </button>
      {open && (
        <div className="absolute bottom-full left-0 z-30 mb-2 w-96 rounded-md border border-line bg-surface shadow-lg">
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

export function Shell({ children }: { children: ReactNode }) {
  const { me, logout } = useSession();
  const menu = useQuery({ queryKey: ['menu', me.activeCompany?.id], queryFn: () => get<MenuItem[]>('/meta/menu') });
  const spine = companyColor(me.activeCompany?.id);

  return (
    <div className="flex min-h-dvh">
      <aside className="sticky top-0 flex h-dvh w-64 shrink-0 flex-col border-r border-line bg-paper" style={{ boxShadow: `inset 4px 0 0 ${spine}` }}>
        <div className="border-b border-line px-3 py-3 pl-4"><CompanySwitcher /></div>
        <nav className="flex-1 overflow-y-auto px-3 py-3 pl-4" aria-label="Navegación principal">
          <NavItem item={{ id: 'home', label: 'menu.home', icon: 'home', route: '/' }} />
          {/* day-to-day work first, administration last */}
          {[...(menu.data ?? [])].sort((a, b) => Number(ADMIN_GROUPS.includes(a.id)) - Number(ADMIN_GROUPS.includes(b.id))).map((item) => <NavItem key={item.id} item={item} />)}
        </nav>
        <div className="flex items-center gap-2 border-t border-line px-3 py-3 pl-4">
          <span className="grid size-7 place-items-center rounded-full bg-ink/10 text-xs font-semibold">{initials(me.user.fullName)}</span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">{me.user.fullName}</span>
            <span className="block truncate text-xs text-ink-faint">{me.user.email}</span>
          </span>
          <Notifications />
          <button type="button" onClick={() => void logout()} className="rounded p-1.5 text-ink-faint hover:bg-ink/5 hover:text-ink" aria-label="Cerrar sesión" title="Cerrar sesión">
            <LogOut className="size-4" />
          </button>
        </div>
      </aside>
      <main className="min-w-0 flex-1 px-8 py-6">{children}</main>
    </div>
  );
}
