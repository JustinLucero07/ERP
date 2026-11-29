import { Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { isDateOnly } from '@erp/kernel';
import { Input, RequirePermission, TenantLevel, ValidBody, ValidQuery } from '../platform/http/decorators.js';
import { FinanceService } from './finance.service.js';

const date = z.string().refine(isDateOnly, 'Fecha inválida (AAAA-MM-DD)');
const decimal = (scale: number) => z.string().regex(new RegExp(`^\\d{1,10}(\\.\\d{1,${scale}})?$`), 'Número decimal inválido');
const cur = z.string().length(3).toUpperCase();

const RateBody = z.object({ fromCode: cur, toCode: cur, rateDate: date, rate: decimal(10) });
const RatesQuery = z.object({ from: cur.optional(), to: cur.optional(), dateFrom: date.optional(), dateTo: date.optional() });
const EffectiveQuery = z.object({ from: cur, to: cur, date });
const taxKind = z.enum(['vat', 'excise', 'withholding_income', 'withholding_vat', 'other']);
const TaxBody = z.object({
  code: z.string().trim().min(1).max(30), name: z.string().trim().min(1).max(200), kind: taxKind, rate: decimal(6),
  calcBase: z.enum(['subtotal', 'subtotal_plus_excise', 'tax_amount', 'fixed_per_unit']).optional(),
  isIncludedInPrice: z.boolean().optional(), validFrom: date.optional(), validTo: date.nullable().optional(),
  locData: z.record(z.string(), z.unknown()).optional(), isActive: z.boolean().optional(),
});
const UpdateTaxBody = TaxBody.partial().extend({ version: z.number().int().optional() });
const TaxQuery = z.object({ kind: taxKind.optional(), active: z.enum(['true', 'false']).transform((v) => v === 'true').optional() });
const TaxGroupBody = z.object({ code: z.string().trim().min(1).max(30), name: z.string().trim().min(1).max(200), taxIds: z.array(z.uuid()) });
const UpdateTaxGroupBody = z.object({ name: z.string().trim().min(1).max(200).optional(), taxIds: z.array(z.uuid()).optional(), version: z.number().int().optional() });

@ApiTags('finance')
@Controller()
export class FinanceController {
  constructor(private readonly finance: FinanceService) {}

  /** Global catalog (no company data): available before the first company exists. */
  @TenantLevel() @Get('currencies')
  currencies() { return this.finance.currencies(); }

  @RequirePermission('core.currency.read') @Get('exchange-rates') @Input({ query: RatesQuery })
  rates(@ValidQuery() q: z.infer<typeof RatesQuery>) { return this.finance.listRates(q); }

  @RequirePermission('core.currency.read') @Get('exchange-rates/effective') @Input({ query: EffectiveQuery })
  effective(@ValidQuery() q: z.infer<typeof EffectiveQuery>) { return this.finance.effectiveRate(q.from, q.to, q.date); }

  @RequirePermission('core.exchange_rate.write') @Put('exchange-rates') @Input({ body: RateBody })
  upsertRate(@ValidBody() b: z.infer<typeof RateBody>) { return this.finance.upsertRate(b); }

  @RequirePermission('core.tax.read') @Get('taxes') @Input({ query: TaxQuery })
  taxes(@ValidQuery() q: z.infer<typeof TaxQuery>) { return this.finance.listTaxes(q); }

  @RequirePermission('core.tax.read') @Get('taxes/:id')
  tax(@Param('id', ParseUUIDPipe) id: string) { return this.finance.getTax(id); }

  @RequirePermission('core.tax.write') @Post('taxes') @Input({ body: TaxBody })
  createTax(@ValidBody() b: z.infer<typeof TaxBody>) { return this.finance.createTax(b); }

  @RequirePermission('core.tax.write') @Patch('taxes/:id') @Input({ body: UpdateTaxBody })
  updateTax(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof UpdateTaxBody>) { return this.finance.updateTax(id, b); }

  @RequirePermission('core.tax.write') @Delete('taxes/:id') @HttpCode(204)
  async deleteTax(@Param('id', ParseUUIDPipe) id: string) { await this.finance.deleteTax(id); }

  @RequirePermission('core.tax.read') @Get('tax-groups')
  groups() { return this.finance.listTaxGroups(); }

  @RequirePermission('core.tax.write') @Post('tax-groups') @Input({ body: TaxGroupBody })
  createGroup(@ValidBody() b: z.infer<typeof TaxGroupBody>) { return this.finance.createTaxGroup(b); }

  @RequirePermission('core.tax.write') @Patch('tax-groups/:id') @Input({ body: UpdateTaxGroupBody })
  updateGroup(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof UpdateTaxGroupBody>) { return this.finance.updateTaxGroup(id, b); }

  @RequirePermission('core.tax.write') @Delete('tax-groups/:id') @HttpCode(204)
  async deleteGroup(@Param('id', ParseUUIDPipe) id: string) { await this.finance.deleteTaxGroup(id); }
}
