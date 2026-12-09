# 8. Inicio, reportes e importación

## Inicio (tablero)

La página **Inicio** muestra indicadores y gráficos de los módulos activos que su rol puede ver: ventas del mes, cuentas por
cobrar vencidas, productos bajo mínimo, órdenes de producción en curso, citas del día, cobranza inmobiliaria… Cada tarjeta
lleva a la lista correspondiente.

## Constructor de reportes

**Reportes → Constructor de reportes:**

1. Elija la **fuente de datos** (ventas por línea, compras, existencias, asientos, nómina, órdenes de trabajo…). Solo aparecen
   las fuentes de módulos activos y con permiso.
2. Elija **columnas**, **agrupación** (por cliente, producto, mes…) y **totales** (suma, promedio, conteo).
3. Agregue **filtros** y el **período** (este mes, mes anterior, este año, rango).
4. **Ver** muestra el resultado; **Exportar** descarga Excel o PDF.
5. **Guardar** lo deja en **Reportes guardados**, solo para usted o compartido con la empresa.

## Envíos programados

**Reportes → Envíos programados → Nuevo:** reporte guardado, frecuencia (diaria, semanal, mensual), hora, formato y
destinatarios. El reporte llega por correo con el período actualizado. *Enviar ahora* prueba el envío.

## Anexos y declaraciones del SRI

**Facturación electrónica → Anexos y declaraciones**:

| Pestaña | Para qué |
|---|---|
| **ATS mensual** | Resumen del mes y descarga del archivo `ATmmaaaa.zip` para subir en SRI en Línea. Incluye compras con sus retenciones, liquidaciones de compra, ventas por cliente y comprobantes anulados. Confirme con su contador si incluye el módulo de ventas electrónicas (casilla). |
| **Formularios 103 y 104** | Valores del mes por código de retención (103) y por tarifa de IVA en ventas y compras (104), para llenar la declaración en SRI en Línea. |
| **RDEP y formulario 107** | Por empleado: ingresos gravados, aporte IESS, impuesto causado, rebaja por gastos personales y lo retenido (con la diferencia a revisar). Descarga del RDEP del año y el formulario 107 de cada trabajador. |

Los valores salen de los documentos contabilizados: si algo no cuadra, corrija el documento de origen y vuelva a generar.

## Importar datos

**Reportes → Importar datos:**

1. Elija qué importar: terceros (clientes, proveedores), productos, existencias iniciales, saldos contables iniciales, fórmulas
   de producción…
2. **Descargar plantilla:** Excel con las columnas correctas y ejemplos. Llénelo (no cambie los encabezados).
3. **Subir** el archivo: se muestra una **vista previa** con las filas válidas y los errores por fila (p. ej. "RUC inválido",
   "categoría no existe"). Nada se guarda todavía.
4. Corrija y vuelva a subir, o descargue el **archivo de errores**, que trae solo las filas con problemas y el motivo.
5. **Importar:** se guarda todo o nada; si una fila falla, no se importa ninguna, para no dejar datos a medias.
