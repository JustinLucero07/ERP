import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, VALID } from './helpers.js';
import { phase2Company, type Phase2Ctx } from './phase2-helpers.js';

const plusDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** The next Monday after today in Ecuador (UTC−5): the agenda only offers future slots. */
const MON = (() => {
  const today = new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10);
  const dow = new Date(`${today}T00:00:00Z`).getUTCDay();
  return plusDays(today, ((8 - dow) % 7) || 7);
})();

describe('Fase 6b — óptica y clínicas: agenda, historia clínica configurable, recetas, laboratorio y venta', () => {
  let x: Phase2Ctx;
  let doctor: Client;
  let reception: Client;
  const ids: Record<string, string> = {};

  const userWithRole = async (email: string, roleCode: string) => {
    const role = (await x.admin.get('/roles')).body.find((r: { code: string }) => r.code === roleCode);
    const u = await x.admin.post('/users', { email: `${email}-${x.companyId.slice(-8)}@test.local`, fullName: email, password: 'Clave12345' });
    await x.admin.post(`/users/${u.body.id}/roles`, { roleId: role.id, scopeType: 'company' });
    const c = new Client(x.api.baseUrl);
    await c.login(u.body.email, 'Clave12345', x.companyId);
    return { client: c, userId: u.body.id as string };
  };

  beforeAll(async () => {
    x = await phase2Company(VALID.rucOptics, 'Óptica Visión S.A.');
    ids.consult = (await x.admin.post('/inventory/products', { code: 'CONS', name: 'Consulta optométrica', type: 'service', baseUomId: x.uom.UND, saleTaxId: x.iva0, salePrice: '25' })).body.id;
    ids.frame = (await x.admin.post('/inventory/products', { code: 'ARM-01', name: 'Armazón metálico', type: 'stockable', baseUomId: x.uom.UND, saleTaxId: x.iva15, salePrice: '60' })).body.id;
    ids.lens = (await x.admin.post('/inventory/products', { code: 'LUN-AR', name: 'Lunas antirreflejo', type: 'service', baseUomId: x.uom.UND, saleTaxId: x.iva15, salePrice: '80' })).body.id;
    const adj = await x.admin.post('/inventory/adjustments', { docDate: '2026-11-01', warehouseId: x.wh1, reason: 'opening', lines: [{ productId: ids.frame, uomId: x.uom.UND, qty: 5, unitCost: '22' }] });
    await x.admin.post(`/inventory/adjustments/${adj.body.id}/post`);
    ids.lab = (await x.admin.post('/parties', { kind: 'organization', idType: 'tax_id', idNumber: VALID.rucSupplier, legalName: 'Laboratorio Óptico Andino', roles: ['supplier'], email: 'lab@test.local' })).body.id;
    const d = await userWithRole('optometra', 'clinician');
    doctor = d.client;
    reception = (await userWithRole('recepcion', 'clinic_reception')).client;
    const pr = await x.admin.post('/optics/practitioners', { party: { idType: 'national_id', idNumber: VALID.cedula, legalName: 'Dra. Paula Ortiz' }, userId: d.userId, code: 'OPT1',
      specialty: 'Optometría', licenseNumber: '1027-2015-1234', schedule: [{ weekday: 1, startTime: '09:00', endTime: '12:00' }, { weekday: 3, startTime: '14:00', endTime: '18:00' }] });
    expect(pr.status).toBe(201);
    ids.practitioner = pr.body.id;
    ids.template = (await x.admin.get('/optics/record-templates')).body.find((t: { code: string }) => t.code === 'OPT-GEN').id;
    ids.type = (await x.admin.post('/optics/appointment-types', { code: 'CONS', name: 'Consulta optométrica', minutes: 30, serviceProductId: ids.consult, recordTemplateId: ids.template })).body.id;
  }, 90_000);
  afterAll(async () => x?.api.close());

  it('registers a patient once (clinical record number) and books without overlaps, inside the schedule', async () => {
    const p = await reception.post('/optics/patients', { party: { idType: 'national_id', idNumber: VALID.cedula2, legalName: 'Carlos Méndez', phone: '0991234567' },
      birthDate: '1990-12-08', sex: 'male', allergies: 'Ninguna conocida' });
    expect(p.status).toBe(201);
    // age is computed against today (company time zone); born 1990-12-08
    const now = new Date(Date.now() - 5 * 3600_000);
    const age = now.getUTCFullYear() - 1990 - (now.getUTCMonth() < 11 || (now.getUTCMonth() === 11 && now.getUTCDate() < 8) ? 1 : 0);
    expect(p.body).toMatchObject({ recordNumber: 'HC-000001', name: 'Carlos Méndez', age });
    ids.patient = p.body.id;
    expect((await reception.post('/optics/patients', { party: { idType: 'national_id', idNumber: VALID.cedula2, legalName: 'Carlos Méndez' } })).body.error.code).toBe('DUPLICATE');

    // next Monday (MON): 09:00–12:00 local in 30-minute slots
    const slots = (await reception.get(`/optics/appointments/slots?practitionerId=${ids.practitioner}&date=${MON}&appointmentTypeId=${ids.type}`)).body;
    expect(slots[0].start).toBe(`${MON}T14:00:00.000Z`);
    expect(slots).toHaveLength(11);  // 09:00 … 11:30 every 15 minutes
    const a = await reception.post('/optics/appointments', { patientId: ids.patient, practitionerId: ids.practitioner, appointmentTypeId: ids.type, startsAt: `${MON}T09:00:00-05:00`, reason: 'Visión borrosa de lejos' });
    expect(a.status).toBe(201);
    expect(a.body).toMatchObject({ status: 'scheduled', endsAt: `${MON}T14:30:00.000Z`, typeName: 'Consulta optométrica' });
    ids.appointment = a.body.id;
    const p2 = (await reception.post('/optics/patients', { party: { idType: 'passport', idNumber: 'AB123456', legalName: 'Ana Ruiz' } })).body.id;
    const clash = await reception.post('/optics/appointments', { patientId: p2, practitionerId: ids.practitioner, appointmentTypeId: ids.type, startsAt: `${MON}T09:15:00-05:00` });
    expect(clash.body.error).toMatchObject({ code: 'SCHEDULE_CONFLICT' });
    expect((await reception.post('/optics/appointments', { patientId: p2, practitionerId: ids.practitioner, appointmentTypeId: ids.type, startsAt: `${MON}T13:00:00-05:00` })).body.error.code)
      .toBe('OUTSIDE_SCHEDULE');
    const extra = await reception.post('/optics/appointments', { patientId: p2, practitionerId: ids.practitioner, appointmentTypeId: ids.type, startsAt: `${MON}T13:00:00-05:00`, allowOutsideSchedule: true });
    expect(extra.status).toBe(201);
    expect((await reception.post(`/optics/appointments/${extra.body.id}/status`, { status: 'cancelled' })).body.error.code).toBe('VALIDATION');
    expect((await reception.post(`/optics/appointments/${extra.body.id}/status`, { status: 'cancelled', reason: 'El paciente reprogramará' })).body.status).toBe('cancelled');
  });

  it('keeps the clinical record away from reception', async () => {
    expect((await reception.get(`/optics/patients/${ids.patient}/encounters`)).status).toBe(403);
    expect((await reception.post('/optics/encounters', { patientId: ids.patient, appointmentId: ids.appointment })).status).toBe(403);
  });

  it('records an encounter on the template, signs it (immutable afterwards) and corrects it with an addendum', async () => {
    const e = await doctor.post('/optics/encounters', { patientId: ids.patient, appointmentId: ids.appointment });
    expect(e.status).toBe(201);
    expect(e.body).toMatchObject({ status: 'draft', practitionerName: 'Dra. Paula Ortiz', templateName: 'Consulta optométrica', encounterDate: `${MON}` });
    ids.encounter = e.body.id;
    // the same appointment opens the same encounter
    expect((await doctor.post('/optics/encounters', { patientId: ids.patient, appointmentId: ids.appointment })).body.id).toBe(ids.encounter);
    const bad = await doctor.put(`/optics/encounters/${ids.encounter}`, { values: { refraction: { od: { sphere: '-1.30' }, oi: { sphere: '-2.00' } }, iop_od: 90 } });
    expect(bad.body.error.details.issues.map((i: { path: string }) => i.path).sort()).toEqual(['values.iop_od', 'values.refraction.od.sphere']);
    const values = { reason: 'Visión borrosa de lejos al conducir', uses_glasses: false, iop_od: 14, iop_oi: 15,
      refraction: { od: { sphere: '-1.75', cylinder: '-0.50', axis: '180', va: '20/20' }, oi: { sphere: '-2.00', va: '20/20' }, pd: '63', lensType: 'Monofocal' }, lens_recommendation: 'Monofocal' };
    expect((await doctor.put(`/optics/encounters/${ids.encounter}`, { values })).status).toBe(200);
    expect((await doctor.post(`/optics/encounters/${ids.encounter}/sign`)).body.error.message).toBe('Registre el diagnóstico');
    await doctor.put(`/optics/encounters/${ids.encounter}`, { values, diagnosisCode: 'H52.1', diagnosis: 'Miopía con astigmatismo leve OD', plan: 'Lentes monofocales con antirreflejo' });
    // only the practitioner who attended signs
    expect((await x.admin.post(`/optics/encounters/${ids.encounter}/sign`)).body.error.code).toBe('NOT_YOUR_ENCOUNTER');
    const signed = await doctor.post(`/optics/encounters/${ids.encounter}/sign`);
    expect(signed.body).toMatchObject({ status: 'signed' });
    expect((await reception.get(`/optics/appointments/${ids.appointment}`)).body.status).toBe('attended');
    expect((await doctor.put(`/optics/encounters/${ids.encounter}`, { values, diagnosis: 'otro' })).body.error.code).toBe('ENCOUNTER_SIGNED');
    const add = await doctor.post(`/optics/encounters/${ids.encounter}/addenda`, { text: 'Paciente refiere cefalea vespertina; control en 6 meses.' });
    expect(add.body.addenda).toHaveLength(1);
    const m = (await doctor.get(`/optics/patients/${ids.patient}/measurements`)).body;
    expect(m.map((s: { label: string }) => s.label)).toEqual(['Esfera OD', 'Esfera OI', 'Presión intraocular OD', 'Presión intraocular OI']);
  });

  it('issues the optical prescription from the encounter (registered once) and prints it', async () => {
    const rx = await doctor.post('/optics/prescriptions', { kind: 'optical', patientId: ids.patient, encounterId: ids.encounter, validUntil: plusDays(MON, 365) });
    expect(rx.status).toBe(201);
    expect(rx.body).toMatchObject({ number: 'REC-2026-00001', practitionerName: 'Dra. Paula Ortiz', optical: { od: { sphere: '-1.75', axis: '180' }, pd: '63' } });
    ids.rx = rx.body.id;
    expect((await doctor.post('/optics/prescriptions', { kind: 'medication', patientId: ids.patient, items: [] })).body.error.code).toBe('VALIDATION');
    const pdf = await doctor.raw('GET', `/records/optics.prescription/${ids.rx}/print`);
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get('content-type')).toContain('application/pdf');
  });

  it('invoices the consultation with its payment', async () => {
    const r = await reception.post(`/optics/appointments/${ids.appointment}/invoice`, { payment: { method: 'cash' } });
    expect(r.status).toBe(200);
    expect(r.body.invoice).toMatchObject({ status: 'posted', total: '25.000000' });
    expect((await x.admin.get(`/sales/invoices/${r.body.invoiceId}`)).body).toMatchObject({ paymentStatus: 'paid', customerId: expect.any(String) });
    expect((await reception.post(`/optics/appointments/${ids.appointment}/invoice`, {})).body.error.code).toBe('ALREADY_INVOICED');
  });

  it('sends the eyeglasses to the lab, sells them with a down payment and delivers them', async () => {
    const o = await reception.post('/optics/lab-orders', { kind: 'optical', patientId: ids.patient, prescriptionId: ids.rx, labPartyId: ids.lab, dueDate: plusDays(MON, 5),
      items: [{ kind: 'frame', description: 'Armazón metálico negro', productId: ids.frame }, { kind: 'lens', description: 'Lunas CR-39 antirreflejo' }] });
    expect(o.status).toBe(201);
    expect(o.body).toMatchObject({ number: 'LAB-2026-00001', status: 'draft', labName: 'Laboratorio Óptico Andino', prescription: { number: 'REC-2026-00001' } });
    ids.labOrder = o.body.id;
    const bill = await reception.post(`/optics/lab-orders/${ids.labOrder}/bill`, { warehouseId: x.wh1, payment: { method: 'cash', amount: '50' },
      lines: [{ productId: ids.frame, qty: '1' }, { productId: ids.lens, qty: '1' }] });
    expect(bill.status).toBe(200);
    // (60 + 80) × 1.15 = 161 ; 50 paid as down payment
    expect(bill.body.invoice).toMatchObject({ total: '161.000000', balance: '111.000000' });
    expect(Number((await x.admin.get(`/inventory/stock?productId=${ids.frame}`)).body[0].qty)).toBe(4);
    for (const status of ['sent', 'received', 'delivered']) {
      expect((await reception.post(`/optics/lab-orders/${ids.labOrder}/status`, { status, ...(status === 'received' ? { labCost: '35' } : {}) })).body.status).toBe(status);
    }
    expect((await reception.post(`/optics/lab-orders/${ids.labOrder}/status`, { status: 'cancelled', reason: 'Ya no lo quiere' })).body.error.code).toBe('INVALID_TRANSITION');  // delivered is final
    const tl = (await reception.get(`/optics/patients/${ids.patient}/timeline`)).body.map((t: { kind: string }) => t.kind);
    expect(tl).toEqual(expect.arrayContaining(['appointment', 'lab_order']));
    expect(tl).not.toContain('encounter');  // reception does not see clinical items
    expect((await doctor.get(`/optics/patients/${ids.patient}/timeline`)).body.map((t: { kind: string }) => t.kind)).toEqual(expect.arrayContaining(['encounter', 'prescription']));
  });
});
