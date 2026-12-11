import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ReactFlow, ReactFlowProvider, Background, Controls, Handle, Position, useEdgesState, useNodesState, useReactFlow,
  MarkerType, type Connection, type Edge, type Node, type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import WorkshopLayout from '@/components/layout/WorkshopLayout';
import { AgentSwitch } from '@/components/agents/AgentHeader';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { useOperator } from '@/lib/operators';
import { toast } from '@/components/ui/Toast';
import { keywordMatches, type AdBot } from '@/lib/adBots';
import {
  DEFAULT_SETTINGS, answerFlow, flowFromSimple, flowSummary, startFlow, validateFlow, varName,
  type Flow, type FlowNode, type FlowNodeType, type FlowRule, type FlowSettings, type FlowState,
} from '@/lib/flowEngine';

type Sector = { id: string; name: string; icon: string };
type BlockData = { kind: FlowNodeType; d: FlowNode['data']; active?: boolean; current?: boolean };
type BNode = Node<BlockData, 'block'>;

const KIND: Record<FlowNodeType, { icon: string; label: string; hint: string; color: string }> = {
  start:    { icon: '▶', label: 'Início', hint: 'Começa quando chega a palavra-chave do anúncio', color: 'bg-brand-600 text-white' },
  message:  { icon: '💬', label: 'Mensagem', hint: 'Manda um texto e segue', color: 'bg-sky-600 text-white' },
  buttons:  { icon: '🔘', label: 'Botões', hint: 'Pergunta com até 3 opções', color: 'bg-violet-600 text-white' },
  question: { icon: '✍️', label: 'Pergunta', hint: 'Cliente escreve a resposta', color: 'bg-amber-500 text-white' },
  transfer: { icon: '👤', label: 'Passar para a equipe', hint: 'Fim do bot: a equipe assume', color: 'bg-emerald-600 text-white' },
};

const uid = () => Math.random().toString(36).slice(2, 9);

/* ── Conversão Flow ⇄ React Flow ───────────────────────────────────────────── */

function toRf(flow: Flow): { nodes: BNode[]; edges: Edge[] } {
  return {
    nodes: flow.nodes.map(n => ({ id: n.id, type: 'block', position: { x: n.x, y: n.y }, data: { kind: n.type, d: n.data }, deletable: n.type !== 'start' })),
    edges: flow.edges.map(e => edgeOf(e.source, e.sourceHandle, e.target)),
  };
}

function edgeOf(source: string, sourceHandle: string, target: string): Edge {
  return {
    id: `${source}-${sourceHandle}-${target}`, source, sourceHandle, target, type: 'smoothstep',
    markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 }, style: { strokeWidth: 2 },
  };
}

function fromRf(nodes: BNode[], edges: Edge[], settings: FlowSettings): Flow {
  const ids = new Set(nodes.map(n => n.id));
  return {
    version: 1,
    nodes: nodes.map(n => ({
      id: n.id, type: n.data.kind, x: Math.round(n.position.x), y: Math.round(n.position.y),
      data: { ...n.data.d, ...(n.data.kind === 'buttons' || n.data.kind === 'question' ? { saveAs: varName(n.data.d.title || n.data.kind) } : {}) },
    })),
    edges: edges.filter(e => ids.has(e.source) && ids.has(e.target))
      .map(e => ({ id: e.id, source: e.source, sourceHandle: e.sourceHandle ?? 'next', target: e.target })),
    settings,
  };
}

/* ── Bloco no desenho ──────────────────────────────────────────────────────── */

function OutRow({ id, label, muted }: { id: string; label: string; muted?: boolean }) {
  return (
    <div className={`relative flex items-center gap-1.5 border-t border-steel-100 dark:border-steel-700 px-3 py-1.5 text-[11px] ${muted ? 'text-steel-400' : 'text-steel-600 dark:text-steel-300'}`}>
      <span className="text-steel-400">→</span><span className="truncate">{label}</span>
      <Handle type="source" position={Position.Right} id={id} className="!h-3 !w-3 !border-2 !border-white !bg-steel-500" />
    </div>
  );
}

