'use client';
import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { EmptyState, Spinner } from '@/components/ui/misc';
import { get } from '@/lib/api';
import type { AuditEntry, Page } from '@/lib/types';
import { formatDateTime } from '@/lib/utils';

const fmt = (v: unknown) => (v === null || v === undefined || v === '' ? '(vacío)' : typeof v === 'object' ? JSON.stringify(v) : String(v));
const fieldLabel = (f: string) => f.replace(/_/g, ' ');

/** Who changed what and when, with old → new values. Data comes from the DB audit trigger. */
export function AuditTimeline({ table, recordId }: { table?: string; recordId?: string }) {
  const t = useTranslations('action');
  const q = useInfiniteQuery({
    queryKey: ['audit', table, recordId],
    queryFn: ({ pageParam }) => get<Page<AuditEntry>>('/audit', { table, recordId, cursor: pageParam, limit: 30 }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (l) => l.nextCursor ?? undefined,
  });
  if (q.isLoading) return <Spinner />;
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  if (!items.length) return <EmptyState title="Sin cambios registrados" />;
  return (
    <div>
      <ol className="relative border-l border-line pl-5">
        {items.map((a) => (
          <li key={a.id} className="mb-5">
            <span className="absolute -left-[5px] mt-1.5 size-2.5 rounded-full border-2 border-surface bg-primary" />
            <p className="text-base">
              <span className="font-medium">{a.userName ?? 'Sistema'}</span> {t(a.action).toLowerCase()} {!recordId && <span className="text-ink-soft">{a.tableName}</span>}
              <span className="ml-2 text-sm text-ink-faint">{formatDateTime(a.at)}</span>
            </p>
            {a.action === 'update' && a.changedFields && (
              <dl className="mt-1.5 grid grid-cols-[max-content_1fr] gap-x-3 gap-y-0.5 text-sm">
                {a.changedFields.map((f) => (
                  <div key={f} className="contents">
                    <dt className="text-ink-soft">{fieldLabel(f)}</dt>
                    <dd><span className="text-ink-faint line-through">{fmt(a.oldValues?.[f])}</span> <span className="font-medium">{fmt(a.newValues?.[f])}</span></dd>
                  </div>
                ))}
              </dl>
            )}
          </li>
        ))}
      </ol>
      {q.hasNextPage && <Button variant="secondary" size="sm" onClick={() => q.fetchNextPage()}>Ver cambios anteriores</Button>}
    </div>
  );
}

/** Collapsible "Historial de cambios" for a record; loads only when opened, only for users who may read the audit log. */
export function HistorySection({ table, recordId, can }: { table: string; recordId: string; can: boolean }) {
  const [open, setOpen] = useState(false);
  if (!can) return null;
  return (
    <details className="mt-4 rounded-lg border border-line" onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary className="cursor-pointer px-4 py-2.5 text-sm font-semibold text-ink-soft select-none hover:text-ink">Historial de cambios</summary>
      {open && <div className="border-t border-line p-4"><AuditTimeline table={table} recordId={recordId} /></div>}
    </details>
  );
}
