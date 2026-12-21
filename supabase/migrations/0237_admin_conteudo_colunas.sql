-- Central de conteúdo: colunas criadas pelo admin (nome, cor e ordem livres).
-- Cada coluna tem um "papel" que diz o que ela significa para os números do topo:
--   ideia     → pautas para escolher
--   andamento → em trabalho (roteiro, gravação, arte…)
--   aprovacao → esperando o OK do dono
--   agendado  → pronto, com dia marcado (a tela pede a data)
--   publicado → no ar (marca a data de publicação)
create table if not exists public.admin_conteudo_colunas (
  id        uuid primary key default gen_random_uuid(),
  nome      text not null,
  cor       text not null default 'steel',
  papel     text not null default 'andamento'
            check (papel in ('ideia','andamento','aprovacao','agendado','publicado')),
  posicao   double precision not null default extract(epoch from now()),
  criado_em timestamptz not null default now()
);

alter table public.admin_conteudo_colunas enable row level security;
drop policy if exists admin_all_conteudo_colunas on public.admin_conteudo_colunas;
create policy admin_all_conteudo_colunas on public.admin_conteudo_colunas for all to authenticated
  using      (exists (select 1 from public.profiles where id = auth.uid() and role = 'admin'::public.user_role))
  with check (exists (select 1 from public.profiles where id = auth.uid() and role = 'admin'::public.user_role));

-- Colunas iniciais = as etapas fixas da primeira versão
insert into public.admin_conteudo_colunas (nome, cor, papel, posicao)
select v.nome, v.cor, v.papel, v.pos
from (values
  ('Ideias',    'steel',   'ideia',     1),
  ('Roteiro',   'blue',    'andamento', 2),
  ('Produção',  'violet',  'andamento', 3),
  ('Aprovação', 'amber',   'aprovacao', 4),
  ('Agendado',  'cyan',    'agendado',  5),
  ('Publicado', 'emerald', 'publicado', 6)
) as v(nome, cor, papel, pos)
where not exists (select 1 from public.admin_conteudo_colunas);

alter table public.admin_conteudo
  add column if not exists coluna_id uuid references public.admin_conteudo_colunas(id) on delete restrict;

-- Cada pauta vai para a coluna da etapa que tinha
do $$
begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'admin_conteudo' and column_name = 'status') then
    update public.admin_conteudo c
       set coluna_id = k.id
      from public.admin_conteudo_colunas k
     where c.coluna_id is null
       and k.nome = case c.status
                      when 'ideia'     then 'Ideias'
                      when 'roteiro'   then 'Roteiro'
                      when 'producao'  then 'Produção'
                      when 'aprovacao' then 'Aprovação'
                      when 'agendado'  then 'Agendado'
                      else 'Publicado'
                    end;
    alter table public.admin_conteudo drop column status;
  end if;
end $$;

alter table public.admin_conteudo alter column coluna_id set not null;
create index if not exists admin_conteudo_coluna_idx on public.admin_conteudo (coluna_id);
