-- The bank-mail job timer's token (20261104000100) is saved by any member of the household, like the AI keys, not only by an admin. The
-- read-only emergency viewer still cannot. It stays write-only: nobody can read it back through the app.
create or replace function public.set_mail_job_token(p_household uuid, p_token text)
returns void language plpgsql security definer set search_path = public as $$
declare t text := nullif(btrim(coalesce(p_token, '')), '');
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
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
