'use client';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { type FormEvent, Suspense, useState } from 'react';
import { AuthLayout } from '@/components/auth-layout';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { Alert } from '@/components/ui/misc';
import { ApiError, post } from '@/lib/api';
import { useErrorText } from '@/lib/use-error-text';

function ResetForm() {
  const params = useSearchParams();
  const router = useRouter();
  const errorText = useErrorText();
  const token = params.get('token') ?? '';
  const [f, setF] = useState({ password: '', confirm: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const mismatch = f.confirm.length > 0 && f.password !== f.confirm;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try { await post('/auth/password/reset', { token, password: f.password }); router.replace('/login?reset=1'); }
    catch (err) { setError(err instanceof ApiError ? errorText(err) : 'Ocurrió un error inesperado.'); }
    finally { setBusy(false); }
  };
  if (!token) return <div className="flex flex-col gap-3"><Alert>El enlace está incompleto. Pida uno nuevo.</Alert><Link href="/forgot-password" className="text-primary hover:underline">Recuperar la contraseña</Link></div>;
  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Nueva contraseña</h1>
        <p className="mt-1 text-base text-ink-soft">Al menos 10 caracteres, con letras y números. Se cerrarán las sesiones abiertas en otros equipos.</p>
      </div>
      {error && <Alert>{error}</Alert>}
      <Field label="Nueva contraseña">{(p) => <Input {...p} type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required autoFocus />}</Field>
      <Field label="Repita la contraseña" error={mismatch ? 'No coincide' : undefined}>{(p) => <Input {...p} type="password" autoComplete="new-password" value={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.value })} required />}</Field>
      <Button type="submit" disabled={busy || mismatch || f.password.length < 10}>{busy ? 'Guardando…' : 'Guardar contraseña'}</Button>
    </form>
  );
}

export default function ResetPasswordPage() {
  return <AuthLayout><Suspense><ResetForm /></Suspense></AuthLayout>;
}
