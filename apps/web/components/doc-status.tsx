'use client';
import { useTranslations } from 'next-intl';
import { Badge } from '@/components/ui/misc';

const tone: Record<string, 'neutral' | 'primary' | 'ok' | 'warn' | 'danger'> = {
  draft: 'neutral', submitted: 'warn', posted: 'ok', approved: 'ok', received: 'ok', ordered: 'primary', partially_received: 'primary',
  closed: 'neutral', voided: 'danger', rejected: 'danger', cancelled: 'danger', open: 'warn', partial: 'primary', paid: 'ok',
};
const payLabel: Record<string, string> = { open: 'Pendiente', partial: 'Abonada', paid: 'Pagada' };

export function DocStatus({ status }: { status: string }) {
  const t = useTranslations('docStatus');
  return <Badge tone={tone[status] ?? 'neutral'}>{t.has(status) ? t(status) : payLabel[status] ?? status}</Badge>;
}
