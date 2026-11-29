import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DbService } from '@erp/core';
import type { AccountingPort, AccountInfo } from '../contracts/index.js';
import { and } from 'drizzle-orm';
import { newId } from '@erp/kernel';
import { account, accountMapping, accountRole, postingRule } from '../infrastructure/schema.js';
import { ChartService } from './chart.service.js';
import { JournalService } from './journal.service.js';

@Injectable()
export class AccountingPortService implements AccountingPort {
  constructor(private readonly db: DbService, private readonly chart: ChartService, private readonly journal: JournalService) {}

  async getAccount(id: string): Promise<AccountInfo | null> {
    try {
      const a = await this.chart.getAccount(id);
      return { id: a.id, code: a.code, name: a.name, type: a.type, isPostable: a.isPostable, isActive: a.isActive };
    } catch { return null; }
  }

  async setMapping(role: string, scopeType: string, scopeId: string, accountId: string | null) {
    await this.chart.setMapping(role, scopeType as never, scopeId, accountId);
    // the cash flow report needs to know which accounts hold cash
    if (role === 'cash' && accountId) await this.db.q.update(account).set({ isCash: true, cashFlowCategory: null }).where(eq(account.id, accountId));
  }

  async getMapping(role: string, scopeType: string, scopeId: string) {
    return (await this.chart.mappings()).find((m) => m.role === role && m.scopeType === scopeType && m.scopeId === scopeId)?.accountId ?? null;
  }

  async entriesFor(sourceEntity: string, sourceId: string) {
    return this.journal.entriesFor(sourceEntity, sourceId);
  }

  async ensureRole(role: { code: string; name: string; description?: string }, fallbackRole?: string) {
    const companyId = this.db.companyId;
    await this.db.q.insert(accountRole).values({ companyId, code: role.code, name: role.name, description: role.description ?? null, isSystem: true }).onConflictDoNothing();
    const [has] = await this.db.q.select({ id: accountMapping.id }).from(accountMapping)
      .where(and(eq(accountMapping.companyId, companyId), eq(accountMapping.role, role.code), eq(accountMapping.scopeType, 'default')));
    if (has || !fallbackRole) return;
    const [fb] = await this.db.q.select({ accountId: accountMapping.accountId }).from(accountMapping)
      .where(and(eq(accountMapping.companyId, companyId), eq(accountMapping.role, fallbackRole), eq(accountMapping.scopeType, 'default')));
    if (fb) await this.db.q.insert(accountMapping).values({ id: newId(), companyId, role: role.code, scopeType: 'default', scopeId: '', accountId: fb.accountId }).onConflictDoNothing();
    this.db.invalidate('acc:map');
  }

  async ensureRule(rule: { code: string; eventType: string; name: string; description?: string; sortOrder?: number; definition: unknown }) {
    await this.db.q.insert(postingRule).values({ id: newId(), companyId: this.db.companyId, eventType: rule.eventType, code: rule.code, name: rule.name,
      description: rule.description ?? null, definition: rule.definition as never, sortOrder: rule.sortOrder ?? 200 }).onConflictDoNothing();
    this.db.invalidate('acc:rules');
  }
}
