import { Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, Res, StreamableFile } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { DomainError, isDateOnly } from '@erp/kernel';
import { Input, RequirePermission, TenantLevel, ValidBody, ValidQuery } from '../platform/http/decorators.js';
import { ModuleActivationService } from '../platform/modules/module-activation.service.js';
import { DbService } from '../platform/db/db.service.js';
import { PermissionService } from '../platform/security/permission.service.js';
import { AttachmentsService } from './attachments.service.js';
import { CUSTOM_FIELD_TYPES } from './custom-fields.schema.js';
import { CustomFieldsService } from './custom-fields.service.js';
import { EntityRegistry } from './entity-registry.js';
import { NotificationsService } from './notifications.service.js';
import { NumberingService } from './numbering.service.js';
import { RuleActionSchema } from './rules-engine.js';
import { RulesService } from './rules.service.js';
import { TemplatesService } from './templates.service.js';
import { WorkflowService } from './workflow.service.js';

const entityCode = z.string().regex(/^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/);
const smallCode = z.string().trim().min(1).max(40).regex(/^[A-Za-z0-9._-]+$/);
const label = z.record(z.string(), z.string().max(100)).refine((l) => Boolean(l.es), 'Indique al menos la etiqueta en español');
const date = z.string().refine(isDateOnly, 'Fecha inválida');

const CustomFieldBody = z.object({
  entity: entityCode, key: z.string().regex(/^[a-z][a-z0-9_]{0,49}$/, 'Minúsculas, números y guion bajo; empieza con letra'),
  label, type: z.enum(CUSTOM_FIELD_TYPES), required: z.boolean().optional(), defaultValue: z.unknown().optional(),
  options: z.array(z.object({ value: z.string().min(1).max(50), label: z.string().min(1).max(100) })).max(200).optional(),
  validation: z.object({ min: z.number().optional(), max: z.number().optional(), maxLength: z.number().int().positive().max(10_000).optional(), pattern: z.string().max(200).optional() }).optional(),
  relationEntity: entityCode.nullable().optional(), groupName: z.string().max(60).nullable().optional(), sortOrder: z.number().int().optional(),
  visibleInList: z.boolean().optional(), filterable: z.boolean().optional(), isActive: z.boolean().optional(),
});
const UpdateCustomFieldBody = CustomFieldBody.omit({ entity: true, key: true, type: true }).partial().extend({ version: z.number().int().optional() });
const EntityQuery = z.object({ entity: entityCode.optional() });

const DocTypeBody = z.object({ entity: entityCode, code: smallCode, name: z.string().trim().min(1).max(100), settings: z.record(z.string(), z.unknown()).optional() });
const UpdateDocTypeBody = z.object({ name: z.string().trim().min(1).max(100).optional(), isActive: z.boolean().optional(), defaultTemplateId: z.uuid().nullable().optional(), version: z.number().int().optional() });
const SeriesBody = z.object({
  branchId: z.uuid().nullable().optional(), code: smallCode, emissionPoint: z.string().regex(/^\d{3}$/, 'Tres dígitos').nullable().optional(),
  pattern: z.string().min(1).max(60), nextNumber: z.number().int().positive().optional(), rangeEnd: z.number().int().positive().nullable().optional(),
  gapless: z.boolean().optional(), isDefault: z.boolean().optional(), isActive: z.boolean().optional(), validFrom: date.nullable().optional(), validTo: date.nullable().optional(),
});
const PreviewBody = z.object({ date: date.optional() }).optional();

const RuleBody = z.object({
  entity: entityCode, trigger: z.string().regex(/^(before_save|before_transition:[a-z0-9_]+|after_transition:[a-z0-9_]+)$/),
  name: z.string().trim().min(2).max(120), description: z.string().max(500).nullable().optional(), condition: z.unknown().optional(),
  actions: z.array(RuleActionSchema).min(1).max(20), priority: z.number().int().min(0).max(10_000).optional(),
  stopProcessing: z.boolean().optional(), isActive: z.boolean().optional(),
});
const UpdateRuleBody = RuleBody.omit({ entity: true }).partial().extend({ version: z.number().int().optional() });
const RuleTestBody = z.object({ recordId: z.uuid().optional(), data: z.record(z.string(), z.unknown()).optional() });

const WorkflowBody = z.object({ entity: entityCode, code: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/), name: z.string().trim().min(2).max(100), appliesWhen: z.unknown().optional(), definition: z.unknown() });
const UpdateWorkflowBody = z.object({ name: z.string().trim().min(2).max(100).optional(), appliesWhen: z.unknown().optional(), definition: z.unknown().optional(), version: z.number().int().optional() });
const TransitionBody = z.object({ comment: z.string().max(1000).optional() }).optional();
const DecisionBody = z.object({ comment: z.string().max(1000).optional() }).optional();

