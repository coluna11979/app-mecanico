import { DragEvent, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { STATUS } from '@/components/oficina-ui/status';
import { cx, FOCUS } from '@/components/oficina-ui/cx';
import Plate from '@/components/os/Plate';
import { toast } from '@/components/ui/Toast';
import { fmtBRL, openPause, osNumber } from '@/components/os/osHelpers';
import type { OsRow } from '@/components/os/OsCard';
import type { OsStatus } from '@/types/database';

/* ── Quadro de OS em colunas (como o Comercial) — arrastar só nos passos que o card já permite ── */

const COLUMNS: { key: 'open' | 'awaiting_approval' | 'approved' | 'in_progress' | 'completed'; title: string; icon: string; empty: string }[] = [
  { key: 'open',              title: 'Abertas',              icon: 'text-ofc-text-3',  empty: 'Nenhuma OS aberta' },
  { key: 'awaiting_approval', title: 'Aguardando aprovação', icon: 'text-ofc-warning', empty: 'Nenhum orçamento aguardando' },
  { key: 'approved',          title: 'Aprovadas',            icon: 'text-ofc-info',    empty: 'Nenhuma aprovada esperando' },
  { key: 'in_progress',       title: 'Em andamento',         icon: 'text-ofc-navy',    empty: 'Nada no elevador agora' },
  { key: 'completed',         title: 'Concluídas',           icon: 'text-ofc-success', empty: 'Nenhuma concluída' },
];

/** Concluídas são muitas: mostra as mais recentes e manda o resto para a lista */
const DONE_SHOWN = 20;

/** Para onde cada situação pode ir arrastando (mesmos botões do card) */
const MOVES: Partial<Record<OsStatus, OsStatus[]>> = {
  awaiting_approval: ['approved'],
  approved: ['in_progress'],
  in_progress: ['completed'],
};

const BLOCKED: Partial<Record<string, string>> = {
  'open>awaiting_approval': 'Envie o orçamento pela OS (botão “Enviar orçamento para aprovação”).',
};

const days = (iso: string | null | undefined) =>
  iso ? Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86400000)) : null;

/** Desde quando está na situação atual */
function sinceOf(o: OsRow) {
  switch (o.status) {
    case 'awaiting_approval': return o.approval_requested_at ?? o.created_at;
    case 'approved': return o.approved_at ?? o.created_at;
    case 'in_progress': return o.started_at ?? o.created_at;
    case 'completed': return o.completed_at ?? o.created_at;
    default: return o.created_at;
  }
}

