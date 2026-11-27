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
