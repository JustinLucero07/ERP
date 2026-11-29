import type { ClassRef, EventHandler, MenuItem, ModuleManifest, PortToken, SubscriptionMode } from '@erp/module-sdk';
import { requiredDependencies } from '@erp/module-sdk';

export interface RegisteredSubscriber {
  /** Stable name used for idempotency and job ids: <module>.<HandlerClass> */
  name: string;
  moduleCode: string;
  event: string;
  mode: SubscriptionMode;
  handler: ClassRef<EventHandler<never>>;
}

/**
 * Immutable catalog of the packages installed in this deployment (built from their manifests at boot).
 * Pure: no I/O, no Nest. Validates dependencies and detects cycles.
 */
export class ModuleRegistry {
  private readonly byCode = new Map<string, ModuleManifest>();
  private readonly ordered: ModuleManifest[];
  private readonly subscribersByEvent = new Map<string, RegisteredSubscriber[]>();
  private readonly subscribersByName = new Map<string, RegisteredSubscriber>();

  constructor(manifests: ModuleManifest[]) {
    for (const m of manifests) {
      if (this.byCode.has(m.code)) throw new Error(`Module "${m.code}" registered twice`);
      this.byCode.set(m.code, m);
    }
    for (const m of manifests) {
      for (const dep of requiredDependencies(m)) {
        if (!this.byCode.has(dep)) throw new Error(`Module "${m.code}" requires "${dep}", which is not installed`);
      }
    }
    this.ordered = this.topologicalOrder();
    for (const m of this.ordered) {
      for (const s of m.events?.subscribes ?? []) {
        const sub: RegisteredSubscriber = { name: `${m.code}.${s.handler.name}`, moduleCode: m.code, event: s.event, mode: s.mode, handler: s.handler };
        if (this.subscribersByName.has(sub.name)) throw new Error(`Subscriber ${sub.name} declared twice`);
        this.subscribersByName.set(sub.name, sub);
        const list = this.subscribersByEvent.get(s.event) ?? [];
        list.push(sub);
        this.subscribersByEvent.set(s.event, list);
      }
    }
  }

  /** Manifests in dependency order (dependencies first). */
  get all(): readonly ModuleManifest[] {
    return this.ordered;
  }

  has(code: string): boolean {
    return this.byCode.has(code);
  }

  get(code: string): ModuleManifest {
    const m = this.byCode.get(code);
    if (!m) throw new Error(`Module "${code}" is not installed`);
    return m;
  }

  /** Modules that are mandatory for every company. */
  get alwaysEnabled(): string[] {
    return this.ordered.filter((m) => m.alwaysEnabled).map((m) => m.code);
  }

  /** Subscribers of an event type, including wildcard (`*`) subscribers. */
  subscribers(event: string, mode: SubscriptionMode): RegisteredSubscriber[] {
    return [...(this.subscribersByEvent.get(event) ?? []), ...(this.subscribersByEvent.get('*') ?? [])].filter((s) => s.mode === mode);
  }

  subscriber(name: string): RegisteredSubscriber | undefined {
    return this.subscribersByName.get(name);
  }

  /** Installed modules whose required dependencies include `code`. */
  dependents(code: string): string[] {
    return this.ordered.filter((m) => requiredDependencies(m).includes(code)).map((m) => m.code);
  }

  localization(localizationCode: string): ModuleManifest | undefined {
    return this.ordered.find((m) => m.kind === 'localization' && m.localizationCode === localizationCode);
  }

  /** Implementation class for a port: the company's localization wins, otherwise a non-localization provider. */
  portImplementation<T>(port: PortToken<T>, localizationCode: string | null): ClassRef<T> | undefined {
    const find = (m: ModuleManifest | undefined) => m?.provides?.find((p) => p.port.name === port.name)?.implementation as ClassRef<T> | undefined;
    const fromLocalization = localizationCode ? find(this.localization(localizationCode)) : undefined;
    if (fromLocalization) return fromLocalization;
    for (const m of this.ordered) {
      if (m.kind === 'localization') continue;
      const impl = find(m);
      if (impl) return impl;
    }
    return undefined;
  }

  permissions(): Array<{ code: string; moduleCode: string }> {
    return this.ordered.flatMap((m) => (m.permissions ?? []).map((code) => ({ code, moduleCode: m.code })));
  }

  partyRoles(enabledModules?: Set<string>): string[] {
    return [...new Set(this.ordered.filter((m) => !enabledModules || enabledModules.has(m.code)).flatMap((m) => m.partyRoles ?? []))];
  }

  menus(): Array<MenuItem & { moduleCode: string }> {
    return this.ordered.flatMap((m) => (m.menus ?? []).map((item) => ({ ...item, moduleCode: m.code })));
  }

  private topologicalOrder(): ModuleManifest[] {
    const result: ModuleManifest[] = [];
    const state = new Map<string, 'visiting' | 'done'>();
    const visit = (m: ModuleManifest, path: string[]) => {
      const s = state.get(m.code);
      if (s === 'done') return;
      if (s === 'visiting') throw new Error(`Dependency cycle: ${[...path, m.code].join(' -> ')}`);
      state.set(m.code, 'visiting');
      for (const dep of m.dependsOn ?? []) {
        const depManifest = this.byCode.get(dep.replace(/\?$/, ''));
        if (depManifest) visit(depManifest, [...path, m.code]);
      }
      state.set(m.code, 'done');
      result.push(m);
    };
    for (const m of this.byCode.values()) visit(m, []);
    return result;
  }
}
