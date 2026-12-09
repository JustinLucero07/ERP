'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ShieldCheck, Upload } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select } from '@/components/ui/field';
import { Alert, PageHeader, Section, Spinner } from '@/components/ui/misc';
import { useToast } from '@/components/ui/toast';
import { ApiError, get, put } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { formatDate } from '@/lib/utils';

interface Cert { subject: string; issuer: string; serialNumber: string; validFrom: string; validTo: string; uploadedAt: string; daysLeft: number; expired: boolean }
interface Settings { environment: 'test' | 'production'; obligadoContabilidad: boolean; contribuyenteEspecial: string | null; rimpe: 'none' | 'emprendedor' | 'negocio_popular'; agenteRetencion: string | null; granContribuyente: string | null; softwareProviderRuc: string | null; maxBackdateDays: number; headOfficeAddress: string | null; autoSend: boolean; sendEmail: boolean }

const toBase64 = (f: File) => new Promise<string>((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
  r.onerror = () => reject(r.error);
  r.readAsDataURL(f);
});

export default function EcSettingsPage() {
  const { me, can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const companyId = me.activeCompany?.id;
  const cert = useQuery({ queryKey: ['ec-cert'], queryFn: () => get<Cert | null>('/ec/certificate') });
  const mods = useQuery({ queryKey: ['company-modules', companyId], queryFn: () => get<Array<{ code: string; settings: Partial<Settings> }>>(`/companies/${companyId}/modules`), enabled: !!companyId });
  const [file, setFile] = useState<File | null>(null);
  const [password, setPassword] = useState('');
  const [s, setS] = useState<Settings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const current = mods.data?.find((m) => m.code === 'loc-ec')?.settings;
  if (current && !s) setS({ environment: 'test', obligadoContabilidad: false, contribuyenteEspecial: null, rimpe: 'none', agenteRetencion: null, granContribuyente: null, softwareProviderRuc: null, maxBackdateDays: 0, headOfficeAddress: null, autoSend: true, sendEmail: true, ...current });
  const upload = async () => {
    setError(null);
    try {
      await put('/ec/certificate', { p12Base64: await toBase64(file!), password });
      setFile(null); setPassword('');
      await qc.invalidateQueries({ queryKey: ['ec-cert'] });
      toast('Certificado cargado y validado');
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  const saveSettings = async () => {
    setError(null);
    try {
      await put(`/companies/${companyId}/modules/loc-ec/settings`, { ...s, contribuyenteEspecial: s!.contribuyenteEspecial || null, agenteRetencion: s!.agenteRetencion || null, granContribuyente: s!.granContribuyente || null, softwareProviderRuc: s!.softwareProviderRuc || null, headOfficeAddress: s!.headOfficeAddress || null });
      await qc.invalidateQueries({ queryKey: ['company-modules'] });
      toast('Parámetros de facturación electrónica guardados');
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  return (
    <>
      <PageHeader title="Facturación electrónica (SRI)" description="Firma electrónica de la empresa y datos tributarios que se imprimen en cada comprobante." />
      {error && <div className="mb-3 max-w-3xl"><Alert>{error}</Alert></div>}
      <div className="flex max-w-3xl flex-col gap-6">
        <Section title="Firma electrónica (.p12)">
          {cert.isLoading ? <Spinner /> : cert.data ? (
            <div className="mb-4 flex items-start gap-3 rounded-md border border-line p-3">
              <ShieldCheck className={cert.data.expired || cert.data.daysLeft < 30 ? 'size-5 text-danger' : 'size-5 text-ok'} />
              <div className="text-base">
                <p className="font-medium">{cert.data.subject}</p>
                <p className="text-sm text-ink-soft">Emitido por {cert.data.issuer} · serie {cert.data.serialNumber}</p>
                <p className="text-sm">{cert.data.expired ? 'VENCIDO' : `Vigente hasta ${formatDate(cert.data.validTo.slice(0, 10))} (${cert.data.daysLeft} días)`}</p>
              </div>
            </div>
          ) : <p className="mb-4 text-base text-warn">No hay firma cargada: los comprobantes quedan pendientes hasta subirla.</p>}
          {can('ec.certificate.manage') && (
            <div className="grid grid-cols-[1fr_14rem_auto] items-end gap-3">
              <Field label={cert.data ? 'Reemplazar por un nuevo archivo' : 'Archivo .p12 / .pfx'}>{(p) => <Input {...p} type="file" accept=".p12,.pfx,application/x-pkcs12" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />}</Field>
              <Field label="Contraseña de la firma">{(p) => <Input {...p} type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} />}</Field>
              <Button onClick={upload} disabled={!file || !password}><Upload className="size-4" />Cargar</Button>
            </div>
          )}
          <p className="mt-2 text-sm text-ink-soft">El archivo y su contraseña se guardan cifrados; nunca se muestran ni se descargan.</p>
        </Section>
        <Section title="Datos tributarios y envío">
          {!s ? <Spinner /> : (
            <fieldset disabled={!can('core.module.manage')} className="grid grid-cols-2 gap-3">
              <Field label="Ambiente del SRI">{(p) => <Select {...p} value={s.environment} onChange={(e) => setS({ ...s, environment: e.target.value as Settings['environment'] })}><option value="test">Pruebas</option><option value="production">Producción</option></Select>}</Field>
              <Field label="Régimen RIMPE">{(p) => <Select {...p} value={s.rimpe} onChange={(e) => setS({ ...s, rimpe: e.target.value as Settings['rimpe'] })}><option value="none">No aplica</option><option value="emprendedor">Emprendedor</option><option value="negocio_popular">Negocio popular</option></Select>}</Field>
              <Field label="Contribuyente especial — N.º de resolución" hint="Vacío si no aplica">{(p) => <Input {...p} value={s.contribuyenteEspecial ?? ''} onChange={(e) => setS({ ...s, contribuyenteEspecial: e.target.value })} />}</Field>
              <Field label="Agente de retención — N.º de resolución" hint="Vacío si no aplica">{(p) => <Input {...p} value={s.agenteRetencion ?? ''} onChange={(e) => setS({ ...s, agenteRetencion: e.target.value })} />}</Field>
              <Field label="Gran contribuyente — N.º de resolución" hint="Leyenda obligatoria en facturas y notas (ficha SRI, anexo 24)">{(p) => <Input {...p} value={s.granContribuyente ?? ''} onChange={(e) => setS({ ...s, granContribuyente: e.target.value })} />}</Field>
              <Field label="RUC del proveedor del sistema" hint="Vacío = el de la instalación. Va en cada comprobante (Res. NAC-DGERCGC26-00000027); no se agrega si es el RUC de la propia empresa">{(p) => <Input {...p} className="num" value={s.softwareProviderRuc ?? ''} onChange={(e) => setS({ ...s, softwareProviderRuc: e.target.value.replace(/\D/g, '').slice(0, 13) })} />}</Field>
              <Field label="Días de emisión con fecha anterior" hint="Solo producción. El SRI exige transmitir en el momento: 0 = solo con la fecha de hoy">{(p) => <Input {...p} className="num" value={String(s.maxBackdateDays)} onChange={(e) => setS({ ...s, maxBackdateDays: Math.min(30, Number(e.target.value.replace(/\D/g, '') || 0)) })} />}</Field>
              <Field label="Dirección matriz" className="col-span-2" hint="Vacío = dirección de la sucursal principal">{(p) => <Input {...p} value={s.headOfficeAddress ?? ''} onChange={(e) => setS({ ...s, headOfficeAddress: e.target.value })} />}</Field>
              <div className="col-span-2 flex flex-col gap-2">
                <Checkbox label="Obligado a llevar contabilidad" checked={s.obligadoContabilidad} onChange={(v) => setS({ ...s, obligadoContabilidad: v })} />
                <Checkbox label="Firmar y enviar al SRI automáticamente al emitir" checked={s.autoSend} onChange={(v) => setS({ ...s, autoSend: v })} />
                <Checkbox label="Enviar XML y RIDE por correo al receptor cuando se autoriza" checked={s.sendEmail} onChange={(v) => setS({ ...s, sendEmail: v })} />
              </div>
              {s.environment === 'production' && <div className="col-span-2"><Alert tone="warn">En producción los comprobantes tienen validez tributaria. Verifique antes que la empresa esté habilitada como emisor electrónico en el SRI.</Alert></div>}
              <div className="col-span-2"><Button onClick={saveSettings}>Guardar parámetros</Button></div>
            </fieldset>
          )}
        </Section>
      </div>
    </>
  );
}
