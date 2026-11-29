import { type DynamicModule, Global, Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, ModuleRef } from '@nestjs/core';
import type { ModuleManifest } from '@erp/module-sdk';
import { APP_CONFIG, type AppConfig } from './config.js';
import { Database } from './db/database.js';
import { DbService } from './db/db.service.js';
import { EventBus } from './events/event-bus.js';
import { EventConsumer } from './events/outbox-worker.js';
import { AuthGuard } from './http/auth.guard.js';
import { ApiExceptionFilter } from './http/exception.filter.js';
import { RequestContextInterceptor } from './http/request-context.interceptor.js';
import { ModuleActivationService } from './modules/module-activation.service.js';
import { ModuleRegistry } from './modules/module-registry.js';
import { PortRegistryService } from './modules/port-registry.service.js';
import { PermissionService } from './security/permission.service.js';
import { TokenService } from './security/tokens.js';

export interface PlatformOptions {
  config: AppConfig;
  manifests: ModuleManifest[];
  /** Register auth guard, request-context interceptor and error filter globally (API process). */
  http?: boolean;
}

const exported = [
  APP_CONFIG, ModuleRegistry, Database, DbService, ModuleActivationService, PortRegistryService, EventBus,
  PermissionService, TokenService, EventConsumer,
];

/** Runtime infrastructure shared by every package (global Nest module). */
@Global()
@Module({})
export class PlatformModule {
  static forRoot({ config, manifests, http = false }: PlatformOptions): DynamicModule {
    const registry = new ModuleRegistry(manifests);
    return {
      module: PlatformModule,
      global: true,
      providers: [
        { provide: APP_CONFIG, useValue: config },
        { provide: ModuleRegistry, useValue: registry },
        { provide: Database, useFactory: () => new Database(config.DATABASE_URL, config.DATABASE_POOL_MAX) },
        { provide: DbService, useFactory: (d: Database) => new DbService(d), inject: [Database] },
        {
          provide: ModuleActivationService,
          useFactory: (db: DbService, r: ModuleRegistry) => new ModuleActivationService(db, r),
          inject: [DbService, ModuleRegistry],
        },
        {
          provide: PortRegistryService,
          useFactory: (r: ModuleRegistry, a: ModuleActivationService, db: DbService, ref: ModuleRef) => new PortRegistryService(r, a, db, ref),
          inject: [ModuleRegistry, ModuleActivationService, DbService, ModuleRef],
        },
        {
          provide: EventBus,
          useFactory: (db: DbService, r: ModuleRegistry, a: ModuleActivationService, ref: ModuleRef) => new EventBus(db, r, a, ref),
          inject: [DbService, ModuleRegistry, ModuleActivationService, ModuleRef],
        },
        {
          provide: EventConsumer,
          useFactory: (db: DbService, r: ModuleRegistry, ref: ModuleRef) => new EventConsumer(db, r, ref),
          inject: [DbService, ModuleRegistry, ModuleRef],
        },
        { provide: PermissionService, useFactory: (db: DbService) => new PermissionService(db), inject: [DbService] },
        { provide: TokenService, useFactory: () => new TokenService(config.JWT_SECRET, config.ACCESS_TOKEN_TTL_SECONDS) },
        ...(http
          ? [
              { provide: APP_GUARD, useClass: AuthGuard },
              { provide: APP_INTERCEPTOR, useClass: RequestContextInterceptor },
              { provide: APP_FILTER, useClass: ApiExceptionFilter },
            ]
          : []),
      ],
      exports: exported,
    };
  }
}
