-- 005b — Segurança Etapa 1 (TRAVA)
-- Rode SOMENTE depois de: 005a aplicada + usuário ADM criado e na allowlist
-- + app novo (login ADM + RPCs) publicado e testado.
-- Fecha leitura/escrita pública de clientes/agendamentos e escrita do ADM
-- sem login. Público continua: ler vitrine, ver horários ocupados (RPC)
-- e criar agendamento validado (RPC). Idempotente.

begin;

-- 1) Remove TODAS as políticas atuais das tabelas do app e do bucket.
do $$
declare r record;
begin
  for r in
    select policyname, tablename from pg_policies
    where schemaname = 'public'
      and tablename in ('settings','services','working_hours','blocked_days',
                        'clients','bookings','benefits',
                        'message_queue','message_optouts','admin_users')
  loop
    execute format('drop policy %I on public.%I', r.policyname, r.tablename);
  end loop;
  for r in
    select policyname from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
  loop
    execute format('drop policy %I on storage.objects', r.policyname);
  end loop;
end $$;

-- 2) RLS ligada em tudo (inclui fila da Bee, que segue sem política pública).
alter table public.settings enable row level security;
alter table public.services enable row level security;
alter table public.working_hours enable row level security;
alter table public.blocked_days enable row level security;
alter table public.clients enable row level security;
alter table public.bookings enable row level security;
alter table public.benefits enable row level security;
alter table public.message_queue enable row level security;
alter table public.message_optouts enable row level security;
alter table public.admin_users enable row level security;

-- 3) Grants mínimos (RLS filtra linhas; grant controla a operação).
revoke all on public.settings, public.services, public.working_hours,
  public.blocked_days, public.clients, public.bookings, public.benefits,
  public.message_queue, public.message_optouts, public.admin_users
  from public, anon, authenticated;

-- Vitrine pública (colunas): sem calendar_account_email no settings,
-- sem motivo do bloqueio (pode ser pessoal) no blocked_days.
grant select (id, studio_name, welcome_headline, tagline, whatsapp, address,
              instagram, pix_key, signal_percent, hero_image_url,
              calendar_connected)
  on public.settings to anon;
grant select on public.settings to authenticated; -- política filtra: público lê vitrine, ADM lê tudo
grant select on public.services to anon, authenticated;
grant select on public.working_hours to anon, authenticated;
grant select (id, date) on public.blocked_days to anon;
grant select on public.blocked_days to authenticated;
grant select on public.benefits to anon, authenticated;

-- ADM autenticado e na allowlist: acesso total às tabelas do app.
grant select, insert, update, delete
  on public.settings, public.services, public.working_hours,
     public.blocked_days, public.clients, public.bookings, public.benefits
  to authenticated;
-- clients/bookings: authenticated tem grant, mas a política abaixo só
-- libera quem is_admin(). Anon não tem grant nenhum nelas.

-- 4) Políticas de leitura pública da vitrine.
create policy "public read settings" on public.settings
  for select to anon, authenticated using (true);
create policy "public read active services" on public.services
  for select to anon, authenticated using (active = true or public.is_admin());
create policy "public read working_hours" on public.working_hours
  for select to anon, authenticated using (true);
create policy "public read blocked_days" on public.blocked_days
  for select to anon, authenticated using (true);
create policy "public read active benefits" on public.benefits
  for select to anon, authenticated using (active = true or public.is_admin());

-- 5) ADM (autenticado + allowlist): escrita total.
create policy "admin all settings" on public.settings
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy "admin all services" on public.services
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy "admin all working_hours" on public.working_hours
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy "admin all blocked_days" on public.blocked_days
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy "admin all clients" on public.clients
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy "admin all bookings" on public.bookings
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy "admin all benefits" on public.benefits
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- message_queue / message_optouts / admin_users: nenhuma política.
-- Só service_role (Edge Function da Bee) e SQL Editor acessam.

-- 6) Storage: leitura pública das imagens, escrita só ADM.
create policy "public read studio images" on storage.objects
  for select to anon, authenticated
  using (bucket_id = 'studio-images');
create policy "admin insert studio images" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'studio-images' and public.is_admin());
create policy "admin update studio images" on storage.objects
  for update to authenticated
  using (bucket_id = 'studio-images' and public.is_admin())
  with check (bucket_id = 'studio-images' and public.is_admin());
create policy "admin delete studio images" on storage.objects
  for delete to authenticated
  using (bucket_id = 'studio-images' and public.is_admin());

-- 7) Funções internas continuam fechadas para o público.
revoke all on function public.bee_enqueue_messages(date)
  from public, anon, authenticated;

commit;

-- Verificação rápida (rodar depois, fora da transação):
-- select tablename, policyname, roles, cmd from pg_policies
--  where schemaname in ('public','storage') order by 1,2;
