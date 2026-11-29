import { DomainError } from '@erp/kernel';
import { permissionMatches, resolveScope, scopeAllows, type Grant } from '../platform/security/permission-matcher.js';

/**
 * Prevents privilege escalation: an actor may only grant permissions (and scopes) they hold themselves.
 * `target` is the scope being granted; company scope requires the actor to hold each permission company-wide.
 */
export function assertCanDelegate(
  actorGrants: Grant[],
  permissions: string[],
  target: { scopeType: 'company' | 'branch' | 'warehouse'; branchId?: string | null; warehouseId?: string | null },
): void {
  const missing = permissions.filter((p) => {
    // a wildcard being granted must itself be covered by an equal-or-broader grant of the actor
    const scope = resolveScope(actorGrants.filter((g) => permissionMatches(g.permission, p)), p);
    if (target.scopeType === 'company') return !scope.all;
    return !scopeAllows(scope, { branchId: target.branchId, warehouseId: target.warehouseId });
  });
  if (missing.length) {
    throw new DomainError('PRIVILEGE_ESCALATION', 'No puede otorgar permisos que usted no tiene', 'forbidden', { missing });
  }
}

/** A permission code (or wildcard) is valid if it is `*` or matches at least one installed permission. */
export function isKnownPermission(code: string, catalog: string[]): boolean {
  if (code === '*') return true;
  if (code.endsWith('.*')) return catalog.some((c) => permissionMatches(code, c));
  return catalog.includes(code);
}
