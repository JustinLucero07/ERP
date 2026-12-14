import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Input, ModuleCode, RequirePermission, ValidBody, ValidQuery } from '@erp/core';
import { isDateOnly } from '@erp/kernel';
import { RealEstateService } from '../application/real-estate.service.js';

const date = z.string().refine(isDateOnly, 'Fecha inválida');
const num = z.union([z.number(), z.string()]).transform(String).pipe(z.string().regex(/^\d{1,14}(\.\d{1,6})?$/, 'Número inválido'));
const positive = num.refine((v) => Number(v) > 0, 'Debe ser mayor que cero');
const opt = <T extends z.ZodType>(t: T) => t.nullable().optional();
const method = z.enum(['cash', 'transfer', 'card', 'check', 'other']);
const PropertyBody = z.object({
  code: z.string().trim().min(1).max(30), name: z.string().trim().min(2).max(200),
  kind: z.enum(['building', 'project', 'house', 'apartment', 'office', 'store', 'land', 'warehouse', 'parking']), parentId: opt(z.uuid()), address: opt(z.string().max(300)), area: opt(num),
  bedrooms: opt(z.number().int().min(0).max(100)), bathrooms: opt(num), parkingSpots: opt(z.number().int().min(0).max(100)), cadastralCode: opt(z.string().max(60)), ownerPartyId: opt(z.uuid()),
  listPrice: opt(num), rentPrice: opt(num), notes: opt(z.string().max(2000)), inactive: z.boolean().optional(),
});
const LeaseBody = z.object({
  propertyId: z.uuid(), tenantId: z.uuid(), startDate: date, endDate: date, rent: positive, billingProductId: z.uuid(), paymentTermsDays: z.number().int().min(0).max(90).optional(),
  depositAmount: num.optional(), increasePct: num.optional(), increaseEveryMonths: z.number().int().min(1).max(120).optional(), lateFeePct: num.optional(),
  lateGraceDays: z.number().int().min(0).max(90).optional(), lateFeeProductId: opt(z.uuid()), notes: opt(z.string().max(2000)),
});
const SaleBody = z.object({
  propertyId: z.uuid(), buyerId: z.uuid(), contractDate: date, price: positive, downPayment: num.optional(), installments: z.number().int().min(0).max(600), annualRate: num.optional(),
  firstDueDate: opt(date), everyMonths: z.number().int().min(1).max(12).optional(), billingProductId: z.uuid(), interestProductId: opt(z.uuid()),
  paymentTermsDays: z.number().int().min(0).max(90).optional(), lateFeePct: num.optional(), lateGraceDays: z.number().int().min(0).max(90).optional(), lateFeeProductId: opt(z.uuid()),
  notes: opt(z.string().max(2000)),
});
const MaintenanceBody = z.object({
  propertyId: z.uuid(), leaseId: opt(z.uuid()), title: z.string().trim().min(3).max(200), description: opt(z.string().max(4000)), priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(),
  supplierPartyId: opt(z.uuid()), reportedDate: opt(date), cost: opt(num), chargeTo: z.enum(['tenant', 'owner', 'company']).optional(),
});

@ApiTags('real-estate')
@ModuleCode('real-estate')
@Controller('real-estate')
export class RealEstateController {
  constructor(private readonly svc: RealEstateService) {}

  @RequirePermission('real_estate.property.read') @Get('properties') @Input({ query: z.object({ status: z.string().optional(), kind: z.string().optional(), parentId: z.uuid().optional() }) })
  properties(@ValidQuery() q: { status?: string; kind?: string; parentId?: string }) { return this.svc.listProperties(q); }
  @RequirePermission('real_estate.property.read') @Get('properties/:id') property(@Param('id', ParseUUIDPipe) id: string) { return this.svc.getProperty(id); }
  @RequirePermission('real_estate.property.write') @Post('properties') @Input({ body: PropertyBody }) createProperty(@ValidBody() b: z.infer<typeof PropertyBody>) { return this.svc.saveProperty(null, b); }
  @RequirePermission('real_estate.property.write') @Put('properties/:id') @Input({ body: PropertyBody })
  updateProperty(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof PropertyBody>) { return this.svc.saveProperty(id, b); }

  @RequirePermission('real_estate.contract.read') @Get('leases') @Input({ query: z.object({ status: z.string().optional(), propertyId: z.uuid().optional(), tenantId: z.uuid().optional() }) })
  leases(@ValidQuery() q: { status?: string; propertyId?: string; tenantId?: string }) { return this.svc.listLeases(q); }
  @RequirePermission('real_estate.contract.read') @Get('leases/:id') lease(@Param('id', ParseUUIDPipe) id: string) { return this.svc.getLease(id); }
  @RequirePermission('real_estate.contract.write') @Post('leases') @Input({ body: LeaseBody }) createLease(@ValidBody() b: z.infer<typeof LeaseBody>) { return this.svc.saveLease(null, b); }
  @RequirePermission('real_estate.contract.write') @Put('leases/:id') @Input({ body: LeaseBody }) updateLease(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof LeaseBody>) { return this.svc.saveLease(id, b); }
  @RequirePermission('real_estate.contract.write') @Post('leases/:id/activate') @HttpCode(200) activateLease(@Param('id', ParseUUIDPipe) id: string) { return this.svc.activateLease(id); }
  @RequirePermission('real_estate.collection.write') @Post('leases/:id/deposit') @HttpCode(200)
  @Input({ body: z.object({ date, method, bankAccountId: opt(z.uuid()), reference: opt(z.string().max(60)) }) })
  deposit(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: { date: string; method: z.infer<typeof method>; bankAccountId?: string | null; reference?: string | null }) { return this.svc.collectDeposit(id, b); }
  @RequirePermission('real_estate.contract.write') @Post('leases/:id/renew') @HttpCode(200)
  @Input({ body: z.object({ months: z.number().int().min(1).max(240).nullable().optional(), rent: z.string().regex(/^\d+(\.\d{1,2})?$/).nullable().optional(),
    increasePct: z.string().regex(/^-?\d+(\.\d{1,4})?$/).nullable().optional(), notes: z.string().max(500).nullable().optional() }) })
  renew(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: { months?: number | null; rent?: string | null; increasePct?: string | null; notes?: string | null }) { return this.svc.renewLease(id, b); }
  @RequirePermission('real_estate.contract.write') @Post('leases/:id/terminate') @HttpCode(200) @Input({ body: z.object({ date, reason: z.string().trim().min(3).max(500) }) })
  terminate(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: { date: string; reason: string }) { return this.svc.terminateLease(id, b); }

