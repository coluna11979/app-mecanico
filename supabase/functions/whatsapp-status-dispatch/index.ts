// Status do WhatsApp agendado: publica os whatsapp_status_posts vencidos pelo número conectado da oficina
// (UAZAPI /send/status). Chamada pelo pg_cron a cada minuto, só quando há status na hora
// (header x-cron-secret = app_settings.wa_status_cron_secret). Deploy com verify_jwt desligado.
//
// WhatsApp desconectado ou erro da UAZAPI: tenta de novo em 5 min, até 3 vezes; passou de 3 h do horário
// marcado, desiste (status fora de hora perde o sentido) e marca a falha para a oficina ver na fila.
import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2';
import { adminClient, json, rawMessageId, uaz, uazConfig } from '../_shared/uazapi.ts';

type Post = {
  id: string; workshop_id: string; kind: 'text' | 'image' | 'video'; text: string | null;
  background_color: number | null; font: number | null; media_path: string | null; mimetype: string | null;
  scheduled_at: string; attempts: number;
};

const MAX_ATTEMPTS = 3;
const GIVE_UP_MS = 3 * 3_600_000;

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ ok: true });
  const admin = adminClient();
  const { data: sec } = await admin.from('app_settings').select('value').eq('key', 'wa_status_cron_secret').maybeSingle();
  if (!sec?.value || req.headers.get('x-cron-secret') !== sec.value) return json({ error: 'forbidden' }, 403);

  const { data: claimed, error } = await admin.rpc('wa_status_claim', { p_limit: 10 });
  if (error) return json({ ok: false, error: error.message }, 500);
  const out = { posted: 0, retry: 0, failed: 0 };
  for (const p of (claimed ?? []) as Post[]) {
    try {
      out[await publish(admin, p)]++;
    } catch (e) {
      out.failed++;
      console.error('[whatsapp-status-dispatch]', p.id, e);
      await admin.from('whatsapp_status_posts')
        .update({ status: 'failed', claimed_at: null, error: (e instanceof Error ? e.message : String(e)).slice(0, 300) }).eq('id', p.id);
    }
  }
  return json({ ok: true, ...out });
});

async function publish(admin: SupabaseClient, p: Post): Promise<'posted' | 'retry' | 'failed'> {
  const attempts = p.attempts + 1;
  const late = Date.now() - new Date(p.scheduled_at).getTime() > GIVE_UP_MS;
  const fail = async (why: string) => {
    await admin.from('whatsapp_status_posts').update({ status: 'failed', attempts, claimed_at: null, error: why }).eq('id', p.id);
    return 'failed' as const;
  };
  const retry = async (why: string) => {
    if (attempts >= MAX_ATTEMPTS || late) return fail(why);
    await admin.from('whatsapp_status_posts').update({
      status: 'scheduled', attempts, claimed_at: null, error: why,
      retry_at: new Date(Date.now() + 5 * 60_000).toISOString(),
    }).eq('id', p.id);
    return 'retry' as const;
  };

  const [{ data: secret }, { data: inst }] = await Promise.all([
    admin.from('whatsapp_instance_secrets').select('token').eq('workshop_id', p.workshop_id).maybeSingle(),
    admin.from('whatsapp_instances').select('status').eq('workshop_id', p.workshop_id).maybeSingle(),
  ]);
  // Desconectado não conta tentativa: espera reconectar até o limite de 3 h
  if (!secret || inst?.status !== 'connected') {
    if (late) return fail('WhatsApp da oficina desconectado no horário marcado');
    await admin.from('whatsapp_status_posts').update({
      status: 'scheduled', claimed_at: null, error: 'WhatsApp desconectado — esperando reconectar',
      retry_at: new Date(Date.now() + 5 * 60_000).toISOString(),
    }).eq('id', p.id);
    return 'retry';
  }

  const body: Record<string, unknown> = { type: p.kind };
  if (p.kind === 'text') {
    body.text = p.text;
    if (p.background_color) body.background_color = p.background_color;
    if (p.font != null) body.font = p.font;
  } else {
    const { data: signed, error } = await admin.storage.from('whatsapp-media').createSignedUrl(p.media_path!, 60 * 60);
    if (error || !signed) return fail('Arquivo não encontrado — envie de novo');
    body.file = signed.signedUrl;
    if (p.mimetype) body.mimetype = p.mimetype;
    if (p.text?.trim()) body.text = p.text.trim();
  }

  const r = await uaz(await uazConfig(admin), '/send/status', { token: secret.token, body });
  if (!r.ok) {
    const msg = String(r.data?.error || r.data?.message || `erro ${r.status}`).slice(0, 200);
    console.error('[whatsapp-status-dispatch] uazapi', p.id, JSON.stringify(r.data).slice(0, 300));
    return retry(msg);
  }
  await admin.from('whatsapp_status_posts').update({
    status: 'posted', attempts, claimed_at: null, error: null, posted_at: new Date().toISOString(),
    message_id: rawMessageId(r.data?.Id || r.data?.id || r.data?.messageid || r.data?.key?.id),
    audience: r.data?.debug ?? null,
  }).eq('id', p.id);
  console.log('[whatsapp-status-dispatch] ok', p.id, JSON.stringify(r.data?.debug ?? {}).slice(0, 400));
  return 'posted';
}
