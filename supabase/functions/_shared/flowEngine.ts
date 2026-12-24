// CÓPIA de src/lib/flowEngine.ts (o mesmo motor do 🧪 Testar). Não edite aqui: edite lá e copie.
// Motor do fluxo dos bots de anúncio. O MESMO arquivo roda no navegador (🧪 Testar) e no servidor
// (supabase/functions/_shared/flowEngine.ts é cópia deste — ao mudar aqui, copie para lá).
// Sem imports: só funções puras.

export type FlowNodeType = 'start' | 'message' | 'buttons' | 'question' | 'transfer';

export type FlowRule = { id: string; words: string };   // "contém": palavras separadas por vírgula

export type FlowNode = {
  id: string;
  type: FlowNodeType;
  x: number; y: number;
  data: {
    title?: string;
    text?: string;
    options?: string[];        // buttons: até 3
    saveAs?: string;           // buttons/question: guarda a resposta como {variavel}
    rules?: FlowRule[];        // question: desvios por "contém"
    sectorId?: string | null;  // transfer
  };
};

/** sourceHandle: 'next' | 'opt-0'..'opt-2' | 'rule-<id>' | 'else' */
export type FlowEdge = { id: string; source: string; sourceHandle: string; target: string };

export type FlowSettings = { invalidMessage: string; maxInvalid: number; handoffMessage: string };

export type Flow = { version: 1; nodes: FlowNode[]; edges: FlowEdge[]; settings: FlowSettings };

export type FlowState = { nodeId: string; vars: Record<string, string>; invalid: number };

export type FlowSend = { text: string; buttons?: string[] };

export type FlowStep = {
  sends: FlowSend[];
  /** waiting = esperando resposta no nodeId; handoff = entregou para a equipe (fim) */
  status: 'waiting' | 'handoff';
  state: FlowState;
  sectorId?: string | null;
  /** caminho percorrido (para acender os blocos no teste) */
  path: string[];
  reason?: 'transfer' | 'no_path' | 'invalid' | 'loop';
};

export const DEFAULT_SETTINGS: FlowSettings = {
  invalidMessage: 'Não entendi 🙂 Toque em uma das opções ou responda com o número.',
  maxInvalid: 2,
  handoffMessage: 'Sem problema! Já chamei alguém da nossa equipe para te ajudar por aqui. 🙂',
};

/* ── Texto ──────────────────────────────────────────────────────────────────── */

export function normalize(s: string) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ').trim();
}

function tokenSet(s: string) {
  const out = new Set<string>();
  for (const t of normalize(s).split(' ')) {
    if (!t) continue;
    out.add(t);
    const aro = /^r(\d{2})$/.exec(t);
    if (aro) out.add(aro[1]);
  }
  return out;
}

/** Todas as palavras de `phrase` aparecem em `text` (qualquer ordem, sem acento/maiúscula) */
export function containsAll(phrase: string, text: string) {
  const want = [...tokenSet(phrase)];
  if (!want.length) return false;
  const have = tokenSet(text);
  return want.every((w) => have.has(w));
}

/** Variável a partir do título: "Modelo do carro" → "modelo_do_carro" */
export function varName(s: string) {
  return normalize(s).replace(/ /g, '_').slice(0, 30);
}

/** Troca {nome}, {oficina} e as variáveis do fluxo. Sem nome: some com ", {nome}". */
export function fillFlowText(text: string, vars: Record<string, string>) {
  let out = text;
  if (!vars.nome) out = out.replace(/,?\s*\{nome\}/g, '');
  out = out.replace(/\{([a-z0-9_]+)\}/gi, (m, k: string) => (vars[k.toLowerCase()] ?? vars[k] ?? m));
  return out.trim();
}

