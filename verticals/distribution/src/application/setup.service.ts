import { Injectable } from '@nestjs/common';
import { AccountingPortToken } from '@erp/accounting/contracts';
import { PortRegistryService, RolesService } from '@erp/core';

export const ACCOUNTING_ROLES = [
  { role: { code: 'sales_commission_expense', name: 'Gasto de comisiones en ventas', description: 'Comisiones liquidadas a vendedores.' }, fallback: 'purchase_expense' },
  { role: { code: 'commissions_payable', name: 'Comisiones por pagar', description: 'Comisiones aprobadas pendientes de pago (por nómina o cuentas por pagar).' }, fallback: 'payroll_payable' },
];
export const ACCOUNTING_RULES = [{
  code: 'DIST_COMMISSIONS', eventType: 'distribution.commission.approved', name: 'Comisiones de vendedores', sortOrder: 90,
  description: 'Al aprobar una liquidación de comisiones: gasto contra comisiones por pagar.',
  definition: {
    description: 'Comisiones {number}',
    lines: [{ side: 'debit', account: 'sales_commission_expense', amount: 'total' }, { side: 'credit', account: 'commissions_payable', amount: 'total' }],
  },
}];

@Injectable()
export class DistributionSetup {
  constructor(private readonly roles: RolesService, private readonly ports: PortRegistryService) {}

  async seed() {
    const existing = (await this.roles.list()).map((r) => r.code);
    for (const [code, name, description, permissions] of [
      ['pos_cashier', 'Cajero de punto de venta', 'Abre y cierra su turno y vende en el punto de venta',
        ['core.party.read', 'core.party.write', 'core.tax.read', 'inventory.product.read', 'distribution.pos.sell', 'sales.invoice.read', 'sales.invoice.write', 'sales.invoice.post', 'sales.collection.write']],
      ['route_seller', 'Vendedor de ruta', 'Plan del día, visitas, autoventa y cobros desde la app',
        ['core.party.read', 'inventory.product.read', 'distribution.route.read', 'distribution.visit.write', 'sales.invoice.read', 'sales.invoice.write', 'sales.invoice.post', 'sales.collection.write']],
      ['sales_supervisor', 'Supervisor de ventas', 'Terminales, rutas, vendedores, comisiones y reportes',
        ['core.party.read', 'core.party.write', 'inventory.product.read', 'distribution.*', 'sales.invoice.read', 'sales.receivable.read']],
    ] as const) {
      if (!existing.includes(code)) await this.roles.create({ code, name, description, permissions: [...permissions] }).catch(() => undefined);
    }
    await this.installAccounting();
  }

  async installAccounting() {
    let accounting;
    try { accounting = await this.ports.resolve(AccountingPortToken); } catch { return; }
    for (const r of ACCOUNTING_ROLES) await accounting.ensureRole(r.role, r.fallback);
    for (const rule of ACCOUNTING_RULES) await accounting.ensureRule(rule);
  }
}
