import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { DatasetDef, SampleDataProvider, WidgetData, WidgetProvider } from '@erp/module-sdk';
import { companyToday, CoreSampleData, DbService, PortRegistryService } from '@erp/core';
import { InventoryPortToken } from '@erp/inventory/contracts';
import { ClinicService } from './application/clinic.service.js';
import { RecordsService } from './application/records.service.js';

export const OPTICS_DATASETS: DatasetDef[] = [{
  code: 'optics.appointments', label: 'Citas', description: 'Agenda por profesional y tipo de cita (sin datos clínicos)', permission: 'optics.report.read', dateField: 'date',
  sql: `select (a.starts_at at time zone (select timezone from core.company where id = a.company_id))::date as "date", pp.legal_name as "practitioner", pr.specialty as "specialty",
    t.name as "type", a.status as "status", p.record_number as "recordNumber", case when a.invoice_id is null then 'No' else 'Sí' end as "invoiced"
    from clinic.appointment a join clinic.practitioner pr on pr.id = a.practitioner_id join core.party pp on pp.id = pr.party_id join clinic.appointment_type t on t.id = a.appointment_type_id
    join clinic.patient p on p.id = a.patient_id`,
  fields: [
    { key: 'date', label: 'Fecha', type: 'date' }, { key: 'practitioner', label: 'Profesional', type: 'text' }, { key: 'specialty', label: 'Especialidad', type: 'text' },
    { key: 'type', label: 'Tipo de cita', type: 'text' }, { key: 'status', label: 'Estado', type: 'text' }, { key: 'recordNumber', label: 'Historia', type: 'text' },
    { key: 'invoiced', label: 'Facturada', type: 'text' },
  ],
  assistant: {
    topic: 'citas', description: 'Agenda de citas por profesional, tipo o estado (sin datos clínicos).',
    measures: [], documents: { field: '*', label: 'citas' },
    groups: { profesional: 'practitioner', tipo: 'type', estado: 'status', facturada: 'invoiced', mes: 'date' }, search: ['practitioner', 'type', 'status', 'specialty'],
    list: ['date', 'practitioner', 'type', 'status', 'invoiced'],
  },
}];

@Injectable()
export class AgendaTodayWidget implements WidgetProvider {
  constructor(private readonly db: DbService) {}
  async load(): Promise<WidgetData> {
    const today = await companyToday(this.db);
    const r = (await this.db.q.execute(sql`select to_char(a.starts_at at time zone co.timezone, 'HH24:MI') as at, pa.legal_name as patient, t.name as type, a.status
      from clinic.appointment a join core.company co on co.id = a.company_id join clinic.patient p on p.id = a.patient_id join core.party pa on pa.id = p.party_id
      join clinic.appointment_type t on t.id = a.appointment_type_id where (a.starts_at at time zone co.timezone)::date = ${today}::date and a.status <> 'cancelled'
      order by a.starts_at limit 12`)).rows as Array<{ at: string; patient: string; type: string; status: string }>;
    const label: Record<string, string> = { scheduled: 'Programada', confirmed: 'Confirmada', attended: 'Atendida', no_show: 'No asistió' };
    return { kind: 'list', empty: 'No hay citas hoy', link: '/optics/agenda',
      items: r.map((x) => ({ label: `${x.at} · ${x.patient}`, value: `${x.type} · ${label[x.status] ?? x.status}`, tone: x.status === 'attended' ? 'ok' as const : x.status === 'no_show' ? 'warn' as const : 'neutral' as const })) };
  }
}

/** Example optical store / practice: consultation service, a practitioner with office hours, appointment types and a patient. */
@Injectable()
abstract class ClinicSampleBase implements SampleDataProvider {
  protected abstract readonly specialty: string;
  protected abstract readonly template: string;
  constructor(private readonly core: CoreSampleData, private readonly ports: PortRegistryService, private readonly clinic: ClinicService, private readonly records: RecordsService) {}
  async load() {
    await this.core.load();
    const inv = await this.ports.resolve(InventoryPortToken);
    const consult = await inv.ensureProduct({ code: 'CONS-EJ', name: `Consulta de ${this.specialty.toLowerCase()} (ejemplo)`, type: 'service', uomCode: 'UND', saleTaxCode: 'IVA0', salePrice: '25' });
    await this.clinic.savePractitioner(null, { party: { idType: 'national_id', idNumber: '1715223481', legalName: 'Profesional de Ejemplo' }, code: 'P01', specialty: this.specialty,
      schedule: [1, 2, 3, 4, 5].flatMap((d) => [{ weekday: d, startTime: '09:00', endTime: '13:00' }, { weekday: d, startTime: '15:00', endTime: '18:00' }]) });
    const tpl = (await this.records.listTemplates()).find((t) => t.code === this.template);
    await this.clinic.saveType(null, { code: 'CONS', name: 'Consulta', minutes: 30, serviceProductId: consult.id, recordTemplateId: tpl?.id ?? null });
    await this.clinic.savePatient(null, { party: { idType: 'national_id', idNumber: '0927336156', legalName: 'Paciente de Ejemplo' }, birthDate: '1990-05-10', sex: 'female' });
  }
}
@Injectable() export class OpticsSample extends ClinicSampleBase { protected readonly specialty = 'Optometría'; protected readonly template = 'OPT-GEN'; }
@Injectable() export class ClinicSample extends ClinicSampleBase { protected readonly specialty = 'Medicina general'; protected readonly template = 'MED-GEN'; }
