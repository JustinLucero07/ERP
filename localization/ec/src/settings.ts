import { z } from 'zod';

/** Per-company settings of the Ecuador localization (editable in Configuración → Módulos). */
export const EcSettings = z.object({
  /** SRI environment: test (pruebas, celcer) or production. */
  environment: z.enum(['test', 'production']).default('test'),
  obligadoContabilidad: z.boolean().default(false),
  /** Resolution number when the company is a "contribuyente especial"; empty otherwise. */
  contribuyenteEspecial: z.string().trim().max(13).nullable().default(null),
  rimpe: z.enum(['none', 'emprendedor', 'negocio_popular']).default('none'),
  /** Resolution number when designated "agente de retención". */
  agenteRetencion: z.string().trim().max(8).nullable().default(null),
  /** Resolution that designated the company "Gran Contribuyente" (legend required on invoices, credit and debit notes). */
  granContribuyente: z.string().trim().max(60).nullable().default(null),
  /**
   * RUC of the provider of the invoicing system (SRI ficha 2.34, anexo 26). Empty = the installation's SRI_SOFTWARE_PROVIDER_RUC.
   * When it is the company's own RUC (in-house system) the field is not added: the requirement applies to third-party systems.
   */
  softwareProviderRuc: z.string().trim().regex(/^\d{10}001$/, 'RUC de 13 dígitos').nullable().default(null),
  /**
   * Production only: days an electronic document may be dated before today. Since 2026 the SRI requires immediate
   * transmission (Res. NAC-DGERCGC25-00000017), so the issue date must be the real date of the operation.
   */
  maxBackdateDays: z.number().int().min(0).max(30).default(0),
  /** Head office address printed on every document (dirMatriz); defaults to the main branch address. */
  headOfficeAddress: z.string().trim().max(300).nullable().default(null),
  /** Sign and send to the SRI automatically after issuing (otherwise from the electronic documents screen). */
  autoSend: z.boolean().default(true),
  /** E-mail the XML and RIDE to the recipient once authorized. */
  sendEmail: z.boolean().default(true),
});
export type EcSettings = z.infer<typeof EcSettings>;