const paper = z.object({ size: z.enum(['A4', 'Letter', 'A5']), orientation: z.enum(['portrait', 'landscape']) });
const TemplateBody = z.object({
  entity: entityCode, code: smallCode, name: z.string().trim().min(1).max(100), content: z.string().min(1).max(200_000),
  css: z.string().max(100_000).optional(), paper: paper.optional(), documentTypeId: z.uuid().nullable().optional(), isDefault: z.boolean().optional(),
});
const UpdateTemplateBody = TemplateBody.omit({ entity: true, code: true }).partial().extend({ version: z.number().int().optional() });
const PreviewTemplateBody = z.object({ recordId: z.uuid().optional(), format: z.enum(['html', 'pdf']).default('html'), content: z.string().max(200_000).optional(), css: z.string().max(100_000).optional() });
const NotificationsQuery = z.object({ unread: z.enum(['true', 'false']).transform((v) => v === 'true').optional() });

interface RawReq { body?: unknown; headers: Record<string, string | string[] | undefined> }

@ApiTags('metadata')
@Controller()
export class MetadataController {
  constructor(
    private readonly db: DbService,
    private readonly entities: EntityRegistry,
    private readonly activation: ModuleActivationService,
    private readonly permissions: PermissionService,
    private readonly customFields: CustomFieldsService,
    private readonly numbering: NumberingService,
    private readonly rules: RulesService,
    private readonly workflows: WorkflowService,
    private readonly templates: TemplatesService,
    private readonly attachments: AttachmentsService,
    private readonly notifications: NotificationsService,
  ) {}

  // ---------- entity metadata (drives generated forms) ----------
  @TenantLevel() @Get('meta/entities/:entity')
  async entity(@Param('entity') entity: string) {
    const def = await this.entityFor(entity, 'read');
    const [customFields, workflows] = [await this.customFields.forEntity(entity), await this.workflows.listDefs(entity)];
    return {
      entity: def.entity, label: def.label, module: def.moduleCode, fields: def.fields,
      customFields: customFields.filter((f) => f.isActive),
      workflow: workflows.find((w) => w.isActive) ? { id: workflows.find((w) => w.isActive)!.id, name: workflows.find((w) => w.isActive)!.name } : null,
      effects: Object.keys(def.effects ?? {}),
      canWrite: await this.permissions.can(def.writePermission),
    };
  }

  // ---------- custom fields ----------
  @RequirePermission('core.custom_field.manage') @Get('custom-fields') @Input({ query: EntityQuery })
  listCustomFields(@ValidQuery() q: z.infer<typeof EntityQuery>) { return this.customFields.list(q.entity); }

  @RequirePermission('core.custom_field.manage') @Post('custom-fields') @Input({ body: CustomFieldBody })
  createCustomField(@ValidBody() b: z.infer<typeof CustomFieldBody>) { return this.customFields.create(b); }

  @RequirePermission('core.custom_field.manage') @Patch('custom-fields/:id') @Input({ body: UpdateCustomFieldBody })
  updateCustomField(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof UpdateCustomFieldBody>) { return this.customFields.update(id, b); }

  // ---------- document types & series ----------
  @RequirePermission('core.document_type.read') @Get('document-types')
  docTypes() { return this.numbering.listTypes(); }

  @RequirePermission('core.document_type.manage') @Post('document-types') @Input({ body: DocTypeBody })
  createDocType(@ValidBody() b: z.infer<typeof DocTypeBody>) { return this.numbering.createType(b); }

  @RequirePermission('core.document_type.manage') @Patch('document-types/:id') @Input({ body: UpdateDocTypeBody })
  updateDocType(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof UpdateDocTypeBody>) { return this.numbering.updateType(id, b); }

  @RequirePermission('core.document_type.manage') @Post('document-types/:id/series') @Input({ body: SeriesBody })
  createSeries(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof SeriesBody>) { return this.numbering.createSeries(id, b); }

  @RequirePermission('core.document_type.manage') @Patch('document-series/:id') @Input({ body: SeriesBody.partial().extend({ version: z.number().int().optional() }) })
  updateSeries(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: Record<string, unknown>) { return this.numbering.updateSeries(id, b); }

  @RequirePermission('core.document_type.read') @Post('document-series/:id/preview') @HttpCode(200) @Input({ body: PreviewBody })
  previewSeries(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof PreviewBody>) { return this.numbering.preview(id, b?.date); }

  // ---------- rules ----------
  @RequirePermission('core.rule.manage') @Get('rules') @Input({ query: EntityQuery })
  listRules(@ValidQuery() q: z.infer<typeof EntityQuery>) { return this.rules.list(q.entity); }

