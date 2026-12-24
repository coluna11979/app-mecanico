import { PageHeader } from '@/components/oficina-ui/PageHeader';
import { Bell, CircleCheck, CircleX, Clock, FileText, Globe, MessageCircle, PhoneCall, Plus, Wrench, X, type LucideIcon } from 'lucide-react';
import { Button, buttonClass } from '@/components/oficina-ui/Button';
import { StatusChip } from '@/components/oficina-ui/StatusChip';
import { Card, Stat } from '@/components/oficina-ui/Card';
import { EmptyState, ListSkeleton, Skeleton } from '@/components/oficina-ui/States';
import { cx, FOCUS } from '@/components/oficina-ui/cx';
import type { StatusKey } from '@/components/oficina-ui/status';
import Plate from '@/components/os/Plate';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import WorkshopLayout from '@/components/layout/WorkshopLayout';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { canDo, sessionAllows, useOperator } from '@/lib/operators';
import SendWhatsAppModal from '@/components/os/SendWhatsAppModal';
import { fmtBRL } from '@/components/os/osHelpers';
import { publicReportUrl } from '@/lib/checkup';
import { fetchAll } from '@/lib/fetchAll';
import PeriodPicker, { PRESETS, usePeriod, type Preset } from '@/components/PeriodPicker';
import { useFeature, useModuleAllows } from '@/lib/modules';
import SiteStats from '@/components/commercial/SiteStats';
import ComercialInsights from '@/components/commercial/ComercialInsights';
import { ClientCard, ClientRow } from '@/components/commercial/RecCards';
import { groupByClient, loadRecFollowUps, type ClientRecs, type RecFollow } from '@/lib/recsFollowUp';
import { ShopGoalCard } from '@/components/goals/Goals';
import { toast } from '@/components/ui/Toast';
import {
  buildOpps, daysSince, followUps, funnelOf, type CkRow, type FollowUp, type Opp, type OsQuote, type Stage,
} from '@/lib/commercialFunnel';

const STAGES: { key: Stage; title: string; icon: LucideIcon; hint: string }[] = [
  { key: 'montando',   title: 'Montando orçamento', icon: Wrench,      hint: 'agora' },
  { key: 'aguardando', title: 'Aguardando cliente', icon: Clock,       hint: 'agora' },
  { key: 'aprovado',   title: 'Aprovado',           icon: CircleCheck, hint: 'no período' },
  { key: 'recusado',   title: 'Perdido',            icon: CircleX,     hint: 'recusados no período' },
];
const STAGE_LABEL: Record<Stage, string> = {
  montando: 'Montando', aguardando: 'Aguardando', aprovado: 'Aprovado', recusado: 'Recusado', lembrar: 'Lembrar depois',
};
/** Mesma cor de status do resto do CRM */
const STAGE_STATUS: Record<Stage, StatusKey> = {
  montando: 'open', aguardando: 'awaiting_approval', aprovado: 'approved', recusado: 'cancelled', lembrar: 'open',
};
const osNo = (n: number) => String(n).padStart(4, '0');
const SELECT = cx('h-11 sm:h-10 rounded-ofc border border-ofc-line-strong bg-ofc-surface px-3 text-ofc-body text-ofc-text', FOCUS);
const LINK = cx('text-ofc-caption font-semibold text-ofc-text-2 hover:text-ofc-text rounded-ofc', FOCUS);

const MONTHS_BACK = 12;

/** Interessado: conversa do WhatsApp marcada como oportunidade, antes de existir orçamento */
type Lead = {
  id: string; phone: string; name: string | null; customer_id: string | null;
  lead_at: string; lead_note: string | null; lead_value: number | null; lead_by: string | null;
  /** 'site' = começou pelo site da oficina */
  source?: string | null;
  customer: { full_name: string } | null;
};
type View = 'lista' | 'colunas';
const LS_VIEW = 'comercial_view';
const loadView = (): View => { try { return localStorage.getItem(LS_VIEW) === 'colunas' ? 'colunas' : 'lista'; } catch { return 'lista'; } };

/**
 * Comercial: funil simples dos orçamentos (check-up e OS enviada para aprovação),
 * quem precisa de retorno hoje e a lista da etapa escolhida.
 */
