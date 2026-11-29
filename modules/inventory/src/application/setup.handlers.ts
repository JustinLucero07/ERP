import { Injectable } from '@nestjs/common';
import { type CompanyCreated, DbService, type ModuleEnabled, NotificationsService, NumberingService, RolesService } from '@erp/core';
import type { DomainEvent, EventHandler, EventPayload } from '@erp/module-sdk';
import { newId } from '@erp/kernel';
import { INVENTORY_ENTITIES, type StockBelowMinimum } from '../contracts/index.js';
import { category, uom } from '../infrastructure/schema.js';
import { InventorySettingsService } from './settings.service.js';

const UOMS = [['UND', 'Unidad', 0], ['KG', 'Kilogramo', 3], ['G', 'Gramo', 2], ['L', 'Litro', 3], ['ML', 'Mililitro', 2], ['M', 'Metro', 2], ['CJ', 'Caja', 0], ['GL', 'Galón', 3]] as const;

/** Seeds what the module needs in a company (units, category, numbering, warehouse role). Idempotent. */
@Injectable()
export class InventorySetup {
  constructor(private readonly db: DbService, private readonly numbering: NumberingService, private readonly roles: RolesService) {}

  async seed() {
    const companyId = this.db.companyId;
    await this.db.q.insert(uom).values(UOMS.map(([code, name, decimals]) => ({ id: newId(), companyId, code, name, decimals }))).onConflictDoNothing();
    await this.db.q.insert(category).values({ id: newId(), companyId, code: 'GEN', name: 'General' }).onConflictDoNothing();
    for (const [entity, code, name, pattern] of [
      [INVENTORY_ENTITIES.adjustment, 'INV-AJ', 'Ajuste de inventario', 'AJ-{seq:6}'],
      [INVENTORY_ENTITIES.transfer, 'INV-TR', 'Transferencia entre bodegas', 'TR-{seq:6}'],
      [INVENTORY_ENTITIES.count, 'INV-TF', 'Toma física', 'TF-{seq:6}'],
    ] as const) {
      if (await this.numbering.typeForEntity(entity)) continue;
      const t = await this.numbering.createType({ entity, code, name });
      await this.numbering.createSeries(t.id, { code: 'GEN', pattern, isDefault: true, gapless: true });
    }
    const existing = await this.roles.list();
    if (!existing.some((r) => r.code === 'warehouse_keeper')) {
      await this.roles.create({
        code: 'warehouse_keeper', name: 'Bodeguero', description: 'Movimientos de inventario de su bodega',
        permissions: ['inventory.product.read', 'inventory.stock.read', 'inventory.adjustment.read', 'inventory.adjustment.write',
          'inventory.transfer.read', 'inventory.transfer.write', 'inventory.transfer.post', 'inventory.count.read', 'inventory.count.write', 'core.warehouse.read', 'core.branch.read'],
      }).catch(() => undefined); // the actor may not be allowed to delegate these; an admin can create it later
    }
  }
}

@Injectable()
export class InventoryCompanyCreated implements EventHandler<EventPayload<typeof CompanyCreated>> {
  constructor(private readonly setup: InventorySetup) {}
  async handle(e: DomainEvent<EventPayload<typeof CompanyCreated>>) {
    if (e.payload.enabledModules.includes('inventory')) await this.setup.seed();
  }
}

@Injectable()
export class InventoryModuleEnabled implements EventHandler<EventPayload<typeof ModuleEnabled>> {
  constructor(private readonly setup: InventorySetup) {}
  async handle(e: DomainEvent<EventPayload<typeof ModuleEnabled>>) {
    if (e.payload.moduleCode === 'inventory') await this.setup.seed();
  }
}

/** Async: notifies the configured roles when a product falls below its minimum stock. */
@Injectable()
export class NotifyBelowMinimum implements EventHandler<EventPayload<typeof StockBelowMinimum>> {
  constructor(private readonly notifications: NotificationsService, private readonly settings: InventorySettingsService) {}
  async handle(e: DomainEvent<EventPayload<typeof StockBelowMinimum>>) {
    const s = await this.settings.get();
    await this.notifications.notify({ roles: s.alertRoles }, {
      kind: 'stock_below_minimum', title: `Stock bajo: ${e.payload.productName}`,
      body: `Quedan ${Number(e.payload.qty)} (mínimo ${Number(e.payload.minQty)})`, link: `/inventory/stock?productId=${e.payload.productId}`,
    });
  }
}
