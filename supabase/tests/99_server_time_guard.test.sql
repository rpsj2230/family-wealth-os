-- The server-time guard (20261207000200): the running total, the three levels, one message per level, the job starters at each
-- level, a new cycle starting from zero, and a broken guard never stopping a job.
begin;
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'guard-admin@example.test'),
  ('00000000-0000-0000-0000-0000000000a2', 'guard-outsider@example.test');
select t.as_user('00000000-0000-0000-0000-0000000000a1');
create temp table gctx as select public.create_household('Guard household') as h;
grant all on gctx to authenticated;

-- 1. the built-in numbers, with nothing saved ------------------------------------------------------------------------------
select t.assert((select (s->>'stage')::int = 0 and (s->>'allowanceMinutes')::int = 240 and (s->>'sharePct')::numeric = 100
  and (s->>'alertPct')::numeric = 60 and (s->>'slowPct')::numeric = 70 and (s->>'stopPct')::numeric = 80 and (s->>'ownMs')::bigint = 0
  from (select public.cpu_guard_state() as s) x), 'with nothing saved the built-in numbers apply and nothing is used');
select t.assert(t.throws($q$select * from public.cpu_guard_usage$q$) and t.throws($q$select * from public.cpu_guard_settings$q$),
  'the tables are closed to signed-in users');
select t.assert(t.throws($q$select public.cpu_guard_add_at(1, now())$q$) and t.throws($q$select public.cpu_guard_notify(1, '{}')$q$),
  'the inner functions are closed too');

-- 2. the cycle: the 31st at 07:30 UTC, or the month's last day ----------------------------------------------------------------
select t.as_root();
select t.assert(public.cpu_guard_boundary('2027-02-01', 31, '07:30') = '2027-02-28 07:30+00', 'February has no 31st: its last day');
select t.assert((select starts = '2026-11-30 07:30+00' and ends = '2026-12-31 07:30+00' from public.cpu_guard_cycle('2026-12-07 00:00+00')),
  'early December belongs to the cycle that began on 30 November');
select t.assert((select starts = '2026-12-31 07:30+00' and ends = '2027-01-31 07:30+00' from public.cpu_guard_cycle('2026-12-31 07:30+00')),
  'the reset moment itself starts the new cycle');
select t.assert((select starts = '2027-02-28 07:30+00' and ends = '2027-03-31 07:30+00' from public.cpu_guard_cycle('2027-03-01 00:00+00')),
  'a cycle that starts on the last day of February');

-- 3. the numbers can be changed by a member only ---------------------------------------------------------------------------------
select t.as_user('00000000-0000-0000-0000-0000000000a2');
select t.assert(t.throws($q$select public.set_cpu_guard((select h from gctx), '{"allowance_minutes": 10}')$q$), 'an outsider cannot change the numbers');
select t.as_user('00000000-0000-0000-0000-0000000000a1');
select t.assert(t.throws($q$select public.set_cpu_guard((select h from gctx), '{"alert_pct": 90}')$q$), 'the levels must rise');
select t.assert(t.throws($q$select public.set_cpu_guard((select h from gctx), '{"anything": 1}')$q$), 'an unknown setting is refused');
select t.assert(t.throws($q$select public.set_cpu_guard((select h from gctx), '{"cycle_time": "25:00"}')$q$), 'a time of day must be one');
select t.assert(t.throws($q$select public.set_cpu_guard((select h from gctx), '{"share_pct": "lots"}')$q$), 'a number must be a number');
-- an allowance of 10 minutes: 600,000 ms, so the levels are at 360,000, 420,000 and 480,000 ms
select public.set_cpu_guard((select h from gctx), '{"allowance_minutes": 10}');
select t.assert((select (s->>'allowanceMs')::bigint = 600000 and (s->>'cycleTime') = '07:30' from (select public.cpu_guard_state() as s) x), 'only the number given changes');

-- a stand-in for pg_net, so the job starters and the phone message can be watched
select t.as_root();
create schema net;
create table net.calls (id bigserial primary key, url text not null);
create function net.http_get(url text, headers jsonb, timeout_milliseconds integer) returns bigint language sql as
  $$ insert into net.calls (url) values (url) returning id $$;
create function net.http_post(url text, body jsonb, headers jsonb, timeout_milliseconds integer) returns bigint language sql as
  $$ insert into net.calls (url) values (url) returning id $$;
