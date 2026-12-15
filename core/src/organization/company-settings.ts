import { z } from 'zod';

/** Core per-company parameters (company.settings). Modules keep theirs in company_module.settings. */
export const CoreCompanySettingsSchema = z.object({
  amountDecimals: z.number().int().min(0).max(6).default(2),
  quantityDecimals: z.number().int().min(0).max(6).default(4),
  unitPriceDecimals: z.number().int().min(0).max(6).default(4),
  fiscalYearStartMonth: z.number().int().min(1).max(12).default(1),
  dateFormat: z.enum(['dd/MM/yyyy', 'yyyy-MM-dd', 'MM/dd/yyyy']).default('dd/MM/yyyy'),
  /** Phase 10a: brand color of the company in the interface (hex). Empty: the system's teal. */
  brand: z.object({ color: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().default(null) }).default({ color: null }),
});
export type CoreCompanySettings = z.infer<typeof CoreCompanySettingsSchema>;
