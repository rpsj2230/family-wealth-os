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
