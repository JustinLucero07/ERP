import { Injectable } from '@nestjs/common';
import type { IdType, TaxIdValidationResult, TaxIdValidator } from '@erp/core';
import { checkCedula, checkRuc, FINAL_CONSUMER_ID } from './identification.js';

@Injectable()
export class EcTaxIdValidator implements TaxIdValidator {
  validate(idType: IdType, raw: string): TaxIdValidationResult {
    const normalized = idType === 'passport' || idType === 'foreign_id'
      ? raw.trim().toUpperCase()
      : raw.replace(/[\s.-]/g, '');
    const result = (valid: boolean, message?: string, warnings: string[] = [], detectedKind?: TaxIdValidationResult['detectedKind']) =>
      ({ valid, normalized, message, warnings, detectedKind });

    switch (idType) {
      case 'tax_id': {
        const r = checkRuc(normalized);
        return result(r.valid, r.reason, r.warnings, r.kind);
      }
      case 'national_id': {
        const r = checkCedula(normalized);
        return result(r.valid, r.reason, r.warnings, r.kind);
      }
      case 'final_consumer':
        return normalized === FINAL_CONSUMER_ID
          ? result(true, undefined, [], 'person')
          : result(false, `Consumidor final debe ser ${FINAL_CONSUMER_ID}`);
      case 'passport':
      case 'foreign_id':
        return /^[A-Z0-9]{3,20}$/.test(normalized) ? result(true) : result(false, 'Pasaporte o identificación del exterior inválida');
      default:
        return result(false, 'Tipo de identificación no soportado');
    }
  }
}
