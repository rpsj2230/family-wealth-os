-- The bank-mail job timer (20261104000100, 20261104000200): the token is write-only; any member saves it, an outsider cannot.
begin;
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000d1', 'timer-admin@example.test'),
  ('00000000-0000-0000-0000-0000000000d2', 'timer-member@example.test'),
  ('00000000-0000-0000-0000-0000000000d3', 'timer-outsider@example.test');
select t.as_user('00000000-0000-0000-0000-0000000000d1');
create temp table ctx as select public.create_household('Timer household') as h;
grant all on ctx to authenticated;
select public.add_household_member((select h from ctx), 'timer-member@example.test', 'member');

select t.assert((select token_saved from public.mail_job_status((select h from ctx))), 'a new household has the site key at once (20261110000100)');
select t.assert(t.throws($q$select public.set_mail_job_token((select h from ctx), 'not-a-token')$q$), 'anything but a GitHub token is refused');
select public.set_mail_job_token((select h from ctx), 'github_pat_' || repeat('A1b_', 20));
select t.assert((select token_saved from public.mail_job_status((select h from ctx))), 'a token is saved');
select t.assert(t.throws($q$select token from public.mail_job_timer$q$), 'nobody reads the token through the app');
-- the test database has no pg_net: a start says so and does nothing
select t.assert(public.start_mail_job_now((select h from ctx)) = 'no_scheduler', 'without pg_net nothing is started');

select t.as_user('00000000-0000-0000-0000-0000000000d2');
select t.assert((select token_saved from public.mail_job_status((select h from ctx))), 'a member sees that a token is saved');
select public.set_mail_job_token((select h from ctx), 'github_pat_' || repeat('B2c_', 20));
select t.assert((select token_saved from public.mail_job_status((select h from ctx))), 'a member can save or replace it too, like the AI keys');
select t.assert(t.throws($q$select public.start_mail_job()$q$), 'only the scheduler starts it for every household');

select t.as_user('00000000-0000-0000-0000-0000000000d3');
select t.assert(t.throws($q$select * from public.mail_job_status((select h from ctx))$q$), 'an outsider sees nothing');
select t.assert(t.throws($q$select public.set_mail_job_token((select h from ctx), null)$q$), 'an outsider cannot change it');
select t.assert(t.throws($q$select public.start_mail_job_now((select h from ctx))$q$), 'an outsider cannot start it');

select t.as_user('00000000-0000-0000-0000-0000000000d1');
select public.set_mail_job_token((select h from ctx), '');
select t.as_root();
select t.assert((select token is null and site_token is not null from public.mail_job_timer where household_id = (select h from ctx)),
                'the GitHub token is removed; the site key stays (20261110000100)');
select t.assert(public.start_mail_job() = 0, 'without pg_net the scheduler starts nothing');
rollback;
\echo 'ALL MAIL JOB TIMER TESTS PASSED'
