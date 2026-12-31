import { Phone as LcPhone } from 'lucide-react';
import { Ban as LcBan, Bell as LcBell, Check as LcCheck, CircleCheck as LcCircleCheck } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useParams, useLocation, useNavigate } from 'react-router-dom';
import MapView from '@/components/maps/MapView';
import { ChatBox } from '@/components/chat/ChatBox';
import { supabase } from '@/lib/supabase';
import { MECHANIC_PUBLIC_COLS } from '@/lib/mechanicCols';
import { getSetting } from '@/lib/settings';
import { getPublicStripeConfig } from '@/lib/stripeConfig';
import { useMechanicLive } from '@/hooks/useMechanicLive';
import { useMessages } from '@/hooks/useMessages';
import { attachAutoUnlock } from '@/lib/alertSound';
import { useAuth } from '@/contexts/AuthContext';
import type { Job, Mechanic, Profile, Workshop } from '@/types/database';
import { formatBRL, pricingLabel } from '@/lib/payment';
import NextpayPayment from '@/components/payment/NextpayPayment';
import { arrivalDeadline, formatDeadline, freeCancelUntil, isAdvanceScheduled, isArrivalLate } from '@/lib/arrivalDeadline';
import WalletPayOption from '@/components/wallet/WalletPayOption';
import { CustomerChargeCard } from '@/components/marketplace/CustomerCharge';

const SUPABASE_URL      = import.meta.env.VITE_SUPABASE_URL as string;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

type Step     = { label: string; done: boolean; active: boolean };
type Tab      = 'progresso' | 'chat';
type PayMethod = 'card' | 'pix';

/* Haversine ETA */
function distKm(lat1: number, lng1: number, lat2: number, lng2: number) {
  const R = 6371;
  const dLat = (lat2 - lat1) * (Math.PI / 180);
  const dLng = (lng2 - lng1) * (Math.PI / 180);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * (Math.PI / 180)) *
    Math.cos(lat2 * (Math.PI / 180)) *
    Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
