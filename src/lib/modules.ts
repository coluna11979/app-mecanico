import { create } from 'zustand';
import { supabase } from '@/lib/supabase';

/* ── Módulos da oficina (liberados por oficina no superadmin) ─────────────── */

export type ModuleKey =
  | 'painel' | 'os' | 'agenda' | 'checkup' | 'clientes' | 'comercial' | 'inbox' | 'avaliacoes' | 'agentes' | 'site'
  | 'caixa' | 'financeiro' | 'contas_pagar'
  | 'pecas' | 'compras' | 'consulta'
  | 'equipe' | 'fechamentos'
  | 'plataforma'
  | 'servicos' | 'acessos' | 'importar' | 'vip' | 'fiscal';

export const MODULES: Record<ModuleKey, {
  label: string; icon: string; desc: string;
  /** Telas do módulo (prefixo de rota) */
  routes: string[];
}> = {
  painel:       { label: 'Painel de vendas',   icon: '📊', desc: 'Faturamento e vendas do dia/mês',               routes: ['/oficina/painel', '/oficina/resultado', '/oficina/relatorios'] },
  os:           { label: 'Ordens de serviço',  icon: '📋', desc: 'Abrir, acompanhar e imprimir OS',               routes: ['/oficina/os'] },
  agenda:       { label: 'Agenda',             icon: '📅', desc: 'Agendamentos da oficina',                       routes: ['/oficina/agenda'] },
  checkup:      { label: 'Check-up',           icon: '🩺', desc: 'Painel, inspeções, histórico e orçamento pelo link', routes: ['/oficina/checkup'] },
  clientes:     { label: 'Clientes',           icon: '👥', desc: 'Cadastro e ficha dos clientes',                 routes: ['/oficina/clientes'] },
  comercial:    { label: 'Comercial',          icon: '🤝', desc: 'Mesa comercial: retorno de orçamentos',         routes: ['/oficina/comercial'] },
  inbox:        { label: 'WhatsApp (Inbox)',   icon: '💬', desc: 'Número da oficina conectado: conversas com os clientes', routes: ['/oficina/inbox'] },
  avaliacoes:   { label: 'Avaliações no Google', icon: '⭐', desc: 'Fila de pedidos de avaliação enviados pelo WhatsApp após a OS', routes: ['/oficina/avaliacoes'] },
  site:         { label: 'Site da oficina',    icon: '🌐', desc: 'Página pública da oficina: contato que chega pelo site vira Interessado no Comercial com origem "Site"', routes: [] },
  agentes:      { label: 'Agentes de IA',      icon: '🤖', desc: 'Sócio operacional: converse com a IA sobre os números da oficina (só o dono)', routes: ['/oficina/agentes'] },
  caixa:        { label: 'Caixa',              icon: '💰', desc: 'Abrir/fechar caixa, receber OS, PDV balcão',    routes: ['/oficina/caixa'] },
  financeiro:   { label: 'Visão financeira',   icon: '💵', desc: 'Resultado do mês, a receber',                   routes: ['/oficina/financeiro'] },
  contas_pagar: { label: 'Contas a pagar',     icon: '📤', desc: 'Lançar e dar baixa em contas',                  routes: ['/oficina/contas-a-pagar'] },
  pecas:        { label: 'Peças e estoque',    icon: '🔩', desc: 'Catálogo, estoque e custo das peças',           routes: ['/oficina/pecas'] },
  compras:      { label: 'Compras e fornecedores', icon: '🧾', desc: 'Notas de compra e fornecedores',            routes: ['/oficina/compras', '/oficina/fornecedores'] },
  consulta:     { label: 'Consulta técnica',   icon: '🛢️', desc: 'Qual óleo, quanto e quais filtros cada carro usa, já cruzando com o estoque', routes: ['/oficina/consulta'] },
  equipe:       { label: 'Equipe e desempenho', icon: '👷', desc: 'Colaboradores, desempenho e comissões',        routes: ['/oficina/equipe', '/oficina/desempenho', '/oficina/tarefas'] },
  fechamentos:  { label: 'Fechamentos',        icon: '🧮', desc: 'Fechar comissões e folha',                      routes: ['/oficina/comissoes', '/oficina/folha'] },
  plataforma:   { label: 'Plataforma (mecânicos)', icon: '⚡', desc: 'Demandas, painel, buscar mecânicos, mensagens, rastreio', routes: ['/oficina/dashboard', '/oficina/plataforma', '/oficina/buscar', '/oficina/mensagens', '/oficina/job', '/oficina/carteira'] },
  servicos:     { label: 'Tabela de serviços', icon: '🛠️', desc: 'Preços e serviços padrão',                       routes: ['/oficina/servicos'] },
  acessos:      { label: 'Acessos e modo balcão', icon: '🔐', desc: 'PIN dos colaboradores e funções',            routes: ['/oficina/acessos'] },
  importar:     { label: 'Importar notas antigas', icon: '📷', desc: 'Importar notas/orçamentos por foto',        routes: ['/oficina/importar'] },
  vip:          { label: 'Plano VIP',          icon: '⭐', desc: 'Página do plano VIP',                           routes: ['/oficina/vip'] },
  fiscal:       { label: 'Nota fiscal (NF-e)', icon: '🧾', desc: 'Emitir NF-e das peças pela Focus NFe: dados fiscais, NCM das peças e notas emitidas', routes: ['/oficina/fiscal'] },
};

