'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Alert, EmptyState, Spinner } from '@/components/ui/misc';
import { useToast } from '@/components/ui/toast';
import { ApiError, apiBinary, del, get, openFile } from '@/lib/api';
import { useErrorText } from '@/lib/use-error-text';
import { formatDateTime } from '@/lib/utils';

interface Attachment { id: string; filename: string; mime: string; size: number; createdAt: string; uploadedByName: string | null }
const size = (n: number) => (n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1024 ** 2).toFixed(1)} MB`);

export function AttachmentsPanel({ entity, recordId, editable }: { entity: string; recordId: string; editable: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const key = ['attachments', entity, recordId];
  const q = useQuery({ queryKey: key, queryFn: () => get<Attachment[]>(`/records/${entity}/${recordId}/attachments`) });

  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    setError(null);
    try {
      for (const f of Array.from(files)) {
        await apiBinary(`/records/${entity}/${recordId}/attachments?filename=${encodeURIComponent(f.name)}&mime=${encodeURIComponent(f.type || 'application/octet-stream')}`,
          { method: 'POST', body: f, contentType: 'application/octet-stream' });
      }
      await qc.invalidateQueries({ queryKey: key });
      toast(files.length > 1 ? 'Archivos subidos' : 'Archivo subido');
    } catch (e) {
      setError(e instanceof ApiError ? errorText(e) : 'No se pudo subir el archivo');
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };

  return (
    <div className="flex flex-col gap-3">
      {editable && (
        <div className="flex items-center gap-2">
          <input ref={input} type="file" multiple className="hidden" onChange={(e) => void upload(e.target.files)} />
          <Button variant="secondary" onClick={() => input.current?.click()} disabled={busy}><Upload className="size-4" />{busy ? 'Subiendo…' : 'Subir archivos'}</Button>
          <span className="text-sm text-ink-faint">Certificados, contratos, fotos… Máximo 20 MB por archivo.</span>
        </div>
      )}
      {error && <Alert>{error}</Alert>}
      {q.isLoading ? <Spinner /> : !q.data?.length ? <EmptyState title="Sin archivos adjuntos" /> : (
        <ul className="divide-y divide-line rounded-md border border-line">
          {q.data.map((a) => (
            <li key={a.id} className="flex items-center gap-3 px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{a.filename}</p>
                <p className="text-sm text-ink-faint">{size(a.size)} · {a.uploadedByName ?? '—'} · {formatDateTime(a.createdAt)}</p>
              </div>
              <Button size="sm" variant="ghost" onClick={() => openFile(`/attachments/${a.id}/download`, { download: a.filename }).catch((e) => toast(errorText(e), 'danger'))}><Download className="size-4" />Descargar</Button>
              {editable && <Button size="sm" variant="ghost" onClick={async () => { await del(`/attachments/${a.id}`); await qc.invalidateQueries({ queryKey: key }); }}>Quitar</Button>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
