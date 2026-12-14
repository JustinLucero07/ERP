import type { z } from 'zod';
import type { EventHandler } from './events.js';
import type { PortToken } from './ports.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ClassRef<T = unknown> = new (...args: any[]) => T;

export type ModuleKind = 'core' | 'module' | 'vertical' | 'localization' | 'integration';
export type SubscriptionMode = 'sync' | 'async';

export interface SubscriptionDef {
  event: string;
  handler: ClassRef<EventHandler<never>>;
  /** sync: same DB transaction as the publisher; async: after commit, via outbox + queue */
  mode: SubscriptionMode;
}

export interface MenuItem {
  id: string;
  /** i18n key */
  label: string;
  icon?: string;
  route?: string;
  permission?: string;
  children?: MenuItem[];
}

export interface EntityDef {
  /** <module>.<entity>, also the audited table name */
  code: string;
  label: string;
  customFields?: boolean;
  workflow?: boolean;
  numbering?: boolean;
  audit?: boolean;
}

export interface PortProvision<T = unknown> {
  port: PortToken<T>;
  implementation: ClassRef<T>;
}

// ---------- Phase 7 extension points: reports, dashboard, import, setup wizard, scheduled tasks ----------

export type ColumnType = 'text' | 'number' | 'money' | 'date' | 'boolean';
export interface DatasetField {
  /** column alias produced by the dataset SQL */
  key: string;
  label: string;
  type: ColumnType;
  /** default aggregate when the report groups (numbers and money) */
  aggregate?: 'sum' | 'avg' | 'min' | 'max';
}
/**
 * A read-only source for the report builder. `sql` is a full SELECT written by the module whose column aliases are the field
 * keys; it runs with the company's row-level security, so it never filters by company itself.
 */
export interface DatasetDef {
  code: string;
  label: string;
  description?: string;
  permission: string;
  sql: string;
  fields: DatasetField[];
  /** date field used by default for relative period filters */
  dateField?: string;
}

export type WidgetData =
  | { kind: 'kpi'; value: number | null; format: 'money' | 'number' | 'pct'; previous?: number | null; caption?: string; link?: string }
  | { kind: 'series'; format: 'money' | 'number'; points: Array<{ label: string; value: number }>; link?: string }
  | { kind: 'table'; columns: Array<{ key: string; label: string; type: ColumnType }>; rows: Array<Record<string, unknown>>; link?: string }
  | { kind: 'list'; items: Array<{ label: string; value?: string; tone?: 'neutral' | 'ok' | 'warn' | 'danger'; link?: string }>; empty?: string; link?: string };
export interface WidgetProvider { load(): Promise<WidgetData> }
export interface WidgetDef {
  code: string;
  label: string;
  permission: string;
  size?: 'sm' | 'md' | 'lg';
  /** lower first */
  order?: number;
  provider: ClassRef<WidgetProvider>;
}

/**
 * Read-only tool the AI assistant may call (function calling). It runs with the permissions and the company of the
 * user who is chatting; the result is plain data the model summarizes. Tools never write.
 */
export interface AssistantToolParameter { type: 'string' | 'number' | 'boolean'; description: string; enum?: string[]; required?: boolean }
export interface AssistantToolHandler { run(args: Record<string, unknown>): Promise<unknown> }
export interface AssistantToolDef {
  /** module-prefixed, snake case after the dot, e.g. "sales.customer_balance" */
  code: string;
  /** when the model should use it (Spanish, one or two sentences) */
  description: string;
  permission: string;
  parameters: Record<string, AssistantToolParameter>;
  handler: ClassRef<AssistantToolHandler>;
}

export interface ImportColumn {
  key: string;
  header: string;
  type: 'text' | 'number' | 'date' | 'boolean' | 'enum';
  required?: boolean;
  /** allowed values for enum columns (compared case- and accent-insensitively) */
  options?: string[];
  example?: string;
  help?: string;
}
export interface ImportParam { key: string; label: string; type: 'date' | 'text' | 'enum'; required?: boolean; options?: Array<{ value: string; label: string }> }
export interface ImportUnit { lines: number[]; rows: Array<Record<string, unknown>> }
/** Imports one unit (a row, or the rows that share the grouping column) with the module's own services; throws to reject it. */
export interface ImportHandler { importUnit(unit: ImportUnit, params: Record<string, string>): Promise<void> }
export interface ImporterDef {
  code: string;
  label: string;
  description?: string;
  permission: string;
  columns: ImportColumn[];
  params?: ImportParam[];
  /** 'row' (default), a column key whose equal values form one unit, or 'all' (the whole file is one unit) */
  unit?: 'row' | 'all' | { by: string };
  order?: number;
  /** opened from a document screen that passes the parameters (e.g. the count being entered); hidden from the general list */
  contextual?: boolean;
  handler: ClassRef<ImportHandler>;
}

