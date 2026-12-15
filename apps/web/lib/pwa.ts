'use client';
import { useEffect, useSyncExternalStore } from 'react';

interface InstallPromptEvent extends Event { prompt(): Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }

let deferred: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

if (typeof window !== 'undefined') {
  // the browser offers the installation once; keep the event to show our own "Instalar aplicación" button
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e as InstallPromptEvent; notify(); });
  window.addEventListener('appinstalled', () => { deferred = null; notify(); });
}

/** Registers the service worker (production builds only: in development it would cache stale code). */
export function useServiceWorker() {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  }, []);
}

/** "Instalar aplicación": available when the browser allows it and the app is not installed yet. */
export function useInstallApp() {
  const available = useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, () => deferred !== null, () => false);
  const install = async () => {
    if (!deferred) return false;
    await deferred.prompt();
    const { outcome } = await deferred.userChoice;
    deferred = null;
    notify();
    return outcome === 'accepted';
  };
  return { available, install };
}
