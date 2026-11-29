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
}

const CODE_RE = /^[a-z][a-z0-9_-]*$/;
const PERMISSION_RE = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){2}$/;

export function defineModule(manifest: ModuleManifest): ModuleManifest {
  if (!CODE_RE.test(manifest.code)) throw new Error(`Invalid module code "${manifest.code}"`);
  for (const p of manifest.permissions ?? []) {
    if (!PERMISSION_RE.test(p)) throw new Error(`Invalid permission "${p}" in module ${manifest.code} (expected module.resource.action)`);
  }
  if (manifest.kind === 'localization' && !manifest.localizationCode) {
    throw new Error(`Localization module ${manifest.code} must declare localizationCode`);
  }
  return manifest;
}

export const requiredDependencies = (m: ModuleManifest): string[] =>
  (m.dependsOn ?? []).filter((d) => !d.endsWith('?'));
