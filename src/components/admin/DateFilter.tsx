// Filtro por data do cadastro: atalhos + período escolhido (de/até)
import { ANY_DATE, type DateFilterValue, type DatePreset } from '@/lib/dateRange';

const PRESETS: { key: DatePreset; label: string }[] = [
  { key: 'all',       label: 'Qualquer data' },
  { key: 'today',     label: 'Hoje' },
  { key: 'yesterday', label: 'Ontem' },
  { key: '7d',        label: 'Últimos 7 dias' },
  { key: '30d',       label: 'Últimos 30 dias' },
  { key: 'custom',    label: 'Personalizado' },
];

export function DateFilter({ value, onChange, className = '' }: {
  value: DateFilterValue;
  onChange: (v: DateFilterValue) => void;
  className?: string;
}) {
  return (
    <div className={className} role="group" aria-label="Data do cadastro">
      <div className="flex gap-1 flex-wrap items-center">
        <span className="text-xs font-semibold text-steel-500 mr-1">📅 Cadastrado:</span>
        {PRESETS.map(p => (
          <button key={p.key} type="button" aria-pressed={value.preset === p.key}
            onClick={() => onChange(p.key === 'custom' ? { ...value, preset: 'custom' } : { ...ANY_DATE, preset: p.key })}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition whitespace-nowrap border ${
              value.preset === p.key
                ? 'bg-steel-900 text-white border-steel-900'
                : 'bg-white text-steel-600 border-steel-200 hover:border-steel-400'
            }`}>
            {p.label}
          </button>
        ))}
      </div>
      {value.preset === 'custom' && (
        <div className="grid grid-cols-2 gap-2 mt-2 max-w-sm">
          {(['from', 'to'] as const).map(k => (
            <label key={k} className="min-w-0 text-xs font-semibold text-steel-600">
              {k === 'from' ? 'De' : 'Até'}
              <input type="date" value={value[k]} onChange={e => onChange({ ...value, [k]: e.target.value })}
                className="input text-sm mt-1 w-full min-w-0" />
            </label>
          ))}
        </div>
      )}
    </div>
  );
}
