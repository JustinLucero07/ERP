-- =====================================================================================
-- Payroll: positions, employees, contracts, concepts (formulas), inputs, payroll runs, novelties, leaves, settlements.
-- Legal values (minimum wage, social security rates, tax table) are localization parameters, never constants here.
-- =====================================================================================
create schema if not exists payroll;
grant usage on schema payroll to erp_app;

create table payroll.position (
  id         uuid primary key default uuidv7(),
  company_id uuid    not null references core.company (id),
  code       text    not null,
  name       text    not null,
  department text,
  is_active  boolean not null default true,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), version integer not null default 1,
  unique (company_id, code)
);

create table payroll.employee (
  id                    uuid primary key default uuidv7(),
  company_id            uuid          not null references core.company (id),
  party_id              uuid          not null references core.party (id),
  code                  text          not null,
  hire_date             date          not null,
  termination_date      date,
  termination_reason    text,
  position_id           uuid          references payroll.position (id),
  branch_id             uuid          not null references core.branch (id),
  salary                numeric(20,6) not null check (salary >= 0),
  monthly_13th          boolean       not null default false,
  monthly_14th          boolean       not null default false,
  monthly_reserve_fund  boolean       not null default false,
  payment_method        text          not null default 'transfer' check (payment_method in ('transfer', 'check', 'cash')),
  bank_name             text,
  bank_account_number   text,
  bank_account_type     text check (bank_account_type in ('checking', 'savings')),
  status                text          not null default 'active' check (status in ('active', 'terminated')),
  custom                jsonb         not null default '{}',
  created_at timestamptz not null default now(), created_by uuid, updated_at timestamptz not null default now(), updated_by uuid,
  version integer not null default 1,
  unique (company_id, code),
  unique (company_id, party_id)
);

create table payroll.contract (
  id           uuid primary key default uuidv7(),
  company_id   uuid          not null references core.company (id),
  employee_id  uuid          not null references payroll.employee (id),
  kind         text          not null check (kind in ('indefinite', 'fixed_term', 'seasonal', 'occasional', 'part_time', 'other')),
  start_date   date          not null,
  end_date     date,
  salary       numeric(20,6) not null,
  weekly_hours numeric(6,2)  not null default 40,
  notes        text,
  status       text          not null default 'active' check (status in ('active', 'ended')),
  created_at timestamptz not null default now(), created_by uuid
);

-- Variables typed per employee and run (overtime hours, commissions, advances…)
create table payroll.input (
  company_id  uuid not null references core.company (id),
  code        text not null check (code ~ '^[A-Z][A-Z0-9_]*$'),
  name        text not null,
  unit        text not null default 'amount' check (unit in ('hours', 'days', 'amount', 'count')),
  description text,
  primary key (company_id, code)
);

create table payroll.concept (
  id             uuid primary key default uuidv7(),
  company_id     uuid    not null references core.company (id),
  code           text    not null check (code ~ '^[A-Z][A-Z0-9_]*$'),
  name           text    not null,
  kind           text    not null check (kind in ('earning', 'deduction', 'employer', 'provision', 'info')),
  formula        text    not null,
  is_iess_base   boolean not null default false,     -- part of the social-security base (BASE_IESS)
  is_taxable     boolean not null default false,     -- part of the income-tax base (BASE_RENTA)
  run_kinds      text[]  not null default '{regular}',
  sort_order     integer not null default 100,
  debit_role     text,                               -- accounting roles (posting matrix)
  credit_role    text,
  provision_of   text,                               -- pays out the accrued balance of that provision concept
  show_on_payslip boolean not null default true,
  is_active      boolean not null default true,
  is_system      boolean not null default false,
  updated_at timestamptz not null default now(), updated_by uuid, version integer not null default 1,
  unique (company_id, code)
);

create table payroll.run (
  id              uuid primary key default uuidv7(),
  company_id      uuid          not null references core.company (id),
  number          text,
  kind            text          not null check (kind in ('regular', 'd13', 'd14', 'settlement')),
  period_start    date          not null,
  period_end      date          not null,
  pay_date        date          not null,
  description     text          not null,
  status          text          not null default 'draft' check (status in ('draft', 'calculated', 'posted', 'voided')),
  currency        char(3)       not null references core.currency (code),
  total_earnings  numeric(20,6) not null default 0,
  total_deductions numeric(20,6) not null default 0,
  total_employer  numeric(20,6) not null default 0,
  total_provisions numeric(20,6) not null default 0,
  total_net       numeric(20,6) not null default 0,
  employees       integer       not null default 0,
  calculated_at timestamptz, calculated_by uuid,
  posted_at timestamptz, posted_by uuid,
  paid_at timestamptz, paid_by uuid, bank_account_id uuid, payment_reference text,
  voided_at timestamptz, voided_by uuid, void_reason text,
  created_at timestamptz not null default now(), created_by uuid, updated_at timestamptz not null default now(), updated_by uuid,
  version integer not null default 1
);
create unique index run_number_uq on payroll.run (company_id, number) where number is not null;
create index run_period_idx on payroll.run (company_id, period_end);

