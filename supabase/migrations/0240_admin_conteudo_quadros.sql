-- Central de conteúdo: dois quadros (Mecânico e Oficina), cada um com
-- colunas de ideias por tema + as etapas Roteiro → Publicado.
-- As pautas "Os dois" foram distribuídas lendo o título de cada uma.

alter table public.admin_conteudo_colunas
  add column if not exists quadro text not null default 'mecanico';
alter table public.admin_conteudo_colunas
  drop constraint if exists admin_conteudo_colunas_quadro_check;
alter table public.admin_conteudo_colunas
  add constraint admin_conteudo_colunas_quadro_check check (quadro in ('mecanico', 'oficina'));

-- colunas antigas ficam marcadas para sair no fim
create temp table _velhas on commit drop as select id from public.admin_conteudo_colunas;

insert into public.admin_conteudo_colunas (quadro, nome, cor, papel, posicao) values
  ('mecanico', 'Por que entrar no app',          'blue',    'ideia', 1),
  ('mecanico', 'Carreira e mercado',             'violet',  'ideia', 2),
  ('mecanico', 'Freios',                         'rose',    'ideia', 3),
  ('mecanico', 'Suspensão, direção e pneus',     'amber',   'ideia', 4),
  ('mecanico', 'Motor e arrefecimento',          'brand',   'ideia', 5),
  ('mecanico', 'Embreagem e câmbio',             'cyan',    'ideia', 6),
  ('mecanico', 'Elétrica e injeção',             'emerald', 'ideia', 7),
  ('mecanico', 'Revisão e checklists',           'steel',   'ideia', 8),
  ('mecanico', 'Roteiro',                        'amber',   'andamento', 9),
  ('mecanico', 'Produção',                       'cyan',    'andamento', 10),
  ('mecanico', 'Aprovação',                      'violet',  'aprovacao', 11),
  ('mecanico', 'Agendado',                       'blue',    'agendado', 12),
  ('mecanico', 'Publicado',                      'emerald', 'publicado', 13),
  ('oficina',  'Falta de mão de obra',           'rose',    'ideia', 1),
  ('oficina',  'Pico de movimento',              'amber',   'ideia', 2),
  ('oficina',  'Como funciona o app',            'brand',   'ideia', 3),
  ('oficina',  'Cliente, recalls e novidades',   'cyan',    'ideia', 4),
  ('oficina',  'Roteiro',                        'amber',   'andamento', 5),
  ('oficina',  'Produção',                       'cyan',    'andamento', 6),
  ('oficina',  'Aprovação',                      'violet',  'aprovacao', 7),
  ('oficina',  'Agendado',                       'blue',    'agendado', 8),
  ('oficina',  'Publicado',                      'emerald', 'publicado', 9);

