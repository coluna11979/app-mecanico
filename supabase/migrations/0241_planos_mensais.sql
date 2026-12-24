-- Planos mensais da oficina (Atendimento, Gestão, Completo).
-- Só guarda qual plano foi vendido e por quanto: o que a oficina enxerga continua em workshop_modules.
-- `plan` segue 'free' | 'vip' (vip = plano pago ativo); `tier` diz qual dos três. Vazio = VIP antigo, sem plano definido.
alter table public.workshop_plans
  add column if not exists tier text,
  add column if not exists price_month numeric(10,2);

alter table public.workshop_plans drop constraint if exists workshop_plans_tier_check;
alter table public.workshop_plans add constraint workshop_plans_tier_check
  check (tier is null or tier in ('atendimento', 'gestao', 'completo'));

alter table public.workshop_plans drop constraint if exists workshop_plans_price_month_check;
alter table public.workshop_plans add constraint workshop_plans_price_month_check
  check (price_month is null or price_month >= 0);
