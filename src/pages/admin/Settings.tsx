import { useEffect, useState } from 'react';
import AdminLayout from '@/components/layout/AdminLayout';
import { getAllSettings, setSetting, clearSettingsCache } from '@/lib/settings';
import { clearStripeConfigCache } from '@/lib/stripeConfig';
import type { AppSetting } from '@/types/database';

interface FieldDef {
  key: string; label: string; description: string;
  type?: 'text' | 'password' | 'number' | 'toggle' | 'key' | 'choice';
  /** Opções do tipo 'choice' */
  options?: { value: string; label: string }[];
  /** Unidade do tipo 'number' (padrão: %) */
  unit?: string;
  section: string;
}

const FIELDS: FieldDef[] = [
  { key: 'support_email',          label: 'Email de suporte',          description: 'Email exibido para usuários em caso de dúvida.',             section: 'Geral' },
  { key: 'app_public_url',         label: 'URL pública do app',        description: 'Usada nos links dos emails (ex: https://mecanicoapp.com.br).', section: 'Geral' },
  { key: 'maintenance_mode',       label: 'Modo manutenção',           description: 'Bloqueia o acesso de todos os usuários.',   type: 'toggle',   section: 'Geral' },
  { key: 'platform_fee_percent',   label: 'Taxa da plataforma (%)',    description: 'Comissão cobrada do mecânico por job.',     type: 'number',   section: 'Financeiro' },
  { key: 'payment_gateway',        label: 'Quem recebe o pagamento da oficina', description: 'Stripe = cartão pela Stripe (como antes). NextPay = PIX + cartão pela NextGo. Vale na hora para os próximos pagamentos.', type: 'choice', options: [{ value: 'stripe', label: 'Stripe' }, { value: 'nextpay', label: 'NextPay' }], section: 'Pagamentos' },
  { key: 'pay_pix_enabled',        label: 'PIX ligado',                description: 'Desligado, o PIX some das telas de pagamento da oficina (demanda, multa e depósito na carteira) e o servidor recusa. Vale na hora.', type: 'toggle', section: 'Pagamentos' },
  { key: 'pay_card_enabled',       label: 'Cartão de crédito ligado',  description: 'Desligado, o cartão some das telas de pagamento da oficina (demanda, multa e depósito na carteira) e o servidor recusa. Vale na hora.', type: 'toggle', section: 'Pagamentos' },
  { key: 'card_fee_passthrough',   label: 'Cobrar a taxa do cartão da oficina', description: 'Desligado = "taxa do cartão por nossa conta no lançamento". Ligado = a oficina paga serviço + taxa no cartão (PIX continua sem taxa). Só vale com NextPay.', type: 'toggle', section: 'Pagamentos' },
  { key: 'card_fee_percent',       label: 'Taxa do cartão (%)',        description: 'Taxa da NextPay no cartão à vista. Usada para somar a taxa quando a cobrança está ligada.', type: 'number', section: 'Pagamentos' },
  { key: 'wallet_enabled',         label: 'Carteira da oficina ligada', description: 'Liga a Carteira no painel da oficina (depositar saldo pela NextPay e "Pagar com saldo" quando o mecânico chega). Desligada, nada muda para a oficina.', type: 'toggle', section: 'Carteira' },
  { key: 'wallet_min_deposit',     label: 'Depósito mínimo (R$)',      description: 'Menor valor que a oficina pode depositar na carteira.', type: 'number', unit: 'R$', section: 'Carteira' },
  { key: 'wallet_low_balance',     label: 'Aviso de saldo baixo (R$)', description: 'Abaixo deste saldo, o painel da oficina mostra o aviso para depositar.', type: 'number', unit: 'R$', section: 'Carteira' },
  { key: 'stripe_publishable_key', label: 'Chave pública LIVE (pk_live_…)',  description: 'Usada no frontend em modo produção.',  type: 'key',      section: 'Stripe — Produção' },
  { key: 'stripe_secret_key',      label: 'Chave secreta LIVE (sk_live_…)',  description: 'Usada nas Edge Functions em modo produção.', type: 'password', section: 'Stripe — Produção' },
  { key: 'stripe_webhook_secret',  label: 'Webhook secret LIVE (whsec_…)',   description: 'Valida eventos do webhook LIVE.',      type: 'password', section: 'Stripe — Produção' },
  { key: 'stripe_publishable_key_test', label: 'Chave pública TEST (pk_test_…)', description: 'Usada no frontend em modo teste.',  type: 'key',      section: 'Stripe — Teste' },
  { key: 'stripe_secret_key_test',      label: 'Chave secreta TEST (sk_test_…)', description: 'Usada nas Edge Functions em modo teste.', type: 'password', section: 'Stripe — Teste' },
  { key: 'stripe_webhook_secret_test',  label: 'Webhook secret TEST (whsec_…)',  description: 'Valida eventos do webhook TEST.',  type: 'password', section: 'Stripe — Teste' },
  { key: 'nextpay_api_key',        label: 'API Key (npk_…)',          description: 'Gerada pela NextGo. Usada para criar as cobranças (PIX e cartão).', type: 'key', section: 'NextPay' },
  { key: 'nextpay_api_secret',     label: 'API Secret (nps_…)',       description: 'Mostrado uma vez só pela NextGo. Se perder, peça outro a eles e cole aqui.', type: 'password', section: 'NextPay' },
  { key: 'nextpay_webhook_secret', label: 'Segredo do webhook',       description: 'Confere que os avisos de pagamento vieram da NextGo. Tem que ser igual ao cabeçalho x-webhook-secret cadastrado no webhook deles — se trocar aqui, troque lá também.', type: 'password', section: 'NextPay' },
  { key: 'nextpay_api_url',        label: 'Endereço da API',          description: 'Produção: https://api.nextgopay.com · Teste: https://api.stg.nextgopay.com (cada ambiente tem chaves próprias).', section: 'NextPay' },
  { key: 'mapbox_token',           label: 'Token público',             description: 'Usado nos mapas de rastreamento.',         type: 'key',      section: 'Mapas' },
  { key: 'resend_api_key',         label: 'API Key (re_...)',          description: 'Crie em resend.com/api-keys (free tier 3000 emails/mês).', type: 'password', section: 'Email (Resend)' },
  { key: 'resend_from_email',      label: 'Email remetente',           description: 'Precisa ter o domínio verificado no Resend (ex: noreply@mecanicoapp.com.br).', section: 'Email (Resend)' },
  { key: 'resend_full_api_key',    label: 'API Key de leitura (acesso completo)', description: 'Usada só para baixar as respostas e as fotos que os cadastros mandam por email. Crie em resend.com/api-keys com permissão "Full access".', type: 'password', section: 'Email (Resend)' },
  { key: 'resend_webhook_secret',  label: 'Segredo do webhook de recebimento (whsec_…)', description: 'Em resend.com/webhooks, no endpoint do evento email.received. Confere que o aviso veio mesmo do Resend.', type: 'password', section: 'Email (Resend)' },
  { key: 'resend_reply_to',        label: 'Endereço para respostas',   description: 'Preencha só depois de ativar o recebimento no Resend (ex.: cadastro@mecanicoapp.com.br). Com ele, os emails de cadastro passam a aceitar resposta com as fotos, que entram sozinhas no histórico do cadastro. Vazio = os emails pedem para não responder.', section: 'Email (Resend)' },
  { key: 'anthropic_api_key',      label: 'API Key Anthropic (sk-ant-…)', description: 'Lê as fotos de orçamentos em papel e escreve as mensagens do CRM. Crie em console.anthropic.com → API Keys.', type: 'password', section: 'Inteligência Artificial' },
  { key: 'ai_vision_model',        label: 'Modelo da IA',              description: 'Modelo usado na leitura das fotos (ex.: claude-opus-5 — mais preciso; claude-sonnet-5 — mais barato).', section: 'Inteligência Artificial' },
  { key: 'ai_vision_effort',       label: 'Esforço da IA',             description: 'low, medium ou high. Mais esforço = leitura mais cuidadosa de letra difícil, custo maior.', section: 'Inteligência Artificial' },
  { key: 'ai_invoice_model',       label: 'Modelo para ler notas de compra', description: 'Lê o PDF/foto da nota fiscal do fornecedor (só lojas liberadas). Ex.: claude-sonnet-5-5 — rápido e barato. Vazio = usa o Modelo da IA acima.', section: 'Inteligência Artificial' },
  { key: 'ai_text_model',          label: 'Modelo das mensagens do CRM', description: 'Escreve as mensagens de reativação (plano VIP). Ex.: claude-opus-5 — melhor texto; claude-sonnet-5 — mais barato.', section: 'Inteligência Artificial' },
  { key: 'ai_blog_model',          label: 'Modelo do artigo semanal do blog', description: 'Escreve o rascunho do blog toda semana. claude-haiku-5-5 = mais barato (~2 centavos por artigo).', section: 'Inteligência Artificial' },
  { key: 'ai_agent_model',         label: 'Modelo dos agentes de IA',  description: 'Usado por todos os agentes (Orçamentista, Diagnosticador, Sócio, Recepção, Acompanhante de cadastros). Ex.: claude-haiku-5-5 — mais rápido e barato; claude-sonnet-5-5 — mais cuidadoso em tarefas longas. Vazio = usa o Modelo para ler notas de compra.', section: 'Inteligência Artificial' },
  { key: 'soniox_api_key',         label: 'Chave da Soniox (áudio → texto)', description: 'Transcreve o que a pessoa fala no chat dos agentes (botão 🎤). Crie em console.soniox.com → API Keys. Cobrado por minuto de áudio; o áudio é apagado da Soniox logo depois.', type: 'password', section: 'Inteligência Artificial' },
  { key: 'openai_api_key',         label: 'Chave da OpenAI (voz dos agentes)', description: 'Lê em voz alta as respostas dos agentes (botão 🔊), com voz de IA natural. Crie em platform.openai.com → API keys. Custa centavos por resposta ouvida. Vazio = usa a voz do próprio aparelho.', type: 'password', section: 'Inteligência Artificial' },
  { key: 'openai_tts_voice',       label: 'Voz dos agentes',           description: 'Vazio = onyx (masculina, grave). Outras masculinas: ash, echo. Femininas: coral, nova, shimmer.', section: 'Inteligência Artificial' },
  { key: 'soniox_model',          label: 'Modelo da Soniox',          description: 'Vazio = stt-async-v6. Troque só se a Soniox lançar um modelo novo.', section: 'Inteligência Artificial' },
  { key: 'pixabay_api_key',        label: 'Chave do Pixabay',          description: 'Busca fotos gratuitas para a capa dos artigos. Pegue em pixabay.com/api/docs (logado), na tabela Parameters, ao lado de key.', type: 'password', section: 'Inteligência Artificial' },
  { key: 'ai_text_effort',         label: 'Esforço nas mensagens do CRM', description: 'low, medium ou high. Mensagens curtas ficam boas com low (mais rápido e barato).', section: 'Inteligência Artificial' },
  { key: 'ai_refusal_fallback',    label: 'Fallback em recusa',       description: '"default" = se o modelo recusar a imagem, outro modelo tenta automaticamente. Deixe vazio para desligar (necessário em modelos sem suporte).', section: 'Inteligência Artificial' },
  { key: 'uazapi_url',             label: 'Endereço do servidor',      description: 'URL da sua conta UAZAPI (ex.: https://suaconta.uazapi.com). Usada pelo módulo Inbox do WhatsApp das oficinas.', section: 'WhatsApp (UAZAPI)' },
  { key: 'uazapi_admin_token',     label: 'Admin token',               description: 'Cria uma instância por oficina quando ela conecta o número pelo QR code.', type: 'password', section: 'WhatsApp (UAZAPI)' },
  { key: 'infosimples_token',      label: 'Token da API',              description: 'Consulta CPF na Receita, antecedentes na PF e mandados no CNJ ao analisar cadastro de mecânico. Crie em api.infosimples.com → Administração → Tokens (deixe um limite de gasto mensal baixo).', type: 'password', section: 'Verificação de cadastro (Infosimples)' },
  { key: 'plate_api_token',        label: 'Chave da API de placas',    description: 'Identifica o carro pela placa na Consulta técnica (óleo e filtros). Serviço: Simples API (simplesapi.com.br), cobrado por consulta do saldo pré-pago. Placa de cliente já cadastrado e placa já consultada não gastam saldo. Vazio = a oficina busca só pelo modelo.', type: 'password', section: 'Consulta técnica (placas)' },
  { key: 'google_places_api_key', label: 'API Key do Google Places',  description: 'Usada na busca ativa de oficinas (admin → Importar do Google). Restrinja a key por domínio no GCP.', type: 'password', section: 'Captação (Google Places)' },
];

