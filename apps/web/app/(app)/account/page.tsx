'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Laptop, LogOut, Mail, Monitor, Moon, ShieldCheck, Smartphone, Sun } from 'lucide-react';
import qrcode from 'qrcode-generator';
import { useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select } from '@/components/ui/field';
import { Alert, Badge, PageHeader, Section, Spinner } from '@/components/ui/misc';
import { useToast } from '@/components/ui/toast';
import { del, get, patch, post, put } from '@/lib/api';
import { useInstallApp } from '@/lib/pwa';
import { useSession } from '@/lib/session';
import { type ThemeChoice, useTheme } from '@/lib/theme';
import { useErrorText } from '@/lib/use-error-text';
import { useForm } from '@/lib/use-form';
import { cn, formatDateTime } from '@/lib/utils';

interface SessionRow { id: string; device: string; ip: string | null; lastUsedAt: string; startedAt: string; current: boolean }

/** Personal settings: profile, appearance, password, two-step verification, open sessions and the installable app. */
export default function AccountPage() {
  return (
    <>
      <PageHeader title="Mi cuenta" description="Sus datos, la apariencia del sistema y la seguridad de su acceso." />
      <div className="stagger flex max-w-3xl flex-col gap-4">
        <Profile />
        <Appearance />
        <DailyDigest />
        <TwoStep />
        <Sessions />
        <Password />
        <InstallApp />
      </div>
    </>
  );
}

function Profile() {
  const { me, reload } = useSession();
  const toast = useToast();
  const errorText = useErrorText();
  const form = useForm({ fullName: me.user.fullName });
  const save = () => form.submit(async () => { await patch('/me', { fullName: form.values.fullName }); await reload(); toast('Nombre actualizado'); }, errorText);
  return (
    <Section title="Perfil" actions={<Button size="sm" onClick={save} disabled={form.submitting || form.values.fullName.trim() === me.user.fullName}>Guardar</Button>}>
      {form.formError && <div className="mb-3"><Alert>{form.formError}</Alert></div>}
      <div className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
        <Field label="Nombre completo" error={form.errors.fullName}>{(p) => <Input {...p} value={form.values.fullName} onChange={(e) => form.set('fullName', e.target.value)} />}</Field>
        <Field label="Correo" hint="Para cambiarlo, pídalo a un administrador.">{(p) => <Input {...p} value={me.user.email} disabled />}</Field>
      </div>
    </Section>
  );
}

const THEMES: Array<{ value: ThemeChoice; label: string; icon: typeof Sun }> = [
  { value: 'light', label: 'Claro', icon: Sun }, { value: 'dark', label: 'Oscuro', icon: Moon }, { value: 'system', label: 'Como el sistema', icon: Monitor },
];

function Appearance() {
  const { choice, setTheme } = useTheme();
  return (
    <Section title="Apariencia">
      <div role="radiogroup" aria-label="Tema" className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {THEMES.map((t) => (
          <button key={t.value} type="button" role="radio" aria-checked={choice === t.value} onClick={() => setTheme(t.value)}
            className={cn('group flex flex-col gap-2 rounded-lg border p-2 text-left transition-colors', choice === t.value ? 'border-primary ring-1 ring-primary' : 'border-line hover:border-line-strong')}>
            <ThemeThumb kind={t.value} />
            <span className="flex items-center gap-2 px-1 text-sm font-medium"><t.icon className="size-4" />{t.label}</span>
          </button>
        ))}
      </div>
    </Section>
  );
}

/** Miniature of the interface in each theme. */
function ThemeThumb({ kind }: { kind: ThemeChoice }) {
  const pane = (dark: boolean) => (
    <div className={cn('flex h-full flex-1 gap-1 p-1.5', dark ? 'bg-[#0f151b]' : 'bg-[#f5f7f9]')}>
      <div className={cn('w-1/4 rounded-sm', dark ? 'bg-[#161e26]' : 'bg-[#e8edf1]')} />
      <div className="flex flex-1 flex-col gap-1">
        <div className={cn('h-2 w-2/3 rounded-sm', dark ? 'bg-[#26313c]' : 'bg-[#dce2e8]')} />
        <div className={cn('flex-1 rounded-sm', dark ? 'bg-[#161e26]' : 'bg-white')} />
        <div className="h-2 w-1/3 rounded-sm bg-primary" />
      </div>
    </div>
  );
  return <div className="flex h-20 overflow-hidden rounded-md border border-line">{kind === 'system' ? <>{pane(false)}{pane(true)}</> : pane(kind === 'dark')}</div>;
}

interface Digest { enabled: boolean; hour: number; lastSent?: string | null }

