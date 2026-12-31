import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import AdminLayout from '@/components/layout/AdminLayout';
import { FilterPill, MultiSelectFilter } from '@/components/admin/ListFilters';
import { supabase } from '@/lib/supabase';
import { Search } from 'lucide-react';
import { PageHeader, DataTable, EmptyState, Button, type Column } from '@/components/oficina-ui';
import { CHIP, FIELD, LastSeen, LocationCell, StatusTag, Tabs } from '@/components/admin/ui';
import {
  buildSkillOptions, matchesSkills, orderSkills, skillKey, skillOptionCounts, type SkillMode,
} from '@/lib/skillFilter';
import { normPlace } from '@/lib/regions';
import { matchesReference, parseReferences, type ReferenceFilter, type WorkReference } from '@/lib/workReference';
import type { Mechanic, Profile } from '@/types/database';

type Row = Mechanic & { profile: Profile; refs: WorkReference[] };

type StatusFilter = 'all' | 'approved' | 'pending' | 'under_review' | 'awaiting_region' | 'rejected';
const STATUS_FILTERS: { key: StatusFilter; label: string }[] = [
  { key: 'all',             label: 'Todos' },
  { key: 'approved',        label: 'Aprovados' },
  { key: 'pending',         label: 'Novos' },
  { key: 'under_review',    label: 'Em análise' },
  { key: 'awaiting_region', label: 'Aguardando região' },
  { key: 'rejected',        label: 'Rejeitados' },
];
const STATUS_KEYS = STATUS_FILTERS.map(f => f.key);
const REF_FILTERS: { key: ReferenceFilter; label: string; param: string | null }[] = [
  { key: 'all',      label: 'Referências: todos',       param: null },
  { key: 'with',     label: 'Com referência',           param: 'com' },
  { key: 'callable', label: 'Com telefone para ligar',  param: 'ligar' },
  { key: 'none',     label: 'Sem referência',           param: 'sem' },
];

/** Mesmo bairro escrito diferente ("ITAPARK ", "itapark") é um só; a cidade separa bairros de mesmo nome */
const NO_PLACE = 'sem-bairro';
const placeKey = (r: Row) => (r.neighborhood?.trim() ? `${normPlace(r.neighborhood)}/${normPlace(r.city)}` : NO_PLACE);
/** Entre "ITAPARK", "itapark" e "Itapark", mostra a mais bem escrita (a última do Map vence) */
const wellWritten = (r: Row) => {
  const n = r.neighborhood?.trim() ?? '';
  return Number(/^\p{Lu}/u.test(n) && n !== n.toUpperCase()) * 2 + Number(/[^\x00-\x7F]/.test(n));
};
const placeLabel = (r: Row) => {
  if (!r.neighborhood?.trim()) return 'Sem bairro';
  const city = r.city?.trim();
  return city && normPlace(city) !== 'sao paulo' ? `${r.neighborhood.trim()} (${city})` : r.neighborhood.trim();
};

