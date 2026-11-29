import { definePort } from '@erp/module-sdk';

export type IdType = 'tax_id' | 'national_id' | 'passport' | 'foreign_id' | 'final_consumer';
export const ID_TYPES: IdType[] = ['tax_id', 'national_id', 'passport', 'foreign_id', 'final_consumer'];

export interface TaxIdValidationResult {
  valid: boolean;
  /** canonical form to store (trimmed, without separators) */
  normalized: string;
  /** what the number says about its holder, when the country encodes it */
  detectedKind?: 'person' | 'organization' | 'public_entity';
  message?: string;
  warnings: string[];
}

/** Validates identification numbers. Each localization implements its own rules (EC: RUC / cédula). */
export interface TaxIdValidator {
  validate(idType: IdType, idNumber: string): TaxIdValidationResult;
}

export const TaxIdValidatorPort = definePort<TaxIdValidator>('core.TaxIdValidator');
