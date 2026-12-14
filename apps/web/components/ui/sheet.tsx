'use client';
import { X } from 'lucide-react';
import { type ReactNode, useEffect, useRef } from 'react';
import { cn } from '@/lib/utils';

/**
 * Side panel built on <dialog>: native focus trap, Esc to close, inert background.
 * Forms open here so the list the user came from stays visible.
 */
export function Sheet({ open, onClose, title, description, children, footer, wide }: {
  open: boolean; onClose(): void; title: string; description?: string; children: ReactNode; footer?: ReactNode; wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => { if (e.target === ref.current) onClose(); }}
      className={cn('sheet m-0 ml-auto h-dvh max-h-dvh w-full bg-surface p-0 text-ink shadow-xl', wide ? 'max-w-5xl' : 'max-w-lg')}
    >
      {open && (
        <div className="flex h-full flex-col">
          <header className="flex items-start justify-between gap-4 border-b border-line px-6 py-4">
            <div className="min-w-0">
              <h2 className="truncate text-lg font-semibold tracking-tight">{title}</h2>
              {description && <p className="mt-0.5 text-sm text-ink-soft">{description}</p>}
            </div>
            <button type="button" onClick={onClose} className="rounded p-1 text-ink-faint hover:bg-ink/5 hover:text-ink" aria-label="Cerrar">
              <X className="size-4" />
            </button>
          </header>
          <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
          {footer && <footer className="flex flex-wrap justify-end gap-2 border-t border-line bg-paper/70 px-6 py-3">{footer}</footer>}
        </div>
      )}
    </dialog>
  );
}
