import { Injectable } from '@nestjs/common';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { DomainError, newId, notFound } from '@erp/kernel';
import { DbService } from '../platform/db/db.service.js';
import { updateVersioned } from '../platform/db/helpers.js';
import { rule } from '../platform/db/schema.js';
import type { Data } from './jsonlogic.js';
import { EntityRegistry } from './entity-registry.js';
import { NotificationsService } from './notifications.service.js';
import { applyRules, type RuleAction, type RulesOutcome, validateRuleDefinition } from './rules-engine.js';

export interface RuleInput {
  entity: string;
  trigger: string;
  name: string;
  description?: string | null;
  condition?: unknown;
  actions: RuleAction[];
  priority?: number;
  stopProcessing?: boolean;
  isActive?: boolean;
}

@Injectable()
export class RulesService {
  constructor(private readonly db: DbService, private readonly entities: EntityRegistry, private readonly notifications: NotificationsService) {}

  list(entity?: string) {
    const conds = [eq(rule.companyId, this.db.companyId), isNull(rule.deletedAt)];
    if (entity) conds.push(eq(rule.entity, entity));
    return this.db.q.select().from(rule).where(and(...conds)).orderBy(asc(rule.entity), asc(rule.trigger), asc(rule.priority));
  }

  async get(id: string) {
    const [row] = await this.db.q.select().from(rule).where(and(eq(rule.id, id), isNull(rule.deletedAt)));
    if (!row) throw notFound('Regla', id);
    return row;
  }

  async create(input: RuleInput) {
    this.assertValid(input);
    const id = newId();
    const userId = this.db.ctx.userId;
    await this.db.q.insert(rule).values({
      id, companyId: this.db.companyId, entity: input.entity, trigger: input.trigger, name: input.name,
      description: input.description ?? null, condition: input.condition ?? null, actions: input.actions,
      priority: input.priority ?? 100, stopProcessing: input.stopProcessing ?? false, isActive: input.isActive ?? true,
      createdBy: userId, updatedBy: userId,
    });
    this.db.invalidate('rules:');
    return this.get(id);
  }

  async update(id: string, input: Partial<RuleInput> & { version?: number }) {
    const current = await this.get(id);
    this.assertValid({ ...current, ...input } as RuleInput);
    const { version, ...values } = input;
    await updateVersioned(this.db, rule, id, version, values, 'Regla', isNull(rule.deletedAt));
    this.db.invalidate('rules:');
    return this.get(id);
  }

  async remove(id: string) {
    await updateVersioned(this.db, rule, id, undefined, { deletedAt: new Date().toISOString(), deletedBy: this.db.ctx.userId }, 'Regla', isNull(rule.deletedAt));
    this.db.invalidate('rules:');
  }

  /**
   * Evaluates the active rules of (entity, trigger) against `data`. A `block` throws RULE_BLOCKED (422);
   * notifications are created in the same transaction; the rest is returned to the caller.
   */
  async run(entity: string, trigger: string, data: Data): Promise<RulesOutcome> {
    const rules = await this.db.memo(`rules:${this.db.companyId}:${entity}:${trigger}`, () =>
      this.db.q.select().from(rule).where(and(eq(rule.companyId, this.db.companyId), eq(rule.entity, entity), eq(rule.trigger, trigger), eq(rule.isActive, true), isNull(rule.deletedAt))));
    if (!rules.length) return { blocked: null, warnings: [], sets: [], notifications: [], approvals: [], fired: [], data };
    const out = applyRules(rules.map((r) => ({ ...r, actions: r.actions as RuleAction[] })), data);
    if (out.blocked) {
      throw new DomainError('RULE_BLOCKED', out.blocked.message, 'business_rule', { rule: out.blocked.rule, ruleId: out.blocked.ruleId });
    }
    const def = this.entities.has(entity) ? this.entities.get(entity) : undefined;
    const link = def?.link && typeof data.id === 'string' ? def.link(data.id) : null;
    for (const n of out.notifications) {
      await this.notifications.notify({ roles: n.roles, users: n.users }, { kind: 'rule', title: n.message, body: `Regla: ${n.rule}`, link });
    }
    return out;
  }

  /** Dry run against a real record or ad-hoc data: which rules would fire and what they would do (nothing is executed). */
  async test(id: string, input: { recordId?: string; data?: Data }) {
    const r = await this.get(id);
    const data = input.recordId ? await this.entities.loadOrFail(r.entity, input.recordId) : input.data ?? {};
    const out = applyRules([{ ...r, actions: r.actions as RuleAction[] }], data);
    return { matched: out.fired.length > 0, outcome: { blocked: out.blocked, warnings: out.warnings, sets: out.sets, notifications: out.notifications, approvals: out.approvals }, data };
  }

  private assertValid(input: RuleInput) {
    if (!this.entities.has(input.entity)) throw new DomainError('UNKNOWN_ENTITY', `Entidad desconocida: ${input.entity}`, 'validation');
    const problems = validateRuleDefinition(input.condition, input.actions);
    const fields = new Set(this.entities.get(input.entity).fields.map((f) => f.key));
    for (const a of input.actions) {
      if (a.type === 'set_field' && !a.field.startsWith('custom.') && !fields.has(a.field)) problems.push(`Campo no modificable: ${a.field}`);
      if (a.type === 'block' && input.trigger.startsWith('after_transition')) problems.push('Una regla posterior a la transición no puede bloquear');
      if (a.type === 'require_approval' && !input.trigger.startsWith('before_transition')) problems.push('Solo se puede pedir aprobación antes de una transición');
    }
    if (problems.length) {
      throw new DomainError('INVALID_RULE', problems.join('. '), 'validation', { issues: problems.map((p) => ({ path: 'rule', message: p })) });
    }
  }
}
