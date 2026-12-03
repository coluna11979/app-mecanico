-- Assistente de vendas do admin: vender a assinatura mensal (plano VIP) para as oficinas.
-- Playbook (preço, o que inclui, objeções) + registro de contato por oficina/lead + RPC com os sinais de uso.

-- 1) Playbook: uma linha só, o admin preenche; a IA usa como base para ficha e mensagens
create table if not exists public.admin_vendas_playbook (
  id            int primary key default 1 check (id = 1),
  produto       text not null default 'Assinatura MecânicoApp Gestão (plano VIP)',
  preco         text,          -- ex.: "R$ 197/mês, sem fidelidade"
  inclui        text,          -- o que vem no plano
  publico       text,          -- para quem é / quem compra mais
  diferenciais  text,
  objecoes      text,          -- objeção → como responder
  oferta        text,          -- condição de entrada, teste grátis etc.
  tom           text default 'Direto, de igual para igual, linguagem de oficina. Sem exagero e sem promessa de faturamento.',
  updated_at    timestamptz not null default now(),
  updated_by    uuid references public.profiles(id) on delete set null
);
insert into public.admin_vendas_playbook (id) values (1) on conflict do nothing;

alter table public.admin_vendas_playbook enable row level security;
drop policy if exists admin_all_vendas_playbook on public.admin_vendas_playbook;
create policy admin_all_vendas_playbook on public.admin_vendas_playbook for all to authenticated
  using (public.is_admin(auth.uid())) with check (public.is_admin(auth.uid()));

-- 2) Registro de contato: em que pé está a conversa com cada oficina (ou lead de oficina)
create table if not exists public.admin_vendas_contatos (
  id               uuid primary key default gen_random_uuid(),
  workshop_id      uuid unique references public.workshops(id) on delete cascade,
  lead_id          uuid unique references public.leads(id) on delete cascade,
  estagio          text not null default 'a_abordar'
                   check (estagio in ('a_abordar', 'conversando', 'proposta', 'assinou', 'perdeu')),
  ultimo_contato   timestamptz,
  proximo_contato  date,
  notas            text,
  motivo_perda     text,
  updated_at       timestamptz not null default now(),
  updated_by       uuid references public.profiles(id) on delete set null,
  check (num_nonnulls(workshop_id, lead_id) = 1)
);

alter table public.admin_vendas_contatos enable row level security;
drop policy if exists admin_all_vendas_contatos on public.admin_vendas_contatos;
create policy admin_all_vendas_contatos on public.admin_vendas_contatos for all to authenticated
  using (public.is_admin(auth.uid())) with check (public.is_admin(auth.uid()));

-- 3) Sinais de uso de cada oficina que ainda não assina (agregado no banco: pouco egress)
create or replace function public.admin_vendas_oportunidades()
returns table (
  workshop_id      uuid,
  nome             text,
  cidade           text,
  estado           text,
  dono_nome        text,
  dono_telefone    text,
  dono_email       text,
  criado_em        timestamptz,
  ultimo_acesso    timestamptz,
  acessos          int,
  os_total         int,
  os_30d           int,
  os_7d            int,
  ultima_os        timestamptz,
  faturado_30d     numeric,
  demandas_total   int,
  equipe           int,
  plano            text,
  vip_until        timestamptz
)
language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_admin(auth.uid()) then
    raise exception 'apenas admin';
  end if;

  return query
  select w.id, w.business_name, w.city, w.state,
         p.full_name, p.phone, u.email::text,
         w.created_at, p.last_seen_at, p.access_count,
         coalesce(so.total, 0)::int, coalesce(so.d30, 0)::int, coalesce(so.d7, 0)::int, so.ultima,
         coalesce(so.fat30, 0)::numeric,
         coalesce(j.total, 0)::int,
         coalesce(wm.total, 0)::int,
         coalesce(wp.plan, 'free'), wp.vip_until
  from public.workshops w
  left join public.profiles p on p.id = w.profile_id
  left join auth.users u on u.id = w.profile_id
  left join public.workshop_plans wp on wp.workshop_id = w.id
  left join lateral (
    select count(*) total,
           count(*) filter (where s.created_at > now() - interval '30 days') d30,
           count(*) filter (where s.created_at > now() - interval '7 days') d7,
           max(s.created_at) ultima,
           sum(coalesce(s.paid_amount, s.price, 0)) filter (where s.created_at > now() - interval '30 days') fat30
    from public.service_orders s where s.workshop_id = w.id
  ) so on true
  left join lateral (select count(*) total from public.jobs jb where jb.workshop_id = w.id) j on true
  left join lateral (select count(*) total from public.workshop_mechanics m where m.workshop_id = w.id) wm on true;
end;
$$;

revoke all on function public.admin_vendas_oportunidades() from public, anon;
grant execute on function public.admin_vendas_oportunidades() to authenticated;