export default function AdminMechanics() {
  const nav = useNavigate();
  const [rows, setRows] = useState<Row[]>([]);
  const [lateCancels, setLateCancels] = useState<Record<string, number>>({});

  // Filtros ficam no endereço da página (?status=&q=&hab=&modo=&ref=&bairro=): dá para mandar o link
  // filtrado e, ao abrir um mecânico e voltar, a lista continua como estava.
  const [params, setParams] = useSearchParams();
  const rawStatus = params.get('status') as StatusFilter | null;
  const statusFilter: StatusFilter = rawStatus && STATUS_KEYS.includes(rawStatus) ? rawStatus : 'all';
  const search = params.get('q') ?? '';
  const skillFilter = (params.get('hab') ?? '').split(',').map(s => s.trim()).filter(Boolean);
  const skillMode: SkillMode = params.get('modo') === 'todas' ? 'all' : 'any';

  const placeFilter = (params.get('bairro') ?? '').split('|').filter(Boolean);
  const refFilter = REF_FILTERS.find(f => f.param === params.get('ref'))?.key ?? 'all';

  function setParam(patch: Record<string, string | null>) {
    setParams(prev => {
      const next = new URLSearchParams(prev);
      for (const [k, v] of Object.entries(patch)) {
        if (v) next.set(k, v); else next.delete(k);
      }
      return next;
    }, { replace: true });
  }
  const setStatusFilter = (s: StatusFilter) => setParam({ status: s === 'all' ? null : s });
  const setSearch = (q: string) => setParam({ q: q || null });
  const setSkillFilter = (keys: string[]) => setParam({ hab: keys.length ? keys.join(',') : null });
  const setSkillMode = (m: SkillMode) => setParam({ modo: m === 'all' ? 'todas' : null });
  const setRefFilter = (k: ReferenceFilter) => setParam({ ref: REF_FILTERS.find(f => f.key === k)!.param });
  const setPlaceFilter = (keys: string[]) => setParam({ bairro: keys.length ? keys.join('|') : null });
  const clearFilters = () => setParam({ bairro: null, q: null, hab: null, modo: null, ref: null });

  useEffect(() => {
    // Cancelamentos por atraso (oficina cancelou porque o mecânico passou do prazo de chegada)
    supabase.from('jobs').select('mechanic_id').eq('mechanic_late_cancel', true)
      .then(({ data }) => {
        const count: Record<string, number> = {};
        (data ?? []).forEach((j: { mechanic_id: string | null }) => {
          if (j.mechanic_id) count[j.mechanic_id] = (count[j.mechanic_id] ?? 0) + 1;
        });
        setLateCancels(count);
      });
    supabase
      .from('mechanics_private')
      .select('*, profile:profiles!inner(*)')
      .order('created_at', { ascending: false })
      .then(({ data }) => setRows(((data as unknown as Row[]) ?? [])
        .map(r => ({ ...r, refs: parseReferences(r.work_reference, r.profile.phone) }))));
  }, []);

  // Ordem: status (aba) → busca por texto → referência → bairro → habilidade.
  const statusRows = rows.filter(r => statusFilter === 'all' || r.profile.status === statusFilter);
  const q = search.trim().toLowerCase();
  const inReference = (r: Row) => !!q && (r.work_reference ?? '').toLowerCase().includes(q);
  const searched = !q ? statusRows : statusRows.filter(r => inReference(r) ||
    [r.profile.full_name, r.cpf, r.city, r.neighborhood, r.cep, r.state]
      .filter(Boolean).join(' ').toLowerCase().includes(q),
  );
  const refRows = searched.filter(r => matchesReference(r.refs, refFilter));
  const inPlace = (r: Row) => placeFilter.length === 0 || placeFilter.includes(placeKey(r));
  const baseRows = refRows.filter(inPlace);
  const filtered = baseRows.filter(r => matchesSkills(r.skills, skillFilter, skillMode));

  // Opções em lista fixa (todas as habilidades existentes); o número ao lado acompanha
  // status, busca e o modo "qualquer uma / todas".
  const counts = skillOptionCounts(baseRows.map(r => r.skills), skillFilter, skillMode);
  const skillOptions = buildSkillOptions(rows.map(r => r.skills))
    .map(o => ({ ...o, count: counts.get(o.key) ?? 0 }));
  // Bairros de todos os cadastros, em ordem alfabética; o número acompanha os outros filtros
  const placeCounts = new Map<string, number>();
  for (const r of refRows) if (matchesSkills(r.skills, skillFilter, skillMode)) placeCounts.set(placeKey(r), (placeCounts.get(placeKey(r)) ?? 0) + 1);
  const placeOptions = [...new Map([...rows].sort((a, b) => wellWritten(a) - wellWritten(b)).map(r => [placeKey(r), placeLabel(r)])).entries()]
    .map(([key, label]) => ({ key, label, count: placeCounts.get(key) ?? 0 }))
    .sort((a, b) => Number(a.key === NO_PLACE) - Number(b.key === NO_PLACE) || a.label.localeCompare(b.label, 'pt-BR'));
  const skillLabel = (key: string) => skillOptions.find(o => o.key === key)?.label ?? key;
  const hasFilters = !!q || skillFilter.length > 0 || refFilter !== 'all' || placeFilter.length > 0;
  // A coluna só aparece quando interessa: filtrando por referência ou quando a busca achou algo nela
  const showRefs = refFilter === 'with' || refFilter === 'callable' || filtered.some(inReference);
  const plural = (n: number) => `${n} mecânico${n !== 1 ? 's' : ''}`;

  const statusCounts = STATUS_FILTERS.reduce((acc, f) => {
    acc[f.key] = f.key === 'all' ? rows.length : rows.filter(r => r.profile.status === f.key).length;
    return acc;
  }, {} as Record<StatusFilter, number>);

  const columns: Column<Row>[] = [
    { key: 'name', header: 'Nome', render: r => (
      <span className="block min-w-0">
        <Link to={`/admin/usuario/${r.profile_id}`} onClick={e => e.stopPropagation()} className="block font-semibold break-words hover:underline">{r.profile.full_name}</Link>
        <span className="block text-ofc-caption font-normal text-ofc-text-3 tabular-nums">{r.cpf}</span>
      </span>
    ) },
    { key: 'place',  header: 'Localização', render: r => <span className="text-ofc-text-2"><LocationCell cep={r.cep} neighborhood={r.neighborhood} city={r.city} state={r.state} /></span> },
    { key: 'skills', header: 'Habilidades', render: r => <span className="text-ofc-text-2"><SkillList skills={r.skills} selected={skillFilter} max={3} /></span> },
    ...(showRefs ? [{ key: 'refs', header: 'Referências', render: (r: Row) => <ReferenceList refs={r.refs} /> }] : []),
    { key: 'rate',   header: 'R$/h', align: 'right', render: r => r.hourly_rate.toFixed(0) },
    { key: 'rating', header: 'Nota', align: 'right', render: r => r.rating.toFixed(1).replace('.', ',') },
    { key: 'late',   header: 'Atrasos', align: 'right', render: r => (
      lateCancels[r.id] ? <span className={`${CHIP} bg-ofc-warning-soft text-ofc-warning`}>{lateCancels[r.id]}</span> : <span className="text-ofc-text-3">0</span>
    ) },
    { key: 'seen',   header: 'Último acesso', render: r => <LastSeen iso={r.profile.last_seen_at} /> },
    { key: 'status', header: 'Situação', render: r => <StatusTag status={r.profile.status} /> },
  ];

  return (
    <AdminLayout>
      <div className="space-y-4">
        <PageHeader title="Mecânicos" subtitle={`${rows.length} cadastrados`} />

        <Tabs value={statusFilter} onChange={setStatusFilter}
          tabs={STATUS_FILTERS.map(f => ({ ...f, count: statusCounts[f.key] }))} />

        {/* Busca + habilidade */}
        <div className="flex flex-col sm:flex-row sm:items-center gap-2">
          <label className="relative flex-1 max-w-xl">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-ofc-text-3" aria-hidden />
            <input type="search" aria-label="Buscar mecânico" className={`${FIELD} w-full pl-9 pr-3`}
              placeholder="Buscar por nome, CPF, cidade, bairro, CEP ou referência" value={search} onChange={e => setSearch(e.target.value)} />
          </label>
          <select aria-label="Referências" value={refFilter} onChange={e => setRefFilter(e.target.value as ReferenceFilter)}
            className={`${FIELD} pl-3 pr-8`}>
            {REF_FILTERS.map(f => (
              <option key={f.key} value={f.key}>
                {f.label} ({searched.filter(r => matchesReference(r.refs, f.key)).length})
              </option>
            ))}
          </select>
          <MultiSelectFilter
            label="Bairros"
            options={placeOptions}
            selected={placeFilter}
            onChange={setPlaceFilter}
            applyLabel={`Mostrar ${plural(filtered.length)}`}
            searchPlaceholder="Buscar bairro ou cidade…"
          />
          <MultiSelectFilter
            label="Habilidades"
            options={skillOptions}
            selected={skillFilter}
            onChange={setSkillFilter}
            mode={skillMode}
            onModeChange={setSkillMode}
            applyLabel={`Mostrar ${plural(filtered.length)}`}
            searchPlaceholder="Buscar habilidade…"
          />
        </div>

        {/* Quantos aparecem + filtros aplicados (cada um sai no ×) */}
        <div className="flex flex-wrap items-center gap-2 min-h-[32px]">
          <span className="text-ofc-body text-ofc-text-3 mr-1">
            {hasFilters
              ? <><strong className="text-ofc-text">{filtered.length}</strong> de {plural(statusRows.length)}</>
              : plural(statusRows.length)}
          </span>
          {q && <FilterPill onRemove={() => setSearch('')}>Busca: “{search.trim()}”</FilterPill>}
          {refFilter !== 'all' && <FilterPill onRemove={() => setRefFilter('all')}>{REF_FILTERS.find(f => f.key === refFilter)!.label}</FilterPill>}
          {placeFilter.map(k => (
            <FilterPill key={k} onRemove={() => setPlaceFilter(placeFilter.filter(x => x !== k))}>
              {placeOptions.find(o => o.key === k)?.label ?? k}
            </FilterPill>
          ))}
          {skillFilter.length > 0 && (
            <>
              {skillFilter.length > 1 && (
                <span className="text-ofc-caption text-ofc-text-3">{skillMode === 'all' ? 'com todas:' : 'com qualquer uma:'}</span>
              )}
              {skillFilter.map(k => (
                <FilterPill key={k} onRemove={() => setSkillFilter(skillFilter.filter(x => x !== k))}>
                  {skillLabel(k)}
                </FilterPill>
              ))}
            </>
          )}
          {hasFilters && <Button variant="ghost" size="sm" onClick={clearFilters}>Limpar tudo</Button>}
        </div>

        {filtered.length === 0
          ? <EmptyState title={hasFilters ? 'Nenhum mecânico com esses filtros' : 'Nenhum mecânico encontrado'}
              action={hasFilters ? <Button onClick={clearFilters}>Limpar filtros</Button> : undefined} />
          : <div className="adm-table"><DataTable columns={columns} rows={filtered} rowKey={r => r.id} onRowClick={r => nav(`/admin/usuario/${r.profile_id}`)} /></div>}
      </div>
    </AdminLayout>
  );
}

