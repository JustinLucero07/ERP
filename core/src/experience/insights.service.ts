import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { and, eq } from 'drizzle-orm';
import type { InsightFinding, InsightRule } from '@erp/module-sdk';
import { DomainError, newId } from '@erp/kernel';
import { DbService } from '../platform/db/db.service.js';
import { insightDismissal } from '../platform/db/schema.js';
import { ModuleActivationService } from '../platform/modules/module-activation.service.js';
import { ModuleRegistry } from '../platform/modules/module-registry.js';
import { PermissionService } from '../platform/security/permission.service.js';

export interface Insight extends InsightFinding { rule: string; ruleLabel: string }
const ORDER = { danger: 0, warn: 1, info: 2 } as const;

/**
 * Smart alerts: each module declares rules (`insights` in its manifest) that look at its data and return findings.
 * They are computed when asked (always current, nothing to keep in sync); only the user's dismissals are stored.
 */
@Injectable()
export class InsightsService {
  private readonly logger = new Logger('Alertas');
  constructor(
    private readonly db: DbService, private readonly registry: ModuleRegistry, private readonly activation: ModuleActivationService,
    private readonly permissions: PermissionService, private readonly moduleRef: ModuleRef,
  ) {}

  async list(): Promise<Insight[]> {
    const enabled = await this.activation.enabledModules(this.db.companyId);
    const userId = this.db.ctx.userId;
    const dismissed = userId ? await this.db.q.select({ rule: insightDismissal.ruleCode, key: insightDismissal.findingKey }).from(insightDismissal)
      .where(and(eq(insightDismissal.companyId, this.db.companyId), eq(insightDismissal.userId, userId))) : [];
    const hidden = new Set(dismissed.map((d) => `${d.rule}|${d.key}`));
    const out: Insight[] = [];
    for (const m of this.registry.all) {
      if (!enabled.has(m.code)) continue;
      for (const r of m.insights ?? []) {
        if (!(await this.permissions.can(r.permission))) continue;
        try {
          // each rule in its own savepoint: a failing rule is logged and the others still answer
          const found = await this.db.savepoint(() => this.moduleRef.get<InsightRule>(r.rule as never, { strict: false }).evaluate());
          for (const f of found) if (!hidden.has(`${r.code}|${f.key}`)) out.push({ ...f, rule: r.code, ruleLabel: r.label });
        } catch (e) { this.logger.warn(`Regla ${r.code}: ${(e as Error).message}`); }
      }
    }
    return out.sort((a, b) => ORDER[a.severity] - ORDER[b.severity]).slice(0, 30);
  }

  async dismiss(rule: string, key: string): Promise<void> {
    const userId = this.db.ctx.userId;
    if (!userId) throw new DomainError('FORBIDDEN', 'Solo para usuarios', 'forbidden');
    await this.db.q.insert(insightDismissal).values({ id: newId(), companyId: this.db.companyId, userId, ruleCode: rule, findingKey: key }).onConflictDoNothing();
  }
}
