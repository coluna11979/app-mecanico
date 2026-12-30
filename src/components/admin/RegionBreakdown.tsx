import { useRef, useState } from 'react';
import { ChevronRight, Download } from 'lucide-react';
import { Link } from 'react-router-dom';
import { CHIP, PROFILE_STATUS } from '@/components/admin/ui';
import { buttonClass } from '@/components/oficina-ui';
import { dateTimeBR } from '@/lib/relativeTime';
import { MatchList, matchExtras } from '@/components/admin/MatchList';
import type { LocatedRow } from '@/lib/useLocatedRows';
import { countServing, type Match } from '@/lib/regionMatch';
import { downloadXlsx, regionSheet, regionSheetName } from '@/lib/regionSheet';
import { groupByRegion, type Address } from '@/lib/regions';
import type { WorkReference } from '@/lib/workReference';
import { STRUCTURE_RATINGS, structureLabel, type StructureRating, type StructureRatings } from '@/lib/structureRating';

/** id = chave da linha (cadastro ou loja); profileId = dono, para abrir a página dele */
export type RegionRow = Address & {
  id: string; profileId: string; name: string; status: string; createdAt: string;
  phone: string | null;
  /** Dono do cadastro (na oficina, o responsável) */
  ownerName: string;
  /** Só oficina */
  googleUrl: string | null;
  /** Só mecânico: referências de trabalho */
  refs: WorkReference[];
  vehicleTypes: string[]; lat: number | null; lng: number | null;
};
export type RegionKind = 'mechanic' | 'workshop';

/** Mesmo nome e mesma cor de situação das outras listas do admin */
export const STATUS: Record<string, { label: string; cls: string }> = PROFILE_STATUS;

type Served = Map<string, { workshop: LocatedRow; matches: Match<LocatedRow>[] }>;
/** Só oficina: nota da estrutura e como gravar */
export type Structure = {
  /** Filtro em uso, ex.: "Ruim" */
  filterLabel?: string;
  ratings: StructureRatings;
  rate: (workshopId: string, rating: StructureRating | undefined, previous: StructureRating | undefined) => void;
};

type Region = ReturnType<typeof groupByRegion<RegionRow>>[number];

const isWide = () => window.matchMedia('(min-width: 1024px)').matches;

/**
 * Regiões em lista compacta. No computador a escolhida aparece ao lado (a maior já vem aberta);
 * no celular ela abre logo abaixo da linha tocada.
 */
