import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { inject } from 'vitest';
import { hashPassword, loadConfig, type AppConfig } from '../../core/src/index.js';
import { newId } from '../../packages/kernel/src/index.js';
import type { ModuleManifest } from '../../packages/module-sdk/src/index.js';
import { createApp } from '../../apps/api/src/bootstrap.js';
import { installedModules } from '../../apps/api/src/installed-modules.js';

export function testConfig(): AppConfig {
  return loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: inject('appUrl'),
    DATABASE_OWNER_URL: inject('ownerUrl'),
    REDIS_URL: inject('redisUrl'),
    JWT_SECRET: 'integration-test-secret-0123456789abcdef',
    DATABASE_POOL_MAX: '5',
  });
}

export interface TestApi {
  app: INestApplication;
  baseUrl: string;
  close(): Promise<void>;
}

export async function startApi(manifests: ModuleManifest[] = installedModules): Promise<TestApi> {
  const app = await createApp(testConfig(), manifests, { logger: false });
  await app.listen(0, '127.0.0.1');
  const address = app.getHttpServer().address() as { port: number };
  return { app, baseUrl: `http://127.0.0.1:${address.port}/api/v1`, close: () => app.close() };
}

/** Owner connection (bypasses RLS) for test arrangement and white-box assertions. */
export async function ownerQuery<T extends pg.QueryResultRow = Record<string, unknown>>(text: string, params: unknown[] = []) {
  const c = new pg.Client({ connectionString: inject('ownerUrl') });
  await c.connect();
  try {
    return (await c.query<T>(text, params)).rows;
  } finally {
    await c.end();
  }
}

/** Creates an isolated tenant with a tenant admin (what `seed:demo` / the setup wizard do). */
export async function createTenantAdmin(password = 'Admin12345') {
  const tenantId = newId();
  const userId = newId();
  const email = `admin-${userId.slice(-12)}@test.local`;
  await ownerQuery('insert into core.tenant (id, name) values ($1, $2)', [tenantId, `T-${tenantId.slice(-6)}`]);
  await ownerQuery('insert into core.user_account (id, tenant_id, email, password_hash, full_name, is_tenant_admin) values ($1, $2, $3, $4, $5, true)',
    [userId, tenantId, email, await hashPassword(password), 'Admin Test']);
  return { tenantId, userId, email, password };
}

export interface HttpResult<T = any> { status: number; body: T; headers: Headers }

/** Minimal API client that keeps the bearer token and the refresh cookie like a browser would. */
export class Client {
  token?: string;
  cookie?: string;
  constructor(private readonly baseUrl: string) {}

  async req<T = any>(method: string, path: string, body?: unknown): Promise<HttpResult<T>> {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (this.token) headers.authorization = `Bearer ${this.token}`;
    if (this.cookie) headers.cookie = this.cookie;
    const res = await fetch(`${this.baseUrl}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie?.startsWith('erp_rt=')) this.cookie = setCookie.split(';')[0];
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : undefined, headers: res.headers };
  }

  get = <T = any>(p: string) => this.req<T>('GET', p);
  post = <T = any>(p: string, b?: unknown) => this.req<T>('POST', p, b ?? {});
  patch = <T = any>(p: string, b: unknown) => this.req<T>('PATCH', p, b);
  put = <T = any>(p: string, b: unknown) => this.req<T>('PUT', p, b);
  del = <T = any>(p: string) => this.req<T>('DELETE', p);

  async login(email: string, password: string, companyId?: string) {
    const r = await this.post('/auth/login', { email, password, companyId });
    if (r.status !== 200) throw new Error(`login failed ${r.status} ${JSON.stringify(r.body)}`);
    this.token = r.body.accessToken;
    return r.body;
  }

  async switchCompany(companyId: string) {
    const r = await this.post('/auth/switch-company', { companyId });
    if (r.status !== 200) throw new Error(`switch failed ${r.status} ${JSON.stringify(r.body)}`);
    this.token = r.body.accessToken;
  }
}

export const VALID = {
  rucFactory: '1792718309001',
  rucOptics: '0993184616001',
  rucCustomer: '1793842062001',
  rucSupplier: '1795029113001',
  cedula: '1715223481',
  cedula2: '0927336156',
};
