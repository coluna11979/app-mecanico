// Consultas de VENDAS do Sócio operacional (só leitura): clientes sumidos, revisões vencendo, serviços que mais
// vendem / dão margem, movimento por dia da semana e melhores clientes. Tudo pelas OS concluídas da própria oficina
// (o workshop_id vem do servidor). Quem pediu para não ser contatado (customers.contact_opt_out) nunca entra em lista de abordagem.
import { createClient } from 'jsr:@supabase/supabase-js@2';

type Db = ReturnType<typeof createClient>;
type Input = Record<string, unknown>;

const DAY = 86_400_000;
const num = (v: unknown) => Number(v ?? 0);
const brl = (v: number) => Math.round(v * 100) / 100;
const isoDay = (ms: number) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const intArg = (v: unknown, def: number, min: number, max: number) => {
  const n = Number(v);
  return Number.isFinite(n) && v != null ? Math.min(max, Math.max(min, Math.round(n))) : def;
};

async function fetchAll<T = any>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>, size = 1000, max = 40000): Promise<T[]> {
  const all: T[] = [];
  for (let from = 0; from < max; from += size) {
    const { data, error } = await page(from, from + size - 1);
    if (error) throw error;
    all.push(...(data ?? []));
    if (!data || data.length < size) break;
  }
  return all;
}

type Os = {
  id: string; number: number; title: string | null; price: number; completed_at: string; km_reading: number | null;
  source: string | null; customer_id: string | null; vehicle_id: string | null;
};

/** OS concluídas (sem orçamento) desde uma data */
const loadOs = (db: Db, ws: string, sinceIso?: string) => fetchAll<Os>((a, b) => {
  let q = db.from('service_orders')
    .select('id, number, title, price, completed_at, km_reading, source, customer_id, vehicle_id')
    .eq('workshop_id', ws).eq('status', 'completed').is('quote_status', null).not('completed_at', 'is', null);
  if (sinceIso) q = q.gte('completed_at', sinceIso);
  return q.order('id').range(a, b);
});

async function loadCustomers(db: Db, ws: string, ids: string[]) {
  const map = new Map<string, any>();
  for (let i = 0; i < ids.length; i += 300) {
    const { data, error } = await db.from('customers')
      .select('id, full_name, phone, contact_opt_out, last_contacted_at, birth_date').eq('workshop_id', ws).in('id', ids.slice(i, i + 300));
    if (error) throw error;
    for (const c of data ?? []) map.set(c.id, c);
  }
  return map;
}

async function loadVehicles(db: Db, ws: string, ids: string[]) {
  const map = new Map<string, any>();
  for (let i = 0; i < ids.length; i += 300) {
    const { data, error } = await db.from('vehicles')
      .select('id, make, model, year, plate, monthly_km').eq('workshop_id', ws).in('id', ids.slice(i, i + 300));
    if (error) throw error;
    for (const v of data ?? []) map.set(v.id, v);
  }
  return map;
}

async function loadItems(db: Db, ws: string, osIds: string[]) {
  const all: any[] = [];
  for (let i = 0; i < osIds.length; i += 200) {
    const chunk = osIds.slice(i, i + 200);
    all.push(...await fetchAll((a, b) => db.from('service_order_items')
      .select('id, service_order_id, kind, description, quantity, unit_price, unit_cost, used_in_item_id')
      .eq('workshop_id', ws).in('service_order_id', chunk).order('id').range(a, b)));
  }
  return all;
}

const carro = (v: any) => (v ? [v.make, v.model, v.year, v.plate].filter(Boolean).join(' ') : null);
const contatoInfo = (c: any) => ({
  cliente: c?.full_name ?? null, telefone: c?.phone ?? null,
  ...(c?.last_contacted_at ? { ultimo_contato_registrado_ha_dias: Math.floor((Date.now() - new Date(c.last_contacted_at).getTime()) / DAY) } : {}),
});

