-- Ecuadorian payroll parameters (global, effective-dated; companies may override). Values are data: when the law or the
-- yearly decree changes, add a new row with its valid_from. VERIFY each January: SBU (Ministerio del Trabajo) and the
-- income-tax table (SRI resolution).
insert into core.parameter (company_id, namespace, key, value, valid_from, valid_to, source) values
  (null, 'ec.payroll', 'sbu', '460', '2024-01-01', '2024-12-31', 'localization'),
  (null, 'ec.payroll', 'sbu', '470', '2025-01-01', '2025-12-31', 'localization'),
  (null, 'ec.payroll', 'sbu', '482', '2026-01-01', null, 'localization'),
  (null, 'ec.payroll', 'iess_personal_rate', '9.45', '2000-01-01', null, 'localization'),
  (null, 'ec.payroll', 'iess_employer_rate', '11.15', '2000-01-01', null, 'localization'),
  (null, 'ec.payroll', 'iece_secap_rate', '1.00', '2000-01-01', null, 'localization'),
  (null, 'ec.payroll', 'reserve_fund_rate', '8.33', '2000-01-01', null, 'localization'),
  (null, 'ec.payroll', 'vacation_days', '15', '2000-01-01', null, 'localization'),
  (null, 'ec.payroll', 'vacation_extra_after_years', '5', '2000-01-01', null, 'localization'),
  (null, 'ec.payroll', 'vacation_extra_max', '15', '2000-01-01', null, 'localization'),
  (null, 'ec.payroll', 'notice_rate', '25', '2000-01-01', null, 'localization'),
  (null, 'ec.payroll', 'dismissal_min_months', '3', '2000-01-01', null, 'localization'),
  (null, 'ec.payroll', 'dismissal_max_months', '25', '2000-01-01', null, 'localization'),
  (null, 'ec.payroll', 'income_tax_table', '[
     {"from": 0, "to": 12081, "rate": 0}, {"from": 12081, "to": 15387, "rate": 5}, {"from": 15387, "to": 19978, "rate": 10},
     {"from": 19978, "to": 26422, "rate": 12}, {"from": 26422, "to": 34770, "rate": 15}, {"from": 34770, "to": 46089, "rate": 20},
     {"from": 46089, "to": 61359, "rate": 25}, {"from": 61359, "to": 81817, "rate": 30}, {"from": 81817, "to": 108810, "rate": 35},
     {"from": 108810, "to": null, "rate": 37}]', '2025-01-01', null, 'localization');
