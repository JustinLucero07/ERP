import { dec } from '@erp/kernel';
import type { Issuer } from '../sri/documents.js';
import type { edocument } from '../infrastructure/schema.js';

type Row = typeof edocument.$inferSelect;
interface Tax { code: string; kind: string; rate: string; base: string; amount: string; locData: Record<string, unknown> }

const DOC_LABEL: Record<string, string> = { '01': 'FACTURA', '03': 'LIQUIDACIÓN DE COMPRA DE BIENES Y PRESTACIÓN DE SERVICIOS', '04': 'NOTA DE CRÉDITO', '05': 'NOTA DE DÉBITO', '06': 'GUÍA DE REMISIÓN', '07': 'COMPROBANTE DE RETENCIÓN' };
const PAYMENT_LABEL: Record<string, string> = {
  cash: 'SIN UTILIZACIÓN DEL SISTEMA FINANCIERO', credit: 'SIN UTILIZACIÓN DEL SISTEMA FINANCIERO', transfer: 'OTROS CON UTILIZACIÓN DEL SISTEMA FINANCIERO',
  check: 'OTROS CON UTILIZACIÓN DEL SISTEMA FINANCIERO', card: 'TARJETA DE CRÉDITO', other: 'OTROS CON UTILIZACIÓN DEL SISTEMA FINANCIERO',
};
const STATUS_LABEL: Record<string, string> = { pending: 'PENDIENTE DE ENVÍO', signed: 'FIRMADO, PENDIENTE DE ENVÍO', sent: 'EN PROCESO DE AUTORIZACIÓN', authorized: 'AUTORIZADO', rejected: 'RECHAZADO', error: 'PENDIENTE (ERROR)' };
const m2 = (v: string | number) => dec(v).toFixed(2);
const ddmmyyyy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const sriPct = (t: Tax) => String((t.locData.sri as { codigoPorcentaje?: string } | undefined)?.codigoPorcentaje ?? '');

/** VAT subtotals as printed on Ecuadorian RIDEs: SUBTOTAL 15 %, 0 %, NO OBJETO, EXENTO, then each tax amount. */
function vatSummary(taxes: Tax[], subtotal: string) {
  const rows: Array<{ label: string; amount: string }> = [];
  const vat = taxes.filter((t) => t.kind === 'vat');
  for (const t of vat) {
    const pct = sriPct(t);
    const label = pct === '6' ? 'SUBTOTAL NO OBJETO DE IVA' : pct === '7' ? 'SUBTOTAL EXENTO DE IVA' : `SUBTOTAL ${dec(t.rate).toString()}%`;
    rows.push({ label, amount: m2(t.base) });
  }
  if (!vat.length) rows.push({ label: 'SUBTOTAL SIN IMPUESTOS', amount: m2(subtotal) });
  for (const t of taxes.filter((x) => x.kind !== 'vat')) rows.push({ label: t.code, amount: m2(t.amount) });
  for (const t of vat.filter((x) => dec(x.amount).gt(0))) rows.push({ label: `IVA ${dec(t.rate).toString()}%`, amount: m2(t.amount) });
  return rows;
}

/** Mandatory legends of the issuer shown under "Información adicional" (ficha 2.34, anexos 24 y 26). */
function issuerLegends(issuer: Issuer, sales: boolean) {
  return [
    ...(sales && issuer.granContribuyente ? [{ name: 'Gran Contribuyente', value: issuer.granContribuyente }] : []),
    ...(issuer.softwareProviderRuc ? [{ name: 'RUC Proveedor', value: issuer.softwareProviderRuc }] : []),
  ];
}

