'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Badge, PageHeader, Spinner } from '@/components/ui/misc';
import { useToast } from '@/components/ui/toast';
import { get, post } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';

interface ModuleRow { code: string; kind: string; label: string; version: string; dependsOn: string[]; alwaysEnabled: boolean; enabled: boolean; enabledAt: string | null }
const kindLabel: Record<string, string> = { core: 'Núcleo', module: 'Módulo', vertical: 'Vertical', localization: 'Localización', integration: 'Integración' };

export default function ModulesPage() {
  const t = useTranslations();
  const { me, reload } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const id = me.activeCompany!.id;
  const q = useQuery({ queryKey: ['company-modules', id], queryFn: () => get<ModuleRow[]>(`/companies/${id}/modules`) });
  const toggle = async (m: ModuleRow) => {
    try {
      await post(`/companies/${id}/modules/${m.code}/${m.enabled ? 'disable' : 'enable'}`);
      await qc.invalidateQueries({ queryKey: ['company-modules', id] });
      await qc.invalidateQueries({ queryKey: ['menu'] });
      await reload();
      toast(m.enabled ? 'Módulo desactivado' : 'Módulo activado');
    } catch (e) { toast(errorText(e as never), 'danger'); }
  };
  return (
    <>
      <PageHeader title="Módulos" description="Active solo lo que la empresa usa. Desactivar un módulo oculta sus pantallas sin borrar datos." />
      {q.isLoading ? <Spinner /> : (
        <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
          {q.data?.map((m) => (
            <li key={m.code} className="flex items-center gap-4 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{t.has(`module.${m.code}`) ? t(`module.${m.code}`) : m.label} <span className="ml-1 text-sm font-normal text-ink-faint">v{m.version}</span></p>
                <p className="text-sm text-ink-soft">{kindLabel[m.kind] ?? m.kind}{m.dependsOn.length > 0 && ` · requiere ${m.dependsOn.map((d) => d.replace('?', ' (opcional)')).join(', ')}`}</p>
              </div>
              {m.enabled ? <Badge tone="ok">Activo</Badge> : <Badge>Inactivo</Badge>}
              <Button size="sm" variant="secondary" disabled={m.alwaysEnabled || m.kind === 'localization'} onClick={() => toggle(m)}
                title={m.alwaysEnabled ? 'Obligatorio' : m.kind === 'localization' ? 'Depende del país de la empresa' : undefined}>
                {m.enabled ? 'Desactivar' : 'Activar'}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-sm text-ink-soft">Los módulos de inventario, compras, ventas, contabilidad y nómina aparecerán aquí a medida que se instalen.</p>
    </>
  );
}