  @RequirePermission('core.rule.manage') @Get('rules/:id')
  getRule(@Param('id', ParseUUIDPipe) id: string) { return this.rules.get(id); }

  @RequirePermission('core.rule.manage') @Post('rules') @Input({ body: RuleBody })
  createRule(@ValidBody() b: z.infer<typeof RuleBody>) { return this.rules.create(b); }

  @RequirePermission('core.rule.manage') @Patch('rules/:id') @Input({ body: UpdateRuleBody })
  updateRule(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof UpdateRuleBody>) { return this.rules.update(id, b); }

  @RequirePermission('core.rule.manage') @Delete('rules/:id') @HttpCode(204)
  async deleteRule(@Param('id', ParseUUIDPipe) id: string) { await this.rules.remove(id); }

  @RequirePermission('core.rule.manage') @Post('rules/:id/test') @HttpCode(200) @Input({ body: RuleTestBody })
  testRule(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof RuleTestBody>) { return this.rules.test(id, b); }

  // ---------- workflows ----------
  @RequirePermission('core.workflow.manage') @Get('workflows') @Input({ query: EntityQuery })
  listWorkflows(@ValidQuery() q: z.infer<typeof EntityQuery>) { return this.workflows.listDefs(q.entity); }

  @RequirePermission('core.workflow.manage') @Get('workflows/:id')
  getWorkflow(@Param('id', ParseUUIDPipe) id: string) { return this.workflows.getDef(id); }

  @RequirePermission('core.workflow.manage') @Post('workflows') @Input({ body: WorkflowBody })
  createWorkflow(@ValidBody() b: z.infer<typeof WorkflowBody>) { return this.workflows.createDef(b); }

  @RequirePermission('core.workflow.manage') @Put('workflows/:id') @Input({ body: UpdateWorkflowBody })
  updateWorkflow(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof UpdateWorkflowBody>) { return this.workflows.updateDef(id, b); }

  @RequirePermission('core.workflow.manage') @Post('workflows/:id/activate') @HttpCode(200)
  activateWorkflow(@Param('id', ParseUUIDPipe) id: string) { return this.workflows.setActive(id, true); }

  @RequirePermission('core.workflow.manage') @Post('workflows/:id/deactivate') @HttpCode(200)
  deactivateWorkflow(@Param('id', ParseUUIDPipe) id: string) { return this.workflows.setActive(id, false); }

  // ---------- generic record endpoints (any registered entity) ----------
  @TenantLevel() @Get('records/:entity/:id/workflow')
  async recordWorkflow(@Param('entity') entity: string, @Param('id', ParseUUIDPipe) id: string) {
    await this.entityFor(entity, 'read');
    return this.workflows.status(entity, id);
  }

  @TenantLevel() @Post('records/:entity/:id/transitions/:code') @HttpCode(200) @Input({ body: TransitionBody })
  async runTransition(@Param('entity') entity: string, @Param('id', ParseUUIDPipe) id: string, @Param('code') code: string, @ValidBody() b: z.infer<typeof TransitionBody>) {
    await this.entityFor(entity, 'write');
    return this.workflows.transition(entity, id, code, b?.comment);
  }

  @TenantLevel() @Get('records/:entity/:id/attachments')
  async listAttachments(@Param('entity') entity: string, @Param('id', ParseUUIDPipe) id: string) {
    await this.entityFor(entity, 'read');
    return this.attachments.list(entity, id);
  }

  /** Raw upload: body = file bytes (Content-Type: application/octet-stream), ?filename=…&mime=… */
  @TenantLevel() @Post('records/:entity/:id/attachments')
  async upload(@Param('entity') entity: string, @Param('id', ParseUUIDPipe) id: string, @Query('filename') filename: string, @Query('mime') mime: string, @Req() req: RawReq) {
    await this.entityFor(entity, 'write');
    if (!Buffer.isBuffer(req.body)) throw new DomainError('UPLOAD_FORMAT', 'Envíe el archivo con Content-Type: application/octet-stream', 'validation');
    return this.attachments.upload(entity, id, { filename: filename ?? 'archivo', mime: mime ?? 'application/octet-stream', body: req.body });
  }

  @TenantLevel() @Get('attachments/:id/download')
  async download(@Param('id', ParseUUIDPipe) id: string) {
    const f = await this.attachments.download(id);
    return new StreamableFile(f.body, {
      type: f.inline ? f.mime : 'application/octet-stream',
      disposition: `${f.inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.filename)}`,
      length: f.body.length,
    });
  }

  @TenantLevel() @Delete('attachments/:id') @HttpCode(204)
  async deleteAttachment(@Param('id', ParseUUIDPipe) id: string) { await this.attachments.remove(id); }

