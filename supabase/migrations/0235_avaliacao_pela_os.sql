-- Avaliação do atendimento passa a sair pela OS: X horas (padrão 3) depois de a OS ser concluída,
-- e não mais no ✓ Concluir da conversa. Sem OS concluída, não há pesquisa.
-- Gatilho da OS só enfileira (status 'scheduled'); a edge function whatsapp-survey-dispatch (pg_cron, 5 min)
-- envia no horário de atendimento, cria a conversa se preciso e abre a pesquisa ('pending').
-- Onde o agente de CS (pós-venda) está ligado, ele já pede a avaliação: a pesquisa é pulada.

alter table public.whatsapp_settings
  add column if not exists survey_delay_hours integer not null default 3 check (survey_delay_hours between 0 and 72);

alter table public.whatsapp_surveys
  add column if not exists service_order_id uuid references public.service_orders(id) on delete cascade,
  add column if not exists customer_id      uuid references public.customers(id) on delete cascade,
  add column if not exists send_at          timestamptz,
  add column if not exists claimed_at       timestamptz,
  add column if not exists detail           text;
alter table public.whatsapp_surveys alter column chat_id drop not null;
alter table public.whatsapp_surveys alter column expires_at drop not null;
alter table public.whatsapp_surveys drop constraint if exists whatsapp_surveys_status_check;
alter table public.whatsapp_surveys add constraint whatsapp_surveys_status_check
  check (status in ('scheduled', 'sending', 'skipped', 'pending', 'awaiting_reason', 'done', 'expired', 'cancelled'));
create unique index if not exists whatsapp_surveys_os_uniq on public.whatsapp_surveys (service_order_id);
create index if not exists whatsapp_surveys_due_idx on public.whatsapp_surveys (status, send_at);
create index if not exists whatsapp_surveys_customer_idx on public.whatsapp_surveys (customer_id, asked_at desc);

/* ── OS concluída → pesquisa agendada ───────────────────────────────────────── */
create or replace function public.wa_survey_enqueue()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  st record;
  c  record;
begin
  if new.status <> 'completed' or old.status is not distinct from 'completed' then return new; end if;
  if new.customer_id is null or coalesce(new.source, '') in ('paper_import', 'demo', 'balcao') then return new; end if;

  select survey_enabled, survey_delay_hours, survey_interval_hours into st
    from whatsapp_settings where workshop_id = new.workshop_id;
  if not found or not st.survey_enabled then return new; end if;
  if not workshop_module_enabled(new.workshop_id, 'inbox') then return new; end if;

  select phone, contact_opt_out into c from customers where id = new.customer_id;
  if not found or c.phone is null or btrim(c.phone) = '' or coalesce(c.contact_opt_out, false) then return new; end if;

  -- Mesmo cliente com pesquisa recente (ex.: duas OS no mesmo dia): uma só
  if exists (select 1 from whatsapp_surveys s where s.customer_id = new.customer_id
               and s.status not in ('skipped', 'cancelled')
               and coalesce(s.send_at, s.asked_at) > now() - make_interval(hours => st.survey_interval_hours)) then
    return new;
  end if;

  insert into whatsapp_surveys (workshop_id, service_order_id, customer_id, attendant_name, status, send_at)
  values (new.workshop_id, new.id, new.customer_id, nullif(btrim(new.mechanic_name), ''), 'scheduled',
          coalesce(new.completed_at, now()) + make_interval(hours => st.survey_delay_hours))
  on conflict (service_order_id) do nothing;
  return new;
end $$;

drop trigger if exists trg_service_orders_wa_survey on public.service_orders;
create trigger trg_service_orders_wa_survey after update of status on public.service_orders
  for each row execute function public.wa_survey_enqueue();

/* ── Pega as pesquisas vencidas (uma vez por worker) ────────────────────────── */
create or replace function public.wa_survey_claim(p_limit integer default 15)
returns setof public.whatsapp_surveys
language plpgsql
security definer
set search_path = public
as $$
begin
  update whatsapp_surveys set status = 'scheduled', claimed_at = null
   where status = 'sending' and claimed_at < now() - interval '15 minutes';
  return query
    update whatsapp_surveys s set status = 'sending', claimed_at = now()
     where s.id in (select id from whatsapp_surveys where status = 'scheduled' and send_at <= now()
                    order by send_at limit greatest(1, least(p_limit, 40)) for update skip locked)
    returning s.*;
end $$;
revoke all on function public.wa_survey_claim(integer) from public, anon, authenticated;
grant execute on function public.wa_survey_claim(integer) to service_role;

/* ── Segredo do cron + agenda (a cada 5 min) ───────────────────────────────── */
insert into public.app_settings (key, value, is_public) values
  ('wa_survey_cron_secret', replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''), false)
on conflict (key) do nothing;

select cron.unschedule('whatsapp-survey-dispatch') where exists (select 1 from cron.job where jobname = 'whatsapp-survey-dispatch');
select cron.schedule(
  'whatsapp-survey-dispatch',
  '*/5 * * * *',
  $job$
  select net.http_post(
    url := 'https://qpwdwjzbgasjsnzpgcyo.supabase.co/functions/v1/whatsapp-survey-dispatch',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select value from public.app_settings where key = 'wa_survey_cron_secret')
    ),
    body := '{"source":"cron"}'::jsonb
  );
  $job$
);
