import { Injectable } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import type { ImportColumn, ImportHandler, ImportUnit, SampleDataProvider } from '@erp/module-sdk';
import { DbService } from '../platform/db/db.service.js';
import { party } from '../platform/db/schema.js';
import type { IdType } from '../contracts/ports.js';
import { PartiesService } from '../parties/parties.service.js';

const ID_TYPES: Record<string, IdType> = { 'Tributario (RUC)': 'tax_id', 'Cédula': 'national_id', 'Pasaporte': 'passport', 'Del exterior': 'foreign_id', 'Consumidor final': 'final_consumer' };
export const PARTY_COLUMNS: ImportColumn[] = [
  { key: 'idType', header: 'Tipo de identificación', type: 'enum', required: true, options: Object.keys(ID_TYPES), example: 'Tributario (RUC)' },
  { key: 'idNumber', header: 'Identificación', type: 'text', required: true, example: '1793842062001', help: 'Se valida con las reglas del país (RUC y cédula en Ecuador)' },
  { key: 'legalName', header: 'Razón social / nombre', type: 'text', required: true, example: 'Distribuidora Andina S.A.' },
  { key: 'tradeName', header: 'Nombre comercial', type: 'text', example: 'Andina' },
  { key: 'email', header: 'Correo', type: 'text', example: 'compras@andina.ec' },
  { key: 'phone', header: 'Teléfono', type: 'text', example: '022500100' },
  { key: 'address', header: 'Dirección', type: 'text', example: 'Av. Amazonas N24-100' },
  { key: 'city', header: 'Ciudad', type: 'text', example: 'Quito' },
  { key: 'notes', header: 'Notas', type: 'text' },
];

/** Customers / suppliers: new parties are created; an existing one (same identification) gets the role added. */
@Injectable()
abstract class PartiesImporter implements ImportHandler {
  protected abstract readonly role: 'customer' | 'supplier';
  constructor(private readonly db: DbService, private readonly parties: PartiesService) {}
  async importUnit(unit: ImportUnit) {
    const r = unit.rows[0]!;
    const idType = ID_TYPES[String(r.idType)]!;
    const [found] = await this.db.q.select({ id: party.id }).from(party)
      .where(and(eq(party.companyId, this.db.companyId), eq(party.idNumber, String(r.idNumber)), isNull(party.deletedAt)));
    if (found) { await this.parties.addRole(found.id, this.role); return; }
    await this.parties.create({
      kind: idType === 'tax_id' ? 'organization' : 'person',
      idType, idNumber: String(r.idNumber), legalName: String(r.legalName), tradeName: (r.tradeName as string) ?? null, email: (r.email as string) ?? null,
      phone: (r.phone as string) ?? null, notes: (r.notes as string) ?? null, roles: [this.role],
      addresses: r.address ? [{ kind: 'main', line1: String(r.address), city: (r.city as string) ?? null, isDefault: true }] : [],
    });
  }
}
@Injectable() export class CustomersImporter extends PartiesImporter { protected readonly role = 'customer' as const; }
@Injectable() export class SuppliersImporter extends PartiesImporter { protected readonly role = 'supplier' as const; }

/** Generic example data: a couple of customers and a supplier (identifications valid for Ecuador and in the generic format). */
@Injectable()
export class CoreSampleData implements SampleDataProvider {
  constructor(private readonly parties: PartiesService) {}
  async load() {
    const create = (idNumber: string, legalName: string, roles: string[], email: string) =>
      this.parties.create({ kind: 'organization', idType: 'tax_id', idNumber, legalName, roles, email }).catch(() => undefined);
    await create('1793842062001', 'Cliente de Ejemplo S.A.', ['customer'], 'compras@cliente.ejemplo');
    await create('1792718309001', 'Comercial Ejemplo Cía. Ltda.', ['customer'], 'pagos@comercial.ejemplo');
    await create('1795029113001', 'Proveedor de Ejemplo S.A.', ['supplier'], 'ventas@proveedor.ejemplo');
  }
}
