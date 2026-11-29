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
  BranchesService, CompaniesService, coreTables, DbService, hashPassword, loadConfig, PartiesService, PlatformModule,
  RolesService, systemContext, UsersService,
} from '@erp/core';
import { newId } from '@erp/kernel';
import { Module } from '@nestjs/common';
import { installedModules } from '../installed-modules.js';

const config = loadConfig();
const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@demo.local';
const ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD ?? 'Admin12345';
const SELLER_PASSWORD = process.env.SEED_SELLER_PASSWORD ?? 'Vendedor123';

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

  const parties = app.get(PartiesService);
  await parties.create({ kind: 'organization', idType: 'tax_id', idNumber: '1793842062001', legalName: 'Distribuidora Demo Andes S.A.', roles: ['customer'], email: 'compras@andes.demo' });
  await parties.create({ kind: 'organization', idType: 'tax_id', idNumber: '1795029113001', legalName: 'Insumos Químicos Demo Cía. Ltda.', roles: ['supplier'] });
  await parties.create({ kind: 'person', idType: 'national_id', idNumber: '1715223481', legalName: 'María Fernanda Demo', roles: ['customer', 'employee'] });
  await parties.create({ kind: 'person', idType: 'final_consumer', idNumber: '9999999999999', legalName: 'CONSUMIDOR FINAL', roles: ['customer'] });
});

await db.run(adminCtx(optics.id), async () => {
  const parties = app.get(PartiesService);
  await parties.create({ kind: 'person', idType: 'national_id', idNumber: '0927336156', legalName: 'Carlos Demo Paciente', roles: ['customer'] });
  await parties.create({ kind: 'organization', idType: 'tax_id', idNumber: '1793842062001', legalName: 'Laboratorio Óptico Demo', roles: ['supplier'] });
});

console.log(`
✓ Datos de demostración creados
  Administrador general : ${ADMIN_EMAIL} / ${ADMIN_PASSWORD}
  Vendedor (solo Sucursal Norte de Demo Química) : ${sellerEmail} / ${SELLER_PASSWORD}
  Empresas : ${factory.legalName} (plan completo), ${optics.legalName} (plan esencial)
`);
await app.close();
