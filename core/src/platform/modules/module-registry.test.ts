import { describe, expect, it } from 'vitest';
import { defineModule, definePort, type EventHandler } from '@erp/module-sdk';
import { ModuleRegistry } from './module-registry.js';

class H1 implements EventHandler { async handle() {} }
class H2 implements EventHandler { async handle() {} }
class GenericImpl {}
class EcImpl {}
const Port = definePort<object>('test.Port');

const core = defineModule({ code: 'core', kind: 'core', version: '1', label: 'core', alwaysEnabled: true, provides: [{ port: Port, implementation: GenericImpl }], partyRoles: ['customer'] });
const inventory = defineModule({ code: 'inventory', kind: 'module', version: '1', label: 'inv', dependsOn: ['core'], permissions: ['inventory.stock.read'] });
const mfg = defineModule({
  code: 'manufacturing', kind: 'vertical', version: '1', label: 'mfg', dependsOn: ['inventory', 'accounting?'],
  events: { subscribes: [{ event: 'inventory.stock.moved', handler: H1, mode: 'sync' }, { event: 'inventory.stock.moved', handler: H2, mode: 'async' }] },
  partyRoles: ['patient'],
});
const ec = defineModule({ code: 'loc-ec', kind: 'localization', localizationCode: 'ec', version: '1', label: 'ec', provides: [{ port: Port, implementation: EcImpl }] });

describe('ModuleRegistry', () => {
  it('orders modules by dependency regardless of input order', () => {
    const r = new ModuleRegistry([mfg, ec, inventory, core]);
    const order = r.all.map((m) => m.code);
    expect(order.indexOf('core')).toBeLessThan(order.indexOf('inventory'));
    expect(order.indexOf('inventory')).toBeLessThan(order.indexOf('manufacturing'));
  });

  it('fails fast when a required dependency is missing (optional ones are fine)', () => {
    expect(() => new ModuleRegistry([core, mfg])).toThrow(/requires "inventory"/);
    expect(() => new ModuleRegistry([core, inventory, mfg])).not.toThrow();
  });

  it('detects dependency cycles', () => {
    const a = defineModule({ code: 'a', kind: 'module', version: '1', label: 'a', dependsOn: ['b'] });
    const b = defineModule({ code: 'b', kind: 'module', version: '1', label: 'b', dependsOn: ['a'] });
    expect(() => new ModuleRegistry([a, b])).toThrow(/cycle/);
  });

  it('indexes subscribers by event and mode with stable names', () => {
    const r = new ModuleRegistry([core, inventory, mfg]);
    expect(r.subscribers('inventory.stock.moved', 'sync').map((s) => s.name)).toEqual(['manufacturing.H1']);
    expect(r.subscribers('inventory.stock.moved', 'async').map((s) => s.name)).toEqual(['manufacturing.H2']);
    expect(r.subscriber('manufacturing.H2')?.handler).toBe(H2);
  });

  it('resolves ports: localization of the company first, generic otherwise', () => {
    const r = new ModuleRegistry([core, ec]);
    expect(r.portImplementation(Port, 'ec')).toBe(EcImpl);
    expect(r.portImplementation(Port, null)).toBe(GenericImpl);
    expect(r.portImplementation(Port, 'pe')).toBe(GenericImpl);
  });

  it('collects party roles of enabled modules and dependents', () => {
    const r = new ModuleRegistry([core, inventory, mfg]);
    expect(r.partyRoles(new Set(['core']))).toEqual(['customer']);
    expect(r.partyRoles()).toEqual(['customer', 'patient']);
    expect(r.dependents('inventory')).toEqual(['manufacturing']);
  });

  it('rejects malformed permission codes in manifests', () => {
    expect(() => defineModule({ code: 'x', kind: 'module', version: '1', label: 'x', permissions: ['bad'] })).toThrow(/Invalid permission/);
  });
});