export default function Comercial() {
  const { currentWorkshop } = useAuth();
  const wid = currentWorkshop?.id ?? null;
  const { balcao, session } = useOperator();
  const canOpen = (path: string) => !balcao || !session || sessionAllows(session, path);
  const period = usePeriod('comercial-periodo', 'month');
  const { preset, range } = period;

  const [checkups, setCheckups] = useState<CkRow[] | null>(null);
  const [osQuotes, setOsQuotes] = useState<OsQuote[]>([]);
  const [ckSaleOs, setCkSaleOs] = useState<Set<string>>(new Set());
  const [stage, setStage] = useState<Stage | 'interessado'>('aguardando');
  const [view, setViewState] = useState<View>(loadView);
  const setView = (v: View) => { setViewState(v); try { localStorage.setItem(LS_VIEW, v); } catch { /* sem localStorage */ } };
  const modAllows = useModuleAllows();
  const inboxOn = modAllows('/oficina/inbox');
  // Sem OS e sem check-up (ex.: pacote Atendimento): não há orçamento — o Comercial é só a lista de interessados
  const leadsOnly = !modAllows('/oficina/os') && !modAllows('/oficina/checkup');
  useEffect(() => { if (leadsOnly) setStage('interessado'); }, [leadsOnly]);
  const siteOn = useFeature()('site');
  const [leads, setLeads] = useState<Lead[]>([]);
  const [origin, setOrigin] = useState<'all' | 'checkup' | 'os'>('all');
  const [mechanic, setMechanic] = useState('all');
  const [moreFilters, setMoreFilters] = useState(false);
  const [showAllFu, setShowAllFu] = useState(false);
  const [wa, setWa] = useState<Opp | null>(null);

  useEffect(() => {
    if (!wid) return;
    setCheckups(null);
    const since = new Date(); since.setMonth(since.getMonth() - MONTHS_BACK);
    const s = since.toISOString();
    const openSince = new Date(Date.now() - 60 * 86400000).toISOString(); // OS aberta há mais de 60 dias não é mais orçamento sendo montado
    (async () => {
      const [ck, os, links] = await Promise.all([
        // Check-ups finalizados: os em aberto (qualquer data) e os dos últimos 12 meses
        fetchAll((a, b) => supabase.from('vehicle_checkups')
          .select('*, mechanic:workshop_mechanics(name), items:checkup_items(label, status, quote_labor, quote_parts, customer_decision), sale_os:service_orders!vehicle_checkups_sale_os_id_fkey(number, status, price)')
          .eq('workshop_id', wid).eq('status', 'completed')
          .or(`and(sale_os_id.is.null,customer_responded_at.is.null),completed_at.gte.${s},customer_responded_at.gte.${s}`)
          .order('completed_at', { ascending: false }).order('id').range(a, b)),
        // Orçamentos de OS: enviados para aprovação ou aprovados direto
        fetchAll((a, b) => supabase.from('service_orders')
          .select('id, number, title, status, source, created_at, quote_status, price, approval_requested_at, approved_at, customer_id, customer:customers(id, full_name, phone), vehicle:vehicles(make, model, plate)')
          .eq('workshop_id', wid)
          // Em montagem (OS aberta), enviadas para aprovação ou aprovadas direto no balcão
          .or(`status.eq.awaiting_approval,approval_requested_at.gte.${s},approved_at.gte.${s},and(status.eq.open,created_at.gte.${openSince})`)
          .order('id').range(a, b)),
        // OS que nasceram de check-up (não entram de novo como orçamento de OS)
        fetchAll((a, b) => supabase.from('vehicle_checkups').select('sale_os_id')
          .eq('workshop_id', wid).not('sale_os_id', 'is', null).order('id').range(a, b)),
      ]);
      setOsQuotes((os.data as unknown as OsQuote[]) ?? []);
      setCkSaleOs(new Set(((links.data ?? []) as { sale_os_id: string }[]).map(x => x.sale_os_id)));
      setCheckups((ck.data as unknown as CkRow[]) ?? []);
    })();
  }, [wid]);

  /** Interessados que ainda não viraram orçamento (OS ou check-up do cliente depois de marcar) */
  const loadLeads = useCallback(async () => {
    if (!wid || !inboxOn) { setLeads([]); return; }
    const { data } = await supabase.from('whatsapp_chats')
      .select('id, phone, name, customer_id, lead_at, lead_note, lead_value, lead_by, source, customer:customers(full_name)')
      .eq('workshop_id', wid).not('lead_at', 'is', null).order('lead_at', { ascending: false });
    const rows = (data ?? []) as unknown as Lead[];
    const ids = [...new Set(rows.map(r => r.customer_id).filter(Boolean))] as string[];
    if (!ids.length) { setLeads(rows); return; }
    const oldest = rows.reduce((m, r) => (r.lead_at < m ? r.lead_at : m), rows[0].lead_at);
    const [os, ck] = await Promise.all([
      supabase.from('service_orders').select('customer_id, created_at').in('customer_id', ids).gte('created_at', oldest),
      supabase.from('vehicle_checkups').select('customer_id, created_at').in('customer_id', ids).gte('created_at', oldest),
    ]);
    const later = [...(os.data ?? []), ...(ck.data ?? [])] as { customer_id: string; created_at: string }[];
    setLeads(rows.filter(r => !r.customer_id || !later.some(x => x.customer_id === r.customer_id && x.created_at >= r.lead_at)));
  }, [wid, inboxOn]);
  useEffect(() => { loadLeads(); }, [loadLeads]);

  /* Lembrar depois = recomendações pendentes (todas, sem depender do período): data de lembrar, valor orçado e como fechar */
  const [recs, setRecs] = useState<RecFollow[] | null>(null);
  const [waRec, setWaRec] = useState<ClientRecs | null>(null);
  const recClients = useMemo(() => (recs ? groupByClient(recs) : null), [recs]);
  const reloadRecs = useCallback(() => { if (wid) loadRecFollowUps(wid).then(setRecs).catch(() => setRecs([])); }, [wid]);
  useEffect(() => { reloadRecs(); }, [reloadRecs]);
  async function closeRec(r: RecFollow, status: 'done' | 'dismissed') {
    if (status === 'dismissed' && !confirm(`Descartar “${r.name}” de ${r.customer?.full_name ?? 'este cliente'}?`)) return;
    const { error } = await supabase.from('service_recommendations').update({ status }).eq('id', r.id);
    if (error) { toast.error('Não salvou: ' + error.message); return; }
    setRecs(l => (l ?? []).filter(x => x.id !== r.id));
    toast.success(status === 'done' ? 'Marcada como feita' : 'Recomendação descartada');
  }
  const recHandlers = {
    canOpenOs: canOpen('/oficina/os') && modAllows('/oficina/os'),
    onWa: setWaRec, onDone: (r: RecFollow) => closeRec(r, 'done'), onDismiss: (r: RecFollow) => closeRec(r, 'dismissed'),
  };
  const recsValue = (recs ?? []).reduce((a, r) => a + (r.price ?? 0), 0);

  async function discardLead(l: Lead) {
    if (!confirm(`Tirar ${l.customer?.full_name ?? l.name ?? 'este contato'} dos interessados?`)) return;
    const { error } = await supabase.from('whatsapp_chats')
      .update({ lead_at: null, lead_note: null, lead_value: null, lead_by: null }).eq('id', l.id);
    if (error) { toast.error('Não salvou: ' + error.message); return; }
    loadLeads();
  }
  const leadsValue = leads.reduce((a, l) => a + Number(l.lead_value ?? 0), 0);

  const opps = useMemo(() => buildOpps(checkups ?? [], osQuotes, ckSaleOs), [checkups, osQuotes, ckSaleOs]);
  const fu = useMemo(() => followUps(opps), [opps]);
  const fn = useMemo(() => funnelOf(opps, range), [opps, range]);
  const prevFn = useMemo(() => {
    const len = range.to.getTime() - range.from.getTime();
    return funnelOf(opps, { from: new Date(range.from.getTime() - len), to: range.from });
  }, [opps, range]);

  const mechanics = useMemo(() => {
    const m = new Map<string, string>();
    for (const o of opps) if (o.mechanicId && o.mechanicName) m.set(o.mechanicId, o.mechanicName);
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [opps]);

  const list = useMemo(() => {
    if (stage === 'interessado') return [];
    const base = stage === 'montando' ? fn.montando : stage === 'aguardando' ? fn.aguardando
      : stage === 'aprovado' ? fn.aprovado : stage === 'recusado' ? fn.recusado : fn.lembrar;
    return base
      .filter(o => origin === 'all' || o.origin === origin)
      .filter(o => mechanic === 'all' || o.mechanicId === mechanic)
      .sort((a, b) => (a.stage === 'montando' || a.stage === 'aguardando')
        ? (daysSince(b.since) ?? 0) - (daysSince(a.since) ?? 0)
        : (b.since ?? '').localeCompare(a.since ?? ''));
  }, [fn, stage, origin, mechanic]);

  const loading = checkups === null;
  const convDelta = fn.conversion != null && prevFn.conversion != null ? Math.round(fn.conversion - prevFn.conversion) : null;
  const shownFu = showAllFu ? fu : fu.slice(0, 5);
  const shop = currentWorkshop?.business_name ?? 'a oficina';

  function waMessage(o: Opp) {
    const first = o.customerName?.trim().split(' ')[0];
    const car = `${o.car}${o.plate ? ` (${o.plate})` : ''}`;
    if (o.origin === 'checkup' && o.publicToken) {
      return `Olá${first ? ` ${first}` : ''}! Aqui é da ${shop}. Conseguiu ver o orçamento do check-up do ${car}? ` +
        `Pelo link você aprova o que quiser e já escolhe o horário: ${publicReportUrl(o.publicToken)}`;
    }
    return `Olá${first ? ` ${first}` : ''}! Aqui é da ${shop}. Conseguiu ver o orçamento do ${car}` +
      `${o.saleOsNumber != null ? ` (OS nº ${String(o.saleOsNumber).padStart(4, '0')})` : ''} no valor de ${fmtBRL(o.value)}? ` +
      `É só responder SIM para aprovar ou me chamar se tiver dúvida.`;
  }
  const openLink = (o: Opp) => (o.origin === 'checkup' ? `/oficina/checkup/${o.id}` : `/oficina/os/${o.id}`);

  const stageCount = stage === 'interessado' ? leads.length : stage === 'lembrar' && recClients ? recClients.length : list.length;
  /** Etapas do funil numa fileira só (rola para o lado no celular) */
  const tabs: { key: Stage | 'interessado'; title: string; icon: LucideIcon; n: number; value: number; hint: string }[] = [
    ...(inboxOn ? [{ key: 'interessado' as const, title: 'Interessados', icon: MessageCircle, n: leads.length, value: leadsValue, hint: 'sem orçamento ainda' }] : []),
    ...STAGES.map(t => ({
      ...t, n: fn[t.key].length, value: fn.values[t.key],
      hint: t.key === 'aprovado' && fn.conversion != null ? `${Math.round(fn.conversion)}% dos respondidos` : t.hint,
    })),
    { key: 'lembrar', title: 'Lembrar depois', icon: Bell, n: recClients ? recClients.length : fn.lembrar.length, value: recClients ? recsValue : fn.values.lembrar, hint: 'retorno futuro, não é perda' },
  ];

  return (
    <WorkshopLayout>
      <div className={`${view === 'colunas' ? 'max-w-6xl md:max-w-[1680px]' : 'max-w-6xl'} mx-auto space-y-4`}>
        {/* Topo */}
        <PageHeader title="Comercial"
          subtitle={leadsOnly ? 'Interessados que chegaram pelo WhatsApp e pelo site: quem pediu preço e ainda não virou serviço.'
            : 'Orçamentos de check-up e de OS: do envio até a aprovação.'}
          actions={<>
            <select aria-label="Período" className={cx(SELECT, 'flex-1 sm:hidden')} value={preset} onChange={e => period.setPreset(e.target.value as Preset)}>
              {PRESETS.map(p => <option key={p.key} value={p.key}>{p.label}</option>)}
            </select>
            <div className="hidden sm:block"><PeriodPicker period={period} /></div>
            <div className={`${leadsOnly ? 'hidden' : 'hidden md:flex'} rounded-ofc border border-ofc-line-strong bg-ofc-surface p-0.5 shrink-0`}>
              {(['lista', 'colunas'] as View[]).map(v => (
                <button key={v} type="button" onClick={() => setView(v)} aria-pressed={view === v}
                  className={cx('px-3 h-8 rounded-[6px] text-ofc-body font-semibold', FOCUS, view === v ? 'bg-ofc-navy text-white' : 'text-ofc-text-2 hover:bg-ofc-muted')}>
                  {v === 'lista' ? 'Lista' : 'Colunas'}
                </button>
              ))}
            </div>
            {canOpen('/oficina/checkup') && <Link to="/oficina/checkup" className={buttonClass('primary', 'md', 'shrink-0')}><Plus className="w-4 h-4" aria-hidden />Novo check-up</Link>}
          </>} />
        {preset === 'custom' && (
          <div className="sm:hidden flex items-center gap-1.5">
            <input type="date" className={cx(SELECT, 'flex-1 min-w-0')} value={period.custom.from} onChange={e => period.setCustom(c => ({ ...c, from: e.target.value }))} />
            <span className="text-ofc-text-3 text-ofc-body">a</span>
            <input type="date" className={cx(SELECT, 'flex-1 min-w-0')} value={period.custom.to} onChange={e => period.setCustom(c => ({ ...c, to: e.target.value }))} />
          </div>
        )}

        {loading ? (
          <div className="space-y-4">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">{[1, 2, 3, 4].map(i => <Skeleton key={i} className="h-24" />)}</div>
            <ListSkeleton rows={5} />
          </div>
        ) : (
          <>
            {!leadsOnly && wid && canDo(session, balcao, 'ver_financeiro') && <ShopGoalCard wid={wid} canEdit={canDo(session, balcao, 'ver_financeiro')} />}

            {/* Indicadores */}
            {!leadsOnly && (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <Stat label="Em aberto" value={String(fn.open.length)} hint="montando + aguardando cliente" />
              <Stat label="Valor em aberto" value={fmtBRL(fn.openValue)} hint={fn.viewedWaiting ? `${fn.viewedWaiting} já viram o orçamento` : 'aguardando decisão'} />
              <div title="Dos orçamentos respondidos no período, quantos foram aprovados (lembrar depois conta como não aprovado)." className="grid">
                <Stat label="Conversão" value={fn.conversion == null ? '—' : `${Math.round(fn.conversion)}%`}
                  hint={fn.conversion == null ? 'nenhuma resposta no período' : convDelta != null ? `${convDelta >= 0 ? '+' : '−'}${Math.abs(convDelta)} pts vs. período anterior` : 'dos respondidos no período'} />
              </div>
              <Stat label="Aprovados no período" value={`${fn.aprovado.length}`}
                hint={fn.aprovado.length ? `${fmtBRL(fn.approvedValue)} · ticket ${fmtBRL(fn.ticket)}` : 'nenhum no período'} />
            </div>
            )}

            {siteOn && wid && <SiteStats workshopId={wid} from={range.from} to={range.to} />}

            {view === 'colunas' && !leadsOnly ? (
              <div className="hidden md:block">
                <Board
                  leads={inboxOn ? leads : null} leadsValue={leadsValue} fn={fn}
                  canOpen={canOpen} openLink={openLink} onWa={setWa} onDiscardLead={discardLead}
                  recClients={recClients} recsValue={recsValue} recHandlers={recHandlers}
                />
              </div>
            ) : null}
            <div className={view === 'colunas' && !leadsOnly ? 'md:hidden space-y-4' : 'space-y-4'}>
            {!leadsOnly && <>
            {/* Funil: também é o filtro da lista */}
            <div>
              <div className="flex gap-2 overflow-x-auto no-scrollbar -mx-4 px-4 py-0.5 sm:mx-0 sm:px-0 snap-x">
                {tabs.map(t => {
                  const active = stage === t.key;
                  const Icon = t.icon;
                  return (
                    <button key={t.key} type="button" onClick={() => setStage(t.key)} aria-pressed={active}
                      className={cx('snap-start shrink-0 w-44 lg:w-auto lg:flex-1 text-left rounded-ofc-card border bg-ofc-surface p-3 transition-colors', FOCUS,
                        active ? 'border-ofc-navy ring-1 ring-ofc-navy' : 'border-ofc-line hover:border-ofc-line-strong')}>
                      <span className="flex items-center gap-1.5 text-ofc-caption font-semibold text-ofc-text-2">
                        <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden /><span className="truncate">{t.title}</span>
                      </span>
                      <span className="flex items-baseline justify-between gap-2 mt-1">
                        <span className="text-ofc-title font-bold text-ofc-text tabular-nums">{t.n}</span>
                        <span className="text-ofc-caption text-ofc-text-2 tabular-nums truncate">{t.key === 'interessado' && t.value > 0 ? '~' : ''}{fmtBRL(t.value)}</span>
                      </span>
                      <span className="block text-ofc-label text-ofc-text-3 truncate">{t.hint}</span>
                    </button>
                  );
                })}
              </div>
              <p className="mt-1.5 text-ofc-caption text-ofc-text-3">
                {fn.leaks[0] ? <>Maior gargalo: <strong className="text-ofc-text">{fn.leaks[0].n} {fn.leaks[0].label}</strong></> : 'Sem gargalos no momento.'}
              </p>
            </div>

            {/* Quem precisa de retorno hoje */}
            <Card className="!p-0 overflow-hidden">
              <div className="px-4 py-3 flex items-center gap-2 border-b border-ofc-line">
                <PhoneCall className="w-4 h-4 text-ofc-text-3" aria-hidden />
                <h2 className="text-ofc-section font-semibold text-ofc-text">Quem precisa de retorno hoje</h2>
                {fu.length > 0 && <span className="text-ofc-body text-ofc-text-3 tabular-nums">{fu.length}</span>}
              </div>
              {fu.length === 0 ? (
                <p className="px-4 py-6 text-ofc-body text-ofc-text-3 text-center">Ninguém para cobrar agora. Os orçamentos estão em dia.</p>
              ) : (
                <ul className="divide-y divide-ofc-line">
                  {shownFu.map(f => <FollowUpRow key={f.opp.key} f={f} canOpen={canOpen} openLink={openLink(f.opp)} onWa={() => setWa(f.opp)} />)}
                </ul>
              )}
              {fu.length > 5 && (
                <button type="button" onClick={() => setShowAllFu(v => !v)} className={cx('w-full py-3 text-ofc-body font-semibold text-ofc-text border-t border-ofc-line hover:bg-ofc-muted', FOCUS)}>
                  {showAllFu ? 'Mostrar menos' : `Ver todos (${fu.length})`}
                </button>
              )}
            </Card>
            </>}

            {/* Lista da etapa */}
            <Card className="!p-0 overflow-hidden">
              <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 border-b border-ofc-line">
                <div className="flex items-baseline flex-wrap gap-x-2">
                  <h2 className="text-ofc-section font-semibold text-ofc-text">{stage === 'interessado' ? 'Interessados' : STAGE_LABEL[stage]}</h2>
                  <span className="text-ofc-body text-ofc-text-3 tabular-nums">{stageCount}</span>
                  <span className="text-ofc-caption text-ofc-text-3">{stage === 'interessado' ? 'pediram preço no WhatsApp, ainda sem orçamento' : stage === 'lembrar' && recClients ? 'por cliente, pela data de lembrar mais próxima' : stage === 'montando' || stage === 'aguardando' ? 'situação de agora' : 'no período'}</span>
                </div>
                <button type="button" onClick={() => setMoreFilters(v => !v)} className={cx(LINK, leadsOnly && 'hidden')}>
                  {moreFilters ? 'Menos filtros' : 'Mais filtros'}{(origin !== 'all' || mechanic !== 'all') && ' •'}
                </button>
              </div>
              {moreFilters && (
                <div className="px-4 py-3 flex flex-wrap gap-2 bg-ofc-muted border-b border-ofc-line">
                  <select aria-label="Origem" className={cx(SELECT, 'max-w-full')} value={origin} onChange={e => setOrigin(e.target.value as typeof origin)}>
                    <option value="all">Origem: todas</option>
                    <option value="checkup">Veio do check-up (inclui os que viraram OS)</option>
                    <option value="os">Orçamento direto na OS</option>
                  </select>
                  {mechanics.length > 0 && (
                    <select aria-label="Mecânico" className={cx(SELECT, 'max-w-full')} value={mechanic} onChange={e => setMechanic(e.target.value)}>
                      <option value="all">Mecânico do check-up: todos</option>
                      {mechanics.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                    </select>
                  )}
                </div>
              )}
              {stage === 'interessado' ? (
                leads.length === 0 ? (
                  <Empty text="Nenhum interessado. No WhatsApp, abra a conversa e toque em “Marcar como interessado”." />
                ) : (
                  <ul className="divide-y divide-ofc-line">
                    {leads.map(l => <LeadRow key={l.id} l={l} canOpen={canOpen} onDiscard={() => discardLead(l)} />)}
                  </ul>
                )
              ) : stage === 'lembrar' && recClients ? (
                recClients.length === 0 ? (
                  <Empty text="Nenhuma recomendação pendente. Quando um cliente pedir para lembrar depois, aparece aqui." />
                ) : (
                  <ul className="divide-y divide-ofc-line">{recClients.map(g => <ClientRow key={g.key} g={g} h={recHandlers} />)}</ul>
                )
              ) : list.length === 0 ? (
                <Empty text={opps.length === 0
                  ? 'Ainda não há orçamentos. Faça um check-up ou envie um orçamento pela OS para começar.'
                  : 'Nada nesta etapa com os filtros escolhidos.'} />
              ) : (
                <ul className="divide-y divide-ofc-line">
                  {list.map(o => <OppRow key={o.key} o={o} canOpen={canOpen} openLink={openLink(o)} onWa={() => setWa(o)} />)}
                </ul>
              )}
            </Card>
            </div>

            <ComercialInsights opps={opps} answered={[...fn.aprovado, ...fn.recusado, ...fn.lembrar]} range={range} />
          </>
        )}
      </div>

      {waRec && (
        <SendWhatsAppModal phone={waRec.customer?.phone ?? ''} customerId={waRec.customer_id} customerName={waRec.customer?.full_name ?? null} sectorKind="comercial"
          messages={[{ key: 'lembrar', label: 'Lembrar do serviço', text:
            `Olá${waRec.customer?.full_name ? ` ${waRec.customer.full_name.trim().split(' ')[0]}` : ''}! Aqui é da ${shop}. ` +
            `Você pediu para lembrarmos destes serviços${waRec.cars.length === 1 ? ` do seu ${waRec.cars[0].split(' · ')[0]}` : ''}:\n` +
            waRec.items.map(i => `• ${i.name}${i.price ? ` — ${fmtBRL(i.price)}` : ''}`).join('\n') +
            `${waRec.total > 0 && waRec.items.length > 1 ? `\nTotal: ${fmtBRL(waRec.total)}` : ''}\nQuer que a gente reserve um horário para fazer?` }]}
          onClose={() => setWaRec(null)} />
      )}

      {wa && (
        <SendWhatsAppModal phone={wa.phone} customerId={wa.customerId} customerName={wa.customerName} sectorKind="comercial" messages={[{ key: 'cobrar', label: 'Retorno do orçamento', text: waMessage(wa) }]} onClose={() => setWa(null)} />
      )}
    </WorkshopLayout>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <div className="px-6 py-10 flex flex-col items-center gap-2 text-center">
      <FileText className="w-5 h-5 text-ofc-text-3" aria-hidden />
      <p className="max-w-sm text-ofc-body text-ofc-text-3">{text}</p>
    </div>
  );
}

function Who({ o }: { o: Opp }) {
  return (
    <div className="min-w-0 flex items-center gap-3">
      {o.plate && <Plate plate={o.plate} />}
      <div className="min-w-0">
        <div className="text-ofc-body font-semibold text-ofc-text truncate">{o.customerName ?? 'Cliente avulso'} <span className="font-normal text-ofc-text-2">· {o.car}</span></div>
        <div className="text-ofc-caption text-ofc-text-3 truncate">
          {o.origin === 'checkup' ? `Check-up${o.saleOsNumber != null ? ` · virou OS nº ${osNo(o.saleOsNumber)}` : ''}` : `Orçamento da OS${o.saleOsNumber != null ? ` nº ${osNo(o.saleOsNumber)}` : ''}`}
          {o.mechanicName && ` · ${o.mechanicName}`}
        </div>
      </div>
    </div>
  );
}

/** Valor alinhado à direita, em coluna fixa no computador */
function Value({ value, prefix = '' }: { value: number; prefix?: string }) {
  return (
    <div className="sm:w-28 shrink-0 sm:text-right text-ofc-body font-bold text-ofc-text tabular-nums">
      {value > 0 ? `${prefix}${fmtBRL(value)}` : <span className="text-ofc-caption font-semibold text-ofc-text-3">sem valor</span>}
    </div>
  );
}

function FollowUpRow({ f, canOpen, openLink, onWa }: { f: FollowUp; canOpen: (p: string) => boolean; openLink: string; onWa: () => void }) {
  const o = f.opp;
  return (
    <li className="px-4 py-3 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
      <div className="flex-1 min-w-0 space-y-1">
        <Who o={o} />
        <div className={cx('text-ofc-caption', f.days >= 5 ? 'text-ofc-danger font-semibold' : 'text-ofc-warning')}>{f.reason}</div>
      </div>
      <Value value={o.value} />
      <div className="flex flex-wrap gap-2 shrink-0">
        {f.action === 'enviar' ? (
          canOpen(openLink) && <Link to={openLink} className={buttonClass('primary', 'sm')}>Enviar orçamento</Link>
        ) : (
          <>
            {o.phone && <Button size="sm" icon={MessageCircle} onClick={onWa}>WhatsApp</Button>}
            {canOpen(openLink) && <Link to={openLink} className={buttonClass('secondary', 'sm')}>{o.origin === 'checkup' ? 'Ver orçamento' : 'Ver OS'}</Link>}
          </>
        )}
        {o.customerId && canOpen('/oficina/clientes') && <Link to={`/oficina/clientes/${o.customerId}`} className={buttonClass('ghost', 'sm')}>Cliente</Link>}
      </div>
    </li>
  );
}

function OppRow({ o, canOpen, openLink, onWa }: { o: Opp; canOpen: (p: string) => boolean; openLink: string; onWa: () => void }) {
  const d = daysSince(o.since);
  const open = o.stage === 'montando' || o.stage === 'aguardando';
  return (
    <li className="px-4 py-3 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
      <div className="flex-1 min-w-0 space-y-1.5">
        <Who o={o} />
        <div className="flex flex-wrap items-center gap-2 text-ofc-caption text-ofc-text-3">
          <StatusChip status={STAGE_STATUS[o.stage]} label={STAGE_LABEL[o.stage]} />
          {o.stage === 'aguardando' && o.viewed && <span className="font-semibold text-ofc-info">Cliente já viu</span>}
          {o.stage === 'aprovado' && o.saleOsId && <span>Virou OS{o.saleOsNumber != null ? ` nº ${osNo(o.saleOsNumber)}` : ''}</span>}
          {d != null && <span>{open ? `parado ${d === 0 ? 'hoje' : `há ${d}d`}` : new Date(o.since!).toLocaleDateString('pt-BR')}</span>}
        </div>
      </div>
      <Value value={o.value} />
      <div className="flex flex-wrap gap-2 shrink-0">
        {o.stage === 'aguardando' && o.phone && <Button size="sm" icon={MessageCircle} onClick={onWa}>WhatsApp</Button>}
        {o.stage === 'aprovado' && o.saleOsId && canOpen('/oficina/os') && <Link to={`/oficina/os/${o.saleOsId}`} className={buttonClass('secondary', 'sm')}>Ver OS</Link>}
        {canOpen(openLink) && (
          <Link to={openLink} className={buttonClass(o.stage === 'montando' ? 'primary' : 'secondary', 'sm')}>
            {o.stage === 'montando' ? 'Montar e enviar' : o.origin === 'checkup' ? 'Ver orçamento' : 'Ver OS'}
          </Link>
        )}
      </div>
    </li>
  );
}

/* ── Interessados (conversas do WhatsApp marcadas como oportunidade) ─────────── */

const leadName = (l: Lead) => l.customer?.full_name ?? l.name ?? fmtPhoneShort(l.phone);
function fmtPhoneShort(p: string) {
  let d = p.replace(/\D/g, '');
  if (d.length > 11 && d.startsWith('55')) d = d.slice(2);
  return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : p;
}
const newOsFor = (l: Lead) => (l.customer_id ? `/oficina/os?nova=1&cliente=${l.customer_id}` : '/oficina/os?nova=1');

function LeadRow({ l, canOpen, onDiscard }: { l: Lead; canOpen: (p: string) => boolean; onDiscard: () => void }) {
  const d = daysSince(l.lead_at);
  const Source = l.source === 'site' ? Globe : MessageCircle;
  return (
    <li className="px-4 py-3 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
      <div className="flex-1 min-w-0 space-y-1">
        <div className="text-ofc-body font-semibold text-ofc-text truncate">{leadName(l)} <span className="font-normal text-ofc-text-2">· {l.lead_note ?? 'sem descrição'}</span></div>
        <div className="flex items-center gap-1.5 text-ofc-caption text-ofc-text-3">
          <Source className="w-3.5 h-3.5 shrink-0" aria-hidden />
          <span>{l.source === 'site' ? 'pelo site' : 'pelo WhatsApp'} · {d === 0 ? 'hoje' : `há ${d}d`}{l.lead_by ? ` · marcado por ${l.lead_by}` : ''}{!l.customer_id ? ' · sem cadastro' : ''}</span>
        </div>
      </div>
      <Value value={Number(l.lead_value ?? 0)} prefix="~" />
      <div className="flex flex-wrap gap-2 shrink-0">
        {canOpen('/oficina/inbox') && <Link to={`/oficina/inbox?conversa=${l.id}`} className={buttonClass('secondary', 'sm')}><MessageCircle className="w-4 h-4" aria-hidden />Conversa</Link>}
        {canOpen('/oficina/os') && <Link to={newOsFor(l)} className={buttonClass('primary', 'sm')}>Montar orçamento</Link>}
        <Button variant="ghost" size="sm" onClick={onDiscard}>Descartar</Button>
      </div>
    </li>
  );
}

/* ── Quadro em colunas (como o pipeline do Cockpit) ─────────────────────────── */

type Fn = ReturnType<typeof funnelOf>;
const COLUMNS: { key: Stage; title: string; icon: LucideIcon; hint: string; empty: string }[] = [
  { key: 'montando',   title: 'Montando orçamento', icon: Wrench,      hint: 'agora',      empty: 'Nenhum orçamento sendo montado' },
  { key: 'aguardando', title: 'Aguardando cliente', icon: Clock,       hint: 'agora',      empty: 'Ninguém aguardando resposta' },
  { key: 'aprovado',   title: 'Aprovado',           icon: CircleCheck, hint: 'no período', empty: 'Nenhum aprovado no período' },
  { key: 'recusado',   title: 'Perdido',            icon: CircleX,     hint: 'no período', empty: 'Nenhum perdido no período' },
  { key: 'lembrar',    title: 'Lembrar depois',     icon: Bell,        hint: 'no período', empty: 'Nada para lembrar' },
];

function Board({ leads, leadsValue, fn, canOpen, openLink, onWa, onDiscardLead, recClients, recsValue, recHandlers }: {
  leads: Lead[] | null; leadsValue: number; fn: Fn;
  recClients: ClientRecs[] | null; recsValue: number; recHandlers: Parameters<typeof ClientCard>[0]['h'];
  canOpen: (p: string) => boolean; openLink: (o: Opp) => string;
  onWa: (o: Opp) => void; onDiscardLead: (l: Lead) => void;
}) {
  return (
    <div className="grid grid-flow-col auto-cols-[minmax(240px,1fr)] gap-3 overflow-x-auto pb-2 [scrollbar-width:thin]">
      {leads && (
        <Column title="Interessados" icon={MessageCircle} n={leads.length} value={leadsValue} approx
          hint="sem orçamento ainda" empty="Marque no WhatsApp: “Marcar como interessado”">
          {leads.map(l => <LeadCard key={l.id} l={l} canOpen={canOpen} onDiscard={() => onDiscardLead(l)} />)}
        </Column>
      )}
      {COLUMNS.map(c => c.key === 'lembrar' && recClients ? (
        <Column key={c.key} title={c.title} icon={c.icon} n={recClients.length} value={recsValue} hint="um card por cliente" empty={c.empty}>
          {recClients.map(g => <ClientCard key={g.key} g={g} h={recHandlers} />)}
        </Column>
      ) : (
        <Column key={c.key} title={c.title} icon={c.icon} n={fn[c.key].length} value={fn.values[c.key]} hint={c.hint} empty={c.empty}>
          {[...fn[c.key]]
            .sort((a, b) => (c.key === 'montando' || c.key === 'aguardando')
              ? (daysSince(b.since) ?? 0) - (daysSince(a.since) ?? 0)
              : (b.since ?? '').localeCompare(a.since ?? ''))
            .map(o => <OppCard key={o.key} o={o} canOpen={canOpen} openLink={openLink(o)} onWa={() => onWa(o)} />)}
        </Column>
      ))}
    </div>
  );
}

function Column({ title, icon: Icon, n, value, hint, empty, approx, children }: {
  title: string; icon: LucideIcon; n: number; value: number; hint: string; empty: string; approx?: boolean;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col rounded-ofc-card border border-ofc-line bg-ofc-muted h-[calc(100vh-360px)] min-h-[340px] overflow-hidden">
      <header className="px-3 py-2.5 border-b border-ofc-line bg-ofc-surface">
        <div className="flex items-center gap-2">
          <Icon className="w-4 h-4 shrink-0 text-ofc-text-3" aria-hidden />
          <h3 className="text-ofc-body font-semibold text-ofc-text truncate">{title}</h3>
          <span className="ml-auto text-ofc-body font-semibold text-ofc-text-2 tabular-nums">{n}</span>
        </div>
        <div className="flex items-baseline justify-between gap-2 mt-0.5">
          <span className="text-ofc-body font-bold text-ofc-text tabular-nums">{approx && value > 0 ? '~' : ''}{fmtBRL(value)}</span>
          <span className="text-ofc-label text-ofc-text-3 truncate">{hint}</span>
        </div>
      </header>
      <div className="flex-1 min-h-0 p-2 space-y-2 overflow-y-auto [scrollbar-width:thin]">
        {n === 0
          ? <p className="px-3 py-6 text-center text-ofc-caption text-ofc-text-3">{empty}</p>
          : children}
      </div>
    </section>
  );
}

/** Tempo parado: "hoje" / "12d" — vermelho a partir de 5 dias */
function Age({ days, open }: { days: number | null; open: boolean }) {
  if (days == null) return null;
  const late = open && days >= 5;
  return (
    <span className={cx('shrink-0 text-ofc-label font-semibold px-1.5 rounded-md', late ? 'bg-ofc-danger-soft text-ofc-danger' : 'bg-ofc-muted text-ofc-text-2')}
      title={open ? 'Parado nesta etapa' : undefined}>
      {days === 0 ? 'hoje' : `${days}d`}
    </span>
  );
}

const cardCls = 'block rounded-ofc bg-ofc-surface border border-ofc-line shadow-ofc hover:border-ofc-line-strong transition-colors';
const actionCls = cx('inline-flex items-center gap-1 text-ofc-caption font-semibold px-2 py-1.5 rounded-md', FOCUS);

function OppCard({ o, canOpen, openLink, onWa }: { o: Opp; canOpen: (p: string) => boolean; openLink: string; onWa: () => void }) {
  const open = o.stage === 'montando' || o.stage === 'aguardando';
  const days = open ? daysSince(o.since) : null;
  const osLabel = o.origin === 'checkup' ? 'Check-up' : `OS ${o.saleOsNumber != null ? osNo(o.saleOsNumber) : ''}`;
  const body = (
    <div className="p-3">
      <div className="flex items-start gap-2">
        <p className="text-ofc-body font-semibold text-ofc-text leading-tight flex-1 min-w-0 truncate">{o.customerName ?? 'Cliente avulso'}</p>
        <Age days={days} open={open} />
      </div>
      <p className="text-ofc-caption text-ofc-text-2 truncate mt-0.5">{o.car}</p>
      <div className="flex items-center justify-between gap-2 mt-2">
        <span className="text-ofc-label text-ofc-text-3 truncate">
          {osLabel}{o.plate ? ` · ${o.plate}` : ''}
          {!open && o.since ? ` · ${new Date(o.since).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}` : ''}
        </span>
        <span className="text-ofc-body font-bold text-ofc-text tabular-nums shrink-0">
          {o.value > 0 ? fmtBRL(o.value) : <span className="text-ofc-caption font-semibold text-ofc-text-3">sem valor</span>}
        </span>
      </div>
      {o.stage === 'aguardando' && o.viewed && <p className="text-ofc-label font-semibold text-ofc-info mt-1">Cliente já viu o orçamento</p>}
    </div>
  );
  return (
    <div className={cardCls}>
      {canOpen(openLink) ? <Link to={openLink}>{body}</Link> : body}
      {o.stage === 'aguardando' && o.phone && (
        <div className="flex justify-end border-t border-ofc-line px-2 py-1">
          <button type="button" onClick={onWa} className={cx(actionCls, 'text-ofc-text hover:bg-ofc-muted')}><MessageCircle className="w-3.5 h-3.5" aria-hidden />Cobrar</button>
        </div>
      )}
    </div>
  );
}

function LeadCard({ l, canOpen, onDiscard }: { l: Lead; canOpen: (p: string) => boolean; onDiscard: () => void }) {
  const days = daysSince(l.lead_at);
  const body = (
    <div className="p-3">
      <div className="flex items-start gap-2">
        <p className="text-ofc-body font-semibold text-ofc-text leading-tight flex-1 min-w-0 truncate">{leadName(l)}</p>
        <Age days={days} open={days != null && days >= 3 ? true : false} />
      </div>
      <p className="text-ofc-caption text-ofc-text-2 line-clamp-2 mt-0.5">{l.lead_note ?? 'sem descrição'}</p>
      <div className="flex items-center justify-between gap-2 mt-2">
        <span className="text-ofc-label text-ofc-text-3">{l.source === 'site' ? 'Site' : 'WhatsApp'}</span>
        <span className="text-ofc-body font-bold text-ofc-text tabular-nums">
          {l.lead_value ? `~${fmtBRL(Number(l.lead_value))}` : <span className="text-ofc-caption font-semibold text-ofc-text-3">sem valor</span>}
        </span>
      </div>
    </div>
  );
  return (
    <div className={cardCls}>
      {canOpen('/oficina/inbox') ? <Link to={`/oficina/inbox?conversa=${l.id}`} title="Abrir a conversa">{body}</Link> : body}
      <div className="flex items-center gap-1 border-t border-ofc-line px-2 py-1">
        {canOpen('/oficina/os') && (
          <Link to={newOsFor(l)} className={cx(actionCls, 'text-ofc-text hover:bg-ofc-muted')}><Plus className="w-3.5 h-3.5" aria-hidden />Orçamento</Link>
        )}
        <button type="button" onClick={onDiscard} className={cx(actionCls, 'ml-auto text-ofc-text-3 hover:text-ofc-danger hover:bg-ofc-danger-soft')}><X className="w-3.5 h-3.5" aria-hidden />Descartar</button>
      </div>
    </div>
  );
}
