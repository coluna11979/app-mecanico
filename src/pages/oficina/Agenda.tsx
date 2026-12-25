import { PageHeader } from '@/components/oficina-ui/PageHeader';
import { ArrowRight, CalendarClock, Check, ChevronLeft, ChevronRight, Clock as ClockIcon, MessageCircle, Plus as PlusIcon, Stethoscope, UserX, X } from 'lucide-react';
import { Button, buttonClass } from '@/components/oficina-ui/Button';
import { StatusChip } from '@/components/oficina-ui/StatusChip';
import { EmptyState, ListSkeleton } from '@/components/oficina-ui/States';
import { cx, FOCUS } from '@/components/oficina-ui/cx';
import type { StatusKey } from '@/components/oficina-ui/status';
import Plate from '@/components/os/Plate';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import WorkshopLayout from '@/components/layout/WorkshopLayout';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { toast } from '@/components/ui/Toast';
import NewOsModal, { type NewOsPreset } from '@/components/os/NewOsModal';
import { waNumber } from '@/components/os/osHelpers';
import {
  DEFAULT_SCHEDULE, WEEKDAY_SHORT, addDays, dayKey, daySlots, localInput, startOfWeek, type ScheduleConfig,
} from '@/lib/agenda';
import { useCheckupAccess } from '@/lib/checkupAccess';
import WhatsAppButton from '@/components/inbox/WhatsAppButton';

type Appt = {
  id: string; number: number | null; title: string; category: string | null; status: string;
  scheduled_at: string; estimated_hours: number | null; workshop_mechanic_id: string | null;
  schedule_status: 'confirmed' | 'no_show' | null; schedule_reminded_at: string | null;
  customer: { full_name: string; phone: string | null } | null;
  vehicle: { plate: string; make: string; model: string } | null;
  mechanic: { name: string } | null;
};
type Mech = { id: string; name: string };

const CONTROL = cx('shrink-0 h-11 sm:h-9 rounded-ofc border border-ofc-line-strong bg-ofc-surface text-base sm:text-ofc-body font-medium text-ofc-text-2', FOCUS);
/** Situação do horário: confirmado, não veio ou ainda esperando */
const confirmKey = (a: { schedule_status: string | null; schedule_reminded_at: string | null }): StatusKey =>
  a.schedule_status === 'confirmed' ? 'confirmed' : a.schedule_status === 'no_show' ? 'no_show' : a.schedule_reminded_at ? 'awaiting_reply' : 'to_confirm';
const DOT: Record<string, string> = { confirmed: 'bg-ofc-success', no_show: 'bg-ofc-danger', pending: 'bg-ofc-warning' };
const dotOf = (a: { schedule_status: string | null }) => DOT[a.schedule_status ?? 'pending'];

const fmtTime = (d: Date | string) => new Date(d).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const isCheckup = (a: Appt) => a.category === 'Check-up' || /check-?up/i.test(a.title);

