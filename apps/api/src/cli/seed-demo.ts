/**
 * Demo data: one tenant, a tenant admin, two companies with different businesses in the same installation
 * (chemical factory + optical store), a branch-scoped seller and some parties.
 * Idempotent: does nothing if the demo admin already exists.
 *   pnpm seed:demo
 */
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import {
  BranchesService, CompaniesService, coreTables, CustomFieldsService, DbService, hashPassword, loadConfig, NumberingService,
  FinanceService, PartiesService, PlatformModule, RolesService, RulesService, systemContext, TemplatesService, UsersService, WorkflowService,
} from '@erp/core';
import { newId } from '@erp/kernel';
import { Module } from '@nestjs/common';
import { CatalogService, InventoryDocumentsService } from '@erp/inventory';
import { OrdersService, PayablesService, ReceiptsService, SupplierProfiles } from '@erp/purchasing';
import { installedModules } from '../installed-modules.js';

const config = loadConfig();
const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@demo.local';
const ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD ?? 'Admin12345';
const SELLER_PASSWORD = process.env.SEED_SELLER_PASSWORD ?? 'Vendedor123';
const MANAGER_PASSWORD = process.env.SEED_MANAGER_PASSWORD ?? 'Compras123';

const SUPPLIER_TEMPLATE = `<header class="head">
  <div><h1>{{company.legalName}}</h1><p>RUC {{company.taxId}}</p></div>
  <p>{{date today}}</p>
</header>
<h2>Ficha de proveedor</h2>
<table>
  <tr><th>Código</th><td>{{default record.code "—"}}</td></tr>
  <tr><th>Razón social</th><td>{{record.legalName}}</td></tr>
  <tr><th>RUC</th><td>{{record.idNumber}}</td></tr>
  <tr><th>Correo</th><td>{{default record.email "—"}}</td></tr>
  <tr><th>Categoría</th><td>{{default record.custom.category "—"}}</td></tr>
  <tr><th>Registro sanitario</th><td>{{default record.custom.sanitary_reg "—"}}</td></tr>
  <tr><th>Días de crédito</th><td>{{default record.custom.credit_days "—"}}</td></tr>
</table>
<p class="sign">Aprobado por: ______________________</p>`;
const SUPPLIER_CSS = `body { font-family: Helvetica, Arial, sans-serif; font-size: 11pt; color: #1d2733; }
.head { display: flex; justify-content: space-between; border-bottom: 2px solid #0e5a6b; margin-bottom: 16px; }
h1 { font-size: 14pt; margin: 0; } h2 { font-size: 12pt; }
table { border-collapse: collapse; width: 100%; } th, td { text-align: left; padding: 6px; border-bottom: 1px solid #dce2e8; }
th { width: 30%; color: #4a5868; font-weight: 500; } .sign { margin-top: 60px; }`;

@Module({
  imports: [PlatformModule.forRoot({ config, manifests: installedModules }), ...installedModules.flatMap((m) => (m.nestModule ? [m.nestModule] : []))],
})
class SeedModule {}

const app = await NestFactory.createApplicationContext(SeedModule, { logger: ['error', 'warn'] });
const db = app.get(DbService);
const { tenant, userAccount } = coreTables;

const existing = await db.run(systemContext('seed'), () =>
  db.q.select({ id: userAccount.id }).from(userAccount).where(sql`lower(${userAccount.email}) = lower(${ADMIN_EMAIL})`));
if (existing.length) {
  console.log(`El usuario ${ADMIN_EMAIL} ya existe: no se vuelve a sembrar.`);
  await app.close();
  process.exit(0);
}

const tenantId = newId();
const adminId = newId();
await db.run(systemContext('seed'), async () => {
  await db.q.insert(tenant).values({ id: tenantId, name: 'Demo' });
  await db.q.insert(userAccount).values({
    id: adminId, tenantId, email: ADMIN_EMAIL, fullName: 'Administrador Demo', passwordHash: await hashPassword(ADMIN_PASSWORD), isTenantAdmin: true,
  });
});

const adminCtx = (companyId: string | null) => ({ tenantId, userId: adminId, companyId, isTenantAdmin: true, requestId: 'seed', system: false });
const companies = app.get(CompaniesService);

const factory = await db.run(adminCtx(null), () => companies.create({
  legalName: 'Demo Química Industrial S.A.', tradeName: 'Demo Química', taxId: '1792718309001', countryCode: 'EC',
  localizationCode: 'ec', baseCurrency: 'USD', planCode: 'complete',
}));
const optics = await db.run(adminCtx(null), () => companies.create({
  legalName: 'Demo Óptica Visión Clara Cía. Ltda.', tradeName: 'Visión Clara', taxId: '0993184616001', countryCode: 'EC',
  localizationCode: 'ec', baseCurrency: 'USD', planCode: 'essential', mainBranch: { code: '001', name: 'Matriz Guayaquil' },
}));

