import { KeyboardEvent, useState } from 'react';

export function LeadTagsInput({
  value,
  onChange,
  suggestions = [],
  placeholder = 'Adicionar tag…',
}: {
  value: string[];
  onChange: (next: string[]) => void;
  suggestions?: string[];
  placeholder?: string;
}) {
  const [draft, setDraft] = useState('');

  function add(tag: string) {
    const t = tag.trim().toLowerCase().replace(/\s+/g, '_');
    if (!t) return;
    if (value.includes(t)) { setDraft(''); return; }
    onChange([...value, t]);
    setDraft('');
  }

  function remove(tag: string) {
    onChange(value.filter(t => t !== tag));
  }

  function onKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      add(draft);
    } else if (e.key === 'Backspace' && !draft && value.length) {
      onChange(value.slice(0, -1));
    }
  }

  const filtered = suggestions
    .filter(s => !value.includes(s) && (!draft || s.includes(draft.toLowerCase())))
    .slice(0, 6);

  return (
    <div>
      <div className="flex flex-wrap gap-1.5 px-2 py-2 border border-ofc-line rounded-lg bg-ofc-surface min-h-[42px] focus-within:border-ofc-primary/40">
        {value.map(t => (
          <span key={t} className="inline-flex items-center gap-1 bg-ofc-primary-soft border border-ofc-primary/40 text-ofc-info text-xs font-semibold px-2 py-0.5 rounded-full">
            {t}
            <button type="button" onClick={() => remove(t)}
              className="text-ofc-info hover:text-ofc-info leading-none text-sm" aria-label={`Remover ${t}`}>×</button>
          </span>
        ))}
        <input
          value={draft}
          onChange={e => setDraft(e.target.value)}
          onKeyDown={onKey}
          onBlur={() => draft && add(draft)}
          placeholder={value.length === 0 ? placeholder : ''}
          className="flex-1 min-w-[120px] bg-transparent text-sm outline-none"
        />
      </div>
      {filtered.length > 0 && draft && (
        <div className="mt-1 flex flex-wrap gap-1">
          {filtered.map(s => (
            <button key={s} type="button" onClick={() => add(s)}
              className="text-xs text-ofc-text-2 bg-ofc-muted hover:bg-ofc-line px-2 py-0.5 rounded-full">
              + {s}
            </button>
          ))}
        </div>
      )}
      <p className="text-[11px] text-ofc-text-3 mt-1">Enter ou vírgula para adicionar</p>
    </div>
  );
}

export function LeadTagsPills({ tags, max = 3 }: { tags: string[]; max?: number }) {
  if (!tags?.length) return null;
  const shown = tags.slice(0, max);
  const rest = tags.length - shown.length;
  return (
    <div className="flex flex-wrap gap-1">
      {shown.map(t => (
        <span key={t} className="text-[10px] font-semibold bg-ofc-muted text-ofc-text-2 border border-ofc-line rounded-full px-1.5 py-0.5">
          {t}
        </span>
      ))}
      {rest > 0 && <span className="text-[10px] font-semibold text-ofc-text-3">+{rest}</span>}
    </div>
  );
}
