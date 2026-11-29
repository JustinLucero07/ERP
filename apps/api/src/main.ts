import { loadConfig } from '@erp/core';
import { createApp, logger } from './bootstrap.js';
import { installedModules } from './installed-modules.js';

const config = loadConfig();
const app = await createApp(config, installedModules);
await app.listen(config.PORT);
logger.log(`API escuchando en http://localhost:${config.PORT}/api/v1 — documentación en /api/v1/docs`);
