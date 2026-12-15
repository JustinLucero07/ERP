import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ElectronicImportService } from '../application/electronic-import.service.js';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Input, ModuleCode, RequirePermission, ValidBody, ValidQuery } from '@erp/core';
import { isDateOnly } from '@erp/kernel';
import { OrdersService } from '../application/orders.service.js';
import { PayablesService } from '../application/payables.service.js';
import { ReceiptsService } from '../application/receipts.service.js';
import { SupplierProfiles } from '../application/setup.handlers.js';

const date = z.string().refine(isDateOnly, 'Fecha inválida');
const dec = (scale: number, positive = true) => z.union([z.number(), z.string()]).transform(String)
  .pipe(z.string().regex(new RegExp(`^\\d{1,14}(\\.\\d{1,${scale}})?$`), 'Número inválido')).refine((v) => !positive || Number(v) > 0, 'Debe ser mayor que cero');
const qty = dec(6);
const price = dec(6, false);
const pct = z.union([z.number(), z.string()]).transform(String).pipe(z.string().regex(/^\d{1,3}(\.\d{1,4})?$/)).refine((v) => Number(v) <= 100, 'Máximo 100').nullable().optional();
const money = dec(2);
const custom = z.record(z.string(), z.unknown()).optional();
const VoidBody = z.object({ reason: z.string().trim().min(3).max(500) });
const CommentBody = z.object({ comment: z.string().max(1000).optional() }).optional();

const RequestBody = z.object({
  docDate: date, branchId: z.uuid(), neededBy: date.nullable().optional(), notes: z.string().max(1000).nullable().optional(),
  lines: z.array(z.object({ productId: z.uuid(), uomId: z.uuid(), qty, notes: z.string().max(500).nullable().optional() })).min(1).max(300),
});
const RequestActionBody = z.object({ action: z.enum(['submit', 'approve', 'reject', 'cancel']), comment: z.string().max(1000).optional() });
const ToOrderBody = z.object({ supplierId: z.uuid(), warehouseId: z.uuid(), docDate: date });
const OrderBody = z.object({
  supplierId: z.uuid(), warehouseId: z.uuid(), docDate: date, expectedDate: date.nullable().optional(), currency: z.string().length(3).optional(),
  paymentTermsDays: z.number().int().min(0).max(365).optional(), notes: z.string().max(2000).nullable().optional(), custom,
  lines: z.array(z.object({ productId: z.uuid(), description: z.string().max(500).nullable().optional(), uomId: z.uuid(), qty, unitPrice: price, discountPct: pct, taxId: z.uuid().nullable().optional() })).min(1).max(500),
});
const OrdersQuery = z.object({ status: z.string().optional(), supplierId: z.uuid().optional() });
const ReceiptBody = z.object({
  orderId: z.uuid().nullable().optional(), supplierId: z.uuid().optional(), warehouseId: z.uuid().optional(), docDate: date,
  supplierDoc: z.string().max(60).nullable().optional(), notes: z.string().max(1000).nullable().optional(),
  lines: z.array(z.object({
    orderLineId: z.uuid().nullable().optional(), productId: z.uuid().optional(), uomId: z.uuid().optional(), qty, unitCost: price.nullable().optional(),
    lotCode: z.string().max(60).nullable().optional(), lotExpiry: date.nullable().optional(), serials: z.array(z.string().min(1).max(60)).nullable().optional(),
  })).min(1).max(500),
});
const ReceiptsQuery = z.object({ status: z.string().optional(), orderId: z.uuid().optional() });
const InvoiceBody = z.object({
  docKind: z.enum(['invoice', 'purchase_settlement']).optional(),
  supplierId: z.uuid(), branchId: z.uuid(), supplierNumber: z.string().trim().max(40).nullable().optional(), authorization: z.string().max(60).nullable().optional(),
  docDate: date, dueDate: date.nullable().optional(), currency: z.string().length(3).optional(), orderId: z.uuid().nullable().optional(),
  notes: z.string().max(2000).nullable().optional(), custom,
  lines: z.array(z.object({
    productId: z.uuid().nullable().optional(), description: z.string().trim().min(1).max(500), uomId: z.uuid().nullable().optional(), qty, unitPrice: price,
    discountPct: pct, taxId: z.uuid().nullable().optional(), receiptLineId: z.uuid().nullable().optional(), orderLineId: z.uuid().nullable().optional(),
    supplierCode: z.string().trim().max(60).nullable().optional(),
  })).min(1).max(500),
  withholdings: z.array(z.object({ taxId: z.uuid(), base: price.nullable().optional() })).max(10).optional(),
});
const ElectronicBody = z.object({
  accessKey: z.string().max(80).nullable().optional(), xml: z.string().max(2_000_000).nullable().optional(), branchId: z.uuid().nullable().optional(),
}).refine((b) => Boolean(b.accessKey?.trim() || b.xml?.trim()), 'Indique la clave de acceso o el XML del comprobante');
const FromReceiptsBody = z.object({ receiptIds: z.array(z.uuid()).min(1), supplierNumber: z.string().trim().min(1).max(40), docDate: date, authorization: z.string().max(60).nullable().optional() });
const InvoicesQuery = z.object({ status: z.string().optional(), supplierId: z.uuid().optional(), open: z.enum(['true', 'false']).transform((v) => v === 'true').optional() });
const allocations = z.array(z.object({ invoiceId: z.uuid(), amount: money })).max(200);
const PaymentBody = z.object({
  supplierId: z.uuid(), docDate: date, method: z.enum(['cash', 'transfer', 'check', 'card', 'other']), reference: z.string().max(100).nullable().optional(),
  amount: money, currency: z.string().length(3).optional(), notes: z.string().max(1000).nullable().optional(), bankAccountId: z.uuid().nullable().optional(), allocations,
});
const AgingQuery = z.object({ asOf: date.optional() });
const ProfileBody = z.object({ paymentTermsDays: z.number().int().min(0).max(365), currency: z.string().length(3).nullable().optional(), notes: z.string().max(1000).nullable().optional() });

