import { describe, expect, it } from 'vitest';
import { type CustomFieldDefLike, validateCustomValues } from './custom-fields.schema.js';

const def = (p: Partial<CustomFieldDefLike> & Pick<CustomFieldDefLike, 'key' | 'type'>): CustomFieldDefLike => ({
  label: { es: p.key }, required: false, options: [], validation: {}, isActive: true, ...p,
});
const defs = [
  def({ key: 'iso', type: 'boolean' }),
  def({ key: 'category', type: 'select', required: true, options: [{ value: 'A', label: 'A' }, { value: 'B', label: 'B' }] }),
  def({ key: 'credit_days', type: 'number', validation: { min: 0, max: 120 } }),
  def({ key: 'limit', type: 'money' }),
  def({ key: 'since', type: 'date' }),
  def({ key: 'sanitary_reg', type: 'text', validation: { pattern: '^[A-Z]{3}-\\d{4}$' } }),
  def({ key: 'old', type: 'text', isActive: false }),
];

describe('custom field validation', () => {
  it('accepts valid values and normalizes money to strings', () => {
    const r = validateCustomValues(defs, { iso: true, category: 'A', credit_days: 30, limit: 1500.5, since: '2026-01-31', sanitary_reg: 'ARC-1234' });
    expect(r.errors).toEqual([]);
    expect(r.value).toMatchObject({ category: 'A', limit: '1500.5' });
  });

  it('reports errors per field path', () => {
    const r = validateCustomValues(defs, { category: 'Z', credit_days: 500, since: '2026-02-30', sanitary_reg: 'x', nope: 1 });
    expect(r.errors.map((e) => e.path).sort()).toEqual(['custom.category', 'custom.credit_days', 'custom.nope', 'custom.sanitary_reg', 'custom.since']);
  });

  it('enforces required fields on the merged record', () => {
    expect(validateCustomValues(defs, {}).errors).toEqual([{ path: 'custom.category', message: 'category es obligatorio' }]);
    expect(validateCustomValues(defs, { iso: false }, { category: 'B' }).errors).toEqual([]);
    expect(validateCustomValues(defs, { category: null }, { category: 'B' }).errors).toHaveLength(1);
  });

  it('keeps values of inactive fields but rejects writing them', () => {
    const r = validateCustomValues(defs, { category: 'A' }, { old: 'legacy' });
    expect(r.value.old).toBe('legacy');
    expect(validateCustomValues(defs, { category: 'A', old: 'x' }).errors[0]?.path).toBe('custom.old');
  });
});
