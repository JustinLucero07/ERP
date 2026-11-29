import { Injectable } from '@nestjs/common';
import type { IdType, TaxIdValidationResult, TaxIdValidator } from '../contracts/ports.js';

/** Fallback when the company has no localization: only normalizes and checks it is not empty. */
@Injectable()
export class GenericTaxIdValidator implements TaxIdValidator {
  validate(idType: IdType, idNumber: string): TaxIdValidationResult {
    const normalized = idType === 'passport' || idType === 'foreign_id'
      ? idNumber.trim().toUpperCase()
      : idNumber.replace(/[\s.-]/g, '').toUpperCase();
    if (!normalized) return { valid: false, normalized, message: 'La identificación es obligatoria', warnings: [] };
    return { valid: true, normalized, warnings: [] };
  }
}