create table payroll.run_employee (
  id           uuid primary key default uuidv7(),
  company_id   uuid          not null references core.company (id),
  run_id       uuid          not null references payroll.run (id),
  employee_id  uuid          not null references payroll.employee (id),
  branch_id    uuid          not null references core.branch (id),
  salary       numeric(20,6) not null,
  days_worked  numeric(6,2)  not null,
  earnings     numeric(20,6) not null default 0,
  deductions   numeric(20,6) not null default 0,
  employer     numeric(20,6) not null default 0,
  provisions   numeric(20,6) not null default 0,
  net          numeric(20,6) not null default 0,
  variables    jsonb         not null default '{}',
  unique (run_id, employee_id)
);

create table payroll.run_line (
  id              uuid primary key default uuidv7(),
  company_id      uuid          not null references core.company (id),
  run_id          uuid          not null references payroll.run (id),
  run_employee_id uuid          not null references payroll.run_employee (id),
  employee_id     uuid          not null references payroll.employee (id),
  concept_id      uuid          not null references payroll.concept (id),
  code            text          not null,
  name            text          not null,
  kind            text          not null,
  amount          numeric(20,6) not null,
  debit_role      text,
  credit_role     text,
  provision_of    text,
  sort_order      integer       not null default 0
);
create index run_line_employee_idx on payroll.run_line (company_id, employee_id, code);

create table payroll.novelty (
  id          uuid primary key default uuidv7(),
  company_id  uuid          not null references core.company (id),
  run_id      uuid          not null references payroll.run (id),
  employee_id uuid          not null references payroll.employee (id),
  input_code  text          not null,
  value       numeric(20,6) not null,
  unique (run_id, employee_id, input_code)
);

create table payroll.leave (
  id           uuid primary key default uuidv7(),
  company_id   uuid          not null references core.company (id),
  employee_id  uuid          not null references payroll.employee (id),
  kind         text          not null check (kind in ('vacation', 'sick', 'maternity', 'paternity', 'calamity', 'personal', 'unpaid')),
  start_date   date          not null,
  end_date     date          not null,
  days         numeric(6,2)  not null check (days > 0),
  paid         boolean       not null default true,
  status       text          not null default 'requested' check (status in ('requested', 'approved', 'rejected', 'cancelled')),
  notes        text,
  requested_by uuid, decided_by uuid, decided_at timestamptz, decision_comment text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), version integer not null default 1,
  check (end_date >= start_date)
);
create index leave_employee_idx on payroll.leave (employee_id, start_date);

create table payroll.settlement (
  id               uuid primary key default uuidv7(),
  company_id       uuid not null references core.company (id),
  employee_id      uuid not null references payroll.employee (id),
  termination_date date not null,
  reason           text not null check (reason in ('resignation', 'dismissal', 'notice', 'mutual', 'contract_end', 'death', 'other')),
  run_id           uuid not null references payroll.run (id),
  notes            text,
  created_at timestamptz not null default now(), created_by uuid
);

do $$
declare t text;
begin
  foreach t in array array['position', 'employee', 'contract', 'input', 'concept', 'run', 'run_employee', 'run_line', 'novelty', 'leave', 'settlement'] loop
    perform core.enable_company_rls(('payroll.' || t)::regclass);
  end loop;
  foreach t in array array['position', 'employee', 'contract', 'concept', 'run', 'leave', 'settlement'] loop
    perform core.enable_audit(('payroll.' || t)::regclass);
  end loop;
end $$;
select core.enable_audit('payroll.novelty', 'id');

grant select, insert, update on all tables in schema payroll to erp_app;
grant delete on payroll.run_employee, payroll.run_line, payroll.novelty to erp_app;

-- an approved (posted) payroll is immutable; it is only voided (with an accounting reversal)
select core.enable_document_protection('payroll.run', 'payroll.run_employee', 'run_id', 'paid_at,paid_by,bank_account_id,payment_reference', '');
create trigger protect_posted_lines before insert or update or delete on payroll.run_line
  for each row execute function core.protect_posted_lines('payroll.run', 'run_id', '');
create trigger protect_posted_novelties before insert or update or delete on payroll.novelty
  for each row execute function core.protect_posted_lines('payroll.run', 'run_id', '');
