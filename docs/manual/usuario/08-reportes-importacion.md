# 8. Inicio, reportes e importación

## Inicio (tablero)

La página **Inicio** muestra indicadores y gráficos de los módulos activos que su rol puede ver: ventas del mes, cuentas por
cobrar vencidas, productos bajo mínimo, órdenes de producción en curso, citas del día, cobranza inmobiliaria… Cada tarjeta
lleva a la lista correspondiente.

- **Primeros pasos:** mientras la empresa se pone en marcha, arriba aparece la lista de lo que falta (firma electrónica,
  primer producto, primera factura, cuenta bancaria, invitar al equipo, pasar a producción del SRI…), con su avance. Cada
  paso lleva a su pantalla y se marca solo cuando está hecho. La **✕** la oculta.
- **Personalizar:** ordene los indicadores arrastrándolos (o con las flechas ↑ ↓), cambie su tamaño (S, M, L) u ocúltelos;
  los ocultos se recuperan abajo. **Restablecer** vuelve al orden original. Cada usuario tiene su propio inicio en cada
  empresa.
- **Atención:** alertas que el sistema encuentra solo en sus datos: productos vendidos **por debajo del costo**, clientes
  que **pagan cada vez más tarde**, productos que **se agotan** en pocos días al ritmo de los últimos 30, y una **caída del
  margen** del mes. Cada alerta lleva al registro; la **✕** la descarta para usted.
- **Obligaciones con el SRI:** lo que vence este mes, con semáforo (ver abajo).
- **Gráficos con detalle:** en «Ventas de los últimos 12 meses», un clic en la barra de un mes abre las facturas de ese mes.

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

## Asistente IA

Botón **Asistente** (arriba a la derecha) o `Ctrl+J`. Pregunte en lenguaje normal:

- **Cómo hacer algo:** «¿cómo emito una nota de crédito?». Responde con los pasos del manual y cita la sección.
- **Cifras de su empresa:** «¿cuánto vendí este mes por cliente?», «¿cuánto me debe Ferretería López?». Consulta las mismas
  fuentes de datos que el constructor de reportes, **con los permisos de su usuario**: si usted no puede ver nómina, el
  asistente tampoco.
- **Políticas de la empresa:** lo que el administrador escribió en *Asistente IA → Conocimiento y modelo → Notas*.

Bajo cada respuesta aparecen las **fuentes** (secciones del manual o datos consultados). El asistente nunca crea, modifica ni
emite documentos. Las conversaciones quedan en *Conversaciones anteriores* (icono de reloj) y solo las ve usted. Verifique las
cifras importantes en sus reportes.

## Obligaciones del mes (semáforo tributario)

**Facturación electrónica → Obligaciones del mes** muestra lo que vence con el SRI en el mes:

| Tarjeta | Qué calcula |
|---|---|
| **IVA (formulario 104)** del mes anterior | IVA en ventas − IVA en compras (+ IVA retenido a proveedores). Si sale negativo, indica el crédito tributario. |
| **Retenciones (formulario 103)** del mes anterior | Total retenido en las compras del mes. |
| **ATS** | El anexo del mes que corresponde presentar; se genera en *Anexos y declaraciones*. |

La **fecha de vencimiento** sale del noveno dígito del RUC (día 10 a 28) y se corre al siguiente día hábil si cae en fin
de semana o feriado. La tabla de días, los meses del ATS y los feriados son **parámetros** (Configuración → Parámetros,
grupo `ec.tax`): si el SRI los cambia, se actualizan ahí sin programar. **Verde:** faltan más de 5 días o ya está
presentada; **amarillo:** 5 días o menos; **rojo:** vencida. Después de declarar en SRI en Línea pulse **Ya la presenté**
(con el número de comprobante si quiere): se pone en verde y deja de restar en el flujo de caja.

**Antes de declarar** lista lo que conviene corregir: comprobantes sin autorizar o rechazados, compras sin retención
(si la empresa es obligada a llevar contabilidad o agente de retención), el plazo para pedir anulaciones (hasta el día 7)
y la firma electrónica por vencer.

Los valores son **estimados** con los documentos contabilizados en el sistema: la declaración se presenta en SRI en
Línea. Las retenciones de IVA que le hicieron sus clientes reducen el IVA a pagar.

## Comprobantes recibidos

**Facturación electrónica → Comprobantes recibidos** compara lo que sus proveedores le facturaron según el SRI con las
compras contabilizadas, para no olvidar ninguna en la declaración:

1. En SRI en Línea, **Facturación electrónica → Comprobantes electrónicos recibidos**, elija el mes y descargue el
   listado (.txt). El sistema no guarda su clave de SRI en Línea.
2. Súbalo (o pegue claves de acceso sueltas). Cada comprobante aparece como **Registrada**, **Falta registrar** (con el
   botón **Registrar**, que abre el registro desde el SRI), **Otro tipo** (retenciones que le hicieron sus clientes:
   regístrelas como cobro con forma de pago «retención»; notas de crédito de proveedores) o **Clave inválida**.

Una factura en borrador cuenta como «falta registrar» hasta que se contabilice.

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

1. Elija qué importar (las tomas físicas y las novedades de nómina se importan desde su propia pantalla, botón *… desde Excel*): terceros (clientes, proveedores), productos, existencias iniciales, saldos contables iniciales, fórmulas
   de producción…
2. **Descargar plantilla:** Excel con las columnas correctas y ejemplos. Llénelo (no cambie los encabezados).
3. **Subir** el archivo: se muestra una **vista previa** con las filas válidas y los errores por fila (p. ej. "RUC inválido",
   "categoría no existe"). Nada se guarda todavía.
4. Corrija y vuelva a subir, o descargue el **archivo de errores**, que trae solo las filas con problemas y el motivo.
5. **Importar:** se guarda todo o nada; si una fila falla, no se importa ninguna, para no dejar datos a medias.
