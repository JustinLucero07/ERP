'use client';
import { useQuery } from '@tanstack/react-query';
import { Download, FileText } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Select } from '@/components/ui/field';
import { Alert, EmptyState, PageHeader, Section, Spinner } from '@/components/ui/misc';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { ApiError, get, openFile } from '@/lib/api';
import { fmtMoney } from '@/lib/format';
import { useErrorText } from '@/lib/use-error-text';
import { cn } from '@/lib/utils';

const MONTHS = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const SRI_RATE: Record<string, string> = { '0': 'Tarifa 0 %', '6': 'No objeto de IVA', '7': 'Exento de IVA' };

interface AtsSummary { fileName: string; summary: { purchases: number; sales: number; cancelled: number; purchasesTaxed: string; purchasesVat: string; incomeWithheld: string; vatWithheld: string; salesTaxed: string; salesVat: string } }
interface Declarations {
  form103: { lines: Array<{ code: string; name: string; rate: string; base: string; withheld: string }>; total: string };
  form104: { sales: Array<{ sriCode: string; rate: string; base: string; vat: string }>; purchases: Array<{ sriCode: string; rate: string; base: string; vat: string }>;
    vatWithheldBySupplierRate: Array<{ rate: string; withheld: string }>; salesVat: string; purchasesVat: string };
  note: string;
}
interface RdepRow { employeeId: string; idNumber: string; name: string; taxable: string; iess: string; base: string; caused: string; rebate: string; afterRebate: string; withheld: string; difference: string }

type Tab = 'ats' | 'decl' | 'rdep';

export default function FilingsPage() {
  const now = new Date();
  const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const [tab, setTab] = useState<Tab>('ats');
  const [period, setPeriod] = useState({ year: prev.getFullYear(), month: prev.getMonth() + 1 });
  const [rdepYear, setRdepYear] = useState(now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear());
  const years = Array.from({ length: 5 }, (_, i) => now.getFullYear() - i);
  return (
    <>
      <PageHeader title="Anexos y declaraciones" description="Archivos para el SRI generados con los documentos del sistema: ATS mensual, valores de apoyo para los formularios 103 y 104, RDEP anual y formulario 107. Revíselos y súbalos en SRI en Línea." />
      <div className="mb-4 flex gap-1 border-b border-line" role="tablist">
        {([['ats', 'ATS mensual'], ['decl', 'Formularios 103 y 104'], ['rdep', 'RDEP y formulario 107']] as Array<[Tab, string]>).map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={cn('-mb-px border-b-2 px-4 py-2 text-base', tab === k ? 'border-primary font-medium text-ink' : 'border-transparent text-ink-soft hover:text-ink')}>{label}</button>
        ))}
      </div>
      {tab !== 'rdep' ? (
        <div className="mb-4 grid max-w-md grid-cols-2 gap-3">
          <Field label="Mes">{(p) => <Select {...p} value={period.month} onChange={(e) => setPeriod({ ...period, month: Number(e.target.value) })}>{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</Select>}</Field>
          <Field label="Año">{(p) => <Select {...p} value={period.year} onChange={(e) => setPeriod({ ...period, year: Number(e.target.value) })}>{years.map((y) => <option key={y}>{y}</option>)}</Select>}</Field>
        </div>
      ) : (
        <div className="mb-4 w-48">
          <Field label="Ejercicio fiscal">{(p) => <Select {...p} value={rdepYear} onChange={(e) => setRdepYear(Number(e.target.value))}>{years.map((y) => <option key={y}>{y}</option>)}</Select>}</Field>
        </div>
      )}
      {tab === 'ats' && <AtsTab {...period} />}
      {tab === 'decl' && <DeclarationsTab {...period} />}
      {tab === 'rdep' && <RdepTab year={rdepYear} />}
    </>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return <div className="rounded-lg border border-line bg-surface px-4 py-3"><p className="text-sm text-ink-soft">{label}</p><p className="num text-lg font-semibold">{value}</p></div>;
}

