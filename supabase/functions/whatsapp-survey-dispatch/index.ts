// Avaliação do atendimento: envia as pesquisas agendadas (whatsapp_surveys 'scheduled', X horas depois da OS
// concluída) pelo WhatsApp da oficina e abre a pesquisa ('pending') para o webhook ler a nota.
// Chamada pelo pg_cron a cada 5 min (header x-cron-secret = app_settings.wa_survey_cron_secret). Deploy com verify_jwt desligado.
//
// Regras: só no horário de atendimento da loja (Configurações do WhatsApp; sem horário ligado, seg–sáb 8h–20h),
// OS ainda concluída, cliente com telefone e sem pedido de não contato, agente de CS desligado (senão ele já pede).
import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2';
import { adminClient, json, toWhatsAppNumber, uazConfig } from '../_shared/uazapi.ts';
import { chatVars, fillTemplate, openNow, sendAuto, waSettings, type WaSettings } from '../_shared/whatsappAuto.ts';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Pode mandar agora? Horário da loja ou, sem ele, seg–sáb 8h–20h (Brasília) */
function canSendNow(s: WaSettings) {
  if (s.hours_enabled) return openNow(s);
  const p = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', hour: 'numeric', hourCycle: 'h23', weekday: 'short' }).formatToParts(new Date());
  const hour = Number(p.find((x) => x.type === 'hour')!.value);
  return p.find((x) => x.type === 'weekday')!.value !== 'Sun' && hour >= 8 && hour < 20;
}

type Row = { id: string; workshop_id: string; service_order_id: string; customer_id: string; send_at: string };

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ ok: true });
  const admin = adminClient();
  const { data: sec } = await admin.from('app_settings').select('value').eq('key', 'wa_survey_cron_secret').maybeSingle();
  if (!sec?.value || req.headers.get('x-cron-secret') !== sec.value) return json({ error: 'forbidden' }, 403);

  const { data: claimed, error } = await admin.rpc('wa_survey_claim', { p_limit: 15 });
  if (error) return json({ ok: false, error: error.message }, 500);
  const out = { sent: 0, skipped: 0, deferred: 0, failed: 0 };
  for (const m of (claimed ?? []) as Row[]) {
    try {
      const r = await processOne(admin, m);
      out[r]++;
      if (r === 'sent') await sleep(3000 + Math.floor(Math.random() * 3000));
    } catch (e) {
      out.failed++;
      console.error('[whatsapp-survey-dispatch]', m.id, e);
      await admin.from('whatsapp_surveys').update({ status: 'skipped', detail: (e instanceof Error ? e.message : String(e)).slice(0, 300) }).eq('id', m.id);
    }
  }
  return json({ ok: true, ...out });
});

async function processOne(admin: SupabaseClient, m: Row): Promise<'sent' | 'skipped' | 'deferred' | 'failed'> {
  const skip = async (detail: string) => { await admin.from('whatsapp_surveys').update({ status: 'skipped', detail }).eq('id', m.id); return 'skipped' as const; };
  const defer = async (minutes: number) => {
    await admin.from('whatsapp_surveys').update({ status: 'scheduled', claimed_at: null, send_at: new Date(Date.now() + minutes * 60_000).toISOString() }).eq('id', m.id);
    return 'deferred' as const;
  };

  const s = await waSettings(admin, m.workshop_id);
  if (!s?.survey_enabled || !s.survey_message.trim()) return skip('avaliacao_desligada');
  const [{ data: os }, { data: cust }, { data: cs }] = await Promise.all([
    admin.from('service_orders').select('status').eq('id', m.service_order_id).maybeSingle(),
    admin.from('customers').select('full_name, phone, contact_opt_out').eq('id', m.customer_id).maybeSingle(),
    admin.from('ai_agents').select('enabled').eq('workshop_id', m.workshop_id).eq('template', 'cs').maybeSingle(),
  ]);
  if (os?.status !== 'completed') return skip('os_reaberta_ou_cancelada');
  if (!cust?.phone || cust.contact_opt_out) return skip('cliente_sem_telefone_ou_sem_contato');
  if (cs?.enabled) return skip('agente_cs_ligado');

  // Passou de 2 dias esperando (loja fechada, WhatsApp fora): perdeu o momento
  const ageMs = Date.now() - new Date(m.send_at).getTime();
  if (ageMs > 48 * 3_600_000) return skip('perdeu_o_momento');
  if (!canSendNow(s)) return defer(30);

  const [{ data: secret }, { data: inst }] = await Promise.all([
    admin.from('whatsapp_instance_secrets').select('token').eq('workshop_id', m.workshop_id).maybeSingle(),
    admin.from('whatsapp_instances').select('status').eq('workshop_id', m.workshop_id).maybeSingle(),
  ]);
  if (!secret || inst?.status !== 'connected') return defer(30);

  // Conversa do cliente (cria se não existir)
  const phone = toWhatsAppNumber(cust.phone);
  if (phone.length < 12) return skip('telefone_invalido');
  const jid = `${phone}@s.whatsapp.net`;
  let chat: { id: string; name: string | null; phone: string; customer_id: string | null; archived_mode: string | null } | null = null;
  const { data: found } = await admin.from('whatsapp_chats').select('id, name, phone, customer_id, archived_mode')
    .eq('workshop_id', m.workshop_id).or(`remote_jid.eq.${jid},phone.eq.${phone}`).limit(1).maybeSingle();
  if (found) chat = found;
  else {
    const { data: created, error } = await admin.from('whatsapp_chats')
      .insert({ workshop_id: m.workshop_id, remote_jid: jid, phone, name: cust.full_name, customer_id: m.customer_id })
      .select('id, name, phone, customer_id, archived_mode').single();
    if (error) throw error;
    chat = created;
  }
  if (chat!.archived_mode === 'always') return skip('arquivado_nao_e_cliente');

  // Pesquisa aberta anterior: encerra antes de abrir esta
  await admin.from('whatsapp_surveys').update({ status: 'expired' })
    .eq('chat_id', chat!.id).in('status', ['pending', 'awaiting_reason']);
  const text = fillTemplate(s.survey_message, await chatVars(admin, m.workshop_id, { ...chat!, customer_id: chat!.customer_id ?? m.customer_id }));
  const ok = await sendAuto(admin, await uazConfig(admin), secret.token, m.workshop_id, chat!.id, chat!.phone, text, 'avaliacao');
  if (!ok) return defer(30);

  await admin.from('whatsapp_surveys').update({
    status: 'pending', chat_id: chat!.id, asked_at: new Date().toISOString(), claimed_at: null, detail: null,
    expires_at: new Date(Date.now() + (s.survey_timeout_hours || 24) * 3_600_000).toISOString(),
  }).eq('id', m.id);
  return 'sent';
}
