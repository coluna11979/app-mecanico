// Bots de anúncio — mesma regra de palavra-chave do servidor (supabase/functions/_shared/whatsappBots.ts).
// Usada na tela para o "Testar mensagem" mostrar qual bot responderia.
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

export type AdBot = {
  id: string; workshop_id: string; name: string; keywords: string[]; enabled: boolean;
  welcome_message: string; question: string | null; buttons: string[]; closing_message: string;
  sector_id: string | null; valid_until: string | null; position: number;
};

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

/** Primeiro bot (na ordem da lista) cuja palavra-chave bate com a mensagem */
export function pickBot<T extends { keywords: string[] }>(bots: T[], text: string): T | null {
  const have = tokens(text);
  return bots.find((b) => b.keywords.some((k) => keywordMatches(k, have))) ?? null;
}

export function useAdBots(wid: string | null) {
  const [bots, setBots] = useState<AdBot[] | null>(null);
  const reload = useCallback(async () => {
    if (!wid) return;
    const { data } = await supabase.from('whatsapp_ad_bots').select('*').eq('workshop_id', wid)
      .order('position').order('created_at');
    setBots((data ?? []) as AdBot[]);
  }, [wid]);
  useEffect(() => { void reload(); }, [reload]);
  return { bots, reload };
}

/** Os 3 exemplos que a oficina só ajusta */
export const EXAMPLE_BOTS: Omit<AdBot, 'id' | 'workshop_id' | 'sector_id' | 'position'>[] = [
  {
    name: 'Agendar check-up', enabled: true, valid_until: null,
    keywords: ['check-up', 'checkup', 'check up'],
    welcome_message: 'Olá, {nome}! 👋 Que bom que você veio pelo nosso anúncio do check-up. Aqui é da {oficina}.',
    question: 'Para adiantar, qual é o seu carro (modelo e ano)?', buttons: [],
    closing_message: 'Obrigado! Já avisei nossa equipe — em instantes alguém te atende por aqui para combinar o melhor dia. 😉',
  },
  {
    name: 'Troca de óleo', enabled: true, valid_until: null,
    keywords: ['troca de óleo', 'trocar o óleo', 'troca óleo'],
    welcome_message: 'Olá, {nome}! 👋 Obrigado por chamar a {oficina} pelo anúncio da troca de óleo.',
    question: 'Qual é o seu carro (modelo e ano)?', buttons: [],
    closing_message: 'Perfeito! Nossa equipe já vai te responder por aqui. 🛢️',
  },
  {
    name: 'Promoção pneu 175/60/14', enabled: true, valid_until: null,
    keywords: ['pneu 175/60/14', '175/60', 'promoção pneu'],
    welcome_message: 'Olá, {nome}! 👋 Que bom que você veio pela nossa promoção de pneus 175/60/14.',
    question: 'Quantos pneus você precisa?', buttons: ['2 pneus', '4 pneus', 'Ainda não sei'],
    closing_message: 'Obrigado! Já avisei nossa equipe — em instantes alguém te atende por aqui. 😉',
  },
];
