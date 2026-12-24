import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { fetchAll } from '@/lib/fetchAll';
import type { WaChat } from '@/lib/inbox';
import type { OsStatus } from '@/types/database';

/* ── Etapa do funil de cada conversa ──────────────────────────────────────────
   Não existe coluna de etapa no banco: ela sai da situação REAL das OS do cliente
   (orçamento aguardando, horário marcado, serviço aprovado, concluído) e da marca de
   "interessado". Mudar a etapa = mudar a OS ou a marca, nunca um rótulo solto. */

export type StageKey = 'novo' | 'interessado' | 'orcamento' | 'agendado' | 'fechou' | 'posvenda';

export const STAGES: { key: StageKey; label: string; cls: string; dot: string }[] = [
  { key: 'novo',        label: 'Novo lead',         cls: 'bg-steel-100 text-steel-600',   dot: 'bg-steel-400' },
  { key: 'interessado', label: 'Interessado',       cls: 'bg-pending-500/15 text-pending-800', dot: 'bg-pending-500' },
  { key: 'orcamento',   label: 'Orçamento enviado', cls: 'bg-brand-50 text-brand-700',    dot: 'bg-brand-500' },
  { key: 'agendado',    label: 'Agendado',          cls: 'bg-steel-200 text-steel-800',   dot: 'bg-steel-800' },
  { key: 'fechou',      label: 'Fechou',            cls: 'bg-emerald-50 text-emerald-800', dot: 'bg-emerald-500' },
  { key: 'posvenda',    label: 'Pós-venda',         cls: 'bg-white text-steel-600 ring-1 ring-inset ring-steel-200', dot: 'bg-steel-300' },
];
export const stageOf = (k: StageKey) => STAGES.find(s => s.key === k)!;

/** Concluída há até tantos dias = pós-venda */
const AFTER_DAYS = 30;

export type DealOs = {
  id: string; number: number | null; title: string; customer_id: string | null; status: OsStatus; quote_status: string | null;
  price: number | null; scheduled_at: string | null; started_at: string | null; completed_at: string | null; created_at: string;
  vehicle: { make: string | null; model: string | null; plate: string | null } | null;
};

export type Deal = {
  stage: StageKey | null;
  /** OS aberta, ainda sem orçamento enviado */
  draft: DealOs | null;
  /** Orçamento aguardando o cliente */
  quote: DealOs | null;
  /** Próximo horário marcado */
  next: DealOs | null;
  /** Aprovada ou em serviço */
  active: DealOs | null;
  /** Concluída há pouco */
  done: DealOs | null;
  /** Texto para a busca: placa, carro e nº da OS */
  searchText: string;
};
const EMPTY: DealOs[] = [];

export function dealOf(chat: Pick<WaChat, 'customer_id' | 'lead_at'>, list: DealOs[] = EMPTY, now = Date.now()): Deal {
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  const newest = (a: DealOs, b: DealOs) => b.created_at.localeCompare(a.created_at);
  const by = (...s: OsStatus[]) => list.filter(o => s.includes(o.status)).sort(newest)[0] ?? null;
  const quote = by('awaiting_approval');
  const draft = by('open');
  const active = by('in_progress') ?? by('approved');
  const next = list.filter(o => o.scheduled_at && ['open', 'awaiting_approval', 'approved'].includes(o.status) && new Date(o.scheduled_at) >= today)
    .sort((a, b) => a.scheduled_at!.localeCompare(b.scheduled_at!))[0] ?? null;
  const done = list.filter(o => o.status === 'completed').sort((a, b) => (b.completed_at ?? '').localeCompare(a.completed_at ?? ''))[0] ?? null;
  const stage: StageKey | null = active?.status === 'in_progress' ? 'fechou'
    : quote ? 'orcamento'
    : next ? 'agendado'
    : active ? 'fechou'
    : chat.lead_at || draft ? 'interessado'
    : done ? 'posvenda'
    : !chat.customer_id ? 'novo'
    : null; // cliente da casa sem nada em andamento
  const searchText = list.map(o => `${o.vehicle?.plate ?? ''} ${o.vehicle?.make ?? ''} ${o.vehicle?.model ?? ''} ${o.number ?? ''}`).join(' ').toLowerCase();
  return { stage, draft, quote, next, active, done, searchText };
}

const COLS = 'id, number, title, customer_id, status, quote_status, price, scheduled_at, started_at, completed_at, created_at, vehicle:vehicles(make, model, plate)';

/** OS em andamento + concluídas há pouco, por cliente. Uma busca para a lista inteira (não uma por conversa). */
export function useDeals(workshopId: string | null, enabled: boolean, chats: WaChat[]) {
  const [byCustomer, setByCustomer] = useState<Map<string, DealOs[]>>(new Map());
  const [version, setVersion] = useState(0);
  const [failed, setFailed] = useState(false);
  const last = useRef(0);

  const reload = useCallback(async () => {
    if (!workshopId || !enabled) { setByCustomer(new Map()); return; }
    last.current = Date.now();
    const since = new Date(Date.now() - AFTER_DAYS * 86400000).toISOString();
    const base = () => supabase.from('service_orders').select(COLS).eq('workshop_id', workshopId).not('customer_id', 'is', null);
    const [a, b] = await Promise.all([
      fetchAll<unknown>((f, t) => base().in('status', ['open', 'awaiting_approval', 'approved', 'in_progress']).order('id').range(f, t)),
      fetchAll<unknown>((f, t) => base().eq('status', 'completed').gte('completed_at', since).order('id').range(f, t)),
    ]);
    // Falhou: mantém as etapas que já estavam na tela
    if (a.error || b.error) { setFailed(true); return; }
    const map = new Map<string, DealOs[]>();
    for (const o of [...a.data, ...b.data] as DealOs[]) {
      const l = map.get(o.customer_id!); if (l) l.push(o); else map.set(o.customer_id!, [o]);
    }
    setFailed(false); setByCustomer(map); setVersion(v => v + 1);
  }, [workshopId, enabled]);

  useEffect(() => { reload(); }, [reload]);
  // OS mexida em outra aba/tela: atualiza ao voltar para cá (no máximo 1x por 30 s)
  useEffect(() => {
    const onFocus = () => { if (Date.now() - last.current > 30000) reload(); };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [reload]);

  const deals = useMemo(() => new Map(chats.map(c => [c.id, dealOf(c, c.customer_id ? byCustomer.get(c.customer_id) : undefined)])), [chats, byCustomer]);
  return { deals, reload, version, failed };
}

/** "sex, 27/12 às 09:00" */
export const fmtWhen = (iso: string) => {
  const d = new Date(iso);
  return `${d.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' }).replace('.', '')} às ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
};
export const carName = (v: { make?: string | null; model?: string | null } | null | undefined) => [v?.make, v?.model].filter(Boolean).join(' ');
