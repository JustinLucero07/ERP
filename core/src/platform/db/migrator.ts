import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import type { ModuleManifest } from '@erp/module-sdk';
import { ModuleRegistry } from '../modules/module-registry.js';

export interface MigrateOptions {
  ownerUrl: string;
  manifests: ModuleManifest[];
  /** Password for role erp_app (created if missing; updated when provided). */
  appPassword?: string;
  log?: (msg: string) => void;
}

const LOCK_KEY = 727_001;

/**
 * Applies pending SQL migrations of every installed package in dependency order and syncs the module and
 * permission catalogs from the manifests. Migrations are immutable: editing an applied file is an error.
 */
export async function migrate({ ownerUrl, manifests, appPassword, log = console.log }: MigrateOptions): Promise<void> {
  const registry = new ModuleRegistry(manifests);
  const client = new pg.Client({ connectionString: ownerUrl, application_name: 'erp-migrate' });
  await client.connect();
  try {
    await client.query('select pg_advisory_lock($1)', [LOCK_KEY]);
    await ensureAppRole(client, appPassword, log);
    await client.query(`create table if not exists public.erp_migration (
      package text not null, filename text not null, checksum text not null, applied_at timestamptz not null default now(),
      primary key (package, filename))`);
    const { rows } = await client.query<{ package: string; filename: string; checksum: string }>('select package, filename, checksum from public.erp_migration');
    const applied = new Map(rows.map((r) => [`${r.package}/${r.filename}`, r.checksum]));

    for (const m of registry.all) {
      if (!m.migrationsDir || !existsSync(m.migrationsDir)) continue;
      const files = readdirSync(m.migrationsDir).filter((f) => f.endsWith('.sql')).sort();
      for (const file of files) {
        const content = readFileSync(join(m.migrationsDir, file), 'utf8');
        const checksum = createHash('sha256').update(content).digest('hex');
        const prev = applied.get(`${m.code}/${file}`);
        if (prev) {
          if (prev !== checksum) throw new Error(`Migration ${m.code}/${file} was modified after being applied. Create a new migration instead.`);
          continue;
        }
        log(`→ applying ${m.code}/${file}`);
        await client.query('begin');
        try {
          await client.query(content);
          await client.query('insert into public.erp_migration (package, filename, checksum) values ($1, $2, $3)', [m.code, file, checksum]);
          await client.query('commit');
        } catch (e) {
          await client.query('rollback');
          throw new Error(`Migration ${m.code}/${file} failed: ${(e as Error).message}`);
        }
      }
    }

    await syncCatalogs(client, registry);
    await client.query(`select core.ensure_monthly_partitions('core.audit_log'), core.ensure_monthly_partitions('core.outbox_event')`);
    log('✓ database up to date');
  } finally {
    await client.query('select pg_advisory_unlock($1)', [LOCK_KEY]).catch(() => undefined);
    await client.end();
  }
}

async function ensureAppRole(client: pg.Client, password: string | undefined, log: (m: string) => void) {
  const { rowCount } = await client.query(`select 1 from pg_roles where rolname = 'erp_app'`);
  if (!rowCount) {
    if (!password) throw new Error('Role erp_app does not exist: set APP_DB_PASSWORD so the migrator can create it');
    await client.query(`create role erp_app login password ${client.escapeLiteral(password)} nosuperuser nocreatedb nocreaterole nobypassrls`);
    log('✓ created role erp_app');
  } else if (password) {
    await client.query(`alter role erp_app with login password ${client.escapeLiteral(password)}`);
  }
}

async function syncCatalogs(client: pg.Client, registry: ModuleRegistry) {
  await client.query('begin');
  try {
    for (const m of registry.all) {
      await client.query(
        `insert into core.module (code, kind, version, label, depends_on) values ($1, $2, $3, $4, $5)
         on conflict (code) do update set kind = excluded.kind, version = excluded.version, label = excluded.label,
           depends_on = excluded.depends_on, synced_at = now()`,
        [m.code, m.kind, m.version, m.label, m.dependsOn ?? []]);
    }
    const perms = registry.permissions();
    await client.query('delete from core.permission where not (code = any($1::text[]))', [perms.map((p) => p.code)]);
    for (const p of perms) {
      await client.query('insert into core.permission (code, module_code) values ($1, $2) on conflict (code) do update set module_code = excluded.module_code', [p.code, p.moduleCode]);
    }
    await client.query('commit');
  } catch (e) {
    await client.query('rollback');
    throw e;
  }
}
