import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { DunningService } from '../application/dunning.service.js';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Input, ModuleCode, RequirePermission, ValidBody, ValidQuery } from '@erp/core';
import { isDateOnly } from '@erp/kernel';
import { SalesCommon } from '../application/common.service.js';
import { SalesInvoicesService } from '../application/invoices.service.js';
import { SalesOrdersService } from '../application/orders.service.js';
import { ReceivablesService } from '../application/receivables.service.js';

const date = z.string().refine(isDateOnly, 'Fecha inválida');
const num = (scale: number, positive = true) => z.union([z.number(), z.string()]).transform(String)
  .pipe(z.string().regex(new RegExp(`^\\d{1,14}(\\.\\d{1,${scale}})?$`), 'Número inválido')).refine((v) => !positive || Number(v) > 0, 'Debe ser mayor que cero');
const qty = num(6);
const price = num(6, false);
const pct = z.union([z.number(), z.string()]).transform(String).pipe(z.string().regex(/^\d{1,3}(\.\d{1,4})?$/)).refine((v) => Number(v) <= 100, 'Máximo 100').nullable().optional();
const custom = z.record(z.string(), z.unknown()).optional();
const taxIds = z.array(z.uuid()).max(5).nullable().optional();
const QuotationEmailBody = z.object({ to: z.email().nullable().optional(), message: z.string().max(2000).nullable().optional() });
const VoidBody = z.object({ reason: z.string().trim().min(3).max(500) });

const OrderBody = z.object({
  docKind: z.enum(['quotation', 'order']), customerId: z.uuid(), warehouseId: z.uuid(), docDate: date, validUntil: date.nullable().optional(),
  currency: z.string().length(3).optional(), paymentTermsDays: z.number().int().min(0).max(365).optional(), notes: z.string().max(2000).nullable().optional(), custom,
  lines: z.array(z.object({ productId: z.uuid(), description: z.string().max(500).nullable().optional(), uomId: z.uuid(), qty, unitPrice: price.nullable().optional(), discountPct: pct, taxIds })).min(1).max(500),
});
const OrdersQuery = z.object({ docKind: z.enum(['quotation', 'order']).default('order'), status: z.string().optional(), customerId: z.uuid().optional() });
const QuotationAction = z.object({ action: z.enum(['send', 'accept', 'reject', 'convert']) });
const DeliveryBody = z.object({
  orderId: z.uuid().nullable().optional(), customerId: z.uuid().optional(), warehouseId: z.uuid().optional(), docDate: date, shipTo: z.string().max(300).nullable().optional(),
  carrierName: z.string().max(200).nullable().optional(), carrierIdNumber: z.string().max(20).nullable().optional(), vehiclePlate: z.string().max(10).nullable().optional(),
  notes: z.string().max(1000).nullable().optional(),
  lines: z.array(z.object({ orderLineId: z.uuid().nullable().optional(), productId: z.uuid().optional(), uomId: z.uuid().optional(), qty, lotCode: z.string().max(60).nullable().optional(), serials: z.array(z.string().min(1).max(60)).nullable().optional() })).min(1).max(500),
});
const InvoiceBody = z.object({
  customerId: z.uuid(), branchId: z.uuid(), warehouseId: z.uuid().nullable().optional(), docDate: date, paymentMethod: z.enum(['cash', 'transfer', 'check', 'card', 'credit', 'other']).optional(),
  paymentTermsDays: z.number().int().min(0).max(365).optional(), currency: z.string().length(3).optional(), orderId: z.uuid().nullable().optional(), notes: z.string().max(2000).nullable().optional(), custom,
  lines: z.array(z.object({ productId: z.uuid().nullable().optional(), description: z.string().max(500).nullable().optional(), uomId: z.uuid().nullable().optional(), qty, unitPrice: price.nullable().optional(),
    discountPct: pct, taxIds, orderLineId: z.uuid().nullable().optional(), deliveryLineId: z.uuid().nullable().optional() })).min(1).max(500),
});
const InvoicesQuery = z.object({ status: z.string().optional(), customerId: z.uuid().optional(), open: z.enum(['true', 'false']).transform((v) => v === 'true').optional() });
const FromOrderBody = z.object({ orderId: z.uuid(), docDate: date });
const DebitNoteBody = z.object({ invoiceId: z.uuid(), docDate: date, reason: z.string().trim().min(3).max(300),
  lines: z.array(z.object({ description: z.string().trim().min(1).max(300), amount: num(6), taxIds: z.array(z.uuid()).nullable().optional() })).min(1).max(20) });