  @TenantLevel() @Get('records/:entity/:id/print')
  async print(@Param('entity') entity: string, @Param('id', ParseUUIDPipe) id: string, @Query('templateId') templateId?: string) {
    await this.entityFor(entity, 'read');
    const tpl = templateId ? await this.templates.get(templateId) : await this.templates.defaultFor(entity);
    if (!tpl || tpl.entity !== entity) throw new DomainError('NO_TEMPLATE', 'No hay una plantilla de impresión para este tipo de registro', 'business_rule');
    const pdf = await this.templates.renderPdf(tpl, id);
    return new StreamableFile(pdf, { type: 'application/pdf', disposition: `inline; filename="${tpl.code}.pdf"`, length: pdf.length });
  }

  // ---------- templates ----------
  @RequirePermission('core.template.read') @Get('templates') @Input({ query: EntityQuery })
  listTemplates(@ValidQuery() q: z.infer<typeof EntityQuery>) { return this.templates.list(q.entity); }

  @RequirePermission('core.template.read') @Get('templates/:id')
  getTemplate(@Param('id', ParseUUIDPipe) id: string) { return this.templates.get(id); }

  @RequirePermission('core.template.read') @Get('templates/:id/versions')
  templateVersions(@Param('id', ParseUUIDPipe) id: string) { return this.templates.versions(id); }

  @RequirePermission('core.template.manage') @Post('templates') @Input({ body: TemplateBody })
  createTemplate(@ValidBody() b: z.infer<typeof TemplateBody>) { return this.templates.create(b); }

  @RequirePermission('core.template.manage') @Patch('templates/:id') @Input({ body: UpdateTemplateBody })
  updateTemplate(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof UpdateTemplateBody>) { return this.templates.update(id, b); }

  @RequirePermission('core.template.manage') @Delete('templates/:id') @HttpCode(204)
  async deleteTemplate(@Param('id', ParseUUIDPipe) id: string) { await this.templates.remove(id); }

  /** Preview of the saved template, or of unsaved `content`/`css` (editor live preview). */
  @RequirePermission('core.template.read') @Post('templates/:id/preview') @HttpCode(200) @Input({ body: PreviewTemplateBody })
  async previewTemplate(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof PreviewTemplateBody>, @Res({ passthrough: true }) res: { setHeader(k: string, v: string): void }) {
    const saved = await this.templates.get(id);
    const tpl = { ...saved, content: b.content ?? saved.content, css: b.css ?? saved.css };
    if (b.format === 'pdf') {
      const pdf = await this.templates.renderPdf(tpl, b.recordId);
      return new StreamableFile(pdf, { type: 'application/pdf', disposition: 'inline; filename="vista-previa.pdf"' });
    }
    res.setHeader('content-type', 'text/html; charset=utf-8');
    // previews are shown in a sandboxed iframe by the web app
    res.setHeader('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data: https:; font-src data: https:; sandbox");
    return this.templates.renderHtml(tpl, b.recordId);
  }

  // ---------- approvals & notifications (current user) ----------
  @TenantLevel() @Get('approvals/inbox')
  inbox() { return this.workflows.inbox(); }

  @TenantLevel() @Get('approvals/mine')
  myRequests() { return this.workflows.requestedByMe(); }

  @TenantLevel() @Post('approvals/:id/approve') @HttpCode(200) @Input({ body: DecisionBody })
  approve(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof DecisionBody>) { return this.workflows.decide(id, 'approve', b?.comment); }

  @TenantLevel() @Post('approvals/:id/reject') @HttpCode(200) @Input({ body: DecisionBody })
  reject(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof DecisionBody>) { return this.workflows.decide(id, 'reject', b?.comment); }

  @TenantLevel() @Get('notifications') @Input({ query: NotificationsQuery })
  notificationsList(@ValidQuery() q: z.infer<typeof NotificationsQuery>) { return this.notifications.mine(q.unread ?? false); }

  @TenantLevel() @Get('notifications/count')
  async notificationsCount() { return { unread: await this.notifications.unreadCount() }; }

  @TenantLevel() @Post('notifications/:id/read') @HttpCode(204)
  async markRead(@Param('id', ParseUUIDPipe) id: string) { await this.notifications.markRead(id); }

  @TenantLevel() @Post('notifications/read-all') @HttpCode(204)
  async markAllRead() { await this.notifications.markRead(); }

  /** Checks that the entity exists, its module is enabled and the user has its read/write permission. */
  private async entityFor(entity: string, access: 'read' | 'write') {
    const def = this.entities.get(entity);
    if (!(await this.activation.isEnabled(this.db.companyId, def.moduleCode))) {
      throw new DomainError('MODULE_DISABLED', `El módulo ${def.moduleCode} no está activo`, 'forbidden');
    }
    await this.permissions.assertCan(access === 'read' ? def.readPermission : def.writePermission);
    return def;
  }

}
