'use client';
import { useQuery } from '@tanstack/react-query';
import { BookOpen, Cpu, Plus, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Textarea } from '@/components/ui/field';
import { Alert, Badge, EmptyState, PageHeader, Section, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { ApiError, get, post, put } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { formatDateTime } from '@/lib/utils';

interface Status { enabled: boolean; model: string | null; embedModel: string | null; knowledge: { chunks: number; embedded: number } }
interface Note { id: string; title: string; content: string; isActive: boolean; updatedAt: string }

export default function AssistantAdminPage() {
  const { can } = useSession();
  const toast = useToast();
  const errorText = useErrorText();
  const status = useQuery({ queryKey: ['assistant-status'], queryFn: () => get<Status>('/assistant/status') });
  const notes = useQuery({ queryKey: ['assistant-notes'], queryFn: () => get<Note[]>('/assistant/notes') });
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState<Note | 'new' | null>(null);
  const reindex = async () => {
    setBusy(true);
    try {
      const r = await post<{ files: number; chunks: number; added: number; removed: number; embedded: number }>('/assistant/knowledge/reindex');
      toast(`Manual indexado: ${r.chunks} secciones (${r.added} nuevas, ${r.embedded} con búsqueda semántica)`);
      await status.refetch();
    } catch (e) { toast(e instanceof ApiError ? errorText(e) : 'Error inesperado', 'danger'); } finally { setBusy(false); }
  };
  const s = status.data;
  return (
    <>
      <PageHeader title="Asistente IA" description="El asistente responde con el manual del sistema, las notas de su empresa y los datos que cada usuario puede ver. Solo consulta: nunca crea, modifica ni emite documentos." />
      {!s ? <Spinner /> : (
        <div className="grid max-w-5xl gap-4 md:grid-cols-2">
          <Section title="Modelo">
            <div className="flex items-start gap-3">
              <span className="grid size-10 place-items-center rounded-lg bg-primary-wash text-primary"><Cpu className="size-5" /></span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2"><p className="font-medium">{s.enabled ? s.model : 'Sin modelo conectado'}</p><Badge tone={s.enabled ? 'ok' : 'warn'}>{s.enabled ? 'Conectado' : 'Solo manual'}</Badge></div>
                <p className="mt-1 text-sm text-ink-soft">{s.enabled ? `Embeddings: ${s.embedModel ?? 'no'} · configurado en el servidor (variables AI_*).` : 'Configure AI_PROVIDER y AI_BASE_URL en el servidor (ver manual de instalación, «Asistente IA»). Mientras tanto responde citando el manual.'}</p>
              </div>
            </div>
          </Section>
          <Section title="Conocimiento" actions={can('assistant.knowledge.manage') ? <Button size="sm" variant="secondary" disabled={busy} onClick={reindex}><RefreshCw className="size-3.5" />Reindexar el manual</Button> : undefined}>
            <div className="flex items-start gap-3">
              <span className="grid size-10 place-items-center rounded-lg bg-primary-wash text-primary"><BookOpen className="size-5" /></span>
              <div>
                <p className="num text-lg font-semibold">{s.knowledge.chunks} secciones</p>
                <p className="text-sm text-ink-soft">{s.knowledge.embedded} con búsqueda semántica; el resto por palabras. Se actualiza solo cada 6 horas.</p>
              </div>
            </div>
          </Section>
          <div className="md:col-span-2">
            <Section title="Notas de la empresa" actions={can('assistant.knowledge.manage') ? <Button size="sm" onClick={() => setEdit('new')}><Plus className="size-3.5" />Nueva nota</Button> : undefined}>
              <p className="mb-3 text-sm text-ink-soft">Políticas, procedimientos y respuestas frecuentes propias de su empresa (devoluciones, crédito, horarios…). El asistente las usa solo en esta empresa.</p>
              {notes.isLoading ? <Spinner /> : (
                <DataTable rows={notes.data ?? []} onRowClick={(n) => can('assistant.knowledge.manage') && setEdit(n)} empty={<EmptyState title="Sin notas">Agregue la primera para que el asistente conozca sus políticas.</EmptyState>} columns={[
                  { key: 't', header: 'Título', cell: (n) => <span className="font-medium">{n.title}</span> },
                  { key: 'c', header: 'Contenido', cell: (n) => <span className="line-clamp-1 text-ink-soft">{n.content}</span> },
                  { key: 'u', header: 'Actualizada', cell: (n) => <span className="num text-sm">{formatDateTime(n.updatedAt)}</span>, className: 'w-44' },
                  { key: 's', header: 'Estado', cell: (n) => <Badge tone={n.isActive ? 'ok' : 'neutral'}>{n.isActive ? 'Activa' : 'Inactiva'}</Badge>, className: 'w-28' },
                ]} />
              )}
            </Section>
          </div>
        </div>
      )}
      {edit && <NoteSheet note={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={async () => { setEdit(null); await notes.refetch(); await status.refetch(); }} />}
    </>
  );
}

function NoteSheet({ note, onClose, onSaved }: { note: Note | null; onClose(): void; onSaved(): Promise<void> }) {
  const errorText = useErrorText();
  const toast = useToast();
  const [f, setF] = useState({ title: note?.title ?? '', content: note?.content ?? '', isActive: note?.isActive ?? true });
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setError(null);
    try { note ? await put(`/assistant/notes/${note.id}`, f) : await post('/assistant/notes', f); toast('Nota guardada'); await onSaved(); }
    catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  return (
    <Sheet open onClose={onClose} title={note ? 'Editar nota' : 'Nueva nota'} description="Escriba como se lo explicaría a un empleado nuevo. Puede usar títulos (##) y listas."
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button disabled={f.title.trim().length < 2 || f.content.trim().length < 5} onClick={save}>Guardar</Button></>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      <div className="flex flex-col gap-3">
        <Field label="Título">{(p) => <Input {...p} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="Política de devoluciones" />}</Field>
        <Field label="Contenido">{(p) => <Textarea {...p} rows={14} value={f.content} onChange={(e) => setF({ ...f, content: e.target.value })} />}</Field>
        <Checkbox label="Activa (el asistente la usa)" checked={f.isActive} onChange={(v) => setF({ ...f, isActive: v })} />
      </div>
    </Sheet>
  );
}
