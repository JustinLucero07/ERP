/**
 * DEVELOPMENT ONLY: drops and recreates the database of DATABASE_OWNER_URL. Then run db:migrate and seed:demo.
 *   pnpm db:reset
 */
import pg from 'pg';
import { loadConfig } from '@erp/core';

const config = loadConfig();
if (config.NODE_ENV === 'production') throw new Error('db:reset is disabled in production');
if (!config.DATABASE_OWNER_URL) throw new Error('DATABASE_OWNER_URL is required');
const target = new URL(config.DATABASE_OWNER_URL);
const dbName = target.pathname.slice(1);
if (!/^[a-z_][a-z0-9_]*$/.test(dbName)) throw new Error(`Unexpected database name: ${dbName}`);
const admin = new URL(config.DATABASE_OWNER_URL);
admin.pathname = '/postgres';
const client = new pg.Client({ connectionString: admin.toString() });
await client.connect();
await client.query(`drop database if exists ${dbName} with (force)`);
await client.query(`create database ${dbName}`);
await client.end();
console.log(`✓ base de datos ${dbName} recreada (vacía)`);
