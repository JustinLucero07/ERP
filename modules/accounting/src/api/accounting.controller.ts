import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, StreamableFile } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { coreTables, DbService, Input, ModuleCode, PdfService, RequirePermission, SpreadsheetService, ValidBody, ValidQuery } from '@erp/core';
import { DomainError, isDateOnly } from '@erp/kernel';
import { eq } from 'drizzle-orm';
import { ChartService } from '../application/chart.service.js';
import { ClosingService } from '../application/closing.service.js';
import { toSheets } from '../application/exports.js';
import { JournalService } from '../application/journal.service.js';
import { PeriodsService } from '../application/periods.service.js';
import { POSTABLE_EVENTS, PostingService } from '../application/posting.service.js';
import { ReportsService } from '../application/reports.service.js';

const date = z.string().refine(isDateOnly, 'Fecha inválida');
const amount = z.union([z.number(), z.string()]).transform(String).pipe(z.string().regex(/^\d{1,14}(\.\d{1,6})?$/, 'Número inválido')).nullable().optional();
const AccountBody = z.object({
  code: z.string().trim().regex(/^[0-9A-Za-z]+(\.[0-9A-Za-z]+)*$/, 'Use números separados por puntos (1.01.02)').max(40), name: z.string().trim().min(2).max(200),
  parentId: z.uuid().nullable().optional(), type: z.enum(['asset', 'liability', 'equity', 'income', 'expense']).optional(), isPostable: z.boolean().optional(),
  requiresCostCenter: z.boolean().optional(), requiresParty: z.boolean().optional(), isCash: z.boolean().optional(),
  cashFlowCategory: z.enum(['operating', 'investing', 'financing']).nullable().optional(), isActive: z.boolean().optional(),
});
const CostCenterBody = z.object({ code: z.string().trim().min(1).max(30), name: z.string().trim().min(2).max(120), parentId: z.uuid().nullable().optional(), branchId: z.uuid().nullable().optional(), isActive: z.boolean().optional() });
const MappingBody = z.object({
  role: z.string().min(1).max(60), scopeType: z.enum(['default', 'product', 'product_category', 'tax', 'party', 'bank_account', 'payment_method', 'warehouse', 'branch']),
  scopeId: z.string().max(80).default(''), accountId: z.uuid().nullable(),
});
const RoleBody = z.object({ code: z.string().trim().regex(/^[a-z][a-z0-9_]{1,40}$/, 'Minúsculas y guión bajo'), name: z.string().trim().min(2).max(120), description: z.string().max(500).nullable().optional() });
const RuleBody = z.object({ eventType: z.string().max(80).optional(), code: z.string().trim().regex(/^[A-Z0-9_]{2,40}$/).optional(), name: z.string().trim().min(2).max(120),
  description: z.string().max(500).nullable().optional(), definition: z.unknown(), isActive: z.boolean().optional() });
const EntryBody = z.object({
  entryDate: date, description: z.string().trim().min(3).max(300), reference: z.string().max(60).nullable().optional(), branchId: z.uuid().nullable().optional(),
  lines: z.array(z.object({ accountId: z.uuid(), debit: amount, credit: amount, description: z.string().max(300).nullable().optional(), partyId: z.uuid().nullable().optional(),
    costCenterId: z.uuid().nullable().optional() })).min(2).max(500),
  post: z.boolean().optional(),
});
const EntriesQuery = z.object({ from: date.optional(), to: date.optional(), kind: z.string().optional(), status: z.string().optional(), search: z.string().max(60).optional(),
  accountId: z.uuid().optional(), sourceEntity: z.string().max(60).optional(), sourceId: z.uuid().optional(), limit: z.coerce.number().int().min(1).max(1000).optional() });
const ReverseBody = z.object({ date: date.optional(), reason: z.string().trim().min(3).max(300) });
const RangeBody = z.object({ from: date, to: date });
const format = z.enum(['json', 'xlsx', 'pdf']).default('json');
const RangeQuery = z.object({ from: date, to: date, level: z.coerce.number().int().min(1).max(10).optional(), costCenterId: z.uuid().optional(), format });
const LedgerQuery = z.object({ accountId: z.uuid(), from: date, to: date, partyId: z.uuid().optional(), costCenterId: z.uuid().optional(), format });
const AsOfQuery = z.object({ asOf: date, level: z.coerce.number().int().min(1).max(10).optional(), format });

@ApiTags('accounting')
@ModuleCode('accounting')
@Controller('accounting')
export class AccountingController {
  constructor(
    private readonly chart: ChartService, private readonly journal: JournalService, private readonly periods: PeriodsService, private readonly posting: PostingService,
    private readonly reports: ReportsService, private readonly closing: ClosingService, private readonly xlsx: SpreadsheetService, private readonly pdf: PdfService,
    private readonly db: DbService,
  ) {}

