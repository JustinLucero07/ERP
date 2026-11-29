import { Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Input, ModuleCode, RequirePermission, ValidBody, ValidQuery } from '@erp/core';
import { isDateOnly } from '@erp/kernel';
import { CatalogService } from '../application/catalog.service.js';
import { InventoryDocumentsService } from '../application/documents.service.js';
import { InventoryQueriesService } from '../application/queries.service.js';

const date = z.string().refine(isDateOnly, 'Fecha inválida');
const qty = z.union([z.number(), z.string()]).transform(String).pipe(z.string().regex(/^-?\d{1,14}(\.\d{1,6})?$/, 'Cantidad inválida'));
const pqty = qty.refine((v) => Number(v) > 0, 'Debe ser mayor que cero');
const money = z.union([z.number(), z.string()]).transform(String).pipe(z.string().regex(/^\d{1,14}(\.\d{1,6})?$/, 'Importe inválido'));
const code = z.string().trim().min(1).max(40);

const UomBody = z.object({ code: code.toUpperCase(), name: z.string().trim().min(1).max(60), decimals: z.number().int().min(0).max(6).optional() });
const CategoryBody = z.object({ code, name: z.string().trim().min(1).max(100), parentId: z.uuid().nullable().optional() });
const ProductBody = z.object({
  code, name: z.string().trim().min(1).max(200), description: z.string().max(2000).nullable().optional(),
  type: z.enum(['stockable', 'consumable', 'service', 'kit']), categoryId: z.uuid().nullable().optional(), baseUomId: z.uuid(),
  tracking: z.enum(['none', 'lot', 'serial']).optional(), trackExpiry: z.boolean().optional(), barcode: z.string().max(60).nullable().optional(),
  purchaseTaxId: z.uuid().nullable().optional(), saleTaxId: z.uuid().nullable().optional(), salePrice: money.nullable().optional(),
  attributes: z.record(z.string(), z.string()).optional(), isActive: z.boolean().optional(), custom: z.record(z.string(), z.unknown()).optional(),
  uoms: z.array(z.object({ uomId: z.uuid(), factor: pqty, isPurchaseDefault: z.boolean().optional() })).optional(),
  components: z.array(z.object({ componentId: z.uuid(), qty: pqty })).optional(),
  warehouses: z.array(z.object({ warehouseId: z.uuid(), minQty: qty.nullable().optional(), maxQty: qty.nullable().optional() })).optional(),
});
const UpdateProductBody = ProductBody.partial().extend({ version: z.number().int().optional() });
const ProductQuery = z.object({
  q: z.string().max(100).optional(), type: z.enum(['stockable', 'consumable', 'service', 'kit']).optional(), categoryId: z.uuid().optional(),
  active: z.enum(['true', 'false']).transform((v) => v === 'true').optional(), cursor: z.uuid().optional(), limit: z.coerce.number().int().min(1).max(200).default(50),
});
const VariantsBody = z.object({ attributes: z.record(z.string(), z.array(z.string().min(1)).min(1)) });
const StockQuery = z.object({ warehouseId: z.uuid().optional(), productId: z.uuid().optional(), q: z.string().max(100).optional() });
const KardexQuery = z.object({ warehouseId: z.uuid().optional(), from: date.optional(), to: date.optional() });
const LotsQuery = z.object({ productId: z.uuid().optional(), expiringBefore: date.optional() });
const LocationBody = z.object({ warehouseId: z.uuid(), code, name: z.string().trim().min(1).max(100) });
const AdjustmentBody = z.object({
  docDate: date, warehouseId: z.uuid(), reason: z.enum(['opening', 'adjustment', 'damage', 'expiry', 'count', 'other']), notes: z.string().max(1000).nullable().optional(),
  lines: z.array(z.object({
    productId: z.uuid(), uomId: z.uuid(), qty: qty.refine((v) => Number(v) !== 0, 'No puede ser cero'), unitCost: money.nullable().optional(),
    lotCode: z.string().max(60).nullable().optional(), lotExpiry: date.nullable().optional(), serials: z.array(z.string().min(1).max(60)).nullable().optional(),
    locationId: z.uuid().nullable().optional(), notes: z.string().max(500).nullable().optional(),
  })).min(1).max(500),
});
const TransferBody = z.object({
  docDate: date, fromWarehouseId: z.uuid(), toWarehouseId: z.uuid(), notes: z.string().max(1000).nullable().optional(),
  lines: z.array(z.object({ productId: z.uuid(), uomId: z.uuid(), qty: pqty, lotCode: z.string().max(60).nullable().optional() })).min(1).max(500),
});
const CountBody = z.object({ docDate: date, warehouseId: z.uuid(), notes: z.string().max(1000).nullable().optional(), productIds: z.array(z.uuid()).optional() });
const CountedBody = z.object({ lines: z.array(z.object({ lineId: z.uuid(), countedQty: qty.nullable() })) });
const VoidBody = z.object({ reason: z.string().trim().min(3).max(500) });

