import { randomInt } from 'node:crypto';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { and, desc, eq, ilike, or, sql, type SQL } from 'drizzle-orm';
import { DbService, EntityRegistry, MailService, ParametersService, PortRegistryService, TemplatesService } from '@erp/core';
import { InventoryPortToken } from '@erp/inventory/contracts';
import { dec, DomainError, newId, notFound } from '@erp/kernel';
import type { PurchaseSettlementSnapshot, WithholdingSnapshot } from '@erp/purchasing/contracts';
import type { FiscalDocumentSnapshot } from '@erp/sales/contracts';
import { buildAccessKey, splitNumber, SRI_DOC_TYPES } from '../sri/access-key.js';
import { buildCreditNoteXml, buildDebitNoteXml, buildInvoiceXml, buildPurchaseSettlementXml, buildWaybillXml, buildWithholdingXml, type WaybillDocInput } from '../sri/documents.js';
import { canAnnul, issueDateProblem } from '../sri/rules.js';
import { signXades } from '../sri/signer.js';
import { SriClient, SriUnavailableError, type SriMessageOut } from '../sri/soap.js';
import { edocument, type AnnulmentStatus, type EdocStatus, type SriMessage } from '../infrastructure/schema.js';
import { EcContext } from './ec-context.service.js';
import { buildRideRecord, RIDE_CSS, RIDE_TEMPLATE } from './ride.js';

export const EC_ENTITY = 'ec.edocument';
export const SOURCE = {
  invoice: 'sales.invoice', creditNote: 'sales.credit_note', debitNote: 'sales.debit_note', withholding: 'purchasing.withholding',
  purchaseSettlement: 'purchasing.purchase_settlement', waybill: 'ec.waybill',
} as const;

export type EdocRow = typeof edocument.$inferSelect;
/** retry: the SRI was unreachable or is still processing; the caller (queue) should try again later. */
export interface ProcessOutcome { status: EdocStatus; retry: boolean }

const now = () => new Date().toISOString();
const msg = (stage: SriMessage['stage'], m: Partial<SriMessageOut> & { mensaje: string }): SriMessage =>
  ({ at: now(), stage, code: m.identificador, type: m.tipo, message: m.mensaje, detail: m.informacionAdicional });

function asDomain(e: unknown): never {
  if (e instanceof DomainError) throw e;
  throw new DomainError('EDOC_INVALID', `No se puede generar el comprobante electrónico: ${(e as Error).message}`, 'business_rule');
}

/**
 * Electronic documents of the SRI (Ecuador).
 *
 *   register (sync, same transaction as the sale)  → builds and validates the XML, access key; status pending
 *   process  (async worker / manual retry)          → sign (XAdES-BES) → send (Recepción) → authorize (Autorización) → e-mail
 *
 * Each step is committed on its own (runIsolated) so progress survives a failure and the queue retries only what is missing.
 */
@Injectable()
export class EdocumentsService implements OnModuleInit {
  private readonly logger = new Logger('SRI');

  constructor(
    private readonly db: DbService,
    private readonly ec: EcContext,
    private readonly params: ParametersService,
    private readonly entities: EntityRegistry,
    private readonly templates: TemplatesService,
    private readonly mail: MailService,
    private readonly ports: PortRegistryService,
  ) {}

  onModuleInit(): void {
    this.entities.register({
      entity: EC_ENTITY, moduleCode: 'loc-ec', label: 'Comprobante electrónico (SRI)', readPermission: 'ec.document.read', writePermission: 'ec.document.manage',
      fields: [
        { key: 'docTypeLabel', label: 'Tipo de comprobante', type: 'text' }, { key: 'number', label: 'Número', type: 'text' },
        { key: 'accessKey', label: 'Clave de acceso', type: 'text' }, { key: 'authorizationNumber', label: 'Número de autorización', type: 'text' },
        { key: 'total', label: 'Total', type: 'money' },
      ],
      load: async (id) => {
        const row = await this.find(id);
        return row ? buildRideRecord(row, await this.ec.issuer()) : null;
      },
      title: (r) => `${String(r.docTypeLabel ?? '')} ${String(r.number ?? '')}`, link: (id) => `/ec/documents?id=${id}`,
    });
  }

