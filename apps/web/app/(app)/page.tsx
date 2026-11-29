'use client';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Badge, EmptyState, PageHeader, Section } from '@/components/ui/misc';
import { Button } from '@/components/ui/button';
import { useSession } from '@/lib/session';
import { companyColor } from '@/lib/utils';

export default function HomePage() {
  const { me, can } = useSession();
  const t = useTranslations();
  const c = me.activeCompany;
  if (!c) {
    return (
      <EmptyState
        title="Todavía no hay una empresa activa"
        action={me.user.isTenantAdmin ? <Link href="/settings/company?first=1"><Button>Crear la primera empresa</Button></Link> : undefined}
      >
        {me.user.isTenantAdmin ? 'Cree una empresa para empezar a registrar terceros, sucursales y usuarios.' : 'Pida al administrador que le asigne una empresa.'}
      </EmptyState>
    );
  }
  return (
    <>
      <PageHeader title={`Hola, ${me.user.fullName.split(' ')[0]}`} description={`Está trabajando en ${c.legalName.replace(/\.$/, "")}.`} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Section title="Empresa activa">
          <div className="flex items-start gap-4">
            <span className="mt-1 h-12 w-1.5 rounded-full" style={{ background: companyColor(c.id) }} />
            <dl className="grid flex-1 grid-cols-2 gap-x-6 gap-y-3 text-base">
              <div><dt className="text-sm text-ink-faint">Razón social</dt><dd className="font-medium">{c.legalName}</dd></div>
              <div><dt className="text-sm text-ink-faint">RUC</dt><dd className="num">{c.taxId}</dd></div>
              <div><dt className="text-sm text-ink-faint">Moneda base</dt><dd>{c.baseCurrency}</dd></div>
              <div><dt className="text-sm text-ink-faint">Localización</dt><dd>{c.localizationCode === 'ec' ? 'Ecuador (SRI)' : 'Genérica'}</dd></div>
            </dl>
          </div>
        </Section>
        <Section title="Módulos activos">
          <div className="flex flex-wrap gap-1.5">
            {me.modules.map((m) => <Badge key={m} tone="primary">{t.has(`module.${m}`) ? t(`module.${m}`) : m}</Badge>)}
          </div>
          <p className="mt-3 text-sm text-ink-soft">Inventario, compras, ventas y contabilidad se habilitan en las siguientes fases.</p>
        </Section>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        {can('core.party.read') && <Link href="/parties"><Button variant="secondary">Ver terceros</Button></Link>}
        {can('core.user.read') && <Link href="/settings/users"><Button variant="secondary">Gestionar usuarios</Button></Link>}
      </div>
    </>
  );
}
