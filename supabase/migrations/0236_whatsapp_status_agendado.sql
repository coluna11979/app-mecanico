-- Status do WhatsApp agendado: a oficina programa texto, foto ou vídeo para sair no status do número conectado.
-- A tela grava 'scheduled' (data/hora; "publicar agora" = agora); a edge function whatsapp-status-dispatch
-- (pg_cron, a cada minuto) publica pela UAZAPI (/send/status). Arquivos no bucket whatsapp-media, pasta <oficina>/status/.

create table if not exists public.whatsapp_status_posts (
  id               uuid primary key default gen_random_uuid(),
  workshop_id      uuid not null references public.workshops(id) on delete cascade,
  kind             text not null check (kind in ('text', 'image', 'video')),
  text             text check (char_length(text) <= 656),
  background_color integer check (background_color between 1 and 19),
  font             integer check (font in (0, 1, 2, 6, 7, 8, 9, 10)),
  media_path       text,
  mimetype         text,
  scheduled_at     timestamptz not null,
  retry_at         timestamptz,
  status           text not null default 'scheduled'
                   check (status in ('scheduled', 'sending', 'posted', 'failed', 'cancelled')),
  attempts         integer not null default 0,
  claimed_at       timestamptz,
  posted_at        timestamptz,
  message_id       text,
  error            text,
  created_by       uuid references auth.users(id) on delete set null,
  created_by_name  text,
  created_at       timestamptz not null default now(),
  check ((kind = 'text' and coalesce(btrim(text), '') <> '') or (kind <> 'text' and media_path is not null))
);
create index if not exists whatsapp_status_posts_ws_idx on public.whatsapp_status_posts (workshop_id, scheduled_at desc);
create index if not exists whatsapp_status_posts_due_idx on public.whatsapp_status_posts (status, scheduled_at);

alter table public.whatsapp_status_posts enable row level security;

drop policy if exists whatsapp_status_posts_select on public.whatsapp_status_posts;
create policy whatsapp_status_posts_select on public.whatsapp_status_posts for select
  using (public.is_workshop_member(workshop_id, auth.uid()) and public.workshop_module_enabled(workshop_id, 'inbox'));

drop policy if exists whatsapp_status_posts_insert on public.whatsapp_status_posts;
create policy whatsapp_status_posts_insert on public.whatsapp_status_posts for insert
  with check (public.is_workshop_member(workshop_id, auth.uid()) and public.workshop_module_enabled(workshop_id, 'inbox')
              and status = 'scheduled');

-- Só mexe no que ainda não saiu (agendado, cancelado ou com falha); nunca marca como publicado
drop policy if exists whatsapp_status_posts_update on public.whatsapp_status_posts;
create policy whatsapp_status_posts_update on public.whatsapp_status_posts for update
  using (public.is_workshop_member(workshop_id, auth.uid()) and public.workshop_module_enabled(workshop_id, 'inbox')
         and status in ('scheduled', 'failed', 'cancelled'))
  with check (public.is_workshop_member(workshop_id, auth.uid()) and status in ('scheduled', 'cancelled'));

drop policy if exists whatsapp_status_posts_delete on public.whatsapp_status_posts;
create policy whatsapp_status_posts_delete on public.whatsapp_status_posts for delete
  using (public.is_workshop_member(workshop_id, auth.uid()) and status <> 'sending');

-- Tela atualiza sozinha quando a rotina publica
do $$ begin
  alter publication supabase_realtime add table public.whatsapp_status_posts;
exception when duplicate_object then null; end $$;

/* ── Pega os status vencidos (uma vez por worker) ───────────────────────────── */
create or replace function public.wa_status_claim(p_limit integer default 10)
returns setof public.whatsapp_status_posts
language plpgsql
security definer
set search_path = public
as $$
begin
  update whatsapp_status_posts set status = 'scheduled', claimed_at = null
   where status = 'sending' and claimed_at < now() - interval '10 minutes';
  return query
    update whatsapp_status_posts p set status = 'sending', claimed_at = now()
     where p.id in (select id from whatsapp_status_posts
                     where status = 'scheduled' and coalesce(retry_at, scheduled_at) <= now()
                     order by scheduled_at limit greatest(1, least(p_limit, 30)) for update skip locked)
    returning p.*;
end $$;
revoke all on function public.wa_status_claim(integer) from public, anon, authenticated;
grant execute on function public.wa_status_claim(integer) to service_role;

/* ── Segredo do cron + agenda (a cada minuto) ──────────────────────────────── */
insert into public.app_settings (key, value, is_public) values
  ('wa_status_cron_secret', replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''), false)
on conflict (key) do nothing;

select cron.unschedule('whatsapp-status-dispatch') where exists (select 1 from cron.job where jobname = 'whatsapp-status-dispatch');
select cron.schedule(
  'whatsapp-status-dispatch',
  '* * * * *',
  $job$
  select net.http_post(
    url := 'https://qpwdwjzbgasjsnzpgcyo.supabase.co/functions/v1/whatsapp-status-dispatch',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select value from public.app_settings where key = 'wa_status_cron_secret')
    ),
    body := '{"source":"cron"}'::jsonb
  )
  -- Só chama a função quando tem status para sair (não gasta chamada à toa a cada minuto)
  where exists (select 1 from public.whatsapp_status_posts
                 where (status = 'scheduled' and coalesce(retry_at, scheduled_at) <= now())
                    or (status = 'sending' and claimed_at < now() - interval '10 minutes'));
  $job$
);

-- Retorno da UAZAPI (debug): para quantos contatos o WhatsApp mandou, privacidade do status etc.
alter table public.whatsapp_status_posts add column if not exists audience jsonb;
