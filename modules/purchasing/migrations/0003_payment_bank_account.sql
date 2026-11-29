-- Cash box / bank account the payment came from (owned by the banking module; no FK so purchasing works without it).
alter table purchasing.supplier_payment add column bank_account_id uuid;
