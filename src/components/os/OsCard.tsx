import { MouseEvent } from 'react';
import type { ServiceOrder, Customer, Vehicle, WorkshopMechanic, OsStatus, ServiceOrderPause } from '@/types/database';
import { Link2, MessageCircle, Phone, X } from 'lucide-react';
import { buttonClass } from '@/components/oficina-ui/Button';
import { StatusChip } from '@/components/oficina-ui/StatusChip';
import { cx, FOCUS } from '@/components/oficina-ui/cx';
import Plate from './Plate';
import { osStatusKey } from './osStatus';
import ServiceTimer from './ServiceTimer';
import {
  durationMin, fmtDate, fmtBRL,
  osNumber, waNumber, fmtPhone,
} from './osHelpers';

export type OsRow = ServiceOrder & {
  customer: Customer | null;
  vehicle: Vehicle | null;
  mechanic: WorkshopMechanic | null;
  /** Pausas do serviço (ex.: aguardando peça) */
  pauses?: ServiceOrderPause[];
  /** Quem fez cada item (os responsáveis são todos os que estão nos itens) */
  item_people?: { workshop_mechanic_id?: string | null; mechanic: { name: string } | null }[];
};

/** Responsáveis da OS: o geral + todos os que estão nos itens, sem repetir */
export const osPeople = (os: Pick<OsRow, 'mechanic' | 'item_people'>) =>
  [...new Set([os.mechanic?.name, ...(os.item_people ?? []).map(i => i.mechanic?.name)].filter((n): n is string => !!n))];

interface OsCardProps {
  os: OsRow;
  onClick: () => void;
  onChangeStatus?: (status: OsStatus, opts?: { declined?: boolean }) => void;
  onCopyLink?: () => void;
  /** Mecânico no modo balcão: sem valores, sem contato do cliente e sem ações comerciais */
  mechanicView?: boolean;
  /** Mecânico: comissão dele nesta OS (só serviços finalizados) */
  myCommission?: number;
}

const ICON_BTN = cx('grid place-items-center h-11 w-11 sm:h-8 sm:w-8 rounded-ofc text-ofc-text-3 hover:bg-ofc-muted hover:text-ofc-text transition-colors', FOCUS);
const ACTION = buttonClass('secondary', 'sm');

