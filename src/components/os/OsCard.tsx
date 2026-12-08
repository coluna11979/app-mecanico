import { MouseEvent } from 'react';
import type { ServiceOrder, Customer, Vehicle, WorkshopMechanic, OsStatus, ServiceOrderPause } from '@/types/database';
import LicensePlate from './LicensePlate';
import ServiceTimer from './ServiceTimer';
import {
  osStatusLabel, osStatusColor, osBorder,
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

export default function OsCard({ os, onClick, onChangeStatus, onCopyLink, mechanicView, myCommission }: OsCardProps) {
  const dur = durationMin(os.started_at, os.completed_at);
  const wa = mechanicView ? null : waNumber(os.customer?.phone);
  const tel = mechanicView ? null : os.customer?.phone?.replace(/\D/g, '') ?? null;
  const isScheduledFuture = os.scheduled_at && ['open', 'awaiting_approval', 'approved'].includes(os.status);

  // Evita propagar click pro card principal
  const stop = (e: MouseEvent) => e.stopPropagation();

  const handleQuick = (status: OsStatus) => (e: MouseEvent) => {
    e.stopPropagation();
    onChangeStatus?.(status);
  };

  return (
    <div
      onClick={onClick}
      className={`card w-full text-left cursor-pointer hover:shadow-md transition hover:-translate-y-0.5 active:scale-[0.99] border-l-4 ${osBorder(os.status)}`}
    >
      <div className="flex items-start gap-3 sm:gap-4">
        {/* Placa */}
        {os.vehicle && <LicensePlate plate={os.vehicle.plate} size="sm" />}

        {/* Conteúdo principal */}
        <div className="flex-1 min-w-0">
          {/* linha 1: número + data + status + categoria */}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
            <span className="font-mono font-bold text-steel-700">OS {osNumber(os)}</span>
            <span className="text-steel-400">·</span>
            <span className="text-steel-500">{fmtDate(os.created_at)}</span>
            <span className={`badge ${osStatusColor(os)}`}>{osStatusLabel(os)}</span>
            {os.category && (
              <span className="badge bg-steel-100 text-steel-600">{os.category}</span>
            )}
            {os.source === 'whatsapp_agent' && (
              <span className="badge bg-amber-100 text-amber-800" title="Aberta pela Recepção no WhatsApp: confirme horário e valor">🤖 Recepção</span>
            )}
            {os.source === 'agent_orcamento' && (
              <span className="badge bg-amber-100 text-amber-800" title="Aberta pelo Orçamentista (agente de IA)">🧾 Orçamentista</span>
            )}
            {isScheduledFuture && (
              <span className="badge bg-brand-50 text-brand-700 border border-brand-200">
                📅 {fmtDate(os.scheduled_at!)}
              </span>
            )}
          </div>

          {/* linha 2: título */}
          <div className="font-bold text-steel-800 mt-1 truncate">{os.title}</div>

          {/* linha 3: cliente + contatos + mecânico */}
          {(os.customer || osPeople(os).length > 0) && (
            <div className="text-xs text-steel-500 mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
              {os.customer && (
                <span className="inline-flex items-center gap-1">
                  <span>👤</span>
                  <span className="font-medium text-steel-700">{os.customer.full_name}</span>
                </span>
              )}
              {tel && (
                <a
                  href={`tel:${tel}`}
                  onClick={stop}
                  className="inline-flex items-center gap-1 text-steel-600 hover:text-brand-600 hover:underline"
                  title="Ligar"
                >
                  📞 {fmtPhone(os.customer?.phone)}
                </a>
              )}
              {wa && (
                <a
                  href={`https://wa.me/${wa}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={stop}
                  className="inline-flex items-center gap-1 text-signal-600 hover:text-signal-700 hover:underline"
                  title="WhatsApp"
                >
                  💬 WhatsApp
                </a>
              )}
              {osPeople(os).length > 0 && (
                <span className="inline-flex items-center gap-1">
                  <span>🔧</span>
                  <span className="font-medium text-steel-700">{osPeople(os).join(', ')}</span>
                </span>
              )}
            </div>
          )}

          {/* linha 4: veículo */}
          {os.vehicle && (
            <div className="text-xs text-steel-500 mt-1 truncate">
              🚗 {os.vehicle.make} {os.vehicle.model}
              {os.vehicle.year ? ` · ${os.vehicle.year}` : ''}
              {os.km_reading != null ? ` · ${os.km_reading.toLocaleString('pt-BR')} km` : ''}
            </div>
          )}

          {/* linha 5: breakdown peças/MO */}
          {mechanicView && myCommission != null && myCommission > 0 && (
            <div className="text-[11px] text-signal-700 font-semibold mt-1">💰 Sua comissão: {fmtBRL(myCommission)}</div>
          )}
          {!mechanicView && (os.parts_cost != null || os.labor_cost != null) && (
            <div className="text-[11px] text-steel-500 mt-1 flex flex-wrap gap-x-3">
              {os.parts_cost != null && <span>Peças <strong className="text-steel-700">{fmtBRL(os.parts_cost)}</strong></span>}
              {os.labor_cost != null && <span>Mão de obra <strong className="text-steel-700">{fmtBRL(os.labor_cost)}</strong></span>}
            </div>
          )}

          {/* Tempo de serviço: ao vivo em andamento, total quando concluída */}
          {(os.status === 'in_progress' || (os.status === 'completed' && dur !== null)) && (
            <div className="mt-1">
              <ServiceTimer compact startedAt={os.started_at} pauses={os.pauses}
                completedAt={os.status === 'completed' ? os.completed_at : null} />
            </div>
          )}
        </div>

        {/* Total à direita */}
        {!mechanicView && <div className="text-right shrink-0">
          <div className="text-[10px] text-steel-400 uppercase tracking-wider">Total</div>
          <div className="text-lg sm:text-xl font-bold font-display text-steel-900">
            {fmtBRL(os.price)}
          </div>
          {Number(os.paid_amount ?? 0) > 0 && (
            Number(os.price) - Number(os.counter_discount ?? 0) - Number(os.paid_amount) > 0.009
              ? <span className="badge bg-pending-100 text-pending-800 text-[10px]">Pago em parte</span>
              : <span className="badge bg-signal-100 text-signal-700 text-[10px]">✓ Paga</span>
          )}
        </div>}
      </div>

      {/* Ações rápidas */}
      {(onChangeStatus || onCopyLink) && os.status !== 'cancelled'
        && (!mechanicView || os.status === 'approved' || os.status === 'in_progress') && (
        <div className="mt-3 pt-3 border-t border-steel-100 flex flex-wrap gap-2">
          {os.status === 'open' && !mechanicView && (
            <button
              onClick={(e) => { e.stopPropagation(); onClick(); }}
              className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-brand-50 text-brand-700 hover:bg-brand-100 border border-brand-200 transition"
            >
              📋 Montar orçamento
            </button>
          )}
          {os.status === 'awaiting_approval' && onChangeStatus && !mechanicView && (
            <>
              <button
                onClick={handleQuick('approved')}
                className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-signal-50 text-signal-700 hover:bg-signal-100 border border-signal-200 transition"
              >
                ✅ Aprovado
              </button>
              <button
                onClick={(e) => { e.stopPropagation(); if (confirm('O cliente não aprovou o orçamento?')) onChangeStatus('cancelled', { declined: true }); }}
                className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-white text-steel-600 hover:bg-steel-50 border border-steel-200 transition"
              >
                ✕ Não aprovou
              </button>
            </>
          )}
          {os.status === 'approved' && onChangeStatus && (
            <button
              onClick={handleQuick('in_progress')}
              className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-brand-50 text-brand-700 hover:bg-brand-100 border border-brand-200 transition"
            >
              ▶ Iniciar serviço
            </button>
          )}
          {os.status === 'in_progress' && onChangeStatus && (
            <button
              onClick={handleQuick('completed')}
              className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-signal-50 text-signal-700 hover:bg-signal-100 border border-signal-200 transition"
            >
              ✓ Concluir
            </button>
          )}
          {onCopyLink && !mechanicView && (
            <button
              onClick={(e) => { e.stopPropagation(); onCopyLink(); }}
              className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-steel-50 text-steel-700 hover:bg-steel-100 border border-steel-200 transition"
            >
              🔗 Copiar link
            </button>
          )}
          {os.status !== 'completed' && onChangeStatus && !mechanicView && (
            <button
              onClick={handleQuick('cancelled')}
              className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-white text-alert-600 hover:bg-alert-50 border border-steel-200 transition ml-auto"
            >
              ✕ Cancelar
            </button>
          )}
        </div>
      )}
    </div>
  );
}
