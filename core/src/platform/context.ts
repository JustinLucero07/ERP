/**
 * Request context: who is acting, for which company. It is propagated with AsyncLocalStorage and
 * written into the Postgres session (set_config ... local) so Row Level Security can enforce isolation.
 */
export interface RequestContext {
  tenantId: string | null;
  userId: string | null;
  /** Active company. Null only for tenant-level operations (login, company creation...). */
  companyId: string | null;
  isTenantAdmin: boolean;
  requestId: string;
  /** Trusted internal process: bypasses RLS. Never set from user input. */
  system: boolean;
}

export const anonymousContext = (requestId: string): RequestContext => ({
  tenantId: null, userId: null, companyId: null, isTenantAdmin: false, requestId, system: false,
});

export const systemContext = (requestId = 'system', base?: Partial<RequestContext>): RequestContext => ({
  tenantId: null, userId: null, companyId: null, isTenantAdmin: false, ...base, requestId, system: true,
});
