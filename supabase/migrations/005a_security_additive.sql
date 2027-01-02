-- 005a — Segurança Etapa 1 (ADITIVA, não quebra o app atual)
-- Cria allowlist de ADM + RPCs públicas seguras. Rode ANTES de publicar
-- o app novo. A trava das políticas abertas é a 005b, depois do app novo no ar.
-- Idempotente.

-- ---------------------------------------------------------------------------
-- Allowlist de administradores (Supabase Auth sozinho não basta:
-- qualquer cadastro viraria "authenticated"; só quem está aqui é ADM).
-- ---------------------------------------------------------------------------
-- Login Google: allowlist pode ser pré-cadastrada só pelo e-mail, antes do
-- primeiro login (user_id ainda não existe). is_admin() confere uid OU
-- e-mail do JWT vindo do provider Google.
create table if not exists public.admin_users (
  user_id uuid unique,
  email text not null default '',
  created_at timestamptz not null default now()
);
create unique index if not exists admin_users_email_unique
  on public.admin_users (lower(email)) where email <> '';
alter table public.admin_users enable row level security;
revoke all on public.admin_users from public, anon, authenticated;
-- Sem políticas: só SQL Editor / service_role gerencia a allowlist.

create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.admin_users a
    where a.user_id = auth.uid()
       or (a.email <> ''
           and lower(a.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
           and coalesce(auth.jwt() -> 'app_metadata' ->> 'provider', '') = 'google')
  )
$$;
revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to anon, authenticated;

-- Para o app saber se a sessão atual é ADM (mostrar painel ou "sem acesso").
create or replace function public.am_i_admin()
returns boolean
language sql stable security definer set search_path = public
as $$ select public.is_admin() $$;
revoke all on function public.am_i_admin() from public;
grant execute on function public.am_i_admin() to authenticated;

-- ---------------------------------------------------------------------------
-- Horários ocupados para a página pública: SÓ data/início/fim.
-- Nunca nome, telefone, CPF, preço ou serviço de outra cliente.
-- ---------------------------------------------------------------------------
create or replace function public.public_busy_slots(p_start date, p_end date)
returns table (date date, start_time time, end_time time)
language plpgsql stable security definer set search_path = public
as $$
begin
  if p_start is null or p_end is null or p_end < p_start
     or p_end - p_start > 120 then
    raise exception 'intervalo inválido';
  end if;
  return query
    select b.date, b.start_time, b.end_time
    from public.bookings b
    where b.date between p_start and p_end
      and b.status in ('pending', 'confirmed')
    order by b.date, b.start_time;
end $$;
revoke all on function public.public_busy_slots(date, date) from public;
grant execute on function public.public_busy_slots(date, date) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Criação de agendamento público, validada no servidor:
-- preço/duração/sinal vêm do banco (nunca do navegador), confere serviço
-- ativo, dia bloqueado, horário de funcionamento, almoço e sobreposição
-- com qualquer procedimento (profissional única). CPF só é gravado se
-- houver sinal a cobrar.
-- ---------------------------------------------------------------------------
create or replace function public.create_public_booking(
  p_service_id uuid,
  p_name text,
  p_whatsapp text,
  p_cpf text,
  p_date date,
  p_start time
)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  svc public.services%rowtype;
  st public.settings%rowtype;
  wh public.working_hours%rowtype;
  v_name text := btrim(coalesce(p_name, ''));
  v_whats text := regexp_replace(coalesce(p_whatsapp, ''), '\D', '', 'g');
  v_cpf text := regexp_replace(coalesce(p_cpf, ''), '\D', '', 'g');
  v_today date := (now() at time zone 'America/Sao_Paulo')::date;
  v_end time;
  v_signal int;
  v_client_id uuid;
  v_booking public.bookings%rowtype;
