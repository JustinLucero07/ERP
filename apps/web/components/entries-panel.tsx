'use client';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { Select } from '@/components/ui/field';
import { get } from '@/lib/api';
import { ENTRY_KIND } from '@/lib/accounting';
import { fmtMoney } from '@/lib/format';
import { useSession } from '@/lib/session';
import { formatDate } from '@/lib/utils';

/** "Asientos contables" of a business document (invoice, payment…); hidden when accounting is not active. */
export function EntriesPanel({ sourceId }: { sourceId: string }) {
  const { can } = useSession();
  const q = useQuery({ queryKey: ['entries-for', sourceId], enabled: can('accounting.entry.read'), retry: false,
    queryFn: () => get<Array<{ id: string; number: string | null; entryDate: string; description: string; kind: string; totalDebit: string; reversedBy: string | null }>>('/accounting/entries', { sourceId }).catch(() => null) });
  if (!q.data?.length) return null;
  return (
    <div className="mt-4 rounded-md border border-line p-3">
      <p className="mb-2 text-sm font-medium">Asientos contables</p>
      <ul className="flex flex-col gap-1 text-sm">
        {q.data.map((e) => (
          <li key={e.id} className="flex items-baseline gap-3">
            <Link className="num font-medium underline" href={`/accounting/entries?id=${e.id}`}>{e.number ?? 'Borrador'}</Link>
            <span className="num text-ink-soft">{formatDate(e.entryDate)}</span>
            <span className="truncate">{e.description}</span>
            {e.kind !== 'auto' && <span className="text-ink-soft">· {ENTRY_KIND[e.kind]}</span>}
            {e.reversedBy && <span className="text-ink-soft">· revertido</span>}
            <span className="num ml-auto">{fmtMoney(e.totalDebit)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Account picker over postable, active accounts (`code · name`). */
export function AccountSelect({ value, onChange, accounts, filter, ariaLabel, placeholder = 'Seleccione cuenta…' }: {
  value: string; onChange(v: string): void; accounts: Array<{ id: string; code: string; name: string; isPostable: boolean; isActive: boolean; type: string }> | undefined;
  filter?: (a: { type: string; code: string }) => boolean; ariaLabel?: string; placeholder?: string;
}) {
  const list = (accounts ?? []).filter((a) => a.isPostable && a.isActive && (!filter || filter(a)));
  return (
    <Select aria-label={ariaLabel ?? 'Cuenta contable'} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{placeholder}</option>
      {list.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
    </Select>
  );
}
