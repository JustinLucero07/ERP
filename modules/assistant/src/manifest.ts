import { DraftService } from './application/draft.service.js';
import { fileURLToPath } from 'node:url';
import { Module } from '@nestjs/common';
import { CoreModule } from '@erp/core';
import { defineModule } from '@erp/module-sdk';
import { AssistantController } from './api/assistant.controller.js';
import { AssistantService } from './application/assistant.service.js';
import { IndexManuals } from './application/index-manuals.task.js';
import { KnowledgeService } from './application/knowledge.service.js';
import { ToolsService } from './application/tools.service.js';

const providers = [KnowledgeService, ToolsService, AssistantService, IndexManuals, DraftService];

@Module({ imports: [CoreModule], controllers: [AssistantController], providers, exports: providers })
export class AssistantModule {}

export const assistantManifest = defineModule({
  code: 'assistant',
  kind: 'module',
  version: '0.1.0',
  label: 'Asistente IA',
  dependsOn: ['core', 'reporting?'],
  alwaysEnabled: true,
  migrationsDir: fileURLToPath(new URL('../migrations', import.meta.url)),
  nestModule: AssistantModule,
  scheduled: [{ code: 'assistant.index_manuals', everySeconds: 6 * 3600, handler: IndexManuals }],
  permissions: ['assistant.chat.use', 'assistant.knowledge.manage'],
  menus: [{
    id: 'assistant', label: 'menu.assistant', icon: 'assistant', children: [
      { id: 'assistant.knowledge', label: 'menu.assistantKnowledge', route: '/assistant', permission: 'assistant.knowledge.manage' },
    ],
  }],
});
