import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { ChecklistCheck } from '@erp/module-sdk';
import { DbService } from '@erp/core';

/** Set-up step: a bank account, to register collections and payments. */
@Injectable()
export class BankAccountStep implements ChecklistCheck {
  constructor(private readonly db: DbService) {}
  async done() { return (await this.db.q.execute(sql`select 1 from banking.bank_account where kind = 'bank' limit 1`)).rows.length > 0; }
}
