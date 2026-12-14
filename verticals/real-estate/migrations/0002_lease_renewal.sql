-- Lease renewal in one step: the new contract points to the one it renews (history of the tenancy).
alter table real_estate.lease add column renewed_from_id uuid references real_estate.lease (id);
create unique index lease_renewal_uq on real_estate.lease (renewed_from_id) where renewed_from_id is not null and status <> 'terminated';