function Block({ data, selected }: NodeProps<BNode>) {
  const k = KIND[data.kind];
  const d = data.d;
  const ring = data.current ? 'ring-4 ring-emerald-400' : data.active ? 'ring-2 ring-emerald-300' : selected ? 'ring-2 ring-brand-500' : '';
  return (
    <div className={`w-60 rounded-xl border border-steel-200 dark:border-steel-700 bg-white dark:bg-steel-900 shadow-sm ${ring}`}>
      {data.kind !== 'start' && <Handle type="target" position={Position.Left} className="!h-3 !w-3 !border-2 !border-white !bg-steel-500" />}
      <div className={`flex items-center gap-2 rounded-t-xl px-3 py-2 text-sm font-bold ${k.color}`}>
        <span>{k.icon}</span><span className="truncate">{d.title || k.label}</span>
      </div>
      {data.kind === 'start' ? (
        <>
          <p className="px-3 py-2 text-[11px] text-steel-500">Cliente mandou a mensagem do anúncio</p>
          <OutRow id="next" label="Começar" />
        </>
      ) : (
        <>
          {d.text?.trim() && <p className="px-3 py-2 text-[12px] leading-snug text-steel-700 dark:text-steel-200 whitespace-pre-wrap line-clamp-4">{d.text}</p>}
          {!d.text?.trim() && data.kind !== 'transfer' && <p className="px-3 py-2 text-[11px] italic text-red-500">Escreva a mensagem</p>}
          {data.kind === 'message' && <OutRow id="next" label="Depois" />}
          {data.kind === 'buttons' && (d.options ?? []).map((o, i) => o.trim() ? <OutRow key={i} id={`opt-${i}`} label={o} /> : null)}
          {data.kind === 'question' && (d.rules?.length
            ? <>{d.rules.map(r => <OutRow key={r.id} id={`rule-${r.id}`} label={`Contém: ${r.words || '…'}`} />)}<OutRow id="else" label="Outra resposta" muted /></>
            : <OutRow id="next" label="Qualquer resposta" />)}
          {data.kind === 'transfer' && <p className="border-t border-steel-100 dark:border-steel-700 px-3 py-1.5 text-[11px] text-emerald-700">✓ Conversa vai para a equipe</p>}
        </>
      )}
    </div>
  );
}

const nodeTypes = { block: Block };

/* ── Página ────────────────────────────────────────────────────────────────── */

export default function InboxBotFlow() {
  return <ReactFlowProvider><Editor /></ReactFlowProvider>;
}

