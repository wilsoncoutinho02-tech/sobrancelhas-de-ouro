-- 002 — horário de almoço por dia da semana em working_hours
-- Rode no SQL Editor do Supabase (projeto sobrancelhas-de-ouro).
-- Idempotente: pode rodar mais de uma vez sem erro.
--
-- lunch_start_time / lunch_end_time são OPCIONAIS e configurados pelo ADM
-- (aba Horários), um intervalo por dia da semana. Os dois nulos = sem
-- almoço naquele dia (comportamento de antes). Nenhum horário é gravado
-- aqui: o ADM escolhe. Com almoço, o app só oferece atendimentos que
-- terminam até o início do almoço e recomeça a grade no fim dele.
alter table public.working_hours add column if not exists lunch_start_time time;
alter table public.working_hours add column if not exists lunch_end_time time;

-- Coerência: ou os dois nulos, ou início < fim dentro de abertura/fechamento
-- (em dia fechado, ou sem abertura/fechamento cadastrados, só exige início < fim).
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