  // chart of accounts
  @RequirePermission('accounting.account.read') @Get('accounts') accounts() { return this.chart.listAccounts(); }
  @RequirePermission('accounting.account.manage') @Post('accounts') @Input({ body: AccountBody }) createAccount(@ValidBody() b: z.infer<typeof AccountBody>) { return this.chart.saveAccount(null, b); }
  @RequirePermission('accounting.account.manage') @Put('accounts/:id') @Input({ body: AccountBody })
  updateAccount(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof AccountBody>) { return this.chart.saveAccount(id, b); }

  // cost centers
  @RequirePermission('accounting.account.read') @Get('cost-centers') costCenters() { return this.chart.listCostCenters(); }
  @RequirePermission('accounting.account.manage') @Post('cost-centers') @Input({ body: CostCenterBody }) createCc(@ValidBody() b: z.infer<typeof CostCenterBody>) { return this.chart.saveCostCenter(null, b); }
  @RequirePermission('accounting.account.manage') @Put('cost-centers/:id') @Input({ body: CostCenterBody })
  updateCc(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof CostCenterBody>) { return this.chart.saveCostCenter(id, b); }

  // matrix
  @RequirePermission('accounting.account.read') @Get('roles') roles() { return this.chart.listRoles(); }
  @RequirePermission('accounting.matrix.manage') @Post('roles') @Input({ body: RoleBody }) createRole(@ValidBody() b: z.infer<typeof RoleBody>) { return this.chart.createRole(b); }
  @RequirePermission('accounting.account.read') @Get('mappings') mappings(@Query('role') role?: string) { return this.chart.listMappings(role); }
  @RequirePermission('accounting.matrix.manage') @Put('mappings') @Input({ body: MappingBody })
  async setMapping(@ValidBody() b: z.infer<typeof MappingBody>) { await this.chart.setMapping(b.role, b.scopeType, b.scopeId, b.accountId); return this.chart.listMappings(b.role); }
  @RequirePermission('accounting.account.read') @Get('rules') rules() { return this.chart.listRules(); }
  @RequirePermission('accounting.account.read') @Get('events') events() { return Object.entries(POSTABLE_EVENTS).map(([type, label]) => ({ type, label })); }
  @RequirePermission('accounting.matrix.manage') @Post('rules') @Input({ body: RuleBody }) createRule(@ValidBody() b: z.infer<typeof RuleBody>) { return this.chart.saveRule(null, b); }
  @RequirePermission('accounting.matrix.manage') @Put('rules/:id') @Input({ body: RuleBody })
  updateRule(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof RuleBody>) { return this.chart.saveRule(id, b); }
  @RequirePermission('accounting.matrix.manage') @Post('rules/:id/reset') @HttpCode(200) resetRule(@Param('id', ParseUUIDPipe) id: string) { return this.chart.resetRule(id); }

  // journal
  @RequirePermission('accounting.entry.read') @Get('entries') @Input({ query: EntriesQuery }) entries(@ValidQuery() q: z.infer<typeof EntriesQuery>) { return this.journal.list(q); }
  @RequirePermission('accounting.entry.read') @Get('entries/:id') entry(@Param('id', ParseUUIDPipe) id: string) { return this.journal.get(id); }
  @RequirePermission('accounting.entry.write') @Post('entries') @Input({ body: EntryBody })
  async createEntry(@ValidBody() b: z.infer<typeof EntryBody>) {
    const id = await this.journal.create({ ...b, kind: 'manual', lines: b.lines.map((l) => ({ ...l, debit: l.debit ?? '0', credit: l.credit ?? '0' })) }, b.post ?? false);
    return this.journal.get(id);
  }
  @RequirePermission('accounting.entry.write') @Put('entries/:id') @Input({ body: EntryBody })
  async updateEntry(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof EntryBody>) {
    await this.journal.updateDraft(id, { ...b, lines: b.lines.map((l) => ({ ...l, debit: l.debit ?? '0', credit: l.credit ?? '0' })) });
    if (b.post) await this.journal.postEntry(id);
    return this.journal.get(id);
  }
  @RequirePermission('accounting.entry.post') @Post('entries/:id/post') @HttpCode(200) async postEntry(@Param('id', ParseUUIDPipe) id: string) { await this.journal.postEntry(id); return this.journal.get(id); }
  @RequirePermission('accounting.entry.write') @Post('entries/:id/discard') @HttpCode(200) async discard(@Param('id', ParseUUIDPipe) id: string) { await this.journal.discard(id); return this.journal.get(id); }
  @RequirePermission('accounting.entry.post') @Post('entries/:id/reverse') @HttpCode(200) @Input({ body: ReverseBody })
  async reverse(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof ReverseBody>) {
    const revId = await this.journal.reverse(id, b.date ?? (await this.periods.today()), b.reason);
    return this.journal.get(revId);
  }