  // ---------- registration (sync subscribers) ----------

  async registerSales(sourceEntity: typeof SOURCE.invoice | typeof SOURCE.creditNote | typeof SOURCE.debitNote, snap: FiscalDocumentSnapshot): Promise<EdocRow> {
    const docType = sourceEntity === SOURCE.invoice ? SRI_DOC_TYPES.invoice : sourceEntity === SOURCE.creditNote ? SRI_DOC_TYPES.creditNote : SRI_DOC_TYPES.debitNote;
    const builder = docType === SRI_DOC_TYPES.invoice ? buildInvoiceXml : docType === SRI_DOC_TYPES.creditNote ? buildCreditNoteXml : buildDebitNoteXml;
    if (docType === SRI_DOC_TYPES.invoice && snap.customer.idType === 'final_consumer') {
      const max = await this.params.get<string | number>('ec.tax', 'final_consumer_max_invoice', snap.date);
      if (dec(snap.total).gt(dec(max))) {
        throw new DomainError('FINAL_CONSUMER_LIMIT', `Las facturas a consumidor final no pueden superar ${dec(max).toFixed(2)} ${snap.currency}; identifique al cliente`, 'business_rule', { max: String(max) });
      }
    }
    if (docType !== SRI_DOC_TYPES.invoice && snap.customer.idType === 'final_consumer') {
      throw new DomainError('FINAL_CONSUMER_CREDIT_NOTE', `El SRI no admite notas de ${docType === SRI_DOC_TYPES.creditNote ? 'crédito' : 'débito'} a consumidor final`, 'business_rule');
    }
    snap = await this.withAuxCodes(snap);
    return this.insert({
      docType, sourceEntity, sourceId: snap.documentId, number: snap.number, date: snap.date, total: snap.total,
      recipient: { idNumber: snap.customer.idNumber, name: snap.customer.legalName, email: snap.customer.email }, snapshot: snap,
      build: (issuer, key, n) => builder(issuer, snap, key, n),
    });
  }

  /**
   * codigoAuxiliar from the product's custom field "sri_aux_code" (mandatory codes for construction materials and
   * commercial transport, ficha 2.34 anexos 23 y 25). Without inventory the lines are left as they are.
   */
  private async withAuxCodes<T extends { lines: Array<{ productId?: string | null; auxCode?: string | null }> }>(snap: T): Promise<T> {
    const ids = [...new Set(snap.lines.map((l) => l.productId).filter((x): x is string => Boolean(x)))];
    if (!ids.length) return snap;
    let products: Array<{ id: string; custom: Record<string, unknown> }>;
    try {
      products = await (await this.ports.resolve(InventoryPortToken)).getProducts(ids);
    } catch {
      return snap;
    }
    const aux = (id?: string | null) => {
      const v = products.find((p) => p.id === id)?.custom.sri_aux_code;
      return typeof v === 'string' && v.trim() ? v.trim() : null;
    };
    return { ...snap, lines: snap.lines.map((l) => ({ ...l, auxCode: l.auxCode ?? aux(l.productId) })) };
  }

  async registerPurchaseSettlement(snap: PurchaseSettlementSnapshot): Promise<EdocRow> {
    snap = await this.withAuxCodes(snap);
    return this.insert({
      docType: SRI_DOC_TYPES.liquidation, sourceEntity: SOURCE.purchaseSettlement, sourceId: snap.invoiceId, number: snap.number, date: snap.date, total: snap.total,
      recipient: { idNumber: snap.supplier.idNumber, name: snap.supplier.legalName, email: snap.supplier.email }, snapshot: snap,
      build: (issuer, key, n) => buildPurchaseSettlementXml(issuer, snap, key, n),
    });
  }

