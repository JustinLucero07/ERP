'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Plus } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { Alert, Badge, EmptyState, PageHeader, Section, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { ApiError, del, get, patch, post } from '@/lib/api';
import { useErrorText } from '@/lib/use-error-text';
import { formatDateTime } from '@/lib/utils';

interface ApiKey { id: string; name: string; prefix: string; permissions: string[]; lastUsedAt: string | null; revokedAt: string | null; expiresAt: string | null; createdAt: string }
interface Webhook { id: string; name: string; url: string; events: string[]; isActive: boolean; pending: number; failed: number; version: number }
interface Delivery { id: string; eventType: string; status: 'pending' | 'delivered' | 'failed'; attempts: number; responseCode: number | null; lastError: string | null; nextRetryAt: string; createdAt: string }
interface FailedJob { jobId: string; handler: string; eventType: string; attempts: number; failedReason: string; failedAt: string | null }

function Secret({ label, value }: { label: string; value: string }) {
  const toast = useToast();
  return (
    <div className="rounded-md border border-warn/40 bg-warn-wash p-3">
      <p className="mb-1.5 text-sm font-medium text-warn">{label} — cópielo ahora, no se volverá a mostrar.</p>
      <div className="flex gap-2">
        <Input readOnly className="num" value={value} onFocus={(e) => e.target.select()} />
        <Button variant="secondary" onClick={() => { void navigator.clipboard.writeText(value); toast('Copiado'); }}><Copy className="size-4" />Copiar</Button>
      </div>
    </div>
  );
}

