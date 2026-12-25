import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { formatBRL } from '@/lib/payment';
import { getSetting } from '@/lib/settings';

type Method = 'pix' | 'card';
type ChargeResult = {
  method: Method; total: number; card_fee: number;
  pix_code?: string; expires_at?: string | null; payment_url?: string | null;
  error?: string;
};

/**
 * Pagamento pela NextPay (gateway = nextpay em Configurações): serviço da demanda, multa de cancelamento
 * ou depósito na carteira.
 * PIX em primeiro ("cai na hora"); cartão abre o checkout seguro da NextPay em outra aba.
 * Só mostra os meios ligados em Admin → Configurações → Pagamentos (pay_pix_enabled / pay_card_enabled).
 * Quem dá baixa é o webhook (jobs.pix_paid_at / cancellation_fee_paid_at) — quem usa este componente
 * fecha a tela sozinho quando o pagamento cai.
 */
export default function NextpayPayment({ request, service, feePassthrough, feePercent }: {
  /** Função que gera a cobrança e o corpo (sem o método): nextpay-charge { job_id }, nextpay-fee-charge { workshop_id }
   *  ou wallet-deposit { workshop_id, amount } */
  request: { fn: 'nextpay-charge' | 'nextpay-fee-charge' | 'wallet-deposit'; body: Record<string, unknown> };
  /** Valor a pagar sem taxa do cartão (serviço fechado ou total das multas) */
  service: number;
  /** Cobrar a taxa do cartão da oficina (senão: "por nossa conta no lançamento") */
  feePassthrough: boolean;
  feePercent: number;
}) {
  const [enabled, setEnabled] = useState<Record<Method, boolean> | null>(null);
  const [method, setMethod] = useState<Method>('pix');
  const [results, setResults] = useState<Partial<Record<Method, ChargeResult>>>({});
  const [loading, setLoading] = useState<Method | null>(null);
  const [copied, setCopied] = useState(false);

  const current = results[method];

  async function load(m: Method, force = false) {
    if (loading || (!force && results[m] && !results[m]!.error)) return;
    setLoading(m);
    const { data, error } = await supabase.functions.invoke(request.fn, { body: { ...request.body, method: m } });
    let res = data as ChargeResult | null;
    if (error) {
      // Erro HTTP: a função devolve { error } no corpo
      const body = await (error as { context?: Response }).context?.json?.().catch(() => null);
      res = { method: m, total: service, card_fee: 0, error: body?.error ?? 'Não foi possível gerar o pagamento. Tente de novo.' };
    }
    setResults(r => ({ ...r, [m]: res ?? { method: m, total: service, card_fee: 0, error: 'Sem resposta. Tente de novo.' } }));
    setLoading(null);
  }

  // Meios ligados no admin; começa no PIX, ou no cartão se o PIX estiver desligado
  useEffect(() => {
    Promise.all([getSetting('pay_pix_enabled', 'true'), getSetting('pay_card_enabled', 'true')]).then(([p, c]) => {
      const on = { pix: p.trim() !== 'false', card: c.trim() !== 'false' };
      setEnabled(on);
      if (!on.pix && on.card) setMethod('card');
    });
  }, []);

  // Gera o pagamento do método escolhido (o do cartão já fica pronto para abrir com um toque)
  useEffect(() => { if (enabled?.[method]) load(method); }, [method, enabled]); // eslint-disable-line react-hooks/exhaustive-deps

  function copy() {
    if (!current?.pix_code) return;
    navigator.clipboard.writeText(current.pix_code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  }

  const cardTotal = feePassthrough ? Math.round((service / (1 - feePercent / 100)) * 100) / 100 : service;
  const pctLabel = String(feePercent).replace('.', ',');
  const what = request.fn === 'nextpay-fee-charge' ? 'Multa' : request.fn === 'wallet-deposit' ? 'Depósito' : 'Serviço';

  const option = (m: Method, title: string, sub: string, badge?: string) => (
    <button type="button" onClick={() => setMethod(m)}
      className={`w-full text-left rounded-ofc-card border-2 px-4 py-3 min-h-[56px] transition touch-manipulation ${
        method === m ? 'border-ofc-primary/40 bg-ofc-primary-soft' : 'border-ofc-line bg-ofc-surface hover:border-ofc-line-strong'}`}>
      <div className="flex items-center gap-2">
        <span className={`h-4 w-4 rounded-full border-2 shrink-0 ${method === m ? 'border-ofc-primary/40 bg-ofc-primary shadow-[inset_0_0_0_2px_white]' : 'border-ofc-line-strong'}`} />
        <span className="font-bold text-ofc-text">{title}</span>
        {badge && <span className="text-[10px] font-bold uppercase tracking-wider bg-ofc-success-soft text-ofc-success rounded-full px-2 py-0.5">{badge}</span>}
      </div>
      <div className="text-xs text-ofc-text-3 mt-0.5 pl-6">{sub}</div>
    </button>
  );

  const spinner = (text: string) => (
    <div className="flex flex-col items-center gap-3 py-6">
      <div className="h-10 w-10 rounded-full border-4 border-ofc-primary/40 border-t-transparent animate-spin" />
      <p className="text-sm text-ofc-text-3">{text}</p>
    </div>
  );

  const failed = (m: Method) => (
    <div className="bg-ofc-danger-soft rounded-ofc-card p-4 text-center space-y-2">
      <p className="text-sm text-ofc-danger">{results[m]?.error}</p>
      <button onClick={() => load(m, true)} className="btn-secondary !py-2 text-sm">Tentar de novo</button>
    </div>
  );

  const waiting = (
    <div className="flex items-center justify-center gap-2 text-xs text-ofc-text-3">
      <span className="h-2 w-2 rounded-full bg-ofc-primary animate-pulse" />
      Aguardando o pagamento — a tela atualiza sozinha.
    </div>
  );

  if (!enabled) return spinner('Carregando formas de pagamento…');
  if (!enabled.pix && !enabled.card) {
    return (
      <div className="bg-ofc-muted/60 rounded-ofc-card p-4 text-center text-sm text-ofc-text-2">
        Pagamento online indisponível no momento. Fale com o suporte do MecânicoApp.
      </div>
    );
  }
  const both = enabled.pix && enabled.card;

  return (
    <div className="space-y-3">
      <div className="space-y-2">
        {enabled.pix && option('pix', 'PIX', 'Cai na hora, sem taxa', both ? 'Recomendado' : undefined)}
        {enabled.card && option('card', 'Cartão de crédito', feePassthrough
          ? `À vista · taxa do cartão de ${pctLabel}% · total R$ ${formatBRL(cardTotal)}`
          : 'À vista · taxa do cartão por nossa conta no lançamento')}
      </div>

      {method === 'pix' && enabled.pix && (
        loading === 'pix' ? spinner('Gerando o PIX…')
        : current?.error ? failed('pix')
        : current?.pix_code ? (
          <div className="space-y-3">
            <div className="bg-ofc-muted/60 rounded-ofc-card p-4 space-y-2">
              <div className="text-xs text-ofc-text-3 uppercase tracking-widest font-bold">PIX Copia e Cola</div>
              <div className="bg-ofc-surface border border-ofc-line rounded-ofc px-3 py-2">
                <p className="text-[11px] text-ofc-text-2 font-mono break-all leading-relaxed line-clamp-3">{current.pix_code}</p>
              </div>
              <button onClick={copy} className="btn-primary w-full !py-3 touch-manipulation">
                {copied ? 'Copiado!' : 'Copiar código PIX'}
              </button>
              {current.payment_url && (
                <a href={current.payment_url} target="_blank" rel="noopener noreferrer"
                  className="block text-center text-sm font-semibold text-ofc-info hover:underline py-1">
                  Ver QR Code para ler com o celular
                </a>
              )}
            </div>
            {current.expires_at && (
              <p className="text-xs text-ofc-text-3 text-center">
                ⏱ Vale até {new Date(current.expires_at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
              </p>
            )}
            {waiting}
          </div>
        ) : null
      )}

      {method === 'card' && enabled.card && (
        loading === 'card' ? spinner('Preparando o pagamento seguro…')
        : current?.error ? failed('card')
        : current?.payment_url ? (
          <div className="space-y-3">
            {feePassthrough ? (
              <div className="bg-ofc-muted/60 rounded-ofc-card p-4 text-sm space-y-1">
                <div className="flex justify-between"><span className="text-ofc-text-2">{what}</span><span className="font-semibold">R$ {formatBRL(service)}</span></div>
                <div className="flex justify-between"><span className="text-ofc-text-2">Taxa do cartão ({pctLabel}%)</span><span className="font-semibold">R$ {formatBRL(current.card_fee)}</span></div>
                <div className="flex justify-between border-t border-ofc-line pt-1 mt-1"><span className="font-bold">Total no cartão</span><span className="font-bold">R$ {formatBRL(current.total)}</span></div>
                {enabled.pix && <p className="text-[11px] text-ofc-text-3 pt-1">No PIX você paga só R$ {formatBRL(service)}.</p>}
              </div>
            ) : (
              <div className="bg-ofc-success/10 rounded-ofc-card px-4 py-3 text-center">
                <p className="text-sm font-semibold text-ofc-success">Taxa do cartão por nossa conta no lançamento</p>
                <p className="text-xs text-ofc-success mt-0.5">{`Você paga só o valor ${what === 'Multa' ? 'da multa' : what === 'Depósito' ? 'do depósito' : 'do serviço'}.`}</p>
              </div>
            )}
            <a href={current.payment_url} target="_blank" rel="noopener noreferrer"
              className="btn-primary w-full touch-manipulation text-center block">
              Pagar R$ {formatBRL(current.total)} com cartão
            </a>
            <p className="text-[11px] text-ofc-text-3 text-center">
              Abre a página segura de pagamento em outra aba. Depois de pagar, volte aqui.
            </p>
            {waiting}
          </div>
        ) : null
      )}
    </div>
  );
}