  @RequirePermission('real_estate.contract.read') @Get('sales') @Input({ query: z.object({ status: z.string().optional(), propertyId: z.uuid().optional() }) })
  sales(@ValidQuery() q: { status?: string; propertyId?: string }) { return this.svc.listSales(q); }
  @RequirePermission('real_estate.contract.read') @Get('sales/:id') sale(@Param('id', ParseUUIDPipe) id: string) { return this.svc.getSale(id); }
  @RequirePermission('real_estate.contract.write') @Post('sales') @Input({ body: SaleBody }) createSale(@ValidBody() b: z.infer<typeof SaleBody>) { return this.svc.saveSale(null, b); }
  @RequirePermission('real_estate.contract.write') @Put('sales/:id') @Input({ body: SaleBody }) updateSale(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof SaleBody>) { return this.svc.saveSale(id, b); }
  @RequirePermission('real_estate.contract.write') @Post('sales/:id/activate') @HttpCode(200) activateSale(@Param('id', ParseUUIDPipe) id: string) { return this.svc.activateSale(id); }
  @RequirePermission('real_estate.contract.write') @Post('sales/:id/cancel') @HttpCode(200) @Input({ body: z.object({ reason: z.string().trim().min(3).max(500) }) })
  cancelSale(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: { reason: string }) { return this.svc.cancelSale(id, b.reason); }

  @RequirePermission('real_estate.billing.run') @Post('billing/run') @HttpCode(200) @Input({ body: z.object({ date, issue: z.boolean().optional() }) })
  billing(@ValidBody() b: { date: string; issue?: boolean }) { return this.svc.runBilling(b.date, { issue: b.issue }); }
  @RequirePermission('real_estate.billing.run') @Post('late-fees/run') @HttpCode(200) @Input({ body: z.object({ date }) })
  lateFees(@ValidBody() b: { date: string }) { return this.svc.runLateFees(b.date); }
  @RequirePermission('real_estate.collection.write') @Post('collections') @HttpCode(200)
  @Input({ body: z.object({ contractKind: z.enum(['lease', 'sale']), contractId: z.uuid(), docDate: date, method, amount: positive, bankAccountId: opt(z.uuid()), reference: opt(z.string().max(60)) }) })
  collect(@ValidBody() b: { contractKind: 'lease' | 'sale'; contractId: string; docDate: string; method: z.infer<typeof method>; amount: string; bankAccountId?: string | null; reference?: string | null }) {
    return this.svc.collect(b);
  }

  @RequirePermission('real_estate.maintenance.read') @Get('maintenance') @Input({ query: z.object({ status: z.string().optional(), propertyId: z.uuid().optional() }) })
  maintenance(@ValidQuery() q: { status?: string; propertyId?: string }) { return this.svc.listMaintenance(q); }
  @RequirePermission('real_estate.maintenance.read') @Get('maintenance/:id') job(@Param('id', ParseUUIDPipe) id: string) { return this.svc.getMaintenance(id); }
  @RequirePermission('real_estate.maintenance.write') @Post('maintenance') @Input({ body: MaintenanceBody }) createJob(@ValidBody() b: z.infer<typeof MaintenanceBody>) { return this.svc.saveMaintenance(null, b); }
  @RequirePermission('real_estate.maintenance.write') @Put('maintenance/:id') @Input({ body: MaintenanceBody })
  updateJob(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof MaintenanceBody>) { return this.svc.saveMaintenance(id, b); }
  @RequirePermission('real_estate.maintenance.write') @Post('maintenance/:id/status') @HttpCode(200)
  @Input({ body: z.object({ status: z.enum(['in_progress', 'done', 'cancelled']), completedDate: opt(date), cost: opt(num) }) })
  jobStatus(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: { status: 'in_progress' | 'done' | 'cancelled'; completedDate?: string | null; cost?: string | null }) { return this.svc.setMaintenanceStatus(id, b.status, b); }
  @RequirePermission('real_estate.collection.write') @Post('maintenance/:id/charge') @HttpCode(200) @Input({ body: z.object({ productId: z.uuid(), amount: opt(num), date: opt(date) }) })
  charge(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: { productId: string; amount?: string | null; date?: string | null }) { return this.svc.chargeMaintenance(id, b); }

  @RequirePermission('real_estate.report.read') @Get('reports/occupancy') occupancy() { return this.svc.occupancy(); }
  @RequirePermission('real_estate.report.read') @Get('reports/arrears') @Input({ query: z.object({ asOf: date }) }) arrears(@ValidQuery() q: { asOf: string }) { return this.svc.arrears(q.asOf); }
  @RequirePermission('real_estate.report.read') @Get('reports/income') @Input({ query: z.object({ from: date, to: date }) }) income(@ValidQuery() q: { from: string; to: string }) { return this.svc.income(q.from, q.to); }
}
