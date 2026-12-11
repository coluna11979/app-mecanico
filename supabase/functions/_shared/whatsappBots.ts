// Bots de anúncio (whatsapp_ad_bots): recepcionam quem chega pelo anúncio com a mensagem pronta.
// Boas-vindas → pergunta opcional (com ou sem botões) → agradecimento → equipe, no setor escolhido,
// com a origem marcada na conversa. Não vendem nem agendam. Chamado pelo whatsapp-webhook.
import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2';
import type { UazConfig } from './uazapi.ts';
import { chatVars, fillTemplate, openNow, sendAuto, waSettings } from './whatsappAuto.ts';

/** Palavras do texto sem acento/maiúscula/pontuação. "175/60 R14" → {175, 60, r14, 14} */
export function tokens(s: string) {
  const out = new Set<string>();
  const norm = s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  for (const t of norm.split(' ')) {
    if (!t) continue;
    out.add(t);
    const aro = /^r(\d{2})$/.exec(t);          // aro do pneu: "r14" também vale "14"
    if (aro) out.add(aro[1]);
  }
  return out;
}

/** A palavra-chave bate quando todas as palavras dela estão na mensagem (em qualquer ordem) */
export function keywordMatches(keyword: string, text: string | Set<string>) {
  const want = [...tokens(keyword)];
  if (!want.length) return false;
  const have = typeof text === 'string' ? tokens(text) : text;
  return want.every((w) => have.has(w));
}

type Bot = {
  id: string; name: string; keywords: string[]; welcome_message: string; question: string | null;
  buttons: string[]; closing_message: string; sector_id: string | null; valid_until: string | null;
};

export function pickBot<T extends Pick<Bot, 'keywords'>>(bots: T[], text: string): T | null {
  const have = tokens(text);
  return bots.find((b) => b.keywords.some((k) => keywordMatches(k, have))) ?? null;
}

type BotChat = {
  id: string; name?: string | null; phone?: string | null; customer_id?: string | null;
  sector_id?: string | null; source?: string | null; archived_mode?: string | null;
};

const HOUR = 3_600_000;
const todaySP = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());

