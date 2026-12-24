import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '@/lib/supabase';
import { toast } from '@/components/ui/Toast';
import { Icon } from '@/components/home/ui';
import { osNumber, statusChange } from '@/components/os/osHelpers';
import type { WaChat } from '@/lib/inbox';
import { stageOf, type Deal, type DealOs } from '@/lib/inboxDeals';
import type { OsStatus } from '@/types/database';

/**
 * Etapa atual do funil + o que dá para fazer a partir dela. Cada opção muda a OS de verdade
 * (ou abre a tela certa): a etapa não é um rótulo solto que fica diferente da OS.
 */
export default function StageMenu({ chat, deal, hasOs, onLead, onChanged }: {
  chat: WaChat; deal: Deal; hasOs: boolean; onLead: () => void; onChanged: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { setOpen(false); }, [chat.id]);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', down); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', esc); };
  }, [open]);

  async function move(o: DealOs, to: OsStatus, opts: { channel?: string; declined?: boolean } = {}) {
    if (opts.declined && !confirm(`O cliente não aprovou o orçamento da OS ${osNumber(o)}?`)) return;
    setBusy(true);
    const { patch, message } = statusChange(o, to, opts);
    // Só muda se a OS ainda estiver na situação que apareceu na tela
    const { data, error } = await supabase.from('service_orders').update(patch).eq('id', o.id).eq('status', o.status).select('id');
    setBusy(false); setOpen(false);
    if (error) { toast.error('Não salvou: ' + error.message); return; }
    if (!data?.length) toast.error('Esta OS mudou em outra tela. Atualizei a etapa.'); else toast.success(message);
    onChanged();
  }

  const cur = deal.stage ? stageOf(deal.stage) : null;
  const newOs = `/oficina/os?nova=1${chat.customer_id ? `&cliente=${chat.customer_id}` : ''}`;
  const toSchedule = deal.quote ?? deal.active ?? deal.draft;
  return (
    <div ref={box} className="relative shrink-0">
      <button type="button" onClick={() => setOpen(v => !v)} aria-expanded={open} aria-haspopup="menu" title="Etapa do cliente: clique para mudar"
        className={`inline-flex items-center gap-1.5 h-9 px-2.5 rounded-lg text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${cur?.cls ?? 'bg-steel-100 text-steel-600'}`}>
        <span className={`h-2 w-2 rounded-full ${cur?.dot ?? 'bg-steel-300'}`} />{cur?.label ?? 'Definir etapa'}
        <Icon name="chevron" size={13} />
      </button>
      {open && (
        <div role="menu" className="absolute left-0 top-full mt-1 w-72 rounded-xl border border-steel-200 bg-white shadow-xl z-30 p-1.5">
          <p className="px-2.5 py-1.5 text-xs text-steel-500">Mudar a etapa também atualiza a OS do cliente.</p>
          <Item onClick={() => { setOpen(false); onLead(); }} title={chat.lead_at ? 'Editar interesse' : 'Interessado'} sub="Anotar o que o cliente quer" />
          {hasOs && !deal.draft && !deal.quote && <Item to={newOs} title="Montar orçamento" sub="Abre uma OS nova para o cliente" />}
          {hasOs && deal.draft && !deal.quote && (
            <Item busy={busy} onClick={() => move(deal.draft!, 'awaiting_approval')} title="Orçamento enviado" sub={`OS ${osNumber(deal.draft)} passa a aguardar aprovação`} />
          )}
          {hasOs && deal.quote && (<>
            <Item busy={busy} onClick={() => move(deal.quote!, 'approved', { channel: 'whatsapp' })} title="Fechou: cliente aprovou" sub={`Aprova a OS ${osNumber(deal.quote)} pelo WhatsApp`} />
            <Item busy={busy} onClick={() => move(deal.quote!, 'cancelled', { declined: true })} title="Não aprovou" sub={`OS ${osNumber(deal.quote)} fica salva para retomar`} />
          </>)}
          {hasOs && toSchedule && <Item to={`/oficina/os/${toSchedule.id}`} title={deal.next ? 'Mudar o horário' : 'Agendar'} sub={`Marcar a data na OS ${osNumber(toSchedule)}`} />}
          {hasOs && deal.active && <Item to={`/oficina/os/${deal.active.id}`} title="Pós-venda: concluir serviço" sub={`Feche a OS ${osNumber(deal.active)}`} />}
        </div>
      )}
    </div>
  );
}

function Item({ title, sub, to, onClick, busy }: { title: string; sub: string; to?: string; onClick?: () => void; busy?: boolean }) {
  const cls = 'block w-full text-left rounded-lg px-2.5 py-2 hover:bg-steel-50 focus-visible:outline-none focus-visible:bg-steel-100 disabled:opacity-50';
  const body = <><span className="block text-sm font-semibold text-steel-900">{title}</span><span className="block text-xs text-steel-500">{sub}</span></>;
  return to ? <Link role="menuitem" to={to} className={cls}>{body}</Link>
    : <button role="menuitem" type="button" disabled={busy} onClick={onClick} className={cls}>{body}</button>;
}
