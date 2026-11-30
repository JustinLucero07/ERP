import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Input, ModuleCode, RequirePermission, ValidBody, ValidQuery } from '@erp/core';
import { isDateOnly } from '@erp/kernel';
import { ProductionService } from '../application/production.service.js';

const date = z.string().refine(isDateOnly, 'Fecha inválida');
const num = z.union([z.number(), z.string()]).transform(String).pipe(z.string().regex(/^-?\d{1,14}(\.\d{1,6})?$/, 'Número inválido'));
const positive = num.refine((v) => Number(v) > 0, 'Debe ser mayor que cero');
const BomBody = z.object({
  productId: z.uuid(), code: z.string().trim().min(1).max(30), name: z.string().trim().min(2).max(200), baseQty: positive, expectedYieldPct: num.optional(), laborCost: num.optional(),
  overheadPct: num.optional(), overheadPerUnit: num.optional(), shelfLifeDays: z.number().int().min(1).max(36500).nullable().optional(), instructions: z.string().max(5000).nullable().optional(),
  isDefault: z.boolean().optional(), isActive: z.boolean().optional(),
  lines: z.array(z.object({ componentId: z.uuid(), kind: z.enum(['material', 'packaging']), mode: z.enum(['qty', 'pct']), qty: positive, scrapPct: num.optional(), notes: z.string().max(300).nullable().optional() })).min(1).max(200),
});
const SpecBody = z.object({ productId: z.uuid(), parameter: z.string().trim().min(1).max(80), unit: z.string().max(20).nullable().optional(), minValue: num.nullable().optional(),
  maxValue: num.nullable().optional(), target: num.nullable().optional(), method: z.string().max(200).nullable().optional(), required: z.boolean().optional(), sortOrder: z.number().int().optional(), isActive: z.boolean().optional() });
const OrderBody = z.object({ bomId: z.uuid(), plannedQty: positive, sourceWarehouseId: z.uuid(), outputWarehouseId: z.uuid(), plannedDate: date, notes: z.string().max(1000).nullable().optional() });
const OrderUpdateBody = OrderBody.omit({ bomId: true });
const QualityBody = z.object({ results: z.array(z.object({ specId: z.uuid(), value: num })).min(1).max(100) });
const CompleteBody = z.object({ actualQty: positive, completedDate: date, lotCode: z.string().trim().max(60).nullable().optional(), lotExpiry: date.nullable().optional(),
  lines: z.array(z.object({ lineId: z.uuid(), actualQty: num })).max(200).optional() });
const ReasonBody = z.object({ reason: z.string().trim().min(3).max(500) });
const RegistrationBody = z.object({ productId: z.uuid(), number: z.string().trim().min(2).max(60), authority: z.string().trim().min(2).max(120), issuedDate: date.nullable().optional(),
  expiryDate: date, notes: z.string().max(500).nullable().optional() });

@ApiTags('manufacturing')
@ModuleCode('manufacturing')
@Controller('manufacturing')
export class ManufacturingController {
  constructor(private readonly svc: ProductionService) {}

  @RequirePermission('manufacturing.bom.read') @Get('boms') boms() { return this.svc.listBoms(); }
  @RequirePermission('manufacturing.bom.read') @Get('boms/:id') bom(@Param('id', ParseUUIDPipe) id: string) { return this.svc.getBom(id); }
  @RequirePermission('manufacturing.bom.write') @Post('boms') @Input({ body: BomBody }) createBom(@ValidBody() b: z.infer<typeof BomBody>) { return this.svc.saveBom(null, b); }
  @RequirePermission('manufacturing.bom.write') @Put('boms/:id') @Input({ body: BomBody }) updateBom(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof BomBody>) { return this.svc.saveBom(id, b); }
  @RequirePermission('manufacturing.bom.read') @Get('boms/:id/requirements') @Input({ query: z.object({ qty: positive, warehouseId: z.uuid().optional() }) })
  requirements(@Param('id', ParseUUIDPipe) id: string, @ValidQuery() q: { qty: string; warehouseId?: string }) { return this.svc.requirements(id, q.qty, q.warehouseId); }

