import { FormEvent, KeyboardEvent, ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { toast } from '@/components/ui/Toast';
import { fmtPhone } from '@/components/os/osHelpers';
import {
  chatTitle, fmtDay, fmtWait, inboxCall, isAwaiting, minutesSince, useComposeInject, useMediaUrl, URGENT_MIN,
  type Sector, type WaChat, type WaMessage,
} from '@/lib/inbox';
import { useAuth } from '@/contexts/AuthContext';
import { Icon } from '@/components/home/ui';
import type { Deal } from '@/lib/inboxDeals';
import type { PanelTab } from './ClientPanel';
import StageMenu from './StageMenu';
import QuickActions from './QuickActions';
import InboxIcon from './InboxIcon';
import ChatAvatar from './ChatAvatar';
import VoiceRecorder from './VoiceRecorder';
import EmojiPicker from './EmojiPicker';
import MiniAgenda from './MiniAgenda';
import MaterialsLibrary, { type Material } from './MaterialsLibrary';
import { QuickRepliesModal, QuickReplySuggest, fillReply, matchReplies, useQuickReplies, type QuickReply } from './QuickReplies';

const PAGE = 60;

/** Conversa aberta: mensagens em tempo real + caixa de resposta */
export default function ChatView({ chat, workshopId, connected, onBack, onToggleClient, clientOpen, onResolve, onConnect, deal, hasOs, onStageChanged, onOpenPanel, sectors, onTransfer, onArchive, transferText }: {
  chat: WaChat; workshopId: string; connected: boolean;
  onBack: () => void; onToggleClient: () => void; clientOpen?: boolean;
  onResolve: (resolved: boolean) => void; onConnect: () => void;
  /** Etapa do funil e as OS por trás dela */
  deal: Deal; hasOs: boolean; onStageChanged: () => void; onOpenPanel: (tab: PanelTab) => void;
  /** Setores ativos da oficina (sem = Inbox sem setores) */
  sectors?: Sector[];
  onTransfer?: (sectorId: string, opts: TransferOpts) => Promise<void>;
  /** Mensagem de transferência das Configurações (null = desligada) */
  transferText?: ((sector: Sector) => string) | null;
  /** Arquivar (não é cliente) / desarquivar (null) */
  onArchive?: (mode: 'reply' | 'always' | null) => void;
}) {
  const [messages, setMessages] = useState<WaMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const scroller = useRef<HTMLDivElement>(null);
  const [agendaOpen, setAgendaOpen] = useState(false);
  const pushCompose = useComposeInject(s => s.push);
  const stickToBottom = useRef(true);

  // Carrega as últimas mensagens e escuta as novas
  useEffect(() => {
    let alive = true;
    setLoading(true);
    setFailed(false);
    setMessages([]);
    stickToBottom.current = true;
    supabase.from('whatsapp_messages').select('*').eq('chat_id', chat.id)
      .order('sent_at', { ascending: false }).limit(PAGE)
      .then(({ data, error }) => {
        if (!alive) return;
        setFailed(!!error);
        setMessages(((data ?? []) as WaMessage[]).reverse());
        setHasMore((data?.length ?? 0) === PAGE);
        setLoading(false);
      });

    const ch = supabase.channel(`wa-msgs-${chat.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'whatsapp_messages', filter: `chat_id=eq.${chat.id}` }, p => {
        const row = p.new as WaMessage;
        if (!row?.id) return;
        setMessages(prev => {
          const i = prev.findIndex(m => m.id === row.id);
          if (i >= 0) { const next = [...prev]; next[i] = row; return next; }
          return [...prev, row].sort((a, b) => a.sent_at.localeCompare(b.sent_at));
        });
      })
      .subscribe();
    return () => { alive = false; supabase.removeChannel(ch); };
  }, [chat.id, attempt]);

  // Abriu a conversa → zera não lidas
  useEffect(() => {
    if (chat.unread_count > 0) supabase.from('whatsapp_chats').update({ unread_count: 0 }).eq('id', chat.id).then();
  }, [chat.id, chat.unread_count]);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  async function loadOlder() {
    const first = messages[0];
    if (!first) return;
    const el = scroller.current;
    const prevHeight = el?.scrollHeight ?? 0;
    stickToBottom.current = false;
    const { data } = await supabase.from('whatsapp_messages').select('*').eq('chat_id', chat.id)
      .lt('sent_at', first.sent_at).order('sent_at', { ascending: false }).limit(PAGE);
    const older = ((data ?? []) as WaMessage[]).reverse();
    setHasMore(older.length === PAGE);
    setMessages(prev => [...older, ...prev]);
    requestAnimationFrame(() => { if (el) el.scrollTop = el.scrollHeight - prevHeight; });
  }

  const waitMin = isAwaiting(chat) ? minutesSince(chat.awaiting_since) : 0;

  return (
    <div className="flex-1 min-w-0 flex flex-col">
      {/* Cabeçalho */}
      <div className="px-2.5 sm:px-4 py-2 border-b border-steel-200 bg-white shrink-0 space-y-1.5">
        <div className="flex items-center gap-2">
          <button type="button" onClick={onBack} className={`lg:hidden ${ICON_BTN}`} aria-label="Voltar para a lista"><InboxIcon name="back" size={20} /></button>
          <button type="button" onClick={onToggleClient} className="flex-1 min-w-0 flex items-center gap-2.5 text-left rounded-lg group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500" title={clientOpen ? 'Fechar dados do cliente' : 'Ver dados do cliente'}>
            <ChatAvatar chat={chat} size={38} />
            <span className="min-w-0">
              <span className="block font-bold text-steel-900 truncate group-hover:text-brand-700">{chatTitle(chat)}</span>
              <span className="block text-xs text-steel-500 truncate">
                {fmtPhone(chat.phone)}
                {waitMin > 0 && <span className={waitMin >= URGENT_MIN ? 'font-semibold text-brand-700' : ''}> · esperando há {fmtWait(waitMin)}</span>}
              </span>
            </span>
          </button>
          {chat.status === 'open' ? (
            <button type="button" onClick={() => onResolve(true)} className="btn-secondary h-10 !py-0 !px-3 !rounded-lg text-[13px] shrink-0 !gap-1.5"><Icon name="check" size={15} />Finalizar</button>
          ) : (
            <button type="button" onClick={() => onResolve(false)} className="btn h-10 !py-0 !px-3 !rounded-lg text-[13px] shrink-0 border border-steel-200 text-steel-800 hover:bg-steel-50">Reabrir</button>
          )}
          <button type="button" onClick={onToggleClient} aria-pressed={!!clientOpen} aria-label="Dados do cliente" title="Dados do cliente"
            className={`${ICON_BTN} ${clientOpen ? '!bg-steel-100 !text-steel-900' : ''}`}><Icon name="user" size={19} /></button>
        </div>
        <div className="relative flex items-center gap-1.5">
          <StageMenu chat={chat} deal={deal} hasOs={hasOs} onLead={() => onOpenPanel('cliente')} onChanged={onStageChanged} />
          {sectors && onTransfer && <TransferMenu chat={chat} sectors={sectors} onTransfer={onTransfer} transferText={transferText ?? null} />}
          <span className="flex-1" />
          <button type="button" onMouseDown={e => e.stopPropagation()} onClick={() => setAgendaOpen(v => !v)} aria-expanded={agendaOpen}
            aria-label="Agenda: horários livres" title="Agenda: horários livres e compromissos" className={`${BAR_BTN} ${agendaOpen ? '!bg-steel-100' : ''}`}>
            <Icon name="calendar" size={16} /><span className="hidden sm:inline">Agenda</span>
          </button>
          {agendaOpen && (
            <MiniAgenda workshopId={workshopId} onClose={() => setAgendaOpen(false)}
              onPropose={text => { pushCompose(text); setAgendaOpen(false); }} />
          )}
          {onArchive && !chat.archived_at && <ArchiveMenu onArchive={onArchive} />}
        </div>
      </div>

      {chat.archived_at && (
        <div className="flex items-center gap-2 px-4 py-2 bg-steel-100 border-b border-steel-200 shrink-0 text-sm">
          <span>🗄️</span>
          <span className="flex-1 text-steel-700">
            Arquivada{chat.archived_mode === 'always' ? ' · não é cliente' : ' · volta se a pessoa escrever'} — não conta nos números
          </span>
          {onArchive && <button type="button" onClick={() => onArchive(null)} className="text-xs font-semibold text-brand-700 hover:underline">Desarquivar</button>}
        </div>
      )}
      {chat.transferred_at && (
        <div className="flex items-start gap-2 px-4 py-2 bg-steel-50 border-b border-steel-200 shrink-0">
          <span className="text-sm">↪</span>
          <div className="flex-1 min-w-0 text-sm">
            <span className="font-semibold text-steel-900">Veio do {chat.transferred_from ?? 'outro setor'}</span>
            {chat.transfer_note && <span className="text-steel-700"> · “{chat.transfer_note}”</span>}
          </div>
          <button type="button" onClick={() => supabase.from('whatsapp_chats').update({ transferred_at: null }).eq('id', chat.id).then()}
            className="text-xs font-semibold text-brand-700 hover:underline shrink-0">Entendi</button>
        </div>
      )}
      {chat.agent_state === 'active' && (
        <div className="flex items-start gap-2 px-4 py-2 bg-steel-50 border-b border-steel-200 shrink-0">
          <Icon name="bot" size={18} className="text-steel-700" />
          <div className="flex-1 min-w-0 text-sm text-steel-900">
            <span className="font-semibold">A Recepção (IA) está atendendo</span>
            <span className="text-steel-600"> · ela sai sozinha quando você responder</span>
          </div>
          <button type="button" onClick={() => supabase.from('whatsapp_chats').update({ agent_state: 'off' }).eq('id', chat.id).then()}
            className="text-xs font-semibold text-brand-700 hover:underline shrink-0">Tirar a IA</button>
        </div>
      )}

      {/* Mensagens */}
      <div
        ref={scroller}
        onScroll={e => {
          const el = e.currentTarget;
          stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        className="flex-1 overflow-y-auto px-3 sm:px-6 py-4 bg-steel-50"
      >
        {hasMore && (
          <div className="text-center mb-3">
            <button type="button" onClick={loadOlder} className="text-xs font-semibold text-steel-600 bg-white/80 rounded-full px-3 py-1 shadow-sm hover:bg-white">
              Carregar mensagens anteriores
            </button>
          </div>
        )}
        {loading ? (
          <div className="space-y-3 animate-pulse" aria-label="Carregando mensagens">
            {['w-1/2', 'w-2/5 ml-auto', 'w-3/5', 'w-1/3 ml-auto'].map(w => <div key={w} className={`h-12 rounded-xl bg-steel-200/60 ${w}`} />)}
          </div>
        ) : failed && messages.length === 0 ? (
          <div className="text-center py-10">
            <p className="text-sm font-semibold text-steel-900">Não consegui carregar as mensagens</p>
            <button type="button" onClick={() => setAttempt(n => n + 1)} className="mt-2 text-sm font-semibold text-brand-700 underline underline-offset-2">Tentar de novo</button>
          </div>
        ) : messages.length === 0 ? (
          <p className="text-center text-sm text-steel-500 py-10">Nenhuma mensagem ainda. Mande a primeira!</p>
        ) : (
          messages.map((m, i) => {
            const prev = messages[i - 1];
            const newDay = !prev || new Date(prev.sent_at).toDateString() !== new Date(m.sent_at).toDateString();
            // Troca de autor (equipe → automática) abre um bloco novo, com o nome e o selo
            const sameSide = prev && !newDay && prev.from_me === m.from_me && !!prev.by_agent === !!m.by_agent && prev.sent_by_name === m.sent_by_name;
            return (
              <div key={m.id}>
                {newDay && (
                  <div className="flex justify-center my-3">
                    <span className="text-[11px] font-semibold text-steel-600 bg-white/90 rounded-lg px-2.5 py-1 shadow-sm">{fmtDay(m.sent_at)}</span>
                  </div>
                )}
                <Bubble m={m} tight={!!sameSide} />
              </div>
            );
          })
        )}
      </div>

      {connected ? (
        <Composer chat={chat} workshopId={workshopId} actions={<QuickActions chat={chat} deal={deal} hasOs={hasOs} onAgenda={() => setAgendaOpen(true)} onFollowUp={() => onOpenPanel('retorno')} />} onSent={() => { stickToBottom.current = true; }} />
      ) : (
        <div className="p-3 border-t border-steel-100 bg-alert-500/5 flex items-center gap-3 shrink-0">
          <p className="text-sm text-alert-600 font-semibold flex-1">WhatsApp desconectado — não dá para enviar nem receber mensagens.</p>
          <button type="button" className="btn-primary text-sm shrink-0" onClick={onConnect}>Conectar</button>
        </div>
      )}
    </div>
  );
}

const TICKS: Record<WaMessage['status'], { icon: string; cls: string; title: string }> = {
  pending:   { icon: '🕓', cls: 'text-steel-400', title: 'Enviando' },
  sent:      { icon: '✓',  cls: 'text-steel-400', title: 'Enviada' },
  delivered: { icon: '✓✓', cls: 'text-steel-400', title: 'Entregue' },
  read:      { icon: '✓✓', cls: 'text-sky-500',   title: 'Lida' },
  failed:    { icon: '⚠',  cls: 'text-alert-600', title: 'Falhou' },
};

const ICON_BTN = 'h-10 w-10 shrink-0 grid place-items-center rounded-lg text-steel-600 hover:bg-steel-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500';
const BAR_BTN = 'inline-flex items-center gap-1.5 h-9 px-2 rounded-lg text-xs font-semibold text-steel-600 hover:bg-steel-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500';

function Bubble({ m, tight }: { m: WaMessage; tight: boolean }) {
  const time = new Date(m.sent_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const tick = TICKS[m.status];
  return (
    <div className={`flex ${m.from_me ? 'justify-end' : 'justify-start'} ${tight ? 'mt-0.5' : 'mt-2'}`}>
      <div className={`max-w-[85%] sm:max-w-[70%] rounded-xl px-3 py-1.5 border ${!m.from_me ? 'bg-white border-steel-200 rounded-bl-sm' : m.by_agent ? 'bg-steel-100 border-dashed border-steel-300 rounded-br-sm' : 'bg-brand-100/70 border-brand-200/70 rounded-br-sm'}`}>
        {m.from_me && !tight && (m.sent_by_name || m.by_agent) && (
          <p className="flex items-center gap-1.5 text-[11px] font-bold mb-0.5 text-steel-700">
            {m.by_agent && <span className="rounded bg-steel-700 text-white px-1 py-px text-[10px] font-semibold">automático</span>}
            {!(m.by_agent && m.sent_by_name === 'Mensagem automática') && m.sent_by_name}
          </p>
        )}
        {m.is_deleted ? (
          <p className="text-sm italic text-steel-500">🚫 Mensagem apagada</p>
        ) : (
          <>
            {m.media_path && <Media m={m} />}
            {!m.media_path && m.message_type !== 'text' && !m.content && (
              <p className="text-sm italic text-steel-500">
                {m.message_type === 'other' ? 'Tipo de mensagem não suportado — veja no celular' : `${MEDIA_LABEL[m.message_type] ?? 'Mensagem'} (não foi possível baixar)`}
              </p>
            )}
            {m.content && <p className="text-sm text-steel-900 whitespace-pre-wrap break-words">{waFormat(m.content)}</p>}
          </>
        )}
        {!m.is_deleted && m.buttons && m.buttons.length > 0 && (
          <div className="mt-1.5 -mx-3 border-t border-steel-200/70 divide-y divide-steel-200/70">
            {m.buttons.map((b, i) => b.url ? (
              <a key={i} href={b.url} target="_blank" rel="noreferrer"
                className="flex items-center justify-center gap-1.5 py-1.5 text-sm font-semibold text-brand-700 hover:bg-black/[0.03]">
                🔗 {b.text}
              </a>
            ) : (
              <div key={i} className="flex items-center justify-center gap-1.5 py-1.5 text-sm font-semibold text-steel-600" title="Botão de resposta (o cliente toca no celular)">
                ↩ {b.text}
              </div>
            ))}
          </div>
        )}
        <div className="flex items-center justify-end gap-1 mt-0.5">
          <span className="text-[10px] text-steel-500">{time}</span>
          {m.from_me && <span className={`text-[10px] font-bold ${tick.cls}`} title={tick.title}>{tick.icon}</span>}
        </div>
      </div>
    </div>
  );
}

/** Formatação do WhatsApp: *negrito*, _itálico_, ~riscado~ e links clicáveis */
function waFormat(text: string): ReactNode[] {
  const re = /(\*[^*\n]+\*|_[^_\n]+_|~[^~\n]+~|https?:\/\/[^\s]+)/g;
  return text.split(re).map((part, i) => {
    if (/^https?:\/\//.test(part)) return <a key={i} href={part} target="_blank" rel="noreferrer" className="text-brand-700 underline break-all">{part}</a>;
    if (part.length > 2 && part.startsWith('*') && part.endsWith('*')) return <strong key={i}>{part.slice(1, -1)}</strong>;
    if (part.length > 2 && part.startsWith('_') && part.endsWith('_')) return <em key={i}>{part.slice(1, -1)}</em>;
    if (part.length > 2 && part.startsWith('~') && part.endsWith('~')) return <s key={i}>{part.slice(1, -1)}</s>;
    return part;
  });
}

const MEDIA_LABEL: Record<string, string> = {
  image: '📷 Foto', video: '🎥 Vídeo', audio: '🎤 Áudio', document: '📄 Documento', sticker: '🏷️ Figurinha', other: 'Mensagem',
};

function Media({ m }: { m: WaMessage }) {
  const url = useMediaUrl(m.media_path);
  if (!url) return <div className="h-24 w-48 rounded-lg bg-steel-100 animate-pulse mb-1" />;
  if (m.message_type === 'image' || m.message_type === 'sticker') {
    return (
      <a href={url} target="_blank" rel="noreferrer" className="block mb-1">
        <img src={url} alt={m.file_name ?? 'Foto'} className={`rounded-lg ${m.message_type === 'sticker' ? 'max-h-32' : 'max-h-72 w-full object-cover'}`} />
      </a>
    );
  }
  if (m.message_type === 'video') return <video src={url} controls className="rounded-lg max-h-72 w-full mb-1" />;
  if (m.message_type === 'audio') return <audio src={url} controls className="w-64 max-w-full mb-1" />;
  return (
    <a href={url} target="_blank" rel="noreferrer" className="flex items-center gap-2 rounded-lg bg-steel-50 border border-steel-200 px-3 py-2 mb-1 hover:bg-steel-100">
      <span className="text-xl">📄</span>
      <span className="text-sm font-semibold text-steel-800 truncate">{m.file_name || 'Documento'}</span>
    </a>
  );
}

const MAX_MB = 16;

function Composer({ chat, workshopId, actions, onSent }: { chat: WaChat; workshopId: string; actions?: ReactNode; onSent: () => void }) {
  const chatId = chat.id;
  const { currentWorkshop } = useAuth();
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [recording, setRecording] = useState(false);
  const [repliesOpen, setRepliesOpen] = useState(false);
  const [materialsOpen, setMaterialsOpen] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [suggestIdx, setSuggestIdx] = useState(0);
  const replies = useQuickReplies(workshopId);
  const fileInput = useRef<HTMLInputElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);

  // Rascunho some ao trocar de conversa
  useEffect(() => { setText(''); setFile(null); setRecording(false); }, [chatId]);

  // Texto vindo de fora (horário da agenda, recomendação do painel do cliente…)
  const injected = useComposeInject();
  const lastInjected = useRef(injected.n);
  useEffect(() => {
    if (injected.n === lastInjected.current) return;
    lastInjected.current = injected.n;
    insert(injected.text, false);
  }, [injected.n]); // eslint-disable-line react-hooks/exhaustive-deps

  // Caixa cresce até 5 linhas
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
  }, [text]);

  // "/atalho" no começo da mensagem → sugestões de resposta rápida
  const slash = /^\/(\S*)$/.exec(text);
  const slashQuery = slash ? slash[1] : null;
  const suggestions = slashQuery != null ? matchReplies(replies.list, slashQuery) : [];
  useEffect(() => { setSuggestIdx(0); }, [slashQuery]);

  function applyReply(r: QuickReply) {
    const first = chatTitle(chat).trim().split(/\s+/)[0];
    const nome = /\p{L}/u.test(first) ? first : '';
    const filled = fillReply(r.body, { nome, oficina: currentWorkshop?.business_name ?? 'a oficina' });
    // Contato sem nome: "Olá, !" vira "Olá!"
    setText(filled.replace(/,\s*([!,.])/g, '$1').replace(/^\s*,\s*/, ''));
    setRepliesOpen(false);
    requestAnimationFrame(() => area.current?.focus());
  }

  async function uploadOut(f: File, prefix = 'out') {
    const safe = f.name.normalize('NFD').replace(/[^\w.-]+/g, '_').slice(-80);
    const path = `${workshopId}/${chatId}/${prefix}-${Date.now()}-${safe}`;
    const { error } = await supabase.storage.from('whatsapp-media')
      .upload(path, f, { contentType: f.type || 'application/octet-stream' });
    if (error) throw new Error('Não subiu o arquivo: ' + error.message);
    return { media_path: path, media_mime: f.type || 'application/octet-stream', file_name: f.name };
  }

  async function send(e?: FormEvent) {
    e?.preventDefault();
    const body = text.trim();
    if ((!body && !file) || sending) return;
    setSending(true);
    try {
      const media = file ? await uploadOut(file) : null;
      await inboxCall('whatsapp-send', { workshop_id: workshopId, chat_id: chatId, text: body, ...media });
      setText('');
      setFile(null);
      onSent();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Não foi possível enviar');
    } finally {
      setSending(false);
      area.current?.focus();
    }
  }

  async function sendVoice(f: File) {
    setRecording(false);
    setSending(true);
    try {
      const media = await uploadOut(f, 'voz');
      await inboxCall('whatsapp-send', { workshop_id: workshopId, chat_id: chatId, ...media, as_voice: true });
      onSent();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Não foi possível enviar o áudio');
    } finally {
      setSending(false);
    }
  }

  /** Materiais da biblioteca: um envio por arquivo (já estão no storage, não sobem de novo) */
  async function sendMaterials(items: Material[]) {
    let ok = 0;
    for (const m of items) {
      try {
        await inboxCall('whatsapp-send', {
          workshop_id: workshopId, chat_id: chatId,
          media_path: m.media_path, media_mime: m.media_mime, file_name: m.file_name ?? m.title,
        });
        ok++;
      } catch (err) {
        toast.error(`${m.title}: ${err instanceof Error ? err.message : 'não enviou'}`);
      }
    }
    if (ok) { toast.success(ok > 1 ? `${ok} materiais enviados ✓` : 'Material enviado ✓'); onSent(); }
  }

  /** Coloca o texto onde está o cursor (emoji) ou no fim (proposta de horário) */
  function insert(piece: string, atCursor = true) {
    const el = area.current;
    if (!atCursor || !el) {
      setText(t => (t.trim() ? `${t.trimEnd()}\n${piece}` : piece));
    } else {
      const start = el.selectionStart ?? text.length;
      const end = el.selectionEnd ?? text.length;
      setText(text.slice(0, start) + piece + text.slice(end));
      requestAnimationFrame(() => { el.focus(); el.setSelectionRange(start + piece.length, start + piece.length); });
      return;
    }
    requestAnimationFrame(() => area.current?.focus());
  }

  function onKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (suggestions.length) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setSuggestIdx(i => (i + 1) % suggestions.length); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); setSuggestIdx(i => (i - 1 + suggestions.length) % suggestions.length); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); applyReply(suggestions[Math.min(suggestIdx, suggestions.length - 1)]); return; }
      if (e.key === 'Escape') { setText(''); return; }
    }
    // Enter envia, Shift+Enter quebra linha (no celular o Enter quebra linha)
    if (e.key === 'Enter' && !e.shiftKey && !('ontouchstart' in window)) { e.preventDefault(); send(); }
  }

  function pick(f: File | undefined) {
    if (!f) return;
    if (f.size > MAX_MB * 1024 * 1024) { toast.error(`Arquivo maior que ${MAX_MB} MB`); return; }
    setFile(f);
  }

  const toolBtn = 'h-10 w-9 shrink-0 rounded-lg text-steel-600 hover:bg-steel-100 grid place-items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500';

  return (
    <form onSubmit={send} className="relative border-t border-steel-200 bg-white shrink-0">
      {actions}
      <div className="p-2.5">
      {emojiOpen && <EmojiPicker onPick={e => insert(e)} onClose={() => setEmojiOpen(false)} />}
      {file && (
        <div className="flex items-center gap-2 mb-2 px-2 py-1.5 rounded-lg bg-steel-50 border border-steel-200 text-sm">
          <span>{file.type.startsWith('image/') ? '📷' : file.type.startsWith('audio/') ? '🎤' : file.type.startsWith('video/') ? '🎥' : '📄'}</span>
          <span className="flex-1 truncate font-semibold text-steel-700">{file.name}</span>
          <button type="button" onClick={() => setFile(null)} className="text-steel-400 hover:text-steel-700">✕</button>
        </div>
      )}
      {recording ? (
        <VoiceRecorder onDone={sendVoice} onCancel={() => setRecording(false)} />
      ) : (
        <div className="flex items-end gap-1">
          <input ref={fileInput} type="file" className="hidden" onChange={e => { pick(e.target.files?.[0]); e.target.value = ''; }} />
          <button type="button" onClick={() => setRepliesOpen(true)} className={toolBtn} title="Respostas rápidas (ou digite /)" aria-label="Respostas rápidas"><Icon name="zap" size={19} /></button>
          <button type="button" onClick={() => setMaterialsOpen(true)} className={toolBtn} title="Biblioteca de materiais" aria-label="Biblioteca de materiais"><InboxIcon name="folder" size={19} /></button>
          <button type="button" onClick={() => fileInput.current?.click()} className={toolBtn} title="Anexar foto ou arquivo" aria-label="Anexar foto ou arquivo"><InboxIcon name="clip" size={19} /></button>
          {/* No celular o teclado já tem emojis */}
          <button type="button" onMouseDown={e => e.stopPropagation()} onClick={() => setEmojiOpen(v => !v)}
            className={`${toolBtn} !hidden sm:!grid ${emojiOpen ? 'bg-steel-100' : ''}`} title="Emojis" aria-label="Emojis"><InboxIcon name="smile" size={19} /></button>
          <div className="relative flex-1 ml-1">
            {slashQuery != null && <QuickReplySuggest list={replies.list} query={slashQuery} active={suggestIdx} onPick={applyReply} />}
            <textarea
              ref={area}
              rows={1}
              value={text}
              onChange={e => setText(e.target.value)}
              onKeyDown={onKey}
              onPaste={e => { const f = e.clipboardData.files?.[0]; if (f) { e.preventDefault(); pick(f); } }}
              placeholder={file ? 'Legenda (opcional)…' : 'Mensagem'}
              className="input w-full !py-2.5 !text-base sm:!text-sm resize-none leading-5 !rounded-lg"
              aria-label="Mensagem"
            />
          </div>
          {!text.trim() && !file ? (
            <button type="button" onClick={() => setRecording(true)} disabled={sending}
              className="btn-primary h-10 !px-3.5 shrink-0 ml-1 disabled:opacity-40" title="Gravar áudio" aria-label="Gravar áudio">{sending ? '…' : <InboxIcon name="mic" />}</button>
          ) : (
            <button type="submit" disabled={sending} className="btn-primary h-10 !px-4 shrink-0 ml-1 disabled:opacity-40" title="Enviar" aria-label="Enviar">
              {sending ? '…' : <InboxIcon name="send" />}
            </button>
          )}
        </div>
      )}
      </div>
      {repliesOpen && (
        <QuickRepliesModal workshopId={workshopId} list={replies.list} reload={replies.reload}
          onPick={applyReply} onClose={() => setRepliesOpen(false)} />
      )}
      {materialsOpen && (
        <MaterialsLibrary workshopId={workshopId} onSend={sendMaterials} onClose={() => setMaterialsOpen(false)} />
      )}
    </form>
  );
}

/** auto = aviso veio da mensagem de transferência das Configurações */
export type TransferOpts = { note: string; notify: string | null; auto?: boolean };

/** "↪ Setor": mostra onde a conversa está e abre a transferência */
function TransferMenu({ chat, sectors, onTransfer, transferText }: {
  chat: WaChat; sectors: Sector[]; onTransfer: (id: string, opts: TransferOpts) => Promise<void>;
  transferText: ((sector: Sector) => string) | null;
}) {
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<Sector | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);
  const current = sectors.find(s => s.id === chat.sector_id) ?? null;
  return (
    <div ref={box} className="relative shrink-0">
      <button type="button" onClick={() => setOpen(v => !v)} aria-expanded={open} title="Setor da conversa — clique para transferir"
        className={BAR_BTN}>
        {current?.name ?? 'Sem setor'}<Icon name="chevron" size={13} />
      </button>
      {open && (
        <div className="absolute right-0 top-full mt-1 w-56 rounded-xl border border-steel-200 bg-white shadow-xl z-30 py-1">
          <p className="px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-steel-400">Transferir para</p>
          {sectors.map(s => (
            <button key={s.id} type="button" disabled={s.id === chat.sector_id}
              onClick={() => { setOpen(false); setTarget(s); }}
              className="w-full text-left px-3 py-2 text-sm hover:bg-steel-50 disabled:opacity-40 disabled:hover:bg-transparent">
              {s.icon} {s.name}{s.id === chat.sector_id ? ' · atual' : ''}
            </button>
          ))}
        </div>
      )}
      {target && (
        <TransferModal chat={chat} target={target} preset={transferText ? transferText(target) : null} onClose={() => setTarget(null)}
          onConfirm={async opts => { await onTransfer(target.id, opts); setTarget(null); }} />
      )}
    </div>
  );
}

/** Confirmar transferência: recado para o setor e (opcional) aviso ao cliente */
function TransferModal({ chat, target, preset, onClose, onConfirm }: {
  chat: WaChat; target: Sector; preset: string | null; onClose: () => void; onConfirm: (opts: TransferOpts) => Promise<void>;
}) {
  const first = chatTitle(chat).trim().split(/\s+/)[0];
  const nome = /\p{L}/u.test(first) ? `, ${first}` : '';
  const [note, setNote] = useState('');
  // Mensagem de transferência ligada nas Configurações: já vem marcada com o texto salvo
  const [notify, setNotify] = useState(!!preset);
  const [notifyText, setNotifyText] = useState(
    preset ?? `Certo${nome}! Vou te passar para o nosso ${target.name.toLowerCase()}, que já vai te atender por aqui. 👍`,
  );
  const [busy, setBusy] = useState(false);

  async function confirm() {
    setBusy(true);
    try { await onConfirm({ note: note.trim(), notify: notify && notifyText.trim() ? notifyText.trim() : null, auto: !!preset }); }
    finally { setBusy(false); }
  }

  return (
    <div className="fixed inset-0 z-50 bg-steel-900/60 grid place-items-center p-4" onClick={onClose}>
      <div className="card max-w-md w-full space-y-4" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold">↪ Transferir para {target.icon} {target.name}</h2>
          <button type="button" onClick={onClose} className="text-steel-400 hover:text-steel-700 text-xl">✕</button>
        </div>
        <div>
          <label className="label">Recado para o {target.name} (opcional)</label>
          <textarea className="input text-sm min-h-[72px]" autoFocus value={note} onChange={e => setNote(e.target.value)}
            placeholder="Ex.: quer orçamento de embreagem do Gol, já mandou foto" />
          <p className="text-[11px] text-steel-400 mt-1">Aparece em destaque para quem pegar a conversa. O cliente não vê.</p>
        </div>
        <div className="rounded-xl border border-steel-200 p-3 space-y-2">
          <label className="flex items-center gap-2 text-sm font-semibold text-steel-700 cursor-pointer">
            <input type="checkbox" checked={notify} onChange={e => setNotify(e.target.checked)} />
            Avisar o cliente
          </label>
          {notify && (
            <textarea className="input text-sm min-h-[64px]" value={notifyText} onChange={e => setNotifyText(e.target.value)} />
          )}
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-ghost" onClick={onClose}>Cancelar</button>
          <button type="button" className="btn-primary" disabled={busy} onClick={confirm}>{busy ? 'Transferindo…' : 'Transferir'}</button>
        </div>
      </div>
    </div>
  );
}

/** 🚫 Arquivar: propaganda, fornecedor, banco… (sai da lista e dos números) */
function ArchiveMenu({ onArchive }: { onArchive: (mode: 'reply' | 'always') => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);
  return (
    <div ref={box} className="relative shrink-0">
      <button type="button" onClick={() => setOpen(v => !v)} className={BAR_BTN} aria-label="Arquivar" title="Arquivar (não é cliente)"><InboxIcon name="archive" size={16} /><span className="hidden sm:inline">Arquivar</span></button>
      {open && (
        <div className="absolute right-0 top-full mt-1 w-64 rounded-xl border border-steel-200 bg-white shadow-xl z-30 py-1">
          <p className="px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-steel-400">Arquivar conversa</p>
          <button type="button" onClick={() => { setOpen(false); onArchive('always'); }} className="w-full text-left px-3 py-2 hover:bg-steel-50">
            <span className="block text-sm font-semibold text-steel-800">🚫 Não é cliente</span>
            <span className="block text-[11px] text-steel-500">Propaganda, fornecedor, banco. Fica arquivada mesmo se escrever de novo.</span>
          </button>
          <button type="button" onClick={() => { setOpen(false); onArchive('reply'); }} className="w-full text-left px-3 py-2 hover:bg-steel-50">
            <span className="block text-sm font-semibold text-steel-800">🗄️ Arquivar por enquanto</span>
            <span className="block text-[11px] text-steel-500">Assunto encerrado. Volta para a lista se a pessoa escrever.</span>
          </button>
        </div>
      )}
    </div>
  );
}
