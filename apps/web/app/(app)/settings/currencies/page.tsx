'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/field';
import { Alert, PageHeader, Section, Spinner } from '@/components/ui/misc';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { get, put } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { useForm } from '@/lib/use-form';
import { formatDate, todayISO } from '@/lib/utils';

interface Currency { code: string; name: string; symbol: string; decimals: number }
interface Rate { id: string; fromCode: string; toCode: string; rateDate: string; rate: string }

export default function CurrenciesPage() {
  const { me, can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const base = me.activeCompany!.baseCurrency;
  const currencies = useQuery({ queryKey: ['currencies'], queryFn: () => get<Currency[]>('/currencies') });
  const rates = useQuery({ queryKey: ['rates'], queryFn: () => get<Rate[]>('/exchange-rates') });
  const form = useForm({ fromCode: base === 'USD' ? 'EUR' : 'USD', toCode: base, rateDate: todayISO(), rate: '' });
  const v = form.values;
  const save = () => form.submit(async () => {
    await put('/exchange-rates', v);
    await qc.invalidateQueries({ queryKey: ['rates'] });
    form.set('rate', '');
    toast('Tipo de cambio guardado');
  }, errorText);
  return (
    <>
      <PageHeader title="Monedas y tipos de cambio" description={`La moneda base de la empresa es ${base}. Registre el tipo de cambio diario para operar en otras monedas.`} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Section title="Tipos de cambio registrados">
          {can('core.exchange_rate.write') && (
            <div className="mb-4 grid grid-cols-[6rem_6rem_9rem_1fr_auto] items-end gap-2">
              <Field label="De">{(p) => <Select {...p} value={v.fromCode} onChange={(e) => form.set('fromCode', e.target.value)}>{currencies.data?.map((c) => <option key={c.code}>{c.code}</option>)}</Select>}</Field>
              <Field label="A">{(p) => <Select {...p} value={v.toCode} onChange={(e) => form.set('toCode', e.target.value)}>{currencies.data?.map((c) => <option key={c.code}>{c.code}</option>)}</Select>}</Field>
              <Field label="Fecha">{(p) => <Input {...p} type="date" value={v.rateDate} onChange={(e) => form.set('rateDate', e.target.value)} />}</Field>
              <Field label={`1 ${v.fromCode} =`} error={form.errors.rate}>{(p) => <Input {...p} className="num" inputMode="decimal" placeholder="0.000000" value={v.rate} onChange={(e) => form.set('rate', e.target.value.replace(',', '.'))} />}</Field>
              <Button onClick={save} disabled={!v.rate || form.submitting}>Guardar</Button>
              {form.formError && <div className="col-span-5"><Alert>{form.formError}</Alert></div>}
            </div>
          )}
          {rates.isLoading ? <Spinner /> : (
            <DataTable rows={rates.data ?? []} empty={<p className="p-4 text-base text-ink-soft">Sin tipos de cambio. Solo se necesitan si opera en una moneda distinta a {base}.</p>} columns={[
              { key: 'd', header: 'Fecha', cell: (r) => <span className="num">{formatDate(r.rateDate)}</span> },
              { key: 'p', header: 'Par', cell: (r) => `${r.fromCode} → ${r.toCode}` },
              { key: 'r', header: 'Tasa', cell: (r) => Number(r.rate).toString(), align: 'right' },
            ]} />
          )}
        </Section>
        <Section title="Monedas disponibles">
          <DataTable rows={(currencies.data ?? []).map((c) => ({ ...c, id: c.code }))} columns={[
            { key: 'c', header: 'Código', cell: (c) => <span className="font-medium">{c.code}</span> },
            { key: 'n', header: 'Nombre', cell: (c) => c.name },
            { key: 'd', header: 'Decimales', cell: (c) => c.decimals, align: 'right' },
          ]} />
        </Section>
      </div>
    </>
  );
}
