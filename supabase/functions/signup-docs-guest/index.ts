// "Envie seus documentos" sem login: quem fez o pré-cadastro e parou nos documentos abre o link
// (o robô do WhatsApp manda mecanicoapp.com.br/cadastro/documentos), digita o e-mail do cadastro
// e envia os arquivos na hora, sem senha.
// Só envia: nunca devolve arquivo, nome de arquivo nem dado do cadastro — só o que falta mandar.
// Vale só para cadastro de mecânico/oficina que ainda espera documento (pendente ou em análise).
// verify_jwt = false: quem chama não está logado.
//
// POST JSON { email }                                 → situação dos documentos
// POST multipart { email, doc_type, file }            → envia um documento e devolve a situação
import { createClient, type SupabaseClient } from 'jsr:@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const BUCKET = 'approval-attachments';
const MAX_SIZE = 10 * 1024 * 1024; // mesmo limite do bucket e do app
const EXTS = ['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif', 'gif', 'pdf'];
const UPLOADS_PER_HOUR = 30; // segura envio em massa no mesmo cadastro
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Aprovado, recusado e "aguardando região" continuam entrando pelo login
const OPEN_STATUS = new Set(['pending', 'under_review']);

// Mesmos tipos e nomes de src/lib/signupDocuments.ts
const SLOTS = {
  mechanic: {
    id_front: 'CNH ou RG, frente',
    id_back: 'CNH ou RG, verso',
    address_proof: 'Comprovante de endereço',
  },
  workshop: {
    cnpj_card: 'Cartão CNPJ',
    id_front: 'Documento do responsável, frente',
    id_back: 'Documento do responsável, verso',
    address_proof: 'Comprovante de endereço da oficina',
    facade: 'Foto da fachada da oficina', // opcional
  },
} as const;
type Role = keyof typeof SLOTS;

type Account = { id: string; role: Role };
type Found = { account: Account } | { reason: 'invalid_email' | 'not_found' | 'approved' | 'login' };

async function findAccount(admin: SupabaseClient, raw: unknown): Promise<Found> {
  const email = String(raw ?? '').trim().toLowerCase();
  if (email.length > 254 || !EMAIL_RE.test(email)) return { reason: 'invalid_email' };

  const { data: id } = await admin.rpc('find_profile_id_by_email', { p_email: email });
  if (!id) return { reason: 'not_found' };

  const { data: p } = await admin.from('profiles').select('id, role, status').eq('id', id).maybeSingle();
  if (!p) return { reason: 'not_found' };
  if (p.role !== 'mechanic' && p.role !== 'workshop') return { reason: 'login' };
  if (p.status === 'approved') return { reason: 'approved' };
  if (!OPEN_STATUS.has(p.status)) return { reason: 'login' };
  return { account: { id: p.id, role: p.role } };
}

type DocStatus = { status: 'missing' } | { status: 'sent' } | { status: 'rejected'; reason: string };

/** Mesma regra de docStates() do app: pedido de novo do admin depois do último envio = recusado */
async function docStatus(admin: SupabaseClient, acc: Account): Promise<Record<string, DocStatus>> {
  const { data } = await admin
    .from('approval_messages')
    .select('doc_type, sender_role, kind, content, attachment_path, created_at')
    .eq('profile_id', acc.id)
    .not('doc_type', 'is', null)
    .order('created_at', { ascending: true });

  const out: Record<string, DocStatus> = {};
  for (const type of Object.keys(SLOTS[acc.role])) {
    let upload: { created_at: string } | undefined;
    let reject: { created_at: string; content: string } | undefined;
    for (const m of data ?? []) {
      if (m.doc_type !== type) continue;
      if (m.sender_role === 'user' && m.attachment_path) upload = m;
      if (m.sender_role === 'admin' && m.kind === 'request_documents') reject = m;
    }
    const t = (x: { created_at: string }) => new Date(x.created_at).getTime();
    if (reject && (!upload || t(reject) > t(upload))) out[type] = { status: 'rejected', reason: reject.content };
    else out[type] = upload ? { status: 'sent' } : { status: 'missing' };
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ ok: false, reason: 'method' }, 405);

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

  try {
    const isUpload = (req.headers.get('content-type') ?? '').includes('multipart/form-data');

    if (!isUpload) {
      const body = await req.json().catch(() => ({}));
      const found = await findAccount(admin, body?.email);
      if (!('account' in found)) return json({ ok: false, reason: found.reason });
      return json({ ok: true, role: found.account.role, docs: await docStatus(admin, found.account) });
    }

    const form = await req.formData();
    const found = await findAccount(admin, form.get('email'));
    if (!('account' in found)) return json({ ok: false, reason: found.reason });
    const acc = found.account;

    const docType = String(form.get('doc_type') ?? '');
    const label = (SLOTS[acc.role] as Record<string, string>)[docType];
    if (!label) return json({ ok: false, reason: 'bad_doc' });

    const file = form.get('file');
    if (!(file instanceof File) || file.size === 0) return json({ ok: false, reason: 'no_file' });
    if (file.size > MAX_SIZE) return json({ ok: false, reason: 'too_big' });
    const mime = (file.type || '').toLowerCase();
    const nameExt = file.name.includes('.') ? file.name.split('.').pop()!.toLowerCase() : '';
    if (!(mime.startsWith('image/') || mime === 'application/pdf') && !EXTS.includes(nameExt)) {
      return json({ ok: false, reason: 'bad_type' });
    }

    const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const { count } = await admin
      .from('approval_messages')
      .select('id', { count: 'exact', head: true })
      .eq('profile_id', acc.id)
      .eq('sender_role', 'user')
      .not('attachment_path', 'is', null)
      .gte('created_at', since);
    if ((count ?? 0) >= UPLOADS_PER_HOUR) return json({ ok: false, reason: 'limit' });

    // Pasta = dono do cadastro (a regra do bucket usa a primeira pasta)
    const ext = EXTS.includes(nameExt) ? nameExt : mime === 'application/pdf' ? 'pdf' : 'jpg';
    const path = `${acc.id}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${ext}`;
    const { error: upErr } = await admin.storage.from(BUCKET).upload(path, file, {
      contentType: mime || 'application/octet-stream',
      upsert: false,
    });
    if (upErr) throw upErr;

    const { error: insErr } = await admin.from('approval_messages').insert({
      profile_id: acc.id,
      sender_id: acc.id,
      sender_role: 'user',
      kind: 'reply',
      doc_type: docType,
      content: `📎 ${label}`,
      attachment_path: path,
      attachment_name: file.name.slice(0, 200) || `${docType}.${ext}`,
      attachment_size: file.size,
      attachment_mime: mime || null,
    });
    if (insErr) {
      await admin.storage.from(BUCKET).remove([path]);
      throw insErr;
    }

    return json({ ok: true, role: acc.role, docs: await docStatus(admin, acc) });
  } catch (e) {
    console.error('signup-docs-guest', e);
    return json({ ok: false, reason: 'error' }, 500);
  }
});