insert into public.integration_settings (household_id, telegram_bot_token, telegram_chat_ids)
  select h, repeat('t', 30), '123456,-987654' from gctx
  on conflict (household_id) do update set telegram_bot_token = excluded.telegram_bot_token, telegram_chat_ids = excluded.telegram_chat_ids;
create temp table n as select 0::bigint as calls;
grant all on n to authenticated;
create function pg_temp.new_calls(p_like text) returns bigint language plpgsql as $$
declare v bigint;
begin
  select count(*) into v from net.calls where id > (select calls from n) and url like p_like;
  update n set calls = (select coalesce(max(id), 0) from net.calls);
  return v;
end $$;

-- 4. normal: the jobs start, nothing is announced ------------------------------------------------------------------------------
select t.assert((public.cpu_guard_add(300000)->>'alert') is null, 'half the allowance: no message');
select t.assert((public.cpu_guard_state()->>'stage')::int = 0 and (public.cpu_guard_state()->>'pct')::numeric = 50, 'half the allowance is the normal level');
select t.assert(public.start_mail_job_for((select h from gctx), 'timer') is not null and public.start_daily_job() is not null, 'at the normal level the jobs are started');
select t.assert(pg_temp.new_calls('%/api/cron/%') = 2, 'both calls went to the site');

-- 5. the alert level: one message to each chat, once ------------------------------------------------------------------------------
select t.as_user('00000000-0000-0000-0000-0000000000a1');
select t.assert((public.cpu_guard_add(60000)->>'alert')::int = 1, 'reaching the alert level says so');
select t.assert((public.cpu_guard_add(1000)->>'alert') is null, 'and only once');
select t.as_root();
select t.assert(pg_temp.new_calls('https://api.telegram.org/bot%/sendMessage') = 2, 'one phone message per chat, sent by the database');
select t.assert((public.cpu_guard_state()->>'stage')::int = 1, 'the alert level changes nothing else');
update public.mail_job_timer set last_started_at = now() - interval '5 hours' where household_id = (select h from gctx);
select t.assert(public.start_mail_job_for((select h from gctx), 'timer') is not null, 'at the alert level the jobs still start');

-- 6. the slow level: the timer waits for the gap, the button still works ------------------------------------------------------------
select t.assert((public.cpu_guard_add(59000)->>'alert')::int = 2, 'reaching the slow level says so');
select t.assert((public.cpu_guard_state()->>'stage')::int = 2, 'the slow level');
update n set calls = (select max(id) from net.calls);
update public.mail_job_timer set last_started_at = now() - interval '5 hours' where household_id = (select h from gctx);
select t.assert(public.start_mail_job_for((select h from gctx), 'timer') is null, 'slow: a start 5 hours after the last is skipped (the gap is 12 hours)');
select t.assert(public.start_daily_job() is not null, 'slow: the morning job still runs');
update public.mail_job_timer set last_started_at = now() - interval '11 hours 50 minutes' where household_id = (select h from gctx);
select t.assert(public.start_mail_job_for((select h from gctx), 'timer') is not null, 'slow: a start a few minutes short of the gap counts as due');
update public.mail_job_timer set last_started_at = now() - interval '1 hour' where household_id = (select h from gctx);
select t.as_user('00000000-0000-0000-0000-0000000000a1');
select t.assert(public.start_mail_job_now((select h from gctx)) = 'started', 'slow: Check bank mail now still works');
select t.assert((select guard_stage = 2 from public.mail_job_status((select h from gctx))), 'the mail job''s status carries the level');

-- 7. the stop level: the database no longer wakes the site ------------------------------------------------------------------------
select t.assert((public.cpu_guard_add(60000)->>'alert')::int = 3, 'reaching the stop level says so');
select t.as_root();
update n set calls = (select max(id) from net.calls);
update public.mail_job_timer set last_started_at = now() - interval '2 days' where household_id = (select h from gctx);
select t.assert(public.start_mail_job_for((select h from gctx), 'timer') is null and public.start_mail_job() = 0, 'stop: the bank-mail job is not started');
select t.assert(public.start_daily_job() is null, 'stop: nor the morning job');
select t.assert(pg_temp.new_calls('%') = 0, 'stop: nothing was sent anywhere');
select t.as_user('00000000-0000-0000-0000-0000000000a1');
select t.assert(public.start_mail_job_now((select h from gctx)) = 'started', 'stop: the button still starts one reading');
select t.assert((select guard_stage = 3 and guard_until = (public.cpu_guard_state()->>'cycleEnd')::timestamptz
  from public.mail_job_status((select h from gctx))), 'and the status says until when');
