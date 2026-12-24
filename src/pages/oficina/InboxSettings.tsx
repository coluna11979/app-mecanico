import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import WorkshopLayout from '@/components/layout/WorkshopLayout';
import { AgentSwitch } from '@/components/agents/AgentHeader';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { useOperator } from '@/lib/operators';
import { toast } from '@/components/ui/Toast';
import {
  DAY_NAMES, DEFAULT_SETTINGS, fillTemplate, useWhatsappSettings, type DayHours, type DayMode, type WaSettings,
} from '@/lib/whatsappSettings';

/** ⚙️ Configurações do WhatsApp: horário de atendimento, ausência e mensagens automáticas (só o gestor) */
export default function InboxSettings() {
  const { currentWorkshop } = useAuth();
  const wid = currentWorkshop?.id ?? null;
  const op = useOperator();
  const role = op.balcao ? op.session?.role ?? null : null;
  const isManager = !role || role === 'gestor';
  const { settings, reload } = useWhatsappSettings(wid);
  const [form, setForm] = useState<WaSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [receptionOn, setReceptionOn] = useState(false);
  const [googleUrl, setGoogleUrl] = useState<string | null>(null);
  const [csOn, setCsOn] = useState(false);

  useEffect(() => { if (settings) setForm(settings); }, [settings]);
  useEffect(() => {
    if (!wid) return;
    supabase.from('ai_agents').select('enabled').eq('workshop_id', wid).eq('template', 'recepcao').maybeSingle()
      .then(({ data }) => setReceptionOn(!!data?.enabled));
    supabase.from('ai_agents').select('enabled').eq('workshop_id', wid).eq('template', 'cs').maybeSingle()
      .then(({ data }) => setCsOn(!!data?.enabled));
    supabase.from('workshops').select('google_review_url').eq('id', wid).maybeSingle()
      .then(({ data }) => setGoogleUrl(data?.google_review_url ?? null));
  }, [wid]);

  const dirty = useMemo(() => !!form && !!settings && JSON.stringify(form) !== JSON.stringify(settings), [form, settings]);
  const set = <K extends keyof WaSettings>(k: K, v: WaSettings[K]) => setForm(f => (f ? { ...f, [k]: v } : f));
  const setDay = (i: number, patch: Partial<DayHours>) =>
    setForm(f => (f ? { ...f, hours: f.hours.map((d, j) => (j === i ? { ...d, ...patch } : d)) } : f));

  async function save() {
    if (!wid || !form) return;
    const bad = form.hours.findIndex(d => d.mode === 'hours' && (!d.start || !d.end || d.start === d.end));
    if (bad >= 0) { toast.error(`Confira o horário de ${DAY_NAMES[bad]}`); return; }
    setSaving(true);
    const { error } = await supabase.from('whatsapp_settings')
      .upsert({ workshop_id: wid, ...form, updated_at: new Date().toISOString() });
    setSaving(false);
    if (error) { toast.error('Não salvou: ' + error.message); return; }
    toast.success('Configurações salvas ✓');
    reload();
  }

  if (!isManager) {
    return <WorkshopLayout><div className="card max-w-md mx-auto text-center py-10 text-steel-600">As configurações do WhatsApp são do gestor.</div></WorkshopLayout>;
  }

  const sample = { nome: 'Carlos', oficina: currentWorkshop?.business_name ?? 'oficina', setor: 'comercial', link_google: googleUrl };

  return (
    <WorkshopLayout>
      <div className="max-w-4xl mx-auto space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl lg:text-3xl font-bold tracking-tight">⚙️ Configurações do WhatsApp</h1>
            <p className="text-xs text-steel-500 dark:text-steel-400 mt-0.5">Horário de atendimento e mensagens que saem sozinhas pelo número da oficina.</p>
          </div>
          <div className="flex gap-2">
            <Link to="/oficina/inbox/bots" className="btn-secondary text-sm !py-2">📣 Bots de anúncio</Link>
            <Link to="/oficina/inbox" className="btn-secondary text-sm !py-2">💬 Abrir conversas</Link>
          </div>
        </div>

        {receptionOn && (
          <div className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-800">
            🤖 A <b>Recepção (assistente virtual)</b> está ligada nesta loja. Nas conversas em que ela atende, a saudação e a ausência não saem — assim o cliente não recebe duas respostas.
          </div>
        )}

        {!form ? (
          <div className="card text-center py-10 text-steel-500">Carregando…</div>
        ) : (
          <>
            {/* ── Horário de atendimento ── */}
            <section className="card space-y-4">
              <Header icon="🕒" title="Horário de atendimento"
                desc="Fora deste horário, quem escrever recebe a mensagem de ausência."
                on={form.hours_enabled} onToggle={() => set('hours_enabled', !form.hours_enabled)} />
              <div className={`grid gap-3 sm:grid-cols-2 lg:grid-cols-3 ${form.hours_enabled ? '' : 'opacity-50 pointer-events-none'}`}>
                {form.hours.map((d, i) => (
                  <DayCard key={i} name={DAY_NAMES[i]} day={d} onChange={p => setDay(i, p)} />
                ))}
              </div>
              <p className="text-[11px] text-steel-400">Aberto = atende o dia todo · Fechado = ausência o dia todo · Horário = só dentro da faixa (horário de Brasília).</p>
            </section>

            {/* ── Ausência ── */}
            <section className={`card space-y-4 ${form.hours_enabled ? '' : 'opacity-60'}`}>
              <div>
                <h2 className="text-lg font-bold flex items-center gap-2">💤 Mensagem de ausência</h2>
                <p className="text-xs text-steel-500">{form.hours_enabled ? 'Vai quando o cliente escreve fora do horário.' : 'Ligue o horário de atendimento acima para usar.'}</p>
              </div>
              <MessageBox value={form.away_message} onChange={v => set('away_message', v)} preview={fillTemplate(form.away_message, sample)} />
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-steel-100 pt-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-steel-800">Máximo de envios por atendimento</p>
                  <p className="text-[11px] text-steel-500">Conta até alguém da equipe responder ou a conversa ser concluída. Nunca mais de 1 por hora.</p>
                </div>
                <input type="number" min={1} max={20} className="input !w-24 text-center" value={form.away_max}
                  onChange={e => set('away_max', Math.min(20, Math.max(1, Number(e.target.value) || 1)))} />
              </div>
              <div className="flex items-center justify-between gap-3 border-t border-steel-100 pt-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-steel-800">Mandar também em conversa que está em andamento</p>
                  <p className="text-[11px] text-steel-500">Desligado: só avisa quem está chegando agora (conversa nova ou parada há {form.greeting_gap_hours} h).</p>
                </div>
                <AgentSwitch on={form.away_when_open} onToggle={() => set('away_when_open', !form.away_when_open)} label="Ausência em conversa em andamento" />
              </div>
            </section>

            {/* ── Mensagens automáticas ── */}
            <section className="card space-y-4">
              <Header icon="👋" title="Mensagem de saudação"
                desc="Vai quando chega uma conversa nova ou o cliente volta depois de um tempo parado (dentro do horário)."
                on={form.greeting_enabled} onToggle={() => set('greeting_enabled', !form.greeting_enabled)} />
              {form.greeting_enabled && (
                <>
                  <MessageBox value={form.greeting_message} onChange={v => set('greeting_message', v)} preview={fillTemplate(form.greeting_message, sample)} />
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-steel-100 pt-3">
                    <p className="text-sm font-semibold text-steel-800">Cliente "voltando" depois de quantas horas parado?</p>
                    <div className="flex items-center gap-2">
                      <input type="number" min={1} max={720} className="input !w-24 text-center" value={form.greeting_gap_hours}
                        onChange={e => set('greeting_gap_hours', Math.min(720, Math.max(1, Number(e.target.value) || 1)))} />
                      <span className="text-sm text-steel-500">horas</span>
                    </div>
                  </div>
                </>
              )}
            </section>

            <section className="card space-y-4">
              <Header icon="🤝" title="Mensagem de despedida"
                desc="Vai quando alguém clica em ✓ Concluir a conversa."
                on={form.farewell_enabled} onToggle={() => set('farewell_enabled', !form.farewell_enabled)} />
              {form.farewell_enabled && (
                <MessageBox value={form.farewell_message} onChange={v => set('farewell_message', v)} preview={fillTemplate(form.farewell_message, sample)} />
              )}
            </section>

            <section className="card space-y-4">
              <Header icon="↪" title="Mensagem de transferência"
                desc="Já vem marcada e escrita quando a conversa é passada para outro setor (dá para mudar na hora)."
                on={form.transfer_enabled} onToggle={() => set('transfer_enabled', !form.transfer_enabled)} />
              {form.transfer_enabled && (
                <MessageBox value={form.transfer_message} onChange={v => set('transfer_message', v)} preview={fillTemplate(form.transfer_message, sample)} withSector />
              )}
            </section>

            {/* ── Avaliação do atendimento ── */}
            <section className="card space-y-4">
              <Header icon="⭐" title="Avaliação do atendimento"
                desc={`Depois que a OS é concluída, o cliente recebe pelo WhatsApp uma pesquisa de 1 a 5. Sem OS concluída, não há pesquisa.`}
                on={form.survey_enabled} onToggle={() => set('survey_enabled', !form.survey_enabled)} />
              {form.survey_enabled && csOn && (
                <div className="rounded-xl border border-pending-500/30 bg-pending-500/10 px-3 py-2 text-xs text-pending-700">
                  O <b>agente de pós-venda (CS)</b> está ligado e já pede a avaliação no Google depois da OS. Enquanto ele estiver ligado, esta pesquisa não sai, para o cliente não receber duas.
                </div>
              )}
              {form.survey_enabled && (
                <div className="space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-steel-50 dark:bg-steel-800/40 px-3 py-2.5">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-steel-800 dark:text-steel-100">Enviar quanto tempo depois da OS concluída</p>
                      <p className="text-[11px] text-steel-500">{form.hours_enabled ? 'Fora do horário de atendimento, espera a loja abrir.' : 'Só de segunda a sábado, das 8h às 20h — fora disso, espera.'}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <input type="number" min={0} max={72} className="input !w-20 text-center" value={form.survey_delay_hours}
                        onChange={e => set('survey_delay_hours', Math.min(72, Math.max(0, Number(e.target.value) || 0)))} />
                      <span className="text-sm text-steel-500">horas</span>
                    </div>
                  </div>

                  <Field label="Pergunta enviada ao cliente">
                    <MessageBox value={form.survey_message} onChange={v => set('survey_message', v)} preview={fillTemplate(form.survey_message, sample)} />
                  </Field>

                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-steel-50 dark:bg-steel-800/40 px-3 py-2.5">
                    <p className="text-sm font-semibold text-steel-800 dark:text-steel-100">Nota boa a partir de</p>
                    <div className="grid grid-cols-4 gap-1 rounded-lg bg-steel-100 dark:bg-steel-800 p-1">
                      {[2, 3, 4, 5].map(n => (
                        <button key={n} type="button" onClick={() => set('survey_high_min', n)}
                          className={`rounded-md px-3 py-1.5 text-xs font-bold ${form.survey_high_min === n ? 'bg-white text-steel-900 shadow-sm' : 'text-steel-500'}`}>{n}</button>
                      ))}
                    </div>
                  </div>

                  <Field label={`😀 Nota ${form.survey_high_min} ou mais — agradecimento`}
                    hint={googleUrl ? 'Use {link_google} para mandar o link de avaliação da loja no Google.' : 'A loja ainda não tem link do Google cadastrado (Avaliações Google) — o {link_google} some da mensagem.'}>
                    <MessageBox value={form.survey_thanks_high} onChange={v => set('survey_thanks_high', v)} preview={fillTemplate(form.survey_thanks_high, sample)} withGoogle />
                  </Field>

                  <Field label={`😞 Nota ${form.survey_high_min - 1} ou menos — pergunta o motivo`}
                    hint="A conversa volta para Aguardando com um aviso na conversa, para alguém resolver. Vazia = não pergunta.">
                    <MessageBox value={form.survey_ask_reason} onChange={v => set('survey_ask_reason', v)} preview={fillTemplate(form.survey_ask_reason, sample)} />
                  </Field>

                  <Field label="Depois que o cliente conta o motivo">
                    <MessageBox value={form.survey_thanks_low} onChange={v => set('survey_thanks_low', v)} preview={fillTemplate(form.survey_thanks_low, sample)} />
                  </Field>

                  <Field label="Resposta que não é nota" hint="Vai uma vez. Se de novo não vier nota, a pesquisa é cancelada e a mensagem segue normal.">
                    <MessageBox value={form.survey_invalid} onChange={v => set('survey_invalid', v)} preview={fillTemplate(form.survey_invalid, sample)} />
                  </Field>

                  <div className="grid gap-3 sm:grid-cols-2 border-t border-steel-100 pt-4">
                    <NumberField label="Tempo para responder" suffix="horas" min={1} max={168}
                      hint="Depois disso a pesquisa expira." value={form.survey_timeout_hours} onChange={v => set('survey_timeout_hours', v)} />
                    <NumberField label="Intervalo entre pesquisas" suffix="horas" min={1} max={720}
                      hint="Duas OS do mesmo cliente nesse intervalo = uma pesquisa só." value={form.survey_interval_hours} onChange={v => set('survey_interval_hours', v)} />
                  </div>
                  <p className="text-[11px] text-steel-400">As notas aparecem no 📊 Painel do WhatsApp: média, por atendente e as notas baixas com o motivo.</p>
                </div>
              )}
            </section>
          </>
        )}
      </div>

      {/* Salvar fixo embaixo */}
      {form && (
        <div className="sticky bottom-0 z-30 mt-5 -mx-4 sm:mx-0 sm:rounded-t-xl border-t border-steel-200 bg-white/95 dark:bg-steel-900/95 backdrop-blur px-4 py-3">
          <div className="max-w-4xl mx-auto flex items-center justify-end gap-2">
            {dirty && <span className="text-xs text-pending-700 mr-auto">Alterações não salvas</span>}
            {dirty && <button type="button" className="btn-ghost text-sm" onClick={() => settings && setForm(settings)}>Desfazer</button>}
            <button type="button" className="btn-ghost text-sm" title="Volta todos os textos e horários para o padrão (não salva sozinho)"
              onClick={() => setForm({ ...DEFAULT_SETTINGS })}>Restaurar padrão</button>
            <button type="button" className="btn-primary text-sm" disabled={saving || !dirty} onClick={save}>{saving ? 'Salvando…' : '💾 Salvar'}</button>
          </div>
        </div>
      )}
    </WorkshopLayout>
  );
}

