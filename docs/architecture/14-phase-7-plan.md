# 14 — Plan de la Fase 7 (Dashboard, reportes, importación desde Excel, asistente de configuración)

> **Estado:** entregada, pendiente de revisión.

## Principio
Igual que menús y permisos, **cada módulo declara en su manifest** lo que aporta a esta fase; el núcleo y el módulo de
reportes solo saben recorrer esas declaraciones. Agregar un vertical con sus reportes, indicadores e importaciones no toca el
núcleo.

| Declaración en el manifest | Qué es | Quién la usa |
|---|---|---|
| `datasets` | Fuente de datos para reportes: consulta SQL de solo lectura con columnas tipadas (texto, número, dinero, fecha) y el permiso que la protege | Constructor de reportes (`modules/reporting`) |
| `widgets` | Indicador del dashboard (KPI, serie, tabla o lista) con su permiso y una clase que calcula los datos | Dashboard (núcleo) |
| `importers` | Plantilla de Excel (columnas, tipos, ejemplos, parámetros) y la clase que importa cada fila o grupo de filas con los servicios del propio módulo | Importación (núcleo) |
| `businessProfiles` | Tipo de negocio para el asistente: módulos que activa y datos de ejemplo que carga | Asistente de configuración (núcleo) |
| `scheduled` | Tarea periódica que ejecuta el worker | Worker (envío de reportes programados) |

## 1. Dashboard (núcleo, todos los planes)
- Inicio muestra los indicadores de los **módulos activos** de la empresa que el usuario **tiene permiso** de ver. Cada widget se
  calcula por separado: si uno falla, los demás se muestran igual.
- Indicadores incluidos: ventas del mes vs. mes anterior, ventas de los últimos 12 meses, mejores clientes, cartera por antigüedad,
  cuentas por pagar que vencen, valor del inventario, productos bajo el mínimo, saldos de caja y bancos, resultado del mes,
  nómina; y de los verticales: órdenes de producción abiertas y registros por vencer, visitas de hoy, citas de hoy, ocupación y
  cartera vencida de arriendos, ventas POS del día.

## 2. Constructor de reportes (`modules/reporting`, código `reporting`, planes intermedio y completo)
- Elegir una **fuente** (ventas por línea de factura, cartera, compras, existencias, kardex, diario contable, roles de pago y las de
  los verticales), **columnas**, **filtros** (igual, contiene, entre, mayor/menor, vacío, y fechas relativas: este mes, mes pasado,
  este año, últimos 30 días), **agrupaciones** (las fechas por día, mes, trimestre o año) con **totales** (suma, promedio, mínimo,
  máximo, conteo), orden y límite.
- Vista previa con gráfico de barras cuando hay agrupación; exportación a **Excel** (números reales) y **PDF**.
- **Reportes guardados** (privados o compartidos con la empresa) y **programados por correo** (diario, semanal o mensual a una
  hora, en Excel o PDF, a varios destinatarios), con historial de envíos y "enviar ahora".
- Seguridad: el SQL de cada fuente lo escribe el módulo; el usuario solo elige claves de una lista blanca (identificadores entre
  comillas, valores como parámetros). Se ejecuta con la seguridad por filas de la empresa y el permiso de la fuente.

## 3. Importación desde Excel (núcleo)
- Por cada importador: **descargar plantilla** (encabezados, fila de ejemplo y hoja de instrucciones), **subir** el archivo,
  **vista previa** que valida todo (tipos, obligatorios, opciones y las **mismas reglas de negocio** que la pantalla, porque cada
  fila se importa de verdad dentro de un *savepoint* que luego se deshace) y **reporte de errores por fila** descargable.
- Importar: **todo o nada**; si alguna fila falla no se importa ninguna. Historial de importaciones.
- Importadores: clientes, proveedores, productos, saldos iniciales de inventario (un ajuste por bodega), fórmulas (varias filas
  por fórmula) y saldos iniciales contables (un asiento que debe cuadrar).

## 4. Asistente de configuración inicial (núcleo)
- Paso 1: datos de la empresa (razón social, RUC, dirección). Paso 2: **tipo de negocio** (servicios, comercio, distribución,
  fábrica, servicios en campo, óptica, clínica, inmobiliaria). Paso 3: módulos sugeridos (se pueden quitar o agregar). Paso 4:
  datos de ejemplo sí/no. Resultado: empresa creada con sus módulos, el **plan de cuentas** de la localización y los datos de
  ejemplo del tipo de negocio.

## Entidades
`core.import_job` (historial de importaciones con el detalle de errores), `reporting.report` (definición guardada),
`reporting.schedule` (programación por correo) y `reporting.delivery` (historial de envíos).

## Endpoints
- `/dashboard` (widgets visibles con sus datos), `/dashboard/widgets/:code` (uno solo, para refrescar).
- `/imports` (importadores disponibles), `/imports/:code/template`, `/imports/:code/preview` y `/imports/:code/run` (archivo
  .xlsx en el cuerpo), `/imports/jobs`, `/imports/jobs/:id/errors` (Excel con los errores).
- `/setup/profiles`, `/setup/company` (crea la empresa con el asistente).
- `/reporting/datasets`, `/reporting/run`, `/reporting/export`, `/reporting/reports` (CRUD, `/:id/run`, `/:id/export`),
  `/reporting/schedules` (CRUD, `/:id/send`), `/reporting/deliveries`.

## Pantallas
Inicio (dashboard), Reportes (lista, constructor, programación), Configuración → Importar datos, asistente de nueva empresa.

## Tests
Unitarios: construcción del SQL del reporte (lista blanca, parámetros, agrupación por fecha, filtros relativos), conversión de
celdas de Excel (fechas, números con coma, sí/no), cálculo de la próxima ejecución de una programación.
Integración: dashboard por permisos y módulos; reporte agrupado con totales y exportación a Excel; reporte guardado y programado
enviado por correo; importación con errores por fila (nada se importa) y luego correcta; saldos iniciales de inventario y
contables; fórmulas; asistente que crea una óptica con sus módulos, plan de cuentas y datos de ejemplo.
