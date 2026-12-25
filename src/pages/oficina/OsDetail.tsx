import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import WorkshopLayout from '@/components/layout/WorkshopLayout';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import SendWhatsAppModal from '@/components/os/SendWhatsAppModal';
import { useInboxAccess, useInboxSender } from '@/lib/inbox';
import { toast } from '@/components/ui/Toast';
import { canDo, sessionAllows, useOperator } from '@/lib/operators';
import { useCheckupAccess } from '@/lib/checkupAccess';
import { halfOf, useMyCommission } from '@/components/os/MyCommission';
import { useFeature, useModuleAllows } from '@/lib/modules';
import {
  ArrowLeft, ArrowRight, Ban, CalendarClock, CalendarDays, Camera, Check, ChevronDown, CreditCard, Info, Lock, Mail, MessageCircle,
  Package, Pause, Pencil, Phone, Play, Printer, RotateCcw, Save, ScanSearch, Send, ThumbsUp, TriangleAlert, Undo2, Wallet, X,
  type LucideIcon,
} from 'lucide-react';
import { buttonClass } from '@/components/oficina-ui/Button';
import { StatusChip } from '@/components/oficina-ui/StatusChip';
import { EmptyState, ListSkeleton } from '@/components/oficina-ui/States';
import { cx, FOCUS } from '@/components/oficina-ui/cx';
import Plate from '@/components/os/Plate';
import { osStatusKey } from '@/components/os/osStatus';
import OsItemsEditor from '@/components/os/OsItemsEditor';
import OsEditModal from '@/components/os/OsEditModal';
import ScheduleOsModal from '@/components/os/ScheduleOsModal';
import ResponsibleTimers from '@/components/os/ResponsibleTimers';
import ServiceAssign from '@/components/os/ServiceAssign';
import ResponsiblesModal from '@/components/os/ResponsiblesModal';
import AddItemModal from '@/components/os/AddItemModal';
import SaveKitsModal from '@/components/os/SaveKitsModal';
import { loadKitProposals, type KitCar, type KitProposal } from '@/lib/osKits';
import { recommendationQuote } from '@/lib/recommendations';
import Recommendations from '@/components/os/Recommendations';
import ServiceTimer from '@/components/os/ServiceTimer';
import PaymentsList from '@/components/cash/PaymentsList';
import { OsCommissionCard } from '@/components/cash/OsCommission';
import { PLATFORM, ResponsibleModal, responsibleOf } from '@/components/cash/ResponsiblePicker';
import CallMechanicModal from '@/components/cash/CallMechanicModal';
import ResponsibleCard from '@/components/os/ResponsibleCard';
import NfeCard from '@/components/os/NfeCard';
import {
  durationMin, fmtBRL, fmtDateTime, fmtDur, osNumber, osStatusLabel, waNumber, fmtPhone,
  statusChange, APPROVAL_CHANNELS, PAUSE_REASONS, openPause, workedMinutes,
  REWORK_CAUSES, reworkCauseLabel, reworkCounts,
} from '@/components/os/osHelpers';
import type { OsRow } from '@/components/os/OsCard';
import type { OsStatus, ReworkCause, ServiceOrderItem } from '@/types/database';

/** Botão principal e secundário das ações da OS */
const BTN = buttonClass('primary');
const SEC = buttonClass('secondary');
const DANGER = buttonClass('danger');

type OsLink = { id: string; number: number | null; title: string; created_at: string; completed_at: string | null; rework_cause?: ReworkCause | null; status?: OsStatus };

