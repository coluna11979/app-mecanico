import { CircleCheck as LcCircleCheck, CreditCard as LcCreditCard, TriangleAlert as LcTriangleAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { getSetting } from '@/lib/settings';
import { getPublicStripeConfig } from '@/lib/stripeConfig';
import { formatBRL } from '@/lib/payment';
import NextpayPayment from '@/components/payment/NextpayPayment';
import WalletFeeOption from '@/components/wallet/WalletFeeOption';

interface PendingFees {
  total: number;
  count_jobs: number;
  job_ids: string[];
}

/** Evento global disparado quando as multas pendentes mudam (ex.: foram pagas) */
const PENDING_FEES_CHANGED = 'pending-fees-changed';

/** Avisa banner e bloqueio que as multas mudaram (ex.: cancelamento com multa) — sem recarregar a página */
export const notifyPendingFeesChanged = () => window.dispatchEvent(new Event(PENDING_FEES_CHANGED));

interface Props {
  workshopId: string | null;
  /** Disparado quando o usuário efetivamente paga as multas pendentes */
  onPaid?: () => void;
}

/**
 * Banner permanente no Dashboard da oficina que aparece quando há multas
 * pendentes de cancelamento. Bloqueia ações como publicar nova demanda
 * até que as multas sejam pagas. Paga pela Stripe ou pela NextPay, conforme
 * Configurações → Pagamentos (payment_gateway).
 *
 * Use em conjunto com `usePendingFees` pra controlar o botão "+ Nova demanda".
 */
export function PendingFeesBanner({ workshopId, onPaid }: Props) {
  const [pending, setPending] = useState<PendingFees | null>(null);
  const [open, setOpen]       = useState(false);

  const loadPending = async () => {
    if (!workshopId) { setPending(null); return; }
    const { data } = await supabase.functions.invoke('pay-cancellation-fees', {
      body: { workshop_id: workshopId, action: 'check' },
    });
    if (data && data.total > 0) setPending(data as PendingFees);
    else setPending(null);
  };

  useEffect(() => {
    loadPending();
    // Cancelamento com multa (ou pagamento) em outro ponto da tela: aparece/some na hora
    window.addEventListener(PENDING_FEES_CHANGED, loadPending);
    return () => window.removeEventListener(PENDING_FEES_CHANGED, loadPending);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workshopId]);

  if (!pending || pending.total <= 0) return null;

  return (
    <>
      <div className="bg-gradient-to-r from-alert-50 to-pending-50 border-2 border-ofc-danger/30 rounded-ofc-card p-4 mb-6 flex items-start gap-3">
        <LcTriangleAlert className="w-7 h-7 shrink-0 animate-pulse text-ofc-text-2" aria-hidden />
        <div className="flex-1 min-w-0">
          <h3 className="font-bold text-ofc-danger">
            Multa pendente: R$ {formatBRL(pending.total)}
          </h3>
          <p className="text-sm text-ofc-text-2 mt-1 leading-relaxed">
            Você tem {pending.count_jobs === 1 ? '1 cancelamento' : `${pending.count_jobs} cancelamentos`} com multa em aberto.
            Para publicar demandas ou contratar mecânicos, é necessário quitar.
          </p>
          <button
            onClick={() => setOpen(true)}
            className="btn-primary text-sm mt-3"
          >
            Pagar multa agora
          </button>
        </div>
      </div>

      {open && (
        <PayFeeModal
          workshopId={workshopId!}
          pending={pending}
          onClose={() => setOpen(false)}
          onPaid={() => {
            setOpen(false);
            setPending(null);
            onPaid?.();
            notifyPendingFeesChanged();
          }}
        />
      )}
    </>
  );
}

/**
 * Hook helper: retorna se a oficina está bloqueada de criar novas demandas
 * por causa de multas pendentes. Use isso no botão "+ Nova demanda".
 */
export function usePendingFees(workshopId: string | null) {
  const [hasPending, setHasPending] = useState(false);

  useEffect(() => {
    if (!workshopId) { setHasPending(false); return; }
    let alive = true;
    const check = () => {
      supabase.functions.invoke('pay-cancellation-fees', {
        body: { workshop_id: workshopId, action: 'check' },
      }).then(({ data }) => {
        if (alive) setHasPending(!!data && data.total > 0);
      });
    };
    check();
    // Reconsulta quando a multa é paga pelo banner (sem precisar recarregar a página)
    window.addEventListener(PENDING_FEES_CHANGED, check);
    return () => { alive = false; window.removeEventListener(PENDING_FEES_CHANGED, check); };
  }, [workshopId]);

  return hasPending;
}

/* ──────────────── Modal de pagamento da multa ──────────────── */

type FeeModalProps = { workshopId: string; pending: PendingFees; onClose: () => void; onPaid: () => void };

/** Escolhe o gateway (Configurações → Pagamentos) */
function PayFeeModal(props: FeeModalProps) {
  const [cfg, setCfg] = useState<{ gateway: 'stripe' | 'nextpay'; passthrough: boolean; percent: number } | null>(null);
  useEffect(() => {
    Promise.all([
      getSetting('payment_gateway', 'stripe'),
      getSetting('card_fee_passthrough', 'false'),
      getSetting('card_fee_percent', '4.20'),
    ]).then(([g, pass, pct]) => setCfg({
      gateway: g.trim() === 'nextpay' ? 'nextpay' : 'stripe',
      passthrough: pass.trim() === 'true',
      percent: Number(pct.replace(',', '.')) || 0,
    }));
  }, []);
  if (!cfg) return null;
  if (cfg.gateway === 'nextpay') return <NextpayFeeModal {...props} passthrough={cfg.passthrough} percent={cfg.percent} />;
  return <StripeFeeModal {...props} />;
}

/** Multa pela NextPay: PIX (recomendado) ou cartão no checkout. A baixa vem do webhook;
 *  aqui só reconsulta as multas em aberto até zerarem. */
function NextpayFeeModal({ workshopId, pending, onClose, onPaid, passthrough, percent }: FeeModalProps & { passthrough: boolean; percent: number }) {
  const [paid, setPaid] = useState(false);

  useEffect(() => {
    if (paid) return;
    const check = async () => {
      if (document.hidden) return;
      const { data } = await supabase.functions.invoke('pay-cancellation-fees', {
        body: { workshop_id: workshopId, action: 'check' },
      });
      if (data && !(data.total > 0)) { setPaid(true); setTimeout(onPaid, 1500); }
    };
    const t = setInterval(check, 5000);
    return () => clearInterval(t);
  }, [workshopId, paid, onPaid]);

  return (
    <div className="fixed inset-0 bg-ofc-navy/85 grid place-items-end sm:place-items-center p-0 sm:p-4 z-[60]" onClick={() => !paid && onClose()}>
      <div onClick={e => e.stopPropagation()} className="bg-ofc-surface w-full sm:max-w-md rounded-t-3xl sm:rounded-ofc-card p-6 space-y-4 shadow-ofc-pop max-h-[95vh] overflow-y-auto">
        <div className="flex items-start gap-3">
          <LcCreditCard className="w-7 h-7 shrink-0 text-ofc-text-2" aria-hidden />
          <div className="flex-1">
            <h3 className="text-xl font-bold text-ofc-text">Pagar multa de cancelamento</h3>
            <p className="text-sm text-ofc-text-2 mt-1">
              {pending.count_jobs === 1 ? '1 cancelamento com multa em aberto' : `${pending.count_jobs} cancelamentos com multa em aberto`}
            </p>
          </div>
          {!paid && <button onClick={onClose} className="text-ofc-text-3 hover:text-ofc-text-2 text-2xl leading-none" aria-label="Fechar">×</button>}
        </div>

        <div className="bg-ofc-danger-soft border border-ofc-danger/30 rounded-ofc-card px-4 py-3 text-center">
          <div className="text-xs text-ofc-danger uppercase tracking-widest font-bold">Total a pagar</div>
          <div className="text-3xl font-bold font-display text-ofc-danger mt-1">R$ {formatBRL(pending.total)}</div>
        </div>

        {paid ? (
          <div className="bg-ofc-success/10 rounded-ofc-card p-6 text-center">
            <LcCircleCheck className="w-10 h-10 mx-auto text-ofc-text-2" aria-hidden />
            <p className="text-lg font-bold text-ofc-success mt-2">Multa quitada!</p>
            <p className="text-sm text-ofc-success mt-1">Agora você pode publicar novas demandas.</p>
          </div>
        ) : (
          <>
            <WalletFeeOption workshopId={workshopId} amount={pending.total}
              onPaid={() => { setPaid(true); setTimeout(onPaid, 1500); }} />
            <NextpayPayment request={{ fn: 'nextpay-fee-charge', body: { workshop_id: workshopId } }}
              service={pending.total} feePassthrough={passthrough} feePercent={percent} />
          </>
        )}
      </div>
    </div>
  );
}

function StripeFeeModal({
  workshopId, pending, onClose, onPaid,
}: {
  workshopId: string;
  pending: PendingFees;
  onClose: () => void;
  onPaid: () => void;
}) {
  const [stripe, setStripe]           = useState<any>(null);
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [loading, setLoading]         = useState(true);
  const [processing, setProcessing]   = useState(false);
  const [success, setSuccess]         = useState(false);
  const [error, setError]             = useState<string | null>(null);
  const cardDivRef = useRef<HTMLDivElement>(null);
  const cardElRef  = useRef<any>(null);

  // Carrega Stripe.js
  useEffect(() => {
    (async () => {
      const cfg = await getPublicStripeConfig();
      const envKey = import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY as string;
      const key = cfg.publishable_key || envKey || await getSetting('stripe_publishable_key', '');
      if (!key) return;
      const { loadStripe } = await import('@stripe/stripe-js');
      const s = await loadStripe(key);
      setStripe(s);
    })();
  }, []);

  // Cria PaymentIntent
  useEffect(() => {
    (async () => {
      const { data, error } = await supabase.functions.invoke('pay-cancellation-fees', {
        body: { workshop_id: workshopId, action: 'create_payment_intent' },
      });
      if (error || data?.error) {
        setError(data?.error ?? error?.message ?? 'Erro ao preparar pagamento');
        setLoading(false);
        return;
      }
      setClientSecret(data?.client_secret ?? null);
      setLoading(false);
    })();
  }, [workshopId]);

  // Monta Card Element
  useEffect(() => {
    if (!stripe || !clientSecret || cardElRef.current) return;
    const tryMount = () => {
      if (!cardDivRef.current) { requestAnimationFrame(tryMount); return; }
      const el = stripe.elements().create('card', {
        hidePostalCode: true,
        style: {
          base: { fontSize: '16px', fontFamily: 'system-ui, sans-serif', color: '#111827' },
          invalid: { color: '#ef4444' },
        },
      });
      el.mount(cardDivRef.current);
      cardElRef.current = el;
    };
    requestAnimationFrame(tryMount);
  }, [stripe, clientSecret]);

  async function pay() {
    if (!stripe || !cardElRef.current || !clientSecret) return;
    setProcessing(true);
    setError(null);

    const { error, paymentIntent } = await stripe.confirmCardPayment(clientSecret, {
      payment_method: { card: cardElRef.current },
    });

    if (error) {
      setError(error.message ?? 'Erro no pagamento.');
      setProcessing(false);
      return;
    }

    if (paymentIntent?.status === 'succeeded') {
      // Marca como pago via edge function (webhook tb fará isso, mas aceleramos)
      await supabase.functions.invoke('pay-cancellation-fees', {
        body: { workshop_id: workshopId, action: 'mark_paid' },
      });
      setSuccess(true);
      setProcessing(false);
      setTimeout(onPaid, 1500);
    }
  }

  return (
    <div className="fixed inset-0 bg-ofc-navy/85 grid place-items-center p-4 z-[60]" onClick={() => !processing && onClose()}>
      <div onClick={e => e.stopPropagation()} className="bg-ofc-surface rounded-ofc-card max-w-md w-full p-6 space-y-4 shadow-ofc-pop">
        <div className="flex items-start gap-3">
          <LcCreditCard className="w-7 h-7 shrink-0 text-ofc-text-2" aria-hidden />
          <div className="flex-1">
            <h3 className="text-xl font-bold text-ofc-text">Pagar multa de cancelamento</h3>
            <p className="text-sm text-ofc-text-2 mt-1">
              {pending.count_jobs === 1
                ? '1 cancelamento com multa em aberto'
                : `${pending.count_jobs} cancelamentos com multa em aberto`}
            </p>
          </div>
        </div>

        <div className="bg-ofc-danger-soft border border-ofc-danger/30 rounded-ofc-card px-4 py-3 text-center">
          <div className="text-xs text-ofc-danger uppercase tracking-widest font-bold">Total a pagar</div>
          <div className="text-3xl font-bold font-display text-ofc-danger mt-1">
            R$ {formatBRL(pending.total)}
          </div>
        </div>

        {success ? (
          <div className="bg-ofc-success/10 rounded-ofc-card p-6 text-center">
            <LcCircleCheck className="w-10 h-10 mx-auto text-ofc-text-2" aria-hidden />
            <p className="text-lg font-bold text-ofc-success mt-2">Multa quitada!</p>
            <p className="text-sm text-ofc-success mt-1">Agora você pode publicar novas demandas.</p>
          </div>
        ) : (
          <>
            <div>
              <label className="text-xs font-bold text-ofc-text-3 uppercase tracking-widest mb-2 block">
                Dados do cartão
              </label>
              <div className="relative">
                <div
                  ref={cardDivRef}
                  className="border border-ofc-line-strong rounded-ofc px-4 py-3.5 bg-ofc-surface min-h-[52px]"
                />
                {(loading || !cardElRef.current) && (
                  <div className="absolute inset-0 bg-ofc-surface/95 rounded-ofc flex items-center justify-center gap-2 pointer-events-none">
                    <div className="h-4 w-4 rounded-full border-2 border-ofc-primary/40 border-t-transparent animate-spin" />
                    <p className="text-sm text-ofc-text-3">Preparando…</p>
                  </div>
                )}
              </div>
            </div>

            {error && (
              <div className="text-sm text-ofc-danger bg-ofc-danger-soft rounded-lg px-3 py-2">
                {error}
              </div>
            )}

            <div className="flex gap-2">
              <button
                onClick={onClose}
                disabled={processing}
                className="btn-ghost flex-1"
              >
                Voltar
              </button>
              <button
                onClick={pay}
                disabled={processing || loading}
                className="btn-primary flex-[2] disabled:opacity-50"
              >
                {processing ? 'Processando…' : `Pagar R$ ${pending.total.toFixed(2)}`}
              </button>
            </div>

            <p className="text-[11px] text-ofc-text-3 text-center">
              Pagamento seguro processado pela Stripe
            </p>
          </>
        )}
      </div>
    </div>
  );
}
