import { Injectable, type OnModuleInit } from '@nestjs/common';
import { and, desc, eq, exists, ilike, inArray, isNull, lt, or, sql, type SQL } from 'drizzle-orm';
import { DomainError, newId, notFound } from '@erp/kernel';
import { PartyCreated, PartyUpdated } from '../contracts/events.js';
import { type IdType, TaxIdValidatorPort } from '../contracts/ports.js';
import { DbService } from '../platform/db/db.service.js';
import { escapeLike, toPage, updateVersioned } from '../platform/db/helpers.js';
import { party, partyAddress, partyContact, partyRole } from '../platform/db/schema.js';
import { EventBus } from '../platform/events/event-bus.js';
import { ModuleActivationService } from '../platform/modules/module-activation.service.js';
import { ModuleRegistry } from '../platform/modules/module-registry.js';
import { PortRegistryService } from '../platform/modules/port-registry.service.js';
import { EntityHooks } from '../metadata/entity-hooks.service.js';
import { EntityRegistry } from '../metadata/entity-registry.js';
import { NumberingService } from '../metadata/numbering.service.js';
import { WorkflowService } from '../metadata/workflow.service.js';

export interface AddressInput {
  kind?: 'main' | 'billing' | 'shipping' | 'other';
  line1: string;
  line2?: string | null;
  city?: string | null;
  region?: string | null;
  countryCode?: string | null;
  postalCode?: string | null;
  isDefault?: boolean;
}

export interface ContactInput {
  name: string;
  position?: string | null;
  email?: string | null;
  phone?: string | null;
}

export interface PartyInput {
  kind: 'person' | 'organization';
  idType: IdType;
  idNumber: string;
  legalName: string;
  tradeName?: string | null;
  email?: string | null;
  phone?: string | null;
  website?: string | null;
  tags?: string[];
  notes?: string | null;
  status?: 'active' | 'inactive' | 'blocked';
  roles: string[];
  addresses?: AddressInput[];
  contacts?: ContactInput[];
  custom?: Record<string, unknown>;
}

export interface PartyQuery {
  q?: string;
  role?: string;
  status?: string;
  cursor?: string;
  limit: number;
  /** equality filters on custom fields: { category: 'A' } */
  custom?: Record<string, unknown>;
}

export const PARTY_ENTITY = 'core.party';

const UPDATABLE: Array<keyof PartyInput> = ['kind', 'idType', 'idNumber', 'legalName', 'tradeName', 'email', 'phone', 'website', 'tags', 'notes', 'status'];

@Injectable()
export class PartiesService implements OnModuleInit {
  constructor(
    private readonly db: DbService,
    private readonly ports: PortRegistryService,
    private readonly registry: ModuleRegistry,
    private readonly activation: ModuleActivationService,
    private readonly events: EventBus,
    private readonly entities: EntityRegistry,
    private readonly hooks: EntityHooks,
    private readonly numbering: NumberingService,
    private readonly workflows: WorkflowService,
  ) {}

  /** Makes parties available to the metadata engine (custom fields, rules, workflows, attachments, printing). */
  onModuleInit() {
    const opt = (values: string[]) => values.map((v) => ({ value: v, label: v }));
    this.entities.register({
      entity: PARTY_ENTITY,
      moduleCode: 'core',
      label: 'Tercero',
      readPermission: 'core.party.read',
      writePermission: 'core.party.write',
      fields: [
        { key: 'code', label: 'Código', type: 'text' },
        { key: 'kind', label: 'Tipo', type: 'select', options: opt(['person', 'organization']) },
        { key: 'idType', label: 'Tipo de identificación', type: 'select', options: opt(['tax_id', 'national_id', 'passport', 'foreign_id', 'final_consumer']) },
        { key: 'idNumber', label: 'Identificación', type: 'text' },
        { key: 'legalName', label: 'Razón social / nombre', type: 'text' },
        { key: 'tradeName', label: 'Nombre comercial', type: 'text' },
        { key: 'email', label: 'Correo', type: 'text' },
        { key: 'phone', label: 'Teléfono', type: 'text' },
        { key: 'status', label: 'Estado', type: 'select', options: opt(['active', 'inactive', 'blocked']) },
        { key: 'roles', label: 'Roles', type: 'multiselect', options: opt(['customer', 'supplier', 'employee', 'other']) },
        { key: 'tags', label: 'Etiquetas', type: 'multiselect' },
        { key: 'notes', label: 'Notas', type: 'text' },
      ],
      load: async (id) => {
        const [row] = await this.db.q.select().from(party).where(and(eq(party.id, id), isNull(party.deletedAt)));
        if (!row) return null;
        const roles = await this.db.q.select({ code: partyRole.roleCode }).from(partyRole).where(eq(partyRole.partyId, id));
        return { ...row, roles: roles.map((r) => r.code).sort() };
      },
      effects: {
        activate: async (id) => { await this.db.q.update(party).set({ status: 'active' }).where(eq(party.id, id)); },
        block: async (id) => { await this.db.q.update(party).set({ status: 'blocked' }).where(eq(party.id, id)); },
        deactivate: async (id) => { await this.db.q.update(party).set({ status: 'inactive' }).where(eq(party.id, id)); },
      },
      title: (r) => String(r.legalName ?? ''),
      link: (id) => `/parties?id=${id}`,
    });
  }

