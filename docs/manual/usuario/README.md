# Manual de usuario

Guías orientadas a tareas, una por módulo. Cada empresa ve solo los módulos que tiene activos (**Configuración → Módulos**)
y cada usuario solo las opciones que su rol permite.

| # | Guía | Para |
|---|---|---|
| 1 | [Primeros pasos](01-primeros-pasos.md) | Todos: ingreso, empresa, usuarios, roles, terceros, personalización |
| 2 | [Inventario](02-inventario.md) | Bodega, compras, costos |
| 3 | [Compras](03-compras.md) | Compras, cuentas por pagar |
| 4 | [Ventas y facturación electrónica](04-ventas.md) | Vendedores, facturación, cobranza |
| 5 | [Contabilidad](05-contabilidad.md) | Contador |
| 6 | [Bancos y cajas](06-bancos.md) | Tesorería |
| 7 | [Nómina](07-nomina.md) | Talento humano |
| 8 | [Inicio, reportes e importación](08-reportes-importacion.md) | Gerencia, administradores |
| 9 | [Manufactura](09-manufactura.md) | Fábricas (química, alimentos, cosméticos) |
| 10 | [Servicios en campo](10-servicios-campo.md) | Fumigación, mantenimiento, instalaciones |
| 11 | [Óptica y clínica](11-optica-clinica.md) | Ópticas, consultorios |
| 12 | [Inmobiliaria](12-inmobiliaria.md) | Arriendos y venta de inmuebles |
| 13 | [Comercio y distribución](13-comercio-distribucion.md) | Punto de venta, rutas, comisiones |

## Conceptos que se repiten en todo el sistema

- **Se registra una vez.** Una factura de venta descarga inventario, crea la cuenta por cobrar, genera el asiento contable y
  envía el comprobante al SRI. No hay que repetir el dato en otro módulo.
- **Borrador → Contabilizado.** Los documentos se guardan como borrador (editables) y se *contabilizan* (o *emiten*) cuando
  están listos. Un documento contabilizado no se edita ni se borra: se **anula** o se corrige con otro documento (nota de
  crédito, ajuste, asiento de reverso). Así la contabilidad siempre cuadra con el historial.
- **Sucursal y empresa.** El selector de la barra superior cambia la empresa activa (si tiene acceso a varias). Los permisos
  pueden limitarse por sucursal.
- **Adjuntos y asientos.** Casi todo documento tiene pestañas de *Adjuntos* (PDF, fotos) y *Asientos* (el impacto contable que generó).
- **Auditoría.** Todo cambio queda registrado con usuario, fecha y valores anteriores (**Configuración → Auditoría**).
- **Tablas.** Todas las listas permiten buscar, filtrar, ordenar por columna y exportar a Excel.