export default function OsBoard({ list, mechanicView, onOpen, onMove, onShowAllDone }: {
  list: OsRow[]; mechanicView?: boolean;
  onOpen: (os: OsRow) => void;
  onMove: (os: OsRow, to: OsStatus) => void;
  onShowAllDone: () => void;
}) {
  const [dragging, setDragging] = useState<OsRow | null>(null);
  const [over, setOver] = useState<OsStatus | null>(null);

  const canMove = (o: OsRow, to: OsStatus) => {
    if (!(MOVES[o.status] ?? []).includes(to)) return false;
    // Mecânico só inicia e conclui
    return !mechanicView || to === 'in_progress' || to === 'completed';
  };

  function drop(e: DragEvent, to: OsStatus) {
    e.preventDefault();
    setOver(null);
    const o = dragging;
    setDragging(null);
    if (!o || o.status === to) return;
    if (canMove(o, to)) { onMove(o, to); return; }
    toast.info(BLOCKED[`${o.status}>${to}`] ?? 'Esse passo é feito dentro da OS.');
  }

  /* ── indicação de rolagem: setas e esmaecido no lado que ainda tem coluna ── */
  const track = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ left: false, right: false });
  const measure = () => {
    const el = track.current;
    if (!el) return;
    const left = el.scrollLeft > 4, right = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
    setEdge(e => (e.left === left && e.right === right ? e : { left, right }));
  };
  useEffect(() => {
    measure();
    const el = track.current;
    if (!el) return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const scroll = (dir: 1 | -1) => track.current?.scrollBy({ left: dir * 284, behavior: 'smooth' });
  const ARROW = cx('absolute top-1/2 -translate-y-1/2 z-10 grid place-items-center w-10 h-10 rounded-full bg-ofc-surface border border-ofc-line-strong shadow-ofc-pop text-ofc-text hover:bg-ofc-muted', FOCUS);

  return (
    <div className="relative">
      {edge.left && <>
        <div className="pointer-events-none absolute inset-y-0 left-0 w-10 z-[5] bg-gradient-to-r from-ofc-bg to-transparent" />
        <button type="button" onClick={() => scroll(-1)} className={cx(ARROW, 'left-1')} aria-label="Ver colunas anteriores"><ChevronLeft className="w-5 h-5" aria-hidden /></button>
      </>}
      {edge.right && <>
        <div className="pointer-events-none absolute inset-y-0 right-0 w-16 z-[5] bg-gradient-to-l from-ofc-bg to-transparent" />
        <button type="button" onClick={() => scroll(1)} className={cx(ARROW, 'right-1')} aria-label="Ver próximas colunas"><ChevronRight className="w-5 h-5" aria-hidden /></button>
      </>}
      <div ref={track} onScroll={measure} className="flex gap-3 overflow-x-auto pb-3 [scrollbar-width:thin]">
        {COLUMNS.map(c => {
          const all = list.filter(o => o.status === c.key)
            .sort((a, b) => c.key === 'completed'
              ? (sinceOf(b) ?? '').localeCompare(sinceOf(a) ?? '')
              : (sinceOf(a) ?? '').localeCompare(sinceOf(b) ?? ''));
          const shown = c.key === 'completed' ? all.slice(0, DONE_SHOWN) : all;
          const total = all.reduce((s, o) => s + Number(o.price ?? 0), 0);
          const target = dragging && dragging.status !== c.key;
          const allowed = !!dragging && canMove(dragging, c.key);
          const Icon = STATUS[c.key].icon;
          return (
            <section key={c.key}
              onDragOver={e => { if (target) { e.preventDefault(); setOver(c.key); } }}
              onDragLeave={() => setOver(o => (o === c.key ? null : o))}
              onDrop={e => drop(e, c.key)}
              className={cx('flex flex-col w-[272px] shrink-0 rounded-ofc-card border h-[calc(100vh-270px)] min-h-[360px] overflow-hidden transition-colors',
                over === c.key && allowed ? 'bg-ofc-success-soft border-ofc-success'
                  : over === c.key ? 'bg-ofc-danger-soft border-ofc-danger'
                  : allowed ? 'bg-ofc-muted border-ofc-success border-dashed' : 'bg-ofc-muted border-ofc-line')}>
              <header className="flex items-center gap-2 px-3 h-11 shrink-0 border-b border-ofc-line bg-ofc-surface">
                <Icon className={cx('w-4 h-4 shrink-0', c.icon)} aria-hidden />
                <h3 className="text-ofc-body font-semibold text-ofc-text truncate">{c.title}</h3>
                <span className="text-ofc-caption text-ofc-text-3 tabular-nums">{all.length}</span>
                {!mechanicView && <span className="ml-auto text-ofc-caption font-semibold text-ofc-text-2 tabular-nums whitespace-nowrap">{fmtBRL(total)}</span>}
              </header>
              <div className="flex-1 min-h-0 p-2 space-y-2 overflow-y-auto [scrollbar-width:thin]">
                {all.length === 0 ? (
                  <p className="py-6 px-3 text-center text-ofc-caption text-ofc-text-3">{allowed ? 'Solte aqui' : c.empty}</p>
                ) : (
                  <>
                    {shown.map(o => (
                      <Card key={o.id} o={o} mechanicView={mechanicView}
                        draggable={!!(MOVES[o.status]?.length)}
                        onDragStart={() => setDragging(o)} onDragEnd={() => { setDragging(null); setOver(null); }}
                        onOpen={() => onOpen(o)} />
                    ))}
                    {all.length > shown.length && (
                      <button type="button" onClick={onShowAllDone}
                        className={cx('w-full py-2 rounded-ofc text-ofc-caption font-semibold text-ofc-text-2 hover:text-ofc-text', FOCUS)}>
                        + {all.length - shown.length} concluídas — ver na lista
                      </button>
                    )}
                  </>
                )}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

function Card({ o, mechanicView, draggable, onDragStart, onDragEnd, onOpen }: {
  o: OsRow; mechanicView?: boolean; draggable: boolean;
  onDragStart: () => void; onDragEnd: () => void; onOpen: () => void;
}) {
  const d = days(sinceOf(o));
  const late = (o.status === 'awaiting_approval' && (d ?? 0) >= 3) || (o.status === 'open' && (d ?? 0) >= 7);
  const paused = o.status === 'in_progress' && !!openPause(o.pauses);
  const car = [o.vehicle?.make, o.vehicle?.model].filter(Boolean).join(' ');
  const scheduled = o.scheduled_at && ['open', 'awaiting_approval', 'approved'].includes(o.status);
  const age = d == null ? '' : o.status === 'completed'
    ? new Date(sinceOf(o)!).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })
    : d === 0 ? 'hoje' : `${d}d`;
  return (
    <div
      draggable={draggable}
      onDragStart={e => { e.dataTransfer.effectAllowed = 'move'; onDragStart(); }}
      onDragEnd={onDragEnd}
      onClick={onOpen}
      className={cx('rounded-ofc bg-ofc-surface border border-ofc-line shadow-ofc hover:border-ofc-line-strong hover:shadow-ofc-pop transition-shadow p-2.5', draggable ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer')}>
      <div className="flex items-center gap-2">
        <Plate plate={o.vehicle?.plate} />
        <span className="text-[11px] text-ofc-text-3 tabular-nums">OS {osNumber(o)}</span>
        {age && <span className={cx('ml-auto text-[11px] font-semibold tabular-nums', late ? 'text-ofc-danger' : 'text-ofc-text-3')}>{age}</span>}
      </div>
      <p className="mt-1.5 text-ofc-body font-semibold text-ofc-text truncate">{(!mechanicView && o.customer?.full_name) || car || 'Sem cliente'}</p>
      <p className="text-ofc-caption text-ofc-text-3 truncate">{[!mechanicView && o.customer ? car : null, o.title].filter(Boolean).join(' · ')}</p>
      <div className="mt-1.5 flex items-center justify-between gap-2">
        <span className="text-ofc-caption text-ofc-text-2 truncate">{o.mechanic?.name?.split(' ')[0] ?? 'Sem responsável'}</span>
        {!mechanicView && <span className="text-ofc-body font-bold text-ofc-text tabular-nums whitespace-nowrap">{fmtBRL(o.price)}</span>}
      </div>
      {(scheduled || paused || (o.status === 'completed' && o.paid_at && !mechanicView)) && (
        <div className="mt-1 flex flex-wrap gap-x-2 text-[11px] font-semibold">
          {scheduled && <span className="text-ofc-info">Agendada {new Date(o.scheduled_at!).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}</span>}
          {paused && <span className="text-ofc-warning">Pausada</span>}
          {o.status === 'completed' && o.paid_at && !mechanicView && <span className="text-ofc-success">Paga</span>}
        </div>
      )}
    </div>
  );
}
