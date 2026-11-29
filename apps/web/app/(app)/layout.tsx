'use client';
import type { ReactNode } from 'react';
import { Shell } from '@/components/shell';
import { SessionProvider } from '@/lib/session';

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <SessionProvider fallback={<div className="grid min-h-dvh place-items-center text-base text-ink-faint">Cargando su sesión…</div>}>
      <Shell>{children}</Shell>
    </SessionProvider>
  );
}
