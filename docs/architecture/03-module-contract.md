# 03 — Contrato de módulo, activación, planes y localización

## Manifest

Cada módulo, vertical o localización declara todo lo que aporta en un único `manifest.ts`.
El registro de módulos (en `apps/api` y `apps/worker`) los carga al arrancar; **agregar un vertical = agregar un paquete
y registrarlo en la lista de instalados**, sin tocar el núcleo.

```ts
// verticals/manufacturing/src/manifest.ts
export default defineModule({
  code: 'manufacturing',
  kind: 'vertical',                       // 'core' | 'module' | 'vertical' | 'localization' | 'integration'
  version: '1.0.0',
  dependsOn: ['inventory', 'accounting?'], // '?' = dependencia opcional (se adapta si no está activa)

  entities: [
    { code: 'manufacturing.bom', label: 'bom.label', customFields: true, workflow: true, audit: true },
    { code: 'manufacturing.production_order', label: 'po.label', customFields: true, workflow: true, numbering: true },
    { code: 'manufacturing.quality_check', label: 'qc.label', customFields: true },
  ],

  events: {
    publishes: ['manufacturing.production_order.closed', 'manufacturing.quality_check.failed'],
    subscribes: {
      'inventory.lot.expiring': { handler: NotifyExpiringLot, mode: 'async' },
    },
  },

  // Puertos que este paquete IMPLEMENTA para otros módulos
  provides: { [INVENTORY_PORTS.KitExploder]: BomKitExploder },

  permissions: [
    'manufacturing.bom.read', 'manufacturing.bom.write',
    'manufacturing.production_order.read', 'manufacturing.production_order.write',
    'manufacturing.production_order.close', 'manufacturing.quality_check.approve',
  ],

  menus: [
    { id: 'mfg', label: 'menu.manufacturing', icon: 'factory', children: [
      { id: 'mfg.boms', label: 'menu.boms', route: '/manufacturing/boms', permission: 'manufacturing.bom.read' },
      { id: 'mfg.orders', label: 'menu.orders', route: '/manufacturing/orders', permission: 'manufacturing.production_order.read' },
    ]},
  ],

  reports: [ { code: 'manufacturing.lot_cost', view: 'reporting.mfg_lot_cost', label: 'report.lotCost' } ],
  dashboardWidgets: [ { code: 'manufacturing.open_orders', component: 'kpi', query: OpenOrdersKpi } ],

  settings: z.object({                    // ajustes por empresa, validados y con UI generada
    allowNegativeIssue: z.boolean().default(false),
    overheadAllocation: z.enum(['labor_hours', 'machine_hours', 'units']).default('units'),
  }),

  documentTypes: [ { code: 'production_order', defaultPattern: 'OP-{yyyy}-{seq:6}' } ],
  workflows: [ defaultProductionOrderWorkflow ],   // plantilla; la empresa puede personalizarla
  seeds: { 'chemical-factory': chemicalFactorySeed },
});
```

## Activación por empresa y planes

- `core.module` — catálogo sincronizado desde los manifests al arrancar (código, versión, tipo).
- `core.company_module` — `(company_id, module_code, enabled, settings jsonb, enabled_at)`.
- `core.plan` / `core.plan_module` — **Esencial / Intermedio / Completo** son solo conjuntos de módulos; un plan no cambia código.

Efectos de que un módulo esté desactivado para una empresa:
- Sus endpoints responden `403 MODULE_DISABLED` (guard global que lee el manifest del controller).
- Sus menús, permisos, reportes y widgets no aparecen.
- **Sus suscriptores no se ejecutan** para eventos de esa empresa. Ej.: si `accounting` está desactivado, una venta no genera asiento
  y no falla. Al activarlo, un proceso de "re-contabilización" puede generar asientos de un rango de fechas a partir del historial de eventos.

Activar un módulo valida `dependsOn` y corre sus *seeds* de configuración (p. ej. matriz contable por defecto).

## Localización como plugin

Los módulos declaran **puertos** en sus `contracts`; la localización los implementa. La empresa tiene `localization_code` (`ec`).

| Puerto (declarado en) | Qué resuelve | Implementación EC |
|---|---|---|
| `TaxIdValidator` (core) | Validar identificación fiscal | RUC (persona natural, sociedad, pública) y cédula |
| `TaxEngine` (core) | Calcular impuestos de una línea/documento | IVA (tarifas vigentes), ICE |
| `WithholdingCalculator` (purchasing/sales) | Retenciones | Retención en la fuente e IVA por tabla editable |
| `FiscalDocumentEmitter` (sales/purchasing) | Emitir comprobante oficial | SRI offline: XML, firma .p12 (XAdES-BES), recepción, autorización, RIDE |
| `TaxReportProvider` (accounting) | Anexos fiscales | ATS en XML |
| `PayrollRuleProvider` (payroll) | Reglas legales de nómina | IESS personal/patronal, décimos, fondos de reserva, vacaciones, liquidaciones |
| `ChartOfAccountsTemplate` (accounting) | Plan de cuentas base | Plan de cuentas Superintendencia de Compañías |

Todos los valores (tarifas, porcentajes, salario básico, tablas de retención) van en `core.parameter` **con vigencia
(`valid_from`/`valid_to`)**, sembrados por la localización y editables por el usuario. El código nunca contiene un porcentaje fiscal.

Si una empresa no tiene localización, se usan implementaciones genéricas (impuesto plano configurable, sin emisión electrónica).