/** Por cliente: visitas, total gasto, última visita (OS) */
function byCustomer(oss: Os[]) {
  const m = new Map<string, { visitas: number; total: number; last: Os; first: Os }>();
  for (const o of oss) {
    if (!o.customer_id) continue;
    const e = m.get(o.customer_id);
    if (!e) { m.set(o.customer_id, { visitas: 1, total: num(o.price), last: o, first: o }); continue; }
    e.visitas++; e.total += num(o.price);
    if (o.completed_at > e.last.completed_at) e.last = o;
    if (o.completed_at < e.first.completed_at) e.first = o;
  }
  return m;
}

const OLEO = /(ó|o)leo|revis(ã|a)o|filtro|lubrifica/i;
const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

export const SALES_TOOLS: Record<string, {
  label: string;
  def: { description: string; input_schema: Record<string, unknown> };
  run: (db: Db, ws: string, input: Input) => Promise<unknown>;
}> = {
  vendas_clientes_sumidos: {
    label: 'Clientes sumidos (para reativar)',
    def: {
      description: 'Clientes que já fizeram serviço e não voltam há X meses (pela última OS concluída). Mostra quantos há em cada faixa (3-6, 6-12, mais de 12 meses) e a lista dos que mais gastaram, com telefone, carro, último serviço, total gasto e número de visitas. Quem pediu para não ser contatado não entra na lista. Use para campanha de reativação.',
      input_schema: {
        type: 'object', additionalProperties: false,
        properties: {
          meses_min: { type: 'number', description: 'Sem voltar há pelo menos N meses (padrão 6)' },
          meses_max: { type: 'number', description: 'E no máximo N meses (opcional; ex.: 12 para não pegar quem sumiu há muito tempo)' },
          limite: { type: 'number', description: 'Quantos clientes listar (padrão 25, máx. 60)' },
        },
      },
    },
    run: async (db, ws, i) => {
      const min = intArg(i.meses_min, 6, 1, 60), max = i.meses_max != null ? intArg(i.meses_max, 0, min, 120) : null;
      const lim = intArg(i.limite, 25, 1, 60);
      const oss = await loadOs(db, ws);
      const per = byCustomer(oss);
      const now = Date.now();
      const faixas = { de_3_a_6_meses: 0, de_6_a_12_meses: 0, mais_de_12_meses: 0 };
      const cand: { id: string; dias: number; e: any }[] = [];
      for (const [id, e] of per) {
        const dias = Math.floor((now - new Date(e.last.completed_at).getTime()) / DAY);
        const meses = dias / 30.4;
        if (meses >= 12) faixas.mais_de_12_meses++; else if (meses >= 6) faixas.de_6_a_12_meses++; else if (meses >= 3) faixas.de_3_a_6_meses++;
        if (meses >= min && (max == null || meses < max)) cand.push({ id, dias, e });
      }
      const custs = await loadCustomers(db, ws, cand.map((c) => c.id));
      const ok = cand.filter((c) => !custs.get(c.id)?.contact_opt_out);
      ok.sort((a, b) => b.e.total - a.e.total);
      const top = ok.slice(0, lim);
      const veh = await loadVehicles(db, ws, top.map((c) => c.e.last.vehicle_id).filter(Boolean));
      return {
        criterio: `sem voltar há ${min}${max ? ` a ${max}` : '+'} meses`,
        total_no_criterio: ok.length, nao_querem_contato: cand.length - ok.length,
        total_gasto_por_eles_historico: brl(ok.reduce((s, c) => s + c.e.total, 0)),
        faixas_de_todos_os_clientes: faixas,
        clientes: top.map((c) => ({
          ...contatoInfo(custs.get(c.id)), carro: carro(veh.get(c.e.last.vehicle_id)),
          ultima_visita: isoDay(new Date(c.e.last.completed_at).getTime()), meses_sem_voltar: Math.round(c.dias / 30.4),
          ultimo_servico: c.e.last.title, visitas: c.e.visitas, total_gasto: brl(c.e.total),
        })),
        ...(ok.length > lim ? { aviso: `mostrando ${lim} de ${ok.length} (os que mais gastaram primeiro)` } : {}),
      };
    },
  },

  vendas_revisao_vencendo: {
    label: 'Revisão / troca de óleo vencendo',
    def: {
      description: 'Clientes cuja última troca de óleo ou revisão foi há X a Y meses e que não voltaram desde então: são os que estão na hora de voltar. Mostra carro, data e km da última troca, km estimado de hoje (se o carro tem km/mês) e telefone. Padrão: de 5 a 9 meses. Quem pediu para não ser contatado não entra.',
      input_schema: {
        type: 'object', additionalProperties: false,
        properties: {
          meses_min: { type: 'number', description: 'Padrão 5' },
          meses_max: { type: 'number', description: 'Padrão 9' },
          limite: { type: 'number', description: 'Padrão 30, máx. 60' },
        },
      },
    },
    run: async (db, ws, i) => {
      const min = intArg(i.meses_min, 5, 1, 36), max = intArg(i.meses_max, 9, min + 1, 60), lim = intArg(i.limite, 30, 1, 60);
      const since = new Date(Date.now() - (max + 1) * 30.4 * DAY).toISOString();
      const oss = (await loadOs(db, ws, since)).filter((o) => o.vehicle_id);
      const items = await loadItems(db, ws, oss.map((o) => o.id));
      const oleoOs = new Set(items.filter((it) => OLEO.test(it.description ?? '')).map((it) => it.service_order_id));
      for (const o of oss) if (OLEO.test(o.title ?? '')) oleoOs.add(o.id);
      // Por carro: a última OS de qualquer tipo e a última de óleo/revisão
      const lastAny = new Map<string, Os>(), lastOil = new Map<string, Os>();
      for (const o of oss) {
        const v = o.vehicle_id!;
        if (!lastAny.has(v) || o.completed_at > lastAny.get(v)!.completed_at) lastAny.set(v, o);
        if (oleoOs.has(o.id) && (!lastOil.has(v) || o.completed_at > lastOil.get(v)!.completed_at)) lastOil.set(v, o);
      }
      const now = Date.now();
      const cand = [...lastOil.entries()]
        .map(([v, o]) => ({ v, o, meses: (now - new Date(o.completed_at).getTime()) / DAY / 30.4 }))
        .filter((c) => c.meses >= min && c.meses < max && lastAny.get(c.v)!.id === c.o.id);
      const custs = await loadCustomers(db, ws, [...new Set(cand.map((c) => c.o.customer_id).filter(Boolean) as string[])]);
      const ok = cand.filter((c) => c.o.customer_id && !custs.get(c.o.customer_id)?.contact_opt_out);
      ok.sort((a, b) => b.meses - a.meses);
      const top = ok.slice(0, lim);
      const veh = await loadVehicles(db, ws, top.map((c) => c.v));
      return {
        criterio: `última troca de óleo/revisão há ${min} a ${max} meses, sem voltar depois`,
        total_no_criterio: ok.length,
        clientes: top.map((c) => {
          const v = veh.get(c.v);
          const kmHoje = c.o.km_reading && v?.monthly_km ? Math.round(c.o.km_reading + v.monthly_km * c.meses) : null;
          return {
            ...contatoInfo(custs.get(c.o.customer_id!)), carro: carro(v),
            ultima_troca: isoDay(new Date(c.o.completed_at).getTime()), meses_desde: Math.round(c.meses * 10) / 10,
            servico: c.o.title, km_na_troca: c.o.km_reading ?? null, ...(kmHoje ? { km_estimado_hoje: kmHoje } : {}),
          };
        }),
        ...(ok.length > lim ? { aviso: `mostrando ${lim} de ${ok.length} (os mais atrasados primeiro)` } : {}),
      };
    },
  },

  vendas_servicos_ranking: {
    label: 'Serviços que mais vendem e dão margem',
    def: {
      description: 'Ranking dos serviços (mão de obra + as peças lançadas dentro dele) nas OS concluídas dos últimos N meses: quantas vezes saiu, faturamento, custo das peças, margem bruta (R$ e %) e preço médio. Também diz quais serviços costumam sair JUNTOS na mesma OS (bom para montar kit/pacote). ordenar_por: quantidade, faturamento ou margem.',
      input_schema: {
        type: 'object', additionalProperties: false,
        properties: {
          meses: { type: 'number', description: 'Período: últimos N meses (padrão 6)' },
          ordenar_por: { type: 'string', enum: ['quantidade', 'faturamento', 'margem'] },
          limite: { type: 'number', description: 'Padrão 15, máx. 40' },
        },
      },
    },
    run: async (db, ws, i) => {
      const meses = intArg(i.meses, 6, 1, 36), lim = intArg(i.limite, 15, 1, 40);
      const ord = ['quantidade', 'faturamento', 'margem'].includes(String(i.ordenar_por)) ? String(i.ordenar_por) : 'faturamento';
      const since = new Date(Date.now() - meses * 30.4 * DAY).toISOString();
      const oss = (await loadOs(db, ws, since)).filter((o) => o.source !== 'balcao');
      const items = await loadItems(db, ws, oss.map((o) => o.id));
      const svc = new Map<string, any>();
      const laborByOs = new Map<string, any[]>();
      for (const it of items) if (it.kind === 'labor') {
        svc.set(it.id, it);
        laborByOs.set(it.service_order_id, [...(laborByOs.get(it.service_order_id) ?? []), it]);
      }
      // Mesmo serviço escrito diferente ("TROCA DE ÓLEO + FILTRO" / "Troca de óleo + filtro") vira uma linha só
      const norm = (s: string) => (s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      let soltasFat = 0, soltasCusto = 0, soltasQtd = 0;
      const agg = new Map<string, { nome: string; qtd: number; fat: number; custo: number; os: Set<string> }>();
      const add = (key: string, nome: string, os: string, fat: number, custo: number, count: number) => {
        const e = agg.get(key) ?? { nome, qtd: 0, fat: 0, custo: 0, os: new Set<string>() };
        e.qtd += count; e.fat += fat; e.custo += custo; e.os.add(os); agg.set(key, e);
      };
      for (const it of items) {
        const q = num(it.quantity) || 1;
        if (it.kind === 'labor') add(norm(it.description), (it.description ?? '').trim(), it.service_order_id, q * num(it.unit_price), 0, 1);
        else {
          // Peça dentro do serviço; peça solta numa OS de um serviço só também é desse serviço
          const only = laborByOs.get(it.service_order_id);
          const s = it.used_in_item_id && svc.has(it.used_in_item_id) ? svc.get(it.used_in_item_id) : only?.length === 1 ? only[0] : null;
          if (s) add(norm(s.description), (s.description ?? '').trim(), it.service_order_id, q * num(it.unit_price), q * num(it.unit_cost), 0);
          else { soltasFat += q * num(it.unit_price); soltasCusto += q * num(it.unit_cost); soltasQtd++; }
        }
      }
      const rows = [...agg.entries()].filter(([k]) => k).map(([k, e]) => ({
        k, servico: e.nome, vezes: e.qtd, faturamento: brl(e.fat), custo_pecas: brl(e.custo),
        margem: brl(e.fat - e.custo), margem_pct: e.fat > 0 ? Math.round((e.fat - e.custo) / e.fat * 100) : 0,
        preco_medio: e.qtd ? brl(e.fat / e.qtd) : 0, os: e.os,
      }));
      rows.sort((a, b) => ord === 'quantidade' ? b.vezes - a.vezes : ord === 'margem' ? b.margem - a.margem : b.faturamento - a.faturamento);
      const top = rows.slice(0, lim);
      // Pares que saem juntos (entre os do topo)
      const pares: { juntos: string; vezes: number }[] = [];
      for (let x = 0; x < top.length; x++) for (let y = x + 1; y < top.length; y++) {
        let n = 0; for (const o of top[x].os) if (top[y].os.has(o)) n++;
        if (n >= 3) pares.push({ juntos: `${top[x].servico} + ${top[y].servico}`, vezes: n });
      }
      pares.sort((a, b) => b.vezes - a.vezes);
      return {
        periodo: `últimos ${meses} meses`, os_no_periodo: oss.length, ordenado_por: ord,
        servicos: top.map(({ k: _k, os: _o, ...r }) => r),
        saem_juntos: pares.slice(0, 8),
        ...(soltasQtd ? { pecas_sem_servico_definido: { itens: soltasQtd, faturamento: brl(soltasFat), custo: brl(soltasCusto),
          obs: 'peças lançadas soltas em OS com mais de um serviço: não dá para saber de qual serviço são, ficaram fora do ranking' } } : {}),
        nota: 'Margem bruta = faturamento do serviço (mão de obra + peças) menos o custo das peças cadastrado. Não desconta comissão nem despesas fixas. Serviço com custo de peça 0 pode ser só mão de obra ou peça sem custo cadastrado: não afirme margem de 100% como lucro.',
      };
    },
  },

  vendas_movimento_semana: {
    label: 'Movimento por dia da semana',
    def: {
      description: 'Média de OS concluídas e de faturamento por dia da semana nas últimas N semanas, para achar os dias fracos (onde vale promoção) e os cheios (onde não vale). Também mostra o mês atual contra a média dos 3 meses anteriores.',
      input_schema: {
        type: 'object', additionalProperties: false,
        properties: { semanas: { type: 'number', description: 'Padrão 12' } },
      },
    },
    run: async (db, ws, i) => {
      const semanas = intArg(i.semanas, 12, 2, 52);
      const since = Date.now() - Math.max(semanas * 7, 125) * DAY;
      const oss = await loadOs(db, ws, new Date(since).toISOString());
      const cut = Date.now() - semanas * 7 * DAY;
      const por = DIAS.map(() => ({ os: 0, fat: 0 }));
      for (const o of oss) {
        const t = new Date(o.completed_at).getTime();
        if (t < cut) continue;
        const wd = new Date(new Date(o.completed_at).toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' })).getDay();
        por[wd].os++; por[wd].fat += num(o.price);
      }
      const dias = por.map((p, d) => ({ dia: DIAS[d], media_os: Math.round(p.os / semanas * 10) / 10, media_faturamento: brl(p.fat / semanas) }));
      const abertos = dias.filter((d) => d.media_os > 0);
      const fraco = [...abertos].sort((a, b) => a.media_faturamento - b.media_faturamento)[0];
      const forte = [...abertos].sort((a, b) => b.media_faturamento - a.media_faturamento)[0];
      // Mês atual x média dos 3 anteriores (só faturamento de OS concluídas)
      const hoje = isoDay(Date.now());
      const ym = hoje.slice(0, 7);
      const meses = new Map<string, number>();
      for (const o of oss) { const k = isoDay(new Date(o.completed_at).getTime()).slice(0, 7); meses.set(k, (meses.get(k) ?? 0) + num(o.price)); }
      const prev = [...meses.keys()].filter((k) => k < ym).sort().slice(-3);
      const mediaPrev = prev.length ? prev.reduce((s, k) => s + meses.get(k)!, 0) / prev.length : 0;
      const diaDoMes = Number(hoje.slice(8, 10));
      return {
        semanas_analisadas: semanas, por_dia_da_semana: dias,
        dia_mais_fraco: fraco?.dia ?? null, dia_mais_forte: forte?.dia ?? null,
        mes_atual: { mes: ym, ate_hoje: brl(meses.get(ym) ?? 0), dia_do_mes: diaDoMes,
          media_mensal_3_meses_anteriores: brl(mediaPrev), meses_usados: prev },
        nota: 'Conta pela data de conclusão da OS (valor da OS, não o recebido no caixa).',
      };
    },
  },

  vendas_melhores_clientes: {
    label: 'Melhores clientes',
    def: {
      description: 'Clientes que mais gastaram nos últimos N meses (padrão 12): total, visitas, ticket médio, última visita, carro e telefone. Bom para programa de indicação, atendimento VIP e pós-venda. Quem pediu para não ser contatado aparece marcado.',
      input_schema: {
        type: 'object', additionalProperties: false,
        properties: { meses: { type: 'number', description: 'Padrão 12' }, limite: { type: 'number', description: 'Padrão 20, máx. 50' } },
      },
    },
    run: async (db, ws, i) => {
      const meses = intArg(i.meses, 12, 1, 60), lim = intArg(i.limite, 20, 1, 50);
      const oss = await loadOs(db, ws, new Date(Date.now() - meses * 30.4 * DAY).toISOString());
      const per = [...byCustomer(oss).entries()].sort((a, b) => b[1].total - a[1].total).slice(0, lim);
      const [custs, veh] = await Promise.all([
        loadCustomers(db, ws, per.map(([id]) => id)),
        loadVehicles(db, ws, per.map(([, e]) => e.last.vehicle_id).filter(Boolean) as string[]),
      ]);
      const totalLoja = oss.reduce((s, o) => s + num(o.price), 0);
      const totalTop = per.reduce((s, [, e]) => s + e.total, 0);
      return {
        periodo: `últimos ${meses} meses`, clientes_atendidos: byCustomer(oss).size,
        participacao_dos_listados_no_faturamento_pct: totalLoja ? Math.round(totalTop / totalLoja * 100) : 0,
        clientes: per.map(([id, e]) => {
          const c = custs.get(id);
          return {
            ...contatoInfo(c), ...(c?.contact_opt_out ? { nao_quer_contato: true } : {}),
            carro: carro(veh.get(e.last.vehicle_id)), total_gasto: brl(e.total), visitas: e.visitas,
            ticket_medio: brl(e.total / e.visitas), ultima_visita: isoDay(new Date(e.last.completed_at).getTime()),
          };
        }),
      };
    },
  },
};

/** Entra no prompt quando o agente tem alguma consulta de vendas ligada */
export const SALES_PLAYBOOK = `
## Vendas, captação e promoções
Quando o dono pedir ideia de venda, promoção, campanha ou "como trazer mais cliente", aja como especialista em vendas de oficina mecânica:
0. Mostre, não explique: se ele só perguntar se você consegue ajudar com vendas, NÃO descreva o seu método; responda "consigo" em uma frase e já entregue as oportunidades com os números da oficina.
1. Busque os dados antes de opinar: clientes sumidos, revisões vencendo, serviços que mais vendem/dão margem, dias fracos e melhores clientes (use as que fizerem sentido).
2. Entregue no máximo 3 ações, da que traz dinheiro mais rápido para a mais lenta. Para cada uma: para quem (quantos clientes, com nomes se forem poucos), qual a oferta, por que (o número que justifica), quanto pode trazer (conta simples e conservadora, dizendo que é estimativa) e o texto pronto da mensagem de WhatsApp, curto e no tom da oficina, usando {nome} e o carro do cliente.
3. Regras de oferta: prefira brinde, prioridade ou pacote a desconto em dinheiro; desconto só em dia fraco ou em serviço com margem alta; nunca dê desconto em serviço que já lota a agenda. Revisão vencendo e cliente sumido vêm antes de buscar cliente novo (é mais barato).
4. Nunca inclua quem pediu para não ser contatado. Você não envia mensagens: entregue a lista e o texto para a oficina mandar.
5. Termine perguntando qual ação o dono quer tocar primeiro.`;
