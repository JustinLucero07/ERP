import { Injectable } from '@nestjs/common';
import type { ChartOfAccountsTemplate, ChartOfAccountsTemplateProvider, TemplateAccount } from '@erp/accounting/contracts';

type Row = [code: string, name: string, extra?: Partial<TemplateAccount>];
const typeOf = (code: string): TemplateAccount['type'] =>
  code.startsWith('1') ? 'asset' : code.startsWith('2') ? 'liability' : code.startsWith('3') ? 'equity' : code.startsWith('4') ? 'income' : 'expense';

/**
 * Base chart of accounts following the structure of the Superintendencia de Compañías catalog (NIIF), summarized.
 * It is a starting point: each company adds, renames or deactivates accounts in Contabilidad → Plan de cuentas.
 * Groups (accounts with children) are not postable.
 */
const ROWS: Row[] = [
  ['1', 'ACTIVO'],
  ['1.01', 'ACTIVO CORRIENTE'],
  ['1.01.01', 'EFECTIVO Y EQUIVALENTES AL EFECTIVO'],
  ['1.01.01.01', 'Caja general', { isCash: true }],
  ['1.01.01.02', 'Caja chica', { isCash: true }],
  ['1.01.01.03', 'Bancos', { isCash: true }],
  ['1.01.02', 'ACTIVOS FINANCIEROS'],
  ['1.01.02.05', 'Cuentas por cobrar clientes no relacionados'],
  ['1.01.02.06', 'Cuentas por cobrar clientes relacionados'],
  ['1.01.02.07', 'Otras cuentas por cobrar'],
  ['1.01.02.08', 'Anticipos y préstamos a empleados'],
  ['1.01.02.09', '(-) Provisión cuentas incobrables'],
  ['1.01.03', 'INVENTARIOS'],
  ['1.01.03.01', 'Inventario de materia prima'],
  ['1.01.03.02', 'Inventario de productos en proceso'],
  ['1.01.03.03', 'Inventario de suministros y materiales'],
  ['1.01.03.06', 'Inventario de productos terminados y mercadería'],
  ['1.01.03.07', 'Mercaderías en tránsito'],
  ['1.01.04', 'SERVICIOS Y OTROS PAGOS ANTICIPADOS'],
  ['1.01.04.03', 'Anticipos a proveedores'],
  ['1.01.05', 'ACTIVOS POR IMPUESTOS CORRIENTES'],
  ['1.01.05.01', 'Crédito tributario a favor de la empresa (IVA)'],
  ['1.01.05.02', 'Crédito tributario a favor de la empresa (renta): retenciones recibidas'],
  ['1.02', 'ACTIVO NO CORRIENTE'],
  ['1.02.01', 'PROPIEDADES, PLANTA Y EQUIPO'],
  ['1.02.01.01', 'Terrenos', { cashFlow: 'investing' }],
  ['1.02.01.02', 'Edificios', { cashFlow: 'investing' }],
  ['1.02.01.05', 'Muebles y enseres', { cashFlow: 'investing' }],
  ['1.02.01.06', 'Maquinaria y equipo', { cashFlow: 'investing' }],
  ['1.02.01.08', 'Equipo de computación', { cashFlow: 'investing' }],
  ['1.02.01.09', 'Vehículos', { cashFlow: 'investing' }],
  ['1.02.01.12', '(-) Depreciación acumulada', { cashFlow: 'investing' }],
  ['2', 'PASIVO'],
  ['2.01', 'PASIVO CORRIENTE'],
  ['2.01.03', 'CUENTAS Y DOCUMENTOS POR PAGAR'],
  ['2.01.03.01', 'Proveedores locales'],
  ['2.01.03.02', 'Proveedores del exterior'],
  ['2.01.03.03', 'Recepciones de mercadería por facturar'],
  ['2.01.04', 'OBLIGACIONES CON INSTITUCIONES FINANCIERAS'],
  ['2.01.04.01', 'Préstamos bancarios corto plazo', { cashFlow: 'financing' }],
  ['2.01.07', 'OTRAS OBLIGACIONES CORRIENTES'],
  ['2.01.07.01', 'IVA cobrado en ventas por pagar'],
  ['2.01.07.02', 'Retenciones en la fuente de renta por pagar'],
  ['2.01.07.03', 'Retenciones de IVA por pagar'],
  ['2.01.07.04', 'Impuesto a la renta por pagar del ejercicio'],
  ['2.01.07.05', 'Obligaciones con el IESS'],
  ['2.01.07.06', 'Beneficios de ley a empleados'],
  ['2.01.07.07', 'Participación trabajadores por pagar del ejercicio'],
  ['2.01.07.08', 'Sueldos por pagar'],
  ['2.01.07.09', 'Décimo tercer sueldo por pagar'],
  ['2.01.07.10', 'Décimo cuarto sueldo por pagar'],
  ['2.01.07.11', 'Vacaciones por pagar'],
  ['2.01.07.12', 'Retenciones de impuesto a la renta de empleados por pagar'],
  ['2.01.07.13', 'Comisiones por pagar a vendedores'],
  ['2.01.10', 'ANTICIPOS DE CLIENTES'],
  ['2.01.10.01', 'Anticipos de clientes'],
  ['2.02', 'PASIVO NO CORRIENTE'],
  ['2.02.03', 'OBLIGACIONES CON INSTITUCIONES FINANCIERAS L/P'],
  ['2.02.03.01', 'Préstamos bancarios largo plazo', { cashFlow: 'financing' }],
  ['2.02.07', 'PROVISIONES POR BENEFICIOS A EMPLEADOS'],
  ['2.02.07.01', 'Jubilación patronal'],
  ['2.02.07.02', 'Desahucio'],
  ['3', 'PATRIMONIO NETO'],
  ['3.01', 'CAPITAL'],
  ['3.01.01', 'Capital suscrito o asignado', { cashFlow: 'financing' }],
  ['3.04', 'RESERVAS'],
  ['3.04.01', 'Reserva legal', { cashFlow: 'financing' }],
  ['3.06', 'RESULTADOS ACUMULADOS'],
  ['3.06.01', 'Ganancias acumuladas', { cashFlow: 'financing' }],
  ['3.06.02', '(-) Pérdidas acumuladas', { cashFlow: 'financing' }],
  ['3.06.03', 'Saldos iniciales por distribuir', { cashFlow: 'financing' }],
  ['3.07', 'RESULTADOS DEL EJERCICIO'],
  ['3.07.01', 'Ganancia (pérdida) neta del período'],
  ['4', 'INGRESOS'],
  ['4.1', 'INGRESOS DE ACTIVIDADES ORDINARIAS'],
  ['4.1.01', 'Venta de bienes', { requiresCostCenter: false }],
  ['4.1.02', 'Prestación de servicios'],
  ['4.1.09', '(-) Descuentos en ventas'],
  ['4.1.10', '(-) Devoluciones en ventas'],
  ['4.3', 'OTROS INGRESOS'],
  ['4.3.01', 'Intereses financieros'],
  ['4.3.02', 'Otras rentas'],
  ['5', 'COSTOS Y GASTOS'],
  ['5.1', 'COSTO DE VENTAS Y PRODUCCIÓN'],
  ['5.1.01', 'Costo de ventas'],
  ['5.1.02', 'Diferencias de precio en compras'],
  ['5.1.03', 'Ajustes y diferencias de inventario'],
  ['5.1.04', '(-) Mano de obra aplicada a la producción'],
  ['5.1.05', '(-) Costos indirectos aplicados a la producción'],
  ['5.1.06', 'Costo de insumos de servicios prestados'],
  ['5.2', 'GASTOS'],
  ['5.2.01', 'GASTOS DE VENTA'],
  ['5.2.01.01', 'Sueldos y salarios (ventas)'],
  ['5.2.01.05', 'Comisiones en ventas'],
  ['5.2.01.10', 'Publicidad y propaganda'],
  ['5.2.01.15', 'Transporte y fletes'],
  ['5.2.02', 'GASTOS ADMINISTRATIVOS'],
  ['5.2.02.01', 'Sueldos y salarios (administración)'],
  ['5.2.02.02', 'Aportes patronales al IESS (incluye IECE y SECAP)'],
  ['5.2.02.03', 'Beneficios sociales (décimos, vacaciones, fondos de reserva)'],
  ['5.2.02.04', 'Indemnizaciones y desahucios'],
  ['5.2.02.08', 'Honorarios profesionales'],
  ['5.2.02.12', 'Mantenimiento y reparaciones'],
  ['5.2.02.15', 'Servicios básicos'],
  ['5.2.02.20', 'Otros gastos de compras sin inventario'],
  ['5.2.02.25', 'Depreciación'],
  ['5.2.03', 'GASTOS FINANCIEROS'],
  ['5.2.03.01', 'Intereses bancarios'],
  ['5.2.03.02', 'Comisiones y gastos bancarios'],
  ['5.2.03.03', 'Diferencias de redondeo y cambio'],
];

