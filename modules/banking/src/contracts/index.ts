import { z } from 'zod';
import { defineEvent } from '@erp/module-sdk';

/** Public API of the banking module. */
export const BANKING_ENTITIES = { movement: 'banking.movement', transfer: 'banking.transfer', statement: 'banking.statement' } as const;

/** Own bank movement (deposit, charge, interest, check…) to be accounted against `counterpartAccountId`. */
export const BankMovementPosted = defineEvent({
  type: 'banking.movement.posted', aggregateType: BANKING_ENTITIES.movement,
  schema: z.object({
    movementId: z.uuid(), number: z.string(), date: z.string(), currency: z.string(), bankAccountId: z.uuid(), kind: z.string(),
    /** + money in, − money out */
    amount: z.string(), counterpartAccountId: z.uuid().nullable(), description: z.string(), partyId: z.uuid().nullable(), branchId: z.uuid().nullable(),
  }),
});
export const BankMovementVoided = defineEvent({
  type: 'banking.movement.voided', aggregateType: BANKING_ENTITIES.movement,
  schema: z.object({ movementId: z.uuid(), number: z.string(), reason: z.string() }),
});
export const BankTransferPosted = defineEvent({
  type: 'banking.transfer.posted', aggregateType: BANKING_ENTITIES.transfer,
  schema: z.object({ transferId: z.uuid(), number: z.string(), date: z.string(), currency: z.string(), fromBankAccountId: z.uuid(), toBankAccountId: z.uuid(), amount: z.string(), description: z.string() }),
});
export const BankTransferVoided = defineEvent({
  type: 'banking.transfer.voided', aggregateType: BANKING_ENTITIES.transfer,
  schema: z.object({ transferId: z.uuid(), reason: z.string() }),
});
export const StatementReconciled = defineEvent({
  type: 'banking.statement.reconciled', aggregateType: BANKING_ENTITIES.statement,
  schema: z.object({ statementId: z.uuid(), bankAccountId: z.uuid(), periodTo: z.string(), closingBalance: z.string() }),
});
