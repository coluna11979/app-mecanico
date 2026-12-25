import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import WorkshopLayout from '@/components/layout/WorkshopLayout';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { toast } from '@/components/ui/Toast';
import { fetchAll } from '@/lib/fetchAll';
import {
  ArrowLeft, CalendarClock, CircleDollarSign, Lock, Mail, MapPin, MessageCircle, Pencil, Phone, Plus as PlusIcon, Repeat, SearchX, Wrench,
} from 'lucide-react';
import { buttonClass } from '@/components/oficina-ui/Button';
import { StatusChip } from '@/components/oficina-ui/StatusChip';
import { EmptyState, ListSkeleton } from '@/components/oficina-ui/States';
import { cx, FOCUS } from '@/components/oficina-ui/cx';
import Plate from '@/components/os/Plate';
import { osStatusKey } from '@/components/os/osStatus';
import { SEGMENT_TONE, TAG } from '@/components/customers/segmentTone';
import Recommendations from '@/components/os/Recommendations';
import CustomerForm from '@/components/customers/CustomerForm';
import VehicleForm from '@/components/customers/VehicleForm';
import { APPROVAL_CHANNELS, fmtBRL, fmtPhone, osNumber } from '@/components/os/osHelpers';
import { onlyDigits, timeAgo } from '@/lib/customers';
import { useInboxAccess } from '@/lib/inbox';
import { useModuleAllows } from '@/lib/modules';
import {
  SEGMENTS, type CatItem, approvalProfile, birthdaySoon, customerInsight, fmtMonthYear, habits, shopContext, spendByCategory, vehicleUsage,
  type InsOs, type InsRec, type ShopContext,
} from '@/lib/customerInsights';
import type { Customer, Vehicle } from '@/types/database';

type FichaOs = InsOs & { number: number | null; title: string };

