import { Injectable, type OnModuleInit } from '@nestjs/common';
import { and, asc, eq, gte, ilike, inArray, lt, ne, or, sql, type SQL } from 'drizzle-orm';
import { coreTables, DbService, EntityRegistry, EventBus, NumberingService, PartiesService, PermissionService, PortRegistryService } from '@erp/core';
import { dec, DomainError, newId, notFound, todayIn } from '@erp/kernel';
import { SalesPortToken } from '@erp/sales/contracts';
import { AppointmentAttended, OPTICS_ENTITIES } from '../contracts/index.js';
import { ageAt, freeSlots, overlaps, withinSchedule } from '../domain/agenda.js';
import { addMinutes, zonedToUtc } from '../domain/time.js';
import { appointment, type AppointmentStatus, appointmentType, patient, practitioner, schedule } from '../infrastructure/schema.js';

export interface PartyData { idType: 'national_id' | 'passport' | 'foreign_id' | 'tax_id'; idNumber: string; legalName: string; email?: string | null; phone?: string | null }
export interface PatientInput {
  partyId?: string | null; party?: PartyData | null; birthDate?: string | null; sex?: 'female' | 'male' | 'other' | null; bloodType?: string | null; allergies?: string | null;
  occupation?: string | null; emergencyContact?: string | null; insurance?: string | null; notes?: string | null; isActive?: boolean;
}
export interface PaymentInput { method: 'cash' | 'transfer' | 'card' | 'check' | 'other'; amount?: string | null; bankAccountId?: string | null; reference?: string | null }

/** Postgres returns timestamptz as text; the API always answers in ISO 8601. */
const iso = (v: string) => new Date(v).toISOString();
const ACTIVE: AppointmentStatus[] = ['scheduled', 'confirmed', 'attended'];
const TRANSITIONS: Record<AppointmentStatus, AppointmentStatus[]> = {
  scheduled: ['confirmed', 'attended', 'no_show', 'cancelled'], confirmed: ['attended', 'no_show', 'cancelled'], attended: [], no_show: [], cancelled: [],
};

/** Patients, practitioners and their schedules, appointment types and the agenda (no overlaps, inside working hours). */
@Injectable()
export class ClinicService implements OnModuleInit {
  constructor(
    private readonly db: DbService, private readonly ports: PortRegistryService, private readonly numbering: NumberingService, private readonly events: EventBus,
    private readonly parties: PartiesService, private readonly entities: EntityRegistry, private readonly permissions: PermissionService,
  ) {}

  onModuleInit(): void {
    this.entities.register({
      entity: OPTICS_ENTITIES.patient, moduleCode: 'optics', label: 'Paciente', readPermission: 'optics.patient.read', writePermission: 'optics.patient.write',
      fields: [{ key: 'recordNumber', label: 'Historia', type: 'text' }, { key: 'name', label: 'Nombre', type: 'text' }, { key: 'idNumber', label: 'Identificación', type: 'text' }],
      load: async (id) => this.getPatient(id).catch(() => null), title: (r) => `Paciente ${String(r.name ?? '')}`, link: (id) => `/optics/patients?id=${id}`,
    });
    this.entities.register({
      entity: OPTICS_ENTITIES.appointment, moduleCode: 'optics', label: 'Cita', readPermission: 'optics.appointment.read', writePermission: 'optics.appointment.write',
      fields: [{ key: 'patientName', label: 'Paciente', type: 'text' }, { key: 'startsAt', label: 'Fecha', type: 'text' }],
      load: async (id) => this.getAppointment(id).catch(() => null), title: (r) => `Cita de ${String(r.patientName ?? '')}`, link: (id) => `/optics/agenda?appointment=${id}`,
    });
  }

