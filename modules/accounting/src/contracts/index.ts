import { z } from 'zod';
import { defineEvent, definePort } from '@erp/module-sdk';

/** Public API of the accounting module. */
export const ACCOUNTING_ENTITIES = { entry: 'accounting.entry', account: 'accounting.account' } as const;

export type AccountType = 'asset' | 'liability' | 'equity' | 'income' | 'expense';

/** One account of a chart template. `parent` is the code of the parent account. */
export interface TemplateAccount {
  code: string;
  name: string;
  parent?: string;
  type: AccountType;
  /** groups (non-postable) only aggregate */
  postable?: boolean;
  requiresCostCenter?: boolean;
  isCash?: boolean;
  cashFlow?: 'operating' | 'investing' | 'financing';
}

/**
 * Base chart of accounts and default posting accounts. Localizations implement it (e.g. Ecuador: Superintendencia de
 * Compañías); the accounting module ships a generic one. Companies edit the result freely.
 */
export interface ChartOfAccountsTemplate {
  name: string;
  accounts: TemplateAccount[];
  /** role code -> account code */
  defaults: Record<string, string>;
  /** payment method -> account code for role `cash` (e.g. cash -> Caja general, withholding -> retenciones recibidas) */
  paymentMethods?: Record<string, string>;
  /** `<role>:<tax kind>` -> account code (e.g. `withholding_payable:withholding_vat`) */
  taxKinds?: Record<string, string>;
}
export interface ChartOfAccountsTemplateProvider { template(): ChartOfAccountsTemplate }
export const ChartOfAccountsTemplatePort = definePort<ChartOfAccountsTemplateProvider>('accounting.ChartOfAccountsTemplate');

export interface AccountInfo { id: string; code: string; name: string; type: AccountType; isPostable: boolean; isActive: boolean }
export interface EntrySummary { id: string; number: string | null; entryDate: string; description: string; status: string; totalDebit: string; sourceEventType: string | null; kind: string }

/** Used by banking (and future modules) to link their records to the ledger without touching accounting tables. */
export interface AccountingPort {
  getAccount(id: string): Promise<AccountInfo | null>;
  /** Sets (or clears with null) the account of a role for a scope, e.g. ('cash', 'bank_account', <id>). */
  setMapping(role: string, scopeType: string, scopeId: string, accountId: string | null): Promise<void>;
  getMapping(role: string, scopeType: string, scopeId: string): Promise<string | null>;
  entriesFor(sourceEntity: string, sourceId: string): Promise<EntrySummary[]>;
  /** Installs a role a module needs (idempotent); without a mapping it starts with the account of `fallbackRole`. */
  ensureRole(role: { code: string; name: string; description?: string }, fallbackRole?: string): Promise<void>;
  /** Installs a default posting rule (idempotent: an existing rule with that code, possibly edited, is kept). */
  ensureRule(rule: { code: string; eventType: string; name: string; description?: string; sortOrder?: number; definition: unknown }): Promise<void>;
}
export const AccountingPortToken = definePort<AccountingPort>('accounting.AccountingPort');

export const JournalEntryPosted = defineEvent({
  type: 'accounting.entry.posted', aggregateType: ACCOUNTING_ENTITIES.entry,
  schema: z.object({ entryId: z.uuid(), number: z.string(), entryDate: z.string(), kind: z.string(), total: z.string(), sourceEntity: z.string().nullable(), sourceId: z.uuid().nullable() }),
});

export const PeriodClosed = defineEvent({
  type: 'accounting.period.closed', aggregateType: 'accounting.period',
  schema: z.object({ periodId: z.uuid(), startDate: z.string(), endDate: z.string() }),
});

const values = z.record(z.string(), z.string().nullable());
/**
 * Generic accounting request for business facts that are not inventory, sales, purchasing or payroll documents (e.g. labor
 * absorbed by a production order). The rules of `eventType` turn the normalized document into an entry.
 */
export const PostingRequested = defineEvent({
  type: 'accounting.posting.requested', aggregateType: 'accounting.posting',
  schema: z.object({
    eventType: z.string(), date: z.string(), currency: z.string().length(3).optional(), sourceEntity: z.string(), sourceId: z.uuid(), sourceNumber: z.string().nullable(),
    header: values, collections: z.record(z.string(), z.array(values)).default({}),
  }),
});
/** Reverses the entries a source produced through the given event types (voids of vertical documents). */
export const ReversalRequested = defineEvent({
  type: 'accounting.reversal.requested', aggregateType: 'accounting.posting',
  schema: z.object({ sourceEntity: z.string(), sourceId: z.uuid(), eventTypes: z.array(z.string()).min(1), reason: z.string() }),
});