@ApiTags('inventory')
@ModuleCode('inventory')
@Controller('inventory')
export class InventoryController {
  constructor(private readonly catalog: CatalogService, private readonly docs: InventoryDocumentsService, private readonly queries: InventoryQueriesService) {}

  // catalog
  @RequirePermission('inventory.product.read') @Get('uoms') uoms() { return this.catalog.listUoms(); }
  @RequirePermission('inventory.config.manage') @Post('uoms') @Input({ body: UomBody }) createUom(@ValidBody() b: z.infer<typeof UomBody>) { return this.catalog.createUom(b); }
  @RequirePermission('inventory.config.manage') @Patch('uoms/:id') @Input({ body: UomBody.partial().extend({ isActive: z.boolean().optional(), version: z.number().int().optional() }) })
  updateUom(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: Record<string, never>) { return this.catalog.updateUom(id, b); }
  @RequirePermission('inventory.product.read') @Get('categories') categories() { return this.catalog.listCategories(); }
  @RequirePermission('inventory.config.manage') @Post('categories') @Input({ body: CategoryBody }) createCategory(@ValidBody() b: z.infer<typeof CategoryBody>) { return this.catalog.createCategory(b); }
  @RequirePermission('inventory.config.manage') @Patch('categories/:id') @Input({ body: CategoryBody.partial() })
  updateCategory(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: Partial<z.infer<typeof CategoryBody>>) { return this.catalog.updateCategory(id, b); }

  @RequirePermission('inventory.product.read') @Get('products') @Input({ query: ProductQuery }) products(@ValidQuery() q: z.infer<typeof ProductQuery>) { return this.catalog.listProducts(q); }
  @RequirePermission('inventory.product.read') @Get('products/:id') product(@Param('id', ParseUUIDPipe) id: string) { return this.catalog.getProduct(id); }
  @RequirePermission('inventory.product.write') @Post('products') @Input({ body: ProductBody }) createProduct(@ValidBody() b: z.infer<typeof ProductBody>) { return this.catalog.createProduct(b); }
  @RequirePermission('inventory.product.write') @Patch('products/:id') @Input({ body: UpdateProductBody })
  updateProduct(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof UpdateProductBody>) { return this.catalog.updateProduct(id, b); }
  @RequirePermission('inventory.product.write') @Delete('products/:id') @HttpCode(204) async deleteProduct(@Param('id', ParseUUIDPipe) id: string) { await this.catalog.deleteProduct(id); }
  @RequirePermission('inventory.product.write') @Post('products/:id/variants') @HttpCode(200) @Input({ body: VariantsBody })
  variants(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof VariantsBody>) { return this.catalog.generateVariants(id, b.attributes); }
  @RequirePermission('inventory.stock.read') @Get('products/:id/kardex') @Input({ query: KardexQuery })
  kardex(@Param('id', ParseUUIDPipe) id: string, @ValidQuery() q: z.infer<typeof KardexQuery>) { return this.queries.kardex(id, q); }

  @RequirePermission('inventory.product.read') @Get('locations') locations() { return this.catalog.listLocations(); }
  @RequirePermission('inventory.config.manage') @Post('locations') @Input({ body: LocationBody }) createLocation(@ValidBody() b: z.infer<typeof LocationBody>) { return this.catalog.createLocation(b); }
  @RequirePermission('inventory.stock.read') @Get('lots') @Input({ query: LotsQuery }) lots(@ValidQuery() q: z.infer<typeof LotsQuery>) { return this.catalog.listLots(q); }

