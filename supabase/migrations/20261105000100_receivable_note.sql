-- Your own note on a loan or gift ("5 Lakh (till 2015) + 6 Lakh (Sirsaganj Plot) + ... = 16 Lakh"), shown on its card and edited
-- there. Kept apart from the holding's notes, which also carry the words the statement rules use to find the loans they built.
alter table public.receivables
  add column note text check (note is null or length(note) <= 2000);
