import { Injectable, Logger } from '@nestjs/common';
import { ParametersService } from '@erp/core';
import { checkRuc } from '../identification.js';

export interface RucInfo {
  ruc: string; valid: boolean; reason: string | null;
  kind: 'person' | 'public_entity' | 'organization' | null;
  found: boolean; source: 'sri' | 'none';
  legalName: string | null; tradeName: string | null; activity: string | null; status: string | null;
  obligadoContabilidad: boolean | null; rimpe: boolean | null; suggestedProfile: string | null; message: string | null;
}

/** Business type suggested from the economic activity (codes of the setup wizard's profiles). */
const PROFILE_HINTS: Array<[RegExp, string]> = [
  [/optic|optometr|lentes|anteojos/, 'optics'],
  [/consultorio|clinic|medic|odontolog|salud|laboratorio clinico/, 'clinic'],
  [/inmobiliari|arrendamiento de (bienes )?inmuebles|alquiler de (locales|viviendas|inmuebles)|bienes raices/, 'real-estate'],
  [/fumigaci|control de plagas|desinfecci|mantenimiento|instalaci|reparaci/, 'field-services'],
  [/fabricaci|elaboraci|produccion|manufactur|industria/, 'manufacturing'],
  [/al por menor|minorista|al por mayor|distribuci|tienda|almacen|ferreter|supermercado/, 'distribution'],
  [/comercio|venta de|compra y venta/, 'commerce'],
  [/servicio|consultor|asesor|profesional|contab|abogad|publicidad|software|informatic/, 'services'],
];
const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
export const suggestProfile = (activity: string | null) => (activity ? PROFILE_HINTS.find(([re]) => re.test(norm(activity)))?.[1] ?? null : null);

/** First non-empty value among several possible field names (the public service is not documented). */
const pick = (o: Record<string, unknown>, ...keys: string[]) => {
  for (const k of keys) { const v = o[k]; if (typeof v === 'string' && v.trim()) return v.trim(); }
  return null;
};
const yes = (v: string | null) => (v === null ? null : /^(si|sí|s|true|1)$/i.test(v));

/**
 * Data of a RUC for the setup wizard: validated locally (check digit) and, when the public lookup answers, completed
 * with the registered name, trade name and activity. The address of the lookup is a parameter (ec.ruc.lookup_url);
 * if it fails or is empty the wizard simply lets the user type the data.
 */
@Injectable()
export class RucLookupService {
  private readonly logger = new Logger('RUC');
  private readonly cache = new Map<string, { at: number; info: RucInfo }>();
  constructor(private readonly params: ParametersService) {}

  async lookup(ruc: string, fetcher: typeof fetch = fetch): Promise<RucInfo> {
    const check = checkRuc(ruc);
    const base: RucInfo = {
      ruc, valid: check.valid, reason: check.reason ?? null, kind: check.kind ?? null, found: false, source: 'none',
      legalName: null, tradeName: null, activity: null, status: null, obligadoContabilidad: null, rimpe: null, suggestedProfile: null, message: null,
    };
    if (!check.valid) return base;
    const hit = this.cache.get(ruc);
    if (hit && Date.now() - hit.at < 86_400_000) return hit.info;
    const template = await this.params.get<string>('ec.ruc', 'lookup_url').catch(() => null);
    if (!template) return { ...base, message: 'La consulta al SRI está desactivada: complete los datos a mano.' };
    try {
      const res = await fetcher(template.replace('{ruc}', ruc), { signal: AbortSignal.timeout(6000), headers: { accept: 'application/json' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as unknown;
      const o = (Array.isArray(body) ? body[0] : body) as Record<string, unknown> | undefined;
      if (!o || typeof o !== 'object') return { ...base, message: 'El SRI no tiene datos de ese RUC.' };
      const activity = pick(o, 'actividadEconomicaPrincipal', 'actividadEconomica', 'actividad');
      const info: RucInfo = {
        ...base, found: true, source: 'sri',
        legalName: pick(o, 'razonSocial', 'nombreRazonSocial', 'nombre'),
        tradeName: pick(o, 'nombreComercial'),
        activity, status: pick(o, 'estadoContribuyenteRuc', 'estadoContribuyente', 'estado'),
        obligadoContabilidad: yes(pick(o, 'obligadoLlevarContabilidad', 'obligado')),
        rimpe: (() => { const r = pick(o, 'regimen', 'tipoRegimen'); return r === null ? null : /rimpe/i.test(r); })(),
        suggestedProfile: suggestProfile(activity),
      };
      this.cache.set(ruc, { at: Date.now(), info });
      return info;
    } catch (e) {
      this.logger.warn(`Consulta de RUC: ${(e as Error).message}`);
      return { ...base, message: 'No se pudo consultar el SRI en este momento: complete los datos a mano.' };
    }
  }
}
