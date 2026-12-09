import type { RuleDefinition } from './posting.js';

/** Account roles used by the default rules. Companies can add their own roles and rules. */
export const SYSTEM_ROLES: Array<{ code: string; name: string; description: string }> = [
  { code: 'receivable', name: 'Clientes (cuentas por cobrar)', description: 'Saldo de facturas de venta, notas de crédito y cobros. Los anticipos quedan como saldo acreedor.' },
  { code: 'payable', name: 'Proveedores (cuentas por pagar)', description: 'Saldo de facturas de compra y pagos. Los anticipos quedan como saldo deudor.' },
  { code: 'revenue', name: 'Ingresos por ventas', description: 'Por línea vendida; se puede separar por categoría o producto.' },
  { code: 'other_income', name: 'Otros ingresos', description: 'Cargos a clientes por notas de débito (intereses de mora, gastos de cobranza).' },
  { code: 'sales_returns', name: 'Devoluciones y descuentos en ventas', description: 'Notas de crédito.' },
  { code: 'cost_of_sales', name: 'Costo de ventas', description: 'Costo de la mercadería despachada o facturada.' },
  { code: 'inventory', name: 'Inventario', description: 'Valor del stock; se puede separar por categoría o bodega.' },
  { code: 'goods_received', name: 'Recepciones por facturar', description: 'Puente entre la recepción de mercadería y la factura del proveedor.' },
  { code: 'price_variance', name: 'Diferencias de precio en compras', description: 'Diferencia entre lo recibido y lo facturado por el proveedor.' },
  { code: 'purchase_expense', name: 'Gastos de compras sin inventario', description: 'Servicios y compras que no pasan por bodega.' },
  { code: 'inventory_adjustment', name: 'Ajustes de inventario', description: 'Sobrantes, faltantes, daños, caducidad y tomas físicas.' },
  { code: 'opening_balance', name: 'Saldos iniciales', description: 'Contrapartida patrimonial de los saldos iniciales (inventario de apertura, asientos de apertura).' },
  { code: 'tax_sales', name: 'Impuestos cobrados en ventas', description: 'IVA y otros impuestos por pagar; por impuesto.' },
  { code: 'tax_purchases', name: 'Impuestos pagados en compras', description: 'Crédito tributario; por impuesto.' },
  { code: 'withholding_payable', name: 'Retenciones por pagar', description: 'Retenciones efectuadas a proveedores; por impuesto o tipo.' },
  { code: 'cash', name: 'Caja y bancos', description: 'Por cuenta bancaria / caja, o por forma de pago (efectivo, retención recibida…).' },
  { code: 'bank_charges', name: 'Gastos bancarios', description: 'Comisiones y cargos del banco.' },
  { code: 'bank_income', name: 'Ingresos financieros', description: 'Intereses ganados.' },
  { code: 'retained_earnings', name: 'Resultados acumulados', description: 'Destino del resultado al cierre del ejercicio.' },
  { code: 'year_result', name: 'Resultado del ejercicio', description: 'Utilidad o pérdida del año al cierre.' },
  { code: 'rounding', name: 'Diferencias de redondeo', description: 'Centavos por conversión de moneda o redondeo.' },
  { code: 'payroll_expense', name: 'Sueldos y salarios', description: 'Sueldo, horas extra, comisiones y bonos del rol de pagos.' },
  { code: 'payroll_employer_expense', name: 'Aportes patronales', description: 'Aporte patronal al seguro social y contribuciones del empleador.' },
  { code: 'payroll_benefits_expense', name: 'Beneficios sociales', description: 'Décimos, vacaciones y fondos de reserva.' },
  { code: 'payroll_severance_expense', name: 'Indemnizaciones y desahucios', description: 'Pagos por terminación de la relación laboral.' },
  { code: 'payroll_payable', name: 'Sueldos por pagar', description: 'Neto a pagar a los empleados hasta que se paga.' },
  { code: 'iess_payable', name: 'Seguridad social por pagar', description: 'Aportes personales y patronales, préstamos y fondos de reserva por pagar.' },
  { code: 'payroll_tax_payable', name: 'Retenciones de renta a empleados', description: 'Impuesto a la renta retenido en el rol de pagos.' },
  { code: 'provision_13', name: 'Décimo tercer sueldo por pagar', description: 'Provisión mensual del décimo tercero.' },
  { code: 'provision_14', name: 'Décimo cuarto sueldo por pagar', description: 'Provisión mensual del décimo cuarto.' },
  { code: 'provision_vacations', name: 'Vacaciones por pagar', description: 'Provisión de vacaciones.' },
  { code: 'employee_advances', name: 'Anticipos y préstamos a empleados', description: 'Lo entregado a empleados y descontado en el rol.' },
];

export interface DefaultRule { code: string; eventType: string; name: string; description: string; definition: RuleDefinition; sortOrder: number }

