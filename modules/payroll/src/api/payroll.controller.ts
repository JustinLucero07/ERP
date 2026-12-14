import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, StreamableFile } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Input, ModuleCode, RequirePermission, ValidBody, ValidQuery } from '@erp/core';
import { isDateOnly } from '@erp/kernel';
import { ConceptsService, EMPLOYEE_VARIABLES } from '../application/concepts.service.js';
import { EmployeesService } from '../application/employees.service.js';
import { LeavesService, SettlementsService } from '../application/leaves.service.js';
import { RunsService } from '../application/runs.service.js';

const date = z.string().refine(isDateOnly, 'Fecha inválida');
const money = z.union([z.number(), z.string()]).transform(String).pipe(z.string().regex(/^\d{1,14}(\.\d{1,6})?$/, 'Número inválido'));
const signed = z.union([z.number(), z.string()]).transform(String).pipe(z.string().regex(/^-?\d{1,14}(\.\d{1,6})?$/, 'Número inválido'));
const runKinds = z.array(z.enum(['regular', 'd13', 'd14', 'settlement'])).min(1);
const code = z.string().trim().regex(/^[A-Z][A-Z0-9_]{0,39}$/, 'Mayúsculas, números y guión bajo (ej. HORAS_EXTRA)');
const PositionBody = z.object({ code: z.string().trim().min(1).max(20), name: z.string().trim().min(2).max(120), department: z.string().max(120).nullable().optional(), isActive: z.boolean().optional() });
const employeeFields = {
  code: z.string().trim().max(20).nullable().optional(), hireDate: date, positionId: z.uuid().nullable().optional(), branchId: z.uuid(), salary: money,
  monthly13th: z.boolean().optional(), monthly14th: z.boolean().optional(), monthlyReserveFund: z.boolean().optional(), paymentMethod: z.enum(['transfer', 'check', 'cash']).optional(),
  bankName: z.string().max(100).nullable().optional(), bankAccountNumber: z.string().max(40).nullable().optional(), bankAccountType: z.enum(['checking', 'savings']).nullable().optional(),
  custom: z.record(z.string(), z.unknown()).optional(),
};
const EmployeeBody = z.object({
  ...employeeFields, partyId: z.uuid().nullable().optional(),
  party: z.object({ idType: z.enum(['national_id', 'passport', 'foreign_id']), idNumber: z.string().trim().min(5).max(20), legalName: z.string().trim().min(3).max(200),
    email: z.email().nullable().optional(), phone: z.string().max(40).nullable().optional() }).nullable().optional(),
  contractKind: z.enum(['indefinite', 'fixed_term', 'seasonal', 'occasional', 'part_time', 'other']).optional(), contractEndDate: date.nullable().optional(),
  weeklyHours: money.nullable().optional(),
});
const EmployeeUpdateBody = z.object(employeeFields);
const ContractBody = z.object({ kind: z.enum(['indefinite', 'fixed_term', 'seasonal', 'occasional', 'part_time', 'other']), startDate: date, endDate: date.nullable().optional(),
  salary: money, weeklyHours: money.nullable().optional(), notes: z.string().max(500).nullable().optional() });
const ConceptBody = z.object({
  code, name: z.string().trim().min(2).max(120), kind: z.enum(['earning', 'deduction', 'employer', 'provision', 'info']), formula: z.string().trim().min(1).max(2000),
  isIessBase: z.boolean().optional(), isTaxable: z.boolean().optional(), runKinds, sortOrder: z.number().int().min(0).max(10000),
  debitRole: z.string().max(60).nullable().optional(), creditRole: z.string().max(60).nullable().optional(), provisionOf: code.nullable().optional(),
  showOnPayslip: z.boolean().optional(), isActive: z.boolean().optional(),
});
const TestBody = z.object({ formula: z.string().min(1).max(2000), sample: z.record(z.string(), signed).default({}) });
const InputBody = z.object({ code, name: z.string().trim().min(2).max(120), unit: z.enum(['hours', 'days', 'amount', 'count']), description: z.string().max(300).nullable().optional() });
const RunBody = z.object({ kind: z.enum(['regular', 'd13', 'd14']), periodStart: date, periodEnd: date, payDate: date, description: z.string().max(200).nullable().optional() });
const NoveltiesBody = z.object({ items: z.array(z.object({ employeeId: z.uuid(), inputCode: code, value: signed })).max(20000) });
const PayBody = z.object({ date, method: z.enum(['transfer', 'check', 'cash']), bankAccountId: z.uuid().nullable().optional(), reference: z.string().max(60).nullable().optional() });
const VoidBody = z.object({ reason: z.string().trim().min(3).max(300) });
const LeaveBody = z.object({ employeeId: z.uuid(), kind: z.enum(['vacation', 'sick', 'maternity', 'paternity', 'calamity', 'personal', 'unpaid']), startDate: date, endDate: date,
  days: money.nullable().optional(), paid: z.boolean().optional(), notes: z.string().max(500).nullable().optional() });
