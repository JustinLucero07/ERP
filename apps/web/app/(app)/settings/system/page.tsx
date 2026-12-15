'use client';
import { useQuery } from '@tanstack/react-query';
import { DatabaseBackup, HardDrive, ShieldCheck, Tag } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Alert, Badge, PageHeader, Section, Spinner } from '@/components/ui/misc';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { ApiError, get, post } from '@/lib/api';
import { useErrorText } from '@/lib/use-error-text';
import { cn, formatDateTime } from '@/lib/utils';

interface BackupRun { id: string; requestedBy: string | null; requestedAt: string; startedAt: string | null; finishedAt: string | null; status: 'pending' | 'running' | 'ok' | 'error'; name: string | null; dbBytes: number | null; filesBytes: number | null; message: string | null }
interface Status { version: string; databaseBytes: number; lastBackup: BackupRun | null; backupHealth: 'ok' | 'warn' | 'danger' | 'none'; backups: BackupRun[]; pending: boolean }

const size = (b: number | null) => (b === null ? '—' : b < 1024 ** 2 ? `${(b / 1024).toFixed(0)} KB` : b < 1024 ** 3 ? `${(b / 1024 ** 2).toFixed(1)} MB` : `${(b / 1024 ** 3).toFixed(2)} GB`);
const HEALTH = {
  ok: { tone: 'ok', text: 'Al día', hint: 'El último respaldo tiene menos de un día.' },
  warn: { tone: 'warn', text: 'Atrasado', hint: 'El último respaldo tiene más de un día: revise el contenedor de mantenimiento.' },
  danger: { tone: 'danger', text: 'Sin respaldo reciente', hint: 'Hace más de tres días que no hay respaldo. Haga uno ahora y revise la configuración.' },
  none: { tone: 'warn', text: 'Sin respaldos', hint: 'Todavía no hay respaldos registrados.' },
} as const;
const DOT = { ok: 'bg-ok', warn: 'bg-warn', danger: 'bg-danger' } as const;
const STATUS: Record<BackupRun['status'], { tone: 'neutral' | 'primary' | 'ok' | 'danger'; label: string }> = {
  pending: { tone: 'neutral', label: 'En cola' }, running: { tone: 'primary', label: 'En curso' }, ok: { tone: 'ok', label: 'Correcto' }, error: { tone: 'danger', label: 'Falló' },
};

/** Version, database size and backups, with "back up now" (the maintenance container picks the request within 30 s). */
export default function SystemPage() {
  const toast = useToast();
  const errorText = useErrorText();
  const [error, setError] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['system-status'], queryFn: () => get<Status>('/system/status'), refetchInterval: (query) => (query.state.data?.pending ? 5000 : false) });
  const backup = async () => {
    setError(null);
    try { await post('/system/backups'); toast('Respaldo solicitado: empieza en menos de un minuto'); await q.refetch(); } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'No se pudo solicitar el respaldo'); }
  };
  if (!q.data) return <Spinner />;
  const s = q.data;
  const h = HEALTH[s.backupHealth];
  return (
    <>
      <PageHeader title="Sistema y respaldos" description="Estado de la instalación y copias de seguridad de la base de datos y los adjuntos."
        actions={<Button onClick={() => void backup()} disabled={s.pending}><DatabaseBackup className="size-4" />{s.pending ? 'Respaldando…' : 'Respaldar ahora'}</Button>} />
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}
      <div className="stagger mb-4 grid grid-cols-1 gap-4 md:grid-cols-3">
        <Card icon={ShieldCheck} label="Respaldos" value={<span className="flex items-center gap-2"><span className={cn('size-2.5 rounded-full', DOT[h.tone])} aria-hidden />{h.text}</span>}
          caption={s.lastBackup?.finishedAt ? `Último: ${formatDateTime(s.lastBackup.finishedAt)}` : h.hint} />
        <Card icon={HardDrive} label="Base de datos" value={size(s.databaseBytes)} caption="Tamaño actual en el servidor" />
        <Card icon={Tag} label="Versión" value={s.version} caption="Actualice con update.sh" />
      </div>
      {s.backupHealth !== 'ok' && <div className="mb-4"><Alert tone={h.tone === 'danger' ? 'danger' : 'warn'}>{h.hint}</Alert></div>}
      <Section title="Últimos respaldos">
        <DataTable rows={s.backups} empty={<p className="py-6 text-center text-ink-faint">Aún no hay respaldos.</p>} columns={[
          { key: 'w', header: 'Fecha', cell: (r) => <span className="num">{formatDateTime(r.finishedAt ?? r.startedAt ?? r.requestedAt)}</span> },
          { key: 'k', header: 'Origen', cell: (r) => (r.requestedBy ? 'Manual' : 'Automático') },
          { key: 'n', header: 'Carpeta', cell: (r) => <span className="num text-ink-soft">{r.name ?? '—'}</span> },
          { key: 'd', header: 'Base', cell: (r) => <span className="num">{size(r.dbBytes)}</span>, className: 'text-right' },
          { key: 'f', header: 'Adjuntos', cell: (r) => <span className="num">{size(r.filesBytes)}</span>, className: 'text-right' },
          { key: 's', header: 'Estado', cell: (r) => <span title={r.message ?? undefined}><Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge></span> },
        ]} />
        <p className="mt-3 text-sm text-ink-faint">Los respaldos se guardan en la carpeta <span className="num">backups/</span> del servidor. Configure una copia fuera del servidor con BACKUP_OFFSITE_CMD (manual de instalación).</p>
      </Section>
    </>
  );
}

function Card({ icon: Icon, label, value, caption }: { icon: typeof Tag; label: string; value: React.ReactNode; caption: string }) {
  return (
    <section className="flex flex-col gap-1 rounded-lg border border-line bg-surface p-4">
      <span className="flex items-center gap-2 text-sm text-ink-soft"><Icon className="size-4" />{label}</span>
      <span className="text-xl font-semibold">{value}</span>
      <span className="text-sm text-ink-faint">{caption}</span>
    </section>
  );
}