const DebitNoteQuery = z.object({ invoiceId: z.uuid().optional() });
const CreditNoteBody = z.object({ invoiceId: z.uuid(), docDate: date, reason: z.string().trim().min(3).max(300), returnStock: z.boolean().optional(),
  lines: z.array(z.object({ invoiceLineId: z.uuid(), qty, unitPrice: price.nullable().optional() })).min(1).max(500) });
const allocations = z.array(z.object({ invoiceId: z.uuid(), amount: num(2) })).max(200);
const CollectionBody = z.object({ customerId: z.uuid(), docDate: date, method: z.enum(['cash', 'transfer', 'check', 'card', 'withholding', 'other']), reference: z.string().max(100).nullable().optional(),
  amount: num(2), notes: z.string().max(1000).nullable().optional(), bankAccountId: z.uuid().nullable().optional(), allocations });
const ProfileBody = z.object({ paymentTermsDays: z.number().int().min(0).max(365), creditLimit: num(2, false).nullable().optional(), priceListId: z.uuid().nullable().optional(), notes: z.string().max(1000).nullable().optional() });
const PriceListBody = z.object({ code: z.string().trim().min(1).max(30), name: z.string().trim().min(1).max(100), currency: z.string().length(3).optional(), isDefault: z.boolean().optional(), isActive: z.boolean().optional(),
  items: z.array(z.object({ productId: z.uuid(), uomId: z.uuid(), minQty: qty.optional(), price })).max(5000) });
const PriceQuery = z.object({ customerId: z.uuid().optional(), productId: z.uuid(), uomId: z.uuid(), qty: qty.default('1') });

const DunningBody = z.object({
  enabled: z.boolean(),
  steps: z.array(z.object({ days: z.number().int().min(-30).max(180), subject: z.string().trim().min(3).max(150), message: z.string().trim().min(10).max(2000) })).max(8)
    .refine((st) => new Set(st.map((x) => x.days)).size === st.length, 'Dos pasos no pueden tener el mismo día'),
  excludedPartyIds: z.array(z.uuid()).max(500).default([]),
});

@ApiTags('sales')
@ModuleCode('sales')
@Controller('sales')
export class SalesController {
  constructor(private readonly orders: SalesOrdersService, private readonly invoices: SalesInvoicesService, private readonly ar: ReceivablesService, private readonly common: SalesCommon,
    private readonly dunning: DunningService) {}

  // automatic collection reminders (Phase 10b)
  @RequirePermission('sales.receivable.read') @Get('dunning/policy') dunningPolicy() { return this.dunning.policy(); }
  @RequirePermission('sales.dunning.manage') @Put('dunning/policy') @Input({ body: DunningBody }) saveDunning(@ValidBody() b: z.infer<typeof DunningBody>) { return this.dunning.savePolicy(b); }
  @RequirePermission('sales.receivable.read') @Get('dunning/log') dunningLog() { return this.dunning.log(); }
  @RequirePermission('sales.dunning.manage') @Post('dunning/run') @HttpCode(200) runDunning() { return this.dunning.runCompany(); }

