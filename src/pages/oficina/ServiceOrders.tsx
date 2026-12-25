import { PageHeader } from '@/components/oficina-ui/PageHeader';
import { CalendarDays as CalendarDaysIcon, ClipboardList, Columns3, List as ListIcon, Plus as PlusIcon, Search, SearchX, Wrench } from 'lucide-react';
import { Button } from '@/components/oficina-ui/Button';
import { EmptyState, ListSkeleton } from '@/components/oficina-ui/States';
import { cx, FOCUS } from '@/components/oficina-ui/cx';
import { useEffect, useState } from 'react';
import WorkshopLayout from '@/components/layout/WorkshopLayout';
import { supabase } from '@/lib/supabase';
import { fetchAll } from '@/lib/fetchAll';
import { useAuth } from '@/contexts/AuthContext';
import type {
  ServiceOrder, Customer, Vehicle,
  OsStatus, WorkshopMechanic, ServiceOrderPause,
} from '@/types/database';
import OsCardNew from '@/components/os/OsCard';
import OsBoard from '@/components/os/OsBoard';
import { toast } from '@/components/ui/Toast';
import NewOsModal, { type NewOsPreset } from '@/components/os/NewOsModal';
import { OS_STATUS_FLOW, openPause, osStatusLabel, statusChange } from '@/components/os/osHelpers';
import { sessionAllows, useOperator } from '@/lib/operators';
import { useCheckupAccess } from '@/lib/checkupAccess';
import { MyCommissionSummary, useMyCommission } from '@/components/os/MyCommission';
import { MyGoalCard } from '@/components/goals/Goals';
import { useNavigate, useSearchParams } from 'react-router-dom';

/* ─── tipos locais ──────────────────────────────────────────── */
type OsRow = ServiceOrder & {
  customer: Customer | null;
  vehicle:  Vehicle  | null;
  mechanic: WorkshopMechanic | null;
  pauses?: ServiceOrderPause[];
  /** Quem fez cada item (o filtro por responsável e a busca olham também os itens) */
  item_people?: { workshop_mechanic_id?: string | null; mechanic: { name: string } | null }[];
};

type PeriodFilter = 'all' | 'today' | 'yesterday' | 'week' | 'month' | 'custom';
const PERIODS: [PeriodFilter, string][] = [
  ['all', 'Todo período'], ['today', 'Hoje'], ['yesterday', 'Ontem'], ['week', '7 dias'], ['month', '30 dias'], ['custom', 'Escolher datas'],
];
const PERIOD_LABEL: Record<PeriodFilter, string> = Object.fromEntries(PERIODS) as Record<PeriodFilter, string>;

/** Período escolhido → [início, fim) em ms; null = sem limite */
/** Lista enxuta: só o que os cartões e o quadro mostram (economiza dados do Supabase) */
const OS_LIST_COLS = 'id, workshop_id, vehicle_id, customer_id, workshop_mechanic_id, executor, title, category, status, price, '
  + 'created_at, started_at, completed_at, scheduled_at, estimated_hours, km_reading, parts_cost, labor_cost, number, '
  + 'source, quote_status, approval_requested_at, approved_at, rework_of_id, paid_amount, counter_discount, paid_at, pay_later_due, '
  + 'customer:customers(id, full_name, phone), vehicle:vehicles(id, plate, make, model, year), '
  + 'mechanic:workshop_mechanics!fk_so_workshop_mechanic(id, name, photo_url), pauses:service_order_pauses(id, reason, started_at, ended_at), '
  + 'item_people:service_order_items!service_order_items_service_order_id_fkey(workshop_mechanic_id, mechanic:workshop_mechanics(name))';
const ACTIVE_STATUSES = ['open', 'awaiting_approval', 'approved', 'in_progress'];
const RECENT_DAYS = 120;

function periodRange(p: PeriodFilter, from: string, to: string): [number | null, number | null] {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const t = today.getTime(), day = 86400000;
  if (p === 'today') return [t, null];
  if (p === 'yesterday') return [t - day, t];
  if (p === 'week') return [t - 6 * day, null];
  if (p === 'month') return [t - 29 * day, null];
  if (p === 'custom') return [
    from ? new Date(`${from}T00:00:00`).getTime() : null,
    to ? new Date(`${to}T00:00:00`).getTime() + day : null,
  ];
  return [null, null];
}

