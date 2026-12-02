-- Regra "para quem fizer" (sem colaborador) não paga quem é "Só salário fixo".
-- Salário fixo só recebe regra cadastrada com o nome dele (ex.: Edson: 10% do alinhamento).
do $$
declare v text; n text;
begin
  v := pg_get_viewdef('public.os_commission_base'::regclass, true);
  n := regexp_replace(v,
    'OR cr\.mechanic_id IS NULL AND',
    'OR cr.mechanic_id IS NULL AND NOT (EXISTS ( SELECT 1 FROM workshop_mechanics wm WHERE wm.id = CASE WHEN r.v2 THEN r.new_mech ELSE r.old_mech END AND wm.no_commission)) AND');
  if n = v then raise exception 'os_commission_base: trecho da regra sem colaborador não encontrado'; end if;
  execute 'create or replace view public.os_commission_base with (security_invoker = true) as ' || n;
end $$;