export function RegionBreakdown({ rows, kind, served, structure, expandAll }: {
  rows: RegionRow[]; kind: RegionKind;
  /** Na busca: mostra os nomes de todas as regiões encontradas, sem precisar escolher uma */
  expandAll?: boolean;
  /** Só oficina: quem pode atender cada uma. null = ainda calculando */
  served?: Served | null;
  structure?: Structure;
}) {
  const fem = kind === 'workshop';
  const [picked, setPicked] = useState<string | null>(null);
  const detailRef = useRef<HTMLDivElement>(null);
  const regions = groupByRegion(rows);
  const max = Math.max(1, ...regions.map(r => r.rows.length));

  if (regions.length === 0) {
    return <div className="card p-8 text-center text-ofc-text-3">{fem ? 'Nenhuma oficina' : 'Nenhum mecânico'} com esses filtros.</div>;
  }

  if (expandAll) {
    return (
      <div className="space-y-3">
        {regions.map(r => (
          <div key={r.key} className="card p-0 overflow-hidden"><RegionDetail region={r} kind={kind} served={served} structure={structure} /></div>
        ))}
      </div>
    );
  }

  function pick(key: string) {
    const wide = isWide();
    setPicked(key === picked && !wide ? null : key);
    // Quem já rolou a lista ao lado volta para o começo da região nova
    if (wide && detailRef.current && detailRef.current.getBoundingClientRect().top < 0) detailRef.current.scrollIntoView();
  }

  const current = regions.find(r => r.key === picked) ?? regions[0];

  return (
    <div className="lg:grid lg:grid-cols-[300px_minmax(0,1fr)] lg:gap-4 lg:items-start">
      <div className="card p-0 overflow-hidden lg:sticky lg:top-4">
        <ul className="divide-y divide-ofc-line">
          {regions.map(r => {
            const isOpen = r.key === picked;
            const isCurrent = r.key === current.key;
            return (
              <li key={r.key}>
                <button type="button" aria-expanded={isOpen}
                  onClick={() => pick(r.key)}
                  className={`relative w-full text-left px-4 py-3 transition hover:bg-ofc-muted/60 ${
                    isCurrent ? 'lg:bg-ofc-muted lg:before:absolute lg:before:inset-y-0 lg:before:left-0 lg:before:w-[3px] lg:before:bg-ofc-primary' : ''
                  }`}>
                  <span className="flex items-baseline gap-2">
                    <span className="flex-1 min-w-0 text-ofc-body font-semibold text-ofc-text">{r.label}</span>
                    <span className="text-base font-bold tabular-nums text-ofc-text">{r.rows.length}</span>
                    <span className="w-9 text-right text-ofc-caption tabular-nums text-ofc-text-3">{Math.round((r.rows.length / rows.length) * 100)}%</span>
                    <ChevronRight aria-hidden className={`h-4 w-4 self-center shrink-0 text-ofc-text-3 transition-transform lg:hidden ${isOpen ? 'rotate-90' : ''}`} />
                  </span>
                  <span className="mt-2 block h-1 rounded-full bg-ofc-line overflow-hidden" aria-hidden>
                    <span className="block h-full rounded-full bg-ofc-navy" style={{ width: `${(r.rows.length / max) * 100}%` }} />
                  </span>
                </button>
                {isOpen && (
                  <div className="lg:hidden border-t border-ofc-line">
                    <RegionDetail region={r} kind={kind} served={served} structure={structure} hideTitle />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>

      <div ref={detailRef} className="card p-0 hidden lg:block overflow-hidden scroll-mt-4">
        <RegionDetail region={current} kind={kind} served={served} structure={structure} />
      </div>
    </div>
  );
}

/** Uma região inteira: área/cidade → bairro → cadastros, sem precisar abrir mais nada */
function RegionDetail({ region, kind, served, structure, hideTitle }: {
  region: Region; kind: RegionKind; served?: Served | null; structure?: Structure; hideTitle?: boolean;
}) {
  const fem = kind === 'workshop';
  const approved = region.rows.filter(x => x.status === 'approved').length;
  const noun = fem ? (region.rows.length === 1 ? 'oficina' : 'oficinas') : (region.rows.length === 1 ? 'mecânico' : 'mecânicos');
  return (
    <>
      <div className="flex items-center gap-3 px-4 py-3 border-b border-ofc-line">
        <div className="flex-1 min-w-0">
          {!hideTitle && <h2 className="text-base font-bold text-ofc-text">{region.label}</h2>}
          <p className="text-ofc-caption text-ofc-text-2">
            {region.rows.length} {noun}{' · '}
            {approved === 0
              ? (fem ? 'nenhuma aprovada' : 'nenhum aprovado')
              : <span className="font-semibold text-ofc-success">{approved} aprovad{fem ? 'a' : 'o'}{approved > 1 ? 's' : ''}</span>}
          </p>
          <Serving rows={region.rows} served={served} />
        </div>
        <DownloadList rows={region.rows} kind={kind} label={region.label} text="Baixar lista"
          ratings={structure?.ratings} suffix={structure?.filterLabel} />
      </div>

      {region.areas.map(a => (
        <section key={a.key}>
          {a.label && (
            <h3 className="flex items-baseline justify-between gap-3 bg-ofc-muted px-4 py-2 text-ofc-caption font-semibold text-ofc-text-2 border-b border-ofc-line">
              <span className="min-w-0">{a.label}<Serving rows={a.rows} served={served} /></span>
              <span className="tabular-nums">{a.rows.length}</span>
            </h3>
          )}
          <ul className="divide-y divide-ofc-line border-b border-ofc-line last:border-b-0">
            {a.neighborhoods.map(n => (
              <li key={n.key} className="px-4 py-2 sm:grid sm:grid-cols-[minmax(0,180px)_minmax(0,1fr)] sm:gap-4">
                <p className="pt-1 sm:pt-2.5 text-ofc-caption text-ofc-text-2 break-words">
                  {n.label}
                  {n.rows.length > 1 && <span className="ml-1.5 font-bold tabular-nums text-ofc-text">{n.rows.length}</span>}
                </p>
                <ul>
                  {n.rows.map(m => (
                    <li key={m.id}>
                      <div className={structure ? 'flex flex-wrap sm:flex-nowrap items-center gap-2' : 'flex items-center gap-1'}>
                      <Link to={`/admin/usuario/${m.profileId}${structure ? `?oficina=${m.id}` : ''}`}
                        className={`group flex-1 min-w-0 min-h-[44px] flex rounded-ofc -mx-2 px-2 py-1 hover:bg-ofc-muted transition ${
                          structure ? 'basis-full sm:basis-0 items-center gap-3' : m.googleUrl ? 'flex-col items-start gap-1 sm:flex-row sm:items-center sm:gap-3' : 'items-center gap-3'
                        }`}>
                        <span className="flex-1 min-w-0 max-w-full">
                          <span className="block truncate text-ofc-body font-semibold text-ofc-text group-hover:underline">{m.name || 'Sem nome'}</span>
                          <span className="block text-ofc-caption text-ofc-text-3 tabular-nums">Cadastro em {dateTimeBR(m.createdAt)}</span>
                        </span>
                        <span className={`${CHIP} shrink-0 ${STATUS[m.status]?.cls ?? 'bg-ofc-muted text-ofc-text-2'}`}>
                          {STATUS[m.status]?.label ?? m.status}
                        </span>
                      </Link>
                      {structure && (
                        <StructureSelect name={m.name} value={structure.ratings[m.id]}
                          onChange={v => structure.rate(m.id, v, structure.ratings[m.id])} />
                      )}
                      {m.googleUrl && <GoogleLink url={m.googleUrl} name={m.name} />}
                      </div>
                      <ServingList row={m} served={served} />
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

/** Qualificação da estrutura pelas fotos. Grava ao escolher. */
function StructureSelect({ name, value, onChange }: {
  name: string; value: StructureRating | undefined; onChange: (v: StructureRating | undefined) => void;
}) {
  const cls = STRUCTURE_RATINGS.find(r => r.key === value)?.cls ?? 'bg-ofc-surface text-ofc-text-2 border-ofc-line-strong';
  return (
    <select aria-label={`Estrutura de ${name}`} title="Estrutura da oficina pelas fotos (só o admin vê)"
      value={value ?? ''} onChange={e => onChange((e.target.value || undefined) as StructureRating | undefined)}
      className={`shrink-0 w-32 h-11 rounded-ofc border pl-3 pr-2 text-base sm:text-ofc-caption font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ofc-primary ${cls}`}>
      <option value="" className="bg-ofc-surface text-ofc-text">Estrutura</option>
      {STRUCTURE_RATINGS.map(r => <option key={r.key} value={r.key} className="bg-ofc-surface text-ofc-text">{r.label}</option>)}
    </select>
  );
}

/** "12 mecânicos podem atender · 2 aprovados", sem repetir mecânico que atende mais de uma oficina */
function Serving({ rows, served }: { rows: RegionRow[]; served?: Served | null }) {
  if (served === undefined) return null;
  const active = rows.filter(r => r.status !== 'rejected');
  if (active.length === 0) return null;
  const n = served && countServing(active.map(r => r.id), served);
  const [cls, text] =
    !served       ? ['text-ofc-text-3', 'Contando mecânicos…'] :
    !n            ? ['text-ofc-text-3', 'Sem CEP para contar mecânicos'] :
    n.total === 0 ? ['text-ofc-danger font-bold', 'Nenhum mecânico para atender'] :
                    ['text-ofc-text-2 font-bold', `${n.total} ${n.total === 1 ? 'mecânico pode' : 'mecânicos podem'} atender`];
  return (
    <span className={`block mt-0.5 text-xs ${cls}`}>
      {text}
      {!!n?.total && (
        <span className="font-normal text-ofc-text-3 whitespace-nowrap">
          {' · '}{n.approved === 0 ? 'nenhum aprovado' : `${n.approved} aprovado${n.approved > 1 ? 's' : ''}`}
        </span>
      )}
    </span>
  );
}

/** Uma oficina: a contagem vira botão e abre ali mesmo a lista de quem pode atender */
function ServingList({ row, served }: { row: RegionRow; served?: Served | null }) {
  const [open, setOpen] = useState(false);
  const found = row.status === 'rejected' ? undefined : served?.get(row.id);
  if (!found?.matches.length) return <Serving rows={[row]} served={served} />;
  const { matches, workshop } = found;
  const extras = matchExtras(matches);
  return (
    <div className="mb-1">
      <button type="button" aria-expanded={open} onClick={() => setOpen(o => !o)}
        className="-mx-2 px-2 min-h-[44px] sm:min-h-[32px] flex items-center gap-1.5 rounded-ofc text-left text-xs text-ofc-text-3 hover:bg-ofc-muted transition">
        <span>
          <span className="font-bold text-ofc-info">{matches.length} {matches.length === 1 ? 'mecânico pode' : 'mecânicos podem'} atender</span>
          {' · '}{extras.approved}{' · '}{extras.withRefs}
        </span>
        <Chevron open={open} />
      </button>
      {open && <div className="mt-1 mb-2 max-h-[420px] overflow-y-auto"><MatchList matches={matches} approx={workshop.approx} /></div>}
    </div>
  );
}

/** Baixa nome, telefone e endereço de quem está na lista (já com os filtros da tela) */
export function DownloadList({ rows, kind, label, text, ratings, suffix }: {
  rows: RegionRow[]; kind: RegionKind; label: string; text: string;
  /** Só oficina: leva a qualificação para a planilha */
  ratings?: StructureRatings;
  /** Filtro de estrutura em uso, para o nome do arquivo */
  suffix?: string;
}) {
  const [busy, setBusy] = useState(false);
  async function download() {
    setBusy(true);
    try {
      downloadXlsx(regionSheetName(kind, [label, suffix].filter(Boolean).join(' ')),
        await regionSheet(rows, kind, s => STATUS[s]?.label ?? s, ratings && (id => structureLabel(ratings[id]))));
    } catch {
      alert('Não deu para gerar a planilha. Atualize a página e tente de novo.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <button type="button" disabled={busy} title="Planilha com nome, telefone e endereço" aria-label={`${text}: ${label}, com nome e telefone`}
      onClick={download}
      className={`${buttonClass('secondary')} shrink-0`}>
      <Download aria-hidden className="h-4 w-4" />
      {text}
    </button>
  );
}

export function GoogleLink({ url, name }: { url: string; name: string }) {
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" aria-label={`Ver ${name} no Google`}
      className="shrink-0 min-h-[44px] px-3 inline-flex items-center rounded-lg border border-ofc-line bg-ofc-surface text-xs font-bold text-ofc-text-2 hover:border-ofc-navy transition">
      Google
    </a>
  );
}

export function Chevron({ open }: { open: boolean }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden
      className={`h-4 w-4 shrink-0 text-ofc-text-3 transition-transform ${open ? 'rotate-180' : ''}`}>
      <path d="M5 7.5l5 5 5-5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
