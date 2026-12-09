-- Annulment of authorized electronic documents (Res. NAC-DGERCGC25-00000014, reformed by NAC-DGERCGC25-00000017):
-- requested in SRI en Línea until the 7th of the following month; credit/debit notes and withholdings need the
-- receiver's acceptance. The SRI has no web service for it, so the ERP tracks the request and its outcome.
alter table loc_ec.edocument
  add column annulment_status   text check (annulment_status in ('pending', 'annulled', 'rejected')),
  add column annulment_deadline date,
  add column annulment_note     text,
  add column annulment_at       timestamptz;
create index edocument_annulment_idx on loc_ec.edocument (company_id, annulment_status) where annulment_status is not null;

-- liquidación de compra (03) is now an electronic document of the company as well
alter table loc_ec.edocument drop constraint edocument_doc_type_check;
alter table loc_ec.edocument add constraint edocument_doc_type_check check (doc_type in ('01', '03', '04', '05', '06', '07'));