/** Agrupado como no menu da oficina, para a tela do superadmin */
export const MODULE_GROUPS: { label: string; keys: ModuleKey[] }[] = [
  { label: 'Atendimento',       keys: ['painel', 'os', 'agenda', 'clientes', 'comercial', 'inbox', 'avaliacoes', 'agentes', 'site'] },
  { label: 'Check-up',          keys: ['checkup'] },
  { label: 'Financeiro',        keys: ['caixa', 'financeiro', 'contas_pagar'] },
  { label: 'Estoque e compras', keys: ['pecas', 'compras', 'consulta'] },
  { label: 'Equipe',            keys: ['equipe', 'fechamentos', 'acessos'] },
  { label: 'Plataforma',        keys: ['plataforma'] },
  { label: 'Configurações',     keys: ['servicos', 'importar', 'vip', 'fiscal'] },
];

export const MODULE_KEYS = Object.keys(MODULES) as ModuleKey[];

/** Módulos opcionais: nascem desligados e o superadmin liga só para as oficinas escolhidas
 *  (ficam em workshop_modules.enabled_modules; o resto continua "ligado até desligar"). */
export const OPT_IN_MODULES: readonly ModuleKey[] = ['inbox', 'avaliacoes', 'agentes', 'site', 'vip', 'consulta', 'fiscal'];
export const isOptIn = (k: string) => (OPT_IN_MODULES as readonly string[]).includes(k);


/** Liberação aos poucos: cada etapa soma as anteriores e só depende do que já veio antes
 *  (Caixa recebe OS, comissão sai da OS, estoque baixa peça na OS…). Os opcionais ficam fora: ligam um a um. */
export const STAGES: { label: string; desc: string; keys: ModuleKey[] }[] = [
  { label: 'Só mecânicos',    desc: 'Contratar mecânicos da plataforma',               keys: ['plataforma'] },
  { label: 'Oficina básica',  desc: 'OS, agenda, clientes e tabela de serviços',       keys: ['clientes', 'servicos', 'os', 'agenda'] },
  { label: 'Vendas',          desc: 'Check-up e mesa comercial (orçamento pelo link)', keys: ['checkup', 'comercial'] },
  { label: 'Financeiro',      desc: 'Caixa, contas a pagar e painel de vendas',        keys: ['caixa', 'contas_pagar', 'financeiro', 'painel'] },
  { label: 'Estoque',         desc: 'Peças, compras, fornecedores e notas antigas',    keys: ['pecas', 'compras', 'importar'] },
  { label: 'Equipe',          desc: 'Equipe, comissões, folha e modo balcão',          keys: ['equipe', 'fechamentos', 'acessos'] },
];

