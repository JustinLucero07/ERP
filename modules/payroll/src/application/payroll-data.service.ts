import { Injectable } from '@nestjs/common';
import { and, asc, eq, gte, inArray, lte } from 'drizzle-orm';
import { coreTables, DbService, PartiesService } from '@erp/core';
import { dec } from '@erp/kernel';
import type { EmployeeYearSummary, PayrollData } from '../contracts/index.js';
import { employee, run, runEmployee, runLine } from '../infrastructure/schema.js';

/** Annual figures per employee for the localization's tax returns (RDEP, certificates of income). */
@Injectable()
export class PayrollDataService implements PayrollData {
  constructor(private readonly db: DbService, private readonly parties: PartiesService) {}

  async yearSummary(year: number): Promise<EmployeeYearSummary[]> {
    const runs = await this.db.q.select({ id: run.id }).from(run)
      .where(and(eq(run.companyId, this.db.companyId), eq(run.status, 'posted'), gte(run.payDate, `${year}-01-01`), lte(run.payDate, `${year}-12-31`)));
    if (!runs.length) return [];
    const runIds = runs.map((r) => r.id);
    const lines = await this.db.q.select({ employeeId: runLine.employeeId, code: runLine.code, amount: runLine.amount }).from(runLine).where(inArray(runLine.runId, runIds));
    const slips = await this.db.q.select({ employeeId: runEmployee.employeeId, variables: runEmployee.variables, periodEnd: run.periodEnd, kind: run.kind })
      .from(runEmployee).innerJoin(run, eq(run.id, runEmployee.runId)).where(inArray(runEmployee.runId, runIds)).orderBy(asc(run.periodEnd));
    const employeeIds = [...new Set(slips.map((s) => s.employeeId))];
    const emps = await this.db.q.select({ e: employee, branchCode: coreTables.branch.code }).from(employee)
      .innerJoin(coreTables.branch, eq(coreTables.branch.id, employee.branchId)).where(inArray(employee.id, employeeIds));
    const out: EmployeeYearSummary[] = [];
    for (const { e, branchCode } of emps) {
      const party = await this.parties.get(e.partyId);
      const totals: Record<string, string> = {};
      for (const l of lines.filter((x) => x.employeeId === e.id)) totals[l.code] = dec(totals[l.code] ?? 0).plus(l.amount).toFixed(2);
      const own = slips.filter((s) => s.employeeId === e.id);
      out.push({
        employeeId: e.id, party: { id: party.id, idType: party.idType, idNumber: party.idNumber, legalName: party.legalName, email: party.email },
        branchCode, hireDate: e.hireDate, terminationDate: e.terminationDate, custom: e.custom, totals,
        lastVariables: Object.assign({}, ...own.map((s) => s.variables)), months: new Set(own.filter((s) => s.kind === 'regular').map((s) => s.periodEnd.slice(0, 7))).size,
      });
    }
    return out.sort((a, b) => a.party.legalName.localeCompare(b.party.legalName));
  }
}