  @RequirePermission('manufacturing.bom.read') @Get('quality-specs') @Input({ query: z.object({ productId: z.uuid().optional() }) }) specs(@ValidQuery() q: { productId?: string }) { return this.svc.listSpecs(q.productId); }
  @RequirePermission('manufacturing.bom.write') @Post('quality-specs') @Input({ body: SpecBody }) createSpec(@ValidBody() b: z.infer<typeof SpecBody>) { return this.svc.saveSpec(null, b); }
  @RequirePermission('manufacturing.bom.write') @Put('quality-specs/:id') @Input({ body: SpecBody }) updateSpec(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof SpecBody>) { return this.svc.saveSpec(id, b); }

  @RequirePermission('manufacturing.order.read') @Get('orders') @Input({ query: z.object({ status: z.string().optional(), productId: z.uuid().optional(), from: date.optional(), to: date.optional() }) })
  orders(@ValidQuery() q: { status?: string; productId?: string; from?: string; to?: string }) { return this.svc.listOrders(q); }
  @RequirePermission('manufacturing.order.read') @Get('orders/:id') order(@Param('id', ParseUUIDPipe) id: string) { return this.svc.getOrder(id); }
  @RequirePermission('manufacturing.order.read') @Get('orders/:id/shortages') shortages(@Param('id', ParseUUIDPipe) id: string) { return this.svc.shortages(id); }
  @RequirePermission('manufacturing.order.write') @Post('orders') @Input({ body: OrderBody }) createOrder(@ValidBody() b: z.infer<typeof OrderBody>) { return this.svc.createOrder(b); }
  @RequirePermission('manufacturing.order.write') @Put('orders/:id') @Input({ body: OrderUpdateBody }) updateOrder(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof OrderUpdateBody>) { return this.svc.updateOrder(id, b); }
  @RequirePermission('manufacturing.order.write') @Post('orders/:id/release') @HttpCode(200) release(@Param('id', ParseUUIDPipe) id: string) { return this.svc.release(id); }
  @RequirePermission('manufacturing.quality.write') @Post('orders/:id/quality') @HttpCode(200) @Input({ body: QualityBody })
  quality(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof QualityBody>) { return this.svc.recordQuality(id, b.results); }
  @RequirePermission('manufacturing.quality.waive') @Post('orders/:id/quality/waive') @HttpCode(200) @Input({ body: ReasonBody })
  waive(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof ReasonBody>) { return this.svc.waiveQuality(id, b.reason); }
  @RequirePermission('manufacturing.order.post') @Post('orders/:id/complete') @HttpCode(200) @Input({ body: CompleteBody })
  complete(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof CompleteBody>) { return this.svc.complete(id, b); }
  @RequirePermission('manufacturing.order.write') @Post('orders/:id/cancel') @HttpCode(200) cancel(@Param('id', ParseUUIDPipe) id: string) { return this.svc.cancel(id); }
  @RequirePermission('manufacturing.order.post') @Post('orders/:id/void') @HttpCode(200) @Input({ body: ReasonBody })
  voidOrder(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof ReasonBody>) { return this.svc.voidOrder(id, b.reason); }

  @RequirePermission('manufacturing.order.read') @Get('trace') @Input({ query: z.object({ productId: z.uuid(), lot: z.string().trim().min(1).max(60) }) })
  trace(@ValidQuery() q: { productId: string; lot: string }) { return this.svc.trace(q.productId, q.lot); }
  @RequirePermission('manufacturing.order.read') @Get('reports/yield') @Input({ query: z.object({ from: date, to: date }) })
  yieldReport(@ValidQuery() q: { from: string; to: string }) { return this.svc.yieldReport(q.from, q.to); }

  @RequirePermission('manufacturing.bom.read') @Get('registrations') @Input({ query: z.object({ expiringWithin: z.coerce.number().int().min(0).max(3650).optional() }) })
  registrations(@ValidQuery() q: { expiringWithin?: number }) { return this.svc.listRegistrations(q.expiringWithin); }
  @RequirePermission('manufacturing.bom.write') @Post('registrations') @Input({ body: RegistrationBody }) createRegistration(@ValidBody() b: z.infer<typeof RegistrationBody>) { return this.svc.saveRegistration(null, b); }
  @RequirePermission('manufacturing.bom.write') @Put('registrations/:id') @Input({ body: RegistrationBody })
  updateRegistration(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof RegistrationBody>) { return this.svc.saveRegistration(id, b); }
}
