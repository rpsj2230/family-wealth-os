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
