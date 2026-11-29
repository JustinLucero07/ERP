import { Injectable } from '@nestjs/common';
import type { ChartOfAccountsTemplateProvider } from '../contracts/index.js';
import { GENERIC_CHART } from './generic-chart.js';

/** Used when the company's localization provides no chart template. */
@Injectable()
export class GenericChartOfAccounts implements ChartOfAccountsTemplateProvider {
  template() { return GENERIC_CHART; }
}
