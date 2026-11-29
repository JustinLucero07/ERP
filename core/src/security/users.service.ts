import { Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DomainError, forbidden, newId, notFound } from '@erp/kernel';
import { hashPassword } from '../auth/password.js';
import { DbService } from '../platform/db/db.service.js';
import { updateVersioned } from '../platform/db/helpers.js';
import { branch, company, role, rolePermission, userAccount, userCompany, userRole, warehouse } from '../platform/db/schema.js';
import { PermissionService } from '../platform/security/permission.service.js';
import { assertCanDelegate } from './grant-guard.js';

export interface CreateUserInput {
  email: string;
  fullName: string;
  password: string;
  locale?: string;
  isTenantAdmin?: boolean;
}

export interface RoleAssignmentInput {
  roleId: string;
  scopeType: 'company' | 'branch' | 'warehouse';
  scopeId?: string | null;
}

const publicColumns = {
  id: userAccount.id, email: userAccount.email, fullName: userAccount.fullName, locale: userAccount.locale,
  isTenantAdmin: userAccount.isTenantAdmin, mfaEnabled: userAccount.mfaEnabled, status: userAccount.status,
  lastLoginAt: userAccount.lastLoginAt, createdAt: userAccount.createdAt, version: userAccount.version,
};

@Injectable()
export class UsersService {
  constructor(private readonly db: DbService, private readonly permissions: PermissionService) {}

  /** Tenant admins see every user of the tenant; others, the users of the active company. */
  async list() {
    const companyId = this.db.companyId;
    const inCompany = sql<boolean>`exists (select 1 from core.user_company uc where uc.user_id = ${userAccount.id} and uc.company_id = ${companyId})`;
    const q = this.db.q.select({ ...publicColumns, inActiveCompany: inCompany }).from(userAccount);
    return (this.db.ctx.isTenantAdmin ? q : q.where(inCompany)).orderBy(asc(userAccount.fullName));
  }

  async get(id: string) {
    const [u] = await this.db.q.select(publicColumns).from(userAccount).where(eq(userAccount.id, id));
    if (!u) throw notFound('Usuario', id);
    if (!this.db.ctx.isTenantAdmin && !(await this.belongsToActiveCompany(id))) throw notFound('Usuario', id);
    const companies = await this.db.system(() =>
      this.db.q.select({ id: company.id, legalName: company.legalName, isDefault: userCompany.isDefault })
        .from(userCompany).innerJoin(company, eq(company.id, userCompany.companyId))
        .where(and(eq(userCompany.userId, id), eq(company.tenantId, this.db.ctx.tenantId!))));
    return { ...u, companies, roles: await this.roles(id) };
  }

  async create(input: CreateUserInput) {
    const ctx = this.db.ctx;
    if (input.isTenantAdmin && !ctx.isTenantAdmin) throw forbidden('Solo un administrador general puede crear administradores');
    const id = newId();
    await this.db.q.insert(userAccount).values({
      id, tenantId: ctx.tenantId!, email: input.email.trim().toLowerCase(), fullName: input.fullName,
      passwordHash: await hashPassword(input.password), locale: input.locale ?? 'es-EC',
      isTenantAdmin: input.isTenantAdmin ?? false, createdBy: ctx.userId, updatedBy: ctx.userId,
    });
    await this.db.q.insert(userCompany).values({ userId: id, companyId: this.db.companyId, isDefault: true });
    return this.get(id);
  }

  async update(id: string, input: { fullName?: string; locale?: string; status?: 'active' | 'disabled'; isTenantAdmin?: boolean; version?: number }) {
    const target = await this.get(id);
    this.assertCanManage(target);
    if (input.isTenantAdmin !== undefined && !this.db.ctx.isTenantAdmin) throw forbidden('Solo un administrador general puede cambiar este atributo');
    if (id === this.db.ctx.userId && (input.status === 'disabled' || input.isTenantAdmin === false)) {
      throw new DomainError('SELF_LOCKOUT', 'No puede deshabilitarse ni quitarse privilegios a sí mismo', 'business_rule');
    }
    const { version, ...values } = input;
    await updateVersioned(this.db, userAccount, id, version, values, 'Usuario');
    return this.get(id);
  }

  async setPassword(id: string, password: string) {
    this.assertCanManage(await this.get(id));
    await this.db.q.update(userAccount).set({ passwordHash: await hashPassword(password), failedLogins: 0, lockedUntil: null })
      .where(eq(userAccount.id, id));
  }

