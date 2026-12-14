'use client';
import Link from 'next/link';
import { type FormEvent, useState } from 'react';
import { AuthLayout } from '@/components/auth-layout';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { Alert } from '@/components/ui/misc';
import { ApiError, post } from '@/lib/api';
import { useErrorText } from '@/lib/use-error-text';

export default function ForgotPasswordPage() {
  const errorText = useErrorText();
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try { await post('/auth/password/forgot', { email }); setSent(true); }
    catch (err) { setError(err instanceof ApiError ? errorText(err) : 'Ocurrió un error inesperado.'); }
    finally { setBusy(false); }
  };
  return (
    <AuthLayout>
      {sent ? (
        <div className="flex flex-col gap-4">
          <h1 className="text-2xl font-semibold tracking-tight">Revise su correo</h1>
          <p className="text-base text-ink-soft">Si <span className="font-medium text-ink">{email}</span> está registrado, le enviamos un enlace para crear una nueva contraseña. Vale 30 minutos.</p>
          <p className="text-base text-ink-soft">¿No llegó? Revise la carpeta de correo no deseado o pida ayuda a su administrador.</p>
          <Link href="/login" className="text-base text-primary hover:underline">Volver a ingresar</Link>
        </div>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Recuperar la contraseña</h1>
            <p className="mt-1 text-base text-ink-soft">Escriba su correo y le enviaremos un enlace para crear una nueva.</p>
          </div>
          {error && <Alert>{error}</Alert>}
          <Field label="Correo">{(p) => <Input {...p} type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />}</Field>
          <Button type="submit" disabled={busy}>{busy ? 'Enviando…' : 'Enviar enlace'}</Button>
          <Link href="/login" className="text-center text-base text-primary hover:underline">Volver a ingresar</Link>
        </form>
      )}
    </AuthLayout>
  );
}
