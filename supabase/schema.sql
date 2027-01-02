-- ============================================================================
-- Sobrancelhas de Ouro — Supabase schema
-- Rode este arquivo inteiro no SQL Editor do Supabase (New query -> Run).
-- Não inventa nenhum dado do estúdio: nenhuma linha de serviço, preço,
-- WhatsApp, endereço ou Pix é inserida aqui. Tudo é cadastrado no ADM.
-- ============================================================================

-- Extensões
create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------------------
-- SETTINGS — linha única (id = 1) com os dados do estúdio
-- ---------------------------------------------------------------------------
create table if not exists public.settings (
  id int primary key default 1,
  studio_name text not null default 'Sobrancelhas de Ouro',
  welcome_headline text not null default 'O estúdio número 1 em design de sobrancelhas',
  tagline text default '',
  whatsapp text default '',          -- só números, ex.: 5531999999999
  address text default '',
  instagram text default '',
  pix_key text default '',
  signal_percent int not null default 0 check (signal_percent >= 0 and signal_percent <= 100),
  hero_image_url text,
  calendar_connected boolean not null default false,
  calendar_account_email text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint settings_single_row check (id = 1)
);

insert into public.settings (id, studio_name, tagline)
values (1, 'Sobrancelhas de Ouro', 'Realce o seu olhar')
on conflict (id) do nothing;

-- Para bancos criados antes da frase principal editável no ADM.
alter table public.settings
  add column if not exists welcome_headline text
  not null default 'O estúdio número 1 em design de sobrancelhas';
update public.settings
set welcome_headline = 'O estúdio número 1 em design de sobrancelhas'
where id = 1 and (welcome_headline is null or btrim(welcome_headline) = '');

-- ---------------------------------------------------------------------------
-- SERVICES — procedimentos
-- ---------------------------------------------------------------------------
create table if not exists public.services (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  price_cents int not null default 0 check (price_cents >= 0),
  duration_min int not null default 60 check (duration_min > 0),
  description text default '',
  image_url text,                  -- foto do procedimento (ADM -> Storage studio-images); sem ela, o detalhe usa a foto da página inicial
  included_items text[] not null default '{}',
  active boolean not null default true,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists services_active_idx on public.services (active, sort_order);

-- ---------------------------------------------------------------------------
-- WORKING_HOURS — um registro por dia da semana (0=domingo ... 6=sábado)
-- ---------------------------------------------------------------------------
create table if not exists public.working_hours (
  id uuid primary key default gen_random_uuid(),
  weekday int not null check (weekday >= 0 and weekday <= 6),
  open_time time,
  close_time time,
  -- Almoço opcional por dia da semana: os dois nulos = sem almoço.
  -- Com almoço, o último atendimento da manhã termina até lunch_start_time
  -- e a tarde recomeça em lunch_end_time (lógica no app.js).
  lunch_start_time time,
  lunch_end_time time,
  closed boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint working_hours_weekday_unique unique (weekday),
  constraint working_hours_lunch_coherent check (
    (lunch_start_time is null and lunch_end_time is null)
    or (
      lunch_start_time is not null
      and lunch_end_time is not null
      and lunch_start_time < lunch_end_time
      and (
        closed
        or open_time is null
        or close_time is null
        or (open_time <= lunch_start_time and lunch_end_time <= close_time)
      )
    )
  )
);
create index if not exists working_hours_weekday_idx on public.working_hours (weekday);

-- Para bancos criados antes do almoço (rodar o schema de novo não recria a
-- tabela): garante as colunas e a constraint. Equivale à migração
-- supabase/migrations/002_working_hours_lunch.sql — idempotente.
alter table public.working_hours add column if not exists lunch_start_time time;
alter table public.working_hours add column if not exists lunch_end_time time;
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'working_hours_lunch_coherent'
      and conrelid = 'public.working_hours'::regclass
  ) then
    alter table public.working_hours
      add constraint working_hours_lunch_coherent check (
        (lunch_start_time is null and lunch_end_time is null)
        or (
          lunch_start_time is not null
          and lunch_end_time is not null
          and lunch_start_time < lunch_end_time
          and (
            closed
            or open_time is null
            or close_time is null
            or (open_time <= lunch_start_time and lunch_end_time <= close_time)
          )
        )
      );
  end if;
