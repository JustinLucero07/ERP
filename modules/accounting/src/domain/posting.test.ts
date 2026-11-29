import { dec } from '@erp/kernel';
import { describe, expect, it } from 'vitest';
import { matchesLogic } from '@erp/core';
import { DEFAULT_RULES } from './default-rules.js';
import { buildEntryLines, expandRule, type PostingDoc, ruleApplies, type RuleDefinition } from './posting.js';

const matches = matchesLogic as never;
const rule = (code: string) => DEFAULT_RULES.find((r) => r.code === code)!.definition;
const resolveAll = (drafts: ReturnType<typeof expandRule>) => drafts.map((d) => ({ ...d, accountId: d.accountId ?? `acc:${d.role}:${d.ctx.categoryId ?? d.ctx.taxId ?? ''}` }));
const totals = (lines: ReturnType<typeof buildEntryLines>['lines']) => ({
  debit: lines.filter((l) => l.side === 'debit').reduce((a, l) => a.plus(l.amount), dec(0)).toFixed(2),
  credit: lines.filter((l) => l.side === 'credit').reduce((a, l) => a.plus(l.amount), dec(0)).toFixed(2),
});

const invoice: PostingDoc = {
  eventType: 'sales.invoice.issued', date: '2026-03-02', currency: 'USD', rate: '1', sourceEntity: 'sales.invoice', sourceId: 'x', sourceNumber: '001-001-000000001',
  header: { number: '001-001-000000001', partyId: 'cust', partyName: 'Cliente', total: '172.50', subtotal: '150.00', branchId: 'b1' },
  collections: {
    lines: [{ subtotal: '100.00', categoryId: 'cat-a', productId: 'p1' }, { subtotal: '50.00', categoryId: 'cat-b', productId: 'p2' }],
    taxes: [{ amount: '22.50', taxId: 'iva15', taxKind: 'vat', code: 'IVA15' }],
  },
};

