import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import WorkshopLayout from '@/components/layout/WorkshopLayout';
import { AgentSwitch } from '@/components/agents/AgentHeader';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { useOperator } from '@/lib/operators';
import { toast } from '@/components/ui/Toast';
import { EXAMPLE_BOTS, pickBot, useAdBots, type AdBot } from '@/lib/adBots';
import { fillTemplate } from '@/lib/whatsappSettings';

type Sector = { id: string; name: string; icon: string };
type Draft = Omit<AdBot, 'id' | 'workshop_id' | 'position'> & { id?: string };

const EMPTY: Draft = {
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
  const [editing, setEditing] = useState<Draft | null>(null);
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
    toast.success('3 bots de exemplo criados — ajuste os textos e ligue o que for usar');
    void reload();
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
            <button type="button" className="btn-primary text-sm !py-2" onClick={() => setEditing({ ...EMPTY })}>+ Novo bot</button>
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
                      <button type="button" className="btn-secondary text-sm min-h-[40px]" onClick={() => setEditing({ ...b, question: b.question ?? '' })}>Editar</button>
                      <button type="button" className="btn-ghost text-sm min-h-[40px] text-red-600" onClick={() => remove(b)}>Apagar</button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
      </div>

      {editing && wid && (
        <BotEditor draft={editing} sectors={sectors} workshopId={wid} shopName={currentWorkshop?.business_name ?? 'oficina'}
          position={bots?.length ?? 0} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void reload(); }} />
      )}
    </WorkshopLayout>
  );
}

