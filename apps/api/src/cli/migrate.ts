import { loadConfig, migrate } from '@erp/core';
import { installedModules } from '../installed-modules.js';

const config = loadConfig();
if (!config.DATABASE_OWNER_URL) throw new Error('DATABASE_OWNER_URL is required to run migrations');
await migrate({ ownerUrl: config.DATABASE_OWNER_URL, manifests: installedModules, appPassword: config.APP_DB_PASSWORD });
