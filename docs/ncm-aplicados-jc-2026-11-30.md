# NCM aplicados no catálogo da JC (30/11/2026)

Origem: dois PDFs "JOTACAR / CONSULTA FISCAL" (tabela simples + complemento, ref. 30/11/2026). Fonte não verificada: **o contador precisa validar antes da produção**.

Regra: só peças ativas da JC que estavam **sem NCM**, por nome, e só nos grupos com código único. Nada que já tinha NCM foi alterado.

Resultado: 1.493 peças atualizadas (catálogo: 1.498 com NCM, 1.276 sem).

| NCM | Grupo | Peças |
|---|---|---|
| 87088000 | amortecedor, bandeja, pivô, bieleta | 435 |
| 87083090 | disco de freio, cilindro de roda/mestre, tambor | 262 |
| 87083019 | pastilha de freio | 230 |
| 87089490 | terminal, axial, braço auxiliar | 148 |
| 85443000 | cabo de vela | 55 |
| 84213100 | filtro de ar | 45 |
| 87085099 | homocinética, cubo com rolamento | 40 |
| 84212300 | filtro de óleo e de combustível | 38 |
| 87089200 | escapamento, silencioso | 38 |
| 84835090 | tensor, polia | 38 |
| 85113020 | bobina de ignição | 34 |
| 85111000 | vela de ignição | 23 |
| 90271000 | sonda lambda | 21 |
| 84133090 | bomba d'água | 21 |
| 87089300 | atuador/cilindro de embreagem | 14 |
| 40169300 | retentor | 9 |
| 84133010 / 84133030 | bomba de combustível / de óleo | 7 / 5 |
| 84833029 | bronzinas | 7 |
| 38200000 | aditivo / líquido de arrefecimento | 6 |
| 87089100 | radiador | 5 |
| 84213990 | filtro de cabine | 5 |
| outros | bateria, partida, fusível, fluido de freio, alternador | 6 |

## 2ª rodada (30/11, a pedido: revisão mais completa)
Aplicados +47 pneus (40111000, passeio novo), +18 óleos (27101932) e +413 peças pelo complemento e por nomes abreviados/com erro de digitação. Total: 1.976 com NCM, 804 sem.

Regras da 2ª rodada (marcadas como **provisórias**, contador confirma): disco sem a palavra "freio" 87083090; "PAST/PATILHA" 87083019; "AMORTECDOR/AMORT" e reparo/kit de amortecedor 87088000; catalisador 38151210; embreagem/atuador de embreagem 87089300; "JOGO/JG de juntas" 84849000 e "junta" 84841000 (menos carter, tampa, homocinética); sapata 87083019; homocinética 87085099; braço axial/auxiliar e barra de direção/terminal 87089490; outros braços, bandeja (BDJ), bucha e barra estabilizadora 87088000; caixa de direção 87089483; correia dentada 40103500; **molas 73202090 (o PDF só dá a família 7320.20)**.

## 3ª rodada (01/12): tabelas do usuário + PDF "Cadastro de peças - NCM" + lista de 2012
- Pneus 47 (40111000), óleos 18 (27101932), coxins 51 (87089990 motor/câmbio, 87088000 amortecedor), cubos 109 (87085099), rolamentos duplo/ABS 17 (84821090), mangueiras 20 (40093100), correias 36 (40103100), abraçadeiras 9 (73269090), reservatórios 7 e cabos de vela 5.
- Passada ignorando o código no começo do nome: +165. PDF "Sugerido": +63. PDF "Conferir" aprovado pelo usuário: +12 (o "CARTER MOTOR… MEZANINO" ficou de fora).
- Última passada (+186), **provisória**: rolamento dianteiro 84821090 (esferas) e traseiro 84822010 (cônico); batente/barra estabilizadora/calço/bolachão 87088000; reparo/eixo/junta homocinética 87085099; coifas 87089990; capa/protetor de correia, pistão e tampa de válvula 84099190; junta de tampa de válvula e O-ring 40169300; parafusos 73181500, porcas e bujões 73181600, arruelas 73182200; tampa de reservatório 87089100; tubo de água/refrigeração, tampa de óleo e selo do bloco 87089990; válvula termostática 84818021; sensores de nível 90261029, temperatura 90259090, pressão 90262090; cebolinha 85365090; cabos de embreagem/seletora 87089990, de freio 87083090; atuador de pedal/hidráulico e guia de rolamento 87089300; munhão da caixa 87084090; flange da bomba 84139190; ATF e 10W40 27101932. Vários vêm da lista antiga de 2012 que o usuário trouxe.

## Ficaram de fora (precisam de decisão ou do contador)
Rolamento, junta, kit de embreagem, pneu, câmara de ar, óleo lubrificante (sintético pode ter outro NCM), válvula termostática, cubo sem "rolamento" no nome, coxim, kit de amortecedor, mola, sapata/lona, mangueira e tubo, correia (depende do comprimento), bucha, caixa de direção, reservatório, e as peças fora das duas listas.

## Pontos para o contador
- Peças que entraram por XML de fornecedor já vieram com NCM **87082999** (silenciosos e um amortecedor); a tabela diz 87089200 (escapamento) e 87088000 (amortecedor). Confirmar qual vale.
- Terminal de direção: 87089490 (complemento) x 87089990 (lista antiga de 2012).

## Como desfazer
Todas as peças alteradas estavam com NCM nulo. As únicas com NCM antes: 028485 AMORT DT PEUGEOT 205 (87082999), os dois SILENCIOSO INT./TRASEIRO CORSA (87082999), 6013ATE CILINDRO RODA (87083090) e FILTRO DE OLEO COROLLA (84212300). Para desfazer: `update workshop_parts set ncm = null where workshop_id = '63038cac-d76b-4357-a1bf-70e56289dd24' and id not in (as 5 acima)`.
