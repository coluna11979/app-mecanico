// Envio de documentos sem login (link que o robô do WhatsApp manda): a pessoa digita o e-mail
// do cadastro e manda os arquivos pela função signup-docs-guest. O servidor nunca devolve
// arquivo nem dado do cadastro — só o tipo de conta e o que falta enviar.
import { supabase } from './supabase';
import type { SignupRole } from './signupDocuments';
import type { DocType } from '@/types/database';

export type GuestDocState =
  | { status: 'missing' }
  | { status: 'sent' }
  | { status: 'rejected'; reason: string };

export type GuestReason =
  | 'invalid_email' | 'not_found' | 'approved' | 'login'
  | 'bad_doc' | 'no_file' | 'too_big' | 'bad_type' | 'limit' | 'error';

export type GuestDocsResult =
  | { ok: true; role: SignupRole; docs: Record<DocType, GuestDocState> }
  | { ok: false; reason: GuestReason };

async function call(body: FormData | Record<string, unknown>): Promise<GuestDocsResult> {
  const { data, error } = await supabase.functions.invoke('signup-docs-guest', { body });
  if (error || !data) return { ok: false, reason: 'error' };
  return data as GuestDocsResult;
}

/** Acha o cadastro pelo e-mail e diz o que falta mandar */
export function checkGuestDocs(email: string) {
  return call({ email: email.trim() });
}

/** Envia um documento e devolve a situação atualizada */
export function uploadGuestDoc(email: string, docType: DocType, file: File) {
  const form = new FormData();
  form.append('email', email.trim());
  form.append('doc_type', docType);
  form.append('file', file, file.name);
  return call(form);
}
