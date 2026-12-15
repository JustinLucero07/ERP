import { fileURLToPath } from 'node:url';
import { Module } from '@nestjs/common';
import { CoreModule } from '@erp/core';
import { defineModule } from '@erp/module-sdk';
import { PayrollController } from './api/payroll.controller.js';
import { ConceptsService } from './application/concepts.service.js';
import { EmployeesService } from './application/employees.service.js';
import { PayrollCompanyCreated, PayrollModuleEnabled } from './application/handlers.js';
import { LeavesService, SettlementsService } from './application/leaves.service.js';
import { RunsService } from './application/runs.service.js';
import { PayrollDataPortToken, PayrollRulesPort } from './contracts/index.js';
import { PayrollDataService } from './application/payroll-data.service.js';
import { GenericPayrollRules } from './domain/generic-rules-provider.js';
import { NoveltiesImporter, PAYROLL_DATASETS, PayrollWidget } from './insights.js';
import { PayrollCashflow } from './cashflow.js';

const providers = [PayrollCashflow, NoveltiesImporter, PayrollWidget, PayrollDataService, EmployeesService, ConceptsService, RunsService, LeavesService, SettlementsService, GenericPayrollRules, PayrollCompanyCreated, PayrollModuleEnabled];

@Module({ imports: [CoreModule], controllers: [PayrollController], providers, exports: providers })
export class PayrollModule {}

export const payrollManifest = defineModule({
  code: 'payroll',
  kind: 'module',
  version: '0.1.0',
  label: 'Nómina y talento humano',
  dependsOn: ['core'],
  migrationsDir: fileURLToPath(new URL('../migrations', import.meta.url)),
  nestModule: PayrollModule,
  datasets: PAYROLL_DATASETS,
  importers: [{
    code: 'payroll.novelties', label: 'Novedades del rol de pagos', description: 'Horas extra, comisiones, anticipos y demás variables por empleado, desde Excel.',
    permission: 'payroll.run.write', handler: NoveltiesImporter, unit: 'all', order: 60, contextual: true,
    columns: [{ key: 'employee', header: 'Código o cédula del empleado', type: 'text', required: true }, { key: 'input', header: 'Variable (p. ej. HORAS_50)', type: 'text', required: true },
      { key: 'value', header: 'Valor', type: 'number', required: true }],
    params: [{ key: 'run', label: 'el rol de pagos', type: 'text', required: true }],
  }],
  widgets: [{ code: 'payroll.cost', label: 'Nómina', permission: 'payroll.run.read', size: 'sm', order: 40, provider: PayrollWidget }],
  provides: [{ port: PayrollRulesPort, implementation: GenericPayrollRules }, { port: PayrollDataPortToken, implementation: PayrollDataService }],
  entities: [
    { code: 'payroll.employee', label: 'entity.payroll_employee', customFields: true, audit: true },
    { code: 'payroll.run', label: 'entity.payroll_run', numbering: true, audit: true },
    { code: 'payroll.payslip', label: 'entity.payroll_payslip' },
  ],
  events: {
    publishes: ['payroll.payroll_run.approved', 'payroll.payroll_run.voided', 'payroll.payment.posted', 'payroll.employee.terminated'],
    subscribes: [
      { event: 'core.company.created', handler: PayrollCompanyCreated, mode: 'sync' },
      { event: 'core.module.enabled', handler: PayrollModuleEnabled, mode: 'sync' },
    ],
  },
  cashflows: [{ code: 'payroll.net', label: 'Nómina', permission: 'payroll.run.read', source: PayrollCashflow }],
  permissions: [
    'payroll.employee.read', 'payroll.employee.write', 'payroll.concept.manage', 'payroll.run.read', 'payroll.run.write', 'payroll.run.approve',
    'payroll.leave.read', 'payroll.leave.write', 'payroll.leave.approve', 'payroll.leave.manage',
  ],
  partyRoles: ['employee'],
  menus: [{
    id: 'payroll', label: 'menu.payroll', icon: 'payroll', children: [
      { id: 'payroll.runs', label: 'menu.payrollRuns', route: '/payroll/runs', permission: 'payroll.run.read' },
      { id: 'payroll.employees', label: 'menu.employees', route: '/payroll/employees', permission: 'payroll.employee.read' },
      { id: 'payroll.leaves', label: 'menu.leaves', route: '/payroll/leaves', permission: 'payroll.leave.read' },
      { id: 'payroll.settlements', label: 'menu.settlements', route: '/payroll/settlements', permission: 'payroll.run.read' },
      { id: 'payroll.concepts', label: 'menu.payrollConcepts', route: '/payroll/concepts', permission: 'payroll.run.read' },
    ],
  }],
});
