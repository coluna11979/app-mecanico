import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Chevron, GoogleLink, STATUS } from '@/components/admin/RegionBreakdown';
import { formatDistance } from '@/lib/geo';
import { dateTimeBR } from '@/lib/relativeTime';
import { MATCH_KM, matchWorkshop } from '@/lib/regionMatch';
import type { LocatedRows } from '@/lib/useLocatedRows';
import { vehicleTypeInfo } from '@/lib/vehicleTypes';
import type { WorkReference } from '@/lib/workReference';
import { CHIP } from '@/components/admin/ui';

const RADII = [5, 10, 15, 20];

/** Para cada oficina, os mecânicos perto dela que atendem o mesmo tipo de veículo */
export function RegionMatch({ located, failed }: { located: LocatedRows | null; failed: number }) {
  const [radius, setRadius] = useState(MATCH_KM);
  const [onlyApproved, setOnlyApproved] = useState(false);
  const [onlyRefs, setOnlyRefs] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  if (!located) {
    return <div className="card p-8 text-center text-ofc-text-3">Localizando os CEPs… na primeira vez leva alguns segundos.</div>;
  }

  const pool = located.mechanics.filter(m => (!onlyApproved || m.status === 'approved') && (!onlyRefs || m.refs.length > 0));
  const list = located.workshops
    .filter(w => w.point)
    .map(w => ({ w, matches: matchWorkshop(w, pool, radius) }))
    .sort((a, b) => b.matches.length - a.matches.length || a.w.name.localeCompare(b.w.name, 'pt-BR'));
  const noPlace = located.workshops.filter(w => !w.point);
  const mechNoPlace = located.mechanics.filter(m => !m.point).length;
  const covered = list.filter(x => x.matches.length > 0).length;

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <div className="flex gap-1 bg-ofc-muted rounded-ofc p-1" role="group" aria-label="Distância máxima">
          {RADII.map(r => (
            <button key={r} type="button" aria-pressed={radius === r} onClick={() => setRadius(r)}
              className={`px-3 min-h-[40px] rounded-lg text-xs font-bold transition whitespace-nowrap ${
                radius === r ? 'bg-ofc-surface shadow text-ofc-text' : 'text-ofc-text-3 hover:text-ofc-text-2'
              }`}>{r} km</button>
          ))}
        </div>
        <label className="flex items-center gap-2 min-h-[44px] px-1 text-sm font-semibold text-ofc-text-2 cursor-pointer">
          <input type="checkbox" className="h-5 w-5 accent-ofc-navy" checked={onlyApproved}
            onChange={e => setOnlyApproved(e.target.checked)} />
          Só mecânicos aprovados
        </label>
        <label className="flex items-center gap-2 min-h-[44px] px-1 text-sm font-semibold text-ofc-text-2 cursor-pointer">
          <input type="checkbox" className="h-5 w-5 accent-ofc-navy" checked={onlyRefs}
            onChange={e => setOnlyRefs(e.target.checked)} />
          Só com referência
        </label>
      </div>

      <p className="text-sm text-ofc-text-2 mb-3">
        <b>{covered} de {list.length}</b> oficinas têm mecânico{onlyRefs && ' com referência'} a até {radius} km. Distância em linha reta; rejeitados ficam de fora.
      </p>
      {failed > 0 && (
        <p className="text-sm text-ofc-danger mb-3">{failed} CEPs não foram localizados agora. Atualize a página para tentar de novo.</p>
      )}

      <div className="space-y-2">
        {list.map(({ w, matches }) => {
          const isOpen = open === w.id;
          const withRefs = matches.filter(x => x.mechanic.refs.length > 0).length;
          const approved = matches.filter(x => x.mechanic.status === 'approved').length;
          return (
            <section key={w.id} className="card p-0 overflow-hidden">
              <button type="button" onClick={() => setOpen(isOpen ? null : w.id)} aria-expanded={isOpen}
                className="w-full text-left px-4 py-3 flex items-center gap-3 hover:bg-ofc-muted/60 transition">
                <span className="flex-1 min-w-0">
                  <span className="block font-bold text-ofc-text truncate">{w.name}</span>
                  <span className="block text-xs text-ofc-text-3 truncate">
                    {[w.neighborhood, STATUS[w.status]?.label, ...vehicleLabels(w.vehicleTypes)].filter(Boolean).join(' · ')}
                    {w.approx && ' · local aproximado'}
                  </span>
                  <span className={`block mt-1 text-sm font-bold ${matches.length === 0 ? 'text-ofc-danger' : 'text-ofc-text'}`}>
                    {matches.length === 0
                      ? `Nenhum mecânico${onlyRefs ? ' com referência' : ''} até ${radius} km`
                      : `${matches.length} ${matches.length === 1 ? 'mecânico pode' : 'mecânicos podem'} atender`}
                    {matches.length > 0 && !onlyApproved && (
                      <span className="font-normal text-ofc-text-3">
                        {' · '}{approved === 0 ? 'nenhum aprovado' : `${approved} aprovado${approved > 1 ? 's' : ''}`}
                      </span>
                    )}
                    {matches.length > 0 && !onlyRefs && (
                      <span className="font-normal text-ofc-text-3">
                        {' · '}{withRefs === 0 ? 'nenhum com referência' : `${withRefs} com referência`}
                      </span>
                    )}
                  </span>
                </span>
                <Chevron open={isOpen} />
              </button>
              {isOpen && (
                <div className="border-t border-ofc-line px-4 py-3">
                  <p className="text-xs text-ofc-text-3 mb-2">Oficina cadastrada em {dateTimeBR(w.createdAt)}</p>
                  {matches.length === 0 && (
                    <p className="text-sm text-ofc-text-3">Nenhum mecânico compatível nessa distância. Aumente os km.</p>
                  )}
                  <ul className="space-y-1">
                    {matches.map(({ mechanic: m, km }) => (
                      <li key={m.id}>
                        <Link to={`/admin/usuario/${m.profileId}`}
                          className="min-h-[52px] flex items-center gap-2 rounded-lg bg-ofc-muted/60 px-3 py-1.5 text-sm hover:bg-ofc-muted transition">
                          <span className="flex-1 min-w-0">
                            <span className="block truncate font-semibold text-ofc-text">{m.name || 'Sem nome'}</span>
                            <span className="block truncate text-xs text-ofc-text-3">
                              {[m.neighborhood, ...vehicleLabels(m.vehicleTypes)].filter(Boolean).join(' · ')}
                            </span>
                            <span className="block text-xs text-ofc-text-3">Cadastro em {dateTimeBR(m.createdAt)}</span>
                            <References refs={m.refs} />
                          </span>
                          <span className="shrink-0 text-right">
                            <span className="block font-bold tabular-nums">{m.approx || w.approx ? '~' : ''}{formatDistance(km)}</span>
                            <span className="block text-xs text-ofc-text-3">{STATUS[m.status]?.label ?? m.status}</span>
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                  <div className="mt-2 flex items-center justify-between gap-3">
                    <Link to={`/admin/usuario/${w.profileId}`}
                      className="min-h-[44px] flex items-center text-sm font-bold text-ofc-info">Abrir cadastro da oficina</Link>
                    {w.googleUrl && <GoogleLink url={w.googleUrl} name={w.name} />}
                  </div>
                </div>
              )}
            </section>
          );
        })}
      </div>

      {(noPlace.length > 0 || mechNoPlace > 0) && (
        <div className="card p-4 mt-4 text-sm text-ofc-text-2">
          <h2 className="font-bold text-ofc-text mb-1">Fora do cruzamento por falta de CEP</h2>
          {noPlace.map(w => (
            <Link key={w.id} to={`/admin/usuario/${w.profileId}`}
              className="min-h-[44px] flex items-center font-semibold text-ofc-info">{w.name}</Link>
          ))}
          {mechNoPlace > 0 && <p>{mechNoPlace} mecânico{mechNoPlace > 1 ? 's' : ''} sem CEP válido.</p>}
        </div>
      )}
    </div>
  );
}

/** Verde = tem telefone para ligar; cinza = informou, mas o telefone não serve */
function References({ refs }: { refs: WorkReference[] }) {
  if (refs.length === 0) return null;
  const callable = refs.some(r => r.callable);
  return (
    <span className="mt-1 block">
      <span className={`${CHIP} ${callable ? 'bg-ofc-success-soft text-ofc-success' : 'bg-ofc-muted text-ofc-text-2'}`}>
        {callable ? 'Com referência' : 'Referência sem telefone válido'}
      </span>
      {refs.map((r, i) => (
        <span key={i} className="mt-0.5 block text-xs text-ofc-text-2 break-words">
          {[r.name, r.callable ? r.phone : r.problem].filter(Boolean).join(' · ')}
        </span>
      ))}
    </span>
  );
}

const vehicleLabels = (types: string[]) => types.map(t => vehicleTypeInfo(t)?.short ?? t);
