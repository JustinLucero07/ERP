import { Module } from '@nestjs/common';
import { AuditController, AuditService } from './audit/audit.controller.js';
import { AuthController } from './auth/auth.controller.js';
import { AuthService } from './auth/auth.service.js';
import { ExperienceController } from './experience/experience.controller.js';
import { ExperienceService } from './experience/experience.service.js';
import { BrandStep, FirstCustomerStep, PartySearch, TeamStep } from './experience/core-steps.js';
import { DigestService, DigestTask } from './experience/digest.service.js';
import { InsightsService } from './experience/insights.service.js';
import { FinanceController } from './finance/finance.controller.js';
import { FinanceService } from './finance/finance.service.js';
import { HealthController } from './health/health.controller.js';
import { ApiKeysService } from './integrations/api-keys.service.js';
import { EventsAdminService } from './integrations/events-admin.service.js';
import { IntegrationsController } from './integrations/integrations.controller.js';
import { WebhookFanoutHandler, WebhooksService } from './integrations/webhooks.service.js';
import { AttachmentsService } from './metadata/attachments.service.js';
import { CustomFieldsService } from './metadata/custom-fields.service.js';
import { EntityHooks } from './metadata/entity-hooks.service.js';
import { EntityRegistry } from './metadata/entity-registry.js';
import { MetadataController } from './metadata/metadata.controller.js';
import { NotificationsService } from './metadata/notifications.service.js';
import { NumberingService } from './metadata/numbering.service.js';
import { RulesService } from './metadata/rules.service.js';
import { createStorage, OBJECT_STORAGE } from './metadata/storage.js';
import { TemplatesService } from './metadata/templates.service.js';
import { WorkflowService } from './metadata/workflow.service.js';
import { MetaController } from './meta/meta.controller.js';
import { MailService } from './metadata/mail.service.js';
import { PdfService } from './metadata/pdf.service.js';
import { SpreadsheetService } from './metadata/spreadsheet.service.js';
import { BranchesService } from './organization/branches.service.js';
import { CompaniesService } from './organization/companies.service.js';
import { CompanyModulesService } from './organization/company-modules.service.js';
import { OrganizationController } from './organization/organization.controller.js';
import { ParametersController } from './parameters/parameters.controller.js';
import { ParametersService } from './parameters/parameters.service.js';
import { GenericTaxIdValidator } from './parties/generic-tax-id.validator.js';
import { PartiesController } from './parties/parties.controller.js';
import { PartiesService } from './parties/parties.service.js';
import { APP_CONFIG, type AppConfig } from './platform/config.js';
import { API_KEY_VERIFIER } from './platform/http/auth.guard.js';
import { RolesService } from './security/roles.service.js';
import { CoreSampleData, CustomersImporter, SuppliersImporter } from './onboarding/core-import.js';
import { DashboardService } from './onboarding/dashboard.service.js';
import { ImportService } from './onboarding/import.service.js';
import { OnboardingController } from './onboarding/onboarding.controller.js';
import { SetupWizardService } from './onboarding/setup.service.js';
import { SecurityController } from './security/security.controller.js';
import { UsersService } from './security/users.service.js';

const services = [
  AuthService, CompaniesService, CompanyModulesService, BranchesService, UsersService, RolesService, PartiesService,
  FinanceService, ParametersService, AuditService, GenericTaxIdValidator,
  // metadata engine
  EntityRegistry, CustomFieldsService, NotificationsService, RulesService, NumberingService, WorkflowService, EntityHooks,
  TemplatesService, AttachmentsService, MailService, PdfService, SpreadsheetService,
  // onboarding (Phase 7)
  DashboardService, ImportService, SetupWizardService, CustomersImporter, SuppliersImporter, CoreSampleData,
  // integrations
  WebhooksService, WebhookFanoutHandler, ApiKeysService, EventsAdminService,
  // experience (Phase 10a)
  ExperienceService, TeamStep, BrandStep, FirstCustomerStep, PartySearch,
  // business intelligence (Phase 10b)
  InsightsService, DigestService, DigestTask,
];

@Module({
  controllers: [
    HealthController, AuthController, OrganizationController, SecurityController, PartiesController, FinanceController,
    ParametersController, AuditController, MetaController, MetadataController, IntegrationsController, OnboardingController,
    ExperienceController,
  ],
  providers: [
    ...services,
    { provide: OBJECT_STORAGE, useFactory: (config: AppConfig) => createStorage(config), inject: [APP_CONFIG] },
    { provide: API_KEY_VERIFIER, useExisting: ApiKeysService },
  ],
  exports: [...services, OBJECT_STORAGE, API_KEY_VERIFIER],
})
export class CoreModule {}
