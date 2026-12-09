'use client';
import { useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { Alert } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { useToast } from '@/components/ui/toast';
import { ApiError, post } from '@/lib/api';
import { fmtMoney } from '@/lib/format';
import { today } from '@/lib/inventory';
import { useErrorText } from '@/lib/use-error-text';

/** Charges added to an issued invoice (late-payment interest, collection costs, price differences): SRI nota de débito. */
export function DebitNoteSheet({ invoice, onClose, onDone }: { invoice: { id: string; number: string | null; customerName: string }; onClose(): void; onDone(): Promise<void> | void }) {
  const toast = useToast();
  const errorText = useErrorText();
  const qc = useQueryClient();
  const [h, setH] = useState({ docDate: today(), reason: '' });
  const [lines, setLines] = useState([{ description: '', amount: '' }]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const valid = h.reason.trim().length >= 3 && lines.every((l) => l.description.trim() && Number(l.amount) > 0);
  const subtotal = lines.reduce((a, l) => a + (Number(l.amount) || 0), 0);
  const submit = async () => {
    setError(null);
    setBusy(true);
    try {
      const n = await post<{ number: string }>('/sales/debit-notes', { invoiceId: invoice.id, ...h, lines: lines.map((l) => ({ description: l.description.trim(), amount: l.amount })) });
      await qc.invalidateQueries({ queryKey: ['debit-notes'] });
      toast(`Nota de débito ${n.number} emitida: se envía al SRI en segundo plano`);
      await onDone();
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); } finally { setBusy(false); }
  };
  return (
    <Sheet open onClose={onClose} title={`Nota de débito sobre la factura ${invoice.number ?? ''}`} description={`${invoice.customerName} · el valor se suma al saldo de la factura y lleva el IVA de la venta`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button onClick={submit} disabled={!valid || busy}>Emitir nota de débito</Button></>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      <div className="mb-4 grid grid-cols-3 gap-3">
        <Field label="Fecha">{(p) => <Input {...p} type="date" value={h.docDate} onChange={(e) => setH({ ...h, docDate: e.target.value })} />}</Field>
        <Field label="Motivo" className="col-span-2">{(p) => <Input {...p} placeholder="Ej.: intereses por mora" value={h.reason} onChange={(e) => setH({ ...h, reason: e.target.value })} />}</Field>
      </div>
      <p className="mb-2 text-sm font-medium text-ink-soft">Cargos</p>
      <div className="flex flex-col gap-2">
        {lines.map((l, i) => (
          <div key={i} className="grid grid-cols-[1fr_9rem_2.25rem] gap-2">
            <Input aria-label="Descripción del cargo" placeholder="Descripción" value={l.description} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))} />
            <Input aria-label="Valor sin IVA" placeholder="Valor sin IVA" className="num text-right" value={l.amount} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, amount: e.target.value.replace(',', '.') } : x)))} />
            <Button variant="ghost" size="sm" aria-label="Quitar cargo" disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, j) => j !== i))}><Trash2 className="size-4" /></Button>
          </div>
        ))}
      </div>
      <div className="mt-2 flex items-center justify-between">
        <Button variant="ghost" size="sm" onClick={() => setLines([...lines, { description: '', amount: '' }])}><Plus className="size-4" />Agregar cargo</Button>
        <p className="num text-base">Subtotal <span className="font-semibold">{fmtMoney(subtotal)}</span> + IVA</p>
      </div>
    </Sheet>
  );
}
