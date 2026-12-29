import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Chevron, GoogleLink, STATUS, type RegionRow } from '@/components/admin/RegionBreakdown';
import { cleanCep, geocodeCeps, pointOfCep, type Point } from '@/lib/cepGeo';
import { formatDistance } from '@/lib/geo';
import { dateTimeBR } from '@/lib/relativeTime';
import { matchWorkshop } from '@/lib/regionMatch';
import { vehicleTypeInfo } from '@/lib/vehicleTypes';

const RADII = [5, 10, 15, 20];

/** Para cada oficina, os mecânicos perto dela que atendem o mesmo tipo de veículo */
export function RegionMatch({ workshops, mechanics }: { workshops: RegionRow[]; mechanics: RegionRow[] }) {
  const [points, setPoints] = useState<Record<string, Point | null> | null>(null);
  const [failed, setFailed] = useState(0);
  const [radius, setRadius] = useState(10);
  const [onlyApproved, setOnlyApproved] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    geocodeCeps([...workshops, ...mechanics].map(r => cleanCep(r.cep))).then(r => {
      if (alive) { setPoints(r.points); setFailed(r.failed); }
    });
    return () => { alive = false; };
  }, [workshops, mechanics]);

  const located = useMemo(() => {
    if (!points) return null;
    const locate = (r: RegionRow) => ({
      ...r,
      ...(r.lat != null && r.lng != null
        ? { point: { lat: r.lat, lng: r.lng }, approx: false }
        : pointOfCep(cleanCep(r.cep), points)),
    });
    const valid = (r: RegionRow) => r.status !== 'rejected';
    return { workshops: workshops.filter(valid).map(locate), mechanics: mechanics.filter(valid).map(locate) };
  }, [points, workshops, mechanics]);

  if (!located) {
    return <div className="card p-8 text-center text-steel-500">Localizando os CEPs… na primeira vez leva alguns segundos.</div>;
  }

  const pool = onlyApproved ? located.mechanics.filter(m => m.status === 'approved') : located.mechanics;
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
        <div className="flex gap-1 bg-steel-100 rounded-xl p-1" role="group" aria-label="Distância máxima">
          {RADII.map(r => (
            <button key={r} type="button" aria-pressed={radius === r} onClick={() => setRadius(r)}
              className={`px-3 min-h-[40px] rounded-lg text-xs font-bold transition whitespace-nowrap ${
                radius === r ? 'bg-white shadow text-steel-900' : 'text-steel-500 hover:text-steel-700'
              }`}>{r} km</button>
          ))}
        </div>
        <label className="flex items-center gap-2 min-h-[44px] px-1 text-sm font-semibold text-steel-700 cursor-pointer">
          <input type="checkbox" className="h-5 w-5 accent-brand-500" checked={onlyApproved}
            onChange={e => setOnlyApproved(e.target.checked)} />
          Só mecânicos aprovados
        </label>
      </div>

      <p className="text-sm text-steel-700 mb-3">
        <b>{covered} de {list.length}</b> oficinas têm mecânico a até {radius} km. Distância em linha reta; rejeitados ficam de fora.
      </p>
      {failed > 0 && (
        <p className="text-sm text-alert-700 mb-3">{failed} CEPs não foram localizados agora. Atualize a página para tentar de novo.</p>
      )}

      <div className="space-y-2">
        {list.map(({ w, matches }) => {
          const isOpen = open === w.id;
          const approved = matches.filter(x => x.mechanic.status === 'approved').length;
          return (
            <section key={w.id} className="card p-0 overflow-hidden">
              <button type="button" onClick={() => setOpen(isOpen ? null : w.id)} aria-expanded={isOpen}
                className="w-full text-left px-4 py-3 flex items-center gap-3 hover:bg-steel-50 transition">
                <span className="flex-1 min-w-0">
                  <span className="block font-bold text-steel-900 truncate">{w.name}</span>
                  <span className="block text-xs text-steel-500 truncate">
                    {[w.neighborhood, STATUS[w.status]?.label, ...vehicleLabels(w.vehicleTypes)].filter(Boolean).join(' · ')}
                    {w.approx && ' · local aproximado'}
                  </span>
                  <span className={`block mt-1 text-sm font-bold ${matches.length === 0 ? 'text-alert-700' : 'text-steel-900'}`}>
                    {matches.length === 0
                      ? `Nenhum mecânico até ${radius} km`
                      : `${matches.length} ${matches.length === 1 ? 'mecânico pode' : 'mecânicos podem'} atender`}
                    {matches.length > 0 && !onlyApproved && (
                      <span className="font-normal text-steel-500">
                        {' · '}{approved === 0 ? 'nenhum aprovado' : `${approved} aprovado${approved > 1 ? 's' : ''}`}
                      </span>
                    )}
                  </span>
                </span>
                <Chevron open={isOpen} />
              </button>
              {isOpen && (
                <div className="border-t border-steel-100 px-4 py-3">
                  <p className="text-xs text-steel-500 mb-2">Oficina cadastrada em {dateTimeBR(w.createdAt)}</p>
                  {matches.length === 0 && (
                    <p className="text-sm text-steel-500">Nenhum mecânico compatível nessa distância. Aumente os km.</p>
                  )}
                  <ul className="space-y-1">
                    {matches.map(({ mechanic: m, km }) => (
                      <li key={m.id}>
                        <Link to={`/admin/usuario/${m.profileId}`}
                          className="min-h-[52px] flex items-center gap-2 rounded-lg bg-steel-50 px-3 py-1.5 text-sm hover:bg-steel-100 transition">
                          <span className="flex-1 min-w-0">
                            <span className="block truncate font-semibold text-steel-900">{m.name || 'Sem nome'}</span>
                            <span className="block truncate text-xs text-steel-500">
                              {[m.neighborhood, ...vehicleLabels(m.vehicleTypes)].filter(Boolean).join(' · ')}
                            </span>
                            <span className="block text-xs text-steel-500">Cadastro em {dateTimeBR(m.createdAt)}</span>
                          </span>
                          <span className="shrink-0 text-right">
                            <span className="block font-bold tabular-nums">{m.approx || w.approx ? '~' : ''}{formatDistance(km)}</span>
                            <span className="block text-xs text-steel-500">{STATUS[m.status]?.label ?? m.status}</span>
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                  <div className="mt-2 flex items-center justify-between gap-3">
                    <Link to={`/admin/usuario/${w.profileId}`}
                      className="min-h-[44px] flex items-center text-sm font-bold text-brand-700">Abrir cadastro da oficina</Link>
                    {w.googleUrl && <GoogleLink url={w.googleUrl} name={w.name} />}
                  </div>
                </div>
              )}
            </section>
          );
        })}
      </div>

      {(noPlace.length > 0 || mechNoPlace > 0) && (
        <div className="card p-4 mt-4 text-sm text-steel-700">
          <h2 className="font-bold text-steel-900 mb-1">Fora do cruzamento por falta de CEP</h2>
          {noPlace.map(w => (
            <Link key={w.id} to={`/admin/usuario/${w.profileId}`}
              className="min-h-[44px] flex items-center font-semibold text-brand-700">{w.name}</Link>
          ))}
          {mechNoPlace > 0 && <p>{mechNoPlace} mecânico{mechNoPlace > 1 ? 's' : ''} sem CEP válido.</p>}
        </div>
      )}
    </div>
  );
}

const vehicleLabels = (types: string[]) => types.map(t => vehicleTypeInfo(t)?.short ?? t);
