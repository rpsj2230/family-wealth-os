-- A statement format may say where each account's part starts, for a PDF that carries several accounts of one customer (Equitas):
-- every part is then read on its own and saved on its own account. Additive only.
alter table public.statement_formats
  add column account_start text check (account_start is null or length(account_start) <= 200);
