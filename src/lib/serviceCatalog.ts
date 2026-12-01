import { isSale, salesOf, type PanelItem, type PanelOs, type Range } from '@/lib/workshopMetrics';

/**
 * Oficina de serviços: o que sai nas OS como "peça" (par de disco c/ pastilha, bandejas, kit de embreagem…)
 * é, de fato, um serviço executado. Aqui cada item (peça ou mão de obra) é traduzido para o serviço
 * que ele representa. A primeira regra que casar vence — por isso as específicas vêm antes das gerais.
 */

const RULES: { name: string; re: RegExp }[] = [
  // Casos específicos primeiro (vencem as regras gerais)
  // "Jogo centralizador" sai junto com alinhamento/balanceamento: é o centralizador da roda, não o da embreagem
  { name: 'Pneus e rodas', re: /bicos? de rodas?|^montage(m|ns)$|montage(m|ns) (de |do |dos )?pneus?|valvulas? de pneus?/ },
  // "Alinhamento do mancal" é serviço de motor (retífica), não alinhamento de roda
  { name: 'Motor (juntas, retentores, cabeçote)', re: /mancal|mancais/ },
  // Alinhamento e balanceamento em categorias separadas: o gestor acompanha a soma de cada um
  { name: 'Cambagem', re: /cambage(m|ns)/ },
  { name: 'Balanceamento', re: /contrapeso|centralizador(?!.*embreagem)/ },
  { name: 'Revisão e diagnóstico', re: /passagem (do |de |da )?(aparelho|computador|scanner)|diagnostico|scanner|inspecao|check-?up/ },
  { name: 'Correia dentada / distribuição', re: /correia dentada|distribuicao|kit (da )?correia|tensor (da )?correia dentada/ },
  { name: 'Embreagem', re: /embreagem|(?:^|[^a-z])plato|atuador do pedal/ },
  { name: 'Freios (discos, pastilhas, lonas)', re: /pastilha|disco|(?:^|[^a-z])lona|tambor|sapata|pinca|freio|cilindros? de rodas?|cilindro mestre|(?:^|[^a-z])servo|sangria/ },
  { name: 'Suspensão (amortecedores, bandejas, buchas)', re: /coxim (do |da |de )?(amortecedor|suspensao)|amortecedor|(?:^|[^a-z])mola|bandeja|pivo|bucha|estabilizadora|bieleta|batente|suspensao|rolamentos? (de |da )?roda|rolamentos? (traseiro|dianteiro)|(?:^|[^a-z])cubo|bolachao|kit (de )?coxim|braco (oscilante|(de |da )?susp)/ },
  { name: 'Correias do motor (acessórios)', re: /coxins? (do )?tensor/ },
  { name: 'Coxins do motor e do câmbio', re: /coxim/ },
  { name: 'Transmissão e semieixos', re: /homocinetica|semi ?eixo|cardan|cambio|caixa de marcha|diferencial|trizeta|tulipa|transmissao|(?:^|[^a-z])atf(?:$|[^a-z])|trambulador|tranquilador/ },
  { name: 'Direção (terminais, barras, caixa)', re: /direcao|terminal|barra axial|braco axial|articulacao|hidraulic|cremalheira/ },
  { name: 'Ar-condicionado', re: /ar[ -]?condicionado|compressor|condensador|evaporador|higieniz|filtro (de )?(cabine|polen)|gas (r|134|1234)|black ?light/ },
  { name: "Arrefecimento (radiador, bomba d'água)", re: /radiador|bomba (de |d')?agua|tubo d'?e? ?agua|galao de agua|agua desmineralizada|termostat|ventoinha|arrefec|aditivo|reservatorio|mangueira/ },
  { name: 'Correias do motor (acessórios)', re: /correia|poli ?v|tensor/ },
  { name: 'Escapamento', re: /escapamento|silencioso|catalisador|abafador|ponteira|flexivel|intermediario|cano do motor/ },
  { name: 'Ignição, injeção e combustível', re: /(?:^|[^a-z])vela|bobina|(?:^|[^a-z])bico|injet|sonda|lambda|borboleta|sensor|(?:^|[^a-z])tbi|descarboniz|injecao|programacao do modulo|bomba de combustivel|jogo de cabos?/ },
  { name: 'Elétrica e bateria', re: /bateria|alternador|motor de partida|arranque|lampada|farol|lanterna|fusivel|(?:^|[^a-z])rele(?:$|[^a-z])|chicote|eletric/ },
  // Antes de pneu: "montagem e balanceamento" e "balanceamento 4 rodas" são balanceamento
  { name: 'Alinhamento', re: /alinhamento/ },
  { name: 'Balanceamento', re: /balanceamento/ },
  { name: 'Pneus e rodas', re: /pneu|calibragem|(?:^|[^a-z])roda|camara/ },
  { name: 'Troca de óleo, filtros e revisão', re: /bujao/ },
  { name: 'Motor (juntas, retentores, cabeçote)', re: /junta|retentor|cabecote|tampa de valvula|pistao|biela|(?:^|[^a-z])(?:anel|aneis)(?:$|[^a-z])|retifica|valvula|motor completo|vedacao|bronzina|virabrequim|volante do motor|carter|bomba de oleo/ },
  { name: 'Carroceria e acessórios', re: /palheta|limpador|parabrisa|retrovisor|para-?choque|vidro|macaneta|buzina/ },
  { name: 'Troca de óleo, filtros e revisão', re: /oleo|filtro|revisao|lubrificante/ },
];

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * Itens que sozinhos não dizem o serviço: "Bicos" numa OS de pneu é bico de roda; numa de injeção, bico injetor.
 * Ficam sem serviço próprio e vão para o serviço principal da OS (ver servicesExecuted).
 */
const AMBIGUOUS = /^(montagem (de |do |dos )?)?bicos?( usados)?$/;

/** Serviço que a peça/mão de obra representa (null = ainda não identificado) */
export function serviceOf(description: string): string | null {
  const d = norm(description).trim();
  if (AMBIGUOUS.test(d)) return null;
  return RULES.find(r => r.re.test(d))?.name ?? null;
}

export type ServiceExecuted = {
  name: string; orders: number; revenue: number; parts: number; labor: number;
  identified: boolean;
  /** Custo de compra das peças do serviço e quantas peças vendidas estão sem custo cadastrado */
  partsCost?: number; partsNoCost?: number;
  /** Só na linha "Outros serviços": os serviços que ela junta, do maior para o menor */
  children?: ServiceExecuted[];
};
export const UNKNOWN_SERVICE = 'Serviço não identificado';

/**
 * Serviços executados no período. Mão de obra não é um serviço: é o que foi cobrado para executar um.
 * Cada item é ligado ao serviço que ele representa; o que não diz qual é (ex.: "Mão de obra") vai para o
 * serviço principal da própria OS — o de maior valor entre os itens identificados — ou, se nenhum item
 * se identifica, para o que o título da OS indica. A OS conta uma vez por serviço.
 * Ex.: "Par de disco c/ pastilha" + "Mão de obra" na mesma OS = 1 serviço de freios.
 */
export function servicesExecuted(list: PanelOs[], items: PanelItem[], r: Range, limit = 8) {
  const { byOs, unmatchedItems } = attributeItems(salesOf(list, r).sales, items);
  const map = new Map<string, ServiceExecuted & { ids: Set<string> }>();
  for (const [osId, its] of byOs) {
    for (const t of its) {
      const cur = map.get(t.name) ?? { name: t.name, orders: 0, revenue: 0, parts: 0, labor: 0, partsCost: 0, partsNoCost: 0, identified: t.name !== UNKNOWN_SERVICE, ids: new Set<string>() };
      cur.revenue += t.value;
      if (t.kind === 'part') {
        cur.parts += t.value;
        cur.partsCost! += t.cost;
        if (t.value > 0 && t.cost <= 0) cur.partsNoCost! += 1;
      } else cur.labor += t.value;
      cur.ids.add(osId);
      map.set(t.name, cur);
    }
  }
  const rows = [...map.values()].map(({ ids, ...x }) => ({ ...x, orders: ids.size }))
    // Pelo volume (quantas vezes o serviço foi feito); valor só desempata. "Não identificado" sempre por último.
    .sort((a, b) => Number(a.name === UNKNOWN_SERVICE) - Number(b.name === UNKNOWN_SERVICE) || b.orders - a.orders || b.revenue - a.revenue);
  return { rows: rows.slice(0, limit), total: rows.reduce((t, x) => t + x.revenue, 0), unmatchedItems };
}

/** Cada item vendido já ligado ao serviço dele (para abrir o serviço em subcategorias) */
export function serviceLines(list: PanelOs[], items: PanelItem[], r: Range) {
  const { byOs } = attributeItems(salesOf(list, r).sales, items);
  return [...byOs.entries()].flatMap(([osId, its]) => its.map(t => ({ ...t, osId })));
}

/** Serviços que contam só os próprios itens (não herdam "mão de obra", bicos, porcas… da OS) */
const EXACT_ONLY = new Set(['Alinhamento', 'Cambagem', 'Balanceamento']);

type Attributed = { name: string; value: number; cost: number; kind: PanelItem['kind']; src: PanelItem };

/** Cada item das OS ligado ao serviço que ele representa (a regra está no comentário de servicesExecuted) */
function attributeItems(sales: PanelOs[], items: PanelItem[]) {
  const byId = new Map(sales.map(o => [o.id, o]));
  const grouped = new Map<string, PanelItem[]>();
  for (const i of items) {
    if (!byId.has(i.service_order_id)) continue;
    const arr = grouped.get(i.service_order_id) ?? [];
    arr.push(i); grouped.set(i.service_order_id, arr);
  }
  const byOs = new Map<string, Attributed[]>();
  let unmatchedItems = 0;
  for (const [osId, its] of grouped) {
    const tagged = its.map(i => ({ i, cat: serviceOf(i.description), value: Number(i.quantity) * Number(i.unit_price) }));
    const totals = new Map<string, number>();
    for (const t of tagged) if (t.cat) totals.set(t.cat, (totals.get(t.cat) ?? 0) + t.value);
    // Serviço principal (recebe os itens genéricos, como "mão de obra"). Alinhamento e balanceamento
    // nunca recebem: valem só o que foi lançado como eles
    const fromTitle = serviceOf(byId.get(osId)!.title ?? '');
    const main = [...totals.entries()].filter(([k]) => !EXACT_ONLY.has(k)).sort((a, b) => b[1] - a[1])[0]?.[0]
      ?? (fromTitle && !EXACT_ONLY.has(fromTitle) ? fromTitle : null);
    byOs.set(osId, tagged.map(t => {
      if (!t.cat && !main) unmatchedItems += 1;
      const cost = t.i.kind === 'part' ? Number(t.i.quantity) * Number(t.i.unit_cost ?? 0) : 0;
      return { name: t.cat ?? main ?? UNKNOWN_SERVICE, value: t.value, cost, kind: t.i.kind, src: t.i };
    }));
  }
  return { byOs, unmatchedItems };
}

/**
 * Vendas de um serviço só: cada OS que teve aquele serviço, com o valor (e peças/mão de obra) só dele.
 * Devolve no formato de OS para reaproveitar salesOf/revenueSeries do painel.
 */
export type ServiceSale = PanelOs & { os_price: number };

export function salesOfService(list: PanelOs[], items: PanelItem[], service: string): ServiceSale[] {
  const sales = list.filter(isSale);
  const { byOs } = attributeItems(sales, items);
  const out: ServiceSale[] = [];
  for (const o of sales) {
    const mine = (byOs.get(o.id) ?? []).filter(t => t.name === service);
    if (!mine.length) continue;
    const parts = mine.filter(t => t.kind === 'part').reduce((a, t) => a + t.value, 0);
    const labor = mine.filter(t => t.kind !== 'part').reduce((a, t) => a + t.value, 0);
    out.push({ ...o, price: parts + labor, parts_cost: parts, labor_cost: labor, os_price: Number(o.price) });
  }
  return out;
}

/** Faturamento por tipo de serviço: os 6 maiores e o resto junto; "Serviço não identificado" sempre separado, no fim */
export function revenueByService(rows: ServiceExecuted[], top = 6) {
  const byValue = [...rows].sort((x, y) => y.revenue - x.revenue);
  const known = byValue.filter(r => r.identified);
  const unknown = byValue.filter(r => !r.identified);
  const rest = known.slice(top);
  const out = known.slice(0, top);
  if (rest.length) out.push({ name: `Outros serviços (${rest.length})`, orders: 0, revenue: rest.reduce((t, x) => t + x.revenue, 0), parts: 0, labor: 0, identified: true, children: rest });
  return [...out, ...unknown];
}

/** Curva ABC: A = serviços que somam até 80% do faturamento, B = até 95%, C = o resto */
export type AbcClass = 'A' | 'B' | 'C';
export type AbcRow = ServiceExecuted & { share: number; cumulative: number; cls: AbcClass };

export function abcCurve(rows: ServiceExecuted[]) {
  // "Não identificado" não é um serviço que dá para trabalhar: fica fora da curva
  const known = rows.filter(r => r.identified && r.revenue > 0).sort((a, b) => b.revenue - a.revenue);
  const total = known.reduce((t, r) => t + r.revenue, 0);
  let acc = 0;
  const out: AbcRow[] = known.map(r => {
    const before = total ? (acc / total) * 100 : 0;  // classe pelo acumulado ANTES do serviço entrar
    acc += r.revenue;
    const cls: AbcClass = before < 80 ? 'A' : before < 95 ? 'B' : 'C';
    return { ...r, share: total ? (r.revenue / total) * 100 : 0, cumulative: total ? (acc / total) * 100 : 0, cls };
  });
  const sum = (c: AbcClass) => out.filter(r => r.cls === c);
  return {
    rows: out, total,
    groups: (['A', 'B', 'C'] as AbcClass[]).map(c => ({
      cls: c, count: sum(c).length,
      revenue: sum(c).reduce((t, r) => t + r.revenue, 0),
      share: total ? (sum(c).reduce((t, r) => t + r.revenue, 0) / total) * 100 : 0,
    })),
  };
}

/** % de peças dentro dos serviços (o resto é mão de obra); fecha sempre em 100% */
export function partsSharePct(rows: ServiceExecuted[]) {
  const p = rows.reduce((t, x) => t + x.parts, 0);
  const l = rows.reduce((t, x) => t + x.labor, 0);
  return p + l > 0 ? Math.round((p / (p + l)) * 100) : 0;
}

/**
 * Tempo de REFERÊNCIA por tipo de serviço (minutos), carro de passeio e mecânico experiente.
 * É uma estimativa inicial de mercado — não é tabela oficial nem tempo medido da equipe. Serve só para
 * comparar e estimar até existirem tempos reais (relógio da OS). Motor (reparos grandes) fica de fora: varia demais.
 */
const REFERENCE: [string, number][] = [
  ['Troca de óleo', 30],
  ['Alinhamento', 30],
  ['Cambagem', 15],
  ['Balanceamento', 20],
  ['Pneus e rodas', 30],
  ['Freios', 90],
  ['Suspensão', 90],
  ['Coxins', 90],
  ['Embreagem', 300],
  ['Correia dentada', 180],
  ['Arrefecimento', 120],
  ['Direção', 60],
  ['Ignição', 60],
  ['Elétrica', 60],
  ['Ar-condicionado', 60],
  ['Escapamento', 45],
  ['Transmissão', 90],
  ['Revisão e diagnóstico', 30],
  ['Correias do motor', 45],
  ['Carroceria', 30],
];

/** Minutos de referência do serviço (null = sem referência, como Motor ou "não identificado") */
export function refMinutesOf(serviceName: string): number | null {
  return REFERENCE.find(([k]) => serviceName.startsWith(k))?.[1] ?? null;
}

/** Horas de serviço estimadas: quantidade de cada serviço × tempo de referência (só os que têm referência) */
export function estimatedServiceMinutes(rows: { name: string; orders: number }[]) {
  let min = 0, counted = 0, skipped = 0;
  for (const r of rows) {
    const ref = refMinutesOf(r.name);
    if (ref == null) { skipped += r.orders; continue; }
    min += ref * r.orders; counted += r.orders;
  }
  return { min, counted, skipped };
}

/**
 * Margem por serviço: venda - custo de compra das peças (mão de obra entra sem custo).
 * Não desconta comissão, salário nem despesas da loja.
 */
export type MarginRow = { name: string; orders: number; revenue: number; cost: number; margin: number; pct: number; noCost: number };

export function marginByService(rows: ServiceExecuted[]) {
  const out: MarginRow[] = rows.filter(r => r.identified && r.revenue > 0).map(r => {
    const cost = r.partsCost ?? 0;
    const margin = r.revenue - cost;
    return { name: r.name, orders: r.orders, revenue: r.revenue, cost, margin, pct: (margin / r.revenue) * 100, noCost: r.partsNoCost ?? 0 };
  }).sort((a, b) => b.margin - a.margin);
  const revenue = out.reduce((t, r) => t + r.revenue, 0);
  const cost = out.reduce((t, r) => t + r.cost, 0);
  return { rows: out, revenue, cost, margin: revenue - cost, pct: revenue ? ((revenue - cost) / revenue) * 100 : 0, noCost: out.reduce((t, r) => t + r.noCost, 0) };
}
