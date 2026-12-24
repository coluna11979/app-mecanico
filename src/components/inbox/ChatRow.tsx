import { memo } from 'react';
import { chatTitle, fmtListTime, fmtWait, followUpDue, followUpLabel, isAwaiting, isUrgent, minutesSince, type Sector, type WaChat } from '@/lib/inbox';
import { stageOf, type StageKey } from '@/lib/inboxDeals';
import { Icon } from '@/components/home/ui';
import ChatAvatar from './ChatAvatar';

/** Uma conversa na lista. Destaque de espera discreto: ponto laranja + "há 2h" (sem barra nem tarja vermelha) */
function ChatRow({ c, now, active, sector, stage, onPick }: {
  c: WaChat; now: number; active: boolean; sector?: Sector | null; stage: StageKey | null; onPick: (id: string) => void;
}) {
  const waiting = isAwaiting(c);
  const late = isUrgent(c, now);
  const st = stage ? stageOf(stage) : null;
  const due = followUpDue(c, now);
  return (
    <button type="button" onClick={() => onPick(c.id)} aria-current={active ? 'true' : undefined}
      style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 76px' }}
      className={`relative w-full text-left px-3 py-2.5 flex gap-3 border-b border-steel-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500 ${active ? 'bg-brand-50' : 'hover:bg-steel-50'}`}>
      <ChatAvatar chat={c} size={40} />
      <span className="flex-1 min-w-0 block">
        <span className="flex items-baseline justify-between gap-2">
          <span className={`text-sm truncate ${c.unread_count ? 'font-bold text-steel-900' : 'font-semibold text-steel-800'}`}>{chatTitle(c)}</span>
          {waiting && late ? (
            <span className="shrink-0 inline-flex items-center gap-1 text-[11px] font-semibold text-brand-700" title="Cliente esperando resposta">
              <span className="h-2 w-2 rounded-full bg-brand-500" />há {fmtWait(minutesSince(c.awaiting_since, now))}
            </span>
          ) : <span className="text-[11px] shrink-0 text-steel-500 tabular-nums">{fmtListTime(c.last_message_at)}</span>}
        </span>
        <span className="flex items-center gap-2 mt-0.5">
          <span className={`text-[13px] truncate flex-1 ${c.unread_count ? 'text-steel-800' : 'text-steel-500'}`}>
            {c.last_message_from_me && 'Você: '}{c.last_message_preview ?? ''}
          </span>
          {c.unread_count > 0 && (
            <span className="h-5 min-w-5 px-1.5 rounded-full bg-brand-600 text-white text-[11px] font-bold grid place-items-center shrink-0"
              aria-label={`${c.unread_count} não lida${c.unread_count === 1 ? '' : 's'}`}>{c.unread_count}</span>
          )}
        </span>
        <span className="flex items-center flex-wrap gap-1 mt-1 empty:hidden">
          {st && <Tag cls={st.cls}>{st.label}</Tag>}
          {c.status === 'resolved' && <Tag cls="text-emerald-800 bg-emerald-50"><Icon name="check" size={11} />Finalizada</Tag>}
          {c.follow_up_at && (
            <Tag cls={due ? 'bg-pending-500/15 text-pending-800' : 'bg-steel-100 text-steel-600'} title={c.follow_up_note ?? undefined}>
              <Icon name="bell" size={11} />Retorno {followUpLabel(c.follow_up_at, now)}
            </Tag>
          )}
          {c.transferred_at && <Tag cls="bg-steel-100 text-steel-700" title={c.transfer_note ?? undefined}>↪ Veio do {c.transferred_from ?? 'outro setor'}</Tag>}
          {c.source === 'site' && <Tag cls="bg-steel-100 text-steel-600" title="Começou pelo site da oficina">Site</Tag>}
          {c.source === 'anuncio' && <Tag cls="bg-steel-100 text-steel-600" title={`Veio do anúncio: ${c.source_label ?? ''}`}>Anúncio{c.source_label ? `: ${c.source_label}` : ''}</Tag>}
          {sector && <span className="text-[11px] text-steel-500 truncate">{sector.name}</span>}
        </span>
      </span>
    </button>
  );
}
export default memo(ChatRow);

function Tag({ cls, title, children }: { cls: string; title?: string; children: React.ReactNode }) {
  return <span title={title} className={`inline-flex items-center gap-1 max-w-[170px] truncate text-[11px] font-semibold px-1.5 py-0.5 rounded-md ${cls}`}>{children}</span>;
}
