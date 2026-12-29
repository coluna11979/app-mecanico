import { Search as LcSearch } from 'lucide-react';
import { PageHeader } from '@/components/oficina-ui';
import { FormEvent, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import AdminLayout from '@/components/layout/AdminLayout';
import { supabase } from '@/lib/supabase';
import { getSetting } from '@/lib/settings';
import { parseCidadeUf, PlaceResult, searchPlaces } from '@/lib/googlePlaces';
import { LeadsTabs } from '@/components/admin/LeadsTabs';

const UFS = ['AC','AL','AM','AP','BA','CE','DF','ES','GO','MA','MG','MS','MT','PA','PB','PE','PI','PR','RJ','RN','RO','RR','RS','SC','SE','SP','TO'];

const TIPO_QUERIES = [
  { key: 'oficina mecânica',     label: 'Oficinas mecânicas',   intent: 'workshop' as const },
  { key: 'mecânico automotivo',  label: 'Mecânicos (autônomos)', intent: 'mechanic' as const },
  { key: 'auto elétrica',        label: 'Auto elétricas',        intent: 'workshop' as const },
  { key: 'funilaria e pintura',  label: 'Funilarias',           intent: 'workshop' as const },
  { key: 'borracharia',          label: 'Borracharias',          intent: 'workshop' as const },
];

export default function AdminLeadsImport() {
  const nav = useNavigate();
  const [apiKey, setApiKey] = useState<string | null>(null);
  const [tipoIdx, setTipoIdx] = useState(0);
  const [cidade, setCidade] = useState('');
  const [uf, setUf] = useState('SP');
  const [termoExtra, setTermoExtra] = useState('');
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [results, setResults] = useState<PlaceResult[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [existentes, setExistentes] = useState<Set<string>>(new Set());
  const [importing, setImporting] = useState(false);
  const [importedCount, setImportedCount] = useState<number | null>(null);

  useEffect(() => {
    getSetting('google_places_api_key', '').then(k => setApiKey(k || null));
  }, []);

  async function buscar(e: FormEvent) {
    e.preventDefault();
    if (!apiKey) { setErr('Configure a API Key do Google Places em Configurações primeiro.'); return; }
    if (!cidade.trim()) { setErr('Informe a cidade.'); return; }
    setLoading(true); setErr(null); setImportedCount(null); setSelected(new Set());

    const tipo = TIPO_QUERIES[tipoIdx];
    const query = [tipo.key, termoExtra.trim(), cidade.trim(), uf].filter(Boolean).join(' ');

    try {
      const places = await searchPlaces({ apiKey, query, maxResults: 20 });
      setResults(places);

      // Marca os que já existem como leads (por telefone ou nome)
      const phones = places.map(p => (p.telefone ?? '').replace(/\D/g, '')).filter(Boolean);
      if (phones.length) {
        const { data } = await supabase.from('leads').select('phone').in('phone', phones);
        const existentesPhones = new Set((data ?? []).map((r: { phone: string }) => (r.phone ?? '').replace(/\D/g, '')));
        setExistentes(existentesPhones);
      } else {
        setExistentes(new Set());
      }

      // Pré-seleciona todos que ainda não existem
      const auto = new Set<string>();
      places.forEach(p => {
        const digits = (p.telefone ?? '').replace(/\D/g, '');
        if (!digits || !existentes.has(digits)) auto.add(p.placeId);
      });
      setSelected(auto);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Erro na busca');
    }
    setLoading(false);
  }

  function toggleAll() {
    if (selected.size === results.length) setSelected(new Set());
    else setSelected(new Set(results.map(r => r.placeId)));
  }

  function toggle(placeId: string) {
    setSelected(prev => {
      const n = new Set(prev);
      if (n.has(placeId)) n.delete(placeId); else n.add(placeId);
      return n;
    });
  }

  async function importar() {
    if (!selected.size) return;
    setImporting(true); setErr(null);

    const tipo = TIPO_QUERIES[tipoIdx];
    const payload = results
      .filter(r => selected.has(r.placeId))
      .map(r => {
        const parsed = parseCidadeUf(r.endereco);
        return {
          name: r.nome,
          email: `${r.placeId}@google-places.lead`, // email obrigatório; usa placeId como placeholder único
          phone: r.telefone ?? '—',
          intent: tipo.intent,
          origem: 'google_maps' as const,
          status: 'lead_novo' as const,
          consent: true,
          cidade: parsed.cidade ?? cidade,
          estado: parsed.estado ?? uf,
          notas: [
            `Importado do Google Places (${new Date().toLocaleDateString('pt-BR')})`,
            r.rating ? `⭐ ${r.rating} (${r.reviews ?? 0} avaliações)` : null,
            r.endereco ? `📍 ${r.endereco}` : null,
            r.mapsUrl ? `🗺️ ${r.mapsUrl}` : null,
          ].filter(Boolean).join('\n'),
          tags: ['google_places', tipo.key],
        };
      });

    const { error, data } = await supabase.from('leads').insert(payload).select('id');
    if (error) {
      setErr(error.message);
      setImporting(false);
      return;
    }
    setImportedCount(data?.length ?? payload.length);
    setImporting(false);
    setSelected(new Set());
  }

  return (
    <AdminLayout>
      <div className="mb-4">
        <PageHeader title="Leads"
          subtitle="Pipeline, importação e métricas de captação." />
      </div>

      <LeadsTabs />
      <div className="mb-4">
        <h2 className="admin-h2">Captação ativa — Google Places</h2>
        <p className="text-xs text-ofc-text-3 mt-0.5">Busque oficinas e mecânicos por cidade e importe em lote como leads.</p>
      </div>

      {apiKey === null ? (
        <div className="bg-ofc-muted border border-ofc-line rounded-ofc-card p-10 text-center text-ofc-text-3 text-sm">Carregando configuração…</div>
      ) : !apiKey ? (
        <div className="bg-ofc-warning/10 border border-ofc-warning/30 rounded-ofc-card p-6">
          <h2 className="font-bold text-ofc-warning text-lg mb-2">API Key não configurada</h2>
          <p className="text-sm text-ofc-text-2 mb-3">
            Para usar a busca ativa, você precisa:
          </p>
          <ol className="text-sm text-ofc-text-2 list-decimal pl-5 space-y-1 mb-4">
            <li>Criar uma chave no <a href="https://console.cloud.google.com/google/maps-apis/credentials" target="_blank" rel="noreferrer" className="text-ofc-info font-semibold underline">Google Cloud Console</a></li>
            <li>Habilitar <b>Places API (New)</b> no projeto</li>
            <li>Em "Restrict key", escolher <b>HTTP referrers</b> e adicionar seu domínio (ex: <code className="bg-ofc-surface px-1 rounded">mecanicoapp.com.br/*</code>)</li>
            <li>Colar a key em <Link to="/admin/configuracoes" className="text-ofc-info font-semibold underline">Configurações → Captação (Google Places)</Link></li>
          </ol>
          <p className="text-xs text-ofc-text-3">
            <b>Custo:</b> Google oferece US$ 200/mês grátis. Cada busca Text Search custa ~US$ 0,032 — dá pra fazer ~6.000 buscas/mês dentro do free tier.
          </p>
        </div>
      ) : (
        <>
          {/* Form de busca */}
          <form onSubmit={buscar} className="bg-ofc-surface border border-ofc-line rounded-ofc-card p-5 mb-4">
            <div className="grid grid-cols-1 lg:grid-cols-4 gap-3">
              <label className="lg:col-span-2 flex flex-col gap-1">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-ofc-text-3">O que buscar</span>
                <select value={tipoIdx} onChange={e => setTipoIdx(Number(e.target.value))}
                  className="px-3 py-2 border border-ofc-line rounded-lg text-sm bg-ofc-surface">
                  {TIPO_QUERIES.map((t, i) => <option key={i} value={i}>{t.label}</option>)}
                </select>
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-ofc-text-3">Cidade</span>
                <input value={cidade} onChange={e => setCidade(e.target.value)} placeholder="Ex: São Paulo"
                  className="px-3 py-2 border border-ofc-line rounded-lg text-sm" required />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-ofc-text-3">UF</span>
                <select value={uf} onChange={e => setUf(e.target.value)}
                  className="px-3 py-2 border border-ofc-line rounded-lg text-sm bg-ofc-surface">
                  {UFS.map(u => <option key={u}>{u}</option>)}
                </select>
              </label>
              <label className="lg:col-span-3 flex flex-col gap-1">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-ofc-text-3">Termo extra (opcional)</span>
                <input value={termoExtra} onChange={e => setTermoExtra(e.target.value)} placeholder="Ex: diesel, injeção eletrônica, bairro específico…"
                  className="px-3 py-2 border border-ofc-line rounded-lg text-sm" />
              </label>
              <button type="submit" disabled={loading}
                className="bg-ofc-primary hover:bg-ofc-primary disabled:opacity-50 text-ofc-on-primary font-bold rounded-ofc px-4 py-2 self-end">
                {loading ? 'Buscando…' : 'Buscar'}
              </button>
            </div>
          </form>

          {err && (
            <div className="bg-ofc-danger-soft border border-ofc-danger/30 rounded-ofc px-4 py-3 text-sm text-ofc-danger mb-4">
              {err}
            </div>
          )}

          {importedCount !== null && (
            <div className="bg-ofc-success/10 border border-ofc-success/30 rounded-ofc px-4 py-3 text-sm text-ofc-success mb-4 flex items-center justify-between">
              <span><b>{importedCount}</b> lead{importedCount === 1 ? '' : 's'} importado{importedCount === 1 ? '' : 's'} com sucesso.</span>
              <button onClick={() => nav('/admin/leads')} className="font-bold text-ofc-success hover:text-ofc-success underline">
                Ver no pipeline →
              </button>
            </div>
          )}

          {/* Resultados */}
          {results.length > 0 && (
            <div className="bg-ofc-surface border border-ofc-line rounded-ofc-card overflow-hidden">
              <div className="flex items-center justify-between px-4 py-3 border-b border-ofc-line bg-ofc-muted/60">
                <div className="text-sm">
                  <b>{results.length}</b> resultados · <b className="text-ofc-info">{selected.size}</b> selecionados
                  {existentes.size > 0 && <span className="text-ofc-text-3 ml-2">({existentes.size} já no pipeline)</span>}
                </div>
                <div className="flex gap-2">
                  <button onClick={toggleAll}
                    className="text-xs font-semibold text-ofc-text-2 hover:text-ofc-text px-3 py-1.5 rounded-lg hover:bg-ofc-muted">
                    {selected.size === results.length ? 'Desmarcar todos' : 'Marcar todos'}
                  </button>
                  <button onClick={importar} disabled={!selected.size || importing}
                    className="bg-ofc-primary hover:bg-ofc-primary disabled:opacity-50 text-ofc-on-primary font-bold text-sm rounded-lg px-4 py-1.5">
                    {importing ? 'Importando…' : `Importar ${selected.size} como lead${selected.size === 1 ? '' : 's'}`}
                  </button>
                </div>
              </div>

              <div className="divide-y divide-ofc-line">
                {results.map(r => {
                  const digits = (r.telefone ?? '').replace(/\D/g, '');
                  const jaExiste = digits && existentes.has(digits);
                  const isSel = selected.has(r.placeId);
                  return (
                    <div key={r.placeId}
                      className={`flex items-start gap-3 px-4 py-3 hover:bg-ofc-muted/60 cursor-pointer ${isSel ? 'bg-ofc-primary-soft' : ''}`}
                      onClick={() => toggle(r.placeId)}>
                      <input type="checkbox" checked={isSel} onChange={() => toggle(r.placeId)}
                        onClick={e => e.stopPropagation()}
                        className="mt-1 h-4 w-4 accent-ofc-navy" />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-semibold text-ofc-text text-sm">{r.nome}</span>
                          {r.rating && (
                            <span className="text-xs text-ofc-warning font-bold">{r.rating.toFixed(1)} ({r.reviews ?? 0})</span>
                          )}
                          {jaExiste && (
                            <span className="text-[10px] font-bold text-ofc-text-3 bg-ofc-muted border border-ofc-line rounded-full px-2 py-0.5">
                              JÁ NO PIPELINE
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-ofc-text-3 mt-0.5">{r.endereco}</div>
                        <div className="text-xs text-ofc-text-2 mt-1 flex gap-3 flex-wrap">
                          {r.telefone && <span>{r.telefone}</span>}
                          {r.mapsUrl && (
                            <a href={r.mapsUrl} target="_blank" rel="noreferrer"
                              onClick={e => e.stopPropagation()}
                              className="text-ofc-info hover:underline">Ver no Maps</a>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {!loading && results.length === 0 && !err && (
            <div className="bg-ofc-muted/60 border border-ofc-line rounded-ofc-card p-10 text-center">
              <LcSearch className="w-8 h-8 mx-auto mb-2 text-ofc-text-3" aria-hidden />
              <p className="text-ofc-text-2 text-sm">Preencha a busca acima e clique em "Buscar" para começar.</p>
              <p className="text-ofc-text-3 text-xs mt-2">Dica: cada busca retorna até 20 resultados. Se precisar mais, varie o termo (bairros, especialidade).</p>
            </div>
          )}
        </>
      )}
    </AdminLayout>
  );
}
