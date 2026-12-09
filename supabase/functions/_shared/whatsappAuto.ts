// Configurações do WhatsApp (whatsapp_settings): horário de atendimento por dia e textos automáticos.
// Usado pelo whatsapp-webhook (ausência e saudação) e pelo whatsapp-send (despedida e transferência).
import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2';

export type DayHours = { mode: 'open' | 'closed' | 'hours'; start: string; end: string };
export type WaSettings = {
  hours_enabled: boolean; hours: DayHours[];
  away_message: string; away_max: number; away_when_open: boolean;
  greeting_enabled: boolean; greeting_message: string; greeting_gap_hours: number;
  farewell_enabled: boolean; farewell_message: string;
  transfer_enabled: boolean; transfer_message: string;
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

/** Troca {nome}, {oficina}, {setor}. Sem nome: some com ", {nome}" para não ficar "Olá, !" */
export function fillTemplate(text: string, vars: { nome?: string | null; oficina?: string | null; setor?: string | null }) {
  let out = text;
  out = vars.nome ? out.replace(/\{nome\}/g, vars.nome) : out.replace(/,?\s*\{nome\}/g, '');
  out = out.replace(/\{oficina\}/g, vars.oficina?.trim() || 'oficina').replace(/\{setor\}/g, vars.setor?.trim() || 'atendimento');
  return out.trim();
}

/** Primeiro nome legível ("joão silva" → "João"); número ou emoji → null */
export function firstName(name: string | null | undefined) {
  const w = String(name ?? '').trim().split(/\s+/)[0] ?? '';
  if (!/^\p{L}[\p{L}'-]*$/u.test(w) || w.length < 2) return null;
  return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
}
