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
update public.mail_job_timer set site_url = 'https://wealth.rupash.indevs.in' where site_url is null;

-- a household made later gets its row and key as well
create or replace function public.mail_job_row_for_household()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.mail_job_timer (household_id, site_url, site_token)
    values (new.id, 'https://wealth.rupash.indevs.in', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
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
