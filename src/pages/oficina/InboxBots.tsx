import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import WorkshopLayout from '@/components/layout/WorkshopLayout';
import { AgentSwitch } from '@/components/agents/AgentHeader';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { useOperator } from '@/lib/operators';
import { toast } from '@/components/ui/Toast';
import { EXAMPLE_BOTS, pickBot, useAdBots, type AdBot } from '@/lib/adBots';
import { oficinaTemplate } from '@/lib/flowEngine';

type Sector = { id: string; name: string; icon: string };
const EMPTY = {
  name: '', keywords: [], enabled: true, welcome_message: 'Olá, {nome}! 👋 Que bom que você veio pelo nosso anúncio.',
  question: '', buttons: [], closing_message: 'Obrigado! Já avisei nossa equipe — em instantes alguém te atende por aqui. 😉',
  sector_id: null, valid_until: null,
};

/** 📣 Bots de anúncio: recepcionam quem chega pelo anúncio e entregam para a equipe (só o gestor) */
export default function InboxBots() {
  const { currentWorkshop } = useAuth();
  const wid = currentWorkshop?.id ?? null;
  const op = useOperator();
  const role = op.balcao ? op.session?.role ?? null : null;
  const isManager = !role || role === 'gestor';
  const { bots, reload } = useAdBots(wid);
  const [sectors, setSectors] = useState<Sector[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const [test, setTest] = useState('');
  const [seeding, setSeeding] = useState(false);

  useEffect(() => {
    if (!wid) return;
    supabase.from('whatsapp_sectors').select('id, name, icon').eq('workshop_id', wid).eq('active', true).order('position')
      .then(({ data }) => setSectors((data ?? []) as Sector[]));
    const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
    supabase.from('whatsapp_bot_sessions').select('bot_id').eq('workshop_id', wid).gte('started_at', since)
      .then(({ data }) => {
        const c: Record<string, number> = {};
        (data ?? []).forEach((r: { bot_id: string | null }) => { if (r.bot_id) c[r.bot_id] = (c[r.bot_id] ?? 0) + 1; });
        setCounts(c);
      });
  }, [wid, bots]);

  const today = new Date().toLocaleDateString('en-CA');
  const live = useMemo(() => (bots ?? []).filter(b => b.enabled && (!b.valid_until || b.valid_until >= today)), [bots, today]);
  const tested = test.trim() ? pickBot(live, test) : null;

  async function seed() {
    if (!wid) return;
    setSeeding(true);
    const { error } = await supabase.from('whatsapp_ad_bots').insert(EXAMPLE_BOTS.map((b, i) => ({ ...b, workshop_id: wid, position: i })));
    setSeeding(false);
    if (error) { toast.error('Não criou: ' + error.message); return; }
    toast.success('3 bots de exemplo criados (desligados) — ajuste e ligue quando for usar');
    void reload();
  }

  /** Bot novo já nasce com o modelo de recepção da oficina, pronto para ajustar no editor */
  async function createBot() {
    if (!wid) return;
    setCreating(true);
    const { data, error } = await supabase.from('whatsapp_ad_bots').insert({
      ...EMPTY, workshop_id: wid, name: 'Recepção do anúncio', enabled: false, position: bots?.length ?? 0, flow: oficinaTemplate(),
    }).select('id').single();
    setCreating(false);
    if (error || !data) { toast.error('Não criou: ' + (error?.message ?? '')); return; }
    navigate(`/oficina/inbox/bots/${data.id}`);
  }

  async function toggle(b: AdBot) {
    const { error } = await supabase.from('whatsapp_ad_bots').update({ enabled: !b.enabled, updated_at: new Date().toISOString() }).eq('id', b.id);
    if (error) toast.error('Não salvou: ' + error.message);
    void reload();
  }

  async function remove(b: AdBot) {
    if (!window.confirm(`Apagar o bot "${b.name}"?`)) return;
    const { error } = await supabase.from('whatsapp_ad_bots').delete().eq('id', b.id);
    if (error) toast.error('Não apagou: ' + error.message);
    void reload();
  }

  if (!isManager) {
    return <WorkshopLayout><div className="card max-w-md mx-auto text-center py-10 text-steel-600">Os bots de anúncio são configurados pelo gestor.</div></WorkshopLayout>;
  }

  return (
    <WorkshopLayout>
      <div className="max-w-4xl mx-auto space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl lg:text-3xl font-bold tracking-tight">📣 Bots de anúncio</h1>
            <p className="text-xs text-steel-500 dark:text-steel-400 mt-0.5">
              Recebem quem chega pelo anúncio, fazem uma pergunta rápida e passam para a equipe. Não vendem nem passam preço.
            </p>
          </div>
          <div className="flex gap-2">
            <Link to="/oficina/inbox/configuracoes" className="btn-secondary text-sm !py-2">⚙️ Configurações</Link>
            <button type="button" className="btn-primary text-sm !py-2" disabled={creating} onClick={createBot}>{creating ? 'Criando…' : '+ Novo bot'}</button>
          </div>
        </div>

        <div className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900 space-y-1">
          <p><b>Como funciona:</b> no anúncio, coloque uma mensagem pronta (ex.: <i>“Quero a promoção do pneu 175/60/14”</i>). Quando ela chega, o bot com a palavra-chave responde, marca a conversa com o anúncio e entrega para o setor escolhido.</p>
          <p className="text-xs text-sky-800">Não responde se alguém da equipe falou com o cliente nas últimas 12 h. Nessas conversas a saudação e a Recepção (IA) ficam quietas.</p>
        </div>

        {/* Testar mensagem */}
        <div className="card space-y-2">
          <p className="text-sm font-semibold text-steel-800 dark:text-steel-100">🧪 Testar mensagem do anúncio</p>
          <input className="input" value={test} onChange={e => setTest(e.target.value)} placeholder="Cole aqui a mensagem pronta do anúncio" />
          {test.trim() && (
            <p className={`text-sm ${tested ? 'text-emerald-700' : 'text-steel-500'}`}>
              {tested ? <>✓ Quem responde: <b>{tested.name}</b></> : 'Nenhum bot ligado responde a essa mensagem — ela segue o atendimento normal.'}
            </p>
          )}
        </div>

        {bots == null ? <div className="card text-center py-10 text-steel-500">Carregando…</div>
          : bots.length === 0 ? (
            <div className="card text-center py-10 space-y-3">
              <p className="text-steel-600">Nenhum bot ainda.</p>
              <button type="button" className="btn-primary min-h-[44px]" disabled={seeding} onClick={seed}>
                {seeding ? 'Criando…' : 'Começar com 3 exemplos (check-up, troca de óleo, pneu)'}
              </button>
            </div>
          ) : (
            <ul className="space-y-3">
              {bots.map(b => {
                const expired = !!b.valid_until && b.valid_until < today;
                const sector = sectors.find(s => s.id === b.sector_id);
                return (
                  <li key={b.id} className="card !p-4">
                    <div className="flex items-start gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-bold text-steel-900 dark:text-steel-100">{b.name}</p>
                          {expired && <span className="rounded-full bg-steel-100 px-2 py-0.5 text-[11px] font-semibold text-steel-600">Venceu em {new Date(b.valid_until + 'T12:00').toLocaleDateString('pt-BR')}</span>}
                          {!expired && b.valid_until && <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[11px] font-semibold text-sky-800">até {new Date(b.valid_until + 'T12:00').toLocaleDateString('pt-BR')}</span>}
                        </div>
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {b.keywords.map(k => <span key={k} className="rounded bg-steel-100 dark:bg-steel-700/60 px-1.5 py-0.5 text-[11px] font-mono text-steel-700 dark:text-steel-200">{k}</span>)}
                          {b.keywords.length === 0 && <span className="text-[11px] text-red-600">Sem palavra-chave: nunca responde</span>}
                        </div>
                        <p className="mt-1.5 text-xs text-steel-500">
                          {b.question?.trim() ? `Pergunta: ${b.question}` : 'Sem pergunta'}{b.buttons.length ? ` · ${b.buttons.length} botões` : ''}
                          {' · '}{sector ? `vai para ${sector.icon} ${sector.name}` : 'fica no setor atual'}
                          {' · '}<b>{counts[b.id] ?? 0}</b> conversa{(counts[b.id] ?? 0) === 1 ? '' : 's'} em 30 dias
                        </p>
                      </div>
                      <AgentSwitch on={b.enabled} onToggle={() => toggle(b)} label={`Ligar ${b.name}`} />
                    </div>
                    <div className="mt-2 flex gap-2">
                      <button type="button" className="btn-secondary text-sm min-h-[40px]" onClick={() => navigate(`/oficina/inbox/bots/${b.id}`)}>✏️ Editar fluxo</button>
                      <button type="button" className="btn-ghost text-sm min-h-[40px] text-red-600" onClick={() => remove(b)}>Apagar</button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
      </div>

    </WorkshopLayout>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <p className="text-sm font-semibold text-steel-800 dark:text-steel-100">{label}</p>
      {hint && <p className="text-[11px] text-steel-500 -mt-1">{hint}</p>}
      {children}
    </div>
  );
}
