import { describe, expect, it } from 'vitest';
import { buildRdepXml, progressiveTax, rdepFigures, splitName, type Bracket } from './rdep.js';
import { xsdErrors } from './xsd.testkit.js';

/** Res. NAC-DGERCGC25-00000043 (fiscal year 2026). */
const IR_2026: Bracket[] = [
  { from: 0, to: 12208, rate: 0 }, { from: 12208, to: 15549, rate: 5 }, { from: 15549, to: 20188, rate: 10 }, { from: 20188, to: 26700, rate: 12 },
  { from: 26700, to: 35136, rate: 15 }, { from: 35136, to: 46575, rate: 20 }, { from: 46575, to: 62005, rate: 25 }, { from: 62005, to: 82679, rate: 30 },
  { from: 82679, to: 109956, rate: 35 }, { from: 109956, to: null, rate: 37 },
];

describe('RDEP (RDEP.xsd) and annual income tax', () => {
  it('progressive tax matches the official table (impuesto sobre la fracción básica)', () => {
    expect(progressiveTax('12208', IR_2026).toFixed(2)).toBe('0.00');
    expect(progressiveTax('15549', IR_2026).toFixed(2)).toBe('167.05');   // table: 167
    expect(progressiveTax('20188', IR_2026).toFixed(2)).toBe('630.95');   // table: 631
    expect(progressiveTax('30000', IR_2026).toFixed(2)).toBe('1907.39');  // table: 1412 + 15 % × 3300 = 1907
  });

  it('employee figures and XML: salary, overtime, 13th/14th, IESS, rebate and withholding', async () => {
    const employee = {
      idType: 'national_id', idNumber: '0912345678', legalName: 'Peña Gómez María José', establishment: '001', familyBurdens: 2,
      totals: { SUELDO: '24000.00', HE50: '1200.00', D13_PAGO: '2100.00', D14_PAGO: '482.00', FONDO_RESERVA: '2099.16', IESS_PERSONAL: '2381.40', IMPUESTO_RENTA: '1500.00' },
      personalExpenseRebate: '450.00',
    };
    const f = rdepFigures(employee, IR_2026);
    expect([f.taxable.toFixed(2), f.base.toFixed(2), f.caused.toFixed(2), f.afterRebate.toFixed(2)]).toEqual(['25200.00', '22818.60', '946.62', '496.62']);
    const xml = buildRdepXml({ ruc: '0992547812001', year: 2026, employees: [employee], table: IR_2026 });
    expect(await xsdErrors(xml, 'rdep')).toEqual([]);
    expect(xml).toContain('<apellidoTrab>PENA GOMEZ</apellidoTrab><nombreTrab>MARIA JOSE</nombreTrab>');
    expect(xml).toContain('<valRet>1500.00</valRet>');
  });

  it('names for the SRI', () => {
    expect(splitName('Núñez Ana')).toEqual({ surnames: 'NUNEZ', names: 'ANA' });
  });
});
