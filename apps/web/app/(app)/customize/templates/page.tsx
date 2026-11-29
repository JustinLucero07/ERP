'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/field';
import { Alert, Badge, EmptyState, PageHeader, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { ApiError, apiBinary, get, openFile, patch, post } from '@/lib/api';
import { useEntityMeta } from '@/lib/meta';
import { useErrorText } from '@/lib/use-error-text';
import { EntityPicker } from '../entity-picker';

interface TemplateRow { id: string; entity: string; code: string; name: string; isDefault: boolean; version: number; updatedAt: string }
interface Template extends TemplateRow { content: string; css: string; paper: { size: 'A4' | 'Letter' | 'A5'; orientation: 'portrait' | 'landscape' } }

const STARTER = `<header class="head">
  <div>
    <h1>{{company.legalName}}</h1>
    <p>RUC {{company.taxId}}</p>
  </div>
  <p class="date">{{date today}}</p>
</header>

<h2>Ficha de {{record.legalName}}</h2>
<table>
  <tr><th>Código</th><td>{{default record.code "—"}}</td></tr>
  <tr><th>Identificación</th><td>{{record.idNumber}}</td></tr>
  <tr><th>Correo</th><td>{{default record.email "—"}}</td></tr>
  <tr><th>Roles</th><td>{{join record.roles ", "}}</td></tr>
</table>`;
const STARTER_CSS = `body { font-family: Helvetica, Arial, sans-serif; font-size: 11pt; color: #1d2733; }
.head { display: flex; justify-content: space-between; border-bottom: 2px solid #0e5a6b; margin-bottom: 16px; }
h1 { font-size: 14pt; margin: 0; } h2 { font-size: 12pt; }
table { border-collapse: collapse; width: 100%; } th, td { text-align: left; padding: 6px; border-bottom: 1px solid #dce2e8; }
th { width: 30%; color: #4a5868; font-weight: 500; }`;

export default function TemplatesPage() {
  const [entity, setEntity] = useState('core.party');
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const q = useQuery({ queryKey: ['templates', entity], queryFn: () => get<TemplateRow[]>('/templates', { entity }) });
  return (
    <>
      <PageHeader title="Plantillas de impresión" description="Diseñe en HTML cómo se imprime cada registro. Use {{record.campo}}, {{company.legalName}} y ayudas como {{money valor}} o {{date fecha}}."
        actions={<Button onClick={() => setEditing('new')}><Plus className="size-4" />Nueva plantilla</Button>} />
      <div className="mb-3"><EntityPicker value={entity} onChange={setEntity} /></div>
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={q.data ?? []} onRowClick={(r) => setEditing(r.id)}
          empty={<EmptyState title="Sin plantillas">Cree una para habilitar el botón Imprimir en la ficha de cada registro.</EmptyState>}
          columns={[
            { key: 'n', header: 'Plantilla', cell: (t) => <><span className="font-medium">{t.name}</span>{t.isDefault && <Badge tone="primary" className="ml-2">Predeterminada</Badge>}</> },
            { key: 'c', header: 'Código', cell: (t) => <span className="num text-ink-soft">{t.code}</span> },
            { key: 'v', header: 'Versión', cell: (t) => t.version, align: 'right', className: 'w-24' },
          ]} />
      )}
      {editing && <TemplateEditor entity={entity} id={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onCreated={setEditing} />}
    </>
  );
}

