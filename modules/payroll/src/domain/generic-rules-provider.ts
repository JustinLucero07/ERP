import { Injectable } from '@nestjs/common';
import type { PayrollRules } from '../contracts/index.js';
import { GENERIC_CONCEPTS, GENERIC_INPUTS } from './generic-rules.js';

/** Used when the company's localization provides no payroll rules: no legal parameters, salary-only concepts. */
@Injectable()
export class GenericPayrollRules implements PayrollRules {
  async parameters() { return {}; }
  async tables() { return {}; }
  concepts() { return GENERIC_CONCEPTS; }
  inputs() { return GENERIC_INPUTS; }
  async vacationRules() { return { baseDays: 15, extraAfterYears: 1000, extraMax: 0 }; }
}
