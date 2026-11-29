import { describe, expect, it } from 'vitest';
import { assertCanDelegate, isKnownPermission } from '../../security/grant-guard.js';
import { type Grant, permissionMatches, resolveScope, scopeAllows } from './permission-matcher.js';

describe('permissionMatches', () => {
  it('handles exact, global and prefix wildcards', () => {
    expect(permissionMatches('sales.invoice.read', 'sales.invoice.read')).toBe(true);
    expect(permissionMatches('*', 'payroll.run.approve')).toBe(true);
    expect(permissionMatches('sales.*', 'sales.invoice.void')).toBe(true);
    expect(permissionMatches('sales.invoice.*', 'sales.invoice.void')).toBe(true);
    expect(permissionMatches('sales.invoice.*', 'sales.order.read')).toBe(false);
    expect(permissionMatches('sales.*', 'salesx.invoice.read')).toBe(false);
    expect(permissionMatches('sales.invoice.read', 'sales.invoice.write')).toBe(false);
  });
});

describe('scopes', () => {
  const B1 = 'b1', B2 = 'b2', W1 = 'w1';
  const grants: Grant[] = [
    { permission: 'core.party.read', scopeType: 'company', scopeId: null },
    { permission: 'inventory.*', scopeType: 'branch', scopeId: B1 },
    { permission: 'inventory.stock.adjust', scopeType: 'warehouse', scopeId: W1 },
  ];

  it('company-level grant covers everything', () => {
    const s = resolveScope(grants, 'core.party.read');
    expect(s.all).toBe(true);
    expect(scopeAllows(s, { branchId: B2 })).toBe(true);
  });

  it('branch grant covers the branch and its warehouses only', () => {
    const s = resolveScope(grants, 'inventory.stock.read');
    expect(s).toEqual({ all: false, branchIds: [B1], warehouseIds: [] });
    expect(scopeAllows(s, { branchId: B1, warehouseId: 'any-w-of-b1' })).toBe(true);
    expect(scopeAllows(s, { branchId: B2 })).toBe(false);
  });

  it('warehouse grant covers only that warehouse', () => {
    const s = resolveScope(grants, 'inventory.stock.adjust');
    expect(scopeAllows(s, { branchId: B2, warehouseId: W1 })).toBe(true);
    expect(scopeAllows(s, { branchId: B2, warehouseId: 'w2' })).toBe(false);
  });
});

describe('privilege escalation guard', () => {
  const actor: Grant[] = [
    { permission: 'core.party.*', scopeType: 'company', scopeId: null },
    { permission: 'core.user.write', scopeType: 'branch', scopeId: 'b1' },
  ];
  it('allows delegating what the actor has', () => {
    expect(() => assertCanDelegate(actor, ['core.party.read', 'core.party.*'], { scopeType: 'company' })).not.toThrow();
    expect(() => assertCanDelegate(actor, ['core.user.write'], { scopeType: 'branch', branchId: 'b1' })).not.toThrow();
  });
  it('rejects broader permissions or scopes', () => {
    expect(() => assertCanDelegate(actor, ['*'], { scopeType: 'company' })).toThrow(/no tiene/);
    expect(() => assertCanDelegate(actor, ['core.*'], { scopeType: 'company' })).toThrow();
    expect(() => assertCanDelegate(actor, ['core.user.write'], { scopeType: 'company' })).toThrow();
    expect(() => assertCanDelegate(actor, ['core.user.write'], { scopeType: 'branch', branchId: 'b2' })).toThrow();
  });
  it('validates permission codes against the catalog', () => {
    const catalog = ['core.party.read', 'sales.invoice.read'];
    expect(isKnownPermission('*', catalog)).toBe(true);
    expect(isKnownPermission('sales.*', catalog)).toBe(true);
    expect(isKnownPermission('payroll.*', catalog)).toBe(false);
    expect(isKnownPermission('core.party.delete', catalog)).toBe(false);
  });
});