type Section = { label: string; icon: string; color: string; bg: string };
const SECTIONS: Record<string, Section> = {
  Geral:                  { label: 'Geral',                icon: '⚙️',  color: 'text-steel-600',  bg: 'bg-steel-100'  },
  Financeiro:             { label: 'Financeiro',           icon: '💰',  color: 'text-signal-700', bg: 'bg-signal-50'  },
  'Stripe — Produção':    { label: 'Stripe — Produção',    icon: '💳',  color: 'text-brand-700',  bg: 'bg-brand-50'   },
  'Stripe — Teste':       { label: 'Stripe — Teste',       icon: '🧪',  color: 'text-pending-700', bg: 'bg-pending-500/10' },
  Mapas:                  { label: 'Mapas',                icon: '🗺️',  color: 'text-steel-600',  bg: 'bg-steel-100'  },
  'Email (Resend)':       { label: 'Email (Resend)',       icon: '📧',  color: 'text-pending-700', bg: 'bg-pending-500/10' },
  'Inteligência Artificial': { label: 'Inteligência Artificial', icon: '🤖', color: 'text-brand-700', bg: 'bg-brand-50' },
  'WhatsApp (UAZAPI)':    { label: 'WhatsApp (UAZAPI)',    icon: '💬',  color: 'text-signal-700', bg: 'bg-signal-50'  },
  'Consulta técnica (placas)': { label: 'Consulta técnica (placas)', icon: '🛢️', color: 'text-steel-600', bg: 'bg-steel-100' },
  'Verificação de cadastro (Infosimples)': { label: 'Verificação de cadastro (Infosimples)', icon: '🛡️', color: 'text-steel-600', bg: 'bg-steel-100' },
  'Captação (Google Places)': { label: 'Captação (Google Places)', icon: '🎯', color: 'text-brand-700', bg: 'bg-brand-50' },
  NextPay:                { label: 'NextPay',              icon: '🟠',  color: 'text-brand-700',  bg: 'bg-brand-50'   },
  Pagamentos:             { label: 'Pagamentos',           icon: '💳',  color: 'text-brand-700',  bg: 'bg-brand-50'   },
  Carteira:               { label: 'Carteira da oficina',  icon: '👛',  color: 'text-signal-700', bg: 'bg-signal-50'  },
};

