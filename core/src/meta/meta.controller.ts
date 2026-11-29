import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { MenuItem } from '@erp/module-sdk';
import { DbService } from '../platform/db/db.service.js';
import { TenantLevel } from '../platform/http/decorators.js';
import { ModuleActivationService } from '../platform/modules/module-activation.service.js';
import { ModuleRegistry } from '../platform/modules/module-registry.js';
import { PermissionService } from '../platform/security/permission.service.js';

@ApiTags('meta')
@Controller('meta')
export class MetaController {
  constructor(
    private readonly db: DbService,
    private readonly registry: ModuleRegistry,
    private readonly activation: ModuleActivationService,
    private readonly permissions: PermissionService,
  ) {}

  /** Navigation for the current user: only enabled modules and items they have permission for. */
  @TenantLevel()
  @Get('menu')
  async menu() {
    const companyId = this.db.ctx.companyId;
    if (!companyId) return [];
    const enabled = await this.activation.enabledModules(companyId);
    const filter = async (items: MenuItem[]): Promise<MenuItem[]> => {
      const out: MenuItem[] = [];
      for (const item of items) {
        if (item.permission && !(await this.permissions.can(item.permission))) continue;
        const children = item.children ? await filter(item.children) : undefined;
        if (item.children && !children?.length) continue;
        out.push({ ...item, ...(children ? { children } : {}) });
      }
      return out;
    };
    return filter(this.registry.menus().filter((m) => enabled.has(m.moduleCode)));
  }

  /** Entities declared by enabled modules (base for custom fields, workflows and numbering in Phase 1b). */
  @TenantLevel()
  @Get('entities')
  async entities() {
    const companyId = this.db.ctx.companyId;
    const enabled = companyId ? await this.activation.enabledModules(companyId) : new Set<string>();
    return this.registry.all.filter((m) => enabled.has(m.code)).flatMap((m) => (m.entities ?? []).map((e) => ({ ...e, module: m.code })));
  }
}
