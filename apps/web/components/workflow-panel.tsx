'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/field';
import { Alert, Badge } from '@/components/ui/misc';
import { useToast } from '@/components/ui/toast';
import { ApiError, get, post } from '@/lib/api';
import { useErrorText } from '@/lib/use-error-text';
import { formatDateTime } from '@/lib/utils';

type Tone = 'neutral' | 'primary' | 'ok' | 'warn' | 'danger';
interface WorkflowStatus {
  workflow: { name: string };
  state: { code: string; label: string; color: Tone };
  transitions: Array<{ code: string; label: string; requireComment: boolean; requiresApproval: boolean }>;
  pendingApproval: { id: string; steps: Array<{ role: string; label?: string; status: string }>; currentStep: number } | null;
  history: Array<{ id: string; transition: string | null; toState: string; comment: string | null; at: string; userName: string | null }>;
}

/** Approval state of a record with its available actions. Renders nothing when the record has no workflow. */
export function WorkflowPanel({ entity, recordId, onChanged }: { entity: string; recordId: string; onChanged?(): void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const q = useQuery({ queryKey: ['workflow', entity, recordId], queryFn: () => get<WorkflowStatus | null>(`/records/${entity}/${recordId}/workflow`) });
  const [pending, setPending] = useState<WorkflowStatus['transitions'][number] | null>(null);
  const [comment, setComment] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const s = q.data;
  if (!s) return null;

  const run = async (t: WorkflowStatus['transitions'][number]) => {
    setBusy(true);
    setError(null);
    try {
      const r = await post<{ status: string; warnings: string[] }>(`/records/${entity}/${recordId}/transitions/${t.code}`, { comment: comment || undefined });
      toast(r.status === 'pending_approval' ? 'Solicitud enviada a aprobación' : `${t.label}: listo`);
      setPending(null);
      setComment('');
      await qc.invalidateQueries({ queryKey: ['workflow', entity, recordId] });
      onChanged?.();
    } catch (e) {
      setError(e instanceof ApiError ? errorText(e) : 'No se pudo completar la acción');
    } finally {
      setBusy(false);
    }
  };

  const step = s.pendingApproval?.steps[s.pendingApproval.currentStep];
  return (
    <section className="mb-4 rounded-md border border-line bg-paper/60 px-4 py-3" aria-label="Aprobación">
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-sm text-ink-soft">{s.workflow.name}</span>
        <Badge tone={s.state.color}>{s.state.label}</Badge>
        {step && <span className="text-sm text-warn">Esperando aprobación de: {step.label ?? step.role}</span>}
        <span className="flex-1" />
        {s.transitions.map((t) => (
          <Button key={t.code} size="sm" variant={t.code.includes('reject') ? 'danger' : 'secondary'} disabled={busy}
            onClick={() => (t.requireComment || t.requiresApproval ? setPending(t) : void run(t))}>
            {t.label}{t.requiresApproval ? ' (requiere aprobación)' : ''}
          </Button>
        ))}
      </div>
      {pending && (
        <div className="mt-3 flex flex-col gap-2">
          <Textarea aria-label="Comentario" placeholder={pending.requireComment ? 'Comentario obligatorio' : 'Comentario para quien aprueba (opcional)'} value={comment} onChange={(e) => setComment(e.target.value)} className="min-h-16" />
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setPending(null)}>Cancelar</Button>
            <Button size="sm" onClick={() => run(pending)} disabled={busy || (pending.requireComment && !comment.trim())}>{pending.requiresApproval ? 'Enviar a aprobación' : pending.label}</Button>
          </div>
        </div>
      )}
      {error && <div className="mt-2"><Alert>{error}</Alert></div>}
      {s.history.length > 1 && (
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer text-ink-soft">Historial de aprobación</summary>
          <ul className="mt-1.5 flex flex-col gap-1">
            {s.history.map((h) => (
              <li key={h.id}><span className="num text-ink-faint">{formatDateTime(h.at)}</span> · {h.userName ?? 'Sistema'} → <span className="font-medium">{h.toState}</span>{h.comment && <span className="text-ink-soft"> — {h.comment}</span>}</li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