export const DEFAULT_RULES: DefaultRule[] = [
  {
    code: 'SALES_INVOICE', eventType: 'sales.invoice.issued', name: 'Factura de venta', sortOrder: 10,
    description: 'Clientes al debe; ingresos por línea e impuestos al haber.',
    definition: {
      description: 'Factura de venta {number} · {partyName}',
      lines: [
        { side: 'debit', account: 'receivable', amount: 'total', party: true },
        { side: 'credit', account: 'revenue', amount: 'item.subtotal', per: 'lines' },
        { side: 'credit', account: 'tax_sales', amount: 'item.amount', per: 'taxes', description: '{code} · factura {number}' },
      ],
    },
  },
  {
    code: 'SALES_CREDIT_NOTE', eventType: 'sales.credit_note.issued', name: 'Nota de crédito en ventas', sortOrder: 20,
    description: 'Devoluciones e impuestos al debe; clientes al haber.',
    definition: {
      description: 'Nota de crédito {number} · {partyName}',
      lines: [
        { side: 'debit', account: 'sales_returns', amount: 'item.subtotal', per: 'lines' },
        { side: 'debit', account: 'tax_sales', amount: 'item.amount', per: 'taxes', description: '{code} · nota de crédito {number}' },
        { side: 'credit', account: 'receivable', amount: 'total', party: true },
      ],
    },
  },
  {
    code: 'SALES_DEBIT_NOTE', eventType: 'sales.debit_note.issued', name: 'Nota de débito en ventas', sortOrder: 25,
    description: 'Clientes al debe; otros ingresos e impuestos al haber.',
    definition: {
      description: 'Nota de débito {number} · {partyName}',
      lines: [
        { side: 'debit', account: 'receivable', amount: 'total', party: true },
        { side: 'credit', account: 'other_income', amount: 'item.subtotal', per: 'lines' },
        { side: 'credit', account: 'tax_sales', amount: 'item.amount', per: 'taxes', description: '{code} · nota de débito {number}' },
      ],
    },
  },
  {
    code: 'SALES_COLLECTION', eventType: 'sales.payment.received', name: 'Cobro a cliente', sortOrder: 30,
    description: 'Caja/banco (o retención recibida) al debe; clientes al haber.',
    definition: {
      description: 'Cobro {number} · {partyName}',
      lines: [
        { side: 'debit', account: 'cash', amount: 'amount' },
        { side: 'credit', account: 'receivable', amount: 'amount', party: true },
      ],
    },
  },
  {
    code: 'PURCHASE_INVOICE', eventType: 'purchasing.invoice.posted', name: 'Factura de proveedor', sortOrder: 40,
    description: 'Recepciones por facturar (o gasto), diferencias de precio e impuestos al debe; proveedor y retenciones al haber.',
    definition: {
      description: 'Factura de compra {number} · {partyName}',
      lines: [
        { side: 'debit', account: 'goods_received', amount: 'item.receivedValue', per: 'lines', when: { '==': [{ var: 'item.received' }, 'yes'] } },
        { side: 'debit', account: 'price_variance', amount: 'item.variance', per: 'lines', when: { '==': [{ var: 'item.received' }, 'yes'] } },
        { side: 'debit', account: 'purchase_expense', amount: 'item.subtotal', per: 'lines', when: { '==': [{ var: 'item.received' }, 'no'] } },
        { side: 'debit', account: 'tax_purchases', amount: 'item.amount', per: 'taxes', description: '{code} · compra {number}' },
        { side: 'credit', account: 'payable', amount: 'balance', party: true },
        { side: 'credit', account: 'withholding_payable', amount: 'item.amount', per: 'withholdings', description: 'Retención {code} · compra {number}' },
      ],
    },
  },
  {
    code: 'SUPPLIER_PAYMENT', eventType: 'purchasing.payment.posted', name: 'Pago a proveedor', sortOrder: 50,
    description: 'Proveedor al debe; caja/banco al haber.',
    definition: {
      description: 'Pago {number} · {partyName}',
      lines: [
        { side: 'debit', account: 'payable', amount: 'amount', party: true },
        { side: 'credit', account: 'cash', amount: 'amount' },
      ],
    },
  },
  {
    code: 'STOCK_SALES', eventType: 'inventory.movement.posted', name: 'Costo de ventas (despachos y devoluciones)', sortOrder: 60,
    description: 'Inventario contra costo de ventas; las salidas (montos negativos) quedan al haber de inventario.',
    definition: {
      condition: { in: [{ var: 'doc.reason' }, ['delivery', 'delivery_void']] },
      description: 'Costo {number}',
      lines: [
        { side: 'debit', account: 'inventory', amount: 'item.amount', per: 'moves' },
        { side: 'credit', account: 'cost_of_sales', amount: 'item.amount', per: 'moves' },
      ],
    },
  },
  {
    code: 'STOCK_RECEIPTS', eventType: 'inventory.movement.posted', name: 'Entradas por compras', sortOrder: 70,
    description: 'Inventario contra recepciones por facturar.',
    definition: {
      condition: { in: [{ var: 'doc.reason' }, ['receipt', 'receipt_void']] },
      description: 'Recepción {number}',
      lines: [
        { side: 'debit', account: 'inventory', amount: 'item.amount', per: 'moves' },
        { side: 'credit', account: 'goods_received', amount: 'item.amount', per: 'moves' },
      ],
    },
  },
  {
    code: 'STOCK_ADJUSTMENTS', eventType: 'inventory.movement.posted', name: 'Ajustes y tomas físicas', sortOrder: 80,
    description: 'Inventario contra ajustes de inventario.',
    definition: {
      condition: { and: [{ in: [{ var: 'doc.reason' }, ['adjustment', 'count', 'other']] }, { '!=': [{ var: 'doc.detail' }, 'opening'] }] },
      description: 'Ajuste de inventario {number}',
      lines: [
        { side: 'debit', account: 'inventory', amount: 'item.amount', per: 'moves' },
        { side: 'credit', account: 'inventory_adjustment', amount: 'item.amount', per: 'moves' },
      ],
    },
  },
  {
    code: 'STOCK_OPENING', eventType: 'inventory.movement.posted', name: 'Inventario inicial', sortOrder: 85,
    description: 'Inventario contra saldos iniciales (patrimonio).',
    definition: {
      condition: { and: [{ '==': [{ var: 'doc.reason' }, 'adjustment'] }, { '==': [{ var: 'doc.detail' }, 'opening'] }] },
      description: 'Inventario inicial {number}',
      lines: [
        { side: 'debit', account: 'inventory', amount: 'item.amount', per: 'moves' },
        { side: 'credit', account: 'opening_balance', amount: 'item.amount', per: 'moves' },
      ],
    },
  },
  {
    code: 'PAYROLL_RUN', eventType: 'payroll.payroll_run.approved', name: 'Rol de pagos', sortOrder: 87,
    description: 'Cada concepto al debe de su gasto (o del pasivo que cancela) y al haber de su pasivo; el neto a sueldos por pagar.',
    definition: {
      description: '{description}',
      lines: [
        { side: 'debit', account: '%debitRole', amount: 'item.amount', per: 'concepts', description: '{name} · {number}' },
        { side: 'credit', account: '%creditRole', amount: 'item.amount', per: 'concepts', description: '{name} · {number}' },
        { side: 'credit', account: 'payroll_payable', amount: 'net', description: 'Neto a pagar · {number}' },
      ],
    },
  },
  {
    code: 'PAYROLL_PAYMENT', eventType: 'payroll.payment.posted', name: 'Pago del rol', sortOrder: 88,
    description: 'Sueldos por pagar contra caja o bancos.',
    definition: {
      description: 'Pago del rol {number}',
      lines: [
        { side: 'debit', account: 'payroll_payable', amount: 'amount' },
        { side: 'credit', account: 'cash', amount: 'amount' },
      ],
    },
  },
  {
    code: 'BANK_MOVEMENT', eventType: 'banking.movement.posted', name: 'Movimiento bancario', sortOrder: 90,
    description: 'Banco/caja contra la contrapartida elegida (entradas al debe, salidas al haber).',
    definition: {
      description: '{description}',
      lines: [
        { side: 'debit', account: 'cash', amount: 'amount' },
        { side: 'credit', account: '@counterpartAccountId', amount: 'amount', party: true },
      ],
    },
  },
  {
    code: 'BANK_TRANSFER', eventType: 'banking.transfer.posted', name: 'Transferencia entre cuentas', sortOrder: 100,
    description: 'Cuenta destino al debe; cuenta origen al haber.',
    definition: {
      description: 'Transferencia {number}',
      lines: [{ side: 'debit', account: 'cash', amount: 'item.amount', per: 'moves' }],
    },
  },
];

