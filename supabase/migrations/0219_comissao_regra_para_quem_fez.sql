-- Comissão personalizada por serviço (tela do serviço): regra SEM colaborador com % ou valor fixo
-- paga para quem fez o item. Antes, regra sem colaborador só tirava o item da conta dos 4%/10%.
-- Regras existentes sem colaborador têm valor 0 e % 0 → nada muda para elas.
do $$
declare v text; n text;
begin
  v := pg_get_viewdef('public.os_commission_base'::regclass, true);
  n := regexp_replace(v,
    'cr\.mechanic_id =\s*CASE\s*WHEN r\.v2 THEN r\.new_mech\s*ELSE r\.old_mech\s*END',
    '(cr.mechanic_id = CASE WHEN r.v2 THEN r.new_mech ELSE r.old_mech END OR (cr.mechanic_id IS NULL AND CASE WHEN r.v2 THEN r.new_mech ELSE r.old_mech END IS NOT NULL))');
  if n = v then raise exception 'os_commission_base: trecho da regra por colaborador não encontrado'; end if;
  execute 'create or replace view public.os_commission_base with (security_invoker = true) as ' || n;
end $$;
