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
