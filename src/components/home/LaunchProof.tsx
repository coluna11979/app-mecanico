import { Icon } from './ui';

/**
 * Prova real de adesão (sem número exato, data nem promessa de demanda).
 * Conferido no banco em 31/12/2026. Só trocar por número exato com o ok do dono.
 */
export function LaunchProof({ className = '' }: { className?: string }) {
  return (
    <p className={`flex items-start gap-3 text-[15px] leading-snug text-steel-700 ${className}`}>
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-brand-50 text-brand-600"><Icon name="users" size={18} /></span>
      <span>
        <strong className="text-steel-900">Dezenas de mecânicos da Zona Sul de São Paulo</strong> já se cadastraram e aguardam o lançamento.
      </span>
    </p>
  );
}
