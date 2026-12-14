import { ReportingPortToken } from './contracts/index.js';
import { fileURLToPath } from 'node:url';
import { Module } from '@nestjs/common';
import { CoreModule } from '@erp/core';
import { defineModule } from '@erp/module-sdk';
import { ReportingController } from './api/reporting.controller.js';
import { ReportingService } from './application/reporting.service.js';
import { SendDueReports } from './application/send-due.task.js';

const providers = [ReportingService, SendDueReports];

@Module({ imports: [CoreModule], controllers: [ReportingController], providers, exports: providers })
export class ReportingModule {}

/** Report builder over the datasets every module declares, saved reports and e-mail schedules. */
export const reportingManifest = defineModule({
  code: 'reporting',
  kind: 'module',
  version: '0.1.0',
  label: 'Reportes',
  dependsOn: ['core'],
  migrationsDir: fileURLToPath(new URL('../migrations', import.meta.url)),
  nestModule: ReportingModule,
  provides: [{ port: ReportingPortToken, implementation: ReportingService }],
  entities: [{ code: 'reporting.report', label: 'entity.reporting_report', audit: true }, { code: 'reporting.schedule', label: 'entity.reporting_schedule', audit: true }],
  permissions: ['reporting.report.read', 'reporting.report.write', 'reporting.report.share', 'reporting.report.manage', 'reporting.schedule.write', 'reporting.schedule.manage'],
  scheduled: [{ code: 'reporting.send_due', everySeconds: 60, handler: SendDueReports }],
  menus: [{
    id: 'reporting', label: 'menu.reporting', icon: 'reporting', children: [
      { id: 'reporting.reports', label: 'menu.reports', route: '/reporting', permission: 'reporting.report.read' },
      { id: 'reporting.builder', label: 'menu.reportBuilder', route: '/reporting/builder', permission: 'reporting.report.read' },
      { id: 'reporting.schedules', label: 'menu.reportSchedules', route: '/reporting/schedules', permission: 'reporting.schedule.write' },
    ],
  }],
});
