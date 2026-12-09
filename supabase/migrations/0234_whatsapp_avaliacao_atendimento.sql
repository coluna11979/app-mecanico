-- Inbox: avaliação do atendimento (nota de 1 a 5 pelo WhatsApp), começa desligada.
-- ✓ Concluir → pesquisa (só se alguém da equipe respondeu e respeitando o intervalo por cliente).
-- Nota alta → agradecimento (+ link do Google da loja, workshops.google_review_url, em {link_google}).
-- Nota baixa → pergunta o motivo, nota na conversa e a conversa fica aberta para a equipe.
-- Resposta que não é nota → mensagem de inválida uma vez; na segunda a pesquisa é cancelada.
-- O webhook grava as respostas (service role); a equipe só lê.

alter table public.whatsapp_settings
  add column if not exists survey_enabled        boolean not null default false,
  add column if not exists survey_message        text not null default 'Olá, {nome}! Como foi seu atendimento com a {oficina}? Responda com uma nota de 1 a 5:

1 😞 Péssimo
2 🙁 Ruim
3 😐 Regular
4 🙂 Bom
5 🤩 Excelente',
  add column if not exists survey_high_min       integer not null default 4 check (survey_high_min between 2 and 5),
  add column if not exists survey_thanks_high    text not null default 'Muito obrigado, {nome}! 🙏 Se puder, conte como foi para mais gente no Google, ajuda demais a gente: {link_google}',
  add column if not exists survey_ask_reason     text not null default 'Poxa, {nome}, sentimos muito. 😔 O que não foi bom? Sua resposta vai direto para o responsável da {oficina}.',
  add column if not exists survey_thanks_low     text not null default 'Obrigado por contar, {nome}. Vamos ver isso e já te damos um retorno.',
  add column if not exists survey_invalid        text not null default 'Desculpe, não entendi. 🙂 Responda só com um número de 1 a 5.',
  add column if not exists survey_timeout_hours  integer not null default 24 check (survey_timeout_hours between 1 and 168),
  add column if not exists survey_interval_hours integer not null default 6 check (survey_interval_hours between 1 and 720);

create table if not exists public.whatsapp_surveys (
  id              uuid primary key default gen_random_uuid(),
  workshop_id     uuid not null references public.workshops(id) on delete cascade,
  chat_id         uuid not null references public.whatsapp_chats(id) on delete cascade,
  -- Quem atendeu (última resposta da equipe antes do ✓ Concluir)
  attendant_id    uuid references auth.users(id) on delete set null,
  attendant_name  text,
  status          text not null default 'pending'
                  check (status in ('pending', 'awaiting_reason', 'done', 'expired', 'cancelled')),
  score           integer check (score between 1 and 5),
  reason          text,
  invalid_count   integer not null default 0,
  asked_at        timestamptz not null default now(),
  expires_at      timestamptz not null,
  answered_at     timestamptz
);
create index if not exists whatsapp_surveys_chat_idx on public.whatsapp_surveys (chat_id, asked_at desc);
create index if not exists whatsapp_surveys_workshop_idx on public.whatsapp_surveys (workshop_id, asked_at desc);

alter table public.whatsapp_surveys enable row level security;

drop policy if exists whatsapp_surveys_read on public.whatsapp_surveys;
create policy whatsapp_surveys_read on public.whatsapp_surveys for select
  using (public.is_workshop_member(workshop_id, auth.uid()) and public.workshop_module_enabled(workshop_id, 'inbox'));

revoke all on public.whatsapp_surveys from anon, authenticated;
grant select on public.whatsapp_surveys to authenticated;

alter table public.whatsapp_messages drop constraint if exists whatsapp_messages_auto_kind_check;
alter table public.whatsapp_messages add constraint whatsapp_messages_auto_kind_check
  check (auto_kind in ('ausencia', 'saudacao', 'despedida', 'transferencia', 'avaliacao'));
