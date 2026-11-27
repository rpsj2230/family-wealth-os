-- A fund statement left waiting for a decision that you choose not to deal with now: set aside, it leaves the "waiting for you"
-- counts and reminders but stays in the list for the record, and can be brought back.
alter table public.cas_imports add column set_aside_at timestamptz;
