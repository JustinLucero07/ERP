import { describe, expect, it } from 'vitest';
import { evaluate, matches, validateLogic } from './jsonlogic.js';

const data = {
  total: '1500.50', kind: 'organization', roles: ['customer', 'supplier'], email: null, tags: [],
  custom: { iso_certified: true, category: 'A' }, lines: [{ qty: 2 }, { qty: 0 }], date: '2026-03-15',
};

describe('JsonLogic subset', () => {
  it('reads nested vars with defaults', () => {
    expect(evaluate({ var: 'custom.category' }, data)).toBe('A');
    expect(evaluate({ var: ['custom.missing', 'x'] }, data)).toBe('x');
    expect(evaluate({ var: 'roles.1' }, data)).toBe('supplier');
  });

  it('compares decimal strings numerically', () => {
    expect(matches({ '>': [{ var: 'total' }, 1000] }, data)).toBe(true);
    expect(matches({ '<=': [{ var: 'total' }, '1500.5'] }, data)).toBe(true);
    expect(matches({ '==': [{ var: 'total' }, 1500.5] }, data)).toBe(true);
    expect(matches({ '<': [1000, { var: 'total' }, 2000] }, data)).toBe(true);
  });

  it('compares ISO dates lexicographically', () => {
    expect(matches({ '>=': [{ var: 'date' }, '2026-01-01'] }, data)).toBe(true);
  });

  it('supports membership, logic and missing', () => {
    expect(matches({ in: ['supplier', { var: 'roles' }] }, data)).toBe(true);
    expect(matches({ and: [{ in: ['supplier', { var: 'roles' }] }, { '!': { var: 'email' } }] }, data)).toBe(true);
    expect(matches({ or: [false, { '==': [{ var: 'kind' }, 'person'] }] }, data)).toBe(false);
    expect(evaluate({ missing: ['email', 'kind', 'custom.category'] }, data)).toEqual(['email']);
    expect(matches({ '!!': { var: 'tags' } }, data)).toBe(false);
  });

  it('supports arithmetic, if and quantifiers', () => {
    expect(evaluate({ '*': [{ var: 'total' }, 2] }, data)).toBe(3001);
    expect(evaluate({ if: [{ '>': [{ var: 'total' }, 5000] }, 'high', { '>': [{ var: 'total' }, 1000] }, 'mid', 'low'] }, data)).toBe('mid');
    expect(matches({ some: [{ var: 'lines' }, { '==': [{ var: 'qty' }, 0] }] }, data)).toBe(true);
    expect(matches({ all: [{ var: 'lines' }, { '>': [{ var: 'qty' }, 0] }] }, data)).toBe(false);
    expect(() => evaluate({ '/': [1, 0] }, data)).toThrow(/cero/);
  });

  it('treats a null condition as always true', () => {
    expect(matches(null, data)).toBe(true);
  });

  it('blocks prototype access and unknown operators', () => {
    expect(() => evaluate({ var: '__proto__.polluted' }, data)).toThrow(/no permitida/);
    expect(evaluate({ var: 'toString' }, data)).toBeNull();
    expect(() => evaluate({ eval: 'x' }, data)).toThrow(/no soportado/);
    expect(validateLogic({ and: [{ var: 'constructor.name' }] })).toEqual(['Ruta no permitida: constructor.name']);
    expect(validateLogic({ and: [{ '>': [{ var: 'total' }, 1] }] })).toEqual([]);
    expect(validateLogic({ a: 1, b: 2 })).toHaveLength(1);
  });
});
