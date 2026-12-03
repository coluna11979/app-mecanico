-- Regra de comissão de cada loja: % sobre "serviço + peças" e % sobre "mão de obra" (sem peça).
-- Antes era 4% / 10% fixos para todas as lojas; sem linha aqui a loja segue com 4% / 10%.
-- Só guarda as percentagens: a base (svc_base / mo_base) continua vindo da view os_commission_base.

create table if not exists public.workshop_commission_rule (
  workshop_id     uuid primary key references public.workshops(id) on delete cascade,
  service_percent numeric not null default 4  check (service_percent >= 0 and service_percent <= 100),
  labor_percent   numeric not null default 10 check (labor_percent >= 0 and labor_percent <= 100),
  updated_at      timestamptz not null default now()
);

alter table public.workshop_commission_rule enable row level security;

drop policy if exists workshop_commission_rule_read on public.workshop_commission_rule;
create policy workshop_commission_rule_read on public.workshop_commission_rule for select
  using (is_workshop_member(workshop_id, auth.uid()) or is_admin(auth.uid()));

drop policy if exists workshop_commission_rule_write on public.workshop_commission_rule;
create policy workshop_commission_rule_write on public.workshop_commission_rule for all
  using (is_workshop_owner(workshop_id, auth.uid()) or is_admin(auth.uid()))
  with check (is_workshop_owner(workshop_id, auth.uid()) or is_admin(auth.uid()));
