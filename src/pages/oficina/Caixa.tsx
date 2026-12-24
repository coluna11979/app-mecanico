import { CirclePlus, Coins, Landmark, Receipt, UserRound, type LucideIcon } from 'lucide-react';
import { PageHeader } from '@/components/oficina-ui/PageHeader';
import { CircleCheck as CircleCheckIcon } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import WorkshopLayout from '@/components/layout/WorkshopLayout';
import NewOsModal from '@/components/os/NewOsModal';
import PaymentsList, { paidResponsibles, type PaidOs } from '@/components/cash/PaymentsList';
import CallMechanicModal, { type CallMechanicOs } from '@/components/cash/CallMechanicModal';
import CounterSaleModal from '@/components/cash/CounterSaleModal';
import ReceiveOsModal from '@/components/cash/ReceiveOsModal';
import { OsCommission, useOsCommission } from '@/components/cash/OsCommission';
import { AssignmentsModal, ReceiveAssignments, useReceiveAssignments } from '@/components/cash/ReceiveAssignments';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { toast } from '@/components/ui/Toast';
import { canDo, sessionAllows, useOperator, type WorkshopOperator } from '@/lib/operators';
import { useFeature, useModuleAllows } from '@/lib/modules';
import {
  EXPENSE_CATEGORIES, KINDS, METHODS, RECEIVE_METHODS, brl, hhmm, moneyStr, parseMoney,
  type CashEntry, type CashRegister, type CashSummary, type EntryKind, type PayMethod,
} from '@/lib/cash';
import type { WorkshopMechanic } from '@/types/database';

type OpenOs = {
  id: string; number: number | null; title: string; price: number; paid_amount: number; counter_discount: number;
  status: string; completed_at: string | null; created_at: string;
  executor: 'workshop' | 'platform' | null; workshop_mechanic_id: string | null;
  customer: { full_name: string } | null; vehicle: { plate: string | null; make: string | null; model: string | null } | null;
  /** "Pagar depois": até quando o cliente vai pagar (o que falta da OS) */
  pay_later_due?: string | null; pay_later_note?: string | null;
};

/** Dias até o vencimento do "pagar depois" (negativo = vencido) */
const daysToDue = (due: string) => {
  const t = new Date(); t.setHours(0, 0, 0, 0);
  return Math.round((new Date(`${due}T00:00:00`).getTime() - t.getTime()) / 86400000);
};
const dueLabel = (due: string) => {
  const d = daysToDue(due);
  const date = new Date(`${due}T12:00:00`).toLocaleDateString('pt-BR');
  return d < 0 ? `vencido há ${-d} dia${d === -1 ? '' : 's'} (${date})` : d === 0 ? 'vence hoje' : `vence ${date}`;
};

type Tab = 'vender' | 'receber' | 'movimentos' | 'cancelamentos' | 'fechar';

const osNum = (o: { id: string; number: number | null }) => (o.number != null ? String(o.number).padStart(4, '0') : o.id.slice(0, 8));
const remainingOf = (o: OpenOs) => Math.round((o.price - o.counter_discount - o.paid_amount) * 100) / 100;
/* Filtro por data: concluída em (ou aberta em, se ainda não concluiu) */
type DatePeriod = 'today' | 'yesterday' | '7d' | '30d' | 'all' | 'custom';
const DATE_PERIODS: [DatePeriod, string][] = [['today', 'Hoje'], ['yesterday', 'Ontem'], ['7d', '7 dias'], ['30d', '30 dias'], ['all', 'Todas'], ['custom', 'Escolher datas']];
const osDate = (o: { completed_at: string | null; created_at: string }) => new Date(o.completed_at ?? o.created_at).getTime();

function periodRange(p: DatePeriod, from: string, to: string): [number | null, number | null] {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const day = 86400000;
  if (p === 'today') return [today.getTime(), null];
  if (p === 'yesterday') return [today.getTime() - day, today.getTime()];
  if (p === '7d') return [today.getTime() - 6 * day, null];
  if (p === '30d') return [today.getTime() - 29 * day, null];
  if (p === 'custom') return [
    from ? new Date(`${from}T00:00:00`).getTime() : null,
    to ? new Date(`${to}T00:00:00`).getTime() + day : null,
  ];
  return [null, null];
}

const STATUS_LABEL: Record<string, string> = { open: 'Aberta', approved: 'Aprovada', in_progress: 'Em execução', completed: 'Concluída' };

