# 1. Primeros pasos

## Ingresar

1. Abra la dirección del sistema e ingrese su correo y contraseña.
2. Si tiene verificación en dos pasos, escriba el código de su aplicación autenticadora.
3. Cambie su contraseña y active la verificación en dos pasos en **Mi cuenta** (vea abajo).
4. ¿Olvidó la contraseña? En la pantalla de ingreso pulse **¿Olvidó su contraseña?**: recibirá un enlace por correo (vale
   30 minutos y se usa una vez). Al cambiarla se cierran las sesiones abiertas en otros equipos.

## Moverse por el sistema

- **Buscar y ejecutar (`Ctrl+K`):** una sola caja para todo:
  - **Acciones:** «nueva factura», «nuevo cliente», «nuevo producto», «registrar compra», «tema oscuro», «Mi cuenta».
  - **Pantallas:** el nombre de cualquier pantalla («kardex», «conciliación»).
  - **Registros:** el nombre o RUC de un cliente o proveedor, el código o nombre de un producto, el número de una factura.
    Cada uno aparece solo si su rol puede verlo.
  - **Asistente:** si nada coincide, envíe lo escrito como pregunta al asistente.
- **Asistente (`Ctrl+J`):** ver [guía 8](08-reportes-importacion.md#asistente-ia).
- Los grupos del menú se pliegan y recuerdan cómo los dejó. En el celular el menú se abre con el botón ☰.
- **Listas** (facturas de venta y de proveedor, productos, terceros): busque por texto, filtre por fechas y estado (por
  ejemplo «Vencidas»), marque filas con la casilla y pulse **Exportar** para descargarlas en Excel. Con **Vistas** guarde la
  búsqueda y los filtros actuales con un nombre («Vencidas de Quito») y vuelva a ellos con un clic. Los filtros quedan en la
  dirección de la página: puede compartirla o guardarla en favoritos.
- **Precio de venta al vuelo:** en Productos, pulse el precio, escriba el nuevo y presione Enter (Esc cancela).
- **Historial de cambios:** al pie de facturas y productos, quién cambió qué y cuándo (si su rol puede ver la auditoría).
- **Tema claro u oscuro:** con el botón 🌙/☀ junto a su nombre, abajo a la izquierda.
- **Instalar como aplicación:** en computadora o celular, **Mi cuenta → Aplicación → Instalar aplicación** (o «Agregar a
  la pantalla de inicio» en el menú del navegador). Se abre en su propia ventana, con ícono.

## Mi cuenta

Pulse su nombre, abajo a la izquierda.

| Sección | Qué hace |
|---|---|
| **Perfil** | Cambiar su nombre. El correo lo cambia un administrador. |
| **Apariencia** | Claro, oscuro o según su computadora. Se guarda en su usuario: lo sigue a otros equipos. |
| **Verificación en dos pasos** | **Configurar** → escanee el código QR con Google Authenticator, Microsoft Authenticator u otra; escriba el código de 6 dígitos y **Activar**. Para desactivarla pide el código y su contraseña. |
| **Sesiones abiertas** | Los equipos donde tiene sesión. **Cerrar** una, o **Cerrar todas las demás** si perdió un equipo o sospecha de un acceso. Cuando alguien ingresa desde un tipo de equipo nuevo, le llega un correo y una notificación. |
| **Contraseña** | Cambiarla (mínimo 8 caracteres, con letras y números). |
| **Resumen diario** | Un correo cada mañana, a la hora que elija, con sus indicadores de la empresa activa y las alertas del día. Solo incluye lo que su rol puede ver. **Enviarme uno ahora** sirve para probarlo. Se configura por empresa. |

## Crear una empresa con el asistente

**Configuración → Nueva empresa (asistente)** (el administrador general también lo ve en **Inicio** cuando aún no hay empresas).

1. **Datos:** escriba el **RUC** y pulse **Consultar en el SRI**: el sistema trae la razón social, el nombre comercial, la
   actividad económica y el estado del RUC, y sugiere el tipo de negocio. Si el SRI no responde, complete los datos a
   mano. Revise que el RUC figure como activo: uno pasivo no puede emitir comprobantes.
2. **Tipo de negocio:** elija el perfil más parecido (servicios, comercio, fábrica, fumigadora, óptica, inmobiliaria…). El perfil
   preselecciona los módulos y crea roles, documentos y parámetros típicos del giro.
3. **Módulos:** ajuste la selección. Se pueden activar más módulos después en **Configuración → Módulos**.
4. **Plan de cuentas:** el plan base de Ecuador (Supercías) viene listo; se puede ampliar luego.
5. **Datos de ejemplo** (opcional): crea clientes, productos y documentos de muestra para practicar. No los active en la empresa real.

## Configurar la empresa

| Opción | Qué se configura |
|---|---|
| **Configuración → Empresa** | Datos fiscales, logo (aparece en las impresiones), obligado a llevar contabilidad, contribuyente especial y **color de la marca**: el sistema entero toma ese color (botones, enlaces, gráficos) en esa empresa. Los colores demasiado claros no se aceptan porque el texto de los botones no se leería. |
| **Configuración → Sistema y respaldos** | Último respaldo y su estado (al día, atrasado, sin respaldo), tamaño de la base y versión. **Respaldar ahora** hace una copia en menos de un minuto (útil antes de un cierre o una importación grande). |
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
