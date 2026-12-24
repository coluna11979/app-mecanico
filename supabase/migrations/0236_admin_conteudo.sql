-- Central de conteúdo: quadro próprio para as pautas de redes sociais (carrossel, reel, caso real…).
-- Campos estruturados no lugar do "[7h · Mecânico · Carrossel]" que ficava escrito dentro do título.
create table if not exists public.admin_conteudo (
  id              uuid primary key default gen_random_uuid(),
  titulo          text not null,
  angulo          text,
  fonte           text,
  formato         text not null default 'post'
                  check (formato in ('carrossel','reel','caso_real','dica','bastidor','post','blog','story')),
  linha           text not null default 'geral'
                  check (linha in ('mecanico','oficina','tecnico','geral')),
  horario         text check (horario in ('07:00','12:00','18:00','21:00')),
  forca           text not null default 'media' check (forca in ('forte','media','fraca')),
  status          text not null default 'ideia'
                  check (status in ('ideia','roteiro','producao','aprovacao','agendado','publicado')),
  data_publicacao date,
  link_publicado  text,
  notas           text,
  posicao         double precision not null default extract(epoch from now()),
  origem_id       uuid unique,            -- cartão antigo do quadro de melhorias (evita copiar duas vezes)
  criado_em       timestamptz not null default now(),
  atualizado_em   timestamptz not null default now(),
  publicado_em    timestamptz
);

create index if not exists admin_conteudo_status_idx on public.admin_conteudo (status);
create index if not exists admin_conteudo_data_idx   on public.admin_conteudo (data_publicacao);

alter table public.admin_conteudo enable row level security;
drop policy if exists admin_all_conteudo on public.admin_conteudo;
create policy admin_all_conteudo on public.admin_conteudo for all to authenticated
  using      (exists (select 1 from public.profiles where id = auth.uid() and role = 'admin'::public.user_role))
  with check (exists (select 1 from public.profiles where id = auth.uid() and role = 'admin'::public.user_role));

-- Copia as pautas que já estavam no quadro "Conteúdo" (os originais continuam lá, intactos).
-- Título: "[7h · Mecânico · Carrossel] Texto"  →  horário, linha, formato e título limpo.
-- Descrição: "FORTE. Ângulo: … Fonte: …"        →  força, ângulo e fonte.
insert into public.admin_conteudo
  (titulo, angulo, fonte, formato, linha, horario, forca, status, data_publicacao, posicao, origem_id, criado_em, publicado_em)
select
  coalesce(nullif(btrim(regexp_replace(m.titulo, '^\[[^\]]*\]\s*', '')), ''), m.titulo),
  nullif(btrim(coalesce(substring(m.descricao from 'Ângulo:\s*(.*?)(?:\s*Fonte:|$)'),
                        regexp_replace(coalesce(m.descricao, ''), '^(FORTE|MÉDIA|MEDIA|FRACA)\.?\s*', ''))), ''),
  nullif(btrim(substring(m.descricao from 'Fonte:\s*(.*)$')), ''),
  case lower(btrim(split_part(substring(m.titulo from '^\[([^\]]*)\]'), '·', 3)))
    when 'carrossel' then 'carrossel'
    when 'reel'      then 'reel'
    when 'caso real' then 'caso_real'
    when 'bastidor'  then 'bastidor'
    when 'story'     then 'story'
    when 'blog'      then 'blog'
    when ''          then case when lower(btrim(split_part(substring(m.titulo from '^\[([^\]]*)\]'), '·', 2))) like 't_cnico' then 'dica' else 'post' end
    else 'post'
  end,
  case lower(btrim(split_part(substring(m.titulo from '^\[([^\]]*)\]'), '·', 2)))
    when 'mecânico' then 'mecanico'
    when 'oficina'  then 'oficina'
    when 'técnico'  then 'tecnico'
    else 'geral'
  end,
  case btrim(split_part(substring(m.titulo from '^\[([^\]]*)\]'), '·', 1))
    when '7h'  then '07:00'
    when '12h' then '12:00'
    when '18h' then '18:00'
    when '21h' then '21:00'
    else null
  end,
  case
    when m.descricao ~* '^\s*forte'          then 'forte'
    when m.descricao ~* '^\s*fraca'          then 'fraca'
    when m.descricao ~* '^\s*m[ée]dia'       then 'media'
    when m.prioridade = 'alta'               then 'forte'
    when m.prioridade = 'baixa'              then 'fraca'
    else 'media'
  end,
  case m.status when 'ideia' then 'ideia' when 'planejado' then 'roteiro' when 'fazendo' then 'producao' else 'publicado' end,
  m.data_alvo,
  m.posicao,
  m.id,
  m.criado_em,
  m.feito_em
from public.admin_melhorias m
join public.admin_melhorias_quadros q on q.id = m.quadro_id
where q.nome = 'Conteúdo'
on conflict (origem_id) do nothing;