/** Escolha do cliente entre os botões: exato > botão dentro da frase > frase dentro de um só botão > número */
export function matchOption(options: string[], input: string): number {
  const n = normalize(input);
  if (!n) return -1;
  const exact = options.findIndex((o) => normalize(o) === n);
  if (exact >= 0) return exact;
  // "quero fazer revisão" → Revisão (o botão mais longo primeiro: "Super Premium" antes de "Premium")
  const byLen = options.map((o, i) => ({ o, i })).sort((a, b) => normalize(b.o).length - normalize(a.o).length);
  const inside = byLen.find(({ o }) => containsAll(o, input));
  if (inside) return inside.i;
  // "problema" → Problema no carro; "4" → 4 pneus (só se bater com um botão só)
  const partial = options.map((o, i) => (containsAll(input, o) ? i : -1)).filter((i) => i >= 0);
  if (partial.length === 1) return partial[0];
  const num = /^(\d)$/.exec(n);
  if (num) { const i = Number(num[1]) - 1; return i >= 0 && i < options.length ? i : -1; }
  return -1;
}

/** Só cumprimento ("oi", "olá, bom dia", "ok"): não serve como resposta de pergunta */
const GREETING = new Set(['oi', 'oie', 'ola', 'ole', 'opa', 'eai', 'e', 'ai', 'hey', 'alo', 'bom', 'boa', 'dia', 'tarde', 'noite',
  'tudo', 'bem', 'td', 'bm', 'ok', 'okay', 'blz', 'beleza', 'sim', 'certo', 'obrigado', 'obrigada', 'obg', 'tchau', 'kk', 'kkk']);
export function isGreeting(text: string) {
  const words = normalize(text).split(' ').filter(Boolean);
  return words.length > 0 && words.length <= 5 && words.every((w) => GREETING.has(w));
}

/* ── Execução ───────────────────────────────────────────────────────────────── */

const MAX_HOPS = 25;

function nextOf(flow: Flow, nodeId: string, handle: string) {
  return flow.edges.find((e) => e.source === nodeId && e.sourceHandle === handle)?.target ?? null;
}

function prompt(node: FlowNode, vars: Record<string, string>): FlowSend {
  const text = fillFlowText(node.data.text ?? '', vars);
  const options = (node.data.options ?? []).map((o) => o.trim()).filter(Boolean).slice(0, 3);
  return node.type === 'buttons' && options.length ? { text, buttons: options } : { text };
}

/** Anda a partir de `fromId` mandando mensagens até parar numa pergunta ou entregar para a equipe */
function walk(flow: Flow, fromId: string | null, vars: Record<string, string>, sends: FlowSend[], path: string[]): FlowStep {
  let id = fromId;
  for (let hop = 0; hop < MAX_HOPS; hop++) {
    const node = id ? flow.nodes.find((n) => n.id === id) : null;
    if (!node) return { sends, status: 'handoff', state: { nodeId: id ?? '', vars, invalid: 0 }, path, reason: 'no_path' };
    path.push(node.id);
    if (node.type === 'start') { id = nextOf(flow, node.id, 'next'); continue; }
    if (node.type === 'message') {
      if (node.data.text?.trim()) sends.push({ text: fillFlowText(node.data.text, vars) });
      id = nextOf(flow, node.id, 'next');
      continue;
    }
    if (node.type === 'transfer') {
      if (node.data.text?.trim()) sends.push({ text: fillFlowText(node.data.text, vars) });
      return { sends, status: 'handoff', state: { nodeId: node.id, vars, invalid: 0 }, sectorId: node.data.sectorId ?? null, path, reason: 'transfer' };
    }
    // buttons / question: pergunta e espera
    sends.push(prompt(node, vars));
    return { sends, status: 'waiting', state: { nodeId: node.id, vars, invalid: 0 }, path };
  }
  return { sends, status: 'handoff', state: { nodeId: id ?? '', vars, invalid: 0 }, path, reason: 'loop' };
}

/** Começo do fluxo (cliente mandou a mensagem do anúncio) */
export function startFlow(flow: Flow, base: Record<string, string>): FlowStep {
  const start = flow.nodes.find((n) => n.type === 'start');
  return walk(flow, start?.id ?? null, { ...base }, [], []);
}

