# 06 — Motor de metadata (adaptable sin programar)

Todas las entidades que un manifest declara con `customFields`, `workflow`, `numbering` o `templates` reciben estas
capacidades automáticamente: backend (validación, API) y frontend (formularios, listas, acciones).

## 1. Campos personalizados

**custom_field_def**(id, company_id, entity, key, label jsonb `{es, en}`, type, required, default jsonb, options jsonb,
validation jsonb, relation_entity, group, sort_order, visible_in_list, filterable, readonly_roles text[], is_active)

- Tipos: `text`, `long_text`, `number`, `money`, `date`, `datetime`, `boolean`, `select`, `multiselect`, `file`, `relation`.
- Valores en la columna `custom jsonb` de la entidad. Validados con un esquema zod generado desde la metadata (cacheado por empresa).
- `relation` guarda el `id` y se valida contra la entidad destino (vía puerto de consulta, no por FK cruzada).
- `file` guarda el `attachment_id`.
- `filterable` → filtros en listados con índice GIN (`jsonb_path_ops`); para campos muy consultados, un job puede crear índice de expresión.
- Endpoint de metadata: `GET /api/v1/meta/entities/:entity` → campos base + personalizados, layout, columnas de lista y
  acciones (transiciones de workflow) **disponibles para el usuario actual**. El frontend renderiza con `<EntityForm>` y `<EntityList>`.
- Desactivar un campo no borra datos; renombrar `key` no está permitido (se crea otro y se migra).

## 2. Tipos de documento y numeración

- **document_type**(id, company_id, module_code, code, name, workflow_def_id, default_template_id, settings jsonb)
- **document_series**(id, document_type_id, branch_id, code, pattern, next_number, padding, gapless, valid_from, valid_to,
  range_start, range_end, is_default, is_active)

Patrón con tokens: `{branch}`, `{point}`, `{yyyy}`, `{yy}`, `{mm}`, `{seq:N}`, literales. Ej. EC: `{branch}-{point}-{seq:9}` → `001-002-000000123`.

El número se asigna en la transición que lo exige (ej. `issue`), no al crear el borrador, para no generar huecos.
Con `gapless = true` se toma con `SELECT … FOR UPDATE` sobre la serie dentro de la transacción (test de concurrencia obligatorio).

## 3. Workflows y aprobaciones

- **workflow_def**(id, company_id, entity, code, version, is_active, initial_state)
- **workflow_state**(id, workflow_def_id, code, label jsonb, kind `draft|open|done|cancelled`, is_editable, color)
- **workflow_transition**(id, workflow_def_id, code, from_state, to_state, label jsonb, permission_code,
  condition jsonlogic, approval jsonb, effects text[])
- **workflow_log**(id, company_id, entity, record_id, transition, from_state, to_state, user_id, comment, at)
- **approval_request**(id, company_id, entity, record_id, transition, status, requested_by, steps jsonb, resolved_at)

```jsonc
// Transición "approve" de orden de compra: dos niveles por monto
{
  "code": "approve", "from": "submitted", "to": "approved",
  "permission": "purchasing.order.approve",
  "approval": {
    "steps": [
      { "when": { ">":  [{ "var": "total" }, 1000] }, "role": "purchasing_manager" },
      { "when": { ">":  [{ "var": "total" }, 10000] }, "role": "general_manager" }
    ]
  }
}
```

`effects` son hooks con nombre que el módulo dueño implementa (`assign_number`, `post_inventory`, `publish_event`); el usuario puede
reordenar estados y cambiar condiciones/roles, pero los efectos con impacto los define el módulo (así nadie "desconecta" la contabilidad por error).
Endpoints genéricos: `GET /:entity/:id/transitions`, `POST /:entity/:id/transitions/:code`.

## 4. Motor de reglas

**rule**(id, company_id, entity, trigger, name, condition jsonlogic, actions jsonb, priority, stop_processing, is_active)

- Triggers: `before_save`, `before_transition:<code>`, `after_transition:<code>`, `on_event:<event>`, `schedule:<cron>`.
- Acciones: `block` (con mensaje), `warn`, `require_approval`, `set_field`, `apply_discount`, `notify` (usuarios/roles/correo), `webhook`.
- Condiciones en **JsonLogic**: serializable, evaluable en backend y frontend (validación instantánea en el formulario).
- Contexto disponible: el documento, sus líneas, el tercero, el usuario, la empresa, parámetros vigentes y consultas
  declaradas por los módulos (p. ej. `party.overdue_balance` expuesto por `sales`).

```jsonc
// Bloquear venta a crédito si el cliente tiene cartera vencida > 60 días
{ "entity": "sales.invoice", "trigger": "before_transition:issue",
  "condition": { "and": [ { "==": [{ "var": "payment_terms" }, "credit"] },
                          { ">":  [{ "var": "party.overdue_60d" }, 0] } ] },
  "actions": [ { "type": "block", "message": { "es": "Cliente con cartera vencida mayor a 60 días" } } ] }
```

Endpoint `POST /rules/:id/test` evalúa la regla contra un registro real sin ejecutar acciones.

## 5. Plantillas de impresión

**template**(id, company_id, document_type_id, code, name, locale, engine `handlebars`, content, css, paper, version, is_default)
+ **template_version** (historial).

- HTML + Handlebars (sin ejecución de código arbitrario) con helpers seguros: `money`, `date`, `number`, `qr`, `barcode`, `t`.
- Render a PDF con **Gotenberg** (contenedor Chromium) desde el worker.
- Editor en la UI con vista previa usando un registro real. La localización EC aporta la plantilla RIDE por defecto.

## 6. Parámetros por empresa

Dos niveles: `company.settings` / `company_module.settings` (estructura validada por el zod del manifest, UI generada)
y `core.parameter` con vigencia para valores legales que cambian por año.
