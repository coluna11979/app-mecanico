import { useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import WorkshopLayout from '@/components/layout/WorkshopLayout';
import { useAuth } from '@/contexts/AuthContext';
import { useOperator } from '@/lib/operators';
import ReceptionCard from '@/components/agents/ReceptionCard';
import CsCard from '@/components/agents/CsCard';
import AgentChat from '@/components/agents/AgentChat';
import { useWorkshopModules } from '@/lib/modules';

type AgentKey = 'orcamento' | 'diagnostico' | 'socio';
type Area = 'ia' | 'comunicacao';
const STORE = 'agentes:aba';

/** Cor de cada agente (avatar e destaque do card selecionado) */
const TONE: Record<AgentKey, { tile: string; ring: string; dot: string }> = {
  orcamento:   { tile: 'from-brand-400 to-brand-600',     ring: 'ring-brand-400',   dot: 'bg-brand-500' },
  diagnostico: { tile: 'from-sky-400 to-blue-600',        ring: 'ring-sky-400',     dot: 'bg-sky-500' },
  socio:       { tile: 'from-emerald-400 to-emerald-600', ring: 'ring-emerald-400', dot: 'bg-emerald-500' },
};

type AgentInfo = { key: AgentKey; icon: string; label: string; hint: string; does: string };

export default function Agentes() {
  const { currentWorkshop } = useAuth();
  // O sócio conversa sobre os números (caixa, vendas): sem o Caixa (ex.: pacote Atendimento) não aparece.
  // Também dá para desligar só ele (ferramenta agentes.socio)
  const showPartner = useWorkshopModules(s => !s.off.includes('caixa') && !s.off.includes('agentes.socio'));
  // O Orçamentista abre OS e lança itens: precisa do módulo de Ordens de serviço
  const showBudget = useWorkshopModules(s => !s.off.includes('os'));
  const balcao = useOperator((s) => s.balcao);
  const wid = currentWorkshop?.id;

  const agents = useMemo(() => ([
    showBudget && { key: 'orcamento' as const, icon: '🧾', label: 'Orçamentista', hint: 'Abre e cuida das OS', does: 'Grava no sistema' },
    { key: 'diagnostico' as const, icon: '🩺', label: 'Diagnóstico', hint: 'Causas prováveis do defeito', does: 'Só conversa' },
    showPartner && { key: 'socio' as const, icon: '📊', label: 'Sócio', hint: 'Números da oficina', does: 'Só consulta' },
  ].filter(Boolean) as AgentInfo[]), [showBudget, showPartner]);

  // Área e agente vêm do link (?agente=orcamento | ?area=comunicacao, Busca rápida); senão o último usado
  const [params, setParams] = useSearchParams();
  let saved: string | null = null;
  try { saved = localStorage.getItem(STORE); } catch { /* sem storage */ }
  const isAgent = (k: string | null): k is AgentKey => !!k && agents.some(a => a.key === k);
  const urlAgent = params.get('agente');
  const area: Area = params.get('area') === 'comunicacao' ? 'comunicacao'
    : params.get('area') === 'ia' || isAgent(urlAgent) ? 'ia'
    : saved === 'comunicacao' ? 'comunicacao' : 'ia';
  const active: AgentKey = isAgent(urlAgent) ? urlAgent : isAgent(saved) ? saved : agents[0]?.key ?? 'diagnostico';

  useEffect(() => { try { localStorage.setItem(STORE, area === 'comunicacao' ? 'comunicacao' : active); } catch { /* sem storage */ } }, [area, active]);

  function go(next: { area: Area; agente?: AgentKey }) {
    const p = new URLSearchParams();
    p.set('area', next.area);
    if (next.area === 'ia') p.set('agente', next.agente ?? active);
    setParams(p, { replace: true });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  if (balcao) {
    return (
      <WorkshopLayout>
        <div className="card max-w-xl text-sm text-steel-500">🔒 Os agentes de IA são só para o dono da oficina. Saia do modo balcão para abrir.</div>
      </WorkshopLayout>
    );
  }

  const show = (k: AgentKey) => (area === 'ia' && active === k ? '' : 'hidden');

  return (
    <WorkshopLayout>
      <div className="max-w-6xl space-y-5">
        {/* Cabeçalho: título + troca de área */}
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <div className="text-[10px] font-bold text-steel-500 uppercase tracking-widest">Inteligência artificial</div>
            <h1 className="text-2xl font-bold text-steel-900 mt-0.5">Central de agentes</h1>
            <p className="text-sm text-steel-500 mt-0.5">
              {area === 'ia'
                ? 'Assistentes que trabalham com você dentro do sistema.'
                : `Agentes que falam com os clientes pelo WhatsApp da ${currentWorkshop?.business_name ?? 'oficina'}.`}
            </p>
          </div>
          <div role="tablist" aria-label="Área" className="inline-flex p-1 rounded-xl bg-steel-100 ring-1 ring-steel-200/70 w-full sm:w-auto">
            {([
              { key: 'ia' as const, label: 'Assistentes', icon: '✦' },
              { key: 'comunicacao' as const, label: 'Atendimento', icon: '💬' },
            ]).map(t => (
              <button key={t.key} role="tab" aria-selected={area === t.key} onClick={() => go({ area: t.key })}
                className={`flex-1 sm:flex-none min-h-[44px] px-4 rounded-lg text-sm font-semibold inline-flex items-center justify-center gap-2 transition ${
                  area === t.key ? 'bg-white shadow-sm text-steel-900' : 'text-steel-500 hover:text-steel-800'}`}>
                <span aria-hidden className={area === t.key ? 'text-brand-500' : ''}>{t.icon}</span>{t.label}
              </button>
            ))}
          </div>
        </header>

        {/* Assistentes: lista de agentes à esquerda (no celular, em faixa no topo) e a conversa ao lado.
            Os outros agentes ficam montados e escondidos, sem perder a conversa. */}
        <div className={area === 'ia' ? 'lg:grid lg:grid-cols-[260px_minmax(0,1fr)] lg:gap-5 lg:items-start' : 'hidden'}>
          <nav aria-label="Agentes" className="lg:sticky lg:top-4">
            <div className="hidden lg:block text-[10px] font-bold text-steel-500 uppercase tracking-widest mb-2 px-1">Seus agentes</div>
            <div role="tablist" className="flex lg:flex-col gap-2 overflow-x-auto -mx-4 px-4 lg:mx-0 lg:px-0 pb-1 lg:pb-0 snap-x">
              {agents.map(a => {
                const on = a.key === active;
                const tone = TONE[a.key];
                return (
                  <button key={a.key} role="tab" aria-selected={on} onClick={() => go({ area: 'ia', agente: a.key })}
                    className={`snap-start shrink-0 w-[230px] lg:w-full text-left rounded-2xl p-3 flex items-center gap-3 transition ${
                      on ? `bg-white shadow-md ring-2 ${tone.ring}` : 'bg-white/70 ring-1 ring-steel-200 hover:bg-white hover:shadow-sm'}`}>
                    <span className={`h-11 w-11 shrink-0 rounded-xl bg-gradient-to-br ${tone.tile} grid place-items-center text-xl shadow-sm`} aria-hidden>{a.icon}</span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="font-semibold text-sm text-steel-900 truncate">{a.label}</span>
                        {on && <span className={`h-1.5 w-1.5 rounded-full ${tone.dot}`} aria-hidden />}
                      </span>
                      <span className="block text-xs text-steel-500 truncate">{a.hint}</span>
                      <span className="mt-1 inline-block rounded-md bg-steel-100 px-1.5 py-0.5 text-[10px] font-semibold text-steel-600">{a.does}</span>
                    </span>
                  </button>
                );
              })}
            </div>
            <p className="hidden lg:block text-[11px] text-steel-400 leading-relaxed mt-3 px-1">
              Cada agente guarda a própria conversa. Troque à vontade: nada se perde.
            </p>
          </nav>

          <section className="mt-4 lg:mt-0 min-w-0">
            {wid && showBudget && <div role="tabpanel" className={show('orcamento')}><AgentChat key="orcamento" workshopId={wid} template="orcamento" /></div>}
            {wid && <div role="tabpanel" className={show('diagnostico')}><AgentChat key="diagnostico" workshopId={wid} template="diagnostico" /></div>}
            {wid && showPartner && <div role="tabpanel" className={show('socio')}><AgentChat key="socio" workshopId={wid} template="socio" /></div>}
          </section>
        </div>

        {/* Atendimento: agentes que falam com o cliente */}
        {wid && (
          <div role="tabpanel" className={`grid gap-5 lg:grid-cols-2 lg:items-start ${area === 'comunicacao' ? '' : 'hidden'}`}>
            <section className="space-y-2 min-w-0">
              <div className="flex items-center gap-2 px-1">
                <span className="h-6 w-6 rounded-lg bg-emerald-100 text-emerald-700 grid place-items-center text-xs" aria-hidden>💬</span>
                <h2 className="text-[10px] font-bold text-steel-500 uppercase tracking-widest">Atendimento no WhatsApp</h2>
              </div>
              <ReceptionCard workshopId={wid} />
            </section>
            <section className="space-y-2 min-w-0">
              <div className="flex items-center gap-2 px-1">
                <span className="h-6 w-6 rounded-lg bg-brand-100 text-brand-700 grid place-items-center text-xs" aria-hidden>🔁</span>
                <h2 className="text-[10px] font-bold text-steel-500 uppercase tracking-widest">Pós-venda automático</h2>
              </div>
              <CsCard workshopId={wid} />
            </section>
          </div>
        )}
      </div>
    </WorkshopLayout>
  );
}