/** Morning e-mail with the user's indicators and alerts of the active company, at the hour they choose. */
function DailyDigest() {
  const { me } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['pref', 'digest', me.activeCompany?.id], queryFn: () => get<{ value: Digest | null }>('/me/preferences/digest'), enabled: !!me.activeCompany });
  const [sending, setSending] = useState(false);
  if (!me.activeCompany) return null;
  const d: Digest = { enabled: false, hour: 7, ...(q.data?.value ?? {}) };
  const save = async (next: Digest) => {
    qc.setQueryData(['pref', 'digest', me.activeCompany?.id], { value: next });
    await put('/me/preferences/digest', { value: { enabled: next.enabled, hour: next.hour, lastSent: next.lastSent ?? null } });
    toast(next.enabled ? `Recibirá el resumen cada día a las ${next.hour}:00` : 'Resumen diario desactivado');
  };
  const test = async () => {
    setSending(true);
    try { const r = await post<{ to: string }>('/me/digest/test'); toast(`Resumen enviado a ${r.to}`); } catch { toast('No se pudo enviar: revise la configuración del correo del servidor'); } finally { setSending(false); }
  };
  return (
    <Section title="Resumen diario" actions={<Button size="sm" variant="ghost" onClick={() => void test()} disabled={sending}><Mail className="size-4" />Enviarme uno ahora</Button>}>
      <p className="mb-3 text-ink-soft">Cada mañana, un correo con sus indicadores de <span className="font-medium text-ink">{me.activeCompany.tradeName ?? me.activeCompany.legalName}</span> (ventas de ayer, cobros y pagos que vencen, productos por agotarse) y las alertas del día. Incluye solo lo que su rol puede ver.</p>
      <div className="flex flex-wrap items-center gap-4">
        <Checkbox label="Recibir el resumen diario" checked={d.enabled} onChange={(v) => void save({ ...d, enabled: v })} />
        <label className="flex items-center gap-2 text-sm text-ink-soft">
          a las
          <Select aria-label="Hora del resumen" className="w-24" value={d.hour} disabled={!d.enabled} onChange={(e) => void save({ ...d, hour: Number(e.target.value) })}>
            {[5, 6, 7, 8, 9, 10, 11, 12].map((h) => <option key={h} value={h}>{h}:00</option>)}
          </Select>
        </label>
      </div>
    </Section>
  );
}

function TwoStep() {
  const { me, reload } = useSession();
  const toast = useToast();
  const errorText = useErrorText();
  const [enroll, setEnroll] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const form = useForm({ code: '', password: '' });
  const svg = useMemo(() => {
    if (!enroll) return '';
    const qr = qrcode(0, 'M');
    qr.addData(enroll.otpauthUrl);
    qr.make();
    return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  }, [enroll]);
  const start = () => form.submit(async () => setEnroll(await post<{ secret: string; otpauthUrl: string }>('/auth/mfa/enroll')), errorText);
  const activate = () => form.submit(async () => {
    await post('/auth/mfa/activate', { code: form.values.code });
    setEnroll(null); form.setValues({ code: '', password: '' }); await reload(); toast('Verificación en dos pasos activada');
  }, errorText);
  const disable = () => form.submit(async () => {
    await post('/auth/mfa/disable', { code: form.values.code, password: form.values.password });
    form.setValues({ code: '', password: '' }); await reload(); toast('Verificación en dos pasos desactivada');
  }, errorText);
  const codeField = (
    <Field label="Código de 6 dígitos" error={form.errors.code}>
      {(p) => <Input {...p} className="num w-40 tracking-[0.3em]" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={form.values.code}
        onChange={(e) => form.set('code', e.target.value.replace(/\D/g, ''))} />}
    </Field>
  );
  return (
    <Section title="Verificación en dos pasos" actions={me.user.mfaEnabled ? <Badge tone="ok"><ShieldCheck className="mr-1 inline size-3.5" />Activa</Badge> : <Badge tone="warn">Desactivada</Badge>}>
      {form.formError && <div className="mb-3"><Alert>{form.formError}</Alert></div>}
      {me.user.mfaEnabled ? (
        <div className="flex flex-col gap-3">
          <p className="text-ink-soft">Al ingresar se le pide el código de su aplicación de autenticación además de la contraseña.</p>
          <div className="flex flex-wrap items-end gap-3">
            {codeField}
            <Field label="Contraseña">{(p) => <Input {...p} type="password" autoComplete="current-password" value={form.values.password} onChange={(e) => form.set('password', e.target.value)} />}</Field>
            <Button variant="danger" onClick={disable} disabled={form.submitting || form.values.code.length !== 6 || !form.values.password}>Desactivar</Button>
          </div>
        </div>
      ) : enroll ? (
        <div className="flex flex-col gap-4 sm:flex-row">
          {/* generated locally from the secret: the QR never leaves the browser */}
          <div className="size-44 shrink-0 rounded-md border border-line bg-white p-1 [&_svg]:size-full" aria-label="Código QR para la aplicación de autenticación" role="img" dangerouslySetInnerHTML={{ __html: svg }} />
          <div className="flex flex-col gap-3">
            <ol className="list-decimal pl-5 text-ink-soft">
              <li>Abra Google Authenticator, Microsoft Authenticator u otra aplicación similar.</li>
              <li>Escanee el código QR, o escriba la clave <span className="num rounded bg-paper px-1 font-medium text-ink">{enroll.secret}</span>.</li>
              <li>Escriba el código que muestra la aplicación.</li>
            </ol>
            <div className="flex items-end gap-3">{codeField}<Button onClick={activate} disabled={form.submitting || form.values.code.length !== 6}>Activar</Button></div>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-lg text-ink-soft">Proteja su cuenta: aunque alguien conozca su contraseña, no podrá ingresar sin el código de su celular.</p>
          <Button onClick={start} disabled={form.submitting}>Configurar</Button>
        </div>
      )}
    </Section>
  );
}

