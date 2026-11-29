import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { coreSchema } from './schema.js';

// Return Postgres `date` as plain 'YYYY-MM-DD' strings and `numeric` as strings (never JS floats).
pg.types.setTypeParser(1082, (v: string) => v);
pg.types.setTypeParser(1700, (v: string) => v);

export type DrizzleDb = NodePgDatabase<typeof coreSchema>;
export type Tx = Parameters<Parameters<DrizzleDb['transaction']>[0]>[0];

export class Database {
  readonly pool: pg.Pool;
  readonly drizzle: DrizzleDb;

  constructor(url: string, max = 20) {
    this.pool = new pg.Pool({ connectionString: url, max, application_name: 'erp' });
    this.drizzle = drizzle(this.pool, { schema: coreSchema });
  }

  async close(): Promise<void> {
    if (!this.pool.ended) await this.pool.end();
  }

  /** Nest lifecycle hook (called on app.close()). */
  async onApplicationShutdown(): Promise<void> {
    await this.close();
  }
}
