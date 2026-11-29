import { z } from 'zod';
import { type Data, matches, readPath, validateLogic } from './jsonlogic.js';

export const RuleActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('block'), message: z.string().min(1).max(500) }),
  z.object({ type: z.literal('warn'), message: z.string().min(1).max(500) }),
  z.object({ type: z.literal('set_field'), field: z.string().regex(/^(custom\.)?[a-zA-Z][a-zA-Z0-9_]*$/), value: z.unknown() }),
  z.object({
    type: z.literal('notify'), message: z.string().min(1).max(500),
    roles: z.array(z.string()).default([]), users: z.array(z.uuid()).default([]),
  }),
  z.object({ type: z.literal('require_approval'), role: z.string().min(1), label: z.string().max(100).optional() }),
]);
export type RuleAction = z.infer<typeof RuleActionSchema>;

export interface RuleLike {
  id: string;
  name: string;
  condition: unknown;
  actions: RuleAction[];
  priority: number;
  stopProcessing: boolean;
}

export interface RulesOutcome {
  blocked: { ruleId: string; rule: string; message: string } | null;
  warnings: string[];
  sets: Array<{ field: string; value: unknown }>;
  notifications: Array<{ message: string; roles: string[]; users: string[]; rule: string }>;
  approvals: Array<{ role: string; label?: string }>;
  fired: string[];
  /** data after set_field actions, so later rules see earlier changes */
  data: Data;
}

/** `{campo}` placeholders in messages are replaced with record values. */
export const interpolate = (message: string, data: Data) =>
  message.replace(/\{([a-zA-Z0-9_.]+)\}/g, (_, path: string) => {
    const v = readPath(data, path);
    return v === undefined || v === null ? '' : String(v);
  });

function setPath(data: Data, field: string, value: unknown): Data {
  if (field.startsWith('custom.')) {
    const custom = { ...((data.custom as Data | undefined) ?? {}), [field.slice(7)]: value };
    return { ...data, custom };
  }
  return { ...data, [field]: value };
}

/**
 * Pure evaluation of rules in priority order (lower first). A `block` stops evaluation immediately;
 * `stopProcessing` stops after the rule's actions.
 */
export function applyRules(rules: RuleLike[], input: Data): RulesOutcome {
  const out: RulesOutcome = { blocked: null, warnings: [], sets: [], notifications: [], approvals: [], fired: [], data: input };
  for (const r of [...rules].sort((a, b) => a.priority - b.priority)) {
    if (!matches(r.condition ?? null, out.data)) continue;
    out.fired.push(r.id);
    for (const a of r.actions) {
      switch (a.type) {
        case 'block':
          out.blocked = { ruleId: r.id, rule: r.name, message: interpolate(a.message, out.data) };
          return out;
        case 'warn':
          out.warnings.push(interpolate(a.message, out.data));
          break;
        case 'set_field':
          out.sets.push({ field: a.field, value: a.value });
          out.data = setPath(out.data, a.field, a.value);
          break;
        case 'notify':
          out.notifications.push({ message: interpolate(a.message, out.data), roles: a.roles, users: a.users, rule: r.name });
          break;
        case 'require_approval':
          out.approvals.push({ role: a.role, label: a.label });
          break;
      }
    }
    if (r.stopProcessing) break;
  }
  return out;
}

export function validateRuleDefinition(condition: unknown, actions: unknown[]): string[] {
  const problems = condition === null || condition === undefined ? [] : validateLogic(condition);
  actions.forEach((a, i) => {
    const r = RuleActionSchema.safeParse(a);
    if (!r.success) problems.push(`Acción ${i + 1}: ${r.error.issues[0]?.message}`);
  });
  if (!actions.length) problems.push('Defina al menos una acción');
  return problems;
}
