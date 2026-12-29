import { useState } from 'react';
import { Link } from 'react-router-dom';
import { dateTimeBR } from '@/lib/relativeTime';
import { countServing, type Located } from '@/lib/regionMatch';
import { downloadXlsx, regionSheet, regionSheetName } from '@/lib/regionSheet';
import { groupByRegion, type Address, type AreaGroup } from '@/lib/regions';

/** id = chave da linha (cadastro ou loja); profileId = dono, para abrir a página dele */
export type RegionRow = Address & {
  id: string; profileId: string; name: string; status: string; createdAt: string;
  phone: string | null;
  /** Dono do cadastro (na oficina, o responsável) */
  ownerName: string;
  /** Só oficina */
  googleUrl: string | null;
  vehicleTypes: string[]; lat: number | null; lng: number | null;
};
export type RegionKind = 'mechanic' | 'workshop';

export const STATUS: Record<string, { label: string; cls: string }> = {
  approved:        { label: 'Aprovado',          cls: 'bg-ofc-success/10 text-ofc-success' },
  pending:         { label: 'Novo',              cls: 'bg-ofc-warning-soft text-ofc-warning' },
  under_review:    { label: 'Em análise',        cls: 'bg-ofc-warning/10 text-ofc-warning' },
  awaiting_region: { label: 'Aguardando região', cls: 'bg-ofc-muted text-ofc-text-2' },
  rejected:        { label: 'Rejeitado',         cls: 'bg-ofc-danger/10 text-ofc-danger' },
};

type Served = Map<string, Located[]>;