describe('posting engine', () => {
  it('posts a sales invoice per line and per tax, balanced, with the customer on the receivable', () => {
    const drafts = expandRule(invoice, rule('SALES_INVOICE'), matches);
    expect(drafts.map((d) => [d.role, d.side, d.amount.toFixed(2)])).toEqual([
      ['receivable', 'debit', '172.50'], ['revenue', 'credit', '100.00'], ['revenue', 'credit', '50.00'], ['tax_sales', 'credit', '22.50'],
    ]);
    expect(drafts[0]!.partyId).toBe('cust');
    expect(drafts[1]!.ctx).toMatchObject({ categoryId: 'cat-a', productId: 'p1', branchId: 'b1' });
    expect(drafts[0]!.description).toBe('Factura de venta 001-001-000000001 · Cliente');
    const { lines, difference } = buildEntryLines(resolveAll(drafts), '1');
    expect(difference.isZero()).toBe(true);
    expect(totals(lines)).toEqual({ debit: '172.50', credit: '172.50' });
  });

  it('swaps sides for negative amounts (outgoing stock) and applies rule conditions', () => {
    const moves: PostingDoc = { ...invoice, eventType: 'inventory.movement.posted', header: { reason: 'delivery', number: 'F1' },
      collections: { moves: [{ amount: '-36.123456', categoryId: 'c' }, { amount: '-4.5', categoryId: 'c' }] } };
    expect(ruleApplies(moves, rule('STOCK_SALES'), matches)).toBe(true);
    expect(ruleApplies(moves, rule('STOCK_RECEIPTS'), matches)).toBe(false);
    const drafts = expandRule(moves, rule('STOCK_SALES'), matches);
    expect(drafts.map((d) => [d.role, d.side])).toEqual([['inventory', 'credit'], ['inventory', 'credit'], ['cost_of_sales', 'debit'], ['cost_of_sales', 'debit']]);
    const { lines, difference } = buildEntryLines(resolveAll(drafts), '1');
    // equal lines are merged before rounding: 40.623456 -> 40.62 on both sides
    expect(lines.map((l) => [l.side, l.amount])).toEqual([['credit', '40.62'], ['debit', '40.62']]);
    expect(difference.isZero()).toBe(true);
  });

  it('uses per-item conditions (received vs. not received purchase lines) and explicit accounts', () => {
    const purchase: PostingDoc = { ...invoice, eventType: 'purchasing.invoice.posted', header: { number: 'P1', partyId: 's', balance: '219.00' },
      collections: {
        lines: [{ received: 'yes', receivedValue: '150', variance: '5', subtotal: '155' }, { received: 'no', subtotal: '45', receivedValue: '0', variance: '0' }],
        taxes: [{ amount: '30', taxId: 't' }], withholdings: [{ amount: '2', taxId: 'r1' }, { amount: '9', taxId: 'r2' }],
      } };
    const drafts = expandRule(purchase, rule('PURCHASE_INVOICE'), matches);
    expect(drafts.map((d) => [d.role, d.side, d.amount.toString()])).toEqual([
      ['goods_received', 'debit', '150'], ['price_variance', 'debit', '5'], ['purchase_expense', 'debit', '45'], ['tax_purchases', 'debit', '30'],
      ['payable', 'credit', '219'], ['withholding_payable', 'credit', '2'], ['withholding_payable', 'credit', '9'],
    ]);
    const bank: RuleDefinition = rule('BANK_MOVEMENT');
    const mv = expandRule({ ...invoice, header: { amount: '-12.40', counterpartAccountId: 'acc-fees', description: 'Comisión', bankAccountId: 'bk1' }, collections: {} }, bank, matches);
    expect(mv.map((d) => [d.role, d.accountId, d.side])).toEqual([['cash', null, 'credit'], [null, 'acc-fees', 'debit']]);
    expect(mv[0]!.ctx.bankAccountId).toBe('bk1');
    expect(() => expandRule({ ...invoice, header: { amount: '5' }, collections: {} }, bank, matches)).toThrow(/@counterpartAccountId/);
  });

  it('converts foreign currency per line and reports the rounding difference', () => {
    const doc: PostingDoc = { ...invoice, currency: 'EUR', rate: '1.0833',
      header: { total: '33.33', partyId: 'c' }, collections: { lines: [{ subtotal: '11.11' }, { subtotal: '11.11' }, { subtotal: '11.11' }], taxes: [] } };
    const drafts = expandRule(doc, rule('SALES_INVOICE'), matches).map((d, i) => ({ ...d, accountId: `a${i}` })); // distinct accounts: no merge
    const { lines, difference } = buildEntryLines(drafts, doc.rate, 2, true);
    expect(lines[0]).toMatchObject({ side: 'debit', amount: '36.11', amountCurrency: '33.33' });
    expect(lines.slice(1).map((l) => l.amount)).toEqual(['12.04', '12.04', '12.04']);
    expect(difference.toFixed(2)).toBe('-0.01');
  });

  it('takes the role from each item with %field and skips items without it (payroll concepts)', () => {
    const payroll: PostingDoc = { ...invoice, eventType: 'payroll.payroll_run.approved', header: { number: 'ROL-1', net: '900' },
      collections: { concepts: [
        { name: 'Sueldo', amount: '1000', debitRole: 'payroll_expense', creditRole: '', branchId: 'b1' },
        { name: 'Aporte personal', amount: '100', debitRole: '', creditRole: 'iess_payable', branchId: 'b1' },
        { name: 'Aporte patronal', amount: '111.5', debitRole: 'payroll_employer_expense', creditRole: 'iess_payable', branchId: 'b1' },
      ] } };
    const drafts = expandRule(payroll, rule('PAYROLL_RUN'), matches);
    expect(drafts.map((d) => [d.role, d.side, d.amount.toString()])).toEqual([
      ['payroll_expense', 'debit', '1000'], ['payroll_employer_expense', 'debit', '111.5'], ['iess_payable', 'credit', '100'], ['iess_payable', 'credit', '111.5'], ['payroll_payable', 'credit', '900'],
    ]);
    const { difference } = buildEntryLines(resolveAll(drafts), '1');
    expect(difference.isZero()).toBe(true);
  });
});
