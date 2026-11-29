import { Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, or, type SQL } from 'drizzle-orm';
import { DomainError, newId, notFound } from '@erp/kernel';
import { DbService } from '../platform/db/db.service.js';
import { updateVersioned } from '../platform/db/helpers.js';
import { branch, warehouse } from '../platform/db/schema.js';
import { PermissionService } from '../platform/security/permission.service.js';

export interface BranchInput {
  code: string;
  name: string;
  address?: Record<string, unknown>;
  phone?: string | null;
  settings?: Record<string, unknown>;
}

export interface WarehouseInput {
  branchId: string;
  code: string;
  name: string;
  kind?: 'storage' | 'store' | 'transit' | 'production' | 'quarantine' | 'virtual';
  isActive?: boolean;
}

/** Branches and warehouses of the active company, filtered by the user's branch/warehouse scope. */
@Injectable()
export class BranchesService {
  constructor(private readonly db: DbService, private readonly permissions: PermissionService) {}

  async listBranches() {
    const scope = await this.permissions.scope('core.branch.read');
    const conds: SQL[] = [eq(branch.companyId, this.db.companyId), isNull(branch.deletedAt)];
    if (!scope.all) conds.push(inArray(branch.id, scope.branchIds.length ? scope.branchIds : ['00000000-0000-0000-0000-000000000000']));
    return this.db.q.select().from(branch).where(and(...conds)).orderBy(asc(branch.code));
  }

  async getBranch(id: string) {
    const [row] = await this.db.q.select().from(branch).where(and(eq(branch.id, id), isNull(branch.deletedAt)));
    if (!row) throw notFound('Sucursal', id);
    await this.permissions.assertCan('core.branch.read', { branchId: id });
    return row;
  }

  async createBranch(input: BranchInput) {
    const id = newId();
    const userId = this.db.ctx.userId;
    await this.db.q.insert(branch).values({
      id, companyId: this.db.companyId, code: input.code, name: input.name, address: input.address ?? {},
      phone: input.phone ?? null, settings: input.settings ?? {}, createdBy: userId, updatedBy: userId,
    });
    return this.getBranch(id);
  }

  async updateBranch(id: string, input: Partial<BranchInput> & { version?: number }) {
    await this.permissions.assertCan('core.branch.write', { branchId: id });
    const { version, ...values } = input;
    await updateVersioned(this.db, branch, id, version, values, 'Sucursal', isNull(branch.deletedAt));
    return this.getBranch(id);
  }

  async deleteBranch(id: string) {
    const b = await this.getBranch(id);
    if (b.isMain) throw new DomainError('MAIN_BRANCH', 'La matriz no se puede eliminar', 'business_rule');
    const active = await this.db.q.select({ id: warehouse.id }).from(warehouse)
      .where(and(eq(warehouse.branchId, id), isNull(warehouse.deletedAt))).limit(1);
    if (active.length) throw new DomainError('BRANCH_HAS_WAREHOUSES', 'Elimine o mueva primero las bodegas de la sucursal', 'business_rule');
    await this.db.q.update(branch).set({ deletedAt: new Date().toISOString(), deletedBy: this.db.ctx.userId }).where(eq(branch.id, id));
  }

  async listWarehouses(branchId?: string) {
    const scope = await this.permissions.scope('core.warehouse.read');
    const conds: SQL[] = [eq(warehouse.companyId, this.db.companyId), isNull(warehouse.deletedAt)];
    if (branchId) conds.push(eq(warehouse.branchId, branchId));
    if (!scope.all) {
      const none = ['00000000-0000-0000-0000-000000000000'];
      conds.push(or(
        inArray(warehouse.branchId, scope.branchIds.length ? scope.branchIds : none),
        inArray(warehouse.id, scope.warehouseIds.length ? scope.warehouseIds : none),
      )!);
    }
    return this.db.q.select().from(warehouse).where(and(...conds)).orderBy(asc(warehouse.code));
  }

  async getWarehouse(id: string) {
    const [row] = await this.db.q.select().from(warehouse).where(and(eq(warehouse.id, id), isNull(warehouse.deletedAt)));
    if (!row) throw notFound('Bodega', id);
    await this.permissions.assertCan('core.warehouse.read', { branchId: row.branchId, warehouseId: row.id });
    return row;
  }

  async createWarehouse(input: WarehouseInput) {
    await this.getBranch(input.branchId);
    await this.permissions.assertCan('core.warehouse.write', { branchId: input.branchId });
    const id = newId();
    const userId = this.db.ctx.userId;
    await this.db.q.insert(warehouse).values({
      id, companyId: this.db.companyId, branchId: input.branchId, code: input.code, name: input.name,
      kind: input.kind ?? 'storage', isActive: input.isActive ?? true, createdBy: userId, updatedBy: userId,
    });
    return this.getWarehouse(id);
  }

  async updateWarehouse(id: string, input: Partial<WarehouseInput> & { version?: number }) {
    const current = await this.getWarehouse(id);
    await this.permissions.assertCan('core.warehouse.write', { branchId: current.branchId, warehouseId: id });
    if (input.branchId && input.branchId !== current.branchId) {
      await this.getBranch(input.branchId);
      await this.permissions.assertCan('core.warehouse.write', { branchId: input.branchId });
    }
    const { version, ...values } = input;
    await updateVersioned(this.db, warehouse, id, version, values, 'Bodega', isNull(warehouse.deletedAt));
    return this.getWarehouse(id);
  }

  async deleteWarehouse(id: string) {
    const current = await this.getWarehouse(id);
    await this.permissions.assertCan('core.warehouse.write', { branchId: current.branchId, warehouseId: id });
    // Inventory will veto this (via a port) once stock exists; in Phase 1 there is no stock yet.
    await this.db.q.update(warehouse).set({ deletedAt: new Date().toISOString(), deletedBy: this.db.ctx.userId }).where(eq(warehouse.id, id));
  }
}