@ApiTags('purchasing')
@ModuleCode('purchasing')
@Controller('purchasing')
export class PurchasingController {
  constructor(private readonly orders: OrdersService, private readonly receipts: ReceiptsService, private readonly payables: PayablesService, private readonly profiles: SupplierProfiles, private readonly electronic: ElectronicImportService) {}

  // Phase 10c: purchase from the supplier's electronic invoice (access key or XML)
  @RequirePermission('purchasing.invoice.write') @Post('electronic/preview') @HttpCode(200) @Input({ body: ElectronicBody })
  previewElectronic(@ValidBody() b: z.infer<typeof ElectronicBody>) { return this.electronic.read(b); }
  @RequirePermission('purchasing.invoice.write') @Post('invoices/from-electronic') @Input({ body: ElectronicBody })
  fromElectronic(@ValidBody() b: z.infer<typeof ElectronicBody>) { return this.electronic.fromElectronic(b); }

  // suppliers
  @RequirePermission('purchasing.order.read') @Get('suppliers/:partyId') profile(@Param('partyId', ParseUUIDPipe) id: string) { return this.profiles.get(id); }
  @RequirePermission('purchasing.supplier.write') @Put('suppliers/:partyId') @Input({ body: ProfileBody })
  saveProfile(@Param('partyId', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof ProfileBody>) { return this.profiles.save(id, b); }
  @RequirePermission('purchasing.payable.read') @Get('suppliers/:partyId/statement') statement(@Param('partyId', ParseUUIDPipe) id: string) { return this.payables.statement(id); }
  @RequirePermission('purchasing.payment.read') @Get('suppliers/:partyId/open-items') openItems(@Param('partyId', ParseUUIDPipe) id: string) { return this.payables.openItems(id); }

  // requests
  @RequirePermission('purchasing.request.read') @Get('requests') requests() { return this.orders.listRequests(); }
  @RequirePermission('purchasing.request.read') @Get('requests/:id') request(@Param('id', ParseUUIDPipe) id: string) { return this.orders.getRequest(id); }
  @RequirePermission('purchasing.request.write') @Post('requests') @Input({ body: RequestBody }) createRequest(@ValidBody() b: z.infer<typeof RequestBody>) { return this.orders.saveRequest(null, b); }
  @RequirePermission('purchasing.request.write') @Put('requests/:id') @Input({ body: RequestBody })
  updateRequest(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof RequestBody>) { return this.orders.saveRequest(id, b); }
  @RequirePermission('purchasing.request.read') @Post('requests/:id/action') @HttpCode(200) @Input({ body: RequestActionBody })
  requestAction(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof RequestActionBody>) { return this.orders.setRequestStatus(id, b.action, b.comment); }
  @RequirePermission('purchasing.order.write') @Post('requests/:id/to-order') @HttpCode(200) @Input({ body: ToOrderBody })
  toOrder(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof ToOrderBody>) { return this.orders.requestToOrder(id, b); }

  // orders
  @RequirePermission('purchasing.order.read') @Get('orders') @Input({ query: OrdersQuery }) listOrders(@ValidQuery() q: z.infer<typeof OrdersQuery>) { return this.orders.list(q); }
  @RequirePermission('purchasing.order.read') @Get('orders/:id') order(@Param('id', ParseUUIDPipe) id: string) { return this.orders.get(id); }
  @RequirePermission('purchasing.order.write') @Post('orders') @Input({ body: OrderBody }) createOrder(@ValidBody() b: z.infer<typeof OrderBody>) { return this.orders.save(null, b); }
  @RequirePermission('purchasing.order.write') @Put('orders/:id') @Input({ body: OrderBody })
  updateOrder(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof OrderBody>) { return this.orders.save(id, b); }
  @RequirePermission('purchasing.order.write') @Post('orders/:id/confirm') @HttpCode(200) @Input({ body: CommentBody })
  confirm(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof CommentBody>) { return this.orders.confirm(id, b?.comment); }
  @RequirePermission('purchasing.order.approve') @Post('orders/:id/cancel') @HttpCode(200) @Input({ body: VoidBody })
  cancel(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof VoidBody>) { return this.orders.cancel(id, b.reason); }
  @RequirePermission('purchasing.order.approve') @Post('orders/:id/close') @HttpCode(200) close(@Param('id', ParseUUIDPipe) id: string) { return this.orders.close(id); }

  // receipts
  @RequirePermission('purchasing.receipt.read') @Get('receipts') @Input({ query: ReceiptsQuery }) listReceipts(@ValidQuery() q: z.infer<typeof ReceiptsQuery>) { return this.receipts.list(q); }
  @RequirePermission('purchasing.receipt.read') @Get('receipts/:id') receipt(@Param('id', ParseUUIDPipe) id: string) { return this.receipts.get(id); }
  @RequirePermission('purchasing.receipt.write') @Post('receipts') @Input({ body: ReceiptBody }) createReceipt(@ValidBody() b: z.infer<typeof ReceiptBody>) { return this.receipts.save(null, b); }
  @RequirePermission('purchasing.receipt.write') @Put('receipts/:id') @Input({ body: ReceiptBody })
  updateReceipt(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof ReceiptBody>) { return this.receipts.save(id, b); }
  @RequirePermission('purchasing.receipt.post') @Post('receipts/:id/post') @HttpCode(200) postReceipt(@Param('id', ParseUUIDPipe) id: string) { return this.receipts.post(id); }
  @RequirePermission('purchasing.receipt.post') @Post('receipts/:id/void') @HttpCode(200) @Input({ body: VoidBody })
  voidReceipt(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof VoidBody>) { return this.receipts.void(id, b.reason); }

  // invoices
  @RequirePermission('purchasing.invoice.read') @Get('invoices') @Input({ query: InvoicesQuery }) listInvoices(@ValidQuery() q: z.infer<typeof InvoicesQuery>) { return this.payables.listInvoices(q); }
  @RequirePermission('purchasing.invoice.read') @Get('invoices/:id') invoice(@Param('id', ParseUUIDPipe) id: string) { return this.payables.getInvoice(id); }
  @RequirePermission('purchasing.invoice.write') @Post('invoices') @Input({ body: InvoiceBody }) createInvoice(@ValidBody() b: z.infer<typeof InvoiceBody>) { return this.payables.saveInvoice(null, b); }
  @RequirePermission('purchasing.invoice.write') @Post('invoices/from-receipts') @Input({ body: FromReceiptsBody }) fromReceipts(@ValidBody() b: z.infer<typeof FromReceiptsBody>) { return this.payables.draftFromReceipts(b); }
  @RequirePermission('purchasing.invoice.write') @Put('invoices/:id') @Input({ body: InvoiceBody })
  updateInvoice(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof InvoiceBody>) { return this.payables.saveInvoice(id, b); }
  @RequirePermission('purchasing.invoice.post') @Post('invoices/:id/post') @HttpCode(200) postInvoice(@Param('id', ParseUUIDPipe) id: string) { return this.payables.postInvoice(id); }
  @RequirePermission('purchasing.invoice.post') @Post('invoices/:id/void') @HttpCode(200) @Input({ body: VoidBody })
  voidInvoice(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof VoidBody>) { return this.payables.voidInvoice(id, b.reason); }

  // payments & payables
  @RequirePermission('purchasing.payment.read') @Get('payments') @Input({ query: z.object({ supplierId: z.uuid().optional() }) }) listPayments(@ValidQuery() q: { supplierId?: string }) { return this.payables.listPayments(q); }
  @RequirePermission('purchasing.payment.read') @Get('payments/:id') payment(@Param('id', ParseUUIDPipe) id: string) { return this.payables.getPayment(id); }
  @RequirePermission('purchasing.payment.write') @Post('payments') @Input({ body: PaymentBody }) createPayment(@ValidBody() b: z.infer<typeof PaymentBody>) { return this.payables.createPayment(b); }
  @RequirePermission('purchasing.payment.write') @Post('payments/:id/apply') @HttpCode(200) @Input({ body: z.object({ allocations }) })
  apply(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: { allocations: Array<{ invoiceId: string; amount: string }> }) { return this.payables.applyAdvance(id, b.allocations); }
  @RequirePermission('purchasing.payment.write') @Post('payments/:id/void') @HttpCode(200) @Input({ body: VoidBody })
  voidPayment(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof VoidBody>) { return this.payables.voidPayment(id, b.reason); }
  @RequirePermission('purchasing.payable.read') @Get('payables') @Input({ query: AgingQuery }) aging(@ValidQuery() q: z.infer<typeof AgingQuery>) { return this.payables.aging(q.asOf); }
}