export default function Caixa() {
  const { currentWorkshop } = useAuth();
  const wid = currentWorkshop?.id ?? null;
  const { balcao, session } = useOperator();
  const sid = balcao ? session?.session_id ?? null : null;
  const can = (p: Parameters<typeof canDo>[2]) => canDo(session, balcao, p);
  /* Chamar mecânico publica demanda: só quem tem acesso à tela de Demandas */
  const modAllows = useModuleAllows();
  const canCallMechanic = modAllows('/oficina/dashboard') && (!balcao || (!!session && sessionAllows(session, '/oficina/dashboard')));

  const [reg, setReg]         = useState<CashRegister | null | undefined>(undefined);
  const [lastClosed, setLastClosed] = useState<CashRegister | null>(null);
  const [summary, setSummary] = useState<CashSummary | null>(null);
  const [entries, setEntries] = useState<CashEntry[]>([]);
  const [ops, setOps]         = useState<Record<string, string>>({});
  const [team, setTeam]       = useState<WorkshopMechanic[]>([]);
  const [params, setParams]   = useSearchParams();
  const focusOs = params.get('os');
  // Abre direto na venda (PDV); vindo de uma OS ("Receber no caixa"), abre em Receber
  const [tabState, setTab]    = useState<Tab>(focusOs ? 'receber' : 'vender');
  // Abas desligadas no superadmin (ferramentas do módulo) somem; cai na primeira liberada
  const feature = useFeature();
  // Cancelamentos (estornos) ficam numa aba só deles, fora das Movimentações; quem vê Movimentações vê os Cancelamentos
  const okTabs = (['vender', 'receber', 'movimentos', 'cancelamentos', 'fechar'] as Tab[])
    .filter(t => feature(`caixa.${t === 'cancelamentos' ? 'movimentos' : t}`));
  const tab: Tab | undefined = okTabs.includes(tabState) ? tabState : okTabs[0];
  const cancelledCount = entries.filter(e => !!e.cancelled_at).length;
  const [newOsTop, setNewOsTop] = useState(false);
  const navTop = useNavigate();
  useEffect(() => { if (focusOs) setTab('receber'); }, [focusOs]);

  const load = useCallback(async () => {
    if (!wid) return;
    const [r, o, m] = await Promise.all([
      supabase.from('cash_registers').select('*').eq('workshop_id', wid).order('opened_at', { ascending: false }).limit(2),
      supabase.from('workshop_operators').select('id, name').eq('workshop_id', wid),
      supabase.from('workshop_mechanics').select('*').eq('workshop_id', wid).neq('status', 'terminated').order('name'),
    ]);
    const regs = (r.data as CashRegister[]) ?? [];
    const open = regs.find(x => x.status === 'open') ?? null;
    setReg(open);
    setLastClosed(open ? null : regs.find(x => x.status === 'closed') ?? null);
    setOps(Object.fromEntries(((o.data as Pick<WorkshopOperator, 'id' | 'name'>[]) ?? []).map(x => [x.id, x.name])));
    setTeam((m.data as WorkshopMechanic[]) ?? []);
    if (open) {
      const [e, s] = await Promise.all([
        supabase.from('cash_entries').select('*').eq('register_id', open.id).order('created_at', { ascending: false }),
        supabase.rpc('cash_register_summary', { p_register: open.id }),
      ]);
      setEntries((e.data as CashEntry[]) ?? []);
      setSummary((s.data as CashSummary) ?? null);
    } else {
      setEntries([]); setSummary(null);
    }
  }, [wid]);

  useEffect(() => { load(); }, [load]);

  if (reg === undefined) {
    return <WorkshopLayout><div className="max-w-5xl mx-auto space-y-3">{[1, 2].map(i => <div key={i} className="h-32 bg-white rounded-ofc-card animate-pulse" />)}</div></WorkshopLayout>;
  }

  return (
    <WorkshopLayout>
      <div className="ofc-os max-w-6xl mx-auto">
        <div className="mb-5">
          <PageHeader title="Caixa"
            subtitle={reg
              ? <>Aberto às {hhmm(reg.opened_at)} de {new Date(reg.opened_at).toLocaleDateString('pt-BR')}{reg.opened_by && ops[reg.opened_by] ? ` por ${ops[reg.opened_by]}` : ''}</>
              : 'Caixa fechado'}
            actions={reg && <span className="badge bg-ofc-success-soft text-ofc-success"><CircleCheckIcon className="w-3.5 h-3.5" aria-hidden />Caixa aberto</span>} />
        </div>

        {!reg ? (
          <OpenRegister wid={wid!} sid={sid} lastClosed={lastClosed} ops={ops} canReopen={can('reabrir_caixa')} onDone={load} />
        ) : (
          <>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-5">
              <Kpi label="Dinheiro na gaveta" value={brl(summary?.expected_cash)} strong />
              <Kpi label="Recebido no caixa" value={brl(Object.values(summary?.by_method ?? {}).reduce((a, b) => a + Number(b), 0))} />
              <Kpi label="PIX + cartões" value={brl(Number(summary?.by_method.pix ?? 0) + Number(summary?.by_method.debito ?? 0) + Number(summary?.by_method.credito ?? 0))} />
              <Kpi label="Saídas (vales, despesas, sangrias)" value={brl(Number(summary?.by_kind.vale ?? 0) + Number(summary?.by_kind.despesa ?? 0) + Number(summary?.by_kind.sangria ?? 0))} />
            </div>

            <div className="flex items-center gap-2 mb-4 overflow-x-auto no-scrollbar [&>button]:shrink-0 [&>button]:whitespace-nowrap">
              {([['vender', 'Vender peças'], ['receber', 'Receber OS'], ['movimentos', 'Movimentações'], ['cancelamentos', `Cancelamentos${cancelledCount ? ` (${cancelledCount})` : ''}`], ['fechar', 'Fechar caixa']] as [Tab, string][])
                .filter(([k]) => okTabs.includes(k) && (k !== 'cancelamentos' || cancelledCount > 0 || tab === 'cancelamentos')).map(([k, l]) => (
                <button key={k} onClick={() => setTab(k)}
                  className={`text-sm font-semibold px-4 py-2 rounded-ofc border transition ${
                    tab === k ? 'bg-ofc-navy text-white border-ofc-navy' : 'bg-white text-ofc-text-2 border-ofc-line'}`}>
                  {l}
                </button>
              ))}
              <button onClick={() => setNewOsTop(true)} className="btn-primary text-sm ml-auto">+ Nova OS</button>
            </div>

            {tab === 'vender' && (
              <CounterSaleModal variant="page" wid={wid!} sid={sid} canDiscount={can('dar_desconto')}
                onClose={() => setTab('receber')} onDone={load} />
            )}

            {tab === 'receber' && (
              <ReceiveTab wid={wid!} sid={sid} registerId={reg.id} entriesCount={entries.length} canDiscount={can('dar_desconto')} canFix={can('cancelar_recebimento')} canCallMechanic={canCallMechanic} team={team} onDone={load}
                focusOs={focusOs} onFocusUsed={() => setParams({}, { replace: true })} />
            )}
            {tab === 'movimentos' && (
              <MovementsTab wid={wid!} sid={sid} entries={entries.filter(e => !e.cancelled_at)} ops={ops} team={team}
                canCancel={can('cancelar_recebimento')} onDone={load} />
            )}
            {tab === 'cancelamentos' && <CancelledTab entries={entries.filter(e => !!e.cancelled_at)} ops={ops} />}
            {tab === 'fechar' && summary && <CloseTab wid={wid!} sid={sid} summary={summary} onDone={load} />}
          </>
        )}
        {newOsTop && wid && (
          <NewOsModal workshopId={wid} onClose={() => setNewOsTop(false)}
            onCreated={(id, number) => {
              setNewOsTop(false);
              toast.success(`OS nº ${String(number ?? '').padStart(4, '0')} aberta — lance as peças e serviços e toque em Receber no caixa`);
              navTop(`/oficina/os/${id}`);
            }} />
        )}
      </div>
    </WorkshopLayout>
  );
}

