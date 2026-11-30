import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { WidgetData, WidgetProvider } from '@erp/module-sdk';
import { DbService } from '@erp/core';

@Injectable()
export class CashBalancesWidget implements WidgetProvider {
  constructor(private readonly db: DbService) {}
  async load(): Promise<WidgetData> {
    const r = (await this.db.q.execute(sql`select a.name, a.kind, coalesce((select sum(m.amount) from banking.bank_movement m where m.bank_account_id = a.id and m.voided_at is null), 0) as balance
      from banking.bank_account a where a.is_active order by a.kind, a.name`)).rows as Array<{ name: string; kind: string; balance: string }>;
    const fmt = (v: number) => new Intl.NumberFormat('es-EC', { style: 'currency', currency: 'USD' }).format(v);
    const total = r.reduce((a, x) => a + Number(x.balance), 0);
    return { kind: 'list', empty: 'Sin cuentas bancarias ni cajas', link: '/banking/accounts',
      items: [...r.map((x) => ({ label: `${x.kind === 'cash' ? 'Caja' : 'Banco'} · ${x.name}`, value: fmt(Number(x.balance)), tone: Number(x.balance) < 0 ? 'danger' as const : 'neutral' as const })),
        ...(r.length > 1 ? [{ label: 'Total disponible', value: fmt(total), tone: 'ok' as const }] : [])] };
  }
}