function TemplateEditor({ entity, id, onClose, onCreated }: { entity: string; id: string | null; onClose(): void; onCreated(id: string): void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const meta = useEntityMeta(entity);
  const tpl = useQuery({ queryKey: ['template', id], queryFn: () => get<Template>(`/templates/${id}`), enabled: !!id });
  const [name, setName] = useState('Ficha');
  const [code, setCode] = useState('FICHA');
  const [content, setContent] = useState(STARTER);
  const [css, setCss] = useState(STARTER_CSS);
  const [paper, setPaper] = useState<Template['paper']>({ size: 'A4', orientation: 'portrait' });
  const [isDefault, setIsDefault] = useState(true);
  const [recordId, setRecordId] = useState('');
  const [preview, setPreview] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!tpl.data) return;
    setName(tpl.data.name); setCode(tpl.data.code); setContent(tpl.data.content); setCss(tpl.data.css); setPaper(tpl.data.paper); setIsDefault(tpl.data.isDefault);
  }, [tpl.data]);

  // live preview of the unsaved editor content (debounced)
  useEffect(() => {
    if (!id) return;
    const h = setTimeout(async () => {
      try {
        const res = await apiBinary(`/templates/${id}/preview`, { method: 'POST', json: { content, css, format: 'html', recordId: recordId.trim() || undefined } });
        setPreview(await res.text());
        setError(null);
      } catch (e) {
        setError(e instanceof ApiError ? errorText(e) : 'No se pudo generar la vista previa');
      }
    }, 400);
    return () => clearTimeout(h);
  }, [id, content, css, recordId, errorText]);

  const save = async () => {
    setError(null);
    try {
      if (id) {
        await patch(`/templates/${id}`, { name, content, css, paper, isDefault, version: tpl.data?.version });
        await qc.invalidateQueries({ queryKey: ['template', id] });
        toast('Plantilla guardada (nueva versión)');
      } else {
        const created = await post<Template>('/templates', { entity, code, name, content, css, paper, isDefault });
        toast('Plantilla creada');
        onCreated(created.id);
      }
      await qc.invalidateQueries({ queryKey: ['templates'] });
    } catch (e) {
      setError(e instanceof ApiError ? errorText(e) : 'No se pudo guardar');
    }
  };

  if (id && !tpl.data) return <Sheet open onClose={onClose} title="Plantilla"><Spinner /></Sheet>;
  const fieldsHelp = [...(meta.data?.fields ?? []).map((f) => `record.${f.key}`), ...(meta.data?.customFields ?? []).map((f) => `record.custom.${f.key}`)];
  return (
    <Sheet open onClose={onClose} wide title={id ? name : 'Nueva plantilla'} description={id ? `Versión ${tpl.data?.version}. Cada vez que guarda se conserva la versión anterior.` : 'Guarde la plantilla para ver la vista previa.'}
      footer={<>
        {id && <Button variant="secondary" className="mr-auto" onClick={() => openFile(`/templates/${id}/preview`, { method: 'POST', json: { content, css, format: 'pdf', recordId: recordId.trim() || undefined } }).catch((e) => setError(errorText(e)))}><FileText className="size-4" />Ver PDF</Button>}
        <Button variant="secondary" onClick={onClose}>Cerrar</Button>
        <Button onClick={save}>{id ? 'Guardar versión' : 'Crear plantilla'}</Button>
      </>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      <div className="mb-3 grid grid-cols-[1fr_8rem_7rem_9rem] gap-3">
        <Field label="Nombre">{(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
        <Field label="Código">{(p) => <Input {...p} className="num" value={code} disabled={!!id} onChange={(e) => setCode(e.target.value.toUpperCase())} />}</Field>
        <Field label="Papel">{(p) => <Select {...p} value={paper.size} onChange={(e) => setPaper({ ...paper, size: e.target.value as Template['paper']['size'] })}><option>A4</option><option>Letter</option><option>A5</option></Select>}</Field>
        <Field label="Orientación">{(p) => <Select {...p} value={paper.orientation} onChange={(e) => setPaper({ ...paper, orientation: e.target.value as Template['paper']['orientation'] })}><option value="portrait">Vertical</option><option value="landscape">Horizontal</option></Select>}</Field>
      </div>
      <div className="mb-3"><Checkbox label="Plantilla predeterminada al imprimir" checked={isDefault} onChange={setIsDefault} /></div>
      <div className="grid grid-cols-2 gap-4">
        <div className="flex flex-col gap-3">
          <Field label="HTML">{(p) => <Textarea {...p} spellCheck={false} className="num min-h-72 text-sm" value={content} onChange={(e) => setContent(e.target.value)} />}</Field>
          <Field label="Estilos (CSS)">{(p) => <Textarea {...p} spellCheck={false} className="num min-h-32 text-sm" value={css} onChange={(e) => setCss(e.target.value)} />}</Field>
          <details className="text-sm text-ink-soft">
            <summary className="cursor-pointer">Campos disponibles</summary>
            <p className="num mt-1 leading-relaxed">{['company.legalName', 'company.taxId', 'today', ...fieldsHelp].join(' · ')}</p>
          </details>
        </div>
        <div className="flex flex-col gap-2">
          <Field label="Vista previa con el registro (opcional)" hint="Vacío = datos de ejemplo">{(p) => <Input {...p} className="num" placeholder="Identificador del registro" value={recordId} onChange={(e) => setRecordId(e.target.value)} />}</Field>
          <iframe title="Vista previa" sandbox="" srcDoc={preview} className="h-[28rem] w-full rounded-md border border-line bg-white" />
        </div>
      </div>
    </Sheet>
  );
}
