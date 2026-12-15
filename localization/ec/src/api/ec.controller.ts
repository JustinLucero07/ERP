import { Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, StreamableFile } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { DbService, Input, ModuleCode, RequirePermission, TenantLevel, ValidBody, ValidQuery } from '@erp/core';
import { DomainError } from '@erp/kernel';
import { RucLookupService } from '../application/ruc-lookup.service.js';
import { ReceivedDocumentsService } from '../application/incoming.service.js';
import { type ObligationCode, TaxCalendarService } from '../application/tax-calendar.service.js';
import { CertificatesService } from '../application/certificates.service.js';
import { EdocumentsService } from '../application/edocuments.service.js';
import { WaybillsService } from '../application/waybills.service.js';
import { FilingsService } from '../application/filings.service.js';

const CertificateBody = z.object({ p12Base64: z.string().min(100).max(120_000).regex(/^[A-Za-z0-9+/=\s]+$/, 'Base64 inválido'), password: z.string().min(1).max(200) });
const ListQuery = z.object({
  status: z.enum(['pending', 'signed', 'sent', 'authorized', 'rejected', 'error']).optional(), docType: z.enum(['01', '03', '04', '05', '06', '07']).optional(), annulment: z.enum(['pending', 'annulled', 'rejected']).optional(),
  search: z.string().max(60).optional(), sourceEntity: z.string().max(60).optional(), sourceId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
});
const ProcessBody = z.object({ resend: z.boolean().optional() }).optional();
const AnnulmentBody = z.object({ status: z.enum(['annulled', 'rejected']), note: z.string().trim().max(300).nullable().optional() });
const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha inválida');
const qty = z.union([z.number(), z.string()]).transform(String).refine((v) => /^\d+(\.\d{1,6})?$/.test(v) && Number(v) > 0, 'Cantidad inválida');
const WaybillBody = z.object({
  branchId: z.uuid(), issueDate: dateOnly, startDate: dateOnly, endDate: dateOnly, departureAddress: z.string().trim().min(3).max(300),
  carrier: z.object({ partyId: z.uuid().nullable().optional(), idType: z.enum(['tax_id', 'national_id', 'passport', 'foreign_id']), idNumber: z.string().trim().min(5).max(20),
    name: z.string().trim().min(2).max(300), plate: z.string().trim().min(3).max(20) }),
  sourceKind: z.enum(['manual', 'delivery', 'invoice']).optional(), sourceId: z.uuid().nullable().optional(), notes: z.string().max(300).nullable().optional(),
  recipients: z.array(z.object({
    partyId: z.uuid().nullable().optional(), idNumber: z.string().trim().min(5).max(20), name: z.string().trim().min(2).max(300), address: z.string().trim().min(3).max(300),
    reason: z.string().trim().min(3).max(300), route: z.string().max(300).nullable().optional(), destEstablishment: z.string().regex(/^\d{3}$/).nullable().optional(),
    support: z.object({ number: z.string().regex(/^\d{3}-\d{3}-\d{9}$/, 'Formato 001-001-000000001'), date: dateOnly, authorization: z.string().max(49).nullable().optional() }).nullable().optional(),
    lines: z.array(z.object({ productId: z.uuid().nullable().optional(), code: z.string().max(25).nullable().optional(), auxCode: z.string().max(25).nullable().optional(),
      description: z.string().trim().min(1).max(300), qty })).min(1).max(200),
  })).min(1).max(20),
});
const WaybillQuery = z.object({ status: z.enum(['draft', 'posted', 'voided']).optional(), search: z.string().max(60).optional() });
const PrefillQuery = z.object({ deliveryId: z.uuid().optional(), invoiceId: z.uuid().optional() }).refine((q) => q.deliveryId || q.invoiceId, 'Indique deliveryId o invoiceId');
const VoidBody = z.object({ reason: z.string().trim().min(3).max(300) });
const Period = z.object({ year: z.coerce.number().int().min(2020).max(2100), month: z.coerce.number().int().min(1).max(12),
  electronicSales: z.enum(['true', 'false']).optional() });
const Year = z.object({ year: z.coerce.number().int().min(2020).max(2100) });
const ReceivedBody = z.object({ text: z.string().min(49).max(5_000_000) });
const Month = z.object({ year: z.coerce.number().int().min(2020).max(2100), month: z.coerce.number().int().min(1).max(12) });
const FiledBody = z.object({ code: z.enum(['104', '103', 'ats']), period: z.string().regex(/^\d{4}-\d{2}$/), reference: z.string().trim().max(60).nullable().optional() });
const EmailBody = z.object({ to: z.email().optional() }).optional();

