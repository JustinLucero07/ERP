import { describe, expect, it } from 'vitest';
import type { ParametersService } from '@erp/core';
import { RucLookupService, suggestProfile } from './ruc-lookup.service.js';

const params = (url: string | null) => ({ get: async () => url }) as unknown as ParametersService;
const answer = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch;

describe('RUC lookup', () => {
  it('suggests the business type from the economic activity', () => {
    expect(suggestProfile('VENTA AL POR MENOR DE ARTÍCULOS DE ÓPTICA')).toBe('optics');
    expect(suggestProfile('Actividades de fumigación y control de plagas')).toBe('field-services');
    expect(suggestProfile('ACTIVIDADES DE COMPRA, VENTA, ALQUILER Y EXPLOTACIÓN DE BIENES INMUEBLES PROPIOS. ARRENDAMIENTO DE INMUEBLES')).toBe('real-estate');
    expect(suggestProfile('FABRICACIÓN DE JABONES Y DETERGENTES')).toBe('manufacturing');
    expect(suggestProfile('ACTIVIDADES DE CONSULTORÍA INFORMÁTICA')).toBe('services');
    expect(suggestProfile(null)).toBeNull();
  });

  it('maps the public data and validates the RUC first', async () => {
    const svc = new RucLookupService(params('http://sri/{ruc}'));
    const r = await svc.lookup('1792718309001', answer([{ razonSocial: 'DEMO S.A.', actividadEconomicaPrincipal: 'FABRICACIÓN DE DETERGENTES', obligadoLlevarContabilidad: 'SI', regimen: 'GENERAL' }]));
    expect(r).toMatchObject({ found: true, legalName: 'DEMO S.A.', obligadoContabilidad: true, rimpe: false, suggestedProfile: 'manufacturing', kind: 'organization' });
    expect((await svc.lookup('123', answer([]))).valid).toBe(false);
  });

  it('never breaks the wizard: no service, errors or empty answers become a message', async () => {
    expect((await new RucLookupService(params(null)).lookup('1792718309001')).message).toMatch(/desactivada/);
    expect((await new RucLookupService(params('http://sri/{ruc}')).lookup('1792718309001', answer({}, 500))).message).toMatch(/No se pudo consultar/);
    const failing = (async () => { throw new Error('timeout'); }) as unknown as typeof fetch;
    expect((await new RucLookupService(params('http://sri/{ruc}')).lookup('1793842062001', failing))).toMatchObject({ found: false, valid: true });
  });
});