function etaLabel(km: number) {
  const mins = Math.round((km / 30) * 60);
  if (mins < 1)  return 'Chegando!';
  if (mins < 60) return `~${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `~${h}h${m > 0 ? ` ${m}min` : ''}`;
}

export default function WorkshopTracking() {
  const { id } = useParams();
  const [job, setJob]               = useState<Job | null>(null);
  const [shop, setShop]             = useState<Workshop | null>(null);
  const [mech, setMech]             = useState<(Mechanic & { profile: Profile }) | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [tab, setTab]               = useState<Tab>('progresso');

  /* Gateway do pagamento (Configurações → payment_gateway) e taxa do cartão */
  const [gateway, setGateway]       = useState<'stripe' | 'nextpay' | null>(null);
  const [feeCfg, setFeeCfg]         = useState({ passthrough: false, percent: 4.2 });

  /* Método de pagamento: cartão (padrão) ou PIX */
  const [payMethod, setPayMethod]   = useState<PayMethod>('card');

  /* Stripe PIX */
  const [pixLoading, setPixLoading] = useState(false);
  const [pixCode, setPixCode]       = useState<string | null>(null);
  const [pixQrUrl, setPixQrUrl]     = useState<string | null>(null);
  const [pixExpires, setPixExpires] = useState<string | null>(null);
  const [copied, setCopied]         = useState(false);

  /* Stripe Cartão */
  const [stripe, setStripe]             = useState<any>(null);
  const [cardSecret, setCardSecret]     = useState<string | null>(null);
  const [cardElReady, setCardElReady]   = useState(false);
  const [cardLoading, setCardLoading]   = useState(false);
  const [cardProcessing, setCardProcessing] = useState(false);
  const [cardError, setCardError]       = useState<string | null>(null);
  const [cardSuccess, setCardSuccess]   = useState(false);
  const cardDivRef  = useRef<HTMLDivElement>(null);
  const cardElRef   = useRef<any>(null);

  /* Misc */
  const [rating, setRating]         = useState(0);
  const [ratingNote, setRatingNote] = useState('');
  const [hovered, setHovered]       = useState(0);
  const [routeCoords, setRouteCoords] = useState<[number, number][] | null>(null);
  const [sheetOpen, setSheetOpen]   = useState(false);
  const [toast, setToast]           = useState<string | null>(null);
  const lastRouteFetch = useRef<{ lat: number; lng: number } | null>(null);
  const prevStatusRef  = useRef<string | null>(null);

  /* Cancelamento */
  const [cancelOpen, setCancelOpen]     = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelling, setCancelling]     = useState(false);
  const [cancelError, setCancelError]   = useState<string | null>(null);

  /* ── Chat — subscription vive aqui (fora de qualquer condicional) ── */
  const { user } = useAuth();
  const messages    = useMessages(id, user?.id);
  const [chatSeen, setChatSeen] = useState(0);
  // Mensagens não lidas: só conta quando a aba chat não está visível
  const chatUnread  = (tab !== 'chat' || !sheetOpen) ? Math.max(0, messages.length - chatSeen) : 0;

  /* Destrava áudio na primeira interação do usuário */
  useEffect(() => { attachAutoUnlock(); }, []);

  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(null), 6000);
  }

  useEffect(() => {
    (async () => {
      const [g, pass, pct] = await Promise.all([
        getSetting('payment_gateway', 'stripe'),
        getSetting('card_fee_passthrough', 'false'),
        getSetting('card_fee_percent', '4.20'),
      ]);
      setGateway(g.trim() === 'nextpay' ? 'nextpay' : 'stripe');
      setFeeCfg({ passthrough: pass.trim() === 'true', percent: Number(pct.replace(',', '.')) || 0 });
    })();
  }, []);

  /* Carrega Stripe.js — tenta env var primeiro, depois app_settings */
  useEffect(() => {
    if (gateway !== 'stripe') return;
    (async () => {
      const cfg = await getPublicStripeConfig();
      const envKey = import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY as string;
      const key = cfg.publishable_key || envKey || await getSetting('stripe_publishable_key', '');
      if (!key) return;
      const { loadStripe } = await import('@stripe/stripe-js');
      const s = await loadStripe(key);
      setStripe(s);
    })();
  }, [gateway]);

  useEffect(() => { if (id) load(); }, [id]);

  async function load() {
    const { data: j } = await supabase.from('jobs').select('*').eq('id', id).maybeSingle();
    setJob(j as Job);
    if (j) {
      const [{ data: w }, { data: m }] = await Promise.all([
        supabase.from('workshops').select('*').eq('id', j.workshop_id).maybeSingle(),
        j.mechanic_id
          ? supabase.from('mechanics').select(`${MECHANIC_PUBLIC_COLS}, profile:profiles!inner(*)`).eq('id', j.mechanic_id).maybeSingle()
          : Promise.resolve({ data: null }),
      ]);
      setShop(w as Workshop);
      setMech(m as never);
    }
  }

  /* Realtime — status do job */
  useEffect(() => {
    if (!id) return;
    const ch = supabase.channel(`job:${id}:oficina`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'jobs', filter: `id=eq.${id}` },
        payload => setJob(payload.new as Job))
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [id]);

  /* Polling fallback — garante atualização mesmo se realtime cair */
  useEffect(() => {
    if (!id) return;
    // A cada 5 s com a aba visível (pausa em segundo plano) e atualiza na hora ao voltar
    const refresh = async () => {
      const { data } = await supabase.from('jobs').select('*').eq('id', id).maybeSingle();
      if (data) setJob(data as Job);
    };
    const poll = setInterval(() => { if (!document.hidden) refresh(); }, 5000);
    const onVisible = () => { if (!document.hidden) refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearInterval(poll); document.removeEventListener('visibilitychange', onVisible); };
  }, [id]);

  /* Detecta mudanças de status e dispara toast.
     ALÉM disso, no PRIMEIRO load abre o sheet automaticamente se há ação pendente
     do usuário (pagamento ou avaliação) — evita o cenário onde a oficina entra na
     tracking depois do mecânico finalizar e não enxerga a UI de avaliação. */
  useEffect(() => {
    if (!job) return;
    const prev = prevStatusRef.current;

    // Primeiro load: detecta ação pendente e abre o sheet
    if (prev === null) {
      const needsAction =
        (job.status === 'completed' && !job.workshop_confirmed_at) ||                  // precisa avaliar
        (!!job.arrived_at && !job.pix_paid_at && job.status === 'assigned');           // precisa pagar
      if (needsAction) {
        setSheetOpen(true);
        setTab('progresso'); // garante que o usuário enxerga a UI de avaliação/pagamento
      }
      prevStatusRef.current = job.status;
      return;
    }

    prevStatusRef.current = job.status;

    if (prev !== 'in_progress' && job.status === 'in_progress') {
      setSheetOpen(true);
      setTab('progresso');
      showToast('Pagamento confirmado! Mecânico iniciando o serviço.');
    }
    if (prev !== 'completed' && job.status === 'completed') {
      setSheetOpen(true);
      setTab('progresso');
      showToast('Mecânico finalizou o serviço! Confirme a conclusão.');
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job?.status, job?.workshop_confirmed_at, job?.arrived_at, job?.pix_paid_at]);

  const live = useMechanicLive(mech?.id ?? null, id);

  /* Remove rota quando mecânico chegou */
  useEffect(() => {
    if (job?.arrived_at || job?.status === 'in_progress' || job?.status === 'completed') {
      setRouteCoords(null);
    }
  }, [job?.arrived_at, job?.status]);

  /* Busca rota Mapbox Directions */
  useEffect(() => {
    if (!live || !shop?.lat || !shop?.lng) return;
    if (job?.arrived_at || job?.status !== 'assigned') return;

    const prev = lastRouteFetch.current;
    if (prev) {
      const dlat = Math.abs(prev.lat - live.lat);
      const dlng = Math.abs(prev.lng - live.lng);
      if (dlat < 0.0003 && dlng < 0.0003) return;
    }
    lastRouteFetch.current = { lat: live.lat, lng: live.lng };

    (async () => {
      try {
        const token = await getSetting('mapbox_token', '');
        if (!token) return;
        const url =
          `https://api.mapbox.com/directions/v5/mapbox/driving/` +
          `${live.lng},${live.lat};${shop.lng},${shop.lat}` +
          `?geometries=geojson&overview=full&steps=false&access_token=${token}`;
        const res  = await fetch(url);
        const data = await res.json();
        const coords = data?.routes?.[0]?.geometry?.coordinates as [number, number][] | undefined;
        if (coords?.length) setRouteCoords(coords);
      } catch { /* silencioso */ }
    })();
  }, [live, shop, job?.arrived_at, job?.status]);

  /* ── PIX ── */
  async function loadPixPayment(jobId: string) {
    if (pixCode || pixLoading) return;
    setPixLoading(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch(`${SUPABASE_URL}/functions/v1/create-pix-payment`, {
        method: 'POST',
        headers: {
          'Content-Type':  'application/json',
          'Authorization': `Bearer ${session?.access_token ?? SUPABASE_ANON_KEY}`,
          'apikey':        SUPABASE_ANON_KEY,
        },
        body: JSON.stringify({ job_id: jobId }),
      });
      const data = await res.json();
      if (data.pix_code) {
        setPixCode(data.pix_code);
        setPixQrUrl(data.qr_url);
        setPixExpires(data.expires_at);
      }
    } catch { /* silencioso */ }
    setPixLoading(false);
  }

  function copyPix() {
    if (!pixCode) return;
    navigator.clipboard.writeText(pixCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  }

  /* ── Cartão ── */
  async function loadCardSecret(jobId: string) {
    if (cardSecret || cardLoading) return;
    setCardLoading(true);
    setCardError(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch(`${SUPABASE_URL}/functions/v1/create-card-payment`, {
        method: 'POST',
        headers: {
          'Content-Type':  'application/json',
          'Authorization': `Bearer ${session?.access_token ?? SUPABASE_ANON_KEY}`,
          'apikey':        SUPABASE_ANON_KEY,
        },
        body: JSON.stringify({ job_id: jobId }),
      });
      const data = await res.json();
      if (data.client_secret) setCardSecret(data.client_secret);
      else setCardError(data.error ?? 'Erro ao preparar pagamento');
    } catch {
      setCardError('Erro de conexão. Tente novamente.');
    }
    setCardLoading(false);
  }

  /* Calcula se o modal de pagamento deve aparecer (precisa estar acima dos useEffects que dependem dele) */
  const cap          = (job?.price_per_hour ?? 0) * (job?.max_hours ?? 1);
  const showPixModal = !!job?.arrived_at && !job?.pix_paid_at && job?.status === 'assigned';

  /* ── Análise pré-cancelamento ── */
  const cancellation = (() => {
    if (!job) return null;
    if (job.status === 'completed' || job.status === 'cancelled') {
      return { allowed: false, reason: 'Demanda já encerrada.' };
    }
    if (job.pix_paid_at && job.status === 'assigned') {
      // Pagou: o mecânico inicia. Problema depois disso é com o suporte (aviso na tela)
      return { allowed: false, reason: 'Pagamento já feito.' };
    }
    if (job.status === 'in_progress') {
      return {
        allowed: false,
        reason: 'Serviço em andamento. Use o cancelamento bilateral em acordo com o mecânico (em breve).',
      };
    }
    const FEE_PCT = 0.30;
    const fee = Number((cap * FEE_PCT).toFixed(2));

    // Sem mecânico
    if (!job.mechanic_id || job.status === 'open') {
      return { allowed: true, scenario: 'open' as const, fee: 0, refund: 0,
        title: 'Cancelar demanda', message: 'Demanda ainda não foi aceita por um mecânico. Cancelamento sem custo.' };
    }
    // Mecânico aceitou, não chegou
    if (job.status === 'assigned' && !job.arrived_at) {
      const freeUntil = freeCancelUntil(job);
      const scheduled = isAdvanceScheduled(job);
      if (Date.now() <= freeUntil.getTime()) {
        return { allowed: true, scenario: 'tolerance' as const, fee: 0, refund: 0,
          title: 'Cancelar sem multa',
          message: scheduled
            ? `Demanda agendada: cancelando até ${formatDeadline(freeUntil)} (2h antes do horário) não há multa.`
            : 'Mecânico aceitou há menos de 5 minutos — cancelamento sem multa.' };
      }
      if (isArrivalLate(job)) {
        return { allowed: true, scenario: 'late_arrival' as const, fee: 0, refund: 0,
          title: 'Cancelar sem multa — mecânico atrasado',
          message: `O mecânico não chegou até ${formatDeadline(arrivalDeadline(job)!)}, o prazo de chegada. Você pode cancelar sem multa.` };
      }
      return { allowed: true, scenario: 'after_tolerance' as const, fee, refund: 0,
        title: `Cancelar com multa de R$ ${fee.toFixed(2)}`,
        message: `${scheduled ? 'Falta menos de 2h para o horário marcado.' : 'Mecânico aceitou há mais de 5 min.'} Multa de 30% (R$ ${fee.toFixed(2)}) ficará registrada como pendente.` };
    }
    // Chegou, não pago
    if (job.arrived_at && !job.pix_paid_at) {
      return { allowed: true, scenario: 'arrived_unpaid' as const, fee, refund: 0,
        title: `Cancelar com multa de R$ ${fee.toFixed(2)}`,
        message: `Mecânico já chegou. Multa de 30% (R$ ${fee.toFixed(2)}) ficará registrada como pendente.` };
    }
    return { allowed: false, reason: 'Estado inválido pra cancelamento.' };
  })();

  // Veio do alerta de chegada em "Cancelar com multa": abre o cancelamento em vez de deixar só a tela de pagar
  const routerLocation = useLocation();
  const routerNavigate = useNavigate();
  const wantsCancel = !!(routerLocation.state as { openCancel?: boolean } | null)?.openCancel;
  useEffect(() => {
    if (!wantsCancel || !cancellation) return;
    if (cancellation.allowed) { setCancelOpen(true); setCancelReason(''); setCancelError(null); }
    routerNavigate(routerLocation.pathname, { replace: true, state: null });
  }, [wantsCancel, cancellation?.allowed]); // eslint-disable-line react-hooks/exhaustive-deps

  async function cancelJob() {
    if (!job || !cancelReason.trim() || !cancellation?.allowed) return;
    setCancelling(true);
    setCancelError(null);
    try {
      const { data, error } = await supabase.functions.invoke('cancel-job', {
        body: {
          job_id: job.id,
          reason: cancelReason.trim(),
          cancelled_by: 'workshop',
        },
      });
      if (error || data?.error) {
        setCancelError(data?.error ?? error?.message ?? 'Erro ao cancelar');
        setCancelling(false);
        return;
      }
      setCancelling(false);
      setCancelOpen(false);
      // Realtime + polling vão atualizar o estado
    } catch (e: any) {
      setCancelError(e?.message ?? 'Erro de conexão');
      setCancelling(false);
    }
  }

  /* Monta o Stripe Card Element. O div agora está SEMPRE visível (sem display:none),
     então o Stripe consegue montar o iframe corretamente. */
  useEffect(() => {
    if (!stripe || !cardSecret || cardElRef.current) return;
    if (payMethod !== 'card') return; // só monta se a aba ativa for cartão
    if (!showPixModal) return;        // só monta se o modal está aberto

    let cancelled = false;

    const tryMount = () => {
      if (cancelled || cardElRef.current) return;
      if (!cardDivRef.current) {
        // Div ainda não no DOM — tenta de novo no próximo frame
        requestAnimationFrame(tryMount);
        return;
      }
      const elements = stripe.elements();
      const el = elements.create('card', {
        hidePostalCode: true,
        style: {
          base: {
            fontSize: '16px',
            fontFamily: 'system-ui, -apple-system, sans-serif',
            color: '#111827',
            '::placeholder': { color: '#9ca3af' },
            iconColor: '#6b7280',
          },
          invalid: { color: '#ef4444', iconColor: '#ef4444' },
        },
      });
      el.mount(cardDivRef.current);
      el.on('ready', () => { if (!cancelled) setCardElReady(true); });
      cardElRef.current = el;
    };

    // requestAnimationFrame garante que o React já comitou o DOM antes de montar
    requestAnimationFrame(tryMount);

    return () => {
      cancelled = true;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stripe, cardSecret, payMethod, showPixModal]);

  /* Cleanup: desmonta o Stripe Element quando o modal fecha */
  useEffect(() => {
    if (!showPixModal && cardElRef.current) {
      try { cardElRef.current.unmount(); } catch { /* ignora */ }
      cardElRef.current = null;
      setCardElReady(false);
    }
  }, [showPixModal]);

  async function payWithCard() {
    if (!stripe || !cardElRef.current || !cardSecret) return;
    setCardProcessing(true);
    setCardError(null);
    const { error, paymentIntent } = await stripe.confirmCardPayment(cardSecret, {
      payment_method: { card: cardElRef.current },
    });
    if (error) {
      setCardError(error.message ?? 'Erro no pagamento. Verifique os dados do cartão.');
      setCardProcessing(false);
    } else if (paymentIntent?.status === 'succeeded') {
      setCardSuccess(true);
      setCardProcessing(false);
    }
  }

  /* Dispara carregamento conforme método selecionado */
  useEffect(() => {
    if (!showPixModal || !job?.id || gateway !== 'stripe') return;
    if (payMethod === 'card') loadCardSecret(job.id);
    if (payMethod === 'pix')  loadPixPayment(job.id);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showPixModal, job?.id, payMethod, gateway]);

  /** Confirma a conclusão do serviço (sem rating obrigatório) */
  async function confirmJob() {
    if (!job) return;
    setConfirming(true);
    await supabase.from('jobs').update({
      workshop_confirmed_at: new Date().toISOString(),
    }).eq('id', job.id);
    setConfirming(false);
  }

  /** Envia a avaliação do mecânico (opcional, feita depois) */
  async function submitRating() {
    if (!job || rating === 0) return;
    setConfirming(true);
    await supabase.from('jobs').update({
      mechanic_rating:      rating,
      mechanic_rating_note: ratingNote.trim() || null,
    }).eq('id', job.id);
    setConfirming(false);
    setRating(0);
    setRatingNote('');
  }

  const steps: Step[] = (() => {
    const s = job?.status ?? 'open';
    const arrived = !!job?.arrived_at;
    const pixPaid = !!job?.pix_paid_at;
    const started = !!job?.started_at;
    return [
      { label: 'Contratado',          done: true,                                                    active: false },
      { label: 'A caminho',           done: arrived || ['in_progress','completed'].includes(s),       active: s === 'assigned' && !arrived },
      { label: 'Chegou — pagamento',  done: pixPaid,                                                 active: arrived && !pixPaid },
      { label: 'Aguardando início',   done: started || s === 'completed',                            active: pixPaid && !started && s === 'assigned' },
      { label: 'Em serviço',          done: s === 'completed',                                        active: s === 'in_progress' },
      { label: 'Aguardando confirmação', done: !!job?.workshop_confirmed_at,                          active: s === 'completed' && !job?.workshop_confirmed_at },
    ];
  })();

  /* ETA */
  const km = live && shop?.lat && shop?.lng
    ? distKm(live.lat, live.lng, shop.lat, shop.lng)
    : null;
  const eta = km !== null && !job?.arrived_at && job?.status === 'assigned' ? etaLabel(km) : null;

  /* Centro dinâmico */
  const mapCenter: [number, number] =
    live && shop?.lat && shop?.lng
      ? [(live.lat + shop.lat) / 2, (live.lng + shop.lng) / 2]
      : shop?.lat && shop?.lng
        ? [shop.lat, shop.lng]
        : live
          ? [live.lat, live.lng]
          : [-23.55, -46.63];

  const mapZoom = km !== null && km > 5 ? 11 : km !== null && km > 2 ? 12 : 13;

  /* ── RENDER ── */
  return (
    <div className="ofc ofc-os">
    <div className="fixed inset-0 flex flex-col bg-ofc-navy">

      {/* ── Toast de notificação ── */}
      {toast && (
        <div className="absolute top-16 left-1/2 -translate-x-1/2 z-50 bg-ofc-primary text-ofc-on-primary text-sm font-semibold px-5 py-3 rounded-ofc-card shadow-ofc-pop max-w-xs text-center">
          {toast}
        </div>
      )}

      {/* ── Top bar ── */}
      <div className="absolute top-0 left-0 right-0 z-10 flex items-center justify-between gap-2 p-3">
        <Link
          to="/oficina/dashboard"
          className="bg-ofc-surface/90 backdrop-blur rounded-full px-4 py-2 text-sm font-semibold text-ofc-text shadow"
        >
          ← Voltar
        </Link>

        <div className="flex-1 min-w-0 mx-2">
          <div className="bg-ofc-surface/90 backdrop-blur rounded-ofc-card px-3 py-1.5 shadow text-center truncate">
            <span className="text-sm font-bold text-ofc-text truncate">{job?.title ?? 'Carregando…'}</span>
          </div>
        </div>

        {eta && (
          <div className="bg-ofc-navy/90 backdrop-blur border border-steel-700 rounded-ofc-card px-3 py-1.5 text-center shadow-ofc-pop shrink-0">
            <div className="text-[9px] text-ofc-info font-bold uppercase tracking-wider">ETA</div>
            <div className="text-lg font-bold text-white leading-none">{eta}</div>
            {km !== null && <div className="text-[10px] text-ofc-text-3">{km.toFixed(1)} km</div>}
          </div>
        )}
      </div>

      {/* ── Sem posição do mecânico (ou posição velha): explica em vez de mostrar o mapa vazio ── */}
      {job?.status === 'assigned' && job.en_route_at && !job.arrived_at && (() => {
        const ageMin = live ? Math.floor((Date.now() - new Date(live.at).getTime()) / 60000) : null;
        if (ageMin !== null && ageMin < 3) return null;
        return (
          <div className="absolute top-16 left-3 right-3 z-10 flex justify-center pointer-events-none">
            <div className="pointer-events-auto w-full max-w-md bg-ofc-surface/95 backdrop-blur rounded-ofc-card shadow-ofc-pop ring-1 ring-steel-200 px-4 py-3 flex items-center gap-3">
              <span className="h-2.5 w-2.5 rounded-full bg-ofc-warning animate-pulse-soft shrink-0" />
              <div className="flex-1 min-w-0">
                <div className="text-sm font-bold text-ofc-text">
                  {ageMin === null ? 'Aguardando a localização do mecânico' : `Última posição de ${ageMin} min atrás`}
                </div>
                <div className="text-xs text-ofc-text-3 leading-snug">
                  {ageMin === null
                    ? 'Ela aparece aqui quando ele abre o app com o GPS ligado.'
                    : 'O app dele pode estar fechado ou sem sinal.'}
                </div>
              </div>
              {mech?.profile.phone && (
                <a href={`tel:${mech.profile.phone}`} className="shrink-0 h-9 px-3 rounded-lg bg-ofc-navy text-white text-xs font-semibold grid place-items-center">
                  Ligar
                </a>
              )}
            </div>
          </div>
        );
      })()}

      {/* ── Mapa ── */}
      <div className="flex-1">
        <MapView
          center={mapCenter}
          zoom={mapZoom}
          followMechanic={false}
          liveMechanic={live ? { lat: live.lat, lng: live.lng } : undefined}
          routeCoords={routeCoords ?? undefined}
          markers={shop?.lat && shop?.lng
            ? [{ id: 'shop', lat: shop.lat, lng: shop.lng, label: '🏭', color: '#0B1117' }]
            : []}
          styleUrl="mapbox://styles/mapbox/streets-v12"
        />
      </div>

      {/* ── Painel inferior (bottom sheet) ── */}
      <div className="bg-ofc-surface border-t border-ofc-line shadow-ofc-pop z-10">

        <button
          onClick={() => {
            setSheetOpen(o => {
              const next = !o;
              if (next && tab === 'chat') setChatSeen(messages.length);
              return next;
            });
          }}
          className="w-full flex flex-col items-center pt-2 pb-1 touch-manipulation"
          aria-label="Expandir painel"
        >
          <div className="w-10 h-1 rounded-full bg-steel-300 mb-2" />
          <div className="flex items-center justify-between w-full px-4 pb-2">
            {mech ? (
              <div className="flex items-center gap-2 min-w-0">
                <div className="h-9 w-9 rounded-full bg-ofc-primary grid place-items-center text-ofc-on-primary font-bold text-sm shrink-0">
                  {mech.profile.full_name.charAt(0)}
                </div>
                <div className="min-w-0">
                  <div className="font-bold text-sm truncate">{mech.profile.full_name}</div>
                  <div className="text-xs text-ofc-text-3">★ {mech.rating.toFixed(1)} · {mech.total_jobs} jobs</div>
                </div>
              </div>
            ) : (
              <div className="text-sm font-semibold text-ofc-text-2">{job?.title ?? 'Carregando…'}</div>
            )}

            <div className="flex items-center gap-2 shrink-0 ml-2">
              {mech?.profile.phone && (
                <a href={`tel:${mech.profile.phone}`}
                  className="h-9 w-9 rounded-full bg-ofc-muted grid place-items-center text-lg"
                  onClick={e => e.stopPropagation()}>
                  <LcPhone className="w-4 h-4" aria-hidden />
                </a>
              )}
              <span className="text-ofc-text-3 text-lg">{sheetOpen ? '▼' : '▲'}</span>
            </div>
          </div>
        </button>

        {sheetOpen && (
          <div className="px-4 pb-4 space-y-4 max-h-[60vh] overflow-y-auto">

            {job && (
              <div className="flex items-center justify-between text-sm py-2 border-b border-ofc-line">
                <span className="text-ofc-text-3">{pricingLabel(job)}</span>
                <span className="font-bold text-ofc-success">R$ {formatBRL(cap)} fechado</span>
              </div>
            )}

            {live && (
              <div className="text-xs text-ofc-text-3 text-right -mt-2">
                Pos. atualizada {new Date(live.at).toLocaleTimeString('pt-BR')}
              </div>
            )}

            <div className="flex gap-1 bg-ofc-muted rounded-ofc p-1">
              {(['progresso', 'chat'] as Tab[]).map(t => (
                <button
                  key={t}
                  onClick={() => {
                    setTab(t);
                    if (t === 'chat') setChatSeen(messages.length);
                  }}
                  className={`relative flex-1 rounded-lg py-1.5 text-sm font-semibold capitalize transition touch-manipulation ${
                    tab === t ? 'bg-ofc-surface shadow text-ofc-text' : 'text-ofc-text-3 hover:text-ofc-text-2'
                  }`}
                >
                  {t === 'chat' ? 'Chat' : 'Progresso'}
                  {t === 'chat' && chatUnread > 0 && (
                    <span className="absolute -top-1 -right-1 h-5 w-5 rounded-full bg-ofc-primary text-ofc-on-primary text-[10px] font-bold grid place-items-center leading-none">
                      {chatUnread > 9 ? '9+' : chatUnread}
                    </span>
                  )}
                </button>
              ))}
            </div>

            {tab === 'progresso' ? (
              <div className="space-y-3">
                {steps.map((s, i) => (
                  <div key={i} className="flex items-center gap-3">
                    <div className={`h-7 w-7 rounded-full grid place-items-center text-xs font-bold shrink-0 ${
                      s.done   ? 'bg-ofc-success text-white' :
                      s.active ? 'bg-ofc-primary text-ofc-on-primary animate-pulse-soft' :
                                 'bg-ofc-line text-ofc-text-3'
                    }`}>
                      {s.done ? <LcCheck className="w-3.5 h-3.5" aria-hidden /> : i + 1}
                    </div>
                    <div className={`text-sm font-semibold ${
                      s.active ? 'text-ofc-info' : s.done ? 'text-ofc-text-2' : 'text-ofc-text-3'
                    }`}>
                      {s.label}
                    </div>
                  </div>
                ))}

                {/* Step 1 — Confirmação simples (sem rating obrigatório) */}
                {job?.status === 'completed' && !job.workshop_confirmed_at && (
                  <div className="pt-3 border-t border-ofc-line space-y-3">
                    <div className="bg-ofc-success/10 rounded-ofc px-3 py-2 text-sm text-ofc-success font-semibold flex items-center justify-between">
                      <span>Mecânico finalizou o serviço</span>
                      {job.actual_hours != null && (
                        <span className="text-xs text-ofc-success font-normal">
                          ⏱ {job.actual_hours}h reais
                        </span>
                      )}
                    </div>
                    <p className="text-sm text-ofc-text-2 leading-relaxed">
                      Confirme que o serviço foi concluído. Você poderá avaliar o mecânico depois, no seu tempo.
                    </p>
                    <button
                      onClick={confirmJob}
                      disabled={confirming}
                      className="btn-primary w-full disabled:opacity-50 touch-manipulation"
                    >
                      {confirming ? '…' : 'Confirmar conclusão'}
                    </button>
                  </div>
                )}

                {/* Quanto a oficina cobrou do cliente (só ela vê) — demanda sem OS; com OS o valor sai da própria OS */}
                {job?.status === 'completed' && job.workshop_confirmed_at && !job.service_order_id && (
                  <CustomerChargeCard workshopId={job.workshop_id} jobId={job.id} paid={Number(job.price)} userId={user?.id} />
                )}

                {/* Step 2 — Avaliação opcional (após confirmação, sem pressa) */}
                {job?.status === 'completed' && job.workshop_confirmed_at && !job.mechanic_rating && (
                  <div className="pt-3 border-t border-ofc-line space-y-3">
                    <div className="flex items-center justify-between">
                      <p className="text-sm font-semibold text-ofc-text-2">Avaliar o mecânico</p>
                      <span className="text-[10px] text-ofc-text-3 uppercase tracking-wider font-bold">opcional</span>
                    </div>
                    <p className="text-xs text-ofc-text-3">
                      Sua avaliação ajuda outros mecânicos e mantém a qualidade da plataforma.
                    </p>
                    <div className="flex gap-1">
                      {[1,2,3,4,5].map(n => (
                        <button key={n} type="button"
                          onMouseEnter={() => setHovered(n)}
                          onMouseLeave={() => setHovered(0)}
                          onClick={() => setRating(n)}
                          className="text-2xl transition hover:scale-110 touch-manipulation">
                          {n <= (hovered || rating) ? '★' : '☆'}
                        </button>
                      ))}
                      {rating > 0 && (
                        <span className="ml-2 text-sm text-ofc-text-3 self-center">
                          {['','Ruim','Regular','Bom','Ótimo','Excelente'][rating]}
                        </span>
                      )}
                    </div>
                    {rating > 0 && (
                      <>
                        <textarea
                          className="input text-sm resize-none"
                          rows={2}
                          placeholder="Comentário (opcional)…"
                          value={ratingNote}
                          onChange={e => setRatingNote(e.target.value)}
                        />
                        <button
                          onClick={submitRating}
                          disabled={confirming}
                          className="btn-primary w-full disabled:opacity-50 touch-manipulation"
                        >
                          {confirming ? '…' : 'Enviar avaliação'}
                        </button>
                      </>
                    )}
                  </div>
                )}

                {/* Step 3 — Avaliação já feita (visualização) */}
                {job?.status === 'completed' && job.mechanic_rating && (
                  <div className="pt-3 border-t border-ofc-line">
                    <div className="text-xs text-ofc-text-3 mb-1">Sua avaliação do mecânico</div>
                    <div className="flex items-center gap-2">
                      <div className="text-ofc-info text-lg">{'★'.repeat(job.mechanic_rating)}{'☆'.repeat(5 - job.mechanic_rating)}</div>
                      <span className="text-sm font-semibold">{['','Ruim','Regular','Bom','Ótimo','Excelente'][job.mechanic_rating]}</span>
                    </div>
                    {job.mechanic_rating_note && <p className="text-xs text-ofc-text-3 mt-1 italic">"{job.mechanic_rating_note}"</p>}
                  </div>
                )}

                {/* Botão Cancelar Demanda */}
                {job?.pix_paid_at && job.status === 'assigned' && (
                  <p className="text-xs text-ofc-text-3 mt-3 leading-relaxed">
                    {/* O e-mail de suporte ainda não recebe mensagens (domínio sem MX): não mostrar até ter caixa */}
                    Pagamento feito: o mecânico já pode iniciar. Algum problema? Fale com a equipe MecânicoApp.
                  </p>
                )}
                {cancellation?.allowed && job?.status !== 'cancelled' && job?.status !== 'completed' && (
                  <div className="pt-3 border-t border-ofc-line">
                    <button
                      onClick={() => { setCancelOpen(true); setCancelReason(''); setCancelError(null); }}
                      className="w-full text-sm text-ofc-danger font-semibold hover:bg-ofc-danger/5 rounded-ofc py-2.5 border border-ofc-danger/30 hover:border-ofc-danger/30 transition"
                    >
                      Cancelar demanda
                    </button>
                  </div>
                )}

                {/* Estado: cancelado */}
                {job?.status === 'cancelled' && (
                  <div className="pt-3 border-t border-ofc-line bg-ofc-muted/60 rounded-ofc p-3 -mx-1">
                    <div className="flex items-center gap-2 text-sm font-bold text-ofc-danger">
                      <LcBan className="w-4 h-4" aria-hidden />
                      <span>Demanda cancelada</span>
                    </div>
                    {job.cancellation_reason && (
                      <p className="text-xs text-ofc-text-2 mt-1 italic">"{job.cancellation_reason}"</p>
                    )}
                    {job.cancellation_fee != null && Number(job.cancellation_fee) > 0 && (
                      <p className="text-xs text-ofc-warning mt-1">
                        Multa registrada: R$ {formatBRL(Number(job.cancellation_fee))}
                      </p>
                    )}
                    {job.cancellation_refund != null && Number(job.cancellation_refund) > 0 && (
                      <p className="text-xs text-ofc-success mt-1">
                        Estorno aplicado: R$ {formatBRL(Number(job.cancellation_refund))}
                      </p>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="h-64">
                {id && (
                  <ChatBox
                    jobId={id}
                    otherName={mech?.profile.full_name ?? 'Mecânico'}
                    messages={messages}
                  />
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* ══════════════════════════════════════════
          Modal de Cancelamento
      ══════════════════════════════════════════ */}
      {cancelOpen && cancellation?.allowed && (
        <div
          className="fixed inset-0 bg-ofc-navy/80 grid place-items-center p-4 z-[60]"
          onClick={() => !cancelling && setCancelOpen(false)}
        >
          <div onClick={e => e.stopPropagation()} className="bg-ofc-surface rounded-ofc-card max-w-md w-full p-6 space-y-4 shadow-ofc-pop">
            <div className="flex items-start gap-3">
              <LcBan className="w-7 h-7 shrink-0 text-ofc-text-2" aria-hidden />
              <div className="flex-1">
                <h3 className="text-xl font-bold text-ofc-text">{cancellation.title}</h3>
                <p className="text-sm text-ofc-text-2 mt-1 leading-relaxed">{cancellation.message}</p>
              </div>
            </div>

            {(cancellation.fee ?? 0) > 0 && (
              <div className="bg-ofc-warning/10 border border-ofc-warning/30 rounded-ofc px-4 py-3 text-sm">
                <div className="flex items-center justify-between">
                  <span className="text-ofc-text-2">Valor original</span>
                  <span className="font-semibold">R$ {formatBRL(cap)}</span>
                </div>
                <div className="flex items-center justify-between text-ofc-danger font-semibold mt-1">
                  <span>Multa de cancelamento (30%)</span>
                  <span>− R$ {formatBRL((cancellation.fee ?? 0))}</span>
                </div>
                {(cancellation.refund ?? 0) > 0 && (
                  <div className="flex items-center justify-between text-ofc-success font-bold mt-2 pt-2 border-t border-ofc-warning/30">
                    <span>Você recebe (estorno)</span>
                    <span>R$ {formatBRL((cancellation.refund ?? 0))}</span>
                  </div>
                )}
              </div>
            )}

            <div>
              <label className="text-xs font-semibold text-ofc-text-3 uppercase tracking-wider mb-1 block">
                Motivo do cancelamento *
              </label>
              <textarea
                className="input text-sm resize-none"
                rows={3}
                placeholder="Ex.: cliente cancelou, engano na publicação, etc."
                value={cancelReason}
                onChange={e => setCancelReason(e.target.value)}
                disabled={cancelling}
                autoFocus
              />
            </div>

            {cancelError && (
              <div className="text-sm text-ofc-danger bg-ofc-danger-soft rounded-lg px-3 py-2">
                {cancelError}
              </div>
            )}

            <div className="flex gap-2 pt-1">
              <button
                onClick={() => setCancelOpen(false)}
                disabled={cancelling}
                className="btn-ghost flex-1"
              >
                Voltar
              </button>
              <button
                onClick={cancelJob}
                disabled={cancelling || !cancelReason.trim()}
                className="btn-ghost flex-1 border border-ofc-danger/30 text-ofc-danger disabled:opacity-50"
              >
                {cancelling ? 'Cancelando…' : 'Confirmar cancelamento'}
              </button>
            </div>

            <p className="text-[11px] text-ofc-text-3 text-center pt-1">
              Cancelamentos repetidos podem afetar a reputação da sua oficina.
            </p>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════
          Modal de Pagamento (aparece quando mecânico chega)
      ══════════════════════════════════════════ */}
      {showPixModal && (
        <div className="fixed inset-0 bg-ofc-navy/85 grid place-items-end sm:place-items-center p-0 sm:p-4 z-50">
          <div className="card w-full sm:max-w-md border-2 border-ofc-primary/40 rounded-t-3xl sm:rounded-ofc-card rounded-b-none sm:rounded-b-2xl max-h-[95vh] overflow-y-auto">

            {/* Header */}
            <div className="text-center pt-2 pb-1">
              <LcBell className="w-9 h-9 mb-2 mx-auto text-ofc-text-2" aria-hidden />
              <h2 className="text-xl font-bold">Mecânico chegou!</h2>
              <p className="text-sm text-ofc-text-3 mt-1">
                {mech?.profile.full_name ?? 'O mecânico'} está aguardando o pagamento para iniciar.
              </p>
            </div>

            {/* Valor */}
            <div className="bg-ofc-primary-soft border border-ofc-primary/40 rounded-ofc-card p-4 text-center">
              <div className="text-xs text-ofc-info uppercase tracking-widest font-bold mb-1">Valor a pagar</div>
              <div className="text-4xl font-bold font-display text-ofc-info">R$ {formatBRL(cap)}</div>
              <div className="text-xs text-ofc-info mt-1">
                Pacote fechado · {job ? pricingLabel(job) : ''}
              </div>
              <div className="text-[11px] text-ofc-text-3 mt-1">
                Valor não muda se o mecânico terminar antes ou levar mais tempo
              </div>
            </div>

            {/* Saldo da carteira (só aparece se a oficina tem saldo) */}
            {job && gateway !== null && (
              <WalletPayOption workshopId={job.workshop_id} jobId={job.id} amount={cap} onPaid={load} />
            )}

            {gateway === null ? (
              <div className="flex justify-center py-6">
                <div className="h-8 w-8 rounded-full border-4 border-ofc-primary/40 border-t-transparent animate-spin" />
              </div>
            ) : gateway === 'nextpay' && job ? (
              <NextpayPayment request={{ fn: 'nextpay-charge', body: { job_id: job.id } }} service={cap} feePassthrough={feeCfg.passthrough} feePercent={feeCfg.percent} />
            ) : (<>
            {/* Abas de método de pagamento */}
            <div className="flex gap-1 bg-ofc-muted rounded-ofc-card p-1">
              <button
                onClick={() => setPayMethod('card')}
                className={`flex-1 rounded-ofc py-2 text-sm font-bold transition ${
                  payMethod === 'card'
                    ? 'bg-ofc-surface shadow text-ofc-text'
                    : 'text-ofc-text-3 hover:text-ofc-text-2'
                }`}
              >
                Cartão
              </button>
              <button
                disabled
                title="PIX em breve — em fase de aprovação no Stripe"
                className="flex-1 rounded-ofc py-2 text-sm font-bold text-ofc-text-3 cursor-not-allowed flex items-center justify-center gap-1.5"
              >
                <span>PIX</span>
                <span className="text-[9px] font-bold uppercase tracking-wider bg-ofc-line text-ofc-text-2 rounded-full px-1.5 py-0.5">
                  Em breve
                </span>
              </button>
            </div>

            {/* ── CARTÃO ── */}
            {payMethod === 'card' && (
              <div className="space-y-4">
                {cardSuccess ? (
                  /* Sucesso */
                  <div className="bg-ofc-success/10 rounded-ofc-card p-6 text-center space-y-2">
                    <LcCircleCheck className="w-10 h-10 mx-auto text-ofc-text-2" aria-hidden />
                    <p className="text-lg font-bold text-ofc-success">Pagamento confirmado!</p>
                    <p className="text-sm text-ofc-success">O serviço já pode ser iniciado.</p>
                  </div>
                ) : (
                  <div className="space-y-4">
                    {/* Container do Stripe Card Element — SEMPRE visível pra não dar mount em display:none */}
                    <div>
                      <label className="text-xs font-bold text-ofc-text-3 uppercase tracking-widest mb-2 block">
                        Dados do cartão
                      </label>
                      <div className="relative">
                        <div
                          ref={cardDivRef}
                          className="border border-ofc-line-strong rounded-ofc px-4 py-3.5 bg-ofc-surface min-h-[52px] focus-within:border-ofc-primary/40 transition"
                        />
                        {/* Overlay de loading por cima — não esconde o div do Stripe */}
                        {(cardLoading || !cardElReady) && (
                          <div className="absolute inset-0 bg-ofc-surface/95 rounded-ofc flex items-center justify-center gap-3 pointer-events-none">
                            <div className="h-5 w-5 rounded-full border-2 border-ofc-primary/40 border-t-transparent animate-spin" />
                            <p className="text-sm text-ofc-text-3">Preparando pagamento seguro…</p>
                          </div>
                        )}
                      </div>
                    </div>

                    {cardError && (
                      <p className="text-sm text-ofc-danger bg-ofc-danger-soft rounded-ofc px-3 py-2">
                        {cardError}
                      </p>
                    )}

                    <button
                      onClick={payWithCard}
                      disabled={cardProcessing || !cardElReady}
                      className="btn-primary w-full disabled:opacity-60 touch-manipulation"
                    >
                      {cardProcessing
                        ? <span className="flex items-center justify-center gap-2">
                            <span className="h-4 w-4 rounded-full border-2 border-white border-t-transparent animate-spin" />
                            Processando…
                          </span>
                        : `Pagar R$ ${cap.toFixed(2)}`
                      }
                    </button>

                    {/* Selo de segurança */}
                    <div className="bg-ofc-muted/60 rounded-ofc px-3 py-2 text-center">
                      <p className="text-[11px] text-ofc-text-3">
                        Pagamento seguro processado pela <strong>Stripe</strong>
                      </p>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* ── PIX ── */}
            {payMethod === 'pix' && (
              <div className="space-y-3">
                {pixLoading ? (
                  <div className="flex flex-col items-center gap-3 py-6">
                    <div className="h-10 w-10 rounded-full border-4 border-ofc-primary/40 border-t-transparent animate-spin" />
                    <p className="text-sm text-ofc-text-3">Gerando PIX seguro…</p>
                  </div>
                ) : pixCode ? (
                  <>
                    {pixQrUrl && (
                      <div className="flex justify-center">
                        <div className="bg-ofc-surface p-3 rounded-ofc-card shadow-sm border border-ofc-line">
                          <img src={pixQrUrl} alt="QR Code PIX" className="w-48 h-48" />
                        </div>
                      </div>
                    )}
                    <div className="bg-ofc-muted/60 rounded-ofc-card p-4 space-y-2">
                      <div className="text-xs text-ofc-text-3 uppercase tracking-widest font-bold">PIX Copia e Cola</div>
                      <div className="bg-ofc-surface border border-ofc-line rounded-ofc px-3 py-2">
                        <p className="text-[11px] text-ofc-text-2 font-mono break-all leading-relaxed line-clamp-3">
                          {pixCode}
                        </p>
                      </div>
                      <button onClick={copyPix} className="btn-primary w-full !py-2.5 touch-manipulation">
                        {copied ? 'Copiado!' : 'Copiar código PIX'}
                      </button>
                    </div>
                    {pixExpires && (
                      <p className="text-xs text-ofc-text-3 text-center">
                        ⏱ Expira em {new Date(pixExpires).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                      </p>
                    )}
                    <div className="bg-ofc-success/10 rounded-ofc-card px-4 py-3 text-center">
                      <p className="text-sm font-semibold text-ofc-success">Pagamento confirmado automaticamente</p>
                      <p className="text-xs text-ofc-success mt-0.5">Assim que o PIX cair, o serviço inicia sozinho.</p>
                    </div>
                  </>
                ) : (
                  <div className="bg-ofc-muted/60 rounded-ofc-card p-4 text-center space-y-2">
                    <p className="text-sm text-ofc-text-2">Não foi possível gerar o QR Code PIX.</p>
                    <p className="text-xs text-ofc-text-3">Ative o PIX no Stripe Dashboard ou use cartão.</p>
                  </div>
                )}
              </div>
            )}
            </>)}

            {/* Sem "depois": o mecânico está esperando. A única outra saída é cancelar, com multa */}
            {cancellation?.allowed && (
              <button type="button"
                onClick={() => { setCancelOpen(true); setCancelReason(''); setCancelError(null); }}
                className="w-full min-h-[44px] text-xs font-semibold text-ofc-text-3 underline underline-offset-2 hover:text-ofc-danger">
                Não vai seguir? Cancelar com multa{(cancellation.fee ?? 0) > 0 ? ` de R$ ${formatBRL(cancellation.fee ?? 0)}` : ''}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
    </div>
  );
}
