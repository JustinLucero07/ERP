import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, StreamableFile } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { DomainError } from '@erp/kernel';
import { Input, TenantLevel, ValidBody } from '../platform/http/decorators.js';
import { DashboardService } from './dashboard.service.js';
import { ImportService } from './import.service.js';
import { SetupWizardService } from './setup.service.js';

interface RawReq { body?: unknown }
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const file = (f: { filename: string; body: Buffer }) => new StreamableFile(f.body, { type: XLSX, disposition: `attachment; filename="${f.filename}"`, length: f.body.length });
const WizardBody = z.object({
  legalName: z.string().trim().min(3).max(200), tradeName: z.string().trim().max(200).nullable().optional(), taxId: z.string().trim().min(5).max(20),
  countryCode: z.string().length(2), localizationCode: z.string().max(10).nullable().optional(), baseCurrency: z.string().length(3), branchName: z.string().max(100).nullable().optional(),
  profile: z.string().min(1).max(40), modules: z.array(z.string().max(40)).max(50).optional(), sampleData: z.boolean(),
});

/** Dashboard, Excel imports and the setup wizard (Phase 7). */
@ApiTags('onboarding')
@Controller()
export class OnboardingController {
  constructor(private readonly dashboard: DashboardService, private readonly imports: ImportService, private readonly wizard: SetupWizardService) {}

  // dashboard: every authenticated user, each widget checks its own permission
  @Get('dashboard') widgets() { return this.dashboard.all(); }
  @Get('dashboard/widgets/:code') widget(@Param('code') code: string) { return this.dashboard.one(code); }

  // imports: each importer checks its own permission
  @Get('imports') importers() { return this.imports.list(); }
  @Get('imports/jobs') jobs() { return this.imports.jobs(); }
  @Get('imports/jobs/:id/errors') async jobErrors(@Param('id', ParseUUIDPipe) id: string) { return file(await this.imports.errorsFile(id)); }
  @Get('imports/:code/template') async template(@Param('code') code: string) { return file(await this.imports.template(code)); }

  /** Body: the .xlsx bytes (Content-Type: application/octet-stream). Query: the importer's parameters and `filename`. */
  @Post('imports/:code/preview') @HttpCode(200)
  preview(@Param('code') code: string, @Query() q: Record<string, string>, @Req() req: RawReq) { return this.imports.process(code, this.bytes(req), this.params(q), 'preview'); }
  @Post('imports/:code/run') @HttpCode(200)
  run(@Param('code') code: string, @Query() q: Record<string, string>, @Req() req: RawReq) { return this.imports.process(code, this.bytes(req), this.params(q), 'run', q.filename ?? null); }

  // setup wizard (tenant administrators, no active company needed)
  @TenantLevel() @Get('setup/profiles') profiles() { return this.wizard.profiles(); }
  @TenantLevel() @Post('setup/company') @Input({ body: WizardBody }) create(@ValidBody() b: z.infer<typeof WizardBody>) { return this.wizard.create(b); }

  private bytes(req: RawReq): Buffer {
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw new DomainError('UPLOAD_FORMAT', 'Envíe el archivo .xlsx con Content-Type: application/octet-stream', 'validation');
    return req.body;
  }
  private params(q: Record<string, string>) {
    const { filename: _f, ...rest } = q;
    return Object.fromEntries(Object.entries(rest).filter(([, v]) => typeof v === 'string' && v.length <= 200));
  }
}
