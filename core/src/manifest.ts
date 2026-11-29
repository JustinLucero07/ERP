import { fileURLToPath } from 'node:url';
import { defineModule } from '@erp/module-sdk';
import { TaxIdValidatorPort } from './contracts/ports.js';
import { CoreModule } from './core.module.js';
import { CoreCompanySettingsSchema } from './organization/company-settings.js';
import { GenericTaxIdValidator } from './parties/generic-tax-id.validator.js';

export const coreManifest = defineModule({
  code: 'core',
  kind: 'core',
  version: '0.1.0',
  label: 'Núcleo',
  alwaysEnabled: true,
  migrationsDir: fileURLToPath(new URL('../migrations', import.meta.url)),
  nestModule: CoreModule,
  settings: CoreCompanySettingsSchema,
  entities: [
    { code: 'core.company', label: 'entity.company', audit: true },
    { code: 'core.branch', label: 'entity.branch', audit: true },
    { code: 'core.warehouse', label: 'entity.warehouse', audit: true },
    { code: 'core.party', label: 'entity.party', audit: true, customFields: true, workflow: true },
    { code: 'core.user_account', label: 'entity.user', audit: true },
    { code: 'core.role', label: 'entity.role', audit: true },
    { code: 'core.tax', label: 'entity.tax', audit: true },
  ],
  events: {
    publishes: ['core.company.created', 'core.module.enabled', 'core.module.disabled', 'core.party.created', 'core.party.updated'],
  },
  provides: [{ port: TaxIdValidatorPort, implementation: GenericTaxIdValidator }],
  partyRoles: ['customer', 'supplier', 'employee', 'other'],
  permissions: [
    'core.company.read', 'core.company.write', 'core.module.manage',
    'core.branch.read', 'core.branch.write', 'core.warehouse.read', 'core.warehouse.write',
    'core.user.read', 'core.user.write', 'core.role.read', 'core.role.write',
    'core.party.read', 'core.party.write', 'core.party.delete',
    'core.currency.read', 'core.exchange_rate.write', 'core.tax.read', 'core.tax.write',
    'core.parameter.read', 'core.parameter.write', 'core.audit.read',
  ],
  menus: [
    { id: 'parties', label: 'menu.parties', icon: 'users', route: '/parties', permission: 'core.party.read' },
    {
      id: 'settings', label: 'menu.settings', icon: 'settings', children: [
        { id: 'settings.company', label: 'menu.company', route: '/settings/company', permission: 'core.company.read' },
        { id: 'settings.branches', label: 'menu.branches', route: '/settings/branches', permission: 'core.branch.read' },
        { id: 'settings.warehouses', label: 'menu.warehouses', route: '/settings/warehouses', permission: 'core.warehouse.read' },
        { id: 'settings.modules', label: 'menu.modules', route: '/settings/modules', permission: 'core.module.manage' },
        { id: 'settings.users', label: 'menu.users', route: '/settings/users', permission: 'core.user.read' },
        { id: 'settings.roles', label: 'menu.roles', route: '/settings/roles', permission: 'core.role.read' },
        { id: 'settings.currencies', label: 'menu.currencies', route: '/settings/currencies', permission: 'core.currency.read' },
        { id: 'settings.taxes', label: 'menu.taxes', route: '/settings/taxes', permission: 'core.tax.read' },
        { id: 'settings.parameters', label: 'menu.parameters', route: '/settings/parameters', permission: 'core.parameter.read' },
        { id: 'settings.audit', label: 'menu.audit', route: '/settings/audit', permission: 'core.audit.read' },
      ],
    },
  ],
});
