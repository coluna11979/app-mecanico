import { ChartColumn as LcChartColumn } from 'lucide-react';
import { PageHeader } from '@/components/oficina-ui/PageHeader';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import WorkshopLayout from '@/components/layout/WorkshopLayout';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { fmtBRL, osNumber } from '@/components/os/osHelpers';
import {
  approvalRate, change, customerMix, funnel, previousRange, revenueSeries, salesOf,
  type PanelItem, type PanelOs,
} from '@/lib/workshopMetrics';
import { abcCurve, marginByService, partsSharePct, refMinutesOf, revenueByService, salesOfService, servicesExecuted, type AbcClass, type AbcRow, type MarginRow, type ServiceSale } from '@/lib/serviceCatalog';
import { fmtHours } from '@/lib/teamCost';
import OthersServices from '@/components/finance/OthersServices';
import PartsLaborBar from '@/components/finance/PartsLaborBar';
import ShowcaseReminder from '@/components/showcase/ShowcaseReminder';
import { fetchAll } from '@/lib/fetchAll';
import PeriodPicker, { PREV_LABEL, addDays, startOfDay, usePeriod } from '@/components/PeriodPicker';

/**
 * Painel de vendas: tudo que é venda (faturamento, ticket, orçamentos, mais vendidos, clientes).
 * Produtividade e comissões ficam em Equipe → Desempenho; mecânicos da plataforma no Painel da Plataforma.
 */
