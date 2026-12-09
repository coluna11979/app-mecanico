// Configurações do WhatsApp (whatsapp_settings): horário de atendimento, textos automáticos e
// avaliação do atendimento. Usado pelo whatsapp-webhook (ausência, saudação, resposta da pesquisa)
// e pelo whatsapp-send (despedida, transferência e envio da pesquisa no ✓ Concluir).
import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2';
import { rawMessageId, uaz, type UazConfig } from './uazapi.ts';

export type DayHours = { mode: 'open' | 'closed' | 'hours'; start: string; end: string };
export type WaSettings = {
  hours_enabled: boolean; hours: DayHours[];
  away_message: string; away_max: number; away_when_open: boolean;
  greeting_enabled: boolean; greeting_message: string; greeting_gap_hours: number;
  farewell_enabled: boolean; farewell_message: string;
  transfer_enabled: boolean; transfer_message: string;
  survey_enabled: boolean; survey_message: string; survey_high_min: number;
  survey_thanks_high: string; survey_ask_reason: string; survey_thanks_low: string; survey_invalid: string;
  survey_timeout_hours: number; survey_interval_hours: number;
};

export async function waSettings(admin: SupabaseClient, wid: string): Promise<WaSettings | null> {
  const { data } = await admin.from('whatsapp_settings').select('*').eq('workshop_id', wid).maybeSingle();
  return (data as WaSettings | null) ?? null;
}

const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/** Aberto agora (horário de Brasília)? Sem horário ligado = sempre aberto */
export function openNow(s: WaSettings, now = new Date()) {
  if (!s.hours_enabled) return true;
  const sp = new Date(now.toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }));
  const d = s.hours?.[sp.getDay()];
  if (!d || d.mode === 'open') return true;
  if (d.mode === 'closed') return false;
  const m = sp.getHours() * 60 + sp.getMinutes();
  const a = toMin(d.start), b = toMin(d.end);
  // Faixa que vira a noite (ex.: 18:00 às 02:00)
  return a <= b ? m >= a && m < b : m >= a || m < b;
}

type Vars = { nome?: string | null; oficina?: string | null; setor?: string | null; link_google?: string | null };

/** Troca {nome}, {oficina}, {setor}, {link_google}. Sem nome: some com ", {nome}" para não ficar "Olá, !".
 *  Sem link do Google: some o link (e o ":" antes dele). */
export function fillTemplate(text: string, vars: Vars) {
  let out = text;
  out = vars.nome ? out.replace(/\{nome\}/g, vars.nome) : out.replace(/,?\s*\{nome\}/g, '');
  out = vars.link_google ? out.replace(/\{link_google\}/g, vars.link_google) : out.replace(/:?\s*\{link_google\}/g, '');
  out = out.replace(/\{oficina\}/g, vars.oficina?.trim() || 'oficina').replace(/\{setor\}/g, vars.setor?.trim() || 'atendimento');
  return out.trim();
}

