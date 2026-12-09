import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { APP_CONFIG, coreTables, DbService, SecretBox, type AppConfig } from '@erp/core';
import { DomainError, todayIn } from '@erp/kernel';
import { EcSettings } from '../settings.js';
import type { Issuer } from '../sri/documents.js';
import { readP12, type Certificate } from '../sri/signer.js';
import { certificate } from '../infrastructure/schema.js';

export const EC_MODULE = 'loc-ec';

export function formatAddress(a: Record<string, unknown> | string | null | undefined): string | null {
  if (!a) return null;
  if (typeof a === 'string') return a.trim() || null;
  const parts = ['line1', 'street', 'line2', 'city', 'province', 'state'].map((k) => a[k]).filter((v): v is string => typeof v === 'string' && v.trim() !== '');
  const text = (parts.length ? parts : Object.values(a).filter((v): v is string => typeof v === 'string' && v.trim() !== '')).join(', ');
  return text || null;
}

/** Company-level data the Ecuadorian electronic documents need: settings, issuer identity and signing certificate. */
@Injectable()
export class EcContext {
  readonly secrets: SecretBox;

  constructor(private readonly db: DbService, @Inject(APP_CONFIG) readonly config: AppConfig) {
    this.secrets = new SecretBox(config.SECRETS_KEY);
  }

  settings(): Promise<EcSettings> {
    return this.db.memo(`ec:settings:${this.db.companyId}`, async () => {
      const [row] = await this.db.q.select({ settings: coreTables.companyModule.settings }).from(coreTables.companyModule)
        .where(and(eq(coreTables.companyModule.companyId, this.db.companyId), eq(coreTables.companyModule.moduleCode, EC_MODULE)));
      return EcSettings.parse(row?.settings ?? {});
    });
  }

  /** Today in the company's time zone. */
  async today(): Promise<string> {
    const tz = await this.db.memo(`ec:tz:${this.db.companyId}`, async () => {
      const [c] = await this.db.q.select({ tz: coreTables.company.timezone }).from(coreTables.company).where(eq(coreTables.company.id, this.db.companyId));
      return c?.tz ?? 'America/Guayaquil';
    });
    return todayIn(tz);
  }

  async issuer(): Promise<Issuer> {
    const s = await this.settings();
    const [c] = await this.db.q.select().from(coreTables.company).where(eq(coreTables.company.id, this.db.companyId));
    if (!c) throw new DomainError('NOT_FOUND', 'Empresa no encontrada', 'not_found');
    let headOffice = s.headOfficeAddress;
    if (!headOffice) {
      const [main] = await this.db.q.select({ address: coreTables.branch.address }).from(coreTables.branch)
        .where(and(eq(coreTables.branch.companyId, c.id), isNull(coreTables.branch.deletedAt))).orderBy(asc(coreTables.branch.code)).limit(1);
      headOffice = formatAddress(main?.address);
    }
    const providerRuc = s.softwareProviderRuc || this.config.SRI_SOFTWARE_PROVIDER_RUC || null;
    if (c.taxIdType !== 'tax_id' || !/^\d{13}$/.test(c.taxId)) {
      throw new DomainError('EC_ISSUER_RUC', 'La empresa debe tener un RUC de 13 dígitos para emitir comprobantes electrónicos', 'business_rule');
    }
    return {
      ruc: c.taxId, legalName: c.legalName, tradeName: c.tradeName, headOfficeAddress: headOffice ?? 'S/N',
      environment: s.environment === 'production' ? '2' : '1', obligadoContabilidad: s.obligadoContabilidad,
      contribuyenteEspecial: s.contribuyenteEspecial || null, rimpe: s.rimpe, agenteRetencion: s.agenteRetencion || null,
      granContribuyente: s.granContribuyente || null, softwareProviderRuc: providerRuc && providerRuc !== c.taxId ? providerRuc : null,
    };
  }

  /** Decrypted signing certificate of the company, or null when none was uploaded. */
  async signingCertificate(): Promise<Certificate | null> {
    const [row] = await this.db.q.select().from(certificate).where(eq(certificate.companyId, this.db.companyId));
    if (!row) return null;
    return readP12(this.secrets.open(row.p12Sealed), this.secrets.open(row.passwordSealed).toString('utf8'));
  }
}