const DecisionBody = z.object({ comment: z.string().max(500).nullable().optional() }).optional();
const SettlementBody = z.object({ employeeId: z.uuid(), terminationDate: date, reason: z.enum(['resignation', 'dismissal', 'notice', 'mutual', 'contract_end', 'death', 'other']),
  payDate: date.nullable().optional(), notes: z.string().max(1000).nullable().optional() });

@ApiTags('payroll')
@ModuleCode('payroll')
@Controller('payroll')
export class PayrollController {
  constructor(private readonly employees: EmployeesService, private readonly concepts: ConceptsService, private readonly runs: RunsService, private readonly leaves: LeavesService,
    private readonly settlements: SettlementsService) {}

  // positions
  @RequirePermission('payroll.employee.read') @Get('positions') positions() { return this.employees.listPositions(); }
  @RequirePermission('payroll.employee.write') @Post('positions') @Input({ body: PositionBody }) createPosition(@ValidBody() b: z.infer<typeof PositionBody>) { return this.employees.savePosition(null, b); }
  @RequirePermission('payroll.employee.write') @Put('positions/:id') @Input({ body: PositionBody })
  updatePosition(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof PositionBody>) { return this.employees.savePosition(id, b); }

  // employees
  @RequirePermission('payroll.employee.read') @Get('employees') @Input({ query: z.object({ status: z.enum(['active', 'terminated']).optional(), search: z.string().max(60).optional(), branchId: z.uuid().optional() }) })
  employeesList(@ValidQuery() q: { status?: 'active' | 'terminated'; search?: string; branchId?: string }) { return this.employees.list(q); }
  @RequirePermission('payroll.employee.read') @Get('employees/:id') employee(@Param('id', ParseUUIDPipe) id: string) { return this.employees.get(id); }
  @RequirePermission('payroll.employee.write') @Post('employees') @Input({ body: EmployeeBody }) createEmployee(@ValidBody() b: z.infer<typeof EmployeeBody>) { return this.employees.create(b); }
  @RequirePermission('payroll.employee.write') @Put('employees/:id') @Input({ body: EmployeeUpdateBody })
  updateEmployee(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof EmployeeUpdateBody>) { return this.employees.update(id, b); }
  @RequirePermission('payroll.employee.write') @Post('employees/:id/contracts') @Input({ body: ContractBody })
  addContract(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof ContractBody>) { return this.employees.addContract(id, b); }
  @RequirePermission('payroll.employee.read') @Get('employees/:id/vacation-balance') vacation(@Param('id', ParseUUIDPipe) id: string, @Query('asOf') asOf?: string) {
    return this.employees.vacationBalance(id, asOf && isDateOnly(asOf) ? asOf : undefined);
  }
  @RequirePermission('payroll.run.read') @Get('employees/:id/history') history(@Param('id', ParseUUIDPipe) id: string) { return this.runs.employeeHistory(id); }

  // concepts and inputs
  @RequirePermission('payroll.run.read') @Get('concepts') conceptsList() { return this.concepts.list(); }
  @RequirePermission('payroll.run.read') @Get('variables') async variables() {
    const rules = await this.concepts.rules().catch(() => null);
    return { employee: EMPLOYEE_VARIABLES, parameters: await rules?.parameters(new Date().toISOString().slice(0, 10)) ?? {}, inputs: await this.concepts.listInputs() };
  }
  @RequirePermission('payroll.concept.manage') @Post('concepts') @Input({ body: ConceptBody }) createConcept(@ValidBody() b: z.infer<typeof ConceptBody>) { return this.concepts.save(null, b); }
  @RequirePermission('payroll.concept.manage') @Put('concepts/:id') @Input({ body: ConceptBody })
  updateConcept(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof ConceptBody>) { return this.concepts.save(id, b); }
  @RequirePermission('payroll.run.read') @Post('concepts/test') @HttpCode(200) @Input({ body: TestBody }) test(@ValidBody() b: z.infer<typeof TestBody>) { return this.concepts.test(b.formula, b.sample); }
  @RequirePermission('payroll.run.read') @Get('inputs') inputs() { return this.concepts.listInputs(); }
  @RequirePermission('payroll.concept.manage') @Post('inputs') @Input({ body: InputBody }) saveInput(@ValidBody() b: z.infer<typeof InputBody>) { return this.concepts.saveInput(b); }