/** Região → área/cidade → bairro → cadastros. Tudo abre no toque. */
export function RegionBreakdown({ rows, kind, served }: {
  rows: RegionRow[]; kind: RegionKind;
  /** Só oficina: quem pode atender cada uma. null = ainda calculando */
  served?: Served | null;
}) {
  const fem = kind === 'workshop';
  const [open, setOpen] = useState<Set<string>>(new Set());
  const regions = groupByRegion(rows);
  const max = Math.max(1, ...regions.map(r => r.rows.length));

  function toggle(key: string) {
    setOpen(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }

  if (regions.length === 0) {
    return <div className="card p-8 text-center text-ofc-text-3">{fem ? 'Nenhuma oficina' : 'Nenhum mecânico'} com esse status.</div>;
  }

  return (
    <div className="space-y-3">
      <DownloadList rows={rows} kind={kind} label="todas as regiões" text={`Baixar todas as regiões (${rows.length})`} />
      {regions.map(r => {
        const isOpen = open.has(r.key);
        const approved = r.rows.filter(x => x.status === 'approved').length;
        return (
          <section key={r.key} className="card p-0 overflow-hidden">
            <button type="button" onClick={() => toggle(r.key)} aria-expanded={isOpen}
              className="w-full text-left px-4 py-3 hover:bg-ofc-muted/60 transition">
              <div className="flex items-center gap-3">
                <span className="flex-1 min-w-0 font-bold text-ofc-text">{r.label}</span>
                <span className="text-right shrink-0">
                  <span className="text-xl font-bold tabular-nums">{r.rows.length}</span>
                  <span className="text-xs text-ofc-text-3 ml-1.5">{Math.round((r.rows.length / rows.length) * 100)}%</span>
                </span>
                <Chevron open={isOpen} />
              </div>
              <div className="mt-2 h-2 rounded-full bg-ofc-muted overflow-hidden" aria-hidden>
                <div className="h-full rounded-full bg-ofc-primary" style={{ width: `${(r.rows.length / max) * 100}%` }} />
              </div>
              <p className="mt-1.5 text-xs text-ofc-text-3">
                {approved === 0
                  ? (fem ? 'Nenhuma aprovada' : 'Nenhum aprovado')
                  : `${approved} aprovad${fem ? 'a' : 'o'}${approved > 1 ? 's' : ''}`}
              </p>
              <Serving rows={r.rows} served={served} />
            </button>
            <div className="px-4 pb-3">
              <DownloadList rows={r.rows} kind={kind} label={r.label} text={`Baixar lista (${r.rows.length})`} />
            </div>
            {isOpen && (
              <div className="border-t border-ofc-line px-4 py-3 space-y-4">
                {r.areas.map(a => (
                  <Area key={a.key} area={a} prefix={`${r.key}|${a.key}`} open={open} toggle={toggle} served={served} />
                ))}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

function Area({ area, prefix, open, toggle, served }: {
  area: AreaGroup<RegionRow>; prefix: string; open: Set<string>; toggle: (k: string) => void; served?: Served | null;
}) {
  return (
    <div>
      {area.label && (
        <h3 className="flex justify-between gap-3 text-sm font-bold text-ofc-text-2 mb-1">
          <span className="min-w-0">{area.label}<Serving rows={area.rows} served={served} /></span>
          <span className="tabular-nums">{area.rows.length}</span>
        </h3>
      )}
      <ul className="divide-y divide-ofc-line">
        {area.neighborhoods.map(n => {
          const key = `${prefix}|${n.key}`;
          const isOpen = open.has(key);
          return (
            <li key={key}>
              <button type="button" onClick={() => toggle(key)} aria-expanded={isOpen}
                className="w-full min-h-[44px] flex items-center gap-3 text-left text-sm">
                <span className="flex-1 min-w-0 py-1 text-ofc-text-2">{n.label}<Serving rows={n.rows} served={served} /></span>
                <span className="font-bold tabular-nums">{n.rows.length}</span>
                <Chevron open={isOpen} />
              </button>
              {isOpen && (
                <ul className="pb-2 space-y-1">
                  {n.rows.map(m => (
                    <li key={m.id} className="flex gap-1">
                      <Link to={`/admin/usuario/${m.profileId}`}
                        className="flex-1 min-w-0 min-h-[52px] flex items-center gap-2 rounded-lg bg-ofc-muted/60 px-3 py-1.5 text-sm hover:bg-ofc-muted transition">
                        <span className="flex-1 min-w-0">
                          <span className="block truncate font-semibold text-ofc-text">{m.name || 'Sem nome'}</span>
                          <span className="block text-xs text-ofc-text-3">Cadastro em {dateTimeBR(m.createdAt)}</span>
                          <Serving rows={[m]} served={served} />
                        </span>
                        <span className={`shrink-0 text-xs font-bold rounded-full px-2.5 py-0.5 ${STATUS[m.status]?.cls ?? 'bg-ofc-muted text-ofc-text-2'}`}>
                          {STATUS[m.status]?.label ?? m.status}
                        </span>
                      </Link>
                      {m.googleUrl && <GoogleLink url={m.googleUrl} name={m.name} />}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </div>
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

/** Baixa nome, telefone e endereço de quem está na lista (já com os filtros da tela) */
function DownloadList({ rows, kind, label, text }: { rows: RegionRow[]; kind: RegionKind; label: string; text: string }) {
  const [busy, setBusy] = useState(false);
  async function download() {
    setBusy(true);
    try {
      downloadXlsx(regionSheetName(kind, label), await regionSheet(rows, kind, s => STATUS[s]?.label ?? s));
    } catch {
      alert('Não deu para gerar a planilha. Atualize a página e tente de novo.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <button type="button" disabled={busy} aria-label={`${text}: ${label}, com nome e telefone`}
      onClick={download}
      className="min-h-[44px] px-3 inline-flex items-center gap-1.5 rounded-lg border border-ofc-line bg-ofc-surface text-xs font-bold text-ofc-text-2 hover:border-ofc-navy transition disabled:opacity-60">
      <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden className="h-4 w-4">
        <path d="M10 3v9m0 0l-3.5-3.5M10 12l3.5-3.5M4 16h12" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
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
