import { Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { coreTables, DbService } from '@erp/core';

export const InventorySettingsSchema = z.object({
  costingMethod: z.enum(['average', 'fifo']).default('average'),
  allowNegativeStock: z.boolean().default(false),
  /** role codes notified when a product falls below its minimum */
  alertRoles: z.array(z.string()).default(['admin', 'warehouse_keeper']),
  expiryAlertDays: z.number().int().min(1).max(365).default(30),
});
export type InventorySettings = z.infer<typeof InventorySettingsSchema>;

@Injectable()
export class InventorySettingsService {
  constructor(private readonly db: DbService) {}

  get(): Promise<InventorySettings> {
    return this.db.memo(`inv-settings:${this.db.companyId}`, async () => {
      const [row] = await this.db.q.select({ settings: coreTables.companyModule.settings }).from(coreTables.companyModule)
        .where(and(eq(coreTables.companyModule.companyId, this.db.companyId), eq(coreTables.companyModule.moduleCode, 'inventory')));
      return InventorySettingsSchema.parse(row?.settings ?? {});
    });
  }
}
