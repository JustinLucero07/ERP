import { describe, expect, it } from 'vitest';
import type { Section } from '../infrastructure/schema.js';
import { ageAt, freeSlots, withinSchedule } from './agenda.js';
import { numericValues, validateRefraction, validateTemplate, validateValues } from './clinical.js';

const tpl: Section[] = [
  { key: 'anamnesis', title: 'Anamnesis', fields: [{ key: 'reason', label: 'Motivo', type: 'textarea', required: true }, { key: 'uses_glasses', label: 'Usa lentes', type: 'boolean' }] },
  { key: 'exam', title: 'Examen', fields: [
    { key: 'iop', label: 'Presión intraocular', type: 'number', unit: 'mmHg', min: 5, max: 60 },
    { key: 'rx', label: 'Refracción', type: 'refraction', required: true },
    { key: 'vitals', label: 'Signos vitales', type: 'vitals' },
    { key: 'eye_dominance', label: 'Ojo dominante', type: 'select', options: ['OD', 'OI'] },
  ] },
];

describe('clinical record templates', () => {
  it('accepts a well-formed template and rejects duplicates and selects without options', () => {
    expect(validateTemplate(tpl)).toEqual([]);
    const bad = validateTemplate([{ key: 'a', title: 'A', fields: [{ key: 'x', label: 'X', type: 'select' }, { key: 'x', label: 'X2', type: 'text' }] }]);
    expect(bad.map((i) => i.message)).toEqual(['X: indique las opciones', 'Campo repetido: x']);
  });

  it('lets drafts be incomplete but requires mandatory fields to sign', () => {
    expect(validateValues(tpl, { reason: 'Visión borrosa' }, { final: false })).toEqual([]);
    expect(validateValues(tpl, { reason: 'Visión borrosa' }, { final: true }).map((i) => i.path)).toEqual(['values.rx']);
  });

  it('validates types, ranges and unknown keys', () => {
    const issues = validateValues(tpl, { reason: 'x', iop: 90, eye_dominance: 'Ambos', uses_glasses: 'si', foo: 1, vitals: { systolic: 500 } }, { final: false });
    expect(issues.map((i) => i.path).sort()).toEqual(['values.eye_dominance', 'values.foo', 'values.iop', 'values.uses_glasses', 'values.vitals.systolic']);
  });

  it('validates optical prescriptions: quarter diopters, axis with cylinder, pupillary distance', () => {
    expect(validateRefraction({ od: { sphere: '-1.75', cylinder: '-0.50', axis: '180' }, oi: { sphere: '-2.00' }, pd: '63' }, 'rx')).toEqual([]);
    const issues = validateRefraction({ od: { sphere: '-1.30', cylinder: '-0.75' }, oi: { sphere: '+40' }, pd: '20' }, 'rx');
    expect(issues.map((i) => i.path)).toEqual(['rx.od.sphere', 'rx.od.axis', 'rx.oi.sphere', 'rx.pd']);
  });

  it('extracts numeric measurements for the evolution chart', () => {
    const m = numericValues(tpl, { iop: 14, rx: { od: { sphere: '-1.75' }, oi: { sphere: '-2' } }, vitals: { weight: '70.5' } });
    expect(m.map((x) => [x.label, x.value])).toEqual([['Presión intraocular', 14], ['Esfera OD', -1.75], ['Esfera OI', -2], ['Peso', 70.5]]);
  });
});

describe('agenda', () => {
  const blocks = [{ weekday: 1, startTime: '09:00', endTime: '10:00' }, { weekday: 1, startTime: '14:00', endTime: '15:00' }];
  const tz = 'America/Guayaquil';
  it('offers free slots inside the working blocks, skipping booked ones', () => {
    // 2026-12-07 is a Monday; 09:30–10:00 local (14:30–15:00 UTC) is taken
    const slots = freeSlots(blocks, '2026-12-07', 30, [{ start: '2026-12-07T14:30:00.000Z', end: '2026-12-07T15:00:00.000Z' }], tz);
    expect(slots.map((s) => s.start)).toEqual(['2026-12-07T14:00:00.000Z', '2026-12-07T19:00:00.000Z', '2026-12-07T19:15:00.000Z', '2026-12-07T19:30:00.000Z']);
    expect(freeSlots(blocks, '2026-12-08', 30, [], tz)).toEqual([]); // Tuesday: no schedule
  });
  it('checks that an appointment fits the schedule', () => {
    expect(withinSchedule(blocks, '2026-12-07', { start: '2026-12-07T14:00:00.000Z', end: '2026-12-07T14:30:00.000Z' }, tz)).toBe(true);
    expect(withinSchedule(blocks, '2026-12-07', { start: '2026-12-07T14:45:00.000Z', end: '2026-12-07T15:15:00.000Z' }, tz)).toBe(false);
  });
  it('computes age', () => { expect(ageAt('1990-12-08', '2026-12-07')).toBe(35); expect(ageAt('1990-12-07', '2026-12-07')).toBe(36); });
});
