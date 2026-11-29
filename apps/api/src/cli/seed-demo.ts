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
  BranchesService, CompaniesService, CompanyModulesService, coreTables, CustomFieldsService, DbService, hashPassword, loadConfig, NumberingService,
  FinanceService, PartiesService, PlatformModule, RolesService, RulesService, systemContext, TemplatesService, UsersService, WorkflowService,
} from '@erp/core';
import { newId } from '@erp/kernel';
import { Module } from '@nestjs/common';
import { CatalogService, InventoryDocumentsService } from '@erp/inventory';
import { ChartService } from '@erp/accounting';
import { BankingService } from '@erp/banking';
import { CertificatesService, selfSignedP12 } from '@erp/localization-ec';
import { EmployeesService, LeavesService, RunsService } from '@erp/payroll';
import { OrdersService, PayablesService, ReceiptsService, SupplierProfiles } from '@erp/purchasing';
import { ReceivablesService, SalesInvoicesService, SalesOrdersService } from '@erp/sales';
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
  await parties.create({ kind: 'organization', idType: 'tax_id', idNumber: '1793842062001', legalName: 'Distribuidora Demo Andes S.A.', roles: ['customer'], email: 'compras@andes.demo', phone: '022500100' });
  await parties.create({ kind: 'organization', idType: 'tax_id', idNumber: '1795029113001', legalName: 'Insumos Químicos Demo Cía. Ltda.', roles: ['supplier'],
    email: 'ventas@insumos.demo', custom: { category: 'A', credit_days: 30, sanitary_reg: 'ARCSA-2025-0142', sanitary_reg_expiry: '2027-06-30' } });
  await parties.create({ kind: 'person', idType: 'national_id', idNumber: '1715223481', legalName: 'María Fernanda Demo', roles: ['customer', 'employee'], email: 'maria@cliente.demo' });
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
  const detergent = await mk({ code: 'PT-001', name: 'Detergente líquido 1 L', type: 'stockable', baseUomId: uoms.UND!, tracking: 'lot', trackExpiry: true, saleTaxId: iva15, salePrice: '2.80' });
  await mk({ code: 'SRV-001', name: 'Flete de materia prima', type: 'service', baseUomId: uoms.UND!, purchaseTaxId: iva15 });

  // ---- Phase 4: bank accounts and cash box (ledger accounts from the Ecuadorian chart seeded with the company) ----
  const chart = app.get(ChartService);
  const glAccounts = Object.fromEntries((await chart.listAccounts()).map((a) => [a.code, a.id]));
  const gyeGl = await chart.saveAccount(null, { code: '1.01.01.04', name: 'Banco Guayaquil', parentId: glAccounts['1.01.01']!, isCash: true });
  const bankingSvc = app.get(BankingService);
  const pichincha = await bankingSvc.saveAccount(null, { kind: 'bank', code: 'PICH', name: 'Banco Pichincha Cta. Cte.', bankName: 'Banco Pichincha', accountNumber: '2100345678',
    accountType: 'checking', glAccountId: glAccounts['1.01.01.03']!, nextCheckNumber: 1001, openingBalance: '15000', openingDate: '2026-11-01' });
  const guayaquil = await bankingSvc.saveAccount(null, { kind: 'bank', code: 'GYE', name: 'Banco Guayaquil Ahorros', bankName: 'Banco Guayaquil', accountNumber: '0012233445',
    accountType: 'savings', glAccountId: gyeGl.id, openingBalance: '4200', openingDate: '2026-11-01' });
  const cashBox = await bankingSvc.saveAccount(null, { kind: 'cash', code: 'CAJA', name: 'Caja matriz', glAccountId: glAccounts['1.01.01.01']!, openingBalance: '300', openingDate: '2026-11-01' });
  await bankingSvc.create({ bankAccountId: pichincha.id, date: '2026-11-05', kind: 'charge', amount: '4.50', description: 'Comisión mantenimiento de cuenta', counterpartAccountId: glAccounts['5.2.03.02']! });
  await bankingSvc.transfer({ fromBankAccountId: pichincha.id, toBankAccountId: guayaquil.id, date: '2026-11-10', amount: '2000', description: 'Fondeo cuenta de ahorros' });

  const docs = app.get(InventoryDocumentsService);
  const opening = await docs.saveAdjustment(null, { docDate: '2026-11-01', warehouseId: main.id, reason: 'opening', notes: 'Saldos iniciales', lines: [
    { productId: bottle.id, uomId: uoms.UND!, qty: '500', unitCost: '0.32' },
    { productId: label.id, uomId: uoms.UND!, qty: '1000', unitCost: '0.05' },
    { productId: acid.id, uomId: uoms.KG!, qty: '75', unitCost: '2.40', lotCode: 'L-2610', lotExpiry: '2027-10-31' },
    { productId: detergent.id, uomId: uoms.UND!, qty: '800', unitCost: '1.35', lotCode: 'PT-2611', lotExpiry: '2028-11-30' },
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
  await payables.createPayment({ supplierId, docDate: '2026-11-25', method: 'transfer', reference: 'TRX-55821', amount: '150', bankAccountId: pichincha.id, allocations: [{ invoiceId: inv.id, amount: '150' }] });

  // a large order waiting for the purchasing manager
  const big = await orders.save(null, { supplierId, warehouseId: main.id, docDate: '2026-11-28', lines: [{ productId: bottle.id, uomId: uoms.UND!, qty: '6000', unitPrice: '0.31', taxId: iva15 }] });
  await orders.confirm(big.id, 'Compra de temporada navideña');

  // ---- Phase 3: electronic invoicing settings + demo signing certificate (self-signed: only valid against the local SRI simulator) ----
  await app.get(CompanyModulesService).updateSettings(factory.id, 'loc-ec', {
    environment: 'test', obligadoContabilidad: true, rimpe: 'none', headOfficeAddress: 'Av. Juan Tanca Marengo km 2.5, Guayaquil', autoSend: true, sendEmail: true,
  });
  if (config.SECRETS_KEY) {
    await app.get(CertificatesService).upload({ p12Base64: selfSignedP12('demo-firma', { cn: 'DEMO QUIMICA INDUSTRIAL SA' }).toString('base64'), password: 'demo-firma' });
  }

  // ---- Phase 3: sales cycle ----
  const parties = app.get(PartiesService);
  const find = async (q: string) => (await parties.list({ q, limit: 1, custom: {} })).items[0]!;
  const market = await find('Distribuidora Demo Andes');
  const shop = await find('María Fernanda Demo');
  const ar = app.get(ReceivablesService);
  const wholesale = await ar.savePriceList(null, { code: 'MAYORISTA', name: 'Mayoristas y cadenas', items: [
    { productId: detergent.id, uomId: uoms.UND!, minQty: '1', price: '2.50' }, { productId: detergent.id, uomId: uoms.UND!, minQty: '100', price: '2.35' }] });
  await ar.saveProfile(market.id, { paymentTermsDays: 30, creditLimit: '3000', priceListId: wholesale.id });
  await ar.saveProfile(shop.id, { paymentTermsDays: 0 });

  const so = app.get(SalesOrdersService);
  const quote = await so.save(null, { docKind: 'quotation', customerId: market.id, warehouseId: main.id, docDate: '2026-11-24', validUntil: '2026-12-08',
    lines: [{ productId: detergent.id, uomId: uoms.UND!, qty: '240' }] });
  await so.quotationAction(quote.id, 'send');
  const order = await so.quotationAction(quote.id, 'convert');
  await so.confirm(order.id);
  const delivered = await so.deliver({ orderId: order.id, docDate: '2026-11-26', carrierName: 'Transportes Demo', vehiclePlate: 'GBA1234', lines: [{ orderLineId: order.lines[0]!.id, qty: '200' }] });
  const si = app.get(SalesInvoicesService);
  const draftInv = await si.draftFromOrder(order.id, '2026-11-26');
  const invoice1 = await si.issue(draftInv.id);
  await ar.create({ customerId: market.id, docDate: '2026-11-28', method: 'transfer', reference: 'TRX-90112', amount: '300', bankAccountId: guayaquil.id, allocations: [{ invoiceId: invoice1.id, amount: '300' }] });
  const counter = await si.saveInvoice(null, { customerId: shop.id, branchId: main.branchId, warehouseId: main.id, docDate: '2026-11-27', paymentMethod: 'cash',
    lines: [{ productId: detergent.id, uomId: uoms.UND!, qty: '12' }] });
  const invoice2 = await si.issue(counter.id);
  await ar.create({ customerId: shop.id, docDate: '2026-11-27', method: 'cash', amount: invoice2.total, bankAccountId: cashBox.id, allocations: [{ invoiceId: invoice2.id, amount: invoice2.total }] });
  await si.issueCreditNote({ invoiceId: invoice1.id, docDate: '2026-11-28', reason: 'Devolución de 10 unidades con envase dañado', returnStock: true,
    lines: [{ invoiceLineId: invoice1.lines[0]!.id, qty: '10' }] });
  void delivered;

  // ---- Phase 3: supplier invoice with withholdings (comprobante de retención electrónico) ----
  const taxes = await app.get(FinanceService).listTaxes({});
  const freight = await payables.saveInvoice(null, { supplierId, branchId: main.branchId, supplierNumber: '001-001-000004602', authorization: '2611202601179210000100120010010000046021234567814', docDate: '2026-11-26',
    lines: [{ description: 'Flete Quito – Guayaquil', qty: '1', unitPrice: '180', taxId: iva15 }],
    withholdings: [{ taxId: taxes.find((t) => t.code === 'RET-310')!.id }, { taxId: taxes.find((t) => t.code === 'RIVA-30')!.id }] });
  await payables.postInvoice(freight.id);
});

// ---- Phase 5: payroll (employees, a leave and the November payroll, calculated by the admin and approved by another user) ----
const payroll = await db.run(adminCtx(factory.id), async () => {
  const emp = app.get(EmployeesService);
  const branchId = (await app.get(BranchesService).listWarehouses()).find((w) => w.code === 'BOD-01')!.branchId;
  const prod = await emp.savePosition(null, { code: 'OP', name: 'Operador de producción', department: 'Producción' });
  const qa = await emp.savePosition(null, { code: 'JC', name: 'Jefa de calidad', department: 'Producción' });
  const adm = await emp.savePosition(null, { code: 'CT', name: 'Contadora', department: 'Administración' });
  const carla = await emp.create({ party: { idType: 'national_id', idNumber: '0927336156', legalName: 'Carla Benítez Mora', email: 'carla@demo.local' }, hireDate: '2021-03-01',
    positionId: qa.id, branchId, salary: '1450', monthlyReserveFund: true, bankName: 'Banco Pichincha', bankAccountNumber: '2203344556', bankAccountType: 'savings' });
  const jorge = await emp.create({ party: { idType: 'national_id', idNumber: '1710034065', legalName: 'Jorge Quishpe Tuquerres', email: 'jorge@demo.local' }, hireDate: '2025-06-16',
    positionId: prod.id, branchId, salary: '520', monthly13th: true, monthly14th: true, bankName: 'Banco Guayaquil', bankAccountNumber: '0011223344', bankAccountType: 'savings' });
  const lucia = await emp.create({ party: { idType: 'national_id', idNumber: '0102030400', legalName: 'Lucía Paredes Ortiz', email: 'lucia@demo.local' }, hireDate: '2026-02-01',
    positionId: adm.id, branchId, salary: '1100', bankName: 'Produbanco', bankAccountNumber: '1200456789', bankAccountType: 'checking' });
  const leaves = app.get(LeavesService);
  const vac = await leaves.request({ employeeId: carla.id, kind: 'vacation', startDate: '2026-11-09', endDate: '2026-11-13' });
  await leaves.decide(vac.id, 'approve');
  const runs = app.get(RunsService);
  const nov = await runs.create({ kind: 'regular', periodStart: '2026-11-01', periodEnd: '2026-11-30', payDate: '2026-11-30' });
  await runs.setNovelties(nov.id, [
    { employeeId: jorge.id, inputCode: 'HORAS_50', value: '12' }, { employeeId: jorge.id, inputCode: 'HORAS_100', value: '4' },
    { employeeId: lucia.id, inputCode: 'ANTICIPOS', value: '150' },
  ]);
  await runs.calculate(nov.id);
  void lucia;
  return { runId: nov.id };
});
await db.run(managerCtx, async () => { await app.get(RunsService).approve(payroll.runId); }); // segregation of duties: another user approves
await db.run(adminCtx(factory.id), async () => {
  const bank = (await app.get(BankingService).listAccounts()).find((a) => a.code === 'PICH')!;
  await app.get(RunsService).pay(payroll.runId, { date: '2026-11-30', method: 'transfer', bankAccountId: bank.id, reference: 'NOMINA-NOV' });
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
  Facturación electrónica: Demo Química tiene una firma de demostración (autofirmada) que solo acepta el simulador local del SRI.
  Con \`pnpm dev\` el worker firma y envía las facturas sembradas; vea Facturación electrónica → Comprobantes SRI.
  Contabilidad: cada documento sembrado ya generó su asiento (Contabilidad → Asientos / Reportes contables).
  Nómina: 3 empleados y el rol de noviembre aprobado (por el jefe de compras: separación de funciones) y pagado.
`);
await app.close();