// Factory: second branch with its warehouse, a branch-scoped seller role and some parties.
const sellerEmail = 'vendedor@demo.local';
await db.run(adminCtx(factory.id), async () => {
  const branches = app.get(BranchesService);
  const north = await branches.createBranch({ code: '002', name: 'Sucursal Norte' });
  await branches.createWarehouse({ branchId: north.id, code: 'BOD-N1', name: 'Bodega Norte' });

  const roles = app.get(RolesService);
  const sellerRole = await roles.create({
    code: 'seller', name: 'Vendedor', description: 'Gestiona clientes de su sucursal',
    permissions: ['core.party.read', 'core.party.write', 'core.branch.read', 'core.warehouse.read', 'core.tax.read', 'core.currency.read'],
  });
  const users = app.get(UsersService);
  const seller = await users.create({ email: sellerEmail, fullName: 'Vendedora Sucursal Norte', password: SELLER_PASSWORD });
  await users.assignRole(seller.id, { roleId: sellerRole.id, scopeType: 'branch', scopeId: north.id });

  // ---- Phase 1b: the chemical factory adapts the system without code ----
  const fields = app.get(CustomFieldsService);
  await fields.create({ entity: 'core.party', key: 'category', type: 'select', label: { es: 'Categoría de proveedor' }, groupName: 'Datos de compras',
    options: [{ value: 'A', label: 'A · Crítico' }, { value: 'B', label: 'B · Normal' }, { value: 'C', label: 'C · Ocasional' }], visibleInList: true, filterable: true });
  await fields.create({ entity: 'core.party', key: 'credit_days', type: 'number', label: { es: 'Días de crédito' }, groupName: 'Datos de compras', validation: { min: 0, max: 180 } });
  await fields.create({ entity: 'core.party', key: 'sanitary_reg', type: 'text', label: { es: 'Registro sanitario (ARCSA)' }, groupName: 'Datos sanitarios' });
  await fields.create({ entity: 'core.party', key: 'sanitary_reg_expiry', type: 'date', label: { es: 'Vencimiento del registro' }, groupName: 'Datos sanitarios' });

  const numbering = app.get(NumberingService);
  const partyDoc = await numbering.createType({ entity: 'core.party', code: 'PARTY', name: 'Código de tercero' });
  await numbering.createSeries(partyDoc.id, { code: 'GEN', pattern: 'TER-{seq:5}', isDefault: true, gapless: true });

  // the purchasing module already seeded this role when the company was created (plan "complete")
  const managerRole = (await roles.list()).find((r) => r.code === 'purchasing_manager')
    ?? await roles.create({ code: 'purchasing_manager', name: 'Jefe de compras', description: 'Aprueba proveedores', permissions: ['core.party.read', 'core.party.write', 'core.branch.read'] });
  const manager = await users.create({ email: 'compras@demo.local', fullName: 'Jefe de Compras Demo', password: MANAGER_PASSWORD });
  await users.assignRole(manager.id, { roleId: managerRole.id, scopeType: 'company' });

  const rules = app.get(RulesService);
  await rules.create({ entity: 'core.party', trigger: 'before_save', name: 'Un proveedor necesita correo', priority: 10,
    condition: { and: [{ in: ['supplier', { var: 'roles' }] }, { '!': { var: 'email' } }] },
    actions: [{ type: 'block', message: 'El proveedor {legalName} necesita un correo para recibir órdenes de compra' }] });
  await rules.create({ entity: 'core.party', trigger: 'before_save', name: 'Advertir crédito mayor a 60 días', priority: 20,
    condition: { '>': [{ var: 'custom.credit_days' }, 60] }, actions: [{ type: 'warn', message: 'Crédito mayor a 60 días: requiere visto bueno de gerencia' }] });
  await rules.create({ entity: 'core.party', trigger: 'before_save', name: 'Proveedor nuevo queda inactivo hasta aprobarse', priority: 30,
    condition: { and: [{ var: 'isNew' }, { in: ['supplier', { var: 'roles' }] }] }, actions: [{ type: 'set_field', field: 'status', value: 'inactive' }] });

  const workflows = app.get(WorkflowService);
  const wf = await workflows.createDef({
    entity: 'core.party', code: 'supplier_onboarding', name: 'Alta de proveedores', appliesWhen: { in: ['supplier', { var: 'roles' }] },
    definition: {
      initialState: 'pending',
      states: [
        { code: 'pending', label: 'Pendiente', kind: 'draft', color: 'warn' },
        { code: 'approved', label: 'Aprobado', kind: 'done', color: 'ok' },
        { code: 'rejected', label: 'Rechazado', kind: 'cancelled', color: 'danger' },
      ],
      transitions: [
        { code: 'approve', label: 'Aprobar proveedor', from: ['pending', 'rejected'], to: 'approved', effects: ['activate'],
          approval: { steps: [{ role: 'purchasing_manager', label: 'Jefe de compras' }] } },
        { code: 'reject', label: 'Rechazar', from: ['pending'], to: 'rejected', requireComment: true, effects: ['block'] },
      ],
    },
  });
  await workflows.setActive(wf.id, true);

  await app.get(TemplatesService).create({ entity: 'core.party', code: 'FICHA_PROV', name: 'Ficha de proveedor', content: SUPPLIER_TEMPLATE, css: SUPPLIER_CSS, isDefault: true });

  const parties = app.get(PartiesService);
  await parties.create({ kind: 'organization', idType: 'tax_id', idNumber: '1793842062001', legalName: 'Distribuidora Demo Andes S.A.', roles: ['customer'], email: 'compras@andes.demo' });
  await parties.create({ kind: 'organization', idType: 'tax_id', idNumber: '1795029113001', legalName: 'Insumos Químicos Demo Cía. Ltda.', roles: ['supplier'],
    email: 'ventas@insumos.demo', custom: { category: 'A', credit_days: 30, sanitary_reg: 'ARCSA-2025-0142', sanitary_reg_expiry: '2027-06-30' } });
  await parties.create({ kind: 'person', idType: 'national_id', idNumber: '1715223481', legalName: 'María Fernanda Demo', roles: ['customer', 'employee'] });
  await parties.create({ kind: 'person', idType: 'final_consumer', idNumber: '9999999999999', legalName: 'CONSUMIDOR FINAL', roles: ['customer'] });
});