  // periods
  @RequirePermission('accounting.entry.read') @Get('fiscal-years') years() { return this.periods.listYears(); }
  @RequirePermission('accounting.period.manage') @Post('fiscal-years') @Input({ body: z.object({ year: z.number().int().min(2000).max(2100) }) })
  async createYear(@ValidBody() b: { year: number }) { await this.periods.ensureYear(b.year); return this.periods.listYears(); }
  @RequirePermission('accounting.period.manage') @Post('periods/:id/close') @HttpCode(200) closePeriod(@Param('id', ParseUUIDPipe) id: string) { return this.periods.closePeriod(id); }
  @RequirePermission('accounting.period.manage') @Post('periods/:id/reopen') @HttpCode(200) reopenPeriod(@Param('id', ParseUUIDPipe) id: string) { return this.periods.reopenPeriod(id); }
  @RequirePermission('accounting.period.manage') @Post('fiscal-years/:id/close') @HttpCode(200) closeYear(@Param('id', ParseUUIDPipe) id: string) { return this.closing.closeYear(id); }
  @RequirePermission('accounting.period.manage') @Post('fiscal-years/:id/reopen') @HttpCode(200) async reopenYear(@Param('id', ParseUUIDPipe) id: string) { await this.closing.reopenYear(id); return this.periods.listYears(); }
  @RequirePermission('accounting.period.manage') @Post('repost') @HttpCode(200) @Input({ body: RangeBody })
  repost(@ValidBody() b: z.infer<typeof RangeBody>) {
    if (b.from > b.to) throw new DomainError('VALIDATION', 'Rango de fechas inválido', 'validation');
    return this.posting.repost(b.from, b.to);
  }

  // reports
  @RequirePermission('accounting.report.read') @Get('reports/trial-balance') @Input({ query: RangeQuery })
  async trialBalance(@ValidQuery() q: z.infer<typeof RangeQuery>) { const r = await this.reports.trialBalance(q); return this.out(q.format, r, toSheets.trialBalance(r), 'balance-comprobacion', true); }
  @RequirePermission('accounting.report.read') @Get('reports/ledger') @Input({ query: LedgerQuery })
  async ledger(@ValidQuery() q: z.infer<typeof LedgerQuery>) { const r = await this.reports.ledger(q); return this.out(q.format, r, toSheets.ledger(r), `mayor-${r.account.code}`, true); }
  @RequirePermission('accounting.report.read') @Get('reports/journal') @Input({ query: RangeQuery })
  async journalBook(@ValidQuery() q: z.infer<typeof RangeQuery>) { const r = await this.reports.journalBook(q); return this.out(q.format, r, toSheets.journal(r), 'libro-diario', true); }
  @RequirePermission('accounting.report.read') @Get('reports/income-statement') @Input({ query: RangeQuery })
  async income(@ValidQuery() q: z.infer<typeof RangeQuery>) { const r = await this.reports.incomeStatement(q); return this.out(q.format, r, toSheets.incomeStatement(r), 'estado-resultados'); }
  @RequirePermission('accounting.report.read') @Get('reports/balance-sheet') @Input({ query: AsOfQuery })
  async balance(@ValidQuery() q: z.infer<typeof AsOfQuery>) { const r = await this.reports.balanceSheet(q); return this.out(q.format, r, toSheets.balanceSheet(r), 'balance-general'); }
  @RequirePermission('accounting.report.read') @Get('reports/cash-flow') @Input({ query: RangeQuery })
  async cashFlow(@ValidQuery() q: z.infer<typeof RangeQuery>) { const r = await this.reports.cashFlow(q); return this.out(q.format, r, toSheets.cashFlow(r), 'flujo-efectivo'); }

  private async out(fmt: 'json' | 'xlsx' | 'pdf', data: unknown, sheets: ReturnType<typeof toSheets.trialBalance>, name: string, landscape = false) {
    if (fmt === 'json') return data;
    if (fmt === 'xlsx') {
      const buf = await this.xlsx.toXlsx(sheets);
      return new StreamableFile(buf, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', disposition: `attachment; filename="${name}.xlsx"`, length: buf.length });
    }
    const [c] = await this.db.q.select({ n: coreTables.company.legalName, t: coreTables.company.taxId }).from(coreTables.company).where(eq(coreTables.company.id, this.db.companyId));
    const buf = await this.pdf.fromHtml(this.xlsx.toHtml(sheets, { companyName: c ? `${c.n} · RUC ${c.t}` : undefined }), { landscape });
    return new StreamableFile(buf, { type: 'application/pdf', disposition: `inline; filename="${name}.pdf"`, length: buf.length });
  }
}
