// Em que ponto da fila de aprovação o cadastro está. Uma regra só para todas as telas do admin:
// profiles.status guarda o básico; "aguardando documentação/aprovação" saem dos documentos e do histórico.
import { supabase } from '@/lib/supabase';
import { fetchAll } from '@/lib/fetchAll';
import { toast } from '@/components/ui/Toast';
import { summarizeDocs, type DocsSummary } from '@/lib/signupDocuments';
import type { ApprovalMessage, ProfileStatus } from '@/types/database';

export type QueueStatus = ProfileStatus | 'awaiting_docs' | 'complete';

/** Mudanças internas da fila: não avisam a pessoa. O texto fica no histórico e diz em que aba o cadastro está. */
export type QueueMove = 'pending' | 'under_review' | 'awaiting_docs' | 'complete';
export const MOVE_NOTE: Record<QueueMove, string> = {
  pending:       'cadastro reaberto como pendente',
  under_review:  'cadastro marcado como em análise',
  awaiting_docs: 'cadastro marcado como aguardando documentação',
  complete:      'cadastro marcado como aguardando aprovação',
};

/** Filtro de situação das listas (Mecânicos, Oficinas, Por região), na ordem do caminho do cadastro */
export const QUEUE_FILTERS: { key: QueueStatus; label: string }[] = [
  { key: 'approved',        label: 'Aprovados' },
  { key: 'pending',         label: 'Novos' },
  { key: 'under_review',    label: 'Em análise' },
  { key: 'awaiting_docs',   label: 'Aguardando documentação' },
  { key: 'complete',        label: 'Aguardando aprovação' },
  { key: 'awaiting_region', label: 'Aguardando região' },
  { key: 'rejected',        label: 'Rejeitados' },
];

type Person = { id: string; role: string; status: ProfileStatus };

/** Todos os documentos enviados = aguardando aprovação. Senão vale o último movimento: pedir documento ou marcar. */
export function queueStatusOf(p: Person, msgs: ApprovalMessage[], docs: DocsSummary): QueueStatus {
  if (p.status !== 'pending' && p.status !== 'under_review') return p.status;
  if (docs.complete) return 'complete';
  if (p.status === 'pending') return 'pending';
  let move: QueueStatus = 'under_review';
  for (const m of msgs) {
    if (m.sender_role !== 'admin') continue;
    if (m.kind === 'request_documents') move = 'awaiting_docs';
    else if (m.kind === 'note') {
      if (m.content === MOVE_NOTE.awaiting_docs) move = 'awaiting_docs';
      else if (m.content === MOVE_NOTE.complete) move = 'complete';
      else if (m.content === MOVE_NOTE.under_review || m.content === MOVE_NOTE.pending) move = 'under_review';
    }
  }
  return move;
}

/** Situação na fila e resumo dos documentos de cada perfil */
export async function loadQueue(people: Person[]): Promise<{ queue: Record<string, QueueStatus>; docs: Record<string, DocsSummary> }> {
  const byId = new Map(people.map(p => [p.id, p]));
  const ids = [...byId.keys()];
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += 80) chunks.push(ids.slice(i, i + 80)); // ids vão no endereço da consulta
  const parts = await Promise.all(chunks.map(c => fetchAll<ApprovalMessage>((from, to) => supabase
    .from('approval_messages')
    .select('id, profile_id, doc_type, sender_role, kind, content, attachment_path, created_at')
    .in('profile_id', c)
    .or('doc_type.not.is.null,and(sender_role.eq.admin,kind.in.(request_documents,note))')
    .order('created_at').order('id').range(from, to) as unknown as PromiseLike<{ data: ApprovalMessage[] | null; error: unknown }>)));
  if (parts.some(p => p.error)) toast.error('Não foi possível ler os documentos dos cadastros. A situação pode estar incompleta; atualize a página.');

  const msgs: Record<string, ApprovalMessage[]> = {};
  for (const m of parts.flatMap(p => p.data)) (msgs[m.profile_id] ??= []).push(m);
  const queue: Record<string, QueueStatus> = {};
  const docs: Record<string, DocsSummary> = {};
  for (const p of byId.values()) {
    const mine = msgs[p.id] ?? [];
    docs[p.id] = summarizeDocs(p.role === 'workshop' ? 'workshop' : 'mechanic', mine.filter(m => m.doc_type));
    queue[p.id] = queueStatusOf(p, mine, docs[p.id]);
  }
  return { queue, docs };
}
