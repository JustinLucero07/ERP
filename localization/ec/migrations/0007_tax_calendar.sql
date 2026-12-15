-- Phase 10b: tax calendar and RUC lookup. Values are data (core.parameter), editable per company in Configuración →
-- Parámetros when the SRI changes them; they are not hardcoded.
insert into core.parameter (company_id, namespace, key, value, valid_from, valid_to, source) values
  -- monthly returns (IVA 104, withholdings 103): day of the following month by the 9th digit of the RUC
  -- (Reglamento LRTI, art. 158; if it falls on a weekend or holiday it moves to the next business day)
  (null, 'ec.tax', 'due_day_by_ninth_digit', '{"1":10,"2":12,"3":14,"4":16,"5":18,"6":20,"7":22,"8":24,"9":26,"0":28}', '2000-01-01', null, 'localization'),
  -- ATS: months after the reported month in which it is due (same day table). Verify with the SRI calendar in force.
  (null, 'ec.tax', 'ats_month_offset', '2', '2000-01-01', null, 'localization'),
  -- national holidays that move a due date: "MM-DD" every year, "YYYY-MM-DD" one year (movable ones: Carnaval, Viernes Santo)
  (null, 'ec.tax', 'holidays', '["01-01","05-01","05-24","08-10","10-09","11-02","11-03","12-25","2026-02-16","2026-02-17","2026-04-03","2027-02-08","2027-02-09","2027-03-26"]', '2000-01-01', null, 'localization'),
  -- public RUC lookup used by the set-up wizard ({ruc} is replaced); empty disables it
  (null, 'ec.ruc', 'lookup_url', '"https://srienlinea.sri.gob.ec/sri-catastro-sujeto-servicio-internet/rest/ConsolidadoContribuyente/obtenerPorNumerosRuc?&ruc={ruc}"', '2000-01-01', null, 'localization');

-- "Ya la presenté": the user marks an obligation of a period as filed (the SRI has no service to ask it).
create table loc_ec.tax_filing (
  id          uuid primary key default uuidv7(),
  company_id  uuid        not null references core.company (id),
  code        text        not null check (code in ('104', '103', 'ats')),
  period      char(7)     not null check (period ~ '^\d{4}-\d{2}$'),
  reference   text,
  filed_at    timestamptz not null default now(),
  filed_by    uuid
);
create unique index tax_filing_uq on loc_ec.tax_filing (company_id, code, period);
select core.enable_company_rls('loc_ec.tax_filing');
grant select, insert, update, delete on loc_ec.tax_filing to erp_app;