begin
  if length(v_name) < 2 or length(v_name) > 120 then
    raise exception 'nome inválido';
  end if;
  if length(v_whats) < 10 or length(v_whats) > 13 then
    raise exception 'whatsapp inválido';
  end if;
  if p_date is null or p_date < v_today or p_date > v_today + 180 then
    raise exception 'data fora do período de agendamento';
  end if;
  if p_start is null then
    raise exception 'horário inválido';
  end if;

  select * into svc from public.services
   where id = p_service_id and active = true;
  if not found then
    raise exception 'procedimento indisponível';
  end if;

  select * into st from public.settings where id = 1;
  v_signal := round(svc.price_cents * coalesce(st.signal_percent, 0) / 100.0);
  if v_signal > 0 and length(v_cpf) <> 11 then
    raise exception 'cpf necessário para o sinal';
  end if;
  if v_signal = 0 then
    v_cpf := '';  -- sem sinal, não coletar CPF
  end if;

  if exists (select 1 from public.blocked_days where date = p_date) then
    raise exception 'dia indisponível';
  end if;

  select * into wh from public.working_hours
   where weekday = extract(dow from p_date)::int;
  if not found or wh.closed or wh.open_time is null or wh.close_time is null then
    raise exception 'estúdio fechado nesse dia';
  end if;

  v_end := p_start + make_interval(mins => svc.duration_min);
  if p_start < wh.open_time or v_end > wh.close_time then
    raise exception 'horário fora do funcionamento';
  end if;
  if wh.lunch_start_time is not null and wh.lunch_end_time is not null
     and p_start < wh.lunch_end_time and v_end > wh.lunch_start_time then
    raise exception 'horário de almoço';
  end if;

  -- Anti-corrida: serializa criações do mesmo dia.
  perform pg_advisory_xact_lock(hashtext('sdo-booking-' || p_date::text));

  if exists (
    select 1 from public.bookings b
    where b.date = p_date
      and b.status in ('pending', 'confirmed')
      and p_start < b.end_time and v_end > b.start_time
  ) then
    raise exception 'horário ocupado';
  end if;

  insert into public.clients (name, whatsapp, cpf)
  values (v_name, v_whats, v_cpf)
  on conflict (whatsapp) do update
    set name = excluded.name,
        cpf = case when excluded.cpf <> '' then excluded.cpf
                   else public.clients.cpf end
  returning id into v_client_id;

  insert into public.bookings (
    client_id, service_id, client_name, client_whatsapp, client_cpf,
    service_name, price_cents, duration_min, date, start_time, end_time,
    status, signal_cents, calendar_synced
  ) values (
    v_client_id, svc.id, v_name, v_whats, v_cpf,
    svc.name, svc.price_cents, svc.duration_min, p_date, p_start, v_end,
    'pending', v_signal, false
  )
  returning * into v_booking;

  return jsonb_build_object(
    'id', v_booking.id,
    'service_name', v_booking.service_name,
    'price_cents', v_booking.price_cents,
    'signal_cents', v_booking.signal_cents,
    'duration_min', v_booking.duration_min,
    'date', v_booking.date,
    'start_time', v_booking.start_time,
    'end_time', v_booking.end_time,
    'status', v_booking.status
  );
end $$;
revoke all on function public.create_public_booking(uuid, text, text, text, date, time) from public;
grant execute on function public.create_public_booking(uuid, text, text, text, date, time)
  to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Marcar sincronização com Google Agenda logo após criar (janela de 30 min,
-- só uma vez). Etapa 2: mover isto para dentro da Edge Function.
-- ---------------------------------------------------------------------------
create or replace function public.mark_booking_calendar_synced(
  p_booking_id uuid,
  p_event_id text
)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare n int;
begin
  if p_event_id is null or length(p_event_id) > 200 then
    return false;
  end if;
  update public.bookings
     set calendar_synced = true, calendar_event_id = p_event_id
   where id = p_booking_id
     and calendar_synced = false
     and created_at > now() - interval '30 minutes';
  get diagnostics n = row_count;
  return n > 0;
end $$;
revoke all on function public.mark_booking_calendar_synced(uuid, text) from public;
grant execute on function public.mark_booking_calendar_synced(uuid, text)
  to anon, authenticated;
