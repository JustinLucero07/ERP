export type ScopeType = 'company' | 'branch' | 'warehouse';

export interface Grant {
  permission: string;
  scopeType: ScopeType;
  scopeId: string | null;
}

export interface ResolvedScope {
  /** granted at company level: every branch / warehouse */
  all: boolean;
  branchIds: string[];
  warehouseIds: string[];
}

/** `*` = everything, `sales.*` = whole module, `sales.invoice.*` = every action on a resource. */
export function permissionMatches(granted: string, required: string): boolean {
  if (granted === '*' || granted === required) return true;
  if (granted.endsWith('.*')) return required.startsWith(granted.slice(0, -1));
  return false;
}

export function resolveScope(grants: Grant[], required: string): ResolvedScope {
  const scope: ResolvedScope = { all: false, branchIds: [], warehouseIds: [] };
  for (const g of grants) {
    if (!permissionMatches(g.permission, required)) continue;
    if (g.scopeType === 'company') scope.all = true;
    else if (g.scopeType === 'branch' && g.scopeId) scope.branchIds.push(g.scopeId);
    else if (g.scopeType === 'warehouse' && g.scopeId) scope.warehouseIds.push(g.scopeId);
  }
  return scope;
}

export const hasAnyGrant = (s: ResolvedScope) => s.all || s.branchIds.length > 0 || s.warehouseIds.length > 0;

/**
 * A branch-scoped grant covers the branch and all its warehouses; a warehouse-scoped grant covers only that warehouse.
 * For resources that belong to a warehouse, pass both branchId and warehouseId.
 */
export function scopeAllows(scope: ResolvedScope, target: { branchId?: string | null; warehouseId?: string | null }): boolean {
  if (scope.all) return true;
  if (target.branchId && scope.branchIds.includes(target.branchId)) return true;
  if (target.warehouseId && scope.warehouseIds.includes(target.warehouseId)) return true;
  return false;
}