function AtsTab({ year, month }: { year: number; month: number }) {
  const toast = useToast();
  const errorText = useErrorText();
  const [electronicSales, setElectronicSales] = useState(true);
  const q = useQuery({ queryKey: ['ats', year, month, electronicSales], queryFn: () => get<AtsSummary>('/ec/filings/ats', { year, month, electronicSales: String(electronicSales) }) });
  const download = async () => {
    try { await openFile(`/ec/filings/ats/file?year=${year}&month=${month}&electronicSales=${electronicSales}`, { download: `${q.data?.fileName ?? 'ATS'}.zip` }); }
    catch (e) { toast(e instanceof ApiError ? errorText(e) : 'No se pudo generar el ATS', 'danger'); }
  };
  if (q.isLoading) return <Spinner />;
  if (q.isError) return <Alert>{errorText(q.error as ApiError)}</Alert>;
  const s = q.data!.summary;
  return (
    <div className="flex max-w-4xl flex-col gap-4">
      <div className="grid grid-cols-4 gap-3">
        <Stat label="Compras" value={s.purchases} /><Stat label="Ventas (comprobantes)" value={s.sales} /><Stat label="Anulados" value={s.cancelled} /><Stat label="Archivo" value={`${q.data!.fileName}.zip`} />
        <Stat label="Compras gravadas" value={fmtMoney(s.purchasesTaxed)} /><Stat label="IVA en compras" value={fmtMoney(s.purchasesVat)} />
        <Stat label="Retenciones de renta" value={fmtMoney(s.incomeWithheld)} /><Stat label="Retenciones de IVA" value={fmtMoney(s.vatWithheld)} />
        <Stat label="Ventas gravadas" value={fmtMoney(s.salesTaxed)} /><Stat label="IVA en ventas" value={fmtMoney(s.salesVat)} />
      </div>
      <Checkbox label="Incluir las ventas con comprobantes electrónicos en el módulo de ventas (tipo de emisión E)" checked={electronicSales} onChange={setElectronicSales} />
      <Alert tone="primary">El ATS se arma con el catálogo y el esquema oficiales del SRI (at.xsd). Confirme con su contador si su ATS debe incluir las ventas electrónicas: la ficha del ATS indica que los comprobantes electrónicos no se registran exclusivamente en estos módulos.</Alert>
      <div><Button onClick={download}><Download className="size-4" />Descargar {q.data!.fileName}.zip</Button></div>
    </div>
  );
}

function DeclarationsTab({ year, month }: { year: number; month: number }) {
  const errorText = useErrorText();
  const q = useQuery({ queryKey: ['declarations', year, month], queryFn: () => get<Declarations>('/ec/filings/declarations', { year, month }) });
  if (q.isLoading) return <Spinner />;
  if (q.isError) return <Alert>{errorText(q.error as ApiError)}</Alert>;
  const d = q.data!;
  const rateLabel = (r: { sriCode: string; rate: string }) => SRI_RATE[r.sriCode] ?? `Tarifa ${r.rate} %`;
  return (
    <div className="flex max-w-4xl flex-col gap-5">
      <Section title="Formulario 103 · retenciones en la fuente de impuesto a la renta">
        <DataTable rows={d.form103.lines.map((l) => ({ ...l, id: l.code }))} empty={<EmptyState title="Sin retenciones de renta en el mes" />} columns={[
          { key: 'c', header: 'Código', cell: (l) => <span className="num font-medium">{l.code}</span>, className: 'w-24' },
          { key: 'n', header: 'Impuesto', cell: (l) => l.name },
          { key: 'r', header: '%', cell: (l) => <span className="num">{Number(l.rate)}</span>, align: 'right', className: 'w-16' },
          { key: 'b', header: 'Base imponible', cell: (l) => fmtMoney(l.base), align: 'right' },
          { key: 'v', header: 'Valor retenido', cell: (l) => fmtMoney(l.withheld), align: 'right' },
        ]} />
        <p className="num mt-2 text-right text-base">Total retenido <span className="font-semibold">{fmtMoney(d.form103.total)}</span></p>
      </Section>
      <Section title="Formulario 104 · IVA">
        <div className="grid grid-cols-2 gap-4">
          {([['Ventas (menos notas de crédito)', d.form104.sales, d.form104.salesVat], ['Compras', d.form104.purchases, d.form104.purchasesVat]] as const).map(([title, rows, vat]) => (
            <div key={title}>
              <p className="mb-2 text-sm font-medium text-ink-soft">{title}</p>
              <DataTable rows={rows.map((r) => ({ ...r, id: `${r.sriCode}-${r.rate}` }))} empty={<p className="p-3 text-ink-soft">Sin movimientos</p>} columns={[
                { key: 't', header: 'Tarifa', cell: rateLabel },
                { key: 'b', header: 'Base', cell: (r) => fmtMoney(r.base), align: 'right' },
                { key: 'v', header: 'IVA', cell: (r) => fmtMoney(r.vat), align: 'right' },
              ]} />
              <p className="num mt-2 text-right">IVA <span className="font-semibold">{fmtMoney(vat)}</span></p>
            </div>
          ))}
        </div>
        {d.form104.vatWithheldBySupplierRate.length > 0 && (
          <p className="mt-3 text-base">Retenciones de IVA efectuadas: {d.form104.vatWithheldBySupplierRate.map((r) => `${r.rate} % ${fmtMoney(r.withheld)}`).join(' · ')}</p>
        )}
      </Section>
      <Alert tone="primary">{d.note} Los valores provienen de los documentos contabilizados del mes; la declaración se presenta en SRI en Línea.</Alert>
    </div>
  );
}

