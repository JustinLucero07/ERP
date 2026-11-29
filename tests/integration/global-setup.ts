import pg from 'pg';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';
import type { TestProject } from 'vitest/node';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { migrate } from '../../core/src/platform/db/migrator.js';
import { installedModules } from '../../apps/api/src/installed-modules.js';

declare module 'vitest' {
  export interface ProvidedContext {
    ownerUrl: string;
    appUrl: string;
    redisUrl: string;
  }
}

let pgContainer: StartedPostgreSqlContainer | undefined;
let redisContainer: StartedTestContainer | undefined;
let dropDatabase: (() => Promise<void>) | undefined;

/**
 * Two modes:
 *  - default (CI): throwaway Postgres 18 + Valkey containers via Testcontainers.
 *  - ERP_TEST_PG_OWNER_URL set (local dev): uses the dev infrastructure, creating a temporary database that is
 *    dropped at the end, and a dedicated Valkey logical DB (ERP_TEST_REDIS_URL, e.g. redis://localhost:56379/15).
 */
export async function setup(project: TestProject) {
  let ownerUrl: string;
  let appUrl: string;
  let redisUrl: string;
  const external = process.env.ERP_TEST_PG_OWNER_URL;

  if (external) {
    const appPassword = process.env.ERP_TEST_APP_PASSWORD ?? 'erp_app_dev';
    const dbName = `erp_test_${Date.now()}`;
    const admin = new pg.Client({ connectionString: external });
    await admin.connect();
    await admin.query(`create database ${dbName}`);
    await admin.end();
    const url = new URL(external);
    url.pathname = `/${dbName}`;
    ownerUrl = url.toString();
    const appU = new URL(ownerUrl);
    appU.username = 'erp_app';
    appU.password = appPassword;
    appUrl = appU.toString();
    redisUrl = process.env.ERP_TEST_REDIS_URL ?? 'redis://localhost:56379/15';
    await migrate({ ownerUrl, manifests: installedModules, appPassword, log: () => undefined });
    dropDatabase = async () => {
      const c = new pg.Client({ connectionString: external });
      await c.connect();
      await c.query(`drop database if exists ${dbName} with (force)`);
      await c.end();
    };
  } else {
    [pgContainer, redisContainer] = await Promise.all([
      new PostgreSqlContainer('postgres:18-alpine').withDatabase('erp').withUsername('erp').withPassword('owner_test').start(),
      new GenericContainer('valkey/valkey:8-alpine').withExposedPorts(6379).withWaitStrategy(Wait.forLogMessage(/Ready to accept connections/)).start(),
    ]);
    const host = pgContainer.getHost();
    const port = pgContainer.getPort();
    ownerUrl = `postgres://erp:owner_test@${host}:${port}/erp`;
    appUrl = `postgres://erp_app:app_test_pw@${host}:${port}/erp`;
    redisUrl = `redis://${redisContainer.getHost()}:${redisContainer.getMappedPort(6379)}`;
    await migrate({ ownerUrl, manifests: installedModules, appPassword: 'app_test_pw', log: () => undefined });
  }

  // start from an empty events queue
  const redis = new Redis(redisUrl, { maxRetriesPerRequest: null });
  const q = new Queue('erp-events', { connection: redis });
  await q.obliterate({ force: true });
  await q.close();
  redis.disconnect();

  project.provide('ownerUrl', ownerUrl);
  project.provide('appUrl', appUrl);
  project.provide('redisUrl', redisUrl);
}

export async function teardown() {
  await dropDatabase?.();
  await Promise.allSettled([pgContainer?.stop(), redisContainer?.stop()]);
}
