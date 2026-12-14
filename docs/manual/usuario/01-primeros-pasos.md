# 1. Primeros pasos

## Ingresar

1. Abra la dirección del sistema e ingrese su correo y contraseña.
2. Si tiene verificación en dos pasos, escriba el código de su aplicación autenticadora.
3. Cambie su contraseña y active la verificación en dos pasos desde su perfil.
4. ¿Olvidó la contraseña? En la pantalla de ingreso pulse **¿Olvidó su contraseña?**: recibirá un enlace por correo (vale
   30 minutos y se usa una vez). Al cambiarla se cierran las sesiones abiertas en otros equipos.

## Moverse por el sistema

- **Buscar (`Ctrl+K`):** escriba el nombre de una pantalla («kardex», «facturas») y pulse Enter; o escriba una pregunta y
  envíela al asistente.
- **Asistente (`Ctrl+J`):** ver [guía 8](08-reportes-importacion.md#asistente-ia).
- Los grupos del menú se pliegan y recuerdan cómo los dejó. En el celular el menú se abre con el botón ☰.

## Crear una empresa con el asistente

**Configuración → Nueva empresa (asistente)** (el administrador general también lo ve en **Inicio** cuando aún no hay empresas).

1. **Datos:** razón social, RUC, nombre comercial, dirección, moneda y zona horaria.
2. **Tipo de negocio:** elija el perfil más parecido (servicios, comercio, fábrica, fumigadora, óptica, inmobiliaria…). El perfil
   preselecciona los módulos y crea roles, documentos y parámetros típicos del giro.
3. **Módulos:** ajuste la selección. Se pueden activar más módulos después en **Configuración → Módulos**.
4. **Plan de cuentas:** el plan base de Ecuador (Supercías) viene listo; se puede ampliar luego.
5. **Datos de ejemplo** (opcional): crea clientes, productos y documentos de muestra para practicar. No los active en la empresa real.

## Configurar la empresa

| Opción | Qué se configura |
|---|---|
| **Configuración → Empresa** | Datos fiscales, logo (aparece en las impresiones), obligado a llevar contabilidad, contribuyente especial. |
| **Sucursales** | Establecimientos y puntos de emisión del SRI (001-001, 001-002…). |
| **Bodegas** | Bodegas por sucursal. |
| **Impuestos** | Tarifas de IVA, ICE y retenciones vigentes. No se editan tarifas usadas: se crea una nueva con fecha de vigencia. |
| **Monedas** | Monedas y tipos de cambio. |
| **Parámetros** | Valores configurables por empresa (decimales, días de crédito por defecto, etc.). |

## Usuarios y roles

1. **Configuración → Roles y permisos:** cree roles (p. ej. *Vendedor*, *Contador*) marcando los permisos de cada módulo. Cada
   permiso es *ver*, *crear/editar*, *contabilizar*, *anular*…
2. **Configuración → Usuarios → Nuevo:** correo, nombre y una contraseña inicial (entréguela al usuario por un medio seguro y
   pídale que la cambie). Luego asígnele el rol y, si aplica, las sucursales a las que tiene acceso.
3. Un usuario puede tener acceso a varias empresas con roles distintos en cada una.

## Terceros (clientes, proveedores, empleados)

**Terceros** es el registro único de personas y empresas. Un mismo tercero puede ser cliente, proveedor y empleado a la vez;
no se duplica.

1. **Nuevo tercero:** tipo de identificación (RUC, cédula, pasaporte), número (el sistema valida el dígito verificador), nombre,
   correo (allí llegan las facturas electrónicas), dirección.
2. Marque los **roles**: cliente, proveedor, etc. Cada rol muestra sus datos propios (plazo de crédito, lista de precios, cupo…).
3. Para cargar muchos terceros a la vez use **Reportes → Importar datos** (ver [guía 8](08-reportes-importacion.md)).

## Aprobaciones

Si la empresa definió **flujos de aprobación** (p. ej. órdenes de compra mayores a $5 000), el documento queda *pendiente de
aprobación* y le llega al aprobador en **Configuración → Aprobaciones**. Al aprobar, el documento sigue su curso.

## Personalización (administradores)

| Opción | Uso |
|---|---|
| **Campos personalizados** | Agregar campos a terceros, productos, facturas… (texto, número, fecha, lista). Aparecen en formularios, tablas e importaciones. |
| **Documentos y numeración** | Secuencias y prefijos de cada tipo de documento. |
| **Flujos de aprobación** | Quién aprueba qué y desde qué monto. |
| **Reglas** | Validaciones y acciones automáticas (p. ej. "no vender bajo costo", "avisar si el cliente supera su cupo"). |
| **Plantillas de impresión** | Diseño de facturas, órdenes, recibos. |
| **Integraciones** | Webhooks y claves de API para conectar otros sistemas; registro de entregas fallidas. |
