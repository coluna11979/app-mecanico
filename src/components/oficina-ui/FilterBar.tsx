import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Search } from 'lucide-react';
import { cx, FOCUS } from './cx';

export type Filter = { value: string; label: string; count?: number };

const PILL = 'inline-flex items-center gap-2 h-11 sm:h-9 px-3 shrink-0 rounded-ofc border text-ofc-body font-medium whitespace-nowrap transition-colors';
const OFF = 'bg-ofc-surface border-ofc-line-strong text-ofc-text-2 hover:bg-ofc-muted';
const ON = 'bg-ofc-navy border-ofc-navy text-white';

/** Uma fileira só: rola na horizontal e o excedente vai para "Mais filtros" */
export function FilterBar({ filters, value, onChange, more = [], search, onSearch, searchPlaceholder = 'Buscar' }: {
  filters: Filter[]; value: string; onChange: (v: string) => void; more?: Filter[];
  search?: string; onSearch?: (v: string) => void; searchPlaceholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  const picked = more.find(f => f.value === value);

  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !menu.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', close); };
  }, [open]);

  const count = (f: Filter, on: boolean) => f.count !== undefined && (
    <span className={cx('text-ofc-caption tabular-nums', on ? 'text-white/75' : 'text-ofc-text-3')}>{f.count}</span>
  );

  return (
    <div className="flex flex-col lg:flex-row lg:items-center gap-2 min-w-0">
      {onSearch && (
        <label className="relative shrink-0 lg:w-64">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-ofc-text-3" aria-hidden />
          <input type="search" value={search ?? ''} onChange={e => onSearch(e.target.value)} placeholder={searchPlaceholder} aria-label={searchPlaceholder}
            className={cx('w-full h-11 sm:h-9 pl-9 pr-3 rounded-ofc border border-ofc-line-strong bg-ofc-surface text-base sm:text-ofc-body text-ofc-text placeholder:text-ofc-text-3', FOCUS)} />
        </label>
      )}
      <div className="flex items-center gap-2 min-w-0 flex-1">
        <div className="flex gap-2 overflow-x-auto no-scrollbar min-w-0 p-1 -m-1 [mask-image:linear-gradient(to_right,#000_calc(100%-24px),transparent)] pr-6">
          {filters.map(f => (
            <button key={f.value} type="button" aria-pressed={f.value === value} onClick={() => onChange(f.value)}
              className={cx(PILL, FOCUS, f.value === value ? ON : OFF)}>
              {f.label}{count(f, f.value === value)}
            </button>
          ))}
        </div>
        {more.length > 0 && (
          <div ref={menu} className="relative shrink-0">
            <button type="button" aria-expanded={open} onClick={() => setOpen(o => !o)} className={cx(PILL, FOCUS, picked ? ON : OFF)}>
              {picked ? picked.label : 'Mais filtros'}<ChevronDown className="w-4 h-4" aria-hidden />
            </button>
            {open && (
              <div className="absolute right-0 top-full mt-1 z-30 w-60 py-1 bg-ofc-surface border border-ofc-line rounded-ofc-card shadow-ofc-pop">
                {more.map(f => (
                  <button key={f.value} type="button" onClick={() => { onChange(f.value); setOpen(false); }}
                    className="w-full flex items-center gap-2 h-11 sm:h-9 px-3 text-left text-ofc-body text-ofc-text hover:bg-ofc-muted focus-visible:outline-none focus-visible:bg-ofc-muted">
                    <span className="flex-1 truncate">{f.label}</span>
                    {count(f, false)}
                    <Check className={cx('w-4 h-4 text-ofc-primary', f.value !== value && 'invisible')} aria-hidden />
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