/** Primeiro nome legível ("joão silva" → "João"); número ou emoji → null */
export function firstName(name: string | null | undefined) {
  const w = String(name ?? '').trim().split(/\s+/)[0] ?? '';
  if (!/^\p{L}[\p{L}'-]*$/u.test(w) || w.length < 2) return null;
  return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
}

/** Nota de 1 a 5 numa resposta curta ("5", "nota 4", "3 😐"); senão null */
export function parseScore(text: string | null | undefined) {
  const t = String(text ?? '').trim();
  if (!t || t.length > 25) return null;
  const digits = t.match(/\d/g) ?? [];
  if (digits.length !== 1 || !/[1-5]/.test(digits[0])) return null;
  return Number(digits[0]);
}

type ChatRef = { id: string; name?: string | null; phone?: string | null; customer_id?: string | null };

/** Variáveis da conversa: primeiro nome (cadastro > contato), nome e link do Google da loja */
export async function chatVars(admin: SupabaseClient, wid: string, chat: ChatRef): Promise<Vars> {
  let nome = firstName(chat.name);
  if (chat.customer_id) {
    const { data: cu } = await admin.from('customers').select('full_name').eq('id', chat.customer_id).maybeSingle();
    nome = firstName(cu?.full_name) ?? nome;
  }
  const { data: w } = await admin.from('workshops').select('business_name, google_review_url').eq('id', wid).maybeSingle();
  return { nome, oficina: w?.business_name ?? null, link_google: w?.google_review_url ?? null };
}

/** Envia texto automático e grava no Inbox (by_agent: não conta como resposta de alguém da equipe) */
export async function sendAuto(admin: SupabaseClient, cfg: UazConfig, token: string, wid: string, chatId: string, phone: string, text: string, kind: string) {
  // Grava antes de enviar: o eco (fromMe, by_agent) liga o id a esta linha e não parece resposta da equipe
  const { data: row, error } = await admin.from('whatsapp_messages').insert({
    workshop_id: wid, chat_id: chatId, from_me: true, by_agent: true, sent_by_name: 'Mensagem automática',
    auto_kind: kind, content: text, message_type: 'text', status: 'pending', sent_at: new Date().toISOString(),
  }).select('id').single();
  if (error) throw error;
  const r = await uaz(cfg, '/send/text', { token, body: { number: phone, text } });
  const messageId = rawMessageId(r.data?.messageid || r.data?.id || r.data?.key?.id);
  const { error: upErr } = await admin.from('whatsapp_messages')
    .update({ status: r.ok ? 'sent' : 'failed', ...(messageId ? { message_id: messageId } : {}) }).eq('id', row.id);
  if (upErr?.code === '23505' && messageId) {
    await admin.from('whatsapp_messages').update({ by_agent: true, sent_by_name: 'Mensagem automática', auto_kind: kind })
      .eq('workshop_id', wid).eq('message_id', messageId);
    await admin.from('whatsapp_messages').delete().eq('id', row.id);
  }
  if (!r.ok) console.error('[whatsapp-auto] não enviou', kind, JSON.stringify(r.data).slice(0, 200));
  return r.ok;
}

/* ── Avaliação do atendimento ───────────────────────────────────────────────── */

/** ✓ Concluir: manda a pesquisa se estiver ligada, alguém da equipe respondeu e passou o intervalo */
export async function startSurvey(admin: SupabaseClient, cfg: UazConfig, token: string, wid: string, chatId: string) {
  const s = await waSettings(admin, wid);
  if (!s?.survey_enabled || !s.survey_message.trim()) return { sent: false, why: 'desligada' };
  const { data: chat } = await admin.from('whatsapp_chats').select('id, name, phone, customer_id, archived_mode')
    .eq('id', chatId).eq('workshop_id', wid).maybeSingle();
  if (!chat?.phone || chat.archived_mode === 'always') return { sent: false, why: 'conversa' };

  const { data: last } = await admin.from('whatsapp_surveys').select('asked_at, status')
    .eq('chat_id', chatId).order('asked_at', { ascending: false }).limit(1).maybeSingle();
  if (last && Date.now() - new Date(last.asked_at).getTime() < (s.survey_interval_hours || 6) * 3_600_000) {
    return { sent: false, why: 'intervalo' };
  }
  // Atendimento de verdade: resposta da equipe (sistema ou celular) depois da última pesquisa, nos últimos 7 dias
  const since = [last?.asked_at, new Date(Date.now() - 7 * 86_400_000).toISOString()].filter(Boolean).sort().pop()!;
  const { data: human } = await admin.from('whatsapp_messages').select('sent_by, sent_by_name')
    .eq('chat_id', chatId).eq('from_me', true).eq('by_agent', false).is('auto_kind', null).gte('sent_at', since)
    .order('sent_at', { ascending: false }).limit(1).maybeSingle();
  if (!human) return { sent: false, why: 'sem atendimento' };

  // Pesquisa anterior sem resposta: encerra antes de abrir outra
  await admin.from('whatsapp_surveys').update({ status: 'expired' })
    .eq('chat_id', chatId).in('status', ['pending', 'awaiting_reason']);
  const text = fillTemplate(s.survey_message, await chatVars(admin, wid, chat));
  const ok = await sendAuto(admin, cfg, token, wid, chatId, chat.phone, text, 'avaliacao');
  if (!ok) return { sent: false, why: 'whatsapp' };
  await admin.from('whatsapp_surveys').insert({
    workshop_id: wid, chat_id: chatId, attendant_id: human.sent_by ?? null,
    attendant_name: human.sent_by_name ?? 'Celular da oficina',
    expires_at: new Date(Date.now() + (s.survey_timeout_hours || 24) * 3_600_000).toISOString(),
  });
  return { sent: true };
}

/** Mensagem do cliente durante uma pesquisa aberta. true = era resposta da pesquisa (não segue para saudação/IA) */
export async function handleSurveyReply(
  admin: SupabaseClient, cfg: UazConfig, token: string, wid: string, chat: ChatRef, text: string | null,
): Promise<boolean> {
  const { data: sv } = await admin.from('whatsapp_surveys').select('id, status, expires_at, invalid_count, answered_at')
    .eq('chat_id', chat.id).in('status', ['pending', 'awaiting_reason'])
    .order('asked_at', { ascending: false }).limit(1).maybeSingle();
  if (!sv || !chat.phone) return false;
  const s = await waSettings(admin, wid);
  if (!s) return false;
  const now = Date.now();
  const note = (body: string) => admin.from('whatsapp_chat_notes').insert({ workshop_id: wid, chat_id: chat.id, body, author_name: 'Avaliação' });

  if (sv.status === 'awaiting_reason') {
    // Motivo da nota baixa: vale por 24 h depois da nota
    if (sv.answered_at && now - new Date(sv.answered_at).getTime() > 86_400_000) {
      await admin.from('whatsapp_surveys').update({ status: 'done' }).eq('id', sv.id);
      return false;
    }
    const reason = (text ?? '').trim() || '[mídia — veja na conversa]';
    await admin.from('whatsapp_surveys').update({ status: 'done', reason }).eq('id', sv.id);
    await note(`💬 Motivo da nota baixa: ${reason}`);
    if (s.survey_thanks_low.trim()) {
      await sendAuto(admin, cfg, token, wid, chat.id, chat.phone, fillTemplate(s.survey_thanks_low, await chatVars(admin, wid, chat)), 'avaliacao');
    }
    return true;   // conversa segue aberta e aguardando: a equipe precisa responder
  }

  if (now > new Date(sv.expires_at).getTime()) {
    await admin.from('whatsapp_surveys').update({ status: 'expired' }).eq('id', sv.id);
    return false;
  }

  const score = parseScore(text);
  if (score == null) {
    // Não é nota: avisa uma vez; na segunda, cancela e trata como mensagem normal
    if (sv.invalid_count >= 1 || !s.survey_invalid.trim()) {
      await admin.from('whatsapp_surveys').update({ status: 'cancelled' }).eq('id', sv.id);
      return false;
    }
    await admin.from('whatsapp_surveys').update({ invalid_count: sv.invalid_count + 1 }).eq('id', sv.id);
    await sendAuto(admin, cfg, token, wid, chat.id, chat.phone, fillTemplate(s.survey_invalid, await chatVars(admin, wid, chat)), 'avaliacao');
    return true;
  }

  const vars = await chatVars(admin, wid, chat);
  const high = score >= (s.survey_high_min || 4);
  const askReason = !high && s.survey_ask_reason.trim();
  await admin.from('whatsapp_surveys').update({
    score, answered_at: new Date().toISOString(), status: askReason ? 'awaiting_reason' : 'done',
  }).eq('id', sv.id);

  if (high) {
    await note(`⭐ Avaliou o atendimento: ${score}/5`);
    if (s.survey_thanks_high.trim()) await sendAuto(admin, cfg, token, wid, chat.id, chat.phone, fillTemplate(s.survey_thanks_high, vars), 'avaliacao');
    // A nota reabriu a conversa (gatilho de mensagem nova): volta para concluída
    await admin.from('whatsapp_chats')
      .update({ status: 'resolved', resolved_at: new Date().toISOString(), awaiting_since: null, unread_count: 0 }).eq('id', chat.id);
  } else {
    await note(`⚠️ Nota baixa no atendimento: ${score}/5 — veja o que aconteceu`);
    if (askReason) await sendAuto(admin, cfg, token, wid, chat.id, chat.phone, fillTemplate(s.survey_ask_reason, vars), 'avaliacao');
  }
  return true;
}