/** Plain data for the RIDE template (Handlebars `record`). */
export function buildRideRecord(row: Row, issuer: Issuer): Record<string, unknown> {
  const snap = row.snapshot as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const isWithholding = row.docType === '07';
  const base = {
    id: row.id, docType: row.docType, docTypeLabel: DOC_LABEL[row.docType] ?? row.docType, number: row.number, issueDate: ddmmyyyy(row.issueDate),
    accessKey: row.accessKey, authorizationNumber: row.authorizationNumber ?? row.accessKey,
    authorizedAt: row.authorizedAt ? new Date(new Date(row.authorizedAt).getTime() - 5 * 3600_000).toISOString().slice(0, 19).replace('T', ' ') : null,
    status: row.status, statusLabel: STATUS_LABEL[row.status] ?? row.status, isAuthorized: row.status === 'authorized',
    environmentLabel: row.environment === '2' ? 'PRODUCCIÓN' : 'PRUEBAS', emissionLabel: 'NORMAL', total: m2(row.total),
    recipient: { name: row.recipientName, idNumber: row.recipientIdNumber, email: row.recipientEmail, address: snap.customer?.address ?? snap.supplier?.address ?? null },
    issuer: {
      ruc: issuer.ruc, legalName: issuer.legalName, tradeName: issuer.tradeName, headOfficeAddress: issuer.headOfficeAddress,
      branchAddress: snap.branch?.address ?? issuer.headOfficeAddress, obligadoContabilidad: issuer.obligadoContabilidad ? 'SI' : 'NO',
      contribuyenteEspecial: issuer.contribuyenteEspecial, agenteRetencion: issuer.agenteRetencion,
      rimpeLabel: issuer.rimpe === 'emprendedor' ? 'CONTRIBUYENTE RÉGIMEN RIMPE' : issuer.rimpe === 'negocio_popular' ? 'CONTRIBUYENTE NEGOCIO POPULAR - RÉGIMEN RIMPE' : null,
    },
    isWithholding, isWaybill: row.docType === '06', isSales: !isWithholding && row.docType !== '06',
  };
  if (row.docType === '06') {
    type R = { idNumber: string; name: string; address: string; reason: string; route?: string | null; destinationEstablishment?: string | null;
      support?: { number: string; date: string; authorization: string | null } | null; lines: Array<{ code: string | null; description: string; qty: string }> };
    return {
      ...base, additionalInfo: [...issuerLegends(issuer, false), ...Object.entries((snap.additionalInfo ?? {}) as Record<string, string>).map(([name, value]) => ({ name, value }))],
      waybill: {
        departureAddress: snap.departureAddress, startDate: ddmmyyyy(snap.startDate), endDate: ddmmyyyy(snap.endDate),
        carrier: { name: snap.carrier.legalName, idNumber: snap.carrier.idNumber, plate: snap.carrier.plate },
        recipients: (snap.recipients as R[]).map((r) => ({
          ...r, support: r.support ? { ...r.support, date: ddmmyyyy(r.support.date) } : null,
          lines: r.lines.map((l) => ({ code: l.code ?? '', description: l.description, qty: dec(l.qty).toString() })),
        })),
      },
    };
  }
  if (isWithholding) {
    const support = snap.supportDocument ?? {};
    return {
      ...base, fiscalPeriod: snap.fiscalPeriod, additionalInfo: issuerLegends(issuer, false),
      supportDocument: { label: support.docType === '03' ? 'LIQUIDACIÓN DE COMPRA' : 'FACTURA', number: support.number, date: support.date ? ddmmyyyy(support.date) : '' },
      withholdings: (snap.withholdings as Tax[]).map((w) => ({
        tax: w.kind === 'withholding_vat' ? 'IVA' : 'RENTA', code: String((w.locData.sri as { codigoRetencion?: string } | undefined)?.codigoRetencion ?? w.code),
        base: m2(w.base), rate: dec(w.rate).toString(), amount: m2(w.amount),
      })),
    };
  }
  return {
    ...base,
    lines: (snap.lines as Array<{ code: string; description: string; qty: string; unitPrice: string; discount?: string; subtotal: string }>).map((l) => ({ code: l.code, description: l.description, qty: dec(l.qty).toString(), unitPrice: dec(l.unitPrice).toFixed(2), discount: m2(l.discount ?? 0), subtotal: m2(l.subtotal) })),
    summary: [...vatSummary(snap.taxes as Tax[], snap.subtotal), { label: 'DESCUENTO', amount: m2(snap.discount ?? 0) }],
    payments: (snap.payments as Array<{ method: string; amount: string; termDays: number }>).map((p) => ({ label: PAYMENT_LABEL[p.method] ?? p.method, amount: m2(p.amount), termDays: p.termDays })),
    modifies: snap.modifies ? { label: 'FACTURA', number: snap.modifies.number, date: ddmmyyyy(snap.modifies.date) } : null,
    reason: snap.reason, additionalInfo: [...issuerLegends(issuer, true), ...Object.entries((snap.additionalInfo ?? {}) as Record<string, string>).map(([name, value]) => ({ name, value }))],
  };
}

