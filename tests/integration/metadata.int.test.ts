import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { DbService, NumberingService } from '../../core/src/index.js';
import { Client, createTenantAdmin, ownerQuery, startApi, type TestApi, VALID } from './helpers.js';

/**
 * Phase 1b end-to-end — real case "supplier onboarding with approval":
 * custom fields + rules + numbering + workflow with approval + notifications + templates + attachments.
 */
describe('Fase 1b — motor de metadata (alta de proveedores con aprobación)', () => {
  let api: TestApi;
  let admin: Client;
  let requester: Client;
  let approver: Client;
  const ids: Record<string, string> = {};

  const supplier = (legalName: string, idNumber: string, extra: Record<string, unknown> = {}) =>
    ({ kind: 'organization', idType: 'tax_id', idNumber, legalName, roles: ['supplier'], email: 'ventas@proveedor.test', ...extra });

  beforeAll(async () => {
    api = await startApi();
    const t = await createTenantAdmin();
    admin = new Client(api.baseUrl);
    await admin.login(t.email, t.password);
    const c = await admin.post('/companies', { legalName: 'Metadata S.A.', taxId: VALID.rucFactory, countryCode: 'EC', localizationCode: 'ec', baseCurrency: 'USD' });
    ids.company = c.body.id;
    await admin.switchCompany(ids.company);

    const seller = await admin.post('/roles', { code: 'buyer', name: 'Comprador', permissions: ['core.party.read', 'core.party.write'] });
    const manager = await admin.post('/roles', { code: 'purchasing_manager', name: 'Jefe de compras', permissions: ['core.party.read', 'core.party.write'] });
    const mk = async (name: string, roleId: string) => {
      const u = await admin.post('/users', { email: `${name}-${ids.company.slice(-8)}@test.local`, fullName: name, password: 'Clave12345' });
      await admin.post(`/users/${u.body.id}/roles`, { roleId, scopeType: 'company' });
      const c = new Client(api.baseUrl);
      await c.login(u.body.email, 'Clave12345');
      return { client: c, id: u.body.id as string };
    };
    const r = await mk('compras', seller.body.id);
    const a = await mk('jefe', manager.body.id);
    requester = r.client; ids.requester = r.id;
    approver = a.client; ids.approver = a.id;
  });
  afterAll(async () => api?.close());

  it('defines custom fields that are validated and exposed as metadata', async () => {
    const defs = [
      { key: 'category', type: 'select', label: { es: 'Categoría' }, options: [{ value: 'A', label: 'Crítico' }, { value: 'B', label: 'Normal' }], defaultValue: 'B', filterable: true, visibleInList: true },
      { key: 'iso_certified', type: 'boolean', label: { es: 'Certificación ISO' } },
      { key: 'credit_days', type: 'number', label: { es: 'Días de crédito' }, validation: { min: 0, max: 120 } },
      { key: 'main_contact', type: 'relation', label: { es: 'Contacto principal' }, relationEntity: 'core.party' },
    ];
    for (const d of defs) expect((await admin.post('/custom-fields', { entity: 'core.party', ...d })).status).toBe(201);
    expect((await admin.post('/custom-fields', { entity: 'core.party', key: 'bad', type: 'select', label: { es: 'X' } })).status).toBe(400);

    const meta = await requester.get('/meta/entities/core.party');
    expect(meta.body.customFields.map((f: { key: string }) => f.key)).toEqual(['category', 'credit_days', 'iso_certified', 'main_contact']);
    expect(meta.body.fields.some((f: { key: string }) => f.key === 'legalName')).toBe(true);

    const bad = await requester.post('/parties', { kind: 'person', idType: 'national_id', idNumber: VALID.cedula, legalName: 'Cliente Malo', roles: ['customer'], custom: { credit_days: 500, main_contact: '01934d51-0000-7000-8000-000000000000', nope: 1 } });
    expect(bad.status).toBe(400);
    expect(bad.body.error.details.issues.map((i: { path: string }) => i.path).sort()).toEqual(['custom.credit_days', 'custom.main_contact', 'custom.nope']);

    const ok = await requester.post('/parties', { kind: 'person', idType: 'national_id', idNumber: VALID.cedula, legalName: 'Cliente Bueno', roles: ['customer'], custom: { credit_days: 30 } });
    expect(ok.status).toBe(201);
    expect(ok.body.custom).toEqual({ credit_days: 30, category: 'B' }); // default applied
    ids.customer = ok.body.id;

    const filtered = await requester.get('/parties?cf.category=B&cf.credit_days=30');
    expect(filtered.body.items.map((p: { id: string }) => p.id)).toEqual([ids.customer]);
  });

  it('numbers parties with a gapless series', async () => {
    const dt = await admin.post('/document-types', { entity: 'core.party', code: 'PARTY', name: 'Código de tercero' });
    const bad = await admin.post(`/document-types/${dt.body.id}/series`, { code: 'X', pattern: 'PROV-{yyyy}' });
    expect(bad.status).toBe(400);
    const s = await admin.post(`/document-types/${dt.body.id}/series`, { code: 'GEN', pattern: 'PROV-{seq:5}', isDefault: true });
    expect(s.status).toBe(201);
    ids.series = s.body.id;
    expect((await admin.post(`/document-series/${ids.series}/preview`)).body).toEqual({ number: 'PROV-00001', seq: 1 });
    expect((await admin.patch(`/document-series/${ids.series}`, { nextNumber: 0 })).status).toBe(400);
  });

  it('keeps the series gapless under 40 concurrent issuers and on rollback', async () => {
    const db = api.app.get(DbService);
    const numbering = api.app.get(NumberingService);
    const [dt] = await ownerQuery<{ document_type_id: string; tenant_id: string }>(
      `select s.document_type_id, c.tenant_id from core.document_series s join core.company c on c.id = s.company_id where s.id = $1`, [ids.series]);
    const ctx = { tenantId: dt!.tenant_id, userId: null, companyId: ids.company, isTenantAdmin: false, requestId: 'test', system: false };

    // a failed business transaction must give its number back
    await expect(db.run(ctx, async () => { await numbering.next(dt!.document_type_id); throw new Error('boom'); })).rejects.toThrow('boom');
    const issued = await Promise.all(Array.from({ length: 40 }, () => db.run(ctx, () => numbering.next(dt!.document_type_id))));
    const seqs = issued.map((n) => n.seq).sort((a, b) => a - b);
    expect(seqs).toEqual(Array.from({ length: 40 }, (_, i) => i + 1));
    expect(new Set(issued.map((n) => n.number)).size).toBe(40);
  });

  it('runs before_save rules: block, warn and set_field', async () => {
    const rules = [
      { name: 'Proveedor necesita correo', trigger: 'before_save', priority: 10, condition: { and: [{ in: ['supplier', { var: 'roles' }] }, { '!': { var: 'email' } }] }, actions: [{ type: 'block', message: 'El proveedor {legalName} necesita un correo' }] },
      { name: 'Crédito largo', trigger: 'before_save', priority: 20, condition: { '>': [{ var: 'custom.credit_days' }, 60] }, actions: [{ type: 'warn', message: 'Crédito mayor a 60 días' }] },
      { name: 'ISO es crítico', trigger: 'before_save', priority: 30, condition: { '==': [{ var: 'custom.iso_certified' }, true] }, actions: [{ type: 'set_field', field: 'custom.category', value: 'A' }] },
      { name: 'Proveedor nuevo inactivo', trigger: 'before_save', priority: 40, condition: { and: [{ var: 'isNew' }, { in: ['supplier', { var: 'roles' }] }] }, actions: [{ type: 'set_field', field: 'status', value: 'inactive' }] },
    ];
    for (const r of rules) {
      const res = await admin.post('/rules', { entity: 'core.party', ...r });
      expect(res.status).toBe(201);
      ids[`rule:${r.priority}`] = res.body.id;
    }
    expect((await admin.post('/rules', { entity: 'core.party', name: 'Mala', trigger: 'before_save', condition: { eval: 1 }, actions: [{ type: 'warn', message: 'x' }] })).status).toBe(400);

    const blocked = await requester.post('/parties', supplier('Sin Correo S.A.', VALID.rucCustomer, { email: null }));
    expect(blocked.status).toBe(422);
    expect(blocked.body.error).toMatchObject({ code: 'RULE_BLOCKED', message: 'El proveedor Sin Correo S.A. necesita un correo' });

    const test = await admin.post(`/rules/${ids['rule:20']}/test`, { recordId: ids.customer });
    expect(test.body.matched).toBe(false);
    expect((await admin.post(`/rules/${ids['rule:20']}/test`, { data: { custom: { credit_days: 90 } } })).body.outcome.warnings).toEqual(['Crédito mayor a 60 días']);
  });

  it('opens an approval request for suppliers and moves the record when every step approves', async () => {
    const definition = {
      initialState: 'pending',
      states: [
        { code: 'pending', label: 'Pendiente', kind: 'draft', color: 'warn' },
        { code: 'approved', label: 'Aprobado', kind: 'done', color: 'ok' },
        { code: 'rejected', label: 'Rechazado', kind: 'cancelled', color: 'danger' },
      ],
      transitions: [
        { code: 'approve', label: 'Aprobar', from: ['pending', 'rejected'], to: 'approved', effects: ['activate'], approval: { steps: [{ role: 'purchasing_manager', label: 'Jefe de compras' }] } },
        { code: 'reject', label: 'Rechazar', from: ['pending'], to: 'rejected', requireComment: true, effects: ['block'] },
      ],
    };
    const badDef = await admin.post('/workflows', { entity: 'core.party', code: 'broken', name: 'Roto', definition: { ...definition, initialState: 'nope' } });
    expect(badDef.body.error.code).toBe('INVALID_WORKFLOW');
    const wf = await admin.post('/workflows', { entity: 'core.party', code: 'supplier_onboarding', name: 'Alta de proveedores', appliesWhen: { in: ['supplier', { var: 'roles' }] }, definition });
    expect(wf.status).toBe(201);
    expect((await admin.post(`/workflows/${wf.body.id}/activate`)).body.isActive).toBe(true);

    // created by the buyer: numbered, ISO -> category A, new supplier -> inactive, credit warning, workflow started
    const created = await requester.post('/parties', supplier('Químicos del Sur S.A.', VALID.rucSupplier, { custom: { iso_certified: true, credit_days: 90 } }));
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ code: 'PROV-00041', status: 'inactive', custom: { iso_certified: true, credit_days: 90, category: 'A' } });
    expect(created.body.warnings).toContain('Crédito mayor a 60 días');
    ids.supplier = created.body.id;

    expect(await requester.get(`/records/core.party/${ids.customer}/workflow`).then((r) => r.body)).toBeFalsy(); // customers: no workflow

    const wfStatus = await requester.get(`/records/core.party/${ids.supplier}/workflow`);
    expect(wfStatus.body.state).toMatchObject({ code: 'pending', label: 'Pendiente' });
    expect(wfStatus.body.transitions.map((t: { code: string; requiresApproval: boolean }) => [t.code, t.requiresApproval])).toEqual([['approve', true], ['reject', false]]);

    const noComment = await requester.post(`/records/core.party/${ids.supplier}/transitions/reject`, {});
    expect(noComment.body.error.code).toBe('COMMENT_REQUIRED');

    const asked = await requester.post(`/records/core.party/${ids.supplier}/transitions/approve`, { comment: 'Documentación completa' });
    expect(asked.body.status).toBe('pending_approval');
    expect((await requester.post(`/records/core.party/${ids.supplier}/transitions/approve`, {})).body.error.code).toBe('APPROVAL_PENDING');

    // the approver is notified and sees it in the inbox; the requester cannot decide it
    expect((await approver.get('/notifications/count')).body.unread).toBeGreaterThanOrEqual(1);
    const inbox = await approver.get('/approvals/inbox');
    expect(inbox.body).toHaveLength(1);
    expect(inbox.body[0]).toMatchObject({ recordTitle: 'Químicos del Sur S.A.', transitionLabel: 'Aprobar', requestedByName: 'compras' });
    expect((await requester.post(`/approvals/${asked.body.approvalId}/approve`, {})).status).toBe(403);

    const approved = await approver.post(`/approvals/${asked.body.approvalId}/approve`, { comment: 'OK' });
    expect(approved.body).toMatchObject({ status: 'approved', state: 'approved' });

    const after = await requester.get(`/parties/${ids.supplier}`);
    expect(after.body.status).toBe('active'); // effect "activate"
    const final = await requester.get(`/records/core.party/${ids.supplier}/workflow`);
    expect(final.body.state.code).toBe('approved');
    expect(final.body.history.map((h: { toState: string }) => h.toState)).toEqual(['approved', 'pending']);
    expect((await requester.get('/notifications?unread=true')).body.some((n: { kind: string }) => n.kind === 'approval_approved')).toBe(true);

    const list = await requester.get('/parties?role=supplier');
    expect(list.body.items.find((p: { id: string }) => p.id === ids.supplier).workflowState).toMatchObject({ code: 'approved', color: 'ok' });

    const events = await ownerQuery<{ type: string }>(`select type from core.outbox_event where company_id = $1 and type like 'core.%approval%' or (company_id = $1 and type = 'core.workflow.transitioned') order by occurred_at`, [ids.company]);
    expect(events.map((e) => e.type)).toEqual(expect.arrayContaining(['core.approval.requested', 'core.approval.resolved', 'core.workflow.transitioned']));
  });

  it('enforces segregation of duties: nobody approves their own request', async () => {
    const p = await admin.post('/parties', supplier('Autoaprobado S.A.', '1795029113001', { idNumber: '0993184616001' }));
    const asked = await admin.post(`/records/core.party/${p.body.id}/transitions/approve`, {});
    const self = await admin.post(`/approvals/${asked.body.approvalId}/approve`, {});
    expect(self.body.error.code).toBe('SELF_APPROVAL');
    const rejected = await approver.post(`/approvals/${asked.body.approvalId}/reject`, { comment: 'Falta RUC actualizado' });
    expect(rejected.body.status).toBe('rejected');
  });

  it('renders print templates with versions and (if available) PDF', async () => {
    const syntax = await admin.post('/templates', { entity: 'core.party', code: 'BAD', name: 'Mala', content: '{{#if}}' });
    expect(syntax.body.error.code).toBe('TEMPLATE_SYNTAX');
    const tpl = await admin.post('/templates', {
      entity: 'core.party', code: 'FICHA', name: 'Ficha de proveedor', isDefault: true,
      content: '<h1>{{record.legalName}}</h1><p>{{record.code}} · {{record.custom.category}}</p><p>{{money 1234.5}}</p><p>{{date today}}</p>',
      css: 'h1 { color: #0e5a6b; }',
    });
    expect(tpl.status).toBe(201);
    const html = await admin.post(`/templates/${tpl.body.id}/preview`, { recordId: ids.supplier, format: 'html' });
    expect(html.status).toBe(200);
    expect(html.body).toContain('<h1>Químicos del Sur S.A.</h1>');
    expect(html.body).toContain('PROV-00041 · A');
    expect(html.body).toContain('1.234,50');
    expect(html.headers.get('content-security-policy')).toContain('sandbox');

    const escaped = await admin.patch(`/parties/${ids.supplier}`, { notes: '<script>alert(1)</script>' });
    expect(escaped.status).toBe(200);
    await admin.patch(`/templates/${tpl.body.id}`, { content: '<div>{{record.notes}}</div>' });
    const safe = await admin.post(`/templates/${tpl.body.id}/preview`, { recordId: ids.supplier });
    expect(safe.body).toContain('&lt;script&gt;');
    expect((await admin.get(`/templates/${tpl.body.id}/versions`)).body.map((v: { version: number }) => v.version)).toEqual([2, 1]);

    if (inject('gotenbergUrl')) {
      const pdf = await admin.raw('GET', `/records/core.party/${ids.supplier}/print`);
      expect(pdf.status).toBe(200);
      expect(pdf.bytes.subarray(0, 5).toString()).toBe('%PDF-');
    }
  });

  it('stores attachments and only serves them inside the company', async () => {
    const content = Buffer.from('%PDF-1.4 fake certificate ' + 'x'.repeat(2000));
    const up = await requester.raw('POST', `/records/core.party/${ids.supplier}/attachments?filename=${encodeURIComponent('certificado ISO.pdf')}&mime=application/pdf`, content);
    expect(up.status).toBe(201);
    const { id } = JSON.parse(up.bytes.toString());
    const list = await requester.get(`/records/core.party/${ids.supplier}/attachments`);
    expect(list.body).toMatchObject([{ id, filename: 'certificado ISO.pdf', size: content.length, uploadedByName: 'compras' }]);

    const down = await requester.raw('GET', `/attachments/${id}/download`);
    expect(down.status).toBe(200);
    expect(down.bytes.equals(content)).toBe(true);
    expect(down.headers.get('content-disposition')).toContain("inline; filename*=UTF-8''certificado%20ISO.pdf");

    const html = await requester.raw('POST', `/records/core.party/${ids.supplier}/attachments?filename=x.html&mime=text/html`, Buffer.from('<script>1</script>'));
    const htmlId = JSON.parse(html.bytes.toString()).id;
    expect((await requester.raw('GET', `/attachments/${htmlId}/download`)).headers.get('content-type')).toBe('application/octet-stream');

    const other = await admin.post('/companies', { legalName: 'Otra S.A.', taxId: 'OTRA-1', countryCode: 'US', baseCurrency: 'USD' });
    await admin.switchCompany(other.body.id);
    expect((await admin.raw('GET', `/attachments/${id}/download`)).status).toBe(404);
    await admin.switchCompany(ids.company);

    expect((await requester.del(`/attachments/${id}`)).status).toBe(204);
    expect((await requester.get(`/records/core.party/${ids.supplier}/attachments`)).body.map((a: { id: string }) => a.id)).toEqual([htmlId]);
  });
});
