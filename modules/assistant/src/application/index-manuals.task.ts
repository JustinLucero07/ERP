import { Injectable } from '@nestjs/common';
import type { ScheduledTask } from '@erp/module-sdk';
import { KnowledgeService } from './knowledge.service.js';

/** Worker task: keeps the manual index (and its embeddings) in step with docs/manual. Cheap when nothing changed. */
@Injectable()
export class IndexManuals implements ScheduledTask {
  constructor(private readonly knowledge: KnowledgeService) {}
  async run() { await this.knowledge.indexManuals(); }
}
