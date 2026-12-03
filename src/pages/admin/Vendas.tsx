import { useEffect, useMemo, useState } from 'react';
import AdminLayout from '@/components/layout/AdminLayout';
import { supabase } from '@/lib/supabase';

// ─── Tipos ────────────────────────────────────────────────────────────────
type Estagio = 'a_abordar' | 'conversando' | 'proposta' | 'assinou' | 'perdeu';
type Segmento = 'proposta' | 'comecando' | 'sumiu' | 'parado' | 'lead';
type TipoMsg = 'primeiro_contato' | 'ativacao' | 'follow_up' | 'proposta' | 'objecao' | 'reengajamento';

interface Oportunidade {
  workshop_id: string; nome: string; cidade: string | null; estado: string | null;
  dono_nome: string | null; dono_telefone: string | null; dono_email: string | null;
  criado_em: string; ultimo_acesso: string | null; acessos: number;
  os_total: number; os_30d: number; os_7d: number; ultima_os: string | null;
  faturado_30d: number; demandas_total: number; equipe: number; plano: string; vip_until: string | null;
}
interface LeadRow { id: string; name: string; phone: string | null; cidade: string | null; estado: string | null; status: string; created_at: string; notas: string | null }
interface Contato {
  id: string; workshop_id: string | null; lead_id: string | null; estagio: Estagio;
  ultimo_contato: string | null; proximo_contato: string | null; notas: string | null; motivo_perda: string | null;
}
interface Playbook {
  produto: string; preco: string | null; inclui: string | null; publico: string | null;
  diferenciais: string | null; objecoes: string | null; oferta: string | null; tom: string | null;
}
interface Alvo {
  key: string; tipo: 'oficina' | 'lead'; id: string; nome: string; pessoa: string | null;
  telefone: string | null; email: string | null; cidade: string; segmento: Segmento;
  score: number; motivos: string[]; contato: Contato | null; o?: Oportunidade; l?: LeadRow;
}
interface Ficha {
  momento: string; resumo: string; chance: string; por_que: string; dor_provavel: string;
  argumento: string; abordagem: TipoMsg; objecoes: { objecao: string; resposta: string }[]; proximo_passo: string;
}
interface Mensagem { mensagem: string; alternativas: string[]; dica: string }

// ─── Constantes ───────────────────────────────────────────────────────────
const SEGMENTOS: Record<Segmento, { label: string; emoji: string; desc: string }> = {
  proposta:  { label: 'Pronta p/ proposta', emoji: '🔥', desc: 'Usa todo dia e ainda está no grátis' },
  comecando: { label: 'Começando',          emoji: '🌱', desc: 'Já lançou OS e segue entrando' },
  sumiu:     { label: 'Sumiu',              emoji: '💤', desc: 'Usou e parou de entrar' },
  parado:    { label: 'Cadastrou e parou',  emoji: '🧊', desc: 'Criou a conta e não lançou nenhuma OS' },
  lead:      { label: 'Lead (sem conta)',   emoji: '🎯', desc: 'Oficina no funil de leads' },
};
const ESTAGIOS: Record<Estagio, { label: string; cls: string }> = {
  a_abordar:   { label: 'A abordar',   cls: 'bg-steel-100 text-steel-600' },
  conversando: { label: 'Conversando', cls: 'bg-blue-50 text-blue-700' },
  proposta:    { label: 'Proposta',    cls: 'bg-pending-50 text-pending-700' },
  assinou:     { label: 'Assinou',     cls: 'bg-signal-50 text-signal-700' },
  perdeu:      { label: 'Perdeu',      cls: 'bg-alert-50 text-alert-700' },
};
const TIPOS_MSG: { key: TipoMsg; label: string }[] = [
  { key: 'primeiro_contato', label: 'Primeiro contato' },
  { key: 'ativacao',         label: 'Ajudar a começar' },
  { key: 'follow_up',        label: 'Follow-up' },
  { key: 'proposta',         label: 'Proposta' },
  { key: 'objecao',          label: 'Responder objeção' },
  { key: 'reengajamento',    label: 'Reengajar' },
];

const hoje = () => new Date().toLocaleDateString('en-CA');
const dias = (iso: string | null) => iso ? Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000) : null;
const primeiroNome = (n: string | null) => (n ?? '').trim().split(/\s+/)[0] || null;
const waLink = (tel: string | null, texto?: string) => {
  let d = (tel ?? '').replace(/\D/g, '');
  if (!d) return null;
  if (d.length <= 11) d = '55' + d;
  return `https://wa.me/${d}${texto ? `?text=${encodeURIComponent(texto)}` : ''}`;
};