export default function Agenda() {
  const { currentWorkshop } = useAuth();
  const wid = currentWorkshop?.id ?? null;

  const [view, setView]       = useState<'day' | 'week'>('day');
  const [anchor, setAnchor]   = useState(() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; });
  const [mechFilter, setMechFilter] = useState('');
  const [cfg, setCfg]         = useState<ScheduleConfig>(DEFAULT_SCHEDULE);
  const [appts, setAppts]     = useState<Appt[] | null>(null);
  const [mechs, setMechs]     = useState<Mech[]>([]);
  const [newOs, setNewOs]     = useState<NewOsPreset | null>(null);
  const [settings, setSettings] = useState(false);
  // Mecânico (PIN): só o que está atribuído a ele; sem agendar, confirmar ou remarcar (isso é do balcão)
  const access = useCheckupAccess();
  const mech = access.isMechanic;

  const range = useMemo(() => view === 'day'
    ? { from: anchor, to: addDays(anchor, 1) }
    : { from: startOfWeek(anchor), to: addDays(startOfWeek(anchor), 7) }, [view, anchor]);

  const load = useCallback(async () => {
    if (!wid) return;
    const [o, m, s] = await Promise.all([
      supabase.from('service_orders')
        .select('id, number, title, category, status, scheduled_at, estimated_hours, workshop_mechanic_id, schedule_status, schedule_reminded_at, customer:customers(full_name, phone), vehicle:vehicles(plate, make, model), mechanic:workshop_mechanics!fk_so_workshop_mechanic(name)')
        .eq('workshop_id', wid).neq('status', 'cancelled')
        .gte('scheduled_at', range.from.toISOString()).lt('scheduled_at', range.to.toISOString())
        .order('scheduled_at'),
      supabase.from('workshop_mechanics').select('id, name').eq('workshop_id', wid).eq('active', true).order('name'),
      supabase.from('workshop_schedule').select('*').eq('workshop_id', wid).maybeSingle(),
    ]);
    setAppts((o.data as unknown as Appt[]) ?? []);
    setMechs((m.data as Mech[]) ?? []);
    if (s.data) setCfg(s.data as ScheduleConfig);
  }, [wid, range]);

  useEffect(() => { setAppts(null); load(); }, [load]);

  const shown = useMemo(() => (appts ?? []).filter(a => mech
    ? !!access.mechanicId && a.workshop_mechanic_id === access.mechanicId
    : !mechFilter || a.workshop_mechanic_id === mechFilter), [appts, mechFilter, mech, access.mechanicId]);
  const stats = useMemo(() => ({
    total: shown.length,
    confirmed: shown.filter(a => a.schedule_status === 'confirmed').length,
    pending: shown.filter(a => !a.schedule_status && a.status !== 'completed').length,
    noShow: shown.filter(a => a.schedule_status === 'no_show').length,
  }), [shown]);

  async function patch(a: Appt, row: Record<string, unknown>, msg?: string) {
    const { error } = await supabase.from('service_orders').update(row).eq('id', a.id);
    if (error) return toast.error('Não foi possível salvar: ' + error.message);
    if (msg) toast.success(msg);
    load();
  }

  function schedule(when?: Date) {
    setNewOs({ schedule: true, when: when ? localInput(when) : undefined, mechanicId: mechFilter || undefined });
  }

  const title = view === 'day'
    ? anchor.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' })
    : `${range.from.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' })} – ${addDays(range.to, -1).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' })}`;
  const isToday = dayKey(anchor) === dayKey(new Date());

  return (
    <WorkshopLayout>
      <div className="ofc-os max-w-6xl mx-auto space-y-4">
        <PageHeader title={mech ? 'Minha agenda' : 'Agenda'}
          subtitle={mech ? 'Serviços e check-ups atribuídos a você.'
            : 'Serviços e check-ups agendados. Confirme com o cliente pelo WhatsApp e marque quem não veio.'}
          actions={!mech && <>
            <button className="btn-ghost" onClick={() => setSettings(true)}><ClockIcon className="w-4 h-4" aria-hidden />Horário de atendimento</button>
            <button className="btn-primary" onClick={() => schedule()}><PlusIcon className="w-4 h-4" aria-hidden />Agendar</button>
          </>} />

        {mech && access.ready && !access.mechanicId && (
          <div className="rounded-ofc-card border border-ofc-line bg-ofc-warning-soft px-4 py-3 text-ofc-body text-ofc-text">
            Seu acesso ainda não está ligado ao seu nome na Equipe. Peça ao gestor para ligar em <strong>Acessos e funções</strong>.
          </div>
        )}

        {/* Navegação: uma fileira só */}
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar p-1 -m-1">
          <div className="flex shrink-0 rounded-ofc border border-ofc-line-strong bg-ofc-surface p-0.5" role="group" aria-label="Visualização">
            {(['day', 'week'] as const).map(v => (
              <button key={v} type="button" onClick={() => setView(v)} aria-pressed={view === v}
                className={cx('h-10 sm:h-8 px-3 rounded-md text-ofc-body font-semibold', FOCUS, view === v ? 'bg-ofc-navy text-white' : 'text-ofc-text-2 hover:bg-ofc-muted')}>
                {v === 'day' ? 'Dia' : 'Semana'}
              </button>
            ))}
          </div>
          <button type="button" aria-label="Anterior" className={cx(CONTROL, 'w-11 sm:w-9 grid place-items-center hover:bg-ofc-muted')} onClick={() => setAnchor(a => addDays(a, view === 'day' ? -1 : -7))}><ChevronLeft className="w-4 h-4" aria-hidden /></button>
          <button type="button" className={cx(CONTROL, 'px-3 hover:bg-ofc-muted')} onClick={() => { const d = new Date(); d.setHours(0, 0, 0, 0); setAnchor(d); }}>Hoje</button>
          <button type="button" aria-label="Próximo" className={cx(CONTROL, 'w-11 sm:w-9 grid place-items-center hover:bg-ofc-muted')} onClick={() => setAnchor(a => addDays(a, view === 'day' ? 1 : 7))}><ChevronRight className="w-4 h-4" aria-hidden /></button>
          <input type="date" aria-label="Ir para a data" className={cx(CONTROL, 'px-2')} value={dayKey(anchor)}
            onChange={e => { if (e.target.value) setAnchor(new Date(`${e.target.value}T00:00:00`)); }} />
          {!mech && <select aria-label="Mecânico" className={cx(CONTROL, 'px-2 sm:ml-auto')} value={mechFilter} onChange={e => setMechFilter(e.target.value)}>
            <option value="">Todos os mecânicos</option>
            {mechs.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>}
        </div>

        {/* Data e números do período */}
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 border-b border-ofc-line pb-2">
          <h2 className="text-ofc-section font-semibold text-ofc-text">
            <span className="inline-block first-letter:uppercase">{title}</span>
            {view === 'day' && isToday && <span className="ml-2 text-ofc-caption font-semibold text-ofc-text-3">hoje</span>}
          </h2>
          <dl className="flex flex-wrap gap-x-5 gap-y-1">
            <Figure label="agendados" value={stats.total} />
            <Figure label="confirmados" value={stats.confirmed} tone={stats.confirmed ? 'text-ofc-success' : undefined} />
            <Figure label="a confirmar" value={stats.pending} tone={stats.pending ? 'text-ofc-warning' : undefined} />
            <Figure label="não vieram" value={stats.noShow} tone={stats.noShow ? 'text-ofc-danger' : undefined} />
          </dl>
        </div>

        {appts === null ? (
          <ListSkeleton rows={5} />
        ) : view === 'day' ? (
          <DayView day={anchor} cfg={cfg} appts={shown} mechs={mechs} workshopName={currentWorkshop?.business_name}
            onNew={schedule} onPatch={patch} mech={mech} />
        ) : (
          <WeekView start={range.from} cfg={cfg} appts={shown}
            onOpenDay={d => { setAnchor(d); setView('day'); }} />
        )}
      </div>

      {newOs && wid && (
        <NewOsModal workshopId={wid} preset={newOs} onClose={() => setNewOs(null)}
          onCreated={(_, number) => {
            setNewOs(null);
            toast.success(`Agendado — OS nº ${String(number ?? '').padStart(4, '0')}`);
            load();
          }} />
      )}
      {settings && wid && (
        <ScheduleSettings wid={wid} cfg={cfg} onClose={() => setSettings(false)} onSaved={c => { setCfg(c); setSettings(false); load(); }} />
      )}
    </WorkshopLayout>
  );
}

