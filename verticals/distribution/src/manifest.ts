import { fileURLToPath } from 'node:url';
import { Module } from '@nestjs/common';
import { CoreModule } from '@erp/core';
import { defineModule } from '@erp/module-sdk';
import { DistributionController } from './api/distribution.controller.js';
import { CommissionsService } from './application/commissions.service.js';
import { DistributionCompanyCreated, DistributionModuleEnabled } from './application/handlers.js';
import { PosService } from './application/pos.service.js';
import { RoutesService } from './application/routes.service.js';
import { SellersService } from './application/sellers.service.js';
import { DistributionSetup } from './application/setup.service.js';
import { DISTRIBUTION_DATASETS, DistributionSample, PosTodayWidget } from './insights.js';

const providers = [PosTodayWidget, DistributionSample, SellersService, PosService, RoutesService, CommissionsService, DistributionSetup, DistributionCompanyCreated, DistributionModuleEnabled];

@Module({ imports: [CoreModule], controllers: [DistributionController], providers, exports: providers })
export class DistributionModule {}

/** Retail and distribution vertical: point of sale with cash sessions, sales routes with van sales, seller commissions. */
export const distributionManifest = defineModule({
  code: 'distribution',
  kind: 'vertical',
  version: '0.1.0',
  label: 'Comercio y distribución',
  dependsOn: ['core', 'inventory', 'sales', 'accounting?'],
  migrationsDir: fileURLToPath(new URL('../migrations', import.meta.url)),
  nestModule: DistributionModule,
  datasets: DISTRIBUTION_DATASETS,
  widgets: [{ code: 'distribution.pos_today', label: 'Punto de venta hoy', permission: 'distribution.pos.manage', size: 'sm', order: 54, provider: PosTodayWidget }],
  businessProfiles: [{ code: 'distribution', label: 'Comercio minorista / distribución', description: 'Punto de venta con turnos de caja, rutas de venta con autoventa y comisiones de vendedores.',
    icon: 'store', modules: ['inventory', 'purchasing', 'sales', 'accounting', 'banking', 'distribution', 'reporting'], sample: DistributionSample, order: 30 }],
  entities: [
    { code: 'distribution.pos_session', label: 'entity.distribution_pos_session', audit: true },
    { code: 'distribution.route', label: 'entity.distribution_route', audit: true },
    { code: 'distribution.commission_run', label: 'entity.distribution_commission_run', audit: true },
  ],
  events: {
    publishes: ['distribution.pos_session.closed', 'distribution.route_visit.recorded', 'distribution.commission.approved'],
    subscribes: [
      { event: 'core.company.created', handler: DistributionCompanyCreated, mode: 'sync' },
      { event: 'core.module.enabled', handler: DistributionModuleEnabled, mode: 'sync' },
    ],
  },
  permissions: [
    'distribution.pos.sell', 'distribution.pos.manage', 'distribution.route.read', 'distribution.route.manage', 'distribution.visit.write',
    'distribution.commission.read', 'distribution.commission.calculate', 'distribution.commission.approve', 'distribution.setup.manage',
  ],
  menus: [{
    id: 'distribution', label: 'menu.distribution', icon: 'distribution', children: [
      { id: 'dist.pos', label: 'menu.pos', route: '/distribution/pos', permission: 'distribution.pos.sell' },
      { id: 'dist.sessions', label: 'menu.cashSessions', route: '/distribution/sessions', permission: 'distribution.pos.manage' },
      { id: 'dist.routes', label: 'menu.salesRoutes', route: '/distribution/routes', permission: 'distribution.route.read' },
      { id: 'dist.commissions', label: 'menu.commissions', route: '/distribution/commissions', permission: 'distribution.commission.read' },
      { id: 'dist.setup', label: 'menu.distributionSetup', route: '/distribution/setup', permission: 'distribution.setup.manage' },
    ],
  }],
});
