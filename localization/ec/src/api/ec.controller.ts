import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, StreamableFile } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Input, ModuleCode, RequirePermission, ValidBody, ValidQuery } from '@erp/core';
import { CertificatesService } from '../application/certificates.service.js';
import { EdocumentsService } from '../application/edocuments.service.js';

const CertificateBody = z.object({ p12Base64: z.string().min(100).max(120_000).regex(/^[A-Za-z0-9+/=\s]+$/, 'Base64 inválido'), password: z.string().min(1).max(200) });
const ListQuery = z.object({
  status: z.enum(['pending', 'signed', 'sent', 'authorized', 'rejected', 'error']).optional(), docType: z.enum(['01', '04', '05', '06', '07']).optional(),
  search: z.string().max(60).optional(), sourceEntity: z.string().max(60).optional(), sourceId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
});
const ProcessBody = z.object({ resend: z.boolean().optional() }).optional();
const EmailBody = z.object({ to: z.email().optional() }).optional();

@ApiTags('ec')
@ModuleCode('loc-ec')
@Controller('ec')
export class EcController {
  constructor(private readonly certs: CertificatesService, private readonly edocs: EdocumentsService) {}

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
