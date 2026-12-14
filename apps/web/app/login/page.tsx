'use client';
import { useRouter, useSearchParams } from 'next/navigation';
import { type FormEvent, Suspense, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { Alert } from '@/components/ui/misc';
import { AuthLayout } from '@/components/auth-layout';
import Link from 'next/link';
import { ApiError, post, setAccessToken } from '@/lib/api';
import { useErrorText } from '@/lib/use-error-text';

type LoginResponse = { accessToken?: string; companyId?: string | null; mfaRequired?: boolean; mfaToken?: string };

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const errorText = useErrorText();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const done = (r: LoginResponse) => {
    setAccessToken(r.accessToken!);
    const next = params.get('next');
    router.replace(r.companyId ? (next && next.startsWith('/') ? next : '/') : '/settings/company?first=1');
  };

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mfaToken) {
        done(await post<LoginResponse>('/auth/mfa/verify', { mfaToken, code }));
      } else {
        const r = await post<LoginResponse>('/auth/login', { email, password });
        if (r.mfaRequired) setMfaToken(r.mfaToken!);
        else done(r);
      }
    } catch (err) {
      setError(err instanceof ApiError ? errorText(err) : 'Ocurrió un error inesperado.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="flex w-full flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{mfaToken ? 'Verificación en dos pasos' : 'Ingresar'}</h1>
        <p className="mt-1 text-base text-ink-soft">
          {mfaToken ? 'Escriba el código de 6 dígitos de su aplicación de autenticación.' : 'Use el correo y la contraseña que le entregó su administrador.'}
        </p>
      </div>
      {params.get('reset') && !error && !mfaToken && <Alert tone="ok">Su contraseña se actualizó. Ingrese con la nueva.</Alert>}
      {error && <Alert>{error}</Alert>}
      {mfaToken ? (
        <Field label="Código">
          {(p) => <Input {...p} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} autoFocus />}
        </Field>
      ) : (
        <>
          <Field label="Correo">{(p) => <Input {...p} type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />}</Field>
          <Field label="Contraseña">{(p) => <Input {...p} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />}</Field>
        </>
      )}
      <Button type="submit" disabled={busy} className="mt-1">{busy ? 'Verificando…' : mfaToken ? 'Verificar' : 'Ingresar'}</Button>
      {!mfaToken && <Link href="/forgot-password" className="text-center text-base text-primary hover:underline">¿Olvidó su contraseña?</Link>}
    </form>
  );
}

export default function LoginPage() {
  return <AuthLayout><Suspense><LoginForm /></Suspense></AuthLayout>;
}
