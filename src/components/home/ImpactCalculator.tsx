import { CSSProperties, useId, useState } from 'react';
import { ButtonLink } from './ui';

const WEEKS_PER_MONTH = 52 / 12;
/** Ticket médio fixo, só para ilustrar. Também usado em /oficina. */
export const EXAMPLE_TICKET = 600;
const MIN = 1;
const MAX = 30;
const num = (n: number) => Math.round(n).toLocaleString('pt-BR');

/**
 * Quantos serviços a oficina deixa de atender. O valor em R$ usa um
 * ticket de exemplo (EXAMPLE_TICKET). Mobile: campo → resultado → CTA → observação. Desktop: campo | resultado.
 */
export function ImpactCalculator({ ctaTo }: { ctaTo: string }) {
  const [perWeek, setPerWeek] = useState(3);
  const weekId = useId();

  const month = Math.round(perWeek * WEEKS_PER_MONTH);
  const year = perWeek * 52;
  const step = (d: number) => setPerWeek(v => Math.min(MAX, Math.max(MIN, v + d)));
  const fill = { '--fill': `${((perWeek - MIN) / (MAX - MIN)) * 100}%` } as CSSProperties;

  return (
    <div className="overflow-hidden rounded-3xl border border-steel-100 bg-white shadow-xl shadow-steel-900/5 lg:grid lg:grid-cols-2">
      <div className="flex flex-col justify-center p-5 sm:p-8">
        <div>
          <label htmlFor={weekId} className="block text-base font-bold text-steel-900">
            Quantos serviços sua oficina adia ou recusa por semana?
          </label>
          <p className="mt-1 text-sm text-steel-500">Conte os que você não conseguiu atender por falta de gente.</p>
          <div className="mt-3 flex items-center gap-3">
            <StepButton label="Diminuir" onClick={() => step(-1)} disabled={perWeek <= MIN}>−</StepButton>
            <output htmlFor={weekId} className="flex-1 text-center font-display text-4xl font-bold text-brand-600">{perWeek}</output>
            <StepButton label="Aumentar" onClick={() => step(1)} disabled={perWeek >= MAX}>+</StepButton>
          </div>
          <input id={weekId} type="range" min={MIN} max={MAX} step={1} value={perWeek}
            onChange={e => setPerWeek(Number(e.target.value))}
            style={fill} className="range-touch mt-2 w-full" />
          <div className="flex justify-between text-xs text-steel-500"><span>{MIN}</span><span>{MAX}</span></div>
        </div>

      </div>

      <div className="flex flex-col bg-steel-900 p-5 text-white sm:p-8">
        <div aria-live="polite">
          <p className="text-xs font-bold uppercase tracking-[0.16em] text-brand-400">Serviços que você deixa de atender</p>
          <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-1 lg:gap-5">
            <div>
              <p className="text-sm text-steel-300">Por mês</p>
              <p className="font-display text-[2.5rem] font-bold leading-none tracking-tight sm:text-5xl">{num(month)} <span className="text-lg font-semibold text-steel-300">serviços</span></p>
              <p className="mt-1.5 text-base text-steel-200">cerca de <strong className="text-brand-400">R$ {num(month * EXAMPLE_TICKET)}</strong></p>
            </div>
            <div>
              <p className="text-sm text-steel-300">Por ano</p>
              <p className="font-display text-2xl font-bold leading-tight sm:text-4xl">{num(year)} <span className="text-base font-semibold text-steel-300">serviços</span></p>
              <p className="mt-1 text-base text-steel-200">cerca de <strong className="text-brand-400">R$ {num(year * EXAMPLE_TICKET)}</strong></p>
            </div>
          </div>
        </div>
        <ButtonLink to={ctaTo} arrow className="mt-7 w-full">Cadastrar minha oficina</ButtonLink>
        <p className="mt-5 text-xs leading-relaxed text-steel-300">
          Valores ilustrativos, com ticket médio de R$ {num(EXAMPLE_TICKET)} por serviço. Não é garantia de resultado. Quantos deles dá para
          atender com reforço depende da disponibilidade de profissionais na região.
        </p>
      </div>
    </div>
  );
}

function StepButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled: boolean; children: string }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-label={label}
      className="grid h-12 w-12 shrink-0 place-items-center rounded-xl border border-steel-200 text-2xl font-bold text-steel-700 transition hover:border-brand-300 hover:text-brand-600 active:scale-95 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">
      {children}
    </button>
  );
}
