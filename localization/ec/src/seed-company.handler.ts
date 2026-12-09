import { Injectable } from '@nestjs/common';
import { CompanyCreated, CustomFieldsService, DbService, FinanceService } from '@erp/core';
import type { DomainEvent, EventHandler, EventPayload } from '@erp/module-sdk';
import { EdocumentsService } from './application/edocuments.service.js';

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
 * Withholding taxes (retenciones). Income tax codes and rates: tabla 3.10 del catálogo ATS (vigente desde 06/08/2026);
 * VAT withholding codes: tabla 21. Rates are data and can be edited or extended in Configuración → Impuestos.
 */
const EC_WITHHOLDINGS: Array<{ code: string; name: string; kind: 'withholding_income' | 'withholding_vat'; rate: string; sriCode: string }> = [
  { code: 'RET-303', name: 'Renta 10% honorarios profesionales', kind: 'withholding_income', rate: '10', sriCode: '303' },
  { code: 'RET-303A', name: 'Renta 5% servicios profesionales prestados por sociedades', kind: 'withholding_income', rate: '5', sriCode: '303A' },
  { code: 'RET-304', name: 'Renta 10% servicios predomina el intelecto', kind: 'withholding_income', rate: '10', sriCode: '304' },
  { code: 'RET-307', name: 'Renta 3% servicios predomina la mano de obra', kind: 'withholding_income', rate: '3', sriCode: '307' },
  { code: 'RET-309', name: 'Renta 3% medios de comunicación y agencias de publicidad', kind: 'withholding_income', rate: '3', sriCode: '309' },
  { code: 'RET-310', name: 'Renta 1% transporte privado de pasajeros o de carga', kind: 'withholding_income', rate: '1', sriCode: '310' },
  { code: 'RET-311', name: 'Renta 3% pagos a través de liquidación de compra', kind: 'withholding_income', rate: '3', sriCode: '311' },
  { code: 'RET-312', name: 'Renta 2% transferencia de bienes muebles', kind: 'withholding_income', rate: '2', sriCode: '312' },
  { code: 'RET-312A', name: 'Renta 1% compras al productor (bioacuático, forestal)', kind: 'withholding_income', rate: '1', sriCode: '312A' },
  { code: 'RET-319', name: 'Renta 2% arrendamiento mercantil', kind: 'withholding_income', rate: '2', sriCode: '319' },
  { code: 'RET-320', name: 'Renta 10% arrendamiento de inmuebles', kind: 'withholding_income', rate: '10', sriCode: '320' },
  { code: 'RET-322', name: 'Renta 2% seguros y reaseguros', kind: 'withholding_income', rate: '2', sriCode: '322' },
  { code: 'RET-332', name: 'Renta 0% pagos no sujetos a retención', kind: 'withholding_income', rate: '0', sriCode: '332' },
  { code: 'RET-332G', name: 'Renta 0% pagos con tarjeta de crédito', kind: 'withholding_income', rate: '0', sriCode: '332G' },
  { code: 'RET-343', name: 'Renta 1% otras retenciones (incluye RIMPE emprendedores)', kind: 'withholding_income', rate: '1', sriCode: '343' },
  { code: 'RET-343A', name: 'Renta 2% energía eléctrica', kind: 'withholding_income', rate: '2', sriCode: '343A' },
  { code: 'RET-343B', name: 'Renta 2% actividades de construcción', kind: 'withholding_income', rate: '2', sriCode: '343B' },
  { code: 'RET-3440', name: 'Renta 3% otras retenciones', kind: 'withholding_income', rate: '3', sriCode: '3440' },
  { code: 'RET-3482', name: 'Renta 5% comisiones a sociedades', kind: 'withholding_income', rate: '5', sriCode: '3482' },
  { code: 'RIVA-10', name: 'Retención IVA 10%', kind: 'withholding_vat', rate: '10', sriCode: '9' },
  { code: 'RIVA-20', name: 'Retención IVA 20%', kind: 'withholding_vat', rate: '20', sriCode: '10' },
  { code: 'RIVA-30', name: 'Retención IVA 30%', kind: 'withholding_vat', rate: '30', sriCode: '1' },
  { code: 'RIVA-50', name: 'Retención IVA 50%', kind: 'withholding_vat', rate: '50', sriCode: '11' },
  { code: 'RIVA-70', name: 'Retención IVA 70%', kind: 'withholding_vat', rate: '70', sriCode: '2' },
  { code: 'RIVA-100', name: 'Retención IVA 100%', kind: 'withholding_vat', rate: '100', sriCode: '3' },
];

/**
 * Sync subscriber of core.company.created: seeds Ecuadorian VAT taxes in the same transaction as the company.
 * Uses the public FinanceService of core (never writes core tables directly).
 */
@Injectable()
export class SeedEcuadorCompanyHandler implements EventHandler<Payload> {
  constructor(private readonly finance: FinanceService, private readonly edocs: EdocumentsService, private readonly customFields: CustomFieldsService, private readonly db: DbService) {}

  async handle(event: DomainEvent<Payload>): Promise<void> {
    if (event.payload.localizationCode !== 'ec') return;
    for (const t of EC_VAT_TAXES) {
      await this.finance.createTax({
        // ICE (excise) is part of the VAT base in Ecuador
        code: t.code, name: t.name, kind: 'vat', rate: t.rate, validFrom: t.validFrom, calcBase: 'subtotal_plus_excise',
        locData: { sri: { codigo: '2', codigoPorcentaje: t.sriRateCode } },
      });
    }
    for (const w of EC_WITHHOLDINGS) {
      await this.finance.createTax({
        code: w.code, name: w.name, kind: w.kind, rate: w.rate, calcBase: w.kind === 'withholding_vat' ? 'tax_amount' : 'subtotal',
        locData: { sri: { codigo: w.kind === 'withholding_vat' ? '2' : '1', codigoRetencion: w.sriCode } },
      });
    }
    // <codigoAuxiliar> required for construction materials and commercial transport (ficha 2.34, anexos 23 y 25)
    // (in a savepoint: without inventory the entity does not exist and the company is still created)
    await this.db.savepoint(() => this.customFields.create({ entity: 'inventory.product', key: 'sri_aux_code', label: { es: 'Código auxiliar SRI', en: 'SRI auxiliary code' },
      type: 'text', validation: { maxLength: 25 }, groupName: 'SRI', sortOrder: 90 })).catch(() => undefined);
    await this.edocs.ensureRideTemplate({ sameTransaction: true });
  }
}