function Kpi({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`rounded-ofc-card px-4 py-3 border ${strong ? 'bg-white border-ofc-navy' : 'bg-white border-ofc-line'}`}>
      <div className={`text-[11px] ${'text-ofc-text-3'}`}>{label}</div>
      <div className="text-xl font-bold mt-0.5 tabular-nums">{value}</div>
    </div>
  );
}

/* ── Abrir caixa ─────────────────────────────────────────────────────────── */

function OpenRegister({ wid, sid, lastClosed, ops, canReopen, onDone }: {
  wid: string; sid: string | null; lastClosed: CashRegister | null; ops: Record<string, string>; canReopen: boolean; onDone: () => void;
}) {
  const [amount, setAmount] = useState(lastClosed?.counted_cash != null ? moneyStr(Number(lastClosed.counted_cash)) : '');
  const [busy, setBusy] = useState(false);

  async function open() {
    setBusy(true);
    const { error } = await supabase.rpc('cash_open', { p_workshop: wid, p_session: sid, p_amount: parseMoney(amount) });
    setBusy(false);
    if (error) return toast.error(error.message);
    toast.success('Caixa aberto');
    onDone();
  }

  async function reopen() {
    if (!lastClosed || !confirm('Reabrir o último caixa fechado?')) return;
    const { error } = await supabase.rpc('cash_reopen', { p_workshop: wid, p_session: sid, p_register: lastClosed.id });
    if (error) return toast.error(error.message);
    toast.success('Caixa reaberto');
    onDone();
  }

  const diff = lastClosed?.counted_cash != null && lastClosed.expected_cash != null
    ? Number(lastClosed.counted_cash) - Number(lastClosed.expected_cash) : null;

  return (
    <div className="grid md:grid-cols-2 gap-4">
      <div className="card">
        <h2 className="text-lg font-bold">Abrir o caixa</h2>
        <p className="text-sm text-ofc-text-3 mt-1">Informe quanto tem de troco na gaveta para começar.</p>
        <div className="label mt-4 mb-1">Troco inicial (R$)</div>
        <input className="input text-lg" inputMode="decimal" placeholder="0,00" value={amount} onChange={e => setAmount(e.target.value)} />
        <button onClick={open} disabled={busy} className="btn-primary w-full mt-4 btn-lg">{busy ? 'Abrindo…' : 'Abrir caixa'}</button>
      </div>

      {lastClosed && (
        <div className="card">
          <div className="text-xs text-ofc-text-3">Último fechamento</div>
          <div className="font-semibold">
            {new Date(lastClosed.closed_at!).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}
            {lastClosed.closed_by && ops[lastClosed.closed_by] ? ` · ${ops[lastClosed.closed_by]}` : ''}
          </div>
          <div className="mt-3 space-y-1 text-sm">
            <Line label="Dinheiro esperado" value={brl(lastClosed.expected_cash)} />
            <Line label="Dinheiro contado" value={brl(lastClosed.counted_cash)} />
            {diff !== null && (
              <Line label="Diferença" value={`${diff > 0 ? '+' : ''}${brl(diff)}`}
                cls={Math.abs(diff) < 0.005 ? 'text-ofc-success' : 'text-ofc-danger'} />
            )}
          </div>
          {lastClosed.close_notes && <div className="text-xs text-ofc-text-3 mt-2">{lastClosed.close_notes}</div>}
          {canReopen && <button onClick={reopen} className="btn-ghost text-sm mt-3">Reabrir este caixa</button>}
        </div>
      )}
    </div>
  );
}

function Line({ label, value, cls = '' }: { label: string; value: string; cls?: string }) {
  return <div className="flex justify-between gap-3"><span className="text-ofc-text-3">{label}</span><span className={`font-semibold ${cls}`}>{value}</span></div>;
}

/* ── Receber OS ──────────────────────────────────────────────────────────── */

