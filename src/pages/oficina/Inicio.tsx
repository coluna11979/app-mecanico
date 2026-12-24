import { PageHeader } from '@/components/oficina-ui/PageHeader';
import { buttonClass } from '@/components/oficina-ui/Button';
import { Skeleton } from '@/components/oficina-ui/States';
import PanelSlot from '@/components/paraVoce/PanelSlot';
import { ReactNode, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import WorkshopLayout from '@/components/layout/WorkshopLayout';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { fetchAll } from '@/lib/fetchAll';
import { toast } from '@/components/ui/Toast';
import { sessionAllows, useOperator } from '@/lib/operators';
import { useModuleAllows } from '@/lib/modules';
import { fmtBRL, osNumber } from '@/components/os/osHelpers';
import NewOsModal, { type NewOsPreset } from '@/components/os/NewOsModal';
import { PLATFORM, ResponsibleModal } from '@/components/cash/ResponsiblePicker';
import { DEFAULT_SCHEDULE, addDays, type ScheduleConfig } from '@/lib/agenda';
import { cashFlowOf, receivables, type FinEntry, type FinOs } from '@/lib/finance';
import { timeAgo } from '@/lib/relativeTime';
import { Icon, type IconName } from '@/components/home/ui';
import { ABSENCE_REASONS, fmtDay } from '@/lib/team';
import {
  TODAY_OS_COLS, agendaDay, greeting, openWorkload, osAttention, teamToday,
  type TeamAbsence, type TeamMember, type TodayOs,
} from '@/lib/today';

type Payable = { id: string; description: string; amount: number; due_date: string };
type PendingCheckup = { id: string; plate: string | null; customer_name: string | null; quote_sent_at: string };
type Reminder = { id: string; label: string; remind_on: string; checkup: { id: string; customer_name: string | null; plate: string | null } };
type PendingJob = { id: string; title: string; completed_at: string | null };

type Data = {
  active: TodayOs[];
  scheduled: Pick<TodayOs, 'scheduled_at' | 'status' | 'schedule_status'>[];
  toReceive: ReturnType<typeof receivables>;
  entriesToday: FinEntry[];
  lastRegister: { status: string; opened_at: string } | null;
  hadRegister: boolean;
  payables: Payable[];
  checkups: PendingCheckup[];
  reminders: Reminder[];
  team: TeamMember[];
  absences: TeamAbsence[];
  cfg: ScheduleConfig;
  pendingJobs: PendingJob[];
};

const ACTIVE_COLS = TODAY_OS_COLS;

const dayStart = (d: Date) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const isoDate = (d: Date) => d.toLocaleDateString('en-CA');
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const carOf = (v: TodayOs['vehicle']) => (v ? [v.make, v.model].filter(Boolean).join(' ') || v.plate || '' : '');

export default function Inicio() {
  const { profile, currentWorkshop } = useAuth();
  const { balcao, session } = useOperator();
  const nav = useNavigate();
  const wid = currentWorkshop?.id ?? null;

  const [data, setData] = useState<Data | null>(null);
  const [reload, setReload] = useState(0);
  const [newOs, setNewOs] = useState<NewOsPreset | null>(null);
  const [resp, setResp] = useState<{ os: TodayOs; platform: boolean } | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set());   // pendências com detalhes abertos
  const [showAll, setShowAll] = useState(false);
  const [showCap, setShowCap] = useState(false);   // Equipe: detalhes de capacidade

  // Cada bloco só aparece para quem pode abrir a tela de destino (no modo balcão, pela função/permissões)
  const modAllows = useModuleAllows();
  const can = (path: string) => modAllows(path) && (!balcao || !session || sessionAllows(session, path));

  useEffect(() => {
    if (!wid) return;
    let alive = true;
    (async () => {
      const now = new Date();
      const today = dayStart(now);
      const afterTomorrow = addDays(today, 2);
      const todayIso = isoDate(today);

      const [act, sch, first, last, ent, pay, chk, rem, team, abs, cfg, jobs] = await Promise.all([
        fetchAll((a, b) => supabase.from('service_orders').select(ACTIVE_COLS)
          .eq('workshop_id', wid).in('status', ['open', 'awaiting_approval', 'approved', 'in_progress'])
          .order('id').range(a, b)),
        supabase.from('service_orders').select('scheduled_at, status, schedule_status')
          .eq('workshop_id', wid).neq('status', 'cancelled')
          .gte('scheduled_at', today.toISOString()).lt('scheduled_at', afterTomorrow.toISOString()),
        supabase.from('cash_registers').select('opened_at').eq('workshop_id', wid)
          .order('opened_at').limit(1).maybeSingle(),
        supabase.from('cash_registers').select('status, opened_at').eq('workshop_id', wid)
          .order('opened_at', { ascending: false }).limit(1).maybeSingle(),
        supabase.from('cash_entries').select('id, kind, method, amount, installments, category, mechanic_id, created_at')
          .eq('workshop_id', wid).is('cancelled_at', null).gte('created_at', today.toISOString()),
        supabase.from('payables').select('id, description, amount, due_date')
          .eq('workshop_id', wid).is('paid_at', null).is('cancelled_at', null).lte('due_date', todayIso)
          .order('due_date'),
        supabase.from('vehicle_checkups').select('id, plate, customer_name, quote_sent_at')
          .eq('workshop_id', wid).eq('status', 'completed').not('quote_sent_at', 'is', null)
          .is('customer_responded_at', null).is('sale_os_id', null)
          .gte('quote_sent_at', addDays(today, -30).toISOString()).order('quote_sent_at'),
        supabase.from('checkup_items')
          .select('id, label, remind_on, checkup:vehicle_checkups!inner(id, workshop_id, customer_name, plate)')
          .eq('checkup.workshop_id', wid).eq('customer_decision', 'remind')
          .gte('remind_on', isoDate(addDays(today, -7))).lte('remind_on', todayIso).order('remind_on'),
        supabase.from('workshop_mechanics').select('id, name, active, status, role_title, work_schedule')
          .eq('workshop_id', wid).neq('status', 'terminated').order('name'),
        supabase.from('workshop_mechanic_absences').select('mechanic_id, reason, started_on, returned_on, expected_return')
          .eq('workshop_id', wid).lte('started_on', todayIso).or(`returned_on.is.null,returned_on.gt.${todayIso}`),
        supabase.from('workshop_schedule').select('*').eq('workshop_id', wid).maybeSingle(),
        supabase.from('jobs').select('id, title, completed_at').eq('workshop_id', wid)
          .eq('status', 'completed').is('workshop_confirmed_at', null).order('completed_at', { ascending: false }),
      ]);

      // A receber: mesma regra do Financeiro (só o que veio depois do 1º caixa, ou "pagar depois" combinado)
      const firstOpen = (first.data as { opened_at: string } | null)?.opened_at ?? null;
      const rec = await fetchAll((a, b) => {
        let q = supabase.from('service_orders')
          .select('id, number, title, status, quote_status, price, paid_amount, counter_discount, pay_later_due, completed_at, customer:customers(full_name)')
          .eq('workshop_id', wid).eq('status', 'completed').is('paid_at', null);
        q = firstOpen ? q.or(`pay_later_due.not.is.null,completed_at.gte.${firstOpen}`) : q.not('pay_later_due', 'is', null);
        return q.order('id').range(a, b);
      });

      if (!alive) return;
      setData({
        active: (act.data as unknown as TodayOs[]) ?? [],
        scheduled: (sch.data as Data['scheduled']) ?? [],
        toReceive: receivables((rec.data as unknown as FinOs[]) ?? [], firstOpen),
        entriesToday: (ent.data as FinEntry[]) ?? [],
        lastRegister: (last.data as Data['lastRegister']) ?? null,
        hadRegister: !!firstOpen,
        payables: (pay.data as Payable[]) ?? [],
        checkups: (chk.data as PendingCheckup[]) ?? [],
        reminders: (rem.data as unknown as Reminder[]) ?? [],
        team: (team.data as TeamMember[]) ?? [],
        absences: (abs.data as TeamAbsence[]) ?? [],
        cfg: (cfg.data as ScheduleConfig | null) ?? DEFAULT_SCHEDULE,
        pendingJobs: (jobs.data as PendingJob[]) ?? [],
      });
    })();
    return () => { alive = false; };
  }, [wid, reload]);

  const v = useMemo(() => {
    if (!data) return null;
    const now = new Date();
    const today = dayStart(now);
    const todayKey = isoDate(today);
    const att = osAttention(data.active, now);
    const flow = cashFlowOf(data.entriesToday, [], { from: today, to: addDays(today, 1) });
    const dueToday = data.toReceive.rows.filter(r => r.dueIn === 0);
    const reg = data.lastRegister;
    return {
      att,
      workload: openWorkload(data.active),
      team: teamToday(data.team, data.absences, now),
      agendaToday: agendaDay(today, data.cfg, data.scheduled),
      agendaTomorrow: agendaDay(addDays(today, 1), data.cfg, data.scheduled),
      inProgress: data.active.filter(o => o.status === 'in_progress').length,
      receivedToday: flow.received,
      dueToday: { count: dueToday.length, total: dueToday.reduce((a, r) => a + r.open, 0) },
      payablesLate: data.payables.filter(p => p.due_date < todayKey),
      payablesToday: data.payables.filter(p => p.due_date === todayKey),
      awaitingValue: att.awaitingCustomer.reduce((a, o) => a + Number(o.price), 0),
      // Caixa: avisa só se a loja já usa o caixa e hoje ainda não abriu nenhum
      cashClosed: data.hadRegister && !(reg && (reg.status === 'open' || isoDate(new Date(reg.opened_at)) === todayKey)),
    };
  }, [data]);

  const name = (balcao && session ? session.name : profile?.full_name ?? '').split(' ')[0];
  const dateRaw = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
  const dateLabel = dateRaw.charAt(0).toUpperCase() + dateRaw.slice(1);

  /* ── Pendências: mesmas condições de antes; só viraram linhas com prioridade ── */
  const items: Pending[] = [];
  if (data && v) {
    const toggle = (key: string) => setOpen(prev => { const n = new Set(prev); if (n.has(key)) n.delete(key); else n.add(key); return n; });
    const osSub = (o: TodayOs) => [o.title, carOf(o.vehicle), o.customer?.full_name].filter(Boolean).join(' · ');

    if (can('/oficina/dashboard') && data.pendingJobs.length > 0) {
      const n = data.pendingJobs.length;
      items.push({
        key: 'platform', sev: 'urgent', icon: 'check',
        title: n === 1 ? 'Profissional da plataforma terminou o serviço' : `${n} serviços da plataforma terminados`,
        meta: 'Confirme para liberar o pagamento',
        actions: [{ label: 'Confirmar', to: n === 1 ? `/oficina/job/${data.pendingJobs[0].id}/tracking` : '/oficina/dashboard', primary: true }],
        details: n > 1 ? data.pendingJobs.slice(0, 5).map(j => (
          <Row key={j.id} to={`/oficina/job/${j.id}/tracking`} label={j.title} sub={j.completed_at ? `finalizou ${timeAgo(j.completed_at)}` : undefined} />
        )) : undefined,
      });
    }

    const late = v.att.late;
    if (late.length > 0) {
      const one = late.length === 1 ? late[0] : null;
      items.push({
        key: 'late', sev: 'urgent', icon: 'clock',
        title: one ? `OS ${osNumber(one)} passou da hora agendada` : `${late.length} agendamentos passaram da hora`,
        meta: one ? osSub(one) : 'Ainda não começaram',
        actions: [one ? { label: 'Abrir OS', to: `/oficina/os/${one.id}`, primary: true } : { label: 'Abrir agenda', to: '/oficina/agenda', primary: true }],
        details: one ? undefined : late.slice(0, 5).map(o => (
          <Row key={o.id} to={`/oficina/os/${o.id}`} label={`OS ${osNumber(o)} · ${o.title}`}
            sub={`marcado ${new Date(o.scheduled_at!).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}`} />
        )),
      });
    }

    if (can('/oficina/contas-a-pagar') && data.payables.length > 0) {
      const lateSum = v.payablesLate.reduce((a, p) => a + Number(p.amount), 0);
      const todaySum = v.payablesToday.reduce((a, p) => a + Number(p.amount), 0);
      items.push({
        key: 'payables', sev: v.payablesLate.length > 0 ? 'urgent' : 'important', icon: 'receipt',
        title: v.payablesLate.length > 0
          ? `${fmtBRL(lateSum)} em contas vencidas`
          : `${plural(v.payablesToday.length, 'conta vence hoje', 'contas vencem hoje')} · ${fmtBRL(todaySum)}`,
        meta: [
          v.payablesLate.length > 0 && plural(v.payablesLate.length, 'conta vencida', 'contas vencidas'),
          v.payablesLate.length > 0 && v.payablesToday.length > 0 && `+ ${plural(v.payablesToday.length, 'vence hoje', 'vencem hoje')}`,
        ].filter(Boolean).join(' '),
        actions: [{ label: 'Ver contas', to: '/oficina/contas-a-pagar', primary: true }],
        details: data.payables.slice(0, 5).map(p => (
          <Row key={p.id} to="/oficina/contas-a-pagar" label={p.description} sub={`vence ${fmtDay(p.due_date)}`} right={fmtBRL(p.amount)} />
        )),
      });
    }

    const noResp = v.att.noResponsible;
    if (noResp.length > 0) {
      const one = noResp.length === 1 ? noResp[0] : null;
      const canCall = can('/oficina/dashboard');
      items.push({
        key: 'noresp', sev: 'important', icon: 'user',
        title: one ? `OS ${osNumber(one)} sem responsável` : `${noResp.length} OS sem responsável`,
        meta: one ? osSub(one) : noResp.slice(0, 3).map(o => `OS ${osNumber(o)}`).join(', ') + (noResp.length > 3 ? ` +${noResp.length - 3}` : ''),
        actions: one
          ? [
              { label: 'Definir responsável', onClick: () => setResp({ os: one, platform: false }), primary: true },
              ...(canCall ? [{ label: 'Buscar profissional', onClick: () => setResp({ os: one, platform: true }) }] : []),
            ]
          : [{ label: 'Definir responsáveis', onClick: () => toggle('noresp'), primary: true }],
        details: one ? undefined : noResp.slice(0, 5).map(o => (
          <div key={o.id} className="flex flex-col sm:flex-row sm:items-center gap-2 py-2">
            <Link to={`/oficina/os/${o.id}`} className="flex-1 min-w-0 hover:underline">
              <div className="text-ofc-body font-medium text-ofc-text truncate">OS {osNumber(o)} · {o.title}</div>
              <div className="text-ofc-caption text-ofc-text-3 truncate">{[carOf(o.vehicle), o.customer?.full_name].filter(Boolean).join(' · ')}</div>
            </Link>
            <div className="flex gap-2 shrink-0">
              <button onClick={() => setResp({ os: o, platform: false })} className={buttonClass('secondary', 'sm', 'flex-1 sm:flex-none')}>Definir</button>
              {canCall && <button onClick={() => setResp({ os: o, platform: true })} className={buttonClass('ghost', 'sm', 'flex-1 sm:flex-none')}>Buscar profissional</button>}
            </div>
          </div>
        )),
      });
    }

    const stopped = v.att.stopped;
    if (stopped.length > 0) {
      const one = stopped.length === 1 ? stopped[0] : null;
      items.push({
        key: 'stopped', sev: 'important', icon: 'pause',
        title: one ? `OS ${osNumber(one.os)} parada` : `${stopped.length} serviços parados`,
        meta: one ? `${one.pause.reason} · ${timeAgo(one.pause.started_at)}` : stopped.slice(0, 2).map(x => x.pause.reason).join(', '),
        actions: [one ? { label: 'Abrir OS', to: `/oficina/os/${one.os.id}`, primary: true } : { label: 'Ver OS', to: '/oficina/os', primary: true }],
        details: one ? undefined : stopped.slice(0, 5).map(({ os: o, pause }) => (
          <Row key={o.id} to={`/oficina/os/${o.id}`} label={`OS ${osNumber(o)} · ${o.title}`} sub={`${pause.reason} · ${timeAgo(pause.started_at)}`} />
        )),
      });
    }

    const quotes = v.att.awaitingCustomer.length + (can('/oficina/comercial') ? data.checkups.length : 0);
    if (quotes > 0) {
      items.push({
        key: 'quotes', sev: 'important', icon: 'clipboard',
        title: `${plural(quotes, 'orçamento aguardando', 'orçamentos aguardando')} o cliente`,
        meta: v.awaitingValue > 0 ? fmtBRL(v.awaitingValue) : undefined,
        actions: [{ label: 'Ver orçamentos', onClick: () => toggle('quotes'), primary: true }],
        details: [
          ...v.att.awaitingCustomer.slice(0, 5).map(o => (
            <Row key={o.id} to={`/oficina/os/${o.id}`} label={`OS ${osNumber(o)} · ${o.title}`}
              sub={`${o.customer?.full_name ?? 'Sem cliente'}${o.approval_requested_at ? ` · enviado ${timeAgo(o.approval_requested_at)}` : ''}`}
              right={fmtBRL(o.price)} />
          )),
          ...(can('/oficina/comercial') ? data.checkups.slice(0, 5).map(c => (
            <Row key={c.id} to="/oficina/comercial" label={`Check-up · ${c.customer_name ?? c.plate ?? 'cliente'}`} sub={`enviado ${timeAgo(c.quote_sent_at)}`} />
          )) : []),
        ],
      });
    }

    if (can('/oficina/financeiro') && data.toReceive.overdue.length > 0) {
      items.push({
        key: 'receive', sev: 'important', icon: 'wallet',
        title: `${fmtBRL(data.toReceive.overdueTotal)} a receber vencido`,
        meta: plural(data.toReceive.overdue.length, 'OS', 'OS'),
        actions: [{ label: 'Ver a receber', to: '/oficina/financeiro?aba=receber', primary: true }],
        details: data.toReceive.overdue.slice(0, 5).map(r => (
          <Row key={r.os.id} to={`/oficina/os/${r.os.id}`} label={`OS ${osNumber(r.os)} · ${r.os.title}`}
            sub={[r.os.customer?.full_name, r.dueIn != null ? `venceu há ${plural(-r.dueIn, 'dia', 'dias')}` : `concluída há ${plural(r.days, 'dia', 'dias')}`].filter(Boolean).join(' · ')}
            right={fmtBRL(r.open)} />
        )),
      });
    }

    if (can('/oficina/caixa') && v.cashClosed) {
      items.push({
        key: 'cash', sev: 'important', icon: 'lock', title: 'Caixa de hoje ainda fechado',
        actions: [{ label: 'Abrir caixa', to: '/oficina/caixa', primary: true }],
      });
    }

    if (v.att.unconfirmed.length > 0) {
      items.push({
        key: 'unconfirmed', sev: 'info', icon: 'calendar',
        title: `${plural(v.att.unconfirmed.length, 'agendamento', 'agendamentos')} sem confirmação`,
        meta: 'Hoje e amanhã',
        actions: [{ label: 'Confirmar na agenda', to: '/oficina/agenda', primary: true }],
        details: v.att.unconfirmed.slice(0, 5).map(o => (
          <Row key={o.id} to={`/oficina/os/${o.id}`} label={`${o.customer?.full_name ?? 'Sem cliente'} · ${o.title}`}
            sub={new Date(o.scheduled_at!).toLocaleString('pt-BR', { weekday: 'short', hour: '2-digit', minute: '2-digit' })} />
        )),
      });
    }

    if (can('/oficina/checkup') && data.reminders.length > 0) {
      items.push({
        key: 'reminders', sev: 'info', icon: 'repeat',
        title: `${plural(data.reminders.length, 'cliente pediu', 'clientes pediram')} para ser lembrado`,
        meta: 'Pedido feito no check-up',
        actions: [{ label: 'Ver', onClick: () => toggle('reminders') }],
        details: data.reminders.slice(0, 5).map(r => (
          <Row key={r.id} to={`/oficina/checkup/${r.checkup.id}`} label={`${r.checkup.customer_name ?? r.checkup.plate ?? 'Cliente'} · ${r.label}`}
            sub={`lembrar em ${fmtDay(r.remind_on)}`} />
        )),
      });
    }
  }
  // Urgente primeiro; dentro do mesmo nível, a ordem acima
  const RANK: Record<Sev, number> = { urgent: 0, important: 1, info: 2 };
  const sorted = items.map((it, i) => ({ it, i })).sort((a, b) => RANK[a.it.sev] - RANK[b.it.sev] || a.i - b.i).map(x => x.it);
  const visible = showAll ? sorted : sorted.slice(0, 3);

  const quotesCount = v ? v.att.awaitingCustomer.length + (data && can('/oficina/comercial') ? data.checkups.length : 0) : 0;
  const shortcutList = [
    can('/oficina/os')       && { label: 'Nova OS',      icon: 'plus' as IconName,     onClick: () => setNewOs({}), primary: true },
    can('/oficina/clientes') && { label: 'Novo cliente', icon: 'user' as IconName,     onClick: () => nav('/oficina/clientes?novo=1') },
    can('/oficina/os')       && { label: 'Agendar',      icon: 'calendar' as IconName, onClick: () => setNewOs({ schedule: true }) },
    can('/oficina/caixa')    && { label: 'Receber',      icon: 'wallet' as IconName,   onClick: () => nav('/oficina/caixa') },
  ].filter((x): x is { label: string; icon: IconName; onClick: () => void; primary?: boolean } => !!x);

  const needReinforcement = !!v && can('/oficina/buscar')
    && (v.att.noResponsible.length > 0 || (v.team.away.length > 0 && v.workload.count > 0));

  return (
    <WorkshopLayout>
      <div className="max-w-6xl mx-auto space-y-5">
        {/* ── Cabeçalho executivo ── */}
        <PageHeader eyebrow={dateLabel} title={<>{greeting()}{name ? `, ${name}` : ''}.</>}
          subtitle={!data ? 'Carregando o dia…'
            : sorted.length === 0 ? <span className="inline-flex items-center gap-1.5 text-ofc-success"><Icon name="check" size={16} /> Tudo em dia por aqui.</span>
            : <><strong className="text-ofc-text">{plural(sorted.length, 'item precisa', 'itens precisam')}</strong> da sua atenção hoje.</>}
          actions={shortcutList.length > 0 && shortcutList.map(s => (
            <button key={s.label} onClick={s.onClick} className={s.primary ? 'btn-primary' : 'btn-ghost'}>
              <Icon name={s.icon} size={16} />{s.label}
            </button>
          ))} />

        {/* Banners do admin (novidades, promoções) */}
        <PanelSlot panel="oficina_inicio" at="topo" />

        {!data || !v ? (
          <div role="status" aria-label="Carregando" className="space-y-5">
            <Skeleton className="h-28 rounded-ofc-card" />
            <div className="grid lg:grid-cols-[minmax(0,1fr)_340px] gap-5">
              <Skeleton className="h-64 rounded-ofc-card" />
              <Skeleton className="h-64 rounded-ofc-card" />
            </div>
          </div>
        ) : (
          <>
            {/* ── Situação do dia: uma faixa só, sem cartões repetidos ── */}
            <dl className={`${PANEL} grid grid-cols-2 lg:grid-flow-col lg:auto-cols-fr lg:grid-cols-none gap-px bg-ofc-line overflow-hidden`}>
              <Figure to="/oficina/os" label="Em andamento" value={String(v.inProgress)} note={v.inProgress === 0 ? 'pátio vazio' : 'serviços no pátio'} />
              {(can('/oficina/caixa') || can('/oficina/financeiro')) && (
                <Figure to={can('/oficina/caixa') ? '/oficina/caixa' : '/oficina/financeiro'} label="Recebido hoje"
                  value={fmtBRL(v.receivedToday)} note={v.receivedToday === 0 ? 'nada recebido ainda' : 'pagamentos do dia'} />
              )}
              <Figure to="/oficina/os" label="Orçamentos aguardando" value={String(quotesCount)}
                note={v.awaitingValue > 0 ? fmtBRL(v.awaitingValue) : 'nenhum pendente'} />
              <Figure to="/oficina/os" label="OS sem responsável" value={String(v.att.noResponsible.length)}
                warn={v.att.noResponsible.length > 0} note={v.att.noResponsible.length === 0 ? 'tudo atribuído' : 'definir quem faz'} />
            </dl>

            <div className="grid lg:grid-cols-[minmax(0,1fr)_340px] gap-5 items-start">
              {/* ── Atenção agora ── */}
              <section className={`${PANEL} min-w-0 overflow-hidden`}>
                <header className={PANEL_HEAD}>
                  <h2 className={PANEL_TITLE}>Atenção agora</h2>
                  {sorted.length > 3 && (
                    <button onClick={() => setShowAll(s => !s)} className="text-ofc-caption font-semibold text-ofc-text-2 underline underline-offset-2 hover:text-ofc-text py-2 -my-2">
                      {showAll ? 'Mostrar só as principais' : `Ver todas (${sorted.length})`}
                    </button>
                  )}
                </header>
                {sorted.length === 0 ? (
                  <div className="px-6 py-10 text-center">
                    <span className="inline-grid place-items-center h-11 w-11 rounded-full bg-ofc-success-soft text-ofc-success"><Icon name="check" size={20} /></span>
                    <p className="mt-3 text-ofc-section font-semibold text-ofc-text">Nenhuma pendência agora</p>
                    <p className="mt-1 text-ofc-body text-ofc-text-3">Quando algo precisar de você, aparece aqui.</p>
                  </div>
                ) : (
                  <ul className="divide-y divide-ofc-line">
                    {visible.map((it, i) => (
                      <PendingRow key={it.key} item={it} lead={i === 0} expanded={open.has(it.key)}
                        onToggle={() => setOpen(prev => { const n = new Set(prev); if (n.has(it.key)) n.delete(it.key); else n.add(it.key); return n; })} />
                    ))}
                  </ul>
                )}
              </section>

              {/* ── Coluna lateral: hoje + equipe ── */}
              <aside className="space-y-5 min-w-0">
                <section className={`${PANEL} overflow-hidden`}>
                  <header className={PANEL_HEAD}><h2 className={PANEL_TITLE}>Hoje na oficina</h2></header>
                  <div className="divide-y divide-ofc-line">
                    {can('/oficina/agenda') && (
                      <Line to="/oficina/agenda" label="Agendados hoje"
                        value={String(v.agendaToday.booked)}
                        note={[
                          v.agendaToday.booked > 0 && v.agendaToday.capacity ? `${v.agendaToday.booked} de ${v.agendaToday.capacity} vagas` : null,
                          v.agendaTomorrow.booked > 0 ? `amanhã: ${v.agendaTomorrow.booked}` : null,
                        ].filter(Boolean).join(' · ') || undefined} />
                    )}
                    {can('/oficina/financeiro') && (
                      <Line to="/oficina/financeiro?aba=receber" label="A receber hoje" value={fmtBRL(v.dueToday.total)}
                        note={v.dueToday.count > 0 ? plural(v.dueToday.count, 'OS combinada', 'OS combinadas') : undefined} />
                    )}
                    {can('/oficina/contas-a-pagar') && (
                      <Line to="/oficina/contas-a-pagar" label="Contas de hoje"
                        value={fmtBRL(v.payablesToday.reduce((a, p) => a + Number(p.amount), 0))}
                        note={v.payablesToday.length > 0 ? plural(v.payablesToday.length, 'conta', 'contas') : undefined} />
                    )}
                  </div>
                </section>

                {can('/oficina/equipe') && (
                  <section className={`${PANEL} overflow-hidden`}>
                    <header className={PANEL_HEAD}>
                      <h2 className={PANEL_TITLE}>Equipe</h2>
                      {v.team.total > 0 && <span className="text-ofc-caption text-ofc-text-3 tabular-nums">{v.team.working} de {v.team.total} disponíveis</span>}
                    </header>
                    <div className="p-4">
                      {v.team.total === 0 ? (
                        <p className="text-ofc-body text-ofc-text-2">
                          Cadastre a equipe em <Link to="/oficina/equipe" className="font-semibold underline underline-offset-2">Colaboradores</Link>.
                        </p>
                      ) : (
                        <>
                          <div className="h-1.5 rounded-full bg-ofc-muted overflow-hidden" aria-hidden>
                            <div className="h-full rounded-full bg-ofc-navy" style={{ width: `${Math.round((v.team.working / Math.max(1, v.team.total)) * 100)}%` }} />
                          </div>
                          {(v.team.away.length > 0 || v.att.noResponsible.length > 0) && (
                            <p className="mt-3 text-ofc-body text-ofc-text-2">
                              {[
                                v.team.away.length > 0 && plural(v.team.away.length, 'afastado', 'afastados'),
                                v.att.noResponsible.length > 0 && plural(v.att.noResponsible.length, 'OS sem responsável', 'OS sem responsável'),
                              ].filter(Boolean).join(' · ')}
                            </p>
                          )}

                          <button onClick={() => setShowCap(c => !c)} aria-expanded={showCap}
                            className="mt-3 inline-flex items-center gap-1 text-ofc-caption font-semibold text-ofc-text-2 hover:text-ofc-text py-1">
                            {showCap ? 'Ocultar capacidade' : 'Ver capacidade'}
                            <Icon name="chevron" size={14} className={`transition-transform ${showCap ? 'rotate-180' : ''}`} />
                          </button>
                          {showCap && (
                            <dl className="mt-2 pt-2 border-t border-ofc-line space-y-1.5 text-ofc-body">
                              {v.team.away.length > 0 && (
                                <Fact label="Afastados"
                                  value={v.team.away.map(a => a.name.split(' ')[0] + (a.reason ? ` · ${ABSENCE_REASONS[a.reason].label}` : '')).join(', ')} />
                              )}
                              {v.team.dayOff > 0 && <Fact label="De folga" value={String(v.team.dayOff)} />}
                              <Fact label="Serviço em aberto"
                                value={v.workload.count === 0 ? 'nenhum'
                                  : v.workload.hours === 0 ? `${plural(v.workload.count, 'OS', 'OS')} sem estimativa`
                                  : `~${String(Math.round(v.workload.hours * 10) / 10).replace('.', ',')} h · ${plural(v.workload.count, 'OS', 'OS')}`} />
                              {v.workload.hours > 0 && v.workload.withoutEstimate > 0 && (
                                <Fact label="Sem estimativa" value={plural(v.workload.withoutEstimate, 'OS', 'OS')} />
                              )}
                              {v.agendaToday.booked > 0 && v.agendaToday.pct != null && (
                                <Fact label="Agenda de hoje" value={`${v.agendaToday.pct}% ocupada`} />
                              )}
                              {v.team.withoutSchedule > 0 && (
                                <p className="text-ofc-caption text-ofc-text-3 pt-1">{plural(v.team.withoutSchedule, 'pessoa sem jornada cadastrada', 'pessoas sem jornada cadastrada')}, contadas como disponíveis.</p>
                              )}
                            </dl>
                          )}
                        </>
                      )}

                      {/* Reforço: só com necessidade concreta */}
                      {needReinforcement && (
                        <div className="mt-3 pt-3 border-t border-ofc-line">
                          <p className="text-ofc-caption text-ofc-text-3 mb-2">Precisa de reforço? Um profissional da rede pode ajudar.</p>
                          <button
                            onClick={() => (v.att.noResponsible.length === 1 ? setResp({ os: v.att.noResponsible[0], platform: true }) : nav('/oficina/buscar'))}
                            className={buttonClass('secondary', 'md', 'w-full')}>
                            <Icon name="search" size={16} /> Buscar reforço
                          </button>
                        </div>
                      )}
                    </div>
                  </section>
                )}
              </aside>
            </div>
          </>
        )}
      </div>

      {/* Mesmo fluxo da tela de OS: define o responsável e, se for da plataforma, chama o mecânico */}
      {resp && wid && (
        <ResponsibleModal wid={wid} team={data?.team ?? []} current={resp.platform ? PLATFORM : ''}
          os={{ id: resp.os.id, number: resp.os.number, title: resp.os.title, vehicle: resp.os.vehicle }}
          onClose={() => setResp(null)} onSaved={() => setReload(n => n + 1)} />
      )}

      {/* Mesma abertura de OS da tela de OS */}
      {newOs && wid && (
        <NewOsModal
          workshopId={wid}
          preset={newOs}
          onClose={() => setNewOs(null)}
          onManageTeam={() => { setNewOs(null); nav('/oficina/equipe'); }}
          onCreated={(id, number, isCheckup) => {
            setNewOs(null);
            const n = String(number ?? '').padStart(4, '0');
            if (isCheckup) {
              toast.success(`OS nº ${n} aberta ✓ — faça o check-up`);
              nav(`/oficina/checkup?os=${id}`);
            } else {
              toast.success(`OS nº ${n} aberta ✓ — lance as peças e serviços`);
              nav(`/oficina/os/${id}`);
            }
          }}
        />
      )}
    </WorkshopLayout>
  );
}

