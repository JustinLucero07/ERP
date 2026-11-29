import { z } from 'zod';
import { defineEvent } from '@erp/module-sdk';

export const CompanyCreated = defineEvent({
  type: 'core.company.created',
  aggregateType: 'core.company',
  schema: z.object({
    companyId: z.uuid(),
    tenantId: z.uuid(),
    legalName: z.string(),
    countryCode: z.string().length(2),
    localizationCode: z.string().nullable(),
    baseCurrency: z.string().length(3),
    enabledModules: z.array(z.string()),
  }),
});

export const ModuleEnabled = defineEvent({
  type: 'core.module.enabled',
  aggregateType: 'core.company',
  schema: z.object({ moduleCode: z.string() }),
});

export const ModuleDisabled = defineEvent({
  type: 'core.module.disabled',
  aggregateType: 'core.company',
  schema: z.object({ moduleCode: z.string() }),
});

export const PartyCreated = defineEvent({
  type: 'core.party.created',
  aggregateType: 'core.party',
  schema: z.object({
    partyId: z.uuid(),
    kind: z.enum(['person', 'organization']),
    idType: z.string(),
    idNumber: z.string(),
    legalName: z.string(),
    roles: z.array(z.string()),
  }),
});

export const PartyUpdated = defineEvent({
  type: 'core.party.updated',
  aggregateType: 'core.party',
  schema: z.object({ partyId: z.uuid(), changedFields: z.array(z.string()) }),
});

export const WorkflowTransitioned = defineEvent({
  type: 'core.workflow.transitioned',
  aggregateType: 'core.workflow_instance',
  schema: z.object({
    entity: z.string(), recordId: z.uuid(), transition: z.string().nullable(), fromState: z.string().nullable(), toState: z.string(),
  }),
});

export const ApprovalRequested = defineEvent({
  type: 'core.approval.requested',
  aggregateType: 'core.approval_request',
  schema: z.object({ approvalId: z.uuid(), entity: z.string(), recordId: z.uuid(), transition: z.string(), roles: z.array(z.string()) }),
});

export const ApprovalResolved = defineEvent({
  type: 'core.approval.resolved',
  aggregateType: 'core.approval_request',
  schema: z.object({ approvalId: z.uuid(), entity: z.string(), recordId: z.uuid(), transition: z.string(), status: z.enum(['approved', 'rejected']) }),
});
