import { fileURLToPath } from 'node:url';
import { defineModule } from '@erp/module-sdk';
import { TaxIdValidatorPort } from './contracts/ports.js';
import { CoreModule } from './core.module.js';
import { CoreCompanySettingsSchema } from './organization/company-settings.js';
import { GenericTaxIdValidator } from './parties/generic-tax-id.validator.js';
import { BrandStep, FirstCustomerStep, PartySearch, TeamStep } from './experience/core-steps.js';
import { DigestTask } from './experience/digest.service.js';
import { WebhookFanoutHandler } from './integrations/webhooks.service.js';
import { CoreSampleData, CustomersImporter, PARTY_COLUMNS, SuppliersImporter } from './onboarding/core-import.js';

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
    publishes: [
      'core.company.created', 'core.module.enabled', 'core.module.disabled', 'core.party.created', 'core.party.updated',
      'core.workflow.transitioned', 'core.approval.requested', 'core.approval.resolved',
    ],
    // every committed event of every module can be delivered to external systems
    subscribes: [{ event: '*', handler: WebhookFanoutHandler, mode: 'async' }],
  },
  provides: [{ port: TaxIdValidatorPort, implementation: GenericTaxIdValidator }],
  partyRoles: ['customer', 'supplier', 'employee', 'other'],
  importers: [
    { code: 'core.customers', label: 'Clientes', description: 'Crea clientes; si la identificación ya existe, le agrega el rol de cliente.', permission: 'core.party.write',
      columns: PARTY_COLUMNS, handler: CustomersImporter, order: 10 },
    { code: 'core.suppliers', label: 'Proveedores', description: 'Crea proveedores; si la identificación ya existe, le agrega el rol de proveedor.', permission: 'core.party.write',
      columns: PARTY_COLUMNS, handler: SuppliersImporter, order: 11 },
  ],
  businessProfiles: [
    { code: 'services', label: 'Servicios profesionales', description: 'Consultoría, estudios, agencias: facturación, cartera, contabilidad y bancos.', icon: 'briefcase',
      modules: ['sales', 'accounting', 'banking', 'reporting'], sample: CoreSampleData, order: 10 },
    { code: 'commerce', label: 'Comercio', description: 'Compra y venta de mercadería con inventario, cartera y contabilidad.', icon: 'store',
      modules: ['inventory', 'purchasing', 'sales', 'accounting', 'banking', 'reporting'], sample: CoreSampleData, order: 20 },
  ],
  checklist: [
    { code: 'core.brand', label: 'Ponga los colores de su marca', description: 'El color de la empresa en el sistema.', link: '/settings/company', permission: 'core.company.write', order: 10, check: BrandStep },
    { code: 'core.customer', label: 'Registre su primer cliente', description: 'O impórtelos desde Excel.', link: '/parties?id=new', permission: 'core.party.write', order: 30, check: FirstCustomerStep },
    { code: 'core.team', label: 'Invite a su equipo', description: 'Cree usuarios con el rol que corresponde a cada persona.', link: '/settings/users', permission: 'core.user.write', order: 80, check: TeamStep },
  ],
  search: [{ code: 'core.parties', label: 'Terceros', permission: 'core.party.read', provider: PartySearch }],
  scheduled: [{ code: 'core.digest', everySeconds: 600, handler: DigestTask }],
  permissions: [
    'core.company.read', 'core.company.write', 'core.module.manage',
    'core.branch.read', 'core.branch.write', 'core.warehouse.read', 'core.warehouse.write',
    'core.user.read', 'core.user.write', 'core.role.read', 'core.role.write',
    'core.party.read', 'core.party.write', 'core.party.delete',
    'core.currency.read', 'core.exchange_rate.write', 'core.tax.read', 'core.tax.write',
    'core.parameter.read', 'core.parameter.write', 'core.audit.read',
    'core.custom_field.manage', 'core.document_type.read', 'core.document_type.manage', 'core.workflow.manage',
    'core.rule.manage', 'core.template.read', 'core.template.manage', 'core.integration.manage', 'core.system.manage',
  ],
  menus: [
    { id: 'approvals', label: 'menu.approvals', icon: 'approvals', route: '/approvals' },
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
        { id: 'settings.system', label: 'menu.system', route: '/settings/system', permission: 'core.system.manage' },
        // each importer checks its own permission; the page lists only the allowed ones
        { id: 'settings.import', label: 'menu.dataImport', route: '/settings/import' },
        { id: 'settings.wizard', label: 'menu.setupWizard', route: '/setup', permission: 'core.company.write' },
      ],
    },
    {
      id: 'customize', label: 'menu.customize', children: [
        { id: 'customize.fields', label: 'menu.customFields', route: '/customize/fields', permission: 'core.custom_field.manage' },
        { id: 'customize.documents', label: 'menu.documentTypes', route: '/customize/documents', permission: 'core.document_type.read' },
        { id: 'customize.workflows', label: 'menu.workflows', route: '/customize/workflows', permission: 'core.workflow.manage' },
        { id: 'customize.rules', label: 'menu.rules', route: '/customize/rules', permission: 'core.rule.manage' },
        { id: 'customize.templates', label: 'menu.templates', route: '/customize/templates', permission: 'core.template.read' },
        { id: 'customize.integrations', label: 'menu.integrations', route: '/customize/integrations', permission: 'core.integration.manage' },
      ],
    },
  ],
});
