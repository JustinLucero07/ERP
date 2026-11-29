import { Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Input, RequirePermission, ValidBody } from '../platform/http/decorators.js';
import { ApiKeysService } from './api-keys.service.js';
import { EventsAdminService } from './events-admin.service.js';
import { WebhooksService } from './webhooks.service.js';

const eventPattern = z.string().regex(/^(\*|[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){0,2}(\.\*)?)$/, 'Patrón de evento inválido');
const WebhookBody = z.object({ name: z.string().trim().min(2).max(100), url: z.url().max(500), events: z.array(eventPattern).min(1).max(50) });
const UpdateWebhookBody = WebhookBody.partial().extend({ isActive: z.boolean().optional(), version: z.number().int().optional() });
const ApiKeyBody = z.object({
  name: z.string().trim().min(2).max(100),
  permissions: z.array(z.string().regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){1,2}(\.\*)?$/)).min(1),
  expiresAt: z.iso.datetime({ offset: true }).nullable().optional(),
});

@ApiTags('integrations')
@Controller()
export class IntegrationsController {
  constructor(private readonly keys: ApiKeysService, private readonly webhooks: WebhooksService, private readonly eventsAdmin: EventsAdminService) {}

  @RequirePermission('core.integration.manage') @Get('api-keys')
  listKeys() { return this.keys.list(); }

  @RequirePermission('core.integration.manage') @Post('api-keys') @Input({ body: ApiKeyBody })
  createKey(@ValidBody() b: z.infer<typeof ApiKeyBody>) { return this.keys.create(b); }

  @RequirePermission('core.integration.manage') @Delete('api-keys/:id') @HttpCode(204)
  async revokeKey(@Param('id', ParseUUIDPipe) id: string) { await this.keys.revoke(id); }

  @RequirePermission('core.integration.manage') @Get('webhooks')
  listWebhooks() { return this.webhooks.list(); }

  @RequirePermission('core.integration.manage') @Post('webhooks') @Input({ body: WebhookBody })
  createWebhook(@ValidBody() b: z.infer<typeof WebhookBody>) { return this.webhooks.create(b); }

  @RequirePermission('core.integration.manage') @Patch('webhooks/:id') @HttpCode(204) @Input({ body: UpdateWebhookBody })
  async updateWebhook(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof UpdateWebhookBody>) { await this.webhooks.update(id, b); }

  @RequirePermission('core.integration.manage') @Post('webhooks/:id/rotate-secret') @HttpCode(200)
  rotate(@Param('id', ParseUUIDPipe) id: string) { return this.webhooks.rotateSecret(id); }

  @RequirePermission('core.integration.manage') @Delete('webhooks/:id') @HttpCode(204)
  async deleteWebhook(@Param('id', ParseUUIDPipe) id: string) { await this.webhooks.remove(id); }

  @RequirePermission('core.integration.manage') @Get('webhooks/:id/deliveries')
  deliveries(@Param('id', ParseUUIDPipe) id: string) { return this.webhooks.deliveries(id); }

  @RequirePermission('core.integration.manage') @Post('webhooks/deliveries/:id/retry') @HttpCode(204)
  async retryDelivery(@Param('id', ParseUUIDPipe) id: string) { await this.webhooks.retry(id); }

  @RequirePermission('core.integration.manage') @Get('events/failed')
  failed() { return this.eventsAdmin.failed(); }

  @RequirePermission('core.integration.manage') @Post('events/failed/:jobId/retry') @HttpCode(204)
  async retryFailed(@Param('jobId') jobId: string) { await this.eventsAdmin.retry(jobId); }
}
