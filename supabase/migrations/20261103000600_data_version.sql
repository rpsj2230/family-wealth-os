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