/** De quem cada módulo depende para não abrir vazio (só aviso no superadmin, não bloqueia) */
export const DEPENDS_ON: Partial<Record<ModuleKey, ModuleKey[]>> = {
  os:          ['clientes'],
  agenda:      ['os'],
  checkup:     ['os'],
  // Comercial também recebe os interessados do site e do WhatsApp (não depende de OS)
  comercial:   ['clientes'],
  caixa:       ['os'],
  financeiro:  ['caixa'],
  painel:      ['caixa'],
  pecas:       ['os'],
  compras:     ['pecas'],
  consulta:    ['pecas'],
  importar:    ['pecas', 'compras'],
  equipe:      ['os'],
  fechamentos: ['equipe', 'os'],
  acessos:     ['equipe'],
  inbox:       ['clientes', 'comercial'],
  avaliacoes:  ['os'],
  site:        ['comercial'],
  // Recepção (responde o WhatsApp) precisa do Inbox; o "sócio" só tem números com o Caixa
  agentes:     ['inbox'],
  // A nota sai das peças da OS e exige NCM no catálogo
  fiscal:      ['os', 'pecas'],
};

/** Tudo de que `keys` precisa, em cadeia (Nota fiscal → Peças → OS → Clientes) */
export function requirementsOf(keys: readonly ModuleKey[]): ModuleKey[] {
  const seen = new Set<ModuleKey>();
  const walk = (k: ModuleKey) => (DEPENDS_ON[k] ?? []).forEach(d => { if (!seen.has(d)) { seen.add(d); walk(d); } });
  keys.forEach(walk);
  return MODULE_KEYS.filter(k => seen.has(k) && !keys.includes(k));
}

/** Módulos de `active` que ficariam sem base se `keys` fossem desligados, em cadeia */
export function dependentsOf(keys: readonly ModuleKey[], active: readonly ModuleKey[]): ModuleKey[] {
  const gone = new Set<ModuleKey>(keys);
  for (let grew = true; grew;) {
    grew = false;
    for (const k of active) {
      if (!gone.has(k) && (DEPENDS_ON[k] ?? []).some(d => gone.has(d))) { gone.add(k); grew = true; }
    }
  }
  return active.filter(k => gone.has(k) && !keys.includes(k));
}

/**
 * Pacotes extras por cima da trilha (um clique no superadmin). Ligar soma os módulos à oficina,
 * desligar tira — o resto da configuração fica como estava.
 * Atendimento: o 1º degrau pago depois do "Só mecânicos" — WhatsApp da oficina + quem é o cliente
 * (Clientes) + onde cai o interessado (Comercial) + a Recepção (IA que responde no WhatsApp).
 */
export const ADDONS: { key: string; label: string; icon: string; desc: string; keys: ModuleKey[] }[] = [
  { key: 'atendimento', label: 'Atendimento', icon: '💬',
    desc: 'WhatsApp da oficina + Clientes + Comercial + Recepção (IA que responde no WhatsApp)',
    keys: ['inbox', 'clientes', 'comercial', 'agentes'] },
];

/* ── Planos mensais ───────────────────────────────────────────────────────────
   Gratuito: oficina que já tem CRM e só contrata mecânicos (é como toda oficina nova nasce, 0123).
   Gestão Completa: o sistema todo, menos os agentes de IA e a consulta de placa (serviço pago por uso). VIP: tudo.
   O plano só escolhe os módulos: dá para ajustar um a um depois, em /admin/modulos.
   Módulo novo entra sozinho na Gestão Completa e no VIP. */
export type PlanTier = 'gratuito' | 'gestao' | 'vip';

/** Tudo o que o sistema tem (a página de venda do VIP não é ferramenta) */
const PLAN_VIP: ModuleKey[] = MODULE_KEYS.filter(k => k !== 'vip');
const PLAN_GESTAO: ModuleKey[] = PLAN_VIP.filter(k => k !== 'agentes');

export const PLANS: {
  key: PlanTier; label: string; icon: string; desc: string; keys: ModuleKey[];
  /** Ferramentas (modulo.ferramenta) que ficam de fora, mesmo com o módulo ligado */
  offFeatures?: string[];
  /** Mensalidade de tabela; null = definida caso a caso */
  price: number | null; priceLabel: string;
}[] = [
  { key: 'gratuito', label: 'Gratuito', icon: '⚡', keys: ['plataforma'], price: 0, priceLabel: 'R$ 0',
    desc: 'Para quem já tem CRM: só o painel do MecânicoApp (demandas, busca, mensagens e carteira)' },
  { key: 'gestao', label: 'Gestão Completa', icon: '📋', keys: PLAN_GESTAO, offFeatures: ['consulta.placa'], price: 299, priceLabel: 'R$ 299/mês + implantação',
    desc: 'Todo o sistema da oficina, menos os agentes de IA e a consulta de placa' },
  { key: 'vip', label: 'VIP', icon: '⭐', keys: PLAN_VIP, price: null, priceLabel: 'Após o diagnóstico + implantação',
    desc: 'Gestão Completa + agentes de IA + consulta de placa (valor conforme integrações e consumo)' },
];

