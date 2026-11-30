import { fileURLToPath } from 'node:url';
import { Module } from '@nestjs/common';
import { CoreModule } from '@erp/core';
import { defineModule } from '@erp/module-sdk';
import { OpticsController } from './api/optics.controller.js';
import { ClinicService } from './application/clinic.service.js';
import { OpticsCompanyCreated, OpticsModuleEnabled } from './application/handlers.js';
import { RecordsService } from './application/records.service.js';
import { OpticsSetup } from './application/setup.service.js';
import { AgendaTodayWidget, ClinicSample, OPTICS_DATASETS, OpticsSample } from './insights.js';

const providers = [AgendaTodayWidget, OpticsSample, ClinicSample, ClinicService, RecordsService, OpticsSetup, OpticsCompanyCreated, OpticsModuleEnabled];

@Module({ imports: [CoreModule], controllers: [OpticsController], providers, exports: providers })
export class OpticsModule {}

/** Optics, health and clinics vertical: one package, configured per business (record templates, appointment types, specialties). */
export const opticsManifest = defineModule({
  code: 'optics',
  kind: 'vertical',
  version: '0.1.0',
  label: 'Óptica, salud y clínicas',
  dependsOn: ['core', 'inventory', 'sales'],
  migrationsDir: fileURLToPath(new URL('../migrations', import.meta.url)),
  nestModule: OpticsModule,
  datasets: OPTICS_DATASETS,
  widgets: [{ code: 'optics.today', label: 'Citas de hoy', permission: 'optics.appointment.read', size: 'md', order: 52, provider: AgendaTodayWidget }],
  businessProfiles: [
    { code: 'optics', label: 'Óptica', description: 'Agenda, historia clínica optométrica, recetas, órdenes de laboratorio y venta de lentes con inventario.',
      icon: 'eye', modules: ['inventory', 'purchasing', 'sales', 'optics', 'reporting'], sample: OpticsSample, order: 60 },
    { code: 'clinic', label: 'Consultorio / clínica', description: 'Agenda por profesional, historia clínica configurable, recetas y órdenes de exámenes.',
      icon: 'eye', modules: ['inventory', 'sales', 'accounting', 'banking', 'optics', 'reporting'], sample: ClinicSample, order: 61 },
  ],
  entities: [
    { code: 'optics.patient', label: 'entity.optics_patient', numbering: true, audit: true },
    { code: 'optics.appointment', label: 'entity.optics_appointment', audit: true },
    { code: 'optics.encounter', label: 'entity.optics_encounter', audit: true },
    { code: 'optics.prescription', label: 'entity.optics_prescription', numbering: true, audit: true },
    { code: 'optics.lab_order', label: 'entity.optics_lab_order', numbering: true, audit: true },
  ],
  events: {
    publishes: ['optics.appointment.attended', 'optics.encounter.signed', 'optics.lab_order.status_changed'],
    subscribes: [
      { event: 'core.company.created', handler: OpticsCompanyCreated, mode: 'sync' },
      { event: 'core.module.enabled', handler: OpticsModuleEnabled, mode: 'sync' },
    ],
  },
  permissions: [
    'optics.patient.read', 'optics.patient.write', 'optics.appointment.read', 'optics.appointment.write', 'optics.clinical.read', 'optics.clinical.write',
    'optics.lab.read', 'optics.lab.write', 'optics.billing.create', 'optics.setup.manage', 'optics.report.read',
  ],
  menus: [{
    id: 'optics', label: 'menu.optics', icon: 'optics', children: [
      { id: 'optics.agenda', label: 'menu.clinicAgenda', route: '/optics/agenda', permission: 'optics.appointment.read' },
      { id: 'optics.patients', label: 'menu.patients', route: '/optics/patients', permission: 'optics.patient.read' },
      { id: 'optics.lab', label: 'menu.labOrders', route: '/optics/lab-orders', permission: 'optics.lab.read' },
      { id: 'optics.setup', label: 'menu.clinicSetup', route: '/optics/setup', permission: 'optics.setup.manage' },
      { id: 'optics.reports', label: 'menu.clinicReports', route: '/optics/reports', permission: 'optics.report.read' },
    ],
  }],
});