/** `<event>.voided` -> how to find the entries to reverse */
export const VOID_EVENTS: Record<string, { sourceEntity: string; idField: string; originEvents: string[] }> = {
  'sales.invoice.voided': { sourceEntity: 'sales.invoice', idField: 'invoiceId', originEvents: ['sales.invoice.issued'] },
  'sales.debit_note.voided': { sourceEntity: 'sales.debit_note', idField: 'debitNoteId', originEvents: ['sales.debit_note.issued'] },
  'sales.payment.voided': { sourceEntity: 'sales.collection', idField: 'collectionId', originEvents: ['sales.payment.received'] },
  'purchasing.invoice.voided': { sourceEntity: 'purchasing.invoice', idField: 'invoiceId', originEvents: ['purchasing.invoice.posted'] },
  'purchasing.payment.voided': { sourceEntity: 'purchasing.payment', idField: 'paymentId', originEvents: ['purchasing.payment.posted'] },
  'banking.movement.voided': { sourceEntity: 'banking.movement', idField: 'movementId', originEvents: ['banking.movement.posted'] },
  'payroll.payroll_run.voided': { sourceEntity: 'payroll.run', idField: 'runId', originEvents: ['payroll.payroll_run.approved'] },
  'banking.transfer.voided': { sourceEntity: 'banking.transfer', idField: 'transferId', originEvents: ['banking.transfer.posted'] },
};
