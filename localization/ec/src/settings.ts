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
  /** Head office address printed on every document (dirMatriz); defaults to the main branch address. */
  headOfficeAddress: z.string().trim().max(300).nullable().default(null),
  /** Sign and send to the SRI automatically after issuing (otherwise from the electronic documents screen). */
  autoSend: z.boolean().default(true),
  /** E-mail the XML and RIDE to the recipient once authorized. */
  sendEmail: z.boolean().default(true),
});
export type EcSettings = z.infer<typeof EcSettings>;
