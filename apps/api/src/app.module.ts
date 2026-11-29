import { type DynamicModule, Module } from '@nestjs/common';
import { type AppConfig, PlatformModule } from '@erp/core';
import type { ModuleManifest } from '@erp/module-sdk';

@Module({})
export class AppModule {
  static register(config: AppConfig, manifests: ModuleManifest[]): DynamicModule {
    return {
      module: AppModule,
      imports: [
        PlatformModule.forRoot({ config, manifests, http: true }),
        ...manifests.flatMap((m) => (m.nestModule ? [m.nestModule] : [])),
      ],
    };
  }
}
