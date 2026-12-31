-- 004 — frase principal da página inicial editável no ADM (aba Estúdio)
-- Rode no SQL Editor do Supabase (projeto sobrancelhas-de-ouro).
-- Idempotente: pode rodar mais de uma vez sem erro.
alter table public.settings
  add column if not exists welcome_headline text
  not null default 'O estúdio número 1 em design de sobrancelhas';

update public.settings
set welcome_headline = 'O estúdio número 1 em design de sobrancelhas'
where id = 1 and (welcome_headline is null or btrim(welcome_headline) = '');