// ---- Phase 2: inventory and a real purchasing cycle in the chemical factory ----
const managerId = (await db.run(systemContext('seed'), () => db.q.select({ id: userAccount.id }).from(userAccount).where(sql`lower(${userAccount.email}) = 'compras@demo.local'`)))[0]!.id;
const managerCtx = { tenantId, userId: managerId, companyId: factory.id, isTenantAdmin: false, requestId: 'seed', system: false };
const supplierId = await db.run(adminCtx(factory.id), async () => {
  const parties = app.get(PartiesService);
  const list = await parties.list({ q: 'Insumos Químicos', limit: 5, custom: {} });
  const id = list.items[0]!.id;
  // the supplier onboarding workflow (Phase 1b) requires the purchasing manager's approval
  await app.get(WorkflowService).transition('core.party', id, 'approve', 'Documentación completa');
  await app.get(SupplierProfiles).save(id, { paymentTermsDays: 30 });
  return id;
});
await db.run(managerCtx, async () => {
  const inbox = await app.get(WorkflowService).inbox();
  for (const a of inbox) await app.get(WorkflowService).decide(a.id, 'approve', 'Proveedor calificado');
});
await db.run(adminCtx(factory.id), async () => {
  const catalog = app.get(CatalogService);
  const uoms = Object.fromEntries((await catalog.listUoms()).map((u) => [u.code, u.id]));
  const sack = await catalog.createUom({ code: 'SC', name: 'Saco', decimals: 0 });
  const iva15 = (await app.get(FinanceService).listTaxes({ kind: 'vat' })).find((t) => t.code === 'IVA15')!.id;
  const warehouses = await app.get(BranchesService).listWarehouses();
  const main = warehouses.find((w) => w.code === 'BOD-01')!;
  const mk = (b: Parameters<CatalogService['createProduct']>[0]) => catalog.createProduct(b);
  const acid = await mk({ code: 'MP-001', name: 'Ácido cítrico anhidro', type: 'stockable', baseUomId: uoms.KG!, tracking: 'lot', trackExpiry: true, purchaseTaxId: iva15, uoms: [{ uomId: sack.id, factor: '25', isPurchaseDefault: true }] });
  const sls = await mk({ code: 'MP-002', name: 'Lauril sulfato de sodio', type: 'stockable', baseUomId: uoms.KG!, tracking: 'lot', purchaseTaxId: iva15 });
  const bottle = await mk({ code: 'ENV-001', name: 'Envase PET 1 L', type: 'stockable', baseUomId: uoms.UND!, purchaseTaxId: iva15, warehouses: [{ warehouseId: main.id, minQty: '200' }] });
  const label = await mk({ code: 'ETQ-001', name: 'Etiqueta detergente 1 L', type: 'stockable', baseUomId: uoms.UND!, purchaseTaxId: iva15 });
  await mk({ code: 'PT-001', name: 'Detergente líquido 1 L', type: 'stockable', baseUomId: uoms.UND!, tracking: 'lot', trackExpiry: true, saleTaxId: iva15, salePrice: '2.80' });
  await mk({ code: 'SRV-001', name: 'Flete de materia prima', type: 'service', baseUomId: uoms.UND!, purchaseTaxId: iva15 });

  const docs = app.get(InventoryDocumentsService);
  const opening = await docs.saveAdjustment(null, { docDate: '2026-11-01', warehouseId: main.id, reason: 'opening', notes: 'Saldos iniciales', lines: [
    { productId: bottle.id, uomId: uoms.UND!, qty: '500', unitCost: '0.32' },
    { productId: label.id, uomId: uoms.UND!, qty: '1000', unitCost: '0.05' },
    { productId: acid.id, uomId: uoms.KG!, qty: '75', unitCost: '2.40', lotCode: 'L-2610', lotExpiry: '2027-10-31' },
  ] });
  await docs.postAdjustment(opening.id);

  const orders = app.get(OrdersService);
  const po = await orders.save(null, { supplierId, warehouseId: main.id, docDate: '2026-11-15', expectedDate: '2026-11-22', lines: [
    { productId: acid.id, uomId: sack.id, qty: '4', unitPrice: '61.25', taxId: iva15 },
    { productId: sls.id, uomId: uoms.KG!, qty: '50', unitPrice: '3.10', taxId: iva15 },
  ] });
  await orders.confirm(po.id);
  const receipts = app.get(ReceiptsService);
  const r = await receipts.save(null, { orderId: po.id, docDate: '2026-11-20', supplierDoc: '001-001-000012876', lines: [
    { orderLineId: po.lines[0]!.id, qty: '2', lotCode: 'L-2611', lotExpiry: '2027-11-30' },
    { orderLineId: po.lines[1]!.id, qty: '50', lotCode: 'SLS-0091' },
  ] });
  await receipts.post(r.id);
  const payables = app.get(PayablesService);
  const inv = await payables.draftFromReceipts({ receiptIds: [r.id], supplierNumber: '001-001-000004521', docDate: '2026-11-20' });
  await payables.postInvoice(inv.id);
  await payables.createPayment({ supplierId, docDate: '2026-11-25', method: 'transfer', reference: 'TRX-55821', amount: '150', allocations: [{ invoiceId: inv.id, amount: '150' }] });

  // a large order waiting for the purchasing manager
  const big = await orders.save(null, { supplierId, warehouseId: main.id, docDate: '2026-11-28', lines: [{ productId: bottle.id, uomId: uoms.UND!, qty: '6000', unitPrice: '0.31', taxId: iva15 }] });
  await orders.confirm(big.id, 'Compra de temporada navideña');
});

