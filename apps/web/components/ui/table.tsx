import { type ReactNode, useEffect, useRef } from 'react';
import { cn } from '@/lib/utils';

export interface Column<T> {
  key: string;
  header: string;
  cell: (row: T) => ReactNode;
  className?: string;
  align?: 'left' | 'right';
  /** value of this column in the Excel export (columns without it are not exported) */
  exportAs?: { type?: 'text' | 'money' | 'number' | 'date'; value: (row: T) => string | number | null };
}

export interface Selection { selected: Set<string>; onChange(next: Set<string>): void }

function SelectAll({ ids, selection }: { ids: string[]; selection: Selection }) {
  const ref = useRef<HTMLInputElement>(null);
  const count = ids.filter((id) => selection.selected.has(id)).length;
  useEffect(() => { if (ref.current) ref.current.indeterminate = count > 0 && count < ids.length; }, [count, ids.length]);
  return (
    <input ref={ref} type="checkbox" aria-label="Seleccionar todas las filas" checked={ids.length > 0 && count === ids.length} className="size-4 accent-[var(--color-primary)]"
      onChange={(e) => selection.onChange(e.target.checked ? new Set([...selection.selected, ...ids]) : new Set([...selection.selected].filter((id) => !ids.includes(id))))} />
  );
}

/**
 * Dense table: 36px rows, sticky header, whole row clickable when onRowClick is given (keyboard included); with
 * `selection`, a checkbox column (shift-free: click the box, the row click still opens the record).
 */
export function DataTable<T extends { id: string }>({ columns, rows, onRowClick, empty, selectedId, selection }: {
  columns: Column<T>[]; rows: T[]; onRowClick?: (row: T) => void; empty?: ReactNode; selectedId?: string | null; selection?: Selection;
}) {
  if (rows.length === 0 && empty) return <div className="rounded-lg border border-line bg-surface shadow-[0_1px_2px_rgb(29_39_51/0.04)]">{empty}</div>;
  const toggle = (id: string) => {
    if (!selection) return;
    const next = new Set(selection.selected);
    if (next.has(id)) next.delete(id); else next.add(id);
    selection.onChange(next);
  };
  return (
    <div className="overflow-x-auto rounded-lg border border-line bg-surface shadow-[0_1px_2px_rgb(29_39_51/0.04)]">
      <table className="w-full border-collapse text-base">
        <thead className="sticky top-0 z-10">
          <tr className="border-b border-line bg-paper">
            {selection && <th scope="col" className="h-9 w-10 px-3"><SelectAll ids={rows.map((r) => r.id)} selection={selection} /></th>}
            {columns.map((c) => (
              <th key={c.key} scope="col" className={cn('h-9 px-3 text-left text-xs font-semibold tracking-wide text-ink-faint uppercase', c.align === 'right' && 'text-right', c.className)}>
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const checked = selection?.selected.has(row.id) ?? false;
            return (
              <tr
                key={row.id}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
                onKeyDown={onRowClick ? (e) => { if (e.key === 'Enter') onRowClick(row); } : undefined}
                tabIndex={onRowClick ? 0 : undefined}
                aria-selected={selection ? checked : undefined}
                className={cn('border-b border-line transition-colors last:border-0', onRowClick && 'cursor-pointer hover:bg-primary-wash/40 focus-visible:bg-primary-wash/40 focus-visible:outline-none',
                  checked && 'bg-primary-wash/50', selectedId === row.id && 'bg-primary-wash shadow-[inset_3px_0_0_var(--color-primary)]')}
              >
                {selection && (
                  <td className="h-9 w-10 px-3" onClick={(e) => e.stopPropagation()}>
                    <input type="checkbox" aria-label="Seleccionar fila" checked={checked} onChange={() => toggle(row.id)} className="size-4 accent-[var(--color-primary)]" />
                  </td>
                )}
                {columns.map((c) => (
                  <td key={c.key} className={cn('h-9 px-3 py-1.5 align-middle', c.align === 'right' && 'text-right num', c.className)}>{c.cell(row)}</td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
