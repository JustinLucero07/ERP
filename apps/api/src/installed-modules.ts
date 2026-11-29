import { coreManifest } from '@erp/core';
import { ecuadorManifest } from '@erp/localization-ec';
import type { ModuleManifest } from '@erp/module-sdk';

/**
 * Packages installed in this deployment. Adding a module or vertical = add its package and list it here.
 * Order does not matter: the registry sorts by dependencies.
 */
export const installedModules: ModuleManifest[] = [coreManifest, ecuadorManifest];