  @RequirePermission('sales.order.read') @Get('prices') @Input({ query: PriceQuery }) price(@ValidQuery() q: z.infer<typeof PriceQuery>) { return this.common.resolvePrice(q.customerId ?? null, q.productId, q.uomId, q.qty); }
  @RequirePermission('sales.order.read') @Get('customers/:partyId') profile(@Param('partyId', ParseUUIDPipe) id: string) { return this.ar.profile(id); }
  @RequirePermission('sales.customer.write') @Put('customers/:partyId') @Input({ body: ProfileBody }) saveProfile(@Param('partyId', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof ProfileBody>) { return this.ar.saveProfile(id, b); }
  @RequirePermission('sales.receivable.read') @Get('customers/:partyId/statement') statement(@Param('partyId', ParseUUIDPipe) id: string) { return this.ar.statement(id); }
  @RequirePermission('sales.collection.read') @Get('customers/:partyId/open-items') openItems(@Param('partyId', ParseUUIDPipe) id: string) { return this.ar.openItems(id); }
  @RequirePermission('sales.order.read') @Get('price-lists') priceLists() { return this.ar.priceLists(); }
  @RequirePermission('sales.order.read') @Get('price-lists/:id/items') priceListItems(@Param('id', ParseUUIDPipe) id: string) { return this.ar.priceListItems(id); }
  @RequirePermission('sales.pricelist.manage') @Post('price-lists') @Input({ body: PriceListBody }) createPriceList(@ValidBody() b: z.infer<typeof PriceListBody>) { return this.ar.savePriceList(null, b); }
  @RequirePermission('sales.pricelist.manage') @Put('price-lists/:id') @Input({ body: PriceListBody }) updatePriceList(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof PriceListBody>) { return this.ar.savePriceList(id, b); }

  @RequirePermission('sales.order.read') @Get('orders') @Input({ query: OrdersQuery }) list(@ValidQuery() q: z.infer<typeof OrdersQuery>) { return this.orders.list(q); }
  @RequirePermission('sales.order.read') @Get('orders/:id') get(@Param('id', ParseUUIDPipe) id: string) { return this.orders.get(id); }
  @RequirePermission('sales.order.write') @Post('orders') @Input({ body: OrderBody }) create(@ValidBody() b: z.infer<typeof OrderBody>) { return this.orders.save(null, b); }
  @RequirePermission('sales.order.write') @Put('orders/:id') @Input({ body: OrderBody }) update(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof OrderBody>) { return this.orders.save(id, b); }
  @RequirePermission('sales.order.write') @Post('orders/:id/quotation-action') @HttpCode(200) @Input({ body: QuotationAction })
  quotationAction(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof QuotationAction>) { return this.orders.quotationAction(id, b.action); }
  @RequirePermission('sales.order.write') @Post('quotations/:id/email') @HttpCode(200) @Input({ body: QuotationEmailBody })
  emailQuotation(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof QuotationEmailBody>) { return this.orders.emailQuotation(id, b.to ?? null, b.message ?? null); }
  @RequirePermission('sales.order.write') @Post('orders/:id/confirm') @HttpCode(200) confirm(@Param('id', ParseUUIDPipe) id: string) { return this.orders.confirm(id); }
  @RequirePermission('sales.order.write') @Post('orders/:id/cancel') @HttpCode(200) cancel(@Param('id', ParseUUIDPipe) id: string) { return this.orders.cancel(id); }

  @RequirePermission('sales.delivery.read') @Get('deliveries') deliveries() { return this.orders.listDeliveries(); }
  @RequirePermission('sales.delivery.read') @Get('deliveries/:id') delivery(@Param('id', ParseUUIDPipe) id: string) { return this.orders.getDelivery(id); }
  @RequirePermission('sales.delivery.post') @Post('deliveries') @Input({ body: DeliveryBody }) deliver(@ValidBody() b: z.infer<typeof DeliveryBody>) { return this.orders.deliver(b); }
  @RequirePermission('sales.delivery.post') @Post('deliveries/:id/void') @HttpCode(200) @Input({ body: VoidBody }) voidDelivery(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof VoidBody>) { return this.orders.voidDelivery(id, b.reason); }

  @RequirePermission('sales.invoice.read') @Get('invoices') @Input({ query: InvoicesQuery }) invoicesList(@ValidQuery() q: z.infer<typeof InvoicesQuery>) { return this.invoices.listInvoices(q); }
  @RequirePermission('sales.invoice.read') @Get('invoices/:id') invoice(@Param('id', ParseUUIDPipe) id: string) { return this.invoices.getInvoice(id); }
  @RequirePermission('sales.invoice.write') @Post('invoices') @Input({ body: InvoiceBody }) createInvoice(@ValidBody() b: z.infer<typeof InvoiceBody>) { return this.invoices.saveInvoice(null, b); }
  @RequirePermission('sales.invoice.write') @Post('invoices/from-order') @Input({ body: FromOrderBody }) fromOrder(@ValidBody() b: z.infer<typeof FromOrderBody>) { return this.invoices.draftFromOrder(b.orderId, b.docDate); }
  @RequirePermission('sales.invoice.write') @Put('invoices/:id') @Input({ body: InvoiceBody }) updateInvoice(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof InvoiceBody>) { return this.invoices.saveInvoice(id, b); }
  @RequirePermission('sales.invoice.post') @Post('invoices/:id/issue') @HttpCode(200) issue(@Param('id', ParseUUIDPipe) id: string) { return this.invoices.issue(id); }
  @RequirePermission('sales.invoice.post') @Post('invoices/:id/void') @HttpCode(200) @Input({ body: VoidBody }) voidInvoice(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof VoidBody>) { return this.invoices.voidInvoice(id, b.reason); }

  @RequirePermission('sales.invoice.read') @Get('debit-notes') @Input({ query: DebitNoteQuery }) debitNotes(@ValidQuery() q: z.infer<typeof DebitNoteQuery>) { return this.invoices.listDebitNotes(q); }
  @RequirePermission('sales.invoice.read') @Get('debit-notes/:id') debitNote(@Param('id', ParseUUIDPipe) id: string) { return this.invoices.getDebitNote(id); }
  @RequirePermission('sales.invoice.post') @Post('debit-notes') @Input({ body: DebitNoteBody }) issueDebitNote(@ValidBody() b: z.infer<typeof DebitNoteBody>) { return this.invoices.issueDebitNote(b); }
  @RequirePermission('sales.invoice.post') @Post('debit-notes/:id/void') @HttpCode(200) @Input({ body: VoidBody })
  voidDebitNote(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof VoidBody>) { return this.invoices.voidDebitNote(id, b.reason); }
  @RequirePermission('sales.invoice.read') @Get('credit-notes') creditNotes() { return this.invoices.listCreditNotes(); }
  @RequirePermission('sales.invoice.read') @Get('credit-notes/:id') creditNote(@Param('id', ParseUUIDPipe) id: string) { return this.invoices.getCreditNote(id); }
  @RequirePermission('sales.invoice.post') @Post('credit-notes') @Input({ body: CreditNoteBody }) issueCreditNote(@ValidBody() b: z.infer<typeof CreditNoteBody>) { return this.invoices.issueCreditNote(b); }

  @RequirePermission('sales.collection.read') @Get('collections') @Input({ query: z.object({ customerId: z.uuid().optional() }) }) collections(@ValidQuery() q: { customerId?: string }) { return this.ar.list(q); }
  @RequirePermission('sales.collection.read') @Get('collections/:id') collection(@Param('id', ParseUUIDPipe) id: string) { return this.ar.get(id); }
  @RequirePermission('sales.collection.write') @Post('collections') @Input({ body: CollectionBody }) collect(@ValidBody() b: z.infer<typeof CollectionBody>) { return this.ar.create(b); }
  @RequirePermission('sales.collection.write') @Post('collections/:id/apply') @HttpCode(200) @Input({ body: z.object({ allocations }) }) apply(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: { allocations: Array<{ invoiceId: string; amount: string }> }) { return this.ar.apply(id, b.allocations); }
  @RequirePermission('sales.collection.write') @Post('collections/:id/void') @HttpCode(200) @Input({ body: VoidBody }) voidCollection(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof VoidBody>) { return this.ar.void(id, b.reason); }
  @RequirePermission('sales.receivable.read') @Get('receivables') @Input({ query: z.object({ asOf: date.optional() }) }) aging(@ValidQuery() q: { asOf?: string }) { return this.ar.aging(q.asOf); }
}