function Sessions() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['my-sessions'], queryFn: () => get<SessionRow[]>('/auth/sessions') });
  const [all, setAll] = useState(false);
  const close = async (s: SessionRow) => { await del(`/auth/sessions/${s.id}`); await qc.invalidateQueries({ queryKey: ['my-sessions'] }); toast(`Sesión cerrada en ${s.device}`); };
  const closeOthers = async () => {
    const r = await del<{ closed: number }>('/auth/sessions');
    await qc.invalidateQueries({ queryKey: ['my-sessions'] });
    toast(r.closed === 1 ? 'Se cerró 1 sesión' : `Se cerraron ${r.closed} sesiones`);
  };
  // the current one first, then the most recent
  const list = [...(q.data ?? [])].sort((a, b) => Number(b.current) - Number(a.current));
  const others = list.filter((s) => !s.current).length;
  return (
    <Section title="Sesiones abiertas" actions={others > 0 && <Button size="sm" variant="danger" onClick={() => void closeOthers()}><LogOut className="size-4" />Cerrar todas las demás ({others})</Button>}>
      {!q.data ? <Spinner /> : (
        <ul className="flex flex-col divide-y divide-line">
          {(all ? list : list.slice(0, 5)).map((s) => {
            const Icon = /Android|iPhone/.test(s.device) ? Smartphone : Laptop;
            return (
              <li key={s.id} className="flex items-center gap-3 py-2.5">
                <span className="grid size-9 place-items-center rounded-md bg-paper text-ink-soft"><Icon className="size-4" /></span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2 font-medium">{s.device}{s.current && <Badge tone="primary">Esta sesión</Badge>}</span>
                  <span className="num block text-sm text-ink-faint">Desde {formatDateTime(s.startedAt)} · última actividad {formatDateTime(s.lastUsedAt)}{s.ip ? ` · IP ${s.ip}` : ''}</span>
                </span>
                {!s.current && <Button size="sm" variant="ghost" onClick={() => void close(s)}><LogOut className="size-4" />Cerrar</Button>}
              </li>
            );
          })}
        </ul>
      )}
      {list.length > 5 && <button type="button" className="mt-1 text-sm text-primary hover:underline" onClick={() => setAll((v) => !v)}>{all ? 'Ver menos' : `Ver todas (${list.length})`}</button>}
      <p className="mt-2 text-sm text-ink-faint">Si inicia sesión desde un dispositivo nuevo le avisamos por correo.</p>
    </Section>
  );
}

function Password() {
  const toast = useToast();
  const errorText = useErrorText();
  const form = useForm({ currentPassword: '', newPassword: '', confirm: '' });
  const v = form.values;
  const save = () => (v.newPassword !== v.confirm ? form.setFormError('La confirmación no coincide con la nueva contraseña.') : form.submit(async () => {
    await post('/me/password', { currentPassword: v.currentPassword, newPassword: v.newPassword });
    form.setValues({ currentPassword: '', newPassword: '', confirm: '' }); toast('Contraseña actualizada');
  }, errorText));
  return (
    <Section title="Contraseña" actions={<Button size="sm" onClick={save} disabled={form.submitting || !v.currentPassword || !v.newPassword}>Cambiar</Button>}>
      {form.formError && <div className="mb-3"><Alert>{form.formError}</Alert></div>}
      <div className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-3">
        <Field label="Contraseña actual">{(p) => <Input {...p} type="password" autoComplete="current-password" value={v.currentPassword} onChange={(e) => form.set('currentPassword', e.target.value)} />}</Field>
        <Field label="Nueva contraseña" error={form.errors.newPassword} hint="Al menos 8 caracteres, con letras y números.">{(p) => <Input {...p} type="password" autoComplete="new-password" value={v.newPassword} onChange={(e) => form.set('newPassword', e.target.value)} />}</Field>
        <Field label="Confirmar">{(p) => <Input {...p} type="password" autoComplete="new-password" value={v.confirm} onChange={(e) => form.set('confirm', e.target.value)} />}</Field>
      </div>
    </Section>
  );
}

function InstallApp() {
  const { available, install } = useInstallApp();
  const [standalone, setStandalone] = useState(false);
  useEffect(() => setStandalone(window.matchMedia('(display-mode: standalone)').matches), []);
  return (
    <Section title="Aplicación">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-lg text-ink-soft">
          {standalone ? 'Está usando el sistema como aplicación instalada.' : 'Instálelo en su computadora o celular: se abre en su propia ventana, con ícono, como cualquier aplicación.'}
        </p>
        {!standalone && (available
          ? <Button onClick={() => void install()}><Download className="size-4" />Instalar aplicación</Button>
          : <span className="text-sm text-ink-faint">Use «Instalar» o «Agregar a la pantalla de inicio» en el menú del navegador.</span>)}
      </div>
    </Section>
  );
}