// Nota de 0 a 100: quanto mais usa e mais recente, maior a chance de assinar
function pontuar(o: Oportunidade): { score: number; segmento: Segmento; motivos: string[] } {
  const acesso = dias(o.ultimo_acesso);
  const idade = dias(o.criado_em) ?? 0;
  const motivos: string[] = [];
  let s = Math.min(o.os_30d, 60) / 60 * 35;
  if (acesso !== null && acesso <= 3) s += 20; else if (acesso !== null && acesso <= 7) s += 15; else if (acesso !== null && acesso <= 30) s += 6;
  s += Math.min(o.acessos, 50) / 50 * 10;
  s += Math.min(o.equipe, 5) / 5 * 10;
  if (o.demandas_total > 0) s += 5;
  s += idade >= 7 && idade <= 90 ? 10 : idade < 7 ? 5 : 3;

  if (o.os_30d > 0) motivos.push(`${o.os_30d} OS nos últimos 30 dias`);
  else if (o.os_total > 0) motivos.push(`${o.os_total} OS no total, nenhuma no último mês`);
  else motivos.push('nenhuma OS lançada');
  if (acesso === 0) motivos.push('entrou hoje');
  else if (acesso !== null && acesso <= 7) motivos.push(`entrou há ${acesso} dia${acesso > 1 ? 's' : ''}`);
  else if (acesso !== null) motivos.push(`sem entrar há ${acesso} dias`);
  else motivos.push('nunca entrou');
  if (o.equipe > 0) motivos.push(`${o.equipe} na equipe`);
  if (o.demandas_total > 0) motivos.push(`${o.demandas_total} demanda${o.demandas_total > 1 ? 's' : ''} de mecânico`);
  if (idade <= 7) motivos.push(`cadastrou há ${idade} dia${idade === 1 ? '' : 's'}`);

  const segmento: Segmento =
    o.os_30d >= 20 ? 'proposta'
    : o.os_total > 0 && acesso !== null && acesso <= 14 ? 'comecando'
    : o.os_total > 0 ? 'sumiu'
    : 'parado';
  return { score: Math.round(Math.min(100, s)), segmento, motivos };
}

// Contas internas de teste (Check All e Check All 2 são lojas de teste do MecânicoApp)
const CONTA_TESTE = /\bteste\b|check\s*all/i;

const LEAD_SCORE: Record<string, number> = { cadastro_iniciado: 70, interessado: 60, contato_feito: 40, lead_novo: 30 };