/* ── Peças da tela ── */

type Sev = 'urgent' | 'important' | 'info';
type PendingAction = { label: string; to?: string; onClick?: () => void; primary?: boolean };
type Pending = { key: string; sev: Sev; icon: IconName; title: string; meta?: string; actions: PendingAction[]; details?: ReactNode };

/** Vermelho = urgente · âmbar = importante · cinza = informativo. Laranja fica só para a ação. */
const SEV: Record<Sev, { icon: string; word: string }> = {
  urgent:    { icon: 'bg-ofc-danger-soft text-ofc-danger',   word: 'Urgente' },
  important: { icon: 'bg-ofc-warning-soft text-ofc-warning', word: 'Atenção' },
  info:      { icon: 'bg-ofc-muted text-ofc-text-2',         word: 'Aviso' },
};
const PANEL = 'bg-ofc-surface border border-ofc-line rounded-ofc-card shadow-ofc';
const PANEL_HEAD = 'flex items-center justify-between gap-3 px-4 min-h-[48px] border-b border-ofc-line';
const PANEL_TITLE = 'text-ofc-section font-semibold text-ofc-text';

function PendingRow({ item, lead, expanded, onToggle }: { item: Pending; lead: boolean; expanded: boolean; onToggle: () => void }) {
  const s = SEV[item.sev];
  return (
    <li>
      <div className="flex flex-col sm:flex-row sm:items-center gap-3 px-4 py-3.5">
        <div className="flex items-center gap-3 flex-1 min-w-0">
          <span className={`h-9 w-9 rounded-ofc grid place-items-center shrink-0 ${s.icon}`} title={s.word}><Icon name={item.icon} size={17} /></span>
          <div className="min-w-0">
            <div className="text-ofc-body font-semibold text-ofc-text sm:truncate"><span className="sr-only">{s.word}: </span>{item.title}</div>
            {item.meta && <div className="text-ofc-caption text-ofc-text-3 truncate">{item.meta}</div>}
          </div>
        </div>
        <div className="flex items-center gap-2 sm:shrink-0">
          {item.actions.map(a => {
            // Um só botão laranja na lista: o da pendência mais urgente
            const cls = buttonClass(lead && a.primary ? 'primary' : 'secondary', 'sm', `flex-1 sm:flex-none ${a.primary ? 'sm:min-w-[150px]' : ''}`);
            return a.to
              ? <Link key={a.label} to={a.to} className={cls}>{a.label}</Link>
              : <button key={a.label} onClick={a.onClick} className={cls}>{a.label}</button>;
          })}
          {!item.details && <span className="hidden sm:block w-8 shrink-0" aria-hidden />}
          {item.details && (
            <button onClick={onToggle} aria-expanded={expanded} aria-label={expanded ? 'Recolher' : 'Ver detalhes'}
              className="h-11 w-11 sm:h-8 sm:w-8 shrink-0 grid place-items-center rounded-ofc text-ofc-text-3 hover:text-ofc-text hover:bg-ofc-muted transition">
              <Icon name="chevron" size={16} className={`transition-transform ${expanded ? 'rotate-180' : ''}`} />
            </button>
          )}
        </div>
      </div>
      {expanded && item.details && <div className="px-4 pb-3 sm:pl-[64px] divide-y divide-ofc-line">{item.details}</div>}
    </li>
  );
}