await db.run(adminCtx(optics.id), async () => {
  // the optical store customizes the same entity differently: no code change, different business
  const fields = app.get(CustomFieldsService);
  await fields.create({ entity: 'core.party', key: 'last_exam', type: 'date', label: { es: 'Último examen visual' }, groupName: 'Datos del paciente', visibleInList: true });
  await fields.create({ entity: 'core.party', key: 'uses_contacts', type: 'boolean', label: { es: 'Usa lentes de contacto' }, groupName: 'Datos del paciente' });
  const parties = app.get(PartiesService);
  await parties.create({ kind: 'person', idType: 'national_id', idNumber: '0927336156', legalName: 'Carlos Demo Paciente', roles: ['customer'], custom: { last_exam: '2026-09-14', uses_contacts: true } });
  await parties.create({ kind: 'organization', idType: 'tax_id', idNumber: '1793842062001', legalName: 'Laboratorio Óptico Demo', roles: ['supplier'], email: 'lab@optico.demo' });
});

console.log(`
✓ Datos de demostración creados
  Administrador general : ${ADMIN_EMAIL} / ${ADMIN_PASSWORD}
  Vendedor (solo Sucursal Norte de Demo Química) : ${sellerEmail} / ${SELLER_PASSWORD}
  Jefe de compras (aprueba proveedores y órdenes grandes en Demo Química) : compras@demo.local / ${MANAGER_PASSWORD}
  Empresas : ${factory.legalName} (plan completo), ${optics.legalName} (plan esencial)
`);
await app.close();