/** Default RIDE template. It is data: each company can edit it in Personalización → Plantillas (entity ec.edocument). */
export const RIDE_TEMPLATE = `<div class="ride">
  <section class="head">
    <div class="issuer box">
      <h1>{{default record.issuer.tradeName record.issuer.legalName}}</h1>
      <p class="strong">{{record.issuer.legalName}}</p>
      <p><b>Dirección matriz:</b> {{record.issuer.headOfficeAddress}}</p>
      <p><b>Dirección sucursal:</b> {{record.issuer.branchAddress}}</p>
      {{#if record.issuer.contribuyenteEspecial}}<p><b>Contribuyente especial Nro.:</b> {{record.issuer.contribuyenteEspecial}}</p>{{/if}}
      <p><b>Obligado a llevar contabilidad:</b> {{record.issuer.obligadoContabilidad}}</p>
      {{#if record.issuer.agenteRetencion}}<p><b>Agente de retención Resolución No.:</b> {{record.issuer.agenteRetencion}}</p>{{/if}}
      {{#if record.issuer.rimpeLabel}}<p class="strong">{{record.issuer.rimpeLabel}}</p>{{/if}}
    </div>
    <div class="doc box">
      <p><b>R.U.C.:</b> {{record.issuer.ruc}}</p>
      <h2>{{record.docTypeLabel}}</h2>
      <p><b>No.</b> {{record.number}}</p>
      <p><b>NÚMERO DE AUTORIZACIÓN</b></p>
      <p class="mono">{{record.authorizationNumber}}</p>
      <p><b>FECHA Y HORA DE AUTORIZACIÓN:</b> {{default record.authorizedAt record.statusLabel}}</p>
      <p><b>AMBIENTE:</b> {{record.environmentLabel}} &nbsp; <b>EMISIÓN:</b> {{record.emissionLabel}}</p>
      <p><b>CLAVE DE ACCESO</b></p>
      <div class="barcode">{{barcode record.accessKey}}</div>
      <p class="mono center">{{record.accessKey}}</p>
    </div>
  </section>
  <section class="box buyer">
    <p><b>{{#if record.isWithholding}}Razón social / Nombres del sujeto retenido{{else}}Razón social / Nombres y apellidos{{/if}}:</b> {{record.recipient.name}}</p>
    <p><b>Identificación:</b> {{record.recipient.idNumber}} &nbsp; <b>Fecha de emisión:</b> {{record.issueDate}}
      {{#if record.isWithholding}} &nbsp; <b>Período fiscal:</b> {{record.fiscalPeriod}}{{/if}}</p>
    {{#if record.recipient.address}}<p><b>Dirección:</b> {{record.recipient.address}}</p>{{/if}}
    {{#if record.modifies}}<p><b>Comprobante que se modifica:</b> {{record.modifies.label}} {{record.modifies.number}} &nbsp; <b>Fecha:</b> {{record.modifies.date}}</p>
    <p><b>Razón de modificación:</b> {{record.reason}}</p>{{/if}}
  </section>
  {{#if record.isWaybill}}
  <section class="box">
    <p><b>Punto de partida:</b> {{record.waybill.departureAddress}}</p>
    <p><b>Transportista:</b> {{record.waybill.carrier.name}} &nbsp; <b>RUC/CI:</b> {{record.waybill.carrier.idNumber}} &nbsp; <b>Placa:</b> {{record.waybill.carrier.plate}}</p>
    <p><b>Inicio del transporte:</b> {{record.waybill.startDate}} &nbsp; <b>Fin del transporte:</b> {{record.waybill.endDate}}</p>
  </section>
  {{#each record.waybill.recipients}}
  <section class="box">
    <p><b>Destinatario:</b> {{name}} &nbsp; <b>Identificación:</b> {{idNumber}}</p>
    <p><b>Dirección:</b> {{address}} &nbsp; <b>Motivo del traslado:</b> {{reason}}{{#if route}} &nbsp; <b>Ruta:</b> {{route}}{{/if}}{{#if destinationEstablishment}} &nbsp; <b>Establecimiento destino:</b> {{destinationEstablishment}}{{/if}}</p>
    {{#if support}}<p><b>Comprobante de venta:</b> FACTURA {{support.number}} &nbsp; <b>Fecha:</b> {{support.date}}</p>{{#if support.authorization}}<p class="mono"><b>Autorización:</b> {{support.authorization}}</p>{{/if}}{{/if}}
    <table><thead><tr><th class="r">Cantidad</th><th>Código</th><th>Descripción</th></tr></thead>
    <tbody>{{#each lines}}<tr><td class="r">{{qty}}</td><td>{{code}}</td><td>{{description}}</td></tr>{{/each}}</tbody></table>
  </section>
  {{/each}}
  {{#if record.additionalInfo.length}}<div class="box"><p class="strong">Información adicional</p>{{#each record.additionalInfo}}<p><b>{{name}}:</b> {{value}}</p>{{/each}}</div>{{/if}}
  {{else if record.isWithholding}}
  <table>
    <thead><tr><th>Comprobante</th><th>Número</th><th>Fecha emisión</th><th>Ejercicio fiscal</th><th>Impuesto</th><th>Código</th><th class="r">Base imponible</th><th class="r">% Retención</th><th class="r">Valor retenido</th></tr></thead>
    <tbody>{{#each record.withholdings}}<tr><td>{{../record.supportDocument.label}}</td><td>{{../record.supportDocument.number}}</td><td>{{../record.supportDocument.date}}</td><td>{{../record.fiscalPeriod}}</td><td>{{tax}}</td><td>{{code}}</td><td class="r">{{base}}</td><td class="r">{{rate}}</td><td class="r">{{amount}}</td></tr>{{/each}}</tbody>
  </table>
  <p class="total">TOTAL RETENIDO: {{record.total}}</p>
  {{#if record.additionalInfo.length}}<div class="box"><p class="strong">Información adicional</p>{{#each record.additionalInfo}}<p><b>{{name}}:</b> {{value}}</p>{{/each}}</div>{{/if}}
  {{else}}
  <table>
    <thead><tr><th>Código</th><th class="r">Cant.</th><th>Descripción</th><th class="r">P. unitario</th><th class="r">Descuento</th><th class="r">Precio total</th></tr></thead>
    <tbody>{{#each record.lines}}<tr><td>{{code}}</td><td class="r">{{qty}}</td><td>{{description}}</td><td class="r">{{unitPrice}}</td><td class="r">{{discount}}</td><td class="r">{{subtotal}}</td></tr>{{/each}}</tbody>
  </table>
  <section class="bottom">
    <div class="left">
      {{#if record.additionalInfo.length}}<div class="box"><p class="strong">Información adicional</p>{{#each record.additionalInfo}}<p><b>{{name}}:</b> {{value}}</p>{{/each}}</div>{{/if}}
      {{#if record.payments.length}}<table class="small"><thead><tr><th>Forma de pago</th><th class="r">Valor</th><th class="r">Plazo (días)</th></tr></thead>
      <tbody>{{#each record.payments}}<tr><td>{{label}}</td><td class="r">{{amount}}</td><td class="r">{{termDays}}</td></tr>{{/each}}</tbody></table>{{/if}}
    </div>
    <table class="totals">{{#each record.summary}}<tr><td>{{label}}</td><td class="r">{{amount}}</td></tr>{{/each}}<tr class="grand"><td>VALOR TOTAL</td><td class="r">{{record.total}}</td></tr></table>
  </section>
  {{/if}}
  {{#unless record.isAuthorized}}<p class="watermark">DOCUMENTO SIN VALOR TRIBUTARIO — {{record.statusLabel}}</p>{{/unless}}
</div>`;