function Header({ icon, title, desc, on, onToggle }: { icon: string; title: string; desc: string; on: boolean; onToggle: () => void }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 className="text-lg font-bold flex items-center gap-2">{icon} {title}</h2>
        <p className="text-xs text-steel-500">{desc}</p>
      </div>
      <AgentSwitch on={on} onToggle={onToggle} label={title} />
    </div>
  );
}

const MODES: { key: DayMode; label: string }[] = [
  { key: 'open', label: 'Aberto' }, { key: 'closed', label: 'Fechado' }, { key: 'hours', label: 'Horário' },
];

function DayCard({ name, day, onChange }: { name: string; day: DayHours; onChange: (p: Partial<DayHours>) => void }) {
  return (
    <div className="rounded-xl border border-steel-200 p-3 space-y-2.5">
      <p className="text-sm font-bold text-steel-800">{name}</p>
      <div className="grid grid-cols-3 gap-1 rounded-lg bg-steel-100 p-1">
        {MODES.map(m => (
          <button key={m.key} type="button" onClick={() => onChange({ mode: m.key })}
            className={`rounded-md py-1.5 text-xs font-semibold transition-colors ${day.mode === m.key
              ? m.key === 'closed' ? 'bg-white text-alert-600 shadow-sm' : 'bg-white text-steel-900 shadow-sm'
              : 'text-steel-500 hover:text-steel-700'}`}>
            {m.label}
          </button>
        ))}
      </div>
      {day.mode === 'hours' ? (
        <div className="flex items-center gap-2">
          <input type="time" className="input !py-1.5 text-sm" value={day.start} onChange={e => onChange({ start: e.target.value })} />
          <span className="text-xs text-steel-500">às</span>
          <input type="time" className="input !py-1.5 text-sm" value={day.end} onChange={e => onChange({ end: e.target.value })} />
        </div>
      ) : (
        <p className={`text-xs py-2 ${day.mode === 'closed' ? 'text-alert-600' : 'text-signal-700'}`}>
          {day.mode === 'closed' ? 'Ausência o dia todo' : 'Atende o dia todo'}
        </p>
      )}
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

function NumberField({ label, hint, suffix, min, max, value, onChange }: {
  label: string; hint: string; suffix: string; min: number; max: number; value: number; onChange: (v: number) => void;
}) {
  return (
    <div>
      <p className="text-sm font-semibold text-steel-800 dark:text-steel-100">{label}</p>
      <p className="text-[11px] text-steel-500 mb-1.5">{hint}</p>
      <div className="flex items-center gap-2">
        <input type="number" min={min} max={max} className="input !w-24 text-center" value={value}
          onChange={e => onChange(Math.min(max, Math.max(min, Number(e.target.value) || min)))} />
        <span className="text-sm text-steel-500">{suffix}</span>
      </div>
    </div>
  );
}

function MessageBox({ value, onChange, preview, withSector, withGoogle }: {
  value: string; onChange: (v: string) => void; preview: string; withSector?: boolean; withGoogle?: boolean;
}) {
  const vars = ['{nome}', '{oficina}', ...(withSector ? ['{setor}'] : []), ...(withGoogle ? ['{link_google}'] : [])];
  return (
    <div className="space-y-2">
      <textarea className="input text-sm min-h-[88px]" value={value} onChange={e => onChange(e.target.value)} />
      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-steel-500">
        Clique para inserir:
        {vars.map(v => (
          <button key={v} type="button" onClick={() => onChange(`${value}${value.endsWith(' ') || !value ? '' : ' '}${v}`)}
            className="rounded-md bg-steel-100 px-1.5 py-0.5 font-mono text-steel-700 hover:bg-steel-200">{v}</button>
        ))}
        <span className="text-steel-400">— {'{nome}'} = primeiro nome do cliente (some se não souber)</span>
      </div>
      <div className="rounded-xl bg-[#e7f6dd] dark:bg-emerald-950/40 px-3 py-2 text-sm text-steel-800 dark:text-steel-100 whitespace-pre-wrap">
        <span className="block text-[10px] font-bold uppercase tracking-wider text-emerald-700 mb-0.5">Como o cliente vê</span>
        {preview || <span className="text-steel-400">(vazia — não envia)</span>}
      </div>
    </div>
  );
}