function Row({ to, label, sub, right }: { to: string; label: string; sub?: string; right?: string }) {
  return (
    <Link to={to} className="flex items-center justify-between gap-3 py-2.5 hover:bg-ofc-muted -mx-2 px-2 rounded-ofc">
      <div className="min-w-0">
        <div className="text-ofc-body font-medium text-ofc-text truncate">{label}</div>
        {sub && <div className="text-ofc-caption text-ofc-text-3 truncate">{sub}</div>}
      </div>
      {right && <div className="text-ofc-body font-semibold text-ofc-text shrink-0 tabular-nums">{right}</div>}
    </Link>
  );
}

/** Indicador da faixa do dia */
function Figure({ to, label, value, note, warn = false }: { to: string; label: string; value: string; note: string; warn?: boolean }) {
  return (
    <Link to={to} className="block bg-ofc-surface hover:bg-ofc-muted/60 px-4 py-4 min-w-0 transition">
      <dt className="text-ofc-caption font-medium text-ofc-text-2 leading-snug">{label}</dt>
      <dd className={`mt-1.5 text-ofc-number font-bold tabular-nums truncate ${warn ? 'text-ofc-warning' : 'text-ofc-text'}`}>{value}</dd>
      <dd className="text-ofc-caption text-ofc-text-3 truncate">{note}</dd>
    </Link>
  );
}

/** Linha de "Hoje na oficina" */
function Line({ to, label, value, note }: { to: string; label: string; value: string; note?: string }) {
  return (
    <Link to={to} className="flex items-center justify-between gap-3 px-4 min-h-[52px] py-2.5 hover:bg-ofc-muted/60 transition">
      <div className="min-w-0">
        <div className="text-ofc-body text-ofc-text-2 truncate">{label}</div>
        {note && <div className="text-ofc-caption text-ofc-text-3 truncate">{note}</div>}
      </div>
      <div className="text-ofc-body font-bold text-ofc-text tabular-nums shrink-0">{value}</div>
    </Link>
  );
}

function Fact({ label, value, warn = false }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-ofc-text-3">{label}</dt>
      <dd className={`font-medium text-right truncate ${warn ? 'text-ofc-warning' : 'text-ofc-text'}`}>{value}</dd>
    </div>
  );
}