  /** Guía de remisión (its own document of the localization, see WaybillsService). */
  registerWaybill(waybillId: string, doc: WaybillDocInput & { recipientName: string; recipientIdNumber: string }): Promise<EdocRow> {
    return this.insert({
      docType: SRI_DOC_TYPES.waybill, sourceEntity: SOURCE.waybill, sourceId: waybillId, number: doc.number, date: doc.date, total: '0',
      recipient: { idNumber: doc.recipientIdNumber, name: doc.recipientName, email: null }, snapshot: doc,
      build: (issuer, key, n) => buildWaybillXml(issuer, doc, key, n),
    });
  }

  async registerWithholding(snap: WithholdingSnapshot): Promise<EdocRow> {
    if (snap.supportDocument.docType === '03' && !snap.supportDocument.authorization) {
      // the supporting liquidación de compra is our own electronic document: its access key is its authorization number
      const [lc] = await this.db.q.select({ accessKey: edocument.accessKey }).from(edocument)
        .where(and(eq(edocument.companyId, this.db.companyId), eq(edocument.sourceEntity, SOURCE.purchaseSettlement), eq(edocument.sourceId, snap.invoiceId)));
      if (lc) snap = { ...snap, supportDocument: { ...snap.supportDocument, authorization: lc.accessKey } };
    }
    return this.insert({
      docType: SRI_DOC_TYPES.withholding, sourceEntity: SOURCE.withholding, sourceId: snap.invoiceId, number: snap.number, date: snap.date, total: snap.total,
      recipient: { idNumber: snap.supplier.idNumber, name: snap.supplier.legalName, email: snap.supplier.email }, snapshot: snap,
      build: (issuer, key, n) => buildWithholdingXml(issuer, snap, key, n),
    });
  }

  private async insert(p: {
    docType: string; sourceEntity: string; sourceId: string; number: string; date: string; total: string;
    recipient: { idNumber: string; name: string; email: string | null }; snapshot: object;
    build: (issuer: Awaited<ReturnType<EcContext['issuer']>>, key: string, n: ReturnType<typeof splitNumber>) => string;
  }): Promise<EdocRow> {
    const issuer = await this.ec.issuer();
    const dateProblem = issueDateProblem(p.date, await this.ec.today(), { production: issuer.environment === '2', maxBackdateDays: (await this.ec.settings()).maxBackdateDays });
    if (dateProblem) throw new DomainError('EDOC_ISSUE_DATE', dateProblem, 'business_rule', { date: p.date });
    let key: string, xml: string;
    try {
      const n = splitNumber(p.number);
      key = buildAccessKey({ date: p.date, docType: p.docType, ruc: issuer.ruc, environment: issuer.environment, ...n, numericCode: String(randomInt(0, 1e8)).padStart(8, '0') });
      xml = p.build(issuer, key, n);
    } catch (e) {
      asDomain(e);
    }
    const [row] = await this.db.q.insert(edocument).values({
      id: newId(), companyId: this.db.companyId, docType: p.docType, sourceEntity: p.sourceEntity, sourceId: p.sourceId, number: p.number,
      issueDate: p.date, accessKey: key, environment: issuer.environment, recipientIdNumber: p.recipient.idNumber, recipientName: p.recipient.name,
      recipientEmail: p.recipient.email, total: p.total, xmlUnsigned: xml, snapshot: p.snapshot as Record<string, unknown>,
    }).returning();
    return row!;
  }

  // ---------- processing ----------

  async processBySource(sourceEntity: string, sourceId: string): Promise<ProcessOutcome | null> {
    const [row] = await this.db.q.select({ id: edocument.id }).from(edocument)
      .where(and(eq(edocument.companyId, this.db.companyId), eq(edocument.sourceEntity, sourceEntity), eq(edocument.sourceId, sourceId)));
    return row ? this.process(row.id) : null;
  }