/** Resposta do cliente na etapa em que o fluxo parou */
export function answerFlow(flow: Flow, state: FlowState, input: string): FlowStep {
  const settings = { ...DEFAULT_SETTINGS, ...flow.settings };
  const node = flow.nodes.find((n) => n.id === state.nodeId);
  const vars = { ...state.vars };
  if (!node) return { sends: [], status: 'handoff', state, path: [], reason: 'no_path' };
  const answer = input.trim();

  if (node.type === 'buttons') {
    const options = (node.data.options ?? []).map((o) => o.trim()).filter(Boolean);
    const i = matchOption(options, answer);
    if (i < 0) {
      const invalid = state.invalid + 1;
      if (invalid > settings.maxInvalid) {
        // Não entendeu de novo: entrega para a equipe (a resposta fica na conversa, não vira escolha)
        const sends = settings.handoffMessage.trim() ? [{ text: settings.handoffMessage }] : [];
        return { sends, status: 'handoff', state: { ...state, vars, invalid }, path: [], reason: 'invalid' };
      }
      const sends: FlowSend[] = [];
      if (settings.invalidMessage.trim()) sends.push({ text: settings.invalidMessage });
      sends.push(prompt(node, vars));
      return { sends, status: 'waiting', state: { ...state, invalid }, path: [node.id] };
    }
    if (node.data.saveAs) vars[node.data.saveAs] = options[i];
    return walk(flow, nextOf(flow, node.id, `opt-${i}`), vars, [], []);
  }

  if (node.type === 'question') {
    // "oi", "olá", "ok"… não responde a pergunta: repete uma vez (depois aceita o que vier)
    if (answer && isGreeting(answer) && state.invalid < 1) {
      return { sends: [prompt(node, vars)], status: 'waiting', state: { ...state, invalid: state.invalid + 1 }, path: [node.id] };
    }
    const value = answer || '[foto/áudio]';
    if (node.data.saveAs) vars[node.data.saveAs] = value;
    const rule = (node.data.rules ?? []).find((r) => r.words.split(',').some((w) => w.trim() && containsAll(w, answer)));
    const handle = rule ? `rule-${rule.id}` : (node.data.rules?.length ? 'else' : 'next');
    return walk(flow, nextOf(flow, node.id, handle) ?? nextOf(flow, node.id, 'next'), vars, [], []);
  }

  return walk(flow, nextOf(flow, node.id, 'next'), vars, [], []);
}

/** Resumo para a equipe: "Serviço: Revisão · Carro: Gol 2015" (variáveis guardadas pelo fluxo) */
export function flowSummary(flow: Flow, vars: Record<string, string>) {
  const labels = new Map<string, string>();
  for (const n of flow.nodes) if (n.data.saveAs) labels.set(n.data.saveAs, n.data.title?.trim() || n.data.saveAs);
  return [...labels.entries()].filter(([k]) => vars[k]).map(([k, l]) => `${l}: ${vars[k]}`).join(' · ');
}

/** Problemas que impedem o fluxo de funcionar bem (mostrados no editor antes de salvar) */
export function validateFlow(flow: Flow): string[] {
  const errs: string[] = [];
  const start = flow.nodes.find((n) => n.type === 'start');
  if (!start) errs.push('Falta o bloco Início');
  else if (!nextOf(flow, start.id, 'next')) errs.push('Ligue o Início ao primeiro bloco');
  for (const n of flow.nodes) {
    const name = n.data.title?.trim() || 'Bloco sem nome';
    if ((n.type === 'message' || n.type === 'buttons' || n.type === 'question') && !n.data.text?.trim()) errs.push(`“${name}”: escreva a mensagem`);
    if (n.type === 'buttons') {
      const opts = (n.data.options ?? []).filter((o) => o.trim());
      if (opts.length < 2) errs.push(`“${name}”: coloque pelo menos 2 botões`);
      if (opts.some((o) => o.length > 20)) errs.push(`“${name}”: botão com mais de 20 letras`);
    }
  }
  return errs;
}

