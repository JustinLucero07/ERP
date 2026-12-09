import type { ChartOfAccountsTemplate, TemplateAccount } from '../contracts/index.js';

/** Minimal chart used when the company's localization does not provide one. */
const rows: Array<[string, string, TemplateAccount['type'], Partial<TemplateAccount>?]> = [
  ['1', 'Assets / Activos', 'asset'], ['1.1', 'Cash and banks / Caja y bancos', 'asset'], ['1.1.01', 'Cash / Caja', 'asset', { isCash: true }],
  ['1.1.02', 'Banks / Bancos', 'asset', { isCash: true }], ['1.2', 'Receivables / Cuentas por cobrar', 'asset'], ['1.2.01', 'Customers / Clientes', 'asset'],
  ['1.2.02', 'Tax credits / Impuestos por recuperar', 'asset'], ['1.3', 'Inventory / Inventarios', 'asset'], ['1.3.01', 'Merchandise / Mercadería', 'asset'],
  ['1.4', 'Fixed assets / Activos fijos', 'asset'], ['1.4.01', 'Equipment / Equipos', 'asset', { cashFlow: 'investing' }],
  ['2', 'Liabilities / Pasivos', 'liability'], ['2.1', 'Payables / Cuentas por pagar', 'liability'], ['2.1.01', 'Suppliers / Proveedores', 'liability'],
  ['2.1.02', 'Goods received not invoiced / Recepciones por facturar', 'liability'], ['2.1.03', 'Taxes payable / Impuestos por pagar', 'liability'],
  ['2.1.04', 'Withholdings payable / Retenciones por pagar', 'liability'], ['2.1.05', 'Payroll payable / Sueldos y beneficios por pagar', 'liability'],
  ['2.1.06', 'Social security payable / Seguridad social por pagar', 'liability'], ['1.2.03', 'Employee advances / Anticipos a empleados', 'asset'], ['2.2', 'Loans / Préstamos', 'liability'], ['2.2.01', 'Bank loans / Préstamos bancarios', 'liability', { cashFlow: 'financing' }],
  ['3', 'Equity / Patrimonio', 'equity'], ['3.1', 'Capital', 'equity', { cashFlow: 'financing' }], ['3.2', 'Retained earnings / Resultados acumulados', 'equity'],
  ['3.3', 'Current year result / Resultado del ejercicio', 'equity'], ['3.4', 'Opening balances / Saldos iniciales', 'equity'],
  ['4', 'Income / Ingresos', 'income'], ['4.1', 'Sales / Ventas', 'income'], ['4.2', 'Sales returns / Devoluciones en ventas', 'income'], ['4.3', 'Financial income / Ingresos financieros', 'income'],
  ['5', 'Expenses / Costos y gastos', 'expense'], ['5.1', 'Cost of sales / Costo de ventas', 'expense'], ['5.2', 'Purchase price variance / Diferencias de precio', 'expense'],
  ['5.3', 'Inventory adjustments / Ajustes de inventario', 'expense'], ['5.4', 'Operating expenses / Gastos operativos', 'expense'],
  ['5.5', 'Bank charges / Gastos bancarios', 'expense'], ['5.7', 'Payroll / Sueldos y beneficios', 'expense'], ['5.6', 'Rounding / Redondeo', 'expense'],
];
const codes = rows.map((r) => r[0]);

export const GENERIC_CHART: ChartOfAccountsTemplate = {
  name: 'Genérico',
  accounts: rows.map(([code, name, type, extra]) => ({
    code, name, type, parent: codes.filter((c) => code.startsWith(`${c}.`)).sort((a, b) => b.length - a.length)[0],
    postable: !codes.some((c) => c.startsWith(`${code}.`)), ...extra,
  })),
  defaults: {
    receivable: '1.2.01', payable: '2.1.01', revenue: '4.1', sales_returns: '4.2', cost_of_sales: '5.1', inventory: '1.3.01', goods_received: '2.1.02',
    price_variance: '5.2', purchase_expense: '5.4', inventory_adjustment: '5.3', tax_sales: '2.1.03', tax_purchases: '1.2.02', withholding_payable: '2.1.04',
    cash: '1.1.02', bank_charges: '5.5', bank_income: '4.3', other_income: '4.3', retained_earnings: '3.2', opening_balance: '3.4', year_result: '3.3', rounding: '5.6',
    payroll_expense: '5.7', payroll_employer_expense: '5.7', payroll_benefits_expense: '5.7', payroll_severance_expense: '5.7', payroll_payable: '2.1.05', iess_payable: '2.1.06',
    payroll_tax_payable: '2.1.04', provision_13: '2.1.05', provision_14: '2.1.05', provision_vacations: '2.1.05', employee_advances: '1.2.03',
  },
  paymentMethods: { cash: '1.1.01' },
};
