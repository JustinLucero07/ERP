'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/field';
import { Alert, Badge, EmptyState, PageHeader, Section, Spinner } from '@/components/ui/misc';
import { useToast } from '@/components/ui/toast';
import { ApiError, get, post } from '@/lib/api';
import { useErrorText } from '@/lib/use-error-text';
import { formatDateTime } from '@/lib/utils';

interface Approval {
  id: string; entityLabel: string; recordTitle: string; link: string | null; transitionLabel: string; requestedByName: string | null;
  comment: string | null; createdAt: string; status: string; currentStep: number;
  steps: Array<{ role: string; label?: string; status: string; comment?: string }>;
}
const statusTone = { pending: 'warn', approved: 'ok', rejected: 'danger', cancelled: 'neutral' } as const;
const statusLabel: Record<string, string> = { pending: 'Pendiente', approved: 'Aprobado', rejected: 'Rechazado', cancelled: 'Cancelado' };

function Steps({ a }: { a: Approval }) {
  return (
    <ol className="flex flex-wrap items-center gap-1.5 text-sm">
      {a.steps.map((s, i) => (
        <li key={i} className="flex items-center gap-1.5">
          {i > 0 && <span className="text-ink-faint">›</span>}
          <Badge tone={s.status === 'approved' ? 'ok' : s.status === 'rejected' ? 'danger' : i === a.currentStep && a.status === 'pending' ? 'warn' : 'neutral'}>{s.label ?? s.role}</Badge>
        </li>
      ))}
    </ol>
  );
}

function InboxItem({ a }: { a: Approval }) {
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const [comment, setComment] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const decide = async (d: 'approve' | 'reject') => {
    setBusy(true);
    setError(null);
    try {
      await post(`/approvals/${a.id}/${d}`, { comment: comment || undefined });
      toast(d === 'approve' ? 'Aprobado' : 'Rechazado');
      await qc.invalidateQueries({ queryKey: ['approvals'] });
      await qc.invalidateQueries({ queryKey: ['notif-count'] });
    } catch (e) {
      setError(e instanceof ApiError ? errorText(e) : 'No se pudo registrar la decisión');
    } finally {
      setBusy(false);
    }
  };
  return (
    <li className="flex flex-col gap-2 border-b border-line px-4 py-3 last:border-0">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="font-semibold">{a.transitionLabel}</span>
        <span>{a.entityLabel}: {a.link ? <Link className="text-primary hover:underline" href={a.link}>{a.recordTitle}</Link> : a.recordTitle}</span>
        <span className="text-sm text-ink-faint">Solicitado por {a.requestedByName ?? '—'} el {formatDateTime(a.createdAt)}</span>
      </div>
      {a.comment && <p className="text-base text-ink-soft">“{a.comment}”</p>}
      <Steps a={a} />
      <Textarea aria-label="Comentario" placeholder="Comentario (obligatorio para rechazar)" value={comment} onChange={(e) => setComment(e.target.value)} className="min-h-14" />
      {error && <Alert>{error}</Alert>}
      <div className="flex justify-end gap-2">
        <Button variant="danger" size="sm" disabled={busy || !comment.trim()} onClick={() => decide('reject')}>Rechazar</Button>
        <Button size="sm" disabled={busy} onClick={() => decide('approve')}>Aprobar</Button>
      </div>
    </li>
  );
}

export default function ApprovalsPage() {
  const inbox = useQuery({ queryKey: ['approvals', 'inbox'], queryFn: () => get<Approval[]>('/approvals/inbox') });
  const mine = useQuery({ queryKey: ['approvals', 'mine'], queryFn: () => get<Approval[]>('/approvals/mine') });
  return (
    <>
      <PageHeader title="Aprobaciones" description="Solicitudes que esperan su decisión y el estado de las que usted envió." />
      <div className="flex flex-col gap-4">
        <Section title={`Por decidir${inbox.data?.length ? ` (${inbox.data.length})` : ''}`}>
          {inbox.isLoading ? <Spinner /> : !inbox.data?.length ? <EmptyState title="No tiene aprobaciones pendientes" /> : (
            <ul className="-m-4">{inbox.data.map((a) => <InboxItem key={a.id} a={a} />)}</ul>
          )}
        </Section>
        <Section title="Mis solicitudes">
          {mine.isLoading ? <Spinner /> : !mine.data?.length ? <p className="text-base text-ink-soft">No ha enviado solicitudes.</p> : (
            <ul className="divide-y divide-line">
              {mine.data.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center gap-3 py-2">
                  <Badge tone={statusTone[a.status as keyof typeof statusTone] ?? 'neutral'}>{statusLabel[a.status] ?? a.status}</Badge>
                  <span className="font-medium">{a.transitionLabel}</span>
                  <span>{a.recordTitle}</span>
                  <span className="flex-1" />
                  <Steps a={a} />
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>
    </>
  );
}