  async list(query: PartyQuery) {
    const conds: SQL[] = [eq(party.companyId, this.db.companyId), isNull(party.deletedAt)];
    if (query.q) {
      const term = `%${escapeLike(query.q.trim())}%`;
      conds.push(or(ilike(party.legalName, term), ilike(party.tradeName, term), ilike(party.idNumber, `${escapeLike(query.q.trim())}%`), ilike(party.email, term))!);
    }
    if (query.status) conds.push(eq(party.status, query.status));
    if (query.role) {
      conds.push(exists(this.db.q.select({ x: sql`1` }).from(partyRole)
        .where(and(eq(partyRole.partyId, party.id), eq(partyRole.roleCode, query.role)))));
    }
    if (query.cursor) conds.push(lt(party.id, query.cursor));
    for (const [k, v] of Object.entries(query.custom ?? {})) {
      // jsonb containment uses the GIN index on party.custom
      conds.push(sql`${party.custom} @> ${JSON.stringify({ [k]: v })}::jsonb`);
    }
    const rows = await this.db.q.select({
      id: party.id, code: party.code, custom: party.custom, kind: party.kind, idType: party.idType, idNumber: party.idNumber, legalName: party.legalName,
      tradeName: party.tradeName, email: party.email, phone: party.phone, status: party.status, tags: party.tags,
      roles: sql<string[]>`coalesce((select array_agg(pr.role_code order by pr.role_code) from core.party_role pr where pr.party_id = ${party.id}), '{}')`,
      updatedAt: party.updatedAt,
    }).from(party).where(and(...conds)).orderBy(desc(party.id)).limit(query.limit + 1);
    const page = toPage(rows, query.limit);
    const states = await this.workflows.statesOf(PARTY_ENTITY, page.items.map((p) => p.id));
    return { ...page, items: page.items.map((p) => ({ ...p, workflowState: states.get(p.id) ?? null })) };
  }

  async get(id: string) {
    const [row] = await this.db.q.select().from(party).where(and(eq(party.id, id), isNull(party.deletedAt)));
    if (!row) throw notFound('Tercero', id);
    // sequential on purpose: all queries share the transaction's single connection
    const roles = await this.db.q.select().from(partyRole).where(eq(partyRole.partyId, id));
    const addresses = await this.db.q.select().from(partyAddress).where(and(eq(partyAddress.partyId, id), isNull(partyAddress.deletedAt)));
    const contacts = await this.db.q.select().from(partyContact).where(and(eq(partyContact.partyId, id), isNull(partyContact.deletedAt)));
    return { ...row, roles: roles.map((r) => r.roleCode).sort(), addresses, contacts };
  }

  async validateTaxId(idType: IdType, idNumber: string) {
    const validator = await this.ports.resolve(TaxIdValidatorPort);
    return validator.validate(idType, idNumber);
  }

