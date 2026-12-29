import { VEHICLE_TYPES, type VehicleType } from '@/lib/vehicleTypes';

/** Escolha múltipla do nicho de veículos (cadastro de mecânico e de oficina). Toque ≥ 44px. */
export function VehicleTypePicker({ value, onChange, plain }: {
  value: VehicleType[];
  onChange: (v: VehicleType[]) => void;
  /** Painel admin: sem emoji e com as cores do tema .ofc. O cadastro público não usa. */
  plain?: boolean;
}) {
  function toggle(k: VehicleType) {
    onChange(value.includes(k) ? value.filter(x => x !== k) : [...value, k]);
  }
  return (
    <div className="grid gap-2">
      {VEHICLE_TYPES.map(v => {
        const on = value.includes(v.key);
        return (
          <button
            key={v.key}
            type="button"
            onClick={() => toggle(v.key)}
            aria-pressed={on}
            className={`min-h-[44px] flex items-center gap-3 px-3 py-2 rounded-xl border text-left text-sm font-semibold transition ${
              plain
                ? (on ? 'border-ofc-navy bg-ofc-muted text-ofc-text' : 'border-ofc-line bg-ofc-surface text-ofc-text-2')
                : (on ? 'border-brand-500 bg-brand-50 text-steel-900' : 'border-steel-200 bg-white text-steel-600')
            }`}
          >
            {!plain && <span className="text-lg">{v.emoji}</span>}
            <span className="flex-1">{v.label}</span>
            <span className={`w-5 h-5 rounded-md border flex items-center justify-center text-xs ${
              on ? 'bg-brand-500 border-brand-500 text-white' : 'border-steel-300'
            }`}>{on ? '✓' : ''}</span>
          </button>
        );
      })}
    </div>
  );
}
