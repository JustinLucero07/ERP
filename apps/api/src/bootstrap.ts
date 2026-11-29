import 'reflect-metadata';
import { type INestApplication, Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import type { AppConfig } from '@erp/core';
import type { ModuleManifest } from '@erp/module-sdk';
import { AppModule } from './app.module.js';

export const API_PREFIX = 'api/v1';

/** Builds the HTTP application (used by main.ts and by integration tests). */
export async function createApp(config: AppConfig, manifests: ModuleManifest[], opts: { logger?: boolean } = {}): Promise<INestApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.register(config, manifests), {
    logger: opts.logger === false ? false : ['error', 'warn', 'log'],
    abortOnError: false,
    bodyParser: false,
  });
  app.useBodyParser('json', { limit: '1mb' });
  app.useBodyParser('urlencoded', { extended: false, limit: '100kb' });
  // file uploads: raw bytes with Content-Type application/octet-stream (only parsed for that type)
  app.useBodyParser('raw', { type: 'application/octet-stream', limit: `${config.MAX_UPLOAD_MB + 1}mb` });
  app.set('trust proxy', 1);
  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(cookieParser());
  app.enableCors({ origin: config.CORS_ORIGIN.split(','), credentials: true });
  app.setGlobalPrefix(API_PREFIX);
  app.enableShutdownHooks();

  const doc = new DocumentBuilder()
    .setTitle('ERP API')
    .setDescription('API REST del ERP modular. Autenticación: Bearer (POST /auth/login).')
    .setVersion('0.1.0')
    .addBearerAuth()
    .build();
  SwaggerModule.setup(`${API_PREFIX}/docs`, app, () => SwaggerModule.createDocument(app, doc), { jsonDocumentUrl: `${API_PREFIX}/openapi.json` });
  return app;
}

export const logger = new Logger('Bootstrap');
