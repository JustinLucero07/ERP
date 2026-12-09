import { describe, expect, it } from 'vitest';
import { annulmentDeadline, canAnnul, issueDateProblem } from './rules.js';

describe('SRI date rules (Res. 25-14 / 25-17, transmisión inmediata)', () => {
  it('annulment until the 7th of the following month (10th before August 2025)', () => {
    expect(annulmentDeadline('2026-03-15')).toBe('2026-04-07');
    expect(annulmentDeadline('2026-12-31')).toBe('2027-01-07');
    expect(annulmentDeadline('2025-07-20')).toBe('2025-08-10');
  });

  it('never for invoices to consumidor final; credit notes and withholdings need the receiver unless foreign', () => {
    expect(canAnnul({ docType: '01', issueDate: '2026-12-01', recipientIdNumber: '9999999999999' }, '2026-12-09'))
      .toMatchObject({ ok: false, code: 'FINAL_CONSUMER_NO_ANNULMENT' });
    expect(canAnnul({ docType: '01', issueDate: '2026-12-01', recipientIdNumber: '1790012345001' }, '2026-12-09'))
      .toEqual({ ok: true, deadline: '2027-01-07', needsAcceptance: false });
    expect(canAnnul({ docType: '04', issueDate: '2026-12-01', recipientIdNumber: '1790012345001', recipientIdType: 'tax_id' }, '2026-12-09'))
      .toMatchObject({ ok: true, needsAcceptance: true });
    expect(canAnnul({ docType: '07', issueDate: '2026-12-01', recipientIdNumber: 'AB123', recipientIdType: 'passport' }, '2026-12-09'))
      .toMatchObject({ ok: true, needsAcceptance: false });
    expect(canAnnul({ docType: '01', issueDate: '2026-10-20', recipientIdNumber: '1790012345001' }, '2026-11-08'))
      .toMatchObject({ ok: false, code: 'ANNULMENT_DEADLINE', deadline: '2026-11-07' });
  });

  it('issue date: today in production (configurable margin), free in the test environment', () => {
    expect(issueDateProblem('2026-12-08', '2026-12-09', { production: true, maxBackdateDays: 0 })).toMatch(/debe ser la de hoy/);
    expect(issueDateProblem('2026-12-08', '2026-12-09', { production: true, maxBackdateDays: 1 })).toBeNull();
    expect(issueDateProblem('2026-12-10', '2026-12-09', { production: true, maxBackdateDays: 3 })).toMatch(/posterior/);
    expect(issueDateProblem('2026-11-01', '2026-12-09', { production: false, maxBackdateDays: 0 })).toBeNull();
  });
});
