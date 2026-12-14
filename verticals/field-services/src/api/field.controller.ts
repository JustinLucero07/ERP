import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, StreamableFile } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Input, ModuleCode, RequirePermission, ValidBody, ValidQuery } from '@erp/core';
import { isDateOnly } from '@erp/kernel';
import { FieldService } from '../application/field.service.js';

const date = z.string().refine(isDateOnly, 'Fecha inválida');
const dateTime = z.iso.datetime({ offset: true });
const num = z.union([z.number(), z.string()]).transform(String).pipe(z.string().regex(/^\d{1,14}(\.\d{1,6})?$/, 'Número inválido'));
const TechnicianBody = z.object({
  partyId: z.uuid().nullable().optional(), party: z.object({ idType: z.enum(['national_id', 'passport', 'foreign_id']), idNumber: z.string().trim().min(5).max(20),
    legalName: z.string().trim().min(3).max(200), email: z.email().nullable().optional() }).nullable().optional(),
  code: z.string().trim().min(1).max(20), userId: z.uuid().nullable().optional(), hourlyCost: num, skills: z.array(z.string().max(40)).max(20).optional(), isActive: z.boolean().optional(),
});
const CrewBody = z.object({ code: z.string().trim().min(1).max(20), name: z.string().trim().min(2).max(100), technicianIds: z.array(z.uuid()).max(50), isActive: z.boolean().optional() });
const ChecklistBody = z.object({ code: z.string().trim().min(1).max(20), name: z.string().trim().min(2).max(100), isActive: z.boolean().optional(),
  items: z.array(z.object({ key: z.string().trim().min(1).max(40), label: z.string().trim().min(1).max(200), required: z.boolean() })).min(1).max(100) });
const ContractBody = z.object({
  customerId: z.uuid(), siteName: z.string().trim().min(2).max(200), siteAddress: z.string().max(300).nullable().optional(), serviceProductId: z.uuid(), description: z.string().max(1000).nullable().optional(),
  frequencyUnit: z.enum(['day', 'week', 'month']), frequencyEvery: z.number().int().min(1).max(365), visitMinutes: z.number().int().min(15).max(1440).optional(),
  preferredTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(), startDate: date, endDate: date.nullable().optional(), amount: num, billingEveryMonths: z.number().int().min(1).max(12).optional(),
  nextBillingDate: date.nullable().optional(), defaultCrewId: z.uuid().nullable().optional(), checklistTemplateId: z.uuid().nullable().optional(), warehouseId: z.uuid().nullable().optional(),
  areas: z.array(z.object({ name: z.string().trim().min(1).max(100), size: num.nullable().optional(), unit: z.string().max(20).nullable().optional(), notes: z.string().max(300).nullable().optional() })).max(100).optional(),
});
const WorkOrderBody = z.object({ customerId: z.uuid(), contractId: z.uuid().nullable().optional(), siteAddress: z.string().max(300).nullable().optional(), description: z.string().trim().min(3).max(500),
  scheduledStart: dateTime, scheduledEnd: dateTime, technicianIds: z.array(z.uuid()).max(20).optional(), checklistTemplateId: z.uuid().nullable().optional(), warehouseId: z.uuid().nullable().optional() });
const AssignBody = z.object({ scheduledStart: dateTime, scheduledEnd: dateTime, technicianIds: z.array(z.uuid()).max(20) });
const CompleteBody = z.object({
  checklist: z.array(z.object({ key: z.string(), done: z.boolean(), notes: z.string().max(500).nullable().optional() })).max(100).optional(), observations: z.string().max(4000).nullable().optional(),
  laborHours: num, supplies: z.array(z.object({ productId: z.uuid(), qty: num })).max(100).optional(),
  signature: z.object({ name: z.string().trim().min(3).max(200), idNumber: z.string().max(20).nullable().optional(), image: z.string().max(400_000) }),
  extra: z.object({ productId: z.uuid(), amount: num, description: z.string().max(300).nullable().optional() }).nullable().optional(),
});
const ListQuery = z.object({ from: date.optional(), to: date.optional(), technicianId: z.uuid().optional(), status: z.string().optional(), customerId: z.uuid().optional(), contractId: z.uuid().optional() });

@ApiTags('field-services')
@ModuleCode('field-services')
@Controller('field-services')
export class FieldController {
  constructor(private readonly svc: FieldService) {}

