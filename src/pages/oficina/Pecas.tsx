import { Check as LcCheck, ChevronRight as LcChevronRight } from 'lucide-react';
import { Ellipsis as LcEllipsis, Lock as LcLock, Package as LcPackage, X as LcX } from 'lucide-react';
import { Settings as SettingsIcon, ArrowLeftRight as ArrowLeftRightIcon, ClipboardList as ClipboardListIcon, Receipt as ReceiptIcon, Plus as PlusIcon } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useItemCommission } from '@/components/comissao/useItemCommission';
import CategorySelects from '@/components/parts/CategorySelects';
import { Link, useSearchParams } from 'react-router-dom';
import WorkshopLayout from '@/components/layout/WorkshopLayout';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { toast } from '@/components/ui/Toast';
import { canDo, useOperator } from '@/lib/operators';
import { fmtBRL, moneyInput, parseMoney } from '@/components/os/osHelpers';
import {
  CATEGORY_SUBS, inCategory, subOf, PART_CATEGORIES, UNITS, categoryMargin, fmtPct, fmtQty, loadMargins, marginOf, partCategory, priceFromMargin,
  partSub, priceModeOf, salePriceOf, subMarginKey, type Margins, type PartCategory, type PriceMode, type WorkshopPart,
} from '@/lib/parts';
import { fmtDate, type StockMovement, type Supplier } from '@/lib/purchasing';
import {
  SITUATIONS, ago, costToConfirm, isBelowMin, isNegative, isZeroBought, loadStockData, matchSituation, osShortage,
  type Situation, type StockData,
} from '@/lib/stock';
import { VEHICLE_CATALOG, makeOfModel } from '@/lib/vehicleCatalog';
import VehiclePicker from '@/components/parts/VehiclePicker';
import { addVehicleToParts, fitsVehicle, fmtVehicle, fmtYears, isAnyModel, loadPartVehicles, markPartsUniversal, norm, partLabel, savePartVehicles, type PartVehicle, type VehicleDraft } from '@/lib/partVehicles';
import SupplierPicker from '@/components/parts/SupplierPicker';
import StockTabs, { useStockAccess } from '@/components/stock/StockTabs';
import { StockHistoryModal, StockMoveModal, StockTransferModal, type MoveMode } from '@/components/stock/StockModals';

const MOVE_LABEL: Record<StockMovement['kind'], string> = {
  compra: 'Compra', estorno_compra: 'Estorno de compra', os: 'Usada em OS', estorno_os: 'OS reaberta', ajuste: 'Ajuste',
  transf_saida: 'Transferida', transf_entrada: 'Recebida',
};

const PAGE = 100;

/** O modelo aparece como palavra no nome da peça ("UNO" em "CAIXA DE DIREÇÃO NOVA UNO", não em "UNOX") */
const wordIn = (name: string, model: string) => {
  const n = ` ${norm(name).replace(/[^a-z0-9]+/g, ' ')} `;
  const m = norm(model).replace(/[^a-z0-9]+/g, ' ').trim();
  return !!m && n.includes(` ${m} `);
};

