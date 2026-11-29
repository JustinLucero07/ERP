'use client';
import { Plus, X } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input, Select, Textarea } from '@/components/ui/field';
import type { BaseField } from '@/lib/meta';
import { cn } from '@/lib/utils';

type Op = '==' | '!=' | '>' | '>=' | '<' | '<=' | 'contains' | 'empty' | 'not_empty';
interface Row { field: string; op: Op; value: string }

const OPS: Array<[Op, string]> = [
  ['==', 'es igual a'], ['!=', 'es distinto de'], ['>', 'es mayor que'], ['>=', 'es mayor o igual a'], ['<', 'es menor que'],
  ['<=', 'es menor o igual a'], ['contains', 'incluye'], ['empty', 'está vacío'], ['not_empty', 'tiene valor'],
];
const NO_VALUE: Op[] = ['empty', 'not_empty'];

const typed = (field: BaseField | undefined, raw: string): unknown => {
  if (!field) return raw;
  if (field.type === 'number' || field.type === 'money') return raw === '' ? 0 : Number(raw);
  if (field.type === 'boolean') return raw === 'true';
  return raw;
};

function rowToLogic(r: Row, fields: BaseField[]) {
  const v = { var: r.field };
  const f = fields.find((x) => x.key === r.field);
  if (r.op === 'empty') return { '!': v };
  if (r.op === 'not_empty') return { '!!': v };
  if (r.op === 'contains') return { in: [r.value, v] };
  return { [r.op]: [v, typed(f, r.value)] };
}

/** Parses the JsonLogic shapes this builder produces; null when it is something else (shown as JSON). */
function parse(logic: unknown): { mode: 'and' | 'or'; rows: Row[] } | null {
  if (logic === null || logic === undefined) return { mode: 'and', rows: [] };
  const asRow = (x: unknown): Row | null => {
    if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
    const [op, args] = Object.entries(x)[0] ?? [];
    if (op === '!' || op === '!!') {
      const v = (args as { var?: string })?.var;
      return typeof v === 'string' ? { field: v, op: op === '!' ? 'empty' : 'not_empty', value: '' } : null;
    }
    if (!Array.isArray(args)) return null;
    if (op === 'in' && typeof (args[1] as { var?: string })?.var === 'string') return { field: (args[1] as { var: string }).var, op: 'contains', value: String(args[0]) };
    if (['==', '!=', '>', '>=', '<', '<='].includes(op!) && typeof (args[0] as { var?: string })?.var === 'string') {
      return { field: (args[0] as { var: string }).var, op: op as Op, value: String(args[1]) };
    }
    return null;
  };
  const top = Object.keys(logic as object)[0];
  if (top === 'and' || top === 'or') {
    const rows = ((logic as Record<string, unknown[]>)[top] ?? []).map(asRow);
    return rows.every(Boolean) ? { mode: top, rows: rows as Row[] } : null;
  }
  const single = asRow(logic);
  return single ? { mode: 'and', rows: [single] } : null;
}

/** Visual editor for JsonLogic conditions: "all / any of" a list of field-operator-value rows, with a JSON escape hatch. */
export function ConditionBuilder({ value, onChange, fields, emptyLabel = 'Siempre (sin condición)' }: {
  value: unknown; onChange(v: unknown): void; fields: BaseField[]; emptyLabel?: string;
}) {
  const parsed = parse(value);
  const [jsonMode, setJsonMode] = useState(parsed === null);
  const [jsonText, setJsonText] = useState(value ? JSON.stringify(value, null, 2) : '');
  const [jsonError, setJsonError] = useState<string | null>(null);
  const state = parsed ?? { mode: 'and' as const, rows: [] };

  const emit = (mode: 'and' | 'or', rows: Row[]) => {
    if (!rows.length) return onChange(null);
    const items = rows.map((r) => rowToLogic(r, fields));
    onChange(items.length === 1 ? items[0] : { [mode]: items });
  };
  const update = (i: number, patch: Partial<Row>) => emit(state.mode, state.rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  if (jsonMode) {
    return (
      <div className="flex flex-col gap-1.5">
        <Textarea className="num min-h-28 text-sm" value={jsonText} onChange={(e) => {
          setJsonText(e.target.value);
          if (!e.target.value.trim()) { setJsonError(null); return onChange(null); }
          try { onChange(JSON.parse(e.target.value)); setJsonError(null); } catch { setJsonError('JSON inválido'); }
        }} aria-label="Condición en JsonLogic" />
        <div className="flex items-center justify-between text-sm">
          <span className={cn(jsonError ? 'text-danger' : 'text-ink-faint')}>{jsonError ?? 'Expresión JsonLogic avanzada'}</span>
          {parse(value) && <Button size="sm" variant="ghost" onClick={() => setJsonMode(false)}>Usar editor visual</Button>}
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2 rounded-md border border-line p-3">
      {state.rows.length > 1 && (
        <div className="flex items-center gap-2 text-sm">
          Se cumple si
          <Select className="h-7 w-auto text-sm" value={state.mode} onChange={(e) => emit(e.target.value as 'and' | 'or', state.rows)} aria-label="Combinación">
            <option value="and">todas</option><option value="or">alguna</option>
          </Select>
          de estas condiciones:
        </div>
      )}
      {state.rows.length === 0 && <p className="text-sm text-ink-soft">{emptyLabel}</p>}
      {state.rows.map((r, i) => {
        const f = fields.find((x) => x.key === r.field);
        return (
          <div key={i} className="grid grid-cols-[1fr_10rem_1fr_auto] items-center gap-2">
            <Select aria-label="Campo" value={r.field} onChange={(e) => update(i, { field: e.target.value, value: '' })}>
              {fields.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
            </Select>
            <Select aria-label="Operador" value={r.op} onChange={(e) => update(i, { op: e.target.value as Op })}>
              {OPS.map(([o, l]) => <option key={o} value={o}>{l}</option>)}
            </Select>
            {NO_VALUE.includes(r.op) ? <span /> : f?.type === 'boolean' ? (
              <Select aria-label="Valor" value={r.value || 'true'} onChange={(e) => update(i, { value: e.target.value })}><option value="true">Sí</option><option value="false">No</option></Select>
            ) : f?.options?.length ? (
              <Select aria-label="Valor" value={r.value} onChange={(e) => update(i, { value: e.target.value })}><option value="">—</option>{f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Select>
            ) : (
              <Input aria-label="Valor" value={r.value} type={f?.type === 'date' ? 'date' : 'text'} onChange={(e) => update(i, { value: e.target.value })} />
            )}
            <button type="button" className="rounded p-1 text-ink-faint hover:bg-ink/5 hover:text-ink" aria-label="Quitar condición" onClick={() => emit(state.mode, state.rows.filter((_, j) => j !== i))}><X className="size-4" /></button>
          </div>
        );
      })}
      <div className="flex justify-between">
        <Button size="sm" variant="ghost" onClick={() => emit(state.mode, [...state.rows, { field: fields[0]?.key ?? '', op: '==', value: '' }])} disabled={!fields.length}><Plus className="size-3.5" />Agregar condición</Button>
        <Button size="sm" variant="ghost" onClick={() => { setJsonText(value ? JSON.stringify(value, null, 2) : ''); setJsonMode(true); }}>Editar como JSON</Button>
      </div>
    </div>
  );
}
