-- Nota fiscal pela Focus NFe — Fase 1: NF-e de peças (produto).
--   • fiscal_config  : dados fiscais da loja (visíveis para a oficina; NÃO guarda o token).
--   • fiscal_secrets : token da Focus — só as funções do servidor leem (RLS ligada, sem política).
--   • nfe_emissions  : histórico das notas emitidas por OS.
--   • Peça ganha NCM/CFOP/CSOSN/origem; cliente ganha endereço completo (CEP, número, bairro, IBGE).
-- Tudo nasce em 'homologacao'. Produção só quando a oficina trocar o ambiente.

-- ── Dados fiscais da loja ───────────────────────────────────────────────────
create table if not exists public.fiscal_config (
  workshop_id          uuid primary key references public.workshops(id) on delete cascade,
  razao_social         text not null,
  nome_fantasia        text,
  cnpj                 text not null check (cnpj ~ '^[0-9]{14}$'),
  inscricao_estadual   text,
  inscricao_municipal  text,
  crt                  smallint not null default 1 check (crt in (1, 2, 3)),  -- 1 Simples, 2 Simples excesso, 3 normal
  logradouro           text,
  numero               text,
  complemento          text,
  bairro               text,
  municipio            text,
  uf                   text check (uf is null or length(uf) = 2),
  cep                  text,
  codigo_municipio     text,                       -- IBGE (7 dígitos)
  telefone             text,
  ambiente             text not null default 'homologacao' check (ambiente in ('homologacao', 'producao')),
  nfe_serie            integer not null default 1 check (nfe_serie > 0),
  nfe_ultimo_numero    integer not null default 0 check (nfe_ultimo_numero >= 0),
  natureza_operacao    text not null default 'Venda de mercadorias',
  cfop_padrao          text not null default '5102',
  csosn_padrao         text not null default '102',
  token_set            boolean not null default false,   -- só informa se há token; o token está em fiscal_secrets
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

alter table public.fiscal_config enable row level security;
drop policy if exists fiscal_config_read on public.fiscal_config;
create policy fiscal_config_read on public.fiscal_config for select
  using (is_workshop_member(workshop_id, auth.uid()) or is_admin(auth.uid()));
drop policy if exists fiscal_config_write on public.fiscal_config;
create policy fiscal_config_write on public.fiscal_config for all
  using      (is_workshop_owner(workshop_id, auth.uid()) or is_admin(auth.uid()))
  with check (is_workshop_owner(workshop_id, auth.uid()) or is_admin(auth.uid()));

-- O dono não consegue marcar token_set nem mexer na numeração pelo app: só a função do servidor.
create or replace function public.fiscal_config_guard()
returns trigger language plpgsql set search_path = public as $$
begin
  if auth.role() = 'service_role' then return new; end if;
  if tg_op = 'INSERT' then
    new.token_set := false;
    new.nfe_ultimo_numero := 0;
  else
    new.token_set := old.token_set;
    new.nfe_ultimo_numero := old.nfe_ultimo_numero;
  end if;
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists trg_fiscal_config_guard on public.fiscal_config;
create trigger trg_fiscal_config_guard before insert or update on public.fiscal_config
  for each row execute function public.fiscal_config_guard();

-- ── Token da Focus (nunca legível pelo app) ─────────────────────────────────
create table if not exists public.fiscal_secrets (
  workshop_id   uuid primary key references public.workshops(id) on delete cascade,
  focus_token   text not null,
  updated_at    timestamptz not null default now()
);
alter table public.fiscal_secrets enable row level security;   -- sem política: só service_role
revoke all on public.fiscal_secrets from anon, authenticated;

-- ── Notas emitidas ──────────────────────────────────────────────────────────
create table if not exists public.nfe_emissions (
  id                uuid primary key default uuid_generate_v4(),
  workshop_id       uuid not null references public.workshops(id) on delete cascade,
  service_order_id  uuid references public.service_orders(id) on delete set null,
  reference         text not null unique,            -- ref enviada à Focus
  ambiente          text not null check (ambiente in ('homologacao', 'producao')),
  serie             integer not null,
  numero            integer not null,
  status            text not null default 'processando_autorizacao'
                    check (status in ('processando_autorizacao', 'autorizado', 'erro_autorizacao', 'cancelado', 'denegado')),
  chave_nfe         text,
  danfe_url         text,
  xml_url           text,
  valor_total       numeric not null default 0,
  destinatario_nome text,
  destinatario_doc  text,
  mensagem          text,                            -- erro / motivo da rejeição
  focus_response    jsonb,
  cancel_reason     text,
  cancelled_at      timestamptz,
  created_by        uuid default auth.uid(),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index if not exists nfe_emissions_workshop_idx on public.nfe_emissions (workshop_id, created_at desc);
create index if not exists nfe_emissions_os_idx on public.nfe_emissions (service_order_id);

alter table public.nfe_emissions enable row level security;
drop policy if exists nfe_emissions_read on public.nfe_emissions;
create policy nfe_emissions_read on public.nfe_emissions for select
  using (is_workshop_member(workshop_id, auth.uid()) or is_admin(auth.uid()));
-- escrita só pela função do servidor (service_role ignora RLS)

-- ── Numeração da NF-e: uma por vez, sem pular nem repetir ───────────────────
create or replace function public.nfe_next_number(_workshop_id uuid)
returns table (serie integer, numero integer)
language plpgsql security definer set search_path = public as $$
begin
  return query
    update public.fiscal_config
       set nfe_ultimo_numero = nfe_ultimo_numero + 1, updated_at = now()
     where workshop_id = _workshop_id
    returning nfe_serie, nfe_ultimo_numero;
end;
$$;
revoke all on function public.nfe_next_number(uuid) from public, anon, authenticated;
grant execute on function public.nfe_next_number(uuid) to service_role;

-- ── Peça: dados fiscais ─────────────────────────────────────────────────────
alter table public.workshop_parts
  add column if not exists ncm    text check (ncm is null or ncm ~ '^[0-9]{8}$'),
  add column if not exists cfop   text check (cfop is null or cfop ~ '^[0-9]{4}$'),
  add column if not exists csosn  text check (csosn is null or csosn ~ '^[0-9]{3}$'),
  add column if not exists origem smallint not null default 0 check (origem between 0 and 8);

-- ── Cliente: endereço completo para o destinatário da nota ─────────────────
alter table public.customers
  add column if not exists cep            text,
  add column if not exists address_number text,
  add column if not exists neighborhood   text,
  add column if not exists state          text check (state is null or length(state) = 2),
  add column if not exists city_ibge      text,
  add column if not exists cnpj           text;       -- empresa; para pessoa física segue o campo cpf
