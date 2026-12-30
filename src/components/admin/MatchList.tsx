// Mecânicos que podem atender uma oficina, do mais perto para o mais longe (Por região e Cruzamento).
import { Link } from 'react-router-dom';
import { CHIP, PROFILE_STATUS } from '@/components/admin/ui';
import { formatDistance } from '@/lib/geo';
import type { Match } from '@/lib/regionMatch';
import { dateTimeBR } from '@/lib/relativeTime';
import type { LocatedRow } from '@/lib/useLocatedRows';
import { vehicleTypeInfo } from '@/lib/vehicleTypes';
import type { WorkReference } from '@/lib/workReference';

export const vehicleLabels = (types: string[]) => types.map(t => vehicleTypeInfo(t)?.short ?? t);

/** " · 3 aprovados · 12 com referência" */
export function matchExtras(matches: Match<LocatedRow>[]) {
  const approved = matches.filter(x => x.mechanic.status === 'approved').length;
  const withRefs = matches.filter(x => x.mechanic.refs.length > 0).length;
  return {
    approved: approved === 0 ? 'nenhum aprovado' : `${approved} aprovado${approved > 1 ? 's' : ''}`,
    withRefs: withRefs === 0 ? 'nenhum com referência' : `${withRefs} com referência`,
  };
}

/** approx = a oficina está no meio do bairro, não no endereço exato */
export function MatchList({ matches, approx }: { matches: Match<LocatedRow>[]; approx: boolean }) {
  return (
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
              <span className="block font-bold tabular-nums">{m.approx || approx ? '~' : ''}{formatDistance(km)}</span>
              <span className="block text-xs text-ofc-text-3">{(PROFILE_STATUS as Record<string, { label: string }>)[m.status]?.label ?? m.status}</span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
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
