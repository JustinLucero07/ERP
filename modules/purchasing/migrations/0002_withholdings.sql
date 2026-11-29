-- Withholdings (retenciones) applied by the buyer on a supplier invoice. They reduce the payable and are
-- documented with a withholding voucher (in Ecuador: comprobante de retención electrónico).
alter table purchasing.supplier_invoice
  add column withholding_number text,
  add column withholding_total  numeric(20,6) not null default 0;
create unique index supplier_invoice_withholding_uq on purchasing.supplier_invoice (company_id, withholding_number) where withholding_number is not null;

create table purchasing.supplier_invoice_withholding (
  id         uuid primary key default uuidv7(),
  company_id uuid          not null references core.company (id),
  invoice_id uuid          not null references purchasing.supplier_invoice (id),
  tax_id     uuid          not null references core.tax (id),
  code       text          not null,
  kind       text          not null,
  rate       numeric(9,6)  not null,
  base       numeric(20,6) not null,
  amount     numeric(20,6) not null
);
select core.enable_company_rls('purchasing.supplier_invoice_withholding');
grant select, insert, delete on purchasing.supplier_invoice_withholding to erp_app;
create trigger protect_posted_withholdings before insert or update or delete on purchasing.supplier_invoice_withholding
  for each row execute function core.protect_posted_lines('purchasing.supplier_invoice', 'invoice_id', '');