function RdepTab({ year }: { year: number }) {
  const errorText = useErrorText();
  const toast = useToast();
  const q = useQuery({ queryKey: ['rdep', year], queryFn: () => get<RdepRow[]>('/ec/filings/rdep', { year }) });
  const file = async (path: string, name?: string) => {
    try { await openFile(path, name ? { download: name } : undefined); } catch (e) { toast(e instanceof ApiError ? errorText(e) : 'No se pudo generar el archivo', 'danger'); }
  };
  if (q.isLoading) return <Spinner />;
  if (q.isError) return <Alert>{errorText(q.error as ApiError)}</Alert>;
  const rows = (q.data ?? []).map((r) => ({ ...r, id: r.employeeId }));
  return (
    <div className="flex flex-col gap-4">
      <p className="max-w-3xl text-base text-ink-soft">Ingresos, aportes, rebaja por gastos personales e impuesto de cada empleado, tomados de los roles de pago aprobados y pagados en {year}. El RDEP se presenta en enero; el formulario 107 se entrega a cada trabajador.</p>
      <DataTable rows={rows} empty={<EmptyState title="Sin roles de pago aprobados en el año" />} columns={[
        { key: 'n', header: 'Empleado', cell: (r) => <>{r.name}<span className="num ml-2 text-sm text-ink-faint">{r.idNumber}</span></> },
        { key: 'i', header: 'Ingresos gravados', cell: (r) => fmtMoney(r.taxable), align: 'right' },
        { key: 'a', header: 'Aporte IESS', cell: (r) => fmtMoney(r.iess), align: 'right' },
        { key: 'c', header: 'Impuesto causado', cell: (r) => fmtMoney(r.caused), align: 'right' },
        { key: 'r', header: 'Rebaja', cell: (r) => fmtMoney(r.rebate), align: 'right' },
        { key: 'w', header: 'Retenido', cell: (r) => fmtMoney(r.withheld), align: 'right' },
        { key: 'd', header: 'Diferencia', cell: (r) => <span className={cn(Number(r.difference) > 0.009 && 'text-warn')}>{fmtMoney(r.difference)}</span>, align: 'right' },
        { key: 'f', header: '', className: 'w-32', cell: (r) => <Button size="sm" variant="ghost" onClick={() => void file(`/ec/filings/form107/${r.employeeId}?year=${year}`)}><FileText className="size-3.5" />Formulario 107</Button> },
      ]} />
      <div><Button onClick={() => void file(`/ec/filings/rdep/file?year=${year}`, `RDEP${year}.xml`)}><Download className="size-4" />Descargar RDEP {year}</Button></div>
    </div>
  );
}
