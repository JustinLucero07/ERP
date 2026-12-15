import { Controller, Delete, Get, HttpCode, Param, Post, Put, Query, StreamableFile } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { DomainError } from '@erp/kernel';
import { z } from 'zod';
import { Input, RequirePermission, TenantLevel, ValidBody } from '../platform/http/decorators.js';
import { SpreadsheetService } from '../metadata/spreadsheet.service.js';
import { DigestService } from './digest.service.js';
import { ExperienceService } from './experience.service.js';
import { InsightsService } from './insights.service.js';

const ValueBody = z.object({ value: z.unknown() });
const Cell = z.union([z.string().max(2000), z.number(), z.null()]);
const ExportBody = z.object({
  title: z.string().trim().min(1).max(120),
  columns: z.array(z.object({ header: z.string().max(80), type: z.enum(['text', 'money', 'number', 'date']).default('text') })).min(1).max(40),
  rows: z.array(z.array(Cell).max(40)).max(10_000),
});
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const DismissBody = z.object({ rule: z.string().max(80), key: z.string().max(200) });
const KEY = /^[a-z0-9_.:-]{1,80}$/;
const key = (k: string) => { if (!KEY.test(k)) throw new DomainError('VALIDATION', 'Clave de preferencia inválida', 'validation'); return k; };

/** Phase 10a: preferences, set-up checklist, global search and system status. */
@ApiTags('experience')
@Controller()
export class ExperienceController {
  constructor(private readonly svc: ExperienceService, private readonly sheets: SpreadsheetService, private readonly insights: InsightsService, private readonly digest: DigestService) {}

  @TenantLevel() @Get('me/preferences') many(@Query('keys') keys = '') { return this.svc.preferences(keys.split(',').filter(Boolean).slice(0, 20).map(key)); }
  @TenantLevel() @Get('me/preferences/:key') one(@Param('key') k: string) { return this.svc.preference(key(k)); }
  @TenantLevel() @Put('me/preferences/:key') @HttpCode(204) @Input({ body: ValueBody })
  async set(@Param('key') k: string, @ValidBody() body: z.infer<typeof ValueBody>) { await this.svc.setPreference(key(k), body.value ?? null); }
  @TenantLevel() @Delete('me/preferences/:key') @HttpCode(204) async remove(@Param('key') k: string) { await this.svc.removePreference(key(k)); }

  // each step and each search provider checks its own permission
  @Get('onboarding/checklist') checklist() { return this.svc.checklist(); }
  // smart alerts: each rule checks its own permission
  @Get('insights') insightList() { return this.insights.list(); }
  @Post('insights/dismiss') @HttpCode(204) @Input({ body: DismissBody }) async dismiss(@ValidBody() b: z.infer<typeof DismissBody>) { await this.insights.dismiss(b.rule, b.key); }
  /** Sends the daily summary now to the current user (to try it out). */
  @Post('me/digest/test') @HttpCode(200) digestTest() { return this.digest.sendToCurrentUser(); }
  @Get('search') search(@Query('q') q = '') { return this.svc.search(String(q).slice(0, 100)); }

  /**
   * Excel file of what the user sees in a list (selected rows or the filtered list). The rows come from screens the user
   * could already read, so no extra permission: the file only changes the format.
   */
  @Post('export/xlsx') @HttpCode(200) @Input({ body: ExportBody })
  async exportXlsx(@ValidBody() b: z.infer<typeof ExportBody>) {
    const columns = b.columns.map((c, i) => ({ key: `c${i}`, header: c.header, type: c.type }));
    const rows = b.rows.map((r) => Object.fromEntries(r.map((v, i) => [`c${i}`, v])));
    const body = await this.sheets.toXlsx([{ name: b.title, title: b.title, subtitle: `Exportado el ${new Date().toLocaleString('es-EC', { timeZone: 'America/Guayaquil' })}`, columns, rows }]);
    const filename = `${b.title.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w-]+/g, '-').toLowerCase()}.xlsx`;
    return new StreamableFile(body, { type: XLSX, disposition: `attachment; filename="${filename}"`, length: body.length });
  }

  @RequirePermission('core.system.manage') @Get('system/status') status() { return this.svc.systemStatus(); }
  @RequirePermission('core.system.manage') @Post('system/backups') @HttpCode(202) backup() { return this.svc.requestBackup(); }
}
