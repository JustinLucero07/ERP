import { Injectable, type OnModuleInit } from '@nestjs/common';
import { and, asc, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { coreTables, DbService, EntityRegistry, EventBus, NumberingService, PartiesService, PortRegistryService } from '@erp/core';
import { dec, DomainError, newId, notFound } from '@erp/kernel';
import { SalesPortToken } from '@erp/sales/contracts';
import { EncounterSigned, LabOrderStatusChanged, OPTICS_ENTITIES } from '../contracts/index.js';
import { ageAt } from '../domain/agenda.js';
import { numericValues, validateRefraction, validateTemplate, validateValues } from '../domain/clinical.js';
import {
  addendum, appointment, encounter, type LabItem, labOrder, type LabStatus, type MedicationItem, type OpticalRx, patient, practitioner, prescription, recordTemplate, type Section,
} from '../infrastructure/schema.js';
import { ClinicService, type PaymentInput } from './clinic.service.js';

const fail = (issues: Array<{ path: string; message: string }>, message = 'Revise los datos') => new DomainError('VALIDATION', issues.length === 1 ? issues[0]!.message : message, 'validation', { issues });
const LAB_FLOW: Record<LabStatus, LabStatus[]> = { draft: ['sent', 'cancelled'], sent: ['received', 'cancelled'], received: ['delivered', 'cancelled'], delivered: [], cancelled: [] };

/** Configurable clinical records, encounters (immutable once signed), prescriptions and laboratory orders. */
@Injectable()
export class RecordsService implements OnModuleInit {
  constructor(
    private readonly db: DbService, private readonly ports: PortRegistryService, private readonly numbering: NumberingService, private readonly events: EventBus,
    private readonly parties: PartiesService, private readonly entities: EntityRegistry, private readonly clinic: ClinicService,
  ) {}

  onModuleInit(): void {
    this.entities.register({
      entity: OPTICS_ENTITIES.encounter, moduleCode: 'optics', label: 'Atención', readPermission: 'optics.clinical.read', writePermission: 'optics.clinical.write',
      fields: [{ key: 'patientName', label: 'Paciente', type: 'text' }, { key: 'encounterDate', label: 'Fecha', type: 'text' }],
      load: async (id) => this.getEncounter(id).catch(() => null), title: (r) => `Atención de ${String(r.patientName ?? '')}`, link: (id) => `/optics/patients?encounter=${id}`,
    });
    this.entities.register({
      entity: OPTICS_ENTITIES.prescription, moduleCode: 'optics', label: 'Receta', readPermission: 'optics.clinical.read', writePermission: 'optics.clinical.write',
      fields: [{ key: 'number', label: 'Número', type: 'text' }, { key: 'patientName', label: 'Paciente', type: 'text' }],
      load: async (id) => this.getPrescription(id).catch(() => null), title: (r) => `Receta ${String(r.number ?? '')}`, link: (id) => `/optics/patients?prescription=${id}`,
    });
    this.entities.register({
      entity: OPTICS_ENTITIES.labOrder, moduleCode: 'optics', label: 'Orden de laboratorio', readPermission: 'optics.lab.read', writePermission: 'optics.lab.write',
      fields: [{ key: 'number', label: 'Número', type: 'text' }, { key: 'patientName', label: 'Paciente', type: 'text' }, { key: 'status', label: 'Estado', type: 'text' }],
      load: async (id) => this.getLabOrder(id).catch(() => null), title: (r) => `Orden de laboratorio ${String(r.number ?? '')}`, link: (id) => `/optics/lab-orders?id=${id}`,
    });
  }

  private async nextNumber(entity: string, date?: string) {
    const t = await this.numbering.typeForEntity(entity);
    if (!t) throw new DomainError('NO_SERIES', 'Configure la numeración del documento', 'business_rule');
    return (await this.numbering.next(t.id, { date })).number;
  }

  // ---------- record templates ----------
  listTemplates() { return this.db.q.select().from(recordTemplate).where(eq(recordTemplate.companyId, this.db.companyId)).orderBy(asc(recordTemplate.name)); }
  async getTemplate(id: string) {
    const [t] = await this.db.q.select().from(recordTemplate).where(and(eq(recordTemplate.id, id), eq(recordTemplate.companyId, this.db.companyId)));
    if (!t) throw notFound('Plantilla de historia', id);
    return t;
  }
  async saveTemplate(id: string | null, input: { code: string; name: string; specialty?: string | null; sections: Section[]; isActive?: boolean }) {
    const issues = validateTemplate(input.sections);
    if (issues.length) throw fail(issues, 'La plantilla tiene errores');
    const values = { code: input.code, name: input.name, specialty: input.specialty ?? null, sections: input.sections, isActive: input.isActive ?? true };
    try {
      if (id) {
        await this.getTemplate(id);
        // encounters keep a snapshot of the sections, so editing a template never changes what was recorded
        await this.db.q.update(recordTemplate).set({ ...values, version: sql`${recordTemplate.version} + 1` }).where(eq(recordTemplate.id, id));
        return this.getTemplate(id);
      }
      const [row] = await this.db.q.insert(recordTemplate).values({ id: newId(), companyId: this.db.companyId, ...values }).returning();
      return row!;
    } catch (e) {
      if (JSON.stringify(e).includes('23505')) throw new DomainError('DUPLICATE', `Ya existe la plantilla ${input.code}`, 'conflict');
      throw e;
    }
  }

  // ---------- encounters ----------
  private encounterQuery(cond: SQL) {
    return this.db.q.select({ e: encounter, patientName: coreTables.party.legalName, recordNumber: patient.recordNumber, templateName: recordTemplate.name })
      .from(encounter).innerJoin(patient, eq(patient.id, encounter.patientId)).innerJoin(coreTables.party, eq(coreTables.party.id, patient.partyId))
      .innerJoin(recordTemplate, eq(recordTemplate.id, encounter.templateId)).where(and(eq(encounter.companyId, this.db.companyId), cond));
  }
  async listEncounters(patientId: string) {
    const rows = await this.encounterQuery(eq(encounter.patientId, patientId)).orderBy(desc(encounter.encounterDate), desc(encounter.createdAt));
    const prs = await this.clinic.listPractitioners();
    return rows.map((r) => ({ ...r.e, patientName: r.patientName, recordNumber: r.recordNumber, templateName: r.templateName, practitionerName: prs.find((p) => p.id === r.e.practitionerId)?.name ?? '—' }));
  }
  async getEncounter(id: string) {
    const [r] = await this.encounterQuery(eq(encounter.id, id));
    if (!r) throw notFound('Atención', id);
    const p = await this.clinic.getPractitioner(r.e.practitionerId);
    const addenda = await this.db.q.select().from(addendum).where(eq(addendum.encounterId, id)).orderBy(asc(addendum.createdAt));
    return { ...r.e, patientName: r.patientName, recordNumber: r.recordNumber, templateName: r.templateName, practitionerName: p.name, specialty: p.specialty, addenda };
  }

  async createEncounter(input: { patientId: string; appointmentId?: string | null; practitionerId?: string | null; templateId?: string | null; encounterDate?: string | null;
    chiefComplaint?: string | null; values?: Record<string, unknown> }) {
    await this.clinic.getPatient(input.patientId);
    let practitionerId = input.practitionerId ?? null;
    let templateId = input.templateId ?? null;
    let date = input.encounterDate ?? null;
    if (input.appointmentId) {
      const a = await this.clinic.getAppointment(input.appointmentId);
      if (a.patientId !== input.patientId) throw new DomainError('VALIDATION', 'La cita es de otro paciente', 'validation');
      if (['cancelled', 'no_show'].includes(a.status)) throw new DomainError('VALIDATION', 'La cita fue cancelada o no asistió', 'validation');
      const [open] = await this.db.q.select({ id: encounter.id }).from(encounter).where(and(eq(encounter.companyId, this.db.companyId), eq(encounter.appointmentId, a.id)));
      if (open) return this.getEncounter(open.id);  // one encounter per appointment
      practitionerId ??= a.practitionerId;
      templateId ??= a.recordTemplateId;
      date ??= await this.clinic.localDate(a.startsAt);
    }
    practitionerId ??= (await this.clinic.myPractitioner())?.id ?? null;
    if (!practitionerId) throw new DomainError('VALIDATION', 'Indique el profesional', 'validation', { issues: [{ path: 'practitionerId', message: 'Obligatorio' }] });
    if (!templateId) throw new DomainError('VALIDATION', 'Elija la plantilla de historia', 'validation', { issues: [{ path: 'templateId', message: 'Obligatorio' }] });
    const t = await this.getTemplate(templateId);
    const values = input.values ?? {};
    const issues = validateValues(t.sections, values, { final: false });
    if (issues.length) throw fail(issues);
    const id = newId();
    await this.db.q.insert(encounter).values({ id, companyId: this.db.companyId, patientId: input.patientId, practitionerId, appointmentId: input.appointmentId ?? null, templateId: t.id,
      templateVersion: t.version, templateSnapshot: t.sections, encounterDate: date ?? (await this.clinic.today()), chiefComplaint: input.chiefComplaint ?? null, values,
      createdBy: this.db.ctx.userId, updatedBy: this.db.ctx.userId });
    return this.getEncounter(id);
  }

  async updateEncounter(id: string, input: { chiefComplaint?: string | null; values: Record<string, unknown>; diagnosisCode?: string | null; diagnosis?: string | null; plan?: string | null }) {
    const e = await this.getEncounter(id);
    if (e.status === 'signed') throw new DomainError('ENCOUNTER_SIGNED', 'La atención está firmada: agregue una adenda', 'business_rule');
    const issues = validateValues(e.templateSnapshot, input.values, { final: false });
    if (issues.length) throw fail(issues);
    await this.db.q.update(encounter).set({ chiefComplaint: input.chiefComplaint ?? null, values: input.values, diagnosisCode: input.diagnosisCode ?? null, diagnosis: input.diagnosis ?? null,
      plan: input.plan ?? null, updatedAt: new Date().toISOString(), updatedBy: this.db.ctx.userId, version: sql`${encounter.version} + 1` }).where(eq(encounter.id, id));
    return this.getEncounter(id);
  }

  /** Signing freezes the encounter (also enforced by a database trigger) and marks its appointment as attended. */
  async signEncounter(id: string) {
    const e = await this.getEncounter(id);
    if (e.status === 'signed') throw new DomainError('ENCOUNTER_SIGNED', 'La atención ya está firmada', 'business_rule');
    const [p] = await this.db.q.select().from(practitioner).where(eq(practitioner.id, e.practitionerId));
    if (p?.userId && p.userId !== this.db.ctx.userId) throw new DomainError('NOT_YOUR_ENCOUNTER', 'Solo el profesional que atendió puede firmar la atención', 'forbidden');
    const issues = validateValues(e.templateSnapshot, e.values, { final: true });
    if (!e.diagnosis?.trim()) issues.push({ path: 'diagnosis', message: 'Registre el diagnóstico' });
    if (issues.length) throw fail(issues, 'Complete la atención antes de firmarla');
    await this.db.q.update(encounter).set({ status: 'signed', signedAt: new Date().toISOString(), signedBy: this.db.ctx.userId }).where(eq(encounter.id, id));
    if (e.appointmentId) {
      const [a] = await this.db.q.select({ status: appointment.status }).from(appointment).where(eq(appointment.id, e.appointmentId));
      if (a && ['scheduled', 'confirmed'].includes(a.status)) await this.clinic.setStatus(e.appointmentId, 'attended');
    }
    await this.events.publish(EncounterSigned, { aggregateId: id, payload: { encounterId: id, patientId: e.patientId, practitionerId: e.practitionerId, date: e.encounterDate } });
    return this.getEncounter(id);
  }

  async addAddendum(id: string, text: string) {
    const e = await this.getEncounter(id);
    if (e.status !== 'signed') throw new DomainError('NOT_SIGNED', 'Las adendas son para atenciones firmadas; edite la atención', 'business_rule');
    await this.db.q.insert(addendum).values({ id: newId(), companyId: this.db.companyId, encounterId: id, text, createdBy: this.db.ctx.userId });
    return this.getEncounter(id);
  }

  // ---------- prescriptions ----------
  private async prescriptionRows(cond: SQL) {
    const rows = await this.db.q.select({ r: prescription, patientName: coreTables.party.legalName, patientIdNumber: coreTables.party.idNumber, recordNumber: patient.recordNumber, birthDate: patient.birthDate })
      .from(prescription).innerJoin(patient, eq(patient.id, prescription.patientId)).innerJoin(coreTables.party, eq(coreTables.party.id, patient.partyId))
      .where(and(eq(prescription.companyId, this.db.companyId), cond)).orderBy(desc(prescription.issuedDate), desc(prescription.createdAt));
    const prs = await this.clinic.listPractitioners();
    return rows.map((x) => {
      const p = prs.find((y) => y.id === x.r.practitionerId);
      return { ...x.r, patientName: x.patientName, patientIdNumber: x.patientIdNumber, recordNumber: x.recordNumber, age: x.birthDate ? ageAt(x.birthDate, x.r.issuedDate) : null,
        practitionerName: p?.name ?? '—', specialty: p?.specialty ?? '', licenseNumber: p?.licenseNumber ?? null, isOptical: x.r.kind === 'optical' };
    });
  }
  listPrescriptions(patientId: string) { return this.prescriptionRows(eq(prescription.patientId, patientId)); }
  async getPrescription(id: string) {
    const [r] = await this.prescriptionRows(eq(prescription.id, id));
    if (!r) throw notFound('Receta', id);
    return r;
  }

  async createPrescription(input: { kind: 'optical' | 'medication'; patientId: string; practitionerId?: string | null; encounterId?: string | null; issuedDate?: string | null;
    validUntil?: string | null; optical?: OpticalRx | null; items?: MedicationItem[]; notes?: string | null }) {
    await this.clinic.getPatient(input.patientId);
    let practitionerId = input.practitionerId ?? null;
    let optical = input.optical ?? null;
    if (input.encounterId) {
      const e = await this.getEncounter(input.encounterId);
      if (e.patientId !== input.patientId) throw new DomainError('VALIDATION', 'La atención es de otro paciente', 'validation');
      practitionerId ??= e.practitionerId;
      if (input.kind === 'optical' && !optical) {
        // the encounter's refraction becomes the prescription: registered once
        const field = e.templateSnapshot.flatMap((s) => s.fields).find((f) => f.type === 'refraction');
        optical = (field ? e.values[field.key] : null) as OpticalRx | null;
      }
    }
    practitionerId ??= (await this.clinic.myPractitioner())?.id ?? null;
    if (!practitionerId) throw new DomainError('VALIDATION', 'Indique el profesional', 'validation', { issues: [{ path: 'practitionerId', message: 'Obligatorio' }] });
    if (input.kind === 'optical') {
      if (!optical?.od?.sphere || !optical?.oi?.sphere) throw fail([{ path: 'optical', message: 'Indique al menos la esfera de cada ojo' }]);
      const issues = validateRefraction(optical, 'optical');
      if (issues.length) throw fail(issues);
    } else if (!input.items?.length) {
      throw fail([{ path: 'items', message: 'Agregue al menos un medicamento' }]);
    }
    const issuedDate = input.issuedDate ?? (await this.clinic.today());
    const id = newId();
    await this.db.q.insert(prescription).values({ id, companyId: this.db.companyId, number: await this.nextNumber(OPTICS_ENTITIES.prescription, issuedDate), kind: input.kind,
      patientId: input.patientId, practitionerId, encounterId: input.encounterId ?? null, issuedDate, validUntil: input.validUntil ?? null,
      optical: input.kind === 'optical' ? optical : null, items: input.kind === 'medication' ? input.items ?? [] : [], notes: input.notes ?? null, createdBy: this.db.ctx.userId });
    return this.getPrescription(id);
  }

  async voidPrescription(id: string, reason: string) {
    const r = await this.getPrescription(id);
    if (r.status === 'voided') throw new DomainError('ALREADY_VOIDED', 'La receta ya está anulada', 'business_rule');
    await this.db.q.update(prescription).set({ status: 'voided', voidReason: reason }).where(eq(prescription.id, id));
    return this.getPrescription(id);
  }

  // ---------- laboratory orders ----------
  private async labRows(cond: SQL) {
    const rows = await this.db.q.select({ o: labOrder, patientName: coreTables.party.legalName, recordNumber: patient.recordNumber, partyId: patient.partyId })
      .from(labOrder).innerJoin(patient, eq(patient.id, labOrder.patientId)).innerJoin(coreTables.party, eq(coreTables.party.id, patient.partyId))
      .where(and(eq(labOrder.companyId, this.db.companyId), cond)).orderBy(desc(labOrder.orderDate), desc(labOrder.createdAt)).limit(1000);
    const labIds = [...new Set(rows.map((r) => r.o.labPartyId).filter((x): x is string => !!x))];
    const labs = labIds.length ? await this.db.q.select({ id: coreTables.party.id, name: coreTables.party.legalName }).from(coreTables.party).where(inArray(coreTables.party.id, labIds)) : [];
    const today = await this.clinic.today();
    return rows.map((r) => ({ ...r.o, patientName: r.patientName, recordNumber: r.recordNumber, partyId: r.partyId, labName: labs.find((l) => l.id === r.o.labPartyId)?.name ?? null,
      overdue: !!r.o.dueDate && r.o.dueDate < today && ['draft', 'sent', 'received'].includes(r.o.status) }));
  }
  listLabOrders(q: { status?: string; patientId?: string }) {
    const conds: SQL[] = [sql`true`];
    if (q.status) conds.push(eq(labOrder.status, q.status as LabStatus));
    if (q.patientId) conds.push(eq(labOrder.patientId, q.patientId));
    return this.labRows(and(...conds)!);
  }
  async getLabOrder(id: string) {
    const [r] = await this.labRows(eq(labOrder.id, id));
    if (!r) throw notFound('Orden de laboratorio', id);
    // reception sees the optical values it has to send to the lab, never the clinical record
    const rx = r.prescriptionId ? await this.getPrescription(r.prescriptionId) : null;
    return { ...r, prescription: rx ? { id: rx.id, number: rx.number, kind: rx.kind, optical: rx.optical, issuedDate: rx.issuedDate } : null };
  }

  async saveLabOrder(id: string | null, input: { kind: 'optical' | 'clinical'; patientId: string; practitionerId?: string | null; prescriptionId?: string | null; encounterId?: string | null;
    labPartyId?: string | null; orderDate?: string | null; dueDate?: string | null; items: LabItem[]; instructions?: string | null; labCost?: string | null }) {
    await this.clinic.getPatient(input.patientId);
    if (input.prescriptionId) {
      const rx = await this.getPrescription(input.prescriptionId);
      if (rx.patientId !== input.patientId) throw new DomainError('VALIDATION', 'La receta es de otro paciente', 'validation');
      if (rx.status !== 'active') throw new DomainError('VALIDATION', 'La receta está anulada', 'validation');
    } else if (input.kind === 'optical') {
      throw fail([{ path: 'prescriptionId', message: 'Una orden óptica necesita la receta' }]);
    }
    if (input.labPartyId) {
      const lab = await this.parties.get(input.labPartyId);
      if (!lab.roles.includes('supplier')) throw fail([{ path: 'labPartyId', message: 'El laboratorio debe ser un proveedor' }]);
    }
    if (!input.items.length) throw fail([{ path: 'items', message: 'Agregue al menos un ítem' }]);
    const values = { kind: input.kind, patientId: input.patientId, practitionerId: input.practitionerId ?? null, prescriptionId: input.prescriptionId ?? null, encounterId: input.encounterId ?? null,
      labPartyId: input.labPartyId ?? null, dueDate: input.dueDate ?? null, items: input.items, instructions: input.instructions ?? null, labCost: input.labCost ?? null,
      updatedAt: new Date().toISOString(), updatedBy: this.db.ctx.userId };
    if (id) {
      const cur = await this.getLabOrder(id);
      if (cur.status !== 'draft') throw new DomainError('NOT_DRAFT', 'Solo se modifican órdenes en borrador', 'business_rule');
      await this.db.q.update(labOrder).set({ ...values, version: sql`${labOrder.version} + 1` }).where(eq(labOrder.id, id));
      return this.getLabOrder(id);
    }
    const orderDate = input.orderDate ?? (await this.clinic.today());
    const lid = newId();
    await this.db.q.insert(labOrder).values({ id: lid, companyId: this.db.companyId, number: await this.nextNumber(OPTICS_ENTITIES.labOrder, orderDate), orderDate, ...values, createdBy: this.db.ctx.userId });
    return this.getLabOrder(lid);
  }

  async setLabStatus(id: string, status: LabStatus, input: { reason?: string | null; results?: string | null; labCost?: string | null }) {
    const o = await this.getLabOrder(id);
    if (!LAB_FLOW[o.status].includes(status)) throw new DomainError('INVALID_TRANSITION', `Una orden ${o.status} no puede pasar a ${status}`, 'business_rule');
    if (status === 'cancelled' && !input.reason) throw fail([{ path: 'reason', message: 'Indique el motivo' }]);
    if (status === 'cancelled' && o.invoiceId) throw new DomainError('INVOICED', 'La orden ya se facturó: emita una nota de crédito en Ventas', 'business_rule');
    const now = new Date().toISOString();
    await this.db.q.update(labOrder).set({
      status, updatedAt: now, updatedBy: this.db.ctx.userId, version: sql`${labOrder.version} + 1`,
      ...(status === 'sent' ? { sentAt: now } : {}), ...(status === 'received' ? { receivedAt: now, results: input.results ?? o.results, labCost: input.labCost ?? o.labCost } : {}),
      ...(status === 'delivered' ? { deliveredAt: now } : {}), ...(status === 'cancelled' ? { cancelReason: input.reason ?? null } : {}),
    }).where(eq(labOrder.id, id));
    await this.events.publish(LabOrderStatusChanged, { aggregateId: id, payload: { labOrderId: id, number: o.number, patientId: o.patientId, status } });
    return this.getLabOrder(id);
  }

  /** Sells the order (frame from stock, lenses and treatments as services) with an optional down payment applied to the invoice. */
  async billLabOrder(id: string, input: { docDate?: string | null; warehouseId?: string | null; lines: Array<{ productId: string; description?: string | null; qty: string; unitPrice?: string | null }>;
    payment?: PaymentInput | null }) {
    const o = await this.getLabOrder(id);
    if (o.invoiceId) throw new DomainError('ALREADY_INVOICED', `La orden ya tiene la factura ${o.invoiceNumber ?? ''}`, 'business_rule');
    if (o.status === 'cancelled') throw new DomainError('CANCELLED', 'La orden está anulada', 'business_rule');
    if (!input.lines.length) throw fail([{ path: 'lines', message: 'Agregue lo que se vende' }]);
    const sales = await this.ports.resolve(SalesPortToken);
    const docDate = input.docDate ?? (await this.clinic.today());
    const inv = await sales.createInvoice({ customerId: o.partyId, docDate, warehouseId: input.warehouseId ?? null, paymentMethod: input.payment ? input.payment.method : 'credit',
      issue: true, notes: `Orden ${o.number}`, lines: input.lines.map((l) => ({ productId: l.productId, description: l.description ?? null, qty: l.qty, unitPrice: l.unitPrice ?? null })) });
    let collectionId: string | null = null;
    if (input.payment) {
      const amount = dec(input.payment.amount || inv.total);
      if (amount.gt(0)) {
        const c = await sales.collect({ customerId: o.partyId, docDate, method: input.payment.method, amount: amount.toString(), bankAccountId: input.payment.bankAccountId ?? null,
          reference: input.payment.reference ?? null, allocations: [{ invoiceId: inv.id, amount: (amount.gt(inv.total) ? dec(inv.total) : amount).toString() }] });
        collectionId = c.id;
      }
    }
    await this.db.q.update(labOrder).set({ invoiceId: inv.id, invoiceNumber: inv.number, collectionId }).where(eq(labOrder.id, id));
    const [balance] = await sales.invoices({ ids: [inv.id] });
    return { ...(await this.getLabOrder(id)), invoice: { ...inv, balance: balance?.balance ?? inv.total } };
  }

  // ---------- patient views ----------
  /** Everything that happened to a patient, newest first; clinical items only for users who may read the record. */
  async timeline(patientId: string) {
    await this.clinic.getPatient(patientId);
    const clinical = await this.clinic.can('optics.clinical.read');
    const items: Array<{ date: string; kind: string; id: string; title: string; detail: string | null; status: string }> = [];
    for (const a of await this.clinic.listAppointments({ patientId })) {
      items.push({ date: a.startsAt, kind: 'appointment', id: a.id, title: a.typeName, detail: a.invoiceNumber ? `Factura ${a.invoiceNumber}` : a.reason, status: a.status });
    }
    if (clinical) {
      for (const e of await this.listEncounters(patientId)) items.push({ date: e.encounterDate, kind: 'encounter', id: e.id, title: e.templateName, detail: e.diagnosis, status: e.status });
      for (const r of await this.listPrescriptions(patientId)) items.push({ date: r.issuedDate, kind: 'prescription', id: r.id, title: `Receta ${r.number}`, detail: r.kind === 'optical' ? 'Óptica' : 'Medicamentos', status: r.status });
    }
    for (const l of await this.listLabOrders({ patientId })) items.push({ date: l.orderDate, kind: 'lab_order', id: l.id, title: `Orden ${l.number}`, detail: l.labName, status: l.status });
    return items.sort((a, b) => b.date.localeCompare(a.date));
  }

  /** Evolution of the numeric values recorded in the encounters (vitals, intraocular pressure, sphere…). */
  async measurements(patientId: string) {
    const enc = (await this.listEncounters(patientId)).reverse();
    const series = new Map<string, { key: string; label: string; unit: string | null; points: Array<{ date: string; value: number; encounterId: string }> }>();
    for (const e of enc) {
      for (const m of numericValues(e.templateSnapshot, e.values)) {
        const s = series.get(m.key) ?? { key: m.key, label: m.label, unit: m.unit, points: [] };
        s.points.push({ date: e.encounterDate, value: m.value, encounterId: e.id });
        series.set(m.key, s);
      }
    }
    return [...series.values()];
  }
}