export const RIDE_CSS = `body{font-family:Helvetica,Arial,sans-serif;font-size:9pt;color:#111}
.ride p{margin:2px 0}.strong{font-weight:700}.mono{font-family:'Courier New',monospace;font-size:7.5pt;letter-spacing:-.2px;word-break:break-all}.center{text-align:center}
.box{border:1px solid #444;border-radius:6px;padding:8px;margin-bottom:8px}
.head{display:flex;gap:8px}.head .issuer{flex:1}.head .doc{flex:1}
h1{font-size:14pt;margin:0 0 6px}h2{font-size:13pt;margin:6px 0;letter-spacing:.5px}
.barcode svg{width:100%;height:40px}
table{width:100%;border-collapse:collapse;margin-bottom:8px}th,td{border:1px solid #444;padding:3px 4px;vertical-align:top}th{background:#eee;font-size:8pt}
.r{text-align:right}.bottom{display:flex;gap:8px;align-items:flex-start}.bottom .left{flex:1}
.totals{width:42%}.totals td:first-child{font-weight:600}.totals .grand td{font-weight:700;background:#eee}
.small th,.small td{font-size:8pt}.total{text-align:right;font-weight:700;font-size:11pt}
.watermark{margin-top:12px;text-align:center;font-weight:700;color:#b00;border:2px solid #b00;padding:6px}`;
