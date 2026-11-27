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
