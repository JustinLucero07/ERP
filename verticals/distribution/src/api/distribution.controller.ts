import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Input, ModuleCode, RequirePermission, ValidBody, ValidQuery } from '@erp/core';
import { isDateOnly } from '@erp/kernel';
import { CommissionsService } from '../application/commissions.service.js';
import { PosService } from '../application/pos.service.js';
import { RoutesService } from '../application/routes.service.js';
import { SellersService } from '../application/sellers.service.js';

const date = z.string().refine(isDateOnly, 'Fecha inválida');
const num = z.union([z.number(), z.string()]).transform(String).pipe(z.string().regex(/^\d{1,14}(\.\d{1,6})?$/, 'Número inválido'));
const positive = num.refine((v) => Number(v) > 0, 'Debe ser mayor que cero');
const opt = <T extends z.ZodType>(t: T) => t.nullable().optional();
const Lines = z.array(z.object({ productId: z.uuid(), qty: positive, unitPrice: opt(num) })).max(200);
const SellerBody = z.object({ partyId: opt(z.uuid()), userId: opt(z.uuid()), code: z.string().trim().min(1).max(20), commissionPlanId: opt(z.uuid()), warehouseId: opt(z.uuid()),
  cashAccountId: opt(z.uuid()), isActive: z.boolean().optional(),
  party: opt(z.object({ idType: z.enum(['national_id', 'passport', 'foreign_id']), idNumber: z.string().trim().min(5).max(20), legalName: z.string().trim().min(3).max(200), email: opt(z.email()), phone: opt(z.string().max(30)) })) });
const PlanBody = z.object({ code: z.string().trim().min(1).max(20), name: z.string().trim().min(2).max(100), basis: z.enum(['invoiced', 'collected']), defaultRate: num, isActive: z.boolean().optional(),
  rules: z.array(z.object({ categoryId: opt(z.uuid()), productId: opt(z.uuid()), rate: num })).max(200) });
const TerminalBody = z.object({ code: z.string().trim().min(1).max(20), name: z.string().trim().min(2).max(100), branchId: z.uuid(), warehouseId: z.uuid(), cashAccountId: z.uuid(),
  cardAccountId: opt(z.uuid()), transferAccountId: opt(z.uuid()), defaultCustomerId: z.uuid(), isActive: z.boolean().optional() });
const RouteBody = z.object({ code: z.string().trim().min(1).max(20), name: z.string().trim().min(2).max(100), sellerId: z.uuid(), weekdays: z.array(z.number().int().min(1).max(7)).max(7),
  warehouseId: opt(z.uuid()), isActive: z.boolean().optional(), customers: z.array(z.object({ customerId: z.uuid(), notes: opt(z.string().max(300)) })).max(500) });

@ApiTags('distribution')
@ModuleCode('distribution')
@Controller('distribution')
export class DistributionController {
  constructor(private readonly sellers: SellersService, private readonly pos: PosService, private readonly routes: RoutesService, private readonly commissions: CommissionsService) {}

  @RequirePermission('distribution.route.read') @Get('sellers') listSellers() { return this.sellers.listSellers(); }
  @RequirePermission('distribution.setup.manage') @Post('sellers') @Input({ body: SellerBody }) createSeller(@ValidBody() b: z.infer<typeof SellerBody>) { return this.sellers.saveSeller(null, b); }
  @RequirePermission('distribution.setup.manage') @Put('sellers/:id') @Input({ body: SellerBody }) updateSeller(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof SellerBody>) { return this.sellers.saveSeller(id, b); }
  @RequirePermission('distribution.commission.read') @Get('commission-plans') plans() { return this.sellers.listPlans(); }
  @RequirePermission('distribution.setup.manage') @Post('commission-plans') @Input({ body: PlanBody }) createPlan(@ValidBody() b: z.infer<typeof PlanBody>) { return this.sellers.savePlan(null, b); }
  @RequirePermission('distribution.setup.manage') @Put('commission-plans/:id') @Input({ body: PlanBody }) updatePlan(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof PlanBody>) { return this.sellers.savePlan(id, b); }

