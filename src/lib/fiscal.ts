/** Nota fiscal (NF-e de peças) pela Focus NFe — tipos e chamada à função do servidor. */
import { supabase } from '@/lib/supabase';

export type FiscalConfig = {
  workshop_id: string;
  razao_social: string; nome_fantasia: string | null;
  cnpj: string; inscricao_estadual: string | null; inscricao_municipal: string | null;
  crt: 1 | 2 | 3;
  logradouro: string | null; numero: string | null; complemento: string | null; bairro: string | null;
  municipio: string | null; uf: string | null; cep: string | null; codigo_municipio: string | null; telefone: string | null;
  ambiente: 'homologacao' | 'producao';
  nfe_serie: number; nfe_ultimo_numero: number; nfce_serie?: number; nfce_ultimo_numero?: number; email_contador?: string | null;
  natureza_operacao: string; cfop_padrao: string; csosn_padrao: string;
  token_set: boolean;
};

export type NfeStatus = 'processando_autorizacao' | 'autorizado' | 'erro_autorizacao' | 'cancelado' | 'denegado';

export type NfeEmission = {
  id: string; workshop_id: string; service_order_id: string | null; reference: string; modelo?: 'nfe' | 'nfce'; contador_enviado_at?: string | null;
  ambiente: 'homologacao' | 'producao'; serie: number; numero: number; status: NfeStatus;
  chave_nfe: string | null; danfe_url: string | null; xml_url: string | null;
  valor_total: number; destinatario_nome: string | null; destinatario_doc: string | null;
  mensagem: string | null; cancel_reason: string | null; cancelled_at: string | null; created_at: string;
};

export const NFE_STATUS: Record<NfeStatus, { label: string; cls: string }> = {
  processando_autorizacao: { label: 'Processando', cls: 'bg-pending-100 text-pending-700' },
  autorizado:              { label: 'Autorizada',  cls: 'bg-signal-100 text-signal-700' },
  erro_autorizacao:        { label: 'Recusada',    cls: 'bg-alert-100 text-alert-700' },
  cancelado:               { label: 'Cancelada',   cls: 'bg-steel-100 text-steel-600' },
  denegado:                { label: 'Denegada',    cls: 'bg-alert-100 text-alert-700' },
};

export const CRT_LABEL: Record<number, string> = {
  1: 'Simples Nacional', 2: 'Simples Nacional (excesso de sublimite)', 3: 'Regime normal',
};

/** Chama a função fiscal-nfe; devolve o corpo ou lança Error com a mensagem em português. */
export async function callFiscal<T = Record<string, unknown>>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('fiscal-nfe', { body });
  if (error) {
    let msg = error.message;
    try { msg = (await (error as any).context.json())?.error ?? msg; } catch { /* corpo não-JSON */ }
    throw new Error(msg);
  }
  if ((data as any)?.error) throw new Error((data as any).error);
  return data as T;
}

/** Pede um arquivo à função fiscal-nfe (XML ou ZIP) e baixa no computador com o nome dado. */
export async function downloadFiscalFile(body: Record<string, unknown>, filename: string): Promise<void> {
  const { data, error } = await supabase.functions.invoke('fiscal-nfe', { body });
  if (error) {
    let msg = error.message;
    try { msg = (await (error as any).context.json())?.error ?? msg; } catch { /* corpo não-JSON */ }
    throw new Error(msg);
  }
  if (!(data instanceof Blob)) {
    const err = (data as any)?.error;
    throw new Error(err || 'O servidor não devolveu o arquivo.');
  }
  const url = URL.createObjectURL(data);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Nome do arquivo de uma nota: NFC-e-serie2-n1 */
export const notaFileBase = (n: Pick<NfeEmission, 'modelo' | 'serie' | 'numero'>) =>
  `${n.modelo === 'nfce' ? 'NFC-e' : 'NF-e'}-serie${n.serie}-n${n.numero}`;

/** Só dígitos */
export const digits = (s: string | null | undefined) => (s ?? '').replace(/\D/g, '');

export function fmtNcm(s: string | null | undefined) {
  const d = digits(s);
  return d.length === 8 ? `${d.slice(0, 4)}.${d.slice(4, 6)}.${d.slice(6)}` : (s ?? '');
}