  /** Runs the pending steps of one document. Safe to call repeatedly (each step checks the persisted state). */
  async process(id: string, opts: { resend?: boolean } = {}): Promise<ProcessOutcome> {
    let doc = await this.getRow(id);
    if (doc.status === 'authorized') return { status: doc.status, retry: false };
    if (doc.sourceVoidedAt && (doc.status === 'pending' || doc.status === 'signed' || doc.status === 'error')) return { status: doc.status, retry: false };
    const client = SriClient.forEnvironment(doc.environment as '1' | '2', this.ec.config.SRI_BASE_URL);

    // 1. sign (again when a rejected document is resent: new signing time, same access key)
    if (!doc.xmlSigned || (doc.status === 'rejected' && opts.resend)) {
      let cert;
      try {
        cert = await this.ec.signingCertificate();
      } catch (e) {
        return this.fail(doc, 'error', msg('validation', { mensaje: `No se pudo abrir el certificado: ${(e as Error).message}` }));
      }
      if (!cert) return this.fail(doc, 'error', msg('validation', { mensaje: 'No hay certificado de firma electrónica cargado (Facturación electrónica → Configuración)' }));
      if (cert.validTo.getTime() < Date.now()) return this.fail(doc, 'error', msg('validation', { mensaje: 'El certificado de firma electrónica está vencido' }));
      doc = await this.save(doc.id, { xmlSigned: signXades(doc.xmlUnsigned, cert), status: 'signed' });
    } else if (doc.status === 'rejected' && !opts.resend) {
      return { status: doc.status, retry: false };
    }

    // 2. send to Recepción
    if (doc.status === 'signed' || doc.status === 'error' || doc.status === 'rejected') {
      await this.save(doc.id, { attempts: doc.attempts + 1, lastAttemptAt: now() });
      try {
        const r = await client.send(doc.xmlSigned!);
        const alreadyThere = r.mensajes.some((m) => m.identificador === '43'); // CLAVE ACCESO REGISTRADA: a previous send got through
        if (r.estado === 'DEVUELTA' && !alreadyThere) {
          return this.fail(doc, 'rejected', ...r.mensajes.map((m) => msg('reception', m)));
        }
        doc = await this.save(doc.id, { status: 'sent' }, r.mensajes.filter((m) => m.identificador !== '43').map((m) => msg('reception', m)));
      } catch (e) {
        return this.unavailable(doc, e, 'reception');
      }
    }

    // 3. query Autorización
    try {
      const a = await client.authorization(doc.accessKey);
      if (a.estado === 'AUTORIZADO') {
        doc = await this.save(doc.id, {
          status: 'authorized', authorizationNumber: a.numeroAutorizacion ?? doc.accessKey, authorizedAt: a.fechaAutorizacion ? new Date(a.fechaAutorizacion).toISOString() : now(),
        }, a.mensajes.map((m) => msg('authorization', m)));
        await this.autoEmail(doc);
        return { status: 'authorized', retry: false };
      }
      if (a.estado === 'NO AUTORIZADO') return this.fail(doc, 'rejected', ...a.mensajes.map((m) => msg('authorization', m)));
      return { status: doc.status, retry: true }; // EN PROCESO / not yet visible
    } catch (e) {
      return this.unavailable(doc, e, 'authorization');
    }
  }

  private async unavailable(doc: EdocRow, e: unknown, stage: SriMessage['stage']): Promise<ProcessOutcome> {
    if (!(e instanceof SriUnavailableError)) throw e;
    await this.save(doc.id, {}, [msg(stage, { mensaje: e.message, tipo: 'ADVERTENCIA' })]);
    return { status: doc.status, retry: true };
  }

  private async fail(doc: EdocRow, status: EdocStatus, ...messages: SriMessage[]): Promise<ProcessOutcome> {
    await this.save(doc.id, { status }, messages);
    this.logger.warn(`${doc.number} (${doc.accessKey}): ${status} — ${messages.map((m) => m.message).join('; ')}`);
    return { status, retry: false };
  }

