'use client';
import { CheckCircle2, CircleAlert, FileUp, Info, Loader2, ScanLine } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { ElectronicImportSheet } from '@/components/electronic-import';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/field';
import { Alert, Badge, PageHeader } from '@/components/ui/misc';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { ApiError, post } from '@/lib/api';
import { fmtMoney } from '@/lib/format';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { formatDate } from '@/lib/utils';

interface Row {
  accessKey: string; docType: string; docTypeLabel: string; supplierRuc: string; supplierName: string | null; number: string; date: string; total: number | null;
  status: 'registered' | 'missing' | 'other' | 'invalid'; invoiceId: string | null; note: string | null;
}
interface Result { rows: Row[]; summary: { total: number; registered: number; missing: number; other: number; invalid: number } }

const STATUS = {
  registered: { tone: 'ok', label: 'Registrada' }, missing: { tone: 'danger', label: 'Falta registrar' },
  other: { tone: 'neutral', label: 'Otro tipo' }, invalid: { tone: 'warn', label: 'Clave inválida' },
} as const;

/**
 * The report "Comprobantes electrónicos recibidos" downloaded from SRI en Línea, compared with the purchases: what a
 * supplier invoiced to the company and was never registered shows up, with a button to register it.
 */
export default function ReceivedPage() {
  const { can } = useSession();
  const toast = useToast();
  const errorText = useErrorText();
  const [text, setText] = useState('');
  const [file, setFile] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [register, setRegister] = useState<string | null>(null);
  const compare = async (input = text) => {
    setBusy(true); setError(null);
    try { setResult(await post<Result>('/ec/received/compare', { text: input })); } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'No se pudo comparar'); } finally { setBusy(false); }
  };
  return (
    <>
      <PageHeader title="Comprobantes recibidos" description="Compare lo que sus proveedores le facturaron según el SRI con las compras registradas, para no olvidar ninguna en la declaración." />
      <section className="mb-4 grid grid-cols-1 gap-4 lg:grid-cols-[1fr_1.2fr]">
        <div className="rounded-lg border border-line bg-surface p-4 text-sm text-ink-soft">
          <p className="mb-2 font-semibold text-ink">Cómo obtener el reporte</p>
          <ol className="list-decimal space-y-1 pl-5">
            <li>Ingrese a SRI en Línea con el RUC de la empresa.</li>
            <li>Vaya a <span className="font-medium text-ink">Facturación electrónica → Comprobantes electrónicos recibidos</span>.</li>
            <li>Elija el mes y descargue el listado (archivo .txt).</li>
            <li>Súbalo aquí. También puede pegar claves de acceso sueltas.</li>
          </ol>
          <p className="mt-2 flex items-start gap-1.5 text-ink-faint"><Info className="mt-0.5 size-3.5 shrink-0" />El sistema no guarda su clave de SRI en Línea: usted descarga el archivo y lo sube.</p>
        </div>
        <div className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-4">
          <label className="flex cursor-pointer items-center gap-3 rounded-md border-2 border-dashed border-line-strong px-4 py-3 hover:border-primary">
            <FileUp className="size-5 text-primary" />
            <span className="flex-1"><span className="block font-medium">{file ?? 'Subir el reporte del SRI (.txt)'}</span><span className="block text-sm text-ink-faint">Se compara al instante.</span></span>
            <input type="file" accept=".txt,.csv,text/plain" className="sr-only" onChange={async (e) => {
              const f = e.target.files?.[0]; if (!f) return;
              const t = await f.text(); setFile(f.name); setText(t); void compare(t);
            }} />
          </label>
          <Textarea aria-label="Claves de acceso o contenido del reporte" rows={3} value={text} onChange={(e) => { setText(e.target.value); setFile(null); }} placeholder="…o pegue aquí claves de acceso de 49 dígitos" className="num text-sm" />
          <Button className="self-end" onClick={() => void compare()} disabled={busy || text.replace(/\D/g, '').length < 49}>{busy && <Loader2 className="size-4 animate-spin" />}Comparar</Button>
        </div>
      </section>
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}
      {result && (
        <>
          <div className="stagger mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Comprobantes" value={result.summary.total} />
            <Stat label="Registrados" value={result.summary.registered} tone="ok" />
            <Stat label="Faltan registrar" value={result.summary.missing} tone={result.summary.missing ? 'danger' : 'ok'} />
            <Stat label="Otros (retenciones, notas)" value={result.summary.other + result.summary.invalid} />
          </div>
          {result.summary.missing === 0 && <div className="mb-4"><Alert tone="ok">Todas las facturas recibidas están registradas en Compras.</Alert></div>}
          <DataTable rows={result.rows.map((r) => ({ ...r, id: r.accessKey }))} columns={[
            { key: 's', header: 'Estado', cell: (r) => <Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge>, className: 'w-36' },
            { key: 't', header: 'Tipo', cell: (r) => r.docTypeLabel },
            { key: 'p', header: 'Emisor', cell: (r) => <span><span className="block">{r.supplierName ?? '—'}</span><span className="num block text-xs text-ink-faint">{r.supplierRuc}</span></span> },
            { key: 'n', header: 'Número', cell: (r) => <span className="num">{r.number}</span> },
            { key: 'd', header: 'Fecha', cell: (r) => <span className="num">{formatDate(r.date)}</span> },
            { key: 'v', header: 'Total', cell: (r) => (r.total === null ? '—' : fmtMoney(r.total)), align: 'right' },
            { key: 'a', header: '', cell: (r) => r.status === 'missing' && can('purchasing.invoice.write') && (r.docType === '01')
              ? <Button size="sm" onClick={() => setRegister(r.accessKey)}><ScanLine className="size-4" />Registrar</Button>
              : r.invoiceId ? <Link className="text-sm text-primary hover:underline" href={`/purchasing/invoices?id=${r.invoiceId}`}>Ver compra</Link>
                : r.note ? <span className="text-sm text-ink-faint">{r.note}</span> : null, className: 'w-56' },
          ]} />
        </>
      )}
      <ElectronicImportSheet open={register !== null} initialKey={register} onClose={() => setRegister(null)}
        onCreated={(r) => { setRegister(null); toast(`Borrador creado para ${r.supplier.name}: revíselo y contabilícelo en Compras`); void compare(); }} />
    </>
  );
}

function Stat({ label, value, tone }: { label: string; value: number; tone?: 'ok' | 'danger' }) {
  const Icon = tone === 'danger' ? CircleAlert : tone === 'ok' ? CheckCircle2 : Info;
  return (
    <section className="flex flex-col gap-1 rounded-lg border border-line bg-surface p-4">
      <span className="flex items-center gap-1.5 text-sm text-ink-soft"><Icon className={tone === 'danger' ? 'size-4 text-danger' : tone === 'ok' ? 'size-4 text-ok' : 'size-4'} />{label}</span>
      <span className="num text-2xl font-semibold">{value}</span>
    </section>
  );
}
