import { Injectable } from '@nestjs/common';
import type { ScheduledTask } from '@erp/module-sdk';
import { DbService } from '@erp/core';
import { ReportingService } from './reporting.service.js';

/** Worker task: e-mails the scheduled reports that are due. */
@Injectable()
export class SendDueReports implements ScheduledTask {
  constructor(private readonly db: DbService, private readonly svc: ReportingService) {}
  async run() { await this.db.runIsolated({ tenantId: null, userId: null, companyId: null, isTenantAdmin: false, requestId: 'reporting:due', system: true }, () => this.svc.sendDue()); }
}
