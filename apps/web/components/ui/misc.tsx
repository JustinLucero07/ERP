import { Inbox } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

type Tone = 'neutral' | 'primary' | 'ok' | 'warn' | 'danger';
const tones: Record<Tone, string> = {
  neutral: 'bg-ink/6 text-ink-soft',
  primary: 'bg-primary-wash text-primary-strong',
  ok: 'bg-ok-wash text-ok',
  warn: 'bg-warn-wash text-warn',
  danger: 'bg-danger-wash text-danger',
};

export const Badge = ({ tone = 'neutral', children, className }: { tone?: Tone; children: ReactNode; className?: string }) => (
  <span className={cn('inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium whitespace-nowrap', tones[tone], className)}>{children}</span>
);

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {description && <p className="mt-1 max-w-2xl text-base text-ink-soft">{description}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}

export const Alert = ({ tone = 'danger', children }: { tone?: Tone; children: ReactNode }) => (
  <div role={tone === 'danger' ? 'alert' : 'status'} className={cn('rounded-md px-3 py-2 text-base', tones[tone])}>{children}</div>
);

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-12 text-center">
      <span className="mb-1 grid size-11 place-items-center rounded-full bg-primary-wash text-primary"><Inbox className="size-5" /></span>
      <p className="text-lg font-medium">{title}</p>
      {children && <p className="max-w-md text-base text-ink-soft">{children}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export const Section = ({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) => (
  <section className="rounded-lg border border-line bg-surface shadow-[0_1px_2px_rgb(29_39_51/0.04)]">
    <header className="flex items-center justify-between border-b border-line px-4 py-2.5">
      <h2 className="text-base font-semibold">{title}</h2>
      {actions}
    </header>
    <div className="p-4">{children}</div>
  </section>
);

/** Loading placeholder: skeleton lines (the shimmer respects reduced motion). */
export const Spinner = () => (
  <div className="flex flex-col gap-2.5 p-4" role="status" aria-label="Cargando">
    {[92, 78, 85, 64].map((w, i) => <div key={i} className="skeleton h-4 rounded" style={{ width: `${w}%` }} />)}
    <span className="sr-only">Cargando…</span>
  </div>
);
