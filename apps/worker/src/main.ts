import { installedModules } from '@erp/api/installed-modules';
import { loadConfig } from '@erp/core';
import { startWorker } from './worker.js';

const w = await startWorker(loadConfig(), installedModules);
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.once(sig, () => void w.stop().then(() => process.exit(0)));
