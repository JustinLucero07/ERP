-- =====================================================================================
-- Platform primitives: session context, RLS helpers, audit trail, outbox, partitions.
-- Runs as the schema owner. The application connects as role `erp_app` (no BYPASSRLS).
-- =====================================================================================
create extension if not exists pg_trgm;
create extension if not exists btree_gist;

create schema if not exists core;
grant usage on schema core to erp_app;

-- ---------- Session context (set per transaction with set_config(..., true)) ----------
create or replace function core.current_company_ids() returns uuid[]
  language sql stable as $$
    select coalesce(nullif(current_setting('app.company_ids', true), ''), '{}')::uuid[]
  $$;

create or replace function core.current_tenant_id() returns uuid
  language sql stable as $$ select nullif(current_setting('app.tenant_id', true), '')::uuid $$;

create or replace function core.current_user_id() returns uuid
  language sql stable as $$ select nullif(current_setting('app.user_id', true), '')::uuid $$;

-- "System" context is used only by trusted internal processes (login lookup, outbox relay, seeds).
create or replace function core.is_system() returns boolean
  language sql stable as $$ select coalesce(current_setting('app.system', true), 'off') = 'on' $$;

-- Standard company isolation policy. Every business table of every module calls this.
create or replace function core.enable_company_rls(tbl regclass) returns void
  language plpgsql as $$
  begin
    execute format('alter table %s enable row level security', tbl);
    execute format('drop policy if exists company_isolation on %s', tbl);
    execute format(
      'create policy company_isolation on %s using (company_id = any(core.current_company_ids()) or core.is_system()) '
      'with check (company_id = any(core.current_company_ids()) or core.is_system())', tbl);
  end $$;

-- ---------- Monthly range partitions (audit_log, outbox_event) ----------
create or replace function core.ensure_monthly_partitions(parent regclass, months_ahead int default 3) returns void
  language plpgsql as $$
  declare
    m date := date_trunc('month', now() - interval '1 month')::date;
    stop date := (date_trunc('month', now()) + make_interval(months => months_ahead))::date;
    part text;
  begin
    while m <= stop loop
      part := format('%s_%s', parent::text, to_char(m, 'YYYYMM'));
      if to_regclass(part) is null then
        execute format('create table %s partition of %s for values from (%L) to (%L)',
                       part, parent, m, (m + interval '1 month')::date);
      end if;
      m := (m + interval '1 month')::date;
    end loop;
  end $$;

-- ---------- Audit trail ----------
create table core.audit_log (
  id             uuid        not null default uuidv7(),
  at             timestamptz not null default now(),
  tenant_id      uuid,
  company_id     uuid,
  user_id        uuid,
  request_id     text,
  table_name     text        not null,
  record_id      uuid,
  action         text        not null check (action in ('insert', 'update', 'delete')),
  old_values     jsonb,
  new_values     jsonb,
  changed_fields text[],
  primary key (id, at)
) partition by range (at);
create table core.audit_log_default partition of core.audit_log default;
create index audit_log_record_idx on core.audit_log (table_name, record_id, at desc);
create index audit_log_company_idx on core.audit_log (company_id, at desc);
select core.ensure_monthly_partitions('core.audit_log');

alter table core.audit_log enable row level security;
create policy audit_read on core.audit_log for select using (
  company_id = any(core.current_company_ids())
  or (company_id is null and tenant_id = core.current_tenant_id())
  or core.is_system());
grant select on core.audit_log to erp_app;   -- append-only: rows are written only by the trigger below

/*
 * Generic audit trigger. Arguments:
 *   0: column holding the record id      (default 'id')
 *   1: column holding the company id     (default 'company_id', '' = none)
 *   2: comma separated columns to never store (secrets)
 * Runs as owner (security definer) so it can write audit_log, which the app role cannot.
 * For UPDATE only the changed fields are stored; updates that only touch bookkeeping columns are ignored.
 */
create or replace function core.audit_trigger() returns trigger
  language plpgsql security definer set search_path = core, pg_temp as $$
  declare
    id_col   text := coalesce(nullif(tg_argv[0], ''), 'id');
    comp_col text := case when tg_nargs > 1 then tg_argv[1] else 'company_id' end;
    excluded text[] := case when tg_nargs > 2 and tg_argv[2] <> '' then string_to_array(tg_argv[2], ',') else '{}' end;
    old_j jsonb; new_j jsonb; changed text[]; col text; row_j jsonb;
  begin
    if tg_op in ('UPDATE', 'DELETE') then old_j := to_jsonb(old); end if;
    if tg_op in ('INSERT', 'UPDATE') then new_j := to_jsonb(new); end if;
    foreach col in array excluded loop
      old_j := old_j - col; new_j := new_j - col;
    end loop;

    if tg_op = 'UPDATE' then
      -- bookkeeping columns are implied by the audit row itself (at, user_id) and are not stored as changes
      select coalesce(array_agg(n.key order by n.key), '{}') into changed
        from jsonb_each(new_j) n
       where n.value is distinct from old_j -> n.key and n.key not in ('updated_at', 'updated_by', 'version');
      if cardinality(changed) = 0 then
        return null;
      end if;
      select jsonb_object_agg(k, old_j -> k), jsonb_object_agg(k, new_j -> k) into old_j, new_j from unnest(changed) k;
    end if;

    row_j := coalesce(to_jsonb(new), to_jsonb(old));
    insert into core.audit_log (tenant_id, company_id, user_id, request_id, table_name, record_id, action,
                                old_values, new_values, changed_fields)
    values (core.current_tenant_id(),
            case when comp_col = '' then null else (row_j ->> comp_col)::uuid end,
            core.current_user_id(),
            nullif(current_setting('app.request_id', true), ''),
            tg_table_schema || '.' || tg_table_name,
            (row_j ->> id_col)::uuid,
            lower(tg_op), old_j, new_j, changed);
    return null;
  end $$;

create or replace function core.enable_audit(tbl regclass, id_col text default 'id', company_col text default 'company_id',
                                             excluded text default '') returns void
  language plpgsql as $$
  begin
    execute format('drop trigger if exists audit on %s', tbl);
    execute format('create trigger audit after insert or update or delete on %s for each row execute function core.audit_trigger(%L, %L, %L)',
                   tbl, id_col, company_col, excluded);
  end $$;

-- ---------- Transactional outbox ----------
create table core.outbox_event (
  id             uuid        not null,
  company_id     uuid        not null,
  type           text        not null,
  version        int         not null default 1,
  aggregate_type text        not null,
  aggregate_id   uuid        not null,
  payload        jsonb       not null,
  user_id        uuid,
  request_id     text,
  occurred_at    timestamptz not null,
  published_at   timestamptz,
  primary key (id, occurred_at)
) partition by range (occurred_at);
create table core.outbox_event_default partition of core.outbox_event default;
create index outbox_pending_idx on core.outbox_event (occurred_at) where published_at is null;
create index outbox_aggregate_idx on core.outbox_event (aggregate_type, aggregate_id, occurred_at);
select core.ensure_monthly_partitions('core.outbox_event');
select core.enable_company_rls('core.outbox_event');
grant select, insert, update on core.outbox_event to erp_app;

-- Idempotency ledger for async subscribers
create table core.event_consumption (
  handler      text        not null,
  event_id     uuid        not null,
  processed_at timestamptz not null default now(),
  primary key (handler, event_id)
);
grant select, insert on core.event_consumption to erp_app;
