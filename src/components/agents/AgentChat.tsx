import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from '@/components/ui/Toast';
import { supabase } from '@/lib/supabase';
import AgentMemory from '@/components/agents/AgentMemory';
import MicButton from '@/components/agents/MicButton';
import AgentHeader from '@/components/agents/AgentHeader';
import { canSpeak, speak, stopSpeaking, unlockAudio, useSpeaking } from '@/lib/speak';
import { AGENT_TEMPLATES, TOOL_CATALOG, type Agent, type AgentDraft, type AgentMessage, type AgentQuestion, type AgentTemplate, type AgentVersion } from '@/lib/agents';

const COLS = 'id, workshop_id, template, name, system_prompt, tools, enabled, questions_seeded, draft, version';

/** Compara configurações ignorando a ordem das consultas */
const norm = (d: AgentDraft) => JSON.stringify({ n: d.name.trim(), p: d.system_prompt.trim(), t: [...d.tools].sort() });
/** Negrito (**texto**), títulos (### ) e listas (- / 1.) das respostas da IA, sem HTML cru */
function inline(t: string) {
  return t.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith('**') && part.endsWith('**') && part.length > 4 ? <strong key={i}>{part.slice(2, -2)}</strong> : part);
}
/** Linha de tabela markdown: "| a | b |" → ['a', 'b'] */
const cells = (l: string) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
const isSep = (l: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l);

