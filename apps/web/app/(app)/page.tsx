'use client';
import Link from 'next/link';
import { EmptyState, PageHeader } from '@/components/ui/misc';
import { Button } from '@/components/ui/button';
import { useSession } from '@/lib/session';
import { Dashboard } from '@/components/dashboard';

export default function HomePage() {
  const { me } = useSession();
  const c = me.activeCompany;
  if (!c) {
    return (
      <EmptyState
        title="Todavía no hay una empresa activa"
        action={me.user.isTenantAdmin ? <span className="flex gap-2"><Link href="/setup"><Button>Configurar con el asistente</Button></Link><Link href="/settings/company?first=1"><Button variant="secondary">Crear manualmente</Button></Link></span> : undefined}
      >
        {me.user.isTenantAdmin ? 'Cree una empresa para empezar a registrar terceros, sucursales y usuarios.' : 'Pida al administrador que le asigne una empresa.'}
      </EmptyState>
    );
  }
  return (
    <>
      <PageHeader title={`Hola, ${me.user.fullName.split(' ')[0]}`} description={`Está trabajando en ${c.legalName.replace(/\.$/, "")}.`} />
      <Dashboard />
    </>
  );
}
