import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { ID_TYPES } from '../contracts/ports.js';
import { Input, RequirePermission, TenantLevel, ValidBody, ValidQuery } from '../platform/http/decorators.js';
import { AuthService } from '../auth/auth.service.js';
import { DbService } from '../platform/db/db.service.js';
import { BranchesService } from './branches.service.js';
import { CompaniesService } from './companies.service.js';
import { CompanyModulesService } from './company-modules.service.js';
import { CoreCompanySettingsSchema } from './company-settings.js';

const code = z.string().trim().min(1).max(20).regex(/^[A-Za-z0-9._-]+$/, 'Solo letras, números, punto, guion');

const CreateCompanyBody = z.object({
  legalName: z.string().trim().min(2).max(300),
  tradeName: z.string().trim().max(300).optional(),
  taxId: z.string().trim().min(3).max(30),
  taxIdType: z.enum(ID_TYPES as [string, ...string[]]).optional(),
  countryCode: z.string().length(2),
  localizationCode: z.string().nullable().optional(),
  baseCurrency: z.string().length(3),
  timezone: z.string().optional(),
  locale: z.string().optional(),
  planCode: z.string().optional(),
  mainBranch: z.object({ code, name: z.string().trim().min(1).max(200) }).optional(),
});
const UpdateCompanyBody = z.object({
  version: z.number().int().optional(),
  legalName: z.string().trim().min(2).max(300).optional(),
  tradeName: z.string().trim().max(300).nullable().optional(),
  timezone: z.string().optional(),
  locale: z.string().optional(),
  status: z.enum(['active', 'inactive']).optional(),
});
const BranchBody = z.object({
  code, name: z.string().trim().min(1).max(200),
  address: z.record(z.string(), z.unknown()).optional(), phone: z.string().max(50).nullable().optional(),
  settings: z.record(z.string(), z.unknown()).optional(),
});
const UpdateBranchBody = BranchBody.partial().extend({ version: z.number().int().optional() });
const WarehouseBody = z.object({
  branchId: z.uuid(), code, name: z.string().trim().min(1).max(200),
  kind: z.enum(['storage', 'store', 'transit', 'production', 'quarantine', 'virtual']).optional(),
  isActive: z.boolean().optional(),
});
const UpdateWarehouseBody = WarehouseBody.partial().extend({ version: z.number().int().optional() });
const WarehouseQuery = z.object({ branchId: z.uuid().optional() });

@ApiTags('organization')
@Controller()
export class OrganizationController {
  constructor(
    private readonly companies: CompaniesService,
    private readonly modules: CompanyModulesService,
    private readonly branches: BranchesService,
    private readonly auth: AuthService,
    private readonly db: DbService,
  ) {}

  // ---------- companies ----------
  @TenantLevel()
  @Get('companies')
  async listCompanies() {
    const ctx = this.db.ctx;
    return this.auth.accessibleCompanies({ id: ctx.userId!, tenantId: ctx.tenantId!, isTenantAdmin: ctx.isTenantAdmin });
  }

  @TenantLevel()
  @Post('companies')
  @Input({ body: CreateCompanyBody })
  createCompany(@ValidBody() body: z.infer<typeof CreateCompanyBody>) {
    return this.companies.create(body as never);
  }

  @TenantLevel()
  @Get('companies/:id')
  getCompany(@Param('id', ParseUUIDPipe) id: string) {
    return this.companies.get(id);
  }

  @TenantLevel()
  @Patch('companies/:id')
  @Input({ body: UpdateCompanyBody })
  updateCompany(@Param('id', ParseUUIDPipe) id: string, @ValidBody() body: z.infer<typeof UpdateCompanyBody>) {
    return this.companies.update(id, body);
  }

  @TenantLevel()
  @Get('companies/:id/settings')
  async getSettings(@Param('id', ParseUUIDPipe) id: string) {
    return (await this.companies.get(id)).settings;
  }

