import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Input, ModuleCode, RequirePermission, ValidBody, ValidQuery } from '@erp/core';
import { isDateOnly } from '@erp/kernel';
import { BankingService } from '../application/banking.service.js';
import { ReconciliationService } from '../application/reconciliation.service.js';
import { CashForecastService } from '../application/cash-forecast.service.js';

const date = z.string().refine(isDateOnly, 'Fecha inválida');
const money = z.union([z.number(), z.string()]).transform(String).pipe(z.string().regex(/^-?\d{1,14}(\.\d{1,6})?$/, 'Número inválido'));
const positive = money.refine((v) => Number(v) > 0, 'Debe ser mayor que cero');
const AccountBody = z.object({
  kind: z.enum(['bank', 'cash']), code: z.string().trim().min(1).max(20), name: z.string().trim().min(2).max(120), bankName: z.string().max(120).nullable().optional(),
  accountNumber: z.string().max(40).nullable().optional(), accountType: z.enum(['checking', 'savings']).nullable().optional(), currency: z.string().length(3).optional(),
  branchId: z.uuid().nullable().optional(), nextCheckNumber: z.number().int().min(1).nullable().optional(), isActive: z.boolean().optional(), glAccountId: z.uuid(),
  openingBalance: money.nullable().optional(), openingDate: date.nullable().optional(),
});
const MovementBody = z.object({
  bankAccountId: z.uuid(), date, kind: z.enum(['deposit', 'withdrawal', 'charge', 'interest', 'check', 'other']), amount: positive, description: z.string().trim().min(3).max(300),
  reference: z.string().max(60).nullable().optional(), checkNumber: z.string().max(20).nullable().optional(), partyId: z.uuid().nullable().optional(), counterpartAccountId: z.uuid(),
  direction: z.enum(['in', 'out']).optional(),
});
const TransferBody = z.object({ fromBankAccountId: z.uuid(), toBankAccountId: z.uuid(), date, amount: positive, description: z.string().max(300).nullable().optional(), reference: z.string().max(60).nullable().optional() });
const MovementsQuery = z.object({ bankAccountId: z.uuid().optional(), from: date.optional(), to: date.optional(), status: z.enum(['posted', 'voided']).optional(),
  unreconciled: z.enum(['true', 'false']).transform((v) => v === 'true').optional(), limit: z.coerce.number().int().min(1).max(2000).optional() });
const VoidBody = z.object({ reason: z.string().trim().min(3).max(300) });
const StatementBody = z.object({
  bankAccountId: z.uuid(), periodFrom: date, periodTo: date, openingBalance: money, closingBalance: money,
  lines: z.array(z.object({ date, description: z.string().trim().min(1).max(300), reference: z.string().max(80).nullable().optional(), amount: money.refine((v) => Number(v) !== 0, 'Monto cero') })).max(5000),
});
const MatchBody = z.object({ lineId: z.uuid(), movementId: z.uuid() });
const LineMovementBody = z.object({ kind: z.enum(['deposit', 'withdrawal', 'charge', 'interest', 'other']), counterpartAccountId: z.uuid(), description: z.string().max(300).nullable().optional() });

const ForecastQuery = z.object({
  weeks: z.coerce.number().int().min(2).max(26).default(8), delayDays: z.coerce.number().int().min(0).max(120).default(0),
  includeOverdue: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
});

@ApiTags('banking')
@ModuleCode('banking')
@Controller('banking')
export class BankingController {
  constructor(private readonly banking: BankingService, private readonly rec: ReconciliationService, private readonly forecast: CashForecastService) {}

  /** Phase 10b: weekly cash-flow forecast (each source with its own permission). */
  @RequirePermission('banking.account.read') @Get('cash-forecast') @Input({ query: ForecastQuery })
  cashForecast(@ValidQuery() q: z.infer<typeof ForecastQuery>) { return this.forecast.forecast(q); }

  @RequirePermission('banking.account.read') @Get('accounts') accounts() { return this.banking.listAccounts(); }
  @RequirePermission('banking.account.manage') @Post('accounts') @Input({ body: AccountBody }) create(@ValidBody() b: z.infer<typeof AccountBody>) { return this.banking.saveAccount(null, b); }
  @RequirePermission('banking.account.manage') @Put('accounts/:id') @Input({ body: AccountBody })
  update(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof AccountBody>) { return this.banking.saveAccount(id, b); }

  @RequirePermission('banking.account.read') @Get('movements') @Input({ query: MovementsQuery }) movements(@ValidQuery() q: z.infer<typeof MovementsQuery>) { return this.banking.listMovements(q); }
  @RequirePermission('banking.movement.write') @Post('movements') @Input({ body: MovementBody }) move(@ValidBody() b: z.infer<typeof MovementBody>) { return this.banking.create(b); }
  @RequirePermission('banking.movement.write') @Post('transfers') @Input({ body: TransferBody }) transfer(@ValidBody() b: z.infer<typeof TransferBody>) { return this.banking.transfer(b); }
  @RequirePermission('banking.movement.write') @Post('movements/:id/void') @HttpCode(200) @Input({ body: VoidBody })
  voidMovement(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof VoidBody>) { return this.banking.void(id, b.reason); }

  @RequirePermission('banking.account.read') @Get('statements') statements() { return this.rec.list(); }
  @RequirePermission('banking.statement.reconcile') @Post('statements') @Input({ body: StatementBody }) createStatement(@ValidBody() b: z.infer<typeof StatementBody>) { return this.rec.create(b); }
  @RequirePermission('banking.account.read') @Get('statements/:id') statement(@Param('id', ParseUUIDPipe) id: string) { return this.rec.get(id); }
  @RequirePermission('banking.statement.reconcile') @Post('statements/:id/auto-match') @HttpCode(200) async auto(@Param('id', ParseUUIDPipe) id: string) { await this.rec.autoMatch(id); return this.rec.get(id); }
  @RequirePermission('banking.statement.reconcile') @Post('statements/:id/match') @HttpCode(200) @Input({ body: MatchBody })
  match(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof MatchBody>) { return this.rec.match(id, b.lineId, b.movementId); }
  @RequirePermission('banking.statement.reconcile') @Post('statements/:id/unmatch') @HttpCode(200) @Input({ body: z.object({ lineId: z.uuid() }) })
  unmatch(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: { lineId: string }) { return this.rec.unmatch(id, b.lineId); }
  @RequirePermission('banking.statement.reconcile') @Post('statements/:id/lines/:lineId/create-movement') @HttpCode(200) @Input({ body: LineMovementBody })
  fromLine(@Param('id', ParseUUIDPipe) id: string, @Param('lineId', ParseUUIDPipe) lineId: string, @ValidBody() b: z.infer<typeof LineMovementBody>) { return this.rec.createMovementFromLine(id, lineId, b); }
  @RequirePermission('banking.statement.reconcile') @Post('statements/:id/close') @HttpCode(200) close(@Param('id', ParseUUIDPipe) id: string) { return this.rec.close(id); }
  @RequirePermission('banking.statement.reconcile') @Post('statements/:id/reopen') @HttpCode(200) reopen(@Param('id', ParseUUIDPipe) id: string) { return this.rec.reopen(id); }
}
