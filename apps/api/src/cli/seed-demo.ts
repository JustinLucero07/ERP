/**
 * Demo data: one tenant, a tenant admin, four companies with different businesses in the same installation (chemical factory with
 * manufacturing, POS and routes; pest-control company with field services; optical store; real estate company), a branch-scoped seller and some parties.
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
import { CommissionsService, PosService, RoutesService, SellersService } from '@erp/distribution';
import { FieldService } from '@erp/field-services';
import { ProductionService } from '@erp/manufacturing';
import { ClinicService, RecordsService } from '@erp/optics';
import { EmployeesService, LeavesService, RunsService } from '@erp/payroll';
import { OrdersService, PayablesService, ReceiptsService, SupplierProfiles } from '@erp/purchasing';
import { RealEstateService } from '@erp/real-estate';
import { ReportingService } from '@erp/reporting';
import { ReceivablesService, SalesInvoicesService, SalesOrdersService } from '@erp/sales';
import { installedModules } from '../installed-modules.js';

const config = loadConfig();
/** A date `n` days from the day the demo is loaded (for validations against "today", e.g. a quotation still in force). */
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@demo.local';
const ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD ?? 'Admin12345';
const SELLER_PASSWORD = process.env.SEED_SELLER_PASSWORD ?? 'Vendedor123';
const MANAGER_PASSWORD = process.env.SEED_MANAGER_PASSWORD ?? 'Compras123';
const TECH_PASSWORD = process.env.SEED_TECH_PASSWORD ?? 'Tecnico123';
const STAFF_PASSWORD = process.env.SEED_STAFF_PASSWORD ?? 'Demo12345';
/** A customer's signature of conformity (demo scribble). */
const DEMO_SIGNATURE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAMgAAAA8AQAAAAALIMg8AAABRklEQVR42u3UsU7DMBAGYFcdwoRXBoR5DAaEX4knwAWGjHmlgoeOfYVEGVgdsVwlyz+Hr01iQWYE4oYoyef4ortLFJZC/cuvkJdF2bglObOnO6GUdGWxkdPWlmINlGz4agqJromXsrjWIDsJoaY7EV0j6Ln4ANnGeHTVJAPaDloy9vB+LmGNRmRA3U/SI1bYybsQ9DAXjizk6MGESd5GJsQbS1n243KWmjMm5aIbZS+vkVZ8wAoieXkjQteyZbKlEIiciDmw5FMjMkS7k0IMhUTXJ5OfRtOxvCOYZEU8tJaC9yxcsipayVvjScrqdywH+OfoJK/GVlrRaRZuTUdSiXODII0N3GLeXYf74wCNY8JdZbm1tJLrrSumKl24tD51qZw3tTi9jz/w/WwUh/4qSUm4SWRZUCrXs53LMb7Js/28v/4Df5cPS05kHM+GH3kAAAAASUVORK5CYII=';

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
  const quote = await so.save(null, { docKind: 'quotation', customerId: market.id, warehouseId: main.id, docDate: '2026-11-24', validUntil: inDays(15),   // relative to the load date: the quotation is converted below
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

// ---- Phase 6a: manufacturing at Demo Química (formula, quality specs, a closed lot with its real cost, a released order short of bottles) ----
await db.run(adminCtx(factory.id), async () => {
  const catalog = app.get(CatalogService);
  const byCode = async (code: string) => (await catalog.listProducts({ q: code, limit: 5 })).items.find((p) => p.code === code)!;
  const [acid, sls, bottle, label, detergent] = await Promise.all(['MP-001', 'MP-002', 'ENV-001', 'ETQ-001', 'PT-001'].map(byCode));
  const main = (await app.get(BranchesService).listWarehouses()).find((w) => w.code === 'BOD-01')!;
  const mfg = app.get(ProductionService);
  const bom = await mfg.saveBom(null, {
    productId: detergent!.id, code: 'F-DET-1L', name: 'Detergente líquido 1 L', baseQty: '100', expectedYieldPct: '98', laborCost: '25', overheadPct: '10', overheadPerUnit: '0',
    shelfLifeDays: 730, instructions: 'Disolver el lauril sulfato en agua a 40 °C, agregar el ácido cítrico hasta pH 7, reposar 2 horas y envasar.', isDefault: true,
    lines: [
      { componentId: sls!.id, kind: 'material', mode: 'qty', qty: '12', scrapPct: '2' },
      { componentId: acid!.id, kind: 'material', mode: 'qty', qty: '1.5', scrapPct: '0' },
      { componentId: bottle!.id, kind: 'packaging', mode: 'qty', qty: '100', scrapPct: '1' },
      { componentId: label!.id, kind: 'packaging', mode: 'qty', qty: '100', scrapPct: '1' },
    ],
  });
  const specs = [
    await mfg.saveSpec(null, { productId: detergent!.id, parameter: 'pH', minValue: '6.5', maxValue: '8', method: 'Potenciómetro', required: true, sortOrder: 1 }),
    await mfg.saveSpec(null, { productId: detergent!.id, parameter: 'Densidad', unit: 'g/ml', minValue: '1', maxValue: '1.05', method: 'Picnómetro', required: true, sortOrder: 2 }),
    await mfg.saveSpec(null, { productId: detergent!.id, parameter: 'Viscosidad', unit: 'cP', minValue: '800', maxValue: '1500', method: 'Viscosímetro Brookfield', required: true, sortOrder: 3 }),
  ];
  const op = await mfg.createOrder({ bomId: bom.id, plannedQty: '200', sourceWarehouseId: main.id, outputWarehouseId: main.id, plannedDate: '2026-11-28' });
  await mfg.release(op.id);
  await mfg.recordQuality(op.id, [{ specId: specs[0]!.id, value: '7.2' }, { specId: specs[1]!.id, value: '1.02' }, { specId: specs[2]!.id, value: '1150' }]);
  await mfg.complete(op.id, { actualQty: '196', completedDate: '2026-11-28' });
  // part of the new lot goes to a customer (forward traceability); FEFO picks it because it expires before the opening lot
  const si = app.get(SalesInvoicesService);
  const market = (await app.get(PartiesService).list({ q: 'Distribuidora Demo Andes', limit: 1, custom: {} })).items[0]!;
  const sale = await si.saveInvoice(null, { customerId: market.id, branchId: main.branchId, warehouseId: main.id, docDate: '2026-11-29', paymentMethod: 'credit',
    lines: [{ productId: detergent!.id, uomId: detergent!.baseUomId, qty: '48' }] });
  await si.issue(sale.id);
  const next = await mfg.createOrder({ bomId: bom.id, plannedQty: '600', sourceWarehouseId: main.id, outputWarehouseId: main.id, plannedDate: '2026-12-02', notes: 'Pedido de temporada' });
  await mfg.release(next.id); // warns: not enough bottles until the big purchase order arrives
  await mfg.saveRegistration(null, { productId: detergent!.id, number: 'NSOH-04512-2021', authority: 'ARCSA', issuedDate: '2021-01-20', expiryDate: '2027-01-20', notes: 'Renovar con 60 días de anticipación' });
});
// the factory does not provide field services: modules are enabled per company
await db.run(adminCtx(factory.id), async () => {
  for (const code of ['field-services', 'optics', 'real-estate']) await app.get(CompanyModulesService).disable(factory.id, code);
});

// ---- Phase 6a: a pest-control company (field services): technicians, crew, checklist, contracts, a completed visit and the monthly billing ----
const pest = await db.run(adminCtx(null), () => companies.create({
  legalName: 'Demo Fumigaciones del Pacífico S.A.', tradeName: 'Fumigaciones del Pacífico', taxId: '0992765437001', countryCode: 'EC',
  localizationCode: 'ec', baseCurrency: 'USD', planCode: 'intermediate', mainBranch: { code: '001', name: 'Matriz Guayaquil' },
}));
const techEmail = 'tecnico@demo.local';
await db.run(adminCtx(pest.id), async () => {
  await app.get(CompanyModulesService).enable(pest.id, 'field-services');
  await app.get(CompanyModulesService).updateSettings(pest.id, 'loc-ec', {
    environment: 'test', obligadoContabilidad: true, rimpe: 'none', headOfficeAddress: 'Av. Francisco de Orellana 234, Guayaquil', autoSend: true, sendEmail: false,
  });
  if (config.SECRETS_KEY) {
    await app.get(CertificatesService).upload({ p12Base64: selfSignedP12('demo-firma', { cn: 'DEMO FUMIGACIONES DEL PACIFICO SA' }).toString('base64'), password: 'demo-firma' });
  }
});
// separate transaction: work-order numbers come from non-gapless series, issued in their own short transaction
await db.run(adminCtx(pest.id), async () => {
  const catalog = app.get(CatalogService);
  const uoms = Object.fromEntries((await catalog.listUoms()).map((u) => [u.code, u.id]));
  const iva15 = (await app.get(FinanceService).listTaxes({ kind: 'vat' })).find((t) => t.code === 'IVA15')!.id;
  const main = (await app.get(BranchesService).listWarehouses())[0]!;
  const fumigation = await catalog.createProduct({ code: 'SRV-FUM', name: 'Servicio de fumigación integral', type: 'service', baseUomId: uoms.UND!, saleTaxId: iva15, salePrice: '120' });
  const rodents = await catalog.createProduct({ code: 'SRV-DES', name: 'Desratización adicional', type: 'service', baseUomId: uoms.UND!, saleTaxId: iva15, salePrice: '45' });
  const insecticide = await catalog.createProduct({ code: 'INS-001', name: 'Insecticida piretroide concentrado', type: 'stockable', baseUomId: uoms.L ?? uoms.UND!, purchaseTaxId: iva15 });
  const bait = await catalog.createProduct({ code: 'ROD-001', name: 'Cebo rodenticida en bloque', type: 'stockable', baseUomId: uoms.KG!, purchaseTaxId: iva15 });
  const docs = app.get(InventoryDocumentsService);
  const opening = await docs.saveAdjustment(null, { docDate: '2026-11-01', warehouseId: main.id, reason: 'opening', notes: 'Saldos iniciales', lines: [
    { productId: insecticide.id, uomId: insecticide.baseUomId, qty: '40', unitCost: '18.50' },
    { productId: bait.id, uomId: uoms.KG!, qty: '25', unitCost: '9.80' },
  ] });
  await docs.postAdjustment(opening.id);

  const parties = app.get(PartiesService);
  const andes = await parties.create({ kind: 'organization', idType: 'tax_id', idNumber: '1793842062001', legalName: 'Distribuidora Demo Andes S.A.', roles: ['customer'], email: 'compras@andes.demo' });
  const quimica = await parties.create({ kind: 'organization', idType: 'tax_id', idNumber: '1792718309001', legalName: 'Demo Química Industrial S.A.', roles: ['customer'], email: 'planta@quimica.demo' });

  const users = app.get(UsersService);
  const techRole = (await app.get(RolesService).list()).find((r) => r.code === 'field_technician')!;
  const techUser = await users.create({ email: techEmail, fullName: 'Pedro Alvarado (técnico)', password: TECH_PASSWORD });
  await users.assignRole(techUser.id, { roleId: techRole.id, scopeType: 'company' });

  const fs = app.get(FieldService);
  const pedro = await fs.saveTechnician(null, { code: 'T01', party: { idType: 'national_id', idNumber: '0924567811', legalName: 'Pedro Alvarado Cedeño' }, userId: techUser.id, hourlyCost: '6.50', skills: ['fumigación', 'roedores'] });
  const juan = await fs.saveTechnician(null, { code: 'T02', party: { idType: 'national_id', idNumber: '1309876546', legalName: 'Juan Zambrano Mero' }, hourlyCost: '4.80', skills: ['fumigación'] });
  const crew = await fs.saveCrew(null, { code: 'C-SUR', name: 'Cuadrilla Sur', technicianIds: [pedro.id, juan.id] });
  const checklist = await fs.saveChecklist(null, { code: 'FUM', name: 'Fumigación integral', items: [
    { key: 'ins', label: 'Inspección de áreas y puntos críticos', required: true },
    { key: 'apl', label: 'Aplicación del producto', required: true },
    { key: 'cebo', label: 'Revisión de estaciones de cebo', required: false },
    { key: 'rec', label: 'Recomendaciones al cliente', required: true },
  ] });
  const c1 = await fs.saveContract(null, { customerId: andes.id, siteName: 'Centro de distribución Pascuales', siteAddress: 'Km 16 vía Daule, Guayaquil', serviceProductId: fumigation.id,
    description: 'Control de plagas integral', frequencyUnit: 'week', frequencyEvery: 2, visitMinutes: 120, preferredTime: '08:00', startDate: '2026-11-03', amount: '240',
    billingEveryMonths: 1, nextBillingDate: '2026-11-01', defaultCrewId: crew.id, checklistTemplateId: checklist.id, warehouseId: main.id,
    areas: [{ name: 'Bodega principal', size: '2400', unit: 'm2' }, { name: 'Andenes de carga', size: '600', unit: 'm2' }, { name: 'Oficinas', size: '180', unit: 'm2' }] });
  const c2 = await fs.saveContract(null, { customerId: quimica.id, siteName: 'Planta Demo Química', siteAddress: 'Av. Juan Tanca Marengo km 2.5', serviceProductId: fumigation.id,
    frequencyUnit: 'month', frequencyEvery: 1, visitMinutes: 90, preferredTime: '09:00', startDate: '2026-11-10', amount: '150', billingEveryMonths: 1, nextBillingDate: '2026-11-01',
    defaultCrewId: crew.id, checklistTemplateId: checklist.id, warehouseId: main.id, areas: [{ name: 'Planta de producción', size: '1500', unit: 'm2' }] });
  for (const c of [c1, c2]) {
    await fs.setContractStatus(c.id, 'active');
    await fs.schedule(c.id, '2026-12-31');
  }
  // the November visits were performed: checklist, supplies, hours and the customer's signature
  const done = (await fs.listWorkOrders({ from: '2026-11-01', to: '2026-11-28' })).filter((w) => w.status === 'scheduled');
  for (const [i, w] of done.entries()) {
    await fs.start(w.id);
    await fs.complete(w.id, {
      laborHours: i === 0 ? '2' : '1.5', observations: i === 0 ? 'Rastros de roedores en andén 2: se reforzaron estaciones de cebo.' : null,
      checklist: [{ key: 'ins', done: true }, { key: 'apl', done: true }, { key: 'cebo', done: i === 0 }, { key: 'rec', done: true }],
      supplies: [{ productId: insecticide.id, qty: '1.5' }, ...(i === 0 ? [{ productId: bait.id, qty: '2' }] : [])],
      signature: { name: i === 0 ? 'Andrea Villacís' : 'Carla Benítez', idNumber: null, image: DEMO_SIGNATURE },
      extra: i === 0 ? { productId: rodents.id, amount: '45', description: 'Desratización adicional en andenes' } : null,
    });
  }
  await fs.runBilling('2026-11-29', { issue: true });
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

/** A login with one role in one company (staff of the demo verticals). */
const staffUser = async (companyId: string, email: string, fullName: string, roleCode: string) => db.run(adminCtx(companyId), async () => {
  const role = (await app.get(RolesService).list()).find((r) => r.code === roleCode)!;
  const users = app.get(UsersService);
  const u = await users.create({ email, fullName, password: STAFF_PASSWORD });
  await users.assignRole(u.id, { roleId: role.id, scopeType: 'company' });
  return u.id;
});
const userCtx = (userId: string, companyId: string) => ({ tenantId, userId, companyId, isTenantAdmin: false, requestId: 'seed', system: false });

// ---- Phase 6b: retail and distribution at Demo Química (POS with a closed cash session, a sales route with a van sale, commissions) ----
const cashierId = await staffUser(factory.id, 'caja@demo.local', 'Gabriela Caja', 'pos_cashier');
const routeSellerId = await staffUser(factory.id, 'ruta@demo.local', 'Andrés Mora (ruta)', 'route_seller');
const dist = await db.run(adminCtx(factory.id), async () => {
  const catalog = app.get(CatalogService);
  const detergent = (await catalog.listProducts({ q: 'PT-001', limit: 5 })).items.find((p) => p.code === 'PT-001')!;
  const label = (await catalog.listProducts({ q: 'ETQ-001', limit: 5 })).items.find((p) => p.code === 'ETQ-001')!;
  const main = (await app.get(BranchesService).listWarehouses()).find((w) => w.code === 'BOD-01')!;
  const banks = await app.get(BankingService).listAccounts();
  const parties = app.get(PartiesService);
  const fc = (await parties.list({ q: '9999999999999', limit: 1, custom: {} })).items[0]
    ?? await parties.create({ kind: 'person', idType: 'final_consumer', idNumber: '9999999999999', legalName: 'CONSUMIDOR FINAL', roles: ['customer'] });
  const sellers = app.get(SellersService);
  const plan = await sellers.savePlan(null, { code: 'STD', name: 'Comisión estándar', basis: 'invoiced', defaultRate: '3', rules: [{ productId: detergent.id, rate: '4' }] });
  const seller = await sellers.saveSeller(null, { party: { idType: 'national_id', idNumber: '1309876546', legalName: 'Andrés Mora Vera' }, userId: routeSellerId, code: 'V01',
    commissionPlanId: plan.id, warehouseId: main.id, cashAccountId: banks.find((b) => b.code === 'CAJA')!.id });
  const find = async (q: string) => (await parties.list({ q, limit: 1, custom: {} })).items[0]!;
  const route = await app.get(RoutesService).saveRoute(null, { code: 'R-NORTE', name: 'Ruta norte de Guayaquil', sellerId: seller.id, weekdays: [1, 4],
    customers: [{ customerId: (await find('Distribuidora Demo Andes')).id }, { customerId: (await find('María Fernanda Demo')).id }] });
  const terminal = await app.get(PosService).saveTerminal(null, { code: 'POS1', name: 'Caja almacén de fábrica', branchId: main.branchId, warehouseId: main.id,
    cashAccountId: banks.find((b) => b.code === 'CAJA')!.id, cardAccountId: banks.find((b) => b.code === 'PICH')!.id, defaultCustomerId: fc.id });
  void label;
  return { terminalId: terminal.id, routeId: route.id, detergentId: detergent.id, labelId: label.id, andesId: (await find('Distribuidora Demo Andes')).id, shopId: (await find('María Fernanda Demo')).id };
});
await db.run(userCtx(routeSellerId, factory.id), async () => {
  const routes = app.get(RoutesService);
  await routes.recordVisit({ routeId: dist.routeId, customerId: dist.andesId, date: '2026-11-30', status: 'sold', lines: [{ productId: dist.detergentId, qty: '60' }],
    payment: { method: 'cash', amount: '100' }, latitude: '-2.170998', longitude: '-79.922359' });
  await routes.recordVisit({ routeId: dist.routeId, customerId: dist.shopId, date: '2026-11-30', status: 'no_sale', noSaleReason: 'Tiene stock suficiente' });
});
// the POS sells with today's date, so it goes after the dated route visit (stock moves cannot be backdated)
await db.run(userCtx(cashierId, factory.id), async () => {
  const pos = app.get(PosService);
  const s = await pos.openSession({ terminalId: dist.terminalId, openingAmount: '40' });
  await pos.sell({ sessionId: s.id, lines: [{ productId: dist.detergentId, qty: '3' }], payments: [{ method: 'cash', amount: '20' }] });
  await pos.sell({ sessionId: s.id, lines: [{ productId: dist.detergentId, qty: '6' }], payments: [{ method: 'card', amount: '10', reference: 'VOUCHER-1182' }, { method: 'cash', amount: '10' }] });
  const live = await pos.getSession(s.id);
  // the drawer comes up 0.50 short at the cash-up
  await pos.closeSession(s.id, { countedAmount: (Number(live.expectedCashNow) - 0.5).toFixed(2), notes: 'Faltante de 0,50 reportado por la cajera' });
});
const commissionRun = await db.run(adminCtx(factory.id), () => app.get(CommissionsService).calculate('2026-11-01', '2026-11-30'));
await db.run(managerCtx, () => app.get(CommissionsService).approve(commissionRun.id));  // another user approves

// ---- Phase 6b: optics at Demo Óptica (practitioner with schedule, agenda, signed encounter, prescription, lab order sold with a down payment) ----
await db.run(adminCtx(optics.id), async () => {
  await app.get(CompanyModulesService).enable(optics.id, 'optics');
  await app.get(CompanyModulesService).updateSettings(optics.id, 'loc-ec', {
    environment: 'test', obligadoContabilidad: false, rimpe: 'none', headOfficeAddress: 'Av. 9 de Octubre 1200, Guayaquil', autoSend: true, sendEmail: false,
  });
  if (config.SECRETS_KEY) {
    await app.get(CertificatesService).upload({ p12Base64: selfSignedP12('demo-firma', { cn: 'DEMO OPTICA VISION CLARA CIA LTDA' }).toString('base64'), password: 'demo-firma' });
  }
});
const optoId = await staffUser(optics.id, 'optometra@demo.local', 'Dra. Paula Ortiz', 'clinician');
await staffUser(optics.id, 'recepcion@demo.local', 'Recepción Visión Clara', 'clinic_reception');
const clinicDemo = await db.run(adminCtx(optics.id), async () => {
  const catalog = app.get(CatalogService);
  const uoms = Object.fromEntries((await catalog.listUoms()).map((u) => [u.code, u.id]));
  const taxes = await app.get(FinanceService).listTaxes({ kind: 'vat' });
  const iva15 = taxes.find((t) => t.code === 'IVA15')!.id;
  const iva0 = taxes.find((t) => t.code === 'IVA0')!.id;
  const main = (await app.get(BranchesService).listWarehouses())[0]!;
  const consult = await catalog.createProduct({ code: 'CONS-OPT', name: 'Consulta optométrica', type: 'service', baseUomId: uoms.UND!, saleTaxId: iva0, salePrice: '25' });
  const control = await catalog.createProduct({ code: 'CONS-CTRL', name: 'Control visual', type: 'service', baseUomId: uoms.UND!, saleTaxId: iva0, salePrice: '15' });
  const frame = await catalog.createProduct({ code: 'ARM-RB01', name: 'Armazón acetato negro', type: 'stockable', baseUomId: uoms.UND!, saleTaxId: iva15, salePrice: '65', barcode: '7861000100018' });
  const frame2 = await catalog.createProduct({ code: 'ARM-MT02', name: 'Armazón metálico dorado', type: 'stockable', baseUomId: uoms.UND!, saleTaxId: iva15, salePrice: '85' });
  await catalog.createProduct({ code: 'LUN-AR', name: 'Lunas CR-39 con antirreflejo (par)', type: 'service', baseUomId: uoms.UND!, saleTaxId: iva15, salePrice: '70' });
  const docs = app.get(InventoryDocumentsService);
  const opening = await docs.saveAdjustment(null, { docDate: '2026-11-01', warehouseId: main.id, reason: 'opening', notes: 'Saldos iniciales', lines: [
    { productId: frame.id, uomId: uoms.UND!, qty: '12', unitCost: '24' }, { productId: frame2.id, uomId: uoms.UND!, qty: '8', unitCost: '31' }] });
  await docs.postAdjustment(opening.id);
  const clinic = app.get(ClinicService);
  const records = app.get(RecordsService);
  const pr = await clinic.savePractitioner(null, { party: { idType: 'national_id', idNumber: '1715223481', legalName: 'Dra. Paula Ortiz Cevallos' }, userId: optoId, code: 'OPT1',
    specialty: 'Optometría', licenseNumber: '1027-2015-1648', color: '#0e5a6b',
    schedule: [1, 2, 3, 4, 5].flatMap((d) => [{ weekday: d, startTime: '09:00', endTime: '13:00' }, { weekday: d, startTime: '15:00', endTime: '18:00' }]) });
  const tpl = (await records.listTemplates()).find((t) => t.code === 'OPT-GEN')!;
  const tConsult = await clinic.saveType(null, { code: 'CONS', name: 'Consulta optométrica', minutes: 30, serviceProductId: consult.id, recordTemplateId: tpl.id, color: '#0e5a6b' });
  const tControl = await clinic.saveType(null, { code: 'CTRL', name: 'Control visual', minutes: 20, serviceProductId: control.id, recordTemplateId: tpl.id });
  const carlosParty = (await app.get(PartiesService).list({ q: 'Carlos Demo Paciente', limit: 1, custom: {} })).items[0]!;
  const carlos = await clinic.savePatient(null, { partyId: carlosParty.id, birthDate: '1988-04-21', sex: 'male', allergies: null, occupation: 'Contador', insurance: 'Particular' });
  const ana = await clinic.savePatient(null, { party: { idType: 'national_id', idNumber: '0924567811', legalName: 'Ana Lucía Torres', phone: '0987654321' }, birthDate: '1995-07-02', sex: 'female',
    allergies: 'Penicilina' });
  const luis = await clinic.savePatient(null, { party: { idType: 'national_id', idNumber: '1710034065', legalName: 'Luis Andrade Pérez' }, birthDate: '1961-02-14', sex: 'male' });
  const book = (patientId: string, typeId: string, at: string, reason: string) => clinic.createAppointment({ patientId, practitionerId: pr.id, appointmentTypeId: typeId, startsAt: at, reason });
  const first = await book(carlos.id, tConsult.id, '2026-11-30T09:00:00-05:00', 'Visión borrosa de lejos');
  await book(ana.id, tConsult.id, '2026-11-30T09:30:00-05:00', 'Dolor de cabeza al leer');
  await book(luis.id, tControl.id, '2026-12-01T10:00:00-05:00', 'Control de presbicia');
  await book(ana.id, tControl.id, '2026-12-03T16:00:00-05:00', 'Revisión de lentes de contacto');
  const lab = (await app.get(PartiesService).list({ q: 'Laboratorio Óptico Demo', limit: 1, custom: {} })).items[0]!;
  return { patientId: carlos.id, appointmentId: first.id, frameId: frame.id, labId: lab.id, practitionerId: pr.id };
});
const encounterId = await db.run(userCtx(optoId, optics.id), async () => {
  const records = app.get(RecordsService);
  const e = await records.createEncounter({ patientId: clinicDemo.patientId, appointmentId: clinicDemo.appointmentId });
  const values = { reason: 'Visión borrosa de lejos, sobre todo al conducir de noche', uses_glasses: false, screen_hours: 8, va_od: '20/40', va_oi: '20/50', iop_od: 14, iop_oi: 15,
    refraction: { od: { sphere: '-1.75', cylinder: '-0.50', axis: '180', va: '20/20' }, oi: { sphere: '-2.00', cylinder: '-0.25', axis: '170', va: '20/20' }, pd: '63', lensType: 'Monofocal', use: 'Permanente' },
    biomicroscopy: 'Segmento anterior sin alteraciones', lens_recommendation: 'Monofocal', next_control: '2027-05-30' };
  await records.updateEncounter(e.id, { values, chiefComplaint: 'Visión borrosa de lejos', diagnosisCode: 'H52.1', diagnosis: 'Miopía con astigmatismo leve en ambos ojos',
    plan: 'Lentes monofocales con antirreflejo; pausas visuales cada 20 minutos frente a pantallas' });
  await records.signEncounter(e.id);
  return e.id;
});
await db.run(userCtx(optoId, optics.id), async () => {
  const records = app.get(RecordsService);
  const rx = await records.createPrescription({ kind: 'optical', patientId: clinicDemo.patientId, encounterId, validUntil: '2027-11-30' });
  const order = await records.saveLabOrder(null, { kind: 'optical', patientId: clinicDemo.patientId, prescriptionId: rx.id, encounterId, labPartyId: clinicDemo.labId, dueDate: '2026-12-05',
    items: [{ kind: 'frame', description: 'Armazón acetato negro ARM-RB01', productId: clinicDemo.frameId }, { kind: 'lens', description: 'Lunas CR-39 con antirreflejo' }] });
  await records.setLabStatus(order.id, 'sent', {});
  return order.id;
}).then(async (labOrderId) => db.run(adminCtx(optics.id), async () => {
  const records = app.get(RecordsService);
  const lens = (await app.get(CatalogService).listProducts({ q: 'LUN-AR', limit: 1 })).items[0]!;
  await app.get(ClinicService).invoiceAppointment(clinicDemo.appointmentId, { payment: { method: 'cash' } });
  const warehouseId = (await app.get(BranchesService).listWarehouses())[0]!.id;
  await records.billLabOrder(labOrderId, { docDate: '2026-11-30', warehouseId, lines: [{ productId: clinicDemo.frameId, qty: '1' }, { productId: lens.id, qty: '1' }], payment: { method: 'card', amount: '60' } });
}));

// ---- Phase 6b: a real estate company (properties, leases with deposit and yearly increase, a sale on installments, collection, late fees, maintenance) ----
const realty = await db.run(adminCtx(null), () => companies.create({
  legalName: 'Demo Inmobiliaria Los Ceibos S.A.', tradeName: 'Inmobiliaria Los Ceibos', taxId: '0992547812001', countryCode: 'EC',
  localizationCode: 'ec', baseCurrency: 'USD', planCode: 'intermediate', mainBranch: { code: '001', name: 'Oficina Los Ceibos' },
}));
await db.run(adminCtx(realty.id), async () => {
  await app.get(CompanyModulesService).enable(realty.id, 'real-estate');
  await app.get(CompanyModulesService).updateSettings(realty.id, 'loc-ec', {
    environment: 'test', obligadoContabilidad: true, rimpe: 'none', headOfficeAddress: 'Av. del Bombero km 6.5, Guayaquil', autoSend: true, sendEmail: false,
  });
  if (config.SECRETS_KEY) {
    await app.get(CertificatesService).upload({ p12Base64: selfSignedP12('demo-firma', { cn: 'DEMO INMOBILIARIA LOS CEIBOS SA' }).toString('base64'), password: 'demo-firma' });
  }
});
await staffUser(realty.id, 'propiedades@demo.local', 'Administración de propiedades', 'property_manager');
await db.run(adminCtx(realty.id), async () => {
  const catalog = app.get(CatalogService);
  const uoms = Object.fromEntries((await catalog.listUoms()).map((u) => [u.code, u.id]));
  const taxes = await app.get(FinanceService).listTaxes({ kind: 'vat' });
  const iva15 = taxes.find((t) => t.code === 'IVA15')!.id;
  const iva0 = taxes.find((t) => t.code === 'IVA0')!.id;
  const svc = (code: string, name: string, tax: string) => catalog.createProduct({ code, name, type: 'service', baseUomId: uoms.UND!, saleTaxId: tax });
  // residential rent and the sale of a home are taxed at 0 %, commercial rent at 15 %: the product decides, not the code
  const rentHome = await svc('ARR-VIV', 'Arriendo de vivienda', iva0);
  const rentShop = await svc('ARR-COM', 'Arriendo de local comercial', iva15);
  const lateFee = await svc('MORA', 'Recargo por mora', iva0);
  const sale = await svc('VTA-INM', 'Venta de inmueble (cuota de capital)', iva0);
  const interest = await svc('INT-FIN', 'Intereses de financiamiento', iva0);
  const repair = await svc('REP-INQ', 'Reparaciones a cargo del inquilino', iva15);
  const parties = app.get(PartiesService);
  const person = (idNumber: string, legalName: string, roles: string[], email?: string) => parties.create({ kind: 'person', idType: 'national_id', idNumber, legalName, roles, email: email ?? null });
  const lucia = await person('1715223481', 'Lucía Andrade Salazar', ['customer'], 'lucia@correo.demo');
  const pedro = await person('0927336156', 'Pedro Cedeño Ruiz', ['customer']);
  const marco = await person('1710034065', 'Marco Vélez Ortega', ['customer']);
  const cafe = await parties.create({ kind: 'organization', idType: 'tax_id', idNumber: '1793842062001', legalName: 'Café del Parque S.A.', roles: ['customer'], email: 'admin@cafe.demo' });
  const plumber = await parties.create({ kind: 'organization', idType: 'tax_id', idNumber: '1795029113001', legalName: 'Gasfitería Rápida Cía. Ltda.', roles: ['supplier'], email: 'taller@gasfiteria.demo' });
  const re = app.get(RealEstateService);
  const building = await re.saveProperty(null, { code: 'ED-CEIBOS', name: 'Edificio Los Ceibos', kind: 'building', address: 'Av. Los Ceibos 300 y Calle 5ta' });
  const apt = (code: string, name: string, area: string, rent: string) => re.saveProperty(null, { code, name, kind: 'apartment', parentId: building.id, address: 'Av. Los Ceibos 300', area,
    bedrooms: 3, bathrooms: '2', parkingSpots: 1, rentPrice: rent });
  const a101 = await apt('CB-101', 'Departamento 101', '92', '750');
  const a201 = await apt('CB-201', 'Departamento 201', '95', '800');
  await apt('CB-301', 'Departamento 301', '95', '820');
  const shop = await re.saveProperty(null, { code: 'CB-L01', name: 'Local comercial planta baja', kind: 'store', parentId: building.id, area: '60', rentPrice: '1200' });
  const house = await re.saveProperty(null, { code: 'PAL-12', name: 'Casa 12 Urb. Las Palmas', kind: 'house', address: 'Urb. Las Palmas, Samborondón', area: '180', bedrooms: 4, bathrooms: '3.5', listPrice: '95000' });
  const lease = async (propertyId: string, tenantId: string, startDate: string, rent: string, product: string, deposit: string) => {
    const l = await re.saveLease(null, { propertyId, tenantId, startDate, endDate: '2027-05-31', rent, billingProductId: product, depositAmount: deposit, increasePct: '4', lateFeePct: '2',
      lateGraceDays: 5, lateFeeProductId: lateFee.id, paymentTermsDays: 5 });
    await re.activateLease(l.id);
    await re.collectDeposit(l.id, { date: startDate, method: 'transfer', reference: `GAR-${l.number}` });
    return l;
  };
  const l1 = await lease(a101.id, lucia.id, '2026-06-01', '750', rentHome.id, '1500');
  const l2 = await lease(a201.id, pedro.id, '2026-08-01', '800', rentHome.id, '1600');
  const l3 = await lease(shop.id, cafe.id, '2026-09-01', '1200', rentShop.id, '2400');
  const s = await re.saveSale(null, { propertyId: house.id, buyerId: marco.id, contractDate: '2026-09-15', price: '95000', downPayment: '19000', installments: 36, annualRate: '9',
    firstDueDate: '2026-10-15', billingProductId: sale.id, interestProductId: interest.id, lateFeePct: '1.5', lateGraceDays: 10, lateFeeProductId: lateFee.id });
  await re.activateSale(s.id);
  // monthly billing up to the end of November, payments (one tenant is behind) and the late fees
  // the billing run is executed on each due date (1st for rents, 15th for the installments)
  for (const month of ['06', '07', '08', '09', '10', '11']) for (const day of ['01', '15']) await re.runBilling(`2026-${month}-${day}`);
  await re.collect({ contractKind: 'lease', contractId: l1.id, docDate: '2026-11-05', method: 'transfer', amount: '4500', reference: 'TRX-LUCIA' });
  await re.collect({ contractKind: 'lease', contractId: l2.id, docDate: '2026-10-03', method: 'cash', amount: '1600' });
  await re.collect({ contractKind: 'lease', contractId: l3.id, docDate: '2026-11-04', method: 'transfer', amount: '4140', reference: 'TRX-CAFE' });
  await re.collect({ contractKind: 'sale', contractId: s.id, docDate: '2026-11-15', method: 'transfer', amount: '21500', reference: 'TRX-MARCO' });
  await re.runLateFees('2026-11-30');
  const m1 = await re.saveMaintenance(null, { propertyId: a201.id, title: 'Fuga en el lavamanos del baño principal', priority: 'high', supplierPartyId: plumber.id, chargeTo: 'tenant',
    reportedDate: '2026-11-20', description: 'El inquilino reporta goteo constante; el arreglo es por mal uso (a cargo del inquilino).' });
  await re.setMaintenanceStatus(m1.id, 'done', { completedDate: '2026-11-22', cost: '45' });
  await re.chargeMaintenance(m1.id, { productId: repair.id, date: '2026-11-22' });
  await re.saveMaintenance(null, { propertyId: building.id, title: 'Mantenimiento del ascensor', priority: 'medium', supplierPartyId: plumber.id, chargeTo: 'company', cost: '180',
    reportedDate: '2026-11-25' });
  void l3;
});

// ---- Phase 7: saved reports and a weekly e-mail at Demo Química ----
await db.run(adminCtx(factory.id), async () => {
  const rep = app.get(ReportingService);
  const byCustomer = await rep.saveReport(null, { name: 'Ventas por cliente (este año)', description: 'Subtotal vendido por cliente, de mayor a menor', shared: true, chart: 'bar',
    definition: { dataset: 'sales.invoice_lines', columns: [], filters: [{ field: 'date', op: 'period', value: 'this_year' }], groupBy: [{ field: 'customer' }],
      measures: [{ field: 'subtotal', fn: 'sum' }, { field: 'margin', fn: 'sum' }], sort: [{ key: 'sum_subtotal', dir: 'desc' }] } });
  await rep.saveReport(null, { name: 'Ventas por mes', shared: true, chart: 'bar',
    definition: { dataset: 'sales.invoice_lines', columns: [], filters: [], groupBy: [{ field: 'date', bucket: 'month' }], measures: [{ field: 'subtotal', fn: 'sum' }, { field: 'cost', fn: 'sum' }] } });
  await rep.saveReport(null, { name: 'Cartera vencida por antigüedad', shared: true,
    definition: { dataset: 'sales.receivables', columns: [], filters: [], groupBy: [{ field: 'bucket' }], measures: [{ field: 'balance', fn: 'sum' }, { field: '*', fn: 'count' }] } });
  await rep.saveReport(null, { name: 'Existencias valorizadas por bodega', shared: true,
    definition: { dataset: 'inventory.stock', columns: [], filters: [], groupBy: [{ field: 'warehouse' }, { field: 'product' }], measures: [{ field: 'qty', fn: 'sum' }, { field: 'value', fn: 'sum' }] } });
  await rep.saveSchedule(null, { reportId: byCustomer.id, frequency: 'weekly', weekday: 1, time: '07:00', recipients: ['gerencia@quimica.demo'], format: 'xlsx', subject: 'Ventas por cliente (semanal)' });
});

console.log(`
✓ Datos de demostración creados
  Administrador general : ${ADMIN_EMAIL} / ${ADMIN_PASSWORD}
  Vendedor (solo Sucursal Norte de Demo Química) : ${sellerEmail} / ${SELLER_PASSWORD}
  Jefe de compras (aprueba proveedores y órdenes grandes en Demo Química) : compras@demo.local / ${MANAGER_PASSWORD}
  Técnico de campo (app móvil, Demo Fumigaciones) : ${techEmail} / ${TECH_PASSWORD}
  Cajera POS y vendedor de ruta (Demo Química) : caja@demo.local, ruta@demo.local / ${STAFF_PASSWORD}
  Optometrista y recepción (Demo Óptica) : optometra@demo.local, recepcion@demo.local / ${STAFF_PASSWORD}
  Administración de propiedades (Demo Inmobiliaria) : propiedades@demo.local / ${STAFF_PASSWORD}
  Empresas : ${factory.legalName} (plan completo), ${pest.legalName} (servicios en campo), ${optics.legalName} (óptica), ${realty.legalName} (inmobiliaria)
  Facturación electrónica: Demo Química tiene una firma de demostración (autofirmada) que solo acepta el simulador local del SRI.
  Con \`pnpm dev\` el worker firma y envía las facturas sembradas; vea Facturación electrónica → Comprobantes SRI.
  Contabilidad: cada documento sembrado ya generó su asiento (Contabilidad → Asientos / Reportes contables).
  Nómina: 3 empleados y el rol de noviembre aprobado (por el jefe de compras: separación de funciones) y pagado.
  Manufactura: fórmula del detergente, un lote cerrado con su costo real y trazabilidad, y una orden liberada con faltante de envases.
  Servicios en campo: 2 contratos con visitas programadas hasta diciembre, las de noviembre completadas con firma, y la facturación de noviembre.
  Distribución: turno de caja cerrado con faltante, ruta norte con autoventa y comisiones de noviembre aprobadas y contabilizadas.
  Óptica: agenda de la semana, atención firmada con receta, orden de laboratorio enviada y vendida con abono.
  Reportes: 4 reportes compartidos en Demo Química y el envío semanal de ventas por cliente.
  Inmobiliaria: 3 arriendos con garantía, una casa vendida en 36 cuotas, cobranza con un inquilino atrasado y mora, y mantenimiento.
`);
await app.close();
