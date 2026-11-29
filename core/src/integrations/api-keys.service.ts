import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { DomainError, newId } from '@erp/kernel';
import { systemContext } from '../platform/context.js';
import { DbService } from '../platform/db/db.service.js';
import { apiKey, company } from '../platform/db/schema.js';
import { ModuleRegistry } from '../platform/modules/module-registry.js';
import { PermissionService } from '../platform/security/permission.service.js';
import { assertCanDelegate, isKnownPermission } from '../security/grant-guard.js';

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');
const TOKEN_RE = /^erp_([a-f0-9]{12})_([A-Za-z0-9_-]{43})$/;

export interface VerifiedApiKey {
  id: string;
  prefix: string;
  companyId: string;
  tenantId: string;
  permissions: string[];
}

/** API keys for integrations: company-scoped, limited to explicit permissions, shown once, stored hashed. */
@Injectable()
export class ApiKeysService {
  constructor(private readonly db: DbService, private readonly permissions: PermissionService, private readonly registry: ModuleRegistry) {}

  list() {
    return this.db.q.select({
      id: apiKey.id, name: apiKey.name, prefix: apiKey.prefix, permissions: apiKey.permissions, expiresAt: apiKey.expiresAt,
      lastUsedAt: apiKey.lastUsedAt, revokedAt: apiKey.revokedAt, createdAt: apiKey.createdAt,
    }).from(apiKey).where(eq(apiKey.companyId, this.db.companyId)).orderBy(desc(apiKey.createdAt));
  }

  async create(input: { name: string; permissions: string[]; expiresAt?: string | null }) {
    const catalog = this.registry.permissions().map((p) => p.code);
    const unknown = input.permissions.filter((p) => p === '*' || !isKnownPermission(p, catalog));
    if (unknown.length) throw new DomainError('UNKNOWN_PERMISSION', `Permisos no válidos para una API key: ${unknown.join(', ')}`, 'validation');
    assertCanDelegate(await this.permissions.grants(), input.permissions, { scopeType: 'company' });
    const prefix = randomBytes(6).toString('hex');
    const token = `erp_${prefix}_${randomBytes(32).toString('base64url')}`;
    const id = newId();
    await this.db.q.insert(apiKey).values({
      id, companyId: this.db.companyId, name: input.name, prefix, keyHash: sha256(token), permissions: input.permissions,
      expiresAt: input.expiresAt ?? null, createdBy: this.db.ctx.userId,
    });
    return { id, name: input.name, prefix, permissions: input.permissions, token };
  }

  async revoke(id: string) {
    await this.db.q.update(apiKey).set({ revokedAt: sql`now()` }).where(and(eq(apiKey.id, id), isNull(apiKey.revokedAt)));
  }

  /** Resolves a presented token (trusted system lookup, constant-time hash comparison). */
  async verify(token: string): Promise<VerifiedApiKey | null> {
    const m = TOKEN_RE.exec(token);
    if (!m) return null;
    return this.db.runIsolated(systemContext('api-key'), async () => {
      const [row] = await this.db.q.select({ key: apiKey, tenantId: company.tenantId }).from(apiKey)
        .innerJoin(company, eq(company.id, apiKey.companyId)).where(eq(apiKey.prefix, m[1]!));
      if (!row) return null;
      const a = Buffer.from(row.key.keyHash);
      const b = Buffer.from(sha256(token));
      if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
      if (row.key.revokedAt || (row.key.expiresAt && new Date(row.key.expiresAt) < new Date())) return null;
      if (!row.key.lastUsedAt || Date.now() - new Date(row.key.lastUsedAt).getTime() > 60_000) {
        await this.db.q.update(apiKey).set({ lastUsedAt: sql`now()` }).where(eq(apiKey.id, row.key.id));
      }
      return { id: row.key.id, prefix: row.key.prefix, companyId: row.key.companyId, tenantId: row.tenantId, permissions: row.key.permissions };
    });
  }
}