function ReceiveTab({ wid, sid, registerId, entriesCount, canDiscount, canFix, canCallMechanic, team, onDone, focusOs, onFocusUsed }: {
  wid: string; sid: string | null; registerId: string; entriesCount: number; canDiscount: boolean; canFix: boolean; canCallMechanic: boolean;
  team: WorkshopMechanic[]; onDone: () => void;
  focusOs: string | null; onFocusUsed: () => void;
}) {
  const [list, setList]   = useState<OpenOs[] | null>(null);
  const [q, setQ]         = useState('');
  const [picked, setPicked] = useState<OpenOs | null>(null);
  /** Lista "Pagar depois" fica fechada até o caixa pedir (abre sozinha numa busca) */
  const [showLater, setShowLater] = useState(false);
  const [calling, setCalling] = useState<CallMechanicOs | null>(null);
  /* OS já recebida: definir/corrigir responsável (e chamar mecânico da plataforma) */
  const [setting, setSetting] = useState<PaidOs | null>(null);
  const [paidKey, setPaidKey] = useState(0);

  const load = useCallback(async () => {
    const { data } = await supabase.from('service_orders')
      .select('id, number, title, price, paid_amount, counter_discount, status, completed_at, created_at, executor, workshop_mechanic_id, pay_later_due, pay_later_note, customer:customers(full_name), vehicle:vehicles(plate, make, model)')
      .eq('workshop_id', wid).in('status', ['open', 'approved', 'in_progress', 'completed'])
      .order('created_at', { ascending: false }).limit(500);
    const rows = ((data as unknown as OpenOs[]) ?? []).filter(o => remainingOf(o) > 0.004);
    rows.sort((a, b) => (a.status === 'completed' ? 0 : 1) - (b.status === 'completed' ? 0 : 1));
    setList(rows);
  }, [wid]);

  useEffect(() => { load(); }, [load]);

  /* Veio da tela da OS ("Receber no caixa"): já abre o recebimento dela */
  useEffect(() => {
    if (!focusOs || !list) return;
    const o = list.find(x => x.id === focusOs);
    if (o) setPicked(o);
    else toast.info('Essa OS não tem valor em aberto para receber.');
    onFocusUsed();
  }, [focusOs, list]); // eslint-disable-line react-hooks/exhaustive-deps

  const [period, setPeriod] = useState<DatePeriod>('all');
  const [from, setFrom] = useState('');
  const [to, setTo]     = useState('');

  // Recebidas: no período escolhido (qualquer caixa); em "Todas", só as deste caixa
  const [pStart, pEnd] = periodRange(period, from, to);
  const periodName = DATE_PERIODS.find(([k]) => k === period)?.[1] ?? '';
  const paidFilter = pStart === null && pEnd === null
    ? { registerId }
    // sem fim = até a meia-noite de amanhã (valor fixo no dia, para a lista não recarregar a cada render)
    : { workshopId: wid, from: new Date(pStart ?? 0).toISOString(), to: new Date(pEnd ?? (() => { const d = new Date(); d.setHours(24, 0, 0, 0); return d.getTime(); })()).toISOString() };
  const paidTitle = 'registerId' in paidFilter
    ? 'Recebidas neste caixa'
    : `Recebidas · ${period === 'custom' ? [from, to].filter(Boolean).map(d => new Date(`${d}T12:00:00`).toLocaleDateString('pt-BR')).join(' até ') : periodName}`;

  const matches = (o: OpenOs, t: string) => !t ||
    osNum(o).includes(t) ||
    (o.customer?.full_name ?? '').toLowerCase().includes(t) ||
    (o.vehicle?.plate ?? '').toLowerCase().replace(/[^a-z0-9]/g, '').includes(t.replace(/ /g, '')) ||
    o.title.toLowerCase().includes(t);

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase().replace(/[^a-z0-9à-ú ]/g, '');
    const [start, end] = periodRange(period, from, to);
    const inDate = (o: OpenOs) => {
      const d = osDate(o);
      return (!start || d >= start) && (!end || d < end);
    };
    if (!list) return [];
    // "Pagar depois" fica numa lista à parte (sai da fila do dia)
    return list.filter(o => !o.pay_later_due && inDate(o) && matches(o, t));
  }, [list, q, period, from, to]);

  /** Combinadas para pagar depois — todas, as que vencem primeiro no topo (só a busca filtra) */
  const later = useMemo(() => {
    const t = q.trim().toLowerCase().replace(/[^a-z0-9à-ú ]/g, '');
    return (list ?? []).filter(o => !!o.pay_later_due && matches(o, t))
      .sort((a, b) => a.pay_later_due!.localeCompare(b.pay_later_due!));
  }, [list, q]);

  const osRow = (o: OpenOs) => {
    const rem = remainingOf(o);
    return (
      <div key={o.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
        <div className="flex-1 min-w-[200px]">
          <div className="font-semibold truncate">
            OS nº {osNum(o)} · {o.customer?.full_name ?? 'Sem cliente'}
          </div>
          <div className="text-xs text-ofc-text-3 truncate">
            {[o.vehicle?.plate, [o.vehicle?.make, o.vehicle?.model].filter(Boolean).join(' '), o.title].filter(Boolean).join(' · ')}
          </div>
          <div className="flex gap-1 mt-1">
            <span className={`badge text-[10px] ${o.status === 'completed' ? 'bg-ofc-success-soft text-ofc-success' : 'bg-ofc-muted text-ofc-text-2'}`}>{STATUS_LABEL[o.status] ?? o.status}</span>
            <span className="text-[10px] text-ofc-text-3 self-center">
              {o.completed_at ? 'concluída' : 'aberta'} em {new Date(osDate(o)).toLocaleDateString('pt-BR')}
            </span>
            {o.paid_amount > 0 && <span className="badge text-[10px] bg-ofc-warning-soft text-ofc-warning">Parcialmente paga</span>}
            {o.pay_later_due && (
              <span className={`badge text-[10px] ${daysToDue(o.pay_later_due) < 0 ? 'bg-ofc-danger-soft text-ofc-danger' : 'bg-ofc-muted text-ofc-text'}`}>
                Pagar depois · {dueLabel(o.pay_later_due)}
              </span>
            )}
          </div>
        </div>
        <div className="text-right shrink-0">
          <div className="font-bold">{brl(rem)}</div>
          {o.paid_amount > 0 && <div className="text-[11px] text-ofc-text-3">de {brl(o.price)}</div>}
          {o.pay_later_note && <div className="text-[11px] text-ofc-text-3 max-w-[160px] truncate" title={o.pay_later_note}>{o.pay_later_note}</div>}
        </div>
        <div className="flex gap-2 w-full sm:w-auto shrink-0 [&>*]:flex-1 [&>*]:whitespace-nowrap">
          <Link to={`/oficina/os/${o.id}`} className="btn-secondary text-sm text-center" title="Serviços, valores, quem fez e agendamento">Editar OS</Link>
          {canCallMechanic && o.status !== 'completed' && (
            <button onClick={() => setCalling(o)} className="btn-secondary text-sm" title="Publicar demanda com os serviços desta OS">Chamar mecânico</button>
          )}
          <button onClick={() => setPicked(o)} className="btn-primary text-sm">Receber</button>
        </div>
      </div>
    );
  };

  return (
    <div>
      <div className="flex flex-wrap gap-2 mb-3">
        <input className="input flex-1 min-w-[200px]" placeholder="Buscar por nº da OS, cliente, placa…" value={q} onChange={e => setQ(e.target.value)} autoFocus />
      </div>
      <div className="flex items-center gap-2 mb-3 overflow-x-auto no-scrollbar [&>*]:shrink-0 [&>*]:whitespace-nowrap">
        {DATE_PERIODS.map(([k, l]) => (
          <button key={k} onClick={() => setPeriod(k)}
            className={`text-xs font-semibold px-3 py-1.5 rounded-ofc border transition ${
              period === k ? 'bg-ofc-navy text-white border-ofc-navy' : 'bg-white text-ofc-text-2 border-ofc-line'}`}>
            {l}
          </button>
        ))}
        {period === 'custom' && (
          <div className="flex items-center gap-1.5 text-xs text-ofc-text-3">
            <input type="date" className="input !py-1.5 !text-xs w-auto" value={from} onChange={e => setFrom(e.target.value)} />
            até
            <input type="date" className="input !py-1.5 !text-xs w-auto" value={to} onChange={e => setTo(e.target.value)} />
          </div>
        )}
        {list && <span className="text-xs text-ofc-text-3 ml-auto">{shown.length} OS · {brl(shown.reduce((a, o) => a + remainingOf(o), 0))} em aberto</span>}
      </div>
      {list === null ? (
        <div className="space-y-2">{[1, 2, 3].map(i => <div key={i} className="h-16 bg-white rounded-ofc-card animate-pulse" />)}</div>
      ) : shown.length === 0 ? (
        <div className="card text-center py-10 text-sm text-ofc-text-3">
          {list.length === 0 ? 'Nenhuma OS com valor em aberto.' : later.length && !list.some(o => !o.pay_later_due) ? 'Nenhuma OS para receber agora. As combinadas para pagar depois ficam no botão “Pagar depois” abaixo.' : 'Nenhuma OS encontrada.'}
        </div>
      ) : (
        <div className="card p-0 divide-y divide-ofc-line">
          {shown.map(osRow)}
        </div>
      )}

      {later.length > 0 && (() => {
        const open = showLater || !!q.trim();
        const overdue = later.filter(o => daysToDue(o.pay_later_due!) < 0);
        return (
          <div className="mt-6">
            <button type="button" onClick={() => setShowLater(v => !v)}
              className="w-full flex flex-wrap items-center justify-between gap-2 rounded-ofc-card border border-ofc-line bg-white px-4 py-3 hover:border-ofc-line-strong transition text-left">
              <span className="text-sm font-bold text-ofc-text">Pagar depois <span className="font-normal text-ofc-text-3">({later.length} OS)</span></span>
              <span className="text-xs text-ofc-text-3 flex items-center gap-2">
                <strong className="text-ofc-text">{brl(later.reduce((a, o) => a + remainingOf(o), 0))}</strong>
                {overdue.length > 0 && <span className="text-ofc-danger font-semibold">· {brl(overdue.reduce((a, o) => a + remainingOf(o), 0))} vencido</span>}
                <span className="font-semibold text-ofc-text">{open ? 'Fechar' : 'Ver'}</span>
              </span>
            </button>
            {open && (
              <div className="card p-0 divide-y divide-ofc-line mt-2">
                {later.map(osRow)}
              </div>
            )}
          </div>
        );
      })()}

      <div className="mt-6">
        <PaymentsList hideCancelled filter={paidFilter} reloadKey={`${entriesCount}-${paidKey}`} fix={canFix ? { wid, sid } : undefined} title={paidTitle} empty={paidFilter && 'registerId' in paidFilter ? 'Nenhuma OS recebida neste caixa ainda.' : 'Nenhuma OS recebida neste período.'}
          action={os => (
            <div className="flex flex-col sm:flex-row gap-1.5">
              <Link to={`/oficina/os/${os.id}`} className="btn-secondary text-xs !px-3 !py-1.5 whitespace-nowrap text-center">Editar OS</Link>
              {canCallMechanic && os.items?.some(i => i.kind === 'labor' && i.executor === 'platform') && (
                <button onClick={() => setCalling(os)} className="btn-secondary text-xs !px-3 !py-1.5 whitespace-nowrap">Chamar mecânico</button>
              )}
              <button onClick={() => setSetting(os)} className="btn-secondary text-xs !px-3 !py-1.5 whitespace-nowrap">
                {paidResponsibles(os).missing ? 'Definir responsáveis' : 'Responsáveis'}
              </button>
            </div>
          )} />
      </div>

      {calling && <CallMechanicModal wid={wid} os={calling} onClose={() => setCalling(null)} />}

      {setting && (
        <AssignmentsModal os={setting} team={team} title={`OS nº ${osNum(setting)}`} wid={wid} sid={sid}
          onClose={() => setSetting(null)}
          onSaved={callPlatform => {
            const os = setting;
            setSetting(null); setPaidKey(k => k + 1);
            if (callPlatform && canCallMechanic) setCalling(os);
          }} />
      )}

      {picked && (
        <ReceiveOsModal os={picked} wid={wid} sid={sid} canDiscount={canDiscount} team={team}
          onClose={() => setPicked(null)}
          onDone={callPlatform => {
            const os = picked;
            setPicked(null); load(); onDone();
            // Escolheu "mecânico da plataforma" agora: já abre a chamada com os serviços da OS
            if (callPlatform && canCallMechanic) setCalling(os);
          }} />
      )}
    </div>
  );
}

