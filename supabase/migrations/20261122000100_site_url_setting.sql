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
