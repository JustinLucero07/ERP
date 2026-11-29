import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DomainError, forbidden, newId, notFound } from '@erp/kernel';
import { ApprovalRequested, ApprovalResolved, WorkflowTransitioned } from '../contracts/events.js';
import { DbService } from '../platform/db/db.service.js';
import { type ApprovalStep, approvalRequest, role, userAccount, userRole, workflowDef, workflowInstance, workflowLog } from '../platform/db/schema.js';
import { EventBus } from '../platform/events/event-bus.js';
import { PermissionService } from '../platform/security/permission.service.js';
import { EntityRegistry } from './entity-registry.js';
import { type Data, matches } from './jsonlogic.js';
import { NotificationsService } from './notifications.service.js';
import { RulesService } from './rules.service.js';
import { checkDefinition, type WorkflowDefinition, WorkflowDefinitionSchema, type WorkflowTransitionDef } from './workflow-definition.js';

export interface WorkflowDefInput {
  entity: string;
  code: string;
  name: string;
  appliesWhen?: unknown;
  definition: unknown;
}

type Instance = typeof workflowInstance.$inferSelect;
type Def = Omit<typeof workflowDef.$inferSelect, 'definition'> & { definition: WorkflowDefinition };

@Injectable()
export class WorkflowService {
  constructor(
    private readonly db: DbService,
    private readonly entities: EntityRegistry,
    private readonly permissions: PermissionService,
    private readonly rules: RulesService,
    private readonly notifications: NotificationsService,
    private readonly events: EventBus,
  ) {}

  // ---------- definitions ----------
  async listDefs(entity?: string) {
    const conds = [eq(workflowDef.companyId, this.db.companyId)];
    if (entity) conds.push(eq(workflowDef.entity, entity));
    return this.db.q.select().from(workflowDef).where(and(...conds)).orderBy(asc(workflowDef.entity), asc(workflowDef.code));
  }

  async getDef(id: string): Promise<Def> {
    const [row] = await this.db.q.select().from(workflowDef).where(eq(workflowDef.id, id));
    if (!row) throw notFound('Workflow', id);
    return { ...row, definition: row.definition as WorkflowDefinition };
  }

  async createDef(input: WorkflowDefInput) {
    const definition = this.parse(input.entity, input.definition);
    const id = newId();
    await this.db.q.insert(workflowDef).values({
      id, companyId: this.db.companyId, entity: input.entity, code: input.code, name: input.name,
      appliesWhen: input.appliesWhen ?? null, definition, isActive: false, createdBy: this.db.ctx.userId, updatedBy: this.db.ctx.userId,
    });
    return this.getDef(id);
  }

  /** Replaces the definition (new version). States that still hold records cannot be removed. */
  async updateDef(id: string, input: Partial<Omit<WorkflowDefInput, 'entity' | 'code'>> & { version?: number }) {
    const current = await this.getDef(id);
    const values: Record<string, unknown> = {};
    if (input.name !== undefined) values.name = input.name;
    if (input.appliesWhen !== undefined) values.appliesWhen = input.appliesWhen;
    if (input.definition !== undefined) {
      const def = this.parse(current.entity, input.definition);
      const used = await this.db.q.selectDistinct({ state: workflowInstance.state }).from(workflowInstance).where(eq(workflowInstance.workflowDefId, id));
      const missing = used.map((u) => u.state).filter((s) => !def.states.some((x) => x.code === s));
      if (missing.length) throw new DomainError('STATE_IN_USE', `Hay registros en estados que se quieren eliminar: ${missing.join(', ')}`, 'business_rule', { missing });
      values.definition = def;
    }
    const rows = await this.db.q.update(workflowDef).set({ ...values, updatedAt: new Date().toISOString(), updatedBy: this.db.ctx.userId, version: sql`${workflowDef.version} + 1` })
      .where(and(eq(workflowDef.id, id), ...(input.version !== undefined ? [eq(workflowDef.version, input.version)] : []))).returning();
    if (!rows.length) throw new DomainError('VERSION_CONFLICT', 'El workflow fue modificado por otro usuario', 'conflict');
    return this.getDef(id);
  }

