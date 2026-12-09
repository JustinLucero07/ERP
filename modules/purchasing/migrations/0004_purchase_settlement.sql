-- Liquidación de compra (SRI 03): the buyer issues the document when the seller is a natural person without RUC (or a
-- foreigner without residence). It is a supplier invoice numbered by the company's own fiscal series.
alter table purchasing.supplier_invoice
  add column doc_kind text not null default 'invoice' check (doc_kind in ('invoice', 'purchase_settlement'));
create index supplier_invoice_kind_idx on purchasing.supplier_invoice (company_id, doc_kind) where doc_kind <> 'invoice';