function build(rows: Row[]): TemplateAccount[] {
  const codes = rows.map((r) => r[0]);
  return rows.map(([code, name, extra]) => {
    const parent = codes.filter((c) => code.startsWith(`${c}.`)).sort((a, b) => b.length - a.length)[0];
    const postable = !codes.some((c) => c.startsWith(`${code}.`));
    return { code, name, parent, type: typeOf(code), postable, ...extra };
  });
}

const TEMPLATE: ChartOfAccountsTemplate = {
  name: 'Ecuador · Superintendencia de Compañías (NIIF, resumido)',
  accounts: build(ROWS),
  defaults: {
    receivable: '1.01.02.05', payable: '2.01.03.01', revenue: '4.1.01', sales_returns: '4.1.10', cost_of_sales: '5.1.01', inventory: '1.01.03.06',
    goods_received: '2.01.03.03', price_variance: '5.1.02', purchase_expense: '5.2.02.20', inventory_adjustment: '5.1.03', tax_sales: '2.01.07.01',
    tax_purchases: '1.01.05.01', withholding_payable: '2.01.07.02', cash: '1.01.01.03', bank_charges: '5.2.03.02', bank_income: '4.3.01', other_income: '4.3.02',
    retained_earnings: '3.06.01', opening_balance: '3.06.03', year_result: '3.07.01', rounding: '5.2.03.03',
    payroll_expense: '5.2.02.01', payroll_employer_expense: '5.2.02.02', payroll_benefits_expense: '5.2.02.03', payroll_severance_expense: '5.2.02.04',
    payroll_payable: '2.01.07.08', iess_payable: '2.01.07.05', payroll_tax_payable: '2.01.07.12', provision_13: '2.01.07.09', provision_14: '2.01.07.10',
    provision_vacations: '2.01.07.11', employee_advances: '1.01.02.08',
    production_wip: '1.01.03.02', production_labor_absorbed: '5.1.04', production_overhead_absorbed: '5.1.05', service_supplies_expense: '5.1.06',
    sales_commission_expense: '5.2.01.05', commissions_payable: '2.01.07.13',
  },
  paymentMethods: { cash: '1.01.01.01', withholding: '1.01.05.02' },
  taxKinds: { 'withholding_payable:withholding_vat': '2.01.07.03', 'withholding_payable:withholding_income': '2.01.07.02' },
};

@Injectable()
export class EcChartOfAccounts implements ChartOfAccountsTemplateProvider {
  template(): ChartOfAccountsTemplate { return TEMPLATE; }
}
