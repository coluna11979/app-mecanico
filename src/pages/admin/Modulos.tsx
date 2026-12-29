import { PageHeader } from '@/components/oficina-ui';
import { Monitor as LcMonitor, Smartphone as LcSmartphone } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import AdminLayout from '@/components/layout/AdminLayout';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { toast } from '@/components/ui/Toast';
import PlanPicker from '@/components/admin/PlanPicker';
import { ADDONS, DEPENDS_ON, FEATURES, MODULES, MODULE_GROUPS, MODULE_KEYS, STAGES, activeModules, addonOn, dependentsOf, isOptIn, requirementsOf, stageOf, stageOff, type ModuleKey } from '@/lib/modules';
import { inboxCall } from '@/lib/inbox';
import { fmtPhone } from '@/components/os/osHelpers';

type Shop = { id: string; business_name: string; city: string | null; owner: string | null };
/** off = desligado em qualquer aparelho; mobileOff = liberado só no computador;
 *  on = módulos opcionais ligados (nascem desligados, ex.: Inbox do WhatsApp).
 *  off/mobileOff guardam módulos ('caixa') e ferramentas ('caixa.fechar') na mesma lista. */
type Config = { off: string[]; mobileOff: string[]; on: string[] };
const isModule = (k: string) => !k.includes('.');
/** Chaves das ferramentas de um módulo */
const featKeys = (m: ModuleKey) => (FEATURES[m] ?? []).map(f => f.key);
const EMPTY: Config = { off: [], mobileOff: [], on: [] };
/** Módulo liberado? Opcional só vale se foi ligado */
const moduleOn = (c: Config, k: ModuleKey) => !c.off.includes(k) && (!isOptIn(k) || c.on.includes(k));
const countOn = (c: Config) => MODULE_KEYS.filter(k => moduleOn(c, k)).length;

const names = (keys: readonly ModuleKey[]) => keys.map(k => MODULES[k].label).join(', ');
/** Liga módulos (o opcional vai para a lista de ligados) */
const turnOn = (c: Config, keys: readonly ModuleKey[]): Config => ({
  ...c, off: c.off.filter(k => !keys.includes(k as ModuleKey)), on: [...new Set([...c.on, ...keys.filter(isOptIn)])],
});
/** Desliga módulos */
const turnOff = (c: Config, keys: readonly ModuleKey[]): Config => ({
  ...c, off: [...new Set([...c.off, ...keys.filter(k => !isOptIn(k))])], on: c.on.filter(k => !keys.includes(k as ModuleKey)),
});