@ApiTags('ec')
@ModuleCode('loc-ec')
@Controller('ec')
export class EcController {
  constructor(private readonly certs: CertificatesService, private readonly edocs: EdocumentsService, private readonly waybills: WaybillsService, private readonly filings: FilingsService,
    private readonly taxes: TaxCalendarService, private readonly received: ReceivedDocumentsService) {}

  /** Phase 10c: the SRI report of received documents compared with the registered purchases. */
  @RequirePermission('ec.filing.read') @Post('received/compare') @HttpCode(200) @Input({ body: ReceivedBody })
  compareReceived(@ValidBody() b: z.infer<typeof ReceivedBody>) { return this.received.compare(b.text); }

  // semáforo tributario (Phase 10b)
  @RequirePermission('ec.filing.read') @Get('tax-calendar') @Input({ query: Month }) taxCalendar(@ValidQuery() q: z.infer<typeof Month>) { return this.taxes.month(q.year, q.month); }
  @RequirePermission('ec.filing.read') @Post('tax-calendar/filed') @HttpCode(204) @Input({ body: FiledBody })
  async filed(@ValidBody() b: z.infer<typeof FiledBody>) { await this.taxes.markFiled(b.code, b.period, b.reference ?? null); }
  @RequirePermission('ec.filing.read') @Delete('tax-calendar/filed/:code/:period') @HttpCode(204)
  async unfiled(@Param('code') code: string, @Param('period') period: string) {
    if (!['104', '103', 'ats'].includes(code) || !/^\d{4}-\d{2}$/.test(period)) throw new DomainError('VALIDATION', 'Obligación o período inválido', 'validation');
    await this.taxes.unmarkFiled(code as ObligationCode, period);
  }

  // ----- anexos y declaraciones -----
  @RequirePermission('ec.filing.read') @Get('filings/ats') @Input({ query: Period })
  async ats(@ValidQuery() q: z.infer<typeof Period>) {
    const { xml: _xml, ...rest } = await this.filings.atsData(q.year, q.month, { includeElectronicSales: q.electronicSales !== 'false' });
    return rest;
  }
  @RequirePermission('ec.filing.read') @Get('filings/ats/file') @Input({ query: Period })
  async atsFile(@ValidQuery() q: z.infer<typeof Period>) {
    const f = await this.filings.atsZip(q.year, q.month, { includeElectronicSales: q.electronicSales !== 'false' });
    return new StreamableFile(f.body, { type: 'application/zip', disposition: `attachment; filename="${f.fileName}"`, length: f.body.length });
  }
  @RequirePermission('ec.filing.read') @Get('filings/rdep') @Input({ query: Year }) rdepPreview(@ValidQuery() q: z.infer<typeof Year>) { return this.filings.rdepPreview(q.year); }
  @RequirePermission('ec.filing.read') @Get('filings/rdep/file') @Input({ query: Year })
  async rdepFile(@ValidQuery() q: z.infer<typeof Year>) {
    const f = await this.filings.rdep(q.year);
    return new StreamableFile(f.body, { type: 'application/xml', disposition: `attachment; filename="${f.fileName}"`, length: f.body.length });
  }
  @RequirePermission('ec.filing.read') @Get('filings/form107/:employeeId') @Input({ query: Year })
  async form107(@Param('employeeId', ParseUUIDPipe) employeeId: string, @ValidQuery() q: z.infer<typeof Year>) {
    const pdf = await this.filings.form107(q.year, employeeId);
    return new StreamableFile(pdf, { type: 'application/pdf', disposition: `inline; filename="formulario-107-${q.year}.pdf"`, length: pdf.length });
  }
  @RequirePermission('ec.filing.read') @Get('filings/declarations') @Input({ query: Period })
  declarations(@ValidQuery() q: z.infer<typeof Period>) { return this.filings.declarations(q.year, q.month); }

