-- Family Wealth OS: the empty database. Every table, rule and function the app needs, and no data.
--
-- You rarely need this file: with SUPABASE_DB_PASSWORD set in Vercel, each production deploy of the site makes these changes
-- itself (DEPLOY.md, Step 3). Without it:
-- A new database:      Supabase → SQL Editor → New query → paste this whole file → Run.
-- After an update:     run the same file again. Only the changes the database does not have yet are made; the rest is skipped.
-- Is it up to date?    select max(version) from supabase_migrations.schema_migrations;   must show 20261207000200
--
-- Made from supabase/migrations (79 files, newest 20261207000200) on every update of the template. Do not edit it.
-- If a part fails, the error names it and that part changes nothing (in the SQL Editor, the whole run is undone).

create schema if not exists supabase_migrations;
create table if not exists supabase_migrations.schema_migrations (version text not null primary key);
alter table supabase_migrations.schema_migrations add column if not exists statements text[];
alter table supabase_migrations.schema_migrations add column if not exists name text;

-- 20261025000001_core.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261025000001') then return; end if;
  raise notice 'applying 20261025000001_core.sql';
  execute $fwos_sql$
-- Family Wealth OS — core schema v1 (identity, assets, observations, FDs, tasks, audit) with Row Level Security.
-- Principles: append-only observations, tenant (household) isolation enforced by composite foreign keys,
-- masked identifiers only (last 4), explicit grants, no direct audit writes.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------------------------
-- Households and membership
-- ---------------------------------------------------------------------------------------------
create table public.households (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (length(trim(name)) > 0),
  created_at timestamptz not null default now()
);

create table public.household_members (
  household_id uuid not null references public.households on delete cascade,
  user_id      uuid not null references auth.users on delete cascade,
  role         text not null check (role in ('admin','member','emergency_viewer')),
  created_at   timestamptz not null default now(),
  primary key (household_id, user_id)
);
create index household_members_user_idx on public.household_members (user_id);

-- Full members (admin or member) can see and edit financial data. emergency_viewer is deliberately excluded:
-- it will only ever see the emergency tables, and only after an approved access request (Phase 8).
create function public.is_member(h uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.household_members m
    where m.household_id = h and m.user_id = auth.uid() and m.role in ('admin','member')
  )
$$;

create function public.is_admin(h uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.household_members m
    where m.household_id = h and m.user_id = auth.uid() and m.role = 'admin'
  )
$$;

