import { Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { PasswordSchema } from '../auth/password.js';
import { Input, RequirePermission, ValidBody } from '../platform/http/decorators.js';
import { RolesService } from './roles.service.js';
import { UsersService } from './users.service.js';

const CreateUserBody = z.object({
  email: z.email().max(200), fullName: z.string().trim().min(2).max(200), password: PasswordSchema,
  locale: z.string().optional(), isTenantAdmin: z.boolean().optional(),
});
const UpdateUserBody = z.object({
  version: z.number().int().optional(), fullName: z.string().trim().min(2).max(200).optional(), locale: z.string().optional(),
  status: z.enum(['active', 'disabled']).optional(), isTenantAdmin: z.boolean().optional(),
});
const PasswordBody = z.object({ password: PasswordSchema });
const AssignRoleBody = z.object({
  roleId: z.uuid(), scopeType: z.enum(['company', 'branch', 'warehouse']).default('company'), scopeId: z.uuid().nullable().optional(),
}).refine((v) => (v.scopeType === 'company') === !v.scopeId, { message: 'scopeId es obligatorio solo para sucursal o bodega', path: ['scopeId'] });
const MembershipBody = z.object({ companyId: z.uuid(), isDefault: z.boolean().optional() });

const permissionCode = z.string().regex(/^(\*|[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){0,2}(\.\*)?)$/);
const RoleBody = z.object({
  code: z.string().trim().min(2).max(50).regex(/^[a-z0-9_-]+$/), name: z.string().trim().min(2).max(100),
  description: z.string().max(500).nullable().optional(), permissions: z.array(permissionCode).optional(),
});
const UpdateRoleBody = z.object({ version: z.number().int().optional(), name: z.string().trim().min(2).max(100).optional(), description: z.string().max(500).nullable().optional() });
const RolePermissionsBody = z.object({ permissions: z.array(permissionCode) });

@ApiTags('security')
@Controller()
export class SecurityController {
  constructor(private readonly users: UsersService, private readonly roles: RolesService) {}

  @RequirePermission('core.user.read') @Get('users')
  listUsers() { return this.users.list(); }

  @RequirePermission('core.user.read') @Get('users/:id')
  getUser(@Param('id', ParseUUIDPipe) id: string) { return this.users.get(id); }

  @RequirePermission('core.user.write') @Post('users') @Input({ body: CreateUserBody })
  createUser(@ValidBody() body: z.infer<typeof CreateUserBody>) { return this.users.create(body); }

  @RequirePermission('core.user.write') @Patch('users/:id') @Input({ body: UpdateUserBody })
  updateUser(@Param('id', ParseUUIDPipe) id: string, @ValidBody() body: z.infer<typeof UpdateUserBody>) { return this.users.update(id, body); }

  @RequirePermission('core.user.write') @Put('users/:id/password') @HttpCode(204) @Input({ body: PasswordBody })
  async setPassword(@Param('id', ParseUUIDPipe) id: string, @ValidBody() body: z.infer<typeof PasswordBody>) { await this.users.setPassword(id, body.password); }

  @RequirePermission('core.user.read') @Get('users/:id/roles')
  userRoles(@Param('id', ParseUUIDPipe) id: string) { return this.users.roles(id); }

  @RequirePermission('core.user.write') @Post('users/:id/roles') @Input({ body: AssignRoleBody })
  assignRole(@Param('id', ParseUUIDPipe) id: string, @ValidBody() body: z.infer<typeof AssignRoleBody>) { return this.users.assignRole(id, body); }

  @RequirePermission('core.user.write') @Delete('users/:id/roles/:assignmentId')
  removeRole(@Param('id', ParseUUIDPipe) id: string, @Param('assignmentId', ParseUUIDPipe) assignmentId: string) { return this.users.removeRole(id, assignmentId); }

  @RequirePermission('core.user.write') @Post('users/:id/companies') @Input({ body: MembershipBody })
  addCompany(@Param('id', ParseUUIDPipe) id: string, @ValidBody() body: z.infer<typeof MembershipBody>) { return this.users.addToCompany(id, body.companyId, body.isDefault); }

  @RequirePermission('core.user.write') @Delete('users/:id/companies/:companyId')
  removeCompany(@Param('id', ParseUUIDPipe) id: string, @Param('companyId', ParseUUIDPipe) companyId: string) { return this.users.removeFromCompany(id, companyId); }

  @RequirePermission('core.role.read') @Get('permissions')
  permissions() { return this.roles.catalog(); }

  @RequirePermission('core.role.read') @Get('roles')
  listRoles() { return this.roles.list(); }

  @RequirePermission('core.role.read') @Get('roles/:id')
  getRole(@Param('id', ParseUUIDPipe) id: string) { return this.roles.get(id); }

  @RequirePermission('core.role.write') @Post('roles') @Input({ body: RoleBody })
  createRole(@ValidBody() body: z.infer<typeof RoleBody>) { return this.roles.create(body); }

  @RequirePermission('core.role.write') @Patch('roles/:id') @Input({ body: UpdateRoleBody })
  updateRole(@Param('id', ParseUUIDPipe) id: string, @ValidBody() body: z.infer<typeof UpdateRoleBody>) { return this.roles.update(id, body); }

  @RequirePermission('core.role.write') @Put('roles/:id/permissions') @Input({ body: RolePermissionsBody })
  setRolePermissions(@Param('id', ParseUUIDPipe) id: string, @ValidBody() body: z.infer<typeof RolePermissionsBody>) { return this.roles.setPermissions(id, body.permissions); }

  @RequirePermission('core.role.write') @Delete('roles/:id') @HttpCode(204)
  async deleteRole(@Param('id', ParseUUIDPipe) id: string) { await this.roles.remove(id); }
}
