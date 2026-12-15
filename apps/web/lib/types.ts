export interface Grant { permission: string; scopeType: 'company' | 'branch' | 'warehouse'; scopeId: string | null }
export interface CompanySummary {
  id: string; legalName: string; tradeName: string | null; taxId: string; countryCode: string; localizationCode: string | null;
  baseCurrency: string; timezone: string; status: string; isDefault: boolean; brandColor?: string | null;
}
export interface Me {
  user: { id: string; email: string; fullName: string; locale: string; isTenantAdmin: boolean; mfaEnabled: boolean };
  activeCompany: CompanySummary | null;
  companies: CompanySummary[];
  grants: Grant[];
  modules: string[];
}
export interface MenuItem { id: string; label: string; icon?: string; route?: string; permission?: string; children?: MenuItem[] }
export interface Page<T> { items: T[]; nextCursor: string | null }
export interface Branch { id: string; code: string; name: string; phone: string | null; isMain: boolean; address: Record<string, string>; version: number }
export interface Warehouse { id: string; branchId: string; code: string; name: string; kind: string; isActive: boolean; version: number }
export interface Party {
  id: string; kind: 'person' | 'organization'; idType: string; idNumber: string; legalName: string; tradeName: string | null;
  email: string | null; phone: string | null; website?: string | null; notes?: string | null; status: string; tags: string[]; roles: string[];
  version: number; addresses?: Address[]; contacts?: Contact[]; warnings?: string[];
}
export interface Address { id: string; kind: string; line1: string; line2: string | null; city: string | null; region: string | null; countryCode: string | null; isDefault: boolean }
export interface Contact { id: string; name: string; position: string | null; email: string | null; phone: string | null }
export interface Tax { id: string; code: string; name: string; kind: string; rate: string; validFrom: string; validTo: string | null; isActive: boolean; isIncludedInPrice: boolean; locData: Record<string, unknown>; version: number }
export interface AuditEntry {
  id: string; at: string; tableName: string; recordId: string; action: 'insert' | 'update' | 'delete';
  oldValues: Record<string, unknown> | null; newValues: Record<string, unknown> | null; changedFields: string[] | null;
  userId: string | null; userName: string | null;
}