/** true = o bot cuidou da mensagem (a Recepção/IA e a saudação não respondem) */
export async function handleAdBot(
  admin: SupabaseClient, cfg: UazConfig, token: string, wid: string, chat: BotChat, text: string | null,
): Promise<boolean> {
  if (!chat.phone) return false;
  const note = (body: string) => admin.from('whatsapp_chat_notes').insert({ workshop_id: wid, chat_id: chat.id, body, author_name: 'Bot de anúncio' });

  // 1) Cliente respondendo a pergunta do bot
  const { data: ses } = await admin.from('whatsapp_bot_sessions').select('id, bot_id, bot_name, started_at')
    .eq('chat_id', chat.id).eq('status', 'awaiting_answer').order('started_at', { ascending: false }).limit(1).maybeSingle();
  if (ses) {
    const { data: human } = await admin.from('whatsapp_messages').select('id')
      .eq('chat_id', chat.id).eq('from_me', true).eq('by_agent', false).gte('sent_at', ses.started_at).limit(1).maybeSingle();
    const old = Date.now() - new Date(ses.started_at).getTime() > 6 * HOUR;
    if (human || old) {
      // Alguém da equipe já assumiu (ou o cliente sumiu): o bot sai sem responder
      await admin.from('whatsapp_bot_sessions').update({ status: human ? 'cancelled' : 'expired', finished_at: new Date().toISOString() }).eq('id', ses.id);
      return false;
    }
    const { data: bot } = await admin.from('whatsapp_ad_bots').select('question, buttons, closing_message').eq('id', ses.bot_id).maybeSingle();
    let answer = (text ?? '').trim() || '[foto/áudio — veja na conversa]';
    const n = /^\s*([1-3])\s*$/.exec(answer);
    if (n && bot?.buttons?.[Number(n[1]) - 1]) answer = bot.buttons[Number(n[1]) - 1];
    await admin.from('whatsapp_bot_sessions').update({ status: 'done', answer: answer.slice(0, 500), finished_at: new Date().toISOString() }).eq('id', ses.id);
    await note(`📣 ${ses.bot_name} · ${bot?.question?.trim() || 'Resposta'} → ${answer.slice(0, 300)}`);
    await sendClosing(admin, cfg, token, wid, chat, bot?.closing_message ?? '');
    return true;
  }

  // 2) Mensagem nova com a palavra-chave do anúncio
  if (!text?.trim() || chat.archived_mode === 'always') return false;
  const { data: bots } = await admin.from('whatsapp_ad_bots')
    .select('id, name, keywords, welcome_message, question, buttons, closing_message, sector_id, valid_until')
    .eq('workshop_id', wid).eq('enabled', true).order('position').order('created_at');
  const today = todaySP();
  const bot = pickBot(((bots ?? []) as Bot[]).filter((b) => !b.valid_until || b.valid_until >= today), text);
  if (!bot) return false;

  // Equipe conversando com o cliente nas últimas 12 h: não interrompe
  const since = new Date(Date.now() - 12 * HOUR).toISOString();
  const { data: human } = await admin.from('whatsapp_messages').select('id')
    .eq('chat_id', chat.id).eq('from_me', true).eq('by_agent', false).gte('sent_at', since).limit(1).maybeSingle();
  if (human) return false;
  // Mesmo bot já recepcionou esta conversa há pouco (cliente mandou a mensagem do anúncio de novo)
  const { data: recent } = await admin.from('whatsapp_bot_sessions').select('id')
    .eq('chat_id', chat.id).eq('bot_id', bot.id).gte('started_at', since).limit(1).maybeSingle();
  if (recent) return false;

  const hasQuestion = !!bot.question?.trim();
  // Sessão antes de mandar: se o cliente responder rápido, o webhook já acha a pergunta aberta
  await admin.from('whatsapp_bot_sessions').insert({
    workshop_id: wid, chat_id: chat.id, bot_id: bot.id, bot_name: bot.name,
    status: hasQuestion ? 'awaiting_answer' : 'done', finished_at: hasQuestion ? null : new Date().toISOString(),
  });

  // Origem + setor: quem pegar a conversa já sabe de onde veio
  const patch: Record<string, unknown> = {};
  if (!chat.source || chat.source === 'anuncio') Object.assign(patch, { source: 'anuncio', source_at: new Date().toISOString(), source_label: bot.name });
  let sectorName: string | null = null;
  if (bot.sector_id && bot.sector_id !== chat.sector_id) {
    const { data: sec } = await admin.from('whatsapp_sectors').select('name, active').eq('id', bot.sector_id).maybeSingle();
    if (sec?.active) { patch.sector_id = bot.sector_id; sectorName = sec.name; }
  }
  if (Object.keys(patch).length) await admin.from('whatsapp_chats').update(patch).eq('id', chat.id);
  await note(`📣 Veio do anúncio: ${bot.name}${sectorName ? ` · foi para ${sectorName}` : ''}`);

  const vars = await chatVars(admin, wid, chat);
  if (bot.welcome_message.trim()) {
    await sendAuto(admin, cfg, token, wid, chat.id, chat.phone, fillTemplate(bot.welcome_message, vars), 'bot');
  }
  if (hasQuestion) {
    await sendAuto(admin, cfg, token, wid, chat.id, chat.phone, fillTemplate(bot.question!, vars), 'bot', { buttons: bot.buttons });
  } else {
    await sendClosing(admin, cfg, token, wid, chat, bot.closing_message);
  }
  return true;
}

/** Agradecimento final; com a loja fechada (horário ligado), manda a mensagem de ausência no lugar */
async function sendClosing(admin: SupabaseClient, cfg: UazConfig, token: string, wid: string, chat: BotChat, closing: string) {
  const s = await waSettings(admin, wid);
  const closed = !!s && s.hours_enabled && !openNow(s);
  const template = closed && s!.away_message.trim() ? s!.away_message : closing;
  if (!template.trim()) return;
  await sendAuto(admin, cfg, token, wid, chat.id, chat.phone!, fillTemplate(template, await chatVars(admin, wid, chat)), closed ? 'ausencia' : 'bot');
}