export default function Pecas() {
  const { currentWorkshop, workshops } = useAuth();
  const wid = currentWorkshop?.id ?? null;
  const { balcao, session } = useOperator();
  const allowed = canDo(session, balcao, 'pecas_estoque');
  const access = useStockAccess();
  const [params, setParams] = useSearchParams();

  const [data, setData]         = useState<StockData | null>(null);
  const [margin, setMargin]     = useState<Margins | null>(null);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [q, setQ]               = useState('');
  const [supplierF, setSupplierF] = useState('');
  const [cat, setCat]           = useState<PartCategory | ''>('');
  /** Tipo dentro da categoria (filtro de ar, pneu...) */
  const [subF, setSubF]         = useState<string>('');
  useEffect(() => setSubF(''), [cat]);
  /** Só as peças que vieram da planilha do sistema antigo */
  const [fromSheet, setFromSheet] = useState(false);
  const [showInactive, setShowInactive] = useState(false);
  const [more, setMore]         = useState(false);
  const [limit, setLimit]       = useState(PAGE);
  const [editing, setEditing]   = useState<WorkshopPart | 'new' | null>(null);
  const [pricing, setPricing]   = useState(false);
  const [moving, setMoving]     = useState<{ part: WorkshopPart; mode: MoveMode } | null>(null);
  const [transferring, setTransferring] = useState<WorkshopPart | null>(null);
  const [history, setHistory]   = useState<WorkshopPart | null>(null);
  const [menu, setMenu]         = useState<string | null>(null);
  /** Custo sendo editado na própria linha (checagem rápida) */
  const [costEdit, setCostEdit] = useState<string | null>(null);
  const [merging, setMerging] = useState<WorkshopPart | null>(null);

  async function saveCost(p: WorkshopPart, value: number) {
    if (Math.abs(value - Number(p.cost)) < 0.00005) return true;
    const { error } = await supabase.from('workshop_parts').update({ cost: value }).eq('id', p.id);
    if (error) { toast.error('Não foi possível salvar o custo: ' + error.message); return false; }
    setData(d => d && { ...d, parts: d.parts.map(x => (x.id === p.id ? { ...x, cost: value } : x)) });
    return true;
  }
  const [vehicles, setVehicles] = useState<Map<string, PartVehicle[]>>(new Map());
  const [vBrand, setVBrand]     = useState('');
  const [vModel, setVModel]     = useState('');
  const [vYear, setVYear]       = useState('');
  const [noVehicle, setNoVehicle] = useState(false);
  const [bulk, setBulk]       = useState(false);

  const situation = (SITUATIONS.some(s => s.value === params.get('situacao')) ? params.get('situacao') : 'todas') as Situation;
  const setSituation = (s: Situation) => setParams(p => { const n = new URLSearchParams(p); if (s === 'todas') n.delete('situacao'); else n.set('situacao', s); return n; }, { replace: true });

  const load = useCallback(async () => {
    if (!wid) return;
    const [d, m, s, v] = await Promise.all([
      loadStockData(wid),
      loadMargins(wid),
      supabase.from('suppliers').select('*').eq('workshop_id', wid).order('name'),
      loadPartVehicles(wid),
    ]);
    setData(d);
    setVehicles(v);
    setMargin(m);
    setSuppliers((s.data as Supplier[]) ?? []);
  }, [wid]);

  useEffect(() => { if (allowed) load(); }, [load, allowed]);

  // Links do painel: ?peca=<id> abre a ficha, ?nova=1 abre o cadastro
  useEffect(() => {
    if (!data) return;
    const id = params.get('peca');
    const nova = params.get('nova');
    if (!id && !nova) return;
    if (nova) setEditing('new');
    else { const p = data.parts.find(x => x.id === id); if (p) setEditing(p); }
    setParams(p => { const n = new URLSearchParams(p); n.delete('peca'); n.delete('nova'); return n; }, { replace: true });
  }, [data, params, setParams]);

  useEffect(() => { setLimit(PAGE); }, [q, situation, supplierF, cat, fromSheet, showInactive, vBrand, vModel, vYear, noVehicle]);

  const parts = data?.parts ?? null;
  const supplierName = useMemo(() => new Map(suppliers.map(x => [x.id, x.name])), [suppliers]);

  const yearNum = /^\d{4}$/.test(vYear.trim()) ? Number(vYear.trim()) : null;
  const hasVehicleFilter = !!(vBrand.trim() || vModel.trim() || yearNum);

  // Marcas e modelos: o catálogo de veículos + o que a oficina já cadastrou (assim o filtro nunca fica vazio)
  const brandOptions = useMemo(() => {
    const m = new Map<string, string>();
    for (const b of Object.keys(VEHICLE_CATALOG)) m.set(norm(b), b);
    for (const l of vehicles.values()) for (const v of l) if (!m.has(norm(v.brand))) m.set(norm(v.brand), v.brand);
    return [...m.values()].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [vehicles]);
  const modelOptionsFor = (brand: string) => {
    const m = new Map<string, string>();
    // Sem marca: todos os modelos do catálogo (escolher o modelo já acerta a marca)
    for (const [b, list] of Object.entries(VEHICLE_CATALOG)) if (!brand.trim() || norm(b) === norm(brand)) for (const x of list) m.set(norm(x), x);
    for (const l of vehicles.values()) for (const v of l)
      if ((!brand.trim() || norm(v.brand) === norm(brand)) && !isAnyModel(v.model) && !m.has(norm(v.model))) m.set(norm(v.model), v.model);
    return [...m.values()].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  };
  /** Quantas peças ativas servem em cada marca / em cada modelo da marca escolhida (universais não entram na conta) */
  const activeIds = useMemo(() => new Set((parts ?? []).filter(p => p.active).map(p => p.id)), [parts]);
  const brandCounts = useMemo(() => {
    const c = new Map<string, number>();
    for (const [id, l] of vehicles) {
      if (!activeIds.has(id)) continue;
      for (const b of new Set(l.map(v => norm(v.brand)))) c.set(b, (c.get(b) ?? 0) + 1);
    }
    return c;
  }, [vehicles, activeIds]);
  const modelCounts = useMemo(() => {
    const c = new Map<string, number>();
    if (!vBrand) return c;
    for (const [id, l] of vehicles) {
      if (!activeIds.has(id)) continue;
      const mine = l.filter(v => norm(v.brand) === norm(vBrand));
      if (!mine.length) continue;
      if (mine.some(v => isAnyModel(v.model))) { c.set('*', (c.get('*') ?? 0) + 1); continue; }
      for (const m of new Set(mine.map(v => norm(v.model)))) c.set(m, (c.get(m) ?? 0) + 1);
    }
    return c;
  }, [vehicles, activeIds, vBrand]);

  const list = useMemo(() => {
    if (!data || !parts) return [];
    const t = q.trim().toLowerCase();
    return parts.filter(p => (showInactive || p.active)
      && matchSituation(p, situation, data)
      && (!supplierF || p.supplier_id === supplierF)
      && (!cat || inCategory(cat, p))
      && (!cat || !subF || subOf(cat, p) === subF)
      && (!fromSheet || p.origin === 'planilha')
      && (!noVehicle || (!p.universal && !vehicles.get(p.id)?.length))
      && (!hasVehicleFilter || p.universal || fitsVehicle(vehicles.get(p.id), vBrand, vModel, yearNum)
        // Peça sem carro vinculado, mas com o modelo no nome ("CAIXA DE DIREÇÃO NOVA UNO")
        || (!!vModel.trim() && !vehicles.get(p.id)?.length && wordIn(p.name, vModel)))
      && (!t || p.name.toLowerCase().includes(t) || p.code?.toLowerCase().includes(t)
        || p.brand?.toLowerCase().includes(t) || (p.supplier_id && supplierName.get(p.supplier_id)?.toLowerCase().includes(t))
        || partCategory(p.category).label.toLowerCase().includes(t)))
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }, [data, parts, q, showInactive, situation, supplierF, cat, subF, fromSheet, supplierName, vehicles, vBrand, vModel, yearNum, hasVehicleFilter, noVehicle]);

  const counts = useMemo(() => {
    const c = {} as Record<Situation, number>;
    if (!data) return c;
    const act = data.parts.filter(p => p.active);
    for (const s of SITUATIONS) c[s.value] = act.filter(p => matchSituation(p, s.value, data)).length;
    return c;
  }, [data]);

  // Peças ativas por categoria (só as categorias que a oficina usa)
  const catCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of parts ?? []) if (p.active) m.set(p.category, (m.get(p.category) ?? 0) + 1);
    return PART_CATEGORIES.filter(c => m.has(c.value)).map(c => ({ ...c, n: m.get(c.value)! }));
  }, [parts]);

  if (!allowed) {
    return (
      <WorkshopLayout>
        <div className="max-w-md mx-auto card text-center py-12">
          <LcLock className="w-8 h-8 mx-auto mb-2 text-ofc-text-3" aria-hidden />
          <h1 className="text-lg font-bold">Peças e preços restrito</h1>
          <p className="text-sm text-ofc-text-3 mt-1">Esta tela mostra o custo das peças. Peça ao gestor a permissão “Peças e estoque” em Acessos e funções.</p>
        </div>
      </WorkshopLayout>
    );
  }

  const sheetCount = (parts ?? []).filter(p => p.active && p.origin === 'planilha').length;
  const inactiveCount = (parts ?? []).filter(p => !p.active).length;
  const usedSuppliers = suppliers.filter(s => (parts ?? []).some(p => p.supplier_id === s.id));
  const extraFilters = showInactive ? 1 : 0;
  const buyLink = (p: WorkshopPart) => `/oficina/compras/nova?peca=${p.id}${p.supplier_id ? `&fornecedor=${p.supplier_id}` : ''}`;
  const otherStores = workshops.filter(w => w.id !== wid);
  const actions = (p: WorkshopPart) => [
    { label: '+ Entrada', run: () => setMoving({ part: p, mode: 'entrada' }) },
    { label: '− Saída', run: () => setMoving({ part: p, mode: 'saida' }) },
    { label: 'Ajustar estoque', run: () => setMoving({ part: p, mode: 'ajuste' }) },
    ...(otherStores.length ? [{ label: 'Transferir para outra loja', run: () => setTransferring(p) }] : []),
    { label: 'Histórico', run: () => setHistory(p) },
    { label: 'Editar peça', run: () => setEditing(p) },
    { label: 'Juntar com outra peça…', run: () => setMerging(p) },
  ];

  return (
    <WorkshopLayout>
      <div className="ofc-os max-w-6xl mx-auto space-y-4">
        <StockTabs title="Peças" subtitle="Custo, preço e quantidade. O orçamento puxa o preço daqui e a OS concluída dá baixa no estoque."
          actions={<>
            <button className="btn-ghost border border-ofc-line text-sm !py-2" onClick={() => setPricing(true)} title="Margem padrão da oficina"><SettingsIcon className="w-4 h-4" aria-hidden />Preços</button>
            {workshops.length > 1 && <Link to="/oficina/pecas/transferencias" className="btn-ghost border border-ofc-line text-sm !py-2"><ArrowLeftRightIcon className="w-4 h-4" aria-hidden />Transferências</Link>}
            <Link to="/oficina/pecas/contagem" className="btn-ghost border border-ofc-line text-sm !py-2"><ClipboardListIcon className="w-4 h-4" aria-hidden />Contagem</Link>
            {access.compras && <Link to="/oficina/compras/nova" className="btn-ghost border border-ofc-line text-sm !py-2"><ReceiptIcon className="w-4 h-4" aria-hidden />Lançar nota</Link>}
            <button className="btn-primary text-sm !py-2" onClick={() => setEditing('new')}><PlusIcon className="w-4 h-4" aria-hidden />Nova peça</button>
          </>} />

        {/* Filtros */}
        <div className="space-y-2">
          <div className="flex flex-col sm:flex-row gap-2">
            <input className="input flex-1 sm:min-w-[280px]" placeholder="Buscar por nome, código, marca ou fornecedor" value={q} onChange={e => setQ(e.target.value)} />
            <div className="flex gap-2">
              <select className="input !py-2 flex-1 sm:!w-auto text-sm" value={situation} onChange={e => setSituation(e.target.value as Situation)}>
                {SITUATIONS.filter(s => s.value === 'todas' || s.value === situation || counts[s.value] > 0 || s.value === 'atencao')
                  .map(s => <option key={s.value} value={s.value}>{s.label}{s.value !== 'todas' && counts[s.value] != null ? ` (${counts[s.value]})` : ''}</option>)}
              </select>
              {usedSuppliers.length > 0 && (
                <select className="input !py-2 flex-1 sm:!w-auto sm:max-w-[220px] text-sm" value={supplierF} onChange={e => setSupplierF(e.target.value)}>
                  <option value="">Todos os fornecedores</option>
                  {usedSuppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              )}
              <button onClick={() => setMore(v => !v)} className={`shrink-0 text-sm font-semibold px-3 rounded-ofc border ${more || extraFilters ? 'border-ofc-navy text-ofc-text' : 'border-ofc-line text-ofc-text-2'}`}>
                Mais filtros{extraFilters > 0 && ` (${extraFilters})`}
              </button>
            </div>
          </div>
          {more && (
            <div className="flex flex-wrap items-center gap-3 rounded-ofc bg-ofc-muted/60 px-3 py-2">
              {inactiveCount > 0 ? (
                <label className="text-sm text-ofc-text-2 flex items-center gap-2">
                  <input type="checkbox" checked={showInactive} onChange={e => setShowInactive(e.target.checked)} />
                  Mostrar desativadas ({inactiveCount})
                </label>
              ) : <span className="text-sm text-ofc-text-3">Nenhuma peça desativada.</span>}
            </div>
          )}

          {/* Atalhos: em falta, com estoque e categoria */}
          {data && parts && parts.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <QuickChip on={situation === 'todas'} onClick={() => setSituation('todas')}>Todas</QuickChip>
              <QuickChip on={situation === 'atencao'} warn={counts.atencao > 0} onClick={() => setSituation(situation === 'atencao' ? 'todas' : 'atencao')}>
                Em falta ({counts.atencao ?? 0})
              </QuickChip>
              <QuickChip on={situation === 'com_estoque'} onClick={() => setSituation(situation === 'com_estoque' ? 'todas' : 'com_estoque')}>
                Com estoque ({counts.com_estoque ?? 0})
              </QuickChip>
              {sheetCount > 0 && (
                <QuickChip on={fromSheet} onClick={() => setFromSheet(v => !v)}>
                  Planilha do sistema antigo ({sheetCount})
                </QuickChip>
              )}
              {catCounts.length > 1 && (
                <select value={cat} onChange={e => setCat(e.target.value as PartCategory | '')}
                  className={`text-xs font-semibold pl-3 pr-7 py-1.5 rounded-full border bg-ofc-surface ${cat ? 'border-ofc-navy text-ofc-text' : 'border-ofc-line text-ofc-text-2'}`}>
                  <option value="">Todas as categorias</option>
                  {catCounts.map(c => <option key={c.value} value={c.value}>{c.label} ({c.n})</option>)}
                </select>
              )}
              <span className="ml-auto text-xs text-ofc-text-3">{list.length} peça{list.length === 1 ? '' : 's'}</span>
            </div>
          )}
          {cat && CATEGORY_SUBS[cat] && (
            <div className="overflow-x-auto -mx-1 px-1">
              <div role="tablist" aria-label="Tipo de peça" className="inline-flex items-center gap-0.5 rounded-ofc bg-ofc-muted p-1">
                {[{ value: '', label: 'Todos' }, ...CATEGORY_SUBS[cat]!].map(o => {
                  const n = (parts ?? []).filter(p => p.active && (o.value ? subOf(cat, p) === o.value : inCategory(cat, p))).length;
                  if (o.value && !n) return null;
                  const on = subF === o.value;
                  return (
                    <button key={o.value || 'all'} role="tab" aria-selected={on} onClick={() => setSubF(o.value)}
                      className={`whitespace-nowrap min-h-[32px] px-3 rounded-lg text-xs font-semibold transition ${on ? 'bg-ofc-surface text-ofc-text shadow-sm' : 'text-ofc-text-3 hover:text-ofc-text'}`}>
                      {o.label} <span className={on ? 'text-ofc-text-3' : 'text-ofc-text-3/80'}>{n}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {data && parts && parts.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-ofc-text-2">Serve em:</span>
              <select className="input !py-1.5 !w-auto min-w-[11rem] text-sm" value={vBrand}
                onChange={e => { setVBrand(e.target.value); setVModel(''); if (e.target.value) setNoVehicle(false); }}>
                <option value="">Todas as marcas</option>
                {brandOptions.map(b => <option key={b} value={b}>{b}{brandCounts.get(norm(b)) ? ` (${brandCounts.get(norm(b))})` : ''}</option>)}
              </select>
              <select className="input !py-1.5 !w-auto min-w-[11rem] text-sm" value={vModel}
                onChange={e => {
                  const m = e.target.value;
                  setVModel(m);
                  if (m) { setNoVehicle(false); if (!vBrand) setVBrand(makeOfModel(m) ?? ''); }
                }}>
                <option value="">{vBrand ? `Todos os modelos${modelCounts.get('*') ? ` (+${modelCounts.get('*')} da marca toda)` : ''}` : 'Todos os modelos'}</option>
                {modelOptionsFor(vBrand).map(m => <option key={m} value={m}>{m}{modelCounts.get(norm(m)) ? ` (${modelCounts.get(norm(m))})` : ''}</option>)}
              </select>
              <select className="input !py-1.5 !w-auto min-w-[8.5rem] text-sm" value={vYear}
                onChange={e => { setVYear(e.target.value); if (e.target.value) setNoVehicle(false); }}>
                <option value="">Todos os anos</option>
                {Array.from({ length: new Date().getFullYear() + 1 - 1989 }, (_, i) => new Date().getFullYear() + 1 - i)
                  .map(y => <option key={y} value={String(y)}>{y}</option>)}
              </select>
              {hasVehicleFilter && (
                <button className="text-xs font-semibold text-ofc-info" onClick={() => { setVBrand(''); setVModel(''); setVYear(''); }}>limpar</button>
              )}
              <QuickChip on={noVehicle} onClick={() => { setNoVehicle(v => !v); setVBrand(''); setVModel(''); setVYear(''); }}>
                Sem veículo ({parts.filter(p => p.active && !p.universal && !vehicles.get(p.id)?.length).length})
              </QuickChip>
              {noVehicle && <button className="text-xs font-semibold text-ofc-info" onClick={() => setBulk(true)}>Atribuir em lote</button>}
            </div>
          )}
          {hasVehicleFilter && yearNum != null && (
            <p className="text-xs text-ofc-text-3">Peças cadastradas sem ano e peças universais aparecem junto: o sistema considera que servem em qualquer ano.</p>
          )}
          {situation === 'atencao' && (
            <p className="text-xs text-ofc-text-3">Em falta: estoque negativo, faltando para OS aberta, abaixo do mínimo ou zerada depois de comprada. Peça que nunca foi comprada por nota não entra aqui.</p>
          )}
          {situation === 'custo' && (
            <p className="text-xs text-ofc-text-3">Peças com estoque (ou sem custo) que nunca entraram por uma nota de compra. O custo veio do cadastro ou da importação: confira e lance a próxima compra pela nota.</p>
          )}
          {situation === 'parada' && data && counts.parada === 0 && (
            <p className="text-xs text-ofc-text-3">Peças paradas aparecem quando houver 90 dias de histórico de estoque.</p>
          )}
        </div>

        {parts === null || margin === null || !data ? (
          <div className="space-y-2">{[1, 2, 3].map(i => <div key={i} className="h-16 bg-ofc-surface rounded-ofc-card animate-pulse" />)}</div>
        ) : parts.length === 0 ? (
          <div className="card text-center py-12">
            <LcPackage className="w-8 h-8 mx-auto mb-2 text-ofc-text-3" aria-hidden />
            <h2 className="text-lg font-bold">Cadastre as peças que você mais usa</h2>
            <p className="text-sm text-ofc-text-3 mt-1 max-w-md mx-auto">
              Informe quanto você paga e o sistema calcula o preço de venda com a sua margem.
              No orçamento, é só digitar o nome que o preço vem sozinho.
            </p>
            <button className="btn-primary mt-5" onClick={() => setEditing('new')}>+ Cadastrar primeira peça</button>
          </div>
        ) : list.length === 0 ? (
          <div className="card text-center py-8 text-sm text-ofc-text-3">
            Nenhuma peça encontrada{q.trim() ? ` para “${q}”` : ''} com esses filtros.
          </div>
        ) : (
          <>
            {/* Desktop: tabela compacta */}
            <div className="hidden md:block card !p-0">
              <div className="grid grid-cols-[minmax(0,2.4fr)_minmax(0,1fr)_88px_88px_88px_minmax(0,1.2fr)_96px_40px] gap-3 px-5 py-2 bg-ofc-muted/60 border-b border-ofc-line rounded-t-2xl text-[10px] font-bold text-ofc-text-3 uppercase tracking-wider">
                <div>Peça</div><div>Código</div><div className="text-right">Estoque</div><div className="text-right">Custo</div>
                <div className="text-right">Preço</div><div>Fornecedor</div><div>Últ. mov.</div><div />
              </div>
              <ul className="divide-y divide-ofc-line">
                {list.slice(0, limit).map(p => (
                  <li key={p.id} className={`grid grid-cols-[minmax(0,2.4fr)_minmax(0,1fr)_88px_88px_88px_minmax(0,1.2fr)_96px_40px] gap-3 px-5 py-2.5 items-center hover:bg-ofc-muted/60 ${p.active ? '' : 'opacity-50'}`}>
                    <button className="min-w-0 text-left" onClick={() => setEditing(p)}>
                      <div className="text-sm font-semibold truncate">{p.name}</div>
                      <Flags p={p} d={data} />
                      <VehicleLine list={vehicles.get(p.id)} universal={p.universal} />
                    </button>
                    <div className="text-xs text-ofc-text-2 truncate">{p.code || <span className="text-ofc-text-3">—</span>}</div>
                    <div className="text-right"><StockQty p={p} /></div>
                    <div className="text-right text-sm">
                      <CostCell p={p} editing={costEdit === p.id} onStart={() => setCostEdit(p.id)} onCancel={() => setCostEdit(null)}
                        onSave={async (v, next) => {
                          if (!(await saveCost(p, v))) return;
                          const i = list.findIndex(x => x.id === p.id);
                          setCostEdit(next && i >= 0 && i + 1 < Math.min(list.length, limit) ? list[i + 1].id : null);
                        }} />
                    </div>
                    <div className="text-right text-sm font-bold">{fmtBRL(salePriceOf(p, margin))}</div>
                    <div className="text-xs text-ofc-text-2 truncate">{(p.supplier_id && supplierName.get(p.supplier_id)) || <span className="text-ofc-text-3">—</span>}</div>
                    <div className="text-xs text-ofc-text-3" title={data.lastMove.get(p.id) ? fmtDate(data.lastMove.get(p.id)!) : undefined}>{ago(data.lastMove.get(p.id))}</div>
                    <div className="relative text-right">
                      <button onClick={() => setMenu(menu === p.id ? null : p.id)} className="h-8 w-8 rounded-lg text-ofc-text-3 hover:bg-ofc-line" aria-label="Ações"><LcEllipsis className="w-4 h-4 mx-auto" aria-hidden /></button>
                      {menu === p.id && <ActionsMenu items={actions(p)} buy={access.compras ? buyLink(p) : null} onClose={() => setMenu(null)} />}
                    </div>
                  </li>
                ))}
              </ul>
            </div>

            {/* Celular: cards */}
            <ul className="md:hidden space-y-2">
              {list.slice(0, limit).map(p => (
                <li key={p.id} className={`card !p-4 ${p.active ? '' : 'opacity-50'}`}>
                  <div className="flex items-start justify-between gap-3">
                    <button className="min-w-0 text-left" onClick={() => setEditing(p)}>
                      <div className="text-sm font-semibold">{p.name}</div>
                      <div className="text-xs text-ofc-text-3 truncate">
                        {[p.code, p.supplier_id && supplierName.get(p.supplier_id)].filter(Boolean).join(' · ') || partCategory(p.category).label}
                      </div>
                      <Flags p={p} d={data} />
                      <VehicleLine list={vehicles.get(p.id)} universal={p.universal} />
                    </button>
                    <div className="text-right shrink-0">
                      <StockQty p={p} big />
                      <div className="text-xs text-ofc-text-3">{fmtBRL(salePriceOf(p, margin))}</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 mt-3">
                    <button onClick={() => setMoving({ part: p, mode: 'entrada' })} className="flex-1 text-sm font-semibold py-2 rounded-ofc bg-ofc-muted text-ofc-text">+ Entrada</button>
                    <button onClick={() => setMoving({ part: p, mode: 'saida' })} className="flex-1 text-sm font-semibold py-2 rounded-ofc bg-ofc-muted text-ofc-text">− Saída</button>
                    {access.compras && (isBelowMin(p) || isZeroBought(p, data) || osShortage(p, data) > 0 || isNegative(p)) && (
                      <Link to={buyLink(p)} className="flex-1 text-center text-sm font-semibold py-2 rounded-ofc bg-ofc-primary text-ofc-on-primary">Comprar</Link>
                    )}
                    <div className="relative">
                      <button onClick={() => setMenu(menu === p.id ? null : p.id)} className="h-9 w-10 rounded-ofc bg-ofc-muted text-ofc-text-2" aria-label="Mais ações"><LcEllipsis className="w-4 h-4 mx-auto" aria-hidden /></button>
                      {menu === p.id && <ActionsMenu items={actions(p).slice(2)} buy={access.compras ? buyLink(p) : null} onClose={() => setMenu(null)} />}
                    </div>
                  </div>
                  <div className="text-[11px] text-ofc-text-3 mt-2 flex items-center gap-1 flex-wrap">
                    Custo <CostCell p={p} small editing={costEdit === p.id} onStart={() => setCostEdit(p.id)} onCancel={() => setCostEdit(null)}
                      onSave={async v => { if (await saveCost(p, v)) setCostEdit(null); }} />
                    · última movimentação {ago(data.lastMove.get(p.id))}
                  </div>
                </li>
              ))}
            </ul>

            {list.length > limit && (
              <button onClick={() => setLimit(l => l + PAGE)} className="w-full py-3 text-sm font-semibold text-ofc-info rounded-ofc-card border border-ofc-line bg-ofc-surface hover:bg-ofc-muted/60">
                Mostrar mais ({list.length - limit} restantes)
              </button>
            )}
          </>
        )}
      </div>

      {editing && wid && margin != null && (
        <PartForm wid={wid} part={editing === 'new' ? null : editing} margins={margin}
          vehicles={editing === 'new' ? [] : vehicles.get(editing.id) ?? []} brandOptions={brandOptions} modelOptionsFor={modelOptionsFor}
          onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />
      )}
      {bulk && wid && parts && (
        <BulkVehicleModal wid={wid} parts={parts.filter(p => p.active && !p.universal && !vehicles.get(p.id)?.length)}
          brandOptions={brandOptions} modelOptionsFor={modelOptionsFor} onClose={() => setBulk(false)} onSaved={load} />
      )}
      {pricing && wid && margin != null && (
        <div className="fixed inset-0 bg-ofc-navy/60 z-50 flex items-end sm:items-center justify-center sm:p-4" onClick={() => setPricing(false)}>
          <div onClick={e => e.stopPropagation()} className="bg-ofc-surface w-full sm:max-w-lg rounded-t-3xl sm:rounded-ofc-card shadow-ofc-pop p-2">
            <div className="flex justify-end"><button onClick={() => setPricing(false)} className="h-8 w-8 rounded-lg grid place-items-center text-ofc-text-3 hover:bg-ofc-muted"><LcX className="w-4 h-4" aria-hidden /></button></div>
            <DefaultMargin wid={wid} value={margin} onSaved={v => setMargin(v)} />
            <CategoryMargins wid={wid} value={margin} onSaved={v => setMargin(v)} />
          </div>
        </div>
      )}
      {transferring && (
        <StockTransferModal part={transferring} stores={otherStores} salePrice={margin ? salePriceOf(transferring, margin) : Number(transferring.sale_price ?? transferring.cost)}
          onClose={() => setTransferring(null)} onSaved={() => { setTransferring(null); load(); }} />
      )}
      {moving && (
        <StockMoveModal part={moving.part} mode={moving.mode} canBuy={access.compras}
          onClose={() => setMoving(null)} onSaved={() => { setMoving(null); load(); }} />
      )}
      {history && <StockHistoryModal part={history} onClose={() => setHistory(null)} />}
      {merging && parts && (
        <MergeModal part={merging} parts={parts} supplierName={supplierName}
          onClose={() => setMerging(null)} onDone={() => { setMerging(null); load(); }} />
      )}
    </WorkshopLayout>
  );
}

const normName = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '');

/** Juntar peça repetida: tudo que aponta para ela passa para a escolhida, o estoque soma e ela sai do cadastro */
function MergeModal({ part, parts, supplierName, onClose, onDone }: {
  part: WorkshopPart; parts: WorkshopPart[]; supplierName: Map<string, string>; onClose: () => void; onDone: () => void;
}) {
  const [q, setQ] = useState('');
  const [keep, setKeep] = useState<WorkshopPart | null>(null);
  const [busy, setBusy] = useState(false);
  const me = normName(part.name);
  const options = useMemo(() => {
    const t = normName(q);
    const scored = parts.filter(p => p.id !== part.id).map(p => {
      const n = normName(p.name);
      const score = (part.code && p.code && p.code.trim() === part.code.trim() ? 100 : 0)
        + (n === me ? 80 : 0) + (me.length >= 8 && (n.includes(me.slice(0, 12)) || me.includes(n.slice(0, 12))) ? 30 : 0);
      return { p, score, n };
    });
    return scored
      .filter(x => (t ? x.n.includes(t) || (x.p.code ?? '').toLowerCase().includes(q.trim().toLowerCase()) : x.score > 0))
      .sort((a, b) => b.score - a.score || a.p.name.localeCompare(b.p.name, 'pt-BR'))
      .slice(0, 30);
  }, [parts, part, q, me]);

  async function confirmMerge() {
    if (!keep) return;
    setBusy(true);
    const { error } = await supabase.rpc('part_merge', { p_keep: keep.id, p_remove: part.id });
    setBusy(false);
    if (error) return toast.error('Não foi possível juntar: ' + error.message);
    toast.success('Peças juntadas');
    onDone();
  }

  const line = (p: WorkshopPart) => [p.code && `cód. ${p.code}`, `estoque ${fmtQty(p.stock_qty)}`, `custo ${fmtBRL(p.cost)}`, p.supplier_id && supplierName.get(p.supplier_id)].filter(Boolean).join(' · ');

  return (
    <div className="fixed inset-0 bg-ofc-navy/60 z-50 flex items-end sm:items-center justify-center sm:p-4" onClick={onClose}>
      <div onClick={e => e.stopPropagation()} className="bg-ofc-surface w-full sm:max-w-lg rounded-t-3xl sm:rounded-ofc-card max-h-[94vh] flex flex-col shadow-ofc-pop">
        <div className="px-6 pt-5 pb-3 border-b border-ofc-line flex items-center justify-between">
          <h2 className="text-lg font-bold">Juntar peça repetida</h2>
          <button onClick={onClose} className="h-8 w-8 rounded-lg grid place-items-center text-ofc-text-3 hover:bg-ofc-muted"><LcX className="w-4 h-4" aria-hidden /></button>
        </div>
        <div className="px-6 py-4 space-y-4 overflow-y-auto">
          <div className="rounded-ofc bg-ofc-danger-soft border border-ofc-danger/30 px-3 py-2">
            <div className="text-[10px] font-bold uppercase tracking-widest text-ofc-danger">Esta sai do cadastro</div>
            <div className="text-sm font-semibold">{part.name}</div>
            <div className="text-xs text-ofc-text-2">{line(part)}</div>
          </div>
          <div>
            <label className="label">Juntar com qual peça (a que fica)?</label>
            <input className="input" autoFocus placeholder="Buscar por nome ou código" value={q} onChange={e => { setQ(e.target.value); setKeep(null); }} />
            {!q && options.length > 0 && <p className="text-[11px] text-ofc-text-3 mt-1">Sugestões: mesmo código ou nome parecido.</p>}
            <ul className="mt-2 divide-y divide-ofc-line border border-ofc-line rounded-ofc max-h-60 overflow-y-auto">
              {options.length === 0 ? (
                <li className="px-3 py-3 text-sm text-ofc-text-3">{q ? 'Nenhuma peça encontrada.' : 'Digite para buscar a peça que fica.'}</li>
              ) : options.map(({ p }) => (
                <li key={p.id}>
                  <button onClick={() => setKeep(p)} className={`w-full text-left px-3 py-2 ${keep?.id === p.id ? 'bg-ofc-success-soft' : 'hover:bg-ofc-muted/60'}`}>
                    <div className="text-sm font-semibold">{keep?.id === p.id && <LcCheck className="w-4 h-4 inline mr-1 text-ofc-success" aria-hidden />}{p.name}</div>
                    <div className="text-xs text-ofc-text-3">{line(p)}</div>
                  </button>
                </li>
              ))}
            </ul>
          </div>
          {keep && (
            <div className="rounded-ofc bg-ofc-success-soft border border-ofc-success/30 px-3 py-2 text-xs text-ofc-text-2">
              Fica <strong>{keep.name}</strong>. O histórico de OS, notas de compra e movimentos passa para ela,
              o estoque soma ({fmtQty(Number(keep.stock_qty) + Number(part.stock_qty))}) e o custo continua o dela ({fmtBRL(keep.cost)}).
            </div>
          )}
        </div>
        <div className="px-6 py-4 border-t border-ofc-line flex justify-end gap-2">
          <button className="btn-ghost" onClick={onClose} disabled={busy}>Cancelar</button>
          <button className="btn-primary" onClick={confirmMerge} disabled={!keep || busy}>{busy ? 'Juntando…' : 'Juntar peças'}</button>
        </div>
      </div>
    </div>
  );
}

/** Custo clicável: vira um campo; Enter salva e vai para a próxima peça, Esc cancela */
function CostCell({ p, editing, small, onStart, onCancel, onSave }: {
  p: WorkshopPart; editing: boolean; small?: boolean; onStart: () => void; onCancel: () => void; onSave: (v: number, next: boolean) => void;
}) {
  const [v, setV] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (editing) setV(moneyInput(Number(p.cost))); }, [editing, p.cost]);
  if (!editing) {
    return (
      <button type="button" onClick={onStart} title="Clique para mudar o custo"
        className={`rounded px-1 -mx-1 border-b border-dashed border-ofc-line-strong hover:bg-ofc-primary-soft hover:border-ofc-primary/40 ${small ? 'text-[11px] text-ofc-text-2' : ''}`}>
        {fmtBRL(p.cost)}
      </button>
    );
  }
  const commit = async (next: boolean) => {
    const n = parseMoney(v || '0');
    if (!Number.isFinite(n) || n < 0) { toast.error('Custo inválido'); return; }
    setBusy(true);
    await onSave(Math.round(n * 10000) / 10000, next);
    setBusy(false);
  };
  return (
    <input autoFocus inputMode="decimal" value={v} disabled={busy}
      onChange={e => setV(e.target.value)}
      onFocus={e => e.target.select()}
      onKeyDown={e => {
        if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); commit(true); }
        if (e.key === 'Escape') onCancel();
      }}
      onBlur={() => { if (!busy) commit(false); }}
      className={`input !py-1 !px-2 text-right ${small ? '!w-24 !text-xs' : '!w-[84px] text-sm'}`} />
  );
}