function BotEditor({ draft, sectors, workshopId, shopName, position, onClose, onSaved }: {
  draft: Draft; sectors: Sector[]; workshopId: string; shopName: string; position: number; onClose: () => void; onSaved: () => void;
}) {
  const [d, setD] = useState<Draft>(draft);
  const [kw, setKw] = useState('');
  const [withButtons, setWithButtons] = useState(draft.buttons.length > 0);
  const [saving, setSaving] = useState(false);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD(x => ({ ...x, [k]: v }));
  const vars = { nome: 'Carlos', oficina: shopName };

  function addKeyword() {
    const parts = kw.split(/[,;\n]/).map(s => s.trim()).filter(Boolean);
    if (!parts.length) return;
    set('keywords', [...new Set([...d.keywords, ...parts])].slice(0, 15));
    setKw('');
  }

  async function save() {
    const keywords = [...new Set([...d.keywords, ...kw.split(/[,;\n]/).map(s => s.trim()).filter(Boolean)])];
    if (!d.name.trim()) { toast.error('Dê um nome ao bot'); return; }
    if (!keywords.length) { toast.error('Coloque pelo menos uma palavra-chave'); return; }
    if (!d.welcome_message.trim() && !d.question?.trim()) { toast.error('Escreva a mensagem de boas-vindas'); return; }
    const buttons = withButtons ? d.buttons.map(b => b.trim()).filter(Boolean).slice(0, 3) : [];
    if (withButtons && d.question?.trim() && buttons.length === 0) { toast.error('Escreva os botões ou desligue "com botões"'); return; }
    const row = {
      workshop_id: workshopId, name: d.name.trim(), keywords, enabled: d.enabled,
      welcome_message: d.welcome_message, question: d.question?.trim() || null, buttons: d.question?.trim() ? buttons : [],
      closing_message: d.closing_message, sector_id: d.sector_id || null, valid_until: d.valid_until || null,
      updated_at: new Date().toISOString(),
    };
    setSaving(true);
    const { error } = d.id
      ? await supabase.from('whatsapp_ad_bots').update(row).eq('id', d.id)
      : await supabase.from('whatsapp_ad_bots').insert({ ...row, position });
    setSaving(false);
    if (error) { toast.error('Não salvou: ' + error.message); return; }
    toast.success('Bot salvo ✓');
    onSaved();
  }

  const hasQ = !!d.question?.trim();
  const btns = withButtons ? d.buttons.filter(b => b.trim()) : [];

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 p-0 sm:p-4" onClick={onClose}>
      <div className="w-full sm:max-w-3xl max-h-[92vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl bg-white dark:bg-steel-900 p-5 space-y-5" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold">{d.id ? 'Editar bot' : 'Novo bot de anúncio'}</h2>
          <button type="button" className="btn-ghost min-h-[40px]" onClick={onClose}>✕</button>
        </div>

        <div className="grid md:grid-cols-[1fr_260px] gap-5">
          <div className="space-y-4">
            <Field label="Nome do bot" hint="Aparece na conversa: “📣 Veio do anúncio: …”">
              <input className="input" maxLength={60} value={d.name} onChange={e => set('name', e.target.value)} placeholder="Ex.: Promoção pneu 175/60/14" />
            </Field>

            <Field label="Palavras-chave" hint="Use as palavras da mensagem pronta do anúncio. Acento, maiúscula e pontuação não importam; a ordem também não.">
              <div className="flex gap-2">
                <input className="input" value={kw} onChange={e => setKw(e.target.value)} placeholder="Ex.: pneu 175/60/14"
                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addKeyword(); } }} />
                <button type="button" className="btn-secondary min-h-[44px]" onClick={addKeyword}>Adicionar</button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {d.keywords.map(k => (
                  <button key={k} type="button" onClick={() => set('keywords', d.keywords.filter(x => x !== k))}
                    className="rounded-full bg-steel-100 dark:bg-steel-700/60 px-2.5 py-1 text-xs font-mono" title="Tirar">{k} ✕</button>
                ))}
              </div>
            </Field>

            <Field label="Boas-vindas" hint="Use {nome} e {oficina}.">
              <textarea className="input min-h-[80px]" value={d.welcome_message} onChange={e => set('welcome_message', e.target.value)} />
            </Field>

            <Field label="Pergunta (opcional)" hint="Uma pergunta rápida para adiantar o atendimento. Deixe em branco para não perguntar.">
              <input className="input" value={d.question ?? ''} onChange={e => set('question', e.target.value)} placeholder="Ex.: Qual é o seu carro (modelo e ano)?" />
              {hasQ && (
                <div className="space-y-2 pt-1">
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={withButtons} onChange={e => { setWithButtons(e.target.checked); if (e.target.checked && d.buttons.length === 0) set('buttons', ['', '']); }} />
                    Com botões de resposta (até 3)
                  </label>
                  {withButtons && [0, 1, 2].map(i => (
                    <input key={i} className="input" maxLength={20} placeholder={`Botão ${i + 1}${i === 2 ? ' (opcional)' : ''}`} value={d.buttons[i] ?? ''}
                      onChange={e => { const b = [...d.buttons]; b[i] = e.target.value; set('buttons', b); }} />
                  ))}
                  {withButtons && <p className="text-[11px] text-steel-500">Se o celular do cliente não mostrar botões, a mensagem vai com 1, 2, 3 e o bot entende o número.</p>}
                </div>
              )}
            </Field>

            <Field label="Encerramento" hint="Depois da resposta (ou logo após as boas-vindas, se não tiver pergunta). Com a loja fechada, sai a mensagem de ausência no lugar.">
              <textarea className="input min-h-[70px]" value={d.closing_message} onChange={e => set('closing_message', e.target.value)} />
            </Field>

            <div className="grid sm:grid-cols-2 gap-4">
              <Field label="Setor que recebe">
                <select className="input" value={d.sector_id ?? ''} onChange={e => set('sector_id', e.target.value || null)}>
                  <option value="">Setor atual / padrão</option>
                  {sectors.map(s => <option key={s.id} value={s.id}>{s.icon} {s.name}</option>)}
                </select>
              </Field>
              <Field label="Válido até (opcional)">
                <input type="date" className="input" value={d.valid_until ?? ''} onChange={e => set('valid_until', e.target.value || null)} />
              </Field>
            </div>
          </div>

          {/* Prévia */}
          <div className="space-y-2">
            <p className="text-[10px] font-bold uppercase tracking-wide text-steel-400">Como o cliente vê</p>
            <div className="rounded-2xl bg-[#efeae2] dark:bg-steel-800 p-3 space-y-2 text-sm">
              <Bubble mine={false}>{d.keywords[0] ? `Quero ${d.keywords[0]}` : 'Mensagem do anúncio…'}</Bubble>
              {d.welcome_message.trim() && <Bubble mine>{fillTemplate(d.welcome_message, vars)}</Bubble>}
              {hasQ && (
                <Bubble mine>
                  {fillTemplate(d.question!, vars)}
                  {btns.length > 0 && <div className="mt-2 space-y-1">{btns.map(b => <div key={b} className="rounded-md bg-white/80 py-1 text-center text-xs font-semibold text-sky-700">{b}</div>)}</div>}
                </Bubble>
              )}
              {hasQ && <Bubble mine={false}>{btns[0] ?? 'Gol 2015'}</Bubble>}
              {d.closing_message.trim() && <Bubble mine>{fillTemplate(d.closing_message, vars)}</Bubble>}
            </div>
            <p className="text-[11px] text-steel-500">Depois disso a conversa fica “Aguardando” para a equipe.</p>
          </div>
        </div>

        <div className="flex justify-end gap-2 border-t border-steel-100 dark:border-steel-700 pt-4">
          <button type="button" className="btn-ghost min-h-[44px]" onClick={onClose}>Voltar</button>
          <button type="button" className="btn-primary min-h-[44px]" disabled={saving} onClick={save}>{saving ? 'Salvando…' : 'Salvar bot'}</button>
        </div>
      </div>
    </div>
  );
}

function Bubble({ mine, children }: { mine: boolean; children: React.ReactNode }) {
  return (
    <div className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
      <div className={`max-w-[88%] whitespace-pre-wrap break-words rounded-lg px-2.5 py-1.5 text-[13px] text-steel-900 shadow-sm ${mine ? 'bg-[#d9fdd3]' : 'bg-white'}`}>{children}</div>
    </div>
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
