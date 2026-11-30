import { Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { DbService, NumberingService, RolesService, TemplatesService } from '@erp/core';
import { newId } from '@erp/kernel';
import { OPTICS_ENTITIES } from '../contracts/index.js';
import { recordTemplate, type Section } from '../infrastructure/schema.js';

/** Starting record templates: the business edits them (Óptica y clínicas → Configuración) without code. */
export const DEFAULT_TEMPLATES: Array<{ code: string; name: string; specialty: string; sections: Section[] }> = [
  {
    code: 'OPT-GEN', name: 'Consulta optométrica', specialty: 'Optometría', sections: [
      { key: 'anamnesis', title: 'Anamnesis', fields: [
        { key: 'reason', label: 'Motivo de consulta', type: 'textarea', required: true },
        { key: 'history', label: 'Antecedentes oculares y familiares', type: 'textarea' },
        { key: 'uses_glasses', label: 'Usa lentes actualmente', type: 'boolean' },
        { key: 'screen_hours', label: 'Horas diarias frente a pantallas', type: 'number', unit: 'h', min: 0, max: 24 },
      ] },
      { key: 'exam', title: 'Examen visual', fields: [
        { key: 'va_od', label: 'Agudeza visual OD sin corrección', type: 'text' },
        { key: 'va_oi', label: 'Agudeza visual OI sin corrección', type: 'text' },
        { key: 'refraction', label: 'Refracción final', type: 'refraction', required: true },
        { key: 'iop_od', label: 'Presión intraocular OD', type: 'number', unit: 'mmHg', min: 5, max: 60 },
        { key: 'iop_oi', label: 'Presión intraocular OI', type: 'number', unit: 'mmHg', min: 5, max: 60 },
        { key: 'biomicroscopy', label: 'Biomicroscopía', type: 'textarea' },
      ] },
      { key: 'plan', title: 'Plan', fields: [
        { key: 'lens_recommendation', label: 'Lente recomendado', type: 'select', options: ['Monofocal', 'Bifocal', 'Progresivo', 'Ocupacional', 'Lente de contacto'] },
        { key: 'next_control', label: 'Próximo control', type: 'date' },
      ] },
    ],
  },
  {
    code: 'MED-GEN', name: 'Consulta de medicina general', specialty: 'Medicina general', sections: [
      { key: 'anamnesis', title: 'Anamnesis', fields: [
        { key: 'reason', label: 'Motivo de consulta', type: 'textarea', required: true },
        { key: 'current_illness', label: 'Enfermedad actual', type: 'textarea' },
        { key: 'history', label: 'Antecedentes personales y familiares', type: 'textarea' },
      ] },
      { key: 'exam', title: 'Examen físico', fields: [
        { key: 'vitals', label: 'Signos vitales', type: 'vitals', required: true },
        { key: 'physical_exam', label: 'Examen físico', type: 'textarea' },
      ] },
    ],
  },
];

const RX_TEMPLATE = `<header class="head"><div><h1>{{default company.tradeName company.legalName}}</h1><p>{{company.legalName}} · RUC {{company.taxId}}</p></div>
<div class="doc"><h2>{{#if record.isOptical}}RECETA ÓPTICA{{else}}RECETA MÉDICA{{/if}}</h2><p>{{record.number}} · {{date record.issuedDate}}</p></div></header>
<table class="info"><tr><th>Paciente</th><td>{{record.patientName}}</td><th>Historia</th><td>{{record.recordNumber}}</td></tr>
<tr><th>Identificación</th><td>{{record.patientIdNumber}}</td><th>Edad</th><td>{{default record.age "—"}}</td></tr></table>
{{#if record.isOptical}}
<table class="lines rx"><thead><tr><th></th><th>Esfera</th><th>Cilindro</th><th>Eje</th><th>Adición</th><th>Prisma</th><th>AV</th></tr></thead><tbody>
<tr><th>OD</th><td>{{default record.optical.od.sphere "—"}}</td><td>{{default record.optical.od.cylinder "—"}}</td><td>{{default record.optical.od.axis "—"}}</td><td>{{default record.optical.od.add "—"}}</td><td>{{default record.optical.od.prism "—"}}</td><td>{{default record.optical.od.va "—"}}</td></tr>
<tr><th>OI</th><td>{{default record.optical.oi.sphere "—"}}</td><td>{{default record.optical.oi.cylinder "—"}}</td><td>{{default record.optical.oi.axis "—"}}</td><td>{{default record.optical.oi.add "—"}}</td><td>{{default record.optical.oi.prism "—"}}</td><td>{{default record.optical.oi.va "—"}}</td></tr>
</tbody></table>
<p>DP: {{default record.optical.pd "—"}} mm · Lente: {{default record.optical.lensType "—"}} · Uso: {{default record.optical.use "—"}}</p>
{{else}}
<table class="lines"><thead><tr><th>Medicamento</th><th>Dosis</th><th>Frecuencia</th><th>Duración</th><th>Indicaciones</th></tr></thead><tbody>
{{#each record.items}}<tr><td>{{drug}} {{default presentation ""}}</td><td>{{default dose ""}}</td><td>{{default frequency ""}}</td><td>{{default duration ""}}</td><td>{{default instructions ""}}</td></tr>{{/each}}
</tbody></table>
{{/if}}
{{#if record.notes}}<p class="pre">{{record.notes}}</p>{{/if}}
{{#if record.validUntil}}<p>Válida hasta {{date record.validUntil}}</p>{{/if}}
<div class="sign"><p>____________________________</p><p>{{record.practitionerName}}</p><p>{{record.specialty}}{{#if record.licenseNumber}} · Reg. {{record.licenseNumber}}{{/if}}</p></div>`;
const RX_CSS = `body{font-family:Helvetica,Arial,sans-serif;font-size:10.5pt;color:#1d2733}.head{display:flex;justify-content:space-between;border-bottom:2px solid #0e5a6b;margin-bottom:10px}
h1{font-size:13pt;margin:0}h2{font-size:12pt;margin:0;color:#0e5a6b}.doc{text-align:right}table{border-collapse:collapse;width:100%;margin:8px 0}
.info th{text-align:left;color:#4a5868;font-weight:500;padding:3px;width:15%}.lines th{background:#e6f0f2;text-align:left;padding:4px}.lines td{padding:4px;border-bottom:1px solid #dce2e8}
.rx td,.rx th{text-align:center}.pre{white-space:pre-wrap}.sign{margin-top:70px;text-align:center}.sign p{margin:2px}`;

@Injectable()
export class OpticsSetup {
  constructor(private readonly db: DbService, private readonly numbering: NumberingService, private readonly roles: RolesService, private readonly templates: TemplatesService) {}

  async seed() {
    for (const [entity, code, name, pattern] of [
      [OPTICS_ENTITIES.patient, 'CLI-HC', 'Historia clínica', 'HC-{seq:6}'],
      [OPTICS_ENTITIES.prescription, 'CLI-REC', 'Receta', 'REC-{yyyy}-{seq:5}'],
      [OPTICS_ENTITIES.labOrder, 'CLI-LAB', 'Orden de laboratorio', 'LAB-{yyyy}-{seq:5}'],
    ] as const) {
      if (await this.numbering.typeForEntity(entity)) continue;
      const t = await this.numbering.createType({ entity, code, name });
      await this.numbering.createSeries(t.id, { code: 'GEN', pattern, isDefault: true, gapless: true });
    }
    const existing = (await this.roles.list()).map((r) => r.code);
    for (const [code, name, description, permissions] of [
      ['clinic_reception', 'Recepción de clínica / óptica', 'Pacientes, agenda, facturación de consultas y entrega de órdenes; no ve la historia clínica',
        ['core.party.read', 'core.party.write', 'inventory.product.read', 'optics.patient.read', 'optics.patient.write', 'optics.appointment.read', 'optics.appointment.write',
          'optics.lab.read', 'optics.lab.write', 'optics.billing.create', 'sales.invoice.read', 'sales.invoice.write', 'sales.invoice.post', 'sales.collection.write']],
      ['clinician', 'Profesional de salud', 'Atiende pacientes: historia clínica, recetas y órdenes de laboratorio',
        ['core.party.read', 'inventory.product.read', 'optics.patient.read', 'optics.patient.write', 'optics.appointment.read', 'optics.appointment.write', 'optics.clinical.read',
          'optics.clinical.write', 'optics.lab.read', 'optics.lab.write']],
    ] as const) {
      if (!existing.includes(code)) await this.roles.create({ code, name, description, permissions: [...permissions] }).catch(() => undefined);
    }
    for (const t of DEFAULT_TEMPLATES) {
      const [has] = await this.db.q.select({ id: recordTemplate.id }).from(recordTemplate).where(and(eq(recordTemplate.companyId, this.db.companyId), eq(recordTemplate.code, t.code)));
      if (!has) await this.db.q.insert(recordTemplate).values({ id: newId(), companyId: this.db.companyId, ...t });
    }
    if (!(await this.templates.defaultFor(OPTICS_ENTITIES.prescription))) {
      await this.templates.create({ entity: OPTICS_ENTITIES.prescription, code: 'RECETA', name: 'Receta', content: RX_TEMPLATE, css: RX_CSS, isDefault: true });
    }
  }
}
