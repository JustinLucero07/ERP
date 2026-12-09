import { addDays } from '@erp/kernel';
import { FINAL_CONSUMER_ID } from '../identification.js';

/**
 * Current SRI rules that depend on dates (reviewed 2026-12-09):
 * - Res. NAC-DGERCGC25-00000014, reformed by NAC-DGERCGC25-00000017: annulment requested until the 7th of the month
 *   after issuing (for documents issued from 2025-08-01; before, the 10th); invoices to "consumidor final" cannot be
 *   annulled from 2026-01-01; credit/debit notes and withholdings need the receiver's acceptance unless the receiver
 *   is identified with a passport/foreign id (or is registered as deceased).
 * - Immediate transmission since 2026: the issue date is the real date of the operation.
 */

/** Last day to request the annulment in SRI en Línea. */
export function annulmentDeadline(issueDate: string): string {
  const [y, m] = issueDate.split('-').map(Number) as [number, number];
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  const day = issueDate >= '2025-08-01' ? 7 : 10;
  return `${ny}-${String(nm).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export type AnnulmentCheck =
  | { ok: true; deadline: string; needsAcceptance: boolean }
  | { ok: false; code: 'FINAL_CONSUMER_NO_ANNULMENT' | 'ANNULMENT_DEADLINE'; message: string; deadline?: string };

export function canAnnul(doc: { docType: string; issueDate: string; recipientIdNumber: string | null; recipientIdType?: string | null }, today: string): AnnulmentCheck {
  if (doc.docType === '01' && doc.recipientIdNumber === FINAL_CONSUMER_ID && doc.issueDate >= '2026-01-01') {
    return { ok: false, code: 'FINAL_CONSUMER_NO_ANNULMENT', message: 'El SRI no permite anular facturas emitidas a consumidor final (Res. NAC-DGERCGC25-00000014)' };
  }
  const deadline = annulmentDeadline(doc.issueDate);
  if (today > deadline) {
    return {
      ok: false, code: 'ANNULMENT_DEADLINE', deadline,
      message: `El plazo para anular este comprobante en el SRI venció el ${deadline}; corrija con una nota de crédito o débito`,
    };
  }
  const foreign = doc.recipientIdType === 'passport' || doc.recipientIdType === 'foreign_id';
  return { ok: true, deadline, needsAcceptance: ['04', '05', '07'].includes(doc.docType) && !foreign };
}

/** Issue date accepted for an electronic document: today, or up to maxBackdateDays before (production); never in the future. */
export function issueDateProblem(date: string, today: string, opts: { production: boolean; maxBackdateDays: number }): string | null {
  if (!opts.production) return null;
  if (date > today) return `La fecha de emisión (${date}) no puede ser posterior a hoy (${today})`;
  const min = addDays(today, -opts.maxBackdateDays);
  if (date < min) {
    return opts.maxBackdateDays === 0
      ? `Desde 2026 el SRI exige transmitir los comprobantes en el momento: la fecha de emisión debe ser la de hoy (${today})`
      : `La fecha de emisión no puede ser anterior al ${min} (transmisión inmediata exigida por el SRI)`;
  }
  return null;
}
