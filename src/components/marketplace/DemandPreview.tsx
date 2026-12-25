import type { ReactNode } from 'react';
import { IconCalendar, IconCar, IconCheck, IconTarget, IconTrendingUp, IconWrench } from '@/components/mecanico/icons';

export type DemandPreviewData = {
  service: string; vehicle: string; price: string; when: string; who: string;
  /** Mecânicos disponíveis agora */
  available: number;
  step: 1 | 2 | 3;
};

/** Coluna ao lado da Nova demanda (computador): a demanda se montando enquanto a oficina preenche */
export function DemandPreview({ d }: { d: DemandPreviewData }) {
  const rows: { icon: (p: { className?: string }) => JSX.Element; label: string; value: string; empty: string }[] = [
    { icon: IconWrench,     label: 'Serviço',   value: d.service, empty: 'Escolha o serviço' },
    { icon: IconCar,        label: 'Veículo',   value: d.vehicle, empty: 'Informe o carro' },
    { icon: IconTrendingUp, label: 'Valor',     value: d.price,   empty: 'Você define no próximo passo' },
    { icon: IconCalendar,   label: 'Quando',    value: d.step === 3 ? d.when : '', empty: 'No último passo' },
    { icon: IconTarget,     label: 'Para quem', value: d.step === 3 ? d.who : '',  empty: 'No último passo' },
  ];
  return (
    <aside aria-label="Resumo da demanda" className="hidden md:flex w-[300px] shrink-0 flex-col bg-[#0B1117] text-white p-6">
      <div className="text-sm font-semibold text-[#C6CDD6]">Sua demanda</div>
      <ol className="mt-5 space-y-5">
        {rows.map(r => (
          <li key={r.label} className="flex gap-3">
            <span className={`h-9 w-9 shrink-0 rounded-lg grid place-items-center transition-colors duration-300 ${r.value ? 'bg-ofc-primary text-ofc-on-primary' : 'bg-[#1A222C] text-[#8A94A1]'}`}>
              {r.value ? <IconCheck className="w-4 h-4" /> : <r.icon className="w-4 h-4" />}
            </span>
            <div className="min-w-0">
              <div className="text-xs text-[#9AA4B0]">{r.label}</div>
              <div key={r.value} className={`text-sm leading-snug break-words line-clamp-3 ${r.value ? 'font-semibold text-white animate-rise' : 'text-[#9AA4B0]'}`}>{r.value || r.empty}</div>
            </div>
          </li>
        ))}
      </ol>
      <Reach className="mt-auto pt-6 border-t border-[#1F2833]">
        {d.available > 0
          ? `${d.available} ${d.available === 1 ? 'mecânico disponível' : 'mecânicos disponíveis'} agora`
          : 'Publique e avisamos os mecânicos'}
      </Reach>
    </aside>
  );
}

function Reach({ children, className }: { children: ReactNode; className: string }) {
  return <div className={`flex items-center gap-2 text-[13px] font-medium text-[#C6CDD6] ${className}`}><span className="h-2 w-2 rounded-full bg-ofc-success animate-pulse-soft" aria-hidden />{children}</div>;
}

/** Celular: o que já foi escolhido, em uma linha, no passo do valor */
export const DemandStrip = ({ service, vehicle }: { service: string; vehicle: string }) => (
  <div className="md:hidden flex items-center gap-3 rounded-ofc bg-[#0B1117] px-3.5 py-3 text-white">
    <IconWrench className="w-5 h-5 shrink-0 text-ofc-info" />
    <div className="min-w-0">
      <div className="text-sm font-semibold truncate">{service}</div>
      {vehicle && <div className="text-xs text-[#C6CDD6] truncate">{vehicle}</div>}
    </div>
  </div>
);
