import { Injectable } from '@nestjs/common';
import { DomainError } from '@erp/kernel';

export type BaseFieldType = 'text' | 'number' | 'money' | 'date' | 'boolean' | 'select' | 'multiselect';

export interface BaseField {
  key: string;
  label: string;
  type: BaseFieldType;
  options?: Array<{ value: string; label: string }>;
}

/**
 * What a package tells the metadata engine about one of its entities. Lets core offer custom fields, rules,
 * workflows, attachments and printing for ANY entity without reading the owner's tables.
 */
export interface EntityDefinition {
  entity: string;
  moduleCode: string;
  label: string;
  readPermission: string;
  writePermission: string;
  /** Base fields available to rules, workflow conditions and templates. */
  fields: BaseField[];
  /** Plain data of one record (RLS applies), or null if it does not exist / is not visible. */
  load(id: string): Promise<Record<string, unknown> | null>;
  /** Named side effects a workflow transition may trigger (e.g. `activate`, `post_inventory`). */
  effects?: Record<string, (recordId: string) => Promise<void>>;
  title?(record: Record<string, unknown>): string;
  /** Route in the web app */
  link?(id: string): string;
}

@Injectable()
export class EntityRegistry {
  private readonly defs = new Map<string, EntityDefinition>();

  register(def: EntityDefinition): void {
    this.defs.set(def.entity, def);
  }

  has(entity: string): boolean {
    return this.defs.has(entity);
  }

  get(entity: string): EntityDefinition {
    const d = this.defs.get(entity);
    if (!d) throw new DomainError('UNKNOWN_ENTITY', `Entidad desconocida: ${entity}`, 'not_found', { entity });
    return d;
  }

  list(): EntityDefinition[] {
    return [...this.defs.values()];
  }

  async loadOrFail(entity: string, id: string): Promise<Record<string, unknown>> {
    const record = await this.get(entity).load(id);
    if (!record) throw new DomainError('NOT_FOUND', 'Registro no encontrado', 'not_found', { entity, id });
    return record;
  }
}
