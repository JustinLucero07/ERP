import { Injectable } from '@nestjs/common';
import { CompanyCreated, FinanceService } from '@erp/core';
import type { DomainEvent, EventHandler, EventPayload } from '@erp/module-sdk';

type Payload = EventPayload<typeof CompanyCreated>;

/** SRI tariff codes (tabla 17 de la ficha técnica de comprobantes electrónicos). */
const EC_VAT_TAXES = [
  { code: 'IVA15', name: 'IVA 15%', rate: '15', sriRateCode: '4', validFrom: '2024-04-01' },
  { code: 'IVA5', name: 'IVA 5%', rate: '5', sriRateCode: '5', validFrom: '2024-04-01' },
  { code: 'IVA0', name: 'IVA 0%', rate: '0', sriRateCode: '0', validFrom: '2000-01-01' },
  { code: 'IVA_NO_OBJETO', name: 'No objeto de IVA', rate: '0', sriRateCode: '6', validFrom: '2000-01-01' },
  { code: 'IVA_EXENTO', name: 'Exento de IVA', rate: '0', sriRateCode: '7', validFrom: '2000-01-01' },
];

/**
 * Sync subscriber of core.company.created: seeds Ecuadorian VAT taxes in the same transaction as the company.
 * Uses the public FinanceService of core (never writes core tables directly).
 */
@Injectable()
export class SeedEcuadorCompanyHandler implements EventHandler<Payload> {
  constructor(private readonly finance: FinanceService) {}

  async handle(event: DomainEvent<Payload>): Promise<void> {
    if (event.payload.localizationCode !== 'ec') return;
    for (const t of EC_VAT_TAXES) {
      await this.finance.createTax({
        code: t.code, name: t.name, kind: 'vat', rate: t.rate, validFrom: t.validFrom,
        locData: { sri: { codigo: '2', codigoPorcentaje: t.sriRateCode } },
      });
    }
  }
}
