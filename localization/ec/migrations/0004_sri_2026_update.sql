-- SRI data brought up to date (reviewed 2026-12-09 against official sources):
--   * Income tax table for natural persons, fiscal year 2026 — Res. NAC-DGERCGC25-00000043 (RO 2S 194, 30-12-2025).
--   * Income tax withholding rates — "Tabla 3.10 Conceptos de retención en la fuente" of the official ATS catalog (06-08-2026).
-- Rates are data: existing companies get the new rates on their withholding taxes (documents already issued keep the rate
-- stored on their own lines); new codes are added where missing. Every change is audited (core.enable_audit on core.tax).

-- 1. Income tax table 2026 (the 2025 one stays valid for 2025 payroll recalculations)
update core.parameter set valid_to = '2025-12-31'
 where company_id is null and namespace = 'ec.payroll' and key = 'income_tax_table' and valid_from = '2025-01-01' and valid_to is null;
insert into core.parameter (company_id, namespace, key, value, valid_from, valid_to, source) values
  (null, 'ec.payroll', 'income_tax_table', '[
     {"from": 0, "to": 12208, "rate": 0}, {"from": 12208, "to": 15549, "rate": 5}, {"from": 15549, "to": 20188, "rate": 10},
     {"from": 20188, "to": 26700, "rate": 12}, {"from": 26700, "to": 35136, "rate": 15}, {"from": 35136, "to": 46575, "rate": 20},
     {"from": 46575, "to": 62005, "rate": 25}, {"from": 62005, "to": 82679, "rate": 30}, {"from": 82679, "to": 109956, "rate": 35},
     {"from": 109956, "to": null, "rate": 37}]', '2026-01-01', null, 'localization');

-- 2. Withholding catalogue (income tax), official rates since August 2026
create temporary table _ec_ret (code text, name text, rate numeric, sri text) on commit drop;
insert into _ec_ret values
  ('RET-303',  'Renta 10% honorarios profesionales', 10, '303'),
  ('RET-303A', 'Renta 5% servicios profesionales prestados por sociedades', 5, '303A'),
  ('RET-304',  'Renta 10% servicios predomina el intelecto', 10, '304'),
  ('RET-307',  'Renta 3% servicios predomina la mano de obra', 3, '307'),
  ('RET-309',  'Renta 3% medios de comunicación y agencias de publicidad', 3, '309'),
  ('RET-310',  'Renta 1% transporte privado de pasajeros o de carga', 1, '310'),
  ('RET-311',  'Renta 3% pagos a través de liquidación de compra', 3, '311'),
  ('RET-312',  'Renta 2% transferencia de bienes muebles', 2, '312'),
  ('RET-312A', 'Renta 1% compras al productor (bioacuático, forestal)', 1, '312A'),
  ('RET-319',  'Renta 2% arrendamiento mercantil', 2, '319'),
  ('RET-320',  'Renta 10% arrendamiento de inmuebles', 10, '320'),
  ('RET-322',  'Renta 2% seguros y reaseguros', 2, '322'),
  ('RET-332',  'Renta 0% pagos no sujetos a retención', 0, '332'),
  ('RET-332G', 'Renta 0% pagos con tarjeta de crédito', 0, '332G'),
  ('RET-343',  'Renta 1% otras retenciones (incluye RIMPE emprendedores)', 1, '343'),
  ('RET-343A', 'Renta 2% energía eléctrica', 2, '343A'),
  ('RET-343B', 'Renta 2% actividades de construcción', 2, '343B'),
  ('RET-3440', 'Renta 3% otras retenciones', 3, '3440'),
  ('RET-3482', 'Renta 5% comisiones a sociedades', 5, '3482');

update core.tax t set rate = r.rate, name = r.name, updated_at = now(), version = t.version + 1
  from _ec_ret r, core.company c
 where t.company_id = c.id and c.localization_code = 'ec' and t.code = r.code and t.kind = 'withholding_income'
   and t.deleted_at is null and (t.rate <> r.rate or t.name <> r.name);

insert into core.tax (company_id, code, name, kind, rate, calc_base, loc_data)
select c.id, r.code, r.name, 'withholding_income', r.rate, 'subtotal', jsonb_build_object('sri', jsonb_build_object('codigo', '1', 'codigoRetencion', r.sri))
  from core.company c cross join _ec_ret r
 where c.localization_code = 'ec'
   and not exists (select 1 from core.tax t where t.company_id = c.id and t.code = r.code and t.deleted_at is null);

-- 3. "Código auxiliar SRI" on products: mandatory <codigoAuxiliar> for construction materials (ficha 2.34, anexo 23 /
--    Res. NAC-DGERCGC24-00000013) and commercial transport (anexo 25). New companies get it from the localization seed.
insert into core.custom_field_def (company_id, entity, key, label, type, validation, group_name, sort_order)
select c.id, 'inventory.product', 'sri_aux_code', '{"es": "Código auxiliar SRI", "en": "SRI auxiliary code"}'::jsonb, 'text', '{"maxLength": 25}'::jsonb, 'SRI', 90
  from core.company c
 where c.localization_code = 'ec'
   and not exists (select 1 from core.custom_field_def f where f.company_id = c.id and f.entity = 'inventory.product' and f.key = 'sri_aux_code');
