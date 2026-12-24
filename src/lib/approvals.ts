import { create } from 'zustand';
import { supabase } from '@/lib/supabase';
import { fmtBRL, fmtPhone, osNumber, waNumber } from '@/components/os/osHelpers';
import { inboxCall } from '@/lib/inbox';
import { firstName } from '@/lib/whatsappSettings';
import { reviewText } from '@/lib/reviewText';
import { carName } from '@/lib/inboxDeals';

/* ── "Aguardando sua aprovação" ───────────────────────────────────────────────
   Mensagens que o sistema PREPARA com o que já existe no banco; só saem quando alguém aprova:
   · retorno marcado na conversa que venceu;
   · orçamento enviado há 2+ dias sem resposta e sem conversa recente;
   · pedido de avaliação no Google (fila review_requests, criada quando a OS é concluída e quitada). */

export type ApprovalKind = 'retorno' | 'orcamento' | 'avaliacao';
export type Approval = {
  key: string; kind: ApprovalKind; refId: string;
  name: string; phone: string; customerId: string | null; chatId: string | null;
  /** Por que está na fila */
  why: string; text: string;
};

const QUOTE_WAIT_DAYS = 2;
const QUOTE_MAX_DAYS = 60;
const DAY = 86400000;

/** Orçamento dispensado: volta depois de 7 dias (guardado neste aparelho) */
const LS_SKIP = 'inbox_quote_skip';
const readSkips = (): Record<string, number> => { try { return JSON.parse(localStorage.getItem(LS_SKIP) ?? '{}'); } catch { return {}; } };
function skipQuote(id: string) {
  const now = Date.now();
  const keep = Object.fromEntries(Object.entries(readSkips()).filter(([, until]) => until > now));
  try { localStorage.setItem(LS_SKIP, JSON.stringify({ ...keep, [id]: now + 7 * DAY })); } catch { /* sem localStorage */ }
}

type Person = { id: string; full_name: string; phone: string | null; contact_opt_out: boolean | null } | null;
export type ApprovalScope = { workshopId: string; shop: string; reviewLink: string | null; hasOs: boolean; hasReviews: boolean };

export async function loadApprovals(s: ApprovalScope): Promise<Approval[]> {
  const now = Date.now();
  const iso = (t: number) => new Date(t).toISOString();
  const endToday = new Date(); endToday.setHours(23, 59, 59, 999);
  const none = Promise.resolve({ data: [], error: null });
  const [f, q, r] = await Promise.all([
    supabase.from('whatsapp_chats').select('id, name, phone, customer_id, follow_up_at, follow_up_note, customer:customers(id, full_name)')
      .eq('workshop_id', s.workshopId).is('archived_at', null).lte('follow_up_at', endToday.toISOString()).order('follow_up_at').limit(100),
    s.hasOs ? supabase.from('service_orders')
      .select('id, number, price, approval_requested_at, customer:customers(id, full_name, phone, contact_opt_out), vehicle:vehicles(make, model)')
      .eq('workshop_id', s.workshopId).eq('status', 'awaiting_approval')
      .gte('approval_requested_at', iso(now - QUOTE_MAX_DAYS * DAY)).lte('approval_requested_at', iso(now - QUOTE_WAIT_DAYS * DAY))
      .order('approval_requested_at', { ascending: false }).limit(100) : none,
    // Sem o link do Google cadastrado não há o que mandar
    s.hasReviews && s.reviewLink ? supabase.from('review_requests')
      .select('id, created_at, customer:customers(id, full_name, phone, contact_opt_out), os:service_orders(number, title, vehicle:vehicles(make, model))')
      .eq('workshop_id', s.workshopId).eq('status', 'pending').order('created_at', { ascending: false }).limit(100) : none,
  ]);
  const err = f.error ?? q.error ?? r.error;
  if (err) throw new Error(err.message);

  type F = { id: string; name: string | null; phone: string; customer_id: string | null; follow_up_note: string | null; customer: { id: string; full_name: string } | null };
  type Q = { id: string; number: number | null; price: number | null; approval_requested_at: string; customer: Person; vehicle: { make: string | null; model: string | null } | null };
  type R = { id: string; customer: Person; os: { number: number | null; title: string; vehicle: { make: string | null; model: string | null } | null } | null };

  const hi = (n: string | null | undefined) => { const x = firstName(n ?? ''); return `Olá${x ? `, ${x}` : ''}! Aqui é da ${s.shop}.`; };
  const follow = (f.data as unknown as F[]).map<Approval>(c => {
    const name = c.customer?.full_name ?? c.name ?? fmtPhone(c.phone);
    return {
      key: `retorno:${c.id}`, kind: 'retorno', refId: c.id, name, phone: c.phone, customerId: c.customer_id, chatId: c.id,
      why: c.follow_up_note ? `Retorno marcado: ${c.follow_up_note}` : 'Retorno marcado para hoje ou antes',
      text: `${hi(name)} Passando para dar o retorno que combinamos. Podemos conversar por aqui?`,
    };
  });

  // Quem já conversou nos últimos 2 dias não precisa de cobrança; e um cartão por cliente
  const seen = new Set(follow.map(a => a.customerId).filter(Boolean));
  const skips = readSkips();
  const quotes = (q.data as unknown as Q[]).filter(o => o.customer && !o.customer.contact_opt_out && waNumber(o.customer.phone) && !(skips[o.id] > now));
  const talking = new Set<string>();
  if (quotes.length) {
    const { data, error } = await supabase.from('whatsapp_chats').select('customer_id, last_message_at').eq('workshop_id', s.workshopId)
      .in('customer_id', quotes.map(o => o.customer!.id)).gte('last_message_at', iso(now - QUOTE_WAIT_DAYS * DAY));
    if (error) throw new Error(error.message);
    (data ?? []).forEach(c => talking.add(c.customer_id as string));
  }
  const quoteItems: Approval[] = [];
  for (const o of quotes) {
    const c = o.customer!;
    if (seen.has(c.id) || talking.has(c.id)) continue;
    seen.add(c.id);
    const days = Math.floor((now - new Date(o.approval_requested_at).getTime()) / DAY);
    const car = carName(o.vehicle);
    quoteItems.push({
      key: `orcamento:${o.id}`, kind: 'orcamento', refId: o.id, name: c.full_name, phone: c.phone!, customerId: c.id, chatId: null,
      why: `Orçamento da OS ${osNumber(o)} (${fmtBRL(o.price)}) sem resposta há ${days} dias`,
      text: `${hi(c.full_name)} Conseguiu ver o orçamento${car ? ` do ${car}` : ''} no valor de ${fmtBRL(o.price)}? É só responder SIM para aprovar ou me chamar se tiver dúvida.`,
    });
  }

  const reviews = (r.data as unknown as R[]).filter(x => x.customer && !x.customer.contact_opt_out && waNumber(x.customer.phone)).map<Approval>(x => ({
    key: `avaliacao:${x.id}`, kind: 'avaliacao', refId: x.id, name: x.customer!.full_name, phone: x.customer!.phone!, customerId: x.customer!.id, chatId: null,
    why: `Serviço concluído e pago${x.os ? `: ${x.os.title}` : ''}`,
    text: reviewText({ nome: firstName(x.customer!.full_name), oficina: s.shop, carro: carName(x.os?.vehicle), link: s.reviewLink! }),
  }));
  return [...follow, ...quoteItems, ...reviews];
}

