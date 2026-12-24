import { FormEvent, useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { supabase } from '@/lib/supabase';
import { Logo } from '@/components/Logo';
import { WhatsAppHelp } from '@/components/signup/WhatsAppHelp';
import { recordConsent } from '@/lib/consent';
import { CouponField } from '@/components/CouponField';
import { VehicleTypePicker } from '@/components/VehicleTypePicker';
import type { VehicleType } from '@/lib/vehicleTypes';
import { attributeSignup } from '@/lib/marketingAttribution';
import { convertLeadToProfile, fetchLeadForInvite, markLeadSignupStarted } from '@/lib/leadInvite';
import { lookupCep } from '@/lib/cep';
import { maskCep, onlyDigits } from '@/lib/customers';
import { pixelCompleteRegistration } from '@/lib/metaPixel';

function consumeLeadPrefill(): { name?: string; email?: string; phone?: string } {
  try {
    const raw = sessionStorage.getItem('lead_prefill');
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    sessionStorage.removeItem('lead_prefill');
    return {
      name:  typeof parsed.name  === 'string' ? parsed.name  : undefined,
      email: typeof parsed.email === 'string' ? parsed.email : undefined,
      phone: typeof parsed.phone === 'string' ? parsed.phone : undefined,
    };
  } catch { return {}; }
}

const UFS = ['AC','AL','AM','AP','BA','CE','DF','ES','GO','MA','MG','MS','MT','PA','PB','PE','PI','PR','RJ','RN','RO','RR','RS','SC','SE','SP','TO'];

export default function SignupWorkshop() {
  const nav = useNavigate();
  const [params] = useSearchParams();
  const leadId = params.get('lead');
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // O envio do cadastro falhou no servidor: aí sim mostra o atalho para o WhatsApp
  const [stuck, setStuck] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [coupon, setCoupon] = useState<string | null>(null);
  const [cepStatus, setCepStatus] = useState<'idle' | 'loading' | 'found' | 'notfound' | 'error'>('idle');
  const [f, setF] = useState({
    full_name: '', email: '', password: '', phone: '',
    business_name: '', cnpj: '',
    cep: '', address: '', number: '', neighborhood: '',
    city: '', state: 'SP', description: '',
    vehicle_types: [] as VehicleType[],
  });
  function up<K extends keyof typeof f>(k: K, v: typeof f[K]) { setF(p => ({ ...p, [k]: v })); }

  /* ── ViaCEP: preenche rua, bairro, cidade e UF ── */
  async function onCepChange(raw: string) {
    const masked = maskCep(raw);
    up('cep', masked);
    if (onlyDigits(masked).length < 8) { setCepStatus('idle'); return; }
    setCepStatus('loading');
    try {
      const found = await lookupCep(masked);
      if (!found) { setCepStatus('notfound'); return; }
      setF(prev => ({
        ...prev,
        address:      found.street       || prev.address,
        neighborhood: found.neighborhood || prev.neighborhood,
        city:         found.city         || prev.city,
        state:        found.state        || prev.state,
      }));
      setCepStatus('found');
    } catch {
      setCepStatus('error');
    }
  }

  // Pré-preenche com os dados capturados no gate da home (se houver)
  useEffect(() => {
    const lead = consumeLeadPrefill();
    if (!lead.name && !lead.email && !lead.phone) return;
    setF(prev => ({
      ...prev,
      full_name: prev.full_name || lead.name  || '',
      email:     prev.email     || lead.email || '',
      phone:     prev.phone     || lead.phone || '',
    }));
  }, []);

  // Link de convite admin (?lead=<uuid>): pré-preenche e marca início
  useEffect(() => {
    if (!leadId) return;
    markLeadSignupStarted(leadId);
    fetchLeadForInvite(leadId).then(lead => {
      if (!lead) return;
      setF(prev => ({
        ...prev,
        full_name: prev.full_name || lead.name  || '',
        email:     prev.email     || lead.email || '',
        phone:     prev.phone     || lead.phone || '',
      }));
    });
  }, [leadId]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!acceptedTerms) {
      setErr('Você precisa aceitar os Termos de Uso para continuar.');
      return;
    }
    if (f.vehicle_types.length === 0) {
      setErr('Marque quais veículos a oficina atende.');
      return;
    }
    if (f.cep.replace(/\D/g, '').length !== 8) {
      setErr('CEP é obrigatório — informe os 8 dígitos (ex.: 00000-000).');
      return;
    }
    setLoading(true); setErr(null);

    const { data, error } = await supabase.auth.signUp({
      email: f.email,
      password: f.password,
      options: {
        data: {
          role: 'workshop',
          full_name: f.full_name,
          phone: f.phone,
          business_name: f.business_name,
          cnpj: f.cnpj,
          address: f.address,
          number: f.number.trim(),
          neighborhood: f.neighborhood.trim(),
          cep: f.cep.trim(),
          city: f.city,
          state: f.state,
          description: f.description || '',
          vehicle_types: f.vehicle_types,
        },
      },
    });

    if (error) {
      setLoading(false);
      setStuck(true);
      setErr(/already registered|already exists/i.test(error.message)
        ? 'Esse e-mail já tem cadastro. Tente entrar ou recuperar a senha.'
        : error.message);
      return;
    }

    // Registra aceite (não bloqueia signup se falhar)
    if (data.user) {
      // Meta Pixel — pré-cadastro da oficina confirmado pelo backend.
      // Fica aqui dentro do `if (data.user)` de propósito: clicar em enviar,
      // falhar na validação ou receber erro do servidor NAO entra neste ramo.
      pixelCompleteRegistration({
        content_name: 'workshop',
        content_category: 'signup',
      });

      try { await recordConsent(data.user.id, 'workshop'); } catch { /* ignora */ }
      if (leadId) await convertLeadToProfile(leadId);
      await attributeSignup(data.user.id, coupon);
      // Email de boas-vindas (silencioso — se Resend não configurado ou der erro, ignora)
      void supabase.functions.invoke('send-welcome-email', {
        body: { profile_id: data.user.id },
      }).catch(() => { /* fire-and-forget */ });
    }

    setLoading(false);
    // Conta criada: já pede os documentos (antes só pedíamos por e-mail, dias depois)
    nav('/cadastro/documentos', { replace: true });
  }

  return (
    <div className="min-h-screen bg-steel-50 py-10 px-4">
      <div className="max-w-2xl mx-auto">
        <div className="flex justify-between items-center mb-6">
          <Logo />
          <Link to="/" className="text-sm text-steel-500 hover:text-brand-500">← Início</Link>
        </div>
        <div className="card">
          <div className="badge-brand mb-2">Sempre 100% gratuito</div>
          <h1 className="text-2xl font-bold">Cadastro de Oficina</h1>
          <p className="text-steel-500 text-sm mt-1">Cadastro sujeito a aprovação · Validamos seu CNPJ</p>

          <form onSubmit={submit} className="mt-6 space-y-4">
            <div className="grid sm:grid-cols-2 gap-3">
              <div><label className="label">Seu nome (responsável)</label>
                <input className="input" required value={f.full_name} onChange={e => up('full_name', e.target.value)} /></div>
              <div><label className="label">Telefone</label>
                <input className="input" required value={f.phone} onChange={e => up('phone', e.target.value)} placeholder="(11) 99999-9999" /></div>
              <div><label className="label">E-mail</label>
                <input className="input" type="email" required value={f.email} onChange={e => up('email', e.target.value)} /></div>
              <div><label className="label">Senha</label>
                <input className="input" type="password" required minLength={6} value={f.password} onChange={e => up('password', e.target.value)} /></div>
            </div>

            <hr className="border-steel-200" />

            <div className="grid sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2"><label className="label">Razão social / Nome fantasia</label>
                <input className="input" required value={f.business_name} onChange={e => up('business_name', e.target.value)} /></div>
              <div><label className="label">CNPJ</label>
                <input className="input" required value={f.cnpj} onChange={e => up('cnpj', e.target.value)} placeholder="00.000.000/0000-00" /></div>
              <div>
                <label className="label">CEP *</label>
                <input
                  className="input"
                  required
                  inputMode="numeric"
                  autoComplete="postal-code"
                  value={f.cep}
                  onChange={e => onCepChange(e.target.value)}
                  placeholder="00000-000"
                />
                <p className={`text-xs mt-1 ${cepStatus === 'notfound' || cepStatus === 'error' ? 'text-alert-600' : 'text-steel-500'}`}>
                  {cepStatus === 'loading'  && 'Buscando endereço…'}
                  {cepStatus === 'found'    && '✓ Endereço encontrado — confira abaixo.'}
                  {cepStatus === 'notfound' && 'CEP não encontrado. Preencha o endereço à mão.'}
                  {cepStatus === 'error'    && 'Não deu pra buscar o CEP. Preencha o endereço à mão.'}
                  {cepStatus === 'idle'     && 'Digite o CEP que a gente preenche o resto.'}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-[1fr_120px] gap-3">
              <div><label className="label">Rua / Avenida</label>
                <input className="input" required value={f.address} onChange={e => up('address', e.target.value)} placeholder="Ex.: Av. Paulista" /></div>
              <div><label className="label">Número</label>
                <input className="input" required value={f.number} onChange={e => up('number', e.target.value)} placeholder="123" /></div>
            </div>

            <div><label className="label">Bairro</label>
              <input className="input" required value={f.neighborhood} onChange={e => up('neighborhood', e.target.value)} placeholder="Ex.: Bela Vista" /></div>

            <div className="grid grid-cols-[1fr_100px] gap-3">
              <div><label className="label">Cidade</label>
                <input className="input" required value={f.city} onChange={e => up('city', e.target.value)} placeholder="Ex.: São Paulo" /></div>
              <div><label className="label">UF</label>
                <select className="input" value={f.state} onChange={e => up('state', e.target.value)}>
                  {UFS.map(uf => <option key={uf}>{uf}</option>)}
                </select></div>
            </div>

            <div><label className="label">Quais veículos a oficina atende? (pode marcar mais de um)</label>
              <VehicleTypePicker value={f.vehicle_types} onChange={v => up('vehicle_types', v)} /></div>

            <div><label className="label">Sobre a oficina (opcional)</label>
              <textarea className="input" rows={3} value={f.description} onChange={e => up('description', e.target.value)} /></div>

            <CouponField audience="workshop" onValid={setCoupon} />

            {/* Aceite dos Termos */}
            <label className="flex items-start gap-3 bg-steel-50 border border-steel-200 rounded-xl p-3 cursor-pointer hover:bg-steel-100 transition">
              <input
                type="checkbox"
                checked={acceptedTerms}
                onChange={e => setAcceptedTerms(e.target.checked)}
                className="mt-0.5 h-5 w-5 rounded border-steel-300 text-brand-500 focus:ring-brand-500 shrink-0"
              />
              <span className="text-sm text-steel-700 leading-relaxed">
                Li e concordo com os{' '}
                <Link to="/termos?tab=workshop" target="_blank" rel="noopener noreferrer" className="text-brand-600 hover:underline font-semibold">
                  Termos de Uso
                </Link>
                {' '}e a{' '}
                <Link to="/privacidade" target="_blank" rel="noopener noreferrer" className="text-brand-600 hover:underline font-semibold">
                  Política de Privacidade
                </Link>
                , incluindo as regras de cancelamento, taxas de pagamento e responsabilidade pelos serviços contratados.
              </span>
            </label>

            {err && <div className="text-sm text-alert-600 bg-alert-500/10 px-3 py-2 rounded-lg">{err}</div>}
            {err && stuck && (
              <WhatsAppHelp message="Olá! Estou me cadastrando como oficina no MecânicoApp" />
            )}
            <button className="btn-primary w-full btn-lg" disabled={loading || !acceptedTerms}>
              {loading ? 'Enviando…' : 'Enviar cadastro'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
