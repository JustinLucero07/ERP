import { Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { ID_TYPES } from '../contracts/ports.js';
import { Input, RequirePermission, ValidBody, ValidQuery } from '../platform/http/decorators.js';
import { PartiesService } from './parties.service.js';

const idType = z.enum(ID_TYPES as [string, ...string[]]);
const optText = (max: number) => z.string().trim().max(max).nullable().optional();
const AddressBody = z.object({
  kind: z.enum(['main', 'billing', 'shipping', 'other']).optional(), line1: z.string().trim().min(1).max(300), line2: optText(300),
  city: optText(100), region: optText(100), countryCode: z.string().length(2).nullable().optional(), postalCode: optText(20),
  isDefault: z.boolean().optional(),
});
const ContactBody = z.object({ name: z.string().trim().min(1).max(200), position: optText(100), email: z.email().nullable().optional(), phone: optText(50) });
const baseParty = {
  kind: z.enum(['person', 'organization']), idType, idNumber: z.string().trim().min(1).max(30),
  legalName: z.string().trim().min(2).max(300), tradeName: optText(300), email: z.email().nullable().optional(),
  phone: optText(50), website: optText(200), tags: z.array(z.string().max(50)).max(30).optional(), notes: optText(4000),
  status: z.enum(['active', 'inactive', 'blocked']).optional(),
};
const custom = z.record(z.string(), z.unknown()).optional();
const CreatePartyBody = z.object({
  ...baseParty, roles: z.array(z.string().min(1)).min(1), addresses: z.array(AddressBody).max(20).optional(),
  contacts: z.array(ContactBody).max(50).optional(), custom,
});
const UpdatePartyBody = z.object(baseParty).partial().extend({ version: z.number().int().optional(), custom });
/** `cf.<key>=<value>` query params filter by custom field value */
const ListQuery = z.looseObject({
  q: z.string().max(100).optional(), role: z.string().optional(), status: z.enum(['active', 'inactive', 'blocked']).optional(),
  cursor: z.uuid().optional(), limit: z.coerce.number().int().min(1).max(200).default(50),
}).transform((v) => {
  const customFilters: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(v)) {
    if (k.startsWith('cf.') && /^cf\.[a-z][a-z0-9_]{0,49}$/.test(k) && typeof val === 'string') {
      customFilters[k.slice(3)] = val === 'true' ? true : val === 'false' ? false : /^-?\d+(\.\d+)?$/.test(val) ? Number(val) : val;
    }
  }
  return { q: v.q, role: v.role, status: v.status, cursor: v.cursor, limit: v.limit, custom: customFilters };
});
const ValidateBody = z.object({ idType, idNumber: z.string().min(1).max(30) });
const RoleBody = z.object({ roleCode: z.string().min(1) });

@ApiTags('parties')
@Controller('parties')
export class PartiesController {
  constructor(private readonly parties: PartiesService) {}

  @RequirePermission('core.party.read') @Get() @Input({ query: ListQuery })
  list(@ValidQuery() q: z.output<typeof ListQuery>) { return this.parties.list(q as never); }

  @RequirePermission('core.party.read') @Get('roles')
  roles() { return this.parties.availableRoles(); }

  @RequirePermission('core.party.read') @Post('validate-tax-id') @HttpCode(200) @Input({ body: ValidateBody })
  validate(@ValidBody() b: z.infer<typeof ValidateBody>) { return this.parties.validateTaxId(b.idType as never, b.idNumber); }

  @RequirePermission('core.party.read') @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) { return this.parties.get(id); }

  @RequirePermission('core.party.write') @Post() @Input({ body: CreatePartyBody })
  create(@ValidBody() b: z.infer<typeof CreatePartyBody>) { return this.parties.create(b as never); }

  @RequirePermission('core.party.write') @Patch(':id') @Input({ body: UpdatePartyBody })
  update(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof UpdatePartyBody>) { return this.parties.update(id, b as never); }

  @RequirePermission('core.party.delete') @Delete(':id') @HttpCode(204)
  async remove(@Param('id', ParseUUIDPipe) id: string) { await this.parties.remove(id); }

  @RequirePermission('core.party.write') @Post(':id/roles') @Input({ body: RoleBody })
  addRole(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof RoleBody>) { return this.parties.addRole(id, b.roleCode); }

  @RequirePermission('core.party.write') @Delete(':id/roles/:roleCode')
  removeRole(@Param('id', ParseUUIDPipe) id: string, @Param('roleCode') roleCode: string) { return this.parties.removeRole(id, roleCode); }

  @RequirePermission('core.party.write') @Post(':id/addresses') @Input({ body: AddressBody })
  async addAddress(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof AddressBody>) {
    await this.parties.addAddress(id, b);
    return this.parties.get(id);
  }

  @RequirePermission('core.party.write') @Patch(':id/addresses/:addressId') @Input({ body: AddressBody.partial() })
  updateAddress(@Param('id', ParseUUIDPipe) id: string, @Param('addressId', ParseUUIDPipe) addressId: string, @ValidBody() b: Partial<z.infer<typeof AddressBody>>) {
    return this.parties.updateAddress(id, addressId, b);
  }

  @RequirePermission('core.party.write') @Delete(':id/addresses/:addressId')
  removeAddress(@Param('id', ParseUUIDPipe) id: string, @Param('addressId', ParseUUIDPipe) addressId: string) { return this.parties.removeAddress(id, addressId); }

  @RequirePermission('core.party.write') @Post(':id/contacts') @Input({ body: ContactBody })
  async addContact(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof ContactBody>) {
    await this.parties.addContact(id, b);
    return this.parties.get(id);
  }

  @RequirePermission('core.party.write') @Patch(':id/contacts/:contactId') @Input({ body: ContactBody.partial() })
  updateContact(@Param('id', ParseUUIDPipe) id: string, @Param('contactId', ParseUUIDPipe) contactId: string, @ValidBody() b: Partial<z.infer<typeof ContactBody>>) {
    return this.parties.updateContact(id, contactId, b);
  }

  @RequirePermission('core.party.write') @Delete(':id/contacts/:contactId')
  removeContact(@Param('id', ParseUUIDPipe) id: string, @Param('contactId', ParseUUIDPipe) contactId: string) { return this.parties.removeContact(id, contactId); }
}
