import { z } from 'zod';
import { validateLogic } from './jsonlogic.js';

const code = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, 'Use minúsculas, números y guion bajo');
const logic = z.unknown().refine((v) => v === undefined || v === null || validateLogic(v).length === 0, 'Condición inválida');

export const WorkflowDefinitionSchema = z.object({
  initialState: code,
  states: z.array(z.object({
    code,
    label: z.string().min(1).max(60),
    kind: z.enum(['draft', 'open', 'done', 'cancelled']).default('open'),
    color: z.enum(['neutral', 'primary', 'ok', 'warn', 'danger']).default('neutral'),
  })).min(1),
  transitions: z.array(z.object({
    code,
    label: z.string().min(1).max(60),
    from: z.array(z.string()).min(1),
    to: code,
    permission: z.string().optional(),
    condition: logic.optional(),
    requireComment: z.boolean().default(false),
    effects: z.array(z.string()).default([]),
    approval: z.object({
      steps: z.array(z.object({ role: z.string().min(1), label: z.string().max(60).optional(), when: logic.optional() })).min(1),
    }).optional(),
  })),
});
export type WorkflowDefinition = z.infer<typeof WorkflowDefinitionSchema>;
export type WorkflowTransitionDef = WorkflowDefinition['transitions'][number];

/** Cross-field checks a schema cannot express. Returns problems (empty = valid). */
export function checkDefinition(def: WorkflowDefinition, availableEffects: string[]): string[] {
  const problems: string[] = [];
  const states = new Set(def.states.map((s) => s.code));
  if (states.size !== def.states.length) problems.push('Hay estados con código repetido');
  if (!states.has(def.initialState)) problems.push(`El estado inicial ${def.initialState} no existe`);
  const codes = new Set<string>();
  for (const t of def.transitions) {
    if (codes.has(t.code)) problems.push(`Transición repetida: ${t.code}`);
    codes.add(t.code);
    if (!states.has(t.to)) problems.push(`La transición ${t.code} va a un estado inexistente: ${t.to}`);
    for (const f of t.from) if (f !== '*' && !states.has(f)) problems.push(`La transición ${t.code} sale de un estado inexistente: ${f}`);
    for (const e of t.effects) if (!availableEffects.includes(e)) problems.push(`Efecto desconocido en ${t.code}: ${e}`);
  }
  return problems;
}