/* ── Modelos ────────────────────────────────────────────────────────────────── */

/** Bot simples (boas-vindas → pergunta → encerramento) em forma de fluxo */
export function flowFromSimple(b: { welcome_message: string; question: string | null; buttons: string[]; closing_message: string; sector_id: string | null }): Flow {
  const nodes: FlowNode[] = [{ id: 'start', type: 'start', x: 0, y: 120, data: { title: 'Início' } }];
  const edges: FlowEdge[] = [];
  let prev = 'start';
  let x = 260;
  const link = (from: string, handle: string, to: string) => edges.push({ id: `${from}-${handle}-${to}`, source: from, sourceHandle: handle, target: to });
  if (b.welcome_message.trim()) {
    nodes.push({ id: 'welcome', type: 'message', x, y: 80, data: { title: 'Boas-vindas', text: b.welcome_message } });
    link(prev, 'next', 'welcome'); prev = 'welcome'; x += 300;
  }
  const end: FlowNode = { id: 'end', type: 'transfer', x: x + 300, y: 80, data: { title: 'Passar para a equipe', text: b.closing_message, sectorId: b.sector_id } };
  if (b.question?.trim()) {
    const opts = b.buttons.filter((o) => o.trim());
    nodes.push({ id: 'ask', type: opts.length ? 'buttons' : 'question', x, y: 80, data: { title: 'Resposta', text: b.question, options: opts, saveAs: 'resposta' } });
    link(prev, 'next', 'ask');
    if (opts.length) opts.forEach((_, i) => link('ask', `opt-${i}`, 'end')); else link('ask', 'next', 'end');
  } else {
    end.x = x;
    link(prev, 'next', 'end');
  }
  nodes.push(end);
  return { version: 1, nodes, edges, settings: { ...DEFAULT_SETTINGS } };
}

/** Modelo pronto: recepção da oficina */
export function oficinaTemplate(): Flow {
  const n = (id: string, type: FlowNodeType, x: number, y: number, data: FlowNode['data']): FlowNode => ({ id, type, x, y, data });
  const nodes: FlowNode[] = [
    n('start', 'start', 0, 200, { title: 'Início' }),
    n('menu', 'buttons', 240, 160, {
      title: 'Serviço', saveAs: 'servico',
      text: 'Olá, {nome}! 👋 Aqui é da {oficina}. Que bom que você chamou!\n\nComo podemos te ajudar?',
      options: ['Revisão', 'Problema no carro', 'Pneus'],
    }),
    n('carro', 'question', 600, 40, { title: 'Carro', saveAs: 'carro', text: 'Show! Qual é o seu carro (modelo e ano)?' }),
    n('sintoma', 'question', 600, 260, { title: 'O que acontece', saveAs: 'sintoma', text: 'Entendi. Conta pra gente rapidinho o que o carro está fazendo (barulho, luz no painel, não liga…).' }),
    n('medida', 'question', 600, 470, { title: 'Medida do pneu', saveAs: 'medida', text: 'Qual é a medida do pneu? (Está escrita na lateral, ex.: 175/65 R14.) Se não souber, manda o modelo do carro.' }),
    n('fim', 'transfer', 960, 260, {
      title: 'Passar para a equipe', sectorId: null,
      text: 'Obrigado! Já passei tudo para a nossa equipe — em instantes alguém te atende por aqui. 😉',
    }),
  ];
  const e = (source: string, sourceHandle: string, target: string): FlowEdge => ({ id: `${source}-${sourceHandle}-${target}`, source, sourceHandle, target });
  return {
    version: 1, nodes,
    edges: [e('start', 'next', 'menu'), e('menu', 'opt-0', 'carro'), e('menu', 'opt-1', 'sintoma'), e('menu', 'opt-2', 'medida'),
      e('carro', 'next', 'fim'), e('sintoma', 'next', 'carro'), e('medida', 'next', 'fim')],
    settings: { ...DEFAULT_SETTINGS },
  };
}