/* ── Cancelamentos ─────────────────────────────────────────────────────────
   Estornos deste caixa (OS cancelada, recebimento corrigido, lançamento errado). Só registro:
   não entram em nenhuma conta do caixa e não aparecem nas Movimentações. */

function CancelledTab({ entries, ops }: { entries: CashEntry[]; ops: Record<string, string> }) {
  const [payOs, setPayOs] = useState<Record<string, { id: string; number: number | null }>>({});
  useEffect(() => {
    const ids = [...new Set(entries.map(e => e.payment_id).filter(Boolean))] as string[];
    if (!ids.length) return;
    supabase.from('os_payments').select('id, service_order:service_orders(id, number)').in('id', ids)
      .then(({ data }) => setPayOs(Object.fromEntries(((data as unknown as { id: string; service_order: { id: string; number: number | null } }[]) ?? [])
        .map(x => [x.id, x.service_order]))));
  }, [entries]);

  if (!entries.length) return <div className="card text-center py-10 text-sm text-ofc-text-3">Nenhum cancelamento neste caixa.</div>;
  return (
    <div>
      <p className="text-xs text-ofc-text-3 mb-2">Registro do que foi estornado neste caixa. Esses valores já estão fora do caixa: não contam em nenhum total.</p>
      <div className="card p-0 divide-y divide-ofc-line">
        {entries.map(e => {
          const k = KINDS[e.kind];
          const os = e.payment_id ? payOs[e.payment_id] : undefined;
          return (
            <div key={e.id} className="flex items-center gap-3 px-4 py-3">
              <div className="text-xs text-ofc-text-3 w-10 shrink-0">{hhmm(e.cancelled_at ?? e.created_at)}</div>
              <div className="flex-1 min-w-0">
                <div className="text-sm font-semibold truncate">
                  {k.label}
                  {e.kind === 'recebimento' && ` · ${METHODS[e.method].label}`}
                  {os && <> · <Link to={`/oficina/os/${os.id}`} className="text-ofc-text hover:underline">OS {String(os.number ?? '').padStart(4, '0')}</Link></>}
                </div>
                <div className="text-xs text-ofc-text-3 truncate">
                  {[e.cancel_reason ? `motivo: ${e.cancel_reason}` : null, e.operator_id && ops[e.operator_id] ? `lançado por ${ops[e.operator_id]}` : null,
                    `lançado às ${hhmm(e.created_at)}`].filter(Boolean).join(' · ')}
                </div>
              </div>
              <div className="font-bold shrink-0 text-ofc-text-3">{brl(e.amount)}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ── Movimentações ───────────────────────────────────────────────────────── */

const KIND_ICON: Partial<Record<EntryKind, LucideIcon>> = { vale: UserRound, despesa: Receipt, sangria: Landmark, suprimento: Coins, entrada: CirclePlus };
function KindIcon({ kind }: { kind: EntryKind }) {
  const Icon = KIND_ICON[kind] ?? Receipt;
  return <Icon className="w-5 h-5 text-ofc-text-2" aria-hidden />;
}

const MOVE_KINDS: EntryKind[] = ['vale', 'despesa', 'sangria', 'suprimento', 'entrada'];

function MovementsTab({ wid, sid, entries, ops, team, canCancel, onDone }: {
  wid: string; sid: string | null; entries: CashEntry[]; ops: Record<string, string>; team: WorkshopMechanic[];
  canCancel: boolean; onDone: () => void;
}) {
  const [kind, setKind] = useState<EntryKind | null>(null);
  const [payOs, setPayOs] = useState<Record<string, string>>({});
  const teamName = (id: string | null) => team.find(t => t.id === id)?.name;

  /* recebimento → OS de origem */
  useEffect(() => {
    const ids = [...new Set(entries.map(e => e.payment_id).filter(Boolean))] as string[];
    if (!ids.length) return;
    supabase.from('os_payments').select('id, service_order_id').in('id', ids)
      .then(({ data }) => setPayOs(Object.fromEntries(((data as { id: string; service_order_id: string }[]) ?? []).map(x => [x.id, x.service_order_id]))));
  }, [entries]);

  async function cancel(e: CashEntry) {
    const what = e.payment_id ? 'o recebimento inteiro desta OS (todas as formas de pagamento)' : 'este lançamento';
    const reason = prompt(`Estornar ${what}?\nInforme o motivo:`);
    if (!reason?.trim()) return;
    const { error } = await supabase.rpc('cash_cancel', {
      p_workshop: wid, p_session: sid, p_reason: reason,
      p_payment: e.payment_id, p_entry: e.payment_id ? null : e.id,
    });
    if (error) return toast.error(error.message);
    toast.success('Estornado');
    onDone();
  }

  return (
    <div>
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 mb-4">
        {MOVE_KINDS.map(k => (
          <button key={k} onClick={() => setKind(k)}
            className="rounded-ofc-card border border-ofc-line bg-white hover:border-ofc-line-strong hover:shadow-sm transition px-3 py-3 text-left">
            <KindIcon kind={k} />
            <div className="text-sm font-semibold mt-1">{KINDS[k].label}</div>
            <div className={`text-[11px] ${KINDS[k].sign > 0 ? 'text-ofc-success' : 'text-ofc-danger'}`}>{KINDS[k].sign > 0 ? 'entra na gaveta' : 'sai da gaveta'}</div>
          </button>
        ))}
      </div>

      {entries.length === 0 ? (
        <div className="card text-center py-10 text-sm text-ofc-text-3">Nenhum lançamento neste caixa ainda.</div>
      ) : (
        <div className="card p-0 divide-y divide-ofc-line">
          {entries.map(e => {
            const k = KINDS[e.kind];
            const cancelled = !!e.cancelled_at;
            return (
              <div key={e.id} className={`flex items-center gap-3 px-4 py-3 ${cancelled ? 'opacity-50' : ''}`}>
                <div className="text-xs text-ofc-text-3 w-10 shrink-0">{hhmm(e.created_at)}</div>
                <div className="flex-1 min-w-0">
                  <div className={`text-sm font-semibold truncate ${cancelled ? 'line-through' : ''}`}>
                    {k.label}
                    {e.kind === 'recebimento' && ` · ${METHODS[e.method].label}${e.installments > 1 ? ` ${e.installments}x` : ''}`}
                    {e.kind === 'vale' && teamName(e.mechanic_id) && ` · ${teamName(e.mechanic_id)}`}
                    {e.category && ` · ${e.category}`}
                  </div>
                  <div className="text-xs text-ofc-text-3 truncate">
                    {e.kind === 'recebimento' && e.payment_id && payOs[e.payment_id] && (
                      <Link to={`/oficina/os/${payOs[e.payment_id]}`} className="text-ofc-text font-semibold hover:underline mr-1">ver OS ›</Link>
                    )}
                    {[e.description, e.operator_id && ops[e.operator_id] ? `por ${ops[e.operator_id]}` : null,
                      cancelled ? `estornado: ${e.cancel_reason}` : null].filter(Boolean).join(' · ')}
                  </div>
                </div>
                <div className={`font-bold shrink-0 ${e.method !== 'dinheiro' ? 'text-ofc-text' : k.sign > 0 ? 'text-ofc-success' : 'text-ofc-danger'}`}>
                  {k.sign > 0 ? '+' : '−'} {brl(e.amount)}
                </div>
                {canCancel && !cancelled && (
                  <button onClick={() => cancel(e)} className="text-[11px] text-ofc-text-3 hover:text-ofc-danger shrink-0">Estornar</button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {kind && (
        <MovementModal kind={kind} wid={wid} sid={sid} team={team}
          onClose={() => setKind(null)} onDone={() => { setKind(null); onDone(); }} />
      )}
    </div>
  );
}

function MovementModal({ kind, wid, sid, team, onClose, onDone }: {
  kind: EntryKind; wid: string; sid: string | null; team: WorkshopMechanic[]; onClose: () => void; onDone: () => void;
}) {
  const k = KINDS[kind];
  const [amount, setAmount]     = useState('');
  const [category, setCategory] = useState(kind === 'despesa' ? EXPENSE_CATEGORIES[0] : '');
  const [mechanic, setMechanic] = useState('');
  const [desc, setDesc]         = useState('');
  const [busy, setBusy]         = useState(false);

  async function save() {
    if (parseMoney(amount) <= 0) return toast.error('Informe o valor');
    if (kind === 'vale' && !mechanic) return toast.error('Escolha o colaborador');
    setBusy(true);
    const { error } = await supabase.rpc('cash_movement', {
      p_workshop: wid, p_session: sid, p_kind: kind, p_amount: parseMoney(amount),
      p_category: kind === 'despesa' ? category : null, p_description: desc || null, p_mechanic: kind === 'vale' ? mechanic : null,
    });
    setBusy(false);
    if (error) return toast.error(error.message);
    toast.success(`${k.label} lançado`);
    onDone();
  }

  return (
    <div className="ofc-os fixed inset-0 z-50 bg-ofc-navy/60 grid place-items-center p-4" onClick={onClose}>
      <div className="bg-white rounded-ofc-card w-full max-w-md p-6" onClick={e => e.stopPropagation()}>
        <h2 className="text-xl font-bold">{k.label}</h2>
        <p className="text-sm text-ofc-text-3">{k.desc}</p>

        {kind === 'vale' && (
          <>
            <div className="label mt-4 mb-1">Colaborador</div>
            <select className="input" value={mechanic} onChange={e => setMechanic(e.target.value)}>
              <option value="">Escolha…</option>
              {team.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </>
        )}
        {kind === 'despesa' && (
          <>
            <div className="label mt-4 mb-1">Categoria</div>
            <select className="input" value={category} onChange={e => setCategory(e.target.value)}>
              {EXPENSE_CATEGORIES.map(c => <option key={c}>{c}</option>)}
            </select>
          </>
        )}

        <div className="label mt-4 mb-1">Valor (R$)</div>
        <input className="input text-lg" inputMode="decimal" placeholder="0,00" value={amount} onChange={e => setAmount(e.target.value)} autoFocus />

        <div className="label mt-4 mb-1">Observação {kind !== 'entrada' && <span className="text-ofc-text-3 font-normal">(opcional)</span>}</div>
        <input className="input" value={desc} onChange={e => setDesc(e.target.value)}
          placeholder={kind === 'sangria' ? 'Ex.: levado para o cofre' : kind === 'entrada' ? 'Ex.: venda de óleo no balcão' : ''} />

        <div className="flex gap-2 mt-6">
          <button onClick={onClose} className="btn-ghost flex-1">Cancelar</button>
          <button onClick={save} disabled={busy} className="btn-primary flex-[2]">{busy ? 'Salvando…' : 'Lançar'}</button>
        </div>
      </div>
    </div>
  );
}

/* ── Fechamento ──────────────────────────────────────────────────────────── */

function CloseTab({ wid, sid, summary, onDone }: { wid: string; sid: string | null; summary: CashSummary; onDone: () => void }) {
  const [counted, setCounted] = useState('');
  const [notes, setNotes]     = useState('');
  const [busy, setBusy]       = useState(false);
  const expected = Number(summary.expected_cash);
  const diff = counted ? Math.round((parseMoney(counted) - expected) * 100) / 100 : null;

  async function close() {
    if (!counted) return toast.error('Conte o dinheiro da gaveta e informe o valor');
    if (diff !== null && Math.abs(diff) > 0.004 && !notes.trim()
        && !confirm(`Há uma diferença de ${brl(diff)}. Fechar mesmo assim, sem observação?`)) return;
    setBusy(true);
    const { error } = await supabase.rpc('cash_close', { p_workshop: wid, p_session: sid, p_counted: parseMoney(counted), p_notes: notes || null });
    setBusy(false);
    if (error) return toast.error(error.message);
    toast.success('Caixa fechado');
    onDone();
  }

  const methods = (Object.keys(METHODS) as PayMethod[]).filter(m => Number(summary.by_method[m] ?? 0) > 0);

  return (
    <div className="grid md:grid-cols-2 gap-4">
      <div className="card">
        <h2 className="font-bold">Resumo do caixa</h2>
        <div className="mt-3 space-y-1 text-sm">
          <Line label="Troco inicial" value={brl(summary.opening)} />
          {methods.length === 0 && <Line label="Recebimentos" value={brl(0)} />}
          {methods.map(m => <Line key={m} label={`$Recebido em ${METHODS[m].label}`} value={brl(summary.by_method[m])} />)}
          {(['entrada', 'suprimento', 'vale', 'despesa', 'sangria'] as EntryKind[]).filter(k => Number(summary.by_kind[k] ?? 0) > 0).map(k => (
            <Line key={k} label={`$${KINDS[k].label}`} value={`${KINDS[k].sign > 0 ? '+' : '−'} ${brl(summary.by_kind[k])}`} />
          ))}
          <div className="flex justify-between pt-2 mt-2 border-t border-ofc-line text-base">
            <span className="font-semibold">Dinheiro esperado na gaveta</span><span className="font-bold">{brl(expected)}</span>
          </div>
        </div>
        <p className="text-[11px] text-ofc-text-3 mt-3">PIX e cartões não entram na gaveta: confira no extrato do banco e da maquininha.</p>
      </div>

      <div className="card">
        <h2 className="font-bold">Conferência</h2>
        <div className="label mt-3 mb-1">Dinheiro contado na gaveta (R$)</div>
        <input className="input text-lg" inputMode="decimal" placeholder="0,00" value={counted} onChange={e => setCounted(e.target.value)} />
        {diff !== null && (
          <div className={`mt-2 text-sm font-semibold ${Math.abs(diff) < 0.005 ? 'text-ofc-success' : 'text-ofc-danger'}`}>
            {Math.abs(diff) < 0.005 ? 'Bateu certinho' : diff > 0 ? `Sobrando ${brl(diff)}` : `Faltando ${brl(-diff)}`}
          </div>
        )}
        <div className="label mt-4 mb-1">Observação</div>
        <textarea className="input min-h-[70px]" value={notes} onChange={e => setNotes(e.target.value)} placeholder="Explique qualquer diferença" />
        <button onClick={close} disabled={busy} className="btn-primary w-full mt-4 btn-lg">{busy ? 'Fechando…' : 'Fechar caixa'}</button>
      </div>
    </div>
  );
}
