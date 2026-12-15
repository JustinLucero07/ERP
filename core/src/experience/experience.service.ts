import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { ChecklistCheck, SearchHit, SearchProvider } from '@erp/module-sdk';
import { DomainError, newId } from '@erp/kernel';
import { DbService } from '../platform/db/db.service.js';
import { backupRun, userPreference } from '../platform/db/schema.js';
import { ModuleActivationService } from '../platform/modules/module-activation.service.js';
import { ModuleRegistry } from '../platform/modules/module-registry.js';
import { PermissionService } from '../platform/security/permission.service.js';

const MAX_PREFERENCE_BYTES = 64 * 1024;
/** Keys that depend on the active company (home layout, table views, checklist); the rest follow the user everywhere. */
export const companyScoped = (key: string) => /^(dashboard|views|checklist|digest)([.:].*)?$/.test(key);

export interface ChecklistItem { code: string; label: string; description: string | null; link: string; done: boolean }
export interface SearchGroup { code: string; label: string; hits: SearchHit[] }

/** Phase 10a: user preferences, the set-up checklist, global search and the system status. */
@Injectable()
export class ExperienceService {
  private readonly logger = new Logger('Experiencia');
  constructor(
    private readonly db: DbService, private readonly registry: ModuleRegistry, private readonly activation: ModuleActivationService,
    private readonly permissions: PermissionService, private readonly moduleRef: ModuleRef,
  ) {}

  private userId(): string {
    const id = this.db.ctx.userId;
    if (!id) throw new DomainError('FORBIDDEN', 'Solo para usuarios', 'forbidden');
    return id;
  }
  private scope(key: string) {
    const companyId = companyScoped(key) ? this.db.ctx.companyId : null;
    if (companyScoped(key) && !companyId) throw new DomainError('NO_COMPANY', 'Seleccione una empresa', 'business_rule');
    return companyId;
  }
  private where(key: string) {
    const companyId = this.scope(key);
    return and(eq(userPreference.userId, this.userId()), eq(userPreference.key, key), companyId ? eq(userPreference.companyId, companyId) : isNull(userPreference.companyId));
  }

  // ---------- preferences ----------
  async preference(key: string): Promise<{ key: string; value: unknown }> {
    const [row] = await this.db.system(() => this.db.q.select({ value: userPreference.value }).from(userPreference).where(this.where(key)));
    return { key, value: row?.value ?? null };
  }

  /** Several keys at once (the app loads theme and layout together). */
  async preferences(keys: string[]): Promise<Record<string, unknown>> {
    const out: Record<string, unknown> = {};
    for (const k of keys) out[k] = (await this.preference(k)).value;
    return out;
  }

  async setPreference(key: string, value: unknown): Promise<void> {
    if (Buffer.byteLength(JSON.stringify(value ?? null)) > MAX_PREFERENCE_BYTES) throw new DomainError('TOO_LARGE', 'La preferencia es demasiado grande', 'validation');
    const userId = this.userId();
    const companyId = this.scope(key);
    await this.db.system(async () => {
      const updated = await this.db.q.update(userPreference).set({ value, updatedAt: new Date().toISOString() }).where(this.where(key)).returning({ id: userPreference.id });
      if (!updated.length) await this.db.q.insert(userPreference).values({ id: newId(), userId, companyId, key, value });
    });
  }

  async removePreference(key: string): Promise<void> {
    await this.db.system(() => this.db.q.delete(userPreference).where(this.where(key)));
  }

  // ---------- set-up checklist ----------
  async checklist(): Promise<{ items: ChecklistItem[]; dismissed: boolean }> {
    const enabled = await this.activation.enabledModules(this.db.companyId);
    const steps = [];
    for (const m of this.registry.all) {
      if (!enabled.has(m.code)) continue;
      for (const s of m.checklist ?? []) if (!s.permission || (await this.permissions.can(s.permission))) steps.push(s);
    }
    steps.sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
    const items: ChecklistItem[] = [];
    for (const s of steps) {
      let done = false;
      try { done = await this.db.savepoint(() => this.moduleRef.get<ChecklistCheck>(s.check as never, { strict: false }).done()); } catch (e) { this.logger.warn(`Paso ${s.code}: ${(e as Error).message}`); }
      items.push({ code: s.code, label: s.label, description: s.description ?? null, link: s.link, done });
    }
    const dismissed = (await this.preference('checklist')).value === 'dismissed';
    return { items, dismissed };
  }

  // ---------- global search ----------
  async search(q: string, limit = 5): Promise<SearchGroup[]> {
    const text = q.trim();
    if (text.length < 2) return [];
    const enabled = await this.activation.enabledModules(this.db.companyId);
    const out: SearchGroup[] = [];
    for (const m of this.registry.all) {
      if (!enabled.has(m.code)) continue;
      for (const p of m.search ?? []) {
        if (!(await this.permissions.can(p.permission))) continue;
        try {
          const hits = await this.db.savepoint(() => this.moduleRef.get<SearchProvider>(p.provider as never, { strict: false }).search(text, limit));
          if (hits.length) out.push({ code: p.code, label: p.label, hits });
        } catch (e) { this.logger.warn(`Búsqueda ${p.code}: ${(e as Error).message}`); }
      }
    }
    return out;
  }

  // ---------- system status ----------
  async systemStatus() {
    const [db] = (await this.db.q.execute(sql`select pg_database_size(current_database())::bigint as size, now() - pg_postmaster_start_time() as uptime`)).rows as Array<{ size: string; uptime: string }>;
    const runs = await this.db.system(() => this.db.q.select().from(backupRun).orderBy(desc(backupRun.requestedAt)).limit(10));
    const lastOk = runs.find((r) => r.status === 'ok') ?? null;
    const ageHours = lastOk?.finishedAt ? (Date.now() - new Date(lastOk.finishedAt).getTime()) / 3_600_000 : null;
    return {
      version: process.env.ERP_VERSION ?? 'dev',
      databaseBytes: Number(db?.size ?? 0),
      lastBackup: lastOk, backupHealth: ageHours === null ? 'none' : ageHours <= 30 ? 'ok' : ageHours <= 72 ? 'warn' : 'danger',
      backups: runs,
      pending: runs.some((r) => r.status === 'pending' || r.status === 'running'),
    };
  }

  /** Asks the maintenance container for a backup now (it checks every 30 seconds). */
  async requestBackup() {
    return this.db.system(async () => {
      const [busy] = await this.db.q.select({ id: backupRun.id }).from(backupRun).where(inArray(backupRun.status, ['pending', 'running'])).limit(1);
      if (busy) throw new DomainError('BACKUP_PENDING', 'Ya hay un respaldo en curso', 'business_rule');
      const id = newId();
      await this.db.q.insert(backupRun).values({ id, requestedBy: this.userId(), status: 'pending' });
      return { id };
    });
  }
}