  /** Only one active workflow per entity: activating one deactivates the others. */
  async setActive(id: string, active: boolean) {
    const def = await this.getDef(id);
    if (active) {
      await this.db.q.update(workflowDef).set({ isActive: false })
        .where(and(eq(workflowDef.companyId, this.db.companyId), eq(workflowDef.entity, def.entity), eq(workflowDef.isActive, true)));
    }
    await this.db.q.update(workflowDef).set({ isActive: active, updatedAt: new Date().toISOString(), updatedBy: this.db.ctx.userId }).where(eq(workflowDef.id, id));
    this.db.invalidate('wfdef:');
    return this.getDef(id);
  }

  // ---------- instances ----------
  /** Called by the entity owner after creating a record: starts the active workflow if it applies. */
  async start(entity: string, recordId: string, record: Data): Promise<Instance | null> {
    const def = await this.activeDef(entity);
    if (!def || !matches(def.appliesWhen ?? null, record)) return null;
    const instance = { id: newId(), companyId: this.db.companyId, workflowDefId: def.id, entity, recordId, state: def.definition.initialState };
    await this.db.q.insert(workflowInstance).values(instance);
    await this.db.q.insert(workflowLog).values({ id: newId(), companyId: this.db.companyId, instanceId: instance.id, toState: instance.state, userId: this.db.ctx.userId });
    await this.events.publish(WorkflowTransitioned, {
      aggregateId: instance.id, payload: { entity, recordId, transition: null, fromState: null, toState: instance.state },
    });
    return { ...instance, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  }

  /** Current state, available transitions for this user, pending approval and history of a record. */
  async status(entity: string, recordId: string) {
    const found = await this.instanceWithDef(entity, recordId);
    if (!found) return null;
    const { instance, def } = found;
    const record = await this.entities.loadOrFail(entity, recordId);
    const state = def.definition.states.find((s) => s.code === instance.state);
    const [pending] = await this.db.q.select().from(approvalRequest).where(and(eq(approvalRequest.instanceId, instance.id), eq(approvalRequest.status, 'pending')));
    const transitions = pending ? [] : await this.available(def, instance, record);
    const history = await this.db.q.select({
      id: workflowLog.id, transition: workflowLog.transition, fromState: workflowLog.fromState, toState: workflowLog.toState,
      comment: workflowLog.comment, at: workflowLog.at, userName: userAccount.fullName,
    }).from(workflowLog).leftJoin(userAccount, eq(userAccount.id, workflowLog.userId)).where(eq(workflowLog.instanceId, instance.id)).orderBy(desc(workflowLog.at));
    return {
      workflow: { id: def.id, code: def.code, name: def.name },
      state: { code: instance.state, label: state?.label ?? instance.state, kind: state?.kind ?? 'open', color: state?.color ?? 'neutral' },
      states: def.definition.states,
      transitions: transitions.map((t) => ({ code: t.code, label: t.label, to: t.to, requireComment: t.requireComment, requiresApproval: Boolean(t.approval?.steps.some((s) => matches(s.when ?? null, record))) })),
      pendingApproval: pending ?? null,
      history,
    };
  }

  /**
   * Executes a transition. When approval steps apply (from the definition or from `require_approval` rules) an
   * approval request is opened instead and the record stays in its state until every step is approved.
   */
  async transition(entity: string, recordId: string, code: string, comment?: string) {
    const found = await this.instanceWithDef(entity, recordId);
    if (!found) throw new DomainError('NO_WORKFLOW', 'Este registro no tiene un flujo de aprobación', 'business_rule');
    const { instance, def } = found;
    const [pending] = await this.db.q.select({ id: approvalRequest.id }).from(approvalRequest).where(and(eq(approvalRequest.instanceId, instance.id), eq(approvalRequest.status, 'pending')));
    if (pending) throw new DomainError('APPROVAL_PENDING', 'Hay una aprobación pendiente para este registro', 'business_rule');

    const record = await this.entities.loadOrFail(entity, recordId);
    const t = (await this.available(def, instance, record)).find((x) => x.code === code);
    if (!t) throw new DomainError('TRANSITION_NOT_ALLOWED', 'Esta acción no está disponible en el estado actual o no tiene permiso', 'business_rule', { transition: code, state: instance.state });
    if (t.requireComment && !comment?.trim()) throw new DomainError('COMMENT_REQUIRED', 'Escriba un comentario para esta acción', 'validation', { issues: [{ path: 'comment', message: 'Obligatorio' }] });

    const ruleOutcome = await this.rules.run(entity, `before_transition:${code}`, { ...record, state: instance.state });
    const steps: ApprovalStep[] = [
      ...(t.approval?.steps ?? []).filter((s) => matches(s.when ?? null, record)).map((s) => ({ role: s.role, label: s.label, status: 'pending' as const })),
      ...ruleOutcome.approvals.map((a) => ({ role: a.role, label: a.label, status: 'pending' as const })),
    ];

    if (steps.length) {
      const approvalId = newId();
      await this.db.q.insert(approvalRequest).values({
        id: approvalId, companyId: this.db.companyId, instanceId: instance.id, entity, recordId, transition: code, steps,
        requestedBy: this.db.ctx.userId, comment: comment ?? null,
      });
      await this.notifyStep(entity, recordId, record, t.label, steps[0]!);
      await this.events.publish(ApprovalRequested, { aggregateId: approvalId, payload: { approvalId, entity, recordId, transition: code, roles: steps.map((s) => s.role) } });
      return { status: 'pending_approval' as const, approvalId, warnings: ruleOutcome.warnings };
    }
    const newState = await this.apply(instance, t, record, comment);
    return { status: 'done' as const, state: newState, warnings: ruleOutcome.warnings };
  }

  // ---------- approvals ----------
  async inbox() {
    const myRoles = await this.myRoleCodes();
    const rows = await this.db.q.select().from(approvalRequest)
      .where(and(eq(approvalRequest.companyId, this.db.companyId), eq(approvalRequest.status, 'pending'))).orderBy(asc(approvalRequest.createdAt));
    const mine = rows.filter((r) => this.db.ctx.isTenantAdmin || myRoles.includes(r.steps[r.currentStep]?.role ?? ''));
    return Promise.all(mine.map((r) => this.describeApproval(r)));
  }

  async requestedByMe() {
    const rows = await this.db.q.select().from(approvalRequest)
      .where(and(eq(approvalRequest.companyId, this.db.companyId), eq(approvalRequest.requestedBy, this.db.ctx.userId ?? ''))).orderBy(desc(approvalRequest.createdAt)).limit(50);
    return Promise.all(rows.map((r) => this.describeApproval(r)));
  }

  /** Approve or reject the current step. Segregation of duties: nobody approves their own request. */
  async decide(approvalId: string, decision: 'approve' | 'reject', comment?: string) {
    const [req] = await this.db.q.select().from(approvalRequest).where(eq(approvalRequest.id, approvalId)).for('update');
    if (!req) throw notFound('Aprobación', approvalId);
    if (req.status !== 'pending') throw new DomainError('APPROVAL_CLOSED', 'Esta aprobación ya fue resuelta', 'conflict');
    const step = req.steps[req.currentStep]!;
    const userId = this.db.ctx.userId;
    if (!this.db.ctx.isTenantAdmin && !(await this.myRoleCodes()).includes(step.role)) throw forbidden('Esta aprobación corresponde a otro rol');
    if (req.requestedBy && req.requestedBy === userId) throw new DomainError('SELF_APPROVAL', 'No puede aprobar su propia solicitud', 'forbidden');
    if (decision === 'reject' && !comment?.trim()) throw new DomainError('COMMENT_REQUIRED', 'Indique el motivo del rechazo', 'validation', { issues: [{ path: 'comment', message: 'Obligatorio' }] });

    const steps = req.steps.map((s, i) => (i === req.currentStep ? { ...s, status: decision === 'approve' ? 'approved' as const : 'rejected' as const, decidedBy: userId ?? undefined, decidedAt: new Date().toISOString(), comment } : s));
    const record = await this.entities.loadOrFail(req.entity, req.recordId);
    const def = this.entities.get(req.entity);
    const title = def.title?.(record) ?? req.entity;

    if (decision === 'reject') {
      await this.db.q.update(approvalRequest).set({ steps, status: 'rejected', resolvedAt: new Date().toISOString() }).where(eq(approvalRequest.id, req.id));
      if (req.requestedBy) await this.notifications.notify({ users: [req.requestedBy] }, { kind: 'approval_rejected', title: `Rechazado: ${title}`, body: comment, link: def.link?.(req.recordId) });
      await this.events.publish(ApprovalResolved, { aggregateId: req.id, payload: { approvalId: req.id, entity: req.entity, recordId: req.recordId, transition: req.transition, status: 'rejected' } });
      return { status: 'rejected' as const };
    }
    if (req.currentStep + 1 < steps.length) {
      await this.db.q.update(approvalRequest).set({ steps, currentStep: req.currentStep + 1 }).where(eq(approvalRequest.id, req.id));
      const found = await this.instanceWithDef(req.entity, req.recordId);
      const t = found?.def.definition.transitions.find((x) => x.code === req.transition);
      await this.notifyStep(req.entity, req.recordId, record, t?.label ?? req.transition, steps[req.currentStep + 1]!);
      return { status: 'pending' as const, nextStep: steps[req.currentStep + 1] };
    }
    await this.db.q.update(approvalRequest).set({ steps, status: 'approved', resolvedAt: new Date().toISOString() }).where(eq(approvalRequest.id, req.id));
    const found = (await this.instanceWithDef(req.entity, req.recordId))!;
    const t = found.def.definition.transitions.find((x) => x.code === req.transition);
    if (!t) throw new DomainError('TRANSITION_REMOVED', 'La transición ya no existe en el workflow', 'business_rule');
    const state = await this.apply(found.instance, t, record, `Aprobado${comment ? `: ${comment}` : ''}`);
    if (req.requestedBy) await this.notifications.notify({ users: [req.requestedBy] }, { kind: 'approval_approved', title: `Aprobado: ${title}`, body: comment, link: def.link?.(req.recordId) });
    await this.events.publish(ApprovalResolved, { aggregateId: req.id, payload: { approvalId: req.id, entity: req.entity, recordId: req.recordId, transition: req.transition, status: 'approved' } });
    return { status: 'approved' as const, state };
  }

  /** Current workflow state code of many records (for list badges). */
  async statesOf(entity: string, recordIds: string[]): Promise<Map<string, { code: string; label: string; color: string }>> {
    const out = new Map<string, { code: string; label: string; color: string }>();
    if (!recordIds.length) return out;
    const rows = await this.db.q.select({ recordId: workflowInstance.recordId, state: workflowInstance.state, definition: workflowDef.definition })
      .from(workflowInstance).innerJoin(workflowDef, eq(workflowDef.id, workflowInstance.workflowDefId))
      .where(and(eq(workflowInstance.entity, entity), inArray(workflowInstance.recordId, recordIds)));
    for (const r of rows) {
      const s = (r.definition as WorkflowDefinition).states.find((x) => x.code === r.state);
      out.set(r.recordId, { code: r.state, label: s?.label ?? r.state, color: s?.color ?? 'neutral' });
    }
    return out;
  }

  // ---------------------------------------------------------------------------------------------

  private async apply(instance: Instance, t: WorkflowTransitionDef, record: Data, comment?: string): Promise<string> {
    const updated = await this.db.q.update(workflowInstance).set({ state: t.to, updatedAt: new Date().toISOString() })
      .where(and(eq(workflowInstance.id, instance.id), eq(workflowInstance.state, instance.state))).returning();
    if (!updated.length) throw new DomainError('VERSION_CONFLICT', 'El estado cambió mientras se procesaba la acción', 'conflict');
    await this.db.q.insert(workflowLog).values({
      id: newId(), companyId: this.db.companyId, instanceId: instance.id, transition: t.code, fromState: instance.state, toState: t.to,
      userId: this.db.ctx.userId, comment: comment ?? null,
    });
    const entityDef = this.entities.get(instance.entity);
    for (const effect of t.effects) await entityDef.effects?.[effect]?.(instance.recordId);
    await this.rules.run(instance.entity, `after_transition:${t.code}`, { ...record, state: t.to });
    await this.events.publish(WorkflowTransitioned, {
      aggregateId: instance.id, payload: { entity: instance.entity, recordId: instance.recordId, transition: t.code, fromState: instance.state, toState: t.to },
    });
    return t.to;
  }

  private async available(def: Def, instance: Instance, record: Data): Promise<WorkflowTransitionDef[]> {
    const out: WorkflowTransitionDef[] = [];
    const entityDef = this.entities.get(instance.entity);
    if (!(await this.permissions.can(entityDef.writePermission))) return out;
    for (const t of def.definition.transitions) {
      if (!t.from.includes('*') && !t.from.includes(instance.state)) continue;
      if (t.to === instance.state) continue;
      if (t.permission && !(await this.permissions.can(t.permission))) continue;
      if (!matches(t.condition ?? null, { ...record, state: instance.state })) continue;
      out.push(t);
    }
    return out;
  }

  private async instanceWithDef(entity: string, recordId: string): Promise<{ instance: Instance; def: Def } | null> {
    const [instance] = await this.db.q.select().from(workflowInstance).where(and(eq(workflowInstance.entity, entity), eq(workflowInstance.recordId, recordId)));
    if (!instance) return null;
    return { instance, def: await this.getDef(instance.workflowDefId) };
  }

  private async activeDef(entity: string): Promise<Def | null> {
    return this.db.memo(`wfdef:${this.db.companyId}:${entity}`, async () => {
      const [row] = await this.db.q.select().from(workflowDef)
        .where(and(eq(workflowDef.companyId, this.db.companyId), eq(workflowDef.entity, entity), eq(workflowDef.isActive, true)));
      return row ? { ...row, definition: row.definition as WorkflowDefinition } : null;
    });
  }

  private async myRoleCodes(): Promise<string[]> {
    const userId = this.db.ctx.userId;
    if (!userId) return [];
    const rows = await this.db.q.selectDistinct({ code: role.code }).from(userRole)
      .innerJoin(role, and(eq(role.id, userRole.roleId), isNull(role.deletedAt)))
      .where(and(eq(userRole.userId, userId), eq(userRole.companyId, this.db.companyId)));
    return rows.map((r) => r.code);
  }

  private async notifyStep(entity: string, recordId: string, record: Data, transitionLabel: string, step: ApprovalStep) {
    const def = this.entities.get(entity);
    await this.notifications.notify({ roles: [step.role] }, {
      kind: 'approval_requested', title: `Aprobación pendiente: ${transitionLabel} · ${def.title?.(record) ?? def.label}`,
      body: step.label ?? null, link: '/approvals',
    });
  }

  private async describeApproval(r: typeof approvalRequest.$inferSelect) {
    const def = this.entities.has(r.entity) ? this.entities.get(r.entity) : undefined;
    const record = def ? await def.load(r.recordId) : null;
    const [requester] = r.requestedBy ? await this.db.q.select({ name: userAccount.fullName }).from(userAccount).where(eq(userAccount.id, r.requestedBy)) : [];
    const wf = await this.instanceWithDef(r.entity, r.recordId);
    const t = wf?.def.definition.transitions.find((x) => x.code === r.transition);
    return {
      ...r,
      entityLabel: def?.label ?? r.entity,
      recordTitle: record && def?.title ? def.title(record) : r.recordId,
      link: def?.link?.(r.recordId) ?? null,
      transitionLabel: t?.label ?? r.transition,
      requestedByName: requester?.name ?? null,
    };
  }

  private parse(entity: string, raw: unknown): WorkflowDefinition {
    const def = this.entities.get(entity);
    const parsed = WorkflowDefinitionSchema.safeParse(raw);
    if (!parsed.success) {
      throw new DomainError('VALIDATION', 'Definición de workflow inválida', 'validation', {
        issues: parsed.error.issues.map((i) => ({ path: `definition.${i.path.join('.')}`, message: i.message })),
      });
    }
    const problems = checkDefinition(parsed.data, Object.keys(def.effects ?? {}));
    if (problems.length) throw new DomainError('INVALID_WORKFLOW', problems.join('. '), 'validation', { issues: problems.map((p) => ({ path: 'definition', message: p })) });
    return parsed.data;
  }
}