export default function OsDetail() {
  const { id } = useParams();
  const { currentWorkshop } = useAuth();
  const { balcao, session } = useOperator();
  // Hook no topo: abaixo dos returns de carregamento ele mudaria a ordem dos hooks e a tela ficaria em branco
  const modAllows = useModuleAllows();
  const feature = useFeature();
  const showCost = canDo(session, balcao, 'ver_financeiro') || canDo(session, balcao, 'pecas_estoque');
  // Mecânico (PIN): só a OS dele, sem valores, sem contato do cliente e sem ações comerciais
  const access = useCheckupAccess();
  const mech = access.isMechanic;
  const myComm = useMyCommission(currentWorkshop?.id, mech ? access.mechanicId : null);
  const [os, setOs]         = useState<OsRow | null>(null);
  const [items, setItems]   = useState<ServiceOrderItem[]>([]);
  /** Itens digitados na OS que ainda não foram salvos */
  const [itemsDirty, setItemsDirty] = useState(false);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy]     = useState(false);
  const [waOpen, setWaOpen] = useState(false);
  /** Orçamento pelo número da oficina (Inbox): confere o texto antes; ao enviar vira "Aguardando aprovação" */
  const [approvalOpen, setApprovalOpen] = useState(false);
  const inbox = useInboxSender();
  const canOpenInbox = useInboxAccess();
  const [paperUrl, setPaperUrl] = useState<string | null>(null);
  const [approving, setApproving] = useState(false);
  const [pausing, setPausing]     = useState(false);
  const [reworkForm, setReworkForm] = useState(false);
  const [original, setOriginal]   = useState<(OsLink & { mechanic: { name: string } | null }) | null>(null);
  const [returns, setReturns]     = useState<OsLink[]>([]);
  const [team, setTeam]           = useState<{ id: string; name: string; no_commission?: boolean | null; commission_revenue_only?: boolean | null; commission_revenue_percent?: number | null }[]>([]);
  /* false = fechado · 'edit' = escolher · 'platform' = já abre com a plataforma marcada */
  const [scheduling, setScheduling] = useState(false);
  const [settingResp, setSettingResp] = useState<false | 'edit' | 'platform'>(false);
  const [splitting, setSplitting]     = useState(false);
  const [addingItem, setAddingItem]   = useState(false);
  /** Recomendação que está virando item desta OS (marca como feita ao incluir) */
  const [fromRec, setFromRec]          = useState<{ id: string; description: string; price: number | null } | null>(null);
  const [recVer, setRecVer]            = useState(0);
  /** Publicar demanda no MecânicoApp (OS já marcada como da plataforma, sem demanda ligada) */
  const [publishing, setPublishing] = useState(false);
  /** Aviso ao iniciar sem responsável (não bloqueia) */
  const [startWarn, setStartWarn] = useState(false);
  /** Concluir escolhendo a data (OS de outro dia, ex.: nota importada ou reaberta para corrigir) */
  const [concluding, setConcluding] = useState(false);
  /** Kits para oferecer ao concluir a OS (serviços com peças dentro) */
  const [kitOffer, setKitOffer] = useState<{ proposals: KitProposal[]; car: KitCar | null } | null>(null);
  /** Abre a correção do pagamento (sem mudar o status da OS) */
  const [fixPay, setFixPay] = useState(0);
  const nav = useNavigate();
  const loc = useLocation();
  /** Navegação dentro do app (key 'default' = abriu a OS direto pelo endereço) */
  const backInApp = loc.key !== 'default';
  const backLabel = (loc.state as { backLabel?: string } | null)?.backLabel;

  // OS importada de orçamento em papel → mostra a foto original
  useEffect(() => {
    if (!id) return;
    (async () => {
      const { data } = await supabase.from('paper_imports').select('image_path')
        .eq('service_order_id', id).limit(1).maybeSingle();
      if (!data) { setPaperUrl(null); return; }
      const { data: s } = await supabase.storage.from('os-attachments').createSignedUrl(data.image_path, 60 * 60);
      setPaperUrl(s?.signedUrl ?? null);
    })();
  }, [id]);

  const load = useCallback(async () => {
    if (!id) return;
    const [{ data: o, error }, { data: its }] = await Promise.all([
      supabase.from('service_orders')
        .select('*, customer:customers(*), vehicle:vehicles(*), mechanic:workshop_mechanics!fk_so_workshop_mechanic(*), pauses:service_order_pauses(*)')
        .eq('id', id).maybeSingle(),
      supabase.from('service_order_items').select('*').eq('service_order_id', id).order('position'),
    ]);
    if (error) console.error('[OsDetail] erro:', error);
    setOs((o as OsRow) ?? null);
    setNotFound(!o);
    setItems((its as ServiceOrderItem[]) ?? []);
    setLoading(false);

    // Retorno/garantia: OS original (se esta é um retorno) e retornos desta OS
    const row = o as OsRow | null;
    const [orig, rets] = await Promise.all([
      row?.rework_of_id
        ? supabase.from('service_orders')
            .select('id, number, title, created_at, completed_at, mechanic:workshop_mechanics!fk_so_workshop_mechanic(name)')
            .eq('id', row.rework_of_id).maybeSingle()
        : Promise.resolve({ data: null }),
      supabase.from('service_orders')
        .select('id, number, title, created_at, completed_at, rework_cause, status')
        .eq('rework_of_id', id).neq('status', 'cancelled').order('created_at'),
    ]);
    setOriginal((orig.data as unknown as (OsLink & { mechanic: { name: string } | null })) ?? null);
    setReturns((rets.data as OsLink[]) ?? []);
  }, [id]);

  // Equipe (responsável da OS e responsável pelo retorno)
  useEffect(() => {
    if (!os?.workshop_id) return;
    supabase.from('workshop_mechanics').select('id, name, no_commission, commission_revenue_only, commission_revenue_percent').eq('workshop_id', os.workshop_id).neq('status', 'terminated').order('name')
      .then(({ data }) => setTeam(data ?? []));
  }, [os?.workshop_id]);

  /** 🔁 Cliente voltou: abre uma OS de retorno ligada a esta */
  async function createRework(cause: ReworkCause | null, notes: string) {
    if (!os) return;
    setBusy(true);
    const now = new Date().toISOString();
    const { data, error } = await supabase.from('service_orders').insert({
      workshop_id: os.workshop_id,
      customer_id: os.customer_id,
      vehicle_id: os.vehicle_id,
      title: `Retorno — ${os.title}`,
      category: os.category,
      description: notes.trim() || null,
      workshop_mechanic_id: os.workshop_mechanic_id,
      // Garantia não precisa de nova aprovação do cliente
      status: 'approved',
      approved_at: now,
      price: 0,
      rework_of_id: os.id,
      rework_cause: cause,
      rework_notes: notes.trim() || null,
    }).select('id').single();
    setBusy(false);
    if (error || !data) { toast.error('Não foi possível abrir o retorno: ' + (error?.message ?? '')); return; }
    toast.success('Retorno registrado — OS aberta');
    setReworkForm(false);
    nav(`/oficina/os/${data.id}`);
  }

  /** Atualiza causa / responsável do retorno (depois de avaliar o carro) */
  async function updateRework(patch: { rework_cause?: ReworkCause | null; rework_mechanic_id?: string | null }) {
    if (!os) return;
    const { error } = await supabase.from('service_orders').update(patch).eq('id', os.id);
    if (error) { toast.error('Erro ao salvar: ' + error.message); return; }
    toast.success('Retorno atualizado');
    load();
  }

  useEffect(() => { load(); }, [load]);

  // OS concluída há pouco e ainda sem a pergunta do kit (concluída pelo quadro, pelo caixa ou por outra tela): pergunta ao abrir
  useEffect(() => {
    if (!os || os.status !== 'completed' || os.source === 'balcao' || !os.completed_at) return;
    if (Date.now() - new Date(os.completed_at).getTime() > 3 * 86400000) return;
    offerKits();
  }, [os?.id, os?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  /** OS aberta antes de hoje → pergunta a data da conclusão; de hoje → conclui agora */
  function askConclude() {
    if (!os) return;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    if (new Date(os.created_at).getTime() < today.getTime()) setConcluding(true);
    else changeStatus('completed');
  }

  async function changeStatus(status: OsStatus, opts: { channel?: string; declined?: boolean; skipConfirm?: boolean; completedAt?: string } = {}) {
    if (!os) return;
    const confirms: Partial<Record<OsStatus, string>> = {
      cancelled: opts.declined ? 'O cliente não aprovou o orçamento?' : 'Cancelar esta OS?',
      open: 'Reabrir esta OS para corrigir peças e serviços? Ela volta para "Aberta".\n\nPara mudar só a forma de pagamento, cancele e use "Corrigir" em Pagamentos desta OS.',
    };
    // Cancelar OS que já foi recebida no caixa: estorna o recebimento junto (senão o valor continua no caixa).
    // O estorno fica registrado em Caixa → Cancelamentos, fora das contas do caixa.
    const paid = Number(os.paid_amount ?? 0);
    if (status === 'cancelled' && paid > 0) {
      if (!canDo(session, balcao, 'cancelar_recebimento')) {
        toast.error('Esta OS já foi recebida no caixa. Quem pode estornar recebimentos precisa cancelar.');
        return;
      }
      if (!confirm(`Esta OS já tem ${paid.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} recebido no caixa.\n\nCancelar a OS também ESTORNA esse recebimento: o valor sai do caixa e fica registrado em Cancelamentos. Continuar?`)) return;
      const { data: pays, error: pErr } = await supabase.from('os_payments').select('id')
        .eq('service_order_id', os.id).is('cancelled_at', null);
      if (pErr) { toast.error('Erro ao buscar os recebimentos: ' + pErr.message); return; }
      setBusy(true);
      for (const p of pays ?? []) {
        const { error: cErr } = await supabase.rpc('cash_cancel', {
          p_workshop: os.workshop_id, p_session: balcao ? session?.session_id ?? null : null,
          p_reason: `OS ${String(os.number ?? '').padStart(4, '0')} cancelada`, p_payment: p.id, p_entry: null,
        });
        if (cErr) { setBusy(false); toast.error(`Não consegui estornar o recebimento: ${cErr.message}. A OS não foi cancelada.`); load(); return; }
      }
      setBusy(false);
      opts = { ...opts, skipConfirm: true };
    }
    if (!opts.skipConfirm && confirms[status] && !confirm(confirms[status])) return;
    const { patch, message } = statusChange(os, status, opts);
    // Conclusão com data escolhida (o serviço foi feito em outro dia)
    if (status === 'completed' && opts.completedAt) {
      patch.completed_at = opts.completedAt;
      if (!os.started_at) patch.started_at = opts.completedAt;
    }
    setBusy(true);
    // Concluir ou cancelar com o serviço pausado: encerra a pausa no mesmo momento
    if ((status === 'completed' || status === 'cancelled') && openPause(os.pauses)) {
      await supabase.from('service_order_pauses').update({ ended_at: new Date().toISOString() })
        .eq('service_order_id', os.id).is('ended_at', null);
    }
    // Concluir/cancelar: fecha o relógio de quem ainda estava trabalhando
    if (status === 'completed' || status === 'cancelled') {
      await supabase.from('service_order_work_logs').update({ ended_at: new Date().toISOString(), finished: status === 'completed' })
        .eq('service_order_id', os.id).is('ended_at', null);
    }
    const { error } = await supabase.from('service_orders').update(patch).eq('id', os.id);
    setBusy(false);
    if (error) { toast.error('Erro ao atualizar a situação: ' + error.message); return; }
    toast.success(message);
    setApproving(false);
    load();
    if (status === 'completed') offerKits();
  }

  /** Concluiu: pergunta se os serviços com peças viram kit na Tabela de serviços (uma vez por OS) */
  async function offerKits(force = false) {
    if (!os || mech || !canDo(session, balcao, 'pecas_estoque')) return;
    const asked = `os_kits_asked:${os.id}`;
    if (!force) {
      try { if (localStorage.getItem(asked)) return; } catch { /* sem armazenamento: pergunta */ }
    }
    const car: KitCar | null = os.vehicle
      ? { model: os.vehicle.model ?? null, make: os.vehicle.make ?? null, year: os.vehicle.year ?? null, techId: (os.vehicle as { tech_vehicle_id?: string | null }).tech_vehicle_id ?? null }
      : null;
    try {
      const proposals = await loadKitProposals(os.id, os.workshop_id, car);
      if (!proposals.length) { if (force) toast.info('Nenhum serviço desta OS tem peças dentro para virar kit'); return; }
      try { localStorage.setItem(asked, '1'); } catch { /* ignore */ }
      setKitOffer({ proposals, car });
    } catch { /* o kit é um extra: nunca atrapalha concluir a OS */ }
  }

  /** ⏸ Pausa o serviço (tempo parado não conta como trabalhado) */
  async function pauseService(reason: string) {
    if (!os) return;
    setBusy(true);
    const { error } = await supabase.from('service_order_pauses').insert({
      service_order_id: os.id, workshop_id: os.workshop_id, reason,
    });
    setBusy(false);
    setPausing(false);
    if (error) { toast.error('Não foi possível pausar: ' + error.message); return; }
    toast.success(`Serviço pausado — ${reason.toLowerCase()}`);
    load();
  }

  /** ▶ Retoma o serviço pausado */
  async function resumeService() {
    if (!os) return;
    setBusy(true);
    const { error } = await supabase.from('service_order_pauses').update({ ended_at: new Date().toISOString() })
      .eq('service_order_id', os.id).is('ended_at', null);
    setBusy(false);
    if (error) { toast.error('Não foi possível retomar: ' + error.message); return; }
    toast.success('Serviço retomado');
    load();
  }

  /** Envia o orçamento ao cliente (WhatsApp) e marca "Aguardando aprovação" */
  function sendForApproval() {
    if (!os) return;
    if (!items.length || os.price <= 0) {
      if (!confirm('O orçamento ainda está sem valores. Enviar mesmo assim?')) return;
    }
    const wa = waNumber(os.customer?.phone);
    if (wa && inbox.ready) { setApprovalOpen(true); return; }
    if (wa) window.open(`https://wa.me/${wa}?text=${encodeURIComponent(whatsappText('approval'))}`, '_blank', 'noopener');
    else toast.info('Cliente sem telefone — marcado como enviado. Combine a aprovação por outro meio.');
    changeStatus('awaiting_approval', { skipConfirm: true });
  }

  /** Comprovante da venda de balcão para o WhatsApp */
  function saleReceiptText(): string {
    if (!os) return '';
    const shop = currentWorkshop?.business_name ?? 'nossa loja';
    const name = os.customer?.full_name?.split(' ')[0] ?? '';
    const out = [`Olá${name ? `, ${name}` : ''}! Aqui é da *${shop}*.`, `Segue o comprovante da sua compra (venda nº ${osNumber(os)}):`, ''];
    for (const i of items) {
      const qty = Number(i.quantity) !== 1 ? `${String(i.quantity).replace('.', ',')}x ` : '';
      out.push(`• ${qty}${i.description} — ${fmtBRL(i.quantity * i.unit_price)}`);
    }
    if (Number(os.counter_discount ?? 0) > 0) out.push(`• Desconto — − ${fmtBRL(Number(os.counter_discount))}`);
    out.push('', `*Total: ${fmtBRL(Number(os.price) - Number(os.counter_discount ?? 0))}*`);
    if (os.paid_at) out.push(`Pago em ${fmtDateTime(os.paid_at)} ✓`);
    out.push('', 'Obrigado pela preferência! 🙏');
    return out.join('\n');
  }

  function whatsappText(kind: 'summary' | 'approval' = 'summary'): string {
    if (!os) return '';
    const shop = currentWorkshop?.business_name ?? 'nossa oficina';
    const name = os.customer?.full_name?.split(' ')[0] ?? '';
    const car = os.vehicle ? ` (${os.vehicle.make} ${os.vehicle.model} · ${os.vehicle.plate})` : '';
    const lines = [
      `Olá${name ? `, ${name}` : ''}! Aqui é da *${shop}*.`,
      kind === 'approval'
        ? `Segue o *orçamento da OS nº ${osNumber(os)}*${car} para sua aprovação:`
        : `Segue o resumo da sua *OS nº ${osNumber(os)}*${car}:`,
      '',
    ];
    if (items.length) {
      for (const i of items) {
        const qty = Number(i.quantity) !== 1 ? `${String(i.quantity).replace('.', ',')}x ` : '';
        lines.push(`• ${qty}${i.description} — ${fmtBRL(i.quantity * i.unit_price)}`);
      }
      if (os.discount > 0) lines.push(`• Desconto — − ${fmtBRL(os.discount)}`);
      lines.push('');
    } else {
      lines.push(`• ${os.title}`, '');
    }
    lines.push(`*Total: ${fmtBRL(os.price)}*`);
    if (kind === 'approval') {
      lines.push('', 'Podemos seguir com o serviço? É só responder *SIM* para aprovar. 👍');
    } else {
      lines.push(`Situação: ${osStatusLabel(os)}`);
    }
    return lines.join('\n');
  }

  if (loading) {
    return (
      <WorkshopLayout>
        <ListSkeleton rows={6} />
      </WorkshopLayout>
    );
  }

  if (notFound || !os) {
    return (
      <WorkshopLayout>
        <EmptyState icon={ScanSearch} title="OS não encontrada" description="Ela pode ter sido removida ou pertence a outra oficina."
          action={<Link to="/oficina/os" className={BTN}>Ver ordens de serviço</Link>} />
      </WorkshopLayout>
    );
  }

  if (mech && access.ready && !(access.mechanicId
      && (os.workshop_mechanic_id === access.mechanicId || items.some(i => i.workshop_mechanic_id === access.mechanicId)))) {
    return (
      <WorkshopLayout>
        <EmptyState icon={Lock} title="Esta OS não é sua" description="Você vê as OS em que é o responsável ou fez algum serviço."
          action={<Link to="/oficina/os" className={BTN}>Ver minhas OS</Link>} />
      </WorkshopLayout>
    );
  }

  const wa = mech ? null : waNumber(os.customer?.phone);
  const tel = mech ? null : os.customer?.phone?.replace(/\D/g, '');
  const osOpenAmount = Math.round((os.price - Number(os.counter_discount ?? 0) - Number(os.paid_amount ?? 0)) * 100) / 100;
  const canReceive = osOpenAmount > 0.004 && ['open', 'approved', 'in_progress', 'completed'].includes(os.status);
  const dur = os.completed_at ? workedMinutes(os.started_at, os.completed_at, os.pauses) : null;
  // Concluída ou cancelada fica travada: para mudar, é preciso reabrir (protege o histórico)
  const closed = os.status === 'cancelled' || os.status === 'completed';
  /** Venda de peças no balcão (Caixa → Venda de peças): tela enxuta, sem fluxo de serviço */
  const isSale = os.source === 'balcao';
  const canOpen = (path: string) => modAllows(path) && (!balcao || !session || sessionAllows(session, path));
  // Painel do mecânico: só os serviços dele (os sem responsável ficam com o da OS) e as peças desses serviços
  const myItems = (() => {
    if (!mech || !access.mechanicId) return items;
    const mineSvc = new Set(items.filter(i => i.kind === 'labor' && i.executor !== 'platform'
      && (i.workshop_mechanic_id ?? os.workshop_mechanic_id) === access.mechanicId).map(i => i.id));
    return items.filter(i => (i.kind === 'labor' ? mineSvc.has(i.id) : !!i.used_in_item_id && mineSvc.has(i.used_in_item_id)));
  })();
  const perService = items.some(i => i.kind === 'labor' && (i.executor === 'platform' || i.workshop_mechanic_id));
  const noResponsible = responsibleOf(os) === '' && !perService;
  const moreActions: MoreItem[] = mech ? [
    ...(canOpen('/oficina/checkup') ? [{ icon: ScanSearch, label: 'Check-up do veículo', onClick: () => nav(`/oficina/checkup?os=${os.id}`) }] : []),
  ] : [
    ...(['open', 'awaiting_approval', 'approved'].includes(os.status)
      ? [{ icon: Check, label: 'Já foi concluída (escolher a data)', onClick: () => setConcluding(true) }] : []),
    ...(!closed && !os.scheduled_at && feature('os.agendar') ? [{ icon: CalendarDays, label: 'Agendar serviço', onClick: () => setScheduling(true) }] : []),
    ...(canOpen('/oficina/checkup') ? [{ icon: ScanSearch, label: 'Check-up do veículo', onClick: () => nav(`/oficina/checkup?os=${os.id}`) }] : []),
    ...(feature('os.imprimir') ? [{ icon: Printer, label: 'Imprimir / PDF', onClick: () => nav(`/oficina/os/${os.id}/imprimir`), mobileOnly: true }] : []),
    ...(!closed ? [{ icon: Pencil, label: 'Editar dados', onClick: () => setEditing(true) }] : []),
    ...(os.status === 'completed' && !isSale && canDo(session, balcao, 'pecas_estoque')
      ? [{ icon: Package, label: 'Salvar kits desta OS', onClick: () => offerKits(true) }] : []),
    ...(os.status === 'completed' && Number(os.paid_amount ?? 0) > 0 && canDo(session, balcao, 'cancelar_recebimento')
      ? [{ icon: CreditCard, label: 'Corrigir pagamento', onClick: () => setFixPay(n => n + 1) }] : []),
    ...(closed && os.quote_status !== 'declined' ? [{ icon: Undo2, label: 'Corrigir OS (reabrir)', onClick: () => changeStatus('open') }] : []),
    ...(!closed ? [{ icon: X, label: 'Cancelar OS', onClick: () => changeStatus('cancelled'), danger: true }] : []),
  ];
  /** Iniciar: sem responsável, avisa antes (dá para seguir mesmo assim) */
  const startService = () => (noResponsible ? setStartWarn(true) : changeStatus('in_progress'));

  return (
    <WorkshopLayout>
      <div className="ofc-os max-w-6xl mx-auto">
        {/* Veio de outra tela do sistema: volta para ela (ex.: Visão financeira → OS a receber); aberta direto: lista de OS */}
        {backInApp ? (
          <button onClick={() => nav(-1)} className={cx('inline-flex items-center gap-1.5 min-h-[44px] sm:min-h-0 text-ofc-body text-ofc-text-3 hover:text-ofc-text rounded', FOCUS)}><ArrowLeft className="w-4 h-4" aria-hidden />{backLabel ?? 'Voltar'}</button>
        ) : (
          <Link to="/oficina/os" className={cx('inline-flex items-center gap-1.5 min-h-[44px] sm:min-h-0 text-ofc-body text-ofc-text-3 hover:text-ofc-text rounded', FOCUS)}><ArrowLeft className="w-4 h-4" aria-hidden />{mech ? 'Minhas OS' : 'Ordens de serviço'}</Link>
        )}

        {/* ── Cabeçalho ── */}
        <div className="card mt-3 mb-5">
          <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-mono text-sm font-bold text-ofc-text-3">{isSale ? 'Venda' : 'OS'} nº {osNumber(os)}</span>
                {isSale
                  ? <StatusChip status={os.status === 'cancelled' ? 'cancelled' : 'completed'} label={os.status === 'cancelled' ? 'Venda cancelada' : 'Venda de balcão'} />
                  : <StatusChip status={osStatusKey(os)} />}
                {os.category && !isSale && <span className="badge bg-ofc-muted text-ofc-text-2">{os.category}</span>}
                {os.source === 'whatsapp_agent' && <span className="badge bg-ofc-warning-soft text-ofc-warning">Aberta pela Recepção</span>}
                {os.source === 'agent_orcamento' && <span className="badge bg-ofc-warning-soft text-ofc-warning">Aberta pelo Orçamentista</span>}
              </div>
              <h1 className="text-2xl lg:text-3xl font-bold tracking-tight mt-1.5">{os.title}</h1>
              {(os.customer || os.vehicle) && (
                <div className="text-sm text-ofc-text-2 mt-1 truncate">
                  {[os.customer?.full_name, os.vehicle ? `${os.vehicle.make} ${os.vehicle.model} · ${os.vehicle.plate}` : null].filter(Boolean).join(' · ')}
                </div>
              )}
              <div className="text-xs text-ofc-text-3 mt-0.5">{isSale ? 'Vendida em' : 'Aberta em'} {fmtDateTime(os.created_at)}</div>
              {os.source === 'whatsapp_agent' && (
                <div className="text-xs text-ofc-warning bg-ofc-warning-soft rounded-lg px-3 py-2 mt-2">
                  Pré-registro feito pela Recepção no WhatsApp, sem valor e sem horário. Confira o carro e o problema e confirme com o cliente.
                </div>
              )}
            </div>
            {!mech && <div className="text-left lg:text-right shrink-0">
              <div className="text-[10px] text-ofc-text-3 uppercase tracking-wider">Total</div>
              <div className="text-3xl font-bold font-display text-ofc-text">{fmtBRL(os.price)}</div>
              {Number(os.paid_amount ?? 0) > 0 && (
                <div className={`text-xs font-semibold mt-0.5 ${os.paid_at ? 'text-ofc-success' : 'text-ofc-warning'}`}>
                  {os.paid_at ? 'Paga' : `Pago ${fmtBRL(Number(os.paid_amount))} · falta ${fmtBRL(osOpenAmount)}`}
                </div>
              )}
            </div>}
          </div>

          {/* Etapa atual do fluxo (venda de balcão não tem etapas) */}
          {!isSale && <FlowSteps os={os} />}

          {/* Ações: a da etapa em destaque; o resto em "Mais ações" */}
          <div className="mt-4 pt-4 border-t border-ofc-line flex flex-wrap items-center gap-2">
            {os.status === 'open' && !mech && (
              <>
                <button onClick={sendForApproval} disabled={busy} className={BTN}><Send className="w-4 h-4" aria-hidden />Enviar orçamento para aprovação</button>
                <button onClick={() => setApproving(true)} disabled={busy} className={SEC}><ThumbsUp className="w-4 h-4" aria-hidden />Cliente já aprovou</button>
              </>
            )}
            {os.status === 'awaiting_approval' && !mech && (
              <>
                <button onClick={() => setApproving(true)} disabled={busy} className={BTN}><ThumbsUp className="w-4 h-4" aria-hidden />Cliente aprovou</button>
                <button onClick={() => changeStatus('cancelled', { declined: true })} disabled={busy} className={DANGER}><X className="w-4 h-4" aria-hidden />Não aprovou</button>
                {wa && (inbox.ready ? (
                  <button onClick={() => setApprovalOpen(true)} disabled={busy} className={SEC}><RotateCcw className="w-4 h-4" aria-hidden />Reenviar orçamento</button>
                ) : (
                  <a href={`https://wa.me/${wa}?text=${encodeURIComponent(whatsappText('approval'))}`} target="_blank" rel="noopener noreferrer"
                    className={SEC}><RotateCcw className="w-4 h-4" aria-hidden />Reenviar orçamento</a>
                ))}
              </>
            )}
            {os.status === 'approved' && (
              <button onClick={startService} disabled={busy} className={BTN}><Play className="w-4 h-4" aria-hidden />Iniciar serviço</button>
            )}
            {os.status === 'in_progress' && (
              openPause(os.pauses) ? (
                <button onClick={resumeService} disabled={busy} className={BTN}><Play className="w-4 h-4" aria-hidden />Retomar serviço</button>
              ) : (
                <>
                  <button onClick={askConclude} disabled={busy} className={BTN}><Check className="w-4 h-4" aria-hidden />Concluir</button>
                  <button onClick={() => setPausing(true)} disabled={busy} className={SEC}><Pause className="w-4 h-4" aria-hidden />Pausar</button>
                </>
              )
            )}
            {os.status === 'cancelled' && os.quote_status === 'declined' && !mech && (
              <button onClick={() => setApproving(true)} disabled={busy} className={BTN}><ThumbsUp className="w-4 h-4" aria-hidden />Cliente aprovou agora</button>
            )}

            {/* Receber: principal na OS concluída; antes disso (adiantamento) fica como secundária */}
            {canReceive && canOpen('/oficina/caixa') && !mech && (
              <button onClick={() => nav(`/oficina/caixa?os=${os.id}`)}
                className={os.status === 'completed' ? BTN : SEC}>
                <Wallet className="w-4 h-4" aria-hidden />Receber no caixa · {fmtBRL(osOpenAmount)}
              </button>
            )}
            {os.status === 'completed' && !os.quote_status && !isSale && !mech && (
              <button onClick={() => setReworkForm(v => !v)} disabled={busy} className={SEC}>
                <Undo2 className="w-4 h-4" aria-hidden />Cliente voltou
              </button>
            )}
            {os.scheduled_at && !closed && (
              <button onClick={() => !mech && feature('os.agendar') && setScheduling(true)} className={`${SEC} ${mech || !feature('os.agendar') ? 'pointer-events-none' : ''}`}>
                <CalendarClock className="w-4 h-4" aria-hidden />Agendado · {new Date(os.scheduled_at).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} às {new Date(os.scheduled_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
              </button>
            )}
            {/* Imprimir fica à vista no computador; no celular está em "Mais ações" */}
            {!mech && feature('os.whatsapp') && <button onClick={() => setWaOpen(true)} className={SEC}><MessageCircle className="w-4 h-4" aria-hidden />WhatsApp</button>}
            {!mech && feature('os.imprimir') && <Link to={`/oficina/os/${os.id}/imprimir`} className={cx(SEC, '!hidden lg:!inline-flex')}><Printer className="w-4 h-4" aria-hidden />Imprimir / PDF</Link>}

            {moreActions.length > 0 && <MoreActions items={moreActions} />}

            {os.status === 'completed' && !isSale && !mech && (
              <span className="inline-flex items-center gap-1.5 text-ofc-caption text-ofc-text-3"><Lock className="w-3.5 h-3.5" aria-hidden />OS concluída — reabra para editar</span>
            )}
          </div>

          {kitOffer && (
            <SaveKitsModal proposals={kitOffer.proposals} workshopId={os.workshop_id} car={kitOffer.car} onClose={() => setKitOffer(null)} />
          )}

          {concluding && (
            <ConcludeAt createdAt={os.created_at} busy={busy}
              onCancel={() => setConcluding(false)}
              onConfirm={iso => { setConcluding(false); changeStatus('completed', { completedAt: iso }); }} />
          )}

          {/* Iniciar sem responsável: só avisa */}
          {startWarn && (
            <div className="mt-3 bg-ofc-warning-soft border border-ofc-warning/30 rounded-ofc p-3 flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-ofc-warning mr-1">Esta OS ainda está sem responsável.</span>
              <button onClick={() => { setStartWarn(false); (team.length > 0 ? setSplitting(true) : setSettingResp('edit')); }}
                className="text-sm px-3 py-1.5 rounded-lg bg-ofc-surface border border-ofc-warning/30 hover:bg-ofc-warning-soft font-medium">Definir responsável</button>
              {canOpen('/oficina/dashboard') && (
                <button onClick={() => { setStartWarn(false); setSettingResp('platform'); }}
                  className="text-sm px-3 py-1.5 rounded-lg bg-ofc-surface border border-ofc-warning/30 hover:bg-ofc-warning-soft font-medium">Buscar profissional no MecânicoApp</button>
              )}
              <button onClick={() => { setStartWarn(false); changeStatus('in_progress'); }} disabled={busy}
                className="text-sm px-3 py-1.5 rounded-lg font-medium text-ofc-text-2 hover:underline">Iniciar mesmo assim</button>
              <button onClick={() => setStartWarn(false)} className="text-xs text-ofc-text-3 hover:underline ml-auto">Cancelar</button>
            </div>
          )}

          {/* Motivo da pausa */}
          {pausing && (
            <div className="mt-3 bg-ofc-warning-soft border border-ofc-warning/30 rounded-ofc p-3 flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-ofc-warning mr-1">Por que o serviço vai parar?</span>
              {PAUSE_REASONS.map(r => (
                <button key={r} onClick={() => pauseService(r)} disabled={busy}
                  className="text-sm px-3 py-1.5 rounded-lg bg-ofc-surface border border-ofc-warning/30 hover:bg-ofc-warning-soft font-medium">
                  {r}
                </button>
              ))}
              <button onClick={() => setPausing(false)} className="text-xs text-ofc-text-3 hover:underline ml-auto">Cancelar</button>
            </div>
          )}

          {/* Registrar retorno / garantia */}
          {reworkForm && <ReworkForm busy={busy} mechanicName={os.mechanic?.name ?? null}
            onCancel={() => setReworkForm(false)} onSubmit={createRework} />}

          {/* Esta OS é um retorno */}
          {os.rework_of_id && (
            <div className="mt-3 bg-ofc-danger-soft border border-ofc-danger/30 rounded-ofc p-3 space-y-2.5">
              <div className="text-sm text-ofc-danger">
                <strong>Retorno / garantia</strong> da{' '}
                {original ? (
                  <Link to={`/oficina/os/${original.id}`} className="font-semibold underline">OS nº {osNumber(original)}</Link>
                ) : 'OS original'}
                {original?.completed_at && (
                  <> — concluída em {fmtDateTime(original.completed_at)}, voltou{' '}
                    {Math.max(0, Math.round((new Date(os.created_at).getTime() - new Date(original.completed_at).getTime()) / 86400000))} dias depois</>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-semibold text-ofc-danger mr-1">Causa:</span>
                {REWORK_CAUSES.map(c => (
                  <button key={c.value} onClick={() => updateRework({ rework_cause: c.value })}
                    className={`text-xs px-2.5 py-1 rounded-lg border font-medium transition ${
                      os.rework_cause === c.value ? 'bg-ofc-danger text-white border-ofc-danger/30' : 'bg-ofc-surface border-ofc-danger/30 hover:bg-ofc-danger-soft text-ofc-text-2'}`}>
                    {c.label}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-semibold text-ofc-danger">Responsável pelo serviço original:</span>
                <select className="input !py-1 !w-auto text-xs" value={os.rework_mechanic_id ?? ''}
                  onChange={e => updateRework({ rework_mechanic_id: e.target.value || null })}>
                  <option value="">— não definido —</option>
                  {team.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
                <span className="text-ofc-text-3">
                  {!os.rework_cause ? 'Defina a causa depois de avaliar o carro.'
                    : reworkCounts(os.rework_cause) ? 'Conta na taxa de retorno do mecânico.'
                    : 'Não conta contra o mecânico.'}
                </span>
              </div>
            </div>
          )}

          {/* Esta OS voltou */}
          {returns.length > 0 && (
            <div className="mt-3 bg-ofc-danger-soft border border-ofc-danger/30 rounded-ofc p-3 text-sm text-ofc-danger">
              <strong>Este serviço voltou {returns.length}×</strong>
              <ul className="mt-1 space-y-0.5 text-xs">
                {returns.map(r => (
                  <li key={r.id}>
                    <Link to={`/oficina/os/${r.id}`} className="underline font-semibold">OS nº {osNumber(r)}</Link>
                    {' · '}{fmtDateTime(r.created_at)} · {reworkCauseLabel(r.rework_cause)}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Como o cliente aprovou */}
          {approving && (
            <div className="mt-3 bg-ofc-success-soft border border-ofc-success/30 rounded-ofc p-3 flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-ofc-success mr-1">Como o cliente aprovou?</span>
              {APPROVAL_CHANNELS.map(c => (
                <button key={c.value} onClick={() => changeStatus('approved', { channel: c.value, skipConfirm: true })} disabled={busy}
                  className="text-sm px-3 py-1.5 rounded-lg bg-ofc-surface border border-ofc-success/30 hover:bg-ofc-success-soft font-medium">
                  {c.label}
                </button>
              ))}
              <button onClick={() => setApproving(false)} className="text-xs text-ofc-text-3 hover:underline ml-auto">Cancelar</button>
            </div>
          )}
        </div>

        <div className="grid lg:grid-cols-3 gap-5">
          {/* ── Coluna principal ── */}
          <div className="lg:col-span-2 space-y-5 min-w-0">
            {/* Responsável (equipe ou MecânicoApp) — fica no topo para achar fácil; venda de balcão não tem */}
            {!isSale && !mech && <ResponsibleCard
              os={{ id: os.id, status: os.status, executor: os.executor ?? null, workshop_mechanic_id: os.workshop_mechanic_id,
                    mechanic: os.mechanic ?? null, estimated_hours: os.estimated_hours }}
              split={perService ? <ServiceSplit items={items} team={team} osMechanic={os.mechanic?.name ?? null} /> : undefined}
              people={perService ? [...new Set(items.filter(i => i.kind === 'labor').map(i => i.executor === 'platform' ? 'Plataforma'
                : (i.workshop_mechanic_id && team.find(t => t.id === i.workshop_mechanic_id)?.name) || os.mechanic?.name || '').filter(Boolean))] : undefined}
              canTrack={canOpen('/oficina/job')}
              canPublish={canOpen('/oficina/dashboard')}
              onDefine={() => (team.length > 0 && !closed ? setSplitting(true) : setSettingResp('edit'))}
              onCallPlatform={() => setSettingResp('platform')}
              onPublish={() => setPublishing(true)} />}

            {/* Cronômetros: do serviço e de cada responsável */}
            {!isSale && ['approved', 'in_progress', 'completed'].includes(os.status) && (
              <div className="card !p-4 empty:hidden [&>*:first-child]:mt-0">
                {/* Tempo que o mecânico levou: do Iniciar ao Concluir */}
                {(os.status === 'in_progress' || os.status === 'completed') && (
                  <ServiceTimer startedAt={os.started_at} completedAt={os.status === 'completed' ? os.completed_at : null}
                    pauses={os.pauses} estimatedHours={os.estimated_hours} mechanicName={os.mechanic?.name} />
                )}
  
                {/* Depois de aprovada: a gestão distribui os serviços */}
                {!mech && canDo(session, balcao, 'caixa') && ['approved', 'in_progress'].includes(os.status) && (
                  <ServiceAssign items={items} team={team} osMechanicId={os.workshop_mechanic_id} onChanged={load} />
                )}

                {/* Relógio por responsável (cada um inicia/pausa/termina a sua parte) */}
                {['approved', 'in_progress', 'completed'].includes(os.status) && (
                  <ResponsibleTimers workshopId={os.workshop_id} onItemsChanged={load} key={`${os.id}-${items.map(i => `${i.id}${i.executor}${i.workshop_mechanic_id}`).join()}`}
                    osId={os.id} status={os.status} items={items} team={team}
                    osMechanicId={os.workshop_mechanic_id} osExecutor={os.executor} readOnly={os.status === 'completed'} onlyMechanicId={mech ? access.mechanicId : null}
                    onStartOs={() => changeStatus('in_progress', { skipConfirm: true })}
                    onAllDone={() => changeStatus('completed')} />
                )}
              </div>
            )}

            {mech && myComm.loaded && myComm.mech && (() => {
              const mine = myComm.byOs.get(os.id);
              return (
                <div className="card !py-3 space-y-1">
                  <div className="text-xs font-bold uppercase tracking-widest text-ofc-text-3">Sua comissão nesta OS</div>
                  {myComm.mech.no_commission ? (
                    <div className="text-sm text-ofc-text-2">Salário fixo — sem comissão por OS.</div>
                  ) : myComm.mech.commission_revenue_only ? (
                    <div className="text-sm text-ofc-text-2">Você ganha só a % do faturamento da loja — sem comissão por OS.</div>
                  ) : mine ? (
                    <>
                      <div className="text-2xl font-bold font-display text-ofc-success">{fmtBRL(mine.value)}</div>
                      {mine.doneAt && <div className="text-xs text-ofc-text-3">Entra na {halfOf(mine.doneAt)}</div>}
                      <div className="text-[11px] text-ofc-text-3">{myComm.rule} · valor previsto até o gestor fechar a quinzena</div>
                    </>
                  ) : (
                    <div className="text-sm text-ofc-text-3">Aparece aqui quando o seu serviço for finalizado.</div>
                  )}
                </div>
              );
            })()}

            {mech ? <MechanicItems items={myItems} /> : <OsItemsEditor
              osId={os.id}
              workshopId={os.workshop_id}
              items={items}
              discount={Number(os.discount ?? 0)}
              legacy={{ parts: os.parts_cost, labor: os.labor_cost, price: os.price }}
              readOnly={closed || isSale}
              showCost={showCost}
              osMechanicId={os.workshop_mechanic_id}
              canAssign={canDo(session, balcao, 'caixa')}
              customerBroughtParts={!!os.customer_brought_parts}
              saleMode={isSale}
              planning={os.status !== 'completed'}
              vehicle={os.vehicle}
              onDirtyChange={setItemsDirty}
              osLabel={`OS nº ${os.number != null ? String(os.number).padStart(4, '0') : os.id.slice(0, 8)}`}
              onSaved={load}
            />}

            {/* Total mudou depois de pago (ex.: corrigiu o valor da nota): o pagamento ficou maior que a OS */}
            {!mech && Number(os.paid_amount ?? 0) > Number(os.price) - Number(os.counter_discount ?? 0) + 0.004 && (
              <div className="rounded-ofc-card border-2 border-ofc-danger/30 bg-ofc-danger-soft px-4 py-3 flex flex-wrap items-center gap-3">
                <div className="flex-1 min-w-[220px] text-sm text-ofc-danger">
                  O pagamento ({fmtBRL(Number(os.paid_amount))}) está <strong>maior que o total da OS</strong> ({fmtBRL(Number(os.price) - Number(os.counter_discount ?? 0))}).
                  Corrija o pagamento para bater com o total.
                </div>
                {canDo(session, balcao, 'cancelar_recebimento') && (
                  <button onClick={() => setFixPay(n => n + 1)} className={BTN}><CreditCard className="w-4 h-4" aria-hidden />Corrigir pagamento</button>
                )}
              </div>
            )}

            {/* Pagamentos recebidos no caixa: quando, como e quem recebeu */}
            {!mech && <PaymentsList filter={{ serviceOrderId: os.id }} showOs={false} empty={null} reloadKey={os.paid_amount}
              title="Pagamentos desta OS" openFix={fixPay}
              fix={canDo(session, balcao, 'cancelar_recebimento') ? { wid: os.workshop_id, sid: balcao ? session?.session_id ?? null : null } : undefined} />}

            {/* Comissões desta OS: pela regra, com opção de alterar/incluir pessoas */}
            {isSale && os.status !== 'cancelled' && (
              <p className="text-xs text-ofc-text-3 px-1">
                Venda de peças: não gera comissão por item. Só quem ganha % sobre o faturamento da loja (ex.: gerente) recebe, no fechamento.
              </p>
            )}
            {!isSale && os.status !== 'cancelled' && canDo(session, balcao, 'caixa') && itemsDirty && (
              <p className="rounded-ofc border border-ofc-warning/30 bg-ofc-warning-soft px-4 py-2.5 text-sm text-ofc-warning">
                Os itens que você lançou ainda não foram salvos, por isso o quadro abaixo mostra os itens antigos. Salve para cada serviço aparecer aqui e você escolher quem fez.
                <button type="button" onClick={() => document.getElementById('os-save-items')?.click()}
                  className={cx(BTN, 'mt-2 flex w-full sm:w-auto')}>
                  <Save className="w-4 h-4" aria-hidden />Salvar itens agora
                </button>
              </p>
            )}
            {!isSale && os.status !== 'cancelled' && canDo(session, balcao, 'caixa') && (
              <div className={itemsDirty ? 'opacity-40 pointer-events-none select-none' : ''} aria-disabled={itemsDirty}>
              <OsCommissionCard
                key={items.map(i => `${i.id}:${i.kind}:${i.executor ?? ''}:${i.workshop_mechanic_id ?? ''}:${i.quantity}:${i.unit_price}`).join('|') + `|${os.workshop_mechanic_id ?? ''}`}
                os={{ id: os.id, executor: os.executor ?? null, workshop_mechanic_id: os.workshop_mechanic_id ?? null }}
                team={team} wid={os.workshop_id} sid={balcao ? session?.session_id ?? null : null}
                onSaved={call => {
                  load();
                  if (!call) return;
                  if (canOpen('/oficina/dashboard')) setPublishing(true);
                  else toast.info('Serviço marcado para a plataforma. Peça a quem publica demandas para chamar o mecânico.');
                }} />
              </div>
            )}

            {(os.description || os.notes) && (
              <div className="grid sm:grid-cols-2 gap-4">
                {os.description && (
                  <div className="card">
                    <div className="text-[10px] font-bold text-ofc-text-3 uppercase tracking-widest mb-1.5">Descrição / relato</div>
                    <p className="text-sm text-ofc-text-2 whitespace-pre-line">{os.description}</p>
                  </div>
                )}
                {os.notes && (
                  <div className="card !bg-ofc-warning-soft border border-ofc-warning/30">
                    <div className="text-[10px] font-bold text-ofc-warning uppercase tracking-widest mb-1.5">Notas internas</div>
                    <p className="text-sm text-ofc-warning whitespace-pre-line">{os.notes}</p>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* ── Lateral ── */}
          <div className="space-y-4">
            {/* Cliente */}
            <div className="card">
              <div className="text-[10px] font-bold text-ofc-text-3 uppercase tracking-widest mb-2">Cliente</div>
              {os.customer ? (
                <>
                  <div className="font-bold text-ofc-text">{os.customer.full_name}</div>
                  <div className="mt-2 space-y-1 text-sm">
                    {tel && <a href={`tel:${tel}`} className={'flex items-center gap-2 min-h-[44px] sm:min-h-[28px] text-ofc-text-2 hover:text-ofc-text'}><Phone className="w-4 h-4 shrink-0" aria-hidden />{fmtPhone(os.customer.phone)}</a>}
                    {wa && (canOpenInbox ? (
                      <Link to={`/oficina/inbox?tel=${wa}&cliente=${os.customer_id ?? ''}&nome=${encodeURIComponent(os.customer.full_name)}`}
                        className={'flex items-center gap-2 min-h-[44px] sm:min-h-[28px] text-ofc-success hover:underline'}><MessageCircle className="w-4 h-4 shrink-0" aria-hidden />Conversar no WhatsApp</Link>
                    ) : (
                      <a href={`https://wa.me/${wa}`} target="_blank" rel="noopener noreferrer" className={'flex items-center gap-2 min-h-[44px] sm:min-h-[28px] text-ofc-success hover:underline'}><MessageCircle className="w-4 h-4 shrink-0" aria-hidden />WhatsApp</a>
                    ))}
                    {!mech && os.customer.email && <div className="flex items-center gap-2 text-ofc-text-2"><Mail className="w-4 h-4 shrink-0" aria-hidden /><span className="truncate">{os.customer.email}</span></div>}
                    {!mech && os.customer.cpf && <div className="text-ofc-text-3">CPF {os.customer.cpf}</div>}
                  </div>
                </>
              ) : (
                <EmptyLink text="Sem cliente vinculado" onClick={closed || mech ? undefined : () => setEditing(true)} />
              )}
            </div>

            {/* Nota fiscal das peças (só quem tem o módulo e não é o mecânico) */}
            {!mech && currentWorkshop?.id && modAllows('/oficina/fiscal') && (
              <NfeCard osId={os.id} workshopId={currentWorkshop.id} customerId={os.customer_id ?? null} />
            )}

            {/* Veículo */}
            {!isSale && <div className="card">
              <div className="text-[10px] font-bold text-ofc-text-3 uppercase tracking-widest mb-2">Veículo</div>
              {os.vehicle ? (
                <div className="flex items-center gap-3">
                  <Plate plate={os.vehicle.plate} />
                  <div className="min-w-0 text-sm">
                    <div className="font-semibold text-ofc-text truncate">{os.vehicle.make} {os.vehicle.model}</div>
                    {(os.vehicle.year || os.vehicle.color) && (
                      <div className="text-ofc-text-3">{[os.vehicle.year, os.vehicle.color].filter(Boolean).join(' · ')}</div>
                    )}
                    {os.km_reading != null && <div className="text-ofc-text-3">{os.km_reading.toLocaleString('pt-BR')} km</div>}
                  </div>
                </div>
              ) : (
                <EmptyLink text="Sem veículo vinculado" onClick={closed || mech ? undefined : () => setEditing(true)} />
              )}
            </div>}

            {/* Venda de balcão: resumo no lugar da linha do tempo do serviço */}
            {isSale && (
              <div className="card">
                <div className="text-[10px] font-bold text-ofc-text-3 uppercase tracking-widest mb-3">Resumo da venda</div>
                <div className="space-y-2 text-sm">
                  <div className="flex justify-between"><span className="text-ofc-text-3">Vendida em</span><span>{fmtDateTime(os.created_at)}</span></div>
                  <div className="flex justify-between"><span className="text-ofc-text-3">Itens</span><span>{items.length}</span></div>
                  <div className="flex justify-between"><span className="text-ofc-text-3">Total</span><strong>{fmtBRL(os.price)}</strong></div>
                  <div className="flex justify-between">
                    <span className="text-ofc-text-3">Pagamento</span>
                    <span className={os.paid_at ? 'text-ofc-success font-semibold' : 'text-ofc-warning font-semibold'}>
                      {os.status === 'cancelled' ? '—' : os.paid_at ? `Pago ${fmtDateTime(os.paid_at)}` : `falta ${fmtBRL(osOpenAmount)}`}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* Recomendado para o futuro (base da reativação de clientes) */}
            {os.customer_id && !isSale && !mech && (
              <Recommendations workshopId={os.workshop_id} customerId={os.customer_id}
                vehicleId={os.vehicle_id} osId={os.id} refreshKey={recVer}
                onAddToOs={closed ? undefined : async r => {
                  // Nome do item e o valor enviado ao cliente no orçamento do check-up
                  const q = await recommendationQuote(r);
                  setFromRec({ id: r.id, description: q.name, price: q.price });
                  setAddingItem(true);
                }} />
            )}

            {/* Orçamento original (importado do papel) */}
            {paperUrl && !mech && (
              <a href={paperUrl} target="_blank" rel="noopener noreferrer" className="card block hover:shadow-md transition">
                <div className="text-[10px] font-bold text-ofc-text-3 uppercase tracking-widest mb-2">Orçamento original</div>
                <img src={paperUrl} alt="Orçamento em papel" className="w-full max-h-48 object-cover rounded-lg" />
                <div className="inline-flex items-center gap-1 text-ofc-caption text-ofc-text font-semibold mt-2">Abrir foto<ArrowRight className="w-3.5 h-3.5" aria-hidden /></div>
              </a>
            )}

            {/* Linha do tempo */}
            {!isSale && <div className="card">
              <div className="text-[10px] font-bold text-ofc-text-3 uppercase tracking-widest mb-3">Linha do tempo</div>
              <ol className="space-y-3">
                {os.scheduled_at && <Step label="Agendada para" value={fmtDateTime(os.scheduled_at)} done />}
                {/* Todas as etapas sempre visíveis: feitas em verde, próximas em cinza */}
                <Step label="Aberta" value={fmtDateTime(os.created_at)} done />
                <Step label="Aguardando aprovação"
                  value={os.approval_requested_at ? fmtDateTime(os.approval_requested_at) : os.approved_at ? 'aprovado direto' : '—'}
                  done={!!os.approval_requested_at || !!os.approved_at || os.status === 'awaiting_approval'}
                  current={os.status === 'awaiting_approval'} />
                <Step label={`Aprovado${os.approval_channel ? ` (${APPROVAL_CHANNELS.find(c => c.value === os.approval_channel)?.label.toLowerCase() ?? os.approval_channel})` : ''}`}
                  value={os.approved_at ? fmtDateTime(os.approved_at) : '—'}
                  done={!!os.approved_at} current={os.status === 'approved'} />
                <Step label="Iniciado" value={os.started_at ? fmtDateTime(os.started_at) : '—'}
                  done={!!os.started_at} current={os.status === 'in_progress' && !openPause(os.pauses)} />
                {/* Pausas (ex.: aguardando peça) */}
                {[...(os.pauses ?? [])].sort((a, b) => a.started_at.localeCompare(b.started_at)).map(p => (
                  <li key={p.id} className="flex items-start gap-3 pl-5 text-xs">
                    <span className={p.ended_at ? 'text-ofc-text-3' : 'text-ofc-warning font-semibold'}>
                      {p.reason} · {fmtDateTime(p.started_at)}
                      {p.ended_at
                        ? ` até ${fmtDateTime(p.ended_at)} (${fmtDur(Math.round((new Date(p.ended_at).getTime() - new Date(p.started_at).getTime()) / 60000))})`
                        : ' · parado agora'}
                    </span>
                  </li>
                ))}
                {os.status === 'cancelled' ? (
                  <Step label={os.quote_status === 'declined' ? 'Não aprovado' : 'Cancelada'} value="—" done />
                ) : (
                  <Step label="Concluído" value={os.completed_at ? fmtDateTime(os.completed_at) : '—'}
                    done={!!os.completed_at} />
                )}
              </ol>
              {dur !== null && os.status === 'completed' && (
                <div className="mt-3 pt-3 border-t border-ofc-line text-xs text-ofc-text-3">
                  Tempo trabalhado (sem pausas): <strong className="text-ofc-text">{fmtDur(dur)}</strong>
                </div>
              )}
            </div>}
          </div>
        </div>
      </div>

      {approvalOpen && (
        <SendWhatsAppModal phone={os.customer?.phone} customerId={os.customer_id} customerName={os.customer?.full_name}
          title="Enviar orçamento para aprovação" sectorKind="comercial"
          messages={[{ key: 'approval', label: 'Orçamento', text: whatsappText('approval') }]}
          onSent={() => { if (os.status === 'open') changeStatus('awaiting_approval', { skipConfirm: true }); }}
          onClose={() => setApprovalOpen(false)} />
      )}

      {waOpen && (
        <SendWhatsAppModal phone={os.customer?.phone} customerId={os.customer_id} customerName={os.customer?.full_name}
          messages={isSale
            ? [{ key: 'recibo', label: 'Comprovante', text: saleReceiptText() }]
            : [
                ...(os.status === 'open' || os.status === 'awaiting_approval' ? [{ key: 'approval', label: 'Orçamento', text: whatsappText('approval') }] : []),
                { key: 'summary', label: 'Resumo', text: whatsappText('summary') },
                ...(os.status !== 'open' && os.status !== 'awaiting_approval' ? [{ key: 'approval', label: 'Orçamento', text: whatsappText('approval') }] : []),
              ]}
          onClose={() => setWaOpen(false)} />
      )}

      {scheduling && (
        <ScheduleOsModal shopName={currentWorkshop?.business_name ?? 'oficina'}
          os={{ id: os.id, workshop_id: os.workshop_id, title: os.title, scheduled_at: os.scheduled_at ?? null,
                customer: os.customer ?? null, vehicle: os.vehicle ?? null }}
          onClose={() => setScheduling(false)} onSaved={load} />
      )}

      {addingItem && (
        <AddItemModal osId={os.id} workshopId={os.workshop_id} position={items.length} team={team} osMechanicId={os.workshop_mechanic_id}
          initialDescription={fromRec?.description ?? ''} initialPrice={fromRec?.price ?? null}
          onAdded={async () => {
            if (fromRec) await supabase.from('service_recommendations').update({ status: 'done' }).eq('id', fromRec.id);
            setRecVer(n => n + 1); // a recomendação sai do card na hora
          }}
          onClose={() => { setAddingItem(false); setFromRec(null); }} onSaved={load} />
      )}

      {splitting && (
        <ResponsiblesModal osId={os.id} osNumber={os.number ?? null} items={items} team={team} osMechanicId={os.workshop_mechanic_id}
          onPlatform={() => setSettingResp('platform')} onClose={() => setSplitting(false)} onSaved={load} />
      )}

      {settingResp && (
        <ResponsibleModal wid={os.workshop_id} team={team} current={settingResp === 'platform' ? PLATFORM : responsibleOf(os)}
          os={{ id: os.id, number: os.number ?? null, title: os.title, vehicle: os.vehicle ?? null }}
          allowCall={!closed && canOpen('/oficina/dashboard')}
          onClose={() => setSettingResp(false)} onSaved={load} />
      )}

      {publishing && (
        <CallMechanicModal wid={os.workshop_id}
          os={{ id: os.id, number: os.number ?? null, title: os.title, vehicle: os.vehicle ?? null }}
          onClose={() => setPublishing(false)} />
      )}

      {editing && currentWorkshop && (
        <OsEditModal
          os={os}
          workshopId={os.workshop_id}
          onClose={() => setEditing(false)}
          onSaved={() => { setEditing(false); load(); }}
        />
      )}
    </WorkshopLayout>
  );
}

/** Formulário "Cliente voltou": causa (pode definir depois) + relato */
/* ─── Mecânico: o que fazer na OS, sem valores ─────────────── */
function MechanicItems({ items }: { items: ServiceOrderItem[] }) {
  const labor = items.filter(i => i.kind === 'labor');
  const parts = items.filter(i => i.kind !== 'labor');
  const row = (i: ServiceOrderItem) => (
    <li key={i.id} className="px-5 py-2.5 flex items-start gap-3 text-sm">
      <span className="text-ofc-text flex-1 min-w-0">{i.description}</span>
      {Number(i.quantity) !== 1 && <span className="text-ofc-text-3 shrink-0">× {Number(i.quantity).toLocaleString('pt-BR')}</span>}
    </li>
  );
  return (
    <div className="card !p-0 overflow-hidden">
      <div className="px-5 pt-4 pb-2 font-bold text-ofc-text">O que fazer nesta OS</div>
      {items.length === 0 ? (
        <p className="px-5 pb-4 text-sm text-ofc-text-3">Nenhum serviço lançado ainda — fale com o gestor.</p>
      ) : (
        <>
          {labor.length > 0 && <>
            <div className="px-5 pt-2 text-[10px] font-bold uppercase tracking-widest text-ofc-text-3">Serviços</div>
            <ul className="divide-y divide-ofc-line">{labor.map(row)}</ul>
          </>}
          {parts.length > 0 && <>
            <div className="px-5 pt-3 text-[10px] font-bold uppercase tracking-widest text-ofc-text-3">Peças</div>
            <ul className="divide-y divide-ofc-line pb-2">{parts.map(row)}</ul>
          </>}
        </>
      )}
    </div>
  );
}

function ReworkForm({ busy, mechanicName, onCancel, onSubmit }: {
  busy: boolean; mechanicName: string | null;
  onCancel: () => void; onSubmit: (cause: ReworkCause | null, notes: string) => void;
}) {
  const [cause, setCause] = useState<ReworkCause | null>(null);
  const [notes, setNotes] = useState('');
  return (
    <div className="mt-3 bg-ofc-danger-soft border border-ofc-danger/30 rounded-ofc p-3 space-y-2.5">
      <div className="text-sm font-semibold text-ofc-danger">O cliente voltou com problema neste serviço?</div>
      <p className="text-xs text-ofc-text-2">
        Abrimos uma OS de retorno ligada a esta{mechanicName ? `, atribuída a ${mechanicName}` : ''}. É isso que mede a qualidade de cada mecânico no relatório de desempenho.
      </p>
      <div className="flex flex-wrap gap-1.5">
        {REWORK_CAUSES.map(c => (
          <button key={c.value} type="button" onClick={() => setCause(cause === c.value ? null : c.value)}
            className={`text-xs px-2.5 py-1 rounded-lg border font-medium transition ${
              cause === c.value ? 'bg-ofc-danger text-white border-ofc-danger/30' : 'bg-ofc-surface border-ofc-danger/30 hover:bg-ofc-danger-soft text-ofc-text-2'}`}>
            {c.label}
          </button>
        ))}
        <span className="text-[11px] text-ofc-text-3 self-center">{cause ? '' : 'Não sabe ainda? Pode definir depois de avaliar.'}</span>
      </div>
      <textarea className="input text-sm" rows={2} placeholder="O que o cliente relatou? (ex.: barulho voltou na roda dianteira)"
        value={notes} onChange={e => setNotes(e.target.value)} />
      <div className="flex gap-2">
        <button onClick={() => onSubmit(cause, notes)} disabled={busy} className={BTN}>Abrir OS de retorno</button>
        <button onClick={onCancel} className="btn-ghost text-sm !py-2">Cancelar</button>
      </div>
    </div>
  );
}

/** Barra de etapas: Aberta → Aguardando aprovação → Aprovada → Em andamento → Concluída */
const FLOW: { key: OsStatus; label: string }[] = [
  { key: 'open',              label: 'Aberta' },
  { key: 'awaiting_approval', label: 'Aguardando aprovação' },
  { key: 'approved',          label: 'Aprovada' },
  { key: 'in_progress',       label: 'Em andamento' },
  { key: 'completed',         label: 'Concluída' },
];

function FlowSteps({ os }: { os: { status: OsStatus; quote_status?: string | null } }) {
  if (os.status === 'cancelled') {
    return (
      <div className={cx('mt-4 flex items-center gap-2 text-ofc-body font-semibold rounded-ofc px-3 py-2', os.quote_status === 'declined' ? 'bg-ofc-warning-soft text-ofc-warning' : 'bg-ofc-muted text-ofc-text-2')}>
        <Ban className="w-4 h-4 shrink-0" aria-hidden />{os.quote_status === 'declined' ? 'Orçamento não aprovado pelo cliente' : 'OS cancelada'}
      </div>
    );
  }
  const current = FLOW.findIndex(s => s.key === os.status);
  return (
    <ol className="mt-4 flex items-center gap-1 overflow-x-auto pb-1">
      {FLOW.map((s, i) => {
        const done = i < current, active = i === current;
        return (
          <li key={s.key} className="flex items-center gap-1 shrink-0">
            <span className={`flex items-center gap-1.5 text-xs font-semibold rounded-full px-2.5 py-1 ${
              active ? 'bg-ofc-navy text-white' : done ? 'bg-ofc-success-soft text-ofc-success' : 'bg-ofc-muted text-ofc-text-3'}`}>
              {done ? <Check className="w-3.5 h-3.5" aria-hidden /> : <span className="tabular-nums">{i + 1}</span>}{s.label}
            </span>
            {i < FLOW.length - 1 && <span className={`w-4 h-px ${done ? 'bg-ofc-success' : 'bg-ofc-line'}`} />}
          </li>
        );
      })}
    </ol>
  );
}

/** Etapa da linha do tempo: feita (verde), atual (marinho) ou próxima (cinza) */
function Step({ label, value, done, current = false }: { label: string; value: string; done: boolean; current?: boolean }) {
  const dot = current ? 'bg-ofc-navy ring-4 ring-ofc-navy/15' : done ? 'bg-ofc-success' : 'bg-ofc-line';
  const text = current ? 'text-ofc-text font-semibold' : done ? 'text-ofc-text-2 font-medium' : 'text-ofc-text-3';
  return (
    <li className="flex items-start gap-3">
      <span className={`mt-1 h-2.5 w-2.5 rounded-full shrink-0 ${dot}`} />
      <div className="flex-1 flex justify-between gap-2 text-sm">
        <span className={text}>{label}{current && <span className="ml-1.5 text-[10px] uppercase tracking-wider">· agora</span>}</span>
        <span className={done || current ? 'text-ofc-text-2' : 'text-ofc-text-3'}>{value}</span>
      </div>
    </li>
  );
}

function EmptyLink({ text, onClick }: { text: string; onClick?: () => void }) {
  return (
    <div className="text-sm text-ofc-text-3">
      {text}
      {onClick && <button onClick={onClick} className="block mt-1 text-ofc-info font-semibold hover:underline">+ Adicionar</button>}
    </div>
  );
}

/** Responsável por serviço (quando os serviços estão divididos entre equipe e plataforma) */
function ServiceSplit({ items, team, osMechanic }: {
  items: ServiceOrderItem[]; team: { id: string; name: string }[]; osMechanic: string | null;
}) {
  const name = new Map(team.map(m => [m.id, m.name]));
  const laborIds = new Set(items.filter(i => i.kind === 'labor').map(i => i.id));
  const linked = (id: string) => items.filter(i => i.kind === 'part' && i.used_in_item_id === id);
  const hasParts = items.some(i => i.kind === 'part' && !(i.used_in_item_id && laborIds.has(i.used_in_item_id)));
  return (
    <div className="space-y-1.5 text-sm">
      {items.filter(i => i.kind === 'labor').map(i => (
        <div key={i.id} className="flex justify-between gap-3">
          <span className="text-ofc-text-2 truncate">
            {i.description}
            {linked(i.id).length > 0 && <span className="text-ofc-text-3"> + {linked(i.id).map(p => p.description).join(', ')}</span>}
          </span>
          <span className="font-semibold text-ofc-text shrink-0">
            {i.executor === 'platform' ? 'Plataforma'
              : (i.workshop_mechanic_id && name.get(i.workshop_mechanic_id)) || osMechanic || <span className="text-ofc-warning">a definir</span>}
          </span>
        </div>
      ))}
      {hasParts && (
        <div className="text-[11px] text-ofc-text-3 pt-1">Peças sem serviço ligado: comissão do responsável geral.</div>
      )}
    </div>
  );
}

/** Escolher a data da conclusão: hoje, a data em que a OS foi aberta (ex.: data da nota) ou outra */
function ConcludeAt({ createdAt, busy, onCancel, onConfirm }: {
  createdAt: string; busy: boolean; onCancel: () => void; onConfirm: (iso: string) => void;
}) {
  const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const today = ymd(new Date());
  const original = ymd(new Date(createdAt));
  const [day, setDay] = useState(original < today ? original : today);
  const br = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString('pt-BR');
  // Hoje = agora; outro dia = meio-dia daquele dia (mesmo padrão das notas importadas)
  const iso = () => (day === today ? new Date() : new Date(`${day}T12:00:00`)).toISOString();
  return (
    <div className="mt-4 rounded-ofc-card border-2 border-ofc-success/30 bg-ofc-success-soft p-4">
      <div className="font-semibold text-sm">Concluir OS — quando o serviço foi concluído?</div>
      <p className="text-[11px] text-ofc-text-3 mt-0.5">Faturamento, comissão e relatórios contam nessa data.</p>
      <div className="flex flex-wrap items-center gap-2 mt-3">
        {original < today && (
          <button type="button" onClick={() => setDay(original)}
            className={`text-xs font-semibold px-3 py-1.5 rounded-full border ${day === original ? 'bg-ofc-navy text-white border-ofc-navy' : 'bg-ofc-surface border-ofc-line'}`}>
            {br(original)} (abertura)
          </button>
        )}
        <button type="button" onClick={() => setDay(today)}
          className={`text-xs font-semibold px-3 py-1.5 rounded-full border ${day === today ? 'bg-ofc-navy text-white border-ofc-navy' : 'bg-ofc-surface border-ofc-line'}`}>
          Hoje
        </button>
        <input type="date" className="input !py-1.5 !text-xs !w-auto" max={today} value={day} onChange={e => e.target.value && setDay(e.target.value)} />
      </div>
      <div className="flex gap-2 mt-4">
        <button onClick={onCancel} className={SEC}>Cancelar</button>
        <button onClick={() => onConfirm(iso())} disabled={busy || day > today} className={BTN}>
          <Check className="w-4 h-4" aria-hidden />Concluir em {day === today ? 'hoje' : br(day)}
        </button>
      </div>
    </div>
  );
}

type MoreItem = { icon: LucideIcon; label: string; onClick: () => void; danger?: boolean; mobileOnly?: boolean };

/** "Mais ações": no computador abre embaixo do botão; no celular sobe como painel por cima da barra inferior */
function MoreActions({ items }: { items: MoreItem[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);
  if (!items.length) return null;
  return (
    <div className="relative" ref={ref}>
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} className={SEC}>Mais ações<ChevronDown className="w-4 h-4" aria-hidden /></button>
      {open && (
        <>
          <div className="fixed inset-0 z-40 bg-ofc-navy/40 lg:hidden" onClick={() => setOpen(false)} />
          <div className="fixed inset-x-0 bottom-0 z-50 rounded-t-2xl pb-[env(safe-area-inset-bottom)] lg:absolute lg:inset-x-auto lg:bottom-auto lg:left-0 lg:top-full lg:mt-1 lg:w-72 lg:rounded-ofc bg-ofc-surface shadow-ofc-pop border border-ofc-line py-1">
            {items.map(i => (
              <button key={i.label} type="button" onClick={() => { setOpen(false); i.onClick(); }}
                className={`${i.mobileOnly ? 'lg:!hidden' : ''} w-full flex items-center gap-2.5 text-left px-4 py-3 lg:py-2.5 text-sm hover:bg-ofc-muted/60 ${
                  i.danger ? 'text-ofc-danger border-t border-ofc-line' : 'text-ofc-text-2'}`}>
                <i.icon className="w-4 h-4 shrink-0" aria-hidden />{i.label}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
