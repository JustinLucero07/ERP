'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { get, hasAccessToken, post, refreshSession, setAccessToken, setSessionLostHandler } from './api';
import type { Me } from './types';
import { can as canFn } from './utils';
import { adoptTheme, applyBrand, type ThemeChoice } from './theme';

interface SessionValue {
  me: Me;
  can(permission: string): boolean;
  switchCompany(companyId: string): Promise<void>;
  logout(): Promise<void>;
  reload(): Promise<unknown>;
}

const SessionContext = createContext<SessionValue | null>(null);

export function useSession(): SessionValue {
  const s = useContext(SessionContext);
  if (!s) throw new Error('useSession outside SessionProvider');
  return s;
}

/** Restores the session from the refresh cookie, loads /me and exposes company switching. */
export function SessionProvider({ children, fallback }: { children: ReactNode; fallback: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const qc = useQueryClient();
  const [ready, setReady] = useState(hasAccessToken());

  useEffect(() => {
    setSessionLostHandler(() => router.replace(`/login?next=${encodeURIComponent(pathname)}`));
    if (!hasAccessToken()) {
      refreshSession().then((ok) => (ok ? setReady(true) : router.replace('/login')));
    }
  }, [router, pathname]);

  const meQuery = useQuery({ queryKey: ['me'], queryFn: () => get<Me>('/me'), enabled: ready, staleTime: 60_000 });

  const switchCompany = useCallback(async (companyId: string) => {
    const r = await post<{ accessToken: string }>('/auth/switch-company', { companyId });
    setAccessToken(r.accessToken);
    qc.clear(); // nothing from the previous company may survive in the cache
    router.push('/');
  }, [qc, router]);

  const logout = useCallback(async () => {
    await post('/auth/logout').catch(() => undefined);
    setAccessToken(null);
    qc.clear();
    router.replace('/login');
  }, [qc, router]);

  // the active company's brand color, and the theme saved in the user's preferences (another device may have changed it)
  const brand = meQuery.data?.activeCompany?.brandColor ?? null;
  useEffect(() => { applyBrand(brand); }, [brand]);
  const userId = meQuery.data?.user.id;
  useEffect(() => {
    if (!userId) return;
    get<{ value: ThemeChoice | null }>('/me/preferences/theme').then((p) => {
      if (p.value) adoptTheme(p.value);
    }).catch(() => undefined);
  }, [userId]);

  if (!ready || !meQuery.data) return <>{fallback}</>;
  const me = meQuery.data;
  return (
    <SessionContext.Provider value={{ me, can: (p) => canFn(me.grants, p), switchCompany, logout, reload: meQuery.refetch }}>
      {children}
    </SessionContext.Provider>
  );
}
