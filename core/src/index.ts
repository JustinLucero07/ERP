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
export { FinanceService } from './finance/finance.service.js';
export { PartiesService } from './parties/parties.service.js';
export { CompaniesService } from './organization/companies.service.js';
export { BranchesService } from './organization/branches.service.js';
export { UsersService } from './security/users.service.js';
export { RolesService } from './security/roles.service.js';
export { hashPassword } from './auth/password.js';
