import { Injectable } from '@nestjs/common';
import { NumberingService, RolesService } from '@erp/core';
import { REAL_ESTATE_ENTITIES } from '../contracts/index.js';

@Injectable()
export class RealEstateSetup {
  constructor(private readonly numbering: NumberingService, private readonly roles: RolesService) {}

  async seed() {
    for (const [entity, code, name, pattern] of [
      [REAL_ESTATE_ENTITIES.lease, 'RE-ARR', 'Contrato de arriendo', 'ARR-{seq:5}'],
      [REAL_ESTATE_ENTITIES.sale, 'RE-VTA', 'Contrato de venta', 'VTA-{seq:5}'],
      [REAL_ESTATE_ENTITIES.maintenance, 'RE-MNT', 'Solicitud de mantenimiento', 'MNT-{seq:5}'],
    ] as const) {
      if (await this.numbering.typeForEntity(entity)) continue;
      const t = await this.numbering.createType({ entity, code, name });
      await this.numbering.createSeries(t.id, { code: 'GEN', pattern, isDefault: true, gapless: true });
    }
    const existing = (await this.roles.list()).map((r) => r.code);
    for (const [code, name, description, permissions] of [
      ['property_manager', 'Administrador de propiedades', 'Propiedades, contratos, cobranza y mantenimiento',
        ['core.party.read', 'core.party.write', 'inventory.product.read', 'real_estate.*', 'sales.invoice.read', 'sales.invoice.write', 'sales.invoice.post', 'sales.collection.write', 'sales.receivable.read']],
      ['maintenance_coordinator', 'Coordinador de mantenimiento', 'Atiende solicitudes de mantenimiento',
        ['core.party.read', 'real_estate.property.read', 'real_estate.maintenance.read', 'real_estate.maintenance.write']],
    ] as const) {
      if (!existing.includes(code)) await this.roles.create({ code, name, description, permissions: [...permissions] }).catch(() => undefined);
    }
  }
}
