import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

/* ── Configurações do WhatsApp da oficina (whatsapp_settings) ─────────────────
   Horário de atendimento + ausência saem no servidor (whatsapp-webhook); despedida e transferência
   o Inbox monta aqui e manda pelo whatsapp-send. Mesmas regras de _shared/whatsappAuto.ts. */

export type DayMode = 'open' | 'closed' | 'hours';
export type DayHours = { mode: DayMode; start: string; end: string };
export type WaSettings = {
  hours_enabled: boolean; hours: DayHours[];
  away_message: string; away_max: number; away_when_open: boolean;
  greeting_enabled: boolean; greeting_message: string; greeting_gap_hours: number;
  farewell_enabled: boolean; farewell_message: string;
  transfer_enabled: boolean; transfer_message: string;
  survey_enabled: boolean; survey_message: string; survey_high_min: number;
  survey_thanks_high: string; survey_ask_reason: string; survey_thanks_low: string; survey_invalid: string;
  survey_timeout_hours: number; survey_interval_hours: number; survey_delay_hours: number;
};

export const DAY_NAMES = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

/** Igual ao padrão da tabela (0233): tudo desligado, seg–sex 8h–18h, sábado 8h–12h, domingo fechado */
export const DEFAULT_SETTINGS: WaSettings = {
  hours_enabled: false,
  hours: [
    { mode: 'closed', start: '08:00', end: '12:00' },
    ...Array.from({ length: 5 }, () => ({ mode: 'hours' as const, start: '08:00', end: '18:00' })),
    { mode: 'hours', start: '08:00', end: '12:00' },
  ],
  away_message: 'Olá, {nome}! Recebemos sua mensagem 🙂 Estamos fora do horário de atendimento agora, mas respondemos assim que abrirmos.',
  away_max: 3,
  away_when_open: true,
  greeting_enabled: false,
  greeting_message: 'Olá, {nome}! Obrigado por chamar a {oficina} 👋 Em instantes alguém da equipe te responde.',
  greeting_gap_hours: 24,
  farewell_enabled: false,
  farewell_message: 'Obrigado pelo contato, {nome}! Qualquer coisa é só chamar por aqui. 🚗',
  transfer_enabled: false,
  transfer_message: 'Certo, {nome}! Vou te passar para o nosso {setor}, que já vai te atender por aqui. 👍',
  survey_enabled: false,
  survey_message: 'Olá, {nome}! Como foi seu atendimento com a {oficina}? Responda com uma nota de 1 a 5:\n\n1 😞 Péssimo\n2 🙁 Ruim\n3 😐 Regular\n4 🙂 Bom\n5 🤩 Excelente',
  survey_high_min: 4,
  survey_thanks_high: 'Muito obrigado, {nome}! 🙏 Se puder, conte como foi para mais gente no Google, ajuda demais a gente: {link_google}',
  survey_ask_reason: 'Poxa, {nome}, sentimos muito. 😔 O que não foi bom? Sua resposta vai direto para o responsável da {oficina}.',
  survey_thanks_low: 'Obrigado por contar, {nome}. Vamos ver isso e já te damos um retorno.',
  survey_invalid: 'Desculpe, não entendi. 🙂 Responda só com um número de 1 a 5.',
  survey_timeout_hours: 24,
  survey_interval_hours: 6,
  survey_delay_hours: 3,
};

const COLS = Object.keys(DEFAULT_SETTINGS).join(', ');

/** Configuração da oficina (padrão enquanto não salvou nada) */
export function useWhatsappSettings(workshopId: string | null) {
  const [settings, setSettings] = useState<WaSettings | null>(null);
  const reload = useCallback(async () => {
    if (!workshopId) return;
    const { data } = await supabase.from('whatsapp_settings').select(COLS).eq('workshop_id', workshopId).maybeSingle();
    setSettings({ ...DEFAULT_SETTINGS, ...((data as Partial<WaSettings> | null) ?? {}) });
  }, [workshopId]);
  useEffect(() => { setSettings(null); reload(); }, [reload]);
  return { settings, reload };
}

/** Troca {nome}, {oficina}, {setor}, {link_google}. Sem nome: some com ", {nome}" para não ficar "Olá, !" */
export function fillTemplate(text: string, vars: { nome?: string | null; oficina?: string | null; setor?: string | null; link_google?: string | null }) {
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
