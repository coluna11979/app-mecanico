-- Conversas separadas nos agentes internos (Orçamentista, Diagnóstico, Sócio, Cadastros do admin).
-- Antes cada agente tinha um histórico único e tudo se misturava; agora cada "Nova conversa" é um tópico,
-- e o agente só lê o histórico da conversa aberta. A memória permanente (ai_agent_memories) continua do agente.

create table if not exists public.ai_agent_conversations (
  id          uuid primary key default gen_random_uuid(),
  agent_id    uuid not null references public.ai_agents(id) on delete cascade,
  workshop_id uuid references public.workshops(id) on delete cascade,
  title       text not null default 'Nova conversa',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists ai_agent_conversations_agent_idx on public.ai_agent_conversations (agent_id, updated_at desc);

alter table public.ai_agent_messages
  add column if not exists conversation_id uuid references public.ai_agent_conversations(id) on delete cascade;
create index if not exists ai_agent_messages_conv_idx on public.ai_agent_messages (conversation_id, created_at);

alter table public.ai_agent_conversations enable row level security;

-- Mesmo acesso das mensagens: o dono lê, renomeia e apaga; o superadmin lê (e cuida das do agente dele)
drop policy if exists ai_agent_conversations_read on public.ai_agent_conversations;
create policy ai_agent_conversations_read on public.ai_agent_conversations for select
  using (is_workshop_owner(workshop_id, auth.uid()) or is_admin(auth.uid()));
drop policy if exists ai_agent_conversations_update on public.ai_agent_conversations;
create policy ai_agent_conversations_update on public.ai_agent_conversations for update
  using (is_workshop_owner(workshop_id, auth.uid()) or (workshop_id is null and is_admin(auth.uid())))
  with check (is_workshop_owner(workshop_id, auth.uid()) or (workshop_id is null and is_admin(auth.uid())));
drop policy if exists ai_agent_conversations_delete on public.ai_agent_conversations;
create policy ai_agent_conversations_delete on public.ai_agent_conversations for delete
  using (is_workshop_owner(workshop_id, auth.uid()) or (workshop_id is null and is_admin(auth.uid())));

-- O histórico que já existe vira uma conversa só ("Conversas anteriores"), por agente
do $$
declare a record; v_conv uuid;
begin
  for a in
    select m.agent_id, max(m.workshop_id::text)::uuid as workshop_id, min(m.created_at) as first_at, max(m.created_at) as last_at
      from public.ai_agent_messages m where m.conversation_id is null group by m.agent_id
  loop
    insert into public.ai_agent_conversations (agent_id, workshop_id, title, created_at, updated_at)
    values (a.agent_id, a.workshop_id, 'Conversas anteriores', a.first_at, a.last_at)
    returning id into v_conv;
    update public.ai_agent_messages set conversation_id = v_conv where agent_id = a.agent_id and conversation_id is null;
  end loop;
end $$;
