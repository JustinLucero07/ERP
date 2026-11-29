import { Module } from '@nestjs/common';
import { AuditController, AuditService } from './audit/audit.controller.js';
import { AuthController } from './auth/auth.controller.js';
import { AuthService } from './auth/auth.service.js';
import { FinanceController } from './finance/finance.controller.js';
import { FinanceService } from './finance/finance.service.js';
import { HealthController } from './health/health.controller.js';
import { MetaController } from './meta/meta.controller.js';
import { BranchesService } from './organization/branches.service.js';
import { CompaniesService } from './organization/companies.service.js';
import { CompanyModulesService } from './organization/company-modules.service.js';
import { OrganizationController } from './organization/organization.controller.js';
import { ParametersController } from './parameters/parameters.controller.js';
import { ParametersService } from './parameters/parameters.service.js';
import { GenericTaxIdValidator } from './parties/generic-tax-id.validator.js';
import { PartiesController } from './parties/parties.controller.js';
import { PartiesService } from './parties/parties.service.js';
import { RolesService } from './security/roles.service.js';
import { SecurityController } from './security/security.controller.js';
import { UsersService } from './security/users.service.js';

const services = [
  AuthService, CompaniesService, CompanyModulesService, BranchesService, UsersService, RolesService, PartiesService,
  FinanceService, ParametersService, AuditService, GenericTaxIdValidator,
];

@Module({
  controllers: [
    HealthController, AuthController, OrganizationController, SecurityController, PartiesController, FinanceController,
    ParametersController, AuditController, MetaController,
  ],
  providers: services,
  exports: services,
})
export class CoreModule {}