export default function AdminSettings() {
  const [vals, setVals]       = useState<Record<string, string>>({});
  const [saving, setSaving]   = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<Record<string, number>>({});
  const [errors, setErrors]   = useState<Record<string, string>>({});
  const [show, setShow]       = useState<Record<string, boolean>>({});

  useEffect(() => {
    getAllSettings().then(({ data }) => {
      const m: Record<string, string> = {};
      (data as AppSetting[]).forEach(s => { m[s.key] = s.value; });
      // PIX e cartão: sem registro no banco = ligados (é como as telas de pagamento tratam)
      for (const k of ['pay_pix_enabled', 'pay_card_enabled']) m[k] ??= 'true';
      setVals(m);
    });
  }, []);

  async function save(key: string) {
    setSaving(key);
    setErrors(e => ({ ...e, [key]: '' }));
    const def = FIELDS.find(f => f.key === key);
    const { error } = await setSetting(key, vals[key] ?? '', def?.description);
    clearSettingsCache();
    clearStripeConfigCache();
    if (error) setErrors(e => ({ ...e, [key]: 'Erro ao salvar.' }));
    else setSavedAt(s => ({ ...s, [key]: Date.now() }));
    setSaving(null);
  }

  async function setStripeMode(mode: 'test' | 'live') {
    setSaving('stripe_mode');
    await setSetting('stripe_mode', mode, 'Modo do Stripe: test ou live');
    clearSettingsCache();
    clearStripeConfigCache();
    setVals(v => ({ ...v, stripe_mode: mode }));
    setSavedAt(s => ({ ...s, stripe_mode: Date.now() }));
    setSaving(null);
  }

  const stripeMode = (vals.stripe_mode || 'live') as 'test' | 'live';

  const isSaved = (key: string) => !!savedAt[key] && Date.now() - savedAt[key] < 3000;

  const sections = Array.from(new Set(FIELDS.map(f => f.section)));

  return (
    <AdminLayout>
      <div className="mb-8">
        <h1 className="text-2xl font-bold tracking-tight">Configurações</h1>
        <p className="text-steel-500 text-sm mt-1">Gerencie chaves e parâmetros do sistema. Nada está hardcoded no código.</p>
      </div>

      <div className="max-w-2xl space-y-5">

        {/* ── Toggle de modo Stripe (destaque) ── */}
        <div className={`rounded-2xl border-2 overflow-hidden ${
          stripeMode === 'test' ? 'border-pending-400 bg-pending-500/10' : 'border-signal-500 bg-signal-500/10'
        }`}>
          <div className="px-5 py-4">
            <div className="flex items-start gap-3 mb-3">
              <span className="text-2xl shrink-0">{stripeMode === 'test' ? '🧪' : '💳'}</span>
              <div className="flex-1">
                <div className="text-[10px] font-bold uppercase tracking-widest text-steel-500">Modo Stripe</div>
                <div className={`text-xl font-bold ${stripeMode === 'test' ? 'text-pending-700' : 'text-signal-700'}`}>
                  {stripeMode === 'test' ? 'MODO TESTE ATIVO' : 'PRODUÇÃO ATIVA'}
                </div>
                <p className="text-xs text-steel-600 mt-0.5">
                  {stripeMode === 'test'
                    ? '🧪 Cartões de teste e nenhum dinheiro real é movido. Use pra desenvolver/validar.'
                    : '💰 Cobrança real ativa. Toda transação processa dinheiro de verdade.'}
                </p>
              </div>
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => setStripeMode('live')}
                disabled={saving === 'stripe_mode' || stripeMode === 'live'}
                className={`flex-1 rounded-xl py-2.5 text-sm font-bold transition ${
                  stripeMode === 'live'
                    ? 'bg-signal-500 text-white shadow'
                    : 'bg-white border border-steel-200 text-steel-700 hover:bg-steel-50'
                }`}
              >
                {stripeMode === 'live' ? '✓ Produção' : 'Mudar pra Produção'}
              </button>
              <button
                onClick={() => setStripeMode('test')}
                disabled={saving === 'stripe_mode' || stripeMode === 'test'}
                className={`flex-1 rounded-xl py-2.5 text-sm font-bold transition ${
                  stripeMode === 'test'
                    ? 'bg-pending-500 text-white shadow'
                    : 'bg-white border border-steel-200 text-steel-700 hover:bg-steel-50'
                }`}
              >
                {stripeMode === 'test' ? '✓ Teste' : 'Mudar pra Teste'}
              </button>
            </div>
            {saving === 'stripe_mode' && (
              <p className="text-xs text-steel-500 text-center mt-2">Atualizando…</p>
            )}
          </div>
        </div>

        {sections.map(sec => {
          const meta = SECTIONS[sec];
          const fields = FIELDS.filter(f => f.section === sec);
          return (
            <div key={sec} className="bg-white rounded-2xl border border-steel-200 shadow-sm overflow-hidden">

              {/* Cabeçalho */}
              <div className={`flex items-center gap-2.5 px-5 py-3.5 border-b border-steel-100 ${meta.bg}`}>
                <span className="text-base leading-none">{meta.icon}</span>
                <span className={`text-xs font-bold uppercase tracking-widest ${meta.color}`}>{meta.label}</span>
              </div>

              {/* Alerta Stripe */}
              {sec === 'Stripe' && (
                <div className="mx-5 mt-4 bg-brand-50 border border-brand-200 rounded-xl px-4 py-2.5 flex gap-3 text-xs text-brand-700">
                  <span className="shrink-0 text-sm">🔒</span>
                  <span>
                    Chaves salvas aqui ficam criptografadas no banco.
                    Em produção, prefira{' '}
                    <a href="https://supabase.com/dashboard/project/qpwdwjzbgasjsnzpgcyo/settings/edge-functions"
                      target="_blank" rel="noreferrer" className="font-semibold underline">
                      Supabase → Edge Function Secrets
                    </a>.
                  </span>
                </div>
              )}

              {/* Tutorial Resend */}
              {sec === 'Email (Resend)' && (
                <div className="mx-5 mt-4 bg-pending-500/10 border border-pending-300 rounded-xl px-4 py-3 text-xs text-steel-700 space-y-1.5">
                  <p className="font-bold text-pending-700 flex items-center gap-1.5">📋 Passo a passo</p>
                  <ol className="list-decimal pl-5 space-y-0.5">
                    <li>Crie conta gratuita em <a href="https://resend.com" target="_blank" rel="noreferrer" className="text-brand-600 font-semibold underline">resend.com</a></li>
                    <li>Em <a href="https://resend.com/domains" target="_blank" rel="noreferrer" className="text-brand-600 font-semibold underline">Domains</a>, adicione <code className="bg-white px-1.5 py-0.5 rounded">mecanicoapp.com.br</code> e configure os DNS (SPF + DKIM)</li>
                    <li>Em <a href="https://resend.com/api-keys" target="_blank" rel="noreferrer" className="text-brand-600 font-semibold underline">API Keys</a>, crie uma key (escolha "Sending access" + seu domínio)</li>
                    <li>Cole a key abaixo (formato <code className="bg-white px-1.5 py-0.5 rounded">re_xxx</code>)</li>
                    <li>Defina o email remetente — ex: <code className="bg-white px-1.5 py-0.5 rounded">noreply@mecanicoapp.com.br</code></li>
                  </ol>
                  <p className="text-[11px] text-steel-500 pt-1">
                    Free tier: 3000 emails/mês · 100/dia. Suficiente pra começar.
                  </p>
                </div>
              )}

              {/* Campos */}
              <div className="divide-y divide-steel-100">
                {fields.map(f => (
                  <div key={f.key} className="px-5 py-4">
                    <div className="flex items-center justify-between gap-4">

                      {/* Label + desc */}
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-semibold text-steel-800">{f.label}</div>
                        <div className="text-xs text-steel-400 mt-0.5">{f.description}</div>
                      </div>

                      {/* Botão salvar */}
                      <button
                        onClick={() => save(f.key)}
                        disabled={saving === f.key}
                        className={`shrink-0 text-xs font-semibold px-4 py-2 rounded-xl transition disabled:opacity-50 ${
                          isSaved(f.key)
                            ? 'bg-signal-500 text-white'
                            : 'bg-brand-500 hover:bg-brand-600 text-white'
                        }`}
                      >
                        {saving === f.key ? '…' : isSaved(f.key) ? '✓ Salvo' : 'Salvar'}
                      </button>
                    </div>

                    {/* Input */}
                    <div className="mt-3">
                      {f.type === 'toggle' ? (
                        <button
                          onClick={() => setVals(v => ({ ...v, [f.key]: v[f.key] === 'true' ? 'false' : 'true' }))}
                          className={`relative w-11 h-6 rounded-full transition-colors ${vals[f.key] === 'true' ? 'bg-alert-500' : 'bg-steel-300'}`}
                        >
                          <span className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${vals[f.key] === 'true' ? 'translate-x-5' : ''}`} />
                        </button>

                      ) : f.type === 'choice' ? (
                        <div className="inline-flex gap-1 bg-steel-100 rounded-xl p-1">
                          {(f.options ?? []).map(o => (
                            <button key={o.value} type="button"
                              onClick={() => setVals(v => ({ ...v, [f.key]: o.value }))}
                              className={`rounded-lg px-4 py-1.5 text-sm font-semibold transition ${
                                (vals[f.key] ?? '') === o.value ? 'bg-white shadow text-steel-900' : 'text-steel-500 hover:text-steel-700'}`}>
                              {o.label}
                            </button>
                          ))}
                        </div>

                      ) : f.type === 'key' || f.type === 'password' ? (
                        <div className="relative">
                          <input
                            type={show[f.key] ? 'text' : 'password'}
                            className="w-full rounded-xl border border-steel-200 bg-steel-50 px-3 py-2.5 pr-10 text-xs font-mono text-steel-700 focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-transparent transition"
                            value={vals[f.key] ?? ''}
                            onChange={e => setVals(v => ({ ...v, [f.key]: e.target.value }))}
                            placeholder={f.type === 'key' ? 'pk_… ou token' : 'sk_… ou whsec_…'}
                          />
                          <button
                            type="button"
                            onClick={() => setShow(s => ({ ...s, [f.key]: !s[f.key] }))}
                            className="absolute right-3 top-1/2 -translate-y-1/2 text-steel-400 hover:text-steel-700 transition text-sm"
                            title={show[f.key] ? 'Ocultar' : 'Mostrar'}
                          >
                            {show[f.key] ? '🙈' : '👁️'}
                          </button>
                        </div>

                      ) : f.type === 'number' ? (
                        <div className="relative w-32">
                          <input
                            type="number"
                            min={0} max={f.unit ? undefined : 100} step={0.01}
                            className="w-full rounded-xl border border-steel-200 bg-steel-50 px-3 py-2.5 pr-8 text-sm font-semibold text-steel-800 focus:outline-none focus:ring-2 focus:ring-brand-500 transition"
                            value={vals[f.key] ?? ''}
                            onChange={e => setVals(v => ({ ...v, [f.key]: e.target.value }))}
                          />
                          <span className="absolute right-3 top-1/2 -translate-y-1/2 text-steel-400 text-xs font-bold">{f.unit ?? '%'}</span>
                        </div>

                      ) : (
                        <input
                          type="text"
                          className="w-full rounded-xl border border-steel-200 bg-steel-50 px-3 py-2.5 text-sm text-steel-800 focus:outline-none focus:ring-2 focus:ring-brand-500 transition"
                          value={vals[f.key] ?? ''}
                          onChange={e => setVals(v => ({ ...v, [f.key]: e.target.value }))}
                        />
                      )}

                      {errors[f.key] && (
                        <p className="text-xs text-alert-600 mt-1.5 flex items-center gap-1">
                          <span>⚠️</span> {errors[f.key]}
                        </p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </AdminLayout>
  );
}
