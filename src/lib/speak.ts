import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

/** Respostas dos agentes em voz: voz de IA (função agent-tts, OpenAI) e, se ela não estiver
 *  configurada ou falhar, a voz do próprio aparelho (Web Speech API, sem custo). */

const hasDeviceVoice = typeof window !== 'undefined' && 'speechSynthesis' in window;
export const canSpeak = typeof window !== 'undefined' && (hasDeviceVoice || typeof Audio !== 'undefined');

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

/** 214730 → "214 mil 730"; 1250000 → "1 milhão 250 mil" (a voz lê bem número em blocos) */
function spokenInt(n: number): string {
  const parts: string[] = [];
  const mi = Math.floor(n / 1_000_000), mil = Math.floor((n % 1_000_000) / 1000), un = n % 1000;
  if (mi) parts.push(mi === 1 ? '1 milhão' : `${mi} milhões`);
  if (mil) parts.push(mil === 1 ? 'mil' : `${mil} mil`);
  if (un || !parts.length) parts.push(String(un));
  return parts.join(' ');
}

/** Valores em reais, números com ponto de milhar e datas em forma falada */
function numbersToSpeech(t: string): string {
  return t
    // Períodos: "1 a 6/12" ou "1/12 a 6/12" → "do dia 1 ao dia 6 de dezembro"
    .replace(/(?:\b(?:[Ee]ntre|[Dd]e|[Dd]o dia|[Dd]os dias)\s+)?\b(\d{1,2})(?:\/(\d{1,2}))?\s+(?:a|até)\s+(\d{1,2})\/(\d{1,2})(?:\/\d{2,4})?\b/g,
      (all, d1: string, m1: string | undefined, d2: string, m2: string) => {
        const a = MESES[Number(m1 ?? m2) - 1], b = MESES[Number(m2) - 1];
        if (!a || !b) return all;
        return m1 && Number(m1) !== Number(m2)
          ? `do dia ${Number(d1)} de ${a} ao dia ${Number(d2)} de ${b}`
          : `do dia ${Number(d1)} ao dia ${Number(d2)} de ${b}`;
      })
    // Datas soltas: "6/12" ou "06/12/2026" → "dia 6 de dezembro"
    .replace(/\b(\d{1,2})\/(\d{1,2})(?:\/\d{2,4})?\b/g, (all, d: string, mo: string) => {
      const m = MESES[Number(mo) - 1];
      return m && Number(d) >= 1 && Number(d) <= 31 ? `dia ${Number(d)} de ${m}` : all;
    })
    // Dinheiro: "R$ 45.850,00" → "45 mil 850 reais"; "R$ 777,12" → "777 reais e 12 centavos"
    .replace(/R\$\s?(-?)(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?/g, (_all, neg: string, int: string, c?: string) => {
      const n = Number(int.replace(/\./g, ''));
      const cents = c ? Number(c.padEnd(2, '0')) : 0;
      const reais = n ? `${spokenInt(n)} ${n === 1 ? 'real' : 'reais'}` : '';
      const cts = cents ? `${cents} ${cents === 1 ? 'centavo' : 'centavos'}` : '';
      return (neg ? 'menos ' : '') + ([reais, cts].filter(Boolean).join(' e ') || 'zero reais');
    })
    // Outros números com milhar: "3.400" → "3 mil 400"
    .replace(/\b(\d{1,3}(?:\.\d{3})+)(?:,(\d+))?\b/g, (_all, int: string, d?: string) =>
      spokenInt(Number(int.replace(/\./g, ''))) + (d && Number(d) ? ` vírgula ${d}` : ''));
}

/** Tira o markdown e o que não faz sentido ouvir (tabelas, emojis, símbolos) */
export function toSpeech(md: string): string {
  return md
    .split('\n')
    .filter((l) => !l.trim().startsWith('|'))          // tabela: os números ficam na tela
    .map((l) => l
      .replace(/^\s*#{1,6}\s+/, '')
      .replace(/^\s*(?:[-•*]|\d+[.)])\s+/, '')
      .replace(/\*\*|__|`/g, '')
      .replace(/\p{Extended_Pictographic}️?/gu, '')
      .trim())
    .filter((l) => l && !/^(-{3,}|\*{3,})$/.test(l))
    .map((l) => (/[.!?:;]$/.test(l) ? l : `${l}.`))
    .map(numbersToSpeech)
    .join(' ');
}

function ptVoice(): SpeechSynthesisVoice | undefined {
  const vs = window.speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().replace('_', '-').startsWith('pt'));
  const br = vs.filter((v) => /br/i.test(v.lang));
  const pool = br.length ? br : vs;
  // Masculina e "natural" primeiro (Edge: Antonio/Donato/Fabio…; Windows: Daniel), depois qualquer natural, depois a primeira
  const male = /antonio|donato|f[aá]bio|humberto|j[uú]lio|nicolau|val[eé]rio|daniel|felipe|ricardo/i;
  const natural = /natural|online|neural|enhanced|premium/i;
  return pool.find((v) => male.test(v.name) && natural.test(v.name))
    ?? pool.find((v) => male.test(v.name))
    ?? pool.find((v) => natural.test(v.name))
    ?? pool[0];
}

let current: string | null = null;
/** Voz de IA indisponível (sem chave): não tenta de novo até recarregar a página */
let aiOff = false;
const cache = new Map<string, string>();   // id da mensagem → áudio já gerado (não paga duas vezes)
let player: HTMLAudioElement | null = null;
const getPlayer = () => (player ??= new Audio());
const SILENCE = 'data:audio/wav;base64,UklGRkQDAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YSADAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgA==';

/** Chame no toque do botão (Enviar / Ouvir): no iPhone o áudio só toca se começar num toque */
export function unlockAudio() {
  const a = getPlayer();
  if (!a.src || a.src === SILENCE) { a.src = SILENCE; a.play().catch(() => {}); }
  if (hasDeviceVoice) { window.speechSynthesis.cancel(); }
}

async function aiAudio(text: string, source: string): Promise<string | null> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return null;
  const r = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/agent-tts`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${session.access_token}`, apikey: import.meta.env.VITE_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, source }),
  }).catch(() => null);
  if (!r) return null;
  if (r.status === 501) { aiOff = true; return null; }
  if (!r.ok || !(r.headers.get('content-type') ?? '').includes('audio')) return null;
  return URL.createObjectURL(await r.blob());
}
const listeners = new Set<(id: string | null) => void>();
const emit = () => listeners.forEach((f) => f(current));

export function stopSpeaking() {
  if (hasDeviceVoice) window.speechSynthesis.cancel();
  if (player) { player.pause(); player.onended = null; }
  current = null; emit();
}

/** Lê o texto; id identifica a mensagem (para o botão mostrar "Parar") */
export async function speak(id: string, md: string) {
  if (!canSpeak) return;
  stopSpeaking();
  const text = toSpeech(md);
  if (!text) return;
  current = id; emit();
  if (!aiOff) {
    let src = cache.get(id) ?? null;
    if (!src) { src = await aiAudio(text, md); if (src) cache.set(id, src); }
    if (current !== id) return;                    // parou ou pediu outra enquanto gerava
    if (src) {
      const a = getPlayer();
      const done = () => { if (current === id) { current = null; emit(); } };
      a.onended = done; a.onerror = done;
      a.src = src;
      try { await a.play(); return; } catch { /* bloqueado: tenta a voz do aparelho */ }
    }
  }
  speakDevice(id, text);
}

/** Voz do aparelho (reserva) */
function speakDevice(id: string, text: string) {
  if (!hasDeviceVoice) { current = null; emit(); return; }
  // Frases curtas: o Chrome corta falas muito longas. Só quebra em fim de frase (ponto + espaço).
  const chunks = text.split(/(?<=[.!?])\s+/).filter(Boolean);
  const voice = ptVoice();
  chunks.forEach((c, i) => {
    const u = new SpeechSynthesisUtterance(c.trim());
    u.lang = voice?.lang ?? 'pt-BR';
    if (voice) u.voice = voice;
    u.rate = 1;
    if (i === chunks.length - 1) u.onend = () => { if (current === id) { current = null; emit(); } };
    u.onerror = () => { if (current === id) { current = null; emit(); } };
    window.speechSynthesis.speak(u);
  });
}

/** Id da mensagem que está sendo lida agora (ou null) */
export function useSpeaking() {
  const [id, setId] = useState<string | null>(current);
  useEffect(() => {
    listeners.add(setId);
    if (hasDeviceVoice) window.speechSynthesis.getVoices();   // carrega a lista de vozes
    return () => { listeners.delete(setId); };
  }, []);
  return id;
}
