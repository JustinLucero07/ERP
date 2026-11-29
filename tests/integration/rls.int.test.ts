import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, inject } from 'vitest';
import { newId } from '../../packages/kernel/src/index.js';
import { ownerQuery } from './helpers.js';

/** White-box checks of the database guarantees, connecting as the application role erp_app. */
describe('Row Level Security y privilegios del rol de aplicación', () => {
  const tenantId = newId();
  const A = newId();
  const B = newId();
  const partyA = newId();
  const partyB = newId();
  let app: pg.Client;

  const asCompany = async (companyId: string | null, fn: () => Promise<void>) => {
    await app.query('begin');
    try {
      await app.query(`select set_config('app.tenant_id', $1, true), set_config('app.company_ids', $2, true)`, [tenantId, companyId ? `{${companyId}}` : '{}']);
      await fn();
    } finally {
      await app.query('rollback');
    }
  };

  beforeAll(async () => {
    await ownerQuery('insert into core.tenant (id, name) values ($1, $2)', [tenantId, 'rls']);
    for (const [c, tax] of [[A, 'A-1'], [B, 'B-1']] as const) {
      await ownerQuery(`insert into core.company (id, tenant_id, legal_name, tax_id, country_code, base_currency) values ($1, $2, $3, $4, 'EC', 'USD')`, [c, tenantId, `Co ${tax}`, tax]);
    }
    await ownerQuery(`insert into core.party (id, company_id, kind, id_type, id_number, legal_name) values ($1, $2, 'person', 'passport', 'P1', 'De A'), ($3, $4, 'person', 'passport', 'P1', 'De B')`, [partyA, A, partyB, B]);
    app = new pg.Client({ connectionString: inject('appUrl') });
    await app.connect();
  });
  afterAll(async () => app?.end());

  it('sees only rows of the company in context', async () => {
    await asCompany(A, async () => {
      const { rows } = await app.query(`select id from core.party where id = any($1)`, [[partyA, partyB]]);
      expect(rows.map((r) => r.id)).toEqual([partyA]);
    });
  });

  it('sees nothing without a company in context', async () => {
    await asCompany(null, async () => {
      const { rows } = await app.query(`select id from core.party where id = any($1)`, [[partyA, partyB]]);
      expect(rows).toEqual([]);
    });
  });

  it('cannot write rows into another company', async () => {
    await asCompany(A, async () => {
      await expect(app.query(`insert into core.party (id, company_id, kind, id_type, id_number, legal_name) values ($1, $2, 'person', 'passport', 'X', 'Intruso')`, [newId(), B]))
        .rejects.toThrow(/row-level security/);
    });
    await asCompany(A, async () => {
      const r = await app.query(`update core.party set legal_name = 'hack' where id = $1`, [partyB]);
      expect(r.rowCount).toBe(0);
    });
  });

  it('cannot hard-delete business rows nor tamper with the audit log', async () => {
    await asCompany(A, async () => {
      await expect(app.query('delete from core.party where id = $1', [partyA])).rejects.toThrow(/permission denied/);
    });
    await asCompany(A, async () => {
      await expect(app.query(`insert into core.audit_log (table_name, action) values ('x', 'insert')`)).rejects.toThrow(/permission denied/);
    });
    await asCompany(A, async () => {
      await expect(app.query(`update core.audit_log set action = 'delete'`)).rejects.toThrow(/permission denied/);
    });
  });

  it('cannot bypass RLS or read other tenants', async () => {
    const { rows } = await app.query(`select rolbypassrls, rolsuper from pg_roles where rolname = current_user`);
    expect(rows[0]).toEqual({ rolbypassrls: false, rolsuper: false });
    await app.query('begin');
    await app.query(`select set_config('app.tenant_id', $1, true)`, [newId()]);
    const companies = await app.query('select id from core.company where id = any($1)', [[A, B]]);
    await app.query('rollback');
    expect(companies.rows).toEqual([]);
  });

  it('rejects overlapping validity ranges for the same parameter', async () => {
    await ownerQuery(`insert into core.parameter (company_id, namespace, key, value, valid_from, valid_to) values ($1, 't', 'k', '1', '2026-01-01', '2026-12-31')`, [A]);
    await expect(ownerQuery(`insert into core.parameter (company_id, namespace, key, value, valid_from) values ($1, 't', 'k', '2', '2026-06-01')`, [A]))
      .rejects.toThrow(/conflicting key value violates exclusion constraint/);
  });
});