  // ----- guías de remisión -----
  @RequirePermission('ec.waybill.read') @Get('waybills') @Input({ query: WaybillQuery }) listWaybills(@ValidQuery() q: z.infer<typeof WaybillQuery>) { return this.waybills.list(q); }
  @RequirePermission('ec.waybill.write') @Get('waybills/prefill') @Input({ query: PrefillQuery })
  prefill(@ValidQuery() q: z.infer<typeof PrefillQuery>) { return this.waybills.prefill(q.deliveryId ? { deliveryId: q.deliveryId } : { invoiceId: q.invoiceId! }); }
  @RequirePermission('ec.waybill.read') @Get('waybills/:id') getWaybill(@Param('id', ParseUUIDPipe) id: string) { return this.waybills.get(id); }
  @RequirePermission('ec.waybill.write') @Post('waybills') @Input({ body: WaybillBody }) createWaybill(@ValidBody() b: z.infer<typeof WaybillBody>) { return this.waybills.save(null, b); }
  @RequirePermission('ec.waybill.write') @Put('waybills/:id') @Input({ body: WaybillBody })
  updateWaybill(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof WaybillBody>) { return this.waybills.save(id, b); }
  @RequirePermission('ec.waybill.write') @Post('waybills/:id/issue') @HttpCode(200) issueWaybill(@Param('id', ParseUUIDPipe) id: string) { return this.waybills.issue(id); }
  @RequirePermission('ec.waybill.write') @Post('waybills/:id/void') @HttpCode(200) @Input({ body: VoidBody })
  voidWaybill(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof VoidBody>) { return this.waybills.void(id, b.reason); }

  @RequirePermission('ec.document.read') @Get('certificate') certificate() { return this.certs.get(); }
  @RequirePermission('ec.certificate.manage') @Put('certificate') @Input({ body: CertificateBody })
  upload(@ValidBody() b: z.infer<typeof CertificateBody>) { return this.certs.upload({ p12Base64: b.p12Base64.replace(/\s/g, ''), password: b.password }); }

  @RequirePermission('ec.document.read') @Get('documents') @Input({ query: ListQuery })
  list(@ValidQuery() q: z.infer<typeof ListQuery>) { return this.edocs.list(q); }
  @RequirePermission('ec.document.read') @Get('documents/summary') summary() { return this.edocs.summary(); }
  @RequirePermission('ec.document.read') @Get('documents/:id') get(@Param('id', ParseUUIDPipe) id: string) { return this.edocs.get(id); }

  @RequirePermission('ec.document.manage') @Post('documents/:id/process') @HttpCode(200) @Input({ body: ProcessBody })
  async process(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof ProcessBody>) {
    const outcome = await this.edocs.process(id, { resend: b?.resend ?? true });
    return { outcome, document: await this.edocs.get(id) };
  }

  @RequirePermission('ec.document.manage') @Post('documents/:id/annulment') @HttpCode(200) @Input({ body: AnnulmentBody })
  annulment(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof AnnulmentBody>) { return this.edocs.resolveAnnulment(id, b.status, b.note ?? null); }

  @RequirePermission('ec.document.manage') @Post('documents/:id/email') @HttpCode(200) @Input({ body: EmailBody })
  email(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof EmailBody>) { return this.edocs.email(id, b?.to); }

  @RequirePermission('ec.document.read') @Get('documents/:id/xml')
  async xml(@Param('id', ParseUUIDPipe) id: string) {
    const f = await this.edocs.xml(id);
    return new StreamableFile(f.body, { type: 'application/xml', disposition: `attachment; filename="${f.filename}"`, length: f.body.length });
  }

  @RequirePermission('ec.document.read') @Get('documents/:id/ride')
  async ride(@Param('id', ParseUUIDPipe) id: string) {
    const pdf = await this.edocs.ride(id);
    return new StreamableFile(pdf, { type: 'application/pdf', disposition: 'inline; filename="ride.pdf"', length: pdf.length });
  }
}

/** RUC lookup for the setup wizard: used before the company exists (tenant level), by tenant administrators. */
@ApiTags('ec')
@Controller('ec')
export class EcSetupController {
  constructor(private readonly ruc: RucLookupService, private readonly db: DbService) {}
  @TenantLevel() @Get('ruc/:ruc')
  lookup(@Param('ruc') ruc: string) {
    if (!this.db.ctx.isTenantAdmin) throw new DomainError('FORBIDDEN', 'Solo el administrador general crea empresas', 'forbidden');
    return this.ruc.lookup(ruc.replace(/\D/g, '').slice(0, 13));
  }
}