-- Bootstrap: a signed-in user creates a household and becomes its admin.
create function public.create_household(p_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare h uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  insert into public.households(name) values (p_name) returning id into h;
  insert into public.household_members(household_id, user_id, role) values (h, auth.uid(), 'admin');
  return h;
end $$;

-- An admin adds an existing user (e.g. spouse) by email.
create function public.add_household_member(p_household uuid, p_email text, p_role text default 'member')
returns void language plpgsql security definer set search_path = public as $$
declare u uuid;
begin
  if not public.is_admin(p_household) then raise exception 'admin only'; end if;
  select id into u from auth.users where lower(email) = lower(p_email);
  if u is null then raise exception 'no user with that email'; end if;
  insert into public.household_members(household_id, user_id, role) values (p_household, u, p_role)
  on conflict (household_id, user_id) do update set role = excluded.role;
end $$;

-- Keep-alive for the free Supabase tier (called daily by a scheduled job). Returns no data.
create function public.ping() returns text
language sql stable security definer set search_path = public as $$ select 'ok'::text $$;

-- ---------------------------------------------------------------------------------------------
-- People, institutions, assets
-- ---------------------------------------------------------------------------------------------
create table public.owners (
  id            uuid primary key default gen_random_uuid(),
  household_id  uuid not null references public.households on delete cascade,
  display_name  text not null check (length(trim(display_name)) > 0),
  pan_last4     text check (pan_last4 ~ '^[A-Za-z0-9]{4}$'),   -- never the full PAN
  is_minor      boolean not null default false,
  tax_residency text not null default 'NRI',
  dob           date,
  created_at    timestamptz not null default now(),
  unique (id, household_id),
  unique (household_id, display_name)
);

create table public.institutions (
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households on delete cascade,
  name         text not null check (length(trim(name)) > 0),
  kind         text not null default 'bank' check (kind in ('bank','amc','insurer','broker','government','person','other')),
  created_at   timestamptz not null default now(),
  unique (id, household_id),
  unique (household_id, name)
);

create table public.assets (
  id                   uuid primary key default gen_random_uuid(),
  household_id         uuid not null references public.households on delete cascade,
  type                 text not null check (type in
    ('bank_account','fixed_deposit','mutual_fund','stock','receivable','policy','property','ulip','nps','third_party_held','other')),
  owner_id             uuid not null,
  beneficial_owner_id  uuid,
  holder_name          text,                    -- set when held in someone else's name
  institution_id       uuid,
  nickname             text not null check (length(trim(nickname)) > 0),
  identifier_last4     text check (identifier_last4 ~ '^[A-Za-z0-9-]{1,4}$'),
  account_kind         text check (account_kind in ('NRE','NRO','FCNR','SB','resident','joint','other')),
  currency             char(3) not null default 'INR' check (currency ~ '^[A-Z]{3}$'),
  status               text not null default 'active'
                       check (status in ('active','matured','matured_unconfirmed','renewed','closed','stopped')),
  expected_freshness_days int not null default 35 check (expected_freshness_days > 0),
  notes                text,
  created_at           timestamptz not null default now(),
  unique (id, household_id),
  foreign key (owner_id, household_id) references public.owners (id, household_id),
  foreign key (beneficial_owner_id, household_id) references public.owners (id, household_id),
  foreign key (institution_id, household_id) references public.institutions (id, household_id),
  unique (household_id, institution_id, owner_id, type, nickname)
);
create index assets_household_idx on public.assets (household_id, type);

-- ---------------------------------------------------------------------------------------------
-- Observations: append-only facts about the value of an asset on a date
-- ---------------------------------------------------------------------------------------------
create table public.observations (
  id            uuid primary key default gen_random_uuid(),
  household_id  uuid not null,
  asset_id      uuid not null,
  kind          text not null check (kind in ('balance','ledger_balance','available_balance','valuation','accrued_value')),
  amount        numeric(18,2) not null,
  currency      char(3) not null default 'INR' check (currency ~ '^[A-Z]{3}$'),
  fx_rate       numeric(18,4) check (fx_rate is null or fx_rate > 0),   -- INR per 1 unit of `currency`
  as_of         date not null,                  -- the date the value represents
  received_at   timestamptz,                    -- when the email/file arrived (kept separate from as_of)
  source        text not null check (source in ('manual','email','statement','cas','workbook','api','calculated')),
  source_ref    text,
  confidence    text not null check (confidence in ('verified','manual_confirmed','imported_unverified','manual_unverified','estimated')),
  superseded_by uuid references public.observations,
  note          text,
  created_by    uuid default auth.uid(),
  created_at    timestamptz not null default now(),
  foreign key (asset_id, household_id) references public.assets (id, household_id)
);
create index observations_asset_asof_idx on public.observations (asset_id, as_of desc, created_at desc);

create function public.observations_append_only() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'observations are append-only: add a correcting observation instead';
  end if;
  -- the only permitted change is marking a row as superseded
  if (to_jsonb(new) - 'superseded_by') is distinct from (to_jsonb(old) - 'superseded_by') then
    raise exception 'observations are append-only: only superseded_by may change';
  end if;
  return new;
end $$;
create trigger observations_append_only before update or delete on public.observations
  for each row execute function public.observations_append_only();

-- ---------------------------------------------------------------------------------------------
-- Fixed deposits
-- ---------------------------------------------------------------------------------------------
create table public.fixed_deposits (
  asset_id              uuid primary key,
  household_id          uuid not null,
  principal             numeric(18,2) not null check (principal > 0),
  rate                  numeric(9,6)  not null check (rate >= 0 and rate < 1),
  booked_on             date not null,
  maturity_on           date not null,
  compounding           text not null default 'quarterly' check (compounding in ('monthly','quarterly','half_yearly','yearly','simple')),
  payout                text not null default 'cumulative' check (payout in ('cumulative','monthly','quarterly','half_yearly','yearly')),
  bank_maturity_amount  numeric(18,2) check (bank_maturity_amount is null or bank_maturity_amount > 0),
  renewed_from          uuid references public.fixed_deposits (asset_id),
  maturity_instruction  text,
  created_at            timestamptz not null default now(),
  check (maturity_on > booked_on),
  foreign key (asset_id, household_id) references public.assets (id, household_id) on delete cascade
);

-- ---------------------------------------------------------------------------------------------
-- Tasks (address/KYC/maturity-instruction items from the old spreadsheet's "Changes Req" column)
-- ---------------------------------------------------------------------------------------------
create table public.tasks (
  id             uuid primary key default gen_random_uuid(),
  household_id   uuid not null references public.households on delete cascade,
  asset_id       uuid,
  institution_id uuid,
  title          text not null check (length(trim(title)) > 0),
  status         text not null default 'open' check (status in ('open','done','dropped')),
  due_on         date,
  created_at     timestamptz not null default now(),
  done_at        timestamptz,
  foreign key (asset_id, household_id) references public.assets (id, household_id),
  foreign key (institution_id, household_id) references public.institutions (id, household_id)
);

-- ---------------------------------------------------------------------------------------------
-- Audit trail (written only by trigger)
-- ---------------------------------------------------------------------------------------------
create table public.audit_events (
  id            bigint generated always as identity primary key,
  household_id  uuid,
  actor         uuid,
  table_name    text not null,
  row_id        text,
  action        text not null,
  before        jsonb,
  after         jsonb,
  at            timestamptz not null default now()
);
create index audit_events_household_idx on public.audit_events (household_id, at desc);

create function public.audit_row() returns trigger
language plpgsql security definer set search_path = public as $$
declare j jsonb;
begin
  j := to_jsonb(case when tg_op = 'DELETE' then old else new end);
  insert into public.audit_events (household_id, actor, table_name, row_id, action, before, after)
  values ((j->>'household_id')::uuid, auth.uid(), tg_table_name, coalesce(j->>'id', j->>'asset_id'), tg_op,
          case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end,
          case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end);
  return null;
end $$;

create trigger audit_owners       after insert or update or delete on public.owners          for each row execute function public.audit_row();
create trigger audit_institutions after insert or update or delete on public.institutions    for each row execute function public.audit_row();
create trigger audit_assets       after insert or update or delete on public.assets          for each row execute function public.audit_row();
create trigger audit_observations after insert or update or delete on public.observations    for each row execute function public.audit_row();
create trigger audit_fds          after insert or update or delete on public.fixed_deposits  for each row execute function public.audit_row();
create trigger audit_tasks        after insert or update or delete on public.tasks           for each row execute function public.audit_row();

-- ---------------------------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------------------------
alter table public.households        enable row level security;
alter table public.household_members enable row level security;
alter table public.owners            enable row level security;
alter table public.institutions      enable row level security;
alter table public.assets            enable row level security;
alter table public.observations      enable row level security;
alter table public.fixed_deposits    enable row level security;
alter table public.tasks             enable row level security;
alter table public.audit_events      enable row level security;

create policy households_read on public.households for select using (public.is_member(id));
create policy households_update on public.households for update using (public.is_admin(id)) with check (public.is_admin(id));

-- Members can see co-members; only admins change membership (and only through add_household_member).
create policy members_read on public.household_members for select
  using (user_id = auth.uid() or public.is_member(household_id));

create policy owners_all        on public.owners         for all using (public.is_member(household_id)) with check (public.is_member(household_id));
create policy institutions_all  on public.institutions  for all using (public.is_member(household_id)) with check (public.is_member(household_id));
create policy assets_all        on public.assets        for all using (public.is_member(household_id)) with check (public.is_member(household_id));
create policy observations_read on public.observations  for select using (public.is_member(household_id));
create policy observations_add  on public.observations  for insert with check (public.is_member(household_id));
create policy observations_mark on public.observations  for update using (public.is_member(household_id)) with check (public.is_member(household_id));
create policy fds_all           on public.fixed_deposits for all using (public.is_member(household_id)) with check (public.is_member(household_id));
create policy tasks_all         on public.tasks         for all using (public.is_member(household_id)) with check (public.is_member(household_id));
create policy audit_read        on public.audit_events  for select using (public.is_member(household_id));

-- ---------------------------------------------------------------------------------------------
-- Grants: nothing for anon; authenticated gets only what RLS then narrows.
-- ---------------------------------------------------------------------------------------------
revoke all on all tables in schema public from anon, authenticated;
grant select, update on public.households to authenticated;
grant select on public.household_members to authenticated;
grant select, insert, update, delete on public.owners, public.institutions, public.assets,
      public.fixed_deposits, public.tasks to authenticated;
grant select, insert, update on public.observations to authenticated;
grant select on public.audit_events to authenticated;

revoke all on function public.create_household(text), public.add_household_member(uuid, text, text),
      public.is_member(uuid), public.is_admin(uuid) from public;
grant execute on function public.create_household(text), public.add_household_member(uuid, text, text),
      public.is_member(uuid), public.is_admin(uuid) to authenticated;
grant execute on function public.ping() to anon, authenticated;
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261025000001', 'core');
end
$fwos_step$;

-- 20261026000002_goals_receivables_policies_import.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261026000002') then return; end if;
  raise notice 'applying 20261026000002_goals_receivables_policies_import.sql';
  execute $fwos_sql$
-- Goals and allocations, mutual-fund opening positions, receivables, insurance policies, import batches,
-- and the transactional workbook-import function (runs with the caller's rights, so Row Level Security applies).

-- ---------------------------------------------------------------------------------------------
-- Goals (planning overlays; they never create or move money)
-- ---------------------------------------------------------------------------------------------
create table public.goals (
  id             uuid primary key default gen_random_uuid(),
  household_id   uuid not null references public.households on delete cascade,
  name           text not null check (length(trim(name)) > 0),
  kind           text not null default 'other' check (kind in ('education','marriage','retirement','emergency','property','other')),
  person_id      uuid,
  target_amount  numeric(18,2) check (target_amount is null or target_amount > 0),
  target_date    date,
  inflation_rate numeric(9,6) check (inflation_rate is null or (inflation_rate >= 0 and inflation_rate < 1)),
  priority       int not null default 100,
  notes          text,
  created_at     timestamptz not null default now(),
  unique (id, household_id),
  unique (household_id, name),
  foreign key (person_id, household_id) references public.owners (id, household_id)
);

create table public.goal_allocations (
  goal_id      uuid not null,
  asset_id     uuid not null,
  household_id uuid not null,
  method       text not null check (method in ('percent','amount')),
  value        numeric(18,4) not null check (value >= 0),
  created_at   timestamptz not null default now(),
  primary key (goal_id, asset_id),
  check (method <> 'percent' or value <= 100),
  foreign key (goal_id, household_id)  references public.goals  (id, household_id) on delete cascade,
  foreign key (asset_id, household_id) references public.assets (id, household_id) on delete cascade
);

-- Percent allocations of one asset can never exceed 100% in total.
create function public.goal_allocations_percent_cap() returns trigger
language plpgsql as $$
declare total numeric;
begin
  select coalesce(sum(value), 0) into total from public.goal_allocations
   where asset_id = new.asset_id and method = 'percent' and goal_id <> new.goal_id;
  if new.method = 'percent' and total + new.value > 100.0001 then
    raise exception 'percent allocations for this asset would total % (> 100)', total + new.value;
  end if;
  return new;
end $$;
create trigger goal_allocations_percent_cap before insert or update on public.goal_allocations
  for each row execute function public.goal_allocations_percent_cap();

-- ---------------------------------------------------------------------------------------------
-- Mutual-fund opening positions (until a CAS ledger replaces them) and SIP plans
-- ---------------------------------------------------------------------------------------------
create table public.mf_positions (
  asset_id      uuid primary key,
  household_id  uuid not null,
  fund_name     text not null,
  plan_type     text not null default 'regular_or_unknown' check (plan_type in ('direct','regular','regular_or_unknown')),
  invested      numeric(18,2) not null default 0 check (invested >= 0),
  started_on    date,
  sip_monthly   numeric(18,2) check (sip_monthly is null or sip_monthly > 0),
  sip_stopped   boolean not null default false,
  nav_hint      text,
  provenance    text not null default 'workbook',
  amfi_code     text,
  folio_last4   text check (folio_last4 is null or folio_last4 ~ '^[A-Za-z0-9]{1,4}$'),
  created_at    timestamptz not null default now(),
  foreign key (asset_id, household_id) references public.assets (id, household_id) on delete cascade
);

-- ---------------------------------------------------------------------------------------------
-- Receivables: outstanding is always lent minus repayments
-- ---------------------------------------------------------------------------------------------
create table public.receivables (
  asset_id      uuid primary key,
  household_id  uuid not null,
  counterparty  text not null check (length(trim(counterparty)) > 0),
  lent          numeric(18,2) not null check (lent > 0),
  lent_on       date,
  expected_on   date,
  interest_note text,
  created_at    timestamptz not null default now(),
  unique (asset_id, household_id),
  foreign key (asset_id, household_id) references public.assets (id, household_id) on delete cascade
);

create table public.receivable_payments (
  id            uuid primary key default gen_random_uuid(),
  household_id  uuid not null,
  asset_id      uuid not null,
  amount        numeric(18,2) not null check (amount > 0),
  paid_on       date not null,
  note          text,
  created_at    timestamptz not null default now(),
  foreign key (asset_id, household_id) references public.receivables (asset_id, household_id) on delete cascade
);
create index receivable_payments_asset_idx on public.receivable_payments (asset_id);

-- ---------------------------------------------------------------------------------------------
-- Insurance policies (coverage is information, never net worth)
-- ---------------------------------------------------------------------------------------------
create table public.policies (
  id             uuid primary key default gen_random_uuid(),
  household_id   uuid not null references public.households on delete cascade,
  kind           text not null check (kind in ('term','health_sg','health_in','ulip','nps','other')),
  insurer        text not null,
  coverage_text  text,
  policy_ref_last4 text check (policy_ref_last4 is null or policy_ref_last4 ~ '^[A-Za-z0-9]{1,4}$'),
  paid_by        text,
  renewal_on     date,
  expires_on     date,
  nominee_note   text,
  documents_note text,
  notes          text,
  created_at     timestamptz not null default now(),
  unique (id, household_id)
);

create table public.policy_insured (
  policy_id    uuid not null,
  owner_id     uuid not null,
  household_id uuid not null,
  primary key (policy_id, owner_id),
  foreign key (policy_id, household_id) references public.policies (id, household_id) on delete cascade,
  foreign key (owner_id, household_id)  references public.owners   (id, household_id)
);

-- ---------------------------------------------------------------------------------------------
-- Import batches: one row per imported file (idempotency + provenance)
-- ---------------------------------------------------------------------------------------------
create table public.import_batches (
  id            uuid primary key default gen_random_uuid(),
  household_id  uuid not null references public.households on delete cascade,
  source        text not null,
  source_hash   text not null check (length(source_hash) >= 32),
  as_of         date not null,
  summary       jsonb not null default '{}'::jsonb,
  created_by    uuid default auth.uid(),
  created_at    timestamptz not null default now(),
  unique (household_id, source_hash)
);

-- ---------------------------------------------------------------------------------------------
-- Audit, RLS, grants for the new tables
-- ---------------------------------------------------------------------------------------------
create trigger audit_goals            after insert or update or delete on public.goals               for each row execute function public.audit_row();
create trigger audit_goal_allocations after insert or update or delete on public.goal_allocations    for each row execute function public.audit_row();
create trigger audit_mf_positions     after insert or update or delete on public.mf_positions        for each row execute function public.audit_row();
create trigger audit_receivables      after insert or update or delete on public.receivables         for each row execute function public.audit_row();
create trigger audit_receivable_pay   after insert or update or delete on public.receivable_payments for each row execute function public.audit_row();
create trigger audit_policies         after insert or update or delete on public.policies            for each row execute function public.audit_row();
create trigger audit_import_batches   after insert or update or delete on public.import_batches      for each row execute function public.audit_row();

alter table public.goals               enable row level security;
alter table public.goal_allocations    enable row level security;
alter table public.mf_positions        enable row level security;
alter table public.receivables         enable row level security;
alter table public.receivable_payments enable row level security;
alter table public.policies            enable row level security;
alter table public.policy_insured      enable row level security;
alter table public.import_batches      enable row level security;

create policy goals_all        on public.goals               for all using (public.is_member(household_id)) with check (public.is_member(household_id));
create policy goal_alloc_all   on public.goal_allocations    for all using (public.is_member(household_id)) with check (public.is_member(household_id));
create policy mf_positions_all on public.mf_positions        for all using (public.is_member(household_id)) with check (public.is_member(household_id));
create policy receivables_all  on public.receivables         for all using (public.is_member(household_id)) with check (public.is_member(household_id));
create policy recv_pay_all     on public.receivable_payments for all using (public.is_member(household_id)) with check (public.is_member(household_id));
create policy policies_all     on public.policies            for all using (public.is_member(household_id)) with check (public.is_member(household_id));
create policy policy_ins_all   on public.policy_insured      for all using (public.is_member(household_id)) with check (public.is_member(household_id));
create policy import_batches_r on public.import_batches      for select using (public.is_member(household_id));
create policy import_batches_i on public.import_batches      for insert with check (public.is_member(household_id));

revoke all on public.goals, public.goal_allocations, public.mf_positions, public.receivables,
  public.receivable_payments, public.policies, public.policy_insured, public.import_batches from anon, authenticated;
grant select, insert, update, delete on public.goals, public.goal_allocations, public.mf_positions, public.receivables,
  public.receivable_payments, public.policies, public.policy_insured to authenticated;
grant select, insert on public.import_batches to authenticated;

-- ---------------------------------------------------------------------------------------------
-- import_workbook_batch(household, source_hash, plan): all-or-nothing import of a planner result.
-- SECURITY INVOKER (default): every insert is checked by Row Level Security as the caller.
-- ---------------------------------------------------------------------------------------------
create function public.import_workbook_batch(p_household uuid, p_source_hash text, p_plan jsonb)
returns jsonb language plpgsql as $$
declare
  o jsonb; i jsonb; a jsonb; x jsonb; g record;
  owner_ids jsonb := '{}'::jsonb;
  inst_ids  jsonb := '{}'::jsonb;
  asset_ids jsonb := '{}'::jsonb;
  goal_ids  jsonb := '{}'::jsonb;
  new_id uuid; gid uuid; pid uuid; k text; n_assets int := 0; n_obs int := 0;
  as_of date := (p_plan->>'asOf')::date;
  goal_name text; goal_kind text;
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household'; end if;
  if exists (select 1 from public.import_batches where household_id = p_household and source_hash = p_source_hash) then
    raise exception 'this file was already imported';
  end if;
  -- Refuse to import while any needs_input exception is unresolved AND not acknowledged.
  if exists (
    select 1 from jsonb_array_elements(p_plan->'exceptions') e
    where e->>'severity' = 'needs_input' and coalesce(p_plan->'acknowledged' ? (e->>'cell'), false) = false
  ) then
    raise exception 'unresolved needs_input exceptions: acknowledge each cell in plan.acknowledged first';
  end if;
  if exists (select 1 from jsonb_array_elements(p_plan->'reconciliation') r where (r->>'ok')::boolean is not true) then
    raise exception 'reconciliation failed: the plan does not match the workbook totals';
  end if;

  -- owners
  for o in select * from jsonb_array_elements(p_plan->'owners') loop
    insert into public.owners (household_id, display_name, is_minor)
      values (p_household, o->>'displayName', coalesce((o->>'isMinor')::boolean, false))
      on conflict (household_id, display_name) do update set display_name = excluded.display_name
      returning id into new_id;
    owner_ids := owner_ids || jsonb_build_object(o->>'key', new_id);
  end loop;

  -- institutions
  for i in select * from jsonb_array_elements(p_plan->'institutions') loop
    insert into public.institutions (household_id, name, kind)
      values (p_household, i->>'name', coalesce(i->>'kind', 'bank'))
      on conflict (household_id, name) do update set name = excluded.name
      returning id into new_id;
    inst_ids := inst_ids || jsonb_build_object(i->>'key', new_id);
  end loop;

  -- assets
  for a in select * from jsonb_array_elements(p_plan->'assets') loop
    insert into public.assets (household_id, type, owner_id, beneficial_owner_id, holder_name, institution_id,
                               nickname, identifier_last4, account_kind, currency, status, notes)
    values (p_household, a->>'type',
            (owner_ids->>(a->>'ownerKey'))::uuid,
            nullif(owner_ids->>(a->>'beneficialOwnerKey'), '')::uuid,
            a->>'holderName',
            nullif(inst_ids->>(a->>'institutionKey'), '')::uuid,
            a->>'nickname', a->>'identifierLast4', a->>'accountKind',
            coalesce(a->>'currency', 'INR'), coalesce(a->>'status', 'active'), a->>'notes')
    returning id into new_id;
    asset_ids := asset_ids || jsonb_build_object(a->>'key', new_id);
    n_assets := n_assets + 1;
  end loop;

  -- observations
  for x in select * from jsonb_array_elements(p_plan->'observations') loop
    insert into public.observations (household_id, asset_id, kind, amount, currency, fx_rate, as_of, source, source_ref, confidence)
    values (p_household, (asset_ids->>(x->>'assetKey'))::uuid, x->>'kind', (x->>'amount')::numeric,
            coalesce(x->>'currency', 'INR'), (x->>'fxRate')::numeric, (x->>'asOf')::date, 'workbook', x->>'sourceRef',
            coalesce(x->>'confidence', 'manual_unverified'));
    n_obs := n_obs + 1;
  end loop;

  -- fixed deposits
  for x in select * from jsonb_array_elements(p_plan->'fixedDeposits') loop
    insert into public.fixed_deposits (asset_id, household_id, principal, rate, booked_on, maturity_on, compounding, bank_maturity_amount)
    values ((asset_ids->>(x->>'assetKey'))::uuid, p_household, (x->>'principal')::numeric, (x->>'rate')::numeric,
            (x->>'bookedOn')::date, (x->>'maturityOn')::date, coalesce(x->>'compounding', 'quarterly'), (x->>'bankMaturityAmount')::numeric);
  end loop;

  -- funds + goals + 100% allocation to the workbook's goal tag
  for x in select * from jsonb_array_elements(p_plan->'funds') loop
    insert into public.mf_positions (asset_id, household_id, fund_name, plan_type, invested, started_on, sip_monthly, sip_stopped, nav_hint)
    values ((asset_ids->>(x->>'assetKey'))::uuid, p_household, x->>'fundName', coalesce(x->>'planType', 'regular_or_unknown'),
            coalesce((x->>'invested')::numeric, 0), (x->>'startedOn')::date, (x->>'sipMonthly')::numeric,
            coalesce((x->>'sipStopped')::boolean, false), x->>'navHint');
    goal_name := trim(regexp_replace(x->>'goalTag', '^SIP\s+', ''));
    if goal_name <> '' then
      if not (goal_ids ? goal_name) then
        goal_kind := case when goal_name ~* 'educ' then 'education' when goal_name ~* 'marri' then 'marriage'
                          when goal_name ~* 'retire' then 'retirement' else 'other' end;
        insert into public.goals (household_id, name, kind) values (p_household, goal_name, goal_kind)
          on conflict (household_id, name) do update set name = excluded.name returning id into gid;
        goal_ids := goal_ids || jsonb_build_object(goal_name, gid);
      end if;
      insert into public.goal_allocations (goal_id, asset_id, household_id, method, value)
      values ((goal_ids->>goal_name)::uuid, (asset_ids->>(x->>'assetKey'))::uuid, p_household, 'percent', 100);
    end if;
  end loop;

  -- receivables
  for x in select * from jsonb_array_elements(p_plan->'receivables') loop
    insert into public.receivables (asset_id, household_id, counterparty, lent, lent_on, expected_on)
    values ((asset_ids->>(x->>'assetKey'))::uuid, p_household, x->>'counterparty', (x->>'lent')::numeric,
            (x->>'lentOn')::date, (x->>'expectedOn')::date);
    for a in select * from jsonb_array_elements(coalesce(x->'repayments', '[]'::jsonb)) loop
      insert into public.receivable_payments (household_id, asset_id, amount, paid_on)
      values (p_household, (asset_ids->>(x->>'assetKey'))::uuid, (a->>'amount')::numeric, (a->>'on')::date);
    end loop;
  end loop;

  -- policies
  for x in select * from jsonb_array_elements(p_plan->'policies') loop
    insert into public.policies (household_id, kind, insurer, coverage_text, paid_by, notes)
    values (p_household, x->>'kind', x->>'insurer', x->>'coverage', x->>'paidBy', x->>'note') returning id into pid;
    for k in select jsonb_array_elements_text(x->'insuredKeys') loop
      insert into public.policy_insured (policy_id, owner_id, household_id)
      values (pid, (owner_ids->>k)::uuid, p_household) on conflict do nothing;
    end loop;
  end loop;

  -- tasks
  for x in select * from jsonb_array_elements(p_plan->'tasks') loop
    insert into public.tasks (household_id, institution_id, title, status, done_at)
    values (p_household, nullif(inst_ids->>(x->>'institutionKey'), '')::uuid, x->>'title', coalesce(x->>'status', 'open'),
            case when x->>'status' = 'done' then now() end);
  end loop;

  insert into public.import_batches (household_id, source, source_hash, as_of, summary)
  values (p_household, 'workbook', p_source_hash, as_of,
          jsonb_build_object('assets', n_assets, 'observations', n_obs, 'goals', (select count(*) from jsonb_object_keys(goal_ids))));

  return jsonb_build_object('assets', n_assets, 'observations', n_obs);
end $$;

revoke all on function public.import_workbook_batch(uuid, text, jsonb) from public;
grant execute on function public.import_workbook_batch(uuid, text, jsonb) to authenticated;
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261026000002', 'goals_receivables_policies_import');
end
$fwos_step$;

-- 20261026000003_monthly_update.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261026000003') then return; end if;
  raise notice 'applying 20261026000003_monthly_update.sql';
  execute $fwos_sql$
-- Monthly update: per-account interest assumptions and an all-or-nothing batch save of new balances/values.

alter table public.assets
  add column interest_rate numeric(9,6) check (interest_rate is null or (interest_rate >= 0 and interest_rate < 1)),
  add column tds_rate      numeric(9,6) check (tds_rate is null or (tds_rate >= 0 and tds_rate < 1));

comment on column public.assets.interest_rate is 'Annual interest on savings-type balances (decimal). NULL = use the app default assumption.';
comment on column public.assets.tds_rate is 'Tax deducted at source on that interest (decimal). NULL = use the app default assumption.';

-- p_rows: [{ "assetId": uuid, "amount": number?, "asOf": "YYYY-MM-DD"?, "fxRate": number?, "note": text?,
--            "interestRate": number?|null, "tdsRate": number?|null, "status": text? }]
-- Observations are appended (history is preserved); asset settings are updated in place and audited.
create function public.save_monthly_update(p_household uuid, p_rows jsonb)
returns jsonb language plpgsql as $$
declare
  r jsonb; a public.assets%rowtype;
  n_obs int := 0; n_set int := 0; v_amount numeric; v_asof date; v_fx numeric; v_kind text;
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household'; end if;
  if jsonb_typeof(p_rows) <> 'array' then raise exception 'rows must be an array'; end if;
  if jsonb_array_length(p_rows) > 500 then raise exception 'too many rows in one save'; end if;

  for r in select * from jsonb_array_elements(p_rows) loop
    select * into a from public.assets where id = (r->>'assetId')::uuid and household_id = p_household;
    if not found then raise exception 'unknown asset %', r->>'assetId'; end if;

    if r ? 'amount' and r->>'amount' is not null then
      v_amount := (r->>'amount')::numeric;
      if v_amount < 0 then raise exception 'negative value for %', a.nickname; end if;
      v_asof := coalesce((r->>'asOf')::date, current_date);
      if v_asof > current_date then raise exception 'date in the future for %', a.nickname; end if;
      v_fx := (r->>'fxRate')::numeric;
      if a.currency <> 'INR' and (v_fx is null or v_fx <= 0) then raise exception 'exchange rate required for % (%)', a.nickname, a.currency; end if;
      v_kind := case when a.type = 'bank_account' then 'balance' else 'valuation' end;
      insert into public.observations (household_id, asset_id, kind, amount, currency, fx_rate, as_of, source, confidence, note)
      values (p_household, a.id, v_kind, v_amount, a.currency, case when a.currency <> 'INR' then v_fx end, v_asof,
              'manual', 'manual_confirmed', nullif(r->>'note', ''));
      n_obs := n_obs + 1;
    end if;

    if r ? 'interestRate' or r ? 'tdsRate' or r ? 'status' then
      update public.assets set
        interest_rate = case when r ? 'interestRate' then (r->>'interestRate')::numeric else interest_rate end,
        tds_rate      = case when r ? 'tdsRate' then (r->>'tdsRate')::numeric else tds_rate end,
        status        = case when r ? 'status' then r->>'status' else status end
      where id = a.id;
      n_set := n_set + 1;
    end if;
  end loop;
  return jsonb_build_object('observations', n_obs, 'settings', n_set);
end $$;

revoke all on function public.save_monthly_update(uuid, jsonb) from public;
grant execute on function public.save_monthly_update(uuid, jsonb) to authenticated;
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261026000003', 'monthly_update');
end
$fwos_step$;

-- 20261026000004_snapshots.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261026000004') then return; end if;
  raise notice 'applying 20261026000004_snapshots.sql';
  execute $fwos_sql$
-- Daily net-worth snapshots: what the household looked like on a date, how it was valued and how complete it was.
create table public.snapshots (
  id            uuid primary key default gen_random_uuid(),
  household_id  uuid not null references public.households on delete cascade,
  taken_on      date not null,
  total         numeric(18,2) not null,
  investable    numeric(18,2) not null,
  by_owner      jsonb not null default '{}'::jsonb,
  by_liquidity  jsonb not null default '{}'::jsonb,
  by_type       jsonb not null default '{}'::jsonb,
  components    jsonb not null default '{}'::jsonb,   -- anchorTotal, interest, market, fx
  basis         jsonb not null default '{}'::jsonb,   -- value by calculated / estimated / carried_forward
  counted       int not null default 0,
  excluded      int not null default 0,
  latest_recorded_as_of date,
  status        text not null check (status in ('complete','has_exclusions')),
  source        text not null default 'daily' check (source in ('daily','import','monthly_update','manual')),
  created_by    uuid default auth.uid(),
  created_at    timestamptz not null default now(),
  unique (household_id, taken_on)
);
create index snapshots_household_idx on public.snapshots (household_id, taken_on desc);

alter table public.snapshots enable row level security;
create policy snapshots_read  on public.snapshots for select using (public.is_member(household_id));
create policy snapshots_write on public.snapshots for insert with check (public.is_member(household_id));
create policy snapshots_upd   on public.snapshots for update using (public.is_member(household_id)) with check (public.is_member(household_id));
revoke all on public.snapshots from anon, authenticated;
grant select, insert, update on public.snapshots to authenticated;

-- One snapshot per day; a later save on the same day replaces the earlier one (the day's latest knowledge wins).
create function public.save_snapshot(p_household uuid, p jsonb, p_source text default 'daily')
returns void language plpgsql as $$
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household'; end if;
  if (p->>'takenOn')::date > current_date then raise exception 'snapshot date is in the future'; end if;
  insert into public.snapshots (household_id, taken_on, total, investable, by_owner, by_liquidity, by_type, components, basis,
                                counted, excluded, latest_recorded_as_of, status, source)
  values (p_household, (p->>'takenOn')::date, (p->>'total')::numeric, (p->>'investable')::numeric,
          coalesce(p->'byOwner', '{}'), coalesce(p->'byLiquidity', '{}'), coalesce(p->'byType', '{}'),
          coalesce(p->'components', '{}'), coalesce(p->'basis', '{}'),
          coalesce((p->>'counted')::int, 0), coalesce((p->>'excluded')::int, 0),
          (p->>'latestRecordedAsOf')::date, p->>'status', p_source)
  on conflict (household_id, taken_on) do update set
    total = excluded.total, investable = excluded.investable, by_owner = excluded.by_owner, by_liquidity = excluded.by_liquidity,
    by_type = excluded.by_type, components = excluded.components, basis = excluded.basis, counted = excluded.counted,
    excluded = excluded.excluded, latest_recorded_as_of = excluded.latest_recorded_as_of, status = excluded.status,
    source = excluded.source, created_by = auth.uid(), created_at = now();
end $$;
revoke all on function public.save_snapshot(uuid, jsonb, text) from public;
grant execute on function public.save_snapshot(uuid, jsonb, text) to authenticated;
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261026000004', 'snapshots');
end
$fwos_step$;

-- 20261026000005_plan_settings.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261026000005') then return; end if;
  raise notice 'applying 20261026000005_plan_settings.sql';
  execute $fwos_sql$
-- Retirement/forecast assumptions saved by the household. These are inputs, never facts about holdings.
create table public.plan_settings (
  household_id uuid primary key references public.households on delete cascade,
  settings     jsonb not null default '{}'::jsonb,
  updated_by   uuid default auth.uid(),
  updated_at   timestamptz not null default now(),
  check (jsonb_typeof(settings) = 'object' and pg_column_size(settings) < 20000)
);
alter table public.plan_settings enable row level security;
create policy plan_settings_all on public.plan_settings for all using (public.is_member(household_id)) with check (public.is_member(household_id));
revoke all on public.plan_settings from anon, authenticated;
grant select, insert, update on public.plan_settings to authenticated;
create trigger audit_plan_settings after insert or update or delete on public.plan_settings for each row execute function public.audit_row();
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261026000005', 'plan_settings');
end
$fwos_step$;

-- 20261026000006_market_data.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261026000006') then return; end if;
  raise notice 'applying 20261026000006_market_data.sql';
  execute $fwos_sql$
-- Public market data (AMFI scheme list, daily NAVs, FX rates). Same for everyone; written only by the scheduled job
-- (service role), readable by signed-in users. NAV history is kept only for schemes the household actually holds.
create table public.amfi_schemes (
  code         text primary key check (code ~ '^[0-9]+$'),
  name         text not null,
  plan         text,
  option       text,
  amc          text,
  category     text,
  isin_growth  text,
  isin_reinvest text,
  updated_on   date not null default current_date
);
create index amfi_schemes_name_idx on public.amfi_schemes using gin (to_tsvector('simple', name));

create table public.mf_navs (
  amfi_code text not null references public.amfi_schemes (code) on delete cascade,
  nav_date  date not null,
  nav       numeric(18,4) not null check (nav > 0),
  source    text not null default 'amfi',
  primary key (amfi_code, nav_date)
);

create table public.fx_rates (
  currency     char(3) not null check (currency ~ '^[A-Z]{3}$'),
  rate_date    date not null,
  inr_per_unit numeric(18,6) not null check (inr_per_unit > 0),
  source       text not null,
  primary key (currency, rate_date)
);

alter table public.amfi_schemes enable row level security;
alter table public.mf_navs      enable row level security;
alter table public.fx_rates     enable row level security;
create policy amfi_schemes_read on public.amfi_schemes for select to authenticated using (true);
create policy mf_navs_read      on public.mf_navs      for select to authenticated using (true);
create policy fx_rates_read     on public.fx_rates     for select to authenticated using (true);
revoke all on public.amfi_schemes, public.mf_navs, public.fx_rates from anon, authenticated;
grant select on public.amfi_schemes, public.mf_navs, public.fx_rates to authenticated;

-- You confirm which AMFI scheme a fund in your list is. Only codes that exist in the AMFI list are accepted.
create function public.confirm_scheme_match(p_household uuid, p_asset uuid, p_code text)
returns void language plpgsql as $$
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household'; end if;
  if p_code is not null and not exists (select 1 from public.amfi_schemes where code = p_code) then
    raise exception 'unknown AMFI scheme code';
  end if;
  update public.mf_positions set amfi_code = p_code where asset_id = p_asset and household_id = p_household;
  if not found then raise exception 'unknown fund'; end if;
end $$;
revoke all on function public.confirm_scheme_match(uuid, uuid, text) from public;
grant execute on function public.confirm_scheme_match(uuid, uuid, text) to authenticated;
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261026000006', 'market_data');
end
$fwos_step$;

-- 20261026000007_digest.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261026000007') then return; end if;
  raise notice 'applying 20261026000007_digest.sql';
  execute $fwos_sql$
-- Daily summary email: who receives it (opt-in) and a delivery log. A row is only ever marked
-- "accepted_by_provider" when the mail server accepted the message; the app never claims "delivered".
create table public.digest_settings (
  household_id     uuid primary key references public.households on delete cascade,
  enabled          boolean not null default false,
  extra_recipients text[] not null default '{}',
  include_retirement boolean not null default true,
  updated_at       timestamptz not null default now(),
  check (cardinality(extra_recipients) <= 5),
  check (array_to_string(extra_recipients, ',') ~ '^([^@,\s]+@[^@,\s]+\.[^@,\s]+(,|$))*$')
);

create table public.digest_log (
  id            uuid primary key default gen_random_uuid(),
  household_id  uuid not null references public.households on delete cascade,
  digest_date   date not null,
  channel       text not null default 'email' check (channel in ('email')),
  status        text not null check (status in ('sending','accepted_by_provider','failed')),
  recipients    int not null default 0,
  provider_id   text,
  error         text,
  attempts      int not null default 1,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (household_id, digest_date, channel)
);

alter table public.digest_settings enable row level security;
alter table public.digest_log      enable row level security;
create policy digest_settings_all on public.digest_settings for all using (public.is_member(household_id)) with check (public.is_member(household_id));
create policy digest_log_read     on public.digest_log      for select using (public.is_member(household_id));
revoke all on public.digest_settings, public.digest_log from anon, authenticated;
grant select, insert, update on public.digest_settings to authenticated;
grant select on public.digest_log to authenticated;
create trigger audit_digest_settings after insert or update or delete on public.digest_settings for each row execute function public.audit_row();
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261026000007', 'digest');
end
$fwos_step$;

-- 20261026000008_inbox.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261026000008') then return; end if;
  raise notice 'applying 20261026000008_inbox.sql';
  execute $fwos_sql$
-- Bank-email inbox: a log of every message the reader looked at, and write-only storage for the AI key.
--
-- inbox_messages: one row per email. `outcome` says what happened:
--   applied       a rule-based reading from the bank's own address matched exactly one account and was recorded
--   needs_review  a reading exists but is not safe to apply alone (AI-read, unverified sender, no or several accounts)
--   ignored       not a balance or statement email
--   error         the reader failed on this message (reason says why)
create table public.inbox_messages (
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households on delete cascade,
  message_id   text not null check (length(message_id) between 1 and 500),
  received_on  date,
  from_domain  text,
  subject      text check (subject is null or length(subject) <= 300),
  outcome      text not null check (outcome in ('applied','needs_review','ignored','error')),
  reason       text check (reason is null or length(reason) <= 500),
  reading      jsonb,
  asset_id     uuid,
  resolved_at  timestamptz,
  created_at   timestamptz not null default now(),
  unique (household_id, message_id),
  foreign key (asset_id, household_id) references public.assets (id, household_id)
);
create index inbox_messages_review_idx on public.inbox_messages (household_id, created_at desc) where outcome = 'needs_review' and resolved_at is null;

-- Integration settings. The AI key can be written by a member but never read back through the app:
-- only the reader job (service role) can select it. `ai_key_set` tells the page whether a key exists.
create table public.integration_settings (
  household_id uuid primary key references public.households on delete cascade,
  ai_provider  text check (ai_provider in ('groq','gemini')),
  ai_api_key   text check (ai_api_key is null or length(ai_api_key) between 8 and 300),
  ai_key_set   boolean generated always as (ai_api_key is not null) stored,
  inbox_label  text not null default 'FWOS/Inbox' check (length(inbox_label) between 1 and 100),
  updated_at   timestamptz not null default now()
);

alter table public.inbox_messages       enable row level security;
alter table public.integration_settings enable row level security;
create policy inbox_read   on public.inbox_messages for select using (public.is_member(household_id));
create policy inbox_review on public.inbox_messages for update using (public.is_member(household_id)) with check (public.is_member(household_id));
create policy integration_all on public.integration_settings for all using (public.is_member(household_id)) with check (public.is_member(household_id));

revoke all on public.inbox_messages, public.integration_settings from anon, authenticated;
grant select on public.inbox_messages to authenticated;
grant update (resolved_at) on public.inbox_messages to authenticated;
grant select (household_id, ai_provider, ai_key_set, inbox_label, updated_at) on public.integration_settings to authenticated;
-- No direct insert or update: writes go through save_integrations, which checks membership and never returns the key.
create function public.save_integrations(p_household uuid, p_provider text, p_key text, p_label text, p_clear boolean default false)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  insert into public.integration_settings (household_id, ai_provider, ai_api_key, inbox_label)
    values (p_household,
            case when p_clear then null else p_provider end,
            case when p_clear then null else nullif(p_key, '') end,
            coalesce(nullif(p_label, ''), 'FWOS/Inbox'))
  on conflict (household_id) do update set
    ai_provider = case when p_clear then null else coalesce(p_provider, public.integration_settings.ai_provider) end,
    ai_api_key  = case when p_clear then null else coalesce(nullif(p_key, ''), public.integration_settings.ai_api_key) end,
    inbox_label = coalesce(nullif(p_label, ''), public.integration_settings.inbox_label),
    updated_at  = now();
end $$;
revoke all on function public.save_integrations(uuid, text, text, text, boolean) from public, anon;
grant execute on function public.save_integrations(uuid, text, text, text, boolean) to authenticated;

create trigger audit_inbox after insert or update or delete on public.inbox_messages for each row execute function public.audit_row();
-- Deliberately no audit trigger on integration_settings: the audit log would copy the key.
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261026000008', 'inbox');
end
$fwos_step$;

-- 20261026000009_layout.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261026000009') then return; end if;
  raise notice 'applying 20261026000009_layout.sql';
  execute $fwos_sql$
-- Keep the layout of the Excel sheet: the order accounts are kept in, the original labels, joint flags, links between a
-- fixed deposit and its savings account (by last four digits), and the last four digits of each FD number.
alter table public.assets
  add column label       text check (label is null or length(label) <= 200),
  add column sort_order  numeric(12,4),
  add column is_joint    boolean not null default false,
  add column linked_last4 text check (linked_last4 is null or linked_last4 ~ '^[A-Za-z0-9-]{1,4}$');
alter table public.fixed_deposits
  add column fd_ref_last4 text check (fd_ref_last4 is null or fd_ref_last4 ~ '^[A-Za-z0-9-]{1,4}$');
create index assets_sort_idx on public.assets (household_id, sort_order);

-- Applies the layout from a freshly read workbook to the records that already exist. Values (balances, deposits' money terms)
-- are never changed. Matching: deposits by owner + bank + amount + dates; everything else by the sheet cell its first value
-- came from. Anything that cannot be matched is reported, not guessed.
create function public.sync_workbook_layout(p_household uuid, p_plan jsonb)
returns jsonb language plpgsql as $$
declare
  a jsonb; v_fd jsonb; v_ob jsonb; found uuid; matched int := 0; unmatched jsonb := '[]'::jsonb;
  owner_name text; inst_name text; o_id uuid; i_id uuid; src text;
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household'; end if;
  for a in select * from jsonb_array_elements(p_plan->'assets') loop
    found := null;
    select o->>'displayName' into owner_name from jsonb_array_elements(p_plan->'owners') o where o->>'key' = a->>'ownerKey';
    select i->>'name' into inst_name from jsonb_array_elements(p_plan->'institutions') i where i->>'key' = a->>'institutionKey';
    select id into o_id from public.owners where household_id = p_household and display_name = owner_name;
    select id into i_id from public.institutions where household_id = p_household and name = inst_name;

    if a->>'type' = 'fixed_deposit' then
      select f into v_fd from jsonb_array_elements(p_plan->'fixedDeposits') f where f->>'assetKey' = a->>'key';
      select x.id into found from public.assets x join public.fixed_deposits d on d.asset_id = x.id
        where x.household_id = p_household and x.owner_id = o_id and x.institution_id is not distinct from i_id
          and d.principal = (v_fd->>'principal')::numeric and d.booked_on = (v_fd->>'bookedOn')::date and d.maturity_on = (v_fd->>'maturityOn')::date
          and x.sort_order is null
        order by x.created_at limit 1;
    else
      select x into v_ob from jsonb_array_elements(p_plan->'observations') x where x->>'assetKey' = a->>'key' limit 1;
      src := v_ob->>'sourceRef';
      if src is not null then
        select x.id into found from public.assets x join public.observations v on v.asset_id = x.id
          where x.household_id = p_household and v.source = 'workbook' and v.source_ref = src and x.sort_order is null
          order by v.created_at limit 1;
      end if;
    end if;

    if found is null then
      unmatched := unmatched || jsonb_build_array(coalesce(a->>'label', a->>'nickname'));
      continue;
    end if;
    update public.assets set
      label = a->>'label',
      sort_order = nullif(a->>'row', '')::numeric,
      is_joint = coalesce((a->>'isJoint')::boolean, false),
      account_kind = case when a->>'accountKind' in ('NRE','NRO') then a->>'accountKind' else account_kind end,
      identifier_last4 = coalesce(nullif(a->>'identifierLast4', ''), identifier_last4),
      linked_last4 = case when a->>'type' = 'fixed_deposit' then nullif(a->>'identifierLast4', '') else null end,
      notes = a->>'notes'
    where id = found;
    if a->>'type' = 'fixed_deposit' then
      update public.fixed_deposits set fd_ref_last4 = nullif(v_fd->>'refLast4', '') where asset_id = found;
    end if;
    matched := matched + 1;
  end loop;
  return jsonb_build_object('matched', matched, 'unmatched', unmatched);
end $$;
revoke all on function public.sync_workbook_layout(uuid, jsonb) from public, anon;
grant execute on function public.sync_workbook_layout(uuid, jsonb) to authenticated;
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261026000009', 'layout');
end
$fwos_step$;

-- 20261026000010_edit_and_add.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261026000010') then return; end if;
  raise notice 'applying 20261026000010_edit_and_add.sql';
  execute $fwos_sql$
-- One source of truth: edit notes and deposit terms from the monthly sheet, and add a new deposit or account in place.

create or replace function public.save_monthly_update(p_household uuid, p_rows jsonb)
returns jsonb language plpgsql as $$
declare
  r jsonb; a public.assets%rowtype;
  n_obs int := 0; n_set int := 0; v_amount numeric; v_asof date; v_fx numeric; v_kind text;
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household'; end if;
  if jsonb_typeof(p_rows) <> 'array' then raise exception 'rows must be an array'; end if;
  if jsonb_array_length(p_rows) > 500 then raise exception 'too many rows in one save'; end if;

  for r in select * from jsonb_array_elements(p_rows) loop
    select * into a from public.assets where id = (r->>'assetId')::uuid and household_id = p_household;
    if not found then raise exception 'unknown asset %', r->>'assetId'; end if;

    if r ? 'amount' and r->>'amount' is not null then
      v_amount := (r->>'amount')::numeric;
      if v_amount < 0 then raise exception 'negative value for %', a.nickname; end if;
      v_asof := coalesce((r->>'asOf')::date, current_date);
      if v_asof > current_date then raise exception 'date in the future for %', a.nickname; end if;
      v_fx := (r->>'fxRate')::numeric;
      if a.currency <> 'INR' and (v_fx is null or v_fx <= 0) then raise exception 'exchange rate required for % (%)', a.nickname, a.currency; end if;
      v_kind := case when a.type = 'bank_account' then 'balance' else 'valuation' end;
      insert into public.observations (household_id, asset_id, kind, amount, currency, fx_rate, as_of, source, confidence, note)
      values (p_household, a.id, v_kind, v_amount, a.currency, case when a.currency <> 'INR' then v_fx end, v_asof,
              'manual', 'manual_confirmed', nullif(r->>'note', ''));
      n_obs := n_obs + 1;
    end if;

    if r ? 'interestRate' or r ? 'tdsRate' or r ? 'status' or r ? 'notes' then
      update public.assets set
        interest_rate = case when r ? 'interestRate' then (r->>'interestRate')::numeric else interest_rate end,
        tds_rate      = case when r ? 'tdsRate' then (r->>'tdsRate')::numeric else tds_rate end,
        status        = case when r ? 'status' then r->>'status' else status end,
        notes         = case when r ? 'notes' then nullif(left(r->>'notes', 500), '') else notes end
      where id = a.id;
      n_set := n_set + 1;
    end if;

    if a.type = 'fixed_deposit' and (r ? 'fdRate' or r ? 'fdMaturityOn' or r ? 'fdMaturityAmount' or r ? 'fdRefLast4') then
      update public.fixed_deposits set
        rate = case when r ? 'fdRate' then (r->>'fdRate')::numeric else rate end,
        maturity_on = case when r ? 'fdMaturityOn' then (r->>'fdMaturityOn')::date else maturity_on end,
        bank_maturity_amount = case when r ? 'fdMaturityAmount' then (r->>'fdMaturityAmount')::numeric else bank_maturity_amount end,
        fd_ref_last4 = case when r ? 'fdRefLast4' then nullif(r->>'fdRefLast4', '') else fd_ref_last4 end
      where asset_id = a.id;
      n_set := n_set + 1;
    end if;
  end loop;
  return jsonb_build_object('observations', n_obs, 'settings', n_set);
end $$;

-- Adds a savings account or a fixed deposit for a person at a bank. It is placed after the last row of that person's section
-- at that bank, so it appears where it belongs in your order.
create function public.add_bank_item(p_household uuid, p jsonb)
returns uuid language plpgsql as $$
declare
  v_type text := p->>'type';
  v_owner uuid := (p->>'ownerId')::uuid;
  v_inst uuid := (p->>'institutionId')::uuid;
  v_kind text := p->>'accountKind';
  v_joint boolean := coalesce((p->>'isJoint')::boolean, false);
  v_last4 text := nullif(p->>'last4', '');
  v_order numeric; v_id uuid; v_label text; v_nick text; v_n int;
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household'; end if;
  if v_type not in ('bank_account', 'fixed_deposit') then raise exception 'type must be bank_account or fixed_deposit'; end if;
  if v_kind is not null and v_kind not in ('NRE', 'NRO', 'SB', 'resident', 'other') then raise exception 'unknown account kind'; end if;
  if not exists (select 1 from public.owners where id = v_owner and household_id = p_household) then raise exception 'unknown owner'; end if;
  if not exists (select 1 from public.institutions where id = v_inst and household_id = p_household) then raise exception 'unknown bank'; end if;

  select coalesce(max(sort_order), 0) + 0.001 into v_order from public.assets
    where household_id = p_household and institution_id = v_inst and owner_id = v_owner and sort_order is not null;
  select count(*) + 1 into v_n from public.assets where household_id = p_household and institution_id = v_inst and owner_id = v_owner and type = v_type;
  v_label := (case when v_type = 'fixed_deposit' then 'FD' else 'Cash' end)
             || coalesce('-' || v_kind, '') || case when v_joint then ' JO' else '' end || coalesce('-' || v_last4, '');
  v_nick := v_label || ' #' || v_n || ' ' || to_char(now(), 'YYYYMMDDHH24MISS');

  insert into public.assets (household_id, type, owner_id, institution_id, nickname, label, sort_order, is_joint, account_kind,
                             identifier_last4, linked_last4, currency, status, notes)
  values (p_household, v_type, v_owner, v_inst, v_nick, v_label, v_order, v_joint, v_kind,
          case when v_type = 'bank_account' then v_last4 end, case when v_type = 'fixed_deposit' then v_last4 end,
          coalesce(p->>'currency', 'INR'), 'active', nullif(left(p->>'notes', 500), ''))
  returning id into v_id;

  if v_type = 'fixed_deposit' then
    insert into public.fixed_deposits (asset_id, household_id, principal, rate, booked_on, maturity_on, compounding, bank_maturity_amount, fd_ref_last4)
    values (v_id, p_household, (p->>'principal')::numeric, (p->>'rate')::numeric, (p->>'bookedOn')::date, (p->>'maturityOn')::date,
            coalesce(p->>'compounding', 'quarterly'), nullif(p->>'maturityAmount', '')::numeric, nullif(p->>'refLast4', ''));
  end if;
  return v_id;
end $$;
revoke all on function public.add_bank_item(uuid, jsonb) from public, anon;
grant execute on function public.add_bank_item(uuid, jsonb) to authenticated;
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261026000010', 'edit_and_add');
end
$fwos_step$;

-- 20261026000011_settings.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261026000011') then return; end if;
  raise notice 'applying 20261026000011_settings.sql';
  execute $fwos_sql$
-- Everything personal or tunable lives here, not in code: people (date of birth, PAN, residency, guardian), income and spending,
-- numeric limits and reminder windows, and the tax rules for each financial year.

-- ---------------------------------------------------------------------------------------------------------------------
-- People
-- ---------------------------------------------------------------------------------------------------------------------
-- date of birth, last four of the PAN and tax residency already exist on owners
alter table public.owners
  add column guardian_id   uuid,
  add column plan_role     text check (plan_role is null or plan_role in ('primary', 'spouse')),
  add column notes         text check (notes is null or length(notes) <= 500),
  add constraint owners_guardian_fk foreign key (guardian_id, household_id) references public.owners (id, household_id);
create unique index owners_one_primary on public.owners (household_id) where plan_role = 'primary';
create unique index owners_one_spouse  on public.owners (household_id) where plan_role = 'spouse';

-- The full PAN is write-only, like the AI key: members can save or replace it, nobody can read it back through the app.
-- Only the fund-statement importer (service role) reads it, to open password-protected statements.
create table public.owner_pan (
  owner_id     uuid primary key,
  household_id uuid not null,
  pan          text not null check (pan ~ '^[A-Z]{5}[0-9]{4}[A-Z]$'),
  updated_at   timestamptz not null default now(),
  foreign key (owner_id, household_id) references public.owners (id, household_id) on delete cascade
);
alter table public.owner_pan enable row level security;
revoke all on public.owner_pan from anon, authenticated;
-- deliberately no policies and no grants: reads and writes go through save_owner_profile and the service role

create function public.save_owner_profile(p_household uuid, p_owner uuid, p jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare v_pan text := upper(nullif(trim(p->>'pan'), ''));
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  if not exists (select 1 from public.owners where id = p_owner and household_id = p_household) then raise exception 'unknown person'; end if;
  if v_pan is not null and v_pan !~ '^[A-Z]{5}[0-9]{4}[A-Z]$' then raise exception 'PAN must look like ABCDE1234F'; end if;
  update public.owners set
    dob = case when p ? 'dob' then nullif(p->>'dob', '')::date else dob end,
    tax_residency = case when p ? 'taxResidency' then coalesce(nullif(trim(p->>'taxResidency'), ''), tax_residency) else tax_residency end,
    guardian_id = case when p ? 'guardianId' then nullif(p->>'guardianId', '')::uuid else guardian_id end,
    plan_role = case when p ? 'planRole' then nullif(p->>'planRole', '') else plan_role end,
    is_minor = case when p ? 'isMinor' then (p->>'isMinor')::boolean else is_minor end,
    notes = case when p ? 'notes' then nullif(left(p->>'notes', 500), '') else notes end,
    pan_last4 = case when v_pan is not null then right(v_pan, 4) when (p ? 'clearPan') and (p->>'clearPan')::boolean then null else pan_last4 end
  where id = p_owner;
  if v_pan is not null then
    insert into public.owner_pan (owner_id, household_id, pan) values (p_owner, p_household, v_pan)
      on conflict (owner_id) do update set pan = excluded.pan, updated_at = now();
  elsif (p ? 'clearPan') and (p->>'clearPan')::boolean then
    delete from public.owner_pan where owner_id = p_owner;
  end if;
end $$;
revoke all on function public.save_owner_profile(uuid, uuid, jsonb) from public, anon;
grant execute on function public.save_owner_profile(uuid, uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- Income and spending (monthly or yearly, in any currency)
-- ---------------------------------------------------------------------------------------------------------------------
create table public.cashflow_items (
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households on delete cascade,
  owner_id     uuid,
  kind         text not null check (kind in ('income', 'expense')),
  label        text not null check (length(trim(label)) between 1 and 80),
  amount       numeric(18,2) not null check (amount >= 0),
  currency     char(3) not null default 'INR' check (currency ~ '^[A-Z]{3}$'),
  frequency    text not null default 'monthly' check (frequency in ('monthly', 'yearly')),
  starts_on    date,
  ends_on      date,
  notes        text check (notes is null or length(notes) <= 300),
  created_at   timestamptz not null default now(),
  check (ends_on is null or starts_on is null or ends_on >= starts_on),
  foreign key (owner_id, household_id) references public.owners (id, household_id)
);
create index cashflow_household_idx on public.cashflow_items (household_id, kind);

-- ---------------------------------------------------------------------------------------------------------------------
-- Numeric limits and reminder windows (one JSON document per household, validated by the application)
-- ---------------------------------------------------------------------------------------------------------------------
create table public.household_config (
  household_id uuid primary key references public.households on delete cascade,
  config       jsonb not null default '{}'::jsonb check (jsonb_typeof(config) = 'object' and pg_column_size(config) < 20000),
  updated_at   timestamptz not null default now()
);

-- Tax rules per financial year; they override the built-in defaults, so a change in law is a settings edit.
create table public.tax_rules (
  household_id  uuid not null references public.households on delete cascade,
  fy            text not null check (fy ~ '^\d{4}-\d{2}$'),
  holding_months_long int not null check (holding_months_long between 1 and 60),
  stcg_rate     numeric(7,5) not null check (stcg_rate >= 0 and stcg_rate < 1),
  ltcg_rate     numeric(7,5) not null check (ltcg_rate >= 0 and ltcg_rate < 1),
  ltcg_exemption numeric(18,2) not null check (ltcg_exemption >= 0),
  cess          numeric(7,5) not null default 0.04 check (cess >= 0 and cess < 1),
  verified      boolean not null default false,
  source_note   text check (source_note is null or length(source_note) <= 300),
  updated_at    timestamptz not null default now(),
  primary key (household_id, fy)
);

alter table public.cashflow_items   enable row level security;
alter table public.household_config enable row level security;
alter table public.tax_rules        enable row level security;
create policy cashflow_all on public.cashflow_items   for all using (public.is_member(household_id)) with check (public.is_member(household_id));
create policy config_all   on public.household_config for all using (public.is_member(household_id)) with check (public.is_member(household_id));
create policy taxrules_all on public.tax_rules        for all using (public.is_member(household_id)) with check (public.is_member(household_id));
revoke all on public.cashflow_items, public.household_config, public.tax_rules from anon, authenticated;
grant select, insert, update, delete on public.cashflow_items, public.household_config, public.tax_rules to authenticated;
create trigger audit_cashflow after insert or update or delete on public.cashflow_items   for each row execute function public.audit_row();
create trigger audit_config   after insert or update or delete on public.household_config for each row execute function public.audit_row();
create trigger audit_taxrules after insert or update or delete on public.tax_rules        for each row execute function public.audit_row();
-- no audit trigger on owner_pan: the log would copy the number
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261026000011', 'settings');
end
$fwos_step$;

-- 20261026000012_freshness_setting.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261026000012') then return; end if;
  raise notice 'applying 20261026000012_freshness_setting.sql';
  execute $fwos_sql$
-- A balance's "out of date" window now comes from Settings unless an account has its own value.
alter table public.assets alter column expected_freshness_days drop not null;
alter table public.assets alter column expected_freshness_days drop default;
update public.assets set expected_freshness_days = null where expected_freshness_days = 35;
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261026000012', 'freshness_setting');
end
$fwos_step$;

-- 20261026000013_rates_and_handbook.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261026000013') then return; end if;
  raise notice 'applying 20261026000013_rates_and_handbook.sql';
  execute $fwos_sql$
-- Interest-rate comparison and the family handbook.

-- any role that belongs to the household, including the read-only emergency viewer
create function public.has_access(h uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.household_members m where m.household_id = h and m.user_id = auth.uid())
$$;
revoke all on function public.has_access(uuid) from public, anon;
grant execute on function public.has_access(uuid) to authenticated;

-- Rates currently on offer. `source_kind` says how a row got here: typed by you, or read from a bank page by the AI.
create table public.rate_offers (
  id            uuid primary key default gen_random_uuid(),
  household_id  uuid not null references public.households on delete cascade,
  bank          text not null check (length(trim(bank)) between 1 and 80),
  product       text not null check (product in ('savings', 'fd')),
  account_kind  text not null default 'any' check (account_kind in ('NRE', 'NRO', 'resident', 'any')),
  tenure_from_months int not null default 0 check (tenure_from_months between 0 and 240),
  tenure_to_months   int not null default 0 check (tenure_to_months between 0 and 240),
  rate          numeric(7,5) not null check (rate > 0 and rate < 0.3),
  conditions    text check (conditions is null or length(conditions) <= 200),
  source_url    text check (source_url is null or length(source_url) <= 500),
  source_kind   text not null default 'manual' check (source_kind in ('manual', 'ai')),
  checked_on    date not null default current_date,
  created_at    timestamptz not null default now(),
  check (tenure_to_months >= tenure_from_months),
  unique (household_id, bank, product, account_kind, tenure_from_months, tenure_to_months)
);

-- Pages the refresh job reads (a bank's published rate page). Added in Settings, never built into the code.
create table public.rate_sources (
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households on delete cascade,
  bank         text not null check (length(trim(bank)) between 1 and 80),
  url          text not null check (url ~ '^https://' and length(url) <= 500),
  enabled      boolean not null default true,
  last_run_on  date,
  last_result  text check (last_result is null or length(last_result) <= 300),
  unique (household_id, url)
);

-- Information the family needs that is not a balance: who to call, where documents are, a message.
create table public.emergency_profile (
  household_id uuid primary key references public.households on delete cascade,
  content      jsonb not null default '{}'::jsonb check (jsonb_typeof(content) = 'object' and pg_column_size(content) < 40000),
  updated_at   timestamptz not null default now()
);

-- The handbook itself: generated from the records and stored, so the read-only emergency viewer can open it without
-- having access to any financial table.
create table public.emergency_documents (
  household_id uuid primary key references public.households on delete cascade,
  content      jsonb not null,
  generated_at timestamptz not null default now(),
  check (pg_column_size(content) < 400000)
);

alter table public.rate_offers         enable row level security;
alter table public.rate_sources        enable row level security;
alter table public.emergency_profile   enable row level security;
alter table public.emergency_documents enable row level security;
create policy rates_all    on public.rate_offers       for all using (public.is_member(household_id)) with check (public.is_member(household_id));
create policy sources_all  on public.rate_sources      for all using (public.is_member(household_id)) with check (public.is_member(household_id));
create policy eprofile_all on public.emergency_profile for all using (public.is_member(household_id)) with check (public.is_member(household_id));
create policy edoc_read    on public.emergency_documents for select using (public.has_access(household_id));
revoke all on public.rate_offers, public.rate_sources, public.emergency_profile, public.emergency_documents from anon, authenticated;
grant select, insert, update, delete on public.rate_offers, public.rate_sources, public.emergency_profile to authenticated;
grant select on public.emergency_documents to authenticated;

-- Members refresh the handbook (the nightly job does it too, as the service role).
create function public.save_emergency_document(p_household uuid, p_content jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  insert into public.emergency_documents (household_id, content, generated_at) values (p_household, p_content, now())
    on conflict (household_id) do update set content = excluded.content, generated_at = now();
end $$;
revoke all on function public.save_emergency_document(uuid, jsonb) from public, anon;
grant execute on function public.save_emergency_document(uuid, jsonb) to authenticated;

create trigger audit_rates   after insert or update or delete on public.rate_offers  for each row execute function public.audit_row();
create trigger audit_sources after insert or update or delete on public.rate_sources for each row execute function public.audit_row();
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261026000013', 'rates_and_handbook');
end
$fwos_step$;

-- 20261026000014_tds_refunds.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261026000014') then return; end if;
  raise notice 'applying 20261026000014_tds_refunds.sql';
  execute $fwos_sql$
-- Tax withheld at source that comes back when the return is filed (for example on a tax-gain harvest by a non-resident).
-- One row per person, financial year and kind. Rows are created automatically from the harvest plan ("planned") and the
-- person moves them along as the sale happens, the return is filed and the refund arrives.
create table public.tds_refunds (
  id             uuid primary key default gen_random_uuid(),
  household_id   uuid not null references public.households on delete cascade,
  owner_id       uuid not null,
  fy             text not null check (fy ~ '^\d{4}-\d{2}$'),
  kind           text not null default 'harvest' check (kind in ('harvest', 'other')),
  description    text check (description is null or length(description) <= 300),
  expected_gain  numeric(18,2) not null default 0 check (expected_gain >= 0),
  expected_tds   numeric(18,2) not null default 0 check (expected_tds >= 0),
  expected_refund numeric(18,2) not null default 0 check (expected_refund >= 0),
  actual_gain    numeric(18,2) check (actual_gain is null or actual_gain >= 0),
  actual_tds     numeric(18,2) check (actual_tds is null or actual_tds >= 0),
  refund_received numeric(18,2) check (refund_received is null or refund_received >= 0),
  status         text not null default 'planned' check (status in ('planned', 'withheld', 'claimed', 'received')),
  notes          text check (notes is null or length(notes) <= 300),
  updated_at     timestamptz not null default now(),
  created_at     timestamptz not null default now(),
  foreign key (owner_id, household_id) references public.owners (id, household_id),
  unique (household_id, owner_id, fy, kind)
);

alter table public.tds_refunds enable row level security;
create policy tds_refunds_all on public.tds_refunds for all using (public.is_member(household_id)) with check (public.is_member(household_id));
revoke all on public.tds_refunds from anon, authenticated;
grant select, insert, update, delete on public.tds_refunds to authenticated;
create trigger audit_tds_refunds after insert or update or delete on public.tds_refunds for each row execute function public.audit_row();
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261026000014', 'tds_refunds');
end
$fwos_step$;

-- 20261026000015_interest_refunds.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261026000015') then return; end if;
  raise notice 'applying 20261026000015_interest_refunds.sql';
  execute $fwos_sql$
-- Refunds of tax withheld on NRO deposit interest, tracked next to the harvest refunds.
alter table public.tds_refunds drop constraint tds_refunds_kind_check;
alter table public.tds_refunds add constraint tds_refunds_kind_check check (kind in ('harvest', 'interest', 'other'));
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261026000015', 'interest_refunds');
end
$fwos_step$;

-- 20261027000016_cas.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261027000016') then return; end if;
  raise notice 'applying 20261027000016_cas.sql';
  execute $fwos_sql$
-- Fund statements (CAS): every transaction, so lots and gains can be worked out exactly, and a log of what was imported.
create table public.mf_transactions (
  id            uuid primary key default gen_random_uuid(),
  household_id  uuid not null,
  asset_id      uuid not null,
  txn_on        date not null,
  kind          text not null check (kind in ('purchase', 'sip', 'switch_in', 'dividend_reinvest', 'bonus', 'redeem', 'switch_out', 'other')),
  amount        numeric(18,2) not null,
  units         numeric(18,4) not null,
  nav           numeric(18,4),
  balance_units numeric(18,4),
  description   text check (description is null or length(description) <= 200),
  source        text not null default 'cas',
  source_ref    text not null check (length(source_ref) between 1 and 200),
  created_at    timestamptz not null default now(),
  unique (asset_id, source_ref),
  foreign key (asset_id, household_id) references public.assets (id, household_id) on delete cascade
);
create index mf_transactions_asset_idx on public.mf_transactions (household_id, asset_id, txn_on);

create table public.cas_imports (
  id            uuid primary key default gen_random_uuid(),
  household_id  uuid not null references public.households on delete cascade,
  owner_id      uuid,
  source_ref    text not null check (length(source_ref) between 1 and 200),
  received_on   date not null default current_date,
  schemes       int not null default 0,
  transactions  int not null default 0,
  outcome       text not null check (outcome in ('imported', 'partial', 'failed')),
  detail        text check (detail is null or length(detail) <= 2000),
  created_at    timestamptz not null default now(),
  unique (household_id, source_ref),
  foreign key (owner_id, household_id) references public.owners (id, household_id)
);

alter table public.mf_positions add column isin text check (isin is null or isin ~ '^INF[0-9A-Z]{9}$');
alter table public.mf_positions add column cas_as_of date;

alter table public.mf_transactions enable row level security;
alter table public.cas_imports     enable row level security;
create policy mf_transactions_all on public.mf_transactions for all using (public.is_member(household_id)) with check (public.is_member(household_id));
create policy cas_imports_all     on public.cas_imports     for all using (public.is_member(household_id)) with check (public.is_member(household_id));
revoke all on public.mf_transactions, public.cas_imports from anon, authenticated;
grant select, insert, update, delete on public.mf_transactions, public.cas_imports to authenticated;
create trigger audit_cas_imports after insert or update or delete on public.cas_imports for each row execute function public.audit_row();
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261027000016', 'cas');
end
$fwos_step$;

-- 20261027000017_emergency_access.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261027000017') then return; end if;
  raise notice 'applying 20261027000017_emergency_access.sql';
  execute $fwos_sql$
-- When the read-only family login may open the handbook: always, only after nobody from the household has signed in for
-- a while, or only when a member releases it. Members always have it.
create table public.emergency_access (
  household_id     uuid primary key references public.households on delete cascade,
  mode             text not null default 'always' check (mode in ('always', 'inactive', 'manual')),
  inactive_days    int not null default 30 check (inactive_days between 7 and 365),
  released         boolean not null default false,
  last_member_seen timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
alter table public.emergency_access enable row level security;
create policy eaccess_members on public.emergency_access for all using (public.is_member(household_id)) with check (public.is_member(household_id));
revoke all on public.emergency_access from anon, authenticated;
grant select, insert, update on public.emergency_access to authenticated;

-- true when the caller may read the handbook of this household right now
create function public.emergency_open(h uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_member(h) or (
    public.has_access(h) and coalesce((
      select case a.mode
        when 'always' then true
        when 'manual' then a.released
        else a.released or a.last_member_seen < now() - make_interval(days => a.inactive_days)
      end
      from public.emergency_access a where a.household_id = h), true))
$$;
revoke all on function public.emergency_open(uuid) from public, anon;
grant execute on function public.emergency_open(uuid) to authenticated;

-- what a locked viewer is told (no financial data)
create function public.emergency_status(h uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when not public.has_access(h) then null else jsonb_build_object(
    'open', public.emergency_open(h),
    'mode', coalesce(a.mode, 'always'),
    'inactiveDays', coalesce(a.inactive_days, 30),
    'daysUntilOpen', case when coalesce(a.mode, 'always') = 'inactive'
      then greatest(0, ceil(extract(epoch from (a.last_member_seen + make_interval(days => a.inactive_days) - now())) / 86400))::int end)
  end
  from (select 1) x left join public.emergency_access a on a.household_id = h
$$;
revoke all on function public.emergency_status(uuid) from public, anon;
grant execute on function public.emergency_status(uuid) to authenticated;

-- called when a member uses the app; at most once an hour per household
create function public.touch_member_activity(p_household uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member(p_household) then return; end if;
  insert into public.emergency_access (household_id, last_member_seen) values (p_household, now())
    on conflict (household_id) do update set last_member_seen = now()
    where public.emergency_access.last_member_seen < now() - interval '1 hour';
end $$;
revoke all on function public.touch_member_activity(uuid) from public, anon;
grant execute on function public.touch_member_activity(uuid) to authenticated;

drop policy edoc_read on public.emergency_documents;
create policy edoc_read on public.emergency_documents for select using (public.emergency_open(household_id));
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261027000017', 'emergency_access');
end
$fwos_step$;

-- 20261027000018_bank_notes.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261027000018') then return; end if;
  raise notice 'applying 20261027000018_bank_notes.sql';
  execute $fwos_sql$
-- Notes about a whole bank: minimum balance, cards, lounge access, who to call.
alter table public.institutions add column notes text check (notes is null or length(notes) <= 500);
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261027000018', 'bank_notes');
end
$fwos_step$;

-- 20261027000019_tax_statements.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261027000019') then return; end if;
  raise notice 'applying 20261027000019_tax_statements.sql';
  execute $fwos_sql$
-- Form 26AS and Annual Information Statement, as read from the files the person uploaded. Only the figures are kept: never the PAN
-- (the last four digits at most) and never the file itself.
create table public.tax_statements (
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households on delete cascade,
  owner_id     uuid not null,
  fy           text not null check (fy ~ '^\d{4}-\d{2}$'),
  kind         text not null check (kind in ('26as', 'ais')),
  parsed       jsonb not null check (jsonb_typeof(parsed) = 'object' and pg_column_size(parsed) < 600000),
  read_by      text not null default 'rules' check (read_by in ('rules', 'ai')),
  uploaded_on  date not null default current_date,
  updated_at   timestamptz not null default now(),
  foreign key (owner_id, household_id) references public.owners (id, household_id),
  unique (household_id, owner_id, fy, kind)
);
alter table public.tax_statements enable row level security;
create policy tax_statements_all on public.tax_statements for all using (public.is_member(household_id)) with check (public.is_member(household_id));
revoke all on public.tax_statements from anon, authenticated;
grant select, insert, update, delete on public.tax_statements to authenticated;
-- no audit trigger: the log would copy the whole statement
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261027000019', 'tax_statements');
end
$fwos_step$;

-- 20261027000020_reorder_assets.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261027000020') then return; end if;
  raise notice 'applying 20261027000020_reorder_assets.sql';
  execute $fwos_sql$
-- Drag-to-reorder: the order of banks and rows is the sort_order of the assets. The listed assets get 1..n in the given order;
-- every other asset keeps its relative order and is placed after them, so nothing is scrambled and numbers never grow.
create function public.reorder_assets(p_household uuid, p_ids uuid[])
returns int language plpgsql security definer set search_path = public as $$
declare n int := coalesce(cardinality(p_ids), 0);
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  if n = 0 then return 0; end if;
  if n > 500 then raise exception 'too many assets in one save'; end if;
  if (select count(distinct x) from unnest(p_ids) x) <> n then raise exception 'an asset is listed twice'; end if;
  if (select count(*) from public.assets where household_id = p_household and id = any (p_ids)) <> n then
    raise exception 'unknown asset in the list';
  end if;

  update public.assets a set sort_order = o.pos
  from unnest(p_ids) with ordinality as o(id, pos)
  where a.id = o.id and a.household_id = p_household;

  update public.assets a set sort_order = n + r.rk
  from (
    select id, row_number() over (order by sort_order, created_at, id) as rk
    from public.assets
    where household_id = p_household and not (id = any (p_ids)) and sort_order is not null
  ) r
  where a.id = r.id;
  return n;
end $$;
revoke all on function public.reorder_assets(uuid, uuid[]) from public, anon;
grant execute on function public.reorder_assets(uuid, uuid[]) to authenticated;
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261027000020', 'reorder_assets');
end
$fwos_step$;

-- 20261027000021_account_details.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261027000021') then return; end if;
  raise notice 'applying 20261027000021_account_details.sql';
  execute $fwos_sql$
-- Correct the details and tags of accounts and deposits in one place: type (NRE/NRO/…), joint, last four digits, label, notes,
-- owner, bank, status, and a deposit's terms. Balances are never touched here (they change only through the monthly update).

create function public.save_account_details(p_household uuid, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  r jsonb; a public.assets%rowtype; f public.fixed_deposits%rowtype;
  v_kind text; v_last4 text; v_linked text; v_ref text; v_status text; v_owner uuid; v_inst uuid;
  v_label text; v_notes text; v_holder text;
  v_rate numeric; v_booked date; v_maturity date; v_principal numeric; v_matamt numeric;
  n_acc int := 0; n_fd int := 0;
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then raise exception 'rows must be an array'; end if;
  if jsonb_array_length(p_rows) > 500 then raise exception 'too many rows in one save (500 at most)'; end if;

  for r in select * from jsonb_array_elements(p_rows) loop
    begin
      if jsonb_typeof(r) <> 'object' or not (r ? 'id') then raise exception 'every row needs an id'; end if;
      select * into a from public.assets where id = (r->>'id')::uuid and household_id = p_household;
      if not found then raise exception 'unknown account %', r->>'id'; end if;

      v_kind := a.account_kind; v_last4 := a.identifier_last4; v_linked := a.linked_last4; v_status := a.status;
      v_owner := a.owner_id; v_inst := a.institution_id; v_label := a.label; v_notes := a.notes; v_holder := a.holder_name;

      if r ? 'accountKind' then
        v_kind := nullif(r->>'accountKind', '');
        if v_kind is not null and v_kind not in ('NRE', 'NRO', 'FCNR', 'SB', 'resident', 'joint', 'other') then
          raise exception 'unknown account type "%" for %', v_kind, coalesce(a.label, a.nickname);
        end if;
      end if;
      if r ? 'last4' then
        v_last4 := nullif(r->>'last4', '');
        if v_last4 is not null and v_last4 !~ '^[A-Za-z0-9-]{1,4}$' then raise exception 'last four digits must be 1 to 4 letters or digits (%)', coalesce(a.label, a.nickname); end if;
      end if;
      if r ? 'linkedLast4' then
        v_linked := nullif(r->>'linkedLast4', '');
        if v_linked is not null and v_linked !~ '^[A-Za-z0-9-]{1,4}$' then raise exception 'linked account digits must be 1 to 4 letters or digits (%)', coalesce(a.label, a.nickname); end if;
      end if;
      if r ? 'label' then
        v_label := nullif(btrim(r->>'label'), '');
        if length(v_label) > 120 then raise exception 'the label is longer than 120 characters (%)', coalesce(a.label, a.nickname); end if;
      end if;
      if r ? 'notes' then
        v_notes := nullif(btrim(r->>'notes'), '');
        if length(v_notes) > 500 then raise exception 'the note is longer than 500 characters (%)', coalesce(a.label, a.nickname); end if;
      end if;
      if r ? 'holderName' then
        v_holder := nullif(btrim(r->>'holderName'), '');
        if length(v_holder) > 120 then raise exception 'the holder name is longer than 120 characters'; end if;
      end if;
      if r ? 'status' then
        v_status := r->>'status';
        if v_status not in ('active', 'matured', 'matured_unconfirmed', 'renewed', 'closed', 'stopped') then raise exception 'unknown status "%"', v_status; end if;
      end if;
      if r ? 'ownerId' then
        v_owner := (r->>'ownerId')::uuid;
        if not exists (select 1 from public.owners where id = v_owner and household_id = p_household) then raise exception 'unknown person'; end if;
      end if;
      if r ? 'institutionId' then
        v_inst := nullif(r->>'institutionId', '')::uuid;
        if v_inst is not null and not exists (select 1 from public.institutions where id = v_inst and household_id = p_household) then raise exception 'unknown bank'; end if;
      end if;

      update public.assets set
        account_kind = v_kind,
        identifier_last4 = v_last4,
        linked_last4 = v_linked,
        label = v_label,
        notes = v_notes,
        holder_name = v_holder,
        status = v_status,
        owner_id = v_owner,
        institution_id = v_inst,
        is_joint = case when r ? 'isJoint' then coalesce((r->>'isJoint')::boolean, false) else is_joint end
      where id = a.id;
      n_acc := n_acc + 1;

      if r ? 'fdRate' or r ? 'fdBookedOn' or r ? 'fdMaturityOn' or r ? 'fdPrincipal' or r ? 'fdMaturityAmount' or r ? 'fdRefLast4' then
        if a.type <> 'fixed_deposit' then raise exception '% is not a deposit', coalesce(a.label, a.nickname); end if;
        select * into f from public.fixed_deposits where asset_id = a.id;
        v_rate := f.rate; v_booked := f.booked_on; v_maturity := f.maturity_on; v_principal := f.principal;
        v_matamt := f.bank_maturity_amount; v_ref := f.fd_ref_last4;
        if r ? 'fdRate' then
          v_rate := (r->>'fdRate')::numeric;
          if v_rate is null or v_rate < 0 or v_rate > 0.3 then raise exception 'the rate must be between 0 and 30%% (%)', coalesce(a.label, a.nickname); end if;
        end if;
        if r ? 'fdBookedOn' then v_booked := (r->>'fdBookedOn')::date; end if;
        if r ? 'fdMaturityOn' then v_maturity := (r->>'fdMaturityOn')::date; end if;
        if v_maturity <= v_booked then raise exception 'the maturity date must be after the start date (%)', coalesce(a.label, a.nickname); end if;
        if r ? 'fdPrincipal' then
          v_principal := (r->>'fdPrincipal')::numeric;
          if v_principal is null or v_principal <= 0 then raise exception 'the amount invested must be more than zero (%)', coalesce(a.label, a.nickname); end if;
        end if;
        if r ? 'fdMaturityAmount' then
          v_matamt := nullif(r->>'fdMaturityAmount', '')::numeric;
          if v_matamt is not null and v_matamt <= 0 then raise exception 'the amount at maturity must be more than zero (%)', coalesce(a.label, a.nickname); end if;
        end if;
        if r ? 'fdRefLast4' then
          v_ref := nullif(r->>'fdRefLast4', '');
          if v_ref is not null and v_ref !~ '^[A-Za-z0-9-]{1,4}$' then raise exception 'the deposit number digits must be 1 to 4 letters or digits (%)', coalesce(a.label, a.nickname); end if;
        end if;
        update public.fixed_deposits set
          rate = v_rate, booked_on = v_booked, maturity_on = v_maturity, principal = v_principal,
          bank_maturity_amount = v_matamt, fd_ref_last4 = v_ref
        where asset_id = a.id;
        n_fd := n_fd + 1;
      end if;
    exception
      when unique_violation then
        raise exception 'another account with the same name already exists for that person at that bank (%)', coalesce(a.label, a.nickname);
      when invalid_text_representation or numeric_value_out_of_range or datetime_field_overflow or invalid_datetime_format then
        raise exception 'a value for % is not valid', coalesce(a.label, a.nickname, r->>'id');
    end;
  end loop;
  return jsonb_build_object('accounts', n_acc, 'deposits', n_fd);
end $$;
revoke all on function public.save_account_details(uuid, jsonb) from public, anon;
grant execute on function public.save_account_details(uuid, jsonb) to authenticated;

-- The same tag on many accounts at once. An empty or null kind clears the tag.
create function public.set_account_kind(p_household uuid, p_ids uuid[], p_kind text)
returns int language plpgsql security definer set search_path = public as $$
declare v_kind text := nullif(p_kind, ''); n int;
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  if p_ids is null or cardinality(p_ids) = 0 then return 0; end if;
  if cardinality(p_ids) > 500 then raise exception 'too many accounts in one change (500 at most)'; end if;
  if v_kind is not null and v_kind not in ('NRE', 'NRO', 'FCNR', 'SB', 'resident', 'joint', 'other') then raise exception 'unknown account type "%"', v_kind; end if;
  if exists (select 1 from unnest(p_ids) x where not exists (select 1 from public.assets where id = x and household_id = p_household)) then
    raise exception 'one of the accounts does not belong to this household';
  end if;
  update public.assets set account_kind = v_kind where household_id = p_household and id = any (p_ids);
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.set_account_kind(uuid, uuid[], text) from public, anon;
grant execute on function public.set_account_kind(uuid, uuid[], text) to authenticated;
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261027000021', 'account_details');
end
$fwos_step$;

-- 20261027000022_fund_tracking.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261027000022') then return; end if;
  raise notice 'applying 20261027000022_fund_tracking.sql';
  execute $fwos_sql$
-- Mutual funds, tracked properly: units held, a dated history of units / price / value / amount invested for every fund, and two
-- batch-safe ways to keep them current by hand (the monthly fund update, and one transaction at a time).
alter table public.mf_positions
  add column units       numeric(18,4) check (units is null or units >= 0),
  add column units_as_of date;

create table public.mf_snapshots (
  asset_id     uuid not null,
  household_id uuid not null,
  as_of        date not null,
  units        numeric(18,4) check (units is null or units >= 0),
  nav          numeric(18,4) check (nav is null or nav > 0),
  value        numeric(18,2) not null check (value >= 0),
  invested     numeric(18,2) check (invested is null or invested >= 0),
  source       text not null check (source in ('manual', 'daily', 'cas')),
  created_at   timestamptz not null default now(),
  primary key (asset_id, as_of),
  foreign key (asset_id, household_id) references public.assets (id, household_id) on delete cascade
);
create index mf_snapshots_household_idx on public.mf_snapshots (household_id, as_of);
alter table public.mf_snapshots enable row level security;
create policy mf_snapshots_all on public.mf_snapshots for all using (public.is_member(household_id)) with check (public.is_member(household_id));
revoke all on public.mf_snapshots from anon, authenticated;
grant select, insert, update, delete on public.mf_snapshots to authenticated;

-- p_rows: [{ assetId, units, invested, asOf?, nav?, value, sipMonthly?|null, sipStopped? }]
-- Sets the units and the amount invested on the date, records the value as a new valuation (history is kept) and the day's snapshot.
create function public.save_fund_update(p_household uuid, p_rows jsonb)
returns jsonb language plpgsql as $$
declare
  r jsonb; a public.assets%rowtype; n int := 0;
  v_units numeric; v_inv numeric; v_val numeric; v_nav numeric; v_asof date;
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  if jsonb_typeof(p_rows) <> 'array' then raise exception 'rows must be an array'; end if;
  if jsonb_array_length(p_rows) > 500 then raise exception 'too many rows in one save'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    select * into a from public.assets where id = (r->>'assetId')::uuid and household_id = p_household and type = 'mutual_fund';
    if not found then raise exception 'unknown fund %', r->>'assetId'; end if;
    v_units := nullif(r->>'units', '')::numeric;
    v_inv   := nullif(r->>'invested', '')::numeric;
    v_val   := (r->>'value')::numeric;
    v_nav   := nullif(r->>'nav', '')::numeric;
    v_asof  := coalesce(nullif(r->>'asOf', '')::date, current_date);
    if v_val is null or v_val < 0 then raise exception 'a value is needed for %', a.nickname; end if;
    if v_units is not null and v_units < 0 then raise exception 'negative units for %', a.nickname; end if;
    if v_inv is not null and v_inv < 0 then raise exception 'negative amount invested for %', a.nickname; end if;
    if v_nav is not null and v_nav <= 0 then raise exception 'price must be above zero for %', a.nickname; end if;
    if v_asof > current_date then raise exception 'date in the future for %', a.nickname; end if;
    update public.mf_positions set
      units = case when v_units is not null then v_units else units end,
      units_as_of = case when v_units is not null then v_asof else units_as_of end,
      invested = coalesce(v_inv, invested),
      sip_monthly = case when r ? 'sipMonthly' then nullif(r->>'sipMonthly', '')::numeric else sip_monthly end,
      sip_stopped = case when r ? 'sipStopped' then coalesce((r->>'sipStopped')::boolean, false) else sip_stopped end
    where asset_id = a.id;
    insert into public.observations (household_id, asset_id, kind, amount, currency, as_of, source, confidence, note)
      values (p_household, a.id, 'valuation', v_val, 'INR', v_asof, 'manual', 'manual_confirmed',
              case when v_units is not null and v_nav is not null then 'Monthly update: ' || v_units || ' units at ' || v_nav end);
    insert into public.mf_snapshots (asset_id, household_id, as_of, units, nav, value, invested, source)
      values (a.id, p_household, v_asof, v_units, v_nav, v_val, v_inv, 'manual')
      on conflict (asset_id, as_of) do update set units = excluded.units, nav = excluded.nav, value = excluded.value,
        invested = excluded.invested, source = 'manual', created_at = now();
    n := n + 1;
  end loop;
  return jsonb_build_object('funds', n);
end $$;
revoke all on function public.save_fund_update(uuid, jsonb) from public, anon;
grant execute on function public.save_fund_update(uuid, jsonb) to authenticated;

-- p: { date, kind, amount, units?, nav? }  units = amount / nav when only the price is given.
-- Buys add to the units and the amount invested; sales take out the same share of both.
create function public.add_fund_transaction(p_household uuid, p_asset uuid, p jsonb)
returns jsonb language plpgsql as $$
declare
  a public.assets%rowtype; pos public.mf_positions%rowtype;
  v_kind text := p->>'kind'; v_date date := (p->>'date')::date; v_amount numeric := abs((p->>'amount')::numeric);
  v_nav numeric := nullif(p->>'nav', '')::numeric; v_units numeric := abs(nullif(p->>'units', '')::numeric);
  v_sell boolean; v_before numeric; v_new_units numeric; v_new_inv numeric;
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  select * into a from public.assets where id = p_asset and household_id = p_household and type = 'mutual_fund';
  if not found then raise exception 'unknown fund'; end if;
  select * into pos from public.mf_positions where asset_id = p_asset;
  if v_kind not in ('purchase', 'sip', 'redeem', 'switch_in', 'switch_out', 'dividend_reinvest', 'bonus') then raise exception 'unknown kind'; end if;
  if v_date is null or v_date > current_date then raise exception 'the date must be today or earlier'; end if;
  if v_amount is null or v_amount <= 0 then raise exception 'an amount is needed'; end if;
  if v_nav is not null and v_nav <= 0 then raise exception 'price must be above zero'; end if;
  if v_units is null and v_nav is not null then v_units := round(v_amount / v_nav, 4); end if;
  if v_units is null or v_units <= 0 then raise exception 'units or a price are needed'; end if;
  v_sell := v_kind in ('redeem', 'switch_out');
  v_before := pos.units;
  if v_sell and v_before is not null and v_units > v_before + 0.0001 then raise exception 'selling more units than are held'; end if;
  insert into public.mf_transactions (household_id, asset_id, txn_on, kind, amount, units, nav, description, source, source_ref)
    values (p_household, p_asset, v_date, v_kind, case when v_sell then -v_amount else v_amount end, case when v_sell then -v_units else v_units end,
            v_nav, 'Entered by hand', 'manual', 'manual:' || gen_random_uuid());
  v_new_units := case when v_before is null then null else greatest(0, v_before + case when v_sell then -v_units else v_units end) end;
  v_new_inv := case
    when v_sell then case when coalesce(v_before, 0) > 0 then greatest(0, pos.invested - pos.invested * least(1, v_units / v_before)) else pos.invested end
    when v_kind in ('purchase', 'sip', 'switch_in') then pos.invested + v_amount
    else pos.invested end;
  update public.mf_positions set units = v_new_units, units_as_of = case when v_new_units is not null then v_date else units_as_of end,
    invested = round(v_new_inv, 2) where asset_id = p_asset;
  return jsonb_build_object('units', v_new_units, 'invested', round(v_new_inv, 2), 'unitsKnown', v_before is not null);
end $$;
revoke all on function public.add_fund_transaction(uuid, uuid, jsonb) from public, anon;
grant execute on function public.add_fund_transaction(uuid, uuid, jsonb) to authenticated;
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261027000022', 'fund_tracking');
end
$fwos_step$;

-- 20261027000023_joint_holder.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261027000023') then return; end if;
  raise notice 'applying 20261027000023_joint_holder.sql';
  execute $fwos_sql$
-- Deposit insurance is counted per bank and per ownership name as written: Rustam, Rachna, Rustam & Rachna and
-- Rachna & Rustam are four different names. An account's owner is the first name; the joint holder is the second.
alter table public.assets add column joint_holder_id uuid;
alter table public.assets add constraint assets_joint_holder_fk foreign key (joint_holder_id, household_id) references public.owners (id, household_id);
alter table public.assets add constraint assets_joint_holder_differs check (joint_holder_id is null or joint_holder_id <> owner_id);

create or replace function public.save_account_details(p_household uuid, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  r jsonb; a public.assets%rowtype; f public.fixed_deposits%rowtype;
  v_kind text; v_last4 text; v_linked text; v_ref text; v_status text; v_owner uuid; v_inst uuid;
  v_label text; v_notes text; v_holder text; v_joint boolean; v_jh uuid;
  v_rate numeric; v_booked date; v_maturity date; v_principal numeric; v_matamt numeric;
  n_acc int := 0; n_fd int := 0;
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then raise exception 'rows must be an array'; end if;
  if jsonb_array_length(p_rows) > 500 then raise exception 'too many rows in one save (500 at most)'; end if;

  for r in select * from jsonb_array_elements(p_rows) loop
    begin
      if jsonb_typeof(r) <> 'object' or not (r ? 'id') then raise exception 'every row needs an id'; end if;
      select * into a from public.assets where id = (r->>'id')::uuid and household_id = p_household;
      if not found then raise exception 'unknown account %', r->>'id'; end if;

      v_kind := a.account_kind; v_last4 := a.identifier_last4; v_linked := a.linked_last4; v_status := a.status;
      v_owner := a.owner_id; v_inst := a.institution_id; v_label := a.label; v_notes := a.notes; v_holder := a.holder_name;

      if r ? 'accountKind' then
        v_kind := nullif(r->>'accountKind', '');
        if v_kind is not null and v_kind not in ('NRE', 'NRO', 'FCNR', 'SB', 'resident', 'joint', 'other') then
          raise exception 'unknown account type "%" for %', v_kind, coalesce(a.label, a.nickname);
        end if;
      end if;
      if r ? 'last4' then
        v_last4 := nullif(r->>'last4', '');
        if v_last4 is not null and v_last4 !~ '^[A-Za-z0-9-]{1,4}$' then raise exception 'last four digits must be 1 to 4 letters or digits (%)', coalesce(a.label, a.nickname); end if;
      end if;
      if r ? 'linkedLast4' then
        v_linked := nullif(r->>'linkedLast4', '');
        if v_linked is not null and v_linked !~ '^[A-Za-z0-9-]{1,4}$' then raise exception 'linked account digits must be 1 to 4 letters or digits (%)', coalesce(a.label, a.nickname); end if;
      end if;
      if r ? 'label' then
        v_label := nullif(btrim(r->>'label'), '');
        if length(v_label) > 120 then raise exception 'the label is longer than 120 characters (%)', coalesce(a.label, a.nickname); end if;
      end if;
      if r ? 'notes' then
        v_notes := nullif(btrim(r->>'notes'), '');
        if length(v_notes) > 500 then raise exception 'the note is longer than 500 characters (%)', coalesce(a.label, a.nickname); end if;
      end if;
      if r ? 'holderName' then
        v_holder := nullif(btrim(r->>'holderName'), '');
        if length(v_holder) > 120 then raise exception 'the holder name is longer than 120 characters'; end if;
      end if;
      if r ? 'status' then
        v_status := r->>'status';
        if v_status not in ('active', 'matured', 'matured_unconfirmed', 'renewed', 'closed', 'stopped') then raise exception 'unknown status "%"', v_status; end if;
      end if;
      if r ? 'ownerId' then
        v_owner := (r->>'ownerId')::uuid;
        if not exists (select 1 from public.owners where id = v_owner and household_id = p_household) then raise exception 'unknown person'; end if;
      end if;
      if r ? 'institutionId' then
        v_inst := nullif(r->>'institutionId', '')::uuid;
        if v_inst is not null and not exists (select 1 from public.institutions where id = v_inst and household_id = p_household) then raise exception 'unknown bank'; end if;
      end if;

      -- the owner on record is the first name on the account; the joint holder is the second
      v_joint := case when r ? 'isJoint' then coalesce((r->>'isJoint')::boolean, false) else a.is_joint end;
      v_jh := a.joint_holder_id;
      if r ? 'jointHolderId' then
        v_jh := nullif(r->>'jointHolderId', '')::uuid;
      end if;
      if not v_joint then
        v_jh := null;
      elsif v_jh is not null then
        if v_jh = v_owner then raise exception 'the joint holder must be a different person from the first holder (%)', coalesce(a.label, a.nickname); end if;
        if not exists (select 1 from public.owners where id = v_jh and household_id = p_household) then raise exception 'unknown joint holder'; end if;
      end if;

      update public.assets set
        account_kind = v_kind,
        identifier_last4 = v_last4,
        linked_last4 = v_linked,
        label = v_label,
        notes = v_notes,
        holder_name = v_holder,
        status = v_status,
        owner_id = v_owner,
        institution_id = v_inst,
        is_joint = v_joint,
        joint_holder_id = v_jh
      where id = a.id;
      n_acc := n_acc + 1;

      if r ? 'fdRate' or r ? 'fdBookedOn' or r ? 'fdMaturityOn' or r ? 'fdPrincipal' or r ? 'fdMaturityAmount' or r ? 'fdRefLast4' then
        if a.type <> 'fixed_deposit' then raise exception '% is not a deposit', coalesce(a.label, a.nickname); end if;
        select * into f from public.fixed_deposits where asset_id = a.id;
        v_rate := f.rate; v_booked := f.booked_on; v_maturity := f.maturity_on; v_principal := f.principal;
        v_matamt := f.bank_maturity_amount; v_ref := f.fd_ref_last4;
        if r ? 'fdRate' then
          v_rate := (r->>'fdRate')::numeric;
          if v_rate is null or v_rate < 0 or v_rate > 0.3 then raise exception 'the rate must be between 0 and 30%% (%)', coalesce(a.label, a.nickname); end if;
        end if;
        if r ? 'fdBookedOn' then v_booked := (r->>'fdBookedOn')::date; end if;
        if r ? 'fdMaturityOn' then v_maturity := (r->>'fdMaturityOn')::date; end if;
        if v_maturity <= v_booked then raise exception 'the maturity date must be after the start date (%)', coalesce(a.label, a.nickname); end if;
        if r ? 'fdPrincipal' then
          v_principal := (r->>'fdPrincipal')::numeric;
          if v_principal is null or v_principal <= 0 then raise exception 'the amount invested must be more than zero (%)', coalesce(a.label, a.nickname); end if;
        end if;
        if r ? 'fdMaturityAmount' then
          v_matamt := nullif(r->>'fdMaturityAmount', '')::numeric;
          if v_matamt is not null and v_matamt <= 0 then raise exception 'the amount at maturity must be more than zero (%)', coalesce(a.label, a.nickname); end if;
        end if;
        if r ? 'fdRefLast4' then
          v_ref := nullif(r->>'fdRefLast4', '');
          if v_ref is not null and v_ref !~ '^[A-Za-z0-9-]{1,4}$' then raise exception 'the deposit number digits must be 1 to 4 letters or digits (%)', coalesce(a.label, a.nickname); end if;
        end if;
        update public.fixed_deposits set
          rate = v_rate, booked_on = v_booked, maturity_on = v_maturity, principal = v_principal,
          bank_maturity_amount = v_matamt, fd_ref_last4 = v_ref
        where asset_id = a.id;
        n_fd := n_fd + 1;
      end if;
    exception
      when unique_violation then
        raise exception 'another account with the same name already exists for that person at that bank (%)', coalesce(a.label, a.nickname);
      when invalid_text_representation or numeric_value_out_of_range or datetime_field_overflow or invalid_datetime_format then
        raise exception 'a value for % is not valid', coalesce(a.label, a.nickname, r->>'id');
    end;
  end loop;
  return jsonb_build_object('accounts', n_acc, 'deposits', n_fd);
end $$;
revoke all on function public.save_account_details(uuid, jsonb) from public, anon;
grant execute on function public.save_account_details(uuid, jsonb) to authenticated;
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261027000023', 'joint_holder');
end
$fwos_step$;

-- 20261027000024_rate_slabs.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261027000024') then return; end if;
  raise notice 'applying 20261027000024_rate_slabs.sql';
  execute $fwos_sql$
-- Savings rates come in balance slabs (2.5% up to 1 lakh, 3.5% from 1 to 5 lakh, ...), and some deposits are quoted in days.
alter table public.rate_offers
  add column balance_from numeric(16,2) check (balance_from is null or balance_from >= 0),
  add column balance_to   numeric(16,2) check (balance_to is null or balance_to > 0),
  add column tenure_days  int check (tenure_days is null or tenure_days between 1 and 7300),
  add constraint rate_offers_slab_order check (balance_to is null or balance_to > coalesce(balance_from, 0));

-- the old uniqueness (one rate per bank, product, kind and tenure) would reject the second slab of the same account
do $$
declare c text;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.rate_offers'::regclass and contype = 'u'
  loop
    execute format('alter table public.rate_offers drop constraint %I', c);
  end loop;
end $$;

create unique index rate_offers_slot on public.rate_offers
  (household_id, bank, product, account_kind, tenure_from_months, tenure_to_months, coalesce(balance_from, 0), coalesce(balance_to, -1));
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261027000024', 'rate_slabs');
end
$fwos_step$;

-- 20261027000025_rate_log.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261027000025') then return; end if;
  raise notice 'applying 20261027000025_rate_log.sql';
  execute $fwos_sql$
-- A log of every change to a rate (what it was, what it became, who or what changed it and why), and what the refresh learns
-- when you correct a rate it read wrongly.
alter table public.rate_offers
  add column ai_rate         numeric(7,5) check (ai_rate is null or (ai_rate > 0 and ai_rate < 0.3)),
  add column correction_reason text check (correction_reason is null or correction_reason in ('senior_citizen', 'wrong_tenure', 'wrong_slab', 'nro_nre', 'outdated', 'other')),
  add column corrected_on    date,
  add column page_rate       numeric(7,5) check (page_rate is null or (page_rate > 0 and page_rate < 0.3)),
  add column page_seen_on    date,
  add column misread_count   int not null default 0 check (misread_count >= 0);

create table public.rate_events (
  id                 bigint generated always as identity primary key,
  household_id       uuid not null references public.households on delete cascade,
  at                 timestamptz not null default now(),
  bank               text not null,
  product            text not null check (product in ('savings', 'fd')),
  account_kind       text not null,
  tenure_from_months int not null default 0,
  tenure_to_months   int not null default 0,
  balance_from       numeric(16,2),
  balance_to         numeric(16,2),
  kind               text not null check (kind in ('added', 'changed', 'corrected', 'confirmed', 'removed')),
  old_rate           numeric(7,5),
  new_rate           numeric(7,5),
  source             text not null check (source in ('manual', 'ai')),
  reason             text,
  by_user            uuid default auth.uid()
);
create index rate_events_bank_idx on public.rate_events (household_id, bank, at desc);
alter table public.rate_events enable row level security;
create policy rate_events_read on public.rate_events for select using (public.is_member(household_id));
create policy rate_events_write on public.rate_events for insert with check (public.is_member(household_id));
revoke all on public.rate_events from anon, authenticated;
grant select, insert on public.rate_events to authenticated;

-- What the refresh should remember about a bank's page: short rules written when a rate was corrected, fed to the reader next time.
create table public.rate_hints (
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households on delete cascade,
  bank         text not null check (length(trim(bank)) between 1 and 80),
  cause        text not null check (length(cause) <= 40),
  hint         text not null check (length(hint) between 1 and 400),
  created_on   date not null default current_date,
  active       boolean not null default true
);
create index rate_hints_bank_idx on public.rate_hints (household_id, bank);
alter table public.rate_hints enable row level security;
create policy rate_hints_all on public.rate_hints for all using (public.is_member(household_id)) with check (public.is_member(household_id));
revoke all on public.rate_hints from anon, authenticated;
grant select, insert, update, delete on public.rate_hints to authenticated;

create function public.rate_offers_log() returns trigger language plpgsql as $$
declare k text; r numeric; o numeric; s text; why text;
begin
  if tg_op = 'INSERT' then
    k := 'added'; o := null; r := new.rate; s := new.source_kind; why := null;
  elsif tg_op = 'DELETE' then
    k := 'removed'; o := old.rate; r := null; s := old.source_kind; why := null;
  else
    if new.rate is distinct from old.rate then
      o := old.rate; r := new.rate; s := new.source_kind;
      if new.source_kind = 'manual' and old.source_kind = 'ai' then k := 'corrected'; why := new.correction_reason;
      else k := 'changed'; why := null; end if;
    elsif new.source_kind = 'ai' and old.source_kind = 'manual' and old.ai_rate is not null then
      k := 'confirmed'; o := old.rate; r := new.rate; s := 'ai'; why := old.correction_reason;
    else
      return new;
    end if;
  end if;
  insert into public.rate_events (household_id, bank, product, account_kind, tenure_from_months, tenure_to_months, balance_from, balance_to, kind, old_rate, new_rate, source, reason)
  select coalesce(new.household_id, old.household_id), coalesce(new.bank, old.bank), coalesce(new.product, old.product), coalesce(new.account_kind, old.account_kind),
         coalesce(new.tenure_from_months, old.tenure_from_months), coalesce(new.tenure_to_months, old.tenure_to_months),
         case when tg_op = 'DELETE' then old.balance_from else new.balance_from end, case when tg_op = 'DELETE' then old.balance_to else new.balance_to end,
         k, o, r, s, why;
  return coalesce(new, old);
end $$;
create trigger rate_offers_log_ins after insert or update or delete on public.rate_offers for each row execute function public.rate_offers_log();
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261027000025', 'rate_log');
end
$fwos_step$;

-- 20261027000026_fund_exit_load.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261027000026') then return; end if;
  raise notice 'applying 20261027000026_fund_exit_load.sql';
  execute $fwos_sql$
-- A fund's own exit load (1% within 365 days is typical, but each scheme sets its own); empty = use the household default in Settings.
alter table public.mf_positions
  add column exit_load_pct  numeric(6,5) check (exit_load_pct is null or (exit_load_pct >= 0 and exit_load_pct <= 0.1)),
  add column exit_load_days int check (exit_load_days is null or (exit_load_days >= 0 and exit_load_days <= 1095));
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261027000026', 'fund_exit_load');
end
$fwos_step$;

-- 20261027000027_telegram.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261027000027') then return; end if;
  raise notice 'applying 20261027000027_telegram.sql';
  execute $fwos_sql$
-- Automatic daily summary on Telegram (free, no phone number or business account needed). The bot token is write-only like the AI key:
-- a member can save it, only the scheduled job can read it. The chat ids (a person, or a family group) can be read back.
alter table public.integration_settings
  add column telegram_bot_token text check (telegram_bot_token is null or length(telegram_bot_token) between 20 and 200),
  add column telegram_chat_ids  text check (telegram_chat_ids is null or telegram_chat_ids ~ '^-?[0-9]+(,-?[0-9]+)*$' and length(telegram_chat_ids) <= 200),
  add column telegram_set       boolean generated always as (telegram_bot_token is not null and telegram_chat_ids is not null) stored;

grant select (telegram_chat_ids, telegram_set) on public.integration_settings to authenticated;

alter table public.digest_log drop constraint digest_log_channel_check;
alter table public.digest_log add constraint digest_log_channel_check check (channel in ('email', 'telegram'));

create function public.save_telegram(p_household uuid, p_token text, p_chat_ids text, p_clear boolean default false)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  insert into public.integration_settings (household_id, telegram_bot_token, telegram_chat_ids)
    values (p_household, case when p_clear then null else nullif(p_token, '') end, case when p_clear then null else nullif(p_chat_ids, '') end)
  on conflict (household_id) do update set
    telegram_bot_token = case when p_clear then null else coalesce(nullif(p_token, ''), public.integration_settings.telegram_bot_token) end,
    telegram_chat_ids  = case when p_clear then null else coalesce(nullif(p_chat_ids, ''), public.integration_settings.telegram_chat_ids) end,
    updated_at = now();
end $$;
revoke all on function public.save_telegram(uuid, text, text, boolean) from public, anon;
grant execute on function public.save_telegram(uuid, text, text, boolean) to authenticated;
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261027000027', 'telegram');
end
$fwos_step$;

-- 20261027000028_rate_source_note.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261027000028') then return; end if;
  raise notice 'applying 20261027000028_rate_source_note.sql';
  execute $fwos_sql$
-- Where a rate came from, in words: "Pasted notes", "Typed in the form", "Edited by you", or the bank page it was read from.
alter table public.rate_offers add column source_note text check (source_note is null or length(source_note) <= 120);
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261027000028', 'rate_source_note');
end
$fwos_step$;

-- 20261027000029_gifted_status.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261027000029') then return; end if;
  raise notice 'applying 20261027000029_gifted_status.sql';
  execute $fwos_sql$
-- A loan that was really a gift: recorded for the family's own memory, never counted in net worth, liquidity or reminders.
alter table public.assets drop constraint if exists assets_status_check;
alter table public.assets add constraint assets_status_check
  check (status in ('active','matured','matured_unconfirmed','renewed','closed','stopped','gifted'));
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261027000029', 'gifted_status');
end
$fwos_step$;

-- 20261027000030_ai_openrouter.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261027000030') then return; end if;
  raise notice 'applying 20261027000030_ai_openrouter.sql';
  execute $fwos_sql$
-- OpenRouter as an AI provider (a free key reaches many open models, tried one after another).
alter table public.integration_settings drop constraint if exists integration_settings_ai_provider_check;
alter table public.integration_settings add constraint integration_settings_ai_provider_check
  check (ai_provider in ('groq','gemini','openrouter'));
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261027000030', 'ai_openrouter');
end
$fwos_step$;

-- 20261027000031_ai_test.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261027000031') then return; end if;
  raise notice 'applying 20261027000031_ai_test.sql';
  execute $fwos_sql$
-- The Settings page can test the AI connection. The key still never leaves the server: the test runs in the app's server code,
-- which receives the key through a function that only household members can call, uses it once and returns only the outcome.
alter table public.integration_settings
  add column ai_tested_at timestamptz,
  add column ai_test_ok boolean,
  add column ai_test_note text check (ai_test_note is null or length(ai_test_note) <= 300);
grant select (ai_tested_at, ai_test_ok, ai_test_note) on public.integration_settings to authenticated;

create function public.ai_credentials_for_test(p_household uuid)
returns table (provider text, api_key text) language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  return query select s.ai_provider, s.ai_api_key from public.integration_settings s
    where s.household_id = p_household and s.ai_api_key is not null and s.ai_provider is not null;
end $$;
revoke all on function public.ai_credentials_for_test(uuid) from public, anon;
grant execute on function public.ai_credentials_for_test(uuid) to authenticated;

create function public.record_ai_test(p_household uuid, p_ok boolean, p_note text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  update public.integration_settings
     set ai_tested_at = now(), ai_test_ok = p_ok, ai_test_note = left(coalesce(p_note, ''), 300)
   where household_id = p_household;
end $$;
revoke all on function public.record_ai_test(uuid, boolean, text) from public, anon;
grant execute on function public.record_ai_test(uuid, boolean, text) to authenticated;
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261027000031', 'ai_test');
end
$fwos_step$;

-- 20261027000032_foreign_banks.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261027000032') then return; end if;
  raise notice 'applying 20261027000032_foreign_banks.sql';
  execute $fwos_sql$
-- A bank outside the Indian deposit insurance scheme (a foreign bank): its money is left out of the cover figures.
alter table public.institutions add column deposit_insured boolean not null default true;
-- UOB and DBS are the family's Singapore banks
update public.institutions set deposit_insured = false where upper(trim(name)) in ('UOB', 'DBS');
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261027000032', 'foreign_banks');
end
$fwos_step$;

-- 20261027000033_fd_number.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261027000033') then return; end if;
  raise notice 'applying 20261027000033_fd_number.sql';
  execute $fwos_sql$
-- The full deposit (FD) number, kept next to its last four digits. Only deposit numbers: account numbers and PANs stay masked.
alter table public.fixed_deposits
  add column fd_ref text check (fd_ref is null or fd_ref ~ '^[A-Za-z0-9-]{4,40}$');

-- A deposit number that no longer ends in the last four digits recorded for it is stale: it is dropped rather than shown wrongly.
create function public.fd_ref_consistent() returns trigger language plpgsql as $$
begin
  if new.fd_ref is not null
     and new.fd_ref_last4 is not null
     and right(regexp_replace(new.fd_ref, '[^0-9]', '', 'g'), 4) <> right(regexp_replace(new.fd_ref_last4, '[^0-9]', '', 'g'), 4)
     and (tg_op = 'INSERT' or new.fd_ref_last4 is distinct from old.fd_ref_last4) then
    new.fd_ref := null;
  end if;
  return new;
end $$;
create trigger fixed_deposits_fd_ref before insert or update on public.fixed_deposits
  for each row execute function public.fd_ref_consistent();

-- p_rows: [{ fdRef, assetId } | { fdRef, institutionId, last4 } | { fdRef, bank, last4 }]. Sets the full number on the matching deposit
-- (and its last four digits when none is recorded). Members only; returns how many deposits were updated.
create function public.set_fd_numbers(p_household uuid, p_rows jsonb)
returns jsonb language plpgsql as $$
declare
  r jsonb; v_ref text; v_last4 text; n int := 0; c int;
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 500 then raise exception 'rows must be a list of at most 500'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    v_ref := nullif(trim(r->>'fdRef'), '');
    if v_ref is null or v_ref !~ '^[A-Za-z0-9-]{4,40}$' then raise exception 'a deposit number is 4 to 40 letters, digits or dashes'; end if;
    v_last4 := right(regexp_replace(split_part(v_ref, '-', 1), '[^0-9]', '', 'g'), 4);
    if r ? 'assetId' then
      update public.fixed_deposits f set fd_ref = v_ref, fd_ref_last4 = coalesce(f.fd_ref_last4, nullif(v_last4, ''))
       where f.household_id = p_household and f.asset_id = (r->>'assetId')::uuid;
    else
      update public.fixed_deposits f set fd_ref = v_ref
        from public.assets a left join public.institutions i on i.id = a.institution_id
       where f.household_id = p_household and a.id = f.asset_id and a.household_id = p_household
         and f.fd_ref_last4 = coalesce(nullif(r->>'last4', ''), v_last4)
         and ((r ? 'institutionId' and a.institution_id = (r->>'institutionId')::uuid)
              or (r ? 'bank' and lower(trim(i.name)) = lower(trim(r->>'bank'))));
    end if;
    get diagnostics c = row_count;
    n := n + c;
  end loop;
  return jsonb_build_object('updated', n);
end $$;
revoke all on function public.set_fd_numbers(uuid, jsonb) from public, anon;
grant execute on function public.set_fd_numbers(uuid, jsonb) to authenticated;
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261027000033', 'fd_number');
end
$fwos_step$;

-- 20261027000034_sip_history.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261027000034') then return; end if;
  raise notice 'applying 20261027000034_sip_history.sql';
  execute $fwos_sql$
-- SIP amount history. A SIP can be raised, lowered, stopped and restarted; the instalments already made must not change when it does.
-- Every change of mf_positions.sip_monthly / sip_stopped is recorded here with the date it takes effect. 0 means stopped from that date.
create table public.mf_sip_changes (
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null,
  asset_id     uuid not null,
  effective_on date not null,
  monthly      numeric(18,2) not null check (monthly >= 0),
  created_at   timestamptz not null default now(),
  unique (asset_id, effective_on),
  foreign key (asset_id, household_id) references public.assets (id, household_id) on delete cascade
);
create index mf_sip_changes_asset_idx on public.mf_sip_changes (household_id, asset_id, effective_on);
alter table public.mf_sip_changes enable row level security;
create policy mf_sip_changes_all on public.mf_sip_changes for all using (public.is_member(household_id)) with check (public.is_member(household_id));
revoke all on public.mf_sip_changes from anon, authenticated;
grant select, insert, update, delete on public.mf_sip_changes to authenticated;
create trigger audit_mf_sip_changes after insert or update or delete on public.mf_sip_changes for each row execute function public.audit_row();

-- The amount a position pays now: 0 when stopped or when it has no SIP.
create function public.sip_effective(p_monthly numeric, p_stopped boolean) returns numeric
language sql immutable as $$ select case when coalesce(p_stopped, false) then 0 else coalesce(p_monthly, 0) end $$;

-- When the amount or the stopped flag changes, write the change down. The date is today unless the caller set app.sip_effective_on
-- (set_sip does, so a change can be dated). The first change also writes the amount that ran before it, from the day the SIP started.
create function public.record_sip_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_old numeric := public.sip_effective(old.sip_monthly, old.sip_stopped);
  v_new numeric := public.sip_effective(new.sip_monthly, new.sip_stopped);
  v_on date := coalesce(nullif(current_setting('app.sip_effective_on', true), '')::date, current_date);
begin
  if v_old = v_new then return new; end if;
  if not exists (select 1 from public.mf_sip_changes where asset_id = new.asset_id) and v_old > 0 and old.started_on is not null then
    insert into public.mf_sip_changes (household_id, asset_id, effective_on, monthly)
      values (new.household_id, new.asset_id, old.started_on, v_old) on conflict do nothing;
  end if;
  insert into public.mf_sip_changes (household_id, asset_id, effective_on, monthly)
    values (new.household_id, new.asset_id, v_on, v_new)
    on conflict (asset_id, effective_on) do update set monthly = excluded.monthly;
  return new;
end $$;
create trigger mf_positions_sip_change after update of sip_monthly, sip_stopped on public.mf_positions
  for each row execute function public.record_sip_change();

-- Change, stop or restart a SIP from a given date (default today). p_monthly = 0 stops it.
create function public.set_sip(p_household uuid, p_asset uuid, p_monthly numeric, p_effective_on date default null)
returns void language plpgsql as $$
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  if p_monthly is null or p_monthly < 0 then raise exception 'the SIP amount must be zero or more'; end if;
  if p_effective_on is not null and p_effective_on > current_date + 31 then raise exception 'date too far ahead'; end if;
  perform set_config('app.sip_effective_on', coalesce(p_effective_on::text, ''), true);
  update public.mf_positions set
    sip_monthly = case when p_monthly > 0 then p_monthly else sip_monthly end,
    sip_stopped = (p_monthly = 0)
  where asset_id = p_asset and household_id = p_household;
  if not found then raise exception 'unknown fund'; end if;
  perform set_config('app.sip_effective_on', '', true);
end $$;
revoke all on function public.set_sip(uuid, uuid, numeric, date) from public, anon;
grant execute on function public.set_sip(uuid, uuid, numeric, date) to authenticated;

-- Instalments assumed from the plan are kept in the ledger as estimates (source 'estimate', source_ref 'est:<date>'), so lots, returns and
-- graphs agree with the valuation. A real line replaces them: once a statement or entry covers a date, the estimates up to it are removed.
create function public.drop_estimates_on_real() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.source <> 'estimate' then
    delete from public.mf_transactions where asset_id = new.asset_id and source = 'estimate' and txn_on <= new.txn_on;
  end if;
  return new;
end $$;
create trigger mf_transactions_drop_estimates after insert on public.mf_transactions
  for each row execute function public.drop_estimates_on_real();

create function public.drop_estimates_on_count() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.units_as_of is not null and new.units_as_of is distinct from old.units_as_of then
    delete from public.mf_transactions where asset_id = new.asset_id and source = 'estimate' and txn_on <= new.units_as_of;
  end if;
  return new;
end $$;
create trigger mf_positions_drop_estimates after update of units_as_of on public.mf_positions
  for each row execute function public.drop_estimates_on_count();
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261027000034', 'sip_history');
end
$fwos_step$;

-- 20261027000035_ai_anthropic.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261027000035') then return; end if;
  raise notice 'applying 20261027000035_ai_anthropic.sql';
  execute $fwos_sql$
-- Anthropic (Claude) as an AI provider: the key is a pay-per-use API key; reading a rate page or a bank alert costs a fraction of a cent.
alter table public.integration_settings drop constraint if exists integration_settings_ai_provider_check;
alter table public.integration_settings add constraint integration_settings_ai_provider_check
  check (ai_provider in ('anthropic','groq','gemini','openrouter'));
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261027000035', 'ai_anthropic');
end
$fwos_step$;

-- 20261027000070_add_mutual_fund.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261027000070') then return; end if;
  raise notice 'applying 20261027000070_add_mutual_fund.sql';
  execute $fwos_sql$
-- Adds a mutual fund by hand from the Investments page ("Add a fund"): the fund as an asset for a person, its saved position (amount
-- invested, start date, SIP, plan) and, when the value is given, the first recorded value and the units held. The value and units go
-- through save_fund_update, so they are checked and recorded exactly as the monthly update records them.
-- p: { ownerId, name, invested, value, units?, startedOn?, sipMonthly?, planType? }
create function public.add_mutual_fund(p_household uuid, p jsonb)
returns uuid language plpgsql as $$
declare
  v_owner uuid := (p->>'ownerId')::uuid;
  v_name text := nullif(btrim(p->>'name'), '');
  v_invested numeric := coalesce(nullif(p->>'invested', '')::numeric, 0);
  v_value numeric := nullif(p->>'value', '')::numeric;
  v_units numeric := nullif(p->>'units', '')::numeric;
  v_started date := nullif(p->>'startedOn', '')::date;
  v_sip numeric := nullif(p->>'sipMonthly', '')::numeric;
  v_plan text := coalesce(nullif(p->>'planType', ''), 'regular_or_unknown');
  v_id uuid;
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  if v_name is null or length(v_name) > 120 then raise exception 'the fund needs a name of up to 120 characters'; end if;
  if not exists (select 1 from public.owners where id = v_owner and household_id = p_household) then raise exception 'unknown person'; end if;
  if v_plan not in ('direct', 'regular', 'regular_or_unknown') then raise exception 'unknown plan'; end if;
  if v_invested < 0 then raise exception 'the amount invested cannot be negative'; end if;
  if v_value is null or v_value <= 0 then raise exception 'the value now is needed'; end if;
  if v_units is not null and v_units < 0 then raise exception 'units cannot be negative'; end if;
  if v_sip is not null and v_sip <= 0 then raise exception 'the SIP must be more than zero'; end if;
  if v_started is not null and v_started > current_date then raise exception 'the start date must be today or earlier'; end if;
  if exists (select 1 from public.assets where household_id = p_household and owner_id = v_owner and type = 'mutual_fund' and nickname = v_name) then
    raise exception 'this person already has a fund called %', v_name;
  end if;

  insert into public.assets (household_id, type, owner_id, nickname, currency, status)
    values (p_household, 'mutual_fund', v_owner, v_name, 'INR', 'active')
    returning id into v_id;
  insert into public.mf_positions (asset_id, household_id, fund_name, plan_type, invested, started_on, sip_monthly, provenance)
    values (v_id, p_household, v_name, v_plan, v_invested, v_started, v_sip, 'manual');
  perform public.save_fund_update(p_household, jsonb_build_array(jsonb_build_object(
    'assetId', v_id, 'asOf', current_date, 'units', v_units, 'value', v_value, 'invested', v_invested)));
  return v_id;
end $$;
revoke all on function public.add_mutual_fund(uuid, jsonb) from public, anon;
grant execute on function public.add_mutual_fund(uuid, jsonb) to authenticated;
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261027000070', 'add_mutual_fund');
end
$fwos_step$;

-- 20261027000071_gsheet.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261027000071') then return; end if;
  raise notice 'applying 20261027000071_gsheet.sql';
  execute $fwos_sql$
-- Sync with Google Sheet. The household keeps a Google Sheet with one tab per month; the app can write its figures into the month's tab
-- through a Google service account (free). Two things are stored per household:
--   gsheet_id    the spreadsheet's id (the long text in its address). Not a secret: it can be read back and shown.
--   gsheet_key   the service account's JSON key. Write-only like the AI key: a member can save it, no page can read it back. It is
--                fetched once, in server code, by a function only household members can call.
-- Deliberately no audit trigger on integration_settings: the audit log would copy the key.
alter table public.integration_settings
  add column gsheet_id         text check (gsheet_id is null or gsheet_id ~ '^[A-Za-z0-9_-]{20,120}$'),
  add column gsheet_email      text check (gsheet_email is null or (length(gsheet_email) <= 200 and gsheet_email ~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$')),
  add column gsheet_key        text check (gsheet_key is null or length(gsheet_key) between 200 and 20000),
  add column gsheet_key_set    boolean generated always as (gsheet_key is not null) stored,
  add column gsheet_tested_at  timestamptz,
  add column gsheet_test_ok    boolean,
  add column gsheet_test_note  text check (gsheet_test_note is null or length(gsheet_test_note) <= 300),
  add column gsheet_synced_at  timestamptz,
  add column gsheet_sync_ok    boolean,
  add column gsheet_sync_month text check (gsheet_sync_month is null or length(gsheet_sync_month) <= 40),
  add column gsheet_sync_note  text check (gsheet_sync_note is null or length(gsheet_sync_note) <= 300),
  add column gsheet_syncing_at timestamptz;

-- The key and the "a sync is running" marker are not granted: every other column is readable by members (row level security applies).
grant select (gsheet_id, gsheet_email, gsheet_key_set, gsheet_tested_at, gsheet_test_ok, gsheet_test_note,
              gsheet_synced_at, gsheet_sync_ok, gsheet_sync_month, gsheet_sync_note)
  on public.integration_settings to authenticated;

-- Saves the spreadsheet id and/or the key. An empty value keeps what is saved. A new id or key clears the last test result.
-- p_clear removes the whole connection.
create function public.save_gsheet(p_household uuid, p_sheet_id text, p_key text, p_email text, p_clear boolean default false)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  insert into public.integration_settings (household_id, gsheet_id, gsheet_key, gsheet_email)
    values (p_household,
            case when p_clear then null else nullif(p_sheet_id, '') end,
            case when p_clear then null else nullif(p_key, '') end,
            case when p_clear then null else nullif(p_email, '') end)
  on conflict (household_id) do update set
    gsheet_id    = case when p_clear then null else coalesce(nullif(p_sheet_id, ''), public.integration_settings.gsheet_id) end,
    gsheet_key   = case when p_clear then null else coalesce(nullif(p_key, ''), public.integration_settings.gsheet_key) end,
    gsheet_email = case when p_clear then null
                        when nullif(p_key, '') is not null then nullif(p_email, '')
                        else public.integration_settings.gsheet_email end,
    gsheet_tested_at = case when p_clear or nullif(p_key, '') is not null or nullif(p_sheet_id, '') is not null then null else public.integration_settings.gsheet_tested_at end,
    gsheet_test_ok   = case when p_clear or nullif(p_key, '') is not null or nullif(p_sheet_id, '') is not null then null else public.integration_settings.gsheet_test_ok end,
    gsheet_test_note = case when p_clear or nullif(p_key, '') is not null or nullif(p_sheet_id, '') is not null then null else public.integration_settings.gsheet_test_note end,
    gsheet_synced_at  = case when p_clear then null else public.integration_settings.gsheet_synced_at end,
    gsheet_sync_ok    = case when p_clear then null else public.integration_settings.gsheet_sync_ok end,
    gsheet_sync_month = case when p_clear then null else public.integration_settings.gsheet_sync_month end,
    gsheet_sync_note  = case when p_clear then null else public.integration_settings.gsheet_sync_note end,
    gsheet_syncing_at = case when p_clear then null else public.integration_settings.gsheet_syncing_at end,
    updated_at = now();
end $$;
revoke all on function public.save_gsheet(uuid, text, text, text, boolean) from public, anon;
grant execute on function public.save_gsheet(uuid, text, text, text, boolean) to authenticated;

-- The saved id and key, for the test and the sync. Called from server code only, used once, never returned to the browser.
create function public.gsheet_credentials(p_household uuid)
returns table (sheet_id text, service_key text) language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  return query select s.gsheet_id, s.gsheet_key from public.integration_settings s
    where s.household_id = p_household and s.gsheet_id is not null and s.gsheet_key is not null;
end $$;
revoke all on function public.gsheet_credentials(uuid) from public, anon;
grant execute on function public.gsheet_credentials(uuid) to authenticated;

create function public.record_gsheet_test(p_household uuid, p_ok boolean, p_note text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  update public.integration_settings
     set gsheet_tested_at = now(), gsheet_test_ok = p_ok, gsheet_test_note = left(coalesce(p_note, ''), 300)
   where household_id = p_household;
end $$;
revoke all on function public.record_gsheet_test(uuid, boolean, text) from public, anon;
grant execute on function public.record_gsheet_test(uuid, boolean, text) to authenticated;

-- Only one sync runs at a time: a second press (or a second person) is told to wait. The claim lapses after two minutes, longer than the
-- 60 seconds a page may run, so a sync that was cut off never blocks the next one for long.
create function public.claim_gsheet_sync(p_household uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare claimed int;
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  update public.integration_settings
     set gsheet_syncing_at = now()
   where household_id = p_household and gsheet_key is not null
     and (gsheet_syncing_at is null or gsheet_syncing_at < now() - interval '2 minutes');
  get diagnostics claimed = row_count;
  return claimed > 0;
end $$;
revoke all on function public.claim_gsheet_sync(uuid) from public, anon;
grant execute on function public.claim_gsheet_sync(uuid) to authenticated;

-- Ends a sync (done or failed): remembers when, for which month and how it went, and lets the next one start.
create function public.record_gsheet_sync(p_household uuid, p_ok boolean, p_month text, p_note text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  update public.integration_settings
     set gsheet_synced_at = now(), gsheet_sync_ok = p_ok, gsheet_sync_month = left(coalesce(p_month, ''), 40),
         gsheet_sync_note = left(coalesce(p_note, ''), 300), gsheet_syncing_at = null
   where household_id = p_household;
end $$;
revoke all on function public.record_gsheet_sync(uuid, boolean, text, text) from public, anon;
grant execute on function public.record_gsheet_sync(uuid, boolean, text, text) to authenticated;
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261027000071', 'gsheet');
end
$fwos_step$;

-- 20261027000080_inbox_copy.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261027000080') then return; end if;
  raise notice 'applying 20261027000080_inbox_copy.sql';
  execute $fwos_sql$
-- Bank-email inbox: keep a copy of each email's text so a reading can be checked against the original, the email can be read
-- again by the AI on its own, and a wrong number can be corrected. The copy is text only (no attachments), account numbers are cut
-- to their last four digits before it is stored, and it is capped in length.
alter table public.inbox_messages
  add column body_text text check (body_text is null or length(body_text) <= 8000),
  -- set when you press Read again on a message that has no copy yet; the next mailbox run reads that message again and clears it
  add column rescan_requested_at timestamptz;

grant update (resolved_at, rescan_requested_at) on public.inbox_messages to authenticated;

-- What the app records after reading one message again, or after you correct its number. Members only; touches nothing but the log row.
create function public.save_inbox_result(
  p_id uuid, p_outcome text, p_reason text, p_reading jsonb, p_asset uuid, p_resolved boolean default false
) returns void language plpgsql security definer set search_path = public as $$
begin
  if p_outcome not in ('applied','needs_review','ignored','error') then raise exception 'unknown outcome' using errcode = '22023'; end if;
  update public.inbox_messages m set
    outcome = p_outcome,
    reason = left(p_reason, 500),
    reading = p_reading,
    asset_id = p_asset,
    resolved_at = case when p_resolved then coalesce(m.resolved_at, now()) else null end,
    rescan_requested_at = null
  where m.id = p_id and public.is_member(m.household_id);
  if not found then raise exception 'message not found' using errcode = '42501'; end if;
end $$;
revoke all on function public.save_inbox_result(uuid, text, text, jsonb, uuid, boolean) from public, anon;
grant execute on function public.save_inbox_result(uuid, text, text, jsonb, uuid, boolean) to authenticated;
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261027000080', 'inbox_copy');
end
$fwos_step$;

-- 20261027000081_ai_keys.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261027000081') then return; end if;
  raise notice 'applying 20261027000081_ai_keys.sql';
  execute $fwos_sql$
-- Several AI keys per household, with a priority, an on/off switch and a status each.
--
-- Until now one key lived in integration_settings. Now each provider (anthropic, openrouter, groq, gemini) can have one key here.
-- The jobs and the Settings actions try the enabled keys in priority order (1 first) and go to the next one when a provider fails.
--
-- Same pattern as the other secrets: the key is write-only. Members cannot select the api_key column (the grant leaves it out);
-- they write through the functions below, which check membership and never return the key; server code fetches the ordered keys through
-- ai_keys_for_server, which only household members can call. The jobs (service role) read the table directly.
-- Deliberately no audit trigger: the audit log would copy the key.
create table public.ai_keys (
  household_id      uuid not null references public.households on delete cascade,
  provider          text not null check (provider in ('anthropic','openrouter','groq','gemini')),
  api_key           text not null check (length(api_key) between 8 and 300),
  -- 1 is tried first; the functions below keep the numbers 1..n without gaps
  priority          smallint not null check (priority between 1 and 99),
  enabled           boolean not null default true,
  label             text check (label is null or length(label) between 1 and 60),
  -- what the last real use of this key did
  last_ok_at        timestamptz,
  last_model        text check (last_model is null or length(last_model) <= 100),
  last_error_at     timestamptz,
  last_error_status smallint,
  last_error        text check (last_error is null or length(last_error) <= 300),
  -- what the last test did
  tested_at         timestamptz,
  test_ok           boolean,
  test_note         text check (test_note is null or length(test_note) <= 300),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  primary key (household_id, provider)
);
create index ai_keys_order_idx on public.ai_keys (household_id, priority);

alter table public.ai_keys enable row level security;
create policy ai_keys_read on public.ai_keys for select using (public.is_member(household_id));
revoke all on public.ai_keys from anon, authenticated;
grant select (household_id, provider, priority, enabled, label, last_ok_at, last_model, last_error_at, last_error_status, last_error,
              tested_at, test_ok, test_note, created_at, updated_at)
  on public.ai_keys to authenticated;

-- Moves the single key of the old design here, as the first choice. Safe to run again: it only moves a key that is still there.
-- Kept as a function so the SQL tests exercise the same statements. Internal: not callable by users.
create function public.ai_keys_adopt_legacy()
returns void language sql security definer set search_path = public as $$
  insert into public.ai_keys (household_id, provider, api_key, priority, enabled, tested_at, test_ok, test_note)
  select household_id, ai_provider, ai_api_key, 1, true, ai_tested_at, ai_test_ok, ai_test_note
    from public.integration_settings
   where ai_api_key is not null and ai_provider is not null
  on conflict (household_id, provider) do nothing;
  update public.integration_settings
     set ai_api_key = null, ai_provider = null, ai_tested_at = null, ai_test_ok = null, ai_test_note = null
   where ai_api_key is not null;
$$;
revoke all on function public.ai_keys_adopt_legacy() from public, anon, authenticated;
select public.ai_keys_adopt_legacy();

comment on column public.integration_settings.ai_provider is 'Legacy: the AI keys now live in public.ai_keys.';
comment on column public.integration_settings.ai_api_key is 'Legacy: the AI keys now live in public.ai_keys.';
comment on column public.integration_settings.ai_key_set is 'Legacy: the AI keys now live in public.ai_keys.';

-- Internal: numbers a household's keys 1..n in their current order. Not callable by users.
create function public.ai_keys_renumber(p_household uuid)
returns void language sql security definer set search_path = public as $$
  update public.ai_keys k set priority = r.n
    from (select provider, row_number() over (order by priority, created_at, provider)::smallint as n
            from public.ai_keys where household_id = p_household) r
   where k.household_id = p_household and k.provider = r.provider and k.priority <> r.n;
$$;
revoke all on function public.ai_keys_renumber(uuid) from public, anon, authenticated;

-- Adds a key (as the last choice, switched on) or replaces the key of that provider (keeping its place and switch; its status starts over).
-- An empty key on a saved provider only changes the label.
create function public.save_ai_key(p_household uuid, p_provider text, p_key text, p_label text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  if nullif(p_key, '') is null then
    update public.ai_keys
       set label = coalesce(nullif(p_label, ''), label), updated_at = now()
     where household_id = p_household and provider = p_provider;
    if not found then raise exception 'paste the key to add this provider' using errcode = '22023'; end if;
    return;
  end if;
  insert into public.ai_keys (household_id, provider, api_key, priority, label)
    values (p_household, p_provider, p_key,
            coalesce((select max(priority) from public.ai_keys where household_id = p_household), 0) + 1,
            nullif(p_label, ''))
  on conflict (household_id, provider) do update set
    api_key = excluded.api_key,
    label = coalesce(nullif(p_label, ''), public.ai_keys.label),
    last_ok_at = null, last_model = null, last_error_at = null, last_error_status = null, last_error = null,
    tested_at = null, test_ok = null, test_note = null,
    updated_at = now();
end $$;
revoke all on function public.save_ai_key(uuid, text, text, text) from public, anon;
grant execute on function public.save_ai_key(uuid, text, text, text) to authenticated;

create function public.set_ai_key_enabled(p_household uuid, p_provider text, p_enabled boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  update public.ai_keys set enabled = p_enabled, updated_at = now() where household_id = p_household and provider = p_provider;
  if not found then raise exception 'no key is saved for this provider' using errcode = '22023'; end if;
end $$;
revoke all on function public.set_ai_key_enabled(uuid, text, boolean) from public, anon;
grant execute on function public.set_ai_key_enabled(uuid, text, boolean) to authenticated;

-- Swaps a key with its neighbour: 'up' makes it tried earlier, 'down' later. At either end nothing changes.
create function public.move_ai_key(p_household uuid, p_provider text, p_direction text)
returns void language plpgsql security definer set search_path = public as $$
declare cur smallint; target smallint;
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  if p_direction not in ('up', 'down') then raise exception 'direction must be up or down' using errcode = '22023'; end if;
  perform public.ai_keys_renumber(p_household);
  select priority into cur from public.ai_keys where household_id = p_household and provider = p_provider;
  if not found then raise exception 'no key is saved for this provider' using errcode = '22023'; end if;
  target := case when p_direction = 'up' then cur - 1 else cur + 1 end;
  if not exists (select 1 from public.ai_keys where household_id = p_household and priority = target) then return; end if;
  update public.ai_keys
     set priority = case when provider = p_provider then target else cur end, updated_at = now()
   where household_id = p_household and (provider = p_provider or priority = target);
end $$;
revoke all on function public.move_ai_key(uuid, text, text) from public, anon;
grant execute on function public.move_ai_key(uuid, text, text) to authenticated;

create function public.remove_ai_key(p_household uuid, p_provider text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  delete from public.ai_keys where household_id = p_household and provider = p_provider;
  perform public.ai_keys_renumber(p_household);
end $$;
revoke all on function public.remove_ai_key(uuid, text) from public, anon;
grant execute on function public.remove_ai_key(uuid, text) to authenticated;

-- For server code only (the app's actions): the keys in the order they are tried. By default only the ones switched on.
-- The key goes to the server code that uses it once; it is never sent to the page.
create function public.ai_keys_for_server(p_household uuid, p_all boolean default false)
returns table (provider text, api_key text, priority smallint, enabled boolean) language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  return query select k.provider, k.api_key, k.priority, k.enabled from public.ai_keys k
    where k.household_id = p_household and (p_all or k.enabled)
    order by k.priority, k.created_at, k.provider;
end $$;
revoke all on function public.ai_keys_for_server(uuid, boolean) from public, anon;
grant execute on function public.ai_keys_for_server(uuid, boolean) to authenticated;

-- What a real use of the key did. A key removed meanwhile is simply not found.
create function public.record_ai_key_use(p_household uuid, p_provider text, p_ok boolean, p_status integer, p_reason text, p_model text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  if p_ok then
    update public.ai_keys set last_ok_at = now(), last_model = left(p_model, 100)
     where household_id = p_household and provider = p_provider;
  else
    update public.ai_keys
       set last_error_at = now(), last_error_status = greatest(least(coalesce(p_status, 0), 999), 0), last_error = left(coalesce(p_reason, ''), 300)
     where household_id = p_household and provider = p_provider;
  end if;
end $$;
revoke all on function public.record_ai_key_use(uuid, text, boolean, integer, text, text) from public, anon;
grant execute on function public.record_ai_key_use(uuid, text, boolean, integer, text, text) to authenticated;

create function public.record_ai_key_test(p_household uuid, p_provider text, p_ok boolean, p_note text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  update public.ai_keys set tested_at = now(), test_ok = p_ok, test_note = left(coalesce(p_note, ''), 300)
   where household_id = p_household and provider = p_provider;
end $$;
revoke all on function public.record_ai_key_test(uuid, text, boolean, text) from public, anon;
grant execute on function public.record_ai_key_test(uuid, text, boolean, text) to authenticated;

-- Compatibility with the single-key functions: the label still lives in integration_settings; a key passed here is saved in ai_keys,
-- and "clear" removes the key of that provider (every key when no provider is given).
create or replace function public.save_integrations(p_household uuid, p_provider text, p_key text, p_label text, p_clear boolean default false)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  insert into public.integration_settings (household_id, inbox_label)
    values (p_household, coalesce(nullif(p_label, ''), 'FWOS/Inbox'))
  on conflict (household_id) do update set
    inbox_label = coalesce(nullif(p_label, ''), public.integration_settings.inbox_label),
    updated_at  = now();
  if p_clear then
    delete from public.ai_keys where household_id = p_household and (p_provider is null or provider = p_provider);
    perform public.ai_keys_renumber(p_household);
  elsif nullif(p_key, '') is not null then
    perform public.save_ai_key(p_household, p_provider, p_key, null);
  end if;
end $$;

-- The key of the first choice among those switched on (what the single-key test used).
create or replace function public.ai_credentials_for_test(p_household uuid)
returns table (provider text, api_key text) language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  return query select k.provider, k.api_key from public.ai_keys k
    where k.household_id = p_household and k.enabled
    order by k.priority, k.created_at, k.provider limit 1;
end $$;

create or replace function public.record_ai_test(p_household uuid, p_ok boolean, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare first_provider text;
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  select k.provider into first_provider from public.ai_keys k
    where k.household_id = p_household and k.enabled order by k.priority, k.created_at, k.provider limit 1;
  if first_provider is not null then
    perform public.record_ai_key_test(p_household, first_provider, p_ok, p_note);
  end if;
end $$;
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261027000081', 'ai_keys');
end
$fwos_step$;

-- 20261027000082_ai_usage.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261027000082') then return; end if;
  raise notice 'applying 20261027000082_ai_usage.sql';
  execute $fwos_sql$
-- AI usage log: one row per real call to an AI service (answered or not), with the tokens it used, so the AI cost page can show
-- what was spent, by day, by purpose and by model. Cost is worked out when the page is shown, from the prices in Settings, so a changed
-- price re-prices the whole history. Only counts and words are kept: never a key, never the text that was sent or received.
create table public.ai_usage (
  id                 uuid primary key default gen_random_uuid(),
  household_id       uuid not null references public.households on delete cascade,
  at                 timestamptz not null default now(),
  provider           text not null check (provider in ('anthropic','openrouter','groq','gemini')),
  model              text check (model is null or length(model) <= 120),
  purpose            text not null check (purpose in ('inbox_email','inbox_statement','rates_refresh','rates_check','rates_paste','tax_file','ai_test','other')),
  ok                 boolean not null,
  status             integer not null default 0 check (status between 0 and 999),
  input_tokens       integer not null default 0 check (input_tokens >= 0),
  output_tokens      integer not null default 0 check (output_tokens >= 0),
  cache_read_tokens  integer not null default 0 check (cache_read_tokens >= 0),
  cache_write_tokens integer not null default 0 check (cache_write_tokens >= 0),
  tokens_known       boolean not null default false,
  ms                 integer check (ms is null or ms >= 0),
  note               text check (note is null or length(note) <= 200)
);
create index ai_usage_household_at_idx on public.ai_usage (household_id, at desc);

alter table public.ai_usage enable row level security;
create policy ai_usage_read on public.ai_usage for select using (public.is_member(household_id));
revoke all on public.ai_usage from anon, authenticated;
grant select on public.ai_usage to authenticated;

-- Jobs (service role) insert directly. A signed-in member's server code records through this function, which checks membership.
create function public.record_ai_usage(
  p_household uuid, p_provider text, p_model text, p_purpose text, p_ok boolean, p_status integer,
  p_input integer, p_output integer, p_cache_read integer, p_cache_write integer, p_known boolean, p_ms integer, p_note text
) returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  insert into public.ai_usage (household_id, provider, model, purpose, ok, status, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, tokens_known, ms, note)
  values (p_household, p_provider, left(p_model, 120), p_purpose, p_ok, greatest(0, least(coalesce(p_status, 0), 999)),
          greatest(0, coalesce(p_input, 0)), greatest(0, coalesce(p_output, 0)), greatest(0, coalesce(p_cache_read, 0)), greatest(0, coalesce(p_cache_write, 0)),
          coalesce(p_known, false), greatest(0, p_ms), left(p_note, 200));
end $$;
revoke all on function public.record_ai_usage(uuid, text, text, text, boolean, integer, integer, integer, integer, integer, boolean, integer, text) from public, anon;
grant execute on function public.record_ai_usage(uuid, text, text, text, boolean, integer, integer, integer, integer, integer, boolean, integer, text) to authenticated;

-- A rate page whose text has not changed since it was last read is not read again (no AI cost): the hash of what the reader was given,
-- and the day it was last read.
alter table public.rate_sources
  add column page_hash text check (page_hash is null or length(page_hash) <= 80),
  add column read_on date;
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261027000082', 'ai_usage');
end
$fwos_step$;

-- 20261027000090_fund_import_changes.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261027000090') then return; end if;
  raise notice 'applying 20261027000090_fund_import_changes.sql';
  execute $fwos_sql$
-- Fund statements and transaction files are compared with what is on file before anything is written (see docs/USER-GUIDE.md, fund
-- statements). Three small additions carry that:
--  1. cas_imports.changes: the list of changes an import proposed or made (per fund: new, sold, SIP stopped, new lines, units before and after),
--     kept with the import so the Import page and the Recorded tab can show what changed and why;
--  2. fund_import_ignores: a verdict the person overruled at the preview ("this SIP is not stopped", "this fund is not sold"), remembered under
--     the facts it was based on, so the same statement does not propose it again;
--  3. apply_sip_change: a dated change of a fund's SIP that also works for the background jobs (which have no signed-in member): the amount
--     takes effect on the given day in mf_sip_changes, never on the day the statement was read.
alter table public.cas_imports add column changes jsonb;

create table public.fund_import_ignores (
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null,
  asset_id     uuid not null,
  verdict      text not null check (verdict in ('sold', 'sip_stopped', 'sip_new', 'sip_resumed', 'sip_changed')),
  basis        text not null check (length(basis) between 1 and 120),
  created_at   timestamptz not null default now(),
  unique (asset_id, verdict, basis),
  foreign key (asset_id, household_id) references public.assets (id, household_id) on delete cascade
);
create index fund_import_ignores_asset_idx on public.fund_import_ignores (household_id, asset_id);
alter table public.fund_import_ignores enable row level security;
create policy fund_import_ignores_all on public.fund_import_ignores for all using (public.is_member(household_id)) with check (public.is_member(household_id));
revoke all on public.fund_import_ignores from anon, authenticated;
grant select, insert, update, delete on public.fund_import_ignores to authenticated;
create trigger audit_fund_import_ignores after insert or update or delete on public.fund_import_ignores for each row execute function public.audit_row();

-- Change, stop or restart a SIP from a given day. p_monthly = 0 stops it. Unlike set_sip it checks no membership itself: it runs with the
-- caller's rights, so Row Level Security lets a member change only their own household, and the service role (the mailbox job) can change any.
create function public.apply_sip_change(p_household uuid, p_asset uuid, p_monthly numeric, p_effective_on date)
returns void language plpgsql as $$
declare
  v_pos public.mf_positions%rowtype;
  v_monthly numeric;
begin
  if p_monthly is null or p_monthly < 0 then raise exception 'the SIP amount must be zero or more'; end if;
  if p_effective_on is null then raise exception 'the day the change takes effect is needed'; end if;
  if p_effective_on > current_date + 31 then raise exception 'date too far ahead'; end if;
  select * into v_pos from public.mf_positions where asset_id = p_asset and household_id = p_household;
  if not found then raise exception 'unknown fund'; end if;
  v_monthly := case when p_monthly > 0 then p_monthly else v_pos.sip_monthly end;
  -- nothing to write when the fund already has this amount and state
  if v_monthly is not distinct from v_pos.sip_monthly and (p_monthly = 0) = v_pos.sip_stopped then return; end if;
  perform set_config('app.sip_effective_on', p_effective_on::text, true);
  update public.mf_positions set sip_monthly = v_monthly, sip_stopped = (p_monthly = 0)
    where asset_id = p_asset and household_id = p_household;
  perform set_config('app.sip_effective_on', '', true);
end $$;
revoke all on function public.apply_sip_change(uuid, uuid, numeric, date) from public, anon;
grant execute on function public.apply_sip_change(uuid, uuid, numeric, date) to authenticated, service_role;
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261027000090', 'fund_import_changes');
end
$fwos_step$;

-- 20261027000100_history.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261027000100') then return; end if;
  raise notice 'applying 20261027000100_history.sql';
  execute $fwos_sql$
-- History from every monthly tab of the workbook: closed deposits and accounts that are not on file are added from the older tabs.
-- The tabs never say when a deposit was paid out, nor (in the oldest ones) when it was booked, so those dates are estimates and
-- say so. Nothing here changes how a running deposit is valued.

alter table public.fixed_deposits
  add column ended_on         date,                          -- the day it left (paid out or closed), when known or estimated
  add column ended_estimated  boolean not null default false, -- the end date is read from the tabs (first month it is missing from), not from the bank
  add column start_estimated  boolean not null default false, -- the booking date is the first month the tabs list it (the tab gave none)
  add constraint fixed_deposits_ended_after_booked check (ended_on is null or ended_on >= booked_on);

comment on column public.fixed_deposits.ended_on is 'The day the deposit ended. Null: use the maturity date.';
comment on column public.fixed_deposits.ended_estimated is 'True when ended_on is estimated from the monthly tabs; edit it when the bank statement says otherwise.';
comment on column public.fixed_deposits.start_estimated is 'True when booked_on is the first month the monthly tabs list the deposit (they gave no start date).';

alter table public.assets
  add column from_history boolean not null default false;     -- added from the older monthly tabs, not from a current balance or statement

comment on column public.assets.from_history is 'Added by Import > History from all monthly tabs as a closed record.';
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261027000100', 'history');
end
$fwos_step$;

-- 20261027000110_rate_source_kind.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261027000110') then return; end if;
  raise notice 'applying 20261027000110_rate_source_kind.sql';
  execute $fwos_sql$
-- A bank can have several rate pages, each carrying savings rates, fixed deposit rates or both (some banks publish them on different
-- links). `kind` says which, so the reader takes only that kind from the page. The bank may have as many rows as it has pages:
-- the only uniqueness is (household, url).
--
-- `last_docs` is what the last sync did with each document it tried for the bank (address, kind, read or not and why, characters,
-- the date the bank gives), shown on the Sync bank rates page. Written to every row of the bank.
alter table public.rate_sources
  add column kind text not null default 'both' check (kind in ('savings', 'fd', 'both')),
  add column last_docs jsonb check (last_docs is null or (jsonb_typeof(last_docs) = 'array' and pg_column_size(last_docs) < 20000));
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261027000110', 'rate_source_kind');
end
$fwos_step$;

-- 20261027000115_digest_goals.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261027000115') then return; end if;
  raise notice 'applying 20261027000115_digest_goals.sql';
  execute $fwos_sql$
-- Daily summary: a switch for the goals view, next to the retirement view. On by default, so households that saved their
-- settings before this existed keep getting everything (an absent value behaves as on).
alter table public.digest_settings add column if not exists include_goals boolean not null default true;
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261027000115', 'digest_goals');
end
$fwos_step$;

-- 20261027000120_statement_scans.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261027000120') then return; end if;
  raise notice 'applying 20261027000120_statement_scans.sql';
  execute $fwos_sql$
-- Fund statements read from Gmail (the "Gmail statements" scan, workers/src/statements.ts): one row per scan, so the Import page can say
-- when the mailbox was last looked at and what came of it, and so "Scan now" has somewhere to leave its request.
--
--   * A row with requested_at set and started_at empty is a request from a member ("Scan now"): the next run of the job picks it up,
--     fills in started_at and finishes the same row. At most one request waits at a time.
--   * A row the job opens itself (trigger = 'schedule' or 'manual') has no requested_at.
--   * `mailbox` is the Gmail address the job read, masked (a***@g***.com), so the app can say which mailbox it is.
--   * `detail` is a short list of the statements met in this scan: date, registrar, person, outcome and a plain sentence. Never a PAN,
--     a password or the text of an e-mail.
-- Members read; only the service role (the job) writes, apart from the request function below.
create table public.statement_scans (
  id             uuid primary key default gen_random_uuid(),
  household_id   uuid not null references public.households on delete cascade,
  trigger        text not null check (trigger in ('schedule', 'requested', 'manual')),
  requested_at   timestamptz,
  requested_by   uuid,
  started_at     timestamptz,
  finished_at    timestamptz,
  mailbox        text check (mailbox is null or length(mailbox) <= 80),
  look_back_days integer check (look_back_days is null or look_back_days between 0 and 5000),
  found          integer not null default 0 check (found >= 0),
  imported       integer not null default 0 check (imported >= 0),
  skipped        integer not null default 0 check (skipped >= 0),
  problems       integer not null default 0 check (problems >= 0),
  ok             boolean,
  note           text check (note is null or length(note) <= 500),
  detail         jsonb check (detail is null or jsonb_typeof(detail) = 'array'),
  created_at     timestamptz not null default now()
);
create index statement_scans_household_idx on public.statement_scans (household_id, created_at desc);
-- at most one waiting request per household
create unique index statement_scans_one_request on public.statement_scans (household_id)
  where requested_at is not null and started_at is null;

alter table public.statement_scans enable row level security;
create policy statement_scans_read on public.statement_scans for select using (public.is_member(household_id));
revoke all on public.statement_scans from anon, authenticated;
grant select on public.statement_scans to authenticated;
create trigger audit_statement_scans after insert or update or delete on public.statement_scans for each row execute function public.audit_row();

-- "Scan now": leaves one waiting request for the job. Members only. Asking twice changes nothing and returns the same request.
create function public.request_statement_scan(p_household uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  select id into v_id from public.statement_scans
    where household_id = p_household and requested_at is not null and started_at is null;
  if found then return v_id; end if;
  insert into public.statement_scans (household_id, trigger, requested_at, requested_by)
    values (p_household, 'requested', now(), auth.uid())
    returning id into v_id;
  return v_id;
end $$;
revoke all on function public.request_statement_scan(uuid) from public, anon;
grant execute on function public.request_statement_scan(uuid) to authenticated;

-- Requests for a full fund statement. CAMS and KFintech put a security check on their request pages that a program must not get
-- past, so the person asks on the registrar's own page and presses "I have asked" in the app. This table is that note: who it was
-- asked for, from which registrar, on what day, and whether the statement has arrived since (the mailbox scan or an upload of a
-- statement for that person marks it). A request still waiting after the number of days in Settings leaves a task (task_id) once.
-- No password, PAN or e-mail address is kept here.
create table public.statement_requests (
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households on delete cascade,
  owner_id     uuid not null,
  registrar    text not null check (registrar in ('cams', 'kfintech', 'mfcentral')),
  requested_on date not null default current_date,
  status       text not null default 'asked' check (status in ('asked', 'arrived', 'cancelled')),
  arrived_on   date,
  task_id      uuid references public.tasks (id) on delete set null,
  created_by   uuid,
  created_at   timestamptz not null default now(),
  foreign key (owner_id, household_id) references public.owners (id, household_id) on delete cascade
);
create index statement_requests_household_idx on public.statement_requests (household_id, requested_on desc);
alter table public.statement_requests enable row level security;
create policy statement_requests_all on public.statement_requests for all using (public.is_member(household_id)) with check (public.is_member(household_id));
revoke all on public.statement_requests from anon, authenticated;
grant select, insert, update, delete on public.statement_requests to authenticated;
create trigger audit_statement_requests after insert or update or delete on public.statement_requests for each row execute function public.audit_row();

-- Extra statement passwords, per person. A statement e-mailed by CAMS or KFintech is protected by the password chosen when it was
-- requested; when that was not the PAN (some services pick a random one and mail it separately), the person can save it here. It is
-- write-only, like the PAN: members can add and remove passwords through the two functions below, nobody can read one back through the
-- app, and only the service role (the mailbox scan) reads them to open a PDF. The app never takes a password out of an e-mail.
-- No audit trigger: the log would copy the password.
create table public.statement_passwords (
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households on delete cascade,
  owner_id     uuid not null,
  password     text not null check (length(password) between 1 and 64),
  created_at   timestamptz not null default now(),
  unique (owner_id, password),
  foreign key (owner_id, household_id) references public.owners (id, household_id) on delete cascade
);
alter table public.statement_passwords enable row level security;
revoke all on public.statement_passwords from anon, authenticated;
-- deliberately no policies and no grants

-- Saves one password for a person (at most 5 are kept; the oldest is dropped when a sixth is added). Saving the same one again changes nothing.
create function public.add_statement_password(p_household uuid, p_owner uuid, p_password text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  if not exists (select 1 from public.owners where id = p_owner and household_id = p_household) then raise exception 'unknown person'; end if;
  if p_password is null or length(p_password) not between 1 and 64 then raise exception 'the password must be 1 to 64 characters'; end if;
  insert into public.statement_passwords (household_id, owner_id, password) values (p_household, p_owner, p_password)
    on conflict (owner_id, password) do nothing;
  delete from public.statement_passwords where id in (
    select id from public.statement_passwords where owner_id = p_owner order by created_at desc, id offset 5);
end $$;
revoke all on function public.add_statement_password(uuid, uuid, text) from public, anon;
grant execute on function public.add_statement_password(uuid, uuid, text) to authenticated;

-- Removes every extra password of a person (all of them, since none can be shown to pick one).
create function public.clear_statement_passwords(p_household uuid, p_owner uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  delete from public.statement_passwords where household_id = p_household and owner_id = p_owner;
end $$;
revoke all on function public.clear_statement_passwords(uuid, uuid) from public, anon;
grant execute on function public.clear_statement_passwords(uuid, uuid) to authenticated;

-- How many extra passwords each person has: the only thing the app can learn about them.
create function public.statement_password_counts(p_household uuid)
returns table (owner_id uuid, saved integer) language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  return query select p.owner_id, count(*)::integer from public.statement_passwords p where p.household_id = p_household group by p.owner_id;
end $$;
revoke all on function public.statement_password_counts(uuid) from public, anon;
grant execute on function public.statement_password_counts(uuid) to authenticated;
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261027000120', 'statement_scans');
end
$fwos_step$;

-- 20261027000130_cas_priority.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261027000130') then return; end if;
  raise notice 'applying 20261027000130_cas_priority.sql';
  execute $fwos_sql$
-- A detailed fund statement (CAS) is the most accurate record there is (docs/USER-GUIDE.md, "Which record wins"). Where it covers a fund,
-- a stored line from a lower source (an app export, the workbook, an estimate, typed by hand) that the statement does not have is
-- REPLACED: set aside under the statement that replaced it, never deleted, and ignored by every reader that sums or lists lines.
--  1. mf_transactions.superseded_*: when, by which statement, which statement date and why a line was set aside. A line with no
--     superseded_on is live. The columns are all set or all empty.
--  2. mf_transactions.source: lines that came from an app export used to be stored as 'cas'; the ones that read exactly like the export's
--     own wording are now 'csv', so the precedence can tell them from a statement's lines.
--  3. mf_positions.cas_detail_from / cas_detail_to: the period of the latest detailed statement that decided the fund, so an older
--     statement can never override it and a later export cannot overwrite what it decided.
--  4. supersede_fund_lines / restore_fund_lines: the only two ways a line is set aside or brought back, both limited to the household
--     (row-level security applies to the caller) and never touching a line that came from a statement.
--  5. The estimate-dropping triggers leave set-aside lines alone.
alter table public.mf_transactions
  add column superseded_on        timestamptz,
  add column superseded_by_ref    text check (superseded_by_ref is null or length(superseded_by_ref) between 1 and 200),
  add column superseded_statement_on date,
  add column superseded_reason    text check (superseded_reason is null or length(superseded_reason) <= 200),
  add constraint mf_transactions_superseded_whole check (
    (superseded_on is null) = (superseded_by_ref is null) and (superseded_on is null) = (superseded_reason is null)
  );
create index mf_transactions_live_idx on public.mf_transactions (household_id, asset_id, txn_on) where superseded_on is null;
create index mf_transactions_superseded_idx on public.mf_transactions (household_id, asset_id, superseded_on) where superseded_on is not null;

-- lines read from an app export carry its own wording ("Purchase (folio 1234)"), never a registrar's
update public.mf_transactions set source = 'csv'
  where source = 'cas' and description ~ '^(Purchase|SIP purchase|Redemption) \(folio [^)]*\)$';

alter table public.mf_positions
  add column cas_detail_from date,
  add column cas_detail_to   date,
  add constraint mf_positions_cas_detail_order check (cas_detail_from is null or cas_detail_to is null or cas_detail_from <= cas_detail_to);

-- Set aside the lines with these references (they are replaced by a statement). A line from a statement is never set aside here.
create function public.supersede_fund_lines(
  p_household uuid, p_asset uuid, p_refs text[], p_statement_ref text, p_statement_on date, p_reason text
) returns integer language plpgsql as $$
declare n integer;
begin
  if p_statement_ref is null or length(p_statement_ref) = 0 then raise exception 'the statement that replaces the lines is needed'; end if;
  if p_refs is null or cardinality(p_refs) = 0 then return 0; end if;
  update public.mf_transactions set
    superseded_on = now(),
    superseded_by_ref = left(p_statement_ref, 200),
    superseded_statement_on = p_statement_on,
    superseded_reason = left(coalesce(nullif(p_reason, ''), 'Replaced by a fund statement'), 200)
  where household_id = p_household and asset_id = p_asset
    and source_ref = any (p_refs) and superseded_on is null and source <> 'cas';
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.supersede_fund_lines(uuid, uuid, text[], text, date, text) from public, anon;
grant execute on function public.supersede_fund_lines(uuid, uuid, text[], text, date, text) to authenticated, service_role;

-- Bring set-aside lines back as statement lines: a later statement has the very same line, so the statement is now its source.
create function public.restore_fund_lines(p_household uuid, p_asset uuid, p_refs text[])
returns integer language plpgsql as $$
declare n integer;
begin
  if p_refs is null or cardinality(p_refs) = 0 then return 0; end if;
  update public.mf_transactions set
    superseded_on = null, superseded_by_ref = null, superseded_statement_on = null, superseded_reason = null, source = 'cas'
  where household_id = p_household and asset_id = p_asset and source_ref = any (p_refs) and superseded_on is not null;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.restore_fund_lines(uuid, uuid, text[]) from public, anon;
grant execute on function public.restore_fund_lines(uuid, uuid, text[]) to authenticated, service_role;

-- a line set aside is kept: the estimate-dropping triggers only drop live estimates
create or replace function public.drop_estimates_on_real() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.source <> 'estimate' then
    delete from public.mf_transactions
      where asset_id = new.asset_id and source = 'estimate' and txn_on <= new.txn_on and superseded_on is null;
  end if;
  return new;
end $$;

create or replace function public.drop_estimates_on_count() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.units_as_of is not null and new.units_as_of is distinct from old.units_as_of then
    delete from public.mf_transactions
      where asset_id = new.asset_id and source = 'estimate' and txn_on <= new.units_as_of and superseded_on is null;
  end if;
  return new;
end $$;

-- only the setting aside and the bringing back are logged (a statement import adds hundreds of lines, which are not)
create trigger audit_mf_transactions_superseded after update on public.mf_transactions
  for each row when (old.superseded_on is distinct from new.superseded_on) execute function public.audit_row();
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261027000130', 'cas_priority');
end
$fwos_step$;

-- 20261027000150_snapshots_rebuilt.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261027000150') then return; end if;
  raise notice 'applying 20261027000150_snapshots_rebuilt.sql';
  execute $fwos_sql$
-- Net-worth history rebuilt from the monthly tabs: past month ends worked out by the app from what is on file (balances, deposit terms,
-- fund units and prices), stored next to the snapshots taken on the day. A day's own snapshot is always the authority; a rebuilt row only
-- ever fills a day that has none (or replaces an older rebuilt row of the same day). Nothing is deleted.

alter table public.snapshots drop constraint snapshots_source_check;
alter table public.snapshots
  add constraint snapshots_source_check check (source in ('daily','import','monthly_update','manual','rebuilt'));
comment on column public.snapshots.source is
  'Where the row came from. rebuilt: worked out afterwards from the history on file (not recorded on the day); every other value was recorded on the day.';

-- Adds rebuilt rows for past days. p is an array of the same payloads save_snapshot takes. Idempotent: running it again leaves the same rows.
-- A day that already has a row recorded on the day is skipped, never overwritten. Returns how many rows were added or refreshed.
create function public.backfill_snapshots(p_household uuid, p jsonb)
returns int language plpgsql as $$
declare
  item jsonb;
  n int := 0;
  got int;
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household'; end if;
  if jsonb_typeof(p) is distinct from 'array' then raise exception 'expected an array of snapshots'; end if;
  for item in select * from jsonb_array_elements(p) loop
    if (item->>'takenOn')::date >= current_date then raise exception 'a rebuilt snapshot must be for a day before today'; end if;
    insert into public.snapshots (household_id, taken_on, total, investable, by_owner, by_liquidity, by_type, components, basis,
                                  counted, excluded, latest_recorded_as_of, status, source)
    values (p_household, (item->>'takenOn')::date, (item->>'total')::numeric, (item->>'investable')::numeric,
            coalesce(item->'byOwner', '{}'), coalesce(item->'byLiquidity', '{}'), coalesce(item->'byType', '{}'),
            coalesce(item->'components', '{}'), coalesce(item->'basis', '{}'),
            coalesce((item->>'counted')::int, 0), coalesce((item->>'excluded')::int, 0),
            (item->>'latestRecordedAsOf')::date, item->>'status', 'rebuilt')
    on conflict (household_id, taken_on) do update set
      total = excluded.total, investable = excluded.investable, by_owner = excluded.by_owner, by_liquidity = excluded.by_liquidity,
      by_type = excluded.by_type, components = excluded.components, basis = excluded.basis, counted = excluded.counted,
      excluded = excluded.excluded, latest_recorded_as_of = excluded.latest_recorded_as_of, status = excluded.status,
      created_by = auth.uid(), created_at = now()
    where public.snapshots.source = 'rebuilt';
    get diagnostics got = row_count;
    n := n + got;
  end loop;
  return n;
end $$;
revoke all on function public.backfill_snapshots(uuid, jsonb) from public;
grant execute on function public.backfill_snapshots(uuid, jsonb) to authenticated;
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261027000150', 'snapshots_rebuilt');
end
$fwos_step$;

-- 20261027000160_fund_folio_links.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261027000160') then return; end if;
  raise notice 'applying 20261027000160_fund_folio_links.sql';
  execute $fwos_sql$
-- A fund statement folio that the person has said belongs to one of their funds.
--
-- When a statement folio could be more than one of a person's funds (two funds share an ISIN, or a fund has been added twice), the preview
-- no longer says "needs a look": it suggests the likeliest fund with the reason and asks the person to approve it, pick another or add a
-- new fund (see docs/UI-GUIDE.md, "Suggest, do not hand back"). The approved answer is kept here, so the same statement folio is matched
-- to that fund from then on and the question is never asked again. mf_positions has only one folio_last4 per fund, so it cannot say that
-- a second folio of the same scheme belongs to the fund; this table can.
--
--  - folio_last4: the last four characters of the folio number on the statement (never the whole folio, never a PAN);
--  - scheme_key: the scheme's ISIN in lower case, or `name:` and the normalised name when the statement gives no ISIN;
--  - one row per (person, folio, scheme): writing the same answer again changes nothing; a different answer replaces the fund it points to;
--  - the fund must belong to the same person: a statement only ever changes the funds of the person it belongs to;
--  - nothing is ever deleted by the importer (rows go only with the fund or the person).
create table public.fund_folio_links (
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null,
  owner_id     uuid not null,
  asset_id     uuid not null,
  folio_last4  text not null check (folio_last4 ~ '^[0-9A-Za-z]{1,4}$'),
  scheme_key   text not null check (length(scheme_key) between 1 and 200),
  created_at   timestamptz not null default now(),
  unique (household_id, owner_id, folio_last4, scheme_key),
  foreign key (asset_id, household_id) references public.assets (id, household_id) on delete cascade,
  foreign key (owner_id, household_id) references public.owners (id, household_id) on delete cascade
);
create index fund_folio_links_asset_idx on public.fund_folio_links (household_id, asset_id);

create function public.fund_folio_links_same_owner() returns trigger language plpgsql as $$
begin
  if not exists (select 1 from public.assets a where a.id = new.asset_id and a.household_id = new.household_id and a.owner_id = new.owner_id) then
    raise exception 'the fund must belong to the same person as the statement folio';
  end if;
  return new;
end $$;
create trigger fund_folio_links_owner before insert or update on public.fund_folio_links
  for each row execute function public.fund_folio_links_same_owner();

alter table public.fund_folio_links enable row level security;
create policy fund_folio_links_all on public.fund_folio_links for all using (public.is_member(household_id)) with check (public.is_member(household_id));
revoke all on public.fund_folio_links from anon, authenticated;
grant select, insert, update, delete on public.fund_folio_links to authenticated;
create trigger audit_fund_folio_links after insert or update or delete on public.fund_folio_links for each row execute function public.audit_row();
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261027000160', 'fund_folio_links');
end
$fwos_step$;

-- 20261027000180_price_source.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261027000180') then return; end if;
  raise notice 'applying 20261027000180_price_source.sql';
  execute $fwos_sql$
-- Funds without a price source: matching a fund to its official scheme from the Match funds tab.
--
--  - mf_positions.no_price_source: the person has said "this is not a listed fund" (a fund that has no official scheme, so no daily
--    price). The fund keeps its last recorded value, labelled "no price source", and is no longer counted as waiting for a match. Nothing
--    else changes; matching it to a scheme later clears the mark.
--  - store_scheme_navs: when a fund is matched, the app fetches that one scheme's price history once so the value is there at once
--    instead of after tonight's job. The price tables are written only by the scheduled job (service role), so this function lets a
--    member of a household that HOLDS the scheme add price rows for it, and nothing else: rows are only added (a day already stored is
--    never changed), only for a scheme one of the household's funds is matched to, a bounded number at a time.
alter table public.mf_positions add column if not exists no_price_source boolean not null default false;

create function public.store_scheme_navs(p_household uuid, p_code text, p_rows jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  if not exists (select 1 from public.mf_positions where household_id = p_household and amfi_code = p_code) then
    raise exception 'none of this household''s funds is matched to that scheme';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then raise exception 'the prices must be a list'; end if;
  if jsonb_array_length(p_rows) > 5000 then raise exception 'too many prices in one call (5000 at most)'; end if;
  insert into public.mf_navs (amfi_code, nav_date, nav, source)
  select p_code, (r->>'nav_date')::date, (r->>'nav')::numeric, 'mfapi'
  from jsonb_array_elements(p_rows) r
  where (r->>'nav')::numeric > 0
  on conflict (amfi_code, nav_date) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.store_scheme_navs(uuid, text, jsonb) from public;
grant execute on function public.store_scheme_navs(uuid, text, jsonb) to authenticated;
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261027000180', 'price_source');
end
$fwos_step$;

-- 20261028000200_money_moves.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261028000200') then return; end if;
  raise notice 'applying 20261028000200_money_moves.sql';
  execute $fwos_sql$
-- Confirmed money movements: the input of the capital and earnings ledger (core capital.ts) and of the savings estimates.
--
-- One row is one sum that moved on one day, from a holding to another, into the family from outside, or out of it:
--  - from_asset_id null: the money came from outside the family's accounts (salary, a gift received, the sale of something not tracked);
--  - to_asset_id null: it left the family's accounts (spent, given, taken out);
--  - both set: a transfer between the family's own holdings (savings to a new deposit, maturity proceeds to a savings account). A transfer
--    never changes the family's own money put in, and never counts as profit.
-- kind says what it was, so the ledger can tell maturity proceeds (fd_proceeds), the funding of a new deposit (fd_funding), interest a
-- payout deposit paid to an account (interest_payout), outside money (contribution / withdrawal), income, fees, taxes and an
-- adjustment you classified after a balance did not match the estimate. Only status 'confirmed' rows are used in any figure; a
-- 'suggested' row is the app's proposal waiting for your approval, and 'rejected' keeps a refused one so it is not proposed again.
-- idem_key makes a write repeatable: writing the same movement twice (a double click, a re-run job) changes nothing.
create table public.money_moves (
  id            uuid primary key default gen_random_uuid(),
  household_id  uuid not null references public.households on delete cascade,
  moved_on      date not null,
  amount        numeric(18,2) not null check (amount > 0),
  currency      text not null default 'INR' check (currency ~ '^[A-Z]{3}$'),
  from_asset_id uuid,
  to_asset_id   uuid,
  kind          text not null check (kind in ('contribution', 'withdrawal', 'transfer', 'fd_proceeds', 'fd_funding', 'interest_payout', 'income', 'fee', 'tax', 'adjustment')),
  status        text not null default 'confirmed' check (status in ('confirmed', 'suggested', 'rejected')),
  source        text not null default 'manual' check (source in ('manual', 'suggested', 'email', 'statement', 'rule', 'import')),
  note          text check (note is null or length(note) <= 300),
  idem_key      text check (idem_key is null or length(idem_key) between 1 and 200),
  created_at    timestamptz not null default now(),
  created_by    uuid default auth.uid(),
  check (from_asset_id is not null or to_asset_id is not null),
  check (from_asset_id is distinct from to_asset_id),
  unique (household_id, idem_key),
  foreign key (from_asset_id, household_id) references public.assets (id, household_id) on delete cascade,
  foreign key (to_asset_id, household_id) references public.assets (id, household_id) on delete cascade
);
create index money_moves_from_idx on public.money_moves (household_id, from_asset_id, moved_on);
create index money_moves_to_idx on public.money_moves (household_id, to_asset_id, moved_on);
create index money_moves_on_idx on public.money_moves (household_id, moved_on);

alter table public.money_moves enable row level security;
create policy money_moves_all on public.money_moves for all using (public.is_member(household_id)) with check (public.is_member(household_id));
revoke all on public.money_moves from anon, authenticated;
grant select, insert, update, delete on public.money_moves to authenticated;
create trigger audit_money_moves after insert or update or delete on public.money_moves for each row execute function public.audit_row();

-- How a bank applies its savings slabs: the whole balance at the rate of the slab it falls in, or each part of the balance at its own
-- slab's rate. Empty: the household's setting (Settings > Estimates).
alter table public.institutions
  add column savings_slab_method text check (savings_slab_method is null or savings_slab_method in ('whole', 'incremental'));

-- The history of an account's own interest rate, so a change applies from its effective date and never rewrites the past. Written by a
-- trigger whenever the rate on an account changes (the day of the change is its effective date); the app reads it as rate steps.
create table public.asset_rate_history (
  id            bigint generated always as identity primary key,
  household_id  uuid not null,
  asset_id      uuid not null,
  effective_on  date not null default current_date,
  old_rate      numeric(9,6),
  new_rate      numeric(9,6),
  created_at    timestamptz not null default now(),
  foreign key (asset_id, household_id) references public.assets (id, household_id) on delete cascade
);
create index asset_rate_history_idx on public.asset_rate_history (household_id, asset_id, effective_on);

create function public.assets_rate_history() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.interest_rate is distinct from old.interest_rate then
    insert into public.asset_rate_history (household_id, asset_id, effective_on, old_rate, new_rate)
    values (new.household_id, new.id, current_date, old.interest_rate, new.interest_rate);
  end if;
  return new;
end $$;
create trigger assets_rate_history after update of interest_rate on public.assets
  for each row execute function public.assets_rate_history();

alter table public.asset_rate_history enable row level security;
create policy asset_rate_history_read on public.asset_rate_history for select using (public.is_member(household_id));
revoke all on public.asset_rate_history from anon, authenticated;
grant select on public.asset_rate_history to authenticated;
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261028000200', 'money_moves');
end
$fwos_step$;

-- 20261028000300_fund_line_kinds.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261028000300') then return; end if;
  raise notice 'applying 20261028000300_fund_line_kinds.sql';
  execute $fwos_sql$
-- Fund statement lines: an IDCW (dividend) paid out in cash is its own kind (no units; money to the holder), and the CAMS short form
-- of a SIP instalment, "Sys. Investment (12/120)", which was read as "other", is a SIP. Its stored reference carries the kind, so it is
-- rewritten too: the next import of the same statement then finds these lines by reference and adds nothing twice.
alter table public.mf_transactions drop constraint if exists mf_transactions_kind_check;
alter table public.mf_transactions add constraint mf_transactions_kind_check
  check (kind in ('purchase', 'sip', 'switch_in', 'dividend_reinvest', 'dividend_payout', 'bonus', 'redeem', 'switch_out', 'other'));

update public.mf_transactions
   set kind = 'sip',
       source_ref = replace(source_ref, '|other|', '|sip|')
 where kind = 'other'
   and units > 0
   and description ~* '^\s*sys\.?\s*invest';
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261028000300', 'fund_line_kinds');
end
$fwos_step$;

-- 20261028000400_bank_statements.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261028000400') then return; end if;
  raise notice 'applying 20261028000400_bank_statements.sql';
  execute $fwos_sql$
-- Bank statements read line by line (Import > Bank statement; Explain movements > Bank statements).
--
-- bank_statements: one row per file you imported for one account: the days it covers, the balances before and after, how it was
-- read and how many lines did not follow the running balance. Deleting it removes its lines.
-- statement_lines: one row per transaction line, kept only as far as the figures need it: the date, the signed amount (+ in, − out),
-- the balance after it and the narration with long numbers already cut to their last four digits. line_key (date, amount, balance and
-- the line's place among identical ones) makes an overlapping statement add nothing twice. answer is what you said a line was when no
-- rule could place it. The class of every line is worked out again each time from the rules (core statement-classify.ts), so a better
-- rule or a new deposit on file re-sorts old lines without touching them.
-- No audit trigger on the lines: ten years are thousands of rows, and the audit log would copy every narration.
create table public.bank_statements (
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households on delete cascade,
  asset_id     uuid not null,
  from_on      date not null,
  to_on        date not null check (to_on >= from_on),
  opening      numeric(18,2),
  closing      numeric(18,2),
  line_count   integer not null check (line_count >= 0),
  layout       text not null check (layout in ('debit-credit', 'amount-drcr', 'balance-moves')),
  breaks       integer not null default 0 check (breaks >= 0),
  file_label   text check (file_label is null or length(file_label) <= 120),
  uploaded_at  timestamptz not null default now(),
  created_by   uuid default auth.uid(),
  foreign key (asset_id, household_id) references public.assets (id, household_id) on delete cascade
);
create index bank_statements_asset_idx on public.bank_statements (household_id, asset_id, from_on);

create table public.statement_lines (
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households on delete cascade,
  statement_id uuid not null references public.bank_statements on delete cascade,
  asset_id     uuid not null,
  txn_on       date not null,
  amount       numeric(18,2) not null check (amount <> 0),
  balance      numeric(18,2),
  narration    text not null check (length(narration) <= 200),
  line_key     text not null check (length(line_key) between 8 and 120),
  answer       text check (answer is null or answer in ('outside', 'own', 'income', 'rent', 'out')),
  unique (household_id, asset_id, line_key),
  foreign key (asset_id, household_id) references public.assets (id, household_id) on delete cascade
);
create index statement_lines_on_idx on public.statement_lines (household_id, txn_on);

alter table public.bank_statements enable row level security;
alter table public.statement_lines enable row level security;
create policy bank_statements_all on public.bank_statements for all using (public.is_member(household_id)) with check (public.is_member(household_id));
create policy statement_lines_all on public.statement_lines for all using (public.is_member(household_id)) with check (public.is_member(household_id));
revoke all on public.bank_statements, public.statement_lines from anon, authenticated;
grant select, insert, update, delete on public.bank_statements, public.statement_lines to authenticated;
create trigger audit_bank_statements after insert or update or delete on public.bank_statements for each row execute function public.audit_row();
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261028000400', 'bank_statements');
end
$fwos_step$;

-- 20261028000500_account_opened.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261028000500') then return; end if;
  raise notice 'applying 20261028000500_account_opened.sql';
  execute $fwos_sql$
-- When an account was opened, as far as the records tell. opened_on is the latest day it can have been opened (the first record that
-- has it); opened_after, when known, is the last day it was certainly not open yet (a record of that day does not list it). Both empty:
-- not known. The money trail never takes money from an account before it was open.
alter table public.assets
  add column opened_on    date,
  add column opened_after date,
  add column opened_note  text check (opened_note is null or length(opened_note) <= 200),
  add constraint assets_opened_order check (opened_after is null or opened_on is null or opened_after < opened_on);
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261028000500', 'account_opened');
end
$fwos_step$;

-- 20261028000600_backfill_by_jobs.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261028000600') then return; end if;
  raise notice 'applying 20261028000600_backfill_by_jobs.sql';
  execute $fwos_sql$
-- The net-worth history can also be rebuilt by the household's own scheduled and by-hand jobs (they run as the service role, with no
-- signed-in person), for example after old diary notes are imported. Members keep the same rights; nobody else gains any.
create or replace function public.backfill_snapshots(p_household uuid, p jsonb)
returns int language plpgsql as $$
declare
  item jsonb;
  n int := 0;
  got int;
begin
  if not (public.is_member(p_household) or current_user = 'service_role') then raise exception 'not a member of this household'; end if;
  if jsonb_typeof(p) is distinct from 'array' then raise exception 'expected an array of snapshots'; end if;
  for item in select * from jsonb_array_elements(p) loop
    if (item->>'takenOn')::date >= current_date then raise exception 'a rebuilt snapshot must be for a day before today'; end if;
    insert into public.snapshots (household_id, taken_on, total, investable, by_owner, by_liquidity, by_type, components, basis,
                                  counted, excluded, latest_recorded_as_of, status, source)
    values (p_household, (item->>'takenOn')::date, (item->>'total')::numeric, (item->>'investable')::numeric,
            coalesce(item->'byOwner', '{}'), coalesce(item->'byLiquidity', '{}'), coalesce(item->'byType', '{}'),
            coalesce(item->'components', '{}'), coalesce(item->'basis', '{}'),
            coalesce((item->>'counted')::int, 0), coalesce((item->>'excluded')::int, 0),
            (item->>'latestRecordedAsOf')::date, item->>'status', 'rebuilt')
    on conflict (household_id, taken_on) do update set
      total = excluded.total, investable = excluded.investable, by_owner = excluded.by_owner, by_liquidity = excluded.by_liquidity,
      by_type = excluded.by_type, components = excluded.components, basis = excluded.basis, counted = excluded.counted,
      excluded = excluded.excluded, latest_recorded_as_of = excluded.latest_recorded_as_of, status = excluded.status,
      created_by = auth.uid(), created_at = now()
    where public.snapshots.source = 'rebuilt';
    get diagnostics got = row_count;
    n := n + got;
  end loop;
  return n;
end $$;
grant execute on function public.backfill_snapshots(uuid, jsonb) to service_role;
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261028000600', 'backfill_by_jobs');
end
$fwos_step$;

-- 20261028000700_remittances.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261028000700') then return; end if;
  raise notice 'applying 20261028000700_remittances.sql';
  execute $fwos_sql$
-- Money sent from Singapore to the Indian accounts (Wise transfers): the root of the money trail. One row per transfer: when it arrived,
-- the rupees received, and (when known) the Singapore dollars sent and the fee. from_asset_id is the Singapore account it left; to_asset_id
-- the Indian account it reached, with how that is known (to_basis): 'statement' (the credit is in the account's statement), 'balances'
-- (worked out from the balances recorded before and after), 'only_open' (the only one of the accounts it could have gone to that was open),
-- 'person' (you said so), or empty while it cannot be told. The movement the ledger uses is written from it (money_moves, idem key wise:...).
create table public.remittances (
  id            uuid primary key default gen_random_uuid(),
  household_id  uuid not null references public.households on delete cascade,
  provider      text not null default 'wise' check (provider in ('wise', 'bank', 'other')),
  provider_ref  text check (provider_ref is null or length(provider_ref) <= 60),
  sent_at       timestamptz,
  received_on   date not null,
  amount_inr    numeric(18,2) not null check (amount_inr > 0),
  amount_fx     numeric(18,2) check (amount_fx is null or amount_fx > 0),
  currency_fx   char(3) check (currency_fx is null or currency_fx ~ '^[A-Z]{3}$'),
  fee_fx        numeric(18,2) check (fee_fx is null or fee_fx >= 0),
  from_asset_id uuid,
  to_asset_id   uuid,
  to_basis      text check (to_basis is null or to_basis in ('statement', 'balances', 'only_open', 'person')),
  to_note       text check (to_note is null or length(to_note) <= 300),
  idem_key      text not null check (length(idem_key) between 1 and 120),
  created_at    timestamptz not null default now(),
  unique (household_id, idem_key),
  check ((to_asset_id is null) = (to_basis is null)),
  foreign key (from_asset_id, household_id) references public.assets (id, household_id) on delete set null (from_asset_id),
  foreign key (to_asset_id, household_id) references public.assets (id, household_id) on delete set null (to_asset_id)
);
create index remittances_on_idx on public.remittances (household_id, received_on);
alter table public.remittances enable row level security;
create policy remittances_all on public.remittances for all using (public.is_member(household_id)) with check (public.is_member(household_id));
revoke all on public.remittances from anon, authenticated;
grant select, insert, update, delete on public.remittances to authenticated;
create trigger audit_remittances after insert or update or delete on public.remittances for each row execute function public.audit_row();
-- when the account a transfer reached is removed, how it was known goes with it
create function public.remittances_clear_basis() returns trigger language plpgsql as $$
begin
  if new.to_asset_id is null then new.to_basis := null; new.to_note := null; end if;
  return new;
end $$;
create trigger remittances_clear_basis before insert or update on public.remittances
  for each row execute function public.remittances_clear_basis();
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261028000700', 'remittances');
end
$fwos_step$;

-- 20261028000800_remittance_candidates.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261028000800') then return; end if;
  raise notice 'applying 20261028000800_remittance_candidates.sql';
  execute $fwos_sql$
-- The Indian accounts a transfer from Singapore can have gone to (the accounts it is sent to), so a bank statement that covers the day
-- and does not show it rules that account out, and the trail can name the others.
alter table public.remittances add column candidate_asset_ids uuid[] not null default '{}';
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261028000800', 'remittance_candidates');
end
$fwos_step$;

-- 20261029000100_task_source_key.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261029000100') then return; end if;
  raise notice 'applying 20261029000100_task_source_key.sql';
  execute $fwos_sql$
-- A task the app keeps itself (what is still needed from you): its key, so the daily job finds it again, refreshes its words and
-- closes it once what it asks for has arrived. Tasks you add by hand have none.
alter table public.tasks add column source_key text;
create unique index tasks_source_key on public.tasks (household_id, source_key) where source_key is not null;
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261029000100', 'task_source_key');
end
$fwos_step$;

-- 20261029000200_asset_status_merged.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261029000200') then return; end if;
  raise notice 'applying 20261029000200_asset_status_merged.sql';
  execute $fwos_sql$
-- A record joined into another (the same holding entered twice): kept as history, counted on no day.
alter table public.assets drop constraint if exists assets_status_check;
alter table public.assets add constraint assets_status_check
  check (status in ('active','matured','matured_unconfirmed','renewed','closed','stopped','gifted','merged'));
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261029000200', 'asset_status_merged');
end
$fwos_step$;

-- 20261029000300_fund_edits.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261029000300') then return; end if;
  raise notice 'applying 20261029000300_fund_edits.sql';
  execute $fwos_sql$
-- Fund edits by hand (docs/USER-GUIDE.md, "Changing a fund"):
--  1. edit_fund_transaction / delete_fund_transaction: correct or remove a line. The fund's unit count and amount invested move with it,
--     exactly undoing what the line had done. A line from a fund statement (source 'cas') is never edited (the next statement would put it
--     back as it was): it can be deleted, and the next statement that covers it brings it back. An estimated SIP instalment follows the
--     SIP plan and is changed through the SIP, not line by line. Every edit and delete is logged (audit_events), as is every line typed in.
--  2. schedule_sip / remove_sip_change: change, stop or pause a SIP from any date, with an optional date it starts again. The dated
--     history (mf_sip_changes) decides every instalment; the fund's own "SIP a month" follows the change in force today
--     (sync_sip_positions, also run by the daily job so a pause ends by itself).
--  3. add_fund_transaction learns "sell everything": the sale is for every unit held on its date, and the fund is closed with its SIP
--     stopped from that day.
--  4. mf_positions.sip_from_asset_id: the savings account a SIP is paid from, so its estimated balance goes down on each instalment date.

-- 4 ------------------------------------------------------------------------------------------------------------------------------
alter table public.mf_positions
  add column sip_from_asset_id uuid,
  add constraint mf_positions_sip_from_fk foreign key (sip_from_asset_id, household_id)
    references public.assets (id, household_id) on delete set null (sip_from_asset_id);

-- 1 ------------------------------------------------------------------------------------------------------------------------------
-- the logs: a line typed in, a line changed (its date, kind or figures), a line removed. Statement imports and the estimates the daily
-- job keeps are not logged line by line (they add and drop hundreds).
create trigger audit_mf_transactions_manual after insert on public.mf_transactions
  for each row when (new.source = 'manual') execute function public.audit_row();
create trigger audit_mf_transactions_edit after update on public.mf_transactions
  for each row when ((old.txn_on, old.kind, old.amount, old.units, old.nav) is distinct from (new.txn_on, new.kind, new.amount, new.units, new.nav))
  execute function public.audit_row();
create trigger audit_mf_transactions_delete after delete on public.mf_transactions
  for each row when (old.source <> 'estimate') execute function public.audit_row();

-- What a line did to the fund's units and amount invested, undone: buys come off, a sale's units and their cost go back. A sale took
-- the same share of the cost as of the units, so the cost per unit after it is the cost per unit it sold at (exact when units are known).
create function public.fund_line_undo(p_units numeric, p_invested numeric, p_kind text, p_amount numeric, p_line_units numeric)
returns numeric[] language plpgsql immutable as $$
declare v_units numeric := p_units; v_inv numeric := coalesce(p_invested, 0);
begin
  if v_units is not null then v_units := v_units - p_line_units; end if;
  if p_kind in ('purchase', 'sip', 'switch_in') then
    v_inv := greatest(0, v_inv - abs(p_amount));
  elsif p_kind in ('redeem', 'switch_out') and p_units is not null and p_units > 0 then
    v_inv := v_inv + (v_inv / p_units) * abs(p_line_units);
  end if;
  return array[v_units, v_inv];
end $$;

-- What a line does to the units and amount invested (the same rule as add_fund_transaction).
create function public.fund_line_apply(p_units numeric, p_invested numeric, p_kind text, p_amount numeric, p_line_units numeric)
returns numeric[] language plpgsql immutable as $$
declare v_units numeric := p_units; v_inv numeric := coalesce(p_invested, 0); v_sell boolean := p_kind in ('redeem', 'switch_out');
begin
  if v_sell and p_units is not null and abs(p_line_units) > p_units + 0.0001 then raise exception 'selling more units than are held'; end if;
  if v_sell then
    v_inv := case when coalesce(p_units, 0) > 0 then greatest(0, v_inv - v_inv * least(1, abs(p_line_units) / p_units)) else v_inv end;
  elsif p_kind in ('purchase', 'sip', 'switch_in') then
    v_inv := v_inv + abs(p_amount);
  end if;
  if v_units is not null then v_units := greatest(0, v_units + p_line_units); end if;
  return array[v_units, v_inv];
end $$;

create function public.edit_fund_transaction(p_household uuid, p_id uuid, p jsonb)
returns jsonb language plpgsql as $$
declare
  t public.mf_transactions%rowtype; pos public.mf_positions%rowtype; v numeric[];
  v_kind text := p->>'kind'; v_date date := (p->>'date')::date; v_amount numeric := abs((p->>'amount')::numeric);
  v_nav numeric := nullif(p->>'nav', '')::numeric; v_units numeric := abs(nullif(p->>'units', '')::numeric); v_sell boolean;
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  select * into t from public.mf_transactions where id = p_id and household_id = p_household and superseded_on is null;
  if not found then raise exception 'unknown transaction'; end if;
  if t.source = 'cas' then raise exception 'a line from a fund statement cannot be changed: the next statement would put it back. Delete it if it is wrong'; end if;
  if t.source = 'estimate' then raise exception 'an estimated SIP instalment follows the SIP plan: change the SIP instead'; end if;
  if v_kind not in ('purchase', 'sip', 'redeem', 'switch_in', 'switch_out', 'dividend_reinvest', 'bonus') then raise exception 'unknown kind'; end if;
  if v_date is null or v_date > current_date then raise exception 'the date must be today or earlier'; end if;
  if v_amount is null or v_amount <= 0 then raise exception 'an amount is needed'; end if;
  if v_nav is not null and v_nav <= 0 then raise exception 'price must be above zero'; end if;
  if v_units is null and v_nav is not null then v_units := round(v_amount / v_nav, 4); end if;
  if v_units is null or v_units <= 0 then raise exception 'units or a price are needed'; end if;
  v_sell := v_kind in ('redeem', 'switch_out');
  select * into pos from public.mf_positions where asset_id = t.asset_id for update;
  v := public.fund_line_undo(pos.units, pos.invested, t.kind, t.amount, t.units);
  v := public.fund_line_apply(v[1], v[2], v_kind, v_amount, case when v_sell then -v_units else v_units end);
  update public.mf_transactions set
    txn_on = v_date, kind = v_kind, amount = case when v_sell then -v_amount else v_amount end,
    units = case when v_sell then -v_units else v_units end, nav = v_nav, balance_units = null,
    source = 'manual', description = 'Entered by hand (corrected)'
  where id = p_id;
  update public.mf_positions set units = v[1], invested = round(v[2], 2) where asset_id = t.asset_id;
  return jsonb_build_object('units', v[1], 'invested', round(v[2], 2));
end $$;
revoke all on function public.edit_fund_transaction(uuid, uuid, jsonb) from public, anon;
grant execute on function public.edit_fund_transaction(uuid, uuid, jsonb) to authenticated;

create function public.delete_fund_transaction(p_household uuid, p_id uuid)
returns jsonb language plpgsql as $$
declare t public.mf_transactions%rowtype; pos public.mf_positions%rowtype; v numeric[];
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  select * into t from public.mf_transactions where id = p_id and household_id = p_household and superseded_on is null;
  if not found then raise exception 'unknown transaction'; end if;
  if t.source = 'estimate' then raise exception 'an estimated SIP instalment follows the SIP plan: stop or change the SIP instead'; end if;
  select * into pos from public.mf_positions where asset_id = t.asset_id for update;
  v := public.fund_line_undo(pos.units, pos.invested, t.kind, t.amount, t.units);
  if v[1] is not null and v[1] < -0.0001 then raise exception 'removing this line would leave fewer than no units'; end if;
  delete from public.mf_transactions where id = p_id;
  update public.mf_positions set units = case when v[1] is null then null else greatest(0, v[1]) end, invested = round(v[2], 2)
    where asset_id = t.asset_id;
  return jsonb_build_object('units', v[1], 'invested', round(v[2], 2), 'fromStatement', t.source = 'cas');
end $$;
revoke all on function public.delete_fund_transaction(uuid, uuid) from public, anon;
grant execute on function public.delete_fund_transaction(uuid, uuid) to authenticated;

-- 2 ------------------------------------------------------------------------------------------------------------------------------
-- the dated schedule decides; the position's own amount and stopped flag only mirror the change in force today, so they are set without
-- writing another change (app.sip_schedule_sync)
create or replace function public.record_sip_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_old numeric := public.sip_effective(old.sip_monthly, old.sip_stopped);
  v_new numeric := public.sip_effective(new.sip_monthly, new.sip_stopped);
  v_on date := coalesce(nullif(current_setting('app.sip_effective_on', true), '')::date, current_date);
begin
  if coalesce(current_setting('app.sip_schedule_sync', true), '') = '1' then return new; end if;
  if v_old = v_new then return new; end if;
  if not exists (select 1 from public.mf_sip_changes where asset_id = new.asset_id) and v_old > 0 and old.started_on is not null then
    insert into public.mf_sip_changes (household_id, asset_id, effective_on, monthly)
      values (new.household_id, new.asset_id, old.started_on, v_old) on conflict do nothing;
  end if;
  insert into public.mf_sip_changes (household_id, asset_id, effective_on, monthly)
    values (new.household_id, new.asset_id, v_on, v_new)
    on conflict (asset_id, effective_on) do update set monthly = excluded.monthly;
  return new;
end $$;

-- the position mirrors the change in force today; p_asset null = every fund with a schedule (the daily job). Row-level security applies
-- to the caller, so a member only ever touches their own household's funds.
create function public.sync_sip_positions(p_asset uuid default null)
returns integer language plpgsql as $$
declare n integer;
begin
  perform set_config('app.sip_schedule_sync', '1', true);
  update public.mf_positions p set
    sip_monthly = case when c.monthly > 0 then c.monthly else p.sip_monthly end,
    sip_stopped = (c.monthly = 0)
  from (
    select distinct on (asset_id) asset_id, monthly from public.mf_sip_changes
    where effective_on <= current_date and (p_asset is null or asset_id = p_asset)
    order by asset_id, effective_on desc
  ) c
  where p.asset_id = c.asset_id
    and (p.sip_stopped is distinct from (c.monthly = 0) or (c.monthly > 0 and p.sip_monthly is distinct from c.monthly));
  get diagnostics n = row_count;
  perform set_config('app.sip_schedule_sync', '', true);
  return n;
end $$;
revoke all on function public.sync_sip_positions(uuid) from public, anon;
grant execute on function public.sync_sip_positions(uuid) to authenticated, service_role;

-- Change (p_monthly > 0) or stop (0) a SIP from p_from. With p_resume_on it is a pause: stopped from p_from, then back from p_resume_on
-- at the amount that ran just before the pause; any change dated inside the pause is replaced by it.
create function public.schedule_sip(p_household uuid, p_asset uuid, p_from date, p_monthly numeric, p_resume_on date default null)
returns jsonb language plpgsql as $$
declare pos public.mf_positions%rowtype; v_before numeric;
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  if p_from is null then raise exception 'the date the change applies from is needed'; end if;
  if p_monthly is null or p_monthly < 0 then raise exception 'the SIP amount must be zero or more'; end if;
  if p_from > current_date + 730 or (p_resume_on is not null and p_resume_on > current_date + 730) then raise exception 'date too far ahead (two years at most)'; end if;
  select * into pos from public.mf_positions where asset_id = p_asset and household_id = p_household for update;
  if not found then raise exception 'unknown fund'; end if;
  if pos.started_on is not null and p_from < pos.started_on then raise exception 'the date is before the SIP started'; end if;
  -- the first dated change also writes the amount that ran before it, from the day the SIP started
  if not exists (select 1 from public.mf_sip_changes where asset_id = p_asset) and pos.started_on is not null
     and public.sip_effective(pos.sip_monthly, pos.sip_stopped) > 0 and pos.started_on < p_from then
    insert into public.mf_sip_changes (household_id, asset_id, effective_on, monthly)
      values (p_household, p_asset, pos.started_on, public.sip_effective(pos.sip_monthly, pos.sip_stopped)) on conflict do nothing;
  end if;
  select monthly into v_before from public.mf_sip_changes where asset_id = p_asset and effective_on < p_from
    order by effective_on desc limit 1;
  v_before := coalesce(v_before, case when coalesce(pos.sip_monthly, 0) > 0 then pos.sip_monthly end);
  if p_resume_on is not null then
    if p_monthly <> 0 then raise exception 'a pause stops the SIP: leave the amount at zero'; end if;
    if p_resume_on <= p_from then raise exception 'the SIP must start again after the pause begins'; end if;
    if coalesce(v_before, 0) <= 0 then raise exception 'there is no running SIP amount to start again'; end if;
    delete from public.mf_sip_changes where asset_id = p_asset and effective_on > p_from and effective_on < p_resume_on;
    insert into public.mf_sip_changes (household_id, asset_id, effective_on, monthly) values (p_household, p_asset, p_resume_on, v_before)
      on conflict (asset_id, effective_on) do update set monthly = excluded.monthly;
  end if;
  insert into public.mf_sip_changes (household_id, asset_id, effective_on, monthly) values (p_household, p_asset, p_from, p_monthly)
    on conflict (asset_id, effective_on) do update set monthly = excluded.monthly;
  perform public.sync_sip_positions(p_asset);
  return jsonb_build_object('from', p_from, 'monthly', p_monthly, 'resumeOn', p_resume_on, 'resumeAmount', case when p_resume_on is not null then v_before end);
end $$;
revoke all on function public.schedule_sip(uuid, uuid, date, numeric, date) from public, anon;
grant execute on function public.schedule_sip(uuid, uuid, date, numeric, date) to authenticated;

-- Take back one dated change (a change entered by mistake, or a planned one no longer wanted). The first entry (the amount the SIP
-- started at) is kept while other changes depend on it.
create function public.remove_sip_change(p_household uuid, p_asset uuid, p_on date)
returns void language plpgsql as $$
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  if not exists (select 1 from public.mf_positions where asset_id = p_asset and household_id = p_household) then raise exception 'unknown fund'; end if;
  if (select min(effective_on) from public.mf_sip_changes where asset_id = p_asset) = p_on
     and (select count(*) from public.mf_sip_changes where asset_id = p_asset) > 1 then
    raise exception 'this is the amount the SIP started at; change it instead of removing it';
  end if;
  delete from public.mf_sip_changes where asset_id = p_asset and household_id = p_household and effective_on = p_on;
  if not found then raise exception 'no change on that date'; end if;
  perform public.sync_sip_positions(p_asset);
end $$;
revoke all on function public.remove_sip_change(uuid, uuid, date) from public, anon;
grant execute on function public.remove_sip_change(uuid, uuid, date) to authenticated;

-- 3 ------------------------------------------------------------------------------------------------------------------------------
-- p: { date, kind, amount, units?, nav?, all? }. With all = true on a sale, the units are every unit held on the date (the lines up to
-- it when the fund has lines, else the recorded count), and the fund is closed with its SIP stopped from that day.
create or replace function public.add_fund_transaction(p_household uuid, p_asset uuid, p jsonb)
returns jsonb language plpgsql as $$
declare
  a public.assets%rowtype; pos public.mf_positions%rowtype;
  v_kind text := p->>'kind'; v_date date := (p->>'date')::date; v_amount numeric := abs((p->>'amount')::numeric);
  v_nav numeric := nullif(p->>'nav', '')::numeric; v_units numeric := abs(nullif(p->>'units', '')::numeric);
  v_all boolean := coalesce((p->>'all')::boolean, false);
  v_sell boolean; v_before numeric; v_new_units numeric; v_new_inv numeric; v_lines numeric; v_has_lines boolean;
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  select * into a from public.assets where id = p_asset and household_id = p_household and type = 'mutual_fund';
  if not found then raise exception 'unknown fund'; end if;
  select * into pos from public.mf_positions where asset_id = p_asset;
  if v_kind not in ('purchase', 'sip', 'redeem', 'switch_in', 'switch_out', 'dividend_reinvest', 'bonus') then raise exception 'unknown kind'; end if;
  if v_date is null or v_date > current_date then raise exception 'the date must be today or earlier'; end if;
  if v_amount is null or v_amount <= 0 then raise exception 'an amount is needed'; end if;
  if v_nav is not null and v_nav <= 0 then raise exception 'price must be above zero'; end if;
  v_sell := v_kind in ('redeem', 'switch_out');
  if v_all then
    if not v_sell then raise exception 'only a sale can be for every unit'; end if;
    -- the real lines only: the estimates up to the sale are dropped as soon as a real line is written
    select count(*) > 0, coalesce(sum(units), 0) into v_has_lines, v_lines
      from public.mf_transactions where asset_id = p_asset and superseded_on is null and source <> 'estimate' and txn_on <= v_date;
    v_units := case when v_has_lines then round(v_lines, 4) else pos.units end;
    if v_units is null or v_units <= 0 then raise exception 'no units are held on that date to sell'; end if;
  end if;
  if v_units is null and v_nav is not null then v_units := round(v_amount / v_nav, 4); end if;
  if v_units is null or v_units <= 0 then raise exception 'units or a price are needed'; end if;
  v_before := pos.units;
  if v_sell and v_before is not null and not v_all and v_units > v_before + 0.0001 then raise exception 'selling more units than are held'; end if;
  insert into public.mf_transactions (household_id, asset_id, txn_on, kind, amount, units, nav, description, source, source_ref)
    values (p_household, p_asset, v_date, v_kind, case when v_sell then -v_amount else v_amount end, case when v_sell then -v_units else v_units end,
            coalesce(v_nav, round(v_amount / v_units, 4)), case when v_all then 'Entered by hand: every unit sold' else 'Entered by hand' end,
            'manual', 'manual:' || gen_random_uuid());
  if v_all then
    v_new_units := 0; v_new_inv := 0;
  else
    v_new_units := case when v_before is null then null else greatest(0, v_before + case when v_sell then -v_units else v_units end) end;
    v_new_inv := case
      when v_sell then case when coalesce(v_before, 0) > 0 then greatest(0, pos.invested - pos.invested * least(1, v_units / v_before)) else pos.invested end
      when v_kind in ('purchase', 'sip', 'switch_in') then pos.invested + v_amount
      else pos.invested end;
  end if;
  update public.mf_positions set units = v_new_units, units_as_of = case when v_new_units is not null then v_date else units_as_of end,
    invested = round(v_new_inv, 2) where asset_id = p_asset;
  if v_all then
    if public.sip_effective(pos.sip_monthly, pos.sip_stopped) > 0 or exists (select 1 from public.mf_sip_changes where asset_id = p_asset and effective_on > v_date) then
      delete from public.mf_sip_changes where asset_id = p_asset and effective_on > v_date;
      perform public.schedule_sip(p_household, p_asset, greatest(v_date, coalesce(pos.started_on, v_date)), 0, null);
    end if;
    update public.assets set status = 'closed' where id = p_asset and household_id = p_household;
  end if;
  return jsonb_build_object('units', v_new_units, 'invested', round(v_new_inv, 2), 'unitsKnown', v_before is not null, 'closed', v_all, 'unitsSold', v_units);
end $$;
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261029000300', 'fund_edits');
end
$fwos_step$;

-- 20261030000100_emergency_guide.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261030000100') then return; end if;
  raise notice 'applying 20261030000100_emergency_guide.sql';
  execute $fwos_sql$
-- The family handbook, made easier to act on (docs/USER-GUIDE.md, "Family handbook"):
--  1. assets.nominee_note: who is registered as nominee on an account, deposit or fund folio ("Rachna, 100%"), so each institution card
--     in the handbook can say it, and the "what's missing" meter can count the ones nobody has written down.
--  2. institutions.helpline: the phone number to call at a bank, fund house or insurer, shown on its card with a button that dials it.
--  3. emergency_progress: the steps the family ticks off ("Bank informed", "Death certificate collected"), shared by everyone who can
--     open the handbook. Anyone who may read the handbook may tick; nobody else sees the ticks.
--  4. emergency_access: the inactivity alert. When nobody from the household has used the portal for warn_days, the members get an
--     e-mail ("Are you all right? Sign in to postpone"); at inactive_days (the day the handbook opens to the family login) the people in
--     alert_contacts are told the portal exists and how to sign in. warned_at / alerted_at stop it repeating, and a member using the
--     portal again clears both.

-- 1 ------------------------------------------------------------------------------------------------------------------------------
alter table public.assets add column nominee_note text check (nominee_note is null or length(nominee_note) <= 200);

-- 2 ------------------------------------------------------------------------------------------------------------------------------
alter table public.institutions add column helpline text check (helpline is null or length(helpline) <= 60);

-- 3 ------------------------------------------------------------------------------------------------------------------------------
create table public.emergency_progress (
  household_id uuid not null references public.households on delete cascade,
  step_key     text not null check (length(step_key) between 1 and 120),
  done_by      uuid default auth.uid() references auth.users on delete set null,
  done_at      timestamptz not null default now(),
  primary key (household_id, step_key)
);
alter table public.emergency_progress enable row level security;
create policy eprogress_open on public.emergency_progress for all
  using (public.emergency_open(household_id)) with check (public.emergency_open(household_id));
revoke all on public.emergency_progress from anon, authenticated;
grant select, insert, delete on public.emergency_progress to authenticated;

-- 4 ------------------------------------------------------------------------------------------------------------------------------
alter table public.emergency_access
  add column warn_days      int not null default 20 check (warn_days between 3 and 365),
  -- [{ "name": "...", "email": "...", "phone": "..." }], at most a handful; members only (RLS on this table)
  add column alert_contacts jsonb not null default '[]'::jsonb check (jsonb_typeof(alert_contacts) = 'array'),
  add column warned_at      timestamptz,
  add column alerted_at     timestamptz;

-- a member using the portal again ends any warning or alert, so the next long absence starts afresh
create or replace function public.touch_member_activity(p_household uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member(p_household) then return; end if;
  insert into public.emergency_access (household_id, last_member_seen) values (p_household, now())
    on conflict (household_id) do update set last_member_seen = now(), warned_at = null, alerted_at = null
    where public.emergency_access.last_member_seen < now() - interval '1 hour'
       or public.emergency_access.warned_at is not null
       or public.emergency_access.alerted_at is not null;
end $$;
revoke all on function public.touch_member_activity(uuid) from public, anon;
grant execute on function public.touch_member_activity(uuid) to authenticated;

-- 5 ------------------------------------------------------------------------------------------------------------------------------
-- Telling the trusted people in order. alert_contacts is in priority order. At inactive_days the first person is told, with a link
-- "I have received this"; if they do not confirm, they are reminded `reminders` times, `remind_every_days` apart, and then the next
-- person is told the same way. The chain stops when anyone confirms, or when a member uses the portal again (a new absence starts a
-- new chain). The owner's warning carries a link "I'm fine" that postpones without signing in.
alter table public.emergency_access
  -- the owner is reminded from warn_days until the trusted people are told (inactive_days), this many days apart (1 = every day)
  add column warn_every_days     int not null default 1 check (warn_every_days between 1 and 14),
  add column remind_every_days   int not null default 2 check (remind_every_days between 1 and 14),
  add column reminders           int not null default 3 check (reminders between 0 and 10),
  add column postpone_token_hash text;

create table public.emergency_alert_log (
  household_id    uuid not null references public.households on delete cascade,
  -- last_member_seen when this absence's chain began: one chain per absence
  absence_from    timestamptz not null,
  -- position in alert_contacts (0 = first priority)
  contact_pos     int not null check (contact_pos between 0 and 19),
  sends           int not null default 0,
  first_sent_at   timestamptz,
  last_sent_at    timestamptz,
  token_hash      text not null,
  confirmed_at    timestamptz,
  primary key (household_id, absence_from, contact_pos)
);
alter table public.emergency_alert_log enable row level security;
-- members see who was told and who confirmed; nobody else, and only the daily job (service role) writes
create policy ealert_members_read on public.emergency_alert_log for select using (public.is_member(household_id));
revoke all on public.emergency_alert_log from anon, authenticated;
grant select on public.emergency_alert_log to authenticated;

-- "I have received this": the link in the message carries a random token; only its hash is stored. Works without signing in,
-- reveals nothing, and only marks that message as received.
create function public.confirm_emergency_alert(p_token text) returns boolean
language plpgsql security definer set search_path = public, extensions as $$
declare n int;
begin
  if p_token is null or length(p_token) < 32 then return false; end if;
  update public.emergency_alert_log set confirmed_at = coalesce(confirmed_at, now())
    where token_hash = encode(digest(p_token, 'sha256'), 'hex');
  get diagnostics n = row_count;
  return n > 0;
end $$;
revoke all on function public.confirm_emergency_alert(text) from public;
grant execute on function public.confirm_emergency_alert(text) to anon, authenticated;

-- "I'm fine": the link in the owner's warning postpones the alert as if a member had used the portal
create function public.postpone_emergency_alert(p_token text) returns boolean
language plpgsql security definer set search_path = public, extensions as $$
declare n int;
begin
  if p_token is null or length(p_token) < 32 then return false; end if;
  update public.emergency_access
    set last_member_seen = now(), warned_at = null, alerted_at = null, postpone_token_hash = null
    where postpone_token_hash = encode(digest(p_token, 'sha256'), 'hex');
  get diagnostics n = row_count;
  return n > 0;
end $$;
revoke all on function public.postpone_emergency_alert(text) from public;
grant execute on function public.postpone_emergency_alert(text) to anon, authenticated;
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261030000100', 'emergency_guide');
end
$fwos_step$;

-- 20261030000200_statement_rules.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261030000200') then return; end if;
  raise notice 'applying 20261030000200_statement_rules.sql';
  execute $fwos_sql$
-- Rules for bank statement lines (Explain movements > Bank statements > Rules): what you have said about a person or a word, kept so
-- every line that names them, past and future, is placed the same way without being asked again (core statement-classify.ts).
--   name:     the person as you write them, or the words a line carries ("Arjun", "Kishan Dhanveerlal / Sweta Kishankumar",
--             "autopay"); several spellings are joined with " / "
--   match:    'name' compares the bank's spelling of a name (vowels may differ, a name may be run together); 'words' looks for the
--             words as written
--   action:   own     money moved to or from one of your holdings (asset_id): a flat you bought, the account in Singapore
--             loan    money lent to, or paid back by, someone with a "Loan to …" record (asset_id); with interest, a small payment
--                     from them while money is owed is their interest
--             out     spending; outside: money from outside; income and rent: earnings
--   direction: which lines it is for: money in, money out, or both
-- Additive only: nothing existing changes. Members of the household read and write their own rules.
create table public.statement_rules (
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households on delete cascade,
  name         text not null check (length(trim(name)) between 2 and 160),
  match        text not null default 'name' check (match in ('name', 'words')),
  action       text not null check (action in ('own', 'loan', 'out', 'outside', 'income', 'rent')),
  asset_id     uuid references public.assets on delete cascade,
  direction    text not null default 'any' check (direction in ('in', 'out', 'any')),
  interest     boolean not null default false,
  note         text check (note is null or length(note) <= 300),
  created_by   uuid default auth.uid(),
  created_at   timestamptz not null default now(),
  check ((action in ('own', 'loan')) = (asset_id is not null))
);
create index statement_rules_household_idx on public.statement_rules (household_id);
alter table public.statement_rules enable row level security;
create policy statement_rules_all on public.statement_rules for all
  using (public.is_member(household_id)) with check (public.is_member(household_id));
revoke all on public.statement_rules from anon, authenticated;
grant select, insert, update, delete on public.statement_rules to authenticated;
create trigger audit_statement_rules after insert or update or delete on public.statement_rules
  for each row execute function public.audit_row();
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261030000200', 'statement_rules');
end
$fwos_step$;

-- 20261031000100_line_category.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261031000100') then return; end if;
  raise notice 'applying 20261031000100_line_category.sql';
  execute $fwos_sql$
-- What a bank statement line was spent on or came in as (food, travel, flights, a card bill, tax, a refund, salary …): the tag a
-- person gives a line, and the tag a rule gives every line it covers. The app guesses the rest from the merchant and the words
-- (core statement-categories.ts); a tag given here always wins over the guess. Additive only: nothing existing changes.
alter table public.statement_lines
  add column category text check (category is null or length(category) between 1 and 40);
alter table public.statement_rules
  add column category text check (category is null or length(category) between 1 and 40);
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261031000100', 'line_category');
end
$fwos_step$;

-- 20261102000100_bank_alert_templates.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261102000100') then return; end if;
  raise notice 'applying 20261102000100_bank_alert_templates.sql';
  execute $fwos_sql$
-- Bank alert formats you can change (Settings > Bank alert formats): the app ships with one format per bank alert it reads (ingest
-- alert-template.ts); a row here is either your changed copy of one of those (replaces = its id, so "Put back" deletes the row) or a
-- format you added for a bank. The inbox job reads the formats in force every run.
--   kind:     'balance' reads an alert's account, day and balance; 'payout' reads a deposit paid back (amount, account or deposit no.)
--   template: the bank's sentence with {account} {deposit} {amount} {balance} {date} {skip} for the parts that change
--   sample:   an e-mail in this format, to test the template against on the page
-- Additive only: nothing existing changes. Members of the household read and write their own formats.
create table public.bank_alert_templates (
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households on delete cascade,
  replaces     text check (replaces is null or replaces ~ '^[a-z0-9-]{2,60}$'),
  bank         text not null check (length(trim(bank)) between 2 and 60),
  kind         text not null check (kind in ('balance', 'payout')),
  name         text not null check (length(trim(name)) between 2 and 120),
  template     text not null check (length(template) between 8 and 2000),
  sample       text check (sample is null or length(sample) <= 8000),
  enabled      boolean not null default true,
  updated_at   timestamptz not null default now(),
  created_by   uuid default auth.uid(),
  created_at   timestamptz not null default now(),
  unique (household_id, replaces)
);
create index bank_alert_templates_household_idx on public.bank_alert_templates (household_id);
alter table public.bank_alert_templates enable row level security;
create policy bank_alert_templates_all on public.bank_alert_templates for all
  using (public.is_member(household_id)) with check (public.is_member(household_id));
revoke all on public.bank_alert_templates from anon, authenticated;
grant select, insert, update, delete on public.bank_alert_templates to authenticated;
create trigger audit_bank_alert_templates after insert or update or delete on public.bank_alert_templates
  for each row execute function public.audit_row();
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261102000100', 'bank_alert_templates');
end
$fwos_step$;

-- 20261103000100_statement_password_per_bank.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261103000100') then return; end if;
  raise notice 'applying 20261103000100_statement_password_per_bank.sql';
  execute $fwos_sql$
-- Statement passwords per bank and per person. Every bank picks its own password for the statement it e-mails, and it differs for
-- each person (name and date of birth, customer ID, ...), so a saved password now names the bank it is for. One password per bank per
-- person: saving again replaces it. A row with no bank is a password not tied to a bank (a fund statement whose password was not the
-- PAN), as before; those keep the limit of five per person. Still write-only: members save, replace and remove through the functions
-- below; nobody reads a password back through the app; only the service role (the mailbox scan) reads them to open a PDF.
-- Additive: existing rows stay as they are (no bank) and keep working.
alter table public.statement_passwords
  add column institution_id uuid references public.institutions on delete cascade;
-- the same password may serve two banks of one person (both use the date of birth): uniqueness is per bank, or per password when no bank
alter table public.statement_passwords drop constraint if exists statement_passwords_owner_id_password_key;
create unique index statement_passwords_bank_uidx
  on public.statement_passwords (owner_id, institution_id) where institution_id is not null;
create unique index statement_passwords_general_uidx
  on public.statement_passwords (owner_id, password) where institution_id is null;

-- A password not tied to a bank (unchanged behaviour: at most five per person, saving one twice keeps one).
create or replace function public.add_statement_password(p_household uuid, p_owner uuid, p_password text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  if not exists (select 1 from public.owners where id = p_owner and household_id = p_household) then raise exception 'unknown person'; end if;
  if p_password is null or length(p_password) not between 1 and 64 then raise exception 'the password must be 1 to 64 characters'; end if;
  insert into public.statement_passwords (household_id, owner_id, password) values (p_household, p_owner, p_password)
    on conflict (owner_id, password) where institution_id is null do nothing;
  delete from public.statement_passwords where id in (
    select id from public.statement_passwords where owner_id = p_owner and institution_id is null
    order by created_at desc, id offset 5);
end $$;

-- Removes the passwords of a person that are not tied to a bank (the per-bank ones are removed one by one).
create or replace function public.clear_statement_passwords(p_household uuid, p_owner uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  delete from public.statement_passwords
    where household_id = p_household and owner_id = p_owner and institution_id is null;
end $$;

-- How many passwords not tied to a bank each person has.
create or replace function public.statement_password_counts(p_household uuid)
returns table (owner_id uuid, saved integer) language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  return query select p.owner_id, count(*)::integer from public.statement_passwords p
    where p.household_id = p_household and p.institution_id is null group by p.owner_id;
end $$;

-- Saves (or replaces) the password one bank uses for one person's statements.
create function public.set_bank_statement_password(p_household uuid, p_owner uuid, p_institution uuid, p_password text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  if not exists (select 1 from public.owners where id = p_owner and household_id = p_household) then raise exception 'unknown person'; end if;
  if not exists (select 1 from public.institutions where id = p_institution and household_id = p_household) then raise exception 'unknown bank'; end if;
  if p_password is null or length(p_password) not between 1 and 64 then raise exception 'the password must be 1 to 64 characters'; end if;
  insert into public.statement_passwords (household_id, owner_id, institution_id, password)
    values (p_household, p_owner, p_institution, p_password)
    on conflict (owner_id, institution_id) where institution_id is not null
    do update set password = excluded.password, created_at = now();
end $$;
revoke all on function public.set_bank_statement_password(uuid, uuid, uuid, text) from public, anon;
grant execute on function public.set_bank_statement_password(uuid, uuid, uuid, text) to authenticated;

-- Removes the password one bank uses for one person.
create function public.remove_bank_statement_password(p_household uuid, p_owner uuid, p_institution uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  delete from public.statement_passwords
    where household_id = p_household and owner_id = p_owner and institution_id = p_institution;
end $$;
revoke all on function public.remove_bank_statement_password(uuid, uuid, uuid) from public, anon;
grant execute on function public.remove_bank_statement_password(uuid, uuid, uuid) to authenticated;

-- Which bank has a password saved for which person, and when: the only thing the app can learn about them (never the password).
create function public.bank_statement_passwords(p_household uuid)
returns table (owner_id uuid, institution_id uuid, saved_on date) language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  return query select p.owner_id, p.institution_id, (p.created_at at time zone 'Asia/Kolkata')::date
    from public.statement_passwords p where p.household_id = p_household and p.institution_id is not null;
end $$;
revoke all on function public.bank_statement_passwords(uuid) from public, anon;
grant execute on function public.bank_statement_passwords(uuid) to authenticated;
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261103000100', 'statement_password_per_bank');
end
$fwos_step$;

-- 20261103000200_statement_formats.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261103000200') then return; end if;
  raise notice 'applying 20261103000200_statement_formats.sql';
  execute $fwos_sql$
-- Statement formats you can change (Settings > Statement passwords > Statement formats): for one bank's PDF statement, the words that
-- mark it as that bank's, where its table of transactions starts and ends, the lines to leave out, the order of day and month in its
-- dates, and whether a narration runs on below or starts above its date line (ingest statement-format.ts). The statement reader uses
-- the first enabled format whose words all appear on the statement, else its standard rules. Members read and write their own.
-- Additive only: nothing existing changes.
create table public.statement_formats (
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households on delete cascade,
  bank         text not null check (length(trim(bank)) between 2 and 60),
  name         text not null check (length(trim(name)) between 2 and 120),
  identify     text[] not null default '{}' check (cardinality(identify) <= 12),
  table_start  text check (table_start is null or length(table_start) <= 200),
  table_end    text check (table_end is null or length(table_end) <= 200),
  skip         text[] not null default '{}' check (cardinality(skip) <= 12),
  date_order   text not null default 'dmy' check (date_order in ('dmy', 'mdy')),
  wrap         text not null default 'after' check (wrap in ('after', 'before')),
  sample       text check (sample is null or length(sample) <= 20000),
  enabled      boolean not null default true,
  updated_at   timestamptz not null default now(),
  created_by   uuid default auth.uid(),
  created_at   timestamptz not null default now()
);
create index statement_formats_household_idx on public.statement_formats (household_id);
alter table public.statement_formats enable row level security;
create policy statement_formats_all on public.statement_formats for all
  using (public.is_member(household_id)) with check (public.is_member(household_id));
revoke all on public.statement_formats from anon, authenticated;
grant select, insert, update, delete on public.statement_formats to authenticated;
create trigger audit_statement_formats after insert or update or delete on public.statement_formats
  for each row execute function public.audit_row();

-- A statement e-mail that could not be read keeps its layout with every digit masked (no amount, date or account number), so a
-- format can be made from it on the page.
alter table public.inbox_messages
  add column layout_text text check (layout_text is null or length(layout_text) <= 8000);
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261103000200', 'statement_formats');
end
$fwos_step$;

-- 20261103000300_statement_formats_builtin.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261103000300') then return; end if;
  raise notice 'applying 20261103000300_statement_formats_builtin.sql';
  execute $fwos_sql$
-- Statement formats the app ships with, one per bank (ingest statement-format-builtin.ts): a row here may now be your changed copy of
-- one of them (replaces = its id; "Put back" deletes the row). A narration may also be printed around its date line (wrap 'around':
-- the cell centred on it, as Yes Bank and IDFC FIRST print).
-- Additive only: nothing existing changes.
alter table public.statement_formats
  add column replaces text check (replaces is null or replaces ~ '^[a-z0-9-]{2,60}$');
create unique index statement_formats_replaces_idx
  on public.statement_formats (household_id, replaces) where replaces is not null;
alter table public.statement_formats drop constraint if exists statement_formats_wrap_check;
alter table public.statement_formats
  add constraint statement_formats_wrap_check check (wrap in ('after', 'before', 'around'));
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261103000300', 'statement_formats_builtin');
end
$fwos_step$;

-- 20261103000400_statement_formats_account_start.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261103000400') then return; end if;
  raise notice 'applying 20261103000400_statement_formats_account_start.sql';
  execute $fwos_sql$
-- A statement format may say where each account's part starts, for a PDF that carries several accounts of one customer (Equitas):
-- every part is then read on its own and saved on its own account. Additive only.
alter table public.statement_formats
  add column account_start text check (account_start is null or length(account_start) <= 200);
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261103000400', 'statement_formats_account_start');
end
$fwos_step$;

-- 20261103000500_fund_bank_sale.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261103000500') then return; end if;
  raise notice 'applying 20261103000500_fund_bank_sale.sql';
  execute $fwos_sql$
-- A fund sale seen in the bank before the fund statement (packages/core/src/fund-bank-sale.ts). A credit from a fund house that no
-- statement has yet is recorded at once as an estimated sale of the one fund it fits, so the fund's units, value, profit and the
-- net-worth history move on the day the money arrives, not a month later. The estimate is provisional (source 'bank'):
--  1. record_fund_bank_sale: in one step, the units held on the sale day (the count on file plus the lines after it), the SIP
--     instalments assumed up to that day kept with the sale (source 'bank', so they are not dropped while their units are in the
--     count), the sale line, and the fund's units, their date and the amount invested taken down in proportion. A line is recorded
--     once (its reference is the bank line's); a second call for it changes nothing.
--  2. undo_fund_bank_sale: the bank line an estimate came from is gone (a duplicate removed, a misread corrected): the sale is set
--     aside, never deleted, and the units and cost it took are given back while the fund's count is still the estimate's own.
--  3. A fund statement that covers the day replaces the estimate (it is provisional in the statement comparison) and sets the units
--     itself; the job then sets aside any estimate a statement covers (supersede_fund_lines), so nothing is counted twice.
--  4. Writing an estimated line no longer drops the assumed SIP instalments up to it: only a real line does.
--  5. mf_transactions.cost_out: the amount invested an estimated sale took off the fund, so undoing it gives exactly that back.

alter table public.mf_transactions add column if not exists cost_out numeric(18,2);

create or replace function public.drop_estimates_on_real() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.source not in ('estimate', 'bank') then
    delete from public.mf_transactions
      where asset_id = new.asset_id and source = 'estimate' and txn_on <= new.txn_on and superseded_on is null;
  end if;
  return new;
end $$;

create or replace function public.record_fund_bank_sale(
  p_household uuid, p_asset uuid, p_date date, p_amount numeric, p_nav numeric, p_units numeric, p_all boolean,
  p_ref text, p_note text
) returns jsonb language plpgsql set search_path = public as $$
declare
  pos public.mf_positions%rowtype;
  v_held numeric; v_units numeric; v_inv numeric; v_left numeric; v_counted boolean;
begin
  -- a signed-in person only for their own household; the daily job (service role) has no user
  if auth.uid() is not null and not public.is_member(p_household) then
    raise exception 'not a member of this household' using errcode = '42501';
  end if;
  if p_ref is null or p_ref !~ '^bank:' or length(p_ref) > 200 then raise exception 'a bank line reference is needed'; end if;
  if p_date is null or p_amount is null or p_amount <= 0 then raise exception 'a date and an amount are needed'; end if;
  if p_nav is null or p_nav <= 0 then raise exception 'a price is needed'; end if;
  perform 1 from public.assets where id = p_asset and household_id = p_household and type = 'mutual_fund';
  if not found then raise exception 'unknown fund'; end if;
  select * into pos from public.mf_positions where asset_id = p_asset and household_id = p_household for update;
  if not found then raise exception 'the fund has no position'; end if;
  -- made once: live or set aside, a sale from this bank line is never made again
  if exists (select 1 from public.mf_transactions where asset_id = p_asset and source_ref = p_ref) then
    return jsonb_build_object('recorded', false, 'reason', 'already recorded');
  end if;

  v_counted := pos.units is not null and pos.units_as_of is not null and pos.units_as_of <= p_date;
  select coalesce(case when v_counted then pos.units else 0 end, 0) + coalesce(sum(t.units), 0) into v_held
    from public.mf_transactions t
    where t.asset_id = p_asset and t.superseded_on is null and t.txn_on <= p_date
      and (not v_counted or t.txn_on > pos.units_as_of);
  v_held := round(v_held, 4);
  if pos.units_as_of is not null and pos.units_as_of > p_date then
    return jsonb_build_object('recorded', false, 'reason', 'a later unit count is on file');
  end if;
  if v_held <= 0 then return jsonb_build_object('recorded', false, 'reason', 'no units held on that day'); end if;
  v_units := case when coalesce(p_all, false) then v_held else least(round(abs(coalesce(p_units, p_amount / p_nav)), 4), v_held) end;
  if v_units <= 0 then return jsonb_build_object('recorded', false, 'reason', 'no units to sell'); end if;

  -- the instalments assumed up to the sale are in the count now: kept with the sale, and replaced with it by the statement
  update public.mf_transactions set source = 'bank'
    where asset_id = p_asset and source = 'estimate' and superseded_on is null and txn_on <= p_date;

  v_left := greatest(0, round(v_held - v_units, 4));
  v_inv := case when v_left = 0 then 0 else greatest(0, coalesce(pos.invested, 0) * (v_left / v_held)) end;
  insert into public.mf_transactions (household_id, asset_id, txn_on, kind, amount, units, nav, balance_units, description, source,
                                      source_ref, cost_out)
    values (p_household, p_asset, p_date, 'redeem', -round(p_amount, 2), -v_units, p_nav, null,
            left(coalesce(nullif(p_note, ''), 'Estimated from a bank credit, awaiting the fund statement'), 200), 'bank', p_ref,
            round(coalesce(pos.invested, 0) - v_inv, 2));
  update public.mf_positions set units = v_left, units_as_of = p_date, invested = round(v_inv, 2), provenance = 'bank'
    where asset_id = p_asset and household_id = p_household;
  return jsonb_build_object('recorded', true, 'held', v_held, 'units', v_units, 'left', v_left,
                            'invested', round(v_inv, 2), 'investedBefore', pos.invested);
end $$;
revoke all on function public.record_fund_bank_sale(uuid, uuid, date, numeric, numeric, numeric, boolean, text, text) from public, anon;
grant execute on function public.record_fund_bank_sale(uuid, uuid, date, numeric, numeric, numeric, boolean, text, text)
  to authenticated, service_role;

create or replace function public.undo_fund_bank_sale(p_household uuid, p_asset uuid, p_ref text, p_reason text)
returns jsonb language plpgsql set search_path = public as $$
declare
  pos public.mf_positions%rowtype; t public.mf_transactions%rowtype; v_units numeric; v_inv numeric; v_back boolean := false;
begin
  if auth.uid() is not null and not public.is_member(p_household) then
    raise exception 'not a member of this household' using errcode = '42501';
  end if;
  select * into t from public.mf_transactions
    where asset_id = p_asset and household_id = p_household and source_ref = p_ref and source = 'bank' and superseded_on is null;
  if not found then return jsonb_build_object('undone', false); end if;
  select * into pos from public.mf_positions where asset_id = p_asset and household_id = p_household for update;
  -- the units and cost go back only while the count is still the one this sale wrote (a statement since has set its own)
  if t.kind = 'redeem' and pos.provenance = 'bank' and pos.units_as_of = t.txn_on and pos.units is not null then
    v_units := pos.units + abs(t.units);
    v_inv := coalesce(pos.invested, 0) + coalesce(t.cost_out, 0);
    update public.mf_positions set units = round(v_units, 4), invested = round(v_inv, 2)
      where asset_id = p_asset and household_id = p_household;
    v_back := true;
  end if;
  update public.mf_transactions set
    superseded_on = now(), superseded_by_ref = 'bank-line-gone',
    superseded_statement_on = null, superseded_reason = left(coalesce(nullif(p_reason, ''), 'The bank line is gone'), 200)
  where id = t.id;
  return jsonb_build_object('undone', true, 'unitsBack', v_back);
end $$;
revoke all on function public.undo_fund_bank_sale(uuid, uuid, text, text) from public, anon;
grant execute on function public.undo_fund_bank_sale(uuid, uuid, text, text) to authenticated, service_role;
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261103000500', 'fund_bank_sale');
end
$fwos_step$;

-- 20261103000600_data_version.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261103000600') then return; end if;
  raise notice 'applying 20261103000600_data_version.sql';
  execute $fwos_sql$
-- Faster pages: one number that moves whenever anything is written, so a page can keep what it read and computed and reuse it for as
-- long as nothing has changed. Every write to every table in public (by a person, a job, an import) moves it. A page asks for it once
-- (one tiny request) and reads the database again only when it moved, so what is shown is always what is on file.
--  1. data_version_seq: a sequence, moved by a trigger after every row written in every table (and after a table is emptied). Only a
--     row that really changed moves it: a statement that changes nothing (the hourly "someone is around" note, an upsert that finds
--     the row as it is) leaves it alone, so pages are not read afresh for nothing. A sequence never waits for a lock and never holds
--     one, so it cannot slow a write down or make two writes wait for each other.
--  2. data_version(): the current number, for any signed-in member (the number says nothing about the data itself).
--  3. Every table in public gets the trigger; a test in supabase/tests checks that every table has it, so a table added later cannot
--     be forgotten.

create sequence if not exists public.data_version_seq;

create or replace function public.bump_data_version() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform nextval('public.data_version_seq');
  return null;
end $$;
revoke all on function public.bump_data_version() from public, anon, authenticated;

create or replace function public.data_version() returns text
language sql stable security definer set search_path = public as $$
  select last_value::text || ':' || is_called::text from public.data_version_seq
$$;
revoke all on function public.data_version() from public, anon;
grant execute on function public.data_version() to authenticated, service_role;

do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('drop trigger if exists zz_data_version on public.%I', t);
    execute format('drop trigger if exists zz_data_version_truncate on public.%I', t);
    execute format(
      'create trigger zz_data_version after insert or update or delete on public.%I for each row execute function public.bump_data_version()',
      t
    );
    execute format(
      'create trigger zz_data_version_truncate after truncate on public.%I for each statement execute function public.bump_data_version()',
      t
    );
  end loop;
end $$;
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261103000600', 'data_version');
end
$fwos_step$;

-- 20261104000100_mail_job_timer.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261104000100') then return; end if;
  raise notice 'applying 20261104000100_mail_job_timer.sql';
  execute $fwos_sql$
-- The bank-mail job on time. GitHub starts scheduled jobs late or not at all when it is busy (the job set for every 4 hours ran every 5
-- to 12), so the database's own scheduler (pg_cron) starts it instead, through GitHub's "run workflow" API (pg_net), at 20 past every
-- fourth hour, the job's own schedule. It needs one GitHub token that can do only that: a fine-grained token on this repository with
-- "Actions: read and write". The token is write-only, like the AI keys and statement passwords: an admin saves or removes it through the
-- functions below, nobody can read it back through the app, and only the scheduler's function uses it. Without a token nothing happens
-- and GitHub's own schedule still runs the job.
--  1. mail_job_timer: one row per household, the token, where to start (repository, workflow file, branch) and what the last start did.
--  2. set_mail_job_token (admin): save, replace or remove the token.
--  3. mail_job_status (member): whether a token is saved, the last start and GitHub's answer to it; never the token.
--  4. start_mail_job_now (member): start the job at once ("Check bank mail now"), at most once every two minutes.
--  5. start_mail_job (the scheduler only): starts it for every household that saved a token.
-- On a database without pg_cron or pg_net (the test database) the table and functions exist, nothing is scheduled, and a start says so.

create table public.mail_job_timer (
  household_id    uuid primary key references public.households on delete cascade,
  token           text check (token is null or token ~ '^(github_pat_[A-Za-z0-9_]{22,255}|ghp_[A-Za-z0-9]{36,255})$'),
  repo            text not null default 'your-github-name/family-wealth-os' check (repo ~ '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$'),
  workflow        text not null default 'inbox.yml' check (workflow ~ '^[A-Za-z0-9_.-]+\.ya?ml$'),
  ref             text not null default 'main' check (ref ~ '^[A-Za-z0-9_./-]{1,100}$'),
  token_set_at    timestamptz,
  last_started_at timestamptz,
  last_request_id bigint,
  last_how        text check (last_how is null or last_how in ('timer', 'button'))
);
alter table public.mail_job_timer enable row level security;
revoke all on public.mail_job_timer from anon, authenticated;
-- deliberately no policies and no grants; no audit trigger (the log would copy the token)
create trigger zz_data_version after insert or update or delete on public.mail_job_timer
  for each row execute function public.bump_data_version();
create trigger zz_data_version_truncate after truncate on public.mail_job_timer
  for each statement execute function public.bump_data_version();

create function public.set_mail_job_token(p_household uuid, p_token text)
returns void language plpgsql security definer set search_path = public as $$
declare t text := nullif(btrim(coalesce(p_token, '')), '');
begin
  if not public.is_admin(p_household) then raise exception 'admin only' using errcode = '42501'; end if;
  if t is not null and t !~ '^(github_pat_[A-Za-z0-9_]{22,255}|ghp_[A-Za-z0-9]{36,255})$' then
    raise exception 'that is not a GitHub token (it starts with github_pat_)' using errcode = '22023';
  end if;
  insert into public.mail_job_timer (household_id, token, token_set_at)
    values (p_household, t, case when t is null then null else now() end)
    on conflict (household_id) do update set token = excluded.token, token_set_at = excluded.token_set_at,
      last_request_id = null, last_started_at = null, last_how = null;
end $$;
revoke all on function public.set_mail_job_token(uuid, text) from public, anon;
grant execute on function public.set_mail_job_token(uuid, text) to authenticated;

-- Starts the job for one household: one request to GitHub, answered in the background (pg_net); the answer is read by mail_job_status.
create function public.start_mail_job_for(p_household uuid, p_how text)
returns bigint language plpgsql security definer set search_path = public as $$
declare r public.mail_job_timer; v_id bigint;
begin
  select * into r from public.mail_job_timer where household_id = p_household;
  if r.token is null or to_regnamespace('net') is null then return null; end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 15000)'
    into v_id
    using format('https://api.github.com/repos/%s/actions/workflows/%s/dispatches', r.repo, r.workflow),
          jsonb_build_object('ref', r.ref),
          jsonb_build_object(
            'Authorization', 'Bearer ' || r.token,
            'Accept', 'application/vnd.github+json',
            'X-GitHub-Api-Version', '2022-11-28',
            'User-Agent', 'family-wealth-os-scheduler',
            'Content-Type', 'application/json');
  update public.mail_job_timer set last_request_id = v_id, last_started_at = now(), last_how = p_how
    where household_id = p_household;
  return v_id;
end $$;
revoke all on function public.start_mail_job_for(uuid, text) from public, anon, authenticated;

-- The scheduler's entry point: every household with a token.
create function public.start_mail_job()
returns integer language plpgsql security definer set search_path = public as $$
declare h uuid; n integer := 0;
begin
  for h in select household_id from public.mail_job_timer where token is not null loop
    if public.start_mail_job_for(h, 'timer') is not null then n := n + 1; end if;
  end loop;
  return n;
end $$;
revoke all on function public.start_mail_job() from public, anon, authenticated;

create function public.start_mail_job_now(p_household uuid)
returns text language plpgsql security definer set search_path = public as $$
declare r public.mail_job_timer;
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  select * into r from public.mail_job_timer where household_id = p_household;
  if r.token is null then return 'no_token'; end if;
  if to_regnamespace('net') is null then return 'no_scheduler'; end if;
  if r.last_started_at is not null and r.last_started_at > now() - interval '2 minutes' then return 'too_soon'; end if;
  perform public.start_mail_job_for(p_household, 'button');
  return 'started';
end $$;
revoke all on function public.start_mail_job_now(uuid) from public, anon;
grant execute on function public.start_mail_job_now(uuid) to authenticated;

-- What the app may know: whether a token is saved, whether the scheduler runs, the last start and GitHub's answer (204 = started).
create function public.mail_job_status(p_household uuid)
returns table (token_saved boolean, token_set_at timestamptz, scheduler boolean, last_started_at timestamptz,
               last_how text, answer_status integer, answer_message text, answer_pending boolean)
language plpgsql stable security definer set search_path = public as $$
declare r public.mail_job_timer; v_status integer; v_body text; v_err text; v_found boolean := false; v_sched boolean := false;
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  select * into r from public.mail_job_timer where household_id = p_household;
  if to_regnamespace('cron') is not null then
    execute 'select exists (select 1 from cron.job where jobname = $1 and active)' into v_sched using 'fwos-mail-job';
  end if;
  if r.last_request_id is not null and to_regclass('net._http_response') is not null then
    execute 'select status_code, left(coalesce(content, ''''), 400), error_msg, true from net._http_response where id = $1'
      into v_status, v_body, v_err, v_found using r.last_request_id;
  end if;
  return query select
    coalesce(r.token is not null, false), r.token_set_at, v_sched and to_regnamespace('net') is not null,
    r.last_started_at, r.last_how, v_status,
    -- GitHub's own words on a refusal ("Bad credentials", "Resource not accessible by personal access token"), never the token
    case when v_err is not null then left(v_err, 200)
         when v_status is not null and v_status <> 204 then left(coalesce(substring(v_body from '"message"\s*:\s*"([^"]{1,200})"'), v_body), 200)
         else null end,
    coalesce(r.last_request_id is not null and not coalesce(v_found, false) and r.last_started_at > now() - interval '5 minutes', false);
end $$;
revoke all on function public.mail_job_status(uuid) from public, anon;
grant execute on function public.mail_job_status(uuid) to authenticated;

-- The schedule: at 20 past every fourth hour (UTC), as the job's own GitHub schedule. Only where Supabase offers the two extensions.
do $do$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_net')
     and exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_net with schema extensions;
    create extension if not exists pg_cron;
    perform cron.schedule('fwos-mail-job', '20 */4 * * *', $c$select public.start_mail_job()$c$);
  end if;
end
$do$;
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261104000100', 'mail_job_timer');
end
$fwos_step$;

-- 20261104000200_mail_job_token_members.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261104000200') then return; end if;
  raise notice 'applying 20261104000200_mail_job_token_members.sql';
  execute $fwos_sql$
-- The bank-mail job timer's token (20261104000100) is saved by any member of the household, like the AI keys, not only by an admin. The
-- read-only emergency viewer still cannot. It stays write-only: nobody can read it back through the app.
create or replace function public.set_mail_job_token(p_household uuid, p_token text)
returns void language plpgsql security definer set search_path = public as $$
declare t text := nullif(btrim(coalesce(p_token, '')), '');
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  if t is not null and t !~ '^(github_pat_[A-Za-z0-9_]{22,255}|ghp_[A-Za-z0-9]{36,255})$' then
    raise exception 'that is not a GitHub token (it starts with github_pat_)' using errcode = '22023';
  end if;
  insert into public.mail_job_timer (household_id, token, token_set_at)
    values (p_household, t, case when t is null then null else now() end)
    on conflict (household_id) do update set token = excluded.token, token_set_at = excluded.token_set_at,
      last_request_id = null, last_started_at = null, last_how = null;
end $$;
revoke all on function public.set_mail_job_token(uuid, text) from public, anon;
grant execute on function public.set_mail_job_token(uuid, text) to authenticated;
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261104000200', 'mail_job_token_members');
end
$fwos_step$;

-- 20261105000100_receivable_note.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261105000100') then return; end if;
  raise notice 'applying 20261105000100_receivable_note.sql';
  execute $fwos_sql$
-- Your own note on a loan or gift ("5 Lakh (till 2015) + 6 Lakh (Sultanpur Plot) + ... = 16 Lakh"), shown on its card and edited
-- there. Kept apart from the holding's notes, which also carry the words the statement rules use to find the loans they built.
alter table public.receivables
  add column note text check (note is null or length(note) <= 2000);
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261105000100', 'receivable_note');
end
$fwos_step$;

-- 20261105000200_cas_set_aside.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261105000200') then return; end if;
  raise notice 'applying 20261105000200_cas_set_aside.sql';
  execute $fwos_sql$
-- A fund statement left waiting for a decision that you choose not to deal with now: set aside, it leaves the "waiting for you"
-- counts and reminders but stays in the list for the record, and can be brought back.
alter table public.cas_imports add column set_aside_at timestamptz;
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261105000200', 'cas_set_aside');
end
$fwos_step$;

-- 20261106000100_digest_pause.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261106000100') then return; end if;
  raise notice 'applying 20261106000100_digest_pause.sql';
  execute $fwos_sql$
-- Pause the daily summary: no summary (e-mail or Telegram) for a day up to and including this date; it starts again the day
-- after. Empty: not paused. The daily job's other work (reminders, statements, snapshots) goes on while paused.
alter table public.digest_settings add column if not exists paused_until date;
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261106000100', 'digest_pause');
end
$fwos_step$;

-- 20261110000100_site_jobs.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261110000100') then return; end if;
  raise notice 'applying 20261110000100_site_jobs.sql';
  execute $fwos_sql$
-- The jobs run on the site itself (Vercel), no longer on GitHub Actions, so they do not stop when GitHub's monthly minutes run out.
-- The database's scheduler (pg_cron, migration 20261104000100) keeps the time: every 4 hours it asks the site to read the bank
-- e-mails, and every morning to send the daily summary, instead of asking GitHub.
--  1. mail_job_timer.site_url / site_token: where the site is and the key it accepts from the scheduler. The key is made here by the
--     database (random, 64 hex characters), so nobody has to type, copy or see it; the site checks a call against it with its
--     service key. The table stays closed to signed-in users (no policies, no grants), as before.
--  2. start_mail_job_for: calls the site when a site key is there (the usual case from now on), else GitHub with the saved token.
--  3. start_daily_job (the scheduler only): asks the site for the morning job.
--  4. site_job_lease / claim_site_job / release_site_job: one run of each job at a time (the timer, the button and the site's own
--     scheduler can meet).
--  5. mail_job_status: also says whether the site is the one asked (via_site); a started site job answers 202.

alter table public.mail_job_timer
  add column if not exists site_url text
    check (site_url is null or site_url ~ '^https://[A-Za-z0-9.-]+$'),
  add column if not exists site_token text
    check (site_token is null or site_token ~ '^[0-9a-f]{64}$');

-- every household: a row, the site's address (the custom domain answers without the Vercel sign-in wall) and a fresh key
insert into public.mail_job_timer (household_id)
  select id from public.households on conflict (household_id) do nothing;
update public.mail_job_timer
   set site_token = replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
 where site_token is null;
update public.mail_job_timer set site_url = null where site_url is null;

-- a household made later gets its row and key as well
create or replace function public.mail_job_row_for_household()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.mail_job_timer (household_id, site_url, site_token)
    values (new.id, null, replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
    on conflict (household_id) do nothing;
  return new;
end $$;
drop trigger if exists mail_job_row on public.households;
create trigger mail_job_row after insert on public.households
  for each row execute function public.mail_job_row_for_household();

-- one run of each job at a time: a lease that ends by itself after a few minutes, should a run die without releasing it
create table if not exists public.site_job_lease (
  kind  text primary key check (kind in ('inbox', 'daily')),
  until timestamptz not null default now()
);
alter table public.site_job_lease enable row level security;
revoke all on public.site_job_lease from anon, authenticated;

create or replace function public.claim_site_job(p_kind text, p_minutes integer)
returns boolean language plpgsql security definer set search_path = public as $$
declare ok boolean;
begin
  insert into public.site_job_lease (kind, until) values (p_kind, now() + make_interval(mins => p_minutes))
    on conflict (kind) do update set until = excluded.until where public.site_job_lease.until < now()
    returning true into ok;
  return coalesce(ok, false);
end $$;
create or replace function public.release_site_job(p_kind text)
returns void language sql security definer set search_path = public as $$
  update public.site_job_lease set until = now() where kind = p_kind;
$$;
revoke all on function public.claim_site_job(text, integer), public.release_site_job(text) from public, anon, authenticated;
grant execute on function public.claim_site_job(text, integer), public.release_site_job(text) to service_role;

-- Starts the bank-mail job for one household: the site when it has a key, else GitHub with the saved token. One request, answered in
-- the background (pg_net); the answer is read by mail_job_status.
create or replace function public.start_mail_job_for(p_household uuid, p_how text)
returns bigint language plpgsql security definer set search_path = public as $$
declare r public.mail_job_timer; v_id bigint;
begin
  select * into r from public.mail_job_timer where household_id = p_household;
  if to_regnamespace('net') is null then return null; end if;
  if r.site_token is not null and r.site_url is not null then
    execute 'select net.http_get(url := $1, headers := $2, timeout_milliseconds := 15000)'
      into v_id
      using r.site_url || '/api/cron/inbox',
            jsonb_build_object('Authorization', 'Bearer ' || r.site_token, 'User-Agent', 'family-wealth-os-scheduler');
  elsif r.token is not null then
    execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 15000)'
      into v_id
      using format('https://api.github.com/repos/%s/actions/workflows/%s/dispatches', r.repo, r.workflow),
            jsonb_build_object('ref', r.ref),
            jsonb_build_object(
              'Authorization', 'Bearer ' || r.token,
              'Accept', 'application/vnd.github+json',
              'X-GitHub-Api-Version', '2022-11-28',
              'User-Agent', 'family-wealth-os-scheduler',
              'Content-Type', 'application/json');
  else
    return null;
  end if;
  update public.mail_job_timer set last_request_id = v_id, last_started_at = now(), last_how = p_how
    where household_id = p_household;
  return v_id;
end $$;
revoke all on function public.start_mail_job_for(uuid, text) from public, anon, authenticated;

create or replace function public.start_mail_job()
returns integer language plpgsql security definer set search_path = public as $$
declare h uuid; n integer := 0;
begin
  for h in select household_id from public.mail_job_timer where token is not null or site_token is not null loop
    if public.start_mail_job_for(h, 'timer') is not null then n := n + 1; end if;
  end loop;
  return n;
end $$;
revoke all on function public.start_mail_job() from public, anon, authenticated;

create or replace function public.start_mail_job_now(p_household uuid)
returns text language plpgsql security definer set search_path = public as $$
declare r public.mail_job_timer;
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  select * into r from public.mail_job_timer where household_id = p_household;
  if r.token is null and r.site_token is null then return 'no_token'; end if;
  if to_regnamespace('net') is null then return 'no_scheduler'; end if;
  if r.last_started_at is not null and r.last_started_at > now() - interval '2 minutes' then return 'too_soon'; end if;
  perform public.start_mail_job_for(p_household, 'button');
  return 'started';
end $$;
revoke all on function public.start_mail_job_now(uuid) from public, anon;
grant execute on function public.start_mail_job_now(uuid) to authenticated;

-- The morning job (fund prices, then the summary e-mail): one call to the site, which serves every household.
create or replace function public.start_daily_job()
returns bigint language plpgsql security definer set search_path = public as $$
declare r public.mail_job_timer; v_id bigint;
begin
  if to_regnamespace('net') is null then return null; end if;
  select * into r from public.mail_job_timer where site_token is not null and site_url is not null
    order by household_id limit 1;
  if r.site_token is null then return null; end if;
  execute 'select net.http_get(url := $1, headers := $2, timeout_milliseconds := 15000)'
    into v_id
    using r.site_url || '/api/cron/daily',
          jsonb_build_object('Authorization', 'Bearer ' || r.site_token, 'User-Agent', 'family-wealth-os-scheduler');
  return v_id;
end $$;
revoke all on function public.start_daily_job() from public, anon, authenticated;

-- What the app may know: as before, and whether the site (not GitHub) is the one asked. Never a token or a key.
drop function if exists public.mail_job_status(uuid);
create function public.mail_job_status(p_household uuid)
returns table (token_saved boolean, token_set_at timestamptz, scheduler boolean, last_started_at timestamptz,
               last_how text, answer_status integer, answer_message text, answer_pending boolean, via_site boolean)
language plpgsql stable security definer set search_path = public as $$
declare r public.mail_job_timer; v_status integer; v_body text; v_err text; v_found boolean := false; v_sched boolean := false;
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  select * into r from public.mail_job_timer where household_id = p_household;
  if to_regnamespace('cron') is not null then
    execute 'select exists (select 1 from cron.job where jobname = $1 and active)' into v_sched using 'fwos-mail-job';
  end if;
  if r.last_request_id is not null and to_regclass('net._http_response') is not null then
    execute 'select status_code, left(coalesce(content, ''''), 400), error_msg, true from net._http_response where id = $1'
      into v_status, v_body, v_err, v_found using r.last_request_id;
  end if;
  return query select
    coalesce(r.token is not null or r.site_token is not null, false), r.token_set_at,
    v_sched and to_regnamespace('net') is not null,
    r.last_started_at, r.last_how, v_status,
    case when v_err is not null then left(v_err, 200)
         when v_status is not null and v_status not in (202, 204) then left(coalesce(substring(v_body from '"message"\s*:\s*"([^"]{1,200})"'), v_body), 200)
         else null end,
    coalesce(r.last_request_id is not null and not coalesce(v_found, false) and r.last_started_at > now() - interval '5 minutes', false),
    coalesce(r.site_token is not null and r.site_url is not null, false);
end $$;
revoke all on function public.mail_job_status(uuid) from public, anon;
grant execute on function public.mail_job_status(uuid) to authenticated;

-- The morning job's time: 3:53 AM Singapore (19:53 UTC), when every fund price of the day just ended is out. Only where Supabase
-- offers the scheduler (the 4-hour bank-mail start is already scheduled by 20261104000100).
do $do$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron')
     and exists (select 1 from pg_extension where extname = 'pg_net') then
    perform cron.schedule('fwos-daily-job', '53 19 * * *', $c$select public.start_daily_job()$c$);
  end if;
end
$do$;
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261110000100', 'site_jobs');
end
$fwos_step$;

-- 20261122000100_site_url_setting.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261122000100') then return; end if;
  raise notice 'applying 20261122000100_site_url_setting.sql';
  execute $fwos_sql$
-- The site's own web address in one place: mail_job_timer.site_url (20261110000100). The database's scheduler calls it every 4 hours
-- (bank e-mails) and each morning (the daily job); the daily e-mail's links and the GitHub summary job read it too. Changing the
-- domain is then one change, made in the app (Settings → Connections → This app's web address), never in code or a workflow file.
--
--  site_url_of(household)       the address on file (members only)
--  set_site_url(household, url) changes it (members only; https and a bare host, as the column's own check)

create or replace function public.site_url_of(p_household uuid)
returns text language plpgsql stable security definer set search_path = public as $$
declare v text;
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  select site_url into v from public.mail_job_timer where household_id = p_household;
  return v;
end $$;
revoke all on function public.site_url_of(uuid) from public, anon;
grant execute on function public.site_url_of(uuid) to authenticated;

create or replace function public.set_site_url(p_household uuid, p_url text)
returns void language plpgsql security definer set search_path = public as $$
declare u text := lower(btrim(coalesce(p_url, '')));
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  u := regexp_replace(u, '/+$', '');
  if u !~ '^https://[a-z0-9.-]+$' then
    raise exception 'the address must look like https://wealth.example.com' using errcode = '22023';
  end if;
  update public.mail_job_timer set site_url = u where household_id = p_household;
  if not found then raise exception 'the scheduler is not set up for this household' using errcode = 'P0002'; end if;
end $$;
revoke all on function public.set_site_url(uuid, text) from public, anon;
grant execute on function public.set_site_url(uuid, text) to authenticated;
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261122000100', 'site_url_setting');
end
$fwos_step$;

-- 20261122000200_ai_nvidia.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261122000200') then return; end if;
  raise notice 'applying 20261122000200_ai_nvidia.sql';
  execute $fwos_sql$
-- NVIDIA's hosted models (build.nvidia.com) as a fifth AI key: an OpenAI-style API with a free developer allowance. The saved keys
-- and the usage log both allow it; nothing else changes.

do $$
declare c record;
begin
  -- the providers' check constraints were declared inline, so their names are found rather than assumed
  for c in
    select con.conname, rel.relname
      from pg_constraint con
      join pg_class rel on rel.oid = con.conrelid
      join pg_namespace ns on ns.oid = rel.relnamespace
     where ns.nspname = 'public'
       and rel.relname in ('ai_keys', 'ai_usage')
       and con.contype = 'c'
       and pg_get_constraintdef(con.oid) ilike '%provider%'
  loop
    execute format('alter table public.%I drop constraint %I', c.relname, c.conname);
  end loop;
end $$;

alter table public.ai_keys add constraint ai_keys_provider_check
  check (provider in ('anthropic','openrouter','groq','gemini','nvidia'));
alter table public.ai_usage add constraint ai_usage_provider_check
  check (provider in ('anthropic','openrouter','groq','gemini','nvidia'));
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261122000200', 'ai_nvidia');
end
$fwos_step$;

-- 20261207000100_fund_entry_keeps_estimates.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261207000100') then return; end if;
  raise notice 'applying 20261207000100_fund_entry_keeps_estimates.sql';
  execute $fwos_sql$
-- A transaction typed in (Investments → Update → Add a transaction) no longer loses what the fund already held, and a purchase can be
-- recorded before the price of its day is out (docs/USER-GUIDE.md, "Add a transaction"):
--  1. The SIP instalments assumed up to the line's date are kept (source 'bank', as record_fund_bank_sale keeps them): they are in the
--     unit count the line moves, and the next fund statement replaces them with its own lines. Before, writing the line dropped them, so
--     the fund lost those units while its count still had them.
--  2. The units held on the day are the count on file plus the lines after it up to the day. A sale is checked against them and takes
--     the same share of the amount invested; the count moves to the line's day. A count dated after the line keeps its date and moves
--     by the line. A fund with no count but statement lines keeps no count (unknown), as before.
--  3. A fund with no statement or hand-entered line yet (its units counted by hand, or rebuilt from its plan, p.held, by the app): the
--     line carries the units held before it as its opening balance (balance_units), so the fund is valued on everything it holds, not on
--     the line alone. Editing the line keeps that opening; deleting it hands the opening to the fund's next line.
--  4. p.price_on (a purchase only): the day whose price sets the units, when it is not out yet. The line is recorded at once with units
--     estimated at the latest price and says which day it waits for (core: fund-purchase.ts, pendingPriceNote); the morning price job
--     sets the units once that price is on file (data: fund-price.ts, pricePendingPurchases).
--  5. A line dated before a fund statement's first line is refused: the statement's opening balance already counts it.
-- "Sell everything" (p.all) is unchanged.

create or replace function public.add_fund_transaction(p_household uuid, p_asset uuid, p jsonb)
returns jsonb language plpgsql as $$
declare
  a public.assets%rowtype; pos public.mf_positions%rowtype;
  v_kind text := p->>'kind'; v_date date := (p->>'date')::date; v_amount numeric := abs((p->>'amount')::numeric);
  v_nav numeric := nullif(p->>'nav', '')::numeric; v_units numeric := abs(nullif(p->>'units', '')::numeric);
  v_all boolean := coalesce((p->>'all')::boolean, false);
  v_price_on date := nullif(p->>'price_on', '')::date;
  v_plan_held numeric := nullif(p->>'held', '')::numeric;
  v_sell boolean; v_signed numeric; v_new_units numeric; v_new_inv numeric; v_lines numeric; v_has_lines boolean;
  v_held numeric; v_count_on date; v_has_real boolean; v_real_by_day boolean; v_first record; v_kept integer := 0;
  v_balance numeric; v_note text; v_id uuid;
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  select * into a from public.assets where id = p_asset and household_id = p_household and type = 'mutual_fund';
  if not found then raise exception 'unknown fund'; end if;
  select * into pos from public.mf_positions where asset_id = p_asset for update;
  if v_kind not in ('purchase', 'sip', 'redeem', 'switch_in', 'switch_out', 'dividend_reinvest', 'bonus') then raise exception 'unknown kind'; end if;
  if v_date is null or v_date > current_date then raise exception 'the date must be today or earlier'; end if;
  if v_amount is null or v_amount <= 0 then raise exception 'an amount is needed'; end if;
  if v_nav is not null and v_nav <= 0 then raise exception 'price must be above zero'; end if;
  v_sell := v_kind in ('redeem', 'switch_out');
  if v_price_on is not null then
    if v_kind not in ('purchase', 'sip', 'switch_in') then raise exception 'only a purchase waits for the price of its day'; end if;
    if v_price_on < v_date or v_price_on > v_date + 31 then raise exception 'the price day must be the payment day or up to a month after it'; end if;
  end if;

  -- 3, 5: the fund's statement and hand-entered lines (estimates and bank estimates are not part of its record)
  select count(*) > 0, coalesce(bool_or(txn_on <= v_date), false) into v_has_real, v_real_by_day
    from public.mf_transactions where asset_id = p_asset and superseded_on is null and source not in ('estimate', 'bank');
  if v_has_real and not v_real_by_day then
    select txn_on, balance_units into v_first from public.mf_transactions
      where asset_id = p_asset and superseded_on is null and source not in ('estimate', 'bank') order by txn_on, created_at limit 1;
    if v_first.balance_units is not null then
      raise exception 'the fund''s record starts on % with the units held then: enter only lines from that day on', to_char(v_first.txn_on, 'DD Mon YYYY');
    end if;
  end if;

  if v_all then
    if not v_sell then raise exception 'only a sale can be for every unit'; end if;
    -- the real lines only: the estimates up to the sale are dropped as soon as a real line is written
    select count(*) > 0, coalesce(sum(units), 0) into v_has_lines, v_lines
      from public.mf_transactions where asset_id = p_asset and superseded_on is null and source <> 'estimate' and txn_on <= v_date;
    v_units := case when v_has_lines then round(v_lines, 4) else pos.units end;
    if v_units is null or v_units <= 0 then raise exception 'no units are held on that date to sell'; end if;
  end if;
  if v_units is null and v_nav is not null then v_units := round(v_amount / v_nav, 4); end if;
  if v_units is null or v_units <= 0 then raise exception 'units or a price are needed'; end if;
  v_signed := case when v_sell then -v_units else v_units end;

  -- 2: the units held on the day, and the day the count will be on
  if v_all then
    null;
  elsif pos.units is not null and pos.units_as_of is not null and pos.units_as_of <= v_date then
    select pos.units + coalesce(sum(units), 0) into v_held from public.mf_transactions
      where asset_id = p_asset and superseded_on is null and txn_on > pos.units_as_of and txn_on <= v_date;
    v_count_on := v_date;
  elsif pos.units is not null and pos.units_as_of is not null then
    select pos.units - coalesce(sum(units), 0) into v_held from public.mf_transactions
      where asset_id = p_asset and superseded_on is null and txn_on > v_date and txn_on <= pos.units_as_of;
    v_count_on := pos.units_as_of;
  elsif v_has_real then
    select coalesce(sum(units), 0) into v_held from public.mf_transactions
      where asset_id = p_asset and superseded_on is null and txn_on <= v_date;
  elsif v_plan_held is not null and v_plan_held > 0 then
    v_held := v_plan_held;
    v_count_on := current_date;
  end if;
  v_held := round(v_held, 4);
  if v_sell and not v_all and v_held is not null and v_units > v_held + 0.0001 then raise exception 'selling more units than are held'; end if;

  if not v_all then
    if v_has_real then
      -- 1: the instalments assumed up to the day are in the units held: kept, until a statement replaces them
      update public.mf_transactions set source = 'bank'
        where asset_id = p_asset and source = 'estimate' and superseded_on is null and txn_on <= v_date;
      get diagnostics v_kept = row_count;
    elsif v_held is not null and v_held > 0 then
      -- 3: the fund's first line carries what was held before it (the instalments assumed up to the day are inside it)
      v_balance := round(v_held + v_signed, 4);
    end if;
  end if;

  v_note := case
    when v_all then 'Entered by hand: every unit sold'
    when v_price_on is not null then 'Entered by hand; units estimated until the price of ' || to_char(v_price_on, 'YYYY-MM-DD') || ' is out'
    else 'Entered by hand' end;
  insert into public.mf_transactions (household_id, asset_id, txn_on, kind, amount, units, nav, balance_units, description, source, source_ref)
    values (p_household, p_asset, v_date, v_kind, case when v_sell then -v_amount else v_amount end, v_signed,
            coalesce(v_nav, round(v_amount / v_units, 4)), v_balance, v_note, 'manual', 'manual:' || gen_random_uuid())
    returning id into v_id;

  if v_all then
    v_new_units := 0; v_new_inv := 0; v_count_on := v_date;
  else
    v_new_units := case
      when v_count_on is null then null
      when pos.units_as_of is not null and pos.units_as_of > v_date and pos.units is not null then greatest(0, pos.units + v_signed)
      else greatest(0, v_held + v_signed) end;
    v_new_inv := case
      when v_sell then case when coalesce(v_held, 0) > 0 then greatest(0, coalesce(pos.invested, 0) * (1 - least(1, v_units / v_held)))
                            else coalesce(pos.invested, 0) end
      when v_kind in ('purchase', 'sip', 'switch_in') then coalesce(pos.invested, 0) + v_amount
      else coalesce(pos.invested, 0) end;
  end if;
  update public.mf_positions set
    units = case when v_new_units is not null then round(v_new_units, 4) else units end,
    units_as_of = case when v_new_units is not null then v_count_on else units_as_of end,
    invested = round(v_new_inv, 2)
  where asset_id = p_asset;
  if v_all then
    if public.sip_effective(pos.sip_monthly, pos.sip_stopped) > 0 or exists (select 1 from public.mf_sip_changes where asset_id = p_asset and effective_on > v_date) then
      delete from public.mf_sip_changes where asset_id = p_asset and effective_on > v_date;
      perform public.schedule_sip(p_household, p_asset, greatest(v_date, coalesce(pos.started_on, v_date)), 0, null);
    end if;
    update public.assets set status = 'closed' where id = p_asset and household_id = p_household;
  end if;
  return jsonb_build_object(
    'lineId', v_id, 'units', v_new_units, 'unitsAsOf', case when v_new_units is not null then v_count_on end,
    'invested', round(v_new_inv, 2), 'unitsKnown', v_new_units is not null, 'held', v_held, 'kept', v_kept,
    'pendingPriceOn', v_price_on, 'closed', v_all, 'unitsSold', case when v_sell then v_units end);
end $$;
revoke all on function public.add_fund_transaction(uuid, uuid, jsonb) from public, anon;
grant execute on function public.add_fund_transaction(uuid, uuid, jsonb) to authenticated;

-- 2, 3: a corrected line follows the same rule. When its new date is after the day the units were counted, the count moves to that
-- date first (the lines since are added to it, the instalments assumed up to it kept), so the line is counted once, never twice. A
-- line that carries the fund's opening balance keeps it (the units held before it do not change).
create or replace function public.edit_fund_transaction(p_household uuid, p_id uuid, p jsonb)
returns jsonb language plpgsql as $$
declare
  t public.mf_transactions%rowtype; pos public.mf_positions%rowtype; v numeric[];
  v_kind text := p->>'kind'; v_date date := (p->>'date')::date; v_amount numeric := abs((p->>'amount')::numeric);
  v_nav numeric := nullif(p->>'nav', '')::numeric; v_units numeric := abs(nullif(p->>'units', '')::numeric); v_sell boolean;
  v_signed numeric; v_to date; v_base numeric; v_in_count boolean := true;
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  select * into t from public.mf_transactions where id = p_id and household_id = p_household and superseded_on is null;
  if not found then raise exception 'unknown transaction'; end if;
  if t.source = 'cas' then raise exception 'a line from a fund statement cannot be changed: the next statement would put it back. Delete it if it is wrong'; end if;
  if t.source = 'estimate' then raise exception 'an estimated SIP instalment follows the SIP plan: change the SIP instead'; end if;
  if v_kind not in ('purchase', 'sip', 'redeem', 'switch_in', 'switch_out', 'dividend_reinvest', 'bonus') then raise exception 'unknown kind'; end if;
  if v_date is null or v_date > current_date then raise exception 'the date must be today or earlier'; end if;
  if v_amount is null or v_amount <= 0 then raise exception 'an amount is needed'; end if;
  if v_nav is not null and v_nav <= 0 then raise exception 'price must be above zero'; end if;
  if v_units is null and v_nav is not null then v_units := round(v_amount / v_nav, 4); end if;
  if v_units is null or v_units <= 0 then raise exception 'units or a price are needed'; end if;
  v_sell := v_kind in ('redeem', 'switch_out');
  v_signed := case when v_sell then -v_units else v_units end;
  select * into pos from public.mf_positions where asset_id = t.asset_id for update;
  v_base := pos.units; v_to := pos.units_as_of;
  if pos.units is not null and pos.units_as_of is not null then
    if v_date > pos.units_as_of then
      v_to := v_date;
      select pos.units + coalesce(sum(units), 0) into v_base from public.mf_transactions
        where asset_id = t.asset_id and superseded_on is null and txn_on > pos.units_as_of and txn_on <= v_to;
      update public.mf_transactions set source = 'bank'
        where asset_id = t.asset_id and source = 'estimate' and superseded_on is null and txn_on <= v_to;
    end if;
    v_in_count := t.txn_on <= v_to;
  end if;
  -- a line the count does not include (dated after it) is put on top of it first, so undoing it leaves the count as it was
  v := public.fund_line_undo(v_base + case when v_in_count then 0 else t.units end, pos.invested, t.kind, t.amount, t.units);
  v := public.fund_line_apply(v[1], v[2], v_kind, v_amount, v_signed);
  update public.mf_transactions set
    txn_on = v_date, kind = v_kind, amount = case when v_sell then -v_amount else v_amount end,
    units = v_signed, nav = v_nav,
    balance_units = case when t.source = 'manual' and t.balance_units is not null then round(t.balance_units - t.units + v_signed, 4) end,
    source = 'manual', description = 'Entered by hand (corrected)'
  where id = p_id;
  update public.mf_positions set units = round(v[1], 4), units_as_of = v_to, invested = round(v[2], 2) where asset_id = t.asset_id;
  return jsonb_build_object('units', v[1], 'invested', round(v[2], 2));
end $$;

-- 2, 3: a deleted line comes off the unit count only when the count includes it (a line dated after the count is counted on top of
-- it). Deleting the line that carries the fund's opening balance hands that balance to the fund's next line, so the units held before
-- it stay.
create or replace function public.delete_fund_transaction(p_household uuid, p_id uuid)
returns jsonb language plpgsql as $$
declare
  t public.mf_transactions%rowtype; pos public.mf_positions%rowtype; v numeric[]; n public.mf_transactions%rowtype;
  v_in_count boolean; v_top numeric;
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  select * into t from public.mf_transactions where id = p_id and household_id = p_household and superseded_on is null;
  if not found then raise exception 'unknown transaction'; end if;
  if t.source = 'estimate' then raise exception 'an estimated SIP instalment follows the SIP plan: stop or change the SIP instead'; end if;
  select * into pos from public.mf_positions where asset_id = t.asset_id for update;
  v_in_count := pos.units is null or pos.units_as_of is null or t.txn_on <= pos.units_as_of;
  if v_in_count then
    v := public.fund_line_undo(pos.units, pos.invested, t.kind, t.amount, t.units);
  else
    -- the units held just after the line (the count plus the lines on top of it up to the line), so a sale gives back its share of the cost
    select pos.units + coalesce(sum(units), 0) into v_top from public.mf_transactions
      where asset_id = t.asset_id and superseded_on is null and txn_on > pos.units_as_of and txn_on <= t.txn_on;
    v := public.fund_line_undo(v_top, pos.invested, t.kind, t.amount, t.units);
    v[1] := pos.units;
  end if;
  if v[1] is not null and v[1] < -0.0001 then raise exception 'removing this line would leave fewer than no units'; end if;
  if t.source = 'manual' and t.balance_units is not null and t.balance_units - t.units > 0.0001 then
    select * into n from public.mf_transactions
      where asset_id = t.asset_id and superseded_on is null and id <> t.id and source <> 'estimate'
        and (txn_on, created_at) >= (t.txn_on, t.created_at)
      order by txn_on, created_at limit 1;
    if found and n.balance_units is null then
      update public.mf_transactions set balance_units = round(t.balance_units - t.units + n.units, 4) where id = n.id;
    end if;
  end if;
  delete from public.mf_transactions where id = p_id;
  update public.mf_positions set units = case when v[1] is null then null else greatest(0, v[1]) end, invested = round(v[2], 2)
    where asset_id = t.asset_id;
  return jsonb_build_object('units', v[1], 'invested', round(v[2], 2), 'fromStatement', t.source = 'cas');
end $$;
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261207000100', 'fund_entry_keeps_estimates');
end
$fwos_step$;

-- 20261207000200_server_time_guard.sql
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261207000200') then return; end if;
  raise notice 'applying 20261207000200_server_time_guard.sql';
  execute $fwos_sql$
-- The server-time guard. The host (Vercel) gives the site a monthly allowance of processor time and pauses the whole site when it
-- is used up. The site now adds the processor time it really uses to a running total here, and the total decides what the site
-- still does on its own:
--   alert level (60%)  a line in "Needs you" and one phone message
--   slow level  (70%)  the bank e-mails are read less often (the database starts the job only every N hours) and AI reading pauses
--   stop level  (80%)  the database stops waking the site by itself; pages, sign-in and buttons keep working ("Check bank
--                      mail now" still starts one reading: a press is the person's own choice)
-- A new month of the host's billing cycle starts a new total, so everything resumes by itself. The check that decides whether to
-- wake the site runs here, in the database, and costs the site nothing.
--
--  1. cpu_guard_settings   one row for the whole site (not per household: the processor time belongs to the deployment). No row
--                          means the built-in numbers of cpu_guard_config(); the migration writes none, so a backup restores cleanly.
--  2. cpu_guard_usage      one row per billing cycle: the time used, and when each level's message was claimed.
--  3. cpu_guard_add        the site adds what it used; the answer is the state, with `alert` = the level just reached (once per
--                          level per cycle). cpu_guard_state reads it. set_cpu_guard changes the numbers (members).
--  4. start_mail_job_for, start_daily_job, start_mail_job_now, mail_job_status (20261110000100): they ask the guard first.
--     A failure inside the guard never stops a job: the level then counts as "normal".
-- Like site_job_lease, the two tables are not household data: they have no zz_data_version trigger, so adding time never empties
-- the pages' cache (supabase/tests/99_data_version.test.sql names them).

create table if not exists public.cpu_guard_settings (
  id                boolean primary key default true check (id),
  -- the host's monthly allowance for the whole account, in minutes
  allowance_minutes integer not null check (allowance_minutes between 1 and 1000000),
  -- the part of it this site may use (an account shared by several sites gives each a part)
  share_pct         numeric not null check (share_pct > 0 and share_pct <= 100),
  alert_pct         numeric not null check (alert_pct > 0),
  slow_pct          numeric not null,
  stop_pct          numeric not null check (stop_pct <= 100),
  -- when the host's cycle starts: day of the month and time of day (UTC); a month without that day uses its last day
  cycle_day         integer not null check (cycle_day between 1 and 31),
  cycle_time        time not null,
  -- at the slow level the bank e-mails are read at most once in this many hours
  slow_gap_hours    integer not null check (slow_gap_hours between 1 and 168),
  -- the site sends its time once it has this much to report, or after this long
  flush_min_ms      integer not null check (flush_min_ms between 0 and 600000),
  flush_max_seconds integer not null check (flush_max_seconds between 1 and 3600),
  -- the figure read on the host's own usage page (the whole account), when it was read, and this site's own total at that moment
  host_used_minutes numeric check (host_used_minutes is null or host_used_minutes >= 0),
  host_at           timestamptz,
  own_ms_at_host    bigint,
  updated_at        timestamptz not null default now(),
  check (alert_pct <= slow_pct and slow_pct <= stop_pct)
);
create table if not exists public.cpu_guard_usage (
  cycle_start timestamptz primary key,
  used_ms     bigint not null default 0 check (used_ms >= 0),
  alerted_1   timestamptz,
  alerted_2   timestamptz,
  alerted_3   timestamptz,
  updated_at  timestamptz not null default now()
);
alter table public.cpu_guard_settings enable row level security;
alter table public.cpu_guard_usage enable row level security;
revoke all on public.cpu_guard_settings, public.cpu_guard_usage from anon, authenticated;

-- The numbers in force: the saved row, else the built-in ones (the host's free plan: 4 hours a month, a cycle from the 31st 07:30 UTC).
create or replace function public.cpu_guard_config()
returns public.cpu_guard_settings language sql stable security definer set search_path = public as $$
  select coalesce(
    (select s from public.cpu_guard_settings s limit 1),
    row(true, 240, 100, 60, 70, 80, 31, time '07:30', 12, 500, 30, null, null, null, now())::public.cpu_guard_settings);
$$;

-- The cycle's first moment in a month: the day (or the month's last day when it has no such day) at the time, UTC.
create or replace function public.cpu_guard_boundary(p_month date, p_day integer, p_time time)
returns timestamptz language sql immutable as $$
  select ((date_trunc('month', p_month)::date
           + (least(p_day, extract(day from (date_trunc('month', p_month) + interval '1 month - 1 day'))::integer) - 1))
          + p_time) at time zone 'UTC';
$$;

-- The cycle a moment falls in.
create or replace function public.cpu_guard_cycle(p_now timestamptz, out starts timestamptz, out ends timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare
  c public.cpu_guard_settings := public.cpu_guard_config();
  m date := date_trunc('month', p_now at time zone 'UTC')::date;
  b timestamptz;
begin
  b := public.cpu_guard_boundary(m, c.cycle_day, c.cycle_time);
  if b <= p_now then
    starts := b;
    ends := public.cpu_guard_boundary((m + interval '1 month')::date, c.cycle_day, c.cycle_time);
  else
    starts := public.cpu_guard_boundary((m - interval '1 month')::date, c.cycle_day, c.cycle_time);
    ends := b;
  end if;
end $$;

-- The state at a moment. The percentage is the higher of two readings: this site's own time against its part of the allowance, and
-- (when a figure from the host's usage page was entered in this cycle) that figure plus this site's time since, against the whole.
create or replace function public.cpu_guard_state_at(p_now timestamptz)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  c public.cpu_guard_settings := public.cpu_guard_config();
  cy record;
  v_own bigint;
  v_own_allow numeric;
  v_own_pct numeric;
  v_host_ms numeric;
  v_host_pct numeric;
  v_pct numeric;
begin
  select * into cy from public.cpu_guard_cycle(p_now);
  select coalesce((select used_ms from public.cpu_guard_usage where cycle_start = cy.starts), 0) into v_own;
  v_own_allow := c.allowance_minutes * 60000.0 * c.share_pct / 100;
  v_own_pct := v_own / v_own_allow * 100;
  if c.host_used_minutes is not null and c.host_at >= cy.starts and c.host_at < cy.ends then
    v_host_ms := c.host_used_minutes * 60000 + greatest(0, v_own - coalesce(c.own_ms_at_host, 0));
    v_host_pct := v_host_ms / (c.allowance_minutes * 60000.0) * 100;
  end if;
  v_pct := greatest(v_own_pct, coalesce(v_host_pct, 0));
  return jsonb_build_object(
    'ownMs', v_own,
    'ownAllowanceMs', round(v_own_allow),
    'ownPct', round(v_own_pct, 2),
    'hostMs', round(v_host_ms),
    'hostPct', round(v_host_pct, 2),
    'allowanceMs', c.allowance_minutes * 60000,
    'pct', round(v_pct, 2),
    'stage', case when v_pct >= c.stop_pct then 3 when v_pct >= c.slow_pct then 2 when v_pct >= c.alert_pct then 1 else 0 end,
    'cycleStart', cy.starts,
    'cycleEnd', cy.ends,
    'allowanceMinutes', c.allowance_minutes,
    'sharePct', c.share_pct,
    'alertPct', c.alert_pct,
    'slowPct', c.slow_pct,
    'stopPct', c.stop_pct,
    'cycleDay', c.cycle_day,
    'cycleTime', to_char(c.cycle_time, 'HH24:MI'),
    'slowGapHours', c.slow_gap_hours,
    'flushMinMs', c.flush_min_ms,
    'flushMaxSeconds', c.flush_max_seconds,
    'hostUsedMinutes', case when v_host_ms is null then null else c.host_used_minutes end,
    'hostAt', case when v_host_ms is null then null else c.host_at end);
end $$;

create or replace function public.cpu_guard_state()
returns jsonb language sql stable security definer set search_path = public as $$
  select public.cpu_guard_state_at(now());
$$;

-- The level only (0 normal, 1 alert, 2 slow, 3 stop), for the job starters. Any failure counts as normal: the guard never stops a job
-- by breaking.
create or replace function public.cpu_guard_stage()
returns integer language plpgsql stable security definer set search_path = public as $$
begin
  return coalesce((public.cpu_guard_state_at(now())->>'stage')::integer, 0);
exception when others then
  return 0;
end $$;

-- One phone message when a level is reached, to every household with Telegram set up, sent by the database itself (pg_net), so it
-- costs the site nothing. A percentage and a date only: no names, no amounts.
create or replace function public.cpu_guard_notify(p_stage integer, p_state jsonb)
returns integer language plpgsql security definer set search_path = public as $$
declare
  r record;
  chat text;
  n integer := 0;
  v_reset text := to_char((p_state->>'cycleEnd')::timestamptz at time zone 'UTC', 'FMDD Mon YYYY, HH24:MI') || ' UTC';
  v_pct text := round((p_state->>'pct')::numeric)::text;
  v_text text;
begin
  if to_regnamespace('net') is null then return 0; end if;
  v_text := case p_stage
    when 3 then format('Family Wealth OS: the site has used %s%% of this month''s server time, so its background work is paused until the reset on %s. Pages, sign-in and buttons work as usual.', v_pct, v_reset)
    when 2 then format('Family Wealth OS: the site has used %s%% of this month''s server time. Slow mode is on: bank e-mails are read less often and AI reading is paused until the reset on %s. At %s%% the background work stops.', v_pct, v_reset, round((p_state->>'stopPct')::numeric)::text)
    else format('Family Wealth OS: the site has used %s%% of this month''s server time. Nothing changes yet. At %s%% the background jobs slow down and at %s%% they stop, until the reset on %s.', v_pct, round((p_state->>'slowPct')::numeric)::text, round((p_state->>'stopPct')::numeric)::text, v_reset)
  end;
  for r in select telegram_bot_token, telegram_chat_ids from public.integration_settings
           where telegram_bot_token is not null and telegram_chat_ids is not null loop
    for chat in select x from regexp_split_to_table(r.telegram_chat_ids, '[\s,;]+') as x where x ~ '^-?\d{3,20}$' loop
      execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 15000)'
        using 'https://api.telegram.org/bot' || r.telegram_bot_token || '/sendMessage',
              jsonb_build_object('chat_id', chat, 'text', v_text, 'disable_web_page_preview', true),
              jsonb_build_object('Content-Type', 'application/json');
      n := n + 1;
    end loop;
  end loop;
  return n;
end $$;

-- The site adds the processor time it used since it last said so. One call is capped at an hour, so a wrong number cannot stop the
-- month on its own.
create or replace function public.cpu_guard_add_at(p_ms integer, p_now timestamptz)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  cy record;
  u public.cpu_guard_usage;
  s jsonb;
  v_stage integer;
  v_alert integer;
begin
  select * into cy from public.cpu_guard_cycle(p_now);
  insert into public.cpu_guard_usage (cycle_start, used_ms)
    values (cy.starts, least(greatest(coalesce(p_ms, 0), 0), 3600000))
    on conflict (cycle_start) do update
      set used_ms = public.cpu_guard_usage.used_ms + excluded.used_ms, updated_at = now()
    returning * into u;
  s := public.cpu_guard_state_at(p_now);
  v_stage := (s->>'stage')::integer;
  if (v_stage = 1 and u.alerted_1 is null) or (v_stage = 2 and u.alerted_2 is null) or (v_stage = 3 and u.alerted_3 is null) then
    v_alert := v_stage;
    -- a level reached in one step also claims the levels below it: one message, for the highest
    update public.cpu_guard_usage
       set alerted_1 = coalesce(alerted_1, p_now),
           alerted_2 = case when v_stage >= 2 then coalesce(alerted_2, p_now) else alerted_2 end,
           alerted_3 = case when v_stage >= 3 then coalesce(alerted_3, p_now) else alerted_3 end
     where cycle_start = cy.starts;
    begin
      perform public.cpu_guard_notify(v_stage, s);
    exception when others then
      null;
    end;
  end if;
  return s || jsonb_build_object('alert', v_alert);
end $$;

create or replace function public.cpu_guard_add(p_ms integer)
returns jsonb language sql security definer set search_path = public as $$
  select public.cpu_guard_add_at(p_ms, now());
$$;

-- Changes the numbers (any member of a household: the site serves one). Only the keys given change. "host_used_minutes" notes the
-- figure read on the host's usage page now; null clears it.
create or replace function public.set_cpu_guard(p_household uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  c public.cpu_guard_settings := public.cpu_guard_config();
  cy record;
  num constant text := '^\s*\d+(\.\d+)?\s*$';
  k text;
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  for k in select jsonb_object_keys(coalesce(p, '{}'::jsonb)) loop
    if k not in ('allowance_minutes', 'share_pct', 'alert_pct', 'slow_pct', 'stop_pct', 'cycle_day', 'cycle_time',
                 'slow_gap_hours', 'flush_min_ms', 'flush_max_seconds', 'host_used_minutes') then
      raise exception 'unknown setting: %', k using errcode = '22023';
    end if;
    if k = 'cycle_time' then
      if coalesce(p->>k, '') !~ '^\s*([01]?\d|2[0-3]):[0-5]\d\s*$' then
        raise exception 'the time of day looks like 07:30' using errcode = '22023';
      end if;
    elsif not (k = 'host_used_minutes' and coalesce(btrim(p->>k), '') = '') and coalesce(p->>k, '') !~ num then
      raise exception '% must be a number', k using errcode = '22023';
    end if;
  end loop;
  c.allowance_minutes := coalesce(round((p->>'allowance_minutes')::numeric)::integer, c.allowance_minutes);
  c.share_pct := coalesce((p->>'share_pct')::numeric, c.share_pct);
  c.alert_pct := coalesce((p->>'alert_pct')::numeric, c.alert_pct);
  c.slow_pct := coalesce((p->>'slow_pct')::numeric, c.slow_pct);
  c.stop_pct := coalesce((p->>'stop_pct')::numeric, c.stop_pct);
  c.cycle_day := coalesce(round((p->>'cycle_day')::numeric)::integer, c.cycle_day);
  c.cycle_time := coalesce(btrim(p->>'cycle_time')::time, c.cycle_time);
  c.slow_gap_hours := coalesce(round((p->>'slow_gap_hours')::numeric)::integer, c.slow_gap_hours);
  c.flush_min_ms := coalesce(round((p->>'flush_min_ms')::numeric)::integer, c.flush_min_ms);
  c.flush_max_seconds := coalesce(round((p->>'flush_max_seconds')::numeric)::integer, c.flush_max_seconds);
  if c.allowance_minutes < 1 or c.share_pct <= 0 or c.share_pct > 100 then
    raise exception 'the allowance must be at least a minute and this site''s part between 0 and 100%%' using errcode = '22023';
  end if;
  if not (c.alert_pct > 0 and c.alert_pct <= c.slow_pct and c.slow_pct <= c.stop_pct and c.stop_pct <= 100) then
    raise exception 'the three levels must rise: alert, then slow, then stop, none above 100%%' using errcode = '22023';
  end if;
  if c.cycle_day not between 1 and 31 or c.slow_gap_hours not between 1 and 168
     or c.flush_min_ms not between 0 and 600000 or c.flush_max_seconds not between 1 and 3600 then
    raise exception 'a number is out of range' using errcode = '22023';
  end if;
  -- the cycle is worked out with the day and time just given, so the figure from the host is tied to the right month
  insert into public.cpu_guard_settings as t
      (id, allowance_minutes, share_pct, alert_pct, slow_pct, stop_pct, cycle_day, cycle_time, slow_gap_hours, flush_min_ms,
       flush_max_seconds, host_used_minutes, host_at, own_ms_at_host, updated_at)
    values (true, c.allowance_minutes, c.share_pct, c.alert_pct, c.slow_pct, c.stop_pct, c.cycle_day, c.cycle_time,
            c.slow_gap_hours, c.flush_min_ms, c.flush_max_seconds, c.host_used_minutes, c.host_at, c.own_ms_at_host, now())
    on conflict (id) do update set
      allowance_minutes = excluded.allowance_minutes, share_pct = excluded.share_pct, alert_pct = excluded.alert_pct,
      slow_pct = excluded.slow_pct, stop_pct = excluded.stop_pct, cycle_day = excluded.cycle_day,
      cycle_time = excluded.cycle_time, slow_gap_hours = excluded.slow_gap_hours, flush_min_ms = excluded.flush_min_ms,
      flush_max_seconds = excluded.flush_max_seconds, updated_at = now();
  if p ? 'host_used_minutes' then
    if coalesce(btrim(p->>'host_used_minutes'), '') = '' then
      update public.cpu_guard_settings set host_used_minutes = null, host_at = null, own_ms_at_host = null;
    else
      select * into cy from public.cpu_guard_cycle(now());
      update public.cpu_guard_settings
         set host_used_minutes = (p->>'host_used_minutes')::numeric,
             host_at = now(),
             own_ms_at_host = coalesce((select used_ms from public.cpu_guard_usage where cycle_start = cy.starts), 0);
    end if;
  end if;
  return public.cpu_guard_state_at(now());
end $$;

revoke all on function public.cpu_guard_config(), public.cpu_guard_boundary(date, integer, time), public.cpu_guard_cycle(timestamptz),
  public.cpu_guard_state_at(timestamptz), public.cpu_guard_stage(), public.cpu_guard_notify(integer, jsonb),
  public.cpu_guard_add_at(integer, timestamptz) from public, anon, authenticated;
revoke all on function public.cpu_guard_state(), public.cpu_guard_add(integer), public.set_cpu_guard(uuid, jsonb) from public, anon;
grant execute on function public.cpu_guard_state(), public.cpu_guard_add(integer) to authenticated, service_role;
grant execute on function public.set_cpu_guard(uuid, jsonb) to authenticated;

-- ------------------------------------------------------------------------------------------------------------------------------
-- The job starters ask the guard first (20261110000100). Only a start that would wake the site is held back: a household that still
-- asks GitHub with a saved token is not, because that work does not run on the site.
-- ------------------------------------------------------------------------------------------------------------------------------
create or replace function public.start_mail_job_for(p_household uuid, p_how text)
returns bigint language plpgsql security definer set search_path = public as $$
declare r public.mail_job_timer; v_id bigint; v_stage integer; v_gap integer;
begin
  select * into r from public.mail_job_timer where household_id = p_household;
  if to_regnamespace('net') is null then return null; end if;
  if r.site_token is not null and r.site_url is not null then
    v_stage := public.cpu_guard_stage();
    -- stop level: the timer does not wake the site until the month's total starts again; the button still does
    if v_stage >= 3 and p_how is distinct from 'button' then return null; end if;
    -- slow level: the timer starts the job only when the last start is older than the gap (half an hour of slack, so a start a few
    -- seconds late on the clock still counts); the button always works
    if v_stage = 2 and p_how = 'timer' and r.last_started_at is not null then
      begin
        v_gap := (public.cpu_guard_config()).slow_gap_hours;
      exception when others then
        v_gap := null;
      end;
      if v_gap is not null and r.last_started_at > now() - make_interval(hours => v_gap) + interval '30 minutes' then
        return null;
      end if;
    end if;
    execute 'select net.http_get(url := $1, headers := $2, timeout_milliseconds := 15000)'
      into v_id
      using r.site_url || '/api/cron/inbox',
            jsonb_build_object('Authorization', 'Bearer ' || r.site_token, 'User-Agent', 'family-wealth-os-scheduler');
  elsif r.token is not null then
    execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 15000)'
      into v_id
      using format('https://api.github.com/repos/%s/actions/workflows/%s/dispatches', r.repo, r.workflow),
            jsonb_build_object('ref', r.ref),
            jsonb_build_object(
              'Authorization', 'Bearer ' || r.token,
              'Accept', 'application/vnd.github+json',
              'X-GitHub-Api-Version', '2022-11-28',
              'User-Agent', 'family-wealth-os-scheduler',
              'Content-Type', 'application/json');
  else
    return null;
  end if;
  update public.mail_job_timer set last_request_id = v_id, last_started_at = now(), last_how = p_how
    where household_id = p_household;
  return v_id;
end $$;
revoke all on function public.start_mail_job_for(uuid, text) from public, anon, authenticated;

-- "Check bank mail now": works at every level of the guard (buttons always keep working).
create or replace function public.start_mail_job_now(p_household uuid)
returns text language plpgsql security definer set search_path = public as $$
declare r public.mail_job_timer;
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  select * into r from public.mail_job_timer where household_id = p_household;
  if r.token is null and r.site_token is null then return 'no_token'; end if;
  if to_regnamespace('net') is null then return 'no_scheduler'; end if;
  if r.last_started_at is not null and r.last_started_at > now() - interval '2 minutes' then return 'too_soon'; end if;
  perform public.start_mail_job_for(p_household, 'button');
  return 'started';
end $$;
revoke all on function public.start_mail_job_now(uuid) from public, anon;
grant execute on function public.start_mail_job_now(uuid) to authenticated;

-- The morning job: not started at the stop level.
create or replace function public.start_daily_job()
returns bigint language plpgsql security definer set search_path = public as $$
declare r public.mail_job_timer; v_id bigint;
begin
  if to_regnamespace('net') is null then return null; end if;
  select * into r from public.mail_job_timer where site_token is not null and site_url is not null
    order by household_id limit 1;
  if r.site_token is null then return null; end if;
  if public.cpu_guard_stage() >= 3 then return null; end if;
  execute 'select net.http_get(url := $1, headers := $2, timeout_milliseconds := 15000)'
    into v_id
    using r.site_url || '/api/cron/daily',
          jsonb_build_object('Authorization', 'Bearer ' || r.site_token, 'User-Agent', 'family-wealth-os-scheduler');
  return v_id;
end $$;
revoke all on function public.start_daily_job() from public, anon, authenticated;

-- What the app may know about the mail job: as before, and the guard's level with the moment it starts again.
drop function if exists public.mail_job_status(uuid);
create function public.mail_job_status(p_household uuid)
returns table (token_saved boolean, token_set_at timestamptz, scheduler boolean, last_started_at timestamptz,
               last_how text, answer_status integer, answer_message text, answer_pending boolean, via_site boolean,
               guard_stage integer, guard_until timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare r public.mail_job_timer; v_status integer; v_body text; v_err text; v_found boolean := false; v_sched boolean := false;
        v_stage integer := 0; v_until timestamptz;
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  select * into r from public.mail_job_timer where household_id = p_household;
  if to_regnamespace('cron') is not null then
    execute 'select exists (select 1 from cron.job where jobname = $1 and active)' into v_sched using 'fwos-mail-job';
  end if;
  if r.last_request_id is not null and to_regclass('net._http_response') is not null then
    execute 'select status_code, left(coalesce(content, ''''), 400), error_msg, true from net._http_response where id = $1'
      into v_status, v_body, v_err, v_found using r.last_request_id;
  end if;
  begin
    v_stage := public.cpu_guard_stage();
    v_until := (public.cpu_guard_cycle(now())).ends;
  exception when others then
    v_stage := 0;
    v_until := null;
  end;
  return query select
    coalesce(r.token is not null or r.site_token is not null, false), r.token_set_at,
    v_sched and to_regnamespace('net') is not null,
    r.last_started_at, r.last_how, v_status,
    case when v_err is not null then left(v_err, 200)
         when v_status is not null and v_status not in (202, 204) then left(coalesce(substring(v_body from '"message"\s*:\s*"([^"]{1,200})"'), v_body), 200)
         else null end,
    coalesce(r.last_request_id is not null and not coalesce(v_found, false) and r.last_started_at > now() - interval '5 minutes', false),
    coalesce(r.site_token is not null and r.site_url is not null, false),
    v_stage, v_until;
end $$;
revoke all on function public.mail_job_status(uuid) from public, anon;
grant execute on function public.mail_job_status(uuid) to authenticated;
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('20261207000200', 'server_time_guard');
end
$fwos_step$;
