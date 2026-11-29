import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DbService } from '@erp/core';
import { DomainError } from '@erp/kernel';
import { certificate } from '../infrastructure/schema.js';
import { readP12 } from '../sri/signer.js';
import { EcContext } from './ec-context.service.js';

const MAX_P12_BYTES = 64 * 1024;

@Injectable()
export class CertificatesService {
  constructor(private readonly db: DbService, private readonly ec: EcContext) {}

  async get() {
    const [row] = await this.db.q.select({
      subject: certificate.subject, issuer: certificate.issuer, serialNumber: certificate.serialNumber, validFrom: certificate.validFrom,
      validTo: certificate.validTo, uploadedAt: certificate.uploadedAt, uploadedBy: certificate.uploadedBy,
    }).from(certificate).where(eq(certificate.companyId, this.db.companyId));
    if (!row) return null;
    const daysLeft = Math.floor((new Date(row.validTo).getTime() - Date.now()) / 86_400_000);
    return { ...row, daysLeft, expired: daysLeft < 0 };
  }

  /** Validates the .p12 with its password and stores both encrypted. The password is never returned. */
  async upload(input: { p12Base64: string; password: string }) {
    const p12 = Buffer.from(input.p12Base64, 'base64');
    if (p12.length === 0 || p12.length > MAX_P12_BYTES) throw new DomainError('CERT_INVALID', 'Archivo de certificado inválido', 'validation');
    let cert;
    try {
      cert = readP12(p12, input.password);
    } catch (e) {
      throw new DomainError('CERT_INVALID', (e as Error).message, 'validation', { issues: [{ path: 'password', message: (e as Error).message }] });
    }
    if (cert.validTo.getTime() < Date.now()) throw new DomainError('CERT_EXPIRED', `El certificado venció el ${cert.validTo.toISOString().slice(0, 10)}`, 'business_rule');
    const values = {
      subject: cert.subject, issuer: cert.issuerName, serialNumber: cert.serialNumber, validFrom: cert.validFrom.toISOString(), validTo: cert.validTo.toISOString(),
      p12Sealed: this.ec.secrets.seal(p12), passwordSealed: this.ec.secrets.seal(input.password), uploadedAt: new Date().toISOString(), uploadedBy: this.db.ctx.userId,
    };
    await this.db.q.insert(certificate).values({ companyId: this.db.companyId, ...values })
      .onConflictDoUpdate({ target: certificate.companyId, set: values });
    return this.get();
  }
}
