-- Cash box / bank account that received the money (owned by the banking module; no FK so sales works without it).
alter table sales.collection add column bank_account_id uuid;