  /** Persists a step in its own transaction (it must survive a later failure/rollback of the caller). */
  private async save(id: string, patch: Partial<EdocRow>, messages: SriMessage[] = []): Promise<EdocRow> {
    return this.db.runIsolated(this.db.ctx, async () => {
      const set: Record<string, unknown> = { ...patch, updatedAt: now(), version: sql`${edocument.version} + 1` };
      if (messages.length) set.messages = sql`${edocument.messages} || ${JSON.stringify(messages)}::jsonb`;
      const [row] = await this.db.q.update(edocument).set(set).where(eq(edocument.id, id)).returning();
      return row!;
    });
  }

  // ---------- e-mail ----------

  private async autoEmail(doc: EdocRow): Promise<void> {
    const settings = await this.ec.settings();
    if (!settings.sendEmail || !doc.recipientEmail) return;
    try {
      await this.email(doc.id);
    } catch (e) {
      await this.save(doc.id, {}, [msg('email', { mensaje: `No se pudo enviar el correo: ${(e as Error).message}`, tipo: 'ADVERTENCIA' })]);
    }
  }

  async email(id: string, to?: string) {
    const doc = await this.getRow(id);
    if (doc.status !== 'authorized') throw new DomainError('EDOC_NOT_AUTHORIZED', 'Solo se envían comprobantes autorizados por el SRI', 'business_rule');
    const recipient = to ?? doc.recipientEmail;
    if (!recipient) throw new DomainError('VALIDATION', 'El destinatario no tiene correo electrónico', 'validation', { issues: [{ path: 'to', message: 'Requerido' }] });
    const issuer = await this.ec.issuer();
    const record = buildRideRecord(doc, issuer);
    const attachments: Array<{ filename: string; content: Buffer; contentType: string }> = [
      { filename: `${doc.accessKey}.xml`, content: Buffer.from(this.authorizedXml(doc), 'utf8'), contentType: 'application/xml' },
    ];
    try {
      attachments.push({ filename: `${doc.accessKey}.pdf`, content: await this.ride(doc.id), contentType: 'application/pdf' });
    } catch (e) {
      this.logger.warn(`RIDE no generado para ${doc.number}: ${(e as Error).message}`);
    }
    await this.mail.send({
      to: recipient,
      subject: `${record.docTypeLabel} ${doc.number} — ${issuer.tradeName ?? issuer.legalName}`,
      text: `Estimado(a) ${doc.recipientName ?? 'cliente'}:\n\nAdjuntamos su ${String(record.docTypeLabel).toLowerCase()} electrónica ${doc.number} por ${dec(doc.total).toFixed(2)}.\n` +
        `Número de autorización: ${doc.authorizationNumber}\n\n${issuer.legalName} — RUC ${issuer.ruc}`,
      attachments,
    });
    return this.save(doc.id, { emailedTo: recipient, emailedAt: now() }).then((r) => this.present(r));
  }

  // ---------- files ----------

  /** XML to hand to the recipient: the SRI authorization envelope once authorized, otherwise the signed (or draft) document. */
  authorizedXml(doc: EdocRow): string {
    const inner = doc.xmlSigned ?? doc.xmlUnsigned;
    if (doc.status !== 'authorized') return inner;
    const ambiente = doc.environment === '2' ? 'PRODUCCIÓN' : 'PRUEBAS';
    return `<?xml version="1.0" encoding="UTF-8"?><autorizacion><estado>AUTORIZADO</estado><numeroAutorizacion>${doc.authorizationNumber}</numeroAutorizacion>` +
      `<fechaAutorizacion>${doc.authorizedAt}</fechaAutorizacion><ambiente>${ambiente}</ambiente><comprobante><![CDATA[${inner}]]></comprobante></autorizacion>`;
  }

  async xml(id: string) {
    const doc = await this.getRow(id);
    return { filename: `${doc.accessKey}.xml`, body: Buffer.from(this.authorizedXml(doc), 'utf8') };
  }