/** Linha compacta da lista de OS: placa, cliente, responsável, situação e valor */
export default function OsCard({ os, onClick, onChangeStatus, onCopyLink, mechanicView, myCommission }: OsCardProps) {
  const dur = durationMin(os.started_at, os.completed_at);
  const wa = mechanicView ? null : waNumber(os.customer?.phone);
  const tel = mechanicView ? null : os.customer?.phone?.replace(/\D/g, '') ?? null;
  const isScheduledFuture = os.scheduled_at && ['open', 'awaiting_approval', 'approved'].includes(os.status);
  const people = osPeople(os);
  const car = [os.vehicle?.make, os.vehicle?.model, os.vehicle?.year].filter(Boolean).join(' ');
  const paid = Number(os.paid_amount ?? 0) > 0;
  const partial = paid && Number(os.price) - Number(os.counter_discount ?? 0) - Number(os.paid_amount) > 0.009;
  const hasActions = !!(onChangeStatus || onCopyLink) && os.status !== 'cancelled'
    && (!mechanicView || os.status === 'approved' || os.status === 'in_progress');

  // Evita propagar click pro card principal
  const stop = (e: MouseEvent) => e.stopPropagation();

  const handleQuick = (status: OsStatus) => (e: MouseEvent) => {
    e.stopPropagation();
    onChangeStatus?.(status);
  };

  return (
    <div onClick={onClick} className="cursor-pointer px-3 sm:px-4 py-3 hover:bg-ofc-muted/50 transition-colors">
      <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] md:grid-cols-[92px_minmax(0,1fr)_minmax(0,150px)_190px_116px] items-start gap-x-3 gap-y-1.5">
        <div className="flex flex-col items-start gap-1">
          <Plate plate={os.vehicle?.plate} />
          <span className="text-[11px] text-ofc-text-3 tabular-nums">OS {osNumber(os)}</span>
        </div>

        <div className="min-w-0">
          <div className="text-ofc-body font-semibold text-ofc-text truncate">{os.customer?.full_name ?? 'Sem cliente'}</div>
          <div className="text-ofc-caption text-ofc-text-2 truncate">{os.title}</div>
          <div className="text-[11px] text-ofc-text-3 truncate">
            {[car, os.km_reading != null ? `${os.km_reading.toLocaleString('pt-BR')} km` : '', fmtDate(os.created_at), os.category].filter(Boolean).join(' · ')}
          </div>
        </div>

        <div className="hidden md:block min-w-0 text-ofc-caption text-ofc-text-2 truncate" title={people.join(', ')}>
          {people.join(', ') || <span className="text-ofc-text-3">Sem responsável</span>}
        </div>

        <div className="hidden md:flex flex-col items-start gap-1 min-w-0">
          <StatusChip status={osStatusKey(os)} />
          {extras()}
        </div>

        <div className="text-right whitespace-nowrap">
          {!mechanicView && <>
            <div className="text-ofc-section font-bold text-ofc-text tabular-nums">{fmtBRL(os.price)}</div>
            {paid && <div className={cx('text-[11px] font-semibold', partial ? 'text-ofc-warning' : 'text-ofc-success')}>{partial ? 'Pago em parte' : 'Paga'}</div>}
          </>}
        </div>
      </div>

      {/* celular: situação e responsável abaixo */}
      <div className="md:hidden mt-2 flex flex-wrap items-center gap-2">
        <StatusChip status={osStatusKey(os)} />
        {people.length > 0 && <span className="text-ofc-caption text-ofc-text-3 truncate">{people.join(', ')}</span>}
        {extras()}
      </div>

      {(hasActions || tel || wa) && (
        <div className="mt-1.5 flex flex-wrap items-center gap-2 md:pl-[104px]">
          {tel && (
            <a href={`tel:${tel}`} onClick={stop} className={cx(ICON_BTN, 'sm:w-auto sm:flex sm:gap-1.5 sm:px-2 text-ofc-caption')} title="Ligar" aria-label={`Ligar para ${fmtPhone(os.customer?.phone)}`}>
              <Phone className="w-4 h-4" aria-hidden /><span className="hidden sm:inline">{fmtPhone(os.customer?.phone)}</span>
            </a>
          )}
          {wa && (
            <a href={`https://wa.me/${wa}`} target="_blank" rel="noopener noreferrer" onClick={stop} className={ICON_BTN} title="WhatsApp" aria-label="Abrir WhatsApp">
              <MessageCircle className="w-4 h-4" aria-hidden />
            </a>
          )}
          {hasActions && (
            <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
              {os.status === 'open' && !mechanicView && (
                <button onClick={(e) => { e.stopPropagation(); onClick(); }} className={ACTION}>Montar orçamento</button>
              )}
              {os.status === 'awaiting_approval' && onChangeStatus && !mechanicView && (
                <>
                  <button onClick={(e) => { e.stopPropagation(); if (confirm('O cliente não aprovou o orçamento?')) onChangeStatus('cancelled', { declined: true }); }}
                    className={buttonClass('ghost', 'sm')}>Não aprovou</button>
                  <button onClick={handleQuick('approved')} className={ACTION}>Aprovado</button>
                </>
              )}
              {os.status === 'approved' && onChangeStatus && (
                <button onClick={handleQuick('in_progress')} className={ACTION}>Iniciar serviço</button>
              )}
              {os.status === 'in_progress' && onChangeStatus && (
                <button onClick={handleQuick('completed')} className={ACTION}>Concluir</button>
              )}
              {onCopyLink && !mechanicView && (
                <button onClick={(e) => { e.stopPropagation(); onCopyLink(); }} className={ICON_BTN} title="Copiar link" aria-label="Copiar link">
                  <Link2 className="w-4 h-4" aria-hidden />
                </button>
              )}
              {os.status !== 'completed' && onChangeStatus && !mechanicView && (
                <button onClick={handleQuick('cancelled')} className={cx(ICON_BTN, 'hover:!text-ofc-danger hover:!bg-ofc-danger-soft')} title="Cancelar OS" aria-label="Cancelar OS">
                  <X className="w-4 h-4" aria-hidden />
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );

  /** Avisos curtos: agendada, origem, tempo de serviço e comissão do mecânico */
  function extras() {
    return (
      <>
        {isScheduledFuture && <span className="text-[11px] font-semibold text-ofc-info">Agendada {fmtDate(os.scheduled_at!)}</span>}
        {os.source === 'whatsapp_agent' && <span className="text-[11px] font-semibold text-ofc-warning" title="Aberta pela Recepção no WhatsApp: confirme horário e valor">Aberta pela Recepção</span>}
        {os.source === 'agent_orcamento' && <span className="text-[11px] font-semibold text-ofc-warning" title="Aberta pelo Orçamentista (agente de IA)">Aberta pelo Orçamentista</span>}
        {(os.status === 'in_progress' || (os.status === 'completed' && dur !== null)) && (
          <ServiceTimer compact startedAt={os.started_at} pauses={os.pauses} completedAt={os.status === 'completed' ? os.completed_at : null} />
        )}
        {mechanicView && myCommission != null && myCommission > 0 && (
          <span className="text-[11px] font-semibold text-ofc-success">Sua comissão: {fmtBRL(myCommission)}</span>
        )}
      </>
    );
  }
}
