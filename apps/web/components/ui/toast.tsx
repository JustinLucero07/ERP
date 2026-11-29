'use client';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';

type ToastItem = { id: number; text: string; tone: 'ok' | 'danger' };
const ToastContext = createContext<(text: string, tone?: ToastItem['tone']) => void>(() => undefined);
export const useToast = () => useContext(ToastContext);

/**
 * Toasts live in a manual popover so they render in the browser's top layer, above open <dialog> side panels
 * (re-shown on every new toast so they stack above the latest dialog).
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const region = useRef<HTMLDivElement>(null);
  const push = useCallback((text: string, tone: ToastItem['tone'] = 'ok') => {
    const id = Date.now() + Math.random();
    setItems((xs) => [...xs, { id, text, tone }]);
    setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), 3500);
  }, []);
  useEffect(() => {
    const el = region.current as (HTMLDivElement & { showPopover?: () => void; hidePopover?: () => void }) | null;
    if (!el?.showPopover) return;
    try {
      if (el.matches(':popover-open')) el.hidePopover!();
      if (items.length) el.showPopover();
    } catch { /* popover unsupported: falls back to fixed positioning */ }
  }, [items]);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div ref={region} popover="manual" aria-live="polite"
        className="pointer-events-none fixed inset-auto bottom-4 left-1/2 m-0 flex -translate-x-1/2 flex-col gap-2 overflow-visible border-0 bg-transparent p-0">
        {items.map((t) => (
          <div key={t.id} className={cn('rounded-md px-4 py-2 text-base font-medium text-white shadow-lg', t.tone === 'ok' ? 'bg-ink' : 'bg-danger')}>{t.text}</div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