  // runs
  @RequirePermission('payroll.run.read') @Get('runs') @Input({ query: z.object({ kind: z.enum(['regular', 'd13', 'd14', 'settlement']).optional(), year: z.coerce.number().int().optional() }) })
  runsList(@ValidQuery() q: { kind?: 'regular'; year?: number }) { return this.runs.list(q); }
  @RequirePermission('payroll.run.read') @Get('runs/:id') runGet(@Param('id', ParseUUIDPipe) id: string) { return this.runs.get(id); }
  @RequirePermission('payroll.run.write') @Post('runs') @Input({ body: RunBody }) createRun(@ValidBody() b: z.infer<typeof RunBody>) { return this.runs.create(b); }
  @RequirePermission('payroll.run.write') @Put('runs/:id/novelties') @Input({ body: NoveltiesBody })
  novelties(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof NoveltiesBody>) { return this.runs.setNovelties(id, b.items); }
  @RequirePermission('payroll.run.write') @Post('runs/:id/calculate') @HttpCode(200) calculate(@Param('id', ParseUUIDPipe) id: string) { return this.runs.calculate(id); }
  @RequirePermission('payroll.run.approve') @Post('runs/:id/approve') @HttpCode(200) approve(@Param('id', ParseUUIDPipe) id: string) { return this.runs.approve(id); }
  @RequirePermission('payroll.run.approve') @Post('runs/:id/pay') @HttpCode(200) @Input({ body: PayBody }) pay(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof PayBody>) { return this.runs.pay(id, b); }
  @RequirePermission('payroll.run.approve') @Post('runs/:id/void') @HttpCode(200) @Input({ body: VoidBody }) voidRun(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof VoidBody>) { return this.runs.void(id, b.reason); }
  @RequirePermission('payroll.run.approve') @Post('runs/:id/email-payslips') @HttpCode(200) emailPayslips(@Param('id', ParseUUIDPipe) id: string) { return this.runs.emailPayslips(id); }
  @RequirePermission('payroll.run.read') @Get('runs/:id/bank-file') async bankFile(@Param('id', ParseUUIDPipe) id: string) {
    const f = await this.runs.bankFile(id);
    const buf = Buffer.from(f.content, 'utf8');
    return new StreamableFile(buf, { type: 'text/csv; charset=utf-8', disposition: `attachment; filename="${f.filename}"`, length: buf.length });
  }
  @RequirePermission('payroll.run.read') @Get('runs/:id/payslips/:employeeId') async payslip(@Param('id', ParseUUIDPipe) id: string, @Param('employeeId', ParseUUIDPipe) employeeId: string) {
    const pdf = await this.runs.payslipPdf(id, employeeId);
    return new StreamableFile(pdf, { type: 'application/pdf', disposition: 'inline; filename="rol-de-pagos.pdf"', length: pdf.length });
  }

  // leaves
  @RequirePermission('payroll.leave.read') @Get('leaves') @Input({ query: z.object({ employeeId: z.uuid().optional(), status: z.string().optional(), from: date.optional(), to: date.optional() }) })
  leavesList(@ValidQuery() q: { employeeId?: string; status?: string; from?: string; to?: string }) { return this.leaves.list(q); }
  @RequirePermission('payroll.leave.write') @Post('leaves') @Input({ body: LeaveBody }) requestLeave(@ValidBody() b: z.infer<typeof LeaveBody>) { return this.leaves.request(b); }
  @RequirePermission('payroll.leave.approve') @Post('leaves/:id/approve') @HttpCode(200) @Input({ body: DecisionBody })
  approveLeave(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof DecisionBody>) { return this.leaves.decide(id, 'approve', b?.comment); }
  @RequirePermission('payroll.leave.approve') @Post('leaves/:id/reject') @HttpCode(200) @Input({ body: DecisionBody })
  rejectLeave(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof DecisionBody>) { return this.leaves.decide(id, 'reject', b?.comment); }
  @RequirePermission('payroll.leave.write') @Post('leaves/:id/cancel') @HttpCode(200) cancelLeave(@Param('id', ParseUUIDPipe) id: string) { return this.leaves.cancel(id); }

  // settlements
  @RequirePermission('payroll.run.read') @Get('settlements') settlementsList() { return this.settlements.list(); }
  @RequirePermission('payroll.run.approve') @Post('settlements/preview') @HttpCode(200) @Input({ body: SettlementBody }) preview(@ValidBody() b: z.infer<typeof SettlementBody>) { return this.settlements.preview(b); }
  @RequirePermission('payroll.run.approve') @Post('settlements') @Input({ body: SettlementBody }) settle(@ValidBody() b: z.infer<typeof SettlementBody>) { return this.settlements.create(b); }
}
