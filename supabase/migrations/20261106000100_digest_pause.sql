-- Pause the daily summary: no summary (e-mail or Telegram) for a day up to and including this date; it starts again the day
-- after. Empty: not paused. The daily job's other work (reminders, statements, snapshots) goes on while paused.
alter table public.digest_settings add column if not exists paused_until date;