// ─── Página ───────────────────────────────────────────────────────────────
export default function AdminVendas() {
  const [aba, setAba] = useState<'abordar' | 'playbook'>('abordar');
  const [ops, setOps] = useState<Oportunidade[]>([]);
  const [leads, setLeads] = useState<LeadRow[]>([]);
  const [contatos, setContatos] = useState<Contato[]>([]);
  const [playbook, setPlaybook] = useState<Playbook | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [filtro, setFiltro] = useState<Segmento | 'todos' | 'retornar' | 'fechados'>('todos');
  const [selKey, setSelKey] = useState<string | null>(null);
  const [mostrarTestes, setMostrarTestes] = useState(false);

  async function load() {
    const [o, l, c, p] = await Promise.all([
      supabase.rpc('admin_vendas_oportunidades'),
      supabase.from('leads').select('id, name, phone, cidade, estado, status, created_at, notas')
        .eq('intent', 'workshop').not('status', 'in', '(convertido,perdido)').order('created_at', { ascending: false }).limit(200),
      supabase.from('admin_vendas_contatos').select('id, workshop_id, lead_id, estagio, ultimo_contato, proximo_contato, notas, motivo_perda'),
      supabase.from('admin_vendas_playbook').select('produto, preco, inclui, publico, diferenciais, objecoes, oferta, tom').eq('id', 1).maybeSingle(),
    ]);
    const e = o.error ?? l.error ?? c.error ?? p.error;
    if (e) setErr(e.message);
    setOps((o.data ?? []) as Oportunidade[]);
    setLeads((l.data ?? []) as LeadRow[]);
    setContatos((c.data ?? []) as Contato[]);
    setPlaybook((p.data ?? null) as Playbook | null);
    setLoading(false);
  }
  useEffect(() => { load(); }, []);

  const alvos = useMemo<Alvo[]>(() => {
    const porWs = new Map(contatos.filter(c => c.workshop_id).map(c => [c.workshop_id!, c]));
    const porLead = new Map(contatos.filter(c => c.lead_id).map(c => [c.lead_id!, c]));
    const a: Alvo[] = ops
      .filter(o => o.plano !== 'vip')
      .filter(o => mostrarTestes || !CONTA_TESTE.test(o.nome ?? ''))
      .map(o => {
        const p = pontuar(o);
        return {
          key: 'w' + o.workshop_id, tipo: 'oficina', id: o.workshop_id, nome: o.nome || '(sem nome)',
          pessoa: o.dono_nome, telefone: o.dono_telefone, email: o.dono_email,
          cidade: [o.cidade, o.estado].filter(Boolean).join('/'), contato: porWs.get(o.workshop_id) ?? null, o, ...p,
        };
      });
    leads.forEach(l => a.push({
      key: 'l' + l.id, tipo: 'lead', id: l.id, nome: l.name, pessoa: l.name, telefone: l.phone, email: null,
      cidade: [l.cidade, l.estado].filter(Boolean).join('/'), segmento: 'lead',
      score: LEAD_SCORE[l.status] ?? 30, motivos: [`no funil: ${l.status.replace(/_/g, ' ')}`, `entrou há ${dias(l.created_at)} dias`],
      contato: porLead.get(l.id) ?? null, l,
    }));
    return a.sort((x, y) => y.score - x.score);
  }, [ops, leads, contatos, mostrarTestes]);

  const fechado = (a: Alvo) => a.contato?.estagio === 'assinou' || a.contato?.estagio === 'perdeu';
  const retornar = (a: Alvo) => !!a.contato?.proximo_contato && a.contato.proximo_contato <= hoje() && !fechado(a);
  const lista = alvos.filter(a =>
    filtro === 'fechados' ? fechado(a)
    : fechado(a) ? false
    : filtro === 'todos' ? true
    : filtro === 'retornar' ? retornar(a)
    : a.segmento === filtro)
    .sort((x, y) => Number(retornar(y)) - Number(retornar(x)) || y.score - x.score);

  const contagem = (s: Segmento) => alvos.filter(a => !fechado(a) && a.segmento === s).length;
  const nRetornar = alvos.filter(retornar).length;
  const sel = alvos.find(a => a.key === selKey) ?? null;
  const playbookVazio = !playbook?.preco || !playbook?.inclui;

  const vips = ops.filter(o => o.plano === 'vip' && !CONTA_TESTE.test(o.nome ?? '')).length;
  const emConversa = contatos.filter(c => c.estagio === 'conversando' || c.estagio === 'proposta').length;
  const assinaram = contatos.filter(c => c.estagio === 'assinou').length;

  return (
    <AdminLayout>
      <div className="flex items-start justify-between gap-4 mb-3 flex-wrap">
        <div>
          <h1 className="admin-h1">Assistente de vendas</h1>
          <p className="text-steel-500 text-sm mt-0.5">Quem chamar hoje para assinar o plano mensal, com a ficha e a mensagem prontas pela IA. Você revisa e manda.</p>
        </div>
        <div className="flex bg-steel-100 rounded-lg p-0.5 text-xs font-semibold">
          {(['abordar', 'playbook'] as const).map(k => (
            <button key={k} onClick={() => setAba(k)}
              className={`px-3 py-1.5 rounded-md ${aba === k ? 'bg-white text-steel-900 shadow-sm' : 'text-steel-500 hover:text-steel-800'}`}>
              {k === 'abordar' ? 'Quem abordar' : `Playbook${playbookVazio ? ' ⚠' : ''}`}
            </button>
          ))}
        </div>
      </div>

      {err && <div className="bg-alert-50 border border-alert-200 rounded-xl p-3 text-sm text-alert-700 mb-4">{err}</div>}

      {aba === 'playbook' ? (
        playbook && <PlaybookForm pb={playbook} onSaved={pb => setPlaybook(pb)} />
      ) : loading ? (
        <div className="admin-card p-10 text-center text-steel-500 text-sm">Carregando…</div>
      ) : (
        <>
          {playbookVazio && (
            <button onClick={() => setAba('playbook')}
              className="w-full text-left bg-pending-50 border border-pending-200 rounded-xl px-3 py-2.5 text-sm text-pending-800 mb-3 hover:bg-pending-100">
              ⚠ <b>Preencha o Playbook</b> (preço e o que o plano inclui). Sem ele, a IA não fala de valor na proposta. <span className="underline">Abrir playbook →</span>
            </button>
          )}

          <div className="flex items-center gap-3 text-xs text-steel-500 flex-wrap mb-3">
            <span><b className="admin-num text-steel-800">{vips}</b> assinante{vips === 1 ? '' : 's'} (VIP)</span>
            <span className="text-steel-300">·</span>
            <span><b className="admin-num text-blue-700">{emConversa}</b> em conversa</span>
            <span className="text-steel-300">·</span>
            <span><b className="admin-num text-signal-700">{assinaram}</b> fechados pelo assistente</span>
            {nRetornar > 0 && (<>
              <span className="text-steel-300">·</span>
              <span className="text-alert-700 font-semibold">⏰ <b className="admin-num">{nRetornar}</b> para retornar hoje</span>
            </>)}
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto pb-2 mb-3 -mx-1 px-1">
            <Chip ativo={filtro === 'todos'} onClick={() => setFiltro('todos')}>Todos <N n={alvos.filter(a => !fechado(a)).length} /></Chip>
            {nRetornar > 0 && <Chip ativo={filtro === 'retornar'} onClick={() => setFiltro('retornar')}>⏰ Retornar hoje <N n={nRetornar} /></Chip>}
            {(Object.keys(SEGMENTOS) as Segmento[]).map(s => (
              <Chip key={s} ativo={filtro === s} onClick={() => setFiltro(s)} title={SEGMENTOS[s].desc}>
                {SEGMENTOS[s].emoji} {SEGMENTOS[s].label} <N n={contagem(s)} />
              </Chip>
            ))}
            <Chip ativo={filtro === 'fechados'} onClick={() => setFiltro('fechados')}>Assinou / Perdeu</Chip>
          </div>

          <div className="grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] gap-3 items-start">
            {/* Lista */}
            <div className="admin-card divide-y divide-steel-100 overflow-hidden">
              {lista.length === 0 && <div className="p-8 text-center text-sm text-steel-400">Ninguém aqui.</div>}
              {lista.map(a => (
                <button key={a.key} onClick={() => setSelKey(a.key)}
                  className={`w-full text-left px-3 py-2.5 flex items-start gap-3 hover:bg-steel-50 ${selKey === a.key ? 'bg-brand-50/60' : ''}`}>
                  <ScoreRing v={a.score} />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-sm font-semibold text-steel-800 truncate">{a.nome}</span>
                      <span className="text-[10px] shrink-0" title={SEGMENTOS[a.segmento].desc}>{SEGMENTOS[a.segmento].emoji}</span>
                    </div>
                    <div className="text-[11px] text-steel-500 truncate">
                      {[primeiroNome(a.pessoa), a.cidade].filter(Boolean).join(' · ')}
                    </div>
                    <div className="text-[11px] text-steel-400 truncate mt-0.5">{a.motivos.slice(0, 3).join(' · ')}</div>
                  </div>
                  <div className="flex flex-col items-end gap-1 shrink-0">
                    {a.contato && <span className={`text-[10px] font-bold rounded px-1.5 py-px ${ESTAGIOS[a.contato.estagio].cls}`}>{ESTAGIOS[a.contato.estagio].label}</span>}
                    {retornar(a) && <span className="text-[10px] font-bold text-alert-600">⏰ hoje</span>}
                    {!retornar(a) && a.contato?.proximo_contato && <span className="text-[10px] text-steel-400 admin-num">{fmt(a.contato.proximo_contato)}</span>}
                  </div>
                </button>
              ))}
              <label className="flex items-center gap-2 px-3 py-2 text-[11px] text-steel-400 cursor-pointer">
                <input type="checkbox" checked={mostrarTestes} onChange={e => setMostrarTestes(e.target.checked)} /> mostrar contas de teste (Check All, "teste")
              </label>
            </div>

            {/* Painel do alvo */}
            <div className="lg:sticky lg:top-4">
              {sel ? (
                <PainelAlvo key={sel.key} a={sel} onChanged={load} />
              ) : (
                <div className="admin-card p-8 text-center text-sm text-steel-400">
                  Escolha uma oficina na lista para ver a ficha e gerar a mensagem.
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </AdminLayout>
  );
}

// ─── Painel de uma oficina/lead ───────────────────────────────────────────
function PainelAlvo({ a, onChanged }: { a: Alvo; onChanged: () => void }) {
  const [estagio, setEstagio] = useState<Estagio>(a.contato?.estagio ?? 'a_abordar');
  const [proximo, setProximo] = useState(a.contato?.proximo_contato ?? '');
  const [notas, setNotas] = useState(a.contato?.notas ?? '');
  const [motivo, setMotivo] = useState(a.contato?.motivo_perda ?? '');
  const [salvando, setSalvando] = useState(false);
  const [salvoMsg, setSalvoMsg] = useState<string | null>(null);

  const [ficha, setFicha] = useState<Ficha | null>(null);
  const [tipo, setTipo] = useState<TipoMsg>(a.segmento === 'parado' ? 'ativacao' : a.segmento === 'sumiu' ? 'reengajamento' : a.segmento === 'proposta' ? 'proposta' : 'primeiro_contato');
  const [contexto, setContexto] = useState('');
  const [msg, setMsg] = useState<Mensagem | null>(null);
  const [gerando, setGerando] = useState<'ficha' | 'mensagem' | null>(null);
  const [erroIa, setErroIa] = useState<string | null>(null);
  const [copiado, setCopiado] = useState<number | null>(null);

  async function salvar(extra?: Partial<Contato>) {
    setSalvando(true); setSalvoMsg(null);
    const payload = {
      ...(a.tipo === 'oficina' ? { workshop_id: a.id } : { lead_id: a.id }),
      estagio, proximo_contato: proximo || null, notas: notas.trim() || null,
      motivo_perda: estagio === 'perdeu' ? (motivo.trim() || null) : null,
      updated_at: new Date().toISOString(), ...extra,
    };
    const { error } = await supabase.from('admin_vendas_contatos')
      .upsert(payload, { onConflict: a.tipo === 'oficina' ? 'workshop_id' : 'lead_id' });
    setSalvando(false);
    if (error) { setSalvoMsg(error.message); return; }
    setSalvoMsg('Salvo ✓');
    onChanged();
  }

  function registrarContato() {
    const novo = estagio === 'a_abordar' ? 'conversando' : estagio;
    const em3 = new Date(Date.now() + 3 * 86_400_000).toLocaleDateString('en-CA');
    setEstagio(novo);
    if (!proximo || proximo <= hoje()) setProximo(em3);
    salvar({ estagio: novo, ultimo_contato: new Date().toISOString(), proximo_contato: !proximo || proximo <= hoje() ? em3 : proximo });
  }

  async function ia(acao: 'ficha' | 'mensagem') {
    setGerando(acao); setErroIa(null);
    const { data, error } = await supabase.functions.invoke('sales-assistant', {
      body: {
        acao, tipo,
        contexto: [contexto, notas ? `Anotações do admin: ${notas}` : ''].filter(Boolean).join('\n'),
        ...(a.tipo === 'oficina' ? { workshop_id: a.id } : { lead_id: a.id }),
      },
    });
    setGerando(null);
    if (error || data?.error) {
      let m = data?.error ?? error?.message ?? 'Erro';
      try { const ctx = (error as any)?.context; if (ctx?.json) m = (await ctx.json()).error ?? m; } catch { /* mantém */ }
      setErroIa(m); return;
    }
    if (acao === 'ficha') {
      setFicha(data.resultado as Ficha);
      const ab = (data.resultado as Ficha).abordagem;
      if (TIPOS_MSG.some(t => t.key === ab)) setTipo(ab);
    } else setMsg(data.resultado as Mensagem);
  }

  function copiar(t: string, i: number) {
    navigator.clipboard?.writeText(t);
    setCopiado(i); setTimeout(() => setCopiado(null), 1500);
  }

  const o = a.o;
  const wa = waLink(a.telefone);

  return (
    <div className="space-y-3">
      {/* Cabeçalho */}
      <div className="admin-card p-3">
        <div className="flex items-start gap-3">
          <ScoreRing v={a.score} grande />
          <div className="flex-1 min-w-0">
            <div className="text-base font-bold text-steel-900 truncate">{a.nome}</div>
            <div className="text-xs text-steel-500">{SEGMENTOS[a.segmento].emoji} {SEGMENTOS[a.segmento].label} · {SEGMENTOS[a.segmento].desc}</div>
            <div className="text-xs text-steel-600 mt-1 space-x-2">
              {a.pessoa && <span>👤 {a.pessoa}</span>}
              {a.telefone && <span className="admin-num">📞 {a.telefone}</span>}
              {a.email && <span className="break-all">✉ {a.email}</span>}
            </div>
          </div>
          {wa && (
            <a href={wa} target="_blank" rel="noreferrer"
              className="shrink-0 text-xs font-semibold bg-emerald-500 hover:bg-emerald-600 text-white rounded-lg px-2.5 py-1.5">WhatsApp</a>
          )}
        </div>
        {o && (
          <div className="grid grid-cols-4 gap-2 mt-3">
            <Kpi label="OS 30 dias" v={o.os_30d} />
            <Kpi label="OS total" v={o.os_total} />
            <Kpi label="Equipe" v={o.equipe} />
            <Kpi label="Último acesso" v={o.ultimo_acesso ? (dias(o.ultimo_acesso) === 0 ? 'hoje' : `${dias(o.ultimo_acesso)}d`) : '—'} />
          </div>
        )}
      </div>

      {/* Registro do contato */}
      <div className="admin-card p-3 space-y-2">
        <div className="flex items-center justify-between">
          <span className="admin-label">Andamento</span>
          {a.contato?.ultimo_contato && <span className="text-[11px] text-steel-400">último contato {fmt(a.contato.ultimo_contato)}</span>}
        </div>
        <div className="flex flex-wrap gap-1">
          {(Object.keys(ESTAGIOS) as Estagio[]).map(k => (
            <button key={k} onClick={() => setEstagio(k)}
              className={`text-xs font-semibold rounded-md px-2 py-1 border ${estagio === k ? `${ESTAGIOS[k].cls} border-current` : 'border-steel-200 text-steel-500 hover:bg-steel-50'}`}>
              {ESTAGIOS[k].label}
            </button>
          ))}
        </div>
        {estagio === 'assinou' && a.tipo === 'oficina' && (
          <p className="text-[11px] text-signal-700 bg-signal-50 rounded-md px-2 py-1.5">
            Fechou? Libere o plano em <a href="/admin/vip" className="underline font-semibold">VIP</a>.
          </p>
        )}
        {estagio === 'perdeu' && (
          <input value={motivo} onChange={e => setMotivo(e.target.value)} placeholder="Motivo (preço, não usa, já tem sistema…)"
            className="w-full px-2.5 py-1.5 border border-steel-200 rounded-lg text-sm" />
        )}
        <div className="flex items-center gap-2">
          <label className="text-xs text-steel-500 shrink-0">Próximo contato</label>
          <input type="date" value={proximo} onChange={e => setProximo(e.target.value)}
            className="px-2 py-1 border border-steel-200 rounded-lg text-sm" />
        </div>
        <textarea value={notas} onChange={e => setNotas(e.target.value)} rows={2}
          placeholder="Anotações da conversa (a IA lê isso para escrever a próxima mensagem)"
          className="w-full px-2.5 py-1.5 border border-steel-200 rounded-lg text-sm resize-y" />
        <div className="flex items-center gap-2 flex-wrap">
          <button onClick={registrarContato} disabled={salvando}
            className="text-xs font-semibold bg-steel-900 hover:bg-steel-800 text-white rounded-lg px-3 py-1.5 disabled:opacity-50">
            ✓ Já chamei hoje
          </button>
          <button onClick={() => salvar()} disabled={salvando}
            className="text-xs font-semibold border border-steel-200 hover:bg-steel-50 rounded-lg px-3 py-1.5 disabled:opacity-50">
            Salvar
          </button>
          {salvoMsg && <span className="text-[11px] text-steel-500">{salvoMsg}</span>}
        </div>
      </div>

      {/* Ficha pela IA */}
      <div className="admin-card p-3">
        <div className="flex items-center justify-between mb-2">
          <span className="admin-label">Ficha de vendas (IA)</span>
          <button onClick={() => ia('ficha')} disabled={!!gerando}
            className="text-xs font-semibold text-brand-600 hover:text-brand-700 disabled:opacity-50">
            {gerando === 'ficha' ? 'Analisando…' : ficha ? '↻ Refazer' : '✨ Gerar ficha'}
          </button>
        </div>
        {ficha ? (
          <div className="space-y-2 text-sm">
            <div className="flex items-center gap-2 flex-wrap">
              <span className={`text-[10px] font-bold uppercase rounded px-1.5 py-px ${ficha.chance === 'alta' ? 'bg-signal-50 text-signal-700' : ficha.chance === 'media' ? 'bg-pending-50 text-pending-700' : 'bg-steel-100 text-steel-600'}`}>
                chance {ficha.chance}
              </span>
              <span className="text-xs text-steel-600">{ficha.momento}</span>
            </div>
            <p className="text-steel-700">{ficha.resumo}</p>
            <Linha t="Por que essa chance" v={ficha.por_que} />
            <Linha t="Dor provável" v={ficha.dor_provavel} />
            <Linha t="Argumento" v={ficha.argumento} />
            <Linha t="Próximo passo" v={ficha.proximo_passo} destaque />
            {ficha.objecoes?.length > 0 && (
              <div>
                <div className="admin-label mb-1">Objeções prováveis</div>
                <div className="space-y-1.5">
                  {ficha.objecoes.map((ob, i) => (
                    <div key={i} className="bg-steel-50 rounded-lg px-2.5 py-1.5">
                      <div className="text-xs font-semibold text-steel-800">“{ob.objecao}”</div>
                      <div className="text-xs text-steel-600 mt-0.5">→ {ob.resposta}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          <p className="text-xs text-steel-400">A IA olha o uso do app e as suas anotações e diz em que momento a oficina está, a dor, o argumento e as objeções.</p>
        )}
      </div>

      {/* Mensagem pela IA */}
      <div className="admin-card p-3 space-y-2">
        <span className="admin-label">Mensagem pronta (IA)</span>
        <div className="flex flex-wrap gap-1">
          {TIPOS_MSG.map(t => (
            <button key={t.key} onClick={() => setTipo(t.key)}
              className={`text-xs font-semibold rounded-md px-2 py-1 border ${tipo === t.key ? 'bg-brand-50 text-brand-700 border-brand-300' : 'border-steel-200 text-steel-500 hover:bg-steel-50'}`}>
              {t.label}
            </button>
          ))}
        </div>
        <textarea value={contexto} onChange={e => setContexto(e.target.value)} rows={2}
          placeholder={tipo === 'objecao' ? 'Cole aqui o que a oficina respondeu (ex.: "tá caro", "já uso caderno")' : 'Algo a mais para a IA considerar? (opcional)'}
          className="w-full px-2.5 py-1.5 border border-steel-200 rounded-lg text-sm resize-y" />
        <button onClick={() => ia('mensagem')} disabled={!!gerando || (tipo === 'objecao' && !contexto.trim())}
          className="w-full bg-brand-500 hover:bg-brand-600 text-white font-semibold text-sm rounded-lg py-2 disabled:opacity-50">
          {gerando === 'mensagem' ? 'Escrevendo…' : '✨ Gerar mensagem'}
        </button>
        {erroIa && <p className="text-xs text-alert-700 bg-alert-50 border border-alert-200 rounded-lg px-2.5 py-1.5">{erroIa}</p>}
        {msg && (
          <div className="space-y-2">
            {[msg.mensagem, ...(msg.alternativas ?? [])].map((t, i) => (
              <div key={i} className={`rounded-lg border px-2.5 py-2 ${i === 0 ? 'border-brand-200 bg-brand-50/40' : 'border-steel-200'}`}>
                <div className="text-[10px] font-bold text-steel-400 uppercase mb-1">{i === 0 ? 'Sugerida' : `Opção ${i + 1}`}</div>
                <p className="text-sm text-steel-800 whitespace-pre-wrap">{t}</p>
                <div className="flex gap-2 mt-1.5">
                  <button onClick={() => copiar(t, i)} className="text-[11px] font-semibold text-steel-600 hover:text-steel-900">
                    {copiado === i ? 'Copiado ✓' : '⧉ Copiar'}
                  </button>
                  {waLink(a.telefone, t) && (
                    <a href={waLink(a.telefone, t)!} target="_blank" rel="noreferrer"
                      className="text-[11px] font-semibold text-emerald-700 hover:text-emerald-800">Abrir no WhatsApp com o texto</a>
                  )}
                </div>
              </div>
            ))}
            {msg.dica && <p className="text-[11px] text-steel-500">💡 {msg.dica}</p>}
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Playbook ─────────────────────────────────────────────────────────────
function PlaybookForm({ pb, onSaved }: { pb: Playbook; onSaved: (pb: Playbook) => void }) {
  const [f, setF] = useState<Playbook>(pb);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function salvar() {
    setSaving(true); setMsg(null);
    const { error } = await supabase.from('admin_vendas_playbook').update({ ...f, updated_at: new Date().toISOString() }).eq('id', 1);
    setSaving(false);
    if (error) { setMsg(error.message); return; }
    setMsg('Playbook salvo ✓ — a IA já usa na próxima ficha/mensagem.');
    onSaved(f);
  }

  const campo = (k: keyof Playbook, label: string, ph: string, rows = 3) => (
    <label className="flex flex-col gap-1">
      <span className="admin-label">{label}</span>
      <textarea value={(f[k] as string) ?? ''} onChange={e => setF({ ...f, [k]: e.target.value })} rows={rows} placeholder={ph}
        className="w-full px-3 py-2 border border-steel-200 rounded-lg text-sm resize-y" />
    </label>
  );

  return (
    <div className="admin-card p-4 max-w-3xl space-y-3">
      <p className="text-sm text-steel-600">Tudo o que a IA sabe sobre o que você vende vem daqui. O que ficar em branco ela não inventa.</p>
      {campo('produto', 'Nome do produto', 'Assinatura MecânicoApp Gestão', 1)}
      {campo('preco', 'Preço', 'Ex.: R$ 197/mês, sem fidelidade, cancela quando quiser', 2)}
      {campo('inclui', 'O que inclui', 'Ex.: OS ilimitadas, orçamento com aprovação pelo link, CRM de clientes, comissão da equipe, financeiro, estoque, site da oficina…', 5)}
      {campo('oferta', 'Oferta / condição de entrada', 'Ex.: 1º mês pela metade; implantação junto com você por vídeo')}
      {campo('publico', 'Para quem é', 'Ex.: oficina com 2+ mecânicos que ainda controla OS no caderno ou planilha')}
      {campo('diferenciais', 'Diferenciais', 'Ex.: chama mecânico verificado quando falta gente; feito por quem é de oficina')}
      {campo('objecoes', 'Objeções e como responder', '"Tá caro" → …\n"Já uso outro sistema" → …\n"Não tenho tempo de aprender" → …', 6)}
      {campo('tom', 'Tom de voz', 'Direto, de igual para igual…', 2)}
      <div className="flex items-center gap-3">
        <button onClick={salvar} disabled={saving}
          className="bg-brand-500 hover:bg-brand-600 text-white font-semibold text-sm px-4 py-2 rounded-lg disabled:opacity-50">
          {saving ? 'Salvando…' : 'Salvar playbook'}
        </button>
        {msg && <span className="text-xs text-steel-500">{msg}</span>}
      </div>
    </div>
  );
}

// ─── Peças pequenas ───────────────────────────────────────────────────────
function Chip({ ativo, onClick, title, children }: { ativo: boolean; onClick: () => void; title?: string; children: React.ReactNode }) {
  return (
    <button onClick={onClick} title={title}
      className={`shrink-0 h-8 inline-flex items-center gap-1.5 px-3 rounded-lg text-xs font-semibold whitespace-nowrap ${ativo ? 'bg-steel-900 text-white' : 'bg-white border border-steel-200 text-steel-600 hover:border-steel-300'}`}>
      {children}
    </button>
  );
}
function N({ n }: { n: number }) {
  return <span className="admin-num text-[10px] font-bold opacity-70">{n}</span>;
}
function ScoreRing({ v, grande }: { v: number; grande?: boolean }) {
  const cor = v >= 60 ? 'text-signal-600' : v >= 35 ? 'text-pending-600' : 'text-steel-400';
  const s = grande ? 44 : 34, r = s / 2 - 3, c = 2 * Math.PI * r;
  return (
    <div className="relative shrink-0" style={{ width: s, height: s }} title={`Chance de assinar: ${v}/100`}>
      <svg width={s} height={s} className="-rotate-90">
        <circle cx={s / 2} cy={s / 2} r={r} fill="none" stroke="currentColor" strokeWidth="3" className="text-steel-100" />
        <circle cx={s / 2} cy={s / 2} r={r} fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={c * (1 - v / 100)} className={cor} />
      </svg>
      <span className={`absolute inset-0 grid place-items-center admin-num font-bold ${grande ? 'text-sm' : 'text-[11px]'} ${cor}`}>{v}</span>
    </div>
  );
}
function Kpi({ label, v }: { label: string; v: number | string }) {
  return (
    <div className="bg-steel-50 rounded-lg px-2 py-1.5">
      <div className="text-[10px] text-steel-500">{label}</div>
      <div className="admin-num text-sm font-bold text-steel-800">{v}</div>
    </div>
  );
}
function Linha({ t, v, destaque }: { t: string; v: string; destaque?: boolean }) {
  if (!v) return null;
  return (
    <div className={destaque ? 'bg-brand-50 rounded-lg px-2.5 py-1.5' : ''}>
      <span className="text-[11px] font-semibold text-steel-500">{t}: </span>
      <span className="text-sm text-steel-700">{v}</span>
    </div>
  );
}
function fmt(iso: string) {
  const d = iso.length === 10 ? new Date(iso + 'T12:00:00') : new Date(iso);
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
}