  @TenantLevel()
  @Put('companies/:id/settings')
  @Input({ body: CoreCompanySettingsSchema.partial() })
  async putSettings(@Param('id', ParseUUIDPipe) id: string, @ValidBody() body: Record<string, unknown>) {
    const current = (await this.companies.get(id)).settings;
    return this.companies.updateSettings(id, { ...current, ...body });
  }

  // ---------- modules & plans ----------
  @TenantLevel()
  @Get('modules')
  catalog() {
    return this.modules.catalog();
  }

  @TenantLevel()
  @Get('plans')
  plans() {
    return this.modules.plans();
  }

  @TenantLevel()
  @Get('companies/:id/modules')
  listModules(@Param('id', ParseUUIDPipe) id: string) {
    return this.modules.list(id);
  }

  @TenantLevel()
  @Post('companies/:id/modules/:code/enable')
  @HttpCode(200)
  enable(@Param('id', ParseUUIDPipe) id: string, @Param('code') code: string) {
    return this.modules.enable(id, code);
  }

  @TenantLevel()
  @Post('companies/:id/modules/:code/disable')
  @HttpCode(200)
  disable(@Param('id', ParseUUIDPipe) id: string, @Param('code') code: string) {
    return this.modules.disable(id, code);
  }

  @TenantLevel()
  @Put('companies/:id/modules/:code/settings')
  moduleSettings(@Param('id', ParseUUIDPipe) id: string, @Param('code') code: string, @Body() body: unknown) {
    return this.modules.updateSettings(id, code, body);
  }

  // ---------- branches ----------
  @RequirePermission('core.branch.read')
  @Get('branches')
  listBranches() {
    return this.branches.listBranches();
  }

  @RequirePermission('core.branch.read')
  @Get('branches/:id')
  getBranch(@Param('id', ParseUUIDPipe) id: string) {
    return this.branches.getBranch(id);
  }

  @RequirePermission('core.branch.write')
  @Post('branches')
  @Input({ body: BranchBody })
  createBranch(@ValidBody() body: z.infer<typeof BranchBody>) {
    return this.branches.createBranch(body);
  }

  @RequirePermission('core.branch.write')
  @Patch('branches/:id')
  @Input({ body: UpdateBranchBody })
  updateBranch(@Param('id', ParseUUIDPipe) id: string, @ValidBody() body: z.infer<typeof UpdateBranchBody>) {
    return this.branches.updateBranch(id, body);
  }

  @RequirePermission('core.branch.write')
  @Delete('branches/:id')
  @HttpCode(204)
  async deleteBranch(@Param('id', ParseUUIDPipe) id: string) {
    await this.branches.deleteBranch(id);
  }

  // ---------- warehouses ----------
  @RequirePermission('core.warehouse.read')
  @Get('warehouses')
  @Input({ query: WarehouseQuery })
  listWarehouses(@ValidQuery() q: z.infer<typeof WarehouseQuery>) {
    return this.branches.listWarehouses(q.branchId);
  }

  @RequirePermission('core.warehouse.read')
  @Get('warehouses/:id')
  getWarehouse(@Param('id', ParseUUIDPipe) id: string) {
    return this.branches.getWarehouse(id);
  }

  @RequirePermission('core.warehouse.write')
  @Post('warehouses')
  @Input({ body: WarehouseBody })
  createWarehouse(@ValidBody() body: z.infer<typeof WarehouseBody>) {
    return this.branches.createWarehouse(body);
  }

  @RequirePermission('core.warehouse.write')
  @Patch('warehouses/:id')
  @Input({ body: UpdateWarehouseBody })
  updateWarehouse(@Param('id', ParseUUIDPipe) id: string, @ValidBody() body: z.infer<typeof UpdateWarehouseBody>) {
    return this.branches.updateWarehouse(id, body);
  }

  @RequirePermission('core.warehouse.write')
  @Delete('warehouses/:id')
  @HttpCode(204)
  async deleteWarehouse(@Param('id', ParseUUIDPipe) id: string) {
    await this.branches.deleteWarehouse(id);
  }
}
