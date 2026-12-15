import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { ChecklistCheck } from '@erp/module-sdk';
import { DbService } from '@erp/core';
import { EcContext } from './application/ec-context.service.js';
import { certificate } from './infrastructure/schema.js';

/** Set-up step: the company's electronic signature (.p12) is loaded and not expired. */
@Injectable()
export class EcSignatureStep implements ChecklistCheck {
  constructor(private readonly db: DbService) {}
  async done() {
    const [c] = await this.db.q.select({ validTo: certificate.validTo }).from(certificate).where(eq(certificate.companyId, this.db.companyId));
    return Boolean(c && new Date(c.validTo) > new Date());
  }
}

/** Set-up step: the SRI environment is production (the test environment does not give documents legal value). */
@Injectable()
export class EcProductionStep implements ChecklistCheck {
  constructor(private readonly ec: EcContext) {}
  async done() { return (await this.ec.settings()).environment === 'production'; }
}
