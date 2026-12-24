-- Bots de anúncio: recepcionam quem chega pelo anúncio (mensagem pronta com palavra-chave).
-- Não vendem: dão boas-vindas, fazem uma pergunta opcional (com ou sem botões), agradecem e entregam
-- para a equipe no setor escolhido, com a origem marcada na conversa ("📣 Pneu 175/60/14").
-- Quem roda é o whatsapp-webhook (_shared/whatsappBots.ts).

create table if not exists public.whatsapp_ad_bots (
  id              uuid primary key default gen_random_uuid(),
  workshop_id     uuid not null references public.workshops(id) on delete cascade,
  name            text not null check (char_length(btrim(name)) between 1 and 60),
  keywords        text[] not null default '{}',
  enabled         boolean not null default true,
  welcome_message text not null default '',
  question        text,
  buttons         text[] not null default '{}' check (cardinality(buttons) <= 3),
  closing_message text not null default '',
  sector_id       uuid references public.whatsapp_sectors(id) on delete set null,
  valid_until     date,
  position        integer not null default 0,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists whatsapp_ad_bots_ws_idx on public.whatsapp_ad_bots (workshop_id, position);

alter table public.whatsapp_ad_bots enable row level security;
drop policy if exists whatsapp_ad_bots_all on public.whatsapp_ad_bots;
create policy whatsapp_ad_bots_all on public.whatsapp_ad_bots for all
  using (public.is_workshop_member(workshop_id, auth.uid()) and public.workshop_module_enabled(workshop_id, 'inbox'))
  with check (public.is_workshop_member(workshop_id, auth.uid()) and public.workshop_module_enabled(workshop_id, 'inbox'));

-- Cada vez que um bot recepciona alguém (conta conversas por anúncio e guarda a resposta da pergunta)
create table if not exists public.whatsapp_bot_sessions (
  id          uuid primary key default gen_random_uuid(),
  workshop_id uuid not null references public.workshops(id) on delete cascade,
  chat_id     uuid not null references public.whatsapp_chats(id) on delete cascade,
  bot_id      uuid references public.whatsapp_ad_bots(id) on delete set null,
  bot_name    text not null,
  status      text not null default 'awaiting_answer' check (status in ('awaiting_answer', 'done', 'cancelled', 'expired')),
  answer      text,
  started_at  timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists whatsapp_bot_sessions_ws_idx on public.whatsapp_bot_sessions (workshop_id, started_at desc);
create index if not exists whatsapp_bot_sessions_chat_idx on public.whatsapp_bot_sessions (chat_id, started_at desc);

alter table public.whatsapp_bot_sessions enable row level security;
drop policy if exists whatsapp_bot_sessions_read on public.whatsapp_bot_sessions;
create policy whatsapp_bot_sessions_read on public.whatsapp_bot_sessions for select
  using (public.is_workshop_member(workshop_id, auth.uid()) and public.workshop_module_enabled(workshop_id, 'inbox'));

-- Origem da conversa: 'anuncio' + nome do bot (mostrado como etiqueta na lista e no painel do cliente)
alter table public.whatsapp_chats add column if not exists source_label text;
comment on column public.whatsapp_chats.source is 'Origem da conversa: site = site da oficina; anuncio = bot de anúncio (source_label = nome)';

alter table public.whatsapp_messages drop constraint if exists whatsapp_messages_auto_kind_check;
alter table public.whatsapp_messages add constraint whatsapp_messages_auto_kind_check
  check (auto_kind in ('ausencia', 'saudacao', 'despedida', 'transferencia', 'avaliacao', 'bot'));
