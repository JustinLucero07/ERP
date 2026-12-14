import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { MailService } from '@erp/core';
import { Client, VALID } from './helpers.js';
import { phase2Company, type Phase2Ctx } from './phase2-helpers.js';

interface Line { accountCode: string; debit: string; credit: string; costCenterCode: string | null }
const net = (lines: Line[]) => {
  const m: Record<string, number> = {};
  for (const l of lines) m[l.accountCode] = Math.round(((m[l.accountCode] ?? 0) + Number(l.debit) - Number(l.credit)) * 100) / 100;
  for (const k of Object.keys(m)) if (m[k] === 0) delete m[k];
  return m;
};
type RunEmp = { employeeId: string; daysWorked: string; earnings: string; deductions: string; net: string; lines: Array<{ code: string; amount: string }> };

describe('Fase 5 — nómina: roles de pago, provisiones, vacaciones, liquidaciones y asientos', () => {
  let x: Phase2Ctx;
  let clerk: Client;
  const ids: Record<string, string> = {};
  const entriesOf = async (sourceId: string) => {
    const list = (await x.admin.get(`/accounting/entries?sourceId=${sourceId}`)).body as Array<{ id: string }>;
    return Promise.all(list.map(async (e) => (await x.admin.get(`/accounting/entries/${e.id}`)).body as { kind: string; lines: Line[]; sourceEventType: string }));
  };
  const lines = (r: { employeesDetail: RunEmp[] }, employeeId: string) => Object.fromEntries(r.employeesDetail.find((e) => e.employeeId === employeeId)!.lines.map((l) => [l.code, Number(l.amount)]));

  beforeAll(async () => {
    x = await phase2Company(VALID.rucFactory, 'Nómina S.A.');
    const role = (await x.admin.get('/roles')).body.find((r: { code: string }) => r.code === 'payroll_clerk');
    const u = await x.admin.post('/users', { email: `nomina-${x.companyId.slice(-8)}@test.local`, fullName: 'Asistente de nómina', password: 'Clave12345' });
    await x.admin.post(`/users/${u.body.id}/roles`, { roleId: role.id, scopeType: 'company' });
    clerk = new Client(x.api.baseUrl);
    await clerk.login(u.body.email, 'Clave12345', x.companyId);
  }, 60_000);
  afterAll(async () => x?.api.close());

  it('seeds the Ecuadorian legal concepts as editable formulas, with parameters in force', async () => {
    const concepts = (await x.admin.get('/payroll/concepts')).body as Array<{ code: string; formula: string; kind: string }>;
    expect(concepts.map((c) => c.code)).toEqual(expect.arrayContaining(['SUELDO', 'HE50', 'IESS_PERSONAL', 'IMPUESTO_RENTA', 'IESS_PATRONAL', 'PROV_D13', 'D13_PAGO', 'INDEMNIZACION']));
    const vars = (await x.admin.get('/payroll/variables')).body;
    expect(vars.parameters).toMatchObject({ PCT_IESS_PERSONAL: '9.45', PCT_IESS_PATRONAL: '11.15', PCT_FONDO_RESERVA: '8.33' });
    const t = await x.admin.post('/payroll/concepts/test', { formula: 'round(SALARIO / 240 * 1.5 * HORAS_50, 2)', sample: { SALARIO: '1200', HORAS_50: '4' } });
    expect(t.body.result).toBe('30.00');
    expect((await x.admin.post('/payroll/concepts/test', { formula: 'SALARIO * ', sample: {} })).body.error.code).toBe('VALIDATION');
    const bad = await x.admin.post('/payroll/concepts', { code: 'BONO_X', name: 'Bono', kind: 'earning', formula: 'NO_EXISTE * 2', runKinds: ['regular'], sortOrder: 40, debitRole: 'payroll_expense' });
    expect(bad.body.error.message).toMatch(/NO_EXISTE/);
    const before = await x.admin.post('/payroll/concepts', { code: 'BONO_X', name: 'Bono', kind: 'earning', formula: 'IESS_PERSONAL * 2', runKinds: ['regular'], sortOrder: 40, debitRole: 'payroll_expense' });
    expect(before.body.error.message).toMatch(/calculadas después/); // IESS_PERSONAL is computed later (order 100)
  });

  it('registers employees on top of third parties, with contract and labor data', async () => {
    const pos = await x.admin.post('/payroll/positions', { code: 'JQ', name: 'Jefa de calidad', department: 'Producción' });
    const ana = await x.admin.post('/payroll/employees', { party: { idType: 'national_id', idNumber: VALID.cedula, legalName: 'Ana Calidad', email: 'ana@test.local' },
      hireDate: '2024-01-15', positionId: pos.body.id, branchId: x.branch1, salary: '1500', monthlyReserveFund: true, bankName: 'Banco Pichincha', bankAccountNumber: '2200112233', bankAccountType: 'savings' });
    expect(ana.status).toBe(201);
    expect(ana.body).toMatchObject({ code: 'EMP-0001', positionName: 'Jefa de calidad', contracts: [expect.objectContaining({ kind: 'indefinite', salary: '1500.000000' })] });
    ids.ana = ana.body.id;
    const luis = await x.admin.post('/payroll/employees', { party: { idType: 'national_id', idNumber: VALID.cedula2, legalName: 'Luis Operario' },
      hireDate: '2026-01-01', branchId: x.branch1, salary: '482', monthly13th: true, monthly14th: true, paymentMethod: 'cash' });
    ids.luis = luis.body.id;
    expect((await x.admin.get(`/parties/${luis.body.partyId}`)).body.roles).toContain('employee');
    expect((await x.admin.post('/payroll/employees', { partyId: luis.body.partyId, hireDate: '2026-01-01', branchId: x.branch1, salary: '500' })).body.error.code).toBe('DUPLICATE');
  });

  it('vacations need balance; unpaid leave reduces the worked days', async () => {
    const bal = (await x.admin.get(`/payroll/employees/${ids.ana}/vacation-balance?asOf=2026-02-15`)).body;
    expect(Number(bal.accrued)).toBeCloseTo(15 + 15 + 15 * 30 / 360, 1); // two full years and one month of service
    const tooMuch = await clerk.post('/payroll/leaves', { employeeId: ids.ana, kind: 'vacation', startDate: '2026-03-01', endDate: '2026-04-30' });
    expect(tooMuch.body.error.code).toBe('VACATION_BALANCE');
    const vac = await clerk.post('/payroll/leaves', { employeeId: ids.ana, kind: 'vacation', startDate: '2026-02-16', endDate: '2026-02-20' });
    expect(vac.body).toMatchObject({ days: '5.00', paid: true, status: 'requested' });
    expect((await clerk.post(`/payroll/leaves/${vac.body.id}/approve`)).status).toBe(403); // the clerk cannot approve
    expect((await x.admin.post(`/payroll/leaves/${vac.body.id}/approve`)).body.status).toBe('approved');
    const unpaid = await clerk.post('/payroll/leaves', { employeeId: ids.luis, kind: 'unpaid', startDate: '2026-02-10', endDate: '2026-02-11' });
    expect(unpaid.body.paid).toBe(false);
    await x.admin.post(`/payroll/leaves/${unpaid.body.id}/approve`);
    expect((await clerk.post('/payroll/leaves', { employeeId: ids.luis, kind: 'personal', startDate: '2026-02-11', endDate: '2026-02-12' })).body.error.code).toBe('LEAVE_OVERLAP');
    expect((await x.admin.get(`/payroll/employees/${ids.ana}/vacation-balance?asOf=2026-02-15`)).body.taken).toBe('5.00');
  });

  it('calculates the monthly payroll with novelties, legal deductions, employer contributions and provisions', async () => {
    const run = await clerk.post('/payroll/runs', { kind: 'regular', periodStart: '2026-02-01', periodEnd: '2026-02-28', payDate: '2026-02-28' });
    expect(run.body).toMatchObject({ status: 'draft', description: 'Rol de febrero 2026' });
    ids.feb = run.body.id;
    expect((await clerk.post('/payroll/runs', { kind: 'regular', periodStart: '2026-02-15', periodEnd: '2026-03-14', payDate: '2026-03-14' })).body.error.code).toBe('RUN_OVERLAP');
    await clerk.put(`/payroll/runs/${ids.feb}/novelties`, { items: [{ employeeId: ids.ana, inputCode: 'HORAS_50', value: '10' }, { employeeId: ids.ana, inputCode: 'ANTICIPOS', value: '100' }] });
    const calc = await clerk.post(`/payroll/runs/${ids.feb}/calculate`);
    expect(calc.body.status).toBe('calculated');
    // Ana: 1500 + overtime 1500/240×1.5×10 = 93.75 → IESS base 1593.75; reserve fund monthly (2 years of service) 8.33 %
    expect(lines(calc.body, ids.ana)).toEqual({
      SUELDO: 1500, HE50: 93.75, FONDO_RESERVA: 132.76, IESS_PERSONAL: 150.61, IMPUESTO_RENTA: 28.66, ANTICIPO: 100,
      IESS_PATRONAL: 177.7, IECE_SECAP: 15.94, PROV_D13: 132.81, PROV_D14: 40.17, PROV_VACACIONES: 66.41,
    });
    const ana = calc.body.employeesDetail.find((e: RunEmp) => e.employeeId === ids.ana);
    expect(ana).toMatchObject({ daysWorked: '30.00', earnings: '1726.510000', deductions: '279.270000', net: '1447.240000' });
    // Luis: 2 unpaid days → 28 days; 13th and 14th paid monthly; < 1 year: no reserve fund; no income tax
    expect(lines(calc.body, ids.luis)).toEqual({ SUELDO: 449.87, D13_MENSUAL: 37.49, D14_MENSUAL: 37.49, IESS_PERSONAL: 42.51, IESS_PATRONAL: 50.16, IECE_SECAP: 4.5, PROV_VACACIONES: 18.74 });
    expect(calc.body.employeesDetail.find((e: RunEmp) => e.employeeId === ids.luis)).toMatchObject({ daysWorked: '28.00', net: '482.340000' });
    expect(calc.body).toMatchObject({ employees: 2, totalNet: '1929.580000' });
  });

  it('whoever calculated the payroll cannot approve it; approval posts a balanced entry by concept', async () => {
    expect((await clerk.post(`/payroll/runs/${ids.feb}/approve`)).status).toBe(403); // no permission
    const admin = x.admin;
    // the admin did not calculate it: approval works
    const ok = await admin.post(`/payroll/runs/${ids.feb}/approve`);
    expect(ok.body).toMatchObject({ status: 'posted', number: 'ROL-2026-0001' });
    const [entry] = await entriesOf(ids.feb);
    const n = net(entry!.lines);
    expect(n).toMatchObject({
      '5.2.02.01': 2043.62, // salaries and overtime
      '5.2.02.02': 248.3, // employer contributions (IESS + IECE/SECAP)
      '5.2.02.03': 465.87, // reserve fund, monthly 13th/14th and provisions
      '2.01.07.08': -1929.58, // net payable
      '2.01.07.05': -441.42, // IESS: personal + employer
      '2.01.07.12': -28.66, // income tax withheld (2026 table, Res. NAC-DGERCGC25-00000043)
      '1.01.02.08': -100, // advance recovered
      '2.01.07.09': -132.81, '2.01.07.10': -40.17, '2.01.07.11': -85.15,
    });
    expect(Object.values(n).reduce((a, v) => a + v, 0)).toBeCloseTo(0, 6);
    expect(entry!.lines.filter((l) => l.accountCode.startsWith('5.')).every((l) => l.costCenterCode === 'CC-001')).toBe(true);
    expect((await clerk.put(`/payroll/runs/${ids.feb}/novelties`, { items: [{ employeeId: ids.ana, inputCode: 'HORAS_50', value: '1' }] })).body.error.code).toBe('RUN_LOCKED');

    // the same user cannot calculate and approve
    const mar = await admin.post('/payroll/runs', { kind: 'regular', periodStart: '2026-03-01', periodEnd: '2026-03-31', payDate: '2026-03-31' });
    ids.mar = mar.body.id;
    await admin.post(`/payroll/runs/${ids.mar}/calculate`);
    expect((await admin.post(`/payroll/runs/${ids.mar}/approve`)).body.error.code).toBe('SEGREGATION_OF_DUTIES');
  });

  it('pays from a bank account (bank movement + entry), produces the bank file and the payslips', async () => {
    const bank = await x.admin.post('/banking/accounts', { kind: 'bank', code: 'NOM', name: 'Cuenta nómina', glAccountId: ((await x.admin.get('/accounting/accounts')).body as Array<{ code: string; id: string }>).find((a) => a.code === '1.01.01.03')!.id, openingBalance: '5000', openingDate: '2026-01-01' });
    ids.bank = bank.body.id;
    const file = await x.admin.raw('GET', `/payroll/runs/${ids.feb}/bank-file`);
    const csv = file.bytes.toString('utf8');
    expect(csv).toContain(`"${VALID.cedula}";"Ana Calidad";"Banco Pichincha";"AHORROS";"2200112233";"1447.24"`);
    expect(csv).not.toContain('Luis Operario'); // paid in cash
    const pay = await x.admin.post(`/payroll/runs/${ids.feb}/pay`, { date: '2026-02-28', method: 'transfer', bankAccountId: ids.bank });
    expect(pay.body.paidAt).toBeTruthy();
    const payment = (await entriesOf(ids.feb)).find((e) => e.sourceEventType === 'payroll.payment.posted')!;
    expect(net(payment.lines)).toEqual({ '2.01.07.08': 1929.58, '1.01.01.03': -1929.58 });
    const acc = (await x.admin.get('/banking/accounts')).body.find((a: { id: string }) => a.id === ids.bank);
    expect(acc.balance).toBe('3070.42');
    expect((await x.admin.post(`/payroll/runs/${ids.feb}/void`, { reason: 'Error' })).body.error.code).toBe('RUN_PAID');
    if (inject('gotenbergUrl')) {
      const pdf = await x.admin.raw('GET', `/payroll/runs/${ids.feb}/payslips/${ids.ana}`);
      expect(pdf.bytes.subarray(0, 4).toString()).toBe('%PDF');
    }
  });

  it('e-mails each employee the payslip of the approved run (who has no e-mail is reported)', async () => {
    if (!inject('gotenbergUrl')) return;
    const sent: Array<{ to: unknown; attachments?: Array<{ content: Buffer }> }> = [];
    const mail = x.api.app.get(MailService, { strict: false });
    const original = mail.send.bind(mail);
    mail.send = async (m) => { sent.push(m as never); return { messageId: null }; };
    try {
      const r = await x.admin.post(`/payroll/runs/${ids.feb}/email-payslips`);
      expect(r.body).toMatchObject({ sent: 1, withoutEmail: ['Luis Operario'], failed: [] });
      expect(sent[0]!.to).toBe('ana@test.local');
      expect(sent[0]!.attachments![0]!.content.subarray(0, 4).toString()).toBe('%PDF');
    } finally { mail.send = original; }
  });

  it('imports the novelties of a run from Excel (employee by code or cédula), all or nothing', async () => {
    const run = await clerk.post('/payroll/runs', { kind: 'regular', periodStart: '2026-11-01', periodEnd: '2026-11-30', payDate: '2026-11-30' });
    const book = async (rows: Array<[string, string, number]>) => {
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('Datos');
      ws.addRow(['Código o cédula del empleado', 'Variable (p. ej. HORAS_50)', 'Valor']);
      for (const r of rows) ws.addRow(r);
      return Buffer.from(await wb.xlsx.writeBuffer());
    };
    const send = async (mode: 'preview' | 'run', file: Buffer) => clerk.raw('POST', `/imports/payroll.novelties/${mode}?run=${run.body.id}&filename=nov.xlsx`, file);
    const bad = JSON.parse((await send('run', await book([['EMP-0001', 'HORAS_50', 4], ['9999999999', 'HORAS_50', 2]]))).bytes.toString());
    expect(bad).toMatchObject({ status: 'failed', imported: 0 });
    expect(bad.errors[0].message).toContain('empleado desconocido');
    const ok = JSON.parse((await send('run', await book([['EMP-0001', 'horas_50', 4], [VALID.cedula2, 'COMISIONES_VENTAS', 35.5]]))).bytes.toString());
    expect(ok).toMatchObject({ status: 'ok' });
    const nov = (await clerk.get(`/payroll/runs/${run.body.id}`)).body.novelties as Array<{ employeeId: string; inputCode: string; value: string }>;
    expect(nov.map((n) => [n.employeeId, n.inputCode, Number(n.value)]).sort()).toEqual([[ids.ana, 'HORAS_50', 4], [ids.luis, 'COMISIONES_VENTAS', 35.5]].sort());
  });

  it('voiding an approved payroll reverses its entry and its provisions stop counting', async () => {
    // a clerk calculated March again; the admin approves and then voids it
    await clerk.post(`/payroll/runs/${ids.mar}/calculate`);
    expect((await x.admin.post(`/payroll/runs/${ids.mar}/approve`)).body.status).toBe('posted');
    expect((await x.admin.post(`/payroll/runs/${ids.mar}/void`, { reason: 'Rol duplicado' })).body.status).toBe('voided');
    const entries = await entriesOf(ids.mar);
    expect(entries.map((e) => e.kind).sort()).toEqual(['auto', 'reversal']);
    expect(net(entries.flatMap((e) => e.lines))).toEqual({});
  });

  it('pays the provisioned 13th salary in its special run (only February was accrued)', async () => {
    const d13 = await clerk.post('/payroll/runs', { kind: 'd13', periodStart: '2025-12-01', periodEnd: '2026-11-30', payDate: '2026-12-20' });
    const calc = await clerk.post(`/payroll/runs/${d13.body.id}/calculate`);
    expect(calc.body.employees, JSON.stringify(calc.body)).toBe(2);
    expect(calc.body.employeesDetail).toHaveLength(1); // Luis gets it monthly: nothing accrued
    expect(lines(calc.body, ids.ana)).toEqual({ D13_PAGO: 132.81 });
    await x.admin.post(`/payroll/runs/${d13.body.id}/approve`);
    const [e] = await entriesOf(d13.body.id);
    expect(net(e!.lines)).toEqual({ '2.01.07.09': 132.81, '2.01.07.08': -132.81 }); // cancels the provision, no new expense
  });

  it('settles a dismissed employee: proportional benefits, unused vacations and legal indemnity; the employee is deactivated', async () => {
    const body = { employeeId: ids.luis, terminationDate: '2026-03-15', reason: 'dismissal' };
    const preview = await x.admin.post('/payroll/settlements/preview', body);
    expect(preview.status).toBe(200);
    const by = Object.fromEntries(preview.body.lines.map((l: { code: string; amount: string }) => [l.code, Number(l.amount)]));
    // 15 days of salary, monthly 13th/14th for those days, unused vacations, 3 salaries of indemnity (< 3 years), no notice bonus (< 1 full year)
    expect(by).toMatchObject({ SUELDO: 241, D13_MENSUAL: 20.08, D14_MENSUAL: 20.08, INDEMNIZACION: 1446 });
    expect(by.DESAHUCIO).toBeUndefined();
    expect(by.LIQ_VACACIONES).toBeCloseTo(482 / 30 * Number(preview.body.vacationBalance), 1);
    const done = await x.admin.post('/payroll/settlements', body);
    expect(done.status).toBe(201);
    expect(done.body.run).toMatchObject({ kind: 'settlement', status: 'posted' });
    expect((await x.admin.get(`/payroll/employees/${ids.luis}`)).body).toMatchObject({ status: 'terminated', terminationDate: '2026-03-15', terminationReason: 'dismissal' });
    const [e] = await entriesOf(done.body.run.id);
    expect(net(e!.lines)['5.2.02.04']).toBe(1446); // severance expense
    expect((await x.admin.post('/payroll/settlements/preview', body)).body.error.code).toBe('EMPLOYEE_TERMINATED');
    // the next monthly payroll no longer includes him
    const apr = await clerk.post('/payroll/runs', { kind: 'regular', periodStart: '2026-04-01', periodEnd: '2026-04-30', payDate: '2026-04-30' });
    const calc = await clerk.post(`/payroll/runs/${apr.body.id}/calculate`);
    expect(calc.body.employeesDetail.map((r: RunEmp) => r.employeeId)).toEqual([ids.ana]);
  });

  it('a settlement after the month was already paid does not pay salary days again', async () => {
    // Ana's April is calculated but not approved; approve it (another user calculated it) and settle her on April 20
    const apr = (await x.admin.get('/payroll/runs')).body.find((r: { description: string }) => r.description === 'Rol de abril 2026');
    await x.admin.post(`/payroll/runs/${apr.id}/approve`);
    const preview = await x.admin.post('/payroll/settlements/preview', { employeeId: ids.ana, terminationDate: '2026-04-20', reason: 'resignation' });
    const by = Object.fromEntries(preview.body.lines.map((l: { code: string; amount: string }) => [l.code, Number(l.amount)]));
    expect(by.SUELDO).toBeUndefined();
    expect(by.INDEMNIZACION).toBeUndefined(); // resignation: no indemnity nor notice bonus
    expect(by.DESAHUCIO).toBeUndefined();
    expect(by.LIQ_D13).toBeGreaterThan(0); // accrued 13th salary is paid out
    expect(by.LIQ_VACACIONES).toBeGreaterThan(0);
  });
});