  /** RIDE (printed representation) rendered with the company's editable template. */
  async ride(id: string): Promise<Buffer> {
    await this.getRow(id);
    const tpl = await this.ensureRideTemplate();
    return this.templates.renderPdf(tpl, id);
  }

  /** Default editable RIDE template (seeded with the company; recreated here if someone deleted every RIDE template). */
  async ensureRideTemplate(opts: { sameTransaction?: boolean } = {}) {
    const existing = await this.templates.defaultFor(EC_ENTITY);
    // the seeded template, never edited by the company (version 1), is upgraded to the current one (new document types)
    if (existing && existing.code === 'RIDE' && existing.version === 1 && !existing.content.includes('isWaybill')) {
      const upgrade = () => this.templates.update(existing.id, { content: RIDE_TEMPLATE, css: RIDE_CSS, version: existing.version });
      if (opts.sameTransaction) await upgrade();
      else await this.db.runIsolated(this.db.ctx, upgrade).catch(() => undefined);
      return (await this.templates.defaultFor(EC_ENTITY)) ?? existing;
    }
    if (existing) return existing;
    const create = () => this.templates.create({ entity: EC_ENTITY, code: 'RIDE', name: 'RIDE (comprobante electrónico)', content: RIDE_TEMPLATE, css: RIDE_CSS, isDefault: true });
    if (opts.sameTransaction) await create();
    // concurrent workers may race to create it: do it in its own transaction and simply re-read if another one won
    else await this.db.runIsolated(this.db.ctx, create).catch(() => undefined);
    const tpl = await this.templates.defaultFor(EC_ENTITY);
    if (!tpl) throw new DomainError('NO_TEMPLATE', 'No hay plantilla de RIDE', 'business_rule');
    return tpl;
  }

  // ---------- queries ----------