function QuickChip({ on, warn, onClick, children }: { on: boolean; warn?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick}
      className={`text-xs font-semibold px-3 py-1.5 rounded-full border transition ${on ? 'bg-ofc-navy text-white border-ofc-navy'
        : warn ? 'bg-ofc-danger-soft text-ofc-danger border-ofc-danger/30' : 'bg-ofc-surface text-ofc-text-2 border-ofc-line hover:border-ofc-line-strong'}`}>
      {children}
    </button>
  );
}

function StockQty({ p, big }: { p: WorkshopPart; big?: boolean }) {
  const bad = isNegative(p) || isBelowMin(p);
  return (
    <div>
      <span className={`${big ? 'text-lg' : 'text-sm'} font-bold ${bad ? 'text-ofc-danger' : Number(p.stock_qty) === 0 ? 'text-ofc-text-3' : ''}`}>
        {fmtQty(p.stock_qty)} <span className="text-xs font-normal text-ofc-text-3">{p.unit}</span>
      </span>
      {Number(p.min_qty) > 0 && <span className={`block text-[10px] ${isBelowMin(p) ? 'text-ofc-danger' : 'text-ofc-text-3'}`}>mín. {fmtQty(p.min_qty)}</span>}
    </div>
  );
}

/** Selos curtos do que pede atenção na peça */
function Flags({ p, d }: { p: WorkshopPart; d: StockData }) {
  const f: { t: string; c: string }[] = [];
  const short = osShortage(p, d);
  if (short > 0) f.push({ t: `faltam ${fmtQty(short)} p/ OS`, c: 'bg-ofc-danger-soft text-ofc-danger' });
  if (isNegative(p)) f.push({ t: 'negativo', c: 'bg-ofc-danger-soft text-ofc-danger' });
  else if (isBelowMin(p)) f.push({ t: 'abaixo do mínimo', c: 'bg-ofc-warning-soft text-ofc-warning' });
  else if (isZeroBought(p, d)) f.push({ t: 'zerada', c: 'bg-ofc-muted text-ofc-text-2' });
  if (costToConfirm(p, d)) f.push({ t: 'custo a confirmar', c: 'bg-ofc-warning-soft text-ofc-warning' });
  if (!p.active) f.push({ t: 'desativada', c: 'bg-ofc-muted text-ofc-text-3' });
  if (!f.length) return null;
  return (
    <div className="flex flex-wrap gap-1 mt-0.5">
      {f.map(x => <span key={x.t} className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${x.c}`}>{x.t}</span>)}
    </div>
  );
}

function ActionsMenu({ items, buy, onClose }: { items: { label: string; run: () => void }[]; buy: string | null; onClose: () => void }) {
  return (
    <>
      <div className="fixed inset-0 z-30" onClick={onClose} />
      <div className="absolute right-0 top-full mt-1 z-40 w-48 rounded-ofc border border-ofc-line bg-ofc-surface shadow-ofc-pop py-1 text-left">
        {items.map(i => (
          <button key={i.label} onClick={() => { onClose(); i.run(); }} className="block w-full text-left px-3 py-2 text-sm hover:bg-ofc-muted/60">{i.label}</button>
        ))}
        {buy && <Link to={buy} className="block px-3 py-2 text-sm font-semibold text-ofc-info hover:bg-ofc-muted/60 border-t border-ofc-line">Comprar (lançar nota)</Link>}
      </div>
    </>
  );
}

function DefaultMargin({ wid, value: margins, onSaved }: { wid: string; value: Margins; onSaved: (v: Margins) => void }) {
  const value = margins.base;
  const [str, setStr] = useState(String(value));
  const [saving, setSaving] = useState(false);
  useEffect(() => { setStr(String(value)); }, [value]);
  const n = parseMoney(str);
  const dirty = Number.isFinite(n) && Math.abs(n - value) > 0.001;

  async function save() {
    if (!Number.isFinite(n) || n < 0 || n > 1000) return toast.error('Margem inválida');
    setSaving(true);
    const { error } = await supabase.from('workshop_pricing').upsert({ workshop_id: wid, part_margin_percent: n });
    setSaving(false);
    if (error) return toast.error('Não foi possível salvar a margem: ' + error.message);
    toast.success('Margem padrão salva');
    onSaved({ ...margins, base: n });
  }

  return (
    <div className="card flex flex-wrap items-center justify-between gap-3">
      <div>
        <div className="text-sm font-semibold">Margem padrão da oficina</div>
        <div className="text-xs text-ofc-text-3">
          Usada nas peças sem margem própria nem margem da categoria. Ex.: custo {fmtBRL(100)} → venda {fmtBRL(priceFromMargin(100, Number.isFinite(n) ? n : value))}.
        </div>
      </div>
      <div className="flex items-center gap-2">
        <div className="relative w-28">
          <input className="input !py-2 !pr-8 text-right" inputMode="decimal" value={str} onChange={e => setStr(e.target.value)} />
          <span className="absolute right-3 top-1/2 -translate-y-1/2 text-ofc-text-3 text-sm">%</span>
        </div>
        {dirty && <button className="btn-primary !py-2 text-sm" onClick={save} disabled={saving}>{saving ? 'Salvando…' : 'Salvar'}</button>}
      </div>
    </div>
  );
}

/** Margem por categoria e subcategoria: em branco = usa a de cima (subcategoria → categoria → padrão) */
function CategoryMargins({ wid, value, onSaved }: { wid: string; value: Margins; onSaved: (v: Margins) => void }) {
  // Todas as chaves editáveis: "freios" e "freios.pastilha" (a subcategoria "outros" segue a categoria)
  const keys = PART_CATEGORIES.flatMap(c => [c.value as string,
    ...(CATEGORY_SUBS[c.value] ?? []).filter(x => x.value !== 'outros').map(x => subMarginKey(c.value, x.value))]);
  const toStrs = (m: Margins) => Object.fromEntries(keys.map(k => [k, m.byCategory[k] != null ? String(m.byCategory[k]) : '']));
  const [strs, setStrs] = useState<Record<string, string>>(() => toStrs(value));
  const [open, setOpen] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => { setStrs(toStrs(value)); }, [value]);

  const labelOf = (k: string) => {
    const [cat, sub] = k.split('.');
    const c = partCategory(cat);
    return sub ? `${c.label} → ${CATEGORY_SUBS[c.value]?.find(x => x.value === sub)?.label ?? sub}` : c.label;
  };
  const parsed = keys.map(k => ({ k, t: (strs[k] ?? '').trim(), n: parseMoney(strs[k] ?? '') }));
  const invalid = parsed.filter(x => x.t && !(Number.isFinite(x.n) && x.n >= 0 && x.n <= 1000));
  const next = Object.fromEntries(parsed.filter(x => x.t && Number.isFinite(x.n)).map(x => [x.k, x.n])) as Margins['byCategory'];
  const dirty = keys.some(k => (next[k] ?? null) !== (value.byCategory[k] != null ? Number(value.byCategory[k]) : null));
  const catMargin = (cat: string) => { const n = parseMoney(strs[cat] ?? ''); return (strs[cat] ?? '').trim() && Number.isFinite(n) ? n : value.base; };

  async function save() {
    if (invalid.length) return toast.error(`Margem inválida em ${invalid.map(x => labelOf(x.k)).join(', ')}`);
    setSaving(true);
    const { error } = await supabase.from('workshop_pricing').upsert({ workshop_id: wid, part_margin_percent: value.base, category_margins: next });
    setSaving(false);
    if (error) return toast.error('Não foi possível salvar as margens: ' + error.message);
    toast.success('Margens salvas');
    onSaved({ ...value, byCategory: next });
  }

  const input = (k: string, placeholder: number, small = false) => {
    const t = (strs[k] ?? '').trim(); const n = parseMoney(strs[k] ?? '');
    return (
      <div className="flex items-center gap-2">
        {t && Number.isFinite(n) && <span className="hidden sm:inline text-[11px] text-ofc-text-3">{fmtBRL(100)} → {fmtBRL(priceFromMargin(100, n))}</span>}
        <div className={`relative ${small ? 'w-20' : 'w-24'}`}>
          <input className="input !py-1.5 !pr-7 text-right text-sm" inputMode="decimal" placeholder={String(placeholder)} aria-label={`Margem ${labelOf(k)}`}
            value={strs[k] ?? ''} onChange={e => setStrs(s => ({ ...s, [k]: e.target.value }))} />
          <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ofc-text-3 text-xs">%</span>
        </div>
      </div>
    );
  };

  return (
    <div className="card mt-2">
      <div className="text-sm font-semibold">Margem por categoria e subcategoria</div>
      <div className="text-xs text-ofc-text-3">
        Vale para as peças sem margem própria. Em branco = usa a de cima (subcategoria → categoria → padrão {value.base}%).
      </div>
      <div className="mt-3 max-h-[50vh] overflow-y-auto divide-y divide-ofc-line">
        {PART_CATEGORIES.map(c => {
          const subs = (CATEGORY_SUBS[c.value] ?? []).filter(x => x.value !== 'outros');
          const isOpen = open === c.value;
          const subsSet = subs.filter(x => (strs[subMarginKey(c.value, x.value)] ?? '').trim()).length;
          return (
            <div key={c.value} className="py-1.5">
              <div className="flex items-center justify-between gap-3">
                {subs.length ? (
                  <button type="button" onClick={() => setOpen(isOpen ? null : c.value)} aria-expanded={isOpen}
                    className="flex items-center gap-1.5 text-sm text-left min-h-[36px] hover:text-ofc-info">
                    <span className={`text-ofc-text-3 text-xs transition-transform ${isOpen ? 'rotate-90' : ''}`}><LcChevronRight className="w-3.5 h-3.5" aria-hidden /></span>
                    {c.label}
                    <span className="text-[11px] text-ofc-text-3">
                      · {subs.length} sub{subsSet ? ` (${subsSet} com margem)` : ''}
                    </span>
                  </button>
                ) : (
                  <div className="text-sm min-h-[36px] flex items-center pl-4">{c.label}</div>
                )}
                {input(c.value, value.base)}
              </div>
              {isOpen && (
                <div className="mt-1 ml-5 pl-3 border-l-2 border-ofc-line space-y-1">
                  {subs.map(x => (
                    <div key={x.value} className="flex items-center justify-between gap-3">
                      <div className="text-[13px] text-ofc-text-2">{x.label}</div>
                      {input(subMarginKey(c.value, x.value), catMargin(c.value), true)}
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {dirty && (
        <div className="mt-3 flex justify-end">
          <button className="btn-primary !py-2 text-sm" onClick={save} disabled={saving}>{saving ? 'Salvando…' : 'Salvar margens'}</button>
        </div>
      )}
    </div>
  );
}

function VehicleLine({ list, universal }: { list: PartVehicle[] | undefined; universal?: boolean }) {
  if (universal) return <div className="text-[11px] text-ofc-text-3">Universal</div>;
  if (!list?.length) return null;
  const shown = list.slice(0, 2).map(v => `${v.brand} ${isAnyModel(v.model) ? "(todos)" : v.model}${v.year_from != null || v.year_to != null ? ` ${fmtYears(v)}` : ''}`);
  return <div className="text-[11px] text-ofc-text-3 truncate">{shown.join(', ')}{list.length > 2 ? ` +${list.length - 2}` : ''}</div>;
}

function PartForm({ wid, part, margins, vehicles, brandOptions, modelOptionsFor, onClose, onSaved }: {
  wid: string; part: WorkshopPart | null; margins: Margins; vehicles: PartVehicle[];
  brandOptions: string[]; modelOptionsFor: (brand: string) => string[]; onClose: () => void; onSaved: () => void;
}) {
  const [name, setName]         = useState(part?.name ?? '');
  const [code, setCode]         = useState(part?.code ?? '');
  const [brand, setBrand]       = useState(part?.brand ?? '');
  const [ncm, setNcm]           = useState(part?.ncm ?? '');
  const [unit, setUnit]         = useState(part?.unit ?? 'un');
  // '' = automática: o banco escolhe pelo nome da peça
  const [category, setCategory] = useState<PartCategory | ''>(part?.category ?? '');
  const [sub, setSub]           = useState(part?.subcategory ?? '');
  const [supplierId, setSupplierId] = useState(part?.supplier_id ?? '');
  const [minQty, setMinQty]     = useState(part ? fmtQty(part.min_qty) : '0');
  const [stock, setStock]       = useState(part ? fmtQty(part.stock_qty) : '0');
  const [moves, setMoves]       = useState<StockMovement[]>([]);

  useEffect(() => {
    if (!part) return;
    supabase.from('stock_movements').select('*').eq('part_id', part.id).order('created_at', { ascending: false }).limit(10)
      .then(({ data }) => setMoves((data as StockMovement[]) ?? []));
  }, [part]);
  const [cost, setCost]         = useState(part ? moneyInput(Number(part.cost)) : '');
  const [mode, setMode]         = useState<PriceMode>(part ? priceModeOf(part) : 'default');
  const [marginStr, setMarginStr] = useState(part?.margin_percent != null ? String(part.margin_percent) : String(categoryMargin(margins, part?.category, part ? partSub(part) : null)));
  const [fixed, setFixed]       = useState(part?.sale_price != null ? moneyInput(Number(part.sale_price)) : '');
  const [active, setActive]     = useState(part?.active ?? true);
  const [saving, setSaving]     = useState(false);
  const [universal, setUniversal] = useState(part?.universal ?? false);
  const [vList, setVList]       = useState<VehicleDraft[]>(vehicles.map(v => ({ brand: v.brand, model: v.model, year_from: v.year_from, year_to: v.year_to })));

  /** Sem margem própria: vale a margem da categoria escolhida (ou a padrão) */
  const partSubNow = category ? partSub({ category, name, subcategory: sub || null }) : null;
  const defaultMargin = categoryMargin(margins, category, partSubNow);
  const bySub = !!category && !!partSubNow && margins.byCategory[subMarginKey(category, partSubNow)] != null;
  const byCat = bySub || (!!category && margins.byCategory[category] != null);
  const c = Number.isFinite(parseMoney(cost)) ? parseMoney(cost) : 0;
  const m = parseMoney(marginStr);
  const f = parseMoney(fixed);
  const price = mode === 'fixed' ? (Number.isFinite(f) ? f : 0) : priceFromMargin(c, mode === 'margin' && Number.isFinite(m) ? m : defaultMargin);
  const profit = price - c;
  const pct = marginOf(c, price);

  // Comissão desta peça (regra com o nome dela: padrão, sem, % ou valor fixo; quem fizer ou só algumas pessoas)
  const commission = useItemCommission(wid, part?.name ?? null, 'peca');

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return toast.error('Informe o nome da peça');
    const ce0 = commission.validate();
    if (ce0) return toast.error(ce0);
    if (!Number.isFinite(parseMoney(cost || '0')) || parseMoney(cost || '0') < 0) return toast.error('Custo inválido');
    if (mode === 'margin' && (!Number.isFinite(m) || m < 0 || m > 1000)) return toast.error('Margem inválida');
    if (mode === 'fixed' && (!Number.isFinite(f) || f < 0)) return toast.error('Preço de venda inválido');
    const min = parseMoney(minQty || '0');
    const counted = parseMoney(stock || '0');
    if (!Number.isFinite(min) || min < 0) return toast.error('Estoque mínimo inválido');
    // Estoque negativo (usou mais do que tinha) não trava o salvar quando ninguém mexeu nele
    const stockUnchanged = !!part && Math.abs(counted - Number(part.stock_qty ?? 0)) <= 0.0005;
    if (!Number.isFinite(counted) || (counted < 0 && !stockUnchanged)) return toast.error('Quantidade em estoque inválida');
    const ncmDigits = ncm.replace(/\D/g, '');
    if (ncmDigits && ncmDigits.length !== 8) return toast.error('O NCM precisa ter 8 dígitos');

    const row = {
      workshop_id: wid,
      name: name.trim(),
      code: code.trim() || null,
      brand: brand.trim() || null,
      ncm: ncmDigits || null,
      unit,
      category: category || null,
      subcategory: category ? sub || null : null,
      supplier_id: supplierId || null,
      min_qty: min,
      cost: parseMoney(cost || '0'),
      margin_percent: mode === 'margin' ? m : null,
      sale_price: mode === 'fixed' ? f : null,
      universal,
      active,
    };
    setSaving(true);
    const { data, error } = part
      ? await supabase.from('workshop_parts').update(row).eq('id', part.id).select('id').single()
      : await supabase.from('workshop_parts').insert(row).select('id').single();
    if (error) { setSaving(false); return toast.error('Não foi possível salvar: ' + error.message); }
    // Quantidade diferente da atual → ajuste de estoque (fica no histórico)
    if (Math.abs(counted - Number(part?.stock_qty ?? 0)) > 0.0005) {
      const { error: e2 } = await supabase.rpc('stock_adjust', {
        p_part: (data as { id: string }).id, p_counted: counted, p_note: part ? 'Contagem de estoque' : 'Estoque inicial',
      });
      if (e2) { setSaving(false); return toast.error('Peça salva, mas o estoque não foi ajustado: ' + e2.message); }
    }
    const ev = await savePartVehicles(wid, (data as { id: string }).id, vList);
    if (ev) { setSaving(false); return toast.error('Peça salva, mas os veículos não: ' + ev.message); }
    const ce = await commission.save(name);
    if (ce) { setSaving(false); return toast.error('Peça salva, mas a comissão não: ' + ce); }
    setSaving(false);
    toast.success(part ? 'Peça atualizada' : 'Peça cadastrada');
    onSaved();
  }

  return (
    <div className="fixed inset-0 bg-ofc-navy/60 z-50 flex items-end sm:items-center justify-center sm:p-4" onClick={onClose}>
      <form onSubmit={save} onClick={e => e.stopPropagation()}
        className="bg-ofc-surface w-full sm:max-w-lg rounded-t-3xl sm:rounded-ofc-card max-h-[94vh] flex flex-col shadow-ofc-pop">
        <div className="px-6 pt-5 pb-3 border-b border-ofc-line flex items-center justify-between">
          <h2 className="text-lg font-bold">{part ? 'Editar peça' : 'Nova peça'}</h2>
          <button type="button" onClick={onClose} className="h-8 w-8 rounded-lg grid place-items-center text-ofc-text-3 hover:bg-ofc-muted"><LcX className="w-4 h-4" aria-hidden /></button>
        </div>

        <div className="px-6 py-4 space-y-4 overflow-y-auto">
          <div>
            <label className="label">Nome da peça *</label>
            <input className="input" autoFocus placeholder="Ex.: Pastilha de freio dianteira" value={name} onChange={e => setName(e.target.value)} />
          </div>
          <CategorySelects name={name} category={category} onCategory={setCategory} sub={sub} onSub={setSub}
            autoOption="Automática (pelo nome da peça)" />
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">Código / referência</label>
              <input className="input" placeholder="Ex.: N-1234" value={code} onChange={e => setCode(e.target.value)} />
            </div>
            <div>
              <label className="label">Marca</label>
              <input className="input" placeholder="Ex.: Cobreq" value={brand} onChange={e => setBrand(e.target.value)} />
            </div>
            <div>
              <label className="label">NCM (nota fiscal)</label>
              <input className="input" inputMode="numeric" placeholder="8 dígitos" value={ncm} onChange={e => setNcm(e.target.value)} />
            </div>
            <div>
              <label className="label">Unidade</label>
              <select className="input" value={unit} onChange={e => setUnit(e.target.value)}>
                {UNITS.map(u => <option key={u} value={u}>{u}</option>)}
              </select>
            </div>
            <div>
              <label className="label">Fornecedor</label>
              <SupplierPicker wid={wid} value={supplierId || null} onChange={x => setSupplierId(x?.id ?? '')} placeholder="Buscar…" />
            </div>
          </div>

          {commission.ui}

          <div className="rounded-ofc-card border border-ofc-line p-4 space-y-3">
            <div>
              <label className="label">Serve em (veículos)</label>
              <p className="text-[11px] text-ofc-text-3">Escolha os carros que usam esta peça. O ano é opcional: em branco = qualquer ano.</p>
            </div>
            <label className="flex items-center gap-2 text-sm text-ofc-text-2">
              <input type="checkbox" checked={universal} onChange={e => setUniversal(e.target.checked)} />
              Universal (serve em qualquer veículo: óleo, pneu, abraçadeira…)
            </label>
            <VehiclePicker list={vList} onChange={setVList} extraBrands={brandOptions} extraModels={modelOptionsFor} />
          </div>

          <div className="rounded-ofc-card border border-ofc-line p-4 space-y-3">
            <div>
              <label className="label">Valor de compra (custo) por {unit}</label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-ofc-text-3 text-sm">R$</span>
                <input className="input !pl-9" inputMode="decimal" placeholder="0,00" value={cost}
                  onChange={e => setCost(e.target.value)}
                  onBlur={e => { const v = parseMoney(e.target.value); if (Number.isFinite(v)) setCost(moneyInput(v)); }} />
              </div>
            </div>

            <div>
              <label className="label">Preço de venda</label>
              <div className="grid grid-cols-3 gap-2">
                {([['default', `Margem ${bySub ? 'da subcategoria' : byCat ? 'da categoria' : 'padrão'} (${defaultMargin}%)`], ['margin', 'Margem própria'], ['fixed', 'Preço fixo']] as [PriceMode, string][]).map(([k, l]) => (
                  <button key={k} type="button" onClick={() => setMode(k)}
                    className={`text-xs font-semibold px-2 py-2 rounded-ofc border transition ${
                      mode === k ? 'bg-ofc-navy text-white border-ofc-navy' : 'bg-ofc-surface text-ofc-text-2 border-ofc-line'}`}>
                    {l}
                  </button>
                ))}
              </div>
            </div>

            {mode === 'margin' && (
              <div className="relative w-32">
                <input className="input !pr-8 text-right" inputMode="decimal" value={marginStr} onChange={e => setMarginStr(e.target.value)} />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-ofc-text-3 text-sm">%</span>
              </div>
            )}
            {mode === 'fixed' && (
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-ofc-text-3 text-sm">R$</span>
                <input className="input !pl-9" inputMode="decimal" placeholder="0,00" value={fixed}
                  onChange={e => setFixed(e.target.value)}
                  onBlur={e => { const v = parseMoney(e.target.value); if (Number.isFinite(v)) setFixed(moneyInput(v)); }} />
              </div>
            )}

            <div className="grid grid-cols-3 gap-2 bg-ofc-muted/60 rounded-ofc p-3 text-center">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-widest text-ofc-text-3">Venda</div>
                <div className="text-lg font-bold font-display">{fmtBRL(price)}</div>
              </div>
              <div>
                <div className="text-[10px] font-bold uppercase tracking-widest text-ofc-text-3">Lucro</div>
                <div className={`text-lg font-bold font-display ${profit < 0 ? 'text-ofc-danger' : 'text-ofc-success'}`}>{fmtBRL(profit)}</div>
              </div>
              <div>
                <div className="text-[10px] font-bold uppercase tracking-widest text-ofc-text-3">Margem</div>
                <div className="text-lg font-bold font-display">{fmtPct(pct)}</div>
              </div>
            </div>
            {profit < 0 && <p className="text-xs text-ofc-danger">O preço de venda está abaixo do custo.</p>}
          </div>

          <div className="rounded-ofc-card border border-ofc-line p-4 space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label">{part ? 'Quantidade em estoque' : 'Estoque inicial'}</label>
                <input className="input text-right" inputMode="decimal" value={stock} onChange={e => setStock(e.target.value)} />
                <p className="text-[11px] text-ofc-text-3 mt-1">{part ? 'Mude só se contou e está diferente — fica registrado como ajuste.' : 'Quanto você já tem na prateleira.'}</p>
              </div>
              <div>
                <label className="label">Estoque mínimo</label>
                <input className="input text-right" inputMode="decimal" value={minQty} onChange={e => setMinQty(e.target.value)} />
                <p className="text-[11px] text-ofc-text-3 mt-1">Abaixo disso aparece em “Comprar”. 0 = sem alerta.</p>
              </div>
            </div>
            {moves.length > 0 && (
              <div>
                <div className="text-[10px] font-bold uppercase tracking-widest text-ofc-text-3 mb-1">Últimas movimentações</div>
                <ul className="text-xs divide-y divide-ofc-line">
                  {moves.map(m => (
                    <li key={m.id} className="py-1 flex justify-between gap-2">
                      <span className="min-w-0 truncate text-ofc-text-2">{fmtDate(m.created_at)} · {MOVE_LABEL[m.kind]}{m.note ? ` · ${m.note}` : ''}</span>
                      <span className={`shrink-0 font-semibold ${Number(m.qty) > 0 ? 'text-ofc-success' : 'text-ofc-danger'}`}>{Number(m.qty) > 0 ? '+' : ''}{fmtQty(m.qty)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {part && (
            <label className="flex items-center gap-2 text-sm text-ofc-text-2">
              <input type="checkbox" checked={active} onChange={e => setActive(e.target.checked)} />
              Peça ativa (desmarque para não aparecer mais no orçamento)
            </label>
          )}
        </div>

        <div className="px-6 py-4 border-t border-ofc-line flex justify-end gap-2">
          <button type="button" className="btn-ghost" onClick={onClose} disabled={saving}>Cancelar</button>
          <button type="submit" className="btn-primary" disabled={saving}>{saving ? 'Salvando…' : part ? 'Salvar' : 'Cadastrar peça'}</button>
        </div>
      </form>
    </div>
  );
}

/** Atribui veículo (ou "universal") a várias peças de uma vez, agrupando pelo rótulo entre parênteses do nome. */
function BulkVehicleModal({ wid, parts, brandOptions, modelOptionsFor, onClose, onSaved }: {
  wid: string; parts: WorkshopPart[]; brandOptions: string[]; modelOptionsFor: (brand: string) => string[];
  onClose: () => void; onSaved: () => Promise<void> | void;
}) {
  const groups = useMemo(() => {
    const m = new Map<string, { title: string; parts: WorkshopPart[] }>();
    for (const p of parts) {
      const l = partLabel(p.name);
      const k = l ? norm(l) : '';
      const g = m.get(k) ?? { title: l ?? '', parts: [] };
      g.parts.push(p);
      m.set(k, g);
    }
    return [...m.entries()].sort((a, b) => (a[0] === '' ? 1 : b[0] === '' ? -1 : b[1].parts.length - a[1].parts.length));
  }, [parts]);

  return (
    <div className="fixed inset-0 bg-ofc-navy/60 z-50 flex items-end sm:items-center justify-center sm:p-4" onClick={onClose}>
      <div onClick={e => e.stopPropagation()} className="bg-ofc-surface w-full sm:max-w-2xl rounded-t-3xl sm:rounded-ofc-card max-h-[94vh] flex flex-col shadow-ofc-pop">
        <div className="px-6 pt-5 pb-3 border-b border-ofc-line flex items-center justify-between">
          <div>
            <h2 className="text-lg font-bold">Atribuir veículo em lote</h2>
            <p className="text-xs text-ofc-text-3">Peças sem veículo agrupadas pelo que está entre parênteses no nome. Escolha o veículo uma vez e vale para o grupo todo.</p>
          </div>
          <button type="button" onClick={onClose} className="h-8 w-8 rounded-lg grid place-items-center text-ofc-text-3 hover:bg-ofc-muted"><LcX className="w-4 h-4" aria-hidden /></button>
        </div>
        <div className="px-6 py-4 space-y-3 overflow-y-auto">
          {groups.length === 0 && <p className="text-sm text-ofc-text-3 text-center py-6">Todas as peças já têm veículo ou estão marcadas como universais.</p>}
          {groups.map(([k, g]) => (
            <BulkGroup key={k || 'sem'} wid={wid} title={g.title} parts={g.parts} selectable={k === ''}
              brandOptions={brandOptions} modelOptionsFor={modelOptionsFor} onSaved={onSaved} />
          ))}
        </div>
      </div>
    </div>
  );
}

function BulkGroup({ wid, title, parts, selectable, brandOptions, modelOptionsFor, onSaved }: {
  wid: string; title: string; parts: WorkshopPart[]; selectable: boolean;
  brandOptions: string[]; modelOptionsFor: (brand: string) => string[]; onSaved: () => Promise<void> | void;
}) {
  const [brand, setBrand] = useState('');
  const [model, setModel] = useState('');
  const [from, setFrom]   = useState('');
  const [to, setTo]       = useState('');
  const [open, setOpen]   = useState(selectable);
  const [sel, setSel]     = useState<Set<string>>(new Set());
  const [busy, setBusy]   = useState(false);
  const ids = selectable ? parts.filter(p => sel.has(p.id)).map(p => p.id) : parts.map(p => p.id);
  const yr = (t: string) => (/^\d{4}$/.test(t.trim()) ? Number(t.trim()) : null);

  async function run(kind: 'veiculo' | 'universal') {
    if (!ids.length) return toast.error('Marque ao menos uma peça');
    let err;
    setBusy(true);
    if (kind === 'universal') err = await markPartsUniversal(ids, true);
    else {
      if (!brand.trim() || !model.trim()) { setBusy(false); return toast.error('Informe a marca e o modelo'); }
      if ((from.trim() && yr(from) == null) || (to.trim() && yr(to) == null)) { setBusy(false); return toast.error('Ano com 4 dígitos (ex.: 2012)'); }
      err = await addVehicleToParts(wid, ids, { brand, model, year_from: yr(from), year_to: yr(to) });
    }
    setBusy(false);
    if (err) return toast.error('Não foi possível salvar: ' + err.message);
    toast.success(`${ids.length} peça${ids.length === 1 ? '' : 's'} atualizada${ids.length === 1 ? '' : 's'}`);
    await onSaved();
  }

  return (
    <div className="rounded-ofc-card border border-ofc-line p-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-sm font-bold truncate">{title ? `“${title}”` : 'Sem nada entre parênteses'}</div>
          <div className="text-xs text-ofc-text-3">{parts.length} peça{parts.length === 1 ? '' : 's'}{selectable ? ' — marque as que quer atribuir' : ''}</div>
        </div>
        <button type="button" onClick={() => setOpen(v => !v)} className="text-xs font-semibold text-ofc-info shrink-0">{open ? 'Ocultar peças' : 'Ver peças'}</button>
      </div>
      {open && (
        <ul className="max-h-40 overflow-y-auto text-xs divide-y divide-ofc-line rounded-ofc bg-ofc-muted/60 px-3">
          {selectable && (
            <li className="py-1.5 flex gap-3">
              <button type="button" className="font-semibold text-ofc-info" onClick={() => setSel(new Set(parts.map(p => p.id)))}>marcar todas</button>
              <button type="button" className="font-semibold text-ofc-text-3" onClick={() => setSel(new Set())}>limpar</button>
            </li>
          )}
          {parts.map(p => (
            <li key={p.id} className="py-1.5">
              {selectable ? (
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={sel.has(p.id)} onChange={e => setSel(s => { const n = new Set(s); if (e.target.checked) n.add(p.id); else n.delete(p.id); return n; })} />
                  <span className="truncate">{p.name}</span>
                </label>
              ) : <span className="truncate block">{p.name}</span>}
            </li>
          ))}
        </ul>
      )}
      <div className="grid grid-cols-2 sm:grid-cols-[1fr_1fr_64px_64px] gap-2">
        <input className="input !py-2 text-sm" placeholder="Marca" list="bk-brands" value={brand} onChange={e => setBrand(e.target.value)} />
        <input className="input !py-2 text-sm" placeholder="Modelo" list={`bk-models-${title}`} value={model} onChange={e => setModel(e.target.value)} />
        <input className="input !py-2 text-sm" placeholder="De" inputMode="numeric" maxLength={4} value={from} onChange={e => setFrom(e.target.value.replace(/\D/g, ''))} />
        <input className="input !py-2 text-sm" placeholder="Até" inputMode="numeric" maxLength={4} value={to} onChange={e => setTo(e.target.value.replace(/\D/g, ''))} />
        <datalist id="bk-brands">{brandOptions.map(b => <option key={b} value={b} />)}</datalist>
        <datalist id={`bk-models-${title}`}>{modelOptionsFor(brand).map(m => <option key={m} value={m} />)}</datalist>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => run('veiculo')} className="btn-primary text-sm !py-2">
          {busy ? 'Salvando…' : `Aplicar a ${ids.length} peça${ids.length === 1 ? '' : 's'}`}
        </button>
        <button type="button" disabled={busy} onClick={() => run('universal')} className="btn-ghost border border-ofc-line text-sm !py-2">Marcar como universal</button>
      </div>
    </div>
  );
}
