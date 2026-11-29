import { Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { coreTables, DbService, NumberingService, PortRegistryService, RolesService } from '@erp/core';
import { DomainError, newId, notFound } from '@erp/kernel';
import { z } from 'zod';
import { ACCOUNTING_ENTITIES, type AccountType, ChartOfAccountsTemplatePort } from '../contracts/index.js';
import { DEFAULT_RULES, SYSTEM_ROLES } from '../domain/default-rules.js';
import { GENERIC_CHART } from '../domain/generic-chart.js';
import { account, accountMapping, accountRole, costCenter, journalLine, postingRule, type ScopeType } from '../infrastructure/schema.js';

export const natureOf = (type: AccountType): 'debit' | 'credit' => (type === 'asset' || type === 'expense' ? 'debit' : 'credit');

const Logic = z.unknown();
export const RuleDefinitionSchema = z.object({
  condition: Logic.optional(),
  description: z.string().trim().min(1).max(200),
  lines: z.array(z.object({
    side: z.enum(['debit', 'credit']),
    account: z.string().trim().min(1).max(60),
    amount: z.string().trim().regex(/^(item\.)?[A-Za-z_]\w*$/, 'Use un campo del documento (total) o de cada ítem (item.subtotal)'),
    per: z.string().trim().max(30).optional(),
    when: Logic.optional(),
    description: z.string().max(200).optional(),
    party: z.boolean().optional(),
  })).min(1).max(30),
});

export interface AccountInput {
  code: string; name: string; parentId?: string | null; type?: AccountType; isPostable?: boolean; requiresCostCenter?: boolean; requiresParty?: boolean;
  isCash?: boolean; cashFlowCategory?: 'operating' | 'investing' | 'financing' | null; isActive?: boolean;
}

/** Chart of accounts, cost centers and the posting matrix (roles, account mappings, rules). */
@Injectable()
export class ChartService {
  constructor(private readonly db: DbService, private readonly ports: PortRegistryService, private readonly numbering: NumberingService, private readonly roles: RolesService) {}

  // ---------- setup ----------

  /** Seeds the chart (from the localization template), roles, matrix, rules, cost centers and numbering. Idempotent. */
  async seed() {
    const companyId = this.db.companyId;
    const [has] = await this.db.q.select({ n: sql<number>`count(*)::int` }).from(account).where(eq(account.companyId, companyId));
    if (!has?.n) {
      let template = GENERIC_CHART;
      try { template = (await this.ports.resolve(ChartOfAccountsTemplatePort)).template(); } catch { /* no localization template */ }
      const ids = new Map<string, string>();
      const sorted = [...template.accounts].sort((a, b) => a.code.split('.').length - b.code.split('.').length || a.code.localeCompare(b.code));
      for (const a of sorted) {
        const id = newId();
        ids.set(a.code, id);
        await this.db.q.insert(account).values({
          id, companyId, code: a.code, name: a.name, parentId: a.parent ? ids.get(a.parent) ?? null : null, level: a.code.split('.').length, type: a.type, nature: natureOf(a.type),
          isPostable: a.postable ?? true, requiresCostCenter: a.requiresCostCenter ?? false, isCash: a.isCash ?? false,
          cashFlowCategory: a.isCash ? null : a.cashFlow ?? 'operating', createdBy: this.db.ctx.userId, updatedBy: this.db.ctx.userId,
        });
      }
      const byCode = (code: string) => { const id = ids.get(code); if (!id) throw new Error(`La plantilla de cuentas no tiene la cuenta ${code}`); return id; };
      const mappings: Array<{ role: string; scopeType: ScopeType; scopeId: string; accountId: string }> = [
        ...Object.entries(template.defaults).map(([role, code]) => ({ role, scopeType: 'default' as const, scopeId: '', accountId: byCode(code) })),
        ...Object.entries(template.paymentMethods ?? {}).map(([method, code]) => ({ role: 'cash', scopeType: 'payment_method' as const, scopeId: method, accountId: byCode(code) })),
        ...Object.entries(template.taxKinds ?? {}).map(([key, code]) => { const [role, kind] = key.split(':'); return { role: role!, scopeType: 'tax' as const, scopeId: `kind:${kind}`, accountId: byCode(code) }; }),
      ];
      for (const m of mappings) await this.db.q.insert(accountMapping).values({ id: newId(), companyId, ...m, updatedBy: this.db.ctx.userId });
    }
    await this.db.q.insert(accountRole).values(SYSTEM_ROLES.map((r) => ({ companyId, code: r.code, name: r.name, description: r.description, isSystem: true }))).onConflictDoNothing();
    for (const r of DEFAULT_RULES) {
      await this.db.q.insert(postingRule).values({ id: newId(), companyId, eventType: r.eventType, code: r.code, name: r.name, description: r.description, definition: r.definition, sortOrder: r.sortOrder })
        .onConflictDoNothing();
    }
    const branches = await this.db.q.select().from(coreTables.branch).where(and(eq(coreTables.branch.companyId, companyId), isNull(coreTables.branch.deletedAt)));
    for (const b of branches) {
      await this.db.q.insert(costCenter).values({ id: newId(), companyId, code: `CC-${b.code}`, name: b.name, branchId: b.id }).onConflictDoNothing();
    }
    if (!(await this.numbering.typeForEntity(ACCOUNTING_ENTITIES.entry))) {
      const t = await this.numbering.createType({ entity: ACCOUNTING_ENTITIES.entry, code: 'CON-AS', name: 'Asiento contable' });
      await this.numbering.createSeries(t.id, { code: 'GEN', pattern: 'AS-{yyyy}-{seq:6}', isDefault: true, gapless: true });
    }
    const existing = (await this.roles.list()).map((r) => r.code);
    for (const [code, name, description, permissions] of [
      ['accountant', 'Contador', 'Plan de cuentas, asientos, períodos y reportes', ['core.party.read', 'accounting.*', 'banking.*']],
      ['accounting_viewer', 'Consulta contable', 'Solo reportes y consulta de asientos', ['accounting.entry.read', 'accounting.report.read', 'accounting.account.read']],
    ] as const) {
      if (!existing.includes(code)) await this.roles.create({ code, name, description, permissions: [...permissions] }).catch(() => undefined);
    }
  }

  // ---------- accounts ----------

  async listAccounts() {
    const rows = await this.db.q.select().from(account).where(eq(account.companyId, this.db.companyId)).orderBy(asc(account.code));
    const used = await this.db.q.selectDistinct({ id: journalLine.accountId }).from(journalLine).where(eq(journalLine.companyId, this.db.companyId));
    const usedSet = new Set(used.map((u) => u.id));
    return rows.map((r) => ({ ...r, hasMovements: usedSet.has(r.id) }));
  }

  async getAccount(id: string) {
    const [a] = await this.db.q.select().from(account).where(and(eq(account.id, id), eq(account.companyId, this.db.companyId)));
    if (!a) throw notFound('Cuenta contable', id);
    return a;
  }

  async saveAccount(id: string | null, input: AccountInput) {
    const companyId = this.db.companyId;
    const parent = input.parentId ? await this.getAccount(input.parentId) : null;
    const type = parent?.type ?? input.type;
    if (!type) throw new DomainError('VALIDATION', 'Indique el tipo de cuenta', 'validation', { issues: [{ path: 'type', message: 'Obligatorio' }] });
    if (parent && !input.code.startsWith(`${parent.code}.`)) {
      throw new DomainError('VALIDATION', `El código debe empezar con ${parent.code}.`, 'validation', { issues: [{ path: 'code', message: `Debe empezar con ${parent.code}.` }] });
    }
    const [dup] = await this.db.q.select({ id: account.id }).from(account).where(and(eq(account.companyId, companyId), eq(account.code, input.code)));
    if (dup && dup.id !== id) throw new DomainError('DUPLICATE', `Ya existe la cuenta ${input.code}`, 'conflict', { issues: [{ path: 'code', message: 'Código repetido' }] });
    if (parent?.isPostable) {
      // a postable account becomes a group when it receives children, unless it already has postings
      if (await this.hasMovements(parent.id)) throw new DomainError('PARENT_HAS_MOVEMENTS', `La cuenta ${parent.code} tiene movimientos: no puede tener subcuentas`, 'business_rule');
      await this.db.q.update(account).set({ isPostable: false, updatedAt: new Date().toISOString() }).where(eq(account.id, parent.id));
    }
    const values = {
      code: input.code, name: input.name, parentId: parent?.id ?? null, level: input.code.split('.').length, type, nature: natureOf(type),
      isPostable: input.isPostable ?? true, requiresCostCenter: input.requiresCostCenter ?? false, requiresParty: input.requiresParty ?? false,
      isCash: input.isCash ?? false, cashFlowCategory: input.isCash ? null : input.cashFlowCategory ?? 'operating', isActive: input.isActive ?? true,
      updatedBy: this.db.ctx.userId, updatedAt: new Date().toISOString(),
    };
    if (id) {
      const cur = await this.getAccount(id);
      const moved = await this.hasMovements(id);
      if (moved && (cur.type !== values.type || cur.code !== values.code)) throw new DomainError('ACCOUNT_HAS_MOVEMENTS', 'La cuenta tiene movimientos: no se puede cambiar su código ni su tipo', 'business_rule');
      if (moved && !values.isPostable) throw new DomainError('ACCOUNT_HAS_MOVEMENTS', 'La cuenta tiene movimientos: debe seguir siendo de detalle', 'business_rule');
      const [child] = await this.db.q.select({ id: account.id }).from(account).where(eq(account.parentId, id)).limit(1);
      if (child && values.isPostable) throw new DomainError('ACCOUNT_HAS_CHILDREN', 'La cuenta tiene subcuentas: es de grupo', 'business_rule');
      await this.db.q.update(account).set({ ...values, version: sql`${account.version} + 1` }).where(eq(account.id, id));
      return this.getAccount(id);
    }
    const newIdv = newId();
    await this.db.q.insert(account).values({ id: newIdv, companyId, ...values, createdBy: this.db.ctx.userId });
    return this.getAccount(newIdv);
  }

  private async hasMovements(accountId: string) {
    const [x] = await this.db.q.select({ id: journalLine.id }).from(journalLine).where(eq(journalLine.accountId, accountId)).limit(1);
    return Boolean(x);
  }

  /** Postable, active account of the company (or a clear error). */
  async postableAccount(id: string) {
    const a = await this.getAccount(id);
    if (!a.isPostable) throw new DomainError('ACCOUNT_NOT_POSTABLE', `La cuenta ${a.code} ${a.name} es de grupo: use una subcuenta`, 'business_rule');
    if (!a.isActive) throw new DomainError('ACCOUNT_INACTIVE', `La cuenta ${a.code} ${a.name} está inactiva`, 'business_rule');
    return a;
  }

  // ---------- cost centers ----------

  listCostCenters() {
    return this.db.q.select().from(costCenter).where(eq(costCenter.companyId, this.db.companyId)).orderBy(asc(costCenter.code));
  }

  async saveCostCenter(id: string | null, input: { code: string; name: string; parentId?: string | null; branchId?: string | null; isActive?: boolean }) {
    const values = { code: input.code, name: input.name, parentId: input.parentId ?? null, branchId: input.branchId ?? null, isActive: input.isActive ?? true, updatedAt: new Date().toISOString() };
    try {
      if (id) {
        const rows = await this.db.q.update(costCenter).set(values).where(and(eq(costCenter.id, id), eq(costCenter.companyId, this.db.companyId))).returning();
        if (!rows.length) throw notFound('Centro de costo', id);
        return rows[0]!;
      }
      const [row] = await this.db.q.insert(costCenter).values({ id: newId(), companyId: this.db.companyId, ...values }).returning();
      return row!;
    } catch (e) {
      if ((e as { cause?: { code?: string } }).cause?.code === '23505' || (e as { code?: string }).code === '23505') {
        throw new DomainError('DUPLICATE', 'Código repetido o la sucursal ya tiene un centro de costo', 'conflict');
      }
      throw e;
    }
  }

  costCenterOfBranch(branchId: string | null | undefined) {
    if (!branchId) return Promise.resolve(null);
    return this.db.memo(`acc:cc:${branchId}`, async () => {
      const [cc] = await this.db.q.select({ id: costCenter.id }).from(costCenter).where(and(eq(costCenter.companyId, this.db.companyId), eq(costCenter.branchId, branchId), eq(costCenter.isActive, true)));
      return cc?.id ?? null;
    });
  }

  // ---------- matrix ----------

  listRoles() {
    return this.db.q.select().from(accountRole).where(eq(accountRole.companyId, this.db.companyId)).orderBy(desc_isSystem(), asc(accountRole.code));
  }

  async listMappings(role?: string) {
    const conds = [eq(accountMapping.companyId, this.db.companyId)];
    if (role) conds.push(eq(accountMapping.role, role));
    return this.db.q.select({ id: accountMapping.id, role: accountMapping.role, scopeType: accountMapping.scopeType, scopeId: accountMapping.scopeId, accountId: accountMapping.accountId,
      accountCode: account.code, accountName: account.name }).from(accountMapping).innerJoin(account, eq(account.id, accountMapping.accountId)).where(and(...conds))
      .orderBy(asc(accountMapping.role), asc(accountMapping.scopeType), asc(accountMapping.scopeId));
  }

  async setMapping(role: string, scopeType: ScopeType, scopeId: string, accountId: string | null) {
    const companyId = this.db.companyId;
    const [r] = await this.db.q.select().from(accountRole).where(and(eq(accountRole.companyId, companyId), eq(accountRole.code, role)));
    if (!r) throw new DomainError('VALIDATION', `Rol contable desconocido: ${role}`, 'validation');
    const sid = scopeType === 'default' ? '' : scopeId;
    if (!accountId) {
      if (scopeType === 'default') throw new DomainError('VALIDATION', 'La cuenta por defecto de un rol no se puede quitar, solo cambiar', 'validation');
      await this.db.q.delete(accountMapping).where(and(eq(accountMapping.companyId, companyId), eq(accountMapping.role, role), eq(accountMapping.scopeType, scopeType), eq(accountMapping.scopeId, sid)));
    } else {
      await this.postableAccount(accountId);
      await this.db.q.insert(accountMapping).values({ id: newId(), companyId, role, scopeType, scopeId: sid, accountId, updatedBy: this.db.ctx.userId })
        .onConflictDoUpdate({ target: [accountMapping.companyId, accountMapping.role, accountMapping.scopeType, accountMapping.scopeId], set: { accountId, updatedBy: this.db.ctx.userId, updatedAt: new Date().toISOString() } });
    }
    this.db.invalidate('acc:map');
  }

  async createRole(input: { code: string; name: string; description?: string | null }) {
    await this.db.q.insert(accountRole).values({ companyId: this.db.companyId, code: input.code, name: input.name, description: input.description ?? null });
    return input;
  }

  /** All mappings of the company, memoized per transaction (account resolution runs once per posted line). */
  mappings() {
    return this.db.memo('acc:map', () => this.db.q.select({ role: accountMapping.role, scopeType: accountMapping.scopeType, scopeId: accountMapping.scopeId, accountId: accountMapping.accountId })
      .from(accountMapping).where(eq(accountMapping.companyId, this.db.companyId)));
  }

  roleName(code: string) {
    return this.db.memo(`acc:role:${code}`, async () => {
      const [r] = await this.db.q.select({ name: accountRole.name }).from(accountRole).where(and(eq(accountRole.companyId, this.db.companyId), eq(accountRole.code, code)));
      return r?.name ?? code;
    });
  }

  // ---------- rules ----------

  listRules(eventType?: string) {
    const conds = [eq(postingRule.companyId, this.db.companyId)];
    if (eventType) conds.push(eq(postingRule.eventType, eventType));
    return this.db.q.select().from(postingRule).where(and(...conds)).orderBy(asc(postingRule.sortOrder), asc(postingRule.code));
  }

  activeRules(eventType: string) {
    return this.db.memo(`acc:rules:${eventType}`, () => this.db.q.select().from(postingRule)
      .where(and(eq(postingRule.companyId, this.db.companyId), eq(postingRule.eventType, eventType), eq(postingRule.isActive, true))).orderBy(asc(postingRule.sortOrder)));
  }

  async saveRule(id: string | null, input: { eventType?: string; code?: string; name: string; description?: string | null; definition: unknown; isActive?: boolean }) {
    const def = RuleDefinitionSchema.safeParse(input.definition);
    if (!def.success) throw new DomainError('VALIDATION', 'Definición de regla inválida', 'validation', { issues: def.error.issues.map((i) => ({ path: `definition.${i.path.join('.')}`, message: i.message })) });
    const roles = new Set((await this.listRoles()).map((r) => r.code));
    for (const l of def.data.lines) {
      if (!l.account.startsWith('@') && !l.account.startsWith('%') && !roles.has(l.account)) throw new DomainError('VALIDATION', `Rol contable desconocido: ${l.account}`, 'validation', { issues: [{ path: 'definition.lines', message: `Rol desconocido: ${l.account}` }] });
    }
    this.db.invalidate('acc:rules');
    if (id) {
      const rows = await this.db.q.update(postingRule).set({ name: input.name, description: input.description ?? null, definition: def.data as never, isActive: input.isActive ?? true, isCustom: true,
        updatedBy: this.db.ctx.userId, updatedAt: new Date().toISOString(), version: sql`${postingRule.version} + 1` })
        .where(and(eq(postingRule.id, id), eq(postingRule.companyId, this.db.companyId))).returning();
      if (!rows.length) throw notFound('Regla contable', id);
      return rows[0]!;
    }
    if (!input.eventType || !input.code) throw new DomainError('VALIDATION', 'Indique el evento y el código de la regla', 'validation');
    const [row] = await this.db.q.insert(postingRule).values({ id: newId(), companyId: this.db.companyId, eventType: input.eventType, code: input.code, name: input.name,
      description: input.description ?? null, definition: def.data as never, isActive: input.isActive ?? true, isCustom: true, sortOrder: 500, updatedBy: this.db.ctx.userId }).returning();
    return row!;
  }

  async resetRule(id: string) {
    const [r] = await this.db.q.select().from(postingRule).where(and(eq(postingRule.id, id), eq(postingRule.companyId, this.db.companyId)));
    if (!r) throw notFound('Regla contable', id);
    const def = DEFAULT_RULES.find((x) => x.code === r.code);
    if (!def) throw new DomainError('NO_DEFAULT', 'Es una regla propia de la empresa: no tiene versión original', 'business_rule');
    this.db.invalidate('acc:rules');
    const [row] = await this.db.q.update(postingRule).set({ definition: def.definition as never, name: def.name, description: def.description, isActive: true, isCustom: false,
      updatedAt: new Date().toISOString(), updatedBy: this.db.ctx.userId }).where(eq(postingRule.id, id)).returning();
    return row!;
  }

  accountsByIds(ids: string[]) {
    if (!ids.length) return Promise.resolve([]);
    return this.db.q.select().from(account).where(inArray(account.id, ids));
  }
}

const desc_isSystem = () => sql`${accountRole.isSystem} desc`;
