import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { validateXML } from 'xmllint-wasm';

/** Official SRI schemas (localization/ec/xsd), used by the tests to validate every generated XML. */
const dir = fileURLToPath(new URL('../../xsd/', import.meta.url));
const file = (name: string) => ({ fileName: name, contents: readFileSync(dir + name, 'utf8').replace(/^﻿/, '') });

export type SriSchema =
  | 'factura_V1.1.0' | 'notaCredito_V1.1.0' | 'notaDebito_V1.0.0' | 'guiaRemision_V1.1.0' | 'liquidacionCompra_V1.1.0'
  | 'comprobanteRetencion_V2.0.0' | 'ats' | 'rdep';

/** Returns the schema errors (empty when valid). */
export async function xsdErrors(xml: string, schema: SriSchema): Promise<string[]> {
  const r = await validateXML({
    xml: { fileName: 'doc.xml', contents: xml },
    schema: file(`${schema}.xsd`),
    preload: [file('xmldsig-core-schema.xsd')],
  });
  return r.errors.map((e) => e.message);
}
