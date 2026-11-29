import type { SheetSpec } from '@erp/core';
import type { ReportsService } from './reports.service.js';

type R<K extends keyof ReportsService> = ReportsService[K] extends (...a: never[]) => Promise<infer T> ? T : never;
const d = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const indent = (level: number) => Math.max(0, level - 1);

/** Report JSON -> sheet specs shared by the Excel and PDF exports. */
export const toSheets = {
  trialBalance(r: R<'trialBalance'>): SheetSpec[] {
    return [{
      name: 'Balance de comprobación', title: 'Balance de comprobación', subtitle: `Del ${d(r.from)} al ${d(r.to)}`,
      columns: [{ key: 'code', header: 'Código', width: 14 }, { key: 'name', header: 'Cuenta', width: 42 }, { key: 'openingDebit', header: 'Saldo inicial deudor', type: 'money' },
        { key: 'openingCredit', header: 'Saldo inicial acreedor', type: 'money' }, { key: 'debit', header: 'Debe', type: 'money' }, { key: 'credit', header: 'Haber', type: 'money' },
        { key: 'closingDebit', header: 'Saldo final deudor', type: 'money' }, { key: 'closingCredit', header: 'Saldo final acreedor', type: 'money' }],
      rows: [...r.rows.map((x) => ({ ...x, _bold: !x.isPostable, _indent: indent(x.level) })), { code: '', name: 'TOTALES', ...r.totals, _bold: true }],
    }];
  },
  ledger(r: R<'ledger'>): SheetSpec[] {
    return [{
      name: 'Mayor', title: `Libro mayor · ${r.account.code} ${r.account.name}`, subtitle: `Del ${d(r.from)} al ${d(r.to)}`,
      columns: [{ key: 'date', header: 'Fecha', width: 12 }, { key: 'number', header: 'Asiento', width: 16 }, { key: 'description', header: 'Concepto', width: 46 },
        { key: 'partyName', header: 'Tercero', width: 28 }, { key: 'debit', header: 'Debe', type: 'money' }, { key: 'credit', header: 'Haber', type: 'money' }, { key: 'balance', header: 'Saldo', type: 'money' }],
      rows: [{ date: '', number: '', description: 'Saldo inicial', balance: r.opening, _bold: true },
        ...r.lines.map((l) => ({ ...l, date: d(l.date) })),
        { date: '', number: '', description: 'Totales / saldo final', debit: r.totals.debit, credit: r.totals.credit, balance: r.closing, _bold: true }],
    }];
  },
  journal(r: R<'journalBook'>): SheetSpec[] {
    return [{
      name: 'Libro diario', title: 'Libro diario', subtitle: `Del ${d(r.from)} al ${d(r.to)}`,
      columns: [{ key: 'date', header: 'Fecha', width: 12 }, { key: 'number', header: 'Asiento', width: 16 }, { key: 'account', header: 'Cuenta', width: 46 },
        { key: 'description', header: 'Concepto', width: 40 }, { key: 'debit', header: 'Debe', type: 'money' }, { key: 'credit', header: 'Haber', type: 'money' }],
      rows: [...r.entries.flatMap((e) => [
        { date: d(e.date), number: e.number, account: e.description, description: e.sourceNumber ?? '', _bold: true },
        ...e.lines.map((l) => ({ date: '', number: '', account: `${l.accountCode} ${l.accountName}`, description: l.description ?? '', debit: l.debit === '0.00' ? '' : l.debit, credit: l.credit === '0.00' ? '' : l.credit })),
      ]), { date: '', number: '', account: 'TOTALES', debit: r.totals.debit, credit: r.totals.credit, _bold: true }],
    }];
  },
  incomeStatement(r: R<'incomeStatement'>): SheetSpec[] {
    const rows = (xs: R<'incomeStatement'>['income']) => xs.map((x) => ({ code: x.code, name: x.name, amount: x.amount, _bold: !x.isPostable, _indent: indent(x.level) }));
    return [{
      name: 'Estado de resultados', title: 'Estado de resultados', subtitle: `Del ${d(r.from)} al ${d(r.to)}`,
      columns: [{ key: 'code', header: 'Código', width: 14 }, { key: 'name', header: 'Cuenta', width: 50 }, { key: 'amount', header: 'Valor', type: 'money' }],
      rows: [...rows(r.income), { name: 'TOTAL INGRESOS', amount: r.totalIncome, _bold: true }, ...rows(r.expenses), { name: 'TOTAL COSTOS Y GASTOS', amount: r.totalExpenses, _bold: true },
        { name: 'RESULTADO DEL PERÍODO', amount: r.netResult, _bold: true }],
    }];
  },
  balanceSheet(r: R<'balanceSheet'>): SheetSpec[] {
    const rows = (xs: R<'balanceSheet'>['assets']) => xs.map((x) => ({ code: x.code, name: x.name, amount: x.amount, _bold: !x.isPostable, _indent: indent(x.level) }));
    return [{
      name: 'Balance general', title: 'Estado de situación financiera', subtitle: `Al ${d(r.asOf)}`,
      columns: [{ key: 'code', header: 'Código', width: 14 }, { key: 'name', header: 'Cuenta', width: 50 }, { key: 'amount', header: 'Valor', type: 'money' }],
      rows: [...rows(r.assets), { name: 'TOTAL ACTIVO', amount: r.totalAssets, _bold: true }, ...rows(r.liabilities), { name: 'TOTAL PASIVO', amount: r.totalLiabilities, _bold: true },
        ...rows(r.equity), { name: 'Resultado del ejercicio no cerrado', amount: r.unclosedResult }, { name: 'TOTAL PATRIMONIO', amount: (Number(r.totalEquity) + Number(r.unclosedResult)).toFixed(2), _bold: true },
        { name: 'TOTAL PASIVO Y PATRIMONIO', amount: r.totalLiabilitiesAndEquity, _bold: true }],
    }];
  },
  cashFlow(r: R<'cashFlow'>): SheetSpec[] {
    const sec = (title: string, xs: R<'cashFlow'>['operating'], total: string) => [{ name: title, _bold: true }, ...xs.map((x) => ({ code: x.code, name: x.name, amount: x.amount, _indent: 1 })), { name: `Total ${title.toLowerCase()}`, amount: total, _bold: true }];
    return [{
      name: 'Flujo de efectivo', title: 'Estado de flujo de efectivo (método directo)', subtitle: `Del ${d(r.from)} al ${d(r.to)}`,
      columns: [{ key: 'code', header: 'Código', width: 14 }, { key: 'name', header: 'Concepto', width: 50 }, { key: 'amount', header: 'Valor', type: 'money' }],
      rows: [{ name: 'Efectivo al inicio', amount: r.opening, _bold: true }, ...sec('Actividades de operación', r.operating, r.totalOperating),
        ...sec('Actividades de inversión', r.investing, r.totalInvesting), ...sec('Actividades de financiamiento', r.financing, r.totalFinancing),
        { name: 'Variación neta del efectivo', amount: r.netChange, _bold: true }, { name: 'Efectivo al final', amount: r.closing, _bold: true }],
    }];
  },
};