  @RequirePermission('field_services.work_order.read') @Get('technicians') technicians() { return this.svc.listTechnicians(); }
  @RequirePermission('field_services.resource.manage') @Post('technicians') @Input({ body: TechnicianBody }) createTech(@ValidBody() b: z.infer<typeof TechnicianBody>) { return this.svc.saveTechnician(null, b); }
  @RequirePermission('field_services.resource.manage') @Put('technicians/:id') @Input({ body: TechnicianBody }) updateTech(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof TechnicianBody>) { return this.svc.saveTechnician(id, b); }
  @RequirePermission('field_services.work_order.read') @Get('crews') crews() { return this.svc.listCrews(); }
  @RequirePermission('field_services.resource.manage') @Post('crews') @Input({ body: CrewBody }) createCrew(@ValidBody() b: z.infer<typeof CrewBody>) { return this.svc.saveCrew(null, b); }
  @RequirePermission('field_services.resource.manage') @Put('crews/:id') @Input({ body: CrewBody }) updateCrew(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof CrewBody>) { return this.svc.saveCrew(id, b); }
  @RequirePermission('field_services.work_order.read') @Get('checklists') checklists() { return this.svc.listChecklists(); }
  @RequirePermission('field_services.resource.manage') @Post('checklists') @Input({ body: ChecklistBody }) createChecklist(@ValidBody() b: z.infer<typeof ChecklistBody>) { return this.svc.saveChecklist(null, b); }
  @RequirePermission('field_services.resource.manage') @Put('checklists/:id') @Input({ body: ChecklistBody }) updateChecklist(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof ChecklistBody>) { return this.svc.saveChecklist(id, b); }

  @RequirePermission('field_services.contract.read') @Get('contracts') @Input({ query: z.object({ status: z.string().optional(), customerId: z.uuid().optional() }) })
  contracts(@ValidQuery() q: { status?: string; customerId?: string }) { return this.svc.listContracts(q); }
  @RequirePermission('field_services.contract.read') @Get('contracts/:id') contract(@Param('id', ParseUUIDPipe) id: string) { return this.svc.getContract(id); }
  @RequirePermission('field_services.contract.write') @Post('contracts') @Input({ body: ContractBody }) createContract(@ValidBody() b: z.infer<typeof ContractBody>) { return this.svc.saveContract(null, b); }
  @RequirePermission('field_services.contract.write') @Put('contracts/:id') @Input({ body: ContractBody }) updateContract(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof ContractBody>) { return this.svc.saveContract(id, b); }
  @RequirePermission('field_services.contract.write') @Post('contracts/:id/status') @HttpCode(200) @Input({ body: z.object({ status: z.enum(['active', 'suspended', 'ended']) }) })
  status(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: { status: 'active' | 'suspended' | 'ended' }) { return this.svc.setContractStatus(id, b.status); }
  @RequirePermission('field_services.work_order.schedule') @Post('contracts/:id/schedule') @HttpCode(200) @Input({ body: z.object({ until: date }) })
  schedule(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: { until: string }) { return this.svc.schedule(id, b.until); }
  @RequirePermission('field_services.billing.run') @Post('billing/run') @HttpCode(200) @Input({ body: z.object({ date, issue: z.boolean().optional() }) })
  billing(@ValidBody() b: { date: string; issue?: boolean }) { return this.svc.runBilling(b.date, { issue: b.issue }); }

  @RequirePermission('field_services.work_order.read') @Get('work-orders') @Input({ query: ListQuery }) workOrders(@ValidQuery() q: z.infer<typeof ListQuery>) { return this.svc.listWorkOrders(q); }
  @RequirePermission('field_services.work_order.read') @Get('work-orders/:id') workOrder(@Param('id', ParseUUIDPipe) id: string) { return this.svc.getWorkOrder(id); }
  @RequirePermission('field_services.work_order.schedule') @Post('work-orders') @Input({ body: WorkOrderBody }) createWo(@ValidBody() b: z.infer<typeof WorkOrderBody>) { return this.svc.createWorkOrder(b); }
  @RequirePermission('field_services.work_order.schedule') @Post('work-orders/:id/assign') @HttpCode(200) @Input({ body: AssignBody })
  assign(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof AssignBody>) { return this.svc.assign(id, b); }
  @RequirePermission('field_services.work_order.execute') @Post('work-orders/:id/start') @HttpCode(200) start(@Param('id', ParseUUIDPipe) id: string) { return this.svc.start(id); }
  @RequirePermission('field_services.work_order.read') @Get('work-orders/:id/certificate')
  async certificate(@Param('id', ParseUUIDPipe) id: string) {
    const pdf = await this.svc.certificatePdf(id);
    return new StreamableFile(pdf, { type: 'application/pdf', disposition: 'inline; filename="certificado.pdf"', length: pdf.length });
  }
  @RequirePermission('field_services.work_order.execute') @Post('work-orders/:id/complete') @HttpCode(200) @Input({ body: CompleteBody })
  complete(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof CompleteBody>) { return this.svc.complete(id, b); }
  @RequirePermission('field_services.work_order.schedule') @Post('work-orders/:id/cancel') @HttpCode(200) @Input({ body: z.object({ reason: z.string().trim().min(3).max(300) }) })
  cancel(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: { reason: string }) { return this.svc.cancel(id, b.reason); }

  /** Mobile app: the logged-in technician's orders of a day. Photos go through POST /attachments (entity field_services.work_order). */
  @RequirePermission('field_services.work_order.read') @Get('mobile/my-orders') @Input({ query: z.object({ date: date.optional() }) })
  myOrders(@ValidQuery() q: { date?: string }) { return this.svc.myOrders(q.date); }

  @RequirePermission('field_services.report.read') @Get('reports/profitability') @Input({ query: z.object({ from: date, to: date }) })
  profitability(@ValidQuery() q: { from: string; to: string }) { return this.svc.profitability(q.from, q.to); }
}
