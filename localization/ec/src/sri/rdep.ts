import { dec, type Decimal } from '@erp/kernel';
import { el, leaf } from './xml.js';

/**
 * Anexo de retenciones en la fuente bajo relación de dependencia (RDEP) — XML per the official RDEP.xsd and its ficha
 * técnica. Pure functions: the service passes the annual payroll figures (PayrollDataPort) and the income-tax table.
 *
 * Mapping of the Ecuadorian payroll concepts (localization/ec payroll-rules):
 *   suelSal ← SUELDO + LIQ_VACACIONES · sobSuelComRemu ← HE50 + HE100 + COMISIONES + BONO · decimTer ← D13_* · decimCuar ← D14_*
 *   fondoReserva ← FONDO_RESERVA (paid to the employee) · apoPerIess ← IESS_PERSONAL · valRet ← IMPUESTO_RENTA
 * Since 2023 personal expenses are a rebate on the tax (rebajaGastosPersonales), not deductions from the base.
 */

export interface Bracket { from: string | number; to?: string | number | null; rate: string | number }

export interface RdepEmployee {
  idType: string;                 // party idType
  idNumber: string;
  legalName: string;              // "APELLIDOS NOMBRES" (Ecuadorian order)
  establishment: string;          // 001
  familyBurdens: number;          // cargas familiares para la rebaja (0–5)
  disability?: { kind: '01' | '02' | '03'; percent: number; dependentIdType?: 'C' | 'P' | 'E'; dependentId?: string } | null;
  totals: Record<string, string>; // by concept code
  personalExpenseRebate: string;  // rebaja anual por gastos personales
}

const m2 = (v: Decimal | string | number) => dec(v).toFixed(2);
const sum = (t: Record<string, string>, ...codes: string[]) => codes.reduce((a, c) => a.plus(t[c] ?? 0), dec(0));

/** Progressive tax on an annual base (each bracket's rate applies to the part of the base inside it). */
export function progressiveTax(base: Decimal | string, table: Bracket[]): Decimal {
  const b = dec(base);
  let tax = dec(0);
  for (const r of table) {
    const from = dec(r.from);
    const to = r.to === null || r.to === undefined ? null : dec(r.to);
    if (b.lte(from)) break;
    const top = to && b.gt(to) ? to : b;
    tax = tax.plus(top.minus(from).times(r.rate).dividedBy(100));
  }
  return tax.toDecimalPlaces(2);
}

/** Surnames and given names for the SRI: letters and spaces only (ñ → n, accents removed); first two words are the surnames. */
export function splitName(legalName: string): { surnames: string; names: string } {
  const plain = legalName.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[ñÑ]/g, (c) => (c === 'ñ' ? 'n' : 'N'))
    .replace(/[^A-Za-z\s]/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase();
  const words = plain.split(' ');
  if (words.length <= 2) return { surnames: words[0] ?? 'SN', names: words[1] ?? 'SN' };
  return { surnames: words.slice(0, 2).join(' '), names: words.slice(2).join(' ') };
}

/** Figures of one employee, also used by the Formulario 107. */
export function rdepFigures(e: RdepEmployee, table: Bracket[]) {
  const t = e.totals;
  const salary = sum(t, 'SUELDO', 'LIQ_VACACIONES');
  const other = sum(t, 'HE50', 'HE100', 'COMISIONES', 'BONO');
  const taxable = salary.plus(other);
  const iess = sum(t, 'IESS_PERSONAL');
  const base = taxable.minus(iess);
  const caused = progressiveTax(base.lt(0) ? dec(0) : base, table);
  const rebate = dec(e.personalExpenseRebate || 0).gt(caused) ? caused : dec(e.personalExpenseRebate || 0);
  return {
    salary, other, d13: sum(t, 'D13_MENSUAL', 'D13_PAGO', 'LIQ_D13'), d14: sum(t, 'D14_MENSUAL', 'D14_PAGO', 'LIQ_D14'), reserveFund: sum(t, 'FONDO_RESERVA'),
    taxable, iess, base: base.lt(0) ? dec(0) : base, caused, rebate, afterRebate: caused.minus(rebate), withheld: sum(t, 'IMPUESTO_RENTA'),
  };
}

const ID: Record<string, string> = { national_id: 'C', passport: 'P', foreign_id: 'E' };

function employeeXml(e: RdepEmployee, table: Bracket[]) {
  const f = rdepFigures(e, table);
  const n = splitName(e.legalName);
  const d = e.disability;
  return el('datRetRelDep', null,
    el('empleado', null,
      leaf('benGalpg', 'NO'), leaf('enfcatastro', 'NO'), leaf('numCargRebGastPers', Math.max(0, Math.min(5, e.familyBurdens))),
      leaf('tipIdRet', ID[e.idType] ?? 'C'), leaf('idRet', e.idNumber), leaf('apellidoTrab', n.surnames), leaf('nombreTrab', n.names),
      leaf('estab', e.establishment), leaf('residenciaTrab', '01'), leaf('paisResidencia', '593'), leaf('aplicaConvenio', 'NA'),
      leaf('tipoTrabajDiscap', d ? d.kind : '04'), leaf('porcentajeDiscap', d ? d.percent : 0), leaf('tipIdDiscap', d ? d.dependentIdType ?? 'C' : 'N'),
      d?.dependentId ? leaf('idDiscap', d.dependentId) : '',
    ),
    leaf('suelSal', m2(f.salary)), leaf('sobSuelComRemu', m2(f.other)), leaf('partUtil', '0.00'), leaf('intGrabGen', '0.00'), leaf('impRentEmpl', '0.00'),
    leaf('decimTer', m2(f.d13)), leaf('decimCuar', m2(f.d14)), leaf('fondoReserva', m2(f.reserveFund)), leaf('salarioDigno', '0.00'), leaf('otrosIngRenGrav', '0.00'),
    leaf('ingGravConEsteEmpl', m2(f.taxable)), leaf('sisSalNet', 1), leaf('apoPerIess', m2(f.iess)), leaf('aporPerIessConOtrosEmpls', '0.00'),
    leaf('deducVivienda', '0.00'), leaf('deducSalud', '0.00'), leaf('deducEducartcult', '0.00'), leaf('deducAliement', '0.00'), leaf('deducVestim', '0.00'),
    leaf('exoDiscap', '0.00'), leaf('exoTerEd', '0.00'), leaf('basImp', m2(f.base)), leaf('impRentCaus', m2(f.caused)),
    leaf('rebajaGastosPersonales', m2(f.rebate)), leaf('impuestoRentaRebajaGastosPersonales', m2(f.afterRebate)),
    leaf('valRetAsuOtrosEmpls', '0.00'), leaf('valImpAsuEsteEmpl', '0.00'), leaf('valRet', m2(f.withheld)),
  );
}

export function buildRdepXml(input: { ruc: string; year: number; employees: RdepEmployee[]; table: Bracket[]; publicEmployer?: boolean }): string {
  return `<?xml version="1.0" encoding="UTF-8"?>${el('rdep', null,
    leaf('numRuc', input.ruc), leaf('anio', input.year), leaf('tipoEmpleador', input.publicEmployer ? 'PUBLICO' : 'PRIVADO_MIXTO'), leaf('enteSegSocial', 'IESS'),
    input.employees.length ? el('retRelDep', null, ...input.employees.map((e) => employeeXml(e, input.table))) : '',
  )}`;
}