end $$;

-- Horários padrão VAZIOS (fechado) — o ADM preenche. Não inventar horários.
-- Inserimos apenas as linhas, todas fechadas, para o painel ter o que editar.
insert into public.working_hours (weekday, closed)
select g, true from generate_series(0, 6) g
on conflict (weekday) do nothing;

-- ---------------------------------------------------------------------------
-- BLOCKED_DAYS — dias bloqueados (feriado, folga, etc.)
-- ---------------------------------------------------------------------------
create table if not exists public.blocked_days (
  id uuid primary key default gen_random_uuid(),
  date date not null,
  reason text default '',
  created_at timestamptz not null default now(),
  constraint blocked_days_date_unique unique (date)
);
create index if not exists blocked_days_date_idx on public.blocked_days (date);

-- ---------------------------------------------------------------------------
-- CLIENTS — clientes cadastrados (um por WhatsApp)
-- ---------------------------------------------------------------------------
create table if not exists public.clients (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  whatsapp text not null,
  cpf text default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint clients_whatsapp_unique unique (whatsapp)
);
create index if not exists clients_whatsapp_idx on public.clients (whatsapp);
create index if not exists clients_name_idx on public.clients (name);

-- ---------------------------------------------------------------------------
-- BOOKINGS — agendamentos
-- status: pending | confirmed | cancelled | completed
-- ---------------------------------------------------------------------------
create table if not exists public.bookings (
  id uuid primary key default gen_random_uuid(),
  client_id uuid references public.clients (id) on delete set null,
  service_id uuid references public.services (id) on delete set null,
  client_name text not null,
  client_whatsapp text not null,
  client_cpf text default '',
  service_name text not null default '',
  price_cents int not null default 0,
  duration_min int not null default 60,
  date date not null,
  start_time time not null,
  end_time time not null,
  status text not null default 'pending'
    check (status in ('pending', 'confirmed', 'cancelled', 'completed')),
  signal_cents int not null default 0,
  calendar_event_id text,
  calendar_synced boolean not null default false,
  notes text default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists bookings_date_idx on public.bookings (date, start_time);
create index if not exists bookings_service_date_idx on public.bookings (service_id, date);
create index if not exists bookings_status_idx on public.bookings (status);
create index if not exists bookings_whatsapp_idx on public.bookings (client_whatsapp);

-- Evita dois agendamentos ativos no mesmo dia/hora para o mesmo serviço.
create unique index if not exists bookings_no_overlap_idx
  on public.bookings (service_id, date, start_time)
  where status in ('pending', 'confirmed');

-- ---------------------------------------------------------------------------
-- BENEFITS — "O que você recebe": imagem + texto por item
-- ---------------------------------------------------------------------------
create table if not exists public.benefits (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text default '',
  image_url text,
  sort_order int not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists benefits_active_idx on public.benefits (active, sort_order);

-- ---------------------------------------------------------------------------
-- updated_at automático
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists settings_updated_at on public.settings;
create trigger settings_updated_at
  before update on public.settings
  for each row execute function public.set_updated_at();

drop trigger if exists services_updated_at on public.services;
create trigger services_updated_at
  before update on public.services
  for each row execute function public.set_updated_at();

drop trigger if exists working_hours_updated_at on public.working_hours;
create trigger working_hours_updated_at
  before update on public.working_hours
  for each row execute function public.set_updated_at();

drop trigger if exists clients_updated_at on public.clients;
create trigger clients_updated_at
  before update on public.clients
  for each row execute function public.set_updated_at();

drop trigger if exists bookings_updated_at on public.bookings;
create trigger bookings_updated_at
  before update on public.bookings
  for each row execute function public.set_updated_at();

drop trigger if exists benefits_updated_at on public.benefits;
create trigger benefits_updated_at
  before update on public.benefits
  for each row execute function public.set_updated_at();

-- ============================================================================
-- ROW LEVEL SECURITY
-- Modelo inicial (MVP): leitura pública do que a página da cliente precisa,
-- inserção pública de agendamentos/clientes, e escrita do ADM via anon key.
-- ATENÇÃO: políticas abaixo são o MVP aberto. A trava de produção é
-- migrations/005a_security_additive.sql + 005b_security_lockdown.sql
-- (login ADM + allowlist + RPCs). Não rode este schema em produção sem elas.
-- ============================================================================
alter table public.settings enable row level security;
alter table public.services enable row level security;
alter table public.working_hours enable row level security;
alter table public.blocked_days enable row level security;
alter table public.clients enable row level security;
alter table public.bookings enable row level security;
alter table public.benefits enable row level security;

-- Leitura pública (página da cliente)
create policy "public read settings" on public.settings
  for select using (true);
create policy "public read services" on public.services
  for select using (true);
create policy "public read working_hours" on public.working_hours
  for select using (true);
create policy "public read blocked_days" on public.blocked_days
  for select using (true);
create policy "public read benefits" on public.benefits
  for select using (true);

-- Inserção pública de agendamento e cliente (fluxo da cliente)
create policy "public insert bookings" on public.bookings
  for insert with check (true);
create policy "public insert clients" on public.clients
  for insert with check (true);
create policy "public upsert clients" on public.clients
  for update using (true) with check (true);

-- Escrita do ADM (modelo MVP — ver aviso acima)
create policy "admin write settings" on public.settings
  for all using (true) with check (true);
create policy "admin write services" on public.services
  for all using (true) with check (true);
create policy "admin write working_hours" on public.working_hours
  for all using (true) with check (true);
create policy "admin write blocked_days" on public.blocked_days
  for all using (true) with check (true);
create policy "admin read bookings" on public.bookings
  for select using (true);
create policy "admin write bookings" on public.bookings
  for update using (true) with check (true);
create policy "admin delete bookings" on public.bookings
  for delete using (true);
create policy "admin read clients" on public.clients
  for select using (true);
create policy "admin write benefits" on public.benefits
  for all using (true) with check (true);

-- ---------------------------------------------------------------------------
-- POLÍTICAS RESTRITAS (Auth) — descomente quando ativar o Supabase Auth
-- e apague/remova as políticas "admin write ..." acima.
--
-- create policy "auth write settings" on public.settings
--   for all to authenticated using (true) with check (true);
-- create policy "auth write services" on public.services
--   for all to authenticated using (true) with check (true);
-- create policy "auth write working_hours" on public.working_hours
--   for all to authenticated using (true) with check (true);
-- create policy "auth write blocked_days" on public.blocked_days
--   for all to authenticated using (true) with check (true);
-- create policy "auth read bookings" on public.bookings
--   for select to authenticated using (true);
-- create policy "auth write bookings" on public.bookings
--   for update to authenticated using (true) with check (true);
-- create policy "auth delete bookings" on public.bookings
--   for delete to authenticated using (true);
-- create policy "auth read clients" on public.clients
--   for select to authenticated using (true);
-- create policy "auth write benefits" on public.benefits
--   for all to authenticated using (true) with check (true);
-- ---------------------------------------------------------------------------

-- ============================================================================
-- STORAGE — bucket "studio-images" (imagem da capa + imagens dos benefícios e dos procedimentos)
-- ============================================================================
insert into storage.buckets (id, name, public)
values ('studio-images', 'studio-images', true)
on conflict (id) do nothing;

-- Leitura pública das imagens
drop policy if exists "public read studio images" on storage.objects;
create policy "public read studio images" on storage.objects
  for select using (bucket_id = 'studio-images');

-- Upload / atualização / remoção (MVP: anon; endurecer com Auth em produção)
drop policy if exists "admin upload studio images" on storage.objects;
create policy "admin upload studio images" on storage.objects
  for insert with check (bucket_id = 'studio-images');

drop policy if exists "admin update studio images" on storage.objects;
create policy "admin update studio images" on storage.objects
  for update using (bucket_id = 'studio-images') with check (bucket_id = 'studio-images');

drop policy if exists "admin delete studio images" on storage.objects;
create policy "admin delete studio images" on storage.objects
  for delete using (bucket_id = 'studio-images');
