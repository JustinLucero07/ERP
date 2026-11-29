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
  <span className={cn('inline-flex items-center rounded px-1.5 py-0.5 text-xs font-medium', tones[tone], className)}>{children}</span>
);

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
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
    <div className="flex flex-col items-start gap-2 px-4 py-10">
      <p className="text-lg font-medium">{title}</p>
      {children && <p className="max-w-md text-base text-ink-soft">{children}</p>}
      {action}
    </div>
  );
}

export const Section = ({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) => (
  <section className="rounded-lg border border-line bg-surface">
    <header className="flex items-center justify-between border-b border-line px-4 py-2.5">
      <h2 className="text-base font-semibold">{title}</h2>
      {actions}
    </header>
    <div className="p-4">{children}</div>
  </section>
);

export const Spinner = () => <div className="p-6 text-base text-ink-faint" role="status">Cargando…</div>;
