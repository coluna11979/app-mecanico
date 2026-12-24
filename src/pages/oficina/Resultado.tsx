import { PageHeader } from '@/components/oficina-ui/PageHeader';
import { ChartColumn, ChevronRight, RotateCw, Users, Zap } from 'lucide-react';
import { buttonClass } from '@/components/oficina-ui/Button';
import { Skeleton } from '@/components/oficina-ui/States';
import { ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import WorkshopLayout from '@/components/layout/WorkshopLayout';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { fetchAll } from '@/lib/fetchAll';
import { useModuleAllows } from '@/lib/modules';
import { fmtBRL } from '@/components/os/osHelpers';
import { Icon } from '@/components/home/ui';
import { change, revenueSeries, salesOf, type PanelOs } from '@/lib/workshopMetrics';
import { cashFlowOf, receivables, type FinEntry, type FinOs } from '@/lib/finance';
import { platformJobStatus, type JobTone, type PlatformJob } from '@/lib/platformJob';
import { addDays, startOfDay } from '@/components/PeriodPicker';
import { TODAY_OS_COLS, attentionSummary, osAttention, type AttentionTone, type TodayOs } from '@/lib/today';
import { timeAgo } from '@/lib/relativeTime';

/**
 * Resultado: o relatório do gestor. Só leitura — como a loja está indo (mês e hoje),
 * dinheiro a entrar e a sair, quem está vendendo e a plataforma para emergências.
 * A operação (abrir OS, lançar conta, caixa…) continua nas telas de sempre, pelo "Mais".
 */

type Job = PlatformJob & { title: string };
type Payable = { id: string; amount: number; due_date: string };
type Mech = { id: string; name: string };

type Data = {
  sales: PanelOs[];
  active: TodayOs[];
  entriesToday: FinEntry[];
  payables: Payable[];
  toReceive: { total: number; overdueTotal: number; overdueCount: number; count: number };
  mechanics: Mech[];
  jobs: Job[];
  at: string;
};

const SALE_COLS = 'id, number, title, status, quote_status, price, parts_cost, labor_cost, created_at, started_at, completed_at, '
  + 'approval_requested_at, approved_at, estimated_hours, workshop_mechanic_id, customer_id, customer:customers(id, full_name, created_at), vehicle:vehicles(make, model, plate)';
const JOB_COLS = 'id, title, status, mechanic_id, scheduled_at, created_at, accepted_at, en_route_at, arrived_at, pix_paid_at, started_at, completed_at, workshop_confirmed_at, cancelled_at';

const LS_SCOPE = 'resultado_escopo';
const isoDate = (d: Date) => d.toLocaleDateString('en-CA');
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** R$ sem centavos, para números grandes de destaque */
const brlShort = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });

/** Faturamento a receber de uma loja (mesma regra do Financeiro: depois do 1º caixa ou "pagar depois") */
async function receivablesOf(wid: string) {
  const first = await supabase.from('cash_registers').select('opened_at').eq('workshop_id', wid)
    .order('opened_at').limit(1).maybeSingle();
  const since = (first.data as { opened_at: string } | null)?.opened_at ?? null;
  const rec = await fetchAll((a, b) => {
    let q = supabase.from('service_orders')
      .select('id, number, title, status, quote_status, price, paid_amount, counter_discount, pay_later_due, completed_at')
      .eq('workshop_id', wid).eq('status', 'completed').is('paid_at', null);
    q = since ? q.or(`pay_later_due.not.is.null,completed_at.gte.${since}`) : q.not('pay_later_due', 'is', null);
    return q.order('id').range(a, b);
  });
  return receivables((rec.data as unknown as FinOs[]) ?? [], since);
}

