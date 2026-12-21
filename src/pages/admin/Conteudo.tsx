import { DragEvent, FormEvent, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import AdminLayout from '@/components/layout/AdminLayout';
import { supabase } from '@/lib/supabase';

/**
 * Central de conteúdo: pautas de redes sociais do MecânicoApp (carrossel, reel, caso real…).
 * As colunas são do admin (admin_conteudo_colunas): nome, cor e ordem livres.
 * O "papel" de cada coluna diz o que ela significa para os números e para o comportamento:
 * agendado pede a data; publicado marca quando foi ao ar.
 * Três visões da mesma lista: Quadro, Lista e Semana.
 */

type Papel = 'ideia' | 'andamento' | 'aprovacao' | 'agendado' | 'publicado';
type Formato = 'carrossel' | 'reel' | 'caso_real' | 'dica' | 'bastidor' | 'post' | 'blog' | 'story';
type Publico = 'mecanico' | 'oficina' | 'ambos';
type Origem = 'os_real' | 'dados_app' | 'noticia' | 'redes' | 'marca' | 'outro';
type Forca = 'forte' | 'media' | 'fraca';
type Vista = 'quadro' | 'lista' | 'semana';
type Agrupar = 'etapa' | 'origem';
type Quadro = 'mecanico' | 'oficina';

interface Coluna { id: string; nome: string; cor: string; papel: Papel; posicao: number; quadro: Quadro }

interface Pauta {
  id: string;
  titulo: string;
  angulo: string | null;
  fonte: string | null;
  formato: Formato;
  publico: Publico;
  origem: Origem;
  horario: string | null;
  forca: Forca;
  coluna_id: string;
  data_publicacao: string | null;
  link_publicado: string | null;
  notas: string | null;
  posicao: number;
  criado_em: string;
  publicado_em: string | null;
}

const PAPEIS: Record<Papel, { label: string; explica: string }> = {
  ideia:     { label: 'Ideias',        explica: 'Pautas para escolher. Mostra as mais fortes primeiro.' },
  andamento: { label: 'Em andamento',  explica: 'Em trabalho: roteiro, gravação, arte…' },
  aprovacao: { label: 'Aprovação',     explica: 'Esperando o seu OK.' },
  agendado:  { label: 'Agendado',      explica: 'Pronto, com dia marcado. Pede a data ao entrar.' },
  publicado: { label: 'Publicado',     explica: 'No ar. Guarda a data em que foi publicado.' },
};

// Classes por extenso para o Tailwind gerar
const CORES: Record<string, { dot: string; faixa: string }> = {
  steel:   { dot: 'bg-steel-400',   faixa: 'bg-steel-400' },
  blue:    { dot: 'bg-blue-500',    faixa: 'bg-blue-500' },
  violet:  { dot: 'bg-violet-500',  faixa: 'bg-violet-500' },
  amber:   { dot: 'bg-amber-500',   faixa: 'bg-amber-500' },
  cyan:    { dot: 'bg-cyan-500',    faixa: 'bg-cyan-500' },
  emerald: { dot: 'bg-emerald-500', faixa: 'bg-emerald-500' },
  brand:   { dot: 'bg-brand-500',   faixa: 'bg-brand-500' },
  rose:    { dot: 'bg-rose-500',    faixa: 'bg-rose-500' },
};
const cor = (c: string) => CORES[c] ?? CORES.steel;

const FORMATOS: Record<Formato, { label: string; emoji: string; faixa: string; chip: string }> = {
  carrossel: { label: 'Carrossel', emoji: '🗂️', faixa: 'bg-brand-500',   chip: 'bg-brand-50 text-brand-700' },
  reel:      { label: 'Reel',      emoji: '🎬', faixa: 'bg-violet-500',  chip: 'bg-violet-50 text-violet-700' },
  caso_real: { label: 'Caso real', emoji: '🔎', faixa: 'bg-emerald-500', chip: 'bg-emerald-50 text-emerald-700' },
  dica:      { label: 'Dica técnica', emoji: '🔧', faixa: 'bg-blue-500', chip: 'bg-blue-50 text-blue-700' },
  bastidor:  { label: 'Bastidor',  emoji: '🎥', faixa: 'bg-amber-500',   chip: 'bg-amber-50 text-amber-700' },
  post:      { label: 'Post',      emoji: '🖼️', faixa: 'bg-cyan-500',    chip: 'bg-cyan-50 text-cyan-700' },
  blog:      { label: 'Blog',      emoji: '📝', faixa: 'bg-rose-500',    chip: 'bg-rose-50 text-rose-700' },
  story:     { label: 'Story',     emoji: '⭕', faixa: 'bg-steel-500',   chip: 'bg-steel-100 text-steel-700' },
};
const PUBLICOS: Record<Publico, { label: string; emoji: string; dot: string; chip: string }> = {
  mecanico: { label: 'Mecânico', emoji: '🔧', dot: 'bg-blue-500',    chip: 'bg-blue-50 text-blue-700' },
  oficina:  { label: 'Oficina',  emoji: '🏪', dot: 'bg-brand-500',   chip: 'bg-brand-50 text-brand-700' },
  ambos:    { label: 'Os dois',  emoji: '🤝', dot: 'bg-violet-500',  chip: 'bg-violet-50 text-violet-700' },
};
const ORIGENS: Record<Origem, { label: string; emoji: string; dot: string; explica: string }> = {
  os_real:   { label: 'OS real',          emoji: '🧾', dot: 'bg-emerald-500', explica: 'Ordem de serviço de oficina (sem dados do cliente)' },
  noticia:   { label: 'Notícia do setor', emoji: '📰', dot: 'bg-blue-500',    explica: 'Matéria, portal ou entidade do setor' },
  redes:     { label: 'Redes sociais',    emoji: '📱', dot: 'bg-violet-500',  explica: 'Métrica de post, direct ou comentário' },
  dados_app: { label: 'Dados do app',     emoji: '📊', dot: 'bg-cyan-500',    explica: 'Números da plataforma (cadastros, demandas…)' },
  marca:     { label: 'Marca e regras',   emoji: '🏷️', dot: 'bg-amber-500',   explica: 'Regra da plataforma, linha editorial, peça aprovada' },
  outro:     { label: 'Outra / sem fonte', emoji: '💡', dot: 'bg-steel-400',  explica: 'Ideia solta' },
};
const HORARIOS = ['07:00', '12:00', '18:00', '21:00'];
const hLabel = (h: string | null) => (h ? `${parseInt(h, 10)}h` : '');
const FORCAS: Record<Forca, { label: string; dot: string; ordem: number }> = {
  forte: { label: 'Forte', dot: 'bg-signal-500',  ordem: 0 },
  media: { label: 'Média', dot: 'bg-pending-500', ordem: 1 },
  fraca: { label: 'Fraca', dot: 'bg-steel-300',   ordem: 2 },
};

const SELECT = 'id, titulo, angulo, fonte, formato, publico, origem, horario, forca, coluna_id, data_publicacao, link_publicado, notas, posicao, criado_em, publicado_em';
const hojeStr = () => new Date().toLocaleDateString('sv-SE');
const fmtData = (d: string) => new Date(d + 'T12:00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
const addDias = (d: string, n: number) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return x.toLocaleDateString('sv-SE'); };
const segundaDe = (d: string) => { const x = new Date(d + 'T12:00:00'); return addDias(d, -((x.getDay() + 6) % 7)); };
const DIAS = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];

