-- Os três planos passam a ser: Gratuito (só o painel do MecânicoApp), Gestão Completa (tudo, menos agentes de IA)
-- e VIP (tudo; mensalidade definida depois do diagnóstico). Entra também a taxa única de implantação.
-- No Gratuito `plan` fica 'free'; nos outros dois, 'vip' (plano pago ativo).
alter table public.workshop_plans
  add column if not exists setup_fee numeric(10,2);

alter table public.workshop_plans drop constraint if exists workshop_plans_tier_check;
update public.workshop_plans set tier = 'vip'    where tier = 'completo';
update public.workshop_plans set tier = 'gestao' where tier = 'atendimento';
alter table public.workshop_plans add constraint workshop_plans_tier_check
  check (tier is null or tier in ('gratuito', 'gestao', 'vip'));

alter table public.workshop_plans drop constraint if exists workshop_plans_setup_fee_check;
alter table public.workshop_plans add constraint workshop_plans_setup_fee_check
  check (setup_fee is null or setup_fee >= 0);
