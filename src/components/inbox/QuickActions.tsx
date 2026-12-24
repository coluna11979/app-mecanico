import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { toast } from '@/components/ui/Toast';
import { Icon, type IconName } from '@/components/home/ui';
import { fmtBRL, osNumber } from '@/components/os/osHelpers';
import { chatTitle, useComposeInject, type WaChat } from '@/lib/inbox';
import { carName, fmtWhen, type Deal } from '@/lib/inboxDeals';
import { reviewText } from '@/lib/reviewText';
import { firstName } from '@/lib/whatsappSettings';

/** Atalhos em cima da caixa: escrevem a mensagem pronta para conferir. Nada é enviado sem apertar Enviar. */
export default function QuickActions({ chat, deal, hasOs, onAgenda, onFollowUp }: {
  chat: WaChat; deal: Deal; hasOs: boolean; onAgenda: () => void; onFollowUp: () => void;
}) {
  const nav = useNavigate();
  const { currentWorkshop } = useAuth();
  const push = useComposeInject(s => s.push);
  const [busy, setBusy] = useState(false);
  const shop = currentWorkshop?.business_name ?? 'a oficina';
  const first = firstName(chatTitle(chat));
  const hi = `Olá${first ? `, ${first}` : ''}!`;

  async function quote() {
    const o = deal.quote ?? deal.draft;
    if (!o) {
      toast.info(chat.customer_id ? 'Este cliente não tem orçamento aberto. Monte um na OS.' : 'Cadastre o cliente e monte a OS para enviar o orçamento.');
      if (chat.customer_id) nav(`/oficina/os?nova=1&cliente=${chat.customer_id}`); 
      return;
    }
    setBusy(true);
    const { data, error } = await supabase.from('service_order_items').select('description, quantity, unit_price').eq('service_order_id', o.id).order('position');
    setBusy(false);
    if (error) { toast.error('Não consegui abrir o orçamento: ' + error.message); return; }
    const items = (data ?? []) as { description: string; quantity: number; unit_price: number }[];
    if (!items.length && !Number(o.price)) { toast.info(`A OS ${osNumber(o)} ainda não tem itens nem valor.`); nav(`/oficina/os/${o.id}`); return; }
    const car = carName(o.vehicle);
    push([
      `${hi} Segue o *orçamento da OS nº ${osNumber(o)}*${car ? ` (${car})` : ''}:`, '',
      ...(items.length ? items.map(i => `• ${Number(i.quantity) !== 1 ? `${String(i.quantity).replace('.', ',')}x ` : ''}${i.description}: ${fmtBRL(i.quantity * i.unit_price)}`) : [`• ${o.title}`]),
      '', `*Total: ${fmtBRL(o.price)}*`, '', 'Podemos seguir com o serviço? É só responder *SIM* para aprovar.',
    ].join('\n'));
    if (deal.draft && !deal.quote) toast.info('Depois de enviar, mude a etapa para "Orçamento enviado".');
  }

  function confirmTime() {
    if (!deal.next?.scheduled_at) { toast.info('Nenhum horário marcado. Escolha um na agenda.'); onAgenda(); return; }
    const car = carName(deal.next.vehicle);
    push(`${hi} Confirmando seu horário na ${shop}: *${fmtWhen(deal.next.scheduled_at)}*${car ? `, com o ${car}` : ''}. Podemos te esperar?`);
  }

  function review() {
    const link = currentWorkshop?.google_review_url?.trim();
    if (!link) { toast.info('Cadastre primeiro o link do Google em Avaliações Google.'); return; }
    push(reviewText({ nome: first, oficina: shop, carro: carName(deal.done?.vehicle), link }));
  }

  return (
    <div className="flex gap-1.5 overflow-x-auto px-2.5 pt-2 [scrollbar-width:none]" role="group" aria-label="Ações rápidas">
      {hasOs && <Chip icon="receipt" label="Enviar orçamento" onClick={quote} busy={busy} />}
      {hasOs && <Chip icon="calendar" label="Confirmar agendamento" short="Confirmar horário" onClick={confirmTime} />}
      <Chip icon="star" label="Pedir avaliação no Google" short="Pedir avaliação" onClick={review} />
      <Chip icon="bell" label="Agendar retorno" onClick={onFollowUp} />
    </div>
  );
}

function Chip({ icon, label, short, onClick, busy }: { icon: IconName; label: string; short?: string; onClick: () => void; busy?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={busy} title={label} aria-label={label}
      className="shrink-0 inline-flex items-center gap-1.5 h-10 lg:h-8 px-2.5 lg:px-2 rounded-lg border border-steel-200 bg-white text-xs font-semibold text-steel-700 hover:border-steel-300 hover:text-steel-900 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500">
      <Icon name={icon} size={14} className="text-brand-600 lg:hidden 2xl:block" />{short ?? label}
    </button>
  );
}
