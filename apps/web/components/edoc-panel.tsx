'use client';
import { useQueryClient } from '@tanstack/react-query';
import { FileCode2, FileText, Mail, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/misc';
import { useToast } from '@/components/ui/toast';
import { ApiError, openFile, post } from '@/lib/api';
import { EDOC_STATUS, EDOC_TYPES, type Edoc, useEdocFor } from '@/lib/sales';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { formatDateTime } from '@/lib/utils';

export function EdocBadge({ status }: { status: string }) {
  const s = EDOC_STATUS[status] ?? { label: status, tone: 'neutral' as const };
  return <Badge tone={s.tone}>{s.label}</Badge>;
}

/** Actions on one electronic document: retry/resend, RIDE, XML, e-mail. */
export function EdocActions({ doc, onChanged }: { doc: Edoc; onChanged?(): void }) {
  const { can } = useSession();
  const toast = useToast();
  const errorText = useErrorText();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const act = async (fn: () => Promise<unknown>, msg: string) => {
    setBusy(true);
    try { await fn(); toast(msg); await qc.invalidateQueries({ queryKey: ['edoc-for'] }); await qc.invalidateQueries({ queryKey: ['edocs'] }); onChanged?.(); }
    catch (e) { toast(e instanceof ApiError ? errorText(e) : 'Error inesperado', 'danger'); }
    finally { setBusy(false); }
  };
  return (
    <div className="flex flex-wrap gap-2">
      {doc.status !== 'authorized' && !doc.sourceVoidedAt && can('ec.document.manage') && (
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => act(() => post(`/ec/documents/${doc.id}/process`, { resend: true }), 'Comprobante procesado; revise el estado')}>
          <RefreshCw className="size-3.5" />{doc.status === 'rejected' ? 'Corregido: reenviar' : 'Enviar al SRI'}
        </Button>
      )}
      <Button size="sm" variant="ghost" onClick={() => void openFile(`/ec/documents/${doc.id}/ride`)}><FileText className="size-3.5" />RIDE (PDF)</Button>
      <Button size="sm" variant="ghost" onClick={() => void openFile(`/ec/documents/${doc.id}/xml`, { download: `${doc.accessKey}.xml` })}><FileCode2 className="size-3.5" />XML</Button>
      {doc.status === 'authorized' && can('ec.document.manage') && doc.recipientEmail && (
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => act(() => post(`/ec/documents/${doc.id}/email`, {}), `Enviado a ${doc.recipientEmail}`)}><Mail className="size-3.5" />Reenviar correo</Button>
      )}
    </div>
  );
}

/** SRI status box shown inside invoices, credit notes and supplier invoices (with withholdings). */
export function EdocPanel({ sourceId }: { sourceId: string }) {
  const { can } = useSession();
  const q = useEdocFor(sourceId, can('ec.document.read'));
  const doc = q.data;
  if (!doc) return null;
  const last = doc.messages?.filter((m) => m.stage !== 'email' || doc.status === 'authorized').at(-1);
  return (
    <div className="mb-3 rounded-md border border-line bg-paper/50 p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="text-sm font-medium">{EDOC_TYPES[doc.docType] ?? doc.docType} electrónica · SRI {doc.environment === '2' ? 'producción' : 'pruebas'}</p>
        <EdocBadge status={doc.status} />
      </div>
      <p className="num mb-1 break-all text-sm text-ink-soft">Clave de acceso {doc.accessKey}</p>
      {doc.authorizedAt && <p className="mb-1 text-sm text-ink-soft">Autorizado el {formatDateTime(doc.authorizedAt)}{doc.emailedAt ? ` · enviado a ${doc.emailedTo ?? doc.recipientEmail}` : ''}</p>}
      {last && doc.status !== 'authorized' && <p className="mb-2 text-sm text-danger">{last.code ? `[${last.code}] ` : ''}{last.message}{last.detail ? ` — ${last.detail}` : ''}</p>}
      {doc.sourceVoidedAt && <p className="mb-2 text-sm text-warn">{doc.messages?.at(-1)?.message}</p>}
      <EdocActions doc={doc} onChanged={() => void q.refetch()} />
    </div>
  );
}