export default function Resultado() {
  const { currentWorkshop, workshops } = useAuth();
  const wid = currentWorkshop?.id ?? null;
  const modAllows = useModuleAllows();
  const showPlatform = modAllows('/oficina/dashboard');

  // Duas ou mais lojas no mesmo login: dá pra ver a loja atual ou todas somadas
  const multi = workshops.length > 1;
  const [scope, setScope] = useState<'loja' | 'todas'>(() => {
    try { return localStorage.getItem(LS_SCOPE) === 'todas' ? 'todas' : 'loja'; } catch { return 'loja'; }
  });
  function pickScope(s: 'loja' | 'todas') {
    setScope(s);
    try { localStorage.setItem(LS_SCOPE, s); } catch { /* ignora */ }
  }
  const ids = useMemo(
    () => (multi && scope === 'todas' ? workshops.map(w => w.id) : wid ? [wid] : []),
    [multi, scope, workshops, wid],
  );
  const idsKey = ids.join(',');

  const [data, setData] = useState<Data | null>(null);
  const [reload, setReload] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  // Volta pro app (celular desbloqueado, troca de aba): atualiza sozinho se passou mais de 1 min
  const loadedAt = useRef(0);
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible' && loadedAt.current && Date.now() - loadedAt.current > 60_000) setReload(n => n + 1);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);
  // Mantém o "há X min" do botão de atualizar em dia
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick(n => n + 1), 30_000); return () => clearInterval(t); }, []);

  // Troca de loja/escopo: mostra o esqueleto; atualizar mantém os números na tela
  useEffect(() => { setData(null); }, [idsKey]);

  useEffect(() => {
    if (!ids.length) return;
    let alive = true;
    setRefreshing(true);
    (async () => {
      const now = new Date();
      const today = startOfDay(now);
      const prevMonthStart = new Date(today.getFullYear(), today.getMonth() - 1, 1);

      const [sales, active, ent, pay, mech, jobs, recs] = await Promise.all([
        fetchAll((a, b) => supabase.from('service_orders').select(SALE_COLS)
          .in('workshop_id', ids).eq('status', 'completed').gte('completed_at', prevMonthStart.toISOString())
          .order('id').range(a, b)),
        fetchAll((a, b) => supabase.from('service_orders').select(TODAY_OS_COLS)
          .in('workshop_id', ids).in('status', ['open', 'awaiting_approval', 'approved', 'in_progress'])
          .order('id').range(a, b)),
        supabase.from('cash_entries').select('id, kind, method, amount, installments, category, mechanic_id, created_at')
          .in('workshop_id', ids).is('cancelled_at', null).gte('created_at', today.toISOString()),
        supabase.from('payables').select('id, amount, due_date')
          .in('workshop_id', ids).is('paid_at', null).is('cancelled_at', null).lte('due_date', isoDate(addDays(today, 7))),
        supabase.from('workshop_mechanics').select('id, name').in('workshop_id', ids),
        showPlatform
          ? supabase.from('jobs').select(JOB_COLS).in('workshop_id', ids)
              .or('status.in.(open,assigned,in_progress),and(status.eq.completed,workshop_confirmed_at.is.null)')
              .order('created_at', { ascending: false })
          : Promise.resolve({ data: [] }),
        Promise.all(ids.map(receivablesOf)),
      ]);
      if (!alive) return;
      setData({
        sales: (sales.data as unknown as PanelOs[]) ?? [],
        active: (active.data as unknown as TodayOs[]) ?? [],
        entriesToday: (ent.data as FinEntry[]) ?? [],
        payables: (pay.data as Payable[]) ?? [],
        toReceive: {
          total: recs.reduce((a, r) => a + r.total, 0),
          overdueTotal: recs.reduce((a, r) => a + r.overdueTotal, 0),
          overdueCount: recs.reduce((a, r) => a + r.overdue.length, 0),
          count: recs.reduce((a, r) => a + r.rows.length, 0),
        },
        mechanics: (mech.data as Mech[]) ?? [],
        jobs: (jobs.data as unknown as Job[]) ?? [],
        at: new Date().toISOString(),
      });
      loadedAt.current = Date.now();
      setRefreshing(false);
    })();
    return () => { alive = false; };
  }, [idsKey, showPlatform, reload]); // eslint-disable-line react-hooks/exhaustive-deps

  const v = useMemo(() => {
    if (!data) return null;
    const now = new Date();
    const today = startOfDay(now);
    const tomorrow = addDays(today, 1);
    const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);
    const nextMonth = new Date(today.getFullYear(), today.getMonth() + 1, 1);
    const daysInMonth = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();
    // Mês anterior até o mesmo dia (comparação justa com o mês ainda em andamento)
    const prevStart = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    const prevDays = new Date(today.getFullYear(), today.getMonth(), 0).getDate();
    const prevEnd = addDays(prevStart, Math.min(today.getDate(), prevDays));

    const day = salesOf(data.sales, { from: today, to: tomorrow });
    const lastWeek = salesOf(data.sales, { from: addDays(today, -7), to: addDays(today, -6) });
    const month = salesOf(data.sales, { from: monthStart, to: tomorrow });
    const before = salesOf(data.sales, { from: prevStart, to: prevEnd });
    const prevFull = salesOf(data.sales, { from: prevStart, to: monthStart });

    // Ritmo: média por dia corrido até hoje × dias do mês (só depois de alguns dias, senão engana)
    const elapsed = today.getDate();
    const projection = elapsed >= 5 && month.revenue > 0 ? (month.revenue / elapsed) * daysInMonth : null;

    // Quem mais vendeu no mês (responsável da OS)
    const names = new Map(data.mechanics.map(m => [m.id, m.name]));
    const byMech = new Map<string, { revenue: number; count: number }>();
    for (const o of month.sales) {
      if (!o.workshop_mechanic_id || !names.has(o.workshop_mechanic_id)) continue;
      const cur = byMech.get(o.workshop_mechanic_id) ?? { revenue: 0, count: 0 };
      cur.revenue += Number(o.price); cur.count += 1;
      byMech.set(o.workshop_mechanic_id, cur);
    }
    const ranking = [...byMech.entries()]
      .map(([id, x]) => ({ id, name: names.get(id)!, ...x }))
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 5);

    const todayKey = isoDate(today);
    const late = data.payables.filter(p => p.due_date < todayKey);
    const week = data.payables.filter(p => p.due_date >= todayKey);
    const sumP = (l: Payable[]) => l.reduce((a, p) => a + Number(p.amount), 0);
    const awaiting = data.active.filter(o => o.status === 'awaiting_approval');

    // O que precisa de atenção: as mesmas pendências do Início, só as 3 mais urgentes
    const attention = attentionSummary({
      att: osAttention(data.active, now),
      receivableOverdue: { total: data.toReceive.overdueTotal, count: data.toReceive.overdueCount },
      payablesLate: { total: sumP(late), count: late.length },
    }, modAllows);

    return {
      attention,
      day, month, before, prevFull, projection, elapsed,
      dayChange: change(day.revenue, lastWeek.revenue),
      monthChange: change(month.revenue, before.revenue),
      ticketChange: change(month.ticket, before.ticket),
      received: cashFlowOf(data.entriesToday, [], { from: today, to: tomorrow }).received,
      inProgress: data.active.filter(o => o.status === 'in_progress').length,
      awaiting: { count: awaiting.length, value: awaiting.reduce((a, o) => a + Number(o.price), 0) },
      series: revenueSeries(data.sales, { from: monthStart, to: nextMonth }),
      ranking,
      toReceive: data.toReceive,
      lateTotal: sumP(late), lateCount: late.length,
      weekTotal: sumP(week), weekCount: week.length,
      platformJobs: [...data.jobs.filter(j => j.status === 'completed'), ...data.jobs.filter(j => j.status !== 'completed')],
    };
  }, [data, modAllows]);

  const now = new Date();
  const monthName = now.toLocaleDateString('pt-BR', { month: 'long' });
  const prevName = prevMonthName(now);
  // No escopo "todas", os números vêm somados; os links de detalhe abrem a loja atual, então somem
  const allStores = multi && scope === 'todas';
  const to = (path: string) => (allStores ? undefined : path);

  return (
    <WorkshopLayout>
      <div className="max-w-6xl mx-auto space-y-5">
        <PageHeader title="Resultado"
          subtitle={<>{capitalize(monthName)} de {now.getFullYear()}, do dia 1 ao dia {now.getDate()}{data ? ` · atualizado ${timeAgo(data.at)}` : ''}</>}
          actions={<>
            <button onClick={() => setReload(n => n + 1)} disabled={refreshing || !data} className={buttonClass('secondary', 'md', 'flex-1 sm:flex-none disabled:opacity-50')}>
              <RotateCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} aria-hidden />
              {refreshing ? 'Atualizando' : 'Atualizar'}
            </button>
            {showPlatform && (
              <Link to="/oficina/dashboard?nova=1" className={buttonClass('secondary', 'md', 'flex-1 sm:flex-none')}>
                <Zap className="w-4 h-4" aria-hidden />Chamar mecânico
              </Link>
            )}
          </>} />

        {multi && (
          <div className="inline-flex w-full sm:w-auto rounded-ofc border border-ofc-line bg-ofc-surface p-1 gap-1" role="tablist" aria-label="Lojas">
            {([['loja', currentWorkshop?.business_name ?? 'Esta loja'], ['todas', `Todas as ${workshops.length} lojas`]] as const).map(([k, label]) => (
              <button key={k} role="tab" aria-selected={scope === k} onClick={() => pickScope(k)}
                className={`flex-1 sm:flex-none h-10 sm:h-8 px-4 rounded-md text-ofc-caption font-semibold truncate ${scope === k ? 'bg-ofc-navy text-white' : 'text-ofc-text-2 hover:bg-ofc-muted'}`}>
                {label}
              </button>
            ))}
          </div>
        )}

        {!v ? (
          <div role="status" aria-label="Carregando" className="space-y-5">
            <Skeleton className="h-32 rounded-ofc-card" />
            <Skeleton className="h-72 rounded-ofc-card" />
            <Skeleton className="h-48 rounded-ofc-card" />
          </div>
        ) : (
          <div className="grid lg:grid-cols-[minmax(0,1fr)_340px] gap-5 items-start">
            <div className="space-y-5 min-w-0">
              {/* ── Comparativo do mês ── */}
              <Panel title="Resumo do mês" link={to('/oficina/painel')} linkLabel="Painel de vendas">
                <div className="overflow-x-auto">
                  <table className="w-full text-ofc-body">
                    <thead className="bg-ofc-muted/60 border-b border-ofc-line">
                      <tr>
                        <th scope="col" className={`${TH} text-left`}>Indicador</th>
                        <th scope="col" className={`${TH} text-right`}>{monthName.slice(0, 3)}</th>
                        <th scope="col" className={`${TH} text-right`}>{prevName.slice(0, 3)}<span className="hidden sm:inline">, mesmo período</span></th>
                        <th scope="col" className={`${TH} text-right`}><span className="sm:hidden">Var.</span><span className="hidden sm:inline">Variação</span></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-ofc-line">
                      <Compare label="Faturamento" now={fmtBRL(v.month.revenue)} before={fmtBRL(v.before.revenue)}
                        delta={v.month.revenue || v.before.revenue ? v.monthChange : null} />
                      <Compare label="OS concluídas" now={String(v.month.count)} before={String(v.before.count)}
                        delta={v.before.count ? ((v.month.count - v.before.count) / v.before.count) * 100 : null} />
                      <Compare label="Ticket médio" now={fmtBRL(v.month.ticket)} before={fmtBRL(v.before.ticket)}
                        delta={v.month.ticket || v.before.ticket ? v.ticketChange : null} />
                    </tbody>
                  </table>
                </div>
              </Panel>

              {/* ── Faturamento por dia ── */}
              <Panel title="Faturamento por dia">
                <RevenueChart values={v.series.map(x => x.value)} elapsed={v.elapsed} monthName={monthName} />
                <dl className="grid grid-cols-2 border-t border-ofc-line divide-x divide-ofc-line">
                  <Foot label="Previsão para o mês" value={v.projection != null ? brlShort(v.projection) : 'sem base ainda'} />
                  <Foot label={`${capitalize(prevName)} inteiro`} value={brlShort(v.prevFull.revenue)} />
                </dl>
              </Panel>

              {/* ── Vendas por responsável ── */}
              <Panel title="Vendas por responsável" link={to('/oficina/desempenho')} linkLabel="Desempenho">
                {v.ranking.length === 0 ? (
                  <Empty icon={<Users className="w-5 h-5" aria-hidden />} title="Ainda sem vendas com responsável"
                    text="Aparece aqui quando uma OS com responsável for concluída neste mês." />
                ) : (
                  <table className="w-full text-ofc-body">
                    <thead className="bg-ofc-muted/60 border-b border-ofc-line">
                      <tr>
                        <th scope="col" className={`${TH} text-left`}>Colaborador</th>
                        <th scope="col" className={`${TH} text-right`}>OS</th>
                        <th scope="col" className={`${TH} text-right`}>Faturamento</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-ofc-line">
                      {v.ranking.map(r => (
                        <tr key={r.id}>
                          <td className="px-4 py-3">
                            <div className="font-medium text-ofc-text">{r.name}</div>
                            <div className="mt-1.5 h-1 max-w-[220px] rounded-full bg-ofc-muted overflow-hidden" aria-hidden>
                              <div className="h-full rounded-full bg-ofc-navy" style={{ width: `${(r.revenue / v.ranking[0].revenue) * 100}%` }} />
                            </div>
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums">{r.count}</td>
                          <td className="px-4 py-3 text-right tabular-nums font-semibold">{fmtBRL(r.revenue)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </Panel>
            </div>

            <div className="space-y-5 min-w-0">
              <Panel title="Hoje">
                <dl className="divide-y divide-ofc-line">
                  <Item label="Faturado" value={fmtBRL(v.day.revenue)} />
                  <Item label="Recebido" value={fmtBRL(v.received)} />
                  <Item label="OS concluídas" value={String(v.day.count)} />
                  <Item label="Serviços em andamento" value={String(v.inProgress)} />
                </dl>
              </Panel>

              <Panel title="Contas em aberto" link={to('/oficina/financeiro')} linkLabel="Financeiro">
                <dl className="divide-y divide-ofc-line">
                  <Item label="A receber" note={plural(v.toReceive.count, 'OS', 'OS')} value={fmtBRL(v.toReceive.total)} />
                  <Item label="A receber vencido" value={fmtBRL(v.toReceive.overdueTotal)} danger={v.toReceive.overdueTotal > 0} />
                  <Item label="A pagar em 7 dias" note={plural(v.weekCount, 'conta', 'contas')} value={fmtBRL(v.weekTotal)} />
                  <Item label="A pagar vencido" note={plural(v.lateCount, 'conta', 'contas')} value={fmtBRL(v.lateTotal)} danger={v.lateCount > 0} />
                  <Item label="Orçamentos sem resposta" note={plural(v.awaiting.count, 'orçamento', 'orçamentos')} value={fmtBRL(v.awaiting.value)} />
                </dl>
              </Panel>

              <Panel title="Pendências" link={to('/oficina/inicio')} linkLabel={v.attention.total > v.attention.shown.length ? `Ver todas (${v.attention.total})` : 'Ver o dia'}>
                {v.attention.shown.length === 0 ? (
                  <p className="px-4 py-4 text-ofc-body text-ofc-text-2">Nada vencido, parado ou sem responsável agora.</p>
                ) : (
                  <ul className="divide-y divide-ofc-line">
                    {v.attention.shown.map(it => {
                      const body = (
                        <>
                          <span className={`shrink-0 ${it.tone === 'urgent' ? 'text-ofc-danger' : 'text-ofc-warning'}`}><Icon name={it.icon} size={16} /></span>
                          <span className="flex-1 min-w-0 text-ofc-body text-ofc-text">{it.title}</span>
                          {!allStores && <ChevronRight className="w-4 h-4 shrink-0 text-ofc-text-3" aria-hidden />}
                        </>
                      );
                      return (
                        <li key={it.key}>
                          {allStores
                            ? <div className={ROW}>{body}</div>
                            : <Link to={it.to} className={`${ROW} hover:bg-ofc-muted/60`}>{body}</Link>}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </Panel>

              {showPlatform && v.platformJobs.length > 0 && (
                <Panel title="Demandas na plataforma" link="/oficina/dashboard" linkLabel={`Ver todas (${v.platformJobs.length})`}>
                  <ul className="divide-y divide-ofc-line">
                    {v.platformJobs.slice(0, 3).map(j => {
                      const st = platformJobStatus(j);
                      return (
                        <li key={j.id}>
                          <Link to={j.status === 'open' ? '/oficina/dashboard' : `/oficina/job/${j.id}/tracking`} className={`${ROW} hover:bg-ofc-muted/60`}>
                            <span className={`h-2 w-2 rounded-full shrink-0 ${TONE_DOT[st.tone]}`} aria-hidden />
                            <span className="flex-1 min-w-0">
                              <span className="block text-ofc-body text-ofc-text truncate">{j.title}</span>
                              <span className={`block text-ofc-caption truncate ${st.tone === 'action' ? 'text-ofc-danger font-semibold' : 'text-ofc-text-3'}`}>{st.label}</span>
                            </span>
                            <ChevronRight className="w-4 h-4 shrink-0 text-ofc-text-3" aria-hidden />
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                </Panel>
              )}
            </div>
          </div>
        )}

        {allStores && (
          <p className="text-ofc-caption text-ofc-text-3">
            Números somados das {workshops.length} lojas. Para ver os detalhes, escolha uma loja.
          </p>
        )}
      </div>
    </WorkshopLayout>
  );
}

/* ── Peças da tela ── */

const TONE_DOT: Record<JobTone, string> = {
  wait: 'bg-ofc-warning', move: 'bg-ofc-navy', action: 'bg-ofc-danger', done: 'bg-ofc-success', off: 'bg-ofc-line-strong',
};
const TH = 'px-2 first:pl-4 last:pr-4 sm:px-4 py-2.5 text-ofc-label font-semibold uppercase text-ofc-text-3 whitespace-nowrap';
const ROW = 'flex items-center gap-3 px-4 min-h-[48px] py-2.5';

function prevMonthName(d: Date) {
  return new Date(d.getFullYear(), d.getMonth() - 1, 1).toLocaleDateString('pt-BR', { month: 'long' });
}
const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function Panel({ title, link, linkLabel, children }: { title: string; link?: string; linkLabel?: string; children: ReactNode }) {
  return (
    <section className="bg-ofc-surface border border-ofc-line rounded-ofc-card shadow-ofc overflow-hidden">
      <header className="flex items-center justify-between gap-3 px-4 min-h-[48px] border-b border-ofc-line">
        <h2 className="text-ofc-section font-semibold text-ofc-text">{title}</h2>
        {link && linkLabel && (
          <Link to={link} className="text-ofc-caption font-semibold text-ofc-text-2 underline underline-offset-2 hover:text-ofc-text py-2">{linkLabel}</Link>
        )}
      </header>
      {children}
    </section>
  );
}

function Compare({ label, now, before, delta }: { label: string; now: string; before: string; delta: number | null }) {
  const pct = delta == null ? null : Math.round(delta);
  return (
    <tr>
      <th scope="row" className="pl-4 pr-2 sm:px-4 py-3 text-left font-medium text-ofc-text">{label}</th>
      <td className="px-2 sm:px-4 py-3 text-right tabular-nums font-bold text-ofc-text whitespace-nowrap">{now}</td>
      <td className="px-2 sm:px-4 py-3 text-right tabular-nums text-ofc-text-3 whitespace-nowrap">{before}</td>
      <td className={`pl-2 pr-4 sm:px-4 py-3 text-right tabular-nums font-semibold whitespace-nowrap ${!pct ? 'text-ofc-text-3' : pct > 0 ? 'text-ofc-success' : 'text-ofc-danger'}`}>
        {pct == null ? '—' : `${pct > 0 ? '+' : ''}${pct}%`}
      </td>
    </tr>
  );
}

/** Barras do mês, com escala à esquerda. Dias que ainda não chegaram ficam vazios. */
function RevenueChart({ values, elapsed, monthName }: { values: number[]; elapsed: number; monthName: string }) {
  const max = Math.max(0, ...values);
  if (max === 0) {
    return <Empty icon={<ChartColumn className="w-5 h-5" aria-hidden />} title="Sem faturamento neste mês"
      text="O gráfico aparece quando a primeira OS do mês for concluída." />;
  }
  // topo da escala num número redondo: 1, 2 ou 5 × potência de 10
  const step = 10 ** Math.floor(Math.log10(max));
  const top = [1, 2, 5, 10].map(m => m * step).find(n => n >= max)!;
  return (
    <div className="px-4 pt-4 pb-3">
      <div className="flex gap-2">
        <div className="flex flex-col justify-between h-44 text-ofc-caption text-ofc-text-3 tabular-nums text-right shrink-0" aria-hidden>
          <span>{brlShort(top)}</span><span>{brlShort(top / 2)}</span><span>0</span>
        </div>
        <div className="relative flex-1 h-44">
          <div className="absolute inset-0 flex flex-col justify-between" aria-hidden>
            <span className="border-t border-ofc-line" /><span className="border-t border-ofc-line" /><span className="border-t border-ofc-line-strong" />
          </div>
          <div className="relative flex items-end gap-[2px] h-full" role="img" aria-label={`Faturamento por dia em ${monthName}`}>
            {values.map((value, i) => (
              <div key={i} title={i < elapsed ? `Dia ${i + 1}: ${fmtBRL(value)}` : `Dia ${i + 1}`}
                className="flex-1 h-full flex items-end">
                <div className={`w-full rounded-t-[2px] ${i === elapsed - 1 ? 'bg-ofc-navy' : 'bg-ofc-navy/60'}`}
                  style={{ height: value ? `${Math.max(2, (value / top) * 100)}%` : 0 }} />
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="flex justify-between pl-14 mt-1 text-ofc-caption text-ofc-text-3 tabular-nums" aria-hidden>
        <span>1</span><span>{Math.ceil(values.length / 2)}</span><span>{values.length}</span>
      </div>
    </div>
  );
}

function Foot({ label, value }: { label: string; value: string }) {
  return (
    <div className="px-4 py-3 min-w-0">
      <dt className="text-ofc-caption text-ofc-text-3">{label}</dt>
      <dd className="text-ofc-body font-bold text-ofc-text tabular-nums">{value}</dd>
    </div>
  );
}

function Item({ label, note, value, danger = false }: { label: string; note?: string; value: string; danger?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 px-4 min-h-[48px] py-2.5">
      <dt className="min-w-0 text-ofc-body text-ofc-text-2">{label}{note && <span className="block text-ofc-caption text-ofc-text-3">{note}</span>}</dt>
      <dd className={`text-ofc-body font-bold tabular-nums shrink-0 ${danger ? 'text-ofc-danger' : 'text-ofc-text'}`}>{value}</dd>
    </div>
  );
}

function Empty({ icon, title, text }: { icon: ReactNode; title: string; text: string }) {
  return (
    <div className="px-6 py-8 flex flex-col items-center text-center">
      <span className="grid place-items-center h-11 w-11 rounded-full bg-ofc-muted text-ofc-text-2">{icon}</span>
      <p className="mt-3 text-ofc-body font-semibold text-ofc-text">{title}</p>
      <p className="mt-1 max-w-sm text-ofc-caption text-ofc-text-3">{text}</p>
    </div>
  );
}
