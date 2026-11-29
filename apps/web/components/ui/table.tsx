import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export interface Column<T> {
  key: string;
  header: string;
  cell: (row: T) => ReactNode;
  className?: string;
  align?: 'left' | 'right';
}

/** Dense table: 36px rows, sticky header, whole row clickable when onRowClick is given (keyboard included). */
export function DataTable<T extends { id: string }>({ columns, rows, onRowClick, empty, selectedId }: {
  columns: Column<T>[]; rows: T[]; onRowClick?: (row: T) => void; empty?: ReactNode; selectedId?: string | null;
}) {
  if (rows.length === 0 && empty) return <div className="rounded-lg border border-line bg-surface">{empty}</div>;
  return (
    <div className="overflow-x-auto rounded-lg border border-line bg-surface">
      <table className="w-full border-collapse text-base">
        <thead>
          <tr className="border-b border-line bg-paper/60">
            {columns.map((c) => (
              <th key={c.key} scope="col" className={cn('h-9 px-3 text-left text-sm font-medium text-ink-soft', c.align === 'right' && 'text-right', c.className)}>
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.id}
              onClick={onRowClick ? () => onRowClick(row) : undefined}
              onKeyDown={onRowClick ? (e) => { if (e.key === 'Enter') onRowClick(row); } : undefined}
              tabIndex={onRowClick ? 0 : undefined}
              className={cn('border-b border-line last:border-0', onRowClick && 'cursor-pointer hover:bg-primary-wash/50', selectedId === row.id && 'bg-primary-wash')}
            >
              {columns.map((c) => (
                <td key={c.key} className={cn('h-9 px-3 py-1.5 align-middle', c.align === 'right' && 'text-right num', c.className)}>{c.cell(row)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