  async tz() {
    return this.db.memo(`clinic:tz:${this.db.companyId}`, async () => {
      const [c] = await this.db.q.select({ tz: coreTables.company.timezone }).from(coreTables.company).where(eq(coreTables.company.id, this.db.companyId));
      return c?.tz ?? 'America/Guayaquil';
    });
  }
  async today() { return todayIn(await this.tz()); }
  localDate = async (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: await this.tz() }).format(new Date(iso));
  can(permission: string) { return this.permissions.can(permission); }

  /** Finds or creates the party behind a patient / practitioner and gives it the role it needs. */
  async partyFor(input: { partyId?: string | null; party?: PartyData | null }, role: string) {
    let partyId = input.partyId ?? null;
    if (!partyId) {
      if (!input.party) throw new DomainError('VALIDATION', 'Indique la persona', 'validation', { issues: [{ path: 'party', message: 'Obligatorio' }] });
      const [found] = await this.db.q.select({ id: coreTables.party.id }).from(coreTables.party)
        .where(and(eq(coreTables.party.companyId, this.db.companyId), eq(coreTables.party.idNumber, input.party.idNumber), sql`${coreTables.party.deletedAt} is null`));
      partyId = found?.id ?? (await this.parties.create({ kind: input.party.idType === 'tax_id' ? 'organization' : 'person', ...input.party, roles: [role] })).id;
    }
    const p = await this.parties.get(partyId);
    if (!p.roles.includes(role)) await this.parties.addRole(partyId, role);
    return partyId;
  }

  // ---------- patients ----------
  async listPatients(q: { q?: string; limit?: number }) {
    const conds: SQL[] = [eq(patient.companyId, this.db.companyId)];
    if (q.q) {
      const t = `%${q.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      conds.push(or(ilike(coreTables.party.legalName, t), ilike(coreTables.party.idNumber, t), ilike(patient.recordNumber, t))!);
    }
    const rows = await this.db.q.select({ p: patient, name: coreTables.party.legalName, idNumber: coreTables.party.idNumber, phone: coreTables.party.phone, email: coreTables.party.email })
      .from(patient).innerJoin(coreTables.party, eq(coreTables.party.id, patient.partyId)).where(and(...conds)).orderBy(asc(coreTables.party.legalName)).limit(q.limit ?? 100);
    const today = await this.today();
    return rows.map((r) => ({ ...r.p, name: r.name, idNumber: r.idNumber, phone: r.phone, email: r.email, age: r.p.birthDate ? ageAt(r.p.birthDate, today) : null }));
  }

  async getPatient(id: string) {
    const [r] = await this.db.q.select({ p: patient, name: coreTables.party.legalName, idNumber: coreTables.party.idNumber, idType: coreTables.party.idType, phone: coreTables.party.phone,
      email: coreTables.party.email }).from(patient).innerJoin(coreTables.party, eq(coreTables.party.id, patient.partyId)).where(and(eq(patient.id, id), eq(patient.companyId, this.db.companyId)));
    if (!r) throw notFound('Paciente', id);
    return { ...r.p, name: r.name, idNumber: r.idNumber, idType: r.idType, phone: r.phone, email: r.email, age: r.p.birthDate ? ageAt(r.p.birthDate, await this.today()) : null };
  }

  async savePatient(id: string | null, input: PatientInput) {
    const values = { birthDate: input.birthDate ?? null, sex: input.sex ?? null, bloodType: input.bloodType ?? null, allergies: input.allergies ?? null, occupation: input.occupation ?? null,
      emergencyContact: input.emergencyContact ?? null, insurance: input.insurance ?? null, notes: input.notes ?? null, isActive: input.isActive ?? true,
      updatedAt: new Date().toISOString(), updatedBy: this.db.ctx.userId };
    if (id) {
      const cur = await this.getPatient(id);
      if (input.party) await this.parties.update(cur.partyId, { legalName: input.party.legalName, email: input.party.email ?? null, phone: input.party.phone ?? null });
      await this.db.q.update(patient).set({ ...values, version: sql`${patient.version} + 1` }).where(eq(patient.id, id));
      return this.getPatient(id);
    }
    // customers so consultations and eyeglasses can be invoiced to them
    const partyId = await this.partyFor(input, 'customer');
    const [dup] = await this.db.q.select({ id: patient.id }).from(patient).where(and(eq(patient.companyId, this.db.companyId), eq(patient.partyId, partyId)));
    if (dup) throw new DomainError('DUPLICATE', 'Esa persona ya tiene historia clínica', 'conflict', { patientId: dup.id });
    const type = await this.numbering.typeForEntity(OPTICS_ENTITIES.patient);
    if (!type) throw new DomainError('NO_SERIES', 'Configure la numeración de historias clínicas', 'business_rule');
    const recordNumber = (await this.numbering.next(type.id)).number;
    const pid = newId();
    await this.db.q.insert(patient).values({ id: pid, companyId: this.db.companyId, partyId, recordNumber, ...values, createdBy: this.db.ctx.userId });
    return this.getPatient(pid);
  }

  // ---------- practitioners and schedules ----------
  async listPractitioners() {
    const rows = await this.db.q.select({ p: practitioner, name: coreTables.party.legalName, idNumber: coreTables.party.idNumber }).from(practitioner)
      .innerJoin(coreTables.party, eq(coreTables.party.id, practitioner.partyId)).where(eq(practitioner.companyId, this.db.companyId)).orderBy(asc(coreTables.party.legalName));
    const blocks = await this.db.q.select().from(schedule).where(eq(schedule.companyId, this.db.companyId)).orderBy(asc(schedule.weekday), asc(schedule.startTime));
    return rows.map((r) => ({ ...r.p, name: r.name, idNumber: r.idNumber, schedule: blocks.filter((b) => b.practitionerId === r.p.id) }));
  }
  async getPractitioner(id: string) {
    const p = (await this.listPractitioners()).find((x) => x.id === id);
    if (!p) throw notFound('Profesional', id);
    return p;
  }

  async savePractitioner(id: string | null, input: { partyId?: string | null; party?: PartyData | null; userId?: string | null; code: string; specialty: string; licenseNumber?: string | null;
    color?: string | null; isActive?: boolean; schedule?: Array<{ weekday: number; startTime: string; endTime: string }> }) {
    for (const [i, b] of (input.schedule ?? []).entries()) {
      if (b.endTime <= b.startTime) throw new DomainError('VALIDATION', 'El horario termina antes de empezar', 'validation', { issues: [{ path: `schedule.${i}.endTime`, message: 'Fin anterior al inicio' }] });
      for (const o of (input.schedule ?? []).slice(i + 1)) {
        if (o.weekday === b.weekday && o.startTime < b.endTime && b.startTime < o.endTime) {
          throw new DomainError('VALIDATION', 'Hay bloques de horario que se cruzan el mismo día', 'validation', { issues: [{ path: `schedule.${i}`, message: 'Cruce' }] });
        }
      }
    }
    const values = { userId: input.userId ?? null, code: input.code, specialty: input.specialty, licenseNumber: input.licenseNumber ?? null, color: input.color ?? '#0e5a6b',
      isActive: input.isActive ?? true, updatedAt: new Date().toISOString() };
    let pid = id;
    try {
      if (id) {
        const rows = await this.db.q.update(practitioner).set({ ...values, version: sql`${practitioner.version} + 1` }).where(and(eq(practitioner.id, id), eq(practitioner.companyId, this.db.companyId))).returning();
        if (!rows.length) throw notFound('Profesional', id);
      } else {
        const partyId = await this.partyFor(input, 'employee');
        pid = newId();
        await this.db.q.insert(practitioner).values({ id: pid, companyId: this.db.companyId, partyId, ...values });
      }
    } catch (e) {
      if (JSON.stringify(e).includes('23505')) throw new DomainError('DUPLICATE', 'Ya existe un profesional con ese código o esa persona', 'conflict');
      throw e;
    }
    if (input.schedule) {
      await this.db.q.delete(schedule).where(eq(schedule.practitionerId, pid!));
      if (input.schedule.length) await this.db.q.insert(schedule).values(input.schedule.map((b) => ({ id: newId(), companyId: this.db.companyId, practitionerId: pid!, ...b })));
    }
    return this.getPractitioner(pid!);
  }

  /** The practitioner linked to the logged-in user, if any. */
  async myPractitioner() {
    if (!this.db.ctx.userId) return null;
    const [p] = await this.db.q.select().from(practitioner).where(and(eq(practitioner.companyId, this.db.companyId), eq(practitioner.userId, this.db.ctx.userId)));
    return p ?? null;
  }

  // ---------- appointment types ----------
  listTypes() { return this.db.q.select().from(appointmentType).where(eq(appointmentType.companyId, this.db.companyId)).orderBy(asc(appointmentType.name)); }
  async saveType(id: string | null, input: { code: string; name: string; minutes: number; serviceProductId?: string | null; recordTemplateId?: string | null; color?: string | null; isActive?: boolean }) {
    const values = { code: input.code, name: input.name, minutes: input.minutes, serviceProductId: input.serviceProductId ?? null, recordTemplateId: input.recordTemplateId ?? null,
      color: input.color ?? null, isActive: input.isActive ?? true };
    try {
      if (id) {
        const rows = await this.db.q.update(appointmentType).set(values).where(and(eq(appointmentType.id, id), eq(appointmentType.companyId, this.db.companyId))).returning();
        if (!rows.length) throw notFound('Tipo de cita', id);
        return rows[0]!;
      }
      const [row] = await this.db.q.insert(appointmentType).values({ id: newId(), companyId: this.db.companyId, ...values }).returning();
      return row!;
    } catch (e) {
      if (JSON.stringify(e).includes('23505')) throw new DomainError('DUPLICATE', `Ya existe el tipo de cita ${input.code}`, 'conflict');
      throw e;
    }
  }
  private async type(id: string) {
    const [t] = await this.db.q.select().from(appointmentType).where(and(eq(appointmentType.id, id), eq(appointmentType.companyId, this.db.companyId)));
    if (!t) throw notFound('Tipo de cita', id);
    return t;
  }

  // ---------- agenda ----------
  async listAppointments(q: { from?: string; to?: string; practitionerId?: string; patientId?: string; status?: string }) {
    const tz = await this.tz();
    const conds: SQL[] = [eq(appointment.companyId, this.db.companyId)];
    if (q.from) conds.push(gte(appointment.startsAt, zonedToUtc(q.from, '00:00', tz)));
    if (q.to) conds.push(lt(appointment.startsAt, zonedToUtc(nextDay(q.to), '00:00', tz)));
    if (q.practitionerId) conds.push(eq(appointment.practitionerId, q.practitionerId));
    if (q.patientId) conds.push(eq(appointment.patientId, q.patientId));
    if (q.status) conds.push(eq(appointment.status, q.status as AppointmentStatus));
    const rows = await this.db.q.select({ a: appointment, patientName: coreTables.party.legalName, recordNumber: patient.recordNumber, typeName: appointmentType.name, color: appointmentType.color })
      .from(appointment).innerJoin(patient, eq(patient.id, appointment.patientId)).innerJoin(coreTables.party, eq(coreTables.party.id, patient.partyId))
      .innerJoin(appointmentType, eq(appointmentType.id, appointment.appointmentTypeId)).where(and(...conds)).orderBy(asc(appointment.startsAt)).limit(2000);
    return rows.map((r) => ({ ...r.a, startsAt: iso(r.a.startsAt), endsAt: iso(r.a.endsAt), patientName: r.patientName, recordNumber: r.recordNumber, typeName: r.typeName, color: r.color }));
  }

  async getAppointment(id: string) {
    const [a] = await this.listAppointmentsBy(eq(appointment.id, id));
    if (!a) throw notFound('Cita', id);
    return a;
  }
  private async listAppointmentsBy(cond: SQL) {
    const rows = await this.db.q.select({ a: appointment, patientName: coreTables.party.legalName, recordNumber: patient.recordNumber, partyId: patient.partyId, typeName: appointmentType.name,
      recordTemplateId: appointmentType.recordTemplateId, serviceProductId: appointmentType.serviceProductId })
      .from(appointment).innerJoin(patient, eq(patient.id, appointment.patientId)).innerJoin(coreTables.party, eq(coreTables.party.id, patient.partyId))
      .innerJoin(appointmentType, eq(appointmentType.id, appointment.appointmentTypeId)).where(and(eq(appointment.companyId, this.db.companyId), cond));
    return rows.map((r) => ({ ...r.a, startsAt: iso(r.a.startsAt), endsAt: iso(r.a.endsAt), patientName: r.patientName, recordNumber: r.recordNumber, partyId: r.partyId, typeName: r.typeName, recordTemplateId: r.recordTemplateId,
      serviceProductId: r.serviceProductId }));
  }

  /** Free slots of a practitioner for a day and appointment type. */
  async slots(practitionerId: string, date: string, typeId: string) {
    const [p, t] = await Promise.all([this.getPractitioner(practitionerId), this.type(typeId)]);
    const busy = (await this.listAppointments({ from: date, to: date, practitionerId })).filter((a) => ACTIVE.includes(a.status)).map((a) => ({ start: a.startsAt, end: a.endsAt }));
    const now = new Date().toISOString();
    return freeSlots(p.schedule, date, t.minutes, busy, await this.tz()).filter((s) => s.start >= now);
  }

  /**
   * Validates a time for a practitioner and patient: inside the schedule (unless an extra slot is explicitly allowed) and without overlapping
   * other active appointments of either. A transaction-scoped advisory lock per practitioner serializes concurrent bookings of the same agenda.
   */
  private async assertBookable(input: { practitionerId: string; patientId: string; startsAt: string; endsAt: string; allowOutsideSchedule?: boolean }, excludeId?: string) {
    await this.db.q.execute(sql`select pg_advisory_xact_lock(hashtext(${`clinic:${input.practitionerId}`}))`);
    const p = await this.getPractitioner(input.practitionerId);
    if (!p.isActive) throw new DomainError('PRACTITIONER_INACTIVE', `${p.name} no está activo`, 'business_rule');
    const date = await this.localDate(input.startsAt);
    if (!input.allowOutsideSchedule && p.schedule.length && !withinSchedule(p.schedule, date, { start: input.startsAt, end: input.endsAt }, await this.tz())) {
      throw new DomainError('OUTSIDE_SCHEDULE', `La cita está fuera del horario de ${p.name}`, 'business_rule');
    }
    const iv = { start: input.startsAt, end: input.endsAt };
    const others = await this.db.q.select({ id: appointment.id, practitionerId: appointment.practitionerId, patientId: appointment.patientId, start: appointment.startsAt, end: appointment.endsAt })
      .from(appointment).where(and(eq(appointment.companyId, this.db.companyId), inArray(appointment.status, ACTIVE), lt(appointment.startsAt, input.endsAt), sql`${appointment.endsAt} > ${input.startsAt}`,
        or(eq(appointment.practitionerId, input.practitionerId), eq(appointment.patientId, input.patientId)), excludeId ? ne(appointment.id, excludeId) : sql`true`));
    const clash = others.find((o) => overlaps(iv, o));
    if (clash) {
      throw new DomainError('SCHEDULE_CONFLICT', clash.practitionerId === input.practitionerId ? `${p.name} ya tiene una cita en ese horario` : 'El paciente ya tiene una cita en ese horario',
        'conflict', { appointmentId: clash.id });
    }
  }

  async createAppointment(input: { patientId: string; practitionerId: string; appointmentTypeId: string; startsAt: string; reason?: string | null; notes?: string | null; allowOutsideSchedule?: boolean }) {
    const t = await this.type(input.appointmentTypeId);
    if (!t.isActive) throw new DomainError('VALIDATION', 'El tipo de cita está inactivo', 'validation');
    const pt = await this.getPatient(input.patientId);
    if (!pt.isActive) throw new DomainError('VALIDATION', 'El paciente está inactivo', 'validation');
    const startsAt = new Date(input.startsAt).toISOString();
    const endsAt = addMinutes(startsAt, t.minutes);
    await this.assertBookable({ ...input, startsAt, endsAt });
    const id = newId();
    await this.db.q.insert(appointment).values({ id, companyId: this.db.companyId, patientId: input.patientId, practitionerId: input.practitionerId, appointmentTypeId: t.id, startsAt, endsAt,
      reason: input.reason ?? null, notes: input.notes ?? null, createdBy: this.db.ctx.userId, updatedBy: this.db.ctx.userId });
    return this.getAppointment(id);
  }

  async reschedule(id: string, input: { startsAt: string; practitionerId?: string; allowOutsideSchedule?: boolean }) {
    const a = await this.getAppointment(id);
    if (!['scheduled', 'confirmed'].includes(a.status)) throw new DomainError('NOT_RESCHEDULABLE', 'Solo se reprograman citas pendientes', 'business_rule');
    const t = await this.type(a.appointmentTypeId);
    const startsAt = new Date(input.startsAt).toISOString();
    const endsAt = addMinutes(startsAt, t.minutes);
    const practitionerId = input.practitionerId ?? a.practitionerId;
    await this.assertBookable({ practitionerId, patientId: a.patientId, startsAt, endsAt, allowOutsideSchedule: input.allowOutsideSchedule }, id);
    await this.db.q.update(appointment).set({ startsAt, endsAt, practitionerId, status: 'scheduled', updatedAt: new Date().toISOString(), updatedBy: this.db.ctx.userId,
      version: sql`${appointment.version} + 1` }).where(eq(appointment.id, id));
    return this.getAppointment(id);
  }

  async setStatus(id: string, status: AppointmentStatus, reason?: string | null) {
    const a = await this.getAppointment(id);
    if (!TRANSITIONS[a.status].includes(status)) throw new DomainError('INVALID_TRANSITION', `Una cita ${a.status} no puede pasar a ${status}`, 'business_rule');
    if (status === 'cancelled' && !reason) throw new DomainError('VALIDATION', 'Indique el motivo de la cancelación', 'validation', { issues: [{ path: 'reason', message: 'Obligatorio' }] });
    await this.db.q.update(appointment).set({ status, cancelReason: status === 'cancelled' ? reason ?? null : a.cancelReason, updatedAt: new Date().toISOString(), updatedBy: this.db.ctx.userId,
      version: sql`${appointment.version} + 1` }).where(eq(appointment.id, id));
    if (status === 'attended') {
      await this.events.publish(AppointmentAttended, { aggregateId: id, payload: { appointmentId: id, patientId: a.patientId, practitionerId: a.practitionerId, startsAt: a.startsAt } });
    }
    return this.getAppointment(id);
  }

  /** Invoices the consultation (the appointment type's service) and optionally records the payment. */
  async invoiceAppointment(id: string, input: { unitPrice?: string | null; payment?: PaymentInput | null }) {
    const a = await this.getAppointment(id);
    if (a.status !== 'attended') throw new DomainError('NOT_ATTENDED', 'Solo se factura una cita atendida', 'business_rule');
    if (a.invoiceId) throw new DomainError('ALREADY_INVOICED', `La cita ya tiene la factura ${a.invoiceNumber ?? ''}`, 'business_rule');
    if (!a.serviceProductId) throw new DomainError('NO_SERVICE', 'Configure el servicio que se factura en el tipo de cita', 'business_rule');
    const sales = await this.ports.resolve(SalesPortToken);
    const inv = await sales.createInvoice({ customerId: a.partyId, docDate: await this.localDate(a.startsAt), paymentMethod: input.payment?.method ?? 'credit', issue: true,
      notes: `${a.typeName} · historia ${a.recordNumber}`, lines: [{ productId: a.serviceProductId, qty: '1', unitPrice: input.unitPrice ?? null }] });
    if (input.payment) {
      const amount = dec(input.payment.amount || inv.total);
      if (amount.gt(0)) {
        await sales.collect({ customerId: a.partyId, docDate: await this.localDate(a.startsAt), method: input.payment.method, amount: amount.toString(), bankAccountId: input.payment.bankAccountId ?? null,
          reference: input.payment.reference ?? null, allocations: [{ invoiceId: inv.id, amount: (amount.gt(inv.total) ? dec(inv.total) : amount).toString() }] });
      }
    }
    await this.db.q.update(appointment).set({ invoiceId: inv.id, invoiceNumber: inv.number }).where(eq(appointment.id, id));
    return { ...(await this.getAppointment(id)), invoice: inv };
  }

  /** Agenda statistics: appointments by practitioner and status, attendance rate. */
  async agendaReport(from: string, to: string) {
    const rows = await this.listAppointments({ from, to });
    const prs = await this.listPractitioners();
    return prs.map((p) => {
      const mine = rows.filter((r) => r.practitionerId === p.id);
      const by = (s: AppointmentStatus) => mine.filter((r) => r.status === s).length;
      const closed = by('attended') + by('no_show');
      return { practitionerId: p.id, name: p.name, specialty: p.specialty, total: mine.length, attended: by('attended'), noShow: by('no_show'), cancelled: by('cancelled'),
        pending: by('scheduled') + by('confirmed'), attendanceRate: closed ? Math.round((by('attended') / closed) * 1000) / 10 : null, invoiced: mine.filter((r) => r.invoiceId).length };
    }).filter((r) => r.total > 0);
  }

  patientsByIds(ids: string[]) {
    return ids.length ? this.db.q.select({ id: patient.id, partyId: patient.partyId }).from(patient).where(and(eq(patient.companyId, this.db.companyId), inArray(patient.id, ids))) : Promise.resolve([]);
  }
}

function nextDay(date: string) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