function Editor() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { currentWorkshop } = useAuth();
  const wid = currentWorkshop?.id ?? null;
  const op = useOperator();
  const role = op.balcao ? op.session?.role ?? null : null;
  const isManager = !role || role === 'gestor';
  const rf = useReactFlow();
  const canvasRef = useRef<HTMLDivElement>(null);

  const [bot, setBot] = useState<AdBot | null>(null);
  const [missing, setMissing] = useState(false);
  const [sectors, setSectors] = useState<Sector[]>([]);
  const [nodes, setNodes, onNodesChange] = useNodesState<BNode>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [settings, setSettings] = useState<FlowSettings>(DEFAULT_SETTINGS);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [panel, setPanel] = useState<'edit' | 'test'>('edit');
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [kw, setKw] = useState('');

  useEffect(() => {
    if (!wid || !id) return;
    supabase.from('whatsapp_ad_bots').select('*').eq('id', id).eq('workshop_id', wid).maybeSingle().then(({ data }) => {
      if (!data) { setMissing(true); return; }
      const b = data as AdBot;
      setBot(b);
      const flow = b.flow?.nodes?.length ? b.flow : flowFromSimple(b);
      const { nodes: n, edges: e } = toRf(flow);
      setNodes(n); setEdges(e); setSettings({ ...DEFAULT_SETTINGS, ...flow.settings });
      setTimeout(() => rf.fitView({ padding: 0.2, maxZoom: 1 }), 50);
    });
    supabase.from('whatsapp_sectors').select('id, name, icon').eq('workshop_id', wid).eq('active', true).order('position')
      .then(({ data }) => setSectors((data ?? []) as Sector[]));
  }, [wid, id, rf, setNodes, setEdges]);

  const touch = () => setDirty(true);
  const flow = useMemo(() => fromRf(nodes, edges, settings), [nodes, edges, settings]);
  const problems = useMemo(() => validateFlow(flow), [flow]);
  const selected = nodes.find(n => n.id === selectedId) ?? null;

  const onConnect = useCallback((c: Connection) => {
    if (!c.source || !c.target || c.source === c.target) return;
    const handle = c.sourceHandle ?? 'next';
    // Cada saída leva para um bloco só: ligar de novo troca o destino
    setEdges(es => [...es.filter(e => !(e.source === c.source && (e.sourceHandle ?? 'next') === handle)), edgeOf(c.source!, handle, c.target!)]);
    touch();
  }, [setEdges]);

  function patchNode(nodeId: string, patch: Partial<FlowNode['data']>) {
    setNodes(ns => ns.map(n => (n.id === nodeId ? { ...n, data: { ...n.data, d: { ...n.data.d, ...patch } } } : n)));
    touch();
  }

  /** Ao tirar botões/regras, as setas dessas saídas somem */
  function pruneEdges(nodeId: string, valid: (handle: string) => boolean) {
    setEdges(es => es.filter(e => e.source !== nodeId || valid(e.sourceHandle ?? 'next')));
  }

  function addBlock(kind: FlowNodeType) {
    const box = canvasRef.current?.getBoundingClientRect();
    const pos = box ? rf.screenToFlowPosition({ x: box.left + box.width / 2 - 120, y: box.top + box.height / 2 - 60 }) : { x: 200, y: 200 };
    const nid = `${kind}-${uid()}`;
    const d: FlowNode['data'] = kind === 'buttons'
      ? { title: 'Escolha', text: '', options: ['', '', ''] }
      : kind === 'question' ? { title: 'Pergunta', text: '' }
      : kind === 'transfer' ? { title: 'Passar para a equipe', text: 'Obrigado! Já passei tudo para a nossa equipe — em instantes alguém te atende por aqui. 😉', sectorId: null }
      : { title: 'Mensagem', text: '' };
    setNodes(ns => [...ns.map(n => ({ ...n, selected: false })), { id: nid, type: 'block', position: pos, data: { kind, d }, selected: true }]);
    setSelectedId(nid); setPanel('edit'); touch();
  }

  function removeBlock(nodeId: string) {
    setNodes(ns => ns.filter(n => n.id !== nodeId));
    setEdges(es => es.filter(e => e.source !== nodeId && e.target !== nodeId));
    setSelectedId(null); touch();
  }

  async function save() {
    if (!bot) return;
    const keywords = [...new Set([...bot.keywords, ...kw.split(/[,;\n]/).map(s => s.trim()).filter(Boolean)])];
    if (!bot.name.trim()) { toast.error('Dê um nome ao bot'); return; }
    setSaving(true);
    const { error } = await supabase.from('whatsapp_ad_bots').update({
      name: bot.name.trim(), keywords, enabled: bot.enabled, valid_until: bot.valid_until || null,
      flow, updated_at: new Date().toISOString(),
    }).eq('id', bot.id);
    setSaving(false);
    if (error) { toast.error('Não salvou: ' + error.message); return; }
    setBot({ ...bot, keywords }); setKw(''); setDirty(false);
    toast.success(problems.length ? `Salvo — mas ainda há ${problems.length} ponto(s) para arrumar` : 'Bot salvo ✓');
  }

  // Acende os blocos percorridos no teste
  const markTest = useCallback((path: string[], current: string | null) => {
    setNodes(ns => ns.map(n => ({ ...n, data: { ...n.data, active: path.includes(n.id), current: n.id === current } })));
  }, [setNodes]);
  useEffect(() => { if (panel !== 'test') markTest([], null); }, [panel, markTest]);

  if (!isManager) return <WorkshopLayout><div className="card max-w-md mx-auto text-center py-10 text-steel-600">Os bots são configurados pelo gestor.</div></WorkshopLayout>;
  if (missing) return <WorkshopLayout><div className="card max-w-md mx-auto text-center py-10 text-steel-600">Bot não encontrado. <Link to="/oficina/inbox/bots" className="text-brand-600 underline">Voltar</Link></div></WorkshopLayout>;

  return (
    <WorkshopLayout>
      <div className="flex h-[calc(100vh-7rem)] min-h-[560px] flex-col gap-3">
        {/* Barra do topo */}
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn-ghost min-h-[40px]" onClick={() => { if (!dirty || window.confirm('Sair sem salvar?')) navigate('/oficina/inbox/bots'); }}>←</button>
          <input className="input !w-auto min-w-[200px] flex-1 font-bold" value={bot?.name ?? ''} maxLength={60}
            onChange={e => { if (bot) { setBot({ ...bot, name: e.target.value }); touch(); } }} placeholder="Nome do bot" />
          <div className="flex flex-wrap gap-1.5">
            {(['message', 'buttons', 'question', 'transfer'] as FlowNodeType[]).map(k => (
              <button key={k} type="button" className="btn-secondary !py-2 text-xs" title={KIND[k].hint} onClick={() => addBlock(k)}>
                + {KIND[k].icon} {KIND[k].label}
              </button>
            ))}
          </div>
          <button type="button" className={`!py-2 text-sm ${panel === 'test' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setPanel(p => (p === 'test' ? 'edit' : 'test'))}>🧪 Testar</button>
          <button type="button" className="btn-primary !py-2 text-sm" disabled={saving || !bot} onClick={save}>{saving ? 'Salvando…' : dirty ? 'Salvar •' : 'Salvar'}</button>
        </div>

        <p className="md:hidden rounded-lg bg-pending-500/10 px-3 py-2 text-xs text-pending-700">O editor de fluxo funciona melhor no computador.</p>

        <div className="flex min-h-0 flex-1 gap-3">
          <div ref={canvasRef} className="relative min-w-0 flex-1 overflow-hidden rounded-xl border border-steel-200 dark:border-steel-700 bg-steel-50 dark:bg-steel-950">
            <ReactFlow
              nodes={nodes} edges={edges} nodeTypes={nodeTypes}
              onNodesChange={ch => { onNodesChange(ch); if (ch.some(c => c.type === 'position' && !c.dragging) || ch.some(c => c.type === 'remove')) touch(); }}
              onEdgesChange={ch => { onEdgesChange(ch); if (ch.some(c => c.type === 'remove')) touch(); }}
              onConnect={onConnect}
              onNodeClick={(_, n) => { setSelectedId(n.id); if (panel === 'test') return; setPanel('edit'); }}
              onPaneClick={() => setSelectedId(null)}
              deleteKeyCode={['Delete']}
              minZoom={0.2} maxZoom={1.5} proOptions={{ hideAttribution: true }}
            >
              <Background gap={20} size={1} />
              <Controls showInteractive={false} />
            </ReactFlow>
            {problems.length > 0 && (
              <div className="absolute bottom-3 left-14 right-3 sm:right-auto sm:max-w-md rounded-lg border border-pending-500/30 bg-white/95 dark:bg-steel-900/95 px-3 py-2 text-xs text-pending-700 shadow">
                <b>Falta arrumar:</b> {problems.slice(0, 3).join(' · ')}{problems.length > 3 ? ` (+${problems.length - 3})` : ''}
              </div>
            )}
          </div>

          <aside className="hidden w-[340px] shrink-0 overflow-y-auto rounded-xl border border-steel-200 dark:border-steel-700 bg-white dark:bg-steel-900 md:block">
            {panel === 'test' ? (
              <TestChat flow={flow} keywords={bot?.keywords ?? []} shopName={currentWorkshop?.business_name ?? 'oficina'} onPath={markTest} sectors={sectors} />
            ) : selected ? (
              <Inspector key={selected.id} node={selected} sectors={sectors} varsHint={flow.nodes.filter(n => n.data.saveAs).map(n => n.data.saveAs!)}
                onPatch={p => patchNode(selected.id, p)} onPrune={v => pruneEdges(selected.id, v)} onRemove={() => removeBlock(selected.id)} />
            ) : bot ? (
              <BotSettings bot={bot} kw={kw} setKw={setKw} settings={settings}
                onBot={b => { setBot(b); touch(); }} onSettings={s => { setSettings(s); touch(); }} />
            ) : <p className="p-4 text-sm text-steel-500">Carregando…</p>}
          </aside>
        </div>
      </div>
    </WorkshopLayout>
  );
}

/* ── Painel: configurações do bot ──────────────────────────────────────────── */

function BotSettings({ bot, kw, setKw, settings, onBot, onSettings }: {
  bot: AdBot; kw: string; setKw: (v: string) => void; settings: FlowSettings; onBot: (b: AdBot) => void; onSettings: (s: FlowSettings) => void;
}) {
  function addKw() {
    const parts = kw.split(/[,;\n]/).map(s => s.trim()).filter(Boolean);
    if (!parts.length) return;
    onBot({ ...bot, keywords: [...new Set([...bot.keywords, ...parts])].slice(0, 15) });
    setKw('');
  }
  return (
    <div className="space-y-5 p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="font-bold">⚙️ Configurações do bot</p>
          <p className="text-[11px] text-steel-500">Clique num bloco para editar. Arraste da bolinha à direita até outro bloco para ligar.</p>
        </div>
        <AgentSwitch on={bot.enabled} onToggle={() => onBot({ ...bot, enabled: !bot.enabled })} label="Bot ligado" />
      </div>
      <Field label="Palavras-chave do anúncio" hint="Acento, maiúscula e ordem não importam.">
        <div className="flex gap-2">
          <input className="input" value={kw} onChange={e => setKw(e.target.value)} placeholder="Ex.: troca de óleo"
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addKw(); } }} />
          <button type="button" className="btn-secondary" onClick={addKw}>+</button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {bot.keywords.map(k => (
            <button key={k} type="button" className="rounded-full bg-steel-100 dark:bg-steel-700/60 px-2.5 py-1 text-xs font-mono"
              onClick={() => onBot({ ...bot, keywords: bot.keywords.filter(x => x !== k) })}>{k} ✕</button>
          ))}
        </div>
      </Field>
      <Field label="Válido até (opcional)">
        <input type="date" className="input" value={bot.valid_until ?? ''} onChange={e => onBot({ ...bot, valid_until: e.target.value || null })} />
      </Field>
      <Field label="Quando o cliente não toca num botão" hint="Repete a pergunta com este aviso.">
        <textarea className="input min-h-[60px]" value={settings.invalidMessage} onChange={e => onSettings({ ...settings, invalidMessage: e.target.value })} />
      </Field>
      <Field label="Tentativas antes de passar para a equipe">
        <select className="input" value={settings.maxInvalid} onChange={e => onSettings({ ...settings, maxInvalid: Number(e.target.value) })}>
          {[1, 2, 3].map(n => <option key={n} value={n}>{n}</option>)}
        </select>
      </Field>
      <Field label="Mensagem ao desistir das opções" hint="Quando o cliente não escolhe, a equipe assume.">
        <textarea className="input min-h-[60px]" value={settings.handoffMessage} onChange={e => onSettings({ ...settings, handoffMessage: e.target.value })} />
      </Field>
      <p className="rounded-lg bg-steel-50 dark:bg-steel-800/50 px-3 py-2 text-[11px] text-steel-500">
        O bot não entra se alguém da equipe falou com o cliente nas últimas 12 h, e sai se a equipe responder no meio. Com a loja fechada, o último aviso vira a mensagem de ausência.
      </p>
    </div>
  );
}

/* ── Painel: bloco selecionado ─────────────────────────────────────────────── */

function Inspector({ node, sectors, varsHint, onPatch, onPrune, onRemove }: {
  node: BNode; sectors: Sector[]; varsHint: string[];
  onPatch: (p: Partial<FlowNode['data']>) => void; onPrune: (valid: (h: string) => boolean) => void; onRemove: () => void;
}) {
  const { kind, d } = node.data;
  const k = KIND[kind];
  const vars = ['{nome}', '{oficina}', ...varsHint.filter(v => v !== varName(d.title || '')).map(v => `{${v}}`)];

  if (kind === 'start') {
    return <div className="p-4 text-sm text-steel-600"><p className="font-bold mb-1">▶ Início</p>O bot começa quando chega uma mensagem com a palavra-chave. Ligue a saída “Começar” ao primeiro bloco. As palavras-chave ficam nas configurações do bot (clique fora dos blocos).</div>;
  }

  const setOption = (i: number, v: string) => {
    const opts = [...(d.options ?? ['', '', ''])];
    while (opts.length < 3) opts.push('');
    opts[i] = v;
    onPatch({ options: opts });
    if (!v.trim()) onPrune(h => h !== `opt-${i}`);
  };
  const rules = d.rules ?? [];

  return (
    <div className="space-y-4 p-4">
      <div className="flex items-center justify-between">
        <p className="font-bold">{k.icon} {k.label}</p>
        <button type="button" className="btn-ghost text-xs text-red-600" onClick={onRemove}>Apagar bloco</button>
      </div>
      <Field label="Nome do bloco" hint={kind === 'buttons' || kind === 'question' ? `A resposta aparece no resumo para a equipe e pode ser usada como {${varName(d.title || kind)}}.` : undefined}>
        <input className="input" maxLength={40} value={d.title ?? ''} onChange={e => onPatch({ title: e.target.value })} />
      </Field>

      <Field label={kind === 'transfer' ? 'Mensagem antes de passar (opcional)' : 'Mensagem'}>
        <textarea className="input min-h-[110px]" value={d.text ?? ''} onChange={e => onPatch({ text: e.target.value })} />
        <div className="flex flex-wrap gap-1">
          {vars.map(v => (
            <button key={v} type="button" className="rounded bg-steel-100 dark:bg-steel-700/60 px-1.5 py-0.5 text-[11px] font-mono"
              onClick={() => onPatch({ text: `${d.text ?? ''}${v}` })}>{v}</button>
          ))}
        </div>
      </Field>

      {kind === 'buttons' && (
        <Field label="Botões (até 3, sem emoji, até 20 letras)" hint="Se o celular do cliente não mostrar botões, vai com 1, 2, 3.">
          {[0, 1, 2].map(i => (
            <input key={i} className="input" maxLength={20} placeholder={`Botão ${i + 1}${i === 2 ? ' (opcional)' : ''}`}
              value={d.options?.[i] ?? ''} onChange={e => setOption(i, e.target.value)} />
          ))}
        </Field>
      )}

      {kind === 'question' && (
        <Field label="Caminhos pela resposta (opcional)" hint="Sem caminho: qualquer resposta segue pela mesma seta. Com caminhos: “se contém…” vai por outra seta.">
          {rules.map((r, i) => (
            <div key={r.id} className="flex gap-2">
              <input className="input" placeholder="Palavras, separadas por vírgula" value={r.words}
                onChange={e => onPatch({ rules: rules.map((x, j) => (j === i ? { ...x, words: e.target.value } : x)) })} />
              <button type="button" className="btn-ghost text-red-600" onClick={() => { onPatch({ rules: rules.filter((_, j) => j !== i) }); onPrune(h => h !== `rule-${r.id}`); }}>✕</button>
            </div>
          ))}
          {rules.length < 4 && (
            <button type="button" className="btn-secondary text-xs" onClick={() => {
              const nr: FlowRule = { id: uid(), words: '' };
              onPatch({ rules: [...rules, nr] });
              if (!rules.length) onPrune(h => h !== 'next');
            }}>+ Caminho “se contém…”</button>
          )}
        </Field>
      )}

      {kind === 'transfer' && (
        <Field label="Setor que recebe">
          <select className="input" value={d.sectorId ?? ''} onChange={e => onPatch({ sectorId: e.target.value || null })}>
            <option value="">Setor atual / padrão</option>
            {sectors.map(s => <option key={s.id} value={s.id}>{s.icon} {s.name}</option>)}
          </select>
        </Field>
      )}
    </div>
  );
}

/* ── Painel: 🧪 Testar ─────────────────────────────────────────────────────── */

type Msg = { from: 'bot' | 'client' | 'system'; text: string; buttons?: string[] };

function TestChat({ flow, keywords, shopName, onPath, sectors }: {
  flow: Flow; keywords: string[]; shopName: string; onPath: (path: string[], current: string | null) => void; sectors: Sector[];
}) {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [state, setState] = useState<FlowState | null>(null);
  const [done, setDone] = useState(false);
  const [input, setInput] = useState('');
  const [path, setPath] = useState<string[]>([]);
  const endRef = useRef<HTMLDivElement>(null);

  // Começa vazio, como no WhatsApp: o bot só entra quando a 1ª mensagem tem a palavra-chave
  const restart = useCallback(() => {
    setMsgs([]); setState(null); setDone(false); setPath([]); setInput('');
    onPath([], null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function begin(text: string) {
    const hit = keywords.find(k => keywordMatches(k, text));
    if (!hit) {
      setMsgs(m => [...m, { from: 'client', text }, {
        from: 'system',
        text: keywords.length
          ? `Sem a palavra-chave (${keywords.join(', ')}): o bot não entra e a conversa segue o atendimento normal. Tente de novo.`
          : 'Este bot ainda não tem palavra-chave — cadastre em Configurações do bot.',
      }]);
      setInput('');
      return;
    }
    const step = startFlow(flow, { nome: 'Carlos', oficina: shopName });
    const out: Msg[] = [{ from: 'client', text }, { from: 'system', text: `📣 Palavra-chave “${hit}” reconhecida — o bot entrou` }, ...step.sends.map(s => ({ from: 'bot' as const, text: s.text, buttons: s.buttons }))];
    if (step.status === 'handoff') out.push(endNote(step.state.vars, step.sectorId, step.reason));
    setMsgs(m => [...m, ...out]); setState(step.state); setDone(step.status === 'handoff'); setPath(step.path); setInput('');
    onPath(step.path, step.status === 'waiting' ? step.state.nodeId : null);
  }

  // Recomeça quando abre o teste; mudanças no desenho só valem no próximo "Recomeçar"
  useEffect(() => { restart(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [msgs]);

  function endNote(vars: Record<string, string>, sectorId: string | null | undefined, reason?: string): Msg {
    const sum = flowSummary(flow, vars);
    const sec = sectors.find(s => s.id === sectorId);
    const why = reason === 'no_path' ? '⚠️ Esta saída não está ligada a nenhum bloco — ' : reason === 'invalid' ? 'Não escolheu uma opção — ' : '';
    return { from: 'system', text: `${why}✅ Conversa entregue para a equipe${sec ? ` (${sec.icon} ${sec.name})` : ''}${sum ? `\n📝 ${sum}` : ''}` };
  }

  function send(text: string) {
    if (done || !text.trim()) return;
    if (!state) { begin(text.trim()); return; }
    const step = answerFlow(flow, state, text);
    const next: Msg[] = [{ from: 'client', text }, ...step.sends.map(s => ({ from: 'bot' as const, text: s.text, buttons: s.buttons }))];
    if (step.status === 'handoff') next.push(endNote(step.state.vars, step.sectorId, step.reason));
    const newPath = [...path, ...step.path];
    setMsgs(m => [...m, ...next]); setState(step.state); setDone(step.status === 'handoff'); setPath(newPath); setInput('');
    onPath(newPath, step.status === 'waiting' ? step.state.nodeId : null);
  }

  const last = [...msgs].reverse().find(m => m.from === 'bot');
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-steel-100 dark:border-steel-700 px-4 py-3">
        <div>
          <p className="font-bold">🧪 Testar o bot</p>
          <p className="text-[11px] text-steel-500">Digite a mensagem do anúncio. Simulação: nada sai pelo WhatsApp.</p>
        </div>
        <button type="button" className="btn-secondary text-xs" onClick={restart}>↺ Recomeçar</button>
      </div>
      <div className="flex-1 space-y-2 overflow-y-auto bg-[#efeae2] dark:bg-steel-800 p-3">
        {msgs.length === 0 && (
          <p className="mx-auto max-w-[95%] rounded-lg bg-white/80 px-3 py-2 text-center text-[12px] text-steel-600">
            Você é o cliente que clicou no anúncio. Mande a mensagem pronta — precisa ter {keywords.length ? <b>{keywords.join(' / ')}</b> : 'a palavra-chave'}.
          </p>
        )}
        {msgs.map((m, i) => m.from === 'system' ? (
          <p key={i} className="mx-auto max-w-[95%] whitespace-pre-wrap rounded-lg bg-emerald-50 px-3 py-2 text-center text-[12px] text-emerald-800">{m.text}</p>
        ) : (
          <div key={i} className={`flex ${m.from === 'bot' ? 'justify-start' : 'justify-end'}`}>
            <div className={`max-w-[88%] whitespace-pre-wrap break-words rounded-lg px-2.5 py-1.5 text-[13px] text-steel-900 shadow-sm ${m.from === 'bot' ? 'bg-white' : 'bg-[#d9fdd3]'}`}>
              {m.text}
              {m.buttons && (
                <div className="mt-2 space-y-1">
                  {m.buttons.map(b => (
                    <button key={b} type="button" disabled={done || m !== last} onClick={() => send(b)}
                      className="block w-full rounded-md border border-steel-200 bg-white py-1.5 text-center text-xs font-semibold text-sky-700 disabled:opacity-50">{b}</button>
                  ))}
                </div>
              )}
            </div>
          </div>
        ))}
        <div ref={endRef} />
      </div>
      <form className="flex gap-2 border-t border-steel-100 dark:border-steel-700 p-3" onSubmit={e => { e.preventDefault(); send(input); }}>
        <input className="input" disabled={done} value={input} onChange={e => setInput(e.target.value)} placeholder={done ? 'Fim do bot — clique em Recomeçar' : state ? 'Responda como o cliente…' : 'Ex.: Quero agendar meu check-up'} />
        <button type="submit" className="btn-primary" disabled={done || !input.trim()}>➤</button>
      </form>
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <p className="text-sm font-semibold text-steel-800 dark:text-steel-100">{label}</p>
      {hint && <p className="text-[11px] text-steel-500 -mt-1">{hint}</p>}
      {children}
    </div>
  );
}