-- a household that asks GitHub (no site key) is not held back: that work does not run on the site
select t.as_root();
select t.assert(pg_temp.new_calls('%/api/cron/inbox') = 1, 'and that one call went to the site');
update public.mail_job_timer set site_token = null, token = 'github_pat_' || repeat('A1b_', 20) where household_id = (select h from gctx);
select t.assert(public.start_mail_job_for((select h from gctx), 'timer') is not null, 'stop: a start that goes to GitHub is not held back');
update public.mail_job_timer set site_token = repeat('a', 64), token = null where household_id = (select h from gctx);

-- 8. a level reached in one step claims the ones below it; a new cycle starts from zero ---------------------------------------------
select t.assert((select (s->>'alert')::int = 3 and (s->>'stage')::int = 3 and (s->>'ownMs')::bigint = 500000
  from (select public.cpu_guard_add_at(500000, now() + interval '40 days') as s) x), 'a later cycle starts from zero, and one step to the stop level is one message');
select t.assert((select alerted_1 is not null and alerted_2 is not null and alerted_3 is not null from public.cpu_guard_usage
  where cycle_start = (public.cpu_guard_cycle(now() + interval '40 days')).starts), 'with the lower levels claimed as well');
select t.assert((public.cpu_guard_state_at(now() + interval '80 days')->>'stage')::int = 0, 'the cycle after that is untouched: everything resumes by itself');
select t.assert((public.cpu_guard_add_at(999999999, now() + interval '80 days')->>'ownMs')::bigint = 3600000, 'one call adds at most an hour');

-- 9. this site's part of a shared allowance, and the figure read on the host's own page -----------------------------------------------
delete from public.cpu_guard_usage;
select t.as_user('00000000-0000-0000-0000-0000000000a1');
select public.set_cpu_guard((select h from gctx), '{"share_pct": 50}');
select public.cpu_guard_add(150000);
select t.assert((select (s->>'ownPct')::numeric = 50 and (s->>'pct')::numeric = 50 and (s->>'hostPct') is null
  from (select public.cpu_guard_state() as s) x), '150,000 ms is half of this site''s half of the allowance');
-- the host's page says 8 of the 10 minutes are used by the whole account: 80%, whatever this site measured
select t.assert((select (s->>'hostPct')::numeric = 80 and (s->>'pct')::numeric = 80 and (s->>'stage')::int = 3
  from (select public.set_cpu_guard((select h from gctx), '{"host_used_minutes": 8}') as s) x), 'the higher of the two readings decides');
select t.assert((select (s->>'hostPct')::numeric = 85 from (select public.cpu_guard_add(30000) as s) x), 'and this site''s use since is added to the host''s figure');
select t.assert((select (s->>'hostPct') is null and (s->>'pct')::numeric = 60 and (s->>'hostUsedMinutes') is null
  from (select public.set_cpu_guard((select h from gctx), '{"host_used_minutes": ""}') as s) x), 'clearing the figure goes back to the site''s own reading');

-- 10. a broken guard never stops a job --------------------------------------------------------------------------------------------
select t.as_root();
update public.cpu_guard_usage set used_ms = 600000;
update public.mail_job_timer set last_started_at = now() - interval '2 days' where household_id = (select h from gctx);
select t.assert(public.cpu_guard_stage() = 3 and public.start_daily_job() is null, 'the stop level again');
drop table public.cpu_guard_usage;
select t.assert(public.cpu_guard_stage() = 0, 'a guard that cannot be read counts as the normal level');
select t.assert(public.start_daily_job() is not null and public.start_mail_job_for((select h from gctx), 'timer') is not null,
  'so the jobs carry on as before');
select t.as_user('00000000-0000-0000-0000-0000000000a1');
select t.assert((select guard_stage = 0 and token_saved from public.mail_job_status((select h from gctx))), 'and the status still answers');
select t.as_root();
rollback;
\echo 'ALL SERVER TIME GUARD TESTS PASSED'
