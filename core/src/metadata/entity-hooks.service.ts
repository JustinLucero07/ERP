import { Injectable } from '@nestjs/common';
import type { Data } from './jsonlogic.js';
import { CustomFieldsService } from './custom-fields.service.js';
import { RulesService } from './rules.service.js';
import { WorkflowService } from './workflow.service.js';

export interface BeforeSaveResult {
  /** base fields after `set_field` rules (only keys the rules changed) */
  changes: Record<string, unknown>;
  custom: Record<string, unknown>;
  warnings: string[];
}

/**
 * Single entry point every module uses when saving a record of an extensible entity:
 *   beforeSave  -> validate custom fields, run `before_save` rules (block / warn / set_field / notify)
 *   afterCreate -> start the active workflow if it applies
 * This is what makes custom fields, rules and workflows work for any entity without touching core.
 */
@Injectable()
export class EntityHooks {
  constructor(
    private readonly customFields: CustomFieldsService,
    private readonly rules: RulesService,
    private readonly workflows: WorkflowService,
  ) {}

  async beforeSave(entity: string, args: { record: Data; customInput?: Record<string, unknown>; existingCustom?: Record<string, unknown>; isNew: boolean }): Promise<BeforeSaveResult> {
    let custom = await this.customFields.validate(entity, args.customInput, args.existingCustom ?? {}, args.isNew);
    const outcome = await this.rules.run(entity, 'before_save', { ...args.record, custom, isNew: args.isNew });
    const changes: Record<string, unknown> = {};
    const customSets: Record<string, unknown> = {};
    for (const s of outcome.sets) {
      if (s.field.startsWith('custom.')) customSets[s.field.slice(7)] = s.value;
      else changes[s.field] = s.value;
    }
    if (Object.keys(customSets).length) custom = await this.customFields.validate(entity, customSets, custom);
    return { changes, custom, warnings: outcome.warnings };
  }

  afterCreate(entity: string, recordId: string, record: Data) {
    return this.workflows.start(entity, recordId, record);
  }
}