/** Módulos ligados com esta configuração (opcional só conta se foi ligado) */
export const activeModules = (off: readonly string[], on: readonly string[]) =>
  MODULE_KEYS.filter(k => !off.includes(k) && (!isOptIn(k) || on.includes(k)));

/** Qual plano corresponde exatamente ao que está ligado (a página do VIP não conta); null = ajustado à mão */
export function planOf(off: readonly string[], on: readonly string[]): PlanTier | null {
  const mods = activeModules(off, on).filter(k => k !== 'vip').sort().join();
  const feats = off.filter(k => k.includes('.') && !off.includes(k.split('.')[0])).sort().join();
  return PLANS.find(p => [...p.keys].sort().join() === mods && [...(p.offFeatures ?? [])].sort().join() === feats)?.key ?? null;
}

/** O pacote está todo ligado? (opcional só conta se foi ligado) */
export const addonOn = (keys: readonly ModuleKey[], off: readonly string[], on: readonly string[]) =>
  keys.every(k => !off.includes(k) && (!isOptIn(k) || on.includes(k)));

/** Módulos desligados para a oficina ficar exatamente na etapa `n` (0 = primeira) */
export const stageOff = (n: number): ModuleKey[] => {
  const on = new Set(STAGES.slice(0, n + 1).flatMap(s => s.keys));
  return MODULE_KEYS.filter(k => !isOptIn(k) && !on.has(k));
};

/** Em que etapa a oficina está (pelos módulos ligados); null = configuração própria, fora da trilha */
export const stageOf = (off: readonly string[]): number | null => {
  const offMods = MODULE_KEYS.filter(k => !isOptIn(k) && off.includes(k)).sort().join();
  const i = STAGES.findIndex((_, n) => stageOff(n).sort().join() === offMods);
  return i < 0 ? null : i;
};

/** Sem OS mas com a Plataforma → a oficina usa o app só para contratar mecânicos
 *  (o Início, que é todo de OS, dá lugar às Demandas) */
export const isPlatformOnly = (disabled: readonly string[]) =>
  disabled.includes('os') && !disabled.includes('plataforma') && !disabled.includes('plataforma.demandas');

/** Só a Plataforma ligada, sem nenhum outro módulo (plano Gratuito); a página do VIP não conta */
export const isMarketplaceOnly = (disabled: readonly string[]) =>
  MODULE_KEYS.every(k => k === 'vip' || disabled.includes(k) !== (k === 'plataforma'));

/* ── Ferramentas dentro de cada módulo ────────────────────────────────────────
   Chave `modulo.ferramenta`, guardada nas mesmas listas dos módulos (desligado
   em tudo / só no celular). Ferramenta com `routes` é bloqueada pelo endereço
   (menu, abas e redirecionamento já respeitam); sem `routes`, a própria tela
   consulta com useFeature('modulo.ferramenta').
   Rota: prefixo; `*` = um trecho qualquer (id); `$` no fim = só o endereço exato. */

export type Feature = { key: string; label: string; desc?: string; routes?: string[] };