/** Ainda está na fila? (outra pessoa pode ter enviado em outro aparelho) */
async function stillPending(a: Approval) {
  const { data, error } = a.kind === 'avaliacao'
    ? await supabase.from('review_requests').select('id').eq('id', a.refId).eq('status', 'pending').maybeSingle()
    : a.kind === 'retorno'
      ? await supabase.from('whatsapp_chats').select('id').eq('id', a.refId).not('follow_up_at', 'is', null).maybeSingle()
      : await supabase.from('service_orders').select('id').eq('id', a.refId).eq('status', 'awaiting_approval').maybeSingle();
  if (error) throw new Error(error.message);
  return !!data;
}

/** Tira da fila (enviado ou dispensado). Devolve a mensagem de erro, se houver */
async function close(a: Approval, sent: boolean): Promise<string | null> {
  const now = new Date().toISOString();
  if (a.kind === 'orcamento') { skipQuote(a.refId); }
  if (a.kind === 'retorno') {
    const { error } = await supabase.from('whatsapp_chats').update({ follow_up_at: null, follow_up_note: null, follow_up_by: null }).eq('id', a.refId);
    if (error) return error.message;
  }
  if (a.kind === 'avaliacao') {
    const { data: { user } } = await supabase.auth.getUser();
    const { error } = await supabase.from('review_requests')
      .update({ status: sent ? 'sent' : 'skipped', sent_at: sent ? now : null, sent_by: user?.id ?? null }).eq('id', a.refId);
    if (error) return error.message;
  }
  if (sent && a.customerId) await supabase.from('customers').update({ last_contacted_at: now }).eq('id', a.customerId);
  return null;
}

/** Aprovar: confere se ainda está na fila, envia pelo número da oficina e só então tira da fila */
export async function approve(a: Approval, text: string, workshopId: string): Promise<{ sent: boolean; warning?: string }> {
  if (!(await stillPending(a))) return { sent: false, warning: 'Esta mensagem já foi resolvida em outro aparelho.' };
  await inboxCall('whatsapp-send', a.chatId
    ? { workshop_id: workshopId, chat_id: a.chatId, text }
    : { workshop_id: workshopId, phone: waNumber(a.phone), customer_id: a.customerId, name: a.name, text });
  const err = await close(a, true);
  return { sent: true, warning: err ? 'A mensagem foi enviada, mas não saiu da fila. Não aprove de novo.' : undefined };
}
export const dismiss = (a: Approval) => close(a, false);

/* ── Fila compartilhada (menu + tela): evita buscar de novo a cada troca de página ── */
type Store = {
  workshopId: string | null; items: Approval[] | null; error: string | null; at: number;
  load: (s: ApprovalScope, force?: boolean) => Promise<void>;
  remove: (key: string) => void;
};
export const useApprovals = create<Store>((set, get) => ({
  workshopId: null, items: null, error: null, at: 0,
  async load(s, force = false) {
    if (get().workshopId !== s.workshopId) set({ workshopId: s.workshopId, items: null, error: null, at: 0 });
    if (!force && Date.now() - get().at < 120000) return;
    set({ at: Date.now() });
    try {
      const items = await loadApprovals(s);
      if (get().workshopId === s.workshopId) set({ items, error: null });
    } catch (e) {
      if (get().workshopId === s.workshopId) set({ error: e instanceof Error ? e.message : 'Falha ao carregar', at: 0 });
    }
  },
  remove: key => set(s => ({ items: s.items?.filter(i => i.key !== key) ?? null })),
}));
