-- Global (company_id NULL) legal parameters for Ecuador, effective-dated. Companies may override them.
-- Values are data, not code: when the law changes, add a new row with its valid_from.
insert into core.parameter (company_id, namespace, key, value, valid_from, valid_to, source) values
  (null, 'ec.tax', 'vat_general_rate', '12', '2017-06-01', '2024-03-31', 'localization'),
  (null, 'ec.tax', 'vat_general_rate', '15', '2024-04-01', null,         'localization'),
  (null, 'ec.tax', 'final_consumer_max_invoice', '50', '2022-01-01', null, 'localization'),
  (null, 'ec.identification', 'final_consumer_id', '"9999999999999"', '2000-01-01', null, 'localization');
