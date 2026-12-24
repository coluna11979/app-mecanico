import { Link } from 'react-router-dom';
import { Icon } from '@/components/home/ui';
import { chatTitle, fmtWait, minutesSince, type WaChat } from '@/lib/inbox';
import ChatAvatar from './ChatAvatar';

/** Área da direita sem conversa aberta: quem está esperando, retornos do dia e atalhos */
export default function QueueSummary({ waiting, followUps, resolvedToday, approvals, now, connected, onOpen, onNew, onFollowUps, links }: {
  waiting: WaChat[]; followUps: number; resolvedToday: number;
  /** null = fila não disponível para quem está usando */
  approvals: number | null; now: number; connected: boolean;
  onOpen: (id: string) => void; onNew: () => void; onFollowUps: () => void;
  links: { to: string; label: string; icon: 'calendar' | 'trend' | 'bars' }[];
}) {
  return (
    <div className="hidden lg:block flex-1 min-w-0 overflow-y-auto bg-steel-50 p-6">
      <div className="max-w-2xl mx-auto space-y-5">
        <div>
          <h2 className="text-lg font-bold text-steel-900">
            {waiting.length === 0 ? 'Tudo respondido' : `${waiting.length} cliente${waiting.length === 1 ? '' : 's'} esperando resposta`}
          </h2>
          <p className="text-sm text-steel-500">{waiting.length === 0 ? 'Ninguém está esperando agora. Escolha uma conversa na lista para continuar.' : 'Comece por quem espera há mais tempo.'}</p>
        </div>

        {waiting.length > 0 && (
          <ul className="rounded-xl border border-steel-200 bg-white divide-y divide-steel-100 overflow-hidden">
            {waiting.slice(0, 5).map(c => (
              <li key={c.id}>
                <button type="button" onClick={() => onOpen(c.id)}
                  className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-steel-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500">
                  <ChatAvatar chat={c} size={36} />
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm font-semibold text-steel-900 truncate">{chatTitle(c)}</span>
                    <span className="block text-[13px] text-steel-500 truncate">{c.last_message_preview}</span>
                  </span>
                  <span className="text-xs font-semibold text-steel-700 tabular-nums shrink-0">há {fmtWait(minutesSince(c.awaiting_since, now))}</span>
                  <span className="text-sm font-semibold text-brand-700 shrink-0">Responder</span>
                </button>
              </li>
            ))}
          </ul>
        )}

        <div className="grid grid-cols-3 gap-3">
          {approvals != null && (
            <Link to="/oficina/inbox/aprovacoes" className={TILE}>
              <Num n={approvals} hot={approvals > 0} />Aguardando sua aprovação
            </Link>
          )}
          <button type="button" onClick={onFollowUps} className={TILE}><Num n={followUps} hot={followUps > 0} />Retornos para hoje</button>
          <div className="rounded-xl border border-steel-200 bg-white px-4 py-3 text-[13px] text-steel-600"><Num n={resolvedToday} />Finalizadas hoje</div>
        </div>

        <div className="flex flex-wrap gap-2">
          {connected && <button type="button" onClick={onNew} className={LINK}><Icon name="plus" size={16} />Nova conversa</button>}
          {links.map(l => <Link key={l.to} to={l.to} className={LINK}><Icon name={l.icon} size={16} />{l.label}</Link>)}
        </div>
      </div>
    </div>
  );
}

const RING = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500';
const TILE = `rounded-xl border border-steel-200 bg-white px-4 py-3 text-left text-[13px] text-steel-600 hover:border-steel-300 ${RING}`;
const LINK = `inline-flex items-center gap-1.5 h-10 px-3.5 rounded-lg border border-steel-200 bg-white text-sm font-semibold text-steel-700 hover:border-steel-300 hover:text-steel-900 ${RING}`;
const Num = ({ n, hot }: { n: number; hot?: boolean }) => (
  <span className={`block text-2xl font-bold tabular-nums ${hot ? 'text-brand-600' : 'text-steel-900'}`}>{n}</span>
);
