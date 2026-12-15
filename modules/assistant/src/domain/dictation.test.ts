import { describe, expect, it } from 'vitest';
import { parseDictation } from './dictation.js';

describe('dictated documents (without the AI model)', () => {
  it('customer, items with quantities and prices, payment terms', () => {
    expect(parseDictation('Factúrale a Distribuidora Andes 10 detergentes a 5 dólares y 3 ácido cítrico, a crédito 30 días')).toEqual({
      customer: 'Distribuidora Andes', items: [{ product: 'detergentes', qty: 10, unitPrice: 5 }, { product: 'ácido cítrico', qty: 3, unitPrice: null }], paymentTermsDays: 30, notes: null,
    });
  });
  it('quantities in words, "de", cash payment', () => {
    expect(parseDictation('cotízale a María Fernanda dos cajas de guantes y media docena de mascarillas de contado')).toMatchObject({
      customer: 'María Fernanda', items: [{ product: 'guantes', qty: 2 }, { product: 'mascarillas', qty: 6 }], paymentTermsDays: 0,
    });
  });
  it('decimal quantities and prices with comma', () => {
    expect(parseDictation('para Ferretería López 2,5 kilos de cemento a 0,80').items).toEqual([{ product: 'kilos de cemento', qty: 2.5, unitPrice: 0.8 }]);
  });
  it('nothing recognizable: empty proposal, never an exception', () => {
    expect(parseDictation('hola qué tal')).toEqual({ customer: null, items: [], paymentTermsDays: null, notes: null });
  });
});
