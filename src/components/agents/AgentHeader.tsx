import type { ReactNode } from 'react';

/**
 * Cabeçalho padrão dos agentes (mobile-first): ícone, nome, para que serve, situação e o liga/desliga num
 * interruptor; as ações (Versões, Configurar…) ficam numa barra de botões largos embaixo, fáceis de tocar.
 */
export type AgentAction = { key: string; icon: string; label: string; onClick: () => void; active?: boolean };

export function AgentSwitch({ on, onToggle, label }: { on: boolean; onToggle: () => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={onToggle}
      className="flex flex-col items-center gap-1 shrink-0 min-w-[56px] min-h-[44px] justify-center">
      <span className={`relative inline-flex h-7 w-12 items-center rounded-full transition-colors ${on ? 'bg-signal-500' : 'bg-steel-300'}`}>
        <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-6' : 'translate-x-1'}`} />
      </span>
      <span className={`text-[11px] font-semibold ${on ? 'text-signal-700' : 'text-steel-500'}`}>{on ? 'Ligado' : 'Desligado'}</span>
    </button>
  );
}

export default function AgentHeader({ icon, name, desc, tag, meta, badge, enabled, onToggle, actions = [] }: {
  icon: string; name: string; desc?: string;
  /** Etiqueta curta do que ele pode fazer (ex.: "Só conversa", "Grava no sistema") */
  tag?: string;
  meta?: ReactNode; badge?: ReactNode;
  enabled?: boolean; onToggle?: () => void;
  actions?: AgentAction[];
}) {
  return (
    <div className="rounded-2xl bg-white ring-1 ring-steel-200 shadow-sm overflow-hidden">
      <div className="flex items-start gap-3 p-4">
        <div className="relative shrink-0">
          <div className="h-12 w-12 rounded-2xl bg-gradient-to-br from-steel-700 to-steel-900 grid place-items-center text-2xl shadow-sm" aria-hidden>{icon}</div>
          {enabled !== undefined && (
            <span className={`absolute -bottom-0.5 -right-0.5 h-3.5 w-3.5 rounded-full ring-2 ring-white ${enabled ? 'bg-signal-500' : 'bg-steel-300'}`} aria-hidden />
          )}
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h3 className="font-semibold text-base leading-tight text-steel-900 break-words">{name}</h3>
            {enabled !== undefined && (
              <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${enabled ? 'bg-signal-50 text-signal-700' : 'bg-steel-100 text-steel-500'}`}>
                <span className={`h-1.5 w-1.5 rounded-full ${enabled ? 'bg-signal-500' : 'bg-steel-400'}`} aria-hidden />
                {enabled ? 'Ativo' : 'Desligado'}
              </span>
            )}
            {badge}
          </div>
          {desc && <p className="text-xs text-steel-500 mt-1 leading-snug">{desc}</p>}
          {(tag || meta) && (
            <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-steel-500">
              {tag && <span className="rounded-md bg-steel-100 px-1.5 py-0.5 font-semibold text-steel-600">{tag}</span>}
              {meta}
            </div>
          )}
        </div>
        {onToggle && enabled !== undefined && <AgentSwitch on={enabled} onToggle={onToggle} label={`Ligar ou desligar ${name}`} />}
      </div>
      {actions.length > 0 && (
        <div className="flex gap-2 border-t border-steel-100 bg-steel-50/60 px-3 py-2">
          {actions.map(a => (
            <button key={a.key} type="button" onClick={a.onClick} aria-pressed={a.active}
              className={`flex-1 sm:flex-none min-h-[44px] px-3 rounded-lg inline-flex items-center justify-center gap-2 text-sm font-medium transition ${
                a.active ? 'bg-white text-brand-700 shadow-sm ring-1 ring-brand-200' : 'text-steel-600 hover:bg-white hover:text-steel-900'}`}>
              <span aria-hidden>{a.icon}</span>{a.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
