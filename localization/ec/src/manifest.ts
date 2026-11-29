import { fileURLToPath } from 'node:url';
import { Module } from '@nestjs/common';
import { CoreModule, TaxIdValidatorPort } from '@erp/core';
import { defineModule } from '@erp/module-sdk';
import { EcTaxIdValidator } from './ec-tax-id.validator.js';
import { SeedEcuadorCompanyHandler } from './seed-company.handler.js';

@Module({ imports: [CoreModule], providers: [EcTaxIdValidator, SeedEcuadorCompanyHandler] })
export class EcuadorLocalizationModule {}

export const ecuadorManifest = defineModule({
  code: 'loc-ec',
  kind: 'localization',
  localizationCode: 'ec',
  version: '0.1.0',
  label: 'Localización Ecuador',
  dependsOn: ['core'],
  migrationsDir: fileURLToPath(new URL('../migrations', import.meta.url)),
  nestModule: EcuadorLocalizationModule,
  provides: [{ port: TaxIdValidatorPort, implementation: EcTaxIdValidator }],
  events: {
    subscribes: [{ event: 'core.company.created', handler: SeedEcuadorCompanyHandler, mode: 'sync' }],
  },
});
