-- Statement formats the app ships with, one per bank (ingest statement-format-builtin.ts): a row here may now be your changed copy of
-- one of them (replaces = its id; "Put back" deletes the row). A narration may also be printed around its date line (wrap 'around':
-- the cell centred on it, as Yes Bank and IDFC FIRST print).
-- Additive only: nothing existing changes.
alter table public.statement_formats
  add column replaces text check (replaces is null or replaces ~ '^[a-z0-9-]{2,60}$');
create unique index statement_formats_replaces_idx
  on public.statement_formats (household_id, replaces) where replaces is not null;
alter table public.statement_formats drop constraint if exists statement_formats_wrap_check;
alter table public.statement_formats
  add constraint statement_formats_wrap_check check (wrap in ('after', 'before', 'around'));
