-- NVIDIA's hosted models (build.nvidia.com) as a fifth AI key: an OpenAI-style API with a free developer allowance. The saved keys
-- and the usage log both allow it; nothing else changes.

do $$
declare c record;
begin
  -- the providers' check constraints were declared inline, so their names are found rather than assumed
  for c in
    select con.conname, rel.relname
      from pg_constraint con
      join pg_class rel on rel.oid = con.conrelid
      join pg_namespace ns on ns.oid = rel.relnamespace
     where ns.nspname = 'public'
       and rel.relname in ('ai_keys', 'ai_usage')
       and con.contype = 'c'
       and pg_get_constraintdef(con.oid) ilike '%provider%'
  loop
    execute format('alter table public.%I drop constraint %I', c.relname, c.conname);
  end loop;
end $$;

alter table public.ai_keys add constraint ai_keys_provider_check
  check (provider in ('anthropic','openrouter','groq','gemini','nvidia'));
alter table public.ai_usage add constraint ai_usage_provider_check
  check (provider in ('anthropic','openrouter','groq','gemini','nvidia'));
