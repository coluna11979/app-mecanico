import { Check as LcCheck, Store as LcStore, TriangleAlert as LcTriangleAlert } from 'lucide-react';
import { PageHeader } from '@/components/oficina-ui/PageHeader';
import { FormEvent, useEffect, useState } from 'react';
import WorkshopLayout from '@/components/layout/WorkshopLayout';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { AvatarUpload } from '@/components/AvatarUpload';
import type { Workshop } from '@/types/database';

export default function WorkshopProfile() {
  const { user, profile, refreshProfile, currentWorkshop, refreshWorkshops, loading: authLoading, workshops } = useAuth();
  const [shop, setShop]             = useState<Workshop | null>(null);
  const [busy, setBusy]             = useState(false);
  const [geoLoading, setGeoLoading] = useState(false);
  const [msg, setMsg]               = useState<{ text: string; ok: boolean } | null>(null);
  const [cep, setCep]               = useState('');
  const [cepLoading, setCepLoading] = useState(false);
  const [cepError, setCepError]     = useState('');
  const [retrying, setRetrying]     = useState(false);

  // O loading é derivado: enquanto auth tá carregando OU enquanto não tem workshop selecionada
  const loading = authLoading;

  // Edita a oficina ATUAL (a selecionada no seletor)
  useEffect(() => {
    setShop(currentWorkshop ?? null);
    // Hidrata o campo CEP visual com o valor atual (formatado)
    const cur = currentWorkshop?.cep ?? '';
    setCep(cur.replace(/\D/g, '').replace(/(\d{5})(\d)/, '$1-$2'));
  }, [currentWorkshop?.id]);

  async function retryLoad() {
    setRetrying(true);
    await refreshWorkshops();
    setRetrying(false);
  }

  /* ── Busca CEP na ViaCEP ── */
  async function fetchCep(raw: string) {
    const digits = raw.replace(/\D/g, '');
    setCep(digits.replace(/(\d{5})(\d)/, '$1-$2'));
    setCepError('');
    // Mantém o shop.cep sincronizado — vai pro banco no save()
    setShop(s => s ? { ...s, cep: digits } : s);
    if (digits.length < 8) return;

    setCepLoading(true);
    try {
      const res  = await fetch(`https://viacep.com.br/ws/${digits}/json/`);
      const data = await res.json();
      if (data.erro) { setCepError('CEP não encontrado.'); setCepLoading(false); return; }

      setShop(s => s ? {
        ...s,
        address:      data.logradouro || s.address,
        neighborhood: data.bairro     || s.neighborhood,
        city:         data.localidade || s.city,
        state:        (data.uf ?? '').toUpperCase() || s.state,
      } : s);
    } catch {
      setCepError('Erro ao buscar CEP. Verifique sua conexão.');
    }
    setCepLoading(false);
  }

  /* ── Geocodifica o endereço cadastrado (Nominatim / OpenStreetMap) ──
   * Vai tentando queries em cascata, da mais específica pra mais genérica,
   * pra evitar "endereço não encontrado" quando o Nominatim não tem a casa
   * mas tem a rua, ou não tem a rua mas tem o CEP/bairro. */
  async function geocodeAddress() {
    if (!shop) return;

    const digitsCep = (shop.cep ?? '').replace(/\D/g, '');
    const cityUf    = [shop.city, shop.state].filter(Boolean).join(', ');
    const cepMasked = digitsCep.length === 8 ? digitsCep.replace(/(\d{5})(\d{3})/, '$1-$2') : '';

    // Higieniza o campo "Rua" removendo duplicatas do número/bairro que
    // moram em cadastros antigos (ex.: "Rua X, Bairro Y 9000" com Numero=9000
    // e Bairro=Y). Sem isso, a query vai com informacao duplicada e o
    // Nominatim pode cair em outro ponto a KMs do real.
    let cleanAddress = (shop.address ?? '').trim();
    const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (shop.neighborhood?.trim()) {
      cleanAddress = cleanAddress.replace(new RegExp(`[,\\s]*${esc(shop.neighborhood.trim())}`, 'ig'), '');
    }
    if (shop.number?.trim()) {
      cleanAddress = cleanAddress.replace(new RegExp(`[,\\s]*\\b${esc(shop.number.trim())}\\b`, 'g'), '');
    }
    cleanAddress = cleanAddress.replace(/,\s*,/g, ',').replace(/,\s*$/g, '').trim();

    // Monta tentativas em ordem de precisão. Cada "tentativa" é uma query
    // de texto livre pro Nominatim — a primeira que achar algo vence.
    const attempts: string[] = [];
    const street = [cleanAddress, shop.number].filter(Boolean).join(', ');

    if (street && shop.neighborhood && cityUf) {
      attempts.push([street, shop.neighborhood, cityUf, 'Brasil'].join(', '));
    }
    if (street && cityUf) {
      attempts.push([street, cityUf, 'Brasil'].join(', '));
    }
    if (cleanAddress && cityUf) {
      // Sem o número, pega o meio da rua — ainda útil pro Mapbox
      attempts.push([cleanAddress, cityUf, 'Brasil'].join(', '));
    }
    if (cepMasked && cityUf) {
      // CEP + cidade/UF — muito comum funcionar
      attempts.push([cepMasked, cityUf, 'Brasil'].join(', '));
    }
    if (shop.neighborhood && cityUf) {
      // Fallback mais frouxo: só o bairro na cidade
      attempts.push([shop.neighborhood, cityUf, 'Brasil'].join(', '));
    }
    if (cityUf) {
      attempts.push([cityUf, 'Brasil'].join(', '));
    }

    if (attempts.length === 0) {
      alert('Preencha pelo menos cidade e UF antes de localizar.');
      return;
    }

    setGeoLoading(true);
    try {
      let lat: number | null = null;
      let lng: number | null = null;
      for (const q of attempts) {
        const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&format=json&limit=1&countrycodes=br`;
        const res  = await fetch(url, { headers: { 'Accept-Language': 'pt-BR' } });
        const data = await res.json();
        if (Array.isArray(data) && data.length) {
          lat = parseFloat(data[0].lat);
          lng = parseFloat(data[0].lon);
          break;
        }
      }

      if (lat === null || lng === null) {
        alert('Não consegui achar o endereço nem com busca aproximada. Confira a rua/CEP ou preencha latitude e longitude manualmente abaixo.');
      } else {
        setShop({ ...shop, lat, lng });
      }
    } catch {
      alert('Erro ao buscar localização. Verifique sua conexão.');
    }
    setGeoLoading(false);
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!shop) return;
    setBusy(true); setMsg(null);
    const { error } = await supabase.from('workshops').update({
      business_name: shop.business_name,
      address:       shop.address,
      number:        shop.number ?? null,
      neighborhood:  shop.neighborhood ?? null,
      cep:           shop.cep ?? null,
      city:          shop.city,
      state:         shop.state,
      description:   shop.description,
      lat:           shop.lat,
      lng:           shop.lng,
    }).eq('id', shop.id);
    setBusy(false);
    if (!error) await refreshWorkshops(); // sincroniza dados atualizados no AuthContext
    setMsg(error
      ? { text: error.message, ok: false }
      : { text: 'Alterações salvas com sucesso!', ok: true });
    setTimeout(() => setMsg(null), 4000);
  }

  function set(field: keyof Workshop) {
    return (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setShop(s => s ? { ...s, [field]: e.target.value } : s);
  }

  const initials = (shop?.business_name ?? 'O').split(' ').slice(0, 2).map(w => w[0]).join('').toUpperCase();

  if (loading) return (
    <WorkshopLayout>
      <div className="flex items-center gap-3 text-ofc-text-3 py-10">
        <div className="h-5 w-5 rounded-full border-2 border-ofc-primary/40 border-t-transparent animate-spin" />
        Carregando perfil…
      </div>
    </WorkshopLayout>
  );

  if (!shop) return (
    <WorkshopLayout>
      <div className="card max-w-md text-center py-10">
        <LcStore className="w-8 h-8 mx-auto mb-3 text-ofc-text-3" aria-hidden />
        <h2 className="text-xl font-bold">
          {workshops.length === 0 ? 'Nenhuma oficina cadastrada' : 'Selecione uma oficina'}
        </h2>
        <p className="text-sm text-ofc-text-3 mt-2">
          {workshops.length === 0
            ? 'Parece que você ainda não tem nenhuma oficina vinculada à sua conta.'
            : 'Escolha qual oficina você quer editar usando o seletor de oficina no topo do menu.'}
        </p>
        <div className="mt-5 flex gap-2 justify-center">
          <button onClick={retryLoad} disabled={retrying} className="btn-ghost text-sm">
            {retrying ? 'Recarregando…' : 'Recarregar'}
          </button>
          {workshops.length === 0 && (
            <a href="/oficina/nova" className="btn-primary text-sm">Cadastrar oficina</a>
          )}
        </div>
      </div>
    </WorkshopLayout>
  );

  return (
    <WorkshopLayout>
      <div className="ofc-os max-w-6xl mx-auto">
      <div className="mb-5"><PageHeader title="Perfil da oficina" subtitle="Gerencie as informações da sua oficina." /></div>

      <div className="ofc-os max-w-2xl space-y-6">

        {/* Hero card */}
        <div className="card flex items-center gap-5">
          <AvatarUpload
            userId={user!.id}
            currentUrl={profile?.avatar_url ?? null}
            initials={initials}
            size="lg"
            onUploaded={() => refreshProfile()}
          />
          <div className="flex-1 min-w-0">
            <h2 className="text-xl font-bold truncate">{shop.business_name}</h2>
            <div className="text-sm text-ofc-text-3 mt-0.5">{shop.cnpj}</div>
            <div className="flex items-center gap-3 mt-2">
              <span className="text-xs font-semibold text-ofc-text-2 bg-ofc-muted px-2.5 py-1 rounded-full">
                {shop.rating.toFixed(1)}
              </span>
              <span className="text-xs font-semibold text-ofc-text-2 bg-ofc-muted px-2.5 py-1 rounded-full">
                {shop.total_jobs} jobs concluídos
              </span>
            </div>
          </div>
        </div>

        {/* Form */}
        <form onSubmit={save} className="card space-y-5">
          <h3 className="font-bold text-ofc-text">Informações da oficina</h3>

          <div>
            <label className="label">Nome fantasia / Razão social</label>
            <input className="input" required value={shop.business_name} onChange={set('business_name')} />
          </div>

          <div>
            <label className="label">CNPJ</label>
            <input className="input bg-ofc-muted cursor-not-allowed" value={shop.cnpj} disabled
              title="O CNPJ não pode ser alterado" />
          </div>

          {/* CEP com busca automática */}
          <div>
            <label className="label">CEP</label>
            <div className="relative">
              <input
                className="input !pr-10"
                placeholder="00000-000"
                value={cep}
                maxLength={9}
                onChange={e => fetchCep(e.target.value)}
              />
              {cepLoading && (
                <div className="absolute right-3 top-1/2 -translate-y-1/2">
                  <div className="h-4 w-4 rounded-full border-2 border-ofc-primary/40 border-t-transparent animate-spin" />
                </div>
              )}
            </div>
            {cepError && <p className="text-xs text-red-500 mt-1">{cepError}</p>}
            {!cepError && cep.replace(/\D/g, '').length === 8 && !cepLoading && (
              <p className="text-xs text-ofc-success mt-1">Endereço preenchido automaticamente</p>
            )}
          </div>

          <div className="grid grid-cols-[1fr_120px] gap-3">
            <div>
              <label className="label">Rua / Avenida</label>
              <input className="input" value={shop.address} onChange={set('address')}
                placeholder="Ex.: Av. Paulista" />
            </div>
            <div>
              <label className="label">Número *</label>
              <input className="input" value={shop.number ?? ''} onChange={set('number')}
                placeholder="123" />
            </div>
          </div>

          <div>
            <label className="label">Bairro *</label>
            <input className="input" value={shop.neighborhood ?? ''} onChange={set('neighborhood')}
              placeholder="Ex.: Bela Vista" />
            <p className="text-xs text-ofc-text-3 mt-1">
              Número e bairro são importantes pra o mapa achar sua oficina com precisão.
            </p>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <label className="label">Cidade</label>
              <input className="input" value={shop.city} onChange={set('city')} />
            </div>
            <div>
              <label className="label">UF</label>
              <input className="input uppercase" maxLength={2} value={shop.state}
                onChange={e => setShop({ ...shop, state: e.target.value.toUpperCase() })} />
            </div>
          </div>

          <div>
            <label className="label">Sobre a oficina</label>
            <textarea className="input" rows={3}
              placeholder="Descreva os serviços, diferenciais, anos de experiência…"
              value={shop.description ?? ''} onChange={set('description')} />
          </div>

          {/* Localização */}
          <div>
            <div className="flex items-center justify-between mb-3">
              <label className="label !mb-0">Localização no mapa</label>
              <button type="button" onClick={geocodeAddress} disabled={geoLoading}
                className="btn-primary !py-1.5 !px-3 text-xs disabled:opacity-60 flex items-center gap-1.5">
                {geoLoading
                  ? <><div className="h-3 w-3 rounded-full border border-white border-t-transparent animate-spin" /> Localizando…</>
                  : <>Localizar endereço no mapa</>
                }
              </button>
            </div>

            <div className="bg-ofc-muted/60 border border-ofc-line rounded-ofc p-4 space-y-3">
              <p className="text-xs text-ofc-text-3">
                A localização é usada para que os mecânicos vejam sua oficina no mapa e recebam estimativa de chegada.
                Clique em <strong>"Localizar endereço no mapa"</strong> para converter automaticamente o endereço cadastrado acima em coordenadas. Ou preencha manualmente abaixo.
              </p>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="text-xs text-ofc-text-3 mb-1 font-medium">Latitude</div>
                  <input className="input font-mono text-sm" type="number" step="any"
                    placeholder="-23.5505"
                    value={shop.lat ?? ''}
                    onChange={e => setShop({ ...shop, lat: e.target.value ? Number(e.target.value) : null })} />
                </div>
                <div>
                  <div className="text-xs text-ofc-text-3 mb-1 font-medium">Longitude</div>
                  <input className="input font-mono text-sm" type="number" step="any"
                    placeholder="-46.6333"
                    value={shop.lng ?? ''}
                    onChange={e => setShop({ ...shop, lng: e.target.value ? Number(e.target.value) : null })} />
                </div>
              </div>
            </div>

            {shop.lat && shop.lng ? (
              <div className="mt-2 flex items-center gap-1.5 text-xs text-ofc-success font-semibold">
                <LcCheck className="w-4 h-4 shrink-0" aria-hidden />
                <span>Localização configurada · os mecânicos conseguem te encontrar no mapa</span>
              </div>
            ) : (
              <div className="mt-2 flex items-center gap-1.5 text-xs text-ofc-warning font-semibold">
                <LcTriangleAlert className="w-4 h-4 shrink-0" aria-hidden />
                <span>Sem localização — use o botão acima para definir automaticamente</span>
              </div>
            )}
          </div>

          {/* Feedback */}
          {msg && (
            <div className={`text-sm font-semibold px-4 py-2.5 rounded-ofc ${
              msg.ok
                ? 'bg-ofc-success/10 text-ofc-success border border-ofc-success/30'
                : 'bg-ofc-danger/10 text-ofc-danger border border-ofc-danger/30'
            }`}>
              {msg.text}
            </div>
          )}

          <button className="btn-primary btn-lg w-full" disabled={busy}>
            {busy ? 'Salvando…' : 'Salvar alterações'}
          </button>
        </form>
      </div>
      </div>
    </WorkshopLayout>
  );
}