type Filtros = { formato: Set<Formato>; origem: Set<Origem>; horario: Set<string>; forca: Set<Forca> };
const filtrosVazios = (): Filtros => ({ formato: new Set(), origem: new Set(), horario: new Set(), forca: new Set() });

// Uma coluna do quadro: etapa (do admin), público ou origem, conforme o "Agrupar por"
interface Grupo { id: string; nome: string; dot: string; papel?: Papel; coluna?: Coluna; dica?: string }

export default function AdminConteudo() {
  const [params, setParams] = useSearchParams();
  const vista = (['quadro', 'lista', 'semana'].includes(params.get('vista') ?? '') ? params.get('vista') : 'quadro') as Vista;
  const agrupar = (params.get('por') === 'origem' ? 'origem' : 'etapa') as Agrupar;
  const quadro = (params.get('quadro') === 'oficina' ? 'oficina' : 'mecanico') as Quadro;
  const setParam = (k: string, v: string | null) => setParams(p => {
    const n = new URLSearchParams(p);
    if (v) n.set(k, v); else n.delete(k);
    return n;
  }, { replace: true });
  const setVista = (v: Vista) => setParam('vista', v === 'quadro' ? null : v);
  const setAgrupar = (a: Agrupar) => setParam('por', a === 'etapa' ? null : a);
  const setQuadro = (q: Quadro) => { setParam('quadro', q === 'mecanico' ? null : q); setExpandidas(new Set()); };

  const [todasColunas, setColunas] = useState<Coluna[]>([]);
  const colunas = useMemo(() => todasColunas.filter(c => c.quadro === quadro), [todasColunas, quadro]);
  const [itens, setItens] = useState<Pauta[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [editing, setEditing] = useState<Pauta | Partial<Pauta> | null>(null);
  const [editCol, setEditCol] = useState<Coluna | 'nova' | null>(null);
  const [busca, setBusca] = useState('');
  const [filtros, setFiltros] = useState<Filtros>(filtrosVazios());
  const [dragId, setDragId] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);
  const [expandidas, setExpandidas] = useState<Set<string>>(new Set());
  const [semana, setSemana] = useState(0);

  async function load() {
    const [c, p] = await Promise.all([
      supabase.from('admin_conteudo_colunas').select('id, nome, cor, papel, posicao, quadro').order('posicao'),
      supabase.from('admin_conteudo').select(SELECT).order('posicao', { ascending: true }),
    ]);
    if (c.error || p.error) setErr((c.error ?? p.error)!.message);
    setColunas((c.data ?? []) as Coluna[]);
    setItens((p.data ?? []) as Pauta[]);
    setLoading(false);
  }
  useEffect(() => { load(); }, []);

  const hoje = hojeStr();
  const colDe = useMemo(() => Object.fromEntries(todasColunas.map(c => [c.id, c])) as Record<string, Coluna>, [todasColunas]);
  // só as pautas do quadro aberto
  const doQuadro = useMemo(() => itens.filter(i => colDe[i.coluna_id]?.quadro === quadro), [itens, colDe, quadro]);
  const papelDe = (p: Pauta): Papel => colDe[p.coluna_id]?.papel ?? 'andamento';
  const primeira = (papel: Papel) => colunas.find(c => c.papel === papel);

  // ---------- números do topo (do quadro aberto, sem filtro)
  const kpi = useMemo(() => {
    const mes = hoje.slice(0, 7);
    const em7 = addDias(hoje, 7);
    const papel = (p: Pauta) => colDe[p.coluna_id]?.papel;
    return {
      prontas: doQuadro.filter(i => papel(i) === 'ideia' && i.forca === 'forte').length,
      ideias: doQuadro.filter(i => papel(i) === 'ideia').length,
      andamento: doQuadro.filter(i => papel(i) === 'andamento' || papel(i) === 'aprovacao').length,
      aguardando: doQuadro.filter(i => papel(i) === 'aprovacao').length,
      agendados7: doQuadro.filter(i => papel(i) === 'agendado' && i.data_publicacao && i.data_publicacao >= hoje && i.data_publicacao <= em7).length,
      semData: doQuadro.filter(i => papel(i) === 'agendado' && !i.data_publicacao).length,
      atrasados: doQuadro.filter(i => papel(i) === 'agendado' && i.data_publicacao && i.data_publicacao < hoje).length,
      publicadosMes: doQuadro.filter(i => papel(i) === 'publicado' && (i.publicado_em ?? '').slice(0, 7) === mes).length,
    };
  }, [doQuadro, colDe, hoje]);

  // ---------- filtros
  const nFiltros = filtros.formato.size + filtros.origem.size + filtros.horario.size + filtros.forca.size;
  const visiveis = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return doQuadro.filter(i =>
      (!filtros.formato.size || filtros.formato.has(i.formato)) &&
      (!filtros.origem.size || filtros.origem.has(i.origem)) &&
      (!filtros.horario.size || (i.horario && filtros.horario.has(i.horario))) &&
      (!filtros.forca.size || filtros.forca.has(i.forca)) &&
      (!q || i.titulo.toLowerCase().includes(q) || (i.angulo ?? '').toLowerCase().includes(q) || (i.fonte ?? '').toLowerCase().includes(q)));
  }, [doQuadro, busca, filtros]);
  const contaQuadro = useMemo(() => {
    const c: Record<string, number> = {};
    itens.forEach(i => { const q = colDe[i.coluna_id]?.quadro; if (q) c[q] = (c[q] ?? 0) + 1; });
    return c;
  }, [itens, colDe]);

  function alternar<K extends keyof Filtros>(campo: K, valor: string) {
    setFiltros(f => {
      const s = new Set(f[campo] as Set<string>);
      s.has(valor) ? s.delete(valor) : s.add(valor);
      return { ...f, [campo]: s } as Filtros;
    });
  }

  // Colunas do quadro conforme o "Agrupar por"
  const grupos: Grupo[] = useMemo(() => {
    if (agrupar === 'origem') return (Object.keys(ORIGENS) as Origem[]).map(k => ({ id: k, nome: `${ORIGENS[k].emoji} ${ORIGENS[k].label}`, dot: ORIGENS[k].dot, dica: ORIGENS[k].explica }));
    return colunas.map(c => ({ id: c.id, nome: c.nome, dot: cor(c.cor).dot, papel: c.papel, coluna: c }));
  }, [agrupar, colunas]);
  const grupoDe = (i: Pauta) => (agrupar === 'origem' ? i.origem : i.coluna_id);

  const porColuna = useMemo(() => {
    const g: Record<string, Pauta[]> = Object.fromEntries(grupos.map(c => [c.id, [] as Pauta[]]));
    visiveis.forEach(i => { (g[grupoDe(i)] ??= []).push(i); });
    grupos.forEach(c => {
      const l = g[c.id];
      if (!c.papel) l.sort((a, b) => (colDe[a.coluna_id]?.posicao ?? 0) - (colDe[b.coluna_id]?.posicao ?? 0) || FORCAS[a.forca].ordem - FORCAS[b.forca].ordem || a.posicao - b.posicao);
      else if (c.papel === 'ideia') l.sort((a, b) => FORCAS[a.forca].ordem - FORCAS[b.forca].ordem || a.posicao - b.posicao);
      else if (c.papel === 'agendado') l.sort((a, b) => (a.data_publicacao ?? '9999').localeCompare(b.data_publicacao ?? '9999') || (a.horario ?? '').localeCompare(b.horario ?? ''));
      else if (c.papel === 'publicado') l.sort((a, b) => (b.publicado_em ?? '').localeCompare(a.publicado_em ?? ''));
      else l.sort((a, b) => a.posicao - b.posicao);
    });
    return g;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visiveis, grupos, colDe, agrupar]);

  // Arrastar para outra origem troca só esse campo
  async function moverCampo(id: string, campo: 'origem', valor: Origem) {
    const atual = itens.find(i => i.id === id);
    if (!atual || atual[campo] === valor) return;
    setItens(prev => prev.map(i => (i.id === id ? { ...i, [campo]: valor } : i)));
    const { error } = await supabase.from('admin_conteudo').update({ [campo]: valor, atualizado_em: new Date().toISOString() }).eq('id', id);
    if (error) { setErr(error.message); load(); }
  }

  // ---------- ações nos cartões
  async function mover(id: string, colunaId: string) {
    const atual = itens.find(i => i.id === id);
    const destino = colDe[colunaId];
    if (!atual || !destino || atual.coluna_id === colunaId) return;
    const agora = new Date().toISOString();
    const patch = {
      coluna_id: colunaId,
      publicado_em: destino.papel === 'publicado' ? (atual.publicado_em ?? agora) : null,
      posicao: Date.now() / 1000,
    };
    setItens(prev => prev.map(i => (i.id === id ? { ...i, ...patch } : i)));
    const { error } = await supabase.from('admin_conteudo').update({ ...patch, atualizado_em: agora }).eq('id', id);
    if (error) { setErr(error.message); load(); return; }
    if (destino.papel === 'agendado' && !atual.data_publicacao) setEditing({ ...atual, ...patch });   // pede o dia
  }
  const avancar = (i: Pauta) => {
    const idx = colunas.findIndex(c => c.id === i.coluna_id);
    const prox = colunas[idx + 1];
    if (prox) mover(i.id, prox.id);
  };
  function onDrop(grupoId: string) {
    if (dragId) {
      if (agrupar === 'etapa') mover(dragId, grupoId);
      else moverCampo(dragId, agrupar, grupoId as Origem);
    }
    setDragId(null); setDragOver(null);
  }

  // ---------- ações nas colunas
  async function trocarOrdem(c: Coluna, dir: -1 | 1) {
    const idx = colunas.findIndex(x => x.id === c.id);
    const outra = colunas[idx + dir];
    if (!outra) return;
    setColunas(prev => prev
      .map(x => (x.id === c.id ? { ...x, posicao: outra.posicao } : x.id === outra.id ? { ...x, posicao: c.posicao } : x))
      .sort((a, b) => a.posicao - b.posicao));
    const [a, b] = await Promise.all([
      supabase.from('admin_conteudo_colunas').update({ posicao: outra.posicao }).eq('id', c.id),
      supabase.from('admin_conteudo_colunas').update({ posicao: c.posicao }).eq('id', outra.id),
    ]);
    if (a.error || b.error) { setErr((a.error ?? b.error)!.message); load(); }
  }

  return (
    <AdminLayout>
      {/* Cabeçalho */}
      <div className="flex items-start justify-between gap-4 mb-4 flex-wrap">
        <div>
          <h1 className="admin-h1">Central de conteúdo</h1>
          <p className="text-steel-500 text-sm mt-0.5">Da ideia ao post publicado, em um só lugar.</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <div className="inline-flex rounded-lg border border-steel-200 bg-white p-0.5">
            {([['quadro', '▦ Quadro'], ['lista', '☰ Lista'], ['semana', '▤ Semana']] as [Vista, string][]).map(([v, l]) => (
              <button key={v} onClick={() => setVista(v)}
                className={`px-3 h-8 rounded-md text-xs font-semibold ${vista === v ? 'bg-steel-900 text-white' : 'text-steel-600 hover:text-steel-900'}`}>{l}</button>
            ))}
          </div>
          <button onClick={() => setEditing({ coluna_id: primeira('ideia')?.id ?? colunas[0]?.id, publico: quadro })}
            className="bg-brand-500 hover:bg-brand-600 text-white font-semibold text-sm px-3 h-9 rounded-lg">+ Nova pauta</button>
        </div>
      </div>

      {/* Qual quadro: Mecânico ou Oficina */}
      <div className="flex items-center gap-1.5 mb-4 overflow-x-auto pb-0.5">
        {(['mecanico', 'oficina'] as Quadro[]).map(k => (
          <button key={k} onClick={() => setQuadro(k)}
            className={`shrink-0 inline-flex items-center gap-2 h-11 px-5 rounded-xl border text-sm font-bold transition ${
              quadro === k ? 'bg-steel-900 text-white border-steel-900' : 'bg-white text-steel-700 border-steel-200 hover:border-steel-300'}`}>
            <span>{PUBLICOS[k].emoji}</span>Quadro {PUBLICOS[k].label}
            <span className={`admin-num text-[11px] rounded-full px-1.5 ${quadro === k ? 'bg-white/20' : 'bg-steel-100 text-steel-500'}`}>{contaQuadro[k] ?? 0}</span>
          </button>
        ))}
      </div>

      {/* Números */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
        <Kpi titulo="Pautas fortes prontas" valor={kpi.prontas} sub={`de ${kpi.ideias} ideias`} tom="text-signal-700" />
        <Kpi titulo="Em produção" valor={kpi.andamento} sub={kpi.aguardando > 0 ? `${kpi.aguardando} esperando seu OK` : 'em andamento e aprovação'} tom="text-violet-700" />
        <Kpi titulo="Agendados (7 dias)" valor={kpi.agendados7}
          sub={kpi.atrasados > 0 ? `⚠ ${kpi.atrasados} com data vencida` : kpi.semData > 0 ? `${kpi.semData} sem dia marcado` : 'tudo com data'}
          tom="text-cyan-700" alerta={kpi.atrasados > 0} />
        <Kpi titulo="Publicados no mês" valor={kpi.publicadosMes} sub="no ar" tom="text-steel-800" />
      </div>

      {/* Busca + filtros */}
      <div className="admin-card p-3 mb-4 space-y-2.5">
        <div className="flex items-center gap-2 border border-steel-200 rounded-lg px-2 bg-steel-50/60">
          <span className="text-steel-400 text-sm pl-1">⌕</span>
          <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar pauta ou ângulo…"
            className="flex-1 min-w-0 px-1 py-1.5 text-sm bg-transparent outline-none" />
          {busca && <button onClick={() => setBusca('')} className="text-steel-400 hover:text-steel-700 text-lg leading-none px-1">×</button>}
        </div>
        <div className="flex flex-col gap-2">
          <FiltroLinha rotulo="Formato">
            {(Object.keys(FORMATOS) as Formato[]).map(f => (
              <Chip key={f} ativo={filtros.formato.has(f)} onClick={() => alternar('formato', f)}>{FORMATOS[f].emoji} {FORMATOS[f].label}</Chip>))}
          </FiltroLinha>
          <FiltroLinha rotulo="Fonte">
            {(Object.keys(ORIGENS) as Origem[]).map(o => (
              <Chip key={o} ativo={filtros.origem.has(o)} onClick={() => alternar('origem', o)}>{ORIGENS[o].emoji} {ORIGENS[o].label}</Chip>))}
          </FiltroLinha>
          <div className="flex gap-x-6 gap-y-2 flex-wrap">
            <FiltroLinha rotulo="Horário">
              {HORARIOS.map(h => <Chip key={h} ativo={filtros.horario.has(h)} onClick={() => alternar('horario', h)}>{hLabel(h)}</Chip>)}
            </FiltroLinha>
            <FiltroLinha rotulo="Força">
              {(Object.keys(FORCAS) as Forca[]).map(f => (
                <Chip key={f} ativo={filtros.forca.has(f)} onClick={() => alternar('forca', f)}>
                  <span className={`inline-block h-2 w-2 rounded-full mr-1 ${FORCAS[f].dot}`} />{FORCAS[f].label}</Chip>))}
            </FiltroLinha>
            {nFiltros > 0 && (
              <button onClick={() => setFiltros(filtrosVazios())} className="text-xs font-semibold text-brand-600 hover:underline self-end pb-1">
                Limpar filtros ({nFiltros})
              </button>
            )}
          </div>
        </div>
      </div>

      {err && <div className="bg-alert-50 border border-alert-200 rounded-xl p-3 text-sm text-alert-700 mb-4">{err}</div>}

      {loading ? (
        <div className="admin-card p-10 text-center text-steel-500 text-sm">Carregando…</div>
      ) : vista === 'quadro' ? (
        /* ================= QUADRO ================= */
        <div>
        <div className="flex items-center gap-2 mb-2.5 flex-wrap">
          <span className="text-[11px] font-bold uppercase tracking-wide text-steel-500">Agrupar por</span>
          <div className="inline-flex rounded-lg border border-steel-200 bg-white p-0.5">
            {([['etapa', 'Etapa'], ['origem', 'Fonte']] as [Agrupar, string][]).map(([a, l]) => (
              <button key={a} onClick={() => setAgrupar(a)}
                className={`px-3 h-7 rounded-md text-xs font-semibold ${agrupar === a ? 'bg-steel-900 text-white' : 'text-steel-600 hover:text-steel-900'}`}>{l}</button>
            ))}
          </div>
          {agrupar !== 'etapa' && (
            <span className="text-xs text-steel-500">Arraste a pauta para trocar o tipo de fonte. A coluna aparece no cartão.</span>
          )}
        </div>
        <div className="flex gap-3 overflow-x-auto pb-3 -mx-1 px-1 items-start">
          {grupos.map((g, idx) => {
            const col = g.coluna;
            const cards = porColuna[g.id] ?? [];
            const limite = g.papel === 'ideia' ? 12 : g.papel === 'publicado' ? 8 : g.papel ? 999 : 15;
            const todas = expandidas.has(g.id);
            const mostrar = todas ? cards : cards.slice(0, limite);
            const novo: Partial<Pauta> = agrupar === 'etapa' ? { coluna_id: g.id, publico: quadro }
              : { coluna_id: primeira('ideia')?.id ?? colunas[0]?.id, publico: quadro, origem: g.id as Origem };
            return (
              <div key={g.id}
                onDragOver={(e: DragEvent) => { e.preventDefault(); setDragOver(g.id); }}
                onDragLeave={() => setDragOver(d => (d === g.id ? null : d))}
                onDrop={() => onDrop(g.id)}
                className={`group/col w-[272px] shrink-0 rounded-xl bg-steel-100/70 p-2 transition ${dragOver === g.id ? 'ring-2 ring-brand-400 bg-brand-50' : ''}`}>
                <div className="flex items-center justify-between px-1 pb-2 gap-1">
                  <button onClick={() => col && setEditCol(col)} title={col ? 'Editar coluna' : g.dica}
                    className={`flex items-center gap-1.5 min-w-0 rounded-md px-1 -mx-1 py-0.5 ${col ? 'hover:bg-white' : 'cursor-default'}`}>
                    <span className={`admin-dot ${g.dot}`} />
                    <span className="text-xs font-bold text-steel-800 truncate">{g.nome}</span>
                    <span className="admin-num text-[11px] font-bold text-steel-500 bg-white rounded-full px-1.5">{cards.length}</span>
                  </button>
                  <div className="flex items-center shrink-0 text-steel-400">
                    {col && (<>
                      <button onClick={() => trocarOrdem(col, -1)} disabled={idx === 0} title="Mover coluna para a esquerda"
                        className="h-6 w-6 rounded hover:bg-white hover:text-steel-800 disabled:opacity-0 md:opacity-0 md:group-hover/col:opacity-100">‹</button>
                      <button onClick={() => trocarOrdem(col, 1)} disabled={idx === grupos.length - 1} title="Mover coluna para a direita"
                        className="h-6 w-6 rounded hover:bg-white hover:text-steel-800 disabled:opacity-0 md:opacity-0 md:group-hover/col:opacity-100">›</button>
                      <button onClick={() => setEditCol(col)} title="Editar coluna"
                        className="h-6 w-6 rounded hover:bg-white hover:text-steel-800">⋯</button>
                    </>)}
                    <button onClick={() => setEditing(novo)} title={`Adicionar pauta em ${g.nome}`}
                      className="h-6 w-6 rounded hover:bg-white hover:text-brand-600 text-lg leading-none">+</button>
                  </div>
                </div>
                <div className="space-y-1.5 max-h-[calc(100vh-420px)] min-h-[120px] overflow-y-auto pr-0.5">
                  {mostrar.map(i => (
                    <Cartao key={i.id} p={i} papel={papelDe(i)} hoje={hoje} dragging={dragId === i.id}
                      etapa={agrupar !== 'etapa' ? colDe[i.coluna_id] : undefined}
                      mostrarPublico={false} mostrarOrigem={agrupar !== 'origem'}
                      ultima={colunas.findIndex(c => c.id === i.coluna_id) === colunas.length - 1}
                      onDragStart={() => setDragId(i.id)} onDragEnd={() => { setDragId(null); setDragOver(null); }}
                      onOpen={() => setEditing(i)} onAvancar={() => avancar(i)} />
                  ))}
                  {cards.length === 0 && (
                    <div className="text-[11px] text-steel-400 text-center py-8 italic">
                      {nFiltros || busca ? 'Nada com esses filtros' : 'Arraste uma pauta para cá'}
                    </div>
                  )}
                  {cards.length > limite && (
                    <button onClick={() => setExpandidas(s => { const n = new Set(s); n.has(g.id) ? n.delete(g.id) : n.add(g.id); return n; })}
                      className="w-full text-xs font-semibold text-steel-500 hover:text-steel-900 py-1.5 rounded-lg hover:bg-white">
                      {todas ? 'Mostrar menos' : `Ver todas (${cards.length})`}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
          {agrupar === 'etapa' && (
            <button onClick={() => setEditCol('nova')}
              className="w-[220px] shrink-0 min-h-[120px] rounded-xl border-2 border-dashed border-steel-200 hover:border-brand-400 hover:bg-brand-50/40 text-steel-400 hover:text-brand-600 text-sm font-semibold grid place-items-center transition">
              <span><span className="text-2xl block text-center leading-none mb-1">+</span>Nova coluna</span>
            </button>
          )}
        </div>
        </div>
      ) : vista === 'lista' ? (
        /* ================= LISTA ================= */
        <div className="admin-card overflow-x-auto">
          <table className="w-full text-sm min-w-[820px]">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wide text-steel-500 border-b border-steel-200">
                <th className="px-3 py-2 font-semibold">Pauta</th>
                <th className="px-2 py-2 font-semibold">Formato</th>
                <th className="px-2 py-2 font-semibold">Fonte</th>
                <th className="px-2 py-2 font-semibold">Hora</th>
                <th className="px-2 py-2 font-semibold">Força</th>
                <th className="px-2 py-2 font-semibold">Coluna</th>
                <th className="px-2 py-2 font-semibold">Publicação</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-steel-100">
              {[...visiveis].sort((a, b) => (colDe[a.coluna_id]?.posicao ?? 0) - (colDe[b.coluna_id]?.posicao ?? 0)
                || FORCAS[a.forca].ordem - FORCAS[b.forca].ordem || a.posicao - b.posicao).map(i => (
                <tr key={i.id} className="hover:bg-steel-50 cursor-pointer" onClick={() => setEditing(i)}>
                  <td className="px-3 py-2 max-w-[420px]"><div className="font-semibold text-steel-800 truncate">{i.titulo}</div></td>
                  <td className="px-2 py-2"><span className={`text-[11px] font-semibold rounded px-1.5 py-0.5 ${FORMATOS[i.formato].chip}`}>{FORMATOS[i.formato].label}</span></td>
                  <td className="px-2 py-2 text-steel-600 whitespace-nowrap" title={i.fonte ?? ''}>{ORIGENS[i.origem].emoji} {ORIGENS[i.origem].label}</td>
                  <td className="px-2 py-2 text-steel-600 admin-num">{hLabel(i.horario) || '—'}</td>
                  <td className="px-2 py-2"><span className="inline-flex items-center gap-1.5 text-steel-600"><span className={`admin-dot ${FORCAS[i.forca].dot}`} />{FORCAS[i.forca].label}</span></td>
                  <td className="px-2 py-2" onClick={e => e.stopPropagation()}>
                    <select value={i.coluna_id} onChange={e => mover(i.id, e.target.value)}
                      className="border border-steel-200 rounded-md text-xs px-1.5 py-1 bg-white">
                      {colunas.map(c => <option key={c.id} value={c.id}>{c.nome}</option>)}
                    </select>
                  </td>
                  <td className="px-2 py-2 text-steel-600 admin-num">{i.data_publicacao ? fmtData(i.data_publicacao) : '—'}</td>
                </tr>
              ))}
              {visiveis.length === 0 && <tr><td colSpan={7} className="p-8 text-center text-steel-400 text-sm">Nenhuma pauta com esses filtros.</td></tr>}
            </tbody>
          </table>
        </div>
      ) : (
        /* ================= SEMANA ================= */
        <Semana itens={visiveis} hoje={hoje} offset={semana} setOffset={setSemana} papelDe={papelDe}
          onOpen={setEditing}
          onNovo={(data) => setEditing({ coluna_id: primeira('agendado')?.id ?? colunas[0]?.id, publico: quadro, data_publicacao: data })} />
      )}

      {editing && (
        <PautaModal item={editing} colunas={todasColunas} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />
      )}
      {editCol && (
        <ColunaModal coluna={editCol === 'nova' ? null : editCol} colunas={colunas} quadro={quadro}
          cartoes={editCol === 'nova' ? 0 : itens.filter(i => i.coluna_id === editCol.id).length}
          onClose={() => setEditCol(null)} onSaved={() => { setEditCol(null); load(); }} />
      )}
    </AdminLayout>
  );
}

// Peças de formulário ficam fora dos componentes grandes: se fossem criadas dentro, o campo perderia o foco a cada letra.
function Chip({ ativo, onClick, children }: { ativo: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick}
      className={`h-7 px-2.5 rounded-full text-[11px] font-semibold whitespace-nowrap border transition ${
        ativo ? 'bg-steel-900 text-white border-steel-900' : 'bg-white text-steel-600 border-steel-200 hover:border-steel-300'}`}>
      {children}
    </button>
  );
}

function Seg<T extends string>({ valor, opcoes, onChange }: { valor: T; opcoes: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {opcoes.map(([v, l]) => (
        <button key={v} type="button" onClick={() => onChange(v)}
          className={`h-8 px-2.5 rounded-lg text-xs font-semibold border ${valor === v ? 'bg-steel-900 text-white border-steel-900' : 'bg-white text-steel-600 border-steel-200 hover:border-steel-300'}`}>{l}</button>
      ))}
    </div>
  );
}

function Rot({ t, children }: { t: string; children: React.ReactNode }) {
  return (
    <label className="block"><span className="block text-[11px] font-bold uppercase tracking-wide text-steel-500 mb-1">{t}</span>{children}</label>
  );
}

const INPUT = 'w-full px-3 py-2 border border-steel-200 rounded-lg text-sm';

function Kpi({ titulo, valor, sub, tom, alerta }: { titulo: string; valor: number; sub: string; tom: string; alerta?: boolean }) {
  return (
    <div className="admin-card p-3.5">
      <div className="text-[11px] font-semibold uppercase tracking-wide text-steel-500">{titulo}</div>
      <div className={`admin-num text-3xl font-bold leading-tight mt-0.5 ${tom}`}>{valor}</div>
      <div className={`text-xs mt-0.5 ${alerta ? 'text-alert-700 font-semibold' : 'text-steel-500'}`}>{sub}</div>
    </div>
  );
}

function FiltroLinha({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-1.5 flex-wrap">
      <span className="text-[10px] font-bold uppercase tracking-wide text-steel-400 w-[54px] shrink-0">{rotulo}</span>
      {children}
    </div>
  );
}

function Cartao({ p, papel, hoje, ultima, dragging, etapa, mostrarPublico = true, mostrarOrigem = true, onDragStart, onDragEnd, onOpen, onAvancar }: {
  p: Pauta; papel: Papel; hoje: string; ultima: boolean; dragging: boolean;
  etapa?: Coluna; mostrarPublico?: boolean; mostrarOrigem?: boolean;
  onDragStart: () => void; onDragEnd: () => void; onOpen: () => void; onAvancar: () => void;
}) {
  const f = FORMATOS[p.formato];
  const vencida = papel === 'agendado' && p.data_publicacao && p.data_publicacao < hoje;
  return (
    <div draggable onDragStart={onDragStart} onDragEnd={onDragEnd} onClick={onOpen}
      className={`group relative bg-white rounded-lg border border-steel-200 hover:border-steel-300 hover:shadow-sm cursor-pointer overflow-hidden pl-2.5 pr-2 py-2 ${dragging ? 'opacity-40' : ''}`}>
      <span className={`absolute left-0 top-0 bottom-0 w-1 ${f.faixa}`} />
      <div className="flex items-center gap-1.5 text-[10px]">
        <span className={`font-bold rounded px-1.5 py-0.5 ${f.chip}`}>{f.emoji} {f.label}</span>
        {p.horario && <span className="admin-num font-semibold text-steel-500">{hLabel(p.horario)}</span>}
        <span className="ml-auto flex items-center gap-1 text-steel-400" title={`Força: ${FORCAS[p.forca].label}`}>
          <span className={`admin-dot ${FORCAS[p.forca].dot}`} />{FORCAS[p.forca].label}
        </span>
      </div>
      <div className="text-[13px] font-semibold text-steel-800 leading-snug mt-1 line-clamp-3">{p.titulo}</div>
      <div className="flex items-center gap-1.5 mt-1.5 text-[10px] text-steel-500 flex-wrap">
        {etapa && (
          <span className="inline-flex items-center gap-1 rounded bg-steel-100 px-1.5 py-0.5 font-semibold text-steel-700">
            <span className={`h-1.5 w-1.5 rounded-full ${cor(etapa.cor).dot}`} />{etapa.nome}
          </span>
        )}
        {mostrarPublico && <span className={`rounded px-1.5 py-0.5 font-semibold ${PUBLICOS[p.publico].chip}`}>{PUBLICOS[p.publico].label}</span>}
        {mostrarOrigem && <span title={p.fonte ?? ORIGENS[p.origem].label}>{ORIGENS[p.origem].emoji}</span>}
        {p.data_publicacao && (
          <span className={`admin-num font-semibold ${vencida ? 'text-alert-700' : ''}`}>{vencida ? '⚠ ' : '📅 '}{fmtData(p.data_publicacao)}</span>
        )}
        {papel === 'agendado' && !p.data_publicacao && <span className="font-semibold text-pending-700">sem dia</span>}
        {p.link_publicado && <span title="Tem link">🔗</span>}
        {!ultima && (
          <button onClick={e => { e.stopPropagation(); onAvancar(); }} title="Mover para a próxima coluna"
            className="ml-auto h-6 w-6 grid place-items-center rounded-md text-steel-400 hover:bg-steel-900 hover:text-white md:opacity-0 md:group-hover:opacity-100 transition">→</button>
        )}
      </div>
    </div>
  );
}

function Semana({ itens, hoje, offset, setOffset, papelDe, onOpen, onNovo }: {
  itens: Pauta[]; hoje: string; offset: number; setOffset: (n: number) => void; papelDe: (p: Pauta) => Papel;
  onOpen: (p: Pauta) => void; onNovo: (data: string) => void;
}) {
  const inicio = addDias(segundaDe(hoje), offset * 7);
  const dias = Array.from({ length: 7 }, (_, n) => addDias(inicio, n));
  const semData = itens.filter(i => !i.data_publicacao && ['aprovacao', 'agendado'].includes(papelDe(i)));
  return (
    <div>
      <div className="flex items-center gap-2 mb-3">
        <button onClick={() => setOffset(offset - 1)} className="h-8 w-8 rounded-lg border border-steel-200 bg-white hover:bg-steel-50">‹</button>
        <button onClick={() => setOffset(0)} className="h-8 px-3 rounded-lg border border-steel-200 bg-white hover:bg-steel-50 text-xs font-semibold">Hoje</button>
        <button onClick={() => setOffset(offset + 1)} className="h-8 w-8 rounded-lg border border-steel-200 bg-white hover:bg-steel-50">›</button>
        <span className="text-sm font-semibold text-steel-700 ml-1">{fmtData(dias[0])} a {fmtData(dias[6])}</span>
      </div>
      <div className="flex gap-2 overflow-x-auto pb-3 items-start">
        {dias.map((d, n) => {
          const doDia = itens.filter(i => i.data_publicacao === d).sort((a, b) => (a.horario ?? '99').localeCompare(b.horario ?? '99'));
          const ehHoje = d === hoje;
          return (
            <div key={d} className={`w-[190px] shrink-0 rounded-xl p-2 min-h-[220px] ${ehHoje ? 'bg-brand-50 ring-1 ring-brand-300' : 'bg-steel-100/70'}`}>
              <div className="flex items-center justify-between px-1 pb-2">
                <div className="text-xs font-bold text-steel-800">{DIAS[n]} <span className="admin-num font-semibold text-steel-500">{fmtData(d)}</span></div>
                <button onClick={() => onNovo(d)} title="Agendar neste dia" className="text-steel-400 hover:text-brand-600 text-lg leading-none px-1">+</button>
              </div>
              <div className="space-y-1.5">
                {doDia.map(i => (
                  <button key={i.id} onClick={() => onOpen(i)}
                    className="w-full text-left bg-white rounded-lg border border-steel-200 hover:border-steel-300 overflow-hidden relative pl-2.5 pr-2 py-1.5">
                    <span className={`absolute left-0 top-0 bottom-0 w-1 ${FORMATOS[i.formato].faixa}`} />
                    <div className="text-[10px] font-bold text-steel-500">{hLabel(i.horario) || '—'} · {FORMATOS[i.formato].label}{papelDe(i) === 'publicado' ? ' ✓' : ''}</div>
                    <div className="text-xs font-semibold text-steel-800 leading-snug line-clamp-2">{i.titulo}</div>
                  </button>
                ))}
                {doDia.length === 0 && <div className="text-[11px] text-steel-400 italic text-center py-6">livre</div>}
              </div>
            </div>
          );
        })}
      </div>
      {semData.length > 0 && (
        <div className="admin-card p-3 mt-2">
          <div className="text-xs font-bold text-pending-700 mb-2">⚠ Prontas sem dia marcado ({semData.length})</div>
          <div className="flex gap-2 flex-wrap">
            {semData.map(i => (
              <button key={i.id} onClick={() => onOpen(i)}
                className="text-left text-xs bg-steel-50 hover:bg-steel-100 border border-steel-200 rounded-lg px-2.5 py-1.5 max-w-[280px] truncate">
                <b>{FORMATOS[i.formato].label}</b> · {i.titulo}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function ColunaModal({ coluna, colunas, quadro, cartoes, onClose, onSaved }: {
  coluna: Coluna | null; colunas: Coluna[]; quadro: Quadro; cartoes: number; onClose: () => void; onSaved: () => void;
}) {
  const isNew = coluna === null;
  const [nome, setNome] = useState(coluna?.nome ?? '');
  const [corSel, setCorSel] = useState(coluna?.cor ?? 'blue');
  const [papel, setPapel] = useState<Papel>(coluna?.papel ?? 'andamento');
  const outras = colunas.filter(c => c.id !== coluna?.id);
  const [destino, setDestino] = useState(outras[0]?.id ?? '');
  const [confirmDel, setConfirmDel] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function salvar(e: FormEvent) {
    e.preventDefault();
    if (!nome.trim()) { setErr('Dê um nome para a coluna.'); return; }
    setSaving(true); setErr(null);
    const payload = { nome: nome.trim(), cor: corSel, papel };
    const resp = isNew
      ? await supabase.from('admin_conteudo_colunas').insert({ ...payload, quadro, posicao: Math.max(0, ...colunas.map(c => c.posicao)) + 1 })
      : await supabase.from('admin_conteudo_colunas').update(payload).eq('id', coluna!.id);
    if (resp.error) { setErr(resp.error.message); setSaving(false); return; }
    onSaved();
  }

  async function excluir() {
    if (!coluna) return;
    if (outras.length === 0) { setErr('O quadro precisa de pelo menos uma coluna.'); return; }
    if (!confirmDel) { setConfirmDel(true); return; }
    setSaving(true); setErr(null);
    if (cartoes > 0) {
      const { error } = await supabase.from('admin_conteudo').update({ coluna_id: destino, atualizado_em: new Date().toISOString() }).eq('coluna_id', coluna.id);
      if (error) { setErr(error.message); setSaving(false); return; }
    }
    const { error } = await supabase.from('admin_conteudo_colunas').delete().eq('id', coluna.id);
    if (error) { setErr(error.message); setSaving(false); return; }
    onSaved();
  }

  return (
    <div className="fixed inset-0 bg-steel-900/60 z-50 grid place-items-center p-4" onClick={() => !saving && onClose()}>
      <div className="bg-white rounded-2xl max-w-md w-full max-h-[92vh] overflow-auto" onClick={e => e.stopPropagation()}>
        <form onSubmit={salvar} className="p-5 space-y-3.5">
          <div className="flex items-center justify-between">
            <h2 className="admin-h2">{isNew ? 'Nova coluna' : 'Editar coluna'}</h2>
            <button type="button" onClick={onClose} className="text-steel-500 hover:text-steel-800 text-2xl leading-none">×</button>
          </div>

          <Rot t="Nome">
            <input value={nome} onChange={e => setNome(e.target.value)} autoFocus placeholder="Ex.: Gravação, Edição, Revisão…" className={`${INPUT} font-semibold`} />
          </Rot>

          <Rot t="Cor">
            <div className="flex gap-2 flex-wrap">
              {Object.keys(CORES).map(c => (
                <button key={c} type="button" onClick={() => setCorSel(c)} title={c}
                  className={`h-8 w-8 rounded-full grid place-items-center ${corSel === c ? 'ring-2 ring-offset-2 ring-steel-800' : ''}`}>
                  <span className={`h-6 w-6 rounded-full ${CORES[c].dot}`} />
                </button>
              ))}
            </div>
          </Rot>

          <Rot t="O que essa coluna representa">
            <div className="space-y-1.5">
              {(Object.keys(PAPEIS) as Papel[]).map(k => (
                <button key={k} type="button" onClick={() => setPapel(k)}
                  className={`w-full text-left rounded-lg border px-3 py-2 ${papel === k ? 'border-steel-900 bg-steel-50' : 'border-steel-200 hover:border-steel-300'}`}>
                  <div className="text-sm font-semibold text-steel-800">{PAPEIS[k].label}</div>
                  <div className="text-xs text-steel-500">{PAPEIS[k].explica}</div>
                </button>
              ))}
            </div>
            <p className="text-[11px] text-steel-400 mt-1.5">Serve para os números do topo e para a tela pedir a data quando o post for agendado.</p>
          </Rot>

          {confirmDel && cartoes > 0 && (
            <Rot t={`As ${cartoes} pautas desta coluna vão para`}>
              <select value={destino} onChange={e => setDestino(e.target.value)} className={INPUT}>
                {outras.map(c => <option key={c.id} value={c.id}>{c.nome}</option>)}
              </select>
            </Rot>
          )}

          {err && <div className="text-sm text-alert-700 bg-alert-50 border border-alert-200 rounded-lg px-3 py-2">{err}</div>}

          <div className="flex items-center justify-between gap-2 pt-1">
            {!isNew ? (
              <button type="button" onClick={excluir} disabled={saving}
                className={`text-sm font-semibold px-3 h-9 rounded-lg ${confirmDel ? 'bg-alert-600 text-white' : 'text-alert-700 hover:bg-alert-50'}`}>
                {confirmDel ? (cartoes > 0 ? 'Mover pautas e excluir' : 'Confirmar exclusão') : 'Excluir coluna'}
              </button>
            ) : <span />}
            <div className="flex gap-2">
              <button type="button" onClick={onClose} className="text-sm font-semibold text-steel-600 px-3 h-9 rounded-lg hover:bg-steel-100">Cancelar</button>
              <button type="submit" disabled={saving} className="bg-brand-500 hover:bg-brand-600 disabled:opacity-60 text-white font-semibold text-sm px-4 h-9 rounded-lg">
                {saving ? 'Salvando…' : isNew ? 'Criar coluna' : 'Salvar'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

function PautaModal({ item, colunas, onClose, onSaved }: {
  item: Pauta | Partial<Pauta>; colunas: Coluna[]; onClose: () => void; onSaved: () => void;
}) {
  const id = 'id' in item ? item.id : undefined;
  const isNew = !id;
  const [f, setF] = useState({
    titulo: item.titulo ?? '',
    angulo: item.angulo ?? '',
    fonte: item.fonte ?? '',
    formato: (item.formato ?? 'carrossel') as Formato,
    publico: (item.publico === 'oficina' ? 'oficina' : 'mecanico') as Quadro,
    origem: (item.origem ?? 'outro') as Origem,
    horario: item.horario ?? '',
    forca: (item.forca ?? 'media') as Forca,
    coluna_id: item.coluna_id ?? colunas.find(c => c.quadro === (item.publico === 'oficina' ? 'oficina' : 'mecanico'))?.id ?? '',
    data_publicacao: item.data_publicacao ?? '',
    link_publicado: item.link_publicado ?? '',
    notas: item.notas ?? '',
  });
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [confirmDel, setConfirmDel] = useState(false);
  const papel = colunas.find(c => c.id === f.coluna_id)?.papel;
  const doQuadro = colunas.filter(c => c.quadro === f.publico);
  // trocar de quadro leva a pauta para a coluna de mesma etapa do outro quadro
  const trocarQuadro = (q: Quadro) => {
    if (q === f.publico) return;
    const destino = colunas.filter(c => c.quadro === q);
    setF({ ...f, publico: q, coluna_id: (destino.find(c => c.papel === papel) ?? destino[0])?.id ?? '' });
  };

  async function salvar(e: FormEvent) {
    e.preventDefault();
    if (!f.titulo.trim()) { setErr('Escreva o título da pauta.'); return; }
    if (!f.coluna_id) { setErr('Escolha a coluna.'); return; }
    if (papel === 'agendado' && !f.data_publicacao) { setErr('Para agendar, escolha o dia da publicação.'); return; }
    setSaving(true); setErr(null);
    const agora = new Date().toISOString();
    const payload = {
      titulo: f.titulo.trim(), angulo: f.angulo.trim() || null, fonte: f.fonte.trim() || null,
      formato: f.formato, publico: f.publico, origem: f.origem, horario: f.horario || null, forca: f.forca, coluna_id: f.coluna_id,
      data_publicacao: f.data_publicacao || null, link_publicado: f.link_publicado.trim() || null,
      notas: f.notas.trim() || null, atualizado_em: agora,
      publicado_em: papel === 'publicado' ? ((item as Pauta).publicado_em ?? agora) : null,
    };
    const resp = isNew ? await supabase.from('admin_conteudo').insert(payload)
      : await supabase.from('admin_conteudo').update(payload).eq('id', id!);
    if (resp.error) { setErr(resp.error.message); setSaving(false); return; }
    onSaved();
  }

  async function excluir() {
    if (!id) return;
    if (!confirmDel) { setConfirmDel(true); return; }
    setSaving(true);
    const { error } = await supabase.from('admin_conteudo').delete().eq('id', id);
    if (error) { setErr(error.message); setSaving(false); return; }
    onSaved();
  }

  return (
    <div className="fixed inset-0 bg-steel-900/60 z-50 grid place-items-center p-4" onClick={() => !saving && onClose()}>
      <div className="bg-white rounded-2xl max-w-xl w-full max-h-[92vh] overflow-auto" onClick={e => e.stopPropagation()}>
        <form onSubmit={salvar} className="p-5 space-y-3.5">
          <div className="flex items-center justify-between">
            <h2 className="admin-h2">{isNew ? 'Nova pauta' : 'Editar pauta'}</h2>
            <button type="button" onClick={onClose} className="text-steel-500 hover:text-steel-800 text-2xl leading-none">×</button>
          </div>

          <input value={f.titulo} onChange={e => setF({ ...f, titulo: e.target.value })} autoFocus placeholder="Título da pauta"
            className={`${INPUT} font-semibold`} />

          <Rot t="Formato"><Seg valor={f.formato} onChange={v => setF({ ...f, formato: v })}
            opcoes={(Object.keys(FORMATOS) as Formato[]).map(k => [k, `${FORMATOS[k].emoji} ${FORMATOS[k].label}`])} /></Rot>
          <Rot t="Quadro"><Seg valor={f.publico} onChange={trocarQuadro}
            opcoes={(['mecanico', 'oficina'] as Quadro[]).map(k => [k, `${PUBLICOS[k].emoji} ${PUBLICOS[k].label}`])} /></Rot>
          <Rot t="De onde veio a ideia"><Seg valor={f.origem} onChange={v => setF({ ...f, origem: v })}
            opcoes={(Object.keys(ORIGENS) as Origem[]).map(k => [k, `${ORIGENS[k].emoji} ${ORIGENS[k].label}`])} /></Rot>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <Rot t="Horário"><Seg valor={f.horario} onChange={v => setF({ ...f, horario: v })}
              opcoes={[['', 'Livre'], ...HORARIOS.map(h => [h, hLabel(h)] as [string, string])]} /></Rot>
            <Rot t="Força da pauta"><Seg valor={f.forca} onChange={v => setF({ ...f, forca: v })}
              opcoes={(Object.keys(FORCAS) as Forca[]).map(k => [k, FORCAS[k].label])} /></Rot>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <Rot t="Coluna">
              <select value={f.coluna_id} onChange={e => setF({ ...f, coluna_id: e.target.value })} className={INPUT}>
                {doQuadro.map(c => <option key={c.id} value={c.id}>{c.nome}</option>)}
              </select>
            </Rot>
            <Rot t="Dia da publicação">
              <input type="date" value={f.data_publicacao} onChange={e => setF({ ...f, data_publicacao: e.target.value })} className={INPUT} />
            </Rot>
          </div>

          <Rot t="Ângulo (a ideia da pauta)">
            <textarea value={f.angulo} onChange={e => setF({ ...f, angulo: e.target.value })} rows={3} className={`${INPUT} resize-y`}
              placeholder="O que vamos mostrar e por quê" />
          </Rot>
          <Rot t="Detalhe da fonte">
            <input value={f.fonte} onChange={e => setF({ ...f, fonte: e.target.value })} className={INPUT} placeholder="Ex.: pergunta de cliente, regra da plataforma" />
          </Rot>
          {(papel === 'publicado' || f.link_publicado) && (
            <Rot t="Link do post publicado">
              <input value={f.link_publicado} onChange={e => setF({ ...f, link_publicado: e.target.value })} className={INPUT} placeholder="https://" />
            </Rot>
          )}
          <Rot t="Notas internas">
            <textarea value={f.notas} onChange={e => setF({ ...f, notas: e.target.value })} rows={2} className={`${INPUT} resize-y`}
              placeholder="Cuidados, ajustes pedidos, referência…" />
          </Rot>

          {err && <div className="text-sm text-alert-700 bg-alert-50 border border-alert-200 rounded-lg px-3 py-2">{err}</div>}

          <div className="flex items-center justify-between gap-2 pt-1">
            {!isNew ? (
              <button type="button" onClick={excluir} disabled={saving}
                className={`text-sm font-semibold px-3 h-9 rounded-lg ${confirmDel ? 'bg-alert-600 text-white' : 'text-alert-700 hover:bg-alert-50'}`}>
                {confirmDel ? 'Confirmar exclusão' : 'Excluir'}
              </button>
            ) : <span />}
            <div className="flex gap-2">
              <button type="button" onClick={onClose} className="text-sm font-semibold text-steel-600 px-3 h-9 rounded-lg hover:bg-steel-100">Cancelar</button>
              <button type="submit" disabled={saving} className="bg-brand-500 hover:bg-brand-600 disabled:opacity-60 text-white font-semibold text-sm px-4 h-9 rounded-lg">
                {saving ? 'Salvando…' : 'Salvar'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
