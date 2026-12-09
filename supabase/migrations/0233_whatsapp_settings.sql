-- Inbox: configurações do WhatsApp da oficina (uma linha por oficina, tudo começa desligado).
-- Horário de atendimento por dia + mensagem de ausência (com limite de envios por atendimento) e
-- mensagens automáticas: saudação (conversa nova ou cliente voltando), despedida (✓ Concluir) e
-- transferência de setor. Ausência e saudação saem pelo whatsapp-webhook; despedida e transferência
-- pelo whatsapp-send (o Inbox manda o texto salvo). Onde a Recepção (IA) está ligada, ela responde
-- no lugar da saudação e da ausência.
--
-- hours: 7 itens, domingo = 0 → { "mode": "open" | "closed" | "hours", "start": "08:00", "end": "18:00" }

create table if not exists public.whatsapp_settings (
  workshop_id         uuid primary key references public.workshops(id) on delete cascade,
  hours_enabled       boolean not null default false,
  hours               jsonb not null default '[
    {"mode":"closed","start":"08:00","end":"12:00"},
    {"mode":"hours","start":"08:00","end":"18:00"},
    {"mode":"hours","start":"08:00","end":"18:00"},
    {"mode":"hours","start":"08:00","end":"18:00"},
    {"mode":"hours","start":"08:00","end":"18:00"},
    {"mode":"hours","start":"08:00","end":"18:00"},
    {"mode":"hours","start":"08:00","end":"12:00"}
  ]'::jsonb,
  away_message        text not null default 'Olá, {nome}! Recebemos sua mensagem 🙂 Estamos fora do horário de atendimento agora, mas respondemos assim que abrirmos.',
  away_max            integer not null default 3 check (away_max between 1 and 20),
  away_when_open      boolean not null default true,
  greeting_enabled    boolean not null default false,
  greeting_message    text not null default 'Olá, {nome}! Obrigado por chamar a {oficina} 👋 Em instantes alguém da equipe te responde.',
  greeting_gap_hours  integer not null default 24 check (greeting_gap_hours between 1 and 720),
  farewell_enabled    boolean not null default false,
  farewell_message    text not null default 'Obrigado pelo contato, {nome}! Qualquer coisa é só chamar por aqui. 🚗',
  transfer_enabled    boolean not null default false,
  transfer_message    text not null default 'Certo, {nome}! Vou te passar para o nosso {setor}, que já vai te atender por aqui. 👍',
  updated_at          timestamptz not null default now()
);

alter table public.whatsapp_settings enable row level security;

drop policy if exists whatsapp_settings_all on public.whatsapp_settings;
create policy whatsapp_settings_all on public.whatsapp_settings for all
  using (public.is_workshop_member(workshop_id, auth.uid()) and public.workshop_module_enabled(workshop_id, 'inbox'))
  with check (public.is_workshop_member(workshop_id, auth.uid()) and public.workshop_module_enabled(workshop_id, 'inbox'));

revoke all on public.whatsapp_settings from anon, authenticated;
grant select, insert, update on public.whatsapp_settings to authenticated;

-- Mensagem automática (ausencia | saudacao | despedida | transferencia): fica fora do tempo de
-- resposta do Painel e conta o limite de ausência por atendimento
alter table public.whatsapp_messages
  add column if not exists auto_kind text check (auto_kind in ('ausencia', 'saudacao', 'despedida', 'transferencia'));
