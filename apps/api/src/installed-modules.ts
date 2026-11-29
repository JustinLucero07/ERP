import { accountingManifest } from '@erp/accounting';
import { bankingManifest } from '@erp/banking';
import { coreManifest } from '@erp/core';
import { inventoryManifest } from '@erp/inventory';
import { ecuadorManifest } from '@erp/localization-ec';
import { payrollManifest } from '@erp/payroll';
import { purchasingManifest } from '@erp/purchasing';
import { salesManifest } from '@erp/sales';
import type { ModuleManifest } from '@erp/module-sdk';

/**
 * Packages installed in this deployment. Adding a module or vertical = add its package and list it here.
 * Order does not matter: the registry sorts by dependencies.
 */
export const installedModules: ModuleManifest[] = [coreManifest, ecuadorManifest, inventoryManifest, purchasingManifest, salesManifest, accountingManifest, bankingManifest, payrollManifest];
