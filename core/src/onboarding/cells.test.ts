import { describe, expect, it } from 'vitest';
import { mapHeaders, parseCell, parseDate, parseNumber } from './cells.js';

describe('Excel cell conversion', () => {
  it('reads numbers written the Latin American or the US way', () => {
    expect(parseNumber('1.234,56')).toBe('1234.56');
    expect(parseNumber('1,234.56')).toBe('1234.56');
    expect(parseNumber('12,5')).toBe('12.5');
    expect(parseNumber('$ 40')).toBe('40');
    expect(parseNumber(3.25)).toBe('3.25');
    expect(parseNumber('abc')).toBeNull();
  });

  it('reads dates as Date objects, Excel serials or text', () => {
    expect(parseDate(new Date(Date.UTC(2026, 10, 30)))).toBe('2026-11-30');
    expect(parseDate(46356)).toBe('2026-11-30');
    expect(parseDate('30/11/2026')).toBe('2026-11-30');
    expect(parseDate('2026-11-30')).toBe('2026-11-30');
    expect(parseDate('31/02/2026')).toBeNull();
  });

  it('validates required, booleans and options without caring about accents or case', () => {
    expect(parseCell('', { key: 'a', header: 'Nombre', type: 'text', required: true }).error).toBe('Nombre es obligatorio');
    expect(parseCell('Sí', { key: 'a', header: 'Activo', type: 'boolean' }).value).toBe(true);
    expect(parseCell('cedula', { key: 'a', header: 'Tipo', type: 'enum', options: ['RUC', 'Cédula'] }).value).toBe('Cédula');
    expect(parseCell('DNI', { key: 'a', header: 'Tipo', type: 'enum', options: ['RUC', 'Cédula'] }).error).toContain('no es una opción válida');
    expect(parseCell({ richText: [{ text: 'Hola ' }, { text: 'mundo' }] }, { key: 'a', header: 'T', type: 'text' }).value).toBe('Hola mundo');
  });

  it('maps headers by text or key and reports missing required columns', () => {
    const cols = [{ key: 'code', header: 'Código', type: 'text' as const, required: true }, { key: 'name', header: 'Nombre', type: 'text' as const, required: true },
      { key: 'price', header: 'Precio', type: 'number' as const }];
    expect(mapHeaders(['codigo', 'PRECIO'], cols)).toEqual({ index: { code: 0, price: 1 }, missing: ['Nombre'] });
  });
});
