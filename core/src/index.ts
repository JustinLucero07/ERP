// Public API of @erp/core. Other packages import ONLY from here.
export * from './contracts/index.js';
export { coreManifest } from './manifest.js';
export { CoreModule } from './core.module.js';

// platform
export { PlatformModule, type PlatformOptions } from './platform/platform.module.js';
export { loadConfig, ConfigSchema, APP_CONFIG, type AppConfig } from './platform/config.js';
export { type RequestContext, systemContext, anonymousContext } from './platform/context.js';
export { Database, type Tx } from './platform/db/database.js';
export { DbService } from './platform/db/db.service.js';
export { updateVersioned, toPage, type Page } from './platform/db/helpers.js';
export { mapPgError } from './platform/db/pg-errors.js';
export { migrate } from './platform/db/migrator.js';
export * as coreTables from './platform/db/schema.js';
export { EventBus } from './platform/events/event-bus.js';
export { OutboxRelay, EventConsumer, EVENTS_QUEUE, type EventJobData } from './platform/events/outbox-worker.js';
export { ModuleRegistry } from './platform/modules/module-registry.js';
export { ModuleActivationService } from './platform/modules/module-activation.service.js';
export { PortRegistryService } from './platform/modules/port-registry.service.js';
export { PermissionService } from './platform/security/permission.service.js';
export * from './platform/security/permission-matcher.js';
export { TokenService } from './platform/security/tokens.js';
export * from './platform/http/decorators.js';

// services other modules may use
export { ParametersService } from './parameters/parameters.service.js';
export { CompanyModulesService } from './organization/company-modules.service.js';
export { FinanceService } from './finance/finance.service.js';
export { PartiesService } from './parties/parties.service.js';
export { CompaniesService } from './organization/companies.service.js';
export { BranchesService } from './organization/branches.service.js';
export { UsersService } from './security/users.service.js';
export { RolesService } from './security/roles.service.js';
export { hashPassword } from './auth/password.js';

// metadata engine (Phase 1b): what modules use to get custom fields, rules, workflows, numbering, printing, files
export { EntityRegistry, type EntityDefinition, type BaseField } from './metadata/entity-registry.js';
export { EntityHooks } from './metadata/entity-hooks.service.js';
export { CustomFieldsService } from './metadata/custom-fields.service.js';
export { NumberingService, type IssuedNumber } from './metadata/numbering.service.js';
export { WorkflowService } from './metadata/workflow.service.js';
export { RulesService } from './metadata/rules.service.js';
export { TemplatesService } from './metadata/templates.service.js';
export { NotificationsService } from './metadata/notifications.service.js';
export { AttachmentsService } from './metadata/attachments.service.js';
export { CoreSampleData } from './onboarding/core-import.js';
export { ImportService } from './onboarding/import.service.js';
export { DashboardService, companyToday } from './onboarding/dashboard.service.js';
export { OBJECT_STORAGE, type ObjectStorage, createStorage } from './metadata/storage.js';
export { evaluate as evaluateLogic, matches as matchesLogic, validateLogic } from './metadata/jsonlogic.js';
export { WebhookSender, signPayload } from './integrations/webhooks.service.js';

// commercial documents (Phase 2+)
export { calculateLine, summarizeLines, type LineInput, type LineResult, type LineTaxInput, type DocumentTotals } from './documents/line-math.js';
export { MailService, type MailMessage } from './metadata/mail.service.js';
export { PdfService } from './metadata/pdf.service.js';
export { SpreadsheetService, type SheetSpec, type SheetColumn } from './metadata/spreadsheet.service.js';
export { SecretBox } from './platform/secrets.js';
export { likeText, moneyText } from './experience/core-steps.js';
export { DigestService, digestHtml } from './experience/digest.service.js';
export { InsightsService, type Insight } from './experience/insights.service.js';
export { ExperienceService } from './experience/experience.service.js';