  // stock & valuation
  @RequirePermission('inventory.stock.read') @Get('stock') @Input({ query: StockQuery }) stock(@ValidQuery() q: z.infer<typeof StockQuery>) { return this.queries.stock(q); }
  @RequirePermission('inventory.valuation.read') @Get('valuation') valuation() { return this.queries.valuationReport(); }
  @RequirePermission('inventory.stock.read') @Get('moves/:entity/:id') moves(@Param('entity') entity: string, @Param('id', ParseUUIDPipe) id: string) { return this.queries.movesOf(entity, id); }

  // adjustments
  @RequirePermission('inventory.adjustment.read') @Get('adjustments') adjustments() { return this.docs.listAdjustments(); }
  @RequirePermission('inventory.adjustment.read') @Get('adjustments/:id') adjustment(@Param('id', ParseUUIDPipe) id: string) { return this.docs.getAdjustment(id); }
  @RequirePermission('inventory.adjustment.write') @Post('adjustments') @Input({ body: AdjustmentBody }) createAdjustment(@ValidBody() b: z.infer<typeof AdjustmentBody>) { return this.docs.saveAdjustment(null, b); }
  @RequirePermission('inventory.adjustment.write') @Put('adjustments/:id') @Input({ body: AdjustmentBody })
  updateAdjustment(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof AdjustmentBody>) { return this.docs.saveAdjustment(id, b); }
  @RequirePermission('inventory.adjustment.post') @Post('adjustments/:id/post') @HttpCode(200) postAdjustment(@Param('id', ParseUUIDPipe) id: string) { return this.docs.postAdjustment(id); }
  @RequirePermission('inventory.adjustment.post') @Post('adjustments/:id/void') @HttpCode(200) @Input({ body: VoidBody })
  voidAdjustment(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof VoidBody>) { return this.docs.voidAdjustment(id, b.reason); }

  // transfers
  @RequirePermission('inventory.transfer.read') @Get('transfers') transfers() { return this.docs.listTransfers(); }
  @RequirePermission('inventory.transfer.read') @Get('transfers/:id') transfer(@Param('id', ParseUUIDPipe) id: string) { return this.docs.getTransfer(id); }
  @RequirePermission('inventory.transfer.write') @Post('transfers') @Input({ body: TransferBody }) createTransfer(@ValidBody() b: z.infer<typeof TransferBody>) { return this.docs.saveTransfer(null, b); }
  @RequirePermission('inventory.transfer.write') @Put('transfers/:id') @Input({ body: TransferBody })
  updateTransfer(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof TransferBody>) { return this.docs.saveTransfer(id, b); }
  @RequirePermission('inventory.transfer.post') @Post('transfers/:id/post') @HttpCode(200) postTransfer(@Param('id', ParseUUIDPipe) id: string) { return this.docs.postTransfer(id); }
  @RequirePermission('inventory.transfer.post') @Post('transfers/:id/void') @HttpCode(200) @Input({ body: VoidBody })
  voidTransfer(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof VoidBody>) { return this.docs.voidTransfer(id, b.reason); }

  // counts
  @RequirePermission('inventory.count.read') @Get('counts') counts() { return this.docs.listCounts(); }
  @RequirePermission('inventory.count.read') @Get('counts/:id') count(@Param('id', ParseUUIDPipe) id: string) { return this.docs.getCount(id); }
  @RequirePermission('inventory.count.write') @Post('counts') @Input({ body: CountBody }) createCount(@ValidBody() b: z.infer<typeof CountBody>) { return this.docs.createCount(b); }
  @RequirePermission('inventory.count.write') @Put('counts/:id/lines') @Input({ body: CountedBody })
  setCounted(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof CountedBody>) { return this.docs.setCounted(id, b.lines); }
  @RequirePermission('inventory.count.post') @Post('counts/:id/post') @HttpCode(200) postCount(@Param('id', ParseUUIDPipe) id: string) { return this.docs.postCount(id); }
}
