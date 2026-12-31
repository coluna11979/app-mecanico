-- ETAPA 1 de 2 (só acrescenta, pode entrar antes do site novo).
-- Hoje mechanics tem SELECT liberado a qualquer um, até sem login, com CPF, PIX, endereço, nome da mãe...
-- Esta view é o caminho do cadastro completo: o próprio mecânico vê a linha dele, o admin vê todas.
-- Roda como dona (sem security_invoker) porque a 0248 tira dos usuários a leitura dessas colunas na tabela.
create or replace view public.mechanics_private with (security_barrier = true) as
  select m.* from public.mechanics m
  where m.profile_id = (select auth.uid()) or (select public.is_admin(auth.uid()));

-- Só leitura: a view é atualizável por natureza e passaria por cima do RLS se tivesse escrita
revoke all on public.mechanics_private from public, anon, authenticated;
grant select on public.mechanics_private to authenticated;

-- Referências de trabalho para a oficina, só de quem está com demanda dela em andamento.
-- Sem o telefone de quem indicou; fica de fora a que tem telefone inválido ou do próprio mecânico.
create or replace function public.get_job_mechanic_references(p_workshop_id uuid)
returns table (mechanic_id uuid, pos integer, name text, note text)
language sql stable security definer set search_path to 'public'
as $$
  with mechs as (
    select distinct m.id, m.work_reference, right(regexp_replace(coalesce(p.phone, ''), '\D', '', 'g'), 11) as own
    from jobs j
    join mechanics m on m.id = j.mechanic_id
    join profiles p on p.id = m.profile_id
    where j.workshop_id = p_workshop_id
      and j.status::text in ('assigned', 'in_progress')
      and is_workshop_member(p_workshop_id, auth.uid())
  ), lines as (
    select s.id, s.own, l.n::int as n, btrim(l.line) as line,
      substring(l.line from '\(?\d{2}\)?[\s.-]?\d{4,5}[\s.-]?\d{4}(?!\d)') as phone
    from mechs s
    cross join lateral regexp_split_to_table(coalesce(s.work_reference, ''), '\r?\n') with ordinality as l(line, n)
  ), parts as (
    select id, own, n, regexp_replace(phone, '\D', '', 'g') as d,
      case when phone is null then line else left(line, strpos(line, phone) - 1) end as nm,
      case when phone is null then '' else substr(line, strpos(line, phone) + length(phone)) end as nt
    from lines where line <> ''
  ), clean as (
    select id, own, n, d,
      btrim(regexp_replace(regexp_replace(nm, '(\+?55\s?)?(\(?\d{2}\)?[\s.-]?)?\m(?!(19|20)\d{2}-(19|20)\d{2}\M)\d{4,5}[\s.-]?\d{4}\M', '', 'g'), '\s{2,}', ' ', 'g'), ' ·—–-') as nm,
      btrim(regexp_replace(regexp_replace(nt, '(\+?55\s?)?(\(?\d{2}\)?[\s.-]?)?\m(?!(19|20)\d{2}-(19|20)\d{2}\M)\d{4,5}[\s.-]?\d{4}\M', '', 'g'), '\s{2,}', ' ', 'g'), ' ·—–-') as nt
    from parts
  )
  select id, n, nm, nt from clean
  where nm <> ''
    and (d is null or (d <> own and left(d, 2)::int >= 11 and substr(d, 4) !~ '^(\d)\1*$'))
  order by id, n;
$$;
revoke all on function public.get_job_mechanic_references(uuid) from public, anon;
grant execute on function public.get_job_mechanic_references(uuid) to authenticated;

notify pgrst, 'reload schema';
