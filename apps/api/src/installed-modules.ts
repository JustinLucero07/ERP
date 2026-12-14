import { accountingManifest } from '@erp/accounting';
import { assistantManifest } from '@erp/assistant';
import { bankingManifest } from '@erp/banking';
import { coreManifest } from '@erp/core';
import { distributionManifest } from '@erp/distribution';
import { fieldServicesManifest } from '@erp/field-services';
import { inventoryManifest } from '@erp/inventory';
import { ecuadorManifest } from '@erp/localization-ec';
import { manufacturingManifest } from '@erp/manufacturing';
import { opticsManifest } from '@erp/optics';
import { payrollManifest } from '@erp/payroll';
import { purchasingManifest } from '@erp/purchasing';
import { realEstateManifest } from '@erp/real-estate';
import { reportingManifest } from '@erp/reporting';
import { salesManifest } from '@erp/sales';
import type { ModuleManifest } from '@erp/module-sdk';

/**
 * Packages installed in this deployment. Adding a module or vertical = add its package and list it here.
 * Order does not matter: the registry sorts by dependencies.
 */
export const installedModules: ModuleManifest[] = [coreManifest, ecuadorManifest, inventoryManifest, purchasingManifest, salesManifest, accountingManifest, bankingManifest, payrollManifest,
  manufacturingManifest, fieldServicesManifest, opticsManifest, realEstateManifest, distributionManifest, reportingManifest, assistantManifest];