export default function IntegrationsPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const keys = useQuery({ queryKey: ['api-keys'], queryFn: () => get<ApiKey[]>('/api-keys') });
  const hooks = useQuery({ queryKey: ['webhooks'], queryFn: () => get<Webhook[]>('/webhooks') });
  const failed = useQuery({ queryKey: ['events-failed'], queryFn: () => get<FailedJob[]>('/events/failed'), retry: false });
  const [newKey, setNewKey] = useState(false);
  const [newHook, setNewHook] = useState(false);
  const [deliveries, setDeliveries] = useState<Webhook | null>(null);
  const act = async (fn: () => Promise<unknown>, msg: string, keysToRefresh: string[]) => {
    try { await fn(); for (const k of keysToRefresh) await qc.invalidateQueries({ queryKey: [k] }); toast(msg); } catch (e) { toast(e instanceof ApiError ? errorText(e) : 'Error', 'danger'); }
  };
  return (
    <>
      <PageHeader title="Integraciones" description="Conecte tiendas en línea, sistemas externos o automatizaciones: con API keys ellos consultan y registran datos; con webhooks el ERP les avisa de cada evento." />
      <div className="flex flex-col gap-4">
        <Section title="API keys" actions={<Button size="sm" onClick={() => setNewKey(true)}><Plus className="size-3.5" />Nueva API key</Button>}>
          {keys.isLoading ? <Spinner /> : (
            <DataTable rows={keys.data ?? []} empty={<p className="p-3 text-base text-ink-soft">Sin API keys.</p>} columns={[
              { key: 'n', header: 'Nombre', cell: (k) => <span className="font-medium">{k.name}</span> },
              { key: 'p', header: 'Prefijo', cell: (k) => <span className="num">erp_{k.prefix}_…</span> },
              { key: 'r', header: 'Permisos', cell: (k) => <span className="flex flex-wrap gap-1">{k.permissions.map((p) => <Badge key={p}>{p}</Badge>)}</span> },
              { key: 'u', header: 'Último uso', cell: (k) => (k.lastUsedAt ? <span className="num">{formatDateTime(k.lastUsedAt)}</span> : <span className="text-ink-faint">Nunca</span>) },
              { key: 's', header: '', cell: (k) => (k.revokedAt ? <Badge tone="danger">Revocada</Badge> : <Button size="sm" variant="ghost" onClick={() => act(() => del(`/api-keys/${k.id}`), 'API key revocada', ['api-keys'])}>Revocar</Button>), className: 'w-28' },
            ]} />
          )}
        </Section>

        <Section title="Webhooks" actions={<Button size="sm" onClick={() => setNewHook(true)}><Plus className="size-3.5" />Nuevo webhook</Button>}>
          {hooks.isLoading ? <Spinner /> : (
            <DataTable rows={hooks.data ?? []} onRowClick={setDeliveries} empty={<p className="p-3 text-base text-ink-soft">Sin webhooks.</p>} columns={[
              { key: 'n', header: 'Nombre', cell: (w) => <span className="font-medium">{w.name}</span> },
              { key: 'u', header: 'URL', cell: (w) => <span className="num text-sm">{w.url}</span> },
              { key: 'e', header: 'Eventos', cell: (w) => <span className="flex flex-wrap gap-1">{w.events.map((e) => <Badge key={e}>{e}</Badge>)}</span> },
              { key: 'p', header: 'Pendientes', cell: (w) => w.pending, align: 'right', className: 'w-28' },
              { key: 'f', header: 'Fallidas', cell: (w) => (w.failed ? <Badge tone="danger">{w.failed}</Badge> : 0), align: 'right', className: 'w-24' },
              { key: 'a', header: '', cell: (w) => (w.isActive ? <Badge tone="ok">Activo</Badge> : <Badge>Pausado</Badge>), className: 'w-24' },
            ]} />
          )}
        </Section>

        <Section title="Procesos que fallaron">
          {failed.isError ? <p className="text-base text-ink-soft">No se pudo consultar la cola de procesos (revise que Valkey/Redis esté en marcha).</p>
            : !failed.data?.length ? <EmptyState title="Sin procesos fallidos">Aquí aparecen las tareas automáticas que agotaron sus reintentos.</EmptyState> : (
              <DataTable rows={failed.data.map((f) => ({ ...f, id: f.jobId }))} columns={[
                { key: 'e', header: 'Evento', cell: (f) => f.eventType },
                { key: 'h', header: 'Proceso', cell: (f) => <span className="num text-sm">{f.handler}</span> },
                { key: 'r', header: 'Error', cell: (f) => <span className="text-sm text-danger">{f.failedReason}</span> },
                { key: 'a', header: '', cell: (f) => <Button size="sm" variant="secondary" onClick={() => act(() => post(`/events/failed/${f.jobId}/retry`), 'Proceso reenviado', ['events-failed'])}>Reintentar</Button>, className: 'w-32' },
              ]} />
            )}
        </Section>
      </div>
      {newKey && <NewKeySheet onClose={() => setNewKey(false)} />}
      {newHook && <NewHookSheet onClose={() => setNewHook(false)} />}
      {deliveries && <DeliveriesSheet hook={deliveries} onClose={() => setDeliveries(null)} />}
    </>
  );
}