function Table({ rows }: { rows: string[] }) {
  const body = rows.filter((r) => !isSep(r)).map(cells);
  const [head, ...rest] = body;
  const num = (c: string) => /^[-+]?\s*(R\$\s*)?[-+]?[\d.,]+\s*%?$/.test(c.replace(/\*\*/g, ''));
  return (
    <div className="my-1 -mx-1 overflow-x-auto rounded-xl ring-1 ring-steel-200">
      <table className="w-full text-[13px] border-collapse">
        <thead className="bg-steel-50">
          <tr>{head.map((c, k) => <th key={k} className="px-3 py-2 text-left font-semibold text-steel-700 whitespace-nowrap border-b border-steel-200">{inline(c)}</th>)}</tr>
        </thead>
        <tbody>
          {rest.map((r, ri) => (
            <tr key={ri} className="odd:bg-white even:bg-steel-50/50">
              {r.map((c, k) => <td key={k} className={`px-3 py-1.5 border-b border-steel-100 whitespace-nowrap ${num(c) ? 'text-right tabular-nums' : ''}`}>{inline(c)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RichText({ text }: { text: string }) {
  // Agrupa as linhas seguidas que começam com "|" numa tabela de verdade
  const blocks: (string | string[])[] = [];
  for (const raw of text.split('\n')) {
    const isRow = raw.trim().startsWith('|') && raw.trim().length > 1;
    const last = blocks[blocks.length - 1];
    if (isRow && Array.isArray(last)) last.push(raw);
    else blocks.push(isRow ? [raw] : raw);
  }
  return (
    <div className="space-y-1.5 whitespace-normal break-words">
      {blocks.map((b, i) => {
        if (Array.isArray(b)) return b.length >= 2 ? <Table key={i} rows={b} /> : <p key={i}>{inline(b[0])}</p>;
        const line = b.trimEnd();
        if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) return <hr key={i} className="border-steel-200 my-2" />;
        if (!line.trim()) return <div key={i} className="h-1" />;
        const h = line.match(/^#{1,4}\s+(.*)$/);
        if (h) return <div key={i} className="font-semibold text-steel-900 pt-1">{inline(h[1])}</div>;
        const li = line.match(/^\s*(?:[-•*]|(\d+)[.)])\s+(.*)$/);
        if (li) return (
          <div key={i} className="flex gap-2 pl-1">
            <span className="shrink-0 text-steel-400 tabular-nums">{li[1] ? `${li[1]}.` : '•'}</span>
            <span className="min-w-0">{inline(li[2])}</span>
          </div>
        );
        return <p key={i}>{inline(line)}</p>;
      })}
    </div>
  );
}

type Conv = { id: string; title: string; updated_at: string };
type CfgTab = 'instrucoes' | 'acesso' | 'atalhos' | 'memoria' | 'versoes';

const fmtDate = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

/** Chat de um agente interno (Sócio: só consulta · Orçamentista: abre OS e lança itens). Um card por tipo. */
export default function AgentChat({ workshopId, template }: { workshopId: string | null; template: AgentTemplate }) {
  const wid = workshopId;
  /** Agente da plataforma (admin): não pertence a nenhuma oficina */
  const platform = template === 'admin_cadastros';
  const tpl = AGENT_TEMPLATES[template];
  const toolCatalog = TOOL_CATALOG[template];
  /** Ex.: "só conversa, não mexe em nada no sistema" → "Só conversa, não mexe em nada no sistema" */
  const sectionTag = (() => { const t = tpl.section.split(' · ')[1]?.trim(); return t ? t.charAt(0).toUpperCase() + t.slice(1) : undefined; })();

  const [agent, setAgent] = useState<Agent | null>(null);
  const [loading, setLoading] = useState(true);
  const [messages, setMessages] = useState<AgentMessage[]>([]);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [showConfig, setShowConfig] = useState(false);
  /** Conteúdo do editor: começa no rascunho salvo (ou na versão publicada, se não houver rascunho) */
  const [draft, setDraft] = useState<AgentDraft>({ name: '', system_prompt: '', tools: [] });
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [note, setNote] = useState('');
  /** Aba aberta no painel de configuração */
  const [cfgTab, setCfgTab] = useState<CfgTab>('instrucoes');
  /** Conversas separadas por assunto (0231); convId null = conversa nova, ainda sem mensagem */
  const [convs, setConvs] = useState<Conv[]>([]);
  const [convId, setConvId] = useState<string | null>(null);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [showConvs, setShowConvs] = useState(false);
  /** Respostas lidas em voz alta assim que chegam (preferência do aparelho) */
  const [autoVoice, setAutoVoice] = useState(() => { try { return localStorage.getItem('agentes:voz') === '1'; } catch { return false; } });
  const speakingId = useSpeaking();
  function toggleAutoVoice() {
    const next = !autoVoice;
    setAutoVoice(next);
    try { localStorage.setItem('agentes:voz', next ? '1' : '0'); } catch { /* sem storage */ }
    if (!next) stopSpeaking();
  }
  useEffect(() => () => stopSpeaking(), []);
  const [versions, setVersions] = useState<AgentVersion[]>([]);
  /** Conversa real (salva) ou Playground (testa o rascunho, nada é salvo) */
  const [mode, setMode] = useState<'chat' | 'playground'>('chat');
  const [pgMessages, setPgMessages] = useState<AgentMessage[]>([]);
  const [publishedAt, setPublishedAt] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  // Diagnosticador: fotos da tela do scanner / painel (só vão nesta mensagem)
  const [photos, setPhotos] = useState<Photo[]>([]);
  // Campo cresce com o texto (Enter pula linha)
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 192)}px`;
  }, [text]);
  const [questions, setQuestions] = useState<AgentQuestion[]>([]);
  const [showQuestions, setShowQuestions] = useState(false);
  const [adding, setAdding] = useState<string | null>(null);   // categoria em que está digitando
  const [newQ, setNewQ] = useState('');
  const [newCat, setNewCat] = useState('');
  // Consultas novas do template que o agente ainda não tem (o dono libera ou dispensa)
  const [dismissed, setDismissed] = useState<string[]>([]);
  useEffect(() => {
    if (!agent) return;
    try { setDismissed(JSON.parse(localStorage.getItem(`agent-dismissed:${agent.id}`) ?? '[]')); } catch { setDismissed([]); }
  }, [agent?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const newTools = agent ? tpl.tools.filter((k) => !agent.tools.includes(k) && !dismissed.includes(k)) : [];
  const published: AgentDraft | null = agent ? { name: agent.name, system_prompt: agent.system_prompt, tools: agent.tools } : null;
  const baseline = agent?.draft ?? published;
  /** Há edição no editor que ainda não foi salva como rascunho? */
  const dirty = !!baseline && norm(draft) !== norm(baseline);
  /** O editor é diferente da versão publicada? (só então há o que publicar) */
  const differs = !!published && norm(draft) !== norm(published);

  /** Perguntas salvas; na primeira abertura entram as do template (e não voltam se o dono apagar) */
  async function loadQuestions(a: Agent) {
    let { data } = await supabase.from('ai_agent_questions').select('id, category, question, position')
      .eq('agent_id', a.id).order('position').order('created_at');
    if (!a.questions_seeded) {
      const rows = Object.entries(tpl.questions).flatMap(([category, qs]) => qs.map((question, i) => ({
        agent_id: a.id, workshop_id: a.workshop_id, category, question, position: i,
      })));
      if (!data?.length) await supabase.from('ai_agent_questions').insert(rows);
      await supabase.from('ai_agents').update({ questions_seeded: true }).eq('id', a.id);
      setAgent((cur) => (cur ? { ...cur, questions_seeded: true } : cur));
      ({ data } = await supabase.from('ai_agent_questions').select('id, category, question, position')
        .eq('agent_id', a.id).order('position').order('created_at'));
    }
    setQuestions((data ?? []) as AgentQuestion[]);
  }

  async function addQuestion(category: string) {
    const q = newQ.trim(); const c = category.trim();
    if (!agent || !q || !c) return toast.error('Escreva a pergunta e a categoria');
    const pos = questions.filter((x) => x.category === c).length;
    const { data, error } = await supabase.from('ai_agent_questions')
      .insert({ agent_id: agent.id, workshop_id: agent.workshop_id, category: c, question: q, position: pos })
      .select('id, category, question, position').single();
    if (error) return toast.error(error.message);
    setQuestions((l) => [...l, data as AgentQuestion]);
    setNewQ(''); setNewCat(''); setAdding(null);
  }

  /** Coloca a pergunta no campo para o dono ajustar antes de enviar */
  function pickQuestion(question: string) {
    setText(question);
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(question.length, question.length);
    });
  }

  async function removeQuestion(id: string) {
    const { error } = await supabase.from('ai_agent_questions').delete().eq('id', id);
    if (error) return toast.error(error.message);
    setQuestions((l) => l.filter((x) => x.id !== id));
  }

  const load = useCallback(async () => {
    if (!wid && !platform) return;
    setLoading(true);
    const base = supabase.from('ai_agents').select(COLS).eq('template', template);
    const { data } = await (platform ? base.is('workshop_id', null) : base.eq('workshop_id', wid!)).maybeSingle();
    const a = data as Agent | null;
    setAgent(a);
    if (a) {
      setDraft(a.draft ?? { name: a.name, system_prompt: a.system_prompt, tools: a.tools });
      loadPublishedAt(a.id, a.version);
      const { data: cs } = await supabase.from('ai_agent_conversations').select('id, title, updated_at')
        .eq('agent_id', a.id).order('updated_at', { ascending: false }).limit(100);
      const list = (cs ?? []) as Conv[];
      setConvs(list);
      // Abre a conversa mais recente; sem nenhuma, começa uma nova
      if (list[0]) { setConvId(list[0].id); await loadMessages(list[0].id); } else { setConvId(null); setMessages([]); }
      await loadQuestions(a);
    }
    setLoading(false);
  }, [wid, platform]);
  useEffect(() => { load(); }, [load]);
  // Rola só a área das mensagens (a página fica parada)
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [messages, pgMessages, sending, convId, mode]);

  async function loadMessages(id: string) {
    setLoadingMsgs(true);
    const { data: msgs } = await supabase.from('ai_agent_messages').select('id, role, content, created_at')
      .eq('conversation_id', id).order('created_at', { ascending: false }).limit(200);
    setMessages(((msgs ?? []) as AgentMessage[]).reverse());
    setLoadingMsgs(false);
  }

  function openConversation(id: string) {
    stopSpeaking();
    setShowConvs(false);
    setMode('chat');
    if (id === convId) return;
    setConvId(id);
    loadMessages(id);
  }

  /** Conversa nova: tela limpa; ela só é criada quando a primeira mensagem for enviada */
  function newConversation() {
    stopSpeaking();
    setShowConvs(false);
    setMode('chat');
    setConvId(null);
    setMessages([]);
    setPhotos([]);
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  async function deleteConversation(id: string) {
    const c = convs.find((x) => x.id === id);
    if (!window.confirm(`Apagar a conversa "${c?.title ?? ''}"? Não dá para desfazer.`)) return;
    const { error } = await supabase.from('ai_agent_conversations').delete().eq('id', id);
    if (error) return toast.error(error.message);
    const rest = convs.filter((x) => x.id !== id);
    setConvs(rest);
    if (id === convId) {
      if (rest[0]) { setConvId(rest[0].id); loadMessages(rest[0].id); } else { setConvId(null); setMessages([]); }
    }
  }

  function openConfig(tab: CfgTab) {
    setCfgTab(tab);
    setShowConfig(true);
    if (tab === 'versoes') loadVersions();
  }

  async function copyText(t: string) {
    try { await navigator.clipboard.writeText(t); toast.success('Copiado ✓'); } catch { toast.error('Não consegui copiar'); }
  }

  async function createAgent() {
    if (!wid && !platform) return;
    const { data, error } = await supabase.from('ai_agents')
      .insert({ workshop_id: platform ? null : wid, template, name: tpl.name, system_prompt: tpl.prompt, tools: tpl.tools })
      .select(COLS).single();
    if (error) return toast.error(error.message);
    setAgent(data as Agent);
    setDraft({ name: tpl.name, system_prompt: tpl.prompt, tools: tpl.tools });
    await loadQuestions(data as Agent);
  }

  /** Grava o editor como rascunho (sem mexer no que está publicado). Igual ao publicado → sem rascunho. */
  async function saveDraft(silent = false): Promise<boolean> {
    if (!agent || !published) return false;
    const clean: AgentDraft = { name: draft.name.trim(), system_prompt: draft.system_prompt.trim(), tools: draft.tools };
    if (!clean.name || !clean.system_prompt) { toast.error('Nome e instruções são obrigatórios'); return false; }
    const same = norm(clean) === norm(published);
    const value = same ? null : clean;
    if (norm(clean) === norm(baseline!)) return true;   // nada mudou desde o último salvamento
    setSaving(true);
    const { error } = await supabase.from('ai_agents').update({ draft: value }).eq('id', agent.id);
    setSaving(false);
    if (error) { toast.error(error.message); return false; }
    setAgent((a) => (a ? { ...a, draft: value } : a));
    setDraft(clean);
    if (!silent) toast.success(same ? 'Igual à versão publicada, sem rascunho' : 'Rascunho salvo ✓ (o agente continua usando a versão publicada)');
    return true;
  }

  /** Publica: o rascunho vira a versão ativa do agente e entra no histórico */
  async function publish() {
    if (!agent || !differs) return toast.error('Não há alterações para publicar');
    setPublishing(true);
    if (!(await saveDraft(true))) { setPublishing(false); return; }
    const { data, error } = await supabase.rpc('ai_agent_publish', { p_agent: agent.id, p_note: note.trim() || null });
    if (error) { setPublishing(false); return toast.error(error.message); }
    const { data: fresh } = await supabase.from('ai_agents').select(COLS).eq('id', agent.id).single();
    setPublishing(false);
    if (fresh) { setAgent(fresh as Agent); setDraft({ name: fresh.name, system_prompt: fresh.system_prompt, tools: fresh.tools }); }
    setNote('');
    toast.success(`Versão ${data} publicada ✓`);
    if (cfgTab === 'versoes') loadVersions();
    loadPublishedAt(agent.id, Number(data));
  }

  /** Joga fora as edições e volta ao que está publicado */
  async function discardDraft() {
    if (!agent || !published) return;
    if ((dirty || agent.draft) && !window.confirm('Descartar as alterações não publicadas?')) return;
    if (agent.draft) {
      const { error } = await supabase.from('ai_agents').update({ draft: null }).eq('id', agent.id);
      if (error) return toast.error(error.message);
      setAgent({ ...agent, draft: null });
    }
    setDraft(published);
  }

  async function loadPublishedAt(agentId: string, version: number) {
    const { data } = await supabase.from('ai_agent_versions').select('created_at').eq('agent_id', agentId).eq('version', version).maybeSingle();
    setPublishedAt((data as { created_at: string } | null)?.created_at ?? null);
  }


  async function loadVersions() {
    if (!agent) return;
    const { data } = await supabase.from('ai_agent_versions')
      .select('id, version, name, system_prompt, tools, note, created_at').eq('agent_id', agent.id).order('version', { ascending: false });
    setVersions((data ?? []) as AgentVersion[]);
  }


  /** Traz uma versão antiga para o editor; vira rascunho quando salvar e só vale depois de publicar */
  function restoreVersion(v: AgentVersion) {
    setDraft({ name: v.name, system_prompt: v.system_prompt, tools: v.tools });
    toast.success(`Versão ${v.version} carregada no editor. Revise e publique para valer.`);
  }

  async function acceptNewTools() {
    if (!agent) return;
    const tools = [...agent.tools, ...newTools];
    const nextDraft = agent.draft ? { ...agent.draft, tools: [...new Set([...agent.draft.tools, ...newTools])] } : null;
    const { error } = await supabase.from('ai_agents').update({ tools, ...(nextDraft ? { draft: nextDraft } : {}) }).eq('id', agent.id);
    if (error) return toast.error(error.message);
    setAgent({ ...agent, tools, draft: nextDraft });
    setDraft((d) => ({ ...d, tools: [...new Set([...d.tools, ...newTools])] }));
    toast.success('Liberado ✓');
  }

  function dismissNewTools() {
    if (!agent) return;
    const next = [...dismissed, ...newTools];
    setDismissed(next);
    try { localStorage.setItem(`agent-dismissed:${agent.id}`, JSON.stringify(next)); } catch { /* ignora */ }
  }

  async function toggleEnabled() {
    if (!agent) return;
    const enabled = !agent.enabled;
    const { error } = await supabase.from('ai_agents').update({ enabled }).eq('id', agent.id);
    if (error) return toast.error(error.message);
    setAgent({ ...agent, enabled });
  }


  async function send(question?: string) {
    const q = (question ?? text).trim();
    const pics = template === 'diagnostico' ? photos : [];
    if (!agent || (!q && !pics.length) || sending) return;
    const pg = mode === 'playground';
    // iPhone só deixa falar se a voz começar no toque: "destrava" agora, a resposta vem depois
    if (autoVoice && canSpeak) { stopSpeaking(); unlockAudio(); }
    // Playground testa o rascunho salvo: grava o que está no editor antes de perguntar
    if (pg && !(await saveDraft(true))) return;
    const setList = pg ? setPgMessages : setMessages;
    const history = pg ? pgMessages.map(({ role, content }) => ({ role, content })) : undefined;
    setText('');
    setSending(true);
    const shownQ = pics.length ? `${q || 'Analise a foto.'}
[📷 ${pics.length} foto(s) enviada(s)]` : q;
    setList((m) => [...m, { id: `tmp-${Date.now()}`, role: 'user', content: shownQ, created_at: new Date().toISOString() }]);
    setPhotos([]);
    const { data, error } = await supabase.functions.invoke('agent-chat', {
      body: { agent_id: agent.id, message: q, ...(pics.length ? { images: pics.map(({ media_type, data }) => ({ media_type, data })) } : {}),
        ...(pg ? { playground: true, history } : { conversation_id: convId }) },
    });
    setSending(false);
    if (error || !data?.ok) {
      // O corpo do erro da edge function vem em error.context (Response)
      let msg = data?.error as string | undefined;
      try { msg ??= (await (error as { context?: Response })?.context?.json())?.error; } catch { /* sem corpo */ }
      setList((m) => m.slice(0, -1));
      setText(q);
      if (pics.length) setPhotos(pics);
      return toast.error(msg ?? 'Não consegui falar com o agente agora');
    }
    const answerId = `a-${Date.now()}`;
    setList((m) => [...m, { id: answerId, role: 'assistant', content: data.answer as string, created_at: new Date().toISOString() }]);
    if (autoVoice) speak(answerId, data.answer as string);
    // Conversa nova ganha id e título; a conversa usada sobe para o topo da lista
    if (!pg && data.conversation_id) {
      const id = data.conversation_id as string;
      const now = new Date().toISOString();
      setConvId(id);
      setConvs((l) => {
        const cur = l.find((c) => c.id === id);
        return [{ id, title: (data.conversation_title as string) ?? cur?.title ?? 'Nova conversa', updated_at: now }, ...l.filter((c) => c.id !== id)];
      });
    }
  }

  const configTabs: [CfgTab, string][] = [
    ['instrucoes', 'Instruções'], ['acesso', tpl.toolsWord.charAt(0).toUpperCase() + tpl.toolsWord.slice(1)],
    ['atalhos', 'Perguntas prontas'], ['memoria', 'Memória'], ['versoes', 'Versões'],
  ];
  const shown = mode === 'playground' ? pgMessages : messages;
  const currentConv = convs.find((c) => c.id === convId) ?? null;
  const categories = [...new Set(questions.map((q) => q.category))];

  // Conversa: mensagens agrupadas por dia ("Hoje", "Ontem", "12/11")
  const dayLabel = (iso: string) => {
    const d = new Date(iso); const today = new Date();
    const y = new Date(); y.setDate(today.getDate() - 1);
    if (d.toDateString() === today.toDateString()) return 'Hoje';
    if (d.toDateString() === y.toDateString()) return 'Ontem';
    return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: d.getFullYear() === today.getFullYear() ? undefined : '2-digit' });
  };
  const timeOf = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

  const convList = (
    <div className="flex flex-col h-full min-h-0">
      <div className="p-3 border-b border-steel-100">
        <button type="button" onClick={newConversation} disabled={mode === 'playground'}
          className="w-full min-h-[44px] rounded-xl bg-steel-900 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 hover:bg-steel-800 transition disabled:opacity-40">
          <span aria-hidden className="text-base leading-none">＋</span> Nova conversa
        </button>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-0.5">
        {convs.length === 0 && <p className="text-xs text-steel-400 px-2 py-3">As conversas aparecem aqui.</p>}
        {convs.map((c) => {
          const on = c.id === convId && mode === 'chat';
          return (
            <div key={c.id} className={`group flex items-center rounded-lg transition ${on ? 'bg-brand-50 ring-1 ring-brand-200' : 'hover:bg-steel-50'}`}>
              <button type="button" onClick={() => openConversation(c.id)} className="flex-1 min-w-0 text-left px-2.5 py-2 min-h-[44px]">
                <span className={`block text-sm truncate ${on ? 'font-semibold text-steel-900' : 'text-steel-700'}`}>{c.title}</span>
                <span className="block text-[11px] text-steel-400">{dayLabel(c.updated_at)}{dayLabel(c.updated_at) === 'Hoje' ? ` · ${timeOf(c.updated_at)}` : ''}</span>
              </button>
              <button type="button" onClick={() => deleteConversation(c.id)} aria-label={`Apagar a conversa ${c.title}`} title="Apagar conversa"
                className="h-9 w-9 mr-1 shrink-0 grid place-items-center rounded-lg text-steel-400 hover:text-alert-600 hover:bg-white sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 transition">
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" /></svg>
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );

  return (
    <div className="space-y-4">
        {loading ? (
          <div className="rounded-2xl bg-white ring-1 ring-steel-200 p-6 text-sm text-steel-500">Carregando…</div>
        ) : !agent ? (
          <div className="rounded-2xl bg-white ring-1 ring-steel-200 shadow-sm p-5 flex items-start gap-3">
            <div className="h-12 w-12 rounded-2xl bg-gradient-to-br from-steel-700 to-steel-900 grid place-items-center text-2xl shrink-0" aria-hidden>{tpl.icon}</div>
            <div className="flex-1 min-w-0">
              <h3 className="font-semibold text-base text-steel-900">{tpl.name}</h3>
              <p className="text-sm text-steel-500 mt-1 leading-snug">{tpl.desc}</p>
              {sectionTag && <span className="inline-block mt-2 rounded-md bg-steel-100 px-1.5 py-0.5 text-[11px] font-semibold text-steel-600">{sectionTag}</span>}
              <button className="btn-primary mt-3 w-full sm:w-auto min-h-[44px]" onClick={createAgent}>Ativar {tpl.name}</button>
            </div>
          </div>
        ) : (
          <>
            <AgentHeader icon={tpl.icon} name={agent.name} desc={tpl.desc} tag={sectionTag}
              badge={(agent.draft || dirty) ? <span className="text-[11px] rounded-full bg-amber-100 text-amber-800 px-2 py-0.5 font-semibold">Alteração não publicada</span> : null}
              meta={<span>v{agent.version}{publishedAt ? ` · publicada em ${fmtDate(publishedAt)}` : ''}</span>}
              enabled={agent.enabled} onToggle={toggleEnabled}
              actions={[{ key: 'config', icon: '⚙️', label: 'Configurar agente', onClick: () => openConfig('instrucoes'), active: showConfig }]} />

            {newTools.length > 0 && (
              <div className="rounded-2xl ring-1 ring-brand-200 bg-brand-50 p-4 flex flex-wrap items-center gap-3">
                <div className="flex-1 min-w-[220px] text-sm">
                  <div className="font-semibold text-steel-900">✨ Novas {tpl.toolsWord} disponíveis para o {agent.name}</div>
                  <div className="text-steel-600 mt-0.5">{newTools.map((k) => toolCatalog[k]?.label ?? k).join(', ')}</div>
                </div>
                <button className="btn-ghost text-sm" onClick={dismissNewTools}>Agora não</button>
                <button className="btn-primary text-sm" onClick={acceptNewTools}>Liberar</button>
              </div>
            )}

            {/* Conversa: lista de conversas (computador) + a conversa aberta */}
            <div className="rounded-2xl bg-white ring-1 ring-steel-200 shadow-sm overflow-hidden lg:grid lg:grid-cols-[230px_minmax(0,1fr)] h-[calc(100dvh-220px)] min-h-[520px]">
              <aside className="hidden lg:flex flex-col border-r border-steel-100 bg-steel-50/50 min-h-0">{convList}</aside>

              <div className="flex flex-col min-h-0 h-full">
                {/* Barra da conversa: título + nova conversa sempre à mão (não precisa rolar) */}
                <div className="flex items-center gap-2 px-3 sm:px-4 py-2.5 border-b border-steel-100 bg-white">
                  <button type="button" onClick={() => setShowConvs(true)} aria-label="Ver conversas"
                    className="lg:hidden h-10 w-10 shrink-0 grid place-items-center rounded-lg ring-1 ring-steel-200 text-steel-600">
                    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden><path d="M4 6h16M4 12h16M4 18h10" /></svg>
                  </button>
                  <div className="flex-1 min-w-0">
                    {mode === 'playground' ? (
                      <div className="flex items-center gap-2">
                        <span className="rounded-md bg-amber-100 text-amber-800 px-1.5 py-0.5 text-[11px] font-bold">TESTE</span>
                        <span className="text-sm font-semibold text-steel-900 truncate">Testando {agent.draft || dirty ? 'o rascunho' : 'a versão publicada'}</span>
                      </div>
                    ) : (
                      <>
                        <div className="text-sm font-semibold text-steel-900 truncate">{currentConv?.title ?? 'Nova conversa'}</div>
                        <div className="text-[11px] text-steel-400 truncate">
                          {currentConv ? `${shown.length} mensage${shown.length === 1 ? 'm' : 'ns'}` : 'Comece um assunto novo: o agente não mistura com as outras conversas'}
                        </div>
                      </>
                    )}
                  </div>
                  {canSpeak && (
                    <button type="button" onClick={toggleAutoVoice} aria-pressed={autoVoice}
                      title={autoVoice ? 'Respostas em áudio: ligado' : 'Ouvir as respostas automaticamente'}
                      className={`shrink-0 min-h-[40px] rounded-lg px-2.5 text-sm font-semibold inline-flex items-center gap-1.5 ring-1 transition ${autoVoice ? 'ring-brand-300 bg-brand-50 text-brand-700' : 'ring-steel-200 text-steel-500 hover:bg-steel-50'}`}>
                      <span aria-hidden>{autoVoice ? '🔊' : '🔈'}</span><span className="hidden sm:inline">{autoVoice ? 'Áudio ligado' : 'Áudio'}</span>
                    </button>
                  )}
                  {mode === 'playground' ? (
                    <>
                      {shown.length > 0 && <button type="button" onClick={() => setPgMessages([])} className="btn-ghost text-xs !py-2">Limpar</button>}
                      <button type="button" onClick={() => setMode('chat')} className="btn-secondary text-xs !py-2">Sair do teste</button>
                    </>
                  ) : (
                    <button type="button" onClick={newConversation}
                      className="shrink-0 min-h-[40px] rounded-lg px-3 text-sm font-semibold inline-flex items-center gap-1.5 ring-1 ring-steel-200 text-steel-700 hover:bg-steel-50 hover:text-steel-900 transition">
                      <span aria-hidden className="text-base leading-none">＋</span><span className="hidden sm:inline">Nova conversa</span><span className="sm:hidden">Nova</span>
                    </button>
                  )}
                </div>
                {mode === 'playground' && (
                  <div className="bg-amber-50 text-amber-900 text-xs px-4 py-2 border-b border-amber-100">
                    Nada do teste é salvo nem muda o agente publicado.
                  </div>
                )}

                {/* Mensagens */}
                <div ref={scroller} className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-6 py-5 bg-gradient-to-b from-steel-50/60 to-white">
                  {loadingMsgs ? (
                    <div className="h-full grid place-items-center text-sm text-steel-400">Carregando a conversa…</div>
                  ) : shown.length === 0 ? (
                    <div className="h-full grid place-items-center text-center">
                      <div className="max-w-lg w-full">
                        <div className="mx-auto h-14 w-14 rounded-2xl bg-gradient-to-br from-steel-700 to-steel-900 grid place-items-center text-2xl shadow-lg mb-3" aria-hidden>{tpl.icon}</div>
                        <div className="font-semibold text-lg text-steel-900">Como posso ajudar?</div>
                        <p className="text-sm text-steel-500 mt-1">{tpl.emptyHint.replace(/ ?👇/g, '')}</p>
                        {questions.length > 0 && agent.enabled && (
                          <div className="mt-5 grid gap-2 sm:grid-cols-2 text-left">
                            {questions.slice(0, 4).map((q) => (
                              <button key={q.id} type="button" disabled={sending} onClick={() => pickQuestion(q.question)}
                                className="min-h-[52px] rounded-xl bg-white ring-1 ring-steel-200 px-3.5 py-2.5 text-sm text-steel-700 hover:ring-brand-300 hover:text-brand-700 hover:shadow-sm transition">
                                <span className="block text-[10px] font-bold uppercase tracking-wider text-steel-400 mb-0.5">{q.category}</span>
                                <span className="line-clamp-2">{q.question}</span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="max-w-3xl mx-auto space-y-5">
                      {shown.map((m, i) => {
                        const newDay = i === 0 || new Date(shown[i - 1].created_at).toDateString() !== new Date(m.created_at).toDateString();
                        return (
                          <div key={m.id}>
                            {newDay && (
                              <div className="flex items-center gap-3 my-2" aria-hidden>
                                <div className="h-px flex-1 bg-steel-200" />
                                <span className="text-[11px] font-semibold text-steel-400">{dayLabel(m.created_at)}</span>
                                <div className="h-px flex-1 bg-steel-200" />
                              </div>
                            )}
                            {m.role === 'user' ? (
                              <div className="flex flex-col items-end">
                                <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md px-4 py-2.5 text-sm bg-steel-900 text-white shadow-sm">{m.content}</div>
                                <span className="text-[10px] text-steel-400 mt-1 mr-1">{timeOf(m.created_at)}</span>
                              </div>
                            ) : (
                              <div className="flex gap-3">
                                <div className="h-8 w-8 shrink-0 rounded-xl bg-gradient-to-br from-steel-700 to-steel-900 grid place-items-center text-base" aria-hidden>{tpl.icon}</div>
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-2 mb-1">
                                    <span className="text-xs font-semibold text-steel-800">{agent.name}</span>
                                    <span className="text-[10px] text-steel-400">{timeOf(m.created_at)}</span>
                                    <span className="ml-auto flex items-center gap-0.5">
                                      {canSpeak && (
                                        <button type="button" onClick={() => { if (speakingId === m.id) stopSpeaking(); else { unlockAudio(); speak(m.id, m.content); } }}
                                          title={speakingId === m.id ? 'Parar' : 'Ouvir a resposta'}
                                          className={`text-[11px] px-2 py-1 rounded-md inline-flex items-center gap-1 transition ${speakingId === m.id ? 'bg-brand-50 text-brand-700 font-semibold' : 'text-steel-400 hover:text-steel-700'}`}>
                                          {speakingId === m.id ? (
                                            <><span className="flex items-end gap-[2px] h-3" aria-hidden>
                                              <span className="w-[3px] h-1.5 bg-brand-500 rounded-sm animate-pulse" />
                                              <span className="w-[3px] h-3 bg-brand-500 rounded-sm animate-pulse [animation-delay:-0.3s]" />
                                              <span className="w-[3px] h-2 bg-brand-500 rounded-sm animate-pulse [animation-delay:-0.15s]" />
                                            </span>Parar</>
                                          ) : <><span aria-hidden>🔊</span>Ouvir</>}
                                        </button>
                                      )}
                                      <button type="button" onClick={() => copyText(m.content)} title="Copiar resposta"
                                        className="text-[11px] text-steel-400 hover:text-steel-700 px-2 py-1 rounded-md">Copiar</button>
                                    </span>
                                  </div>
                                  <div className="rounded-2xl rounded-tl-md bg-white ring-1 ring-steel-200 px-4 py-3 text-sm text-steel-800 leading-relaxed shadow-sm">
                                    <RichText text={m.content} />
                                  </div>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                      {sending && (
                        <div className="flex gap-3">
                          <div className="h-8 w-8 shrink-0 rounded-xl bg-gradient-to-br from-steel-700 to-steel-900 grid place-items-center text-base" aria-hidden>{tpl.icon}</div>
                          <div className="inline-flex items-center gap-2 rounded-2xl rounded-tl-md bg-white ring-1 ring-steel-200 px-4 py-3 text-sm text-steel-500 shadow-sm">
                            <span className="flex gap-1" aria-hidden>
                              <span className="h-1.5 w-1.5 rounded-full bg-brand-500 animate-bounce [animation-delay:-0.3s]" />
                              <span className="h-1.5 w-1.5 rounded-full bg-brand-500 animate-bounce [animation-delay:-0.15s]" />
                              <span className="h-1.5 w-1.5 rounded-full bg-brand-500 animate-bounce" />
                            </span>
                            {agent.name} {tpl.working}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Fotos do Diagnóstico */}
                {template === 'diagnostico' && photos.length > 0 && (
                  <div className="border-t border-steel-100 px-3 pt-3 flex gap-2 flex-wrap">
                    {photos.map((ph, i) => (
                      <div key={i} className="relative">
                        <img src={ph.preview} alt="" className="h-16 w-16 rounded-lg object-cover border border-steel-200" />
                        <button type="button" aria-label="Tirar foto" onClick={() => setPhotos((xs) => xs.filter((_, j) => j !== i))}
                          className="absolute -top-2 -right-2 h-6 w-6 rounded-full bg-steel-900 text-white text-xs grid place-items-center">✕</button>
                      </div>
                    ))}
                    <span className="self-center text-xs text-steel-500">Escreva o sintoma (opcional) e envie</span>
                  </div>
                )}

                {/* Campo de mensagem */}
                <div className="border-t border-steel-100 p-3 bg-white">
                  <div className="relative max-w-3xl mx-auto">
                    {showQuestions && questions.length > 0 && (
                      <>
                        <div className="fixed inset-0 z-20" onClick={() => setShowQuestions(false)} />
                        <div className="absolute z-30 bottom-full mb-2 left-0 right-0 sm:right-auto sm:w-[440px] max-h-80 overflow-y-auto rounded-2xl bg-white ring-1 ring-steel-200 shadow-xl p-2">
                          <div className="flex items-center justify-between px-2 py-1">
                            <span className="text-[10px] font-bold uppercase tracking-widest text-steel-500">Perguntas salvas</span>
                            <button type="button" className="text-xs text-brand-600 font-semibold" onClick={() => { setShowQuestions(false); openConfig('atalhos'); }}>Editar</button>
                          </div>
                          {categories.map((cat) => (
                            <div key={cat} className="mt-1">
                              <div className="px-2 pt-1 pb-0.5 text-[11px] font-semibold text-steel-400">{cat}</div>
                              {questions.filter((q) => q.category === cat).map((q) => (
                                <button key={q.id} type="button" onClick={() => { pickQuestion(q.question); setShowQuestions(false); }}
                                  className="w-full text-left rounded-lg px-2 py-2 text-sm text-steel-700 hover:bg-steel-50 hover:text-brand-700">{q.question}</button>
                              ))}
                            </div>
                          ))}
                        </div>
                      </>
                    )}
                    <div className="flex items-end gap-1.5 rounded-2xl bg-steel-50 ring-1 ring-steel-200 focus-within:ring-2 focus-within:ring-brand-400 focus-within:bg-white transition p-1.5">
                      {questions.length > 0 && (
                        <button type="button" onClick={() => setShowQuestions((v) => !v)} aria-expanded={showQuestions} title="Perguntas salvas"
                          disabled={!agent.enabled || sending}
                          className={`h-11 w-11 shrink-0 rounded-xl grid place-items-center text-lg transition disabled:opacity-40 ${showQuestions ? 'bg-brand-100' : 'hover:bg-steel-100'}`}>
                          <span aria-hidden>⚡</span>
                        </button>
                      )}
                      {/* Enter pula linha; Ctrl+Enter (ou o botão) envia. Cresce até ~8 linhas e depois rola. */}
                      <textarea ref={inputRef} rows={1} className="flex-1 min-w-0 bg-transparent border-0 outline-none focus:ring-0 px-2 py-2.5 text-sm min-h-[44px] max-h-48 resize-none leading-snug overflow-y-auto"
                        placeholder={agent.enabled ? (mode === 'playground' ? 'Teste o rascunho…' : tpl.placeholder) : 'Agente desligado'}
                        value={text} disabled={!agent.enabled || sending} maxLength={2000}
                        onChange={(e) => setText(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); } }} />
                      <MicButton disabled={!agent.enabled || sending} onText={(t) => { setText((cur) => (cur.trim() ? `${cur.trim()} ${t}` : t)); inputRef.current?.focus(); }} />
                      {template === 'diagnostico' && (
                        <PhotoButton disabled={!agent.enabled || sending || photos.length >= 3}
                          onPhoto={(ph) => setPhotos((xs) => [...xs, ph].slice(0, 3))} />
                      )}
                      <button aria-label="Enviar" title="Enviar (Ctrl+Enter)"
                        className="h-11 w-11 shrink-0 rounded-xl bg-gradient-to-br from-brand-500 to-brand-600 text-white grid place-items-center shadow-sm hover:shadow-md transition disabled:opacity-40 disabled:shadow-none"
                        disabled={!agent.enabled || sending || (!text.trim() && !(template === 'diagnostico' && photos.length))} onClick={() => send()}>
                        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                          <path d="M5 12h14M13 6l6 6-6 6" />
                        </svg>
                      </button>
                    </div>
                    <div className="hidden sm:block text-[10px] text-steel-400 mt-1.5 px-1">Enter pula linha · Ctrl+Enter envia</div>
                  </div>
                </div>
              </div>
            </div>

            {/* Conversas no celular: folha que sobe */}
            {showConvs && (
              <div className="lg:hidden fixed inset-0 z-50 bg-steel-900/50 flex items-end" onClick={() => setShowConvs(false)}>
                <div className="bg-white w-full rounded-t-3xl max-h-[80dvh] flex flex-col pb-[env(safe-area-inset-bottom,0px)]" onClick={(e) => e.stopPropagation()}>
                  <div className="flex items-center justify-between px-4 pt-4 pb-1">
                    <span className="font-semibold text-steel-900">Conversas</span>
                    <button type="button" onClick={() => setShowConvs(false)} className="h-10 w-10 grid place-items-center rounded-lg text-steel-500" aria-label="Fechar">✕</button>
                  </div>
                  <div className="flex-1 min-h-0">{convList}</div>
                </div>
              </div>
            )}

            {/* Configurar: painel lateral com abas */}
            {showConfig && (
              <div className="fixed inset-0 z-50 bg-steel-900/50 flex justify-end" onClick={() => setShowConfig(false)}>
                <div className="bg-white w-full sm:max-w-xl h-full flex flex-col shadow-2xl" onClick={(e) => e.stopPropagation()}>
                  <div className="flex items-start gap-3 px-5 pt-5 pb-3 border-b border-steel-100">
                    <div className="h-10 w-10 rounded-xl bg-gradient-to-br from-steel-700 to-steel-900 grid place-items-center text-xl shrink-0" aria-hidden>{tpl.icon}</div>
                    <div className="flex-1 min-w-0">
                      <div className="font-semibold text-steel-900">Configurar {agent.name}</div>
                      <div className="text-xs text-steel-500">
                        Versão publicada v{agent.version}. Mudanças só valem depois de <strong>Publicar</strong>.
                      </div>
                    </div>
                    <button type="button" onClick={() => setShowConfig(false)} className="h-10 w-10 grid place-items-center rounded-lg text-steel-500 hover:bg-steel-100" aria-label="Fechar">✕</button>
                  </div>
                  <div role="tablist" className="flex gap-1 px-3 border-b border-steel-100 overflow-x-auto">
                    {configTabs.map(([k, label]) => (
                      <button key={k} role="tab" aria-selected={cfgTab === k} onClick={() => { setCfgTab(k); if (k === 'versoes') loadVersions(); }}
                        className={`shrink-0 min-h-[44px] px-3 text-sm font-medium border-b-2 -mb-px transition ${cfgTab === k ? 'border-brand-500 text-brand-700' : 'border-transparent text-steel-500 hover:text-steel-800'}`}>
                        {label}
                      </button>
                    ))}
                  </div>

                  <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
                    {cfgTab === 'instrucoes' && (
                      <>
                        <div>
                          <label className="label">Nome do agente</label>
                          <input className="input" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
                        </div>
                        <div>
                          <div className="flex items-center justify-between">
                            <label className="label">Como ele deve trabalhar</label>
                            <button className="text-xs text-brand-600 font-semibold" onClick={() => setDraft({ ...draft, system_prompt: tpl.prompt })}>Voltar ao original</button>
                          </div>
                          <textarea className="input min-h-[300px] text-sm leading-relaxed" value={draft.system_prompt}
                            onChange={(e) => setDraft({ ...draft, system_prompt: e.target.value })} />
                          <p className="text-[11px] text-steel-400 mt-1">Escreva como se estivesse explicando a um funcionário novo: o que ele faz, o tom e o que não pode fazer.</p>
                        </div>
                      </>
                    )}

                    {cfgTab === 'acesso' && (
                      <>
                        <p className="text-sm text-steel-500">Ligue só o que o agente precisa consultar ou fazer.</p>
                        <div className="space-y-2">
                          {Object.entries(toolCatalog).map(([key, t]) => {
                            const on = draft.tools.includes(key);
                            return (
                              <button key={key} type="button" role="switch" aria-checked={on}
                                onClick={() => setDraft({ ...draft, tools: on ? draft.tools.filter((k) => k !== key) : [...draft.tools, key] })}
                                className={`w-full flex items-center gap-3 text-left rounded-xl p-3 ring-1 transition ${on ? 'ring-brand-200 bg-brand-50/50' : 'ring-steel-200 hover:bg-steel-50'}`}>
                                <span className="flex-1 min-w-0">
                                  <span className="block text-sm font-medium text-steel-900">{t.label}</span>
                                  <span className="block text-xs text-steel-500">{t.desc}</span>
                                </span>
                                <span className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${on ? 'bg-signal-500' : 'bg-steel-300'}`}>
                                  <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-5' : 'translate-x-0.5'}`} />
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </>
                    )}

                    {cfgTab === 'atalhos' && (
                      <>
                        <p className="text-sm text-steel-500">Perguntas prontas que aparecem no ⚡ do campo de mensagem e no início de cada conversa.</p>
                        {categories.map((cat) => (
                          <div key={cat} className="rounded-xl ring-1 ring-steel-200 p-3">
                            <div className="text-xs font-bold uppercase tracking-wider text-steel-500 mb-2">{cat}</div>
                            <div className="space-y-1">
                              {questions.filter((q) => q.category === cat).map((q) => (
                                <div key={q.id} className="flex items-center gap-2 rounded-lg bg-steel-50 px-3 py-2 text-sm">
                                  <span className="flex-1 min-w-0 text-steel-700">{q.question}</span>
                                  <button className="h-8 w-8 grid place-items-center rounded-lg text-steel-400 hover:text-alert-600 hover:bg-white" title="Remover" onClick={() => removeQuestion(q.id)}>✕</button>
                                </div>
                              ))}
                            </div>
                            {adding === cat ? (
                              <div className="flex gap-2 mt-2">
                                <input className="input !py-2 text-sm" autoFocus placeholder="Nova pergunta" value={newQ} maxLength={2000}
                                  onChange={(e) => setNewQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') addQuestion(cat); }} />
                                <button className="btn-primary !py-2 text-xs" onClick={() => addQuestion(cat)}>Salvar</button>
                                <button className="btn-ghost !py-2 text-xs" onClick={() => setAdding(null)}>Cancelar</button>
                              </div>
                            ) : (
                              <button className="mt-2 text-xs font-semibold text-brand-600" onClick={() => { setAdding(cat); setNewQ(''); }}>+ Adicionar pergunta</button>
                            )}
                          </div>
                        ))}
                        <div className="rounded-xl border border-dashed border-steel-300 p-3 space-y-2">
                          <div className="text-xs font-semibold text-steel-600">Novo grupo de perguntas</div>
                          <input className="input !py-2 text-sm" placeholder="Nome do grupo (ex.: Fornecedores)" value={newCat} maxLength={60}
                            onChange={(e) => setNewCat(e.target.value)} />
                          <div className="flex gap-2">
                            <input className="input !py-2 text-sm" placeholder="Primeira pergunta" value={adding === '__new__' ? newQ : ''} maxLength={2000}
                              onFocus={() => setAdding('__new__')} onChange={(e) => setNewQ(e.target.value)} />
                            <button className="btn-primary !py-2 text-xs" onClick={() => addQuestion(newCat)}>Criar</button>
                          </div>
                        </div>
                      </>
                    )}

                    {cfgTab === 'memoria' && <AgentMemory agentId={agent.id} workshopId={agent.workshop_id} />}

                    {cfgTab === 'versoes' && (
                      <div className="space-y-2">
                        <p className="text-sm text-steel-500">Cada publicação fica guardada. Dá para trazer uma versão antiga de volta para o editor.</p>
                        {versions.length === 0 && <div className="text-xs text-steel-500">Carregando…</div>}
                        {versions.map((v) => (
                          <div key={v.id} className="flex items-center gap-3 rounded-xl ring-1 ring-steel-200 px-3 py-2.5 text-sm">
                            <div className="flex-1 min-w-0">
                              <div className="font-medium text-steel-900">
                                v{v.version} {v.version === agent.version && <span className="ml-1 rounded-md bg-signal-50 text-signal-700 px-1.5 py-0.5 text-[10px] font-bold">EM USO</span>}
                              </div>
                              <div className="text-xs text-steel-500 truncate">{fmtDate(v.created_at)}{v.note ? ` · ${v.note}` : ''}</div>
                            </div>
                            {v.version !== agent.version && (
                              <button className="btn-ghost text-xs !py-1.5" onClick={() => { restoreVersion(v); setCfgTab('instrucoes'); }}>Restaurar</button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Rodapé: rascunho, teste e publicação */}
                  {cfgTab !== 'memoria' && cfgTab !== 'versoes' && cfgTab !== 'atalhos' && (
                    <div className="border-t border-steel-100 p-4 space-y-3 bg-steel-50/60">
                      {differs && (
                        <input className="input !py-2 text-sm" maxLength={200} placeholder="O que mudou? (opcional, fica no histórico)"
                          value={note} onChange={(e) => setNote(e.target.value)} />
                      )}
                      <div className="flex flex-wrap items-center gap-2">
                        <button className="btn-ghost text-sm" disabled={!agent.draft && !dirty} onClick={discardDraft}>Descartar</button>
                        <div className="flex-1" />
                        {tpl.playground && (
                          <button className="btn-secondary text-sm" onClick={async () => { if (await saveDraft(true)) { setMode('playground'); setShowConfig(false); } }}>🧪 Testar</button>
                        )}
                        <button className="btn-secondary text-sm" disabled={saving || !dirty} onClick={() => saveDraft()}>{saving ? 'Salvando…' : 'Salvar rascunho'}</button>
                        <button className="btn-primary text-sm" disabled={publishing || !differs} onClick={publish}>{publishing ? 'Publicando…' : 'Publicar'}</button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </>
        )}
    </div>
  );
}

type Photo = { media_type: string; data: string; preview: string };

/** 📷 Foto da tela do scanner (ou do painel/peça): reduz para no máx. 1600 px em JPEG antes de mandar */
function PhotoButton({ disabled, onPhoto }: { disabled?: boolean; onPhoto: (p: Photo) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  async function pick(f: File | undefined) {
    if (!f) return;
    try {
      const url = URL.createObjectURL(f);
      const img = new Image();
      await new Promise<void>((ok, bad) => { img.onload = () => ok(); img.onerror = () => bad(new Error('img')); img.src = url; });
      const k = Math.min(1, 1600 / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      const dataUrl = c.toDataURL('image/jpeg', 0.85);
      onPhoto({ media_type: 'image/jpeg', data: dataUrl.split(',')[1], preview: dataUrl });
    } catch {
      toast.error('Não consegui abrir essa foto');
    }
  }
  return (
    <>
      <input ref={ref} type="file" accept="image/*" className="hidden"
        onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
      <button type="button" disabled={disabled} onClick={() => ref.current?.click()} title="Foto da tela do scanner"
        aria-label="Enviar foto da tela do scanner"
        className="min-h-[44px] min-w-[44px] shrink-0 rounded-xl border border-steel-200 dark:border-steel-600 text-lg disabled:opacity-40">📷</button>
    </>
  );
}