  // ---------- company membership (tenant admin) ----------
  async addToCompany(userId: string, companyId: string, isDefault = false) {
    if (!this.db.ctx.isTenantAdmin) throw forbidden('Solo un administrador general puede asignar empresas');
    await this.get(userId);
    await this.db.withCompany(companyId, () =>
      this.db.q.insert(userCompany).values({ userId, companyId, isDefault }).onConflictDoUpdate({ target: [userCompany.userId, userCompany.companyId], set: { isDefault } }));
    return this.get(userId);
  }

  async removeFromCompany(userId: string, companyId: string) {
    if (!this.db.ctx.isTenantAdmin) throw forbidden('Solo un administrador general puede quitar empresas');
    await this.db.withCompany(companyId, async () => {
      await this.db.q.delete(userRole).where(and(eq(userRole.userId, userId), eq(userRole.companyId, companyId)));
      await this.db.q.delete(userCompany).where(and(eq(userCompany.userId, userId), eq(userCompany.companyId, companyId)));
    });
    return this.get(userId);
  }

  // ---------- roles in the active company ----------
  async roles(userId: string) {
    return this.db.q.select({
      id: userRole.id, roleId: role.id, roleCode: role.code, roleName: role.name, scopeType: userRole.scopeType, scopeId: userRole.scopeId,
      scopeName: sql<string | null>`coalesce(${branch.name}, ${warehouse.name})`,
    }).from(userRole)
      .innerJoin(role, eq(role.id, userRole.roleId))
      .leftJoin(branch, and(eq(userRole.scopeType, 'branch'), eq(branch.id, userRole.scopeId)))
      .leftJoin(warehouse, and(eq(userRole.scopeType, 'warehouse'), eq(warehouse.id, userRole.scopeId)))
      .where(and(eq(userRole.userId, userId), eq(userRole.companyId, this.db.companyId)));
  }

  async assignRole(userId: string, input: RoleAssignmentInput) {
    const target = await this.get(userId);
    this.assertCanManage(target);
    const [r] = await this.db.q.select().from(role).where(and(eq(role.id, input.roleId), isNull(role.deletedAt)));
    if (!r) throw notFound('Rol', input.roleId);

    let branchId: string | null = null;
    let warehouseId: string | null = null;
    if (input.scopeType === 'branch') {
      const [b] = await this.db.q.select().from(branch).where(and(eq(branch.id, input.scopeId ?? ''), isNull(branch.deletedAt)));
      if (!b) throw new DomainError('INVALID_SCOPE', 'Sucursal inexistente', 'validation');
      branchId = b.id;
    } else if (input.scopeType === 'warehouse') {
      const [w] = await this.db.q.select().from(warehouse).where(and(eq(warehouse.id, input.scopeId ?? ''), isNull(warehouse.deletedAt)));
      if (!w) throw new DomainError('INVALID_SCOPE', 'Bodega inexistente', 'validation');
      branchId = w.branchId;
      warehouseId = w.id;
    }
    const rolePerms = (await this.db.q.select({ code: rolePermission.permissionCode }).from(rolePermission).where(eq(rolePermission.roleId, r.id))).map((p) => p.code);
    assertCanDelegate(await this.permissions.grants(), rolePerms, { scopeType: input.scopeType, branchId, warehouseId });

    await this.db.q.insert(userCompany).values({ userId, companyId: this.db.companyId }).onConflictDoNothing();
    await this.db.q.insert(userRole).values({
      id: newId(), userId, roleId: r.id, companyId: this.db.companyId, scopeType: input.scopeType,
      scopeId: input.scopeType === 'company' ? null : input.scopeId!, createdBy: this.db.ctx.userId,
    });
    this.db.invalidate('grants:');
    return this.roles(userId);
  }

  async removeRole(userId: string, assignmentId: string) {
    this.assertCanManage(await this.get(userId));
    const removed = await this.db.q.delete(userRole).where(and(eq(userRole.id, assignmentId), eq(userRole.userId, userId))).returning();
    if (!removed.length) throw notFound('Asignación', assignmentId);
    this.db.invalidate('grants:');
    return this.roles(userId);
  }

  private async belongsToActiveCompany(userId: string): Promise<boolean> {
    const rows = await this.db.q.select({ u: userCompany.userId }).from(userCompany)
      .where(and(eq(userCompany.userId, userId), inArray(userCompany.companyId, [this.db.companyId])));
    return rows.length > 0;
  }

  /** Company admins cannot touch tenant admins. */
  private assertCanManage(target: { isTenantAdmin: boolean }) {
    if (target.isTenantAdmin && !this.db.ctx.isTenantAdmin) throw forbidden('No puede modificar a un administrador general');
  }
}