function NewKeySheet({ onClose }: { onClose(): void }) {
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [name, setName] = useState('');
  const [perms, setPerms] = useState('core.party.read');
  const [token, setToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const create = async () => {
    try {
      const r = await post<{ token: string }>('/api-keys', { name, permissions: perms.split(/[\s,]+/).filter(Boolean) });
      setToken(r.token);
      await qc.invalidateQueries({ queryKey: ['api-keys'] });
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error'); }
  };
  return (
    <Sheet open onClose={onClose} title="Nueva API key" description="La API key solo tendrá los permisos que indique, en esta empresa, y nunca más de los que usted tiene."
      footer={token ? <Button onClick={onClose}>Listo</Button> : <><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button onClick={create} disabled={!name.trim()}>Crear API key</Button></>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      {token ? <Secret label="API key" value={token} /> : (
        <div className="flex flex-col gap-3">
          <Field label="Nombre" hint="Ej.: Tienda en línea">{(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
          <Field label="Permisos" hint="Separados por comas. Ej.: core.party.read, core.party.write">{(p) => <Input {...p} className="num" value={perms} onChange={(e) => setPerms(e.target.value)} />}</Field>
          <p className="text-sm text-ink-soft">Uso: envíe la cabecera <span className="num">X-API-Key: erp_…</span> en cada solicitud a la API.</p>
        </div>
      )}
    </Sheet>
  );
}

function NewHookSheet({ onClose }: { onClose(): void }) {
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [name, setName] = useState('');
  const [url, setUrl] = useState('https://');
  const [events, setEvents] = useState('core.party.*');
  const [secret, setSecret] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const create = async () => {
    try {
      const r = await post<{ secret: string }>('/webhooks', { name, url, events: events.split(/[\s,]+/).filter(Boolean) });
      setSecret(r.secret);
      await qc.invalidateQueries({ queryKey: ['webhooks'] });
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error'); }
  };
  return (
    <Sheet open onClose={onClose} title="Nuevo webhook" description="El ERP enviará un POST firmado (cabecera X-ERP-Signature, HMAC-SHA256) por cada evento, con reintentos si el destino falla."
      footer={secret ? <Button onClick={onClose}>Listo</Button> : <><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button onClick={create} disabled={!name.trim()}>Crear webhook</Button></>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      {secret ? <Secret label="Secreto para verificar la firma" value={secret} /> : (
        <div className="flex flex-col gap-3">
          <Field label="Nombre">{(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
          <Field label="URL de destino">{(p) => <Input {...p} className="num" value={url} onChange={(e) => setUrl(e.target.value)} />}</Field>
          <Field label="Eventos" hint="Separados por comas. * = todos; core.party.* = todo sobre terceros.">{(p) => <Input {...p} className="num" value={events} onChange={(e) => setEvents(e.target.value)} />}</Field>
        </div>
      )}
    </Sheet>
  );
}

function DeliveriesSheet({ hook, onClose }: { hook: Webhook; onClose(): void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['deliveries', hook.id], queryFn: () => get<Delivery[]>(`/webhooks/${hook.id}/deliveries`) });
  const retry = async (id: string) => { await post(`/webhooks/deliveries/${id}/retry`); await qc.invalidateQueries({ queryKey: ['deliveries', hook.id] }); toast('Entrega programada'); };
  const toggle = async () => { await patch(`/webhooks/${hook.id}`, { isActive: !hook.isActive, version: hook.version }); await qc.invalidateQueries({ queryKey: ['webhooks'] }); onClose(); };
  const remove = async () => { await del(`/webhooks/${hook.id}`); await qc.invalidateQueries({ queryKey: ['webhooks'] }); onClose(); };
  return (
    <Sheet open onClose={onClose} wide title={hook.name} description={hook.url}
      footer={<><Button variant="danger" className="mr-auto" onClick={remove}>Eliminar</Button><Button variant="secondary" onClick={toggle}>{hook.isActive ? 'Pausar' : 'Reanudar'}</Button></>}>
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={q.data ?? []} empty={<EmptyState title="Sin entregas todavía" />} columns={[
          { key: 'd', header: 'Fecha', cell: (d) => <span className="num">{formatDateTime(d.createdAt)}</span> },
          { key: 'e', header: 'Evento', cell: (d) => d.eventType },
          { key: 's', header: 'Estado', cell: (d) => <Badge tone={d.status === 'delivered' ? 'ok' : d.status === 'failed' ? 'danger' : 'warn'}>{d.status === 'delivered' ? 'Entregado' : d.status === 'failed' ? 'Fallido' : 'Pendiente'}</Badge> },
          { key: 'a', header: 'Intentos', cell: (d) => d.attempts, align: 'right' },
          { key: 'r', header: 'Respuesta', cell: (d) => d.lastError ?? d.responseCode ?? '—' },
          { key: 'x', header: '', cell: (d) => (d.status !== 'delivered' ? <Button size="sm" variant="ghost" onClick={() => retry(d.id)}>Reintentar</Button> : null), className: 'w-28' },
        ]} />
      )}
    </Sheet>
  );
}
