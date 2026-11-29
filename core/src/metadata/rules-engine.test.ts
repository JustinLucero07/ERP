import { describe, expect, it } from 'vitest';
import { applyRules, type RuleLike, validateRuleDefinition } from './rules-engine.js';

const rule = (p: Partial<RuleLike> & Pick<RuleLike, 'id' | 'actions'>): RuleLike => ({ name: p.id, condition: null, priority: 100, stopProcessing: false, ...p });
const supplier = { roles: ['supplier'], email: null, legalName: 'ACME', custom: {} };

describe('rules engine', () => {
  it('blocks with an interpolated message and stops evaluating', () => {
    const out = applyRules([
      rule({ id: 'r2', priority: 20, actions: [{ type: 'warn', message: 'never' }] }),
      rule({ id: 'r1', priority: 10, condition: { and: [{ in: ['supplier', { var: 'roles' }] }, { '!': { var: 'email' } }] }, actions: [{ type: 'block', message: 'El proveedor {legalName} necesita correo' }] }),
    ], supplier);
    expect(out.blocked).toMatchObject({ ruleId: 'r1', message: 'El proveedor ACME necesita correo' });
    expect(out.warnings).toEqual([]);
  });

  it('applies set_field so later rules see the change', () => {
    const out = applyRules([
      rule({ id: 'a', priority: 1, actions: [{ type: 'set_field', field: 'custom.risk', value: 'high' }] }),
      rule({ id: 'b', priority: 2, condition: { '==': [{ var: 'custom.risk' }, 'high'] }, actions: [{ type: 'require_approval', role: 'finance' }, { type: 'notify', message: 'Riesgo alto', roles: ['finance'], users: [] }] }),
    ], supplier);
    expect(out.sets).toEqual([{ field: 'custom.risk', value: 'high' }]);
    expect(out.approvals).toEqual([{ role: 'finance', label: undefined }]);
    expect(out.notifications[0]).toMatchObject({ message: 'Riesgo alto', roles: ['finance'] });
    expect(out.fired).toEqual(['a', 'b']);
  });

  it('honours stopProcessing', () => {
    const out = applyRules([
      rule({ id: 'a', priority: 1, stopProcessing: true, actions: [{ type: 'warn', message: 'uno' }] }),
      rule({ id: 'b', priority: 2, actions: [{ type: 'warn', message: 'dos' }] }),
    ], supplier);
    expect(out.warnings).toEqual(['uno']);
  });

  it('validates definitions', () => {
    expect(validateRuleDefinition({ '>': [{ var: 'total' }, 1] }, [{ type: 'warn', message: 'x' }])).toEqual([]);
    expect(validateRuleDefinition({ hack: 1 }, [])).toHaveLength(2);
    expect(validateRuleDefinition(null, [{ type: 'explode' }])).toHaveLength(1);
  });
});
