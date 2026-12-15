import { type DatasetAssistant, definePort } from '@erp/module-sdk';

/** Public API of the reporting module: ad-hoc queries over the module datasets, with the caller's permissions. */
export type ReportFilterOp = 'eq' | 'ne' | 'gt' | 'gte' | 'lt' | 'lte' | 'contains' | 'between' | 'in' | 'empty' | 'not_empty' | 'period';
export type ReportPeriod = 'today' | 'this_week' | 'this_month' | 'last_month' | 'this_quarter' | 'this_year' | 'last_year' | 'last_7_days' | 'last_30_days';
export interface ReportQuery {
  dataset: string;
  columns: string[];
  filters: Array<{ field: string; op: ReportFilterOp; value?: unknown; value2?: unknown }>;
  groupBy: Array<{ field: string; bucket?: 'day' | 'month' | 'quarter' | 'year' }>;
  measures: Array<{ field: string; fn: 'sum' | 'avg' | 'min' | 'max' | 'count' | 'distinct' }>;
  sort?: Array<{ key: string; dir: 'asc' | 'desc' }>;
  limit?: number;
  /** without grouping: one row with the measures over every matching record */
  totalsOnly?: boolean;
}
export interface ReportDatasetInfo {
  code: string; label: string; description?: string; module: string; dateField?: string; assistant?: DatasetAssistant;
  fields: Array<{ key: string; label: string; type: string; options?: Array<{ value: string; label: string }> }>;
}
export interface ReportResult {
  columns: Array<{ key: string; label: string; type: string }>;
  rows: Array<Record<string, unknown>>;
  totals: Record<string, unknown> | null;
  truncated: boolean;
}
export interface ReportingQueries {
  /** datasets of the enabled modules the current user may read */
  datasets(): Promise<ReportDatasetInfo[]>;
  run(query: ReportQuery, limit?: number): Promise<ReportResult>;
}
export const ReportingPortToken = definePort<ReportingQueries>('reporting.Queries');
