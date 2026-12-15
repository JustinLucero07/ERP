import { Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, StreamableFile } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Input, ModuleCode, RequirePermission, ValidBody } from '@erp/core';
import { ReportingService } from '../application/reporting.service.js';

const value = z.union([z.string().max(200), z.number(), z.boolean(), z.array(z.string().max(100)).max(100)]).nullable().optional();
const Definition = z.object({
  dataset: z.string().min(1).max(80),
  columns: z.array(z.string().max(60)).max(60).default([]),
  filters: z.array(z.object({ field: z.string().max(60), op: z.enum(['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'contains', 'between', 'in', 'empty', 'not_empty', 'period']), value, value2: value })).max(30).default([]),
  groupBy: z.array(z.object({ field: z.string().max(60), bucket: z.enum(['day', 'month', 'quarter', 'year']).optional() })).max(4).default([]),
  measures: z.array(z.object({ field: z.string().max(60), fn: z.enum(['sum', 'avg', 'min', 'max', 'count', 'distinct']) })).max(20).default([]),
  sort: z.array(z.object({ key: z.string().max(80), dir: z.enum(['asc', 'desc']) })).max(5).optional(),
  limit: z.number().int().min(1).max(50_000).optional(),
});
const ReportBody = z.object({ name: z.string().trim().min(2).max(120), description: z.string().max(500).nullable().optional(), definition: Definition,
  chart: z.enum(['none', 'bar', 'line']).optional(), shared: z.boolean().optional() });
const ScheduleBody = z.object({ reportId: z.uuid(), frequency: z.enum(['daily', 'weekly', 'monthly']), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  weekday: z.number().int().min(1).max(7).nullable().optional(), monthDay: z.number().int().min(1).max(28).nullable().optional(), recipients: z.array(z.string().max(200)).min(1).max(20),
  format: z.enum(['xlsx', 'pdf']), subject: z.string().max(200).nullable().optional(), active: z.boolean().optional() });
const ExportBody = z.object({ definition: Definition, format: z.enum(['xlsx', 'pdf']), title: z.string().max(120).nullable().optional() });
const stream = (f: { filename: string; mime: string; body: Buffer }) => new StreamableFile(f.body, { type: f.mime, disposition: `attachment; filename="${f.filename}"`, length: f.body.length });

@ApiTags('reporting')
@ModuleCode('reporting')
@Controller('reporting')
export class ReportingController {
  constructor(private readonly svc: ReportingService) {}

  @RequirePermission('reporting.report.read') @Get('datasets') datasets() { return this.svc.datasets(); }
  @RequirePermission('reporting.report.read') @Post('run') @HttpCode(200) @Input({ body: Definition }) run(@ValidBody() d: z.infer<typeof Definition>) { return this.svc.run(d); }
  @RequirePermission('reporting.report.read') @Post('export') @HttpCode(200) @Input({ body: ExportBody })
  async export(@ValidBody() b: z.infer<typeof ExportBody>) { return stream(await this.svc.exportFile(b.definition, b.format, b.title)); }

  @RequirePermission('reporting.report.read') @Get('reports') reports() { return this.svc.listReports(); }
  @RequirePermission('reporting.report.read') @Get('reports/:id') report(@Param('id', ParseUUIDPipe) id: string) { return this.svc.getReport(id); }
  @RequirePermission('reporting.report.read') @Post('reports/:id/run') @HttpCode(200)
  async runSaved(@Param('id', ParseUUIDPipe) id: string) { return this.svc.run((await this.svc.getReport(id)).definition); }
  @RequirePermission('reporting.report.write') @Post('reports') @Input({ body: ReportBody }) create(@ValidBody() b: z.infer<typeof ReportBody>) { return this.svc.saveReport(null, b); }
  @RequirePermission('reporting.report.write') @Put('reports/:id') @Input({ body: ReportBody }) update(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof ReportBody>) { return this.svc.saveReport(id, b); }
  @RequirePermission('reporting.report.write') @Delete('reports/:id') @HttpCode(204) async remove(@Param('id', ParseUUIDPipe) id: string) { await this.svc.deleteReport(id); }

  @RequirePermission('reporting.schedule.write') @Get('schedules') schedules() { return this.svc.listSchedules(); }
  @RequirePermission('reporting.schedule.write') @Post('schedules') @Input({ body: ScheduleBody }) createSchedule(@ValidBody() b: z.infer<typeof ScheduleBody>) { return this.svc.saveSchedule(null, b); }
  @RequirePermission('reporting.schedule.write') @Put('schedules/:id') @Input({ body: ScheduleBody })
  updateSchedule(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof ScheduleBody>) { return this.svc.saveSchedule(id, b); }
  @RequirePermission('reporting.schedule.write') @Delete('schedules/:id') @HttpCode(204) async removeSchedule(@Param('id', ParseUUIDPipe) id: string) { await this.svc.deleteSchedule(id); }
  @RequirePermission('reporting.schedule.write') @Post('schedules/:id/send') @HttpCode(200) send(@Param('id', ParseUUIDPipe) id: string) { return this.svc.sendNow(id); }
  @RequirePermission('reporting.schedule.write') @Get('deliveries') deliveries() { return this.svc.deliveries(); }
}