/** Loads example data for a business profile right after the company is created (runs in that company). */
export interface SampleDataProvider { load(): Promise<void> }
export interface BusinessProfile {
  code: string;
  label: string;
  description: string;
  icon?: string;
  /** modules to enable (those not installed are ignored) */
  modules: string[];
  /** example data loaders, executed in module dependency order */
  sample?: ClassRef<SampleDataProvider>;
  order?: number;
}

export interface ScheduledTask { run(): Promise<void> }
export interface ScheduledTaskDef { code: string; everySeconds: number; handler: ClassRef<ScheduledTask> }

export interface ModuleManifest {
  code: string;
  kind: ModuleKind;
  version: string;
  /** i18n key or plain label */
  label: string;
  /** codes of required modules; suffix `?` marks an optional dependency */
  dependsOn?: string[];
  /** for kind=localization: the code companies reference in company.localization_code */
  localizationCode?: string;
  entities?: EntityDef[];
  events?: { publishes?: string[]; subscribes?: SubscriptionDef[] };
  provides?: PortProvision[];
  permissions?: string[];
  /** Party role codes this package introduces (e.g. a clinic vertical adds `patient`). */
  partyRoles?: string[];
  menus?: MenuItem[];
  /** Per-company settings schema (company_module.settings). */
  settings?: z.ZodType;
  /** Absolute path to the folder with versioned SQL migrations. */
  migrationsDir?: string;
  /** NestJS module class with the providers/controllers of this package. */
  nestModule?: ClassRef;
  /** When true the module is enabled for every company and cannot be disabled. */
  alwaysEnabled?: boolean;
  /** Report builder sources. */
  datasets?: DatasetDef[];
  /** Dashboard indicators. */
  widgets?: WidgetDef[];
  /** Excel importers. */
  importers?: ImporterDef[];
  /** Business types offered by the setup wizard. */
  businessProfiles?: BusinessProfile[];
  /** Periodic tasks run by the worker. */
  scheduled?: ScheduledTaskDef[];
  /** Read-only tools for the AI assistant. */
  assistantTools?: AssistantToolDef[];
}

const CODE_RE = /^[a-z][a-z0-9_-]*$/;
const PERMISSION_RE = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){2}$/;

export function defineModule(manifest: ModuleManifest): ModuleManifest {
  if (!CODE_RE.test(manifest.code)) throw new Error(`Invalid module code "${manifest.code}"`);
  for (const p of manifest.permissions ?? []) {
    if (!PERMISSION_RE.test(p)) throw new Error(`Invalid permission "${p}" in module ${manifest.code} (expected module.resource.action)`);
  }
  const own = (kind: string, code: string, permission?: string) => {
    if (!code.startsWith(`${manifest.code.replace(/-/g, '_')}.`) && !code.startsWith(`${manifest.code}.`)) {
      throw new Error(`${kind} "${code}" of module ${manifest.code} must be prefixed with the module code`);
    }
    if (permission !== undefined && !PERMISSION_RE.test(permission)) throw new Error(`Invalid permission "${permission}" in ${kind} ${code}`);
  };
  for (const d of manifest.datasets ?? []) {
    own('Dataset', d.code, d.permission);
    if (!d.fields.length) throw new Error(`Dataset ${d.code} has no fields`);
    for (const f of d.fields) if (!/^[a-z][a-zA-Z0-9_]*$/.test(f.key)) throw new Error(`Invalid field key "${f.key}" in dataset ${d.code}`);
    if (d.dateField && !d.fields.some((f) => f.key === d.dateField && f.type === 'date')) throw new Error(`Dataset ${d.code}: dateField must be a date field`);
  }
  for (const w of manifest.widgets ?? []) own('Widget', w.code, w.permission);
  for (const i of manifest.importers ?? []) {
    own('Importer', i.code, i.permission);
    const by = typeof i.unit === 'object' ? i.unit.by : null;
    if (by && !i.columns.some((c) => c.key === by)) throw new Error(`Importer ${i.code} groups by an unknown column`);
  }
  for (const t of manifest.scheduled ?? []) own('Scheduled task', t.code);
  for (const t of manifest.assistantTools ?? []) {
    own('Assistant tool', t.code, t.permission);
    if (!/^[a-z][a-z0-9_-]*\.[a-z][a-z0-9_]*$/.test(t.code)) throw new Error(`Invalid assistant tool code "${t.code}"`);
    for (const k of Object.keys(t.parameters)) if (!/^[a-z][a-zA-Z0-9_]*$/.test(k)) throw new Error(`Invalid parameter "${k}" in assistant tool ${t.code}`);
  }
  if (manifest.kind === 'localization' && !manifest.localizationCode) {
    throw new Error(`Localization module ${manifest.code} must declare localizationCode`);
  }
  return manifest;
}

export const requiredDependencies = (m: ModuleManifest): string[] =>
  (m.dependsOn ?? []).filter((d) => !d.endsWith('?'));