  async list(q: { status?: string; docType?: string; search?: string; sourceEntity?: string; sourceId?: string; annulment?: string; limit?: number }) {
    const conds: SQL[] = [eq(edocument.companyId, this.db.companyId)];
    if (q.annulment) conds.push(eq(edocument.annulmentStatus, q.annulment as AnnulmentStatus));
    if (q.status) conds.push(eq(edocument.status, q.status as EdocStatus));
    if (q.docType) conds.push(eq(edocument.docType, q.docType));
    if (q.sourceEntity) conds.push(eq(edocument.sourceEntity, q.sourceEntity));
    if (q.sourceId) conds.push(eq(edocument.sourceId, q.sourceId));
    if (q.search) {
      const like = `%${q.search.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
      conds.push(or(ilike(edocument.number, like), ilike(edocument.recipientName, like), ilike(edocument.recipientIdNumber, like), ilike(edocument.accessKey, like))!);
    }
    const rows = await this.db.q.select({
      id: edocument.id, docType: edocument.docType, sourceEntity: edocument.sourceEntity, sourceId: edocument.sourceId, number: edocument.number,
      issueDate: edocument.issueDate, accessKey: edocument.accessKey, environment: edocument.environment, status: edocument.status,
      recipientIdNumber: edocument.recipientIdNumber, recipientName: edocument.recipientName, recipientEmail: edocument.recipientEmail, total: edocument.total,
      authorizationNumber: edocument.authorizationNumber, authorizedAt: edocument.authorizedAt, attempts: edocument.attempts, emailedAt: edocument.emailedAt,
      sourceVoidedAt: edocument.sourceVoidedAt, annulmentStatus: edocument.annulmentStatus, annulmentDeadline: edocument.annulmentDeadline, lastMessage: sql<string | null>`${edocument.messages} -> -1 ->> 'message'`,
    }).from(edocument).where(and(...conds)).orderBy(desc(edocument.issueDate), desc(edocument.createdAt)).limit(Math.min(q.limit ?? 200, 500));
    return rows;
  }

  async get(id: string) {
    return this.present(await this.getRow(id));
  }

  /** Counts by status, for the dashboard badge and the documents screen. */
  async summary() {
    const rows = await this.db.q.select({ status: edocument.status, n: sql<number>`count(*)::int` }).from(edocument)
      .where(eq(edocument.companyId, this.db.companyId)).groupBy(edocument.status);
    return Object.fromEntries(rows.map((r) => [r.status, r.n])) as Partial<Record<EdocStatus, number>>;
  }

  async markSourceVoided(sourceEntity: string, sourceId: string, reason: string) {
    const [row] = await this.db.q.select().from(edocument)
      .where(and(eq(edocument.companyId, this.db.companyId), eq(edocument.sourceEntity, sourceEntity), eq(edocument.sourceId, sourceId)));
    if (!row) return;
    // an authorized document only disappears through the SRI's annulment: check the legal rules before the ERP voids it
    let annulment: Partial<EdocRow> = {};
    let text = `Documento anulado en el ERP (${reason}). No se enviará al SRI.`;
    if (row.status === 'authorized' || row.status === 'sent') {
      const snap = row.snapshot as { customer?: { idType?: string }; supplier?: { idType?: string } };
      const check = canAnnul({ docType: row.docType, issueDate: row.issueDate, recipientIdNumber: row.recipientIdNumber,
        recipientIdType: snap.customer?.idType ?? snap.supplier?.idType ?? null }, await this.ec.today());
      if (!check.ok) throw new DomainError(check.code, check.message, 'business_rule', check.deadline ? { deadline: check.deadline } : {});
      annulment = { annulmentStatus: 'pending', annulmentDeadline: check.deadline };
      text = `Documento anulado en el ERP (${reason}). Solicite la anulación en SRI en Línea hasta el ${check.deadline}` +
        (check.needsAcceptance ? '; el receptor debe aceptarla.' : '.') + ' Luego registre el resultado aquí.';
    }
    const note: SriMessage = { at: now(), stage: 'validation', type: 'ADVERTENCIA', message: text };
    await this.db.q.update(edocument).set({ ...annulment, sourceVoidedAt: now(), messages: sql`${edocument.messages} || ${JSON.stringify([note])}::jsonb`, updatedAt: now() })
      .where(eq(edocument.id, row.id));
  }

  /** Outcome of the annulment requested in SRI en Línea (annulled, or rejected by the receiver). */
  async resolveAnnulment(id: string, status: Exclude<AnnulmentStatus, 'pending'>, note: string | null) {
    const row = await this.getRow(id);
    if (row.annulmentStatus !== 'pending') throw new DomainError('NO_PENDING_ANNULMENT', 'El comprobante no tiene una anulación pendiente', 'business_rule');
    const msgText = status === 'annulled' ? `Anulación confirmada en el SRI${note ? `: ${note}` : ''}`
      : `El receptor rechazó la anulación${note ? `: ${note}` : ''}. El comprobante sigue vigente en el SRI: emita el documento que corresponda.`;
    const [updated] = await this.db.q.update(edocument).set({
      annulmentStatus: status, annulmentNote: note, annulmentAt: now(), updatedAt: now(), version: sql`${edocument.version} + 1`,
      messages: sql`${edocument.messages} || ${JSON.stringify([{ at: now(), stage: 'validation', type: 'INFORMATIVO', message: msgText }])}::jsonb`,
    }).where(eq(edocument.id, id)).returning();
    return this.present(updated!);
  }

  private present(row: EdocRow) {
    const { xmlUnsigned: _u, xmlSigned, ...rest } = row;
    return { ...rest, signed: Boolean(xmlSigned) };
  }

  private async find(id: string): Promise<EdocRow | null> {
    const [row] = await this.db.q.select().from(edocument).where(and(eq(edocument.id, id), eq(edocument.companyId, this.db.companyId)));
    return row ?? null;
  }

  private async getRow(id: string): Promise<EdocRow> {
    const row = await this.find(id);
    if (!row) throw notFound('Comprobante electrónico', id);
    return row;
  }
}