export default function Painel() {
  const { currentWorkshop } = useAuth();
  const wid = currentWorkshop?.id ?? null;
  const period = usePeriod('painel-periodo', 'month');
  const { preset, range } = period;
  const [os, setOs]         = useState<PanelOs[]>([]);
  const [items, setItems]   = useState<PanelItem[]>([]);
  const [loading, setLoading] = useState(true);
  /** Serviço escolhido no filtro ('' = todos): faturamento, OS, ticket, gráfico e vendas só dele */
  const svcKey = wid ? `painel-servico:${wid}` : null;
  const [service, setServiceState] = useState('');
  useEffect(() => {
    if (!svcKey) return;
    try { setServiceState(localStorage.getItem(svcKey) ?? ''); } catch { setServiceState(''); }
  }, [svcKey]);
  const setService = (v: string) => {
    setServiceState(v);
    if (svcKey) { try { if (v) localStorage.setItem(svcKey, v); else localStorage.removeItem(svcKey); } catch { /* ignore */ } }
  };

  const prev = useMemo(() => previousRange(range), [range]);
  /** Primeira compra de cada cliente (só 2 campos do histórico todo) — para "novos × voltaram" */
  const [firstBuys, setFirstBuys] = useState<PanelOs[]>([]);
  const fromIso = prev.from.toISOString();
  const toIso = range.to.toISOString();

  useEffect(() => {
    if (!wid) return;
    let alive = true;
    (async () => {
      setLoading(true);
      const today = startOfDay(new Date()).toISOString();
      const inWin = (c: string) => `and(${c}.gte.${fromIso},${c}.lt.${toIso})`;
      // Só o que o painel usa: OS em andamento + as que mexeram no período (e no anterior) + as de hoje
      const [o, it, h] = await Promise.all([
        fetchAll((a, b) => supabase.from('service_orders')
          .select('id, number, title, status, quote_status, price, parts_cost, labor_cost, created_at, started_at, completed_at, approval_requested_at, approved_at, estimated_hours, workshop_mechanic_id, customer_id, customer:customers(id, full_name, created_at), vehicle:vehicles(make, model, plate)')
          .eq('workshop_id', wid)
          .or(`status.in.(open,awaiting_approval,approved,in_progress),${inWin('created_at')},${inWin('completed_at')},${inWin('approval_requested_at')},completed_at.gte.${today}`)
          .order('created_at', { ascending: false }).order('id').range(a, b)),
        // Itens das OS concluídas no período exibido e no anterior (mais vendidos e comparação do filtro por serviço)
        fetchAll((a, b) => supabase.from('service_order_items')
          .select('service_order_id, kind, description, quantity, unit_price, unit_cost, so:service_orders!inner(completed_at)')
          .eq('workshop_id', wid)
          .gte('so.completed_at', fromIso).lt('so.completed_at', toIso)
          .order('id').range(a, b)),
        fetchAll((a, b) => supabase.from('service_orders').select('id, status, quote_status, customer_id, completed_at')
          .eq('workshop_id', wid).eq('status', 'completed').is('quote_status', null).not('customer_id', 'is', null)
          .lt('completed_at', range.from.toISOString())
          .order('id').range(a, b)),
      ]);
      if (!alive) return;
      setOs(o.data as unknown as PanelOs[]);
      setItems(it.data as unknown as PanelItem[]);
      setFirstBuys((h.data as unknown as PanelOs[]) ?? []);
      setLoading(false);
    })();
    return () => { alive = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wid, fromIso, toIso]);

  const m = useMemo(() => {
    // Com um serviço escolhido, as vendas passam a ser só o valor daquele serviço em cada OS
    const sold = service ? salesOfService(os, items, service) : os;
    const cur = salesOf(sold, range);
    const before = salesOf(sold, prev);
    const today = startOfDay(new Date());
    return {
      cur, before,
      revChange: change(cur.revenue, before.revenue),
      countChange: change(cur.count, before.count),
      ticketChange: change(cur.ticket, before.ticket),
      series: revenueSeries(sold, range),
      todaySales: salesOf(sold, { from: today, to: addDays(today, 1) }),
      funnel: funnel(os),
      approval: approvalRate(os, range),
      services: servicesExecuted(os, items, range, 100),
      customers: customerMix([...firstBuys, ...os], range),
      // Vendas do serviço escolhido no período (o valor é só o do serviço; os_price é o total da OS)
      serviceSales: service
        ? (salesOf(sold, range).sales as ServiceSale[]).sort((a, b) => (b.completed_at ?? '').localeCompare(a.completed_at ?? ''))
        : [],
    };
  }, [os, items, firstBuys, range, prev, service]);

  /** Serviços com venda no período (opções do filtro), do maior faturamento para o menor */
  const serviceOptions = useMemo(
    () => [...m.services.rows].sort((a, b) => b.revenue - a.revenue).map(r => r.name),
    [m.services],
  );
  const selected = service ? m.services.rows.find(r => r.name === service) : undefined;
  const sharePct = service && m.services.total ? (m.cur.revenue / m.services.total) * 100 : null;

  const maxBar = Math.max(1, ...m.series.map(s => s.value));
  const revenueRows = useMemo(() => revenueByService(m.services.rows), [m.services]);
  const partsShare = partsSharePct(m.services.rows);
  const abc = useMemo(() => abcCurve(m.services.rows), [m.services]);
  const margins = useMemo(() => marginByService(m.services.rows), [m.services]);
  /** Aba do gráfico: null = automático (por serviço num dia só, por dia/mês nos períodos maiores) */
  const [chartTab, setChartTab] = useState<'servico' | 'tempo' | null>(null);
  const tab = chartTab ?? (m.series.length <= 1 ? 'servico' : 'tempo');

  return (
    <WorkshopLayout>
      <div className="ofc-os max-w-6xl mx-auto space-y-5">
        {/* Cabeçalho + período */}
        <PageHeader eyebrow="Painel de vendas" title={currentWorkshop?.business_name ?? '…'} subtitle={period.label}
          actions={<>
            {(serviceOptions.length > 0 || service) && (
              <label className="flex items-center gap-2">
                <span className="text-xs font-semibold text-ofc-text-3">Serviço</span>
                <select value={service} onChange={e => setService(e.target.value)}
                  className={`h-10 max-w-[240px] rounded-ofc border px-3 text-sm font-semibold bg-ofc-surface ${service ? 'border-ofc-primary/40 text-ofc-info' : 'border-ofc-line text-ofc-text-2'}`}>
                  <option value="">Todos os serviços</option>
                  {serviceOptions.map(n => <option key={n} value={n}>{n}</option>)}
                  {/* Escolhido antes, mas sem venda neste período: continua na lista */}
                  {service && !serviceOptions.includes(service) && <option value={service}>{service}</option>}
                </select>
              </label>
            )}
            <PeriodPicker period={period} />
          </>} />

        {service && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-ofc border border-ofc-primary/40 bg-ofc-primary-soft px-4 py-2.5 text-sm">
            <span className="text-ofc-info">
              Mostrando só <strong>{service}</strong>: o valor desse serviço em cada OS (peças + mão de obra dele).
            </span>
            <button type="button" onClick={() => setService('')} className="min-h-[36px] text-xs font-bold text-ofc-info underline">
              Ver todos os serviços
            </button>
          </div>
        )}

        {wid && <ShowcaseReminder workshopId={wid} />}

        {loading ? (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[1, 2, 3, 4].map(i => <div key={i} className="h-28 bg-ofc-surface rounded-ofc-card animate-pulse" />)}
          </div>
        ) : os.length === 0 && firstBuys.length === 0 ? (
          <div className="card text-center py-14">
            <LcChartColumn className="w-9 h-9 mb-2 mx-auto text-ofc-text-2" aria-hidden />
            <h2 className="text-lg font-bold">Suas vendas aparecem aqui</h2>
            <p className="text-sm text-ofc-text-3 mt-1 max-w-md mx-auto">
              Assim que você abrir e concluir ordens de serviço, o painel mostra faturamento, ticket médio, orçamentos e o que mais vende.
            </p>
            <div className="flex gap-2 justify-center mt-5">
              <Link to="/oficina/os" className="btn-primary">+ Abrir uma OS</Link>
              <Link to="/oficina/importar" className="btn-ghost border border-ofc-line">Importar orçamentos antigos</Link>
            </div>
          </div>
        ) : (
          <>
            {/* KPIs */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <Kpi label={service ? 'Faturamento do serviço' : 'Faturamento'} value={fmtBRL(m.cur.revenue)} delta={m.revChange} note={PREV_LABEL[preset]} highlight />
              <Kpi label={service ? 'OS com o serviço' : 'OS concluídas'} value={String(m.cur.count)} delta={m.countChange} note={PREV_LABEL[preset]} />
              <Kpi label={service ? 'Ticket do serviço' : 'Ticket médio'} value={fmtBRL(m.cur.ticket)} delta={m.ticketChange} note={PREV_LABEL[preset]} />
              {service ? (
                <Kpi label="Parte do faturamento" value={sharePct == null ? '—' : `${Math.round(sharePct)}%`}
                  note="do total dos serviços no período" />
              ) : (
                <Kpi label="Orçamentos aprovados" value={m.approval.rate == null ? '—' : `${Math.round(m.approval.rate)}%`}
                  note={`${m.approval.approved} de ${m.approval.approved + m.approval.declined} decididos no período`} />
              )}
            </div>

            {/* Vendas da categoria escolhida: cada OS com o valor só desse serviço */}
            {service && <ServiceSalesCard service={service} sales={m.serviceSales} />}

            {/* Peças × mão de obra + gráfico */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <div className="card">
                <div className="text-[10px] font-bold text-ofc-text-3 uppercase tracking-widest mb-1">De onde veio o faturamento</div>
                <p className="text-[11px] text-ofc-text-3 mb-3">Por tipo de serviço executado (peças + mão de obra de cada serviço). Clique num serviço para ver só ele.</p>
                {revenueRows.length === 0 ? (
                  <p className="text-sm text-ofc-text-3">Sem serviços no período.</p>
                ) : revenueRows.map(r => {
                  // "Outros serviços (n)" junta vários: abre a lista; não dá para filtrar por ele
                  if (r.children?.length) return <OthersServices key={r.name} row={r} total={m.services.total} />;
                  const pickable = m.services.rows.some(x => x.name === r.name);
                  const on = service === r.name;
                  const row = <Split arrow={pickable} label={r.name} value={r.revenue} total={m.services.total}
                    color={on ? 'bg-ofc-primary' : r.identified ? 'bg-ofc-primary' : 'bg-steel-300'} />;
                  return pickable ? (
                    <button key={r.name} type="button" onClick={() => setService(on ? '' : r.name)} aria-pressed={on}
                      className={`block w-full text-left rounded-lg -mx-2 px-2 pt-1.5 pb-0.5 mb-1 transition ${on ? 'bg-ofc-primary-soft ring-1 ring-brand-300' : 'hover:bg-ofc-muted/60'}`}>
                      {row}
                    </button>
                  ) : <div key={r.name}>{row}</div>;
                })}
                {selected && selected.parts + selected.labor > 0 && (
                  <div className="mt-4 pt-3 border-t border-ofc-line">
                    <div className="text-xs font-semibold text-ofc-text-2 mb-1">Dentro de {selected.name}</div>
                    <PartsLaborBar partsPct={Math.round((selected.parts / (selected.parts + selected.labor)) * 100)} />
                  </div>
                )}
                {!service && m.services.total > 0 && (
                  <>
                    <PartsLaborBar partsPct={partsShare} />
                    <p className="text-[11px] text-ofc-text-3 mt-3">Soma dos itens lançados nas OS; pode diferir do faturamento por descontos ou OS sem itens.</p>
                  </>
                )}
              </div>
              <div className="card lg:col-span-2">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <div className="text-[10px] font-bold text-ofc-text-3 uppercase tracking-widest">
                    {tab === 'servico' ? 'Faturamento por serviço' : `Faturamento por ${m.series.length > 62 ? 'mês' : 'dia'}`}
                  </div>
                  <div className="flex gap-1 bg-ofc-muted rounded-lg p-0.5" role="tablist">
                    {([['servico', 'Por serviço'], ['tempo', m.series.length > 62 ? 'Por mês' : 'Por dia']] as const).map(([k, l]) => (
                      <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setChartTab(k)}
                        className={`h-8 px-3 rounded-md text-xs font-semibold transition ${tab === k ? 'bg-ofc-surface shadow text-ofc-text' : 'text-ofc-text-3 hover:text-ofc-text-2'}`}>
                        {l}
                      </button>
                    ))}
                  </div>
                </div>
                {tab === 'servico' ? (
                  <ServiceDonut rows={revenueRows} total={m.services.total} selected={service}
                    pickable={n => m.services.rows.some(x => x.name === n)}
                    onPick={n => setService(service === n ? '' : n)} />
                ) : m.series.length <= 1 ? (
                  <div className="text-sm text-ofc-text-3 py-6 text-center">
                    Num dia só não há barras para comparar.{' '}
                    <button type="button" onClick={() => setChartTab('servico')} className="font-semibold text-ofc-info underline">Ver por serviço</button>
                  </div>
                ) : (
                  <div className="flex items-end gap-1 h-40">
                    {m.series.map((s, i) => (
                      <div key={i} className="flex-1 flex flex-col items-center justify-end h-full group relative min-w-0">
                        <div className="absolute -top-1 -translate-y-full hidden group-hover:block bg-ofc-navy text-white text-[10px] rounded px-1.5 py-0.5 whitespace-nowrap z-10">
                          {s.label}: {fmtBRL(s.value)}
                        </div>
                        <div className={`w-full rounded-t ${s.value ? 'bg-ofc-primary' : 'bg-ofc-muted'}`}
                          style={{ height: `${Math.max(s.value ? 4 : 2, (s.value / maxBar) * 100)}%` }} />
                        {(m.series.length <= 15 || i % Math.ceil(m.series.length / 10) === 0) && (
                          <div className="text-[9px] text-ofc-text-3 mt-1 truncate w-full text-center">{s.label}</div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Vendas de hoje + funil de orçamentos */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="card">
                <div className="flex items-center justify-between mb-3">
                  <div className="text-[10px] font-bold text-ofc-text-3 uppercase tracking-widest">Vendas de hoje{service ? ` · ${service}` : ''}</div>
                  <div className="text-sm font-bold">{fmtBRL(m.todaySales.revenue)}</div>
                </div>
                {m.todaySales.count === 0 ? (
                  <p className="text-sm text-ofc-text-3">Nenhuma OS concluída hoje ainda.</p>
                ) : (
                  <ul className="divide-y divide-ofc-line">
                    {m.todaySales.sales.map(o => (
                      <li key={o.id}>
                        <Link to={`/oficina/os/${o.id}`} className="flex items-center justify-between gap-3 py-2 hover:bg-ofc-muted/60 -mx-2 px-2 rounded-lg">
                          <div className="min-w-0">
                            <div className="text-sm font-semibold truncate">OS {osNumber(o)} · {o.title}</div>
                            <div className="text-xs text-ofc-text-3 truncate">
                              {o.customer?.full_name ?? 'Sem cliente'}{o.vehicle ? ` · ${o.vehicle.make} ${o.vehicle.model}` : ''}
                            </div>
                          </div>
                          <div className="text-sm font-bold shrink-0">{fmtBRL(o.price)}</div>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="card">
                <div className="text-[10px] font-bold text-ofc-text-3 uppercase tracking-widest mb-3">Funil de orçamentos agora</div>
                <div className="space-y-2">
                  {m.funnel.map(s => (
                    <Link key={s.key} to="/oficina/os" className="flex items-center justify-between gap-3 rounded-ofc px-3 py-2 bg-ofc-muted/60 hover:bg-ofc-muted">
                      <span className="text-sm text-ofc-text-2">{s.label}</span>
                      <span className="text-sm"><strong>{s.count}</strong> <span className="text-ofc-text-3">· {fmtBRL(s.value)}</span></span>
                    </Link>
                  ))}
                </div>
                {m.funnel[1].value > 0 && (
                  <p className="text-xs text-ofc-warning bg-ofc-warning-soft rounded-lg px-3 py-2 mt-3">
                    {fmtBRL(m.funnel[1].value)} esperando o cliente aprovar. Vale um lembrete!
                  </p>
                )}
                <div className="mt-3 pt-3 border-t border-ofc-line text-sm flex justify-between">
                  <span className="text-ofc-text-2">Orçamentos aprovados no período</span>
                  <span className="font-bold">
                    {m.approval.rate == null ? '—' : `${Math.round(m.approval.rate)}%`}
                    <span className="text-xs font-normal text-ofc-text-3"> ({m.approval.approved} de {m.approval.approved + m.approval.declined})</span>
                  </span>
                </div>
              </div>
            </div>

            {/* Mais vendidos + clientes */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="md:col-span-2">
                <ServiceRanking rows={m.services.rows.slice(0, 8)} />
                <p className="text-[11px] text-ofc-text-3 mt-2 px-1">
                  Peças e mão de obra entram no serviço que executaram (ex.: disco + pastilha + mão de obra = 1 serviço de freios).
                  {m.services.unmatchedItems > 0 && ` ${m.services.unmatchedItems} ${m.services.unmatchedItems === 1 ? 'item' : 'itens'} sem serviço identificado.`}
                </p>
              </div>
              <div className="card">
                <div className="text-[10px] font-bold text-ofc-text-3 uppercase tracking-widest mb-3">Clientes atendidos</div>
                <div className="text-3xl font-bold font-display">{m.customers.served}</div>
                <div className="mt-2 space-y-1 text-sm">
                  <div className="flex justify-between"><span className="text-ofc-text-2">🆕 Novos</span><strong>{m.customers.novos}</strong></div>
                  <div className="flex justify-between"><span className="text-ofc-text-2">Voltaram</span><strong>{m.customers.voltaram}</strong></div>
                </div>
              </div>
            </div>

            {/* Curva ABC: quais serviços sustentam o faturamento */}
            {abc.rows.length > 0 && (
              <AbcCard abc={abc} selected={service} onPick={n => setService(service === n ? '' : n)} />
            )}

            {/* Margem por categoria: venda - custo das peças */}
            {margins.rows.length > 0 && (
              <MarginCard data={margins} selected={service} onPick={n => setService(service === n ? '' : n)} />
            )}

            {/* Onde foram parar as outras seções */}
            <p className="text-[11px] text-ofc-text-3">
              Desempenho e comissões da equipe estão em <Link to="/oficina/desempenho" className="text-ofc-info hover:underline">Equipe → Desempenho</Link> e <Link to="/oficina/comissoes" className="text-ofc-info hover:underline">Comissões</Link>.
              O resumo dos mecânicos da plataforma está no <Link to="/oficina/plataforma/painel" className="text-ofc-info hover:underline">Painel da Plataforma</Link>.
            </p>
          </>
        )}
      </div>
    </WorkshopLayout>
  );
}

function Kpi({ label, value, delta, note, highlight = false }: {
  label: string; value: string; delta?: number | null; note?: string; highlight?: boolean;
}) {
  return (
    <div className={`card ${highlight ? '!bg-ofc-navy text-white' : ''}`}>
      <div className={`text-[10px] font-bold uppercase tracking-widest ${highlight ? 'text-ofc-text-3' : 'text-ofc-text-3'}`}>{label}</div>
      <div className="text-2xl lg:text-3xl font-bold font-display mt-1">{value}</div>
      {delta !== undefined && (
        <div className="text-xs mt-1">
          {delta == null ? <span className="text-ofc-text-3">sem base de comparação</span> : (
            <span className={delta >= 0 ? 'text-ofc-success font-semibold' : 'text-ofc-danger font-semibold'}>
              {delta >= 0 ? '▲' : '▼'} {Math.abs(Math.round(delta))}%
            </span>
          )}
          {note && delta != null && <span className="text-ofc-text-3"> {note}</span>}
        </div>
      )}
      {delta === undefined && note && <div className="text-xs mt-1 text-ofc-text-3">{note}</div>}
    </div>
  );
}

function Split({ label, value, total, color, arrow }: { label: string; value: number; total: number; color: string; arrow?: boolean }) {
  const pct = total ? (value / total) * 100 : 0;
  return (
    <div className="mb-3.5 last:mb-0">
      <div className="flex items-start justify-between gap-3">
        <span className="text-sm text-ofc-text-2 leading-snug min-w-0 break-words">{arrow && <span className="inline-block text-ofc-text-3 text-xs mr-1.5">▶</span>}{label}</span>
        <span className="text-sm font-bold shrink-0 tabular-nums">{fmtBRL(value)}</span>
      </div>
      <div className="flex items-center gap-2 mt-1.5">
        <div className="h-2 rounded-full bg-ofc-muted overflow-hidden flex-1">
          <div className={`h-full rounded-full ${color}`} style={{ width: `${pct}%` }} />
        </div>
        <span className="text-[11px] font-semibold text-ofc-text-3 w-9 text-right tabular-nums">{Math.round(pct)}%</span>
      </div>
    </div>
  );
}

function ServiceRanking({ rows }: { rows: { name: string; orders: number; revenue: number; parts: number; labor: number; identified: boolean }[] }) {
  const max = Math.max(1, ...rows.map(r => r.orders));
  return (
    <div className="card">
      <div className="text-[10px] font-bold text-ofc-text-3 uppercase tracking-widest mb-1">Serviços mais executados</div>
      <p className="text-[11px] text-ofc-text-3 mb-4">Quantos serviços foram feitos no período, do que mais saiu para o que menos saiu</p>
      {rows.length === 0 ? <p className="text-sm text-ofc-text-3">Sem dados no período.</p> : (
        <ol className="space-y-4">
          {rows.map((t, i) => (
            <li key={t.name} className="flex items-start gap-3">
              <span className="shrink-0 w-6 h-6 rounded-full bg-ofc-muted text-ofc-text-2 text-xs font-bold grid place-items-center mt-0.5">{i + 1}</span>
              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-3">
                  <span className="text-sm font-semibold text-ofc-text leading-snug break-words">{t.name}</span>
                  <span className="shrink-0 text-right leading-none">
                    <span className="text-lg font-bold font-display tabular-nums">{t.orders}</span>
                    <span className="block text-[10px] text-ofc-text-3 mt-0.5">{t.orders === 1 ? 'serviço' : 'serviços'}</span>
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-ofc-muted mt-2 overflow-hidden">
                  <div className={`h-full rounded-full ${t.identified ? 'bg-ofc-primary' : 'bg-steel-300'}`} style={{ width: `${(t.orders / max) * 100}%` }} />
                </div>
                <div className="mt-1.5 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-xs">
                  <strong className="text-ofc-text-2 tabular-nums">{fmtBRL(t.revenue)}</strong>
                  {refMinutesOf(t.name) != null && <span className="text-ofc-text-3 whitespace-nowrap" title="Tempo de referência de mercado (estimativa), não é o tempo medido da equipe">⏱ ref. {fmtHours(refMinutesOf(t.name)!)}</span>}
                  {t.parts > 0 && t.labor > 0 && (
                    <>
                      <span className="text-ofc-text-3 whitespace-nowrap">peças {fmtBRL(t.parts)}</span>
                      <span className="text-ofc-text-3 whitespace-nowrap">mão de obra {fmtBRL(t.labor)}</span>
                    </>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

const ABC_STYLE: Record<AbcClass, { badge: string; bar: string; title: string; hint: string }> = {
  A: { badge: 'bg-ofc-primary text-ofc-on-primary',  bar: 'bg-ofc-primary', title: 'Classe A', hint: 'até 80% do faturamento: o que sustenta a oficina' },
  B: { badge: 'bg-ofc-warning text-white', bar: 'bg-ofc-warning', title: 'Classe B', hint: 'de 80% a 95%: importantes, dá para crescer' },
  C: { badge: 'bg-steel-400 text-white',  bar: 'bg-steel-300', title: 'Classe C', hint: 'os últimos 5%: pouco peso no faturamento' },
};

function AbcCard({ abc, selected, onPick }: {
  abc: ReturnType<typeof abcCurve>; selected: string; onPick: (name: string) => void;
}) {
  return (
    <div className="card">
      <div className="text-[10px] font-bold text-ofc-text-3 uppercase tracking-widest mb-1">Curva ABC dos serviços</div>
      <p className="text-[11px] text-ofc-text-3 mb-4">
        Serviços do maior para o menor faturamento no período. Clique num serviço para ver só ele no painel.
      </p>

      {/* Resumo por classe */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mb-4">
        {abc.groups.map(g => (
          <div key={g.cls} className="rounded-ofc bg-ofc-muted/60 border border-ofc-line px-3 py-2.5">
            <div className="flex items-center gap-2">
              <span className={`h-6 w-6 rounded-md grid place-items-center text-xs font-bold ${ABC_STYLE[g.cls].badge}`}>{g.cls}</span>
              <span className="text-sm font-bold text-ofc-text">{g.count} {g.count === 1 ? 'serviço' : 'serviços'}</span>
              <span className="ml-auto text-sm font-bold tabular-nums">{Math.round(g.share)}%</span>
            </div>
            <div className="text-xs text-ofc-text-3 mt-1 leading-snug">{fmtBRL(g.revenue)} · {ABC_STYLE[g.cls].hint}</div>
          </div>
        ))}
      </div>

      {/* Lista */}
      <div className="overflow-x-auto -mx-1">
        <table className="w-full text-sm min-w-[560px]">
          <thead>
            <tr className="text-[10px] uppercase tracking-wider text-ofc-text-3 text-left">
              <th className="font-bold py-2 px-1 w-8">#</th>
              <th className="font-bold py-2 px-1">Serviço</th>
              <th className="font-bold py-2 px-1 text-right">Qtd.</th>
              <th className="font-bold py-2 px-1 text-right">Faturamento</th>
              <th className="font-bold py-2 px-1 text-right">%</th>
              <th className="font-bold py-2 px-1 w-[22%]">Acumulado</th>
              <th className="font-bold py-2 px-1 text-center">Classe</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-ofc-line">
            {abc.rows.map((r: AbcRow, i) => {
              const on = selected === r.name;
              return (
                <tr key={r.name} onClick={() => onPick(r.name)} aria-selected={on}
                  className={`cursor-pointer transition ${on ? 'bg-ofc-primary-soft' : 'hover:bg-ofc-muted/60'}`}>
                  <td className="py-2.5 px-1 text-ofc-text-3 tabular-nums">{i + 1}</td>
                  <td className="py-2.5 px-1 font-semibold text-ofc-text">{r.name}</td>
                  <td className="py-2.5 px-1 text-right tabular-nums text-ofc-text-2">{r.orders}</td>
                  <td className="py-2.5 px-1 text-right tabular-nums font-bold">{fmtBRL(r.revenue)}</td>
                  <td className="py-2.5 px-1 text-right tabular-nums text-ofc-text-2">{r.share.toFixed(1).replace('.', ',')}%</td>
                  <td className="py-2.5 px-1">
                    <div className="flex items-center gap-2">
                      <div className="h-1.5 flex-1 rounded-full bg-ofc-muted overflow-hidden">
                        <div className={`h-full rounded-full ${ABC_STYLE[r.cls].bar}`} style={{ width: `${r.cumulative}%` }} />
                      </div>
                      <span className="text-xs tabular-nums text-ofc-text-3 w-10 text-right">{Math.round(r.cumulative)}%</span>
                    </div>
                  </td>
                  <td className="py-2.5 px-1 text-center">
                    <span className={`inline-grid place-items-center h-6 w-6 rounded-md text-xs font-bold ${ABC_STYLE[r.cls].badge}`}>{r.cls}</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-[11px] text-ofc-text-3 mt-3">
        Faturamento = peças + mão de obra de cada serviço. "Serviço não identificado" fica fora da curva.
      </p>
    </div>
  );
}

/** Vendas de uma categoria: OS a OS, o valor que foi só desse serviço (e o total da OS ao lado) */
function ServiceSalesCard({ service, sales }: { service: string; sales: ServiceSale[] }) {
  const [q, setQ] = useState('');
  const [shown, setShown] = useState(20);
  const n = q.trim().toLowerCase();
  const list = n
    ? sales.filter(o => [osNumber(o), o.title, o.customer?.full_name, o.vehicle?.plate, o.vehicle?.model]
        .filter(Boolean).join(' ').toLowerCase().includes(n))
    : sales;
  const total = list.reduce((t, o) => t + Number(o.price), 0);
  return (
    <div className="card">
      <div className="flex flex-wrap items-end justify-between gap-3 mb-3">
        <div>
          <div className="text-[10px] font-bold text-ofc-text-3 uppercase tracking-widest">Vendas de {service}</div>
          <p className="text-[11px] text-ofc-text-3 mt-0.5">
            Valor só dos itens de {service.toLowerCase()} em cada OS. Ao lado, o total da OS.
          </p>
        </div>
        <input value={q} onChange={e => { setQ(e.target.value); setShown(20); }}
          placeholder="Buscar cliente, placa ou nº da OS"
          className="input !h-10 !py-2 !text-sm max-w-[260px]" />
      </div>
      {list.length === 0 ? (
        <p className="text-sm text-ofc-text-3 py-4 text-center">{n ? 'Nenhuma venda com essa busca.' : 'Nenhuma venda desse serviço no período.'}</p>
      ) : (
        <>
          <div className="overflow-x-auto -mx-1">
            <table className="w-full text-sm min-w-[560px]">
              <thead>
                <tr className="text-[10px] uppercase tracking-wider text-ofc-text-3 text-left">
                  <th className="font-bold py-2 px-1">Data</th>
                  <th className="font-bold py-2 px-1">OS</th>
                  <th className="font-bold py-2 px-1">Cliente · carro</th>
                  <th className="font-bold py-2 px-1 text-right">{service}</th>
                  <th className="font-bold py-2 px-1 text-right">Total da OS</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ofc-line">
                {list.slice(0, shown).map(o => (
                  <tr key={o.id} className="hover:bg-ofc-muted/60">
                    <td className="py-2.5 px-1 text-ofc-text-2 tabular-nums whitespace-nowrap">
                      {o.completed_at ? new Date(o.completed_at).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) : '—'}
                    </td>
                    <td className="py-2.5 px-1">
                      <Link to={`/oficina/os/${o.id}`} className="font-semibold text-ofc-info hover:underline whitespace-nowrap">{osNumber(o)}</Link>
                    </td>
                    <td className="py-2.5 px-1 text-ofc-text-2 min-w-0">
                      <span className="block truncate max-w-[260px]">
                        {o.customer?.full_name ?? 'Sem cliente'}{o.vehicle ? ` · ${o.vehicle.model ?? ''}${o.vehicle.plate ? ` ${o.vehicle.plate}` : ''}` : ''}
                      </span>
                    </td>
                    <td className="py-2.5 px-1 text-right font-bold tabular-nums">{fmtBRL(o.price)}</td>
                    <td className="py-2.5 px-1 text-right text-ofc-text-3 tabular-nums">{fmtBRL(o.os_price)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-ofc-line">
                  <td colSpan={3} className="py-2.5 px-1 text-xs font-semibold text-ofc-text-2">
                    {list.length} {list.length === 1 ? 'venda' : 'vendas'}{n ? ' na busca' : ' no período'}
                  </td>
                  <td className="py-2.5 px-1 text-right font-bold tabular-nums">{fmtBRL(total)}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
          {list.length > shown && (
            <button type="button" onClick={() => setShown(v => v + 20)}
              className="w-full mt-2 pt-3 border-t border-ofc-line min-h-[40px] text-sm font-semibold text-ofc-info">
              Mostrar mais ({list.length - shown} restantes)
            </button>
          )}
        </>
      )}
    </div>
  );
}

/** Cores das fatias, na ordem do maior para o menor (laranja da marca primeiro); "outros" e "não identificado" em cinza */
const DONUT_COLORS = ['#FF6B1A', '#33414F', '#10B981', '#3B82F6', '#F5A524', '#8B5CF6', '#EC4899', '#14B8A6'];
const donutColor = (name: string, i: number) =>
  name.startsWith('Outros serviços') ? '#CBD3DD' : name === 'Serviço não identificado' ? '#94A3B8' : DONUT_COLORS[i % DONUT_COLORS.length];

/** Rosca do faturamento por serviço: fatia por serviço, legenda com valor e %, clique filtra o painel */
function ServiceDonut({ rows, total, selected, pickable, onPick }: {
  rows: { name: string; revenue: number }[]; total: number; selected: string;
  pickable: (name: string) => boolean; onPick: (name: string) => void;
}) {
  const [hover, setHover] = useState<string | null>(null);
  const slices = rows.filter(r => r.revenue > 0);
  if (!slices.length || total <= 0) return <p className="text-sm text-ofc-text-3 py-6 text-center">Sem serviços no período.</p>;

  const R = 84, STROKE = 28, C = 2 * Math.PI * R;
  const gap = slices.length > 1 ? 2 : 0;
  let acc = 0;
  const arcs = slices.map((r, i) => {
    const len = (r.revenue / total) * C;
    const arc = { ...r, color: donutColor(r.name, i), len: Math.max(0, len - gap), offset: acc };
    acc += len;
    return arc;
  });
  const focus = hover ?? (selected || null);
  const focused = focus ? arcs.find(a => a.name === focus) : undefined;

  return (
    <div className="flex flex-col sm:flex-row items-center gap-6">
      <div className="relative shrink-0" style={{ width: 2 * (R + STROKE / 2), height: 2 * (R + STROKE / 2) }}>
        <svg viewBox={`0 0 ${2 * (R + STROKE / 2)} ${2 * (R + STROKE / 2)}`} className="w-full h-full -rotate-90" aria-hidden>
          <circle cx={R + STROKE / 2} cy={R + STROKE / 2} r={R} fill="none" stroke="#F1F4F8" strokeWidth={STROKE} />
          {arcs.map(a => {
            const dim = focus && focus !== a.name;
            return (
              <circle key={a.name} cx={R + STROKE / 2} cy={R + STROKE / 2} r={R} fill="none"
                stroke={a.color} strokeWidth={focus === a.name ? STROKE + 4 : STROKE}
                strokeDasharray={`${a.len} ${C - a.len}`} strokeDashoffset={-a.offset}
                className={`transition-all duration-200 ${pickable(a.name) ? 'cursor-pointer' : ''}`}
                style={{ opacity: dim ? 0.3 : 1 }}
                onMouseEnter={() => setHover(a.name)} onMouseLeave={() => setHover(null)}
                onClick={() => pickable(a.name) && onPick(a.name)} />
            );
          })}
        </svg>
        <div className="absolute inset-0 grid place-items-center text-center pointer-events-none px-10">
          {focused ? (
            <div>
              <div className="font-display text-xl font-bold tabular-nums text-ofc-text">{Math.round((focused.revenue / total) * 100)}%</div>
              <div className="text-[11px] text-ofc-text-3 leading-tight line-clamp-2">{focused.name}</div>
            </div>
          ) : (
            <div>
              <div className="font-display text-lg font-bold tabular-nums text-ofc-text whitespace-nowrap">{fmtBRL(total)}</div>
              <div className="text-[11px] text-ofc-text-3">em serviços</div>
            </div>
          )}
        </div>
      </div>

      <ul className="flex-1 min-w-0 w-full space-y-1">
        {arcs.map(a => {
          const on = selected === a.name;
          const can = pickable(a.name);
          return (
            <li key={a.name}>
              <button type="button" disabled={!can} onClick={() => onPick(a.name)} aria-pressed={on}
                onMouseEnter={() => setHover(a.name)} onMouseLeave={() => setHover(null)}
                className={`w-full flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition disabled:cursor-default ${on ? 'bg-ofc-primary-soft ring-1 ring-brand-300' : can ? 'hover:bg-ofc-muted/60' : ''}`}>
                <span className="h-3 w-3 rounded-sm shrink-0" style={{ background: a.color }} />
                <span className="flex-1 min-w-0 truncate text-sm text-ofc-text-2">{a.name}</span>
                <span className="text-sm font-bold tabular-nums shrink-0">{fmtBRL(a.revenue)}</span>
                <span className="text-xs text-ofc-text-3 tabular-nums w-10 text-right shrink-0">{Math.round((a.revenue / total) * 100)}%</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Cor da margem %: verde boa, âmbar média, vermelha baixa */
const marginTone = (pct: number) => pct >= 50 ? 'text-emerald-700' : pct >= 30 ? 'text-ofc-warning' : 'text-red-600';
const marginBar = (pct: number) => pct >= 50 ? 'bg-emerald-500' : pct >= 30 ? 'bg-ofc-warning' : 'bg-red-500';
const pct1 = (n: number) => `${n.toFixed(1).replace('.', ',')}%`;

/** Margem por categoria: quanto sobra de cada serviço depois de pagar as peças */
function MarginCard({ data, selected, onPick }: {
  data: ReturnType<typeof marginByService>; selected: string; onPick: (name: string) => void;
}) {
  const [order, setOrder] = useState<'margin' | 'pct'>('margin');
  const rows = order === 'pct' ? [...data.rows].sort((a, b) => b.pct - a.pct || b.margin - a.margin) : data.rows;
  return (
    <div className="card">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-1">
        <div className="text-[10px] font-bold text-ofc-text-3 uppercase tracking-widest">Margem por categoria</div>
        <div className="flex gap-1 bg-ofc-muted rounded-lg p-0.5" role="tablist">
          {([['margin', 'Maior margem R$'], ['pct', 'Maior margem %']] as const).map(([k, l]) => (
            <button key={k} type="button" role="tab" aria-selected={order === k} onClick={() => setOrder(k)}
              className={`h-8 px-3 rounded-md text-xs font-semibold transition ${order === k ? 'bg-ofc-surface shadow text-ofc-text' : 'text-ofc-text-3 hover:text-ofc-text-2'}`}>
              {l}
            </button>
          ))}
        </div>
      </div>
      <p className="text-[11px] text-ofc-text-3 mb-4">
        Margem = venda do serviço − custo de compra das peças. Clique num serviço para ver só ele no painel.
      </p>

      {/* Resumo */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-4">
        {[
          ['Venda', fmtBRL(data.revenue), 'text-ofc-text'],
          ['Custo das peças', fmtBRL(data.cost), 'text-ofc-text'],
          ['Margem', fmtBRL(data.margin), 'text-ofc-text'],
          ['Margem %', pct1(data.pct), marginTone(data.pct)],
        ].map(([l, v, c]) => (
          <div key={l} className="rounded-ofc bg-ofc-muted/60 border border-ofc-line px-3 py-2.5">
            <div className="text-[11px] text-ofc-text-3">{l}</div>
            <div className={`text-base font-bold tabular-nums ${c}`}>{v}</div>
          </div>
        ))}
      </div>

      <div className="overflow-x-auto -mx-1">
        <table className="w-full text-sm min-w-[620px]">
          <thead>
            <tr className="text-[10px] uppercase tracking-wider text-ofc-text-3 text-left">
              <th className="font-bold py-2 px-1">Serviço</th>
              <th className="font-bold py-2 px-1 text-right">Qtd.</th>
              <th className="font-bold py-2 px-1 text-right">Venda</th>
              <th className="font-bold py-2 px-1 text-right">Custo peças</th>
              <th className="font-bold py-2 px-1 text-right">Margem</th>
              <th className="font-bold py-2 px-1 w-[20%]">Margem %</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-ofc-line">
            {rows.map((r: MarginRow) => {
              const on = selected === r.name;
              return (
                <tr key={r.name} onClick={() => onPick(r.name)} aria-selected={on}
                  className={`cursor-pointer transition ${on ? 'bg-ofc-primary-soft' : 'hover:bg-ofc-muted/60'}`}>
                  <td className="py-2.5 px-1 font-semibold text-ofc-text">
                    {r.name}
                    {r.noCost > 0 && (
                      <span className="ml-1.5 text-[10px] font-semibold text-ofc-warning" title="Peças vendidas sem custo de compra cadastrado: a margem fica maior do que a real">
                        {r.noCost} sem custo
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 px-1 text-right tabular-nums text-ofc-text-2">{r.orders}</td>
                  <td className="py-2.5 px-1 text-right tabular-nums">{fmtBRL(r.revenue)}</td>
                  <td className="py-2.5 px-1 text-right tabular-nums text-ofc-text-3">{r.cost ? fmtBRL(r.cost) : '—'}</td>
                  <td className="py-2.5 px-1 text-right tabular-nums font-bold">{fmtBRL(r.margin)}</td>
                  <td className="py-2.5 px-1">
                    <div className="flex items-center gap-2">
                      <div className="h-1.5 flex-1 rounded-full bg-ofc-muted overflow-hidden">
                        <div className={`h-full rounded-full ${marginBar(r.pct)}`} style={{ width: `${Math.max(0, Math.min(100, r.pct))}%` }} />
                      </div>
                      <span className={`text-xs font-semibold tabular-nums w-12 text-right ${marginTone(r.pct)}`}>{pct1(r.pct)}</span>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-[11px] text-ofc-text-3 mt-3">
        Serviço só de mão de obra (ex.: alinhamento) aparece com 100%: não desconta comissão, salário nem despesas da loja.
        {data.noCost > 0 && ` ${data.noCost} ${data.noCost === 1 ? 'peça vendida está' : 'peças vendidas estão'} sem custo cadastrado.`}
      </p>
    </div>
  );
}
