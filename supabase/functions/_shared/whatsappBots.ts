// Bots de anúncio (whatsapp_ad_bots): recepcionam quem chega pelo anúncio com a mensagem pronta e seguem
// o fluxo desenhado no editor (flowEngine.ts — o mesmo motor do 🧪 Testar). Bot sem desenho vira o fluxo
// simples (boas-vindas → pergunta → equipe). No fim, a conversa vai para a equipe no setor do bloco
// "Passar para a equipe", com a origem e as respostas anotadas. Não vendem. Chamado pelo whatsapp-webhook.
import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2';
import type { UazConfig } from './uazapi.ts';
import { chatVars, openNow, sendAuto, waSettings } from './whatsappAuto.ts';
import { answerFlow, containsAll, flowFromSimple, flowSummary, startFlow, type Flow, type FlowStep } from './flowEngine.ts';

/** A palavra-chave bate quando todas as palavras dela estão na mensagem (em qualquer ordem) */
export const keywordMatches = (keyword: string, text: string) => containsAll(keyword, text);

type Bot = {
  id: string; name: string; keywords: string[]; welcome_message: string; question: string | null;
  buttons: string[]; closing_message: string; sector_id: string | null; valid_until: string | null; flow: Flow | null;
};
const BOT_SEL = 'id, name, keywords, welcome_message, question, buttons, closing_message, sector_id, valid_until, flow';

export function pickBot<T extends { keywords: string[] }>(bots: T[], text: string): T | null {
  return bots.find((b) => b.keywords.some((k) => keywordMatches(k, text))) ?? null;
}

const flowOf = (b: Bot): Flow => (b.flow?.nodes?.length ? b.flow : flowFromSimple(b));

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

  // 1) Cliente respondendo uma etapa do bot
  const { data: ses } = await admin.from('whatsapp_bot_sessions').select('id, bot_id, bot_name, started_at, node_id, vars, invalid_count')
    .eq('chat_id', chat.id).eq('status', 'awaiting_answer').order('started_at', { ascending: false }).limit(1).maybeSingle();
  if (ses) {
    const { data: human } = await admin.from('whatsapp_messages').select('id')
      .eq('chat_id', chat.id).eq('from_me', true).eq('by_agent', false).gte('sent_at', ses.started_at).limit(1).maybeSingle();
    const old = Date.now() - new Date(ses.started_at).getTime() > 6 * HOUR;
    const { data: bot } = ses.bot_id ? await admin.from('whatsapp_ad_bots').select(BOT_SEL).eq('id', ses.bot_id).maybeSingle() : { data: null };
    if (human || old || !bot) {
      // Alguém da equipe assumiu, o cliente sumiu ou o bot foi apagado: o bot sai sem responder
      await admin.from('whatsapp_bot_sessions').update({ status: human ? 'cancelled' : 'expired', finished_at: new Date().toISOString() }).eq('id', ses.id);
      return false;
    }
    const flow = flowOf(bot as Bot);
    const step = answerFlow(flow, { nodeId: ses.node_id ?? 'ask', vars: (ses.vars ?? {}) as Record<string, string>, invalid: ses.invalid_count ?? 0 }, text ?? '');
    await run(admin, cfg, token, wid, chat, bot as Bot, flow, ses.id, ses.bot_name, step);
    return true;
  }

  // 2) Mensagem nova com a palavra-chave do anúncio
  if (!text?.trim() || chat.archived_mode === 'always') return false;
  const { data: bots } = await admin.from('whatsapp_ad_bots').select(BOT_SEL)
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

  const flow = flowOf(bot);
  const vars = await chatVars(admin, wid, chat);
  const step = startFlow(flow, { ...(vars.nome ? { nome: vars.nome } : {}), oficina: vars.oficina ?? 'oficina' });

  // Sessão antes de mandar: se o cliente responder rápido, o webhook já acha a etapa aberta
  const { data: created } = await admin.from('whatsapp_bot_sessions').insert({
    workshop_id: wid, chat_id: chat.id, bot_id: bot.id, bot_name: bot.name, status: 'awaiting_answer',
    node_id: step.state.nodeId, vars: step.state.vars,
  }).select('id').single();

  // Origem: quem pegar a conversa já sabe de onde veio
  if (!chat.source || chat.source === 'anuncio') {
    await admin.from('whatsapp_chats').update({ source: 'anuncio', source_at: new Date().toISOString(), source_label: bot.name }).eq('id', chat.id);
  }
  await note(admin, wid, chat.id, `📣 Veio do anúncio: ${bot.name}`);
  await run(admin, cfg, token, wid, chat, bot, flow, created!.id, bot.name, step);
  return true;
}

const note = (admin: SupabaseClient, wid: string, chatId: string, body: string) =>
  admin.from('whatsapp_chat_notes').insert({ workshop_id: wid, chat_id: chatId, body, author_name: 'Bot de anúncio' });

/** Manda o que a etapa pediu e grava onde o cliente parou; no fim, entrega para a equipe */
async function run(
  admin: SupabaseClient, cfg: UazConfig, token: string, wid: string, chat: BotChat,
  bot: Bot, flow: Flow, sessionId: string, botName: string, step: FlowStep,
) {
  const sends = [...step.sends];
  // Loja fechada: no lugar do "em instantes alguém te atende", vai a mensagem de ausência
  if (step.status === 'handoff') {
    const s = await waSettings(admin, wid);
    if (s?.hours_enabled && !openNow(s) && s.away_message.trim()) {
      const vars = await chatVars(admin, wid, chat);
      const away = s.away_message.replace(/,?\s*\{nome\}/g, vars.nome ? `, ${vars.nome}` : '').replace(/\{oficina\}/g, vars.oficina ?? 'oficina');
      if (step.reason === 'transfer' && sends.length) sends[sends.length - 1] = { text: away.trim() };
      else sends.push({ text: away.trim() });
    }
  }
  for (const m of sends) {
    await sendAuto(admin, cfg, token, wid, chat.id, chat.phone!, m.text, 'bot', { buttons: m.buttons });
  }

  if (step.status === 'waiting') {
    await admin.from('whatsapp_bot_sessions').update({ node_id: step.state.nodeId, vars: step.state.vars, invalid_count: step.state.invalid }).eq('id', sessionId);
    return;
  }

  const summary = flowSummary(flow, step.state.vars);
  await admin.from('whatsapp_bot_sessions').update({
    status: 'done', finished_at: new Date().toISOString(), node_id: step.state.nodeId, vars: step.state.vars,
    invalid_count: step.state.invalid, answer: summary.slice(0, 500) || null,
  }).eq('id', sessionId);

  // Setor do bloco "Passar para a equipe" (ou o do bot simples)
  const sectorId = step.sectorId ?? (bot.flow ? null : bot.sector_id);
  let sectorName: string | null = null;
  if (sectorId && sectorId !== chat.sector_id) {
    const { data: sec } = await admin.from('whatsapp_sectors').select('name, active').eq('id', sectorId).maybeSingle();
    if (sec?.active) {
      await admin.from('whatsapp_chats').update({ sector_id: sectorId }).eq('id', chat.id);
      sectorName = sec.name;
    }
  }
  const why = step.reason === 'invalid' ? ' · não escolheu uma opção, a equipe continua' : '';
  await note(admin, wid, chat.id, `📣 ${botName}${summary ? ` · ${summary}` : ''}${sectorName ? ` · foi para ${sectorName}` : ''}${why}`);
}