  async create(input: PartyInput) {
    await this.assertRoles(input.roles);
    const check = await this.validateTaxId(input.idType, input.idNumber);
    if (!check.valid) throw new DomainError('INVALID_ID_NUMBER', check.message ?? 'Identificación inválida', 'validation', { field: 'idNumber' });

    const id = newId();
    const companyId = this.db.companyId;
    const userId = this.db.ctx.userId;
    const base = {
      kind: input.kind, idType: input.idType, idNumber: check.normalized, legalName: input.legalName.trim(),
      tradeName: input.tradeName ?? null, email: input.email ?? null, phone: input.phone ?? null, website: input.website ?? null,
      tags: input.tags ?? [], notes: input.notes ?? null, status: input.status ?? 'active',
    };
    const roles = [...new Set(input.roles)];
    const hooks = await this.hooks.beforeSave(PARTY_ENTITY, { record: { id, ...base, roles }, customInput: input.custom, isNew: true });
    // parties get a code when the company configured a document type for them (e.g. "PROV-00001")
    const docType = await this.numbering.typeForEntity(PARTY_ENTITY);
    const code = docType ? (await this.numbering.next(docType.id)).number : null;
    await this.db.q.insert(party).values({ id, companyId, ...base, ...this.allowedChanges(hooks.changes), code, custom: hooks.custom, createdBy: userId, updatedBy: userId });
    await this.db.q.insert(partyRole).values(roles.map((roleCode) => ({ partyId: id, companyId, roleCode })));
    for (const a of input.addresses ?? []) await this.addAddress(id, a, false);
    for (const c of input.contacts ?? []) await this.addContact(id, c, false);

    await this.events.publish(PartyCreated, {
      aggregateId: id,
      payload: { partyId: id, kind: input.kind, idType: input.idType, idNumber: check.normalized, legalName: input.legalName, roles: input.roles },
    });
    await this.hooks.afterCreate(PARTY_ENTITY, id, { id, ...base, roles, custom: hooks.custom, code });
    return { ...(await this.get(id)), warnings: [...check.warnings, ...hooks.warnings] };
  }

  async update(id: string, input: Partial<Omit<PartyInput, 'roles' | 'addresses' | 'contacts'>> & { version?: number }) {
    const current = await this.get(id);
    const values: Record<string, unknown> = {};
    for (const k of UPDATABLE) if (k in input) values[k] = input[k as keyof typeof input];
    const hooks = await this.hooks.beforeSave(PARTY_ENTITY, {
      record: { ...current, ...values }, customInput: input.custom, existingCustom: current.custom as Record<string, unknown>, isNew: false,
    });
    Object.assign(values, this.allowedChanges(hooks.changes));
    if (input.custom !== undefined || JSON.stringify(hooks.custom) !== JSON.stringify(current.custom)) values.custom = hooks.custom;
    let warnings: string[] = [];
    if (input.idType !== undefined || input.idNumber !== undefined) {
      const check = await this.validateTaxId((input.idType ?? current.idType) as IdType, input.idNumber ?? current.idNumber);
      if (!check.valid) throw new DomainError('INVALID_ID_NUMBER', check.message ?? 'Identificación inválida', 'validation', { field: 'idNumber' });
      values.idNumber = check.normalized;
      warnings = check.warnings;
    }
    const changed = Object.keys(values).filter((k) => JSON.stringify(values[k]) !== JSON.stringify((current as Record<string, unknown>)[k]));
    await updateVersioned(this.db, party, id, input.version, values, 'Tercero', isNull(party.deletedAt));
    if (changed.length) await this.events.publish(PartyUpdated, { aggregateId: id, payload: { partyId: id, changedFields: changed } });
    return { ...(await this.get(id)), warnings: [...warnings, ...hooks.warnings] };
  }

  /** Rules may only set editable base fields of a party. */
  private allowedChanges(changes: Record<string, unknown>) {
    return Object.fromEntries(Object.entries(changes).filter(([k]) => (UPDATABLE as string[]).includes(k) && !['idType', 'idNumber'].includes(k)));
  }

  /** Logical delete. Modules with documents for this party will veto it through a port (Phase 2+). */
  async remove(id: string) {
    await this.get(id);
    await this.db.q.update(party).set({ deletedAt: new Date().toISOString(), deletedBy: this.db.ctx.userId }).where(eq(party.id, id));
  }