function Figure({ label, value, tone }: { label: string; value: number; tone?: string }) {
  return (
    <div className="flex items-baseline gap-1.5">
      <dd className={cx('order-first text-ofc-section font-bold tabular-nums', tone ?? 'text-ofc-text')}>{value}</dd>
      <dt className="text-ofc-caption text-ofc-text-3">{label}</dt>
    </div>
  );
}

/* ─── Dia: horários com vagas ─────────────────────────────────────────── */
function DayView({ day, cfg, appts, mechs, workshopName, onNew, onPatch, mech }: {
  day: Date; cfg: ScheduleConfig; appts: Appt[]; mechs: Mech[]; workshopName?: string;
  onNew: (when: Date) => void; onPatch: (a: Appt, row: Record<string, unknown>, msg?: string) => void;
  /** Mecânico: só vê; sem vagas, sem agendar */
  mech?: boolean;
}) {
  const slots = daySlots(day, cfg);
  const inSlot = (a: Appt, s: Date) => {
    const t = new Date(a.scheduled_at).getTime();
    return t >= s.getTime() && t < s.getTime() + cfg.slot_minutes * 60000;
  };
  const outside = appts.filter(a => !slots.some(s => inSlot(a, s)));
  const past = (s: Date) => s.getTime() + cfg.slot_minutes * 60000 < Date.now();

  const PANEL = 'bg-ofc-surface border border-ofc-line rounded-ofc-card shadow-ofc overflow-hidden divide-y divide-ofc-line';
  const card = (a: Appt) => <ApptCard key={a.id} a={a} mechs={mechs} workshopName={workshopName} onPatch={onPatch} mech={mech} />;

  return (
    <div className="space-y-3">
      {slots.length === 0 && (
        <EmptyState icon={CalendarClock} title="A oficina não atende neste dia" description="Para mudar os dias, ajuste em Horário de atendimento." />
      )}
      {outside.length > 0 && (
        <div className={PANEL}>
          <div className="px-4 py-2 bg-ofc-muted/60 text-ofc-label font-semibold uppercase text-ofc-text-3">Fora do horário de atendimento</div>
          {outside.map(card)}
        </div>
      )}
      {slots.length > 0 && (
        <div className={PANEL}>
          {slots.map(s => {
            const list = appts.filter(a => inSlot(a, s));
            const full = list.filter(a => a.schedule_status !== 'no_show').length >= cfg.cars_per_slot;
            const canAdd = !mech && !full && !past(s);
            return (
              <div key={s.toISOString()} className={cx('flex', past(s) && !list.length && 'bg-ofc-muted/40')}>
                <div className="w-[72px] shrink-0 px-3 py-2 border-r border-ofc-line">
                  <div className={cx('text-ofc-body font-semibold tabular-nums', past(s) ? 'text-ofc-text-3' : 'text-ofc-text')}>{fmtTime(s)}</div>
                  {!mech && list.length > 0 && <div className={cx('text-[11px] tabular-nums', full ? 'font-semibold text-ofc-danger' : 'text-ofc-text-3')}>
                    {list.length}/{cfg.cars_per_slot}{full ? ' lotado' : ''}
                  </div>}
                </div>
                <div className="flex-1 min-w-0 divide-y divide-ofc-line">
                  {list.map(card)}
                  {canAdd && (
                    <button type="button" onClick={() => onNew(s)} aria-label={`Agendar às ${fmtTime(s)}`}
                      className={cx('w-full h-11 flex items-center gap-1.5 px-3 text-ofc-caption font-semibold text-ofc-text-3 hover:text-ofc-text hover:bg-ofc-muted/60', FOCUS, 'focus-visible:ring-inset focus-visible:ring-offset-0')}>
                      <PlusIcon className="w-3.5 h-3.5" aria-hidden />Agendar
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function ApptCard({ a, mechs, workshopName, onPatch, mech }: {
  a: Appt; mechs: Mech[]; workshopName?: string;
  onPatch: (a: Appt, row: Record<string, unknown>, msg?: string) => void;
  mech?: boolean;
}) {
  const [moving, setMoving] = useState(false);
  const [when, setWhen] = useState(localInput(new Date(a.scheduled_at)));
  const car = a.vehicle ? `${a.vehicle.make} ${a.vehicle.model}` : '';
  const phone = waNumber(a.customer?.phone);
  const dayTxt = new Date(a.scheduled_at).toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit' });
  const first = a.customer?.full_name.split(' ')[0];
  const msg = `Olá${first ? ` ${first}` : ''}! Aqui é da ${workshopName ?? 'oficina'}. ` +
    `Confirmando seu horário ${dayTxt} às ${fmtTime(a.scheduled_at)}` +
    `${car ? ` para o ${car}${a.vehicle?.plate ? ` (${a.vehicle.plate})` : ''}` : ''} — ${a.title}. ` +
    `Podemos confirmar? Se precisar mudar, é só responder aqui. 🙂`;
  const done = a.status === 'completed' || !!mech;
  const past = new Date(a.scheduled_at).getTime() < Date.now();
  const ACTION = buttonClass('secondary', 'sm');

  return (
    <div className={cx('px-3 py-2.5 space-y-2', a.schedule_status === 'no_show' && 'bg-ofc-danger-soft/50')}>
      <div className="flex flex-wrap items-start gap-x-3 gap-y-1.5">
        <Plate plate={a.vehicle?.plate} />
        <div className="flex-1 min-w-[160px]">
          <div className="text-ofc-body font-semibold text-ofc-text truncate">{a.customer?.full_name ?? 'Sem cliente'}</div>
          <div className="flex items-center gap-1.5 text-ofc-caption text-ofc-text-3 min-w-0">
            {isCheckup(a) && <Stethoscope className="w-3.5 h-3.5 shrink-0" aria-label="Check-up" />}
            <span className="truncate">{[fmtTime(a.scheduled_at), car, a.title].filter(Boolean).join(' · ')}</span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <StatusChip status={a.status as StatusKey} />
          {(a.schedule_status || !done) && <StatusChip status={confirmKey(a)} />}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {!mech && <select aria-label="Mecânico deste serviço" className={cx(CONTROL, '!h-11 sm:!h-8 px-2 !text-ofc-caption max-w-[180px]')} value={a.workshop_mechanic_id ?? ''}
          onChange={e => onPatch(a, { workshop_mechanic_id: e.target.value || null }, 'Mecânico definido')}>
          <option value="">Sem mecânico</option>
          {mechs.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>}
        {!done && phone && a.schedule_status !== 'confirmed' && (
          <WhatsAppButton phone={phone} text={msg} customerName={a.customer?.full_name} title="Confirmar agendamento"
            onSent={() => onPatch(a, { schedule_reminded_at: new Date().toISOString() })}
            className={ACTION}><MessageCircle className="w-4 h-4 text-ofc-success" aria-hidden />Confirmar pelo WhatsApp</WhatsAppButton>
        )}
        {!done && a.schedule_status !== 'confirmed' && (
          <Button size="sm" icon={Check} onClick={() => onPatch(a, { schedule_status: 'confirmed', schedule_status_at: new Date().toISOString() }, 'Confirmado')}>Confirmou</Button>
        )}
        {!done && a.schedule_status !== 'no_show' && past && (
          <Button size="sm" variant="danger" icon={UserX} onClick={() => onPatch(a, { schedule_status: 'no_show', schedule_status_at: new Date().toISOString() }, 'Marcado: não veio')}>Não veio</Button>
        )}
        {!done && <Button size="sm" variant="ghost" icon={CalendarClock} onClick={() => setMoving(v => !v)}>Remarcar</Button>}
        <Link to={`/oficina/os/${a.id}`} className={cx(buttonClass('ghost', 'sm'), 'ml-auto')}>
          OS nº {String(a.number ?? '').padStart(4, '0')}<ArrowRight className="w-4 h-4" aria-hidden />
        </Link>
      </div>

      {moving && (
        <div className="flex flex-wrap items-center gap-2">
          <input type="datetime-local" className={cx(CONTROL, 'px-2')} value={when} onChange={e => setWhen(e.target.value)} />
          <Button size="sm" variant="primary" onClick={() => {
            if (!when) return;
            setMoving(false);
            onPatch(a, { scheduled_at: new Date(when).toISOString(), schedule_status: null, schedule_reminded_at: null, schedule_status_at: null }, 'Remarcado — confirme o novo horário com o cliente');
          }}>Salvar novo horário</Button>
        </div>
      )}
    </div>
  );
}

/* ─── Semana ─────────────────────────────────────────────────────────── */
function WeekView({ start, cfg, appts, onOpenDay }: {
  start: Date; cfg: ScheduleConfig; appts: Appt[]; onOpenDay: (d: Date) => void;
}) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  return (
    <div className="grid grid-cols-1 md:grid-cols-7 md:gap-0 bg-ofc-surface border border-ofc-line rounded-ofc-card shadow-ofc overflow-hidden divide-y md:divide-y-0 md:divide-x divide-ofc-line">
      {days.map(d => {
        const list = appts.filter(a => dayKey(new Date(a.scheduled_at)) === dayKey(d));
        const capacity = daySlots(d, cfg).length * cfg.cars_per_slot;
        const today = dayKey(d) === dayKey(new Date());
        return (
          <div key={dayKey(d)} className="min-w-0 md:min-h-[240px]">
            <button type="button" onClick={() => onOpenDay(d)}
              className={cx('w-full flex md:block items-baseline justify-between gap-2 text-left px-3 md:px-2 py-2 border-b border-ofc-line hover:bg-ofc-muted', today && 'bg-ofc-muted', FOCUS, 'focus-visible:ring-inset focus-visible:ring-offset-0')}>
              <span className={cx('text-ofc-body font-semibold', today ? 'text-ofc-text' : 'text-ofc-text-2')}>{WEEKDAY_SHORT[d.getDay()]} {d.getDate()}</span>
              <span className="block text-[11px] text-ofc-text-3 tabular-nums">{capacity ? `${list.length}/${capacity}` : 'fechado'}</span>
            </button>
            <div className="p-1.5 space-y-1">
              {list.map(a => (
                <Link key={a.id} to={`/oficina/os/${a.id}`}
                  className={cx('block rounded-md border border-ofc-line px-2 py-1.5 text-[11px] leading-snug hover:border-ofc-line-strong hover:bg-ofc-muted/60', FOCUS)}>
                  <div className="flex items-center gap-1.5 font-semibold text-ofc-text tabular-nums">
                    <span className={cx('w-2 h-2 rounded-full shrink-0', dotOf(a))} aria-hidden />{fmtTime(a.scheduled_at)}
                    {isCheckup(a) && <Stethoscope className="w-3 h-3 text-ofc-text-3" aria-label="Check-up" />}
                  </div>
                  <div className="truncate text-ofc-text-2">{a.vehicle?.plate ?? ''} {a.title}</div>
                  {a.mechanic && <div className="truncate text-ofc-text-3">{a.mechanic.name}</div>}
                </Link>
              ))}
              {!list.length && capacity > 0 && <div className="text-[11px] text-ofc-text-3 px-1 py-1">Livre</div>}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ─── Horário de atendimento ────────────────────────────────────────── */
function ScheduleSettings({ wid, cfg, onClose, onSaved }: {
  wid: string; cfg: ScheduleConfig; onClose: () => void; onSaved: (c: ScheduleConfig) => void;
}) {
  const [days, setDays]   = useState<number[]>(cfg.weekdays);
  const [open, setOpen]   = useState(cfg.open_time.slice(0, 5));
  const [close, setClose] = useState(cfg.close_time.slice(0, 5));
  const [sat, setSat]     = useState(cfg.saturday_close?.slice(0, 5) ?? '');
  const [slot, setSlot]   = useState(cfg.slot_minutes);
  const [cars, setCars]   = useState(cfg.cars_per_slot);
  const [saving, setSaving] = useState(false);

  async function save() {
    if (open >= close) return toast.error('O horário de fechar precisa ser depois do de abrir');
    const row = {
      workshop_id: wid, weekdays: [...days].sort(), open_time: open, close_time: close,
      saturday_close: sat || null, slot_minutes: slot, cars_per_slot: cars,
    };
    setSaving(true);
    const { error } = await supabase.from('workshop_schedule').upsert(row);
    setSaving(false);
    if (error) return toast.error('Não foi possível salvar: ' + error.message);
    toast.success('Horário de atendimento salvo');
    onSaved(row as ScheduleConfig);
  }

  return (
    <div className="fixed inset-0 bg-ofc-navy/60 z-50 flex items-end sm:items-center justify-center sm:p-4" onClick={onClose}>
      <div onClick={e => e.stopPropagation()} className="bg-ofc-surface w-full sm:max-w-md rounded-t-3xl sm:rounded-ofc-card shadow-ofc-pop">
        <div className="px-6 pt-5 pb-3 border-b border-ofc-line flex items-center justify-between">
          <h2 className="text-lg font-bold">Horário de atendimento</h2>
          <button type="button" onClick={onClose} aria-label="Fechar" className="h-11 w-11 sm:h-8 sm:w-8 rounded-ofc grid place-items-center text-ofc-text-3 hover:bg-ofc-muted"><X className="w-4 h-4" aria-hidden /></button>
        </div>
        <div className="px-6 py-4 space-y-4">
          <div>
            <label className="label">Dias que atende</label>
            <div className="flex gap-1.5">
              {WEEKDAY_SHORT.map((l, i) => (
                <button key={i} type="button" onClick={() => setDays(d => d.includes(i) ? d.filter(x => x !== i) : [...d, i])}
                  className={`flex-1 py-2 rounded-lg text-xs font-bold border ${days.includes(i) ? 'bg-ofc-navy text-white border-ofc-navy' : 'bg-ofc-surface text-ofc-text-3 border-ofc-line'}`}>
                  {l}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div><label className="label">Abre</label><input type="time" className="input" value={open} onChange={e => setOpen(e.target.value)} /></div>
            <div><label className="label">Fecha</label><input type="time" className="input" value={close} onChange={e => setClose(e.target.value)} /></div>
            <div><label className="label">Sábado fecha</label><input type="time" className="input" value={sat} onChange={e => setSat(e.target.value)} /></div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">Tamanho do horário</label>
              <select className="input" value={slot} onChange={e => setSlot(Number(e.target.value))}>
                {[30, 45, 60, 90, 120].map(m => <option key={m} value={m}>{m < 60 ? `${m} min` : `${m / 60}h`.replace('.5h', 'h30')}</option>)}
              </select>
            </div>
            <div>
              <label className="label">Carros por horário</label>
              <input type="number" min={1} max={50} className="input" value={cars} onChange={e => setCars(Math.max(1, Number(e.target.value) || 1))} />
            </div>
          </div>
          <p className="text-[11px] text-ofc-text-3">
            Vale para a Agenda e para o link do check-up, onde o cliente escolhe o horário: só aparecem horários com vaga.
          </p>
        </div>
        <div className="px-6 py-4 border-t border-ofc-line flex justify-end gap-2">
          <button className="btn-ghost" onClick={onClose} disabled={saving}>Cancelar</button>
          <button className="btn-primary" onClick={save} disabled={saving}>{saving ? 'Salvando…' : 'Salvar'}</button>
        </div>
      </div>
    </div>
  );
}