/* ─── constantes ────────────────────────────────────────────── */
const STATUSES: readonly OsStatus[] = OS_STATUS_FLOW;
/** Etapas antes de o serviço começar (filtro "Agendadas") */
const PRE_START: OsStatus[] = ['open', 'awaiting_approval', 'approved'];


const STATUS_OPTIONS: [OsStatus | 'all', string][] = [
  ['all', 'Todas as situações'], ['open', 'Abertas'], ['awaiting_approval', 'Aguardando aprovação'], ['approved', 'Aprovadas'],
  ['in_progress', 'Em andamento'], ['completed', 'Concluídas'], ['cancelled', 'Canceladas'],
];

const CONTROL = cx('shrink-0 h-11 sm:h-9 rounded-ofc border text-base sm:text-ofc-body font-medium', FOCUS);
const controlTone = (on: boolean) => on ? 'bg-ofc-navy border-ofc-navy text-white' : 'bg-ofc-surface border-ofc-line-strong text-ofc-text-2 hover:bg-ofc-muted';

/* ══════════════════════════════════════════════════════════════
   Componente principal
══════════════════════════════════════════════════════════════ */
export default function ServiceOrders() {
  const { user, currentWorkshop } = useAuth();

  const shop = currentWorkshop;
  const [list, setList]                   = useState<OsRow[]>([]);
  const [internalMechs, setInternalMechs] = useState<WorkshopMechanic[]>([]);

  const [loading, setLoading]             = useState(true);
  const [filterStatus, setFilterStatus]   = useState<OsStatus|'all'>('all');
  const [filterMech, setFilterMech]       = useState('all');
  const [filterPeriod, setFilterPeriod]   = useState<PeriodFilter>('all');
  const [periodFrom, setPeriodFrom]       = useState('');
  const [periodTo, setPeriodTo]           = useState('');
  const [search, setSearch]               = useState('');
  /** OS antigas (concluídas/canceladas há mais de RECENT_DAYS dias) só carregam quando precisa */
  const [allLoaded, setAllLoaded]         = useState(false);
  const [loadingOlder, setLoadingOlder]   = useState(false);
  const [onlyScheduled, setOnlyScheduled] = useState(false);
  // Lista ou quadro em colunas (só no computador); fica guardado no aparelho
  const [view, setViewState] = useState<'lista' | 'colunas'>(() => {
    try { return localStorage.getItem('os_view') === 'colunas' ? 'colunas' : 'lista'; } catch { return 'lista'; }
  });
  const setView = (v: 'lista' | 'colunas') => { setViewState(v); try { localStorage.setItem('os_view', v); } catch { /* sem localStorage */ } };
  const op = useOperator();
  // Mecânico (PIN): só as OS dele (responsável ou que fez algum serviço), sem valores e sem ações comerciais
  const access = useCheckupAccess();
  const mech = access.isMechanic;
  const [myOsIds, setMyOsIds] = useState<Set<string> | null>(null);
  // Comissão dele (só leitura)
  const myComm = useMyCommission(currentWorkshop?.id, mech ? access.mechanicId : null);
  const canOpen = (path: string) => !op.balcao || !op.session || sessionAllows(op.session, path);
  const [newOs, setNewOs]                 = useState<NewOsPreset | null>(null);
  /* ── links antigos (?os=<id>) → página da OS ── */
  const nav = useNavigate();
  const [searchParams] = useSearchParams();
  const linkedOsId = searchParams.get('os');
  useEffect(() => {
    if (linkedOsId) nav(`/oficina/os/${linkedOsId}`, { replace: true });
  }, [linkedOsId, nav]);

  /* ── ?nova=1&cliente=<id>&veiculo=<id> → abre a Nova OS já com o cliente (ficha do cliente) ── */
  const newForCustomer = searchParams.get('nova') === '1' ? searchParams.get('cliente') : null;
  const newForVehicle = searchParams.get('veiculo');
  useEffect(() => {
    if (!newForCustomer) return;
    setNewOs({ customerId: newForCustomer, vehicleId: newForVehicle, titles: searchParams.getAll('servico').filter(Boolean) });
    nav('/oficina/os', { replace: true });
  }, [newForCustomer, newForVehicle, nav]);

  const openOs = (os: OsRow) => nav(`/oficina/os/${os.id}`);

  /* ── persistência de filtros (localStorage por oficina) ── */
  // Mecânico tem os filtros dele (não herda os do gestor no mesmo aparelho)
  const prefsKey = currentWorkshop ? `os-prefs:${currentWorkshop.id}${mech ? ':mecanico' : ''}` : null;
  useEffect(() => {
    if (!prefsKey) return;
    try {
      const raw = localStorage.getItem(prefsKey);
      if (raw) {
        const p = JSON.parse(raw);
        if (p.filterStatus) setFilterStatus(p.filterStatus);
        if (p.filterMech)   setFilterMech(p.filterMech);
        if (p.filterPeriod && PERIOD_LABEL[p.filterPeriod as PeriodFilter]) setFilterPeriod(p.filterPeriod);
        if (typeof p.onlyScheduled === 'boolean') setOnlyScheduled(p.onlyScheduled);
        // Datas escolhidas ("Escolher datas") e busca: voltar da OS cai na mesma pesquisa
        if (typeof p.periodFrom === 'string') setPeriodFrom(p.periodFrom);
        if (typeof p.periodTo === 'string') setPeriodTo(p.periodTo);
        if (typeof p.search === 'string') setSearch(p.search);
      }
    } catch { /* ignore */ }
    // só ao carregar a oficina
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefsKey]);

  useEffect(() => {
    if (!prefsKey) return;
    try {
      localStorage.setItem(prefsKey, JSON.stringify({ filterStatus, filterMech, filterPeriod, onlyScheduled, periodFrom, periodTo, search }));
    } catch { /* ignore */ }
  }, [prefsKey, filterStatus, filterMech, filterPeriod, onlyScheduled, periodFrom, periodTo, search]);

  // OS em que o mecânico fez algum serviço (sem ser o responsável da OS)
  useEffect(() => {
    if (!mech || !access.mechanicId) { setMyOsIds(null); return; }
    supabase.from('service_order_items').select('service_order_id').eq('workshop_mechanic_id', access.mechanicId)
      .then(({ data }) => setMyOsIds(new Set(((data ?? []) as { service_order_id: string }[]).map(r => r.service_order_id))));
  }, [mech, access.mechanicId]);

  useEffect(() => {
    if (!user || !currentWorkshop) return;
    setLoading(true);
    Promise.all([
      fetchOS(currentWorkshop.id),
      fetchMechs(currentWorkshop.id),
    ]).finally(() => setLoading(false));
  }, [user, currentWorkshop?.id]);

  /** Só abertas + últimos RECENT_DAYS dias; as antigas vêm sob demanda (busca, período antigo ou botão) */
  async function fetchOS(wid: string, all = false) {
    // Em páginas: o Supabase devolve no máximo 1000 linhas por consulta
    const page = (from: number, to: number, filter: 'active' | 'recent' | 'all') => {
      let q = supabase.from('service_orders').select(OS_LIST_COLS).eq('workshop_id', wid);
      if (filter === 'active') q = q.in('status', ACTIVE_STATUSES);
      else if (filter === 'recent') {
        const since = new Date(Date.now() - RECENT_DAYS * 86400000).toISOString();
        q = q.not('status', 'in', `(${ACTIVE_STATUSES.join(',')})`)
          .or(`created_at.gte.${since},completed_at.gte.${since},paid_at.gte.${since}`);
      }
      return q.order('created_at', { ascending: false }).order('id').range(from, to);
    };
    const parts = all
      ? [await fetchAll((a, b) => page(a, b, 'all'))]
      : await Promise.all([fetchAll((a, b) => page(a, b, 'active')), fetchAll((a, b) => page(a, b, 'recent'))]);
    const rows = parts.flatMap(r => (r.data as unknown as OsRow[]) ?? []);
    rows.sort((a, b) => b.created_at.localeCompare(a.created_at));
    setList(rows);
    setAllLoaded(all);
  }
  async function loadOlder() {
    if (allLoaded || loadingOlder || !currentWorkshop) return;
    setLoadingOlder(true);
    await fetchOS(currentWorkshop.id, true);
    setLoadingOlder(false);
  }
  async function fetchMechs(wid: string) {
    const { data } = await supabase
      .from('workshop_mechanics').select('*').eq('workshop_id', wid).eq('active', true).order('name');
    setInternalMechs((data as WorkshopMechanic[]) ?? []);
  }
  /* ── equipe: o cadastro fica em /oficina/equipe (a Nova OS leva para lá) ── */
  function openNewMech() { nav('/oficina/equipe/novo'); }

  /* ── status ── */
  async function updateStatus(os: OsRow, status: OsStatus, opts: { channel?: string; declined?: boolean } = {}) {
    if (status === 'cancelled' && !opts.declined && !confirm('Cancelar esta OS?')) return;
    const { patch, message } = statusChange(os, status, opts);
    // Concluir/cancelar com o serviço pausado: encerra a pausa no mesmo momento
    let pauses = os.pauses;
    if ((status === 'completed' || status === 'cancelled') && openPause(os.pauses)) {
      const endedAt = new Date().toISOString();
      await supabase.from('service_order_pauses').update({ ended_at: endedAt })
        .eq('service_order_id', os.id).is('ended_at', null);
      pauses = os.pauses?.map(p => p.ended_at ? p : { ...p, ended_at: endedAt });
    }
    const { error } = await supabase.from('service_orders').update(patch).eq('id', os.id);
    if (error) {
      toast.error('Erro ao atualizar a situação: ' + error.message);
      return;
    }
    setList(prev => prev.map(o => o.id === os.id ? { ...o, ...patch, pauses } as OsRow : o));
    toast.success(message);
  }

  /* ── copiar link da OS ── */
  function copyOsLink(os: OsRow) {
    const url = `${window.location.origin}/oficina/os/${os.id}`;
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(url)
        .then(() => toast.success('Link copiado — abre esta OS para quem estiver logado na oficina'))
        .catch(() => toast.error('Não foi possível copiar o link'));
    } else {
      toast.info(url);
    }
  }

  /* ─── período ─── */
  const [pStart, pEnd] = periodRange(filterPeriod, periodFrom, periodTo);
  // Buscou algo ou escolheu um período antigo: traz também as OS antigas
  const needsOlder = search.trim().length >= 2
    || (pStart !== null && pStart < Date.now() - RECENT_DAYS * 86400000);
  useEffect(() => { if (needsOlder) loadOlder(); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsOlder]);
  // A OS entra se foi aberta, concluída ou paga dentro do período
  const inPeriod = (o: OsRow) => (pStart === null && pEnd === null)
    || [o.created_at, o.completed_at, o.paid_at].some(d => {
      if (!d) return false;
      const x = new Date(d).getTime();
      return (pStart === null || x >= pStart) && (pEnd === null || x < pEnd);
    });
  /* ─── listas filtradas ───────────────────────────────────── */
  // Filtros de período, mecânico e busca (sem o de status) — os contadores dos chips usam esta base
  const mine = (o: OsRow) => !!access.mechanicId
    && o.status !== 'cancelled'
    && (o.workshop_mechanic_id === access.mechanicId || !!myOsIds?.has(o.id));
  /** Passa nos filtros de mecânico, período e busca (o período pode ser desligado: o quadro usa isso nas colunas de trabalho) */
  const passes = (o: OsRow, withPeriod: boolean) => {
    if (mech) { if (!mine(o)) return false; }
    else if (filterMech !== 'all') {
      const who = o.executor === 'platform' ? 'platform' : o.workshop_mechanic_id ?? 'none';
      // Responsável = o geral da OS ou quem fez algum item dela
      const inItems = (o.item_people ?? []).some(i => i.workshop_mechanic_id === filterMech);
      if (who !== filterMech && !inItems) return false;
    }
    if (withPeriod && !inPeriod(o)) return false;
    if (search) {
      const q = search.toLowerCase();
      return (
        o.title.toLowerCase().includes(q) ||
        (o.number != null && (String(o.number) === q.replace(/^0+/, '') || String(o.number).padStart(4, '0').includes(q))) ||
        (o.customer?.full_name ?? '').toLowerCase().includes(q) ||
        (o.vehicle?.plate ?? '').toLowerCase().includes(q) ||
        (o.mechanic?.name ?? '').toLowerCase().includes(q) ||
        (o.item_people ?? []).some(i => (i.mechanic?.name ?? '').toLowerCase().includes(q))
      );
    }
    return true;
  };
  const base = list.filter(o => passes(o, true));
  /** Quadro: o que está pendente (aberta, aprovada, em andamento) aparece sempre; o período vale para as concluídas */
  const boardBase = list.filter(o => passes(o, !ACTIVE_STATUSES.includes(o.status)));
  const isScheduled = (o: OsRow) => !!o.scheduled_at && PRE_START.includes(o.status);
  const scheduledCount = base.filter(isScheduled).length;
  const byStatus = filterStatus === 'all' ? base : base.filter(o => o.status === filterStatus);
  // Agendadas: só as que ainda não começaram, da mais próxima para a mais distante
  const filtered = onlyScheduled
    ? byStatus.filter(isScheduled).sort((a, b) => a.scheduled_at!.localeCompare(b.scheduled_at!))
    : byStatus;

  const counts  = STATUSES.reduce((acc, s) => ({ ...acc, [s]: base.filter(o => o.status === s).length }), {} as Record<string, number>);
  const otherFilters = filterStatus !== 'all' || filterMech !== 'all' || filterPeriod !== 'all' || !!search;
  const hasFilters = otherFilters || onlyScheduled;
  function clearFilters() {
    setFilterStatus('all'); setFilterMech('all'); setFilterPeriod('all');
    setPeriodFrom(''); setPeriodTo(''); setSearch(''); setOnlyScheduled(false);
  }

  /* ══════════════════════════════════════════════ RENDER ══ */
  return (
    <WorkshopLayout>

      {/* Cabeçalho */}
      <div className="ofc-os mb-5">
      <PageHeader title={mech ? 'Minhas OS' : 'Ordens de serviço'}
        subtitle={mech ? `${list.filter(mine).length} OS suas` : allLoaded ? `${list.length} OS cadastradas` : `${list.length} OS · abertas e dos últimos ${RECENT_DAYS} dias`}
        actions={<>
          <div className="hidden md:flex rounded-ofc border border-ofc-line-strong bg-ofc-surface p-0.5" role="group" aria-label="Visualização">
            {(['lista', 'colunas'] as const).map(v => {
              const Icon = v === 'lista' ? ListIcon : Columns3;
              return (
                <button key={v} type="button" onClick={() => setView(v)} aria-pressed={view === v}
                  className={cx('inline-flex items-center gap-1.5 h-8 px-3 rounded-md text-ofc-body font-semibold', FOCUS, view === v ? 'bg-ofc-navy text-white' : 'text-ofc-text-2 hover:bg-ofc-muted')}>
                  <Icon className="w-4 h-4" aria-hidden />{v === 'lista' ? 'Lista' : 'Colunas'}
                </button>
              );
            })}
          </div>
          {canOpen('/oficina/agenda') && (
            <button onClick={() => nav('/oficina/agenda')} className="btn-secondary"><CalendarDaysIcon className="w-4 h-4" aria-hidden />Agenda</button>
          )}
          {!mech && <button onClick={() => setNewOs({})} className="btn-primary"><PlusIcon className="w-4 h-4" aria-hidden />Nova OS</button>}
        </>} />
      </div>

      {mech && access.mechanicId && <MyCommissionSummary c={myComm} />}
      {mech && access.mechanicId && currentWorkshop && <MyGoalCard wid={currentWorkshop.id} mechanicId={access.mechanicId} />}

      {mech && access.ready && !access.mechanicId && (
        <div className="mb-4 rounded-ofc-card border border-ofc-line bg-ofc-warning-soft px-4 py-3 text-ofc-body text-ofc-text">
          Seu acesso ainda não está ligado ao seu nome na Equipe. Peça ao gestor para ligar em <strong>Acessos e funções</strong> —
          aí aparecem aqui as suas OS.
        </div>
      )}

      <div className="space-y-3">
        {/* Filtros numa fileira só (no celular a busca fica em cima e o resto rola de lado) */}
        <div className="flex flex-col md:flex-row md:items-center gap-2 min-w-0">
          <label className="relative md:flex-1 md:min-w-[150px] md:max-w-[240px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-ofc-text-3" aria-hidden />
            <input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="OS, cliente, placa, mecânico" aria-label="Buscar OS, cliente, placa ou mecânico"
              className={cx('w-full h-11 sm:h-9 pl-9 pr-3 rounded-ofc border border-ofc-line-strong bg-ofc-surface text-base sm:text-ofc-body text-ofc-text placeholder:text-ofc-text-3', FOCUS)} />
          </label>
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar min-w-0 p-1 -m-1">
            {/* no quadro as colunas já são a situação */}
            <select aria-label="Situação" value={filterStatus} onChange={e => setFilterStatus(e.target.value as OsStatus | 'all')}
              className={cx(CONTROL, controlTone(filterStatus !== 'all'), 'px-2', view === 'colunas' && 'md:hidden')}>
              {STATUS_OPTIONS.map(([k, l]) => <option key={k} value={k} className="bg-ofc-surface text-ofc-text">{l} ({k === 'all' ? base.length : counts[k] ?? 0})</option>)}
            </select>
            <select aria-label="Período" value={filterPeriod} onChange={e => setFilterPeriod(e.target.value as PeriodFilter)}
              className={cx(CONTROL, controlTone(filterPeriod !== 'all'), 'px-2')}>
              {PERIODS.map(([k, l]) => <option key={k} value={k} className="bg-ofc-surface text-ofc-text">{l}</option>)}
            </select>
            {filterPeriod === 'custom' && <>
              <input type="date" aria-label="De" className={cx(CONTROL, controlTone(false), 'px-2')} value={periodFrom} onChange={e => setPeriodFrom(e.target.value)} />
              <span className="text-ofc-caption text-ofc-text-3">até</span>
              <input type="date" aria-label="Até" className={cx(CONTROL, controlTone(false), 'px-2')} value={periodTo} onChange={e => setPeriodTo(e.target.value)} />
            </>}
            {!mech && <select aria-label="Responsável" value={filterMech} onChange={e => setFilterMech(e.target.value)}
              className={cx(CONTROL, controlTone(filterMech !== 'all'), 'px-2 max-w-[190px]')}>
              <option value="all" className="bg-ofc-surface text-ofc-text">Todos os responsáveis</option>
              <option value="none" className="bg-ofc-surface text-ofc-text">Sem responsável</option>
              <option value="platform" className="bg-ofc-surface text-ofc-text">Mecânico da plataforma</option>
              {internalMechs.map(m => <option key={m.id} value={m.id} className="bg-ofc-surface text-ofc-text">{m.name}</option>)}
            </select>}
            <button type="button" onClick={() => setOnlyScheduled(v => !v)} aria-pressed={onlyScheduled}
              className={cx(CONTROL, controlTone(onlyScheduled), 'inline-flex items-center gap-2 px-3 whitespace-nowrap')}>
              <CalendarDaysIcon className="w-4 h-4" aria-hidden />Agendadas <span className="tabular-nums opacity-70">{scheduledCount}</span>
            </button>
          </div>
        </div>

        {hasFilters && (() => {
          const labels = [
            filterPeriod !== 'all' && PERIOD_LABEL[filterPeriod],
            onlyScheduled && 'Só agendadas',
            filterStatus !== 'all' && `Situação: ${osStatusLabel({ status: filterStatus })}`,
            !mech && filterMech !== 'all' && `Responsável: ${filterMech === 'none' ? 'sem responsável' : filterMech === 'platform' ? 'plataforma' : internalMechs.find(m => m.id === filterMech)?.name ?? '—'}`,
            search && `Busca: “${search}”`,
          ].filter(Boolean) as string[];
          return (
            <p className="text-ofc-caption text-ofc-text-3 flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-semibold text-ofc-text-2">Filtros ativos: {labels.join(' · ')}.</span>
              <span>Outra pessoa ou outro computador pode estar com filtros diferentes.</span>
              <button type="button" onClick={clearFilters} className={cx('font-bold text-ofc-text underline rounded', FOCUS)}>Limpar filtros</button>
            </p>
          );
        })()}

        {loading || (mech && (!access.ready || (!!access.mechanicId && myOsIds === null))) ? (
          <ListSkeleton rows={5} />
        ) : view === 'colunas' && typeof window !== 'undefined' && window.matchMedia('(min-width: 768px)').matches ? (
          <OsBoard
            list={onlyScheduled ? boardBase.filter(isScheduled) : boardBase}
            mechanicView={mech}
            onOpen={openOs}
            onMove={(os, to) => updateStatus(os, to)}
            onShowAllDone={() => { setView('lista'); setFilterStatus('completed'); }}
          />
        ) : filtered.length === 0 ? (
          mech ? (
            <EmptyState icon={Wrench} title={hasFilters ? 'Nenhuma OS sua com esses filtros' : 'Nenhuma OS sua ainda'}
              description="Aqui aparecem as OS em que você é o responsável ou fez algum serviço." />
          ) : list.length === 0 ? (
            <EmptyState icon={ClipboardList} title="Nenhuma OS ainda" description="Crie a sua primeira ordem de serviço."
              action={<Button variant="primary" icon={PlusIcon} onClick={() => setNewOs({})}>Nova OS</Button>} />
          ) : onlyScheduled && !otherFilters ? (
            <EmptyState icon={CalendarDaysIcon} title="Nenhum serviço agendado" description='Ao criar uma OS, escolha "Agendar para uma data".'
              action={<Button variant="primary" icon={PlusIcon} onClick={() => setNewOs({ schedule: true })}>Agendar OS</Button>} />
          ) : (
            <EmptyState icon={SearchX} title="Nenhuma OS com esses filtros" description="Ajuste a busca ou limpe os filtros para ver mais resultados."
              action={<>
                <Button onClick={clearFilters}>Limpar filtros</Button>
                <Button variant="primary" icon={PlusIcon} onClick={() => setNewOs({})}>Nova OS</Button>
              </>} />
          )
        ) : (
          <div className="bg-ofc-surface border border-ofc-line rounded-ofc-card shadow-ofc divide-y divide-ofc-line overflow-hidden">
            {filtered.map(os => (
              <OsCardNew
                key={os.id}
                os={os}
                onClick={() => openOs(os)}
                onChangeStatus={(status, opts) => updateStatus(os, status, opts)}
                onCopyLink={() => copyOsLink(os)}
                mechanicView={mech}
                myCommission={mech ? myComm.byOs.get(os.id)?.value : undefined}
              />
            ))}
          </div>
        )}
        {!loading && !allLoaded && (
          <div className="text-center pt-1">
            <Button onClick={loadOlder} disabled={loadingOlder} className="!whitespace-normal !h-auto min-h-11 sm:min-h-10 py-2">
              {loadingOlder ? 'Carregando…' : `Mostrar OS mais antigas (concluídas há mais de ${RECENT_DAYS} dias)`}
            </Button>
          </div>
        )}
      </div>

      {/* ══ NOVA OS (rápida, pela placa) ══ */}
      {newOs && shop && (
        <NewOsModal
          workshopId={shop.id}
          preset={newOs}
          onClose={() => setNewOs(null)}
          onManageTeam={() => { setNewOs(null); openNewMech(); }}
          onCreated={(id, number, isCheckup) => {
            setNewOs(null);
            const n = String(number ?? '').padStart(4, '0');
            if (isCheckup) {
              // Check-up sempre vira inspeção com relatório (a tela de check-up cria o dela ligado à OS)
              toast.success(`OS nº ${n} aberta — faça o check-up`);
              nav(`/oficina/checkup?os=${id}`);
            } else {
              toast.success(`OS nº ${n} aberta — lance as peças e serviços`);
              nav(`/oficina/os/${id}`);
            }
          }}
        />
      )}

    </WorkshopLayout>
  );
}
