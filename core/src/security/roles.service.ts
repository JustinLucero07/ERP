import { Injectable } from '@nestjs/common';
import { and, asc, count, eq, inArray, isNull } from 'drizzle-orm';
import { DomainError, newId, notFound } from '@erp/kernel';
import { DbService } from '../platform/db/db.service.js';
import { updateVersioned } from '../platform/db/helpers.js';
import { role, rolePermission, userRole } from '../platform/db/schema.js';
import { ModuleActivationService } from '../platform/modules/module-activation.service.js';
import { ModuleRegistry } from '../platform/modules/module-registry.js';
import { PermissionService } from '../platform/security/permission.service.js';
import { assertCanDelegate, isKnownPermission } from './grant-guard.js';

export interface RoleInput {
  code: string;
  name: string;
  description?: string | null;
  permissions?: string[];
}

@Injectable()
export class RolesService {
  constructor(
    private readonly db: DbService,
    private readonly registry: ModuleRegistry,
    private readonly permissions: PermissionService,
    private readonly activation: ModuleActivationService,
  ) {}

  /** Permission catalog of the modules enabled for the active company, grouped by module. */
  async catalog() {
    const enabled = await this.activation.enabledModules(this.db.companyId);
    return this.registry.all
      .filter((m) => enabled.has(m.code) && (m.permissions?.length ?? 0) > 0)
      .map((m) => ({
        module: m.code,
        label: m.label,
        permissions: (m.permissions ?? []).map((code) => {
          const [, resource, action] = code.split('.');
          return { code, resource: resource!, action: action! };
        }),
      }));
  }

  async list() {
    const rows = await this.db.q.select().from(role).where(and(eq(role.companyId, this.db.companyId), isNull(role.deletedAt))).orderBy(asc(role.name));
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const perms = await this.db.q.select({ roleId: rolePermission.roleId, n: count() }).from(rolePermission)
      .where(inArray(rolePermission.roleId, ids)).groupBy(rolePermission.roleId);
    const users = await this.db.q.select({ roleId: userRole.roleId, n: count() }).from(userRole)
      .where(inArray(userRole.roleId, ids)).groupBy(userRole.roleId);
    return rows.map((r) => ({
      ...r,
      permissionCount: perms.find((p) => p.roleId === r.id)?.n ?? 0,
      userCount: users.find((u) => u.roleId === r.id)?.n ?? 0,
    }));
  }

  async get(id: string) {
    const [row] = await this.db.q.select().from(role).where(and(eq(role.id, id), isNull(role.deletedAt)));
    if (!row) throw notFound('Rol', id);
    const perms = await this.db.q.select({ code: rolePermission.permissionCode }).from(rolePermission).where(eq(rolePermission.roleId, id));
    return { ...row, permissions: perms.map((p) => p.code).sort() };
  }

  async create(input: RoleInput) {
    const permissions = await this.validatePermissions(input.permissions ?? []);
    const id = newId();
    const userId = this.db.ctx.userId;
    await this.db.q.insert(role).values({
      id, companyId: this.db.companyId, code: input.code, name: input.name, description: input.description ?? null,
      createdBy: userId, updatedBy: userId,
    });
    if (permissions.length) {
      await this.db.q.insert(rolePermission).values(permissions.map((p) => ({ roleId: id, companyId: this.db.companyId, permissionCode: p })));
    }
    return this.get(id);
  }

  async update(id: string, input: { name?: string; description?: string | null; version?: number }) {
    const { version, ...values } = input;
    await updateVersioned(this.db, role, id, version, values, 'Rol', isNull(role.deletedAt));
    return this.get(id);
  }

  async setPermissions(id: string, codes: string[]) {
    const current = await this.get(id);
    if (current.isSystem) throw new DomainError('SYSTEM_ROLE', 'Los permisos de un rol del sistema no se pueden modificar', 'business_rule');
    const next = await this.validatePermissions(codes);
    const toRemove = current.permissions.filter((p) => !next.includes(p));
    const toAdd = next.filter((p) => !current.permissions.includes(p));
    if (toRemove.length) {
      await this.db.q.delete(rolePermission).where(and(eq(rolePermission.roleId, id), inArray(rolePermission.permissionCode, toRemove)));
    }
    if (toAdd.length) {
      await this.db.q.insert(rolePermission).values(toAdd.map((p) => ({ roleId: id, companyId: this.db.companyId, permissionCode: p })));
    }
    // bump version so concurrent editors notice
    await updateVersioned(this.db, role, id, undefined, {}, 'Rol');
    this.db.invalidate('grants:');
    return this.get(id);
  }

  async remove(id: string) {
    const current = await this.get(id);
    if (current.isSystem) throw new DomainError('SYSTEM_ROLE', 'Un rol del sistema no se puede eliminar', 'business_rule');
    const [assigned] = await this.db.q.select({ n: count() }).from(userRole).where(eq(userRole.roleId, id));
    if ((assigned?.n ?? 0) > 0) throw new DomainError('ROLE_IN_USE', 'El rol está asignado a usuarios', 'business_rule');
    await this.db.q.update(role).set({ deletedAt: new Date().toISOString(), deletedBy: this.db.ctx.userId }).where(eq(role.id, id));
  }

  private async validatePermissions(codes: string[]): Promise<string[]> {
    const unique = [...new Set(codes)];
    const catalog = this.registry.permissions().map((p) => p.code);
    const unknown = unique.filter((c) => !isKnownPermission(c, catalog));
    if (unknown.length) throw new DomainError('UNKNOWN_PERMISSION', `Permisos desconocidos: ${unknown.join(', ')}`, 'validation', { unknown });
    assertCanDelegate(await this.permissions.grants(), unique, { scopeType: 'company' });
    return unique.sort();
  }
}