export const FEATURES: Partial<Record<ModuleKey, Feature[]>> = {
  painel: [
    { key: 'painel.vendas',    label: 'Painel de vendas', routes: ['/oficina/painel'] },
    { key: 'painel.resultado', label: 'Resultado (gestor no celular)', routes: ['/oficina/resultado'] },
    { key: 'painel.curva_abc', label: 'Curva ABC de peças e serviços', routes: ['/oficina/relatorios/curva-abc'] },
  ],
  os: [
    { key: 'os.imprimir', label: 'Imprimir / PDF',          routes: ['/oficina/os/*/imprimir'] },
    { key: 'os.whatsapp', label: 'Enviar pelo WhatsApp',    desc: 'Orçamento, resumo e comprovante' },
    { key: 'os.agendar',  label: 'Agendar serviço' },
  ],
  checkup: [
    { key: 'checkup.painel',    label: 'Painel',    routes: ['/oficina/checkup$'] },
    { key: 'checkup.funil',     label: 'Funil de vendas', routes: ['/oficina/checkup/funil'] },
    { key: 'checkup.inspecoes', label: 'Inspeções', routes: ['/oficina/checkup/inspecoes'] },
    { key: 'checkup.historico', label: 'Histórico', routes: ['/oficina/checkup/historico'] },
    { key: 'checkup.modelos',   label: 'Modelos',   routes: ['/oficina/checkup/modelos'] },
  ],
  agentes: [
    { key: 'agentes.socio', label: 'Sócio (números da oficina)', desc: 'Conversa sobre faturamento e vendas; precisa do Caixa' },
  ],
  caixa: [
    { key: 'caixa.vender',     label: 'Vender peças (PDV)' },
    { key: 'caixa.receber',    label: 'Receber OS' },
    { key: 'caixa.movimentos', label: 'Movimentações', desc: 'Vales, despesas e sangrias' },
    { key: 'caixa.fechar',     label: 'Fechar caixa' },
  ],
  financeiro: [
    { key: 'financeiro.geral',   label: 'Visão geral' },
    { key: 'financeiro.receber', label: 'OS a receber' },
  ],
  pecas: [
    { key: 'pecas.painel',   label: 'Painel do estoque', routes: ['/oficina/pecas/painel'] },
    { key: 'pecas.catalogo', label: 'Catálogo de peças', routes: ['/oficina/pecas$'] },
  ],
  compras: [
    { key: 'compras.notas',        label: 'Notas de compra', routes: ['/oficina/compras'] },
    { key: 'compras.fornecedores', label: 'Fornecedores',    routes: ['/oficina/fornecedores'] },
  ],
  consulta: [
    { key: 'consulta.placa', label: 'Consulta de placa', desc: 'Descobre o carro pela placa (serviço pago por consulta)' },
  ],
  equipe: [
    { key: 'equipe.colaboradores', label: 'Colaboradores', routes: ['/oficina/equipe'] },
    { key: 'equipe.desempenho',    label: 'Desempenho',    routes: ['/oficina/desempenho'] },
    { key: 'equipe.tarefas',       label: 'Tarefas',       routes: ['/oficina/tarefas'] },
  ],
  fechamentos: [
    { key: 'fechamentos.comissoes', label: 'Fechar comissões', routes: ['/oficina/comissoes'] },
    { key: 'fechamentos.folha',     label: 'Fechar folha',     routes: ['/oficina/folha'] },
  ],
  plataforma: [
    { key: 'plataforma.demandas',  label: 'Demandas',         routes: ['/oficina/dashboard'] },
    { key: 'plataforma.painel',    label: 'Painel da plataforma', routes: ['/oficina/plataforma/painel'] },
    { key: 'plataforma.buscar',    label: 'Buscar mecânicos', routes: ['/oficina/buscar'] },
    { key: 'plataforma.mensagens', label: 'Mensagens',        routes: ['/oficina/mensagens'] },
    { key: 'plataforma.rastreio',  label: 'Rastreio do serviço', routes: ['/oficina/job'] },
    { key: 'plataforma.carteira',  label: 'Carteira (saldo)', routes: ['/oficina/carteira'] },
    // Cadastro simples para quem fica só na Plataforma (mesmas tabelas do módulo Clientes)
    { key: 'plataforma.clientes',  label: 'Clientes e orçamentos', routes: ['/oficina/plataforma/clientes'] },
  ],
};

const ALL_FEATURES: (Feature & { module: ModuleKey })[] = MODULE_KEYS.flatMap(m =>
  (FEATURES[m] ?? []).map(f => ({ ...f, module: m })));

const onRoute = (path: string, r: string) => path === r || path.startsWith(`${r}/`);

/** Casa a rota com a regra (prefixo, `*` = um trecho, `$` = exato) */
function matchRoute(path: string, rule: string) {
  const exact = rule.endsWith('$');
  const parts = (exact ? rule.slice(0, -1) : rule).split('/');
  const segs = path.replace(/\/$/, '').split('/');
  if (exact ? segs.length !== parts.length : segs.length < parts.length) return false;
  return parts.every((p, i) => p === '*' || p === segs[i]);
}

/** Módulo dono da rota (ou null = tela sempre liberada: Início, Perfil, Avisos…) */
export function moduleOf(path: string): ModuleKey | null {
  return MODULE_KEYS.find(k => MODULES[k].routes.some(r => onRoute(path, r))) ?? null;
}

