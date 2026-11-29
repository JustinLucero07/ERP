import { and, eq, isNull } from 'drizzle-orm';
import { forbidden } from '@erp/kernel';
import type { DbService } from '../db/db.service.js';
import { role, rolePermission, userRole } from '../db/schema.js';
import { type Grant, hasAnyGrant, resolveScope, type ResolvedScope, scopeAllows } from './permission-matcher.js';

export interface ScopeTarget {
  branchId?: string | null;
  warehouseId?: string | null;
}

/** Permission checks for the user of the current context in the active company. */
export class PermissionService {
  constructor(private readonly db: DbService) {}

  async grants(): Promise<Grant[]> {
    const { userId, companyId, isTenantAdmin, apiKey } = this.db.ctx;
    if (apiKey) return apiKey.permissions.map((permission) => ({ permission, scopeType: 'company' as const, scopeId: null }));
    if (!userId || !companyId) return [];
    if (isTenantAdmin) return [{ permission: '*', scopeType: 'company', scopeId: null }];
    return this.db.memo(`grants:${userId}:${companyId}`, async () => {
      const rows = await this.db.q
        .select({ permission: rolePermission.permissionCode, scopeType: userRole.scopeType, scopeId: userRole.scopeId })
        .from(userRole)
        .innerJoin(role, and(eq(role.id, userRole.roleId), isNull(role.deletedAt)))
        .innerJoin(rolePermission, eq(rolePermission.roleId, role.id))
        .where(and(eq(userRole.userId, userId), eq(userRole.companyId, companyId)));
      return rows;
    });
  }

  async scope(permission: string): Promise<ResolvedScope> {
    return resolveScope(await this.grants(), permission);
  }

  async can(permission: string, target?: ScopeTarget): Promise<boolean> {
    const scope = await this.scope(permission);
    return target ? scopeAllows(scope, target) : hasAnyGrant(scope);
  }

  async assertCan(permission: string, target?: ScopeTarget): Promise<void> {
    if (!(await this.can(permission, target))) {
      throw forbidden(`No tiene el permiso ${permission}${target ? ' en esta sucursal/bodega' : ''}`, { permission, ...target });
    }
  }
}