export default function ClienteFicha() {
  // Sem OS (ex.: pacote Atendimento): ficha só de contato e carros — sem números, linha do tempo e previsões de OS
  const hasOs = useModuleAllows()('/oficina/os');
  const { id } = useParams();
  const nav = useNavigate();
  const { currentWorkshop } = useAuth();
  const wid = currentWorkshop?.id ?? null;
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [os, setOs] = useState<FichaOs[]>([]);
  const [recs, setRecs] = useState<InsRec[]>([]);
  const [ctx, setCtx] = useState<ShopContext | null>(null);
  const [rank, setRank] = useState<number | null>(null);
  const [mechNames, setMechNames] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [catItems, setCatItems] = useState<CatItem[]>([]);
  const [catTable, setCatTable] = useState<{ name: string; category: string | null }[]>([]);
  const [vehForm, setVehForm] = useState<{ vehicle: Vehicle | null } | null>(null);
  const [carFilter, setCarFilter] = useState<string | 'all'>('all');
  // Inbox ligado: o botão do WhatsApp abre a conversa no sistema (número da oficina)
  const inboxOn = useInboxAccess();

  const load = useCallback(async () => {
    if (!id) return;
    const [c, v, o, r] = await Promise.all([
      supabase.from('customers').select('*').eq('id', id).maybeSingle(),
      supabase.from('vehicles').select('*').eq('customer_id', id).order('created_at'),
      supabase.from('service_orders')
        .select('id, number, title, category, customer_id, vehicle_id, status, quote_status, price, created_at, completed_at, rework_of_id, km_reading, workshop_mechanic_id, approval_requested_at, approved_at, approval_channel')
        .eq('customer_id', id).order('created_at', { ascending: false }).limit(1000),
      supabase.from('service_recommendations').select('id, customer_id, vehicle_id, description, recommended_at')
        .eq('customer_id', id).eq('status', 'pending'),
    ]);
    setCustomer((c.data as Customer) ?? null);
    setVehicles((v.data as Vehicle[]) ?? []);
    setOs((o.data as FichaOs[]) ?? []);
    // Itens para dividir o valor por categoria (só o que cada serviço custou)
    const ids = ((o.data ?? []) as { id: string }[]).map(x => x.id);
    if (ids.length) {
      const [it, tb] = await Promise.all([
        supabase.from('service_order_items').select('id, service_order_id, kind, description, quantity, unit_price, used_in_item_id').in('service_order_id', ids.slice(0, 300)),
        wid ? supabase.from('workshop_services').select('name, category').eq('workshop_id', wid) : Promise.resolve({ data: [] }),
      ]);
      setCatItems((it.data ?? []) as CatItem[]);
      setCatTable((tb.data ?? []) as { name: string; category: string | null }[]);
    }
    setRecs((r.data as InsRec[]) ?? []);
    setLoading(false);
  }, [id, wid]);

  useEffect(() => { load(); }, [load]);

  // Referências da oficina: ticket médio, ticket de troca de óleo, corte dos VIP e posição do cliente
  useEffect(() => {
    if (!wid || !id) return;
    let alive = true;
    (async () => {
      const [all, m] = await Promise.all([
        fetchAll<InsOs>((a, b) => supabase.from('service_orders')
          .select('id, customer_id, vehicle_id, category, status, quote_status, price, created_at, completed_at, rework_of_id')
          .eq('workshop_id', wid).order('id').range(a, b)),
        supabase.from('workshop_mechanics').select('id, name').eq('workshop_id', wid),
      ]);
      if (!alive) return;
      const spent = new Map<string, number>();
      for (const o of all.data) {
        if (!o.customer_id || o.status !== 'completed' || o.quote_status || o.rework_of_id) continue;
        spent.set(o.customer_id, (spent.get(o.customer_id) ?? 0) + Number(o.price));
      }
      const values = [...spent.values()];
      setCtx(shopContext(all.data, values));
      const mine = spent.get(id) ?? 0;
      setRank(values.length >= 10 && mine > 0 ? Math.max(1, Math.round((values.filter(x => x > mine).length / values.length) * 100)) : null);
      setMechNames(Object.fromEntries(((m.data ?? []) as { id: string; name: string }[]).map(x => [x.id, x.name])));
    })();
    return () => { alive = false; };
  }, [wid, id]);

  const ins = useMemo(() => (ctx ? customerInsight(os, recs, ctx) : null), [os, recs, ctx]);
  const cats = useMemo(() => spendByCategory(os, catItems, catTable), [os, catItems, catTable]);
  const appr = useMemo(() => approvalProfile(os), [os]);
  const hab = useMemo(() => habits(os), [os]);
  const shownOs = carFilter === 'all' ? os : os.filter(o => o.vehicle_id === carFilter);

  if (loading) return <WorkshopLayout><div className="max-w-6xl mx-auto"><ListSkeleton rows={5} /></div></WorkshopLayout>;
  if (!customer) {
    return (
      <WorkshopLayout>
        <EmptyState icon={SearchX} title="Cliente não encontrado"
          action={<Link to="/oficina/clientes" className={buttonClass('primary')}>Ver clientes</Link>} />
      </WorkshopLayout>
    );
  }

  const phone = onlyDigits(customer.phone);
  const wa = phone.length >= 10 ? `https://wa.me/${phone.startsWith('55') ? phone : `55${phone}`}` : null;
  const seg = ins ? SEGMENTS[ins.segment] : null;
  const bday = birthdaySoon(customer.birth_date);
  const channelLabel = appr.channel ? APPROVAL_CHANNELS.find(c => c.value === appr.channel)?.label.toLowerCase() : null;
  const newOsUrl = (vehicleId?: string | null) =>
    `/oficina/os?nova=1&cliente=${customer.id}${vehicleId ? `&veiculo=${vehicleId}` : vehicles.length === 1 ? `&veiculo=${vehicles[0].id}` : ''}`;
  const catMax = Math.max(1, ...cats.map(c => c.value));

  async function removeCustomer() {
    if (!customer) return;
    if (os.length) {
      toast.error(`${customer.full_name.split(' ')[0]} tem ${os.length} OS no histórico — não dá para excluir sem perder esse histórico.`);
      return;
    }
    if (!confirm(`Excluir ${customer.full_name} e os carros cadastrados? Não dá para desfazer.`)) return;
    const { error } = await supabase.from('customers').delete().eq('id', customer.id);
    if (error) { toast.error('Não foi possível excluir: ' + error.message); return; }
    toast.success('Cliente excluído');
    nav('/oficina/clientes');
  }

  async function removeVehicle(v: Vehicle) {
    const count = os.filter(o => o.vehicle_id === v.id).length;
    if (count) { toast.error(`O ${v.model} tem ${count} OS no histórico — não dá para excluir.`); return; }
    if (!confirm(`Excluir o carro ${v.plate}?`)) return;
    const { error } = await supabase.from('vehicles').delete().eq('id', v.id);
    if (error) { toast.error('Não foi possível excluir: ' + error.message); return; }
    toast.success('Carro excluído');
    load();
  }

  return (
    <WorkshopLayout>
      <div className="ofc-os max-w-6xl mx-auto space-y-5">
        <Link to="/oficina/clientes" className={cx('inline-flex items-center gap-1.5 min-h-[44px] sm:min-h-0 text-ofc-body text-ofc-text-3 hover:text-ofc-text rounded', FOCUS)}><ArrowLeft className="w-4 h-4" aria-hidden />Clientes</Link>

        {/* Cabeçalho */}
        <div className="card">
          <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
            <div className="flex items-start gap-4 min-w-0">
              <div className={`h-16 w-16 rounded-full grid place-items-center font-bold text-2xl shrink-0 ${ins?.vip ? 'bg-ofc-navy text-white' : 'bg-ofc-muted text-ofc-text-2'}`}>
                {customer.full_name.charAt(0).toUpperCase()}
              </div>
              <div className="min-w-0">
                <h1 className="text-2xl lg:text-3xl font-bold tracking-tight">{customer.full_name}</h1>
                <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                  {seg && ins && <span title={seg.hint} className={cx(TAG, SEGMENT_TONE[ins.segment])}>{seg.label}</span>}
                  {ins?.vip && <span className={cx(TAG, 'bg-ofc-navy text-white')}>VIP{rank ? ` · top ${rank}% em gasto` : ''}</span>}
                  {ins?.avgIntervalDays && <span className={cx(TAG, 'bg-ofc-muted text-ofc-text-2')}><Repeat className="w-3 h-3" aria-hidden />vem a cada ~{Math.max(1, Math.round(ins.avgIntervalDays / 30))} {Math.round(ins.avgIntervalDays / 30) <= 1 ? 'mês' : 'meses'}</span>}
                  {bday != null && <span className={cx(TAG, 'bg-ofc-warning-soft text-ofc-warning')}>{bday === 0 ? 'Aniversário hoje' : `Aniversário em ${bday} dia${bday === 1 ? '' : 's'}`}</span>}
                  {customer.contact_opt_out && <span className={cx(TAG, 'bg-ofc-danger-soft text-ofc-danger')}>Não quer receber mensagens</span>}
                  {customer.source === 'paper_import' && <span className={cx(TAG, 'bg-ofc-muted text-ofc-text-2')}>Importado do papel</span>}
                </div>
                <div className="text-sm text-ofc-text-2 mt-2 flex flex-wrap gap-x-4 gap-y-0.5">
                  {customer.phone && <span className="inline-flex items-center gap-1.5"><Phone className="w-3.5 h-3.5" aria-hidden />{fmtPhone(customer.phone)}</span>}
                  {customer.email && <span className="inline-flex items-center gap-1.5 min-w-0"><Mail className="w-3.5 h-3.5 shrink-0" aria-hidden /><span className="truncate">{customer.email}</span></span>}
                  {customer.cpf && <span>CPF {customer.cpf}</span>}
                  {(customer.address || customer.city) && <span className="inline-flex items-center gap-1.5"><MapPin className="w-3.5 h-3.5 shrink-0" aria-hidden />{[customer.address, customer.city].filter(Boolean).join(' · ')}</span>}
                </div>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 lg:justify-end shrink-0">
              {hasOs && <Link to={newOsUrl()} className={buttonClass('primary')}><PlusIcon className="w-4 h-4" aria-hidden />Nova OS</Link>}
              {wa && (inboxOn ? (
                <Link to={`/oficina/inbox?tel=${phone}&cliente=${customer.id}&nome=${encodeURIComponent(customer.full_name)}`}
                  className={buttonClass()}><MessageCircle className="w-4 h-4 text-ofc-success" aria-hidden />Conversar no WhatsApp</Link>
              ) : (
                <a href={wa} target="_blank" rel="noopener noreferrer" className={buttonClass()}><MessageCircle className="w-4 h-4 text-ofc-success" aria-hidden />WhatsApp</a>
              ))}
              {phone.length >= 10 && <a href={`tel:${phone}`} className={buttonClass()}><Phone className="w-4 h-4" aria-hidden />Ligar</a>}
              <button onClick={() => setEditing(true)} className={buttonClass()}><Pencil className="w-4 h-4" aria-hidden />Editar</button>
              <button onClick={removeCustomer} className={cx(buttonClass('ghost'), 'hover:!text-ofc-danger hover:!bg-ofc-danger-soft')}>Excluir</button>
            </div>
          </div>

          {/* Números que valem dinheiro */}
          {hasOs && ins && (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-px mt-5 rounded-ofc-card overflow-hidden border border-ofc-line bg-ofc-line">
              <Mini label="Valor do cliente" value={fmtBRL(ins.spent)}
                sub={ins.visits ? `${ins.visits} visita${ins.visits === 1 ? '' : 's'} desde ${fmtMonthYear(ins.firstVisit)}` : 'ainda sem serviço'} />
              <Mini label="Gasta por ano" value={ins.visits ? fmtBRL(ins.perYear) : '—'} sub={ins.visits ? `ticket médio ${fmtBRL(ins.avgTicket)}` : undefined} />
              <Mini label="Próxima visita prevista"
                value={ins.nextExpected ? fmtMonthYear(ins.nextExpected) : '—'}
                sub={!ins.nextExpected ? (ins.visits >= 2 ? 'sem ritmo definido' : 'precisa de 2 visitas para prever')
                  : ins.overdueDays > 0 ? `atrasado ${ins.overdueDays} dias` : 'no ritmo dele'}
                tone={ins.overdueDays > 30 ? 'warn' : ins.nextExpected ? 'good' : undefined} />
              <Mini label="Aprova orçamentos" value={appr.rate == null ? '—' : `${Math.round(appr.rate)}%`}
                sub={appr.rate == null ? 'sem orçamentos enviados' : `${appr.approved} aprovados · ${appr.declined} recusados${channelLabel ? ` · costuma aprovar por ${channelLabel}` : ''}`} />
            </div>
          )}

          {/* Dinheiro na mesa deste cliente */}
          {hasOs && ins && ins.opportunity.total > 0 && (
            <div className="mt-4 rounded-ofc-card border border-ofc-line px-4 py-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="inline-flex items-center gap-2 font-semibold text-ofc-text"><CircleDollarSign className="w-4 h-4 text-ofc-success" aria-hidden />Dinheiro na mesa: <span className="tabular-nums">{fmtBRL(ins.opportunity.total)}</span></div>
                <span className="text-ofc-caption text-ofc-text-3">estimativa pelo ticket médio</span>
              </div>
              <ul className="mt-1.5 divide-y divide-ofc-line text-ofc-body text-ofc-text-2">
                {ins.opportunity.parts.map(p => (
                  <li key={p.key} className="flex justify-between gap-2 py-1"><span>{p.label}</span><span className="font-semibold tabular-nums text-ofc-text">{fmtBRL(p.value)}</span></li>
                ))}
              </ul>
            </div>
          )}

          {customer.notes && (
            <div className="mt-3 flex items-start gap-2 bg-ofc-warning-soft rounded-ofc px-4 py-3 text-ofc-body text-ofc-text whitespace-pre-line">
              <Lock className="w-4 h-4 mt-0.5 shrink-0 text-ofc-warning" aria-hidden /><span><strong>Observações:</strong> {customer.notes}</span>
            </div>
          )}
          {hasOs && ins && ins.openOs > 0 && (
            <div className="mt-3 flex items-start gap-2 text-ofc-body text-ofc-text bg-ofc-muted rounded-ofc px-4 py-2.5">
              <Wrench className="w-4 h-4 mt-0.5 shrink-0" aria-hidden />{ins.openOs} OS em aberto agora{ins.openValue > 0 ? ` · ${fmtBRL(ins.openValue)} a entrar quando concluir` : ''} — veja na linha do tempo abaixo.
            </div>
          )}
        </div>

        <div className={`grid gap-5 ${hasOs ? 'lg:grid-cols-3' : 'lg:grid-cols-2'}`}>
          {/* Histórico (linha do tempo) */}
          {hasOs && <div className="lg:col-span-2 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-ofc-section font-semibold text-ofc-text">Linha do tempo <span className="text-ofc-text-3 font-medium">({os.length})</span></h2>
              {vehicles.length > 1 && (
                <div className="flex flex-wrap gap-1.5">
                  <Chip on={carFilter === 'all'} onClick={() => setCarFilter('all')}>Todos os carros</Chip>
                  {vehicles.map(v => <Chip key={v.id} on={carFilter === v.id} onClick={() => setCarFilter(v.id)}>{v.model} · {v.plate}</Chip>)}
                </div>
              )}
            </div>
            {shownOs.length === 0 ? (
              <div className="card text-center py-10 text-sm text-ofc-text-3">
                Nenhuma OS ainda. <Link to={newOsUrl(carFilter === 'all' ? null : carFilter)} className="text-ofc-text font-semibold underline">Abrir a primeira</Link>
              </div>
            ) : (
              <div className="card !p-0 divide-y divide-ofc-line">
                {shownOs.map(o => {
                  const car = vehicles.find(v => v.id === o.vehicle_id);
                  const declined = o.quote_status === 'declined';
                  return (
                    <Link key={o.id} to={`/oficina/os/${o.id}`} className={`flex items-center justify-between gap-3 px-4 py-3 hover:bg-ofc-muted/60 ${declined ? 'bg-ofc-warning-soft' : ''}`}>
                      <div className="min-w-0">
                        <div className="text-sm font-semibold truncate">
                          <span className="font-mono text-ofc-text-3 mr-1.5">nº {osNumber(o)}</span>{o.title}
                          {o.rework_of_id && <span className="ml-1.5 badge bg-ofc-danger-soft text-ofc-danger text-[10px]">retorno</span>}
                        </div>
                        <div className="text-xs text-ofc-text-3 truncate">
                          {new Date(o.completed_at ?? o.created_at).toLocaleDateString('pt-BR')}
                          {car && ` · ${car.model} ${car.plate}`}
                          {o.km_reading != null && ` · ${o.km_reading.toLocaleString('pt-BR')} km`}
                          {o.workshop_mechanic_id && mechNames[o.workshop_mechanic_id] && ` · ${mechNames[o.workshop_mechanic_id]}`}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className={`text-sm font-bold ${declined ? 'text-ofc-warning line-through decoration-1' : ''}`}>{fmtBRL(o.price)}</div>
                        <StatusChip status={osStatusKey(o)} />
                      </div>
                    </Link>
                  );
                })}
              </div>
            )}
          </div>}

          {/* Lateral */}
          <div className="space-y-4">
            {/* Onde gasta */}
            {hasOs && cats.length > 0 && (
              <div className="card">
                <div className="text-[10px] font-bold text-ofc-text-3 uppercase tracking-widest mb-3">Onde ele gasta</div>
                <div className="space-y-2">
                  {cats.slice(0, 6).map(c => (
                    <div key={c.category}>
                      <div className="flex justify-between text-sm"><span>{c.category}</span><strong>{fmtBRL(c.value)}</strong></div>
                      <div className="h-1.5 rounded-full bg-ofc-muted mt-1 overflow-hidden">
                        <div className="h-full bg-ofc-navy rounded-full" style={{ width: `${(c.value / catMax) * 100}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
                {(hab.mechanicId || hab.weekday) && (
                  <p className="text-xs text-ofc-text-3 mt-3">
                    {hab.mechanicId && mechNames[hab.mechanicId] && <>Costuma ser atendido por <strong>{mechNames[hab.mechanicId]}</strong>. </>}
                    {hab.weekday && <>Costuma vir às <strong>{hab.weekday}s</strong>.</>}
                  </p>
                )}
              </div>
            )}

            {/* Carros */}
            <div className="card">
              <div className="flex items-center justify-between mb-3">
                <div className="text-[10px] font-bold text-ofc-text-3 uppercase tracking-widest">Carros ({vehicles.length})</div>
                <button onClick={() => setVehForm({ vehicle: null })} className="inline-flex items-center gap-1 min-h-[44px] sm:min-h-0 text-xs font-semibold text-ofc-text hover:underline"><PlusIcon className="w-3.5 h-3.5" aria-hidden />Carro</button>
              </div>
              {vehicles.length === 0 ? <p className="text-sm text-ofc-text-3">Nenhum carro cadastrado.</p> : (
                <div className="space-y-3">
                  {vehicles.map(v => {
                    const count = os.filter(o => o.vehicle_id === v.id).length;
                    const u = vehicleUsage(os, v.id, Date.now(), v.monthly_km);
                    const age = v.year ? new Date().getFullYear() - v.year : null;
                    return (
                      <div key={v.id} className="rounded-ofc border border-ofc-line p-3">
                        <div className="flex items-center gap-3">
                          <Plate plate={v.plate} />
                          <div className="min-w-0 text-sm">
                            <div className="font-semibold truncate">{v.make} {v.model}</div>
                            <div className="text-xs text-ofc-text-3">{[v.year && `${v.year}${age != null ? ` (${age} anos)` : ''}`, v.color].filter(Boolean).join(' · ') || '—'}</div>
                          </div>
                        </div>
                        {hasOs && <div className="grid grid-cols-2 gap-2 mt-3 text-xs">
                          <Info label="Km estimado hoje" value={u.estKm != null ? `${u.estKm.toLocaleString('pt-BR')} km` : '—'} />
                          <Info label="Roda por mês" value={u.kmPerMonth ? `~${u.kmPerMonth.toLocaleString('pt-BR')} km` : '—'} />
                          <Info label="Última troca de óleo" value={u.lastOil ? timeAgo(u.lastOil) : '—'} />
                          <Info label="Próxima troca" value={u.nextOilDays == null ? '—' : u.nextOilDays < 0 ? `vencida há ${-u.nextOilDays} dias` : `em ~${Math.max(1, Math.round(u.nextOilDays / 30))} ${Math.round(u.nextOilDays / 30) <= 1 ? 'mês' : 'meses'}`}
                            warn={u.nextOilDays != null && u.nextOilDays < 30} />
                        </div>}
                        {v.notes && <p className="text-xs text-ofc-text-3 italic mt-2">{v.notes}</p>}
                        <div className="flex flex-wrap items-center gap-3 mt-2 text-xs">
                          {hasOs && <span className="text-ofc-text-3">{count} OS</span>}
                          {hasOs && <Link to={newOsUrl(v.id)} className="font-semibold text-ofc-text hover:underline">Nova OS</Link>}
                          <button onClick={() => setVehForm({ vehicle: v })} className="text-ofc-text-2 hover:underline">Editar</button>
                          <button onClick={() => removeVehicle(v)} className="text-ofc-text-3 hover:text-ofc-danger">Excluir</button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {hasOs && currentWorkshop && (
              <Recommendations workshopId={currentWorkshop.id} customerId={customer.id}
                vehicleId={vehicles.length === 1 ? vehicles[0].id : null} osId={null} />
            )}
          </div>
        </div>
        {hasOs && <p className="text-[11px] text-ofc-text-3">
          Previsões pelo histórico do cliente: próxima visita = última visita + intervalo médio entre visitas; próxima troca de óleo = 6 meses ou 10 mil km
          (o que vier antes, pelo km que ele roda). Valores de oportunidade são estimativas.
        </p>}
      </div>

      {editing && currentWorkshop && (
        <CustomerForm workshopId={currentWorkshop.id} customer={customer}
          onClose={() => setEditing(false)} onSaved={() => { setEditing(false); load(); }} />
      )}
      {vehForm && currentWorkshop && (
        <VehicleForm workshopId={currentWorkshop.id} customerId={customer.id} customerName={customer.full_name}
          vehicle={vehForm.vehicle} onClose={() => setVehForm(null)} onSaved={() => { setVehForm(null); load(); }} />
      )}
    </WorkshopLayout>
  );
}

function Mini({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: 'good' | 'warn' }) {
  return (
    <div className="bg-ofc-surface px-3 py-3">
      <div className="text-[10px] font-bold uppercase tracking-widest text-ofc-text-3">{label}</div>
      <div className="text-lg font-bold font-display mt-0.5">{value}</div>
      {sub && <div className={`text-[11px] ${tone === 'warn' ? 'text-ofc-warning font-semibold' : tone === 'good' ? 'text-ofc-success' : 'text-ofc-text-3'}`}>{sub}</div>}
    </div>
  );
}

function Info({ label, value, warn = false }: { label: string; value: string; warn?: boolean }) {
  return (
    <div>
      <div className="text-ofc-text-3">{label}</div>
      <div className={`font-semibold ${warn ? 'text-ofc-warning' : 'text-ofc-text'}`}>{value}</div>
    </div>
  );
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick}
      className={`text-xs px-3 py-1.5 rounded-full border transition ${on ? 'bg-ofc-navy text-white border-ofc-navy' : 'bg-ofc-surface text-ofc-text-2 border-ofc-line'}`}>
      {children}
    </button>
  );
}
