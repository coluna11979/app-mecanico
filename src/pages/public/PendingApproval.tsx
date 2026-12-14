import { Link, useNavigate } from 'react-router-dom';
import { ChangeEvent, useEffect, useRef, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/lib/supabase';
import { Logo } from '@/components/Logo';
import { ApprovalMessageItem } from '@/components/ApprovalMessageItem';
import { attachAutoUnlock, playChatAlert } from '@/lib/alertSound';
import {
  ACCEPT_ATTR, attachmentProblem, fileIcon, fmtFileSize, uploadApprovalAttachment,
} from '@/lib/approvalAttachments';
import { DocumentChecklist } from '@/components/signup/DocumentChecklist';
import { WhatsAppHelp } from '@/components/signup/WhatsAppHelp';
import { docSlotsFor, docStates, docsSummary } from '@/lib/signupDocuments';
import type { ApprovalMessage } from '@/types/database';

const STATUS_META = {
  pending: {
    emoji: '⏳',
    title: 'Aguardando análise',
    description: 'Recebemos seu cadastro. Nossa equipe vai analisar e em breve te avisamos. Volte aqui regularmente — quando tivermos novidade, aparecerá nesta tela.',
    color: 'text-pending-700 bg-pending-500/10 border-pending-300',
  },
  under_review: {
    emoji: '🔍',
    title: 'Cadastro em análise',
    description: 'Estamos validando seu cadastro. Veja abaixo as solicitações da nossa equipe e responda enviando documentos ou texto.',
    color: 'text-pending-700 bg-pending-500/10 border-pending-300',
  },
  rejected: {
    emoji: '✋',
    title: 'Cadastro não aprovado',
    description: 'Seu cadastro foi recusado. Veja abaixo o motivo enviado pela nossa equipe.',
    color: 'text-alert-700 bg-alert-500/10 border-alert-300',
  },
  approved: {
    emoji: '✅',
    title: 'Cadastro aprovado',
    description: 'Tudo certo!',
    color: 'text-signal-700 bg-signal-500/10 border-signal-300',
  },
  awaiting_region: {
    emoji: '📍',
    title: 'Ainda não atendemos sua região',
    description: 'Agradecemos seu interesse! Seus dados ficam salvos aqui e, assim que abrirmos atendimento na sua região, nós mesmos entramos em contato pra reabrir seu cadastro.',
    color: 'text-steel-700 bg-steel-100 border-steel-300',
  },
} as const;

const DOCS_RECEIVED_META = {
  emoji: '✅',
  title: 'Recebemos seus documentos',
  description: 'Obrigado! O próximo passo do seu cadastro é pelo WhatsApp: toque no botão abaixo para continuar.',
  color: 'text-signal-700 bg-signal-500/10 border-signal-300',
};

/** Cadastro sem todos os documentos da lista: o topo pede o envio */
const DOCS_PENDING_META = {
  emoji: '📋',
  title: 'Falta enviar seus documentos',
  description: 'Seu cadastro só entra em análise depois dos documentos. Envie abaixo: pelo celular dá para tirar a foto na hora.',
  color: 'text-brand-700 bg-brand-50 border-brand-200',
};

export default function PendingApproval() {
  const { user, profile, signOut } = useAuth();
  const nav = useNavigate();
  const [messages, setMessages] = useState<ApprovalMessage[]>([]);
  const [reply, setReply]       = useState('');
  const [files, setFiles]       = useState<File[]>([]);
  const [sending, setSending]   = useState(false);
  const [error, setError]       = useState<string | null>(null);
  const [toast, setToast]       = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const seenIdsRef = useRef<Set<string>>(new Set());

  /* Destrava áudio na primeira interação */
  useEffect(() => { attachAutoUnlock(); }, []);

  const status = (profile?.status ?? 'pending') as keyof typeof STATUS_META;
  const meta   = STATUS_META[status];

  /* Redireciona quando aprovar — e o admin, que não tem cadastro em análise
   *  (sem isso ele via "Cadastro aprovado" ao abrir o link do e-mail de um lead) */
  useEffect(() => {
    if (profile?.role === 'admin') { nav('/admin/dashboard', { replace: true }); return; }
    if (profile?.status === 'approved') {
      if (profile.role === 'mechanic') nav('/mecanico/dashboard', { replace: true });
      else if (profile.role === 'workshop') nav('/oficina/painel', { replace: true });
      else if (profile.role === 'investor') nav('/investidor', { replace: true });
    }
  }, [profile?.status, profile?.role]);

  /* Carrega mensagens + realtime */
  useEffect(() => {
    if (!user) return;
    loadMessages();
    const ch = supabase.channel(`pending:msgs:${user.id}`)
      .on('postgres_changes', {
        event: 'INSERT', schema: 'public', table: 'approval_messages',
        filter: `profile_id=eq.${user.id}`,
      }, (payload) => {
        const msg = payload.new as ApprovalMessage;
        // Toca som + toast só pra mensagens da equipe (não pra própria resposta do usuário)
        if (msg.sender_role === 'admin' && !seenIdsRef.current.has(msg.id)) {
          seenIdsRef.current.add(msg.id);
          playChatAlert();
          const t = msg.kind === 'request_documents'
            ? '📋 A equipe pediu novos documentos'
            : msg.kind === 'status_change'
              ? '🔄 Houve atualização no seu cadastro'
              : '💬 Nova mensagem da equipe';
          setToast(t);
          setTimeout(() => setToast(null), 6000);
        }
        loadMessages();
      })
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [user?.id]);

  useEffect(() => {
    // Mostra a última mensagem rolando só a caixa do histórico — a página fica no topo,
    // onde estão o aviso e a lista de documentos
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  async function loadMessages() {
    if (!user) return;
    const { data } = await supabase
      .from('approval_messages')
      .select('*')
      .eq('profile_id', user.id)
      .order('created_at', { ascending: true });
    const list = (data as ApprovalMessage[]) ?? [];
    // Marca mensagens existentes como vistas (pra não tocar som retroativo no primeiro load)
    list.forEach(m => seenIdsRef.current.add(m.id));
    setMessages(list);
  }

  function pickFile(e: ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(e.target.files ?? []);
    if (!picked.length) return;
    setError(null);

    for (const f of picked) {
      // Formato por MIME ou extensão (celular às vezes manda MIME vazio) + limite de 10 MB
      const problem = attachmentProblem(f);
      if (problem) { setError(problem); return; }
    }

    // Acumula com os já selecionados (deduplicando por nome)
    setFiles(prev => {
      const names = new Set(prev.map(p => p.name));
      const novel = picked.filter(p => !names.has(p.name));
      return [...prev, ...novel];
    });

    // Limpa o input pra permitir selecionar o mesmo arquivo de novo (caso remova)
    if (fileRef.current) fileRef.current.value = '';
  }

  function removeFile(idx: number) {
    setFiles(prev => prev.filter((_, i) => i !== idx));
  }

  async function sendReply() {
    if (!user) return;
    if (!reply.trim() && files.length === 0) {
      setError('Digite uma mensagem ou anexe pelo menos um documento.');
      return;
    }
    setSending(true);
    setError(null);

    try {
      // Upload de todos os arquivos (paralelo)
      const uploaded = files.length > 0
        ? await Promise.all(files.map(f => uploadApprovalAttachment(f, user.id)))
        : [];

      // Cada arquivo vira uma mensagem (texto vai no primeiro; se sem arquivos, mensagem-só-texto)
      if (uploaded.length === 0) {
        const { error: insErr } = await supabase.from('approval_messages').insert({
          profile_id:  user.id,
          sender_id:   user.id,
          sender_role: 'user',
          kind:        'reply',
          content:     reply.trim(),
          attachment_path: null,
          attachment_name: null,
          attachment_size: null,
          attachment_mime: null,
        });
        if (insErr) throw insErr;
      } else {
        const inserts = uploaded.map((att, i) => ({
          profile_id:  user.id,
          sender_id:   user.id,
          sender_role: 'user' as const,
          kind:        'reply' as const,
          content:     i === 0 && reply.trim()
            ? reply.trim()
            : `📎 ${att.name}`,
          attachment_path: att.path,
          attachment_name: att.name,
          attachment_size: att.size,
          attachment_mime: att.mime,
        }));
        const { error: insErr } = await supabase.from('approval_messages').insert(inserts);
        if (insErr) throw insErr;
      }

      setReply('');
      setFiles([]);
      if (fileRef.current) fileRef.current.value = '';
      // approval_messages não está no realtime: sem recarregar, a resposta não aparecia e
      // parecia que o envio tinha falhado
      await loadMessages();
      setToast(uploaded.length > 0
        ? '✅ Documentos enviados! Nossa equipe vai analisar.'
        : '✅ Mensagem enviada!');
      setTimeout(() => setToast(null), 6000);
    } catch (err: any) {
      setError('Erro ao enviar: ' + (err?.message ?? 'tente novamente'));
    } finally {
      setSending(false);
    }
  }

  /* Calcula quais request_documents foram resolvidas (responde uma req se há reply do user posterior) */
  const requestStates = computeRequestStates(messages);

  /* Tem solicitação pendente? — aparece como destaque no topo */
  const hasPendingRequest = Object.values(requestStates).some(s => !s);
  const canReply = status === 'under_review';

  /* Lista de documentos do cadastro (a mesma da tela "Finalize seu cadastro") */
  const showChecklist = !!user && (status === 'pending' || status === 'under_review')
    && (profile?.role === 'mechanic' || profile?.role === 'workshop');
  const docSlots = docSlotsFor(profile?.role === 'workshop' ? 'workshop' : 'mechanic');
  const docState = docStates(docSlots, messages);
  const docs = docsSummary(docSlots, docState);
  const docsMissing = showChecklist && !docs.complete;

  /* Respondeu tudo o que a equipe pediu (ou mandou a lista completa): o topo agradece e manda aguardar */
  const docsReceived = !hasPendingRequest && (
    (canReply && Object.keys(requestStates).length > 0) || (showChecklist && docs.complete)
  );
  const header = docsReceived ? DOCS_RECEIVED_META : docsMissing ? DOCS_PENDING_META : meta;
  // Mensagens curtas para o WhatsApp do atendimento — a automação consulta a etapa
  const roleLabel = profile?.role === 'workshop' ? 'oficina' : 'mecânico';

  return (
    <div className="min-h-screen bg-steel-50 px-4 py-6 sm:py-10">
      {/* Toast de notificação de mensagem nova */}
      {toast && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 bg-brand-500 text-white text-sm font-bold px-5 py-3 rounded-2xl shadow-2xl max-w-xs text-center animate-slide-down">
          {toast}
        </div>
      )}

      <div className="max-w-2xl mx-auto space-y-4">

        {/* Header */}
        <div className="card">
          <div className="flex justify-center mb-4"><Logo /></div>
          <div className={`rounded-2xl border-2 px-5 py-6 text-center ${header.color}`}>
            <div className="text-5xl mb-2">{header.emoji}</div>
            <h1 className="text-2xl font-bold">{header.title}</h1>
            <p className="text-sm mt-2 opacity-90 max-w-md mx-auto leading-relaxed">{header.description}</p>
          </div>
        </div>

        {/* Mandou os documentos: o próximo passo é no WhatsApp do atendimento */}
        {docsReceived && (
          <div className="card border-2 border-signal-300">
            <h2 className="text-lg font-bold text-steel-900">📲 Próximo passo: WhatsApp</h2>
            <p className="mt-1 text-sm leading-relaxed text-steel-600">
              É por lá que vamos te passar os próximos passos do seu cadastro.
            </p>
            <WhatsAppHelp
              variant="solid"
              label="Continuar no WhatsApp"
              message={`Olá! Acabei de enviar meus documentos como ${roleLabel} no MecânicoApp`}
              className="mt-4"
            />
          </div>
        )}

        {/* Documentos do cadastro */}
        {showChecklist && user && (
          <div className="card">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className="text-sm font-bold uppercase tracking-wider text-steel-700">📋 Seus documentos</h2>
              <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                docs.complete ? 'bg-signal-500/10 text-signal-700' : 'bg-brand-50 text-brand-700'
              }`}>
                {docs.done} de {docs.total} enviados
              </span>
            </div>
            <DocumentChecklist userId={user.id} slots={docSlots} states={docState} onUploaded={loadMessages} />
            {docsMissing && (
              <WhatsAppHelp message={`Olá! Acabei de me cadastrar como ${roleLabel} no MecânicoApp`} className="mt-3" />
            )}
            <p className="mt-3 text-center text-[11px] text-steel-400">
              🔒 Seus documentos ficam protegidos. Só a equipe de análise vê.
            </p>
          </div>
        )}

        {/* Banner de ação requerida (pedido da equipe que a lista acima não cobre) */}
        {hasPendingRequest && !docsMissing && (
          <div className="card border-2 border-brand-500 bg-brand-50">
            <div className="flex items-start gap-3">
              <div className="text-3xl shrink-0">📋</div>
              <div className="flex-1 min-w-0">
                <h3 className="font-bold text-brand-700">Você tem documentos pendentes</h3>
                <p className="text-sm text-steel-600 mt-1">
                  Nossa equipe pediu informações ou documentos. Responda abaixo (pode anexar fotos do RG, CPF, comprovante, etc) pra continuar o processo.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Histórico de mensagens */}
        {messages.length > 0 && (
          <div className="card space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-steel-700 uppercase tracking-wider">
                💬 Mensagens ({messages.length})
              </h2>
              {canReply && (
                <span className="text-[10px] text-pending-700 font-bold uppercase tracking-wider bg-pending-500/15 rounded-full px-2 py-0.5 border border-pending-300">
                  Resposta liberada
                </span>
              )}
            </div>

            <div ref={listRef} className="space-y-2 max-h-96 overflow-y-auto pr-1">
              {messages.map(m => (
                <ApprovalMessageItem
                  key={m.id}
                  message={m}
                  resolved={m.kind === 'request_documents' ? requestStates[m.id] : undefined}
                  dark
                />
              ))}
            </div>

            {/* Composer (só ativo se em análise) */}
            {canReply && (
              <div className="border-t border-steel-100 pt-3 space-y-2">
                <label className="text-xs font-semibold text-steel-500 uppercase tracking-wider">
                  {docsReceived ? 'Quer mandar mais alguma coisa?' : 'Responder à equipe'}
                </label>
                <textarea
                  className="input text-sm resize-none"
                  rows={3}
                  placeholder="Escreva uma resposta…"
                  value={reply}
                  onChange={e => setReply(e.target.value)}
                  disabled={sending}
                />

                {/* Preview dos arquivos selecionados */}
                {files.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-[11px] text-steel-500 font-semibold uppercase tracking-wider">
                      {files.length === 1 ? '1 documento anexado' : `${files.length} documentos anexados`}
                    </div>
                    {files.map((f, i) => (
                      <div key={`${f.name}-${i}`} className="bg-brand-50 border border-brand-200 rounded-xl px-3 py-2 flex items-center gap-3">
                        <span className="text-2xl shrink-0">{fileIcon(f.type)}</span>
                        <div className="flex-1 min-w-0">
                          <div className="font-semibold text-sm text-steel-800 truncate">{f.name}</div>
                          <div className="text-xs text-steel-500">{fmtFileSize(f.size)}</div>
                        </div>
                        <button
                          onClick={() => removeFile(i)}
                          className="text-steel-400 hover:text-alert-600 text-lg shrink-0"
                          aria-label="Remover anexo"
                          disabled={sending}
                        >✕</button>
                      </div>
                    ))}
                  </div>
                )}

                {error && (
                  <div className="text-sm text-alert-600 bg-alert-50 rounded-lg px-3 py-2">⚠️ {error}</div>
                )}

                <div className="flex gap-2">
                  <input
                    ref={fileRef}
                    type="file"
                    accept={ACCEPT_ATTR}
                    multiple
                    onChange={pickFile}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    className="btn-ghost text-sm border border-steel-300"
                    disabled={sending}
                  >
                    📎 {files.length > 0 ? 'Adicionar mais' : 'Anexar'}
                  </button>
                  <button
                    onClick={sendReply}
                    disabled={sending || (!reply.trim() && files.length === 0)}
                    className="btn-primary flex-1 disabled:opacity-50 text-sm"
                  >
                    {sending
                      ? 'Enviando…'
                      : files.length > 1
                        ? `Enviar ${files.length} documentos`
                        : 'Enviar resposta'}
                  </button>
                </div>

                <p className="text-[11px] text-steel-400 text-center">
                  Aceitamos JPG, PNG, WEBP, HEIC ou PDF (máx 10 MB cada). Pode anexar quantos precisar e tirar foto direto pelo celular.
                </p>
              </div>
            )}
          </div>
        )}

        {/* Sem mensagens ainda */}
        {messages.length === 0 && status === 'pending' && !showChecklist && (
          <div className="card text-center py-8">
            <p className="text-sm text-steel-500">
              Nenhuma mensagem da nossa equipe ainda. Volte aqui regularmente — quando houver novidade, você verá nesta tela.
            </p>
          </div>
        )}

        {/* Ações */}
        <div className="card flex flex-col gap-2">
          <Link to="/" className="btn-secondary">Voltar ao início</Link>
          <button
            onClick={async () => { await signOut(); nav('/login', { replace: true }); }}
            className="btn-ghost"
          >
            Sair
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Pra cada request_documents, calcula se ela já foi "respondida".
 * Regra: tem resposta = existe ao menos uma mensagem 'reply' do USUÁRIO
 * com timestamp posterior à solicitação. Pedido de um documento específico
 * (doc_type) só fecha quando chega aquele documento.
 */
function computeRequestStates(msgs: ApprovalMessage[]): Record<string, boolean> {
  const states: Record<string, boolean> = {};
  for (const m of msgs) {
    if (m.kind !== 'request_documents') continue;
    const reqTime = new Date(m.created_at).getTime();
    const hasReply = msgs.some(r =>
      r.kind === 'reply' &&
      r.sender_role === 'user' &&
      (!m.doc_type || r.doc_type === m.doc_type) &&
      new Date(r.created_at).getTime() > reqTime
    );
    states[m.id] = hasReply;
  }
  return states;
}
