-- Bots de anúncio com editor de fluxo: o desenho (blocos + setas) fica em whatsapp_ad_bots.flow.
-- Bot sem flow continua funcionando: o servidor monta o fluxo simples (boas-vindas → pergunta → equipe).
-- A sessão guarda em que bloco o cliente está e as respostas (variáveis) até entregar para a equipe.

alter table public.whatsapp_ad_bots add column if not exists flow jsonb;

alter table public.whatsapp_bot_sessions
  add column if not exists node_id       text,
  add column if not exists vars          jsonb not null default '{}'::jsonb,
  add column if not exists invalid_count integer not null default 0;