/** Superadmin: quais módulos cada oficina pode usar (e se também no celular). Desligado some do menu e a tela fica bloqueada. */
export default function AdminModulos() {
  const { user } = useAuth();
  const [shops, setShops] = useState<Shop[]>([]);
  const [configs, setConfigs] = useState<Record<string, Config>>({});
  const [selected, setSelected] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);
  /** Módulos com a lista de ferramentas aberta */
  const [expanded, setExpanded] = useState<Set<ModuleKey>>(new Set());
  const toggleExpanded = (k: ModuleKey) => setExpanded(prev => {
    const next = new Set(prev);
    if (next.has(k)) next.delete(k); else next.add(k);
    return next;
  });

  useEffect(() => {
    (async () => {
      const [w, m] = await Promise.all([
        supabase.from('workshops').select('id, business_name, city, profile:profiles!inner(full_name)').order('business_name'),
        supabase.from('workshop_modules').select('workshop_id, disabled_modules, mobile_disabled_modules, enabled_modules'),
      ]);
      if (w.error) { toast.error('Erro ao carregar oficinas: ' + w.error.message); return; }
      if (m.error) { toast.error('Erro ao carregar módulos: ' + m.error.message); return; }
      const list = (w.data ?? []).map(r => {
        const p = r.profile as unknown as { full_name: string | null } | null;
        return { id: r.id, business_name: r.business_name.trim(), city: r.city, owner: p?.full_name?.trim() ?? null };
      });
      setShops(list);
      setConfigs(Object.fromEntries((m.data ?? []).map(r => [r.workshop_id, {
        off: r.disabled_modules as string[], mobileOff: (r.mobile_disabled_modules ?? []) as string[],
        on: (r.enabled_modules ?? []) as string[],
      }])));
      setSelected(s => s ?? list[0]?.id ?? null);
    })();
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? shops.filter(s => `${s.business_name} ${s.owner ?? ''} ${s.city ?? ''}`.toLowerCase().includes(q)) : shops;
  }, [shops, search]);

  const shop = shops.find(s => s.id === selected) ?? null;
  const cfg = selected ? configs[selected] ?? EMPTY : EMPTY;
  const off = cfg.off;
  /** Pacotes extras ligados nesta oficina */
  const activeAddons = ADDONS.filter(a => addonOn(a.keys, off, cfg.on));
  /** Etapa da trilha (os módulos dos pacotes ligados não contam: "Só mecânicos + Atendimento" é etapa 1) */
  const currentStage = stageOf(off) ?? stageOf([...off, ...activeAddons.flatMap(a => a.keys.filter(k => !isOptIn(k)))]);

  async function save(workshopId: string, next: Config) {
    const prev = configs[workshopId] ?? EMPTY;
    // Desligado de vez não precisa constar como "só no computador"
    const clean = { off: next.off, mobileOff: next.mobileOff.filter(k => !next.off.includes(k)), on: next.on };
    setConfigs(c => ({ ...c, [workshopId]: clean }));
    setSaving(true);
    const { error } = await supabase.from('workshop_modules').upsert({
      workshop_id: workshopId, disabled_modules: clean.off, mobile_disabled_modules: clean.mobileOff, enabled_modules: clean.on,
      updated_at: new Date().toISOString(), updated_by: user?.id ?? null,
    });
    setSaving(false);
    if (error) {
      setConfigs(c => ({ ...c, [workshopId]: prev }));
      toast.error('Não salvou: ' + error.message);
      return false;
    }
    return true;
  }

  const flip = (list: string[], k: string) => (list.includes(k) ? list.filter(x => x !== k) : [...list, k]);

  function toggle(k: string) {
    if (!selected) return;
    if (!isModule(k)) { save(selected, { ...cfg, off: flip(cfg.off, k) }); return; }
    // Módulo: a base vai junto ao ligar, e quem depende dele sai junto ao desligar
    const m = k as ModuleKey;
    if (moduleOn(cfg, m)) {
      const orphans = dependentsOf([m], activeModules(off, cfg.on));
      if (orphans.length && !confirm(`Estes módulos dependem de ${MODULES[m].label} e serão desligados junto: ${names(orphans)}. Continuar?`)) return;
      save(selected, turnOff(cfg, [m, ...orphans]));
    } else {
      const missing = requirementsOf([m]).filter(d => !moduleOn(cfg, d));
      if (missing.length && !confirm(`${MODULES[m].label} precisa de: ${names(missing)}. Ligar junto?`)) return;
      save(selected, turnOn(cfg, [m, ...missing]));
    }
  }

  function toggleMobile(k: string) {
    if (!selected) return;
    save(selected, { ...cfg, mobileOff: flip(cfg.mobileOff, k) });
  }

  function setGroup(keys: ModuleKey[], on: boolean) {
    if (!selected) return;
    // Liberar = o módulo e todas as ferramentas dele, em qualquer aparelho
    const all = new Set<string>([...keys, ...keys.flatMap(featKeys)]);
    // Opcional não entra no "liberar em massa" (só liga clicando nele); desligar em massa desliga também
    if (on) {
      const missing = requirementsOf(keys.filter(k => !isOptIn(k))).filter(d => !moduleOn(cfg, d) && !keys.includes(d));
      if (missing.length && !confirm(`Este grupo precisa de: ${names(missing)}. Ligar junto?`)) return;
      save(selected, turnOn({ ...cfg, off: off.filter(k => !all.has(k)), mobileOff: cfg.mobileOff.filter(k => !all.has(k)) }, missing));
      return;
    }
    const orphans = dependentsOf(keys, activeModules(off, cfg.on));
    if (orphans.length && !confirm(`Estes módulos dependem do grupo e serão desligados junto: ${names(orphans)}. Continuar?`)) return;
    save(selected, turnOff(cfg, [...keys, ...orphans]));
  }

  /** Coloca a oficina na etapa `n` da trilha: módulos da etapa e das anteriores liberados (com todas as ferramentas,
   *  também no celular); os seguintes desligados. Os opcionais continuam como estavam, menos os que ficariam sem a base (ex.: Nota fiscal sem Peças). */
  async function applyStage(n: number) {
    if (!selected) return;
    const liberated = new Set<string>(STAGES.slice(0, n + 1).flatMap(s => [...s.keys, ...s.keys.flatMap(featKeys)]));
    // Pacotes extras ligados continuam ligados ao trocar de etapa
    const keep = new Set<string>(activeAddons.flatMap(a => a.keys));
    const next: Config = { off: stageOff(n).filter(k => !keep.has(k)), mobileOff: cfg.mobileOff.filter(k => !liberated.has(k)), on: cfg.on };
    const orphans = dependentsOf(next.off as ModuleKey[], activeModules(next.off, next.on));
    if (orphans.length && !confirm(`Nesta etapa ficam sem base e serão desligados: ${names(orphans)}. Continuar?`)) return;
    if (await save(selected, turnOff(next, orphans)))
      toast.success(`Etapa ${n + 1} · ${STAGES[n].label}`);
  }

  /** Pacote extra (ex.: Atendimento): liga ou desliga os módulos dele de uma vez, sem mexer no resto */
  async function toggleAddon(a: (typeof ADDONS)[number]) {
    if (!selected) return;
    const isOn = addonOn(a.keys, cfg.off, cfg.on);
    const keys = new Set<string>([...a.keys, ...a.keys.flatMap(featKeys)]);
    const optIn = a.keys.filter(isOptIn);
    // O que o resto da oficina usa continua ligado (ex.: Clientes, quando a OS está ligada)
    const needed = requirementsOf(activeModules(cfg.off, cfg.on).filter(k => !a.keys.includes(k)));
    const next = isOn
      ? turnOff(cfg, a.keys.filter(k => !needed.includes(k)))
      : { off: cfg.off.filter(k => !keys.has(k)), mobileOff: cfg.mobileOff.filter(k => !keys.has(k)), on: [...new Set([...cfg.on, ...optIn])] };
    if (await save(selected, next)) toast.success(`Pacote ${a.label} ${isOn ? 'desligado' : 'ligado'}`);
  }

  async function copyFrom(sourceId: string) {
    if (!selected || !sourceId) return;
    const src = shops.find(s => s.id === sourceId);
    const from = configs[sourceId] ?? EMPTY;
    if (await save(selected, { off: [...from.off], mobileOff: [...from.mobileOff], on: [...from.on] })) toast.success(`Copiado de ${src?.business_name}`);
  }

  const total = MODULE_KEYS.length;

  return (
    <AdminLayout>
      <div className="mb-4">
        <PageHeader title="Módulos por oficina"
          subtitle={<>
          Escolha o que cada oficina pode usar.
          <details className="mt-1">
            <summary className="cursor-pointer font-semibold text-ofc-info min-h-[32px]">Como funciona</summary>
            <p className="mt-1">
          Módulo desligado some do menu e a tela fica bloqueada para todos da oficina, inclusive o dono.
          Início, Perfil e Avisos ficam sempre liberados. Desmarque “Celular” para liberar o módulo só no computador (fica bloqueado no celular e no tablet).
          Em “Ferramentas” você escolhe o que fica liberado dentro de cada módulo.
          Módulos “opcionais” nascem desligados e só ligam clicando neles (o “Liberar tudo” não liga).
          Em “Plano mensal” você libera o pacote vendido de uma vez. Ligar um módulo liga também o que ele precisa.
          Na “Trilha de liberação” cada etapa soma as anteriores: comece em “Só mecânicos” (oficina que já tem sistema próprio entra direto nas Demandas) e vá subindo.
            </p>
          </details></>} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[300px_minmax(0,1fr)] gap-4 items-start">
        {/* Lista de oficinas */}
        <div className="card p-3">
          <input className="input w-full mb-3" placeholder="Buscar oficina…" value={search} onChange={e => setSearch(e.target.value)} />
          <div className="space-y-1 max-h-[60vh] overflow-y-auto">
            {filtered.map(s => {
              const on = countOn(configs[s.id] ?? EMPTY);
              const active = s.id === selected;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setSelected(s.id)}
                  className={`w-full text-left px-3 py-2 rounded-ofc transition ${active ? 'bg-ofc-primary-soft ring-1 ring-ofc-primary/40' : 'hover:bg-ofc-muted/60'}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-sm truncate">{s.business_name}</span>
                    <span className={`text-[11px] font-bold shrink-0 ${on === total ? 'text-ofc-success' : 'text-ofc-warning'}`}>{on}/{total}</span>
                  </div>
                  <div className="text-xs text-ofc-text-3 truncate">{[s.owner, s.city].filter(Boolean).join(' · ')}</div>
                </button>
              );
            })}
            {!filtered.length && <p className="text-sm text-ofc-text-3 px-3 py-2">Nenhuma oficina.</p>}
          </div>
        </div>

        {/* Módulos da oficina selecionada */}
        {shop ? (
          <div className="card p-4 lg:p-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
              <div>
                <h2 className="text-lg font-bold">{shop.business_name}</h2>
                <p className="text-xs text-ofc-text-3">
                  {countOn(cfg)} de {total} módulos liberados
                  {cfg.mobileOff.filter(isModule).length > 0 && ` · ${cfg.mobileOff.filter(isModule).length} só no computador`}
                  {off.some(k => !isModule(k)) && ` · ${off.filter(k => !isModule(k)).length} ferramentas desligadas`}
                  {saving && ' · salvando…'}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <select className="input text-sm" value="" onChange={e => copyFrom(e.target.value)}>
                  <option value="">Copiar de outra oficina…</option>
                  {shops.filter(s => s.id !== shop.id).map(s => <option key={s.id} value={s.id}>{s.business_name}</option>)}
                </select>
                <button type="button" className="btn-ghost text-sm" onClick={() => setGroup(MODULE_KEYS, true)}>Liberar tudo</button>
                <button type="button" className="btn-ghost text-sm" onClick={() => setGroup(MODULE_KEYS, false)}>Desligar tudo</button>
              </div>
            </div>

            <PlanPicker key={shop.id} workshopId={shop.id} off={off} on={cfg.on} mobileOff={cfg.mobileOff} onApply={next => save(shop.id, next)} />

            <StageTrail current={currentStage} onPick={applyStage} />

            {/* Pacotes extras por cima da etapa */}
            <div className="mb-6 rounded-ofc border border-ofc-line p-3">
              <p className="text-[11px] font-bold uppercase tracking-widest text-ofc-text-3 mb-2">Pacotes extras</p>
              <div className="grid sm:grid-cols-2 gap-2">
                {ADDONS.map(a => {
                  const isOn = addonOn(a.keys, off, cfg.on);
                  return (
                    <div key={a.key} className={`flex items-center gap-3 rounded-lg border px-3 py-2.5 ${isOn ? 'border-ofc-success/30 bg-ofc-success-soft' : 'border-ofc-line'}`}>
                      <span className="text-xl" aria-hidden>{a.icon}</span>
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-semibold text-ofc-text">{a.label} {isOn && <span className="text-[10px] font-bold text-ofc-success uppercase ml-1">ligado</span>}</div>
                        <div className="text-[11px] text-ofc-text-2 leading-snug">{a.desc}</div>
                      </div>
                      <button type="button" onClick={() => toggleAddon(a)}
                        className={`shrink-0 h-9 px-3 rounded-lg text-xs font-bold ${isOn ? 'border border-ofc-line-strong bg-ofc-surface text-ofc-text-2' : 'bg-ofc-success text-white'}`}>
                        {isOn ? 'Desligar' : 'Ligar'}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="space-y-5">
              {MODULE_GROUPS.map(g => {
                const allOn = g.keys.filter(k => !isOptIn(k)).every(k => moduleOn(cfg, k));
                return (
                  <div key={g.label}>
                    <div className="flex items-center justify-between mb-2">
                      <p className="text-[11px] font-bold uppercase tracking-widest text-ofc-text-3">{g.label}</p>
                      <button type="button" className="text-xs font-semibold text-ofc-info hover:underline" onClick={() => setGroup(g.keys, !allOn)}>
                        {allOn ? 'Desligar grupo' : 'Liberar grupo'}
                      </button>
                    </div>
                    <div className="grid sm:grid-cols-2 gap-2">
                      {g.keys.map(k => {
                        const m = MODULES[k];
                        const on = moduleOn(cfg, k);
                        const mobileOn = on && !cfg.mobileOff.includes(k);
                        const feats = FEATURES[k] ?? [];
                        const featsOn = feats.filter(f => !off.includes(f.key)).length;
                        const isOpen = on && expanded.has(k);
                        // Ligado sem a base: a tela abre vazia (ex.: Caixa sem OS)
                        const missing = on ? (DEPENDS_ON[k] ?? []).filter(d => !moduleOn(cfg, d)) : [];
                        return (
                          <div
                            key={k}
                            className={`p-3 rounded-ofc border transition ${on ? 'border-ofc-success/30 bg-ofc-success-soft' : 'border-ofc-line bg-ofc-muted/60 opacity-70'}`}
                          >
                            <div className="flex items-start gap-3">
                              <label className="flex items-start gap-3 flex-1 min-w-0 cursor-pointer">
                                <input type="checkbox" className="mt-1 accent-ofc-success" checked={on} onChange={() => toggle(k)} />
                                <span className="text-lg leading-none mt-0.5">{m.icon}</span>
                                <span className="min-w-0">
                                  <span className="block text-sm font-semibold">
                                    {m.label}
                                    {isOptIn(k) && <span className="ml-1.5 text-[10px] font-bold uppercase tracking-wide text-ofc-info">opcional</span>}
                                  </span>
                                  <span className="block text-xs text-ofc-text-3">{m.desc}</span>
                                </span>
                              </label>
                              {on && <MobileChip on={mobileOn} onClick={() => toggleMobile(k)} />}
                            </div>

                            {missing.length > 0 && (
                              <p className="mt-2 ml-7 text-[11px] font-semibold text-ofc-warning">
                                Depende de {missing.map(d => MODULES[d].label).join(' e ')}: sem isso a tela fica vazia
                              </p>
                            )}

                            {on && k === 'inbox' && <InboxInstance workshopId={shop.id} />}

                            {/* Ferramentas dentro do módulo */}
                            {on && feats.length > 0 && (
                              <button
                                type="button"
                                onClick={() => toggleExpanded(k)}
                                aria-expanded={isOpen}
                                className="mt-2 ml-7 text-xs font-semibold text-ofc-text-2 hover:text-ofc-text inline-flex items-center gap-1"
                              >
                                <span className={`text-[9px] transition-transform ${isOpen ? '' : '-rotate-90'}`}>▼</span>
                                Ferramentas
                                <span className={featsOn === feats.length ? 'text-ofc-success' : 'text-ofc-warning'}>({featsOn}/{feats.length})</span>
                              </button>
                            )}
                            {isOpen && (
                              <div className="mt-2 ml-7 space-y-1">
                                {feats.map(f => {
                                  const fOn = !off.includes(f.key);
                                  const fMobile = fOn && !cfg.mobileOff.includes(f.key);
                                  return (
                                    <div key={f.key} className={`flex items-center gap-2 rounded-lg px-2 py-1.5 ${fOn ? 'bg-ofc-surface' : 'bg-ofc-muted opacity-70'}`}>
                                      <label className="flex items-center gap-2 flex-1 min-w-0 cursor-pointer">
                                        <input type="checkbox" className="accent-ofc-success" checked={fOn} onChange={() => toggle(f.key)} />
                                        <span className="min-w-0">
                                          <span className="block text-xs font-semibold">{f.label}</span>
                                          {f.desc && <span className="block text-[11px] text-ofc-text-3">{f.desc}</span>}
                                        </span>
                                      </label>
                                      {/* Módulo já só no PC: a ferramenta segue o módulo */}
                                      {fOn && mobileOn && <MobileChip small on={fMobile} onClick={() => toggleMobile(f.key)} />}
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="card p-6 text-sm text-ofc-text-3">Selecione uma oficina.</div>
        )}
      </div>
    </AdminLayout>
  );
}

/** Trilha de liberação: etapas acumulativas, da contratação de mecânicos até a gestão completa */
function StageTrail({ current, onPick }: { current: number | null; onPick: (n: number) => void }) {
  return (
    <div className="mb-6 rounded-ofc border border-ofc-line p-3">
      <div className="flex items-center justify-between gap-2 mb-2">
        <p className="text-[11px] font-bold uppercase tracking-widest text-ofc-text-3">Trilha de liberação</p>
        <span className={`text-xs font-semibold ${current === null ? 'text-ofc-warning' : 'text-ofc-success'}`}>
          {current === null ? 'Configuração própria (fora da trilha)' : `Etapa ${current + 1} de ${STAGES.length}`}
        </span>
      </div>
      <ol className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2">
        {STAGES.map((s, n) => {
          const done = current !== null && n <= current;
          return (
            <li key={s.label}>
              <button
                type="button"
                onClick={() => onPick(n)}
                title={`Liberar até aqui: ${s.desc}`}
                className={`w-full h-full text-left rounded-lg border px-2.5 py-2 transition ${n === current
                  ? 'border-ofc-success/30 bg-ofc-success-soft ring-1 ring-ofc-success/30'
                  : done ? 'border-ofc-success/30 bg-ofc-success-soft' : 'border-ofc-line hover:bg-ofc-muted/60'}`}
              >
                <span className={`block text-[10px] font-bold ${done ? 'text-ofc-success' : 'text-ofc-text-3'}`}>
                  {done ? '' : ''}ETAPA {n + 1}
                </span>
                <span className="block text-sm font-semibold leading-tight">{s.label}</span>
                <span className="block text-[11px] text-ofc-text-3 leading-snug mt-0.5">{s.desc}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** Chave Celular / Só PC */
function MobileChip({ on, onClick, small }: { on: boolean; onClick: () => void; small?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={on ? 'Liberado no celular/tablet — clique para liberar só no computador' : 'Só no computador — clique para liberar também no celular/tablet'}
      className={`shrink-0 font-semibold rounded-lg border transition ${small ? 'text-[10px] px-1.5 py-0.5' : 'text-[11px] px-2 py-1'} ${on
        ? 'border-ofc-success/30 bg-ofc-surface text-ofc-success'
        : 'border-ofc-warning/30 bg-ofc-warning-soft text-ofc-warning'}`}
    >
      {on ? <><LcSmartphone className="inline w-3 h-3 mr-1" aria-hidden />Celular</> : <><LcMonitor className="inline w-3 h-3 mr-1" aria-hidden />Só PC</>}
    </button>
  );
}

/** WhatsApp da oficina: status do número e ligar uma instância que já existe na UAZAPI (pelo token) */
function InboxInstance({ workshopId }: { workshopId: string }) {
  const [inst, setInst] = useState<{ status: string; phone_number: string | null; instance_name: string } | null>(null);
  const [token, setToken] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  async function load() {
    const { data } = await supabase.from('whatsapp_instances')
      .select('status, phone_number, instance_name').eq('workshop_id', workshopId).maybeSingle();
    setInst(data ?? null);
  }
  useEffect(() => { load(); setOpen(false); setToken(''); }, [workshopId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function link() {
    if (!token.trim()) return;
    setBusy(true);
    try {
      const r = await inboxCall<{ status: string }>('whatsapp-instance', { action: 'link', workshop_id: workshopId, token: token.trim() });
      toast.success(r.status === 'connected' ? 'Instância ligada e conectada' : 'Instância ligada — falta conectar o número pelo QR code no Inbox');
      setToken('');
      setOpen(false);
      load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não foi possível ligar');
    } finally {
      setBusy(false);
    }
  }

  const connected = inst?.status === 'connected';
  return (
    <div className="mt-2 ml-7 rounded-lg bg-ofc-surface px-2.5 py-2 text-xs space-y-1.5">
      <p className="text-ofc-text-2">
        <span className={`inline-block h-2 w-2 rounded-full mr-1.5 ${connected ? 'bg-ofc-success' : inst ? 'bg-ofc-danger' : 'bg-ofc-line-strong'}`} />
        {!inst ? 'Nenhum número ligado ainda' : connected
          ? `Conectado${inst.phone_number ? ` · ${fmtPhone(inst.phone_number)}` : ''} (${inst.instance_name})`
          : `Desconectado (${inst.instance_name})`}
      </p>
      {open ? (
        <div className="flex gap-1.5">
          <input type="password" className="input !py-1.5 text-xs flex-1" placeholder="Token da instância" value={token}
            onChange={e => setToken(e.target.value)} autoFocus />
          <button type="button" className="btn-primary !py-1.5 !px-2.5 text-xs" disabled={busy || !token.trim()} onClick={link}>
            {busy ? '…' : 'Ligar'}
          </button>
        </div>
      ) : (
        <button type="button" className="font-semibold text-ofc-info hover:underline" onClick={() => setOpen(true)}>
          {inst ? 'Trocar por outra instância (token)' : 'Usar instância que já existe (token)'}
        </button>
      )}
    </div>
  );
}
