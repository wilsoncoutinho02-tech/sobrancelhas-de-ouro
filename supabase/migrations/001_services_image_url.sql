-- 001 — imagem por procedimento: adiciona services.image_url
-- Rode no SQL Editor do Supabase (projeto sobrancelhas-de-ouro).
-- A imagem de cada procedimento é enviada pelo ADM para o bucket
-- público "studio-images" e a URL é guardada nesta coluna.
-- A página da cliente mostra essa foto na tela de detalhe do
-- procedimento; sem imagem, usa a foto da página inicial.
alter table public.services add column if not exists image_url text;
