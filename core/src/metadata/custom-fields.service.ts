import { Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { DomainError, newId, notFound } from '@erp/kernel';
import { DbService } from '../platform/db/db.service.js';
import { updateVersioned } from '../platform/db/helpers.js';
import { attachment, customFieldDef } from '../platform/db/schema.js';
import { type CustomFieldDefLike, validateCustomValues } from './custom-fields.schema.js';
import { EntityRegistry } from './entity-registry.js';

export type CustomFieldDef = typeof customFieldDef.$inferSelect;

export interface CustomFieldInput {
  entity: string;
  key: string;
  label: Record<string, string>;
  type: string;
  required?: boolean;
  defaultValue?: unknown;
  options?: Array<{ value: string; label: string }>;
  validation?: Record<string, unknown>;
  relationEntity?: string | null;
  groupName?: string | null;
  sortOrder?: number;
  visibleInList?: boolean;
  filterable?: boolean;
  isActive?: boolean;
}

@Injectable()
export class CustomFieldsService {
  constructor(private readonly db: DbService, private readonly entities: EntityRegistry) {}

  list(entity?: string, onlyActive = false) {
    const conds = [eq(customFieldDef.companyId, this.db.companyId)];
    if (entity) conds.push(eq(customFieldDef.entity, entity));
    if (onlyActive) conds.push(eq(customFieldDef.isActive, true));
    return this.db.q.select().from(customFieldDef).where(and(...conds)).orderBy(asc(customFieldDef.entity), asc(customFieldDef.sortOrder), asc(customFieldDef.key));
  }

  /** Active definitions of an entity, memoized for the current transaction. */
  forEntity(entity: string): Promise<CustomFieldDef[]> {
    return this.db.memo(`cfdefs:${this.db.companyId}:${entity}`, () => this.list(entity));
  }

  async create(input: CustomFieldInput) {
    this.assertDefinition(input);
    const id = newId();
    const userId = this.db.ctx.userId;
    await this.db.q.insert(customFieldDef).values({
      id, companyId: this.db.companyId, entity: input.entity, key: input.key, label: input.label, type: input.type,
      required: input.required ?? false, defaultValue: input.defaultValue ?? null, options: input.options ?? [],
      validation: input.validation ?? {}, relationEntity: input.relationEntity ?? null, groupName: input.groupName ?? null,
      sortOrder: input.sortOrder ?? 0, visibleInList: input.visibleInList ?? false, filterable: input.filterable ?? false,
      isActive: input.isActive ?? true, createdBy: userId, updatedBy: userId,
    });
    this.db.invalidate('cfdefs:');
    return this.get(id);
  }

  async update(id: string, input: Partial<Omit<CustomFieldInput, 'entity' | 'key' | 'type'>> & { version?: number }) {
    const current = await this.get(id);
    this.assertDefinition({ ...current, ...input } as CustomFieldInput);
    const { version, ...values } = input;
    await updateVersioned(this.db, customFieldDef, id, version, values, 'Campo personalizado');
    this.db.invalidate('cfdefs:');
    return this.get(id);
  }

  async get(id: string) {
    const [row] = await this.db.q.select().from(customFieldDef).where(eq(customFieldDef.id, id));
    if (!row) throw notFound('Campo personalizado', id);
    return row;
  }

  /**
   * Validates the custom values of a record of `entity`. Throws VALIDATION with `custom.<key>` paths.
   * Relations and files are checked to exist (and be visible) in the active company.
   */
  async validate(entity: string, input: Record<string, unknown> | undefined, existing: Record<string, unknown> = {}, isNew = false) {
    const defs = await this.forEntity(entity);
    const withDefaults = { ...(input ?? {}) };
    if (isNew) {
      for (const d of defs) if (d.isActive && d.defaultValue !== null && d.defaultValue !== undefined && !(d.key in withDefaults)) withDefaults[d.key] = d.defaultValue;
    }
    const { value, errors } = validateCustomValues(defs as unknown as CustomFieldDefLike[], withDefaults, existing);
    for (const d of defs) {
      const v = withDefaults[d.key];
      if (!v || errors.some((e) => e.path === `custom.${d.key}`)) continue;
      if (d.type === 'relation' && d.relationEntity) {
        const target = this.entities.has(d.relationEntity) ? await this.entities.get(d.relationEntity).load(String(v)) : null;
        if (!target) errors.push({ path: `custom.${d.key}`, message: 'El registro relacionado no existe' });
      }
      if (d.type === 'file') {
        const found = await this.db.q.select({ id: attachment.id }).from(attachment).where(and(inArray(attachment.id, [String(v)]), isNull(attachment.deletedAt)));
        if (!found.length) errors.push({ path: `custom.${d.key}`, message: 'El archivo no existe' });
      }
    }
    if (errors.length) throw new DomainError('VALIDATION', 'Campos personalizados inválidos', 'validation', { issues: errors.map((e) => ({ ...e, code: 'custom' })) });
    return value;
  }

  private assertDefinition(input: CustomFieldInput) {
    if (!this.entities.has(input.entity)) throw new DomainError('UNKNOWN_ENTITY', `Entidad desconocida: ${input.entity}`, 'validation');
    if (['select', 'multiselect'].includes(input.type) && !(input.options?.length)) {
      throw new DomainError('VALIDATION', 'Defina al menos una opción', 'validation', { issues: [{ path: 'options', message: 'Defina al menos una opción' }] });
    }
    if (input.type === 'relation' && (!input.relationEntity || !this.entities.has(input.relationEntity))) {
      throw new DomainError('VALIDATION', 'Indique la entidad relacionada', 'validation', { issues: [{ path: 'relationEntity', message: 'Entidad relacionada inválida' }] });
    }
    const pattern = (input.validation as { pattern?: string } | undefined)?.pattern;
    if (pattern) {
      try { new RegExp(pattern); } catch {
        throw new DomainError('VALIDATION', 'Expresión regular inválida', 'validation', { issues: [{ path: 'validation.pattern', message: 'Expresión regular inválida' }] });
      }
    }
  }
}