  async addRole(id: string, roleCode: string) {
    await this.get(id);
    await this.assertRoles([roleCode]);
    await this.db.q.insert(partyRole).values({ partyId: id, companyId: this.db.companyId, roleCode }).onConflictDoNothing();
    await this.events.publish(PartyUpdated, { aggregateId: id, payload: { partyId: id, changedFields: ['roles'] } });
    return this.get(id);
  }

  async removeRole(id: string, roleCode: string) {
    const current = await this.get(id);
    if (current.roles.length <= 1) throw new DomainError('PARTY_NEEDS_ROLE', 'El tercero debe tener al menos un rol', 'business_rule');
    await this.db.q.delete(partyRole).where(and(eq(partyRole.partyId, id), eq(partyRole.roleCode, roleCode)));
    await this.events.publish(PartyUpdated, { aggregateId: id, payload: { partyId: id, changedFields: ['roles'] } });
    return this.get(id);
  }

  async addAddress(partyId: string, a: AddressInput, check = true) {
    if (check) await this.get(partyId);
    if (a.isDefault) await this.clearDefaultAddress(partyId);
    const id = newId();
    await this.db.q.insert(partyAddress).values({
      id, partyId, companyId: this.db.companyId, kind: a.kind ?? 'main', line1: a.line1, line2: a.line2 ?? null, city: a.city ?? null,
      region: a.region ?? null, countryCode: a.countryCode ?? null, postalCode: a.postalCode ?? null, isDefault: a.isDefault ?? false,
    });
    return id;
  }

  async updateAddress(partyId: string, addressId: string, a: Partial<AddressInput>) {
    if (a.isDefault) await this.clearDefaultAddress(partyId);
    const rows = await this.db.q.update(partyAddress).set({ ...a, updatedAt: new Date().toISOString() })
      .where(and(eq(partyAddress.id, addressId), eq(partyAddress.partyId, partyId), isNull(partyAddress.deletedAt))).returning();
    if (!rows.length) throw notFound('Dirección', addressId);
    return this.get(partyId);
  }

  async removeAddress(partyId: string, addressId: string) {
    await this.db.q.update(partyAddress).set({ deletedAt: new Date().toISOString() })
      .where(and(eq(partyAddress.id, addressId), eq(partyAddress.partyId, partyId)));
    return this.get(partyId);
  }

  async addContact(partyId: string, c: ContactInput, check = true) {
    if (check) await this.get(partyId);
    const id = newId();
    await this.db.q.insert(partyContact).values({
      id, partyId, companyId: this.db.companyId, name: c.name, position: c.position ?? null, email: c.email ?? null, phone: c.phone ?? null,
    });
    return id;
  }

  async updateContact(partyId: string, contactId: string, c: Partial<ContactInput>) {
    const rows = await this.db.q.update(partyContact).set({ ...c, updatedAt: new Date().toISOString() })
      .where(and(eq(partyContact.id, contactId), eq(partyContact.partyId, partyId), isNull(partyContact.deletedAt))).returning();
    if (!rows.length) throw notFound('Contacto', contactId);
    return this.get(partyId);
  }

  async removeContact(partyId: string, contactId: string) {
    await this.db.q.update(partyContact).set({ deletedAt: new Date().toISOString() })
      .where(and(eq(partyContact.id, contactId), eq(partyContact.partyId, partyId)));
    return this.get(partyId);
  }

  /** Role codes available for the active company (contributed by enabled modules' manifests). */
  async availableRoles(): Promise<string[]> {
    return this.registry.partyRoles(await this.activation.enabledModules(this.db.companyId));
  }

  private async assertRoles(roles: string[]) {
    if (roles.length === 0) throw new DomainError('PARTY_NEEDS_ROLE', 'El tercero debe tener al menos un rol', 'validation');
    const allowed = await this.availableRoles();
    const invalid = roles.filter((r) => !allowed.includes(r));
    if (invalid.length) throw new DomainError('INVALID_PARTY_ROLE', `Rol de tercero no disponible: ${invalid.join(', ')}`, 'validation', { invalid, allowed });
  }

  private async clearDefaultAddress(partyId: string) {
    await this.db.q.update(partyAddress).set({ isDefault: false })
      .where(and(eq(partyAddress.partyId, partyId), eq(partyAddress.isDefault, true), inArray(partyAddress.partyId, [partyId])));
  }
}