/** Habilidades do mecânico; as marcadas no filtro vêm primeiro e ficam em destaque. */
function SkillList({ skills, selected, max }: { skills: string[]; selected: string[]; max: number }) {
  const ordered = orderSkills(skills, selected);
  const shown = ordered.slice(0, max);
  const rest = ordered.length - shown.length;
  return (
    <span>
      {shown.map((s, i) => (
        <span key={s}>
          {i > 0 && ', '}
          <span className={selected.includes(skillKey(s)) ? 'font-semibold text-ofc-text' : ''}>{s}</span>
        </span>
      ))}
      {rest > 0 && <span className="text-ofc-text-3"> +{rest}</span>}
    </span>
  );
}

/** Quem indicou, com o telefone para ligar; número que não serve aparece com o motivo. */
function ReferenceList({ refs }: { refs: WorkReference[] }) {
  if (refs.length === 0) return <span className="text-ofc-text-3">—</span>;
  return (
    <span className="block space-y-1.5 md:max-w-xs">
      {refs.map((r, i) => (
        <span key={i} className="block">
          <span className="block break-words text-ofc-text">{r.name || 'Referência'}</span>
          {r.phone && r.callable && (
            <a href={`tel:+55${r.phone.replace(/\D/g, '')}`} onClick={e => e.stopPropagation()}
              className="block text-ofc-caption font-medium text-ofc-info tabular-nums whitespace-nowrap hover:underline">{r.phone}</a>
          )}
          {r.problem && <span className="block text-ofc-caption text-ofc-warning">{r.phone && `${r.phone}, `}{r.problem}</span>}
          {r.note && <span className="block text-ofc-caption font-normal text-ofc-text-3 break-words">{r.note}</span>}
        </span>
      ))}
    </span>
  );
}