-- pauta (início do id) → quadro + coluna
create temp table _mapa (pref text, quadro text, coluna text) on commit drop;
insert into _mapa values
  -- Mecânico · Por que entrar no app
  ('8aa9bd2a','mecanico','Por que entrar no app'),('6414dbd6','mecanico','Por que entrar no app'),
  ('76710d39','mecanico','Por que entrar no app'),('dac8333f','mecanico','Por que entrar no app'),
  ('02015559','mecanico','Por que entrar no app'),('e0bd63b7','mecanico','Por que entrar no app'),
  ('64543075','mecanico','Por que entrar no app'),('2846a941','mecanico','Por que entrar no app'),
  ('0ca65358','mecanico','Por que entrar no app'),('4ce68739','mecanico','Por que entrar no app'),
  ('63678afc','mecanico','Por que entrar no app'),('2b8f89dc','mecanico','Por que entrar no app'),
  ('0fcfcb7f','mecanico','Por que entrar no app'),('8607c45a','mecanico','Por que entrar no app'),
  ('1f4bc000','mecanico','Por que entrar no app'),('efb64c9f','mecanico','Por que entrar no app'),
  -- Mecânico · Carreira e mercado
  ('31e2d626','mecanico','Carreira e mercado'),('ba4b8824','mecanico','Carreira e mercado'),
  ('dc057004','mecanico','Carreira e mercado'),('9aaf21ee','mecanico','Carreira e mercado'),
  ('60389127','mecanico','Carreira e mercado'),('c7ba944a','mecanico','Carreira e mercado'),
  ('ca95c483','mecanico','Carreira e mercado'),('8f8f49d1','mecanico','Carreira e mercado'),
  ('aaa1c753','mecanico','Carreira e mercado'),('937522fb','mecanico','Carreira e mercado'),
  ('23ae51b4','mecanico','Carreira e mercado'),('a0c81f6e','mecanico','Carreira e mercado'),
  ('2ddba8ab','mecanico','Carreira e mercado'),('2d34edde','mecanico','Carreira e mercado'),
  ('c7be8562','mecanico','Carreira e mercado'),
  -- Mecânico · Freios
  ('00d8f5e8','mecanico','Freios'),('dfbe8983','mecanico','Freios'),('2e9c9c54','mecanico','Freios'),
  ('20d882d6','mecanico','Freios'),('e6974fe9','mecanico','Freios'),('4267abdb','mecanico','Freios'),
  -- Mecânico · Suspensão, direção e pneus
  ('58eb9286','mecanico','Suspensão, direção e pneus'),('933e59d9','mecanico','Suspensão, direção e pneus'),
  ('379e0c8e','mecanico','Suspensão, direção e pneus'),('bba485be','mecanico','Suspensão, direção e pneus'),
  ('8992f9a2','mecanico','Suspensão, direção e pneus'),('4371eb9a','mecanico','Suspensão, direção e pneus'),
  ('3685f86c','mecanico','Suspensão, direção e pneus'),('69a0f180','mecanico','Suspensão, direção e pneus'),
  ('2f851a90','mecanico','Suspensão, direção e pneus'),('53b7474e','mecanico','Suspensão, direção e pneus'),
  ('cbe67341','mecanico','Suspensão, direção e pneus'),('1b1ed15b','mecanico','Suspensão, direção e pneus'),
  ('151bae45','mecanico','Suspensão, direção e pneus'),
  -- Mecânico · Motor e arrefecimento
  ('e8742b76','mecanico','Motor e arrefecimento'),('79f772b1','mecanico','Motor e arrefecimento'),
  ('172a78df','mecanico','Motor e arrefecimento'),('03e4d3e9','mecanico','Motor e arrefecimento'),
  ('d7149668','mecanico','Motor e arrefecimento'),('4f686aa1','mecanico','Motor e arrefecimento'),
  ('4fe36e95','mecanico','Motor e arrefecimento'),('570a5f7c','mecanico','Motor e arrefecimento'),
  ('ff88a3b1','mecanico','Motor e arrefecimento'),('00281e71','mecanico','Motor e arrefecimento'),
  ('5d23d50c','mecanico','Motor e arrefecimento'),('14db6863','mecanico','Motor e arrefecimento'),
  ('e10a98fc','mecanico','Motor e arrefecimento'),('379fdb3a','mecanico','Motor e arrefecimento'),
  ('6d6fcafd','mecanico','Motor e arrefecimento'),('2ebcbfd9','mecanico','Motor e arrefecimento'),
  ('4c1d9b12','mecanico','Motor e arrefecimento'),
  -- Mecânico · Embreagem e câmbio
  ('0c359c13','mecanico','Embreagem e câmbio'),('a6605673','mecanico','Embreagem e câmbio'),
  ('a2816de6','mecanico','Embreagem e câmbio'),('54d67fa9','mecanico','Embreagem e câmbio'),
  ('958ebbe5','mecanico','Embreagem e câmbio'),('c921cccf','mecanico','Embreagem e câmbio'),
  ('3f24bef6','mecanico','Embreagem e câmbio'),
  -- Mecânico · Elétrica e injeção
  ('5c457a45','mecanico','Elétrica e injeção'),('1c19e7a4','mecanico','Elétrica e injeção'),
  ('b0edb2cd','mecanico','Elétrica e injeção'),('21536d22','mecanico','Elétrica e injeção'),
  ('010a87b5','mecanico','Elétrica e injeção'),('889d6590','mecanico','Elétrica e injeção'),
  ('39b19604','mecanico','Elétrica e injeção'),('e2b9c572','mecanico','Elétrica e injeção'),
  -- Mecânico · Revisão e checklists
  ('07750c80','mecanico','Revisão e checklists'),('bab20827','mecanico','Revisão e checklists'),
  ('db48f9ad','mecanico','Revisão e checklists'),('80e2200f','mecanico','Revisão e checklists'),
  ('28c86310','mecanico','Revisão e checklists'),('ffa59a50','mecanico','Revisão e checklists'),
  ('d295cddd','mecanico','Revisão e checklists'),
  -- Mecânico · em andamento
  ('b82ff725','mecanico','Roteiro'),
  -- Oficina · Falta de mão de obra
  ('6f81191e','oficina','Falta de mão de obra'),('8189a759','oficina','Falta de mão de obra'),
  ('bd1f787d','oficina','Falta de mão de obra'),('7accb954','oficina','Falta de mão de obra'),
  ('d6b8f9f6','oficina','Falta de mão de obra'),('e87f68cd','oficina','Falta de mão de obra'),
  ('25d55eed','oficina','Falta de mão de obra'),('a658c603','oficina','Falta de mão de obra'),
  ('66e0ff70','oficina','Falta de mão de obra'),('fdb28d65','oficina','Falta de mão de obra'),
  -- Oficina · Pico de movimento
  ('d7e0900e','oficina','Pico de movimento'),('e5bb1192','oficina','Pico de movimento'),
  ('e855d66c','oficina','Pico de movimento'),('7ef3d3f0','oficina','Pico de movimento'),
  ('cd836797','oficina','Pico de movimento'),
  -- Oficina · Como funciona o app
  ('423fa398','oficina','Como funciona o app'),('79d85a85','oficina','Como funciona o app'),
  ('5e768662','oficina','Como funciona o app'),('c84519a8','oficina','Como funciona o app'),
  ('9b9ae040','oficina','Como funciona o app'),('2da29167','oficina','Como funciona o app'),
  ('45d801b1','oficina','Como funciona o app'),('0f9e1ade','oficina','Como funciona o app'),
  ('42b3d649','oficina','Como funciona o app'),('11f40f72','oficina','Como funciona o app'),
  -- Oficina · Cliente, recalls e novidades
  ('7f949953','oficina','Cliente, recalls e novidades'),('4cb621e8','oficina','Cliente, recalls e novidades'),
  ('8e45d82e','oficina','Cliente, recalls e novidades'),('2dc2e0cd','oficina','Cliente, recalls e novidades'),
  ('22b96b19','oficina','Cliente, recalls e novidades'),('a061a2f0','oficina','Cliente, recalls e novidades'),
  ('6a6d5d12','oficina','Cliente, recalls e novidades'),('c7e98162','oficina','Cliente, recalls e novidades'),
  ('2730ff5f','oficina','Cliente, recalls e novidades'),('9ba169d5','oficina','Cliente, recalls e novidades');

update public.admin_conteudo a
   set coluna_id = c.id,
       publico   = m.quadro
  from _mapa m
  join public.admin_conteudo_colunas c on c.quadro = m.quadro and c.nome = m.coluna and c.id not in (select id from _velhas)
 where a.id::text like m.pref || '%';

-- qualquer pauta que tenha ficado de fora cai na primeira coluna de ideias do seu público
update public.admin_conteudo a
   set publico = case when a.publico = 'oficina' then 'oficina' else 'mecanico' end,
       coluna_id = (select c.id from public.admin_conteudo_colunas c
                     where c.quadro = case when a.publico = 'oficina' then 'oficina' else 'mecanico' end
                       and c.papel = 'ideia' and c.id not in (select id from _velhas)
                     order by c.posicao limit 1)
 where a.coluna_id in (select id from _velhas);

delete from public.admin_conteudo_colunas where id in (select id from _velhas);

create index if not exists admin_conteudo_colunas_quadro_idx on public.admin_conteudo_colunas (quadro, posicao);
