-- Central de conteúdo: separa por público (mecânico / oficina / os dois) e por origem da ideia.
-- "linha" vira "publico": técnico e geral falam com os dois lados (o formato já diz se é caso real ou dica).
-- "origem" é a categoria de onde a pauta saiu; "fonte" continua como o detalhe em texto livre.

alter table public.admin_conteudo drop constraint if exists admin_conteudo_linha_check;
update public.admin_conteudo set linha = 'ambos' where linha in ('tecnico', 'geral');
alter table public.admin_conteudo rename column linha to publico;
alter table public.admin_conteudo alter column publico set default 'ambos';
alter table public.admin_conteudo add constraint admin_conteudo_publico_check
  check (publico in ('mecanico', 'oficina', 'ambos'));

alter table public.admin_conteudo add column if not exists origem text not null default 'outro';
alter table public.admin_conteudo add constraint admin_conteudo_origem_check
  check (origem in ('os_real', 'dados_app', 'noticia', 'redes', 'marca', 'outro'));

update public.admin_conteudo set origem = case
  when fonte ~* '(^|\W)OS(\W|$)|ordem de servi' then 'os_real'
  when fonte ~* 'reel|story|direct|instagram|tiktok|zernio|alcance|assistid|salvament' then 'redes'
  when fonte ~* 'banco|profiles|cadastro|tabela' then 'dados_app'
  when fonte ~* 'https?://|portal|gazeta|mec[aâ]nica online|repara[cç][aã]o automotiva|sindirepa|olhar digital|estado de minas|raz[aã]o autom' then 'noticia'
  when fonte ~* 'regra|linha editorial|carrossel|marca|dono' then 'marca'
  else 'outro' end;

create index if not exists admin_conteudo_publico_idx on public.admin_conteudo (publico);
create index if not exists admin_conteudo_origem_idx on public.admin_conteudo (origem);
