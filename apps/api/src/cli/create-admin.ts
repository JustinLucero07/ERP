/**
 * First run of a clean installation: creates the tenant and its general administrator (no demo data).
 * Idempotent: does nothing when the e-mail already exists.
 *   ADMIN_EMAIL=… ADMIN_PASSWORD=… [TENANT_NAME=…] node apps/api/dist/cli/create-admin.js
 */
import { sql } from 'drizzle-orm';
import { coreTables, Database, hashPassword, loadConfig } from '@erp/core';
import { newId } from '@erp/kernel';

const email = (process.env.ADMIN_EMAIL ?? '').trim().toLowerCase();
const password = process.env.ADMIN_PASSWORD ?? '';
const tenantName = (process.env.TENANT_NAME ?? 'Mi organización').trim();
if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('ADMIN_EMAIL inválido');
if (password.length < 10 || !/[a-zA-Z]/.test(password) || !/\d/.test(password)) throw new Error('ADMIN_PASSWORD debe tener al menos 10 caracteres, con letras y números');

const config = loadConfig();
if (!config.DATABASE_OWNER_URL) throw new Error('DATABASE_OWNER_URL is required');
// runs as the schema owner: there is no tenant or user context yet
const db = new Database(config.DATABASE_OWNER_URL, 2);
const { tenant, userAccount } = coreTables;
const [existing] = await db.drizzle.select({ id: userAccount.id }).from(userAccount).where(sql`lower(${userAccount.email}) = ${email}`);
if (existing) {
  console.log(`El administrador ${email} ya existe: no se crea de nuevo.`);
} else {
  const tenantId = newId();
  await db.drizzle.transaction(async (tx) => {
    await tx.insert(tenant).values({ id: tenantId, name: tenantName });
    await tx.insert(userAccount).values({ id: newId(), tenantId, email, fullName: 'Administrador general', passwordHash: await hashPassword(password), isTenantAdmin: true });
  });
  console.log(`✓ Administrador general creado: ${email} (organización "${tenantName}")`);
}
await db.close();