/** A rota está liberada com esses módulos/ferramentas desligados? */
export function moduleAllows(disabled: readonly string[], path: string) {
  const m = moduleOf(path);
  if (m && disabled.includes(m)) return false;
  return !ALL_FEATURES.some(f => disabled.includes(f.key) && f.routes?.some(r => matchRoute(path, r)));
}

/** Endereço alternativo quando a tela pedida foi desligada mas o módulo tem outra ferramenta liberada
 *  (ex.: Painel do check-up desligado → abre direto o Histórico). null = nenhuma. */
export function moduleEntry(disabled: readonly string[], path: string): string | null {
  if (moduleAllows(disabled, path)) return path;
  const m = moduleOf(path);
  if (!m || disabled.includes(m)) return null;
  for (const f of FEATURES[m] ?? []) {
    for (const r of f.routes ?? []) {
      const to = r.replace(/\$$/, '');
      if (!to.includes('*') && moduleAllows(disabled, to)) return to;
    }
  }
  return null;
}

/* ── Store: módulos desligados da oficina atual ──────────────────────────── */

/** Celular/tablet = a mesma largura em que o menu vira barra inferior (abaixo do `lg` do Tailwind) */
const MOBILE_QUERY = '(max-width: 1023px)';
const isMobileNow = () => typeof window !== 'undefined' && window.matchMedia(MOBILE_QUERY).matches;

type ModulesState = {
  workshopId: string | null;
  /** Desligados em qualquer aparelho */
  off: string[];
  /** Desligados só no celular/tablet */
  mobileOff: string[];
  /** Módulos opcionais ligados para a oficina */
  enabled: string[];
  isMobile: boolean;
  /** O que vale neste aparelho (é o que as telas consultam) */
  disabled: string[];
  loaded: boolean;
  load: (workshopId: string | null) => Promise<void>;
};

/** Opcional não ligado conta como desligado */
const withOptIn = (off: string[], enabled: string[]) =>
  [...off, ...OPT_IN_MODULES.filter(k => !enabled.includes(k) && !off.includes(k))];

const effective = (off: string[], mobileOff: string[], isMobile: boolean) =>
  isMobile ? [...new Set([...off, ...mobileOff])] : off;

export const useWorkshopModules = create<ModulesState>((set, get) => ({
  workshopId: null,
  off: [],
  mobileOff: [],
  enabled: [],
  isMobile: isMobileNow(),
  disabled: [],
  loaded: false,
  async load(workshopId) {
    if (!workshopId) { set({ workshopId: null, off: [], mobileOff: [], enabled: [], disabled: [], loaded: true }); return; }
    if (get().workshopId !== workshopId) set({ workshopId, off: [], mobileOff: [], enabled: [], disabled: [], loaded: false });
    const { data } = await supabase.from('workshop_modules')
      .select('disabled_modules, mobile_disabled_modules, enabled_modules').eq('workshop_id', workshopId).maybeSingle();
    if (get().workshopId !== workshopId) return; // trocou de loja no meio
    const enabled = (data?.enabled_modules ?? []) as string[];
    const off = withOptIn((data?.disabled_modules ?? []) as string[], enabled);
    const mobileOff = (data?.mobile_disabled_modules ?? []) as string[];
    set({ off, mobileOff, enabled, disabled: effective(off, mobileOff, get().isMobile), loaded: true });
  },
}));

// Girar o tablet / redimensionar a janela troca o que vale na hora
if (typeof window !== 'undefined') {
  window.matchMedia(MOBILE_QUERY).addEventListener('change', e => {
    const { off, mobileOff } = useWorkshopModules.getState();
    useWorkshopModules.setState({ isMobile: e.matches, disabled: effective(off, mobileOff, e.matches) });
  });
}

/** Atalho para as telas: a rota está liberada para a oficina atual? */
export function useModuleAllows() {
  const disabled = useWorkshopModules(s => s.disabled);
  return (path: string) => moduleAllows(disabled, path);
}

/** Ferramenta liberada para a oficina atual (neste aparelho)? Ex.: useFeature()('caixa.fechar') */
export function useFeature() {
  const disabled = useWorkshopModules(s => s.disabled);
  return (key: string) => !disabled.includes(key) && !disabled.includes(key.split('.')[0]);
}