  // POS
  @RequirePermission('distribution.pos.sell') @Get('pos/terminals') terminals() { return this.pos.listTerminals(); }
  @RequirePermission('distribution.pos.manage') @Post('pos/terminals') @Input({ body: TerminalBody }) createTerminal(@ValidBody() b: z.infer<typeof TerminalBody>) { return this.pos.saveTerminal(null, b); }
  @RequirePermission('distribution.pos.manage') @Put('pos/terminals/:id') @Input({ body: TerminalBody }) updateTerminal(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof TerminalBody>) { return this.pos.saveTerminal(id, b); }
  @RequirePermission('distribution.pos.sell') @Get('pos/sessions/current') @Input({ query: z.object({ terminalId: z.uuid().optional() }) })
  current(@ValidQuery() q: { terminalId?: string }) { return this.pos.currentSession(q.terminalId); }
  @RequirePermission('distribution.pos.manage') @Get('pos/sessions') @Input({ query: z.object({ terminalId: z.uuid().optional(), status: z.string().optional() }) })
  sessions(@ValidQuery() q: { terminalId?: string; status?: string }) { return this.pos.listSessions(q); }
  @RequirePermission('distribution.pos.sell') @Get('pos/sessions/:id') sessionDetail(@Param('id', ParseUUIDPipe) id: string) { return this.pos.getSession(id); }
  @RequirePermission('distribution.pos.sell') @Post('pos/sessions/open') @Input({ body: z.object({ terminalId: z.uuid(), openingAmount: num }) })
  open(@ValidBody() b: { terminalId: string; openingAmount: string }) { return this.pos.openSession(b); }
  @RequirePermission('distribution.pos.sell') @Post('pos/sessions/:id/close') @HttpCode(200) @Input({ body: z.object({ countedAmount: num, notes: opt(z.string().max(500)) }) })
  close(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: { countedAmount: string; notes?: string | null }) { return this.pos.closeSession(id, b); }
  @RequirePermission('distribution.pos.sell') @Post('pos/sales')
  @Input({ body: z.object({ sessionId: z.uuid(), customerId: opt(z.uuid()), sellerId: opt(z.uuid()), lines: Lines.min(1),
    payments: z.array(z.object({ method: z.enum(['cash', 'card', 'transfer', 'other']), amount: positive, reference: opt(z.string().max(60)) })).min(1).max(5) }) })
  sell(@ValidBody() b: { sessionId: string; customerId?: string | null; sellerId?: string | null; lines: Array<{ productId: string; qty: string; unitPrice?: string | null }>;
    payments: Array<{ method: 'cash' | 'card' | 'transfer' | 'other'; amount: string; reference?: string | null }> }) { return this.pos.sell(b); }

  // routes
  @RequirePermission('distribution.route.read') @Get('routes') listRoutes() { return this.routes.listRoutes(); }
  @RequirePermission('distribution.route.read') @Get('routes/:id') getRoute(@Param('id', ParseUUIDPipe) id: string) { return this.routes.getRoute(id); }
  @RequirePermission('distribution.route.manage') @Post('routes') @Input({ body: RouteBody }) createRoute(@ValidBody() b: z.infer<typeof RouteBody>) { return this.routes.saveRoute(null, b); }
  @RequirePermission('distribution.route.manage') @Put('routes/:id') @Input({ body: RouteBody }) updateRoute(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof RouteBody>) { return this.routes.saveRoute(id, b); }
  /** Mobile app: the logged-in seller's plan for the day (supervisors may pass sellerId). */
  @RequirePermission('distribution.route.read') @Get('mobile/day-plan') @Input({ query: z.object({ date, sellerId: z.uuid().optional() }) })
  dayPlan(@ValidQuery() q: { date: string; sellerId?: string }) { return this.routes.dayPlan(q.date, q.sellerId); }
  @RequirePermission('distribution.visit.write') @Post('visits')
  @Input({ body: z.object({ routeId: z.uuid(), customerId: z.uuid(), date, status: z.enum(['sold', 'no_sale', 'collected']), noSaleReason: opt(z.string().max(300)), lines: Lines.optional(),
    payment: opt(z.object({ method: z.enum(['cash', 'transfer', 'check', 'other']), amount: positive, reference: opt(z.string().max(60)) })),
    latitude: opt(z.string().regex(/^-?\d{1,3}(\.\d{1,6})?$/)), longitude: opt(z.string().regex(/^-?\d{1,3}(\.\d{1,6})?$/)), notes: opt(z.string().max(1000)) }) })
  visit(@ValidBody() b: Parameters<RoutesService['recordVisit']>[0]) { return this.routes.recordVisit(b); }
  @RequirePermission('distribution.route.read') @Get('visits') @Input({ query: z.object({ from: date, to: date, sellerId: z.uuid().optional(), routeId: z.uuid().optional() }) })
  visits(@ValidQuery() q: { from: string; to: string; sellerId?: string; routeId?: string }) { return this.routes.listVisits(q); }

  // commissions
  @RequirePermission('distribution.commission.read') @Get('commissions/runs') runs() { return this.commissions.listRuns(); }
  @RequirePermission('distribution.commission.read') @Get('commissions/runs/:id') run(@Param('id', ParseUUIDPipe) id: string) { return this.commissions.getRun(id); }
  @RequirePermission('distribution.commission.calculate') @Post('commissions/calculate') @Input({ body: z.object({ from: date, to: date }) })
  calculate(@ValidBody() b: { from: string; to: string }) { return this.commissions.calculate(b.from, b.to); }
  @RequirePermission('distribution.commission.approve') @Post('commissions/runs/:id/approve') @HttpCode(200) approve(@Param('id', ParseUUIDPipe) id: string) { return this.commissions.approve(id); }
  @RequirePermission('distribution.commission.approve') @Post('commissions/runs/:id/void') @HttpCode(200) @Input({ body: z.object({ reason: z.string().trim().min(3).max(500) }) })
  voidRun(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: { reason: string }) { return this.commissions.voidRun(id, b.reason); }
  @RequirePermission('distribution.commission.read') @Get('reports/sellers') @Input({ query: z.object({ from: date, to: date }) })
  sellersReport(@ValidQuery() q: { from: string; to: string }) { return this.commissions.sellersReport(q.from, q.to); }
}
