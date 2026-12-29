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
  const field = 'h-11 sm:h-9 rounded-ofc border border-ofc-line-strong bg-ofc-surface text-base sm:text-ofc-body text-ofc-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ofc-primary';
  return (
    <div className={`flex items-center gap-2 shrink-0 ${className}`} role="group" aria-label="Data do cadastro">
      <select aria-label="Data do cadastro" value={value.preset}
        onChange={e => { const k = e.target.value as DatePreset; onChange(k === 'custom' ? { ...value, preset: 'custom' } : { ...ANY_DATE, preset: k }); }}
        className={`${field} pl-3 pr-8`}>
        {PRESETS.map(p => <option key={p.key} value={p.key}>{p.label}</option>)}
      </select>
      {value.preset === 'custom' && (['from', 'to'] as const).map(k => (
        <label key={k} className="flex items-center gap-1.5 text-ofc-caption text-ofc-text-3">
          {k === 'from' ? 'De' : 'Até'}
          <input type="date" value={value[k]} onChange={e => onChange({ ...value, [k]: e.target.value })} className={`${field} px-2`} />
        </label>
      ))}
    </div>
  );
}
