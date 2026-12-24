import { useMemo } from 'react';
import { Trophy } from 'lucide-react';
import { fmtBRL } from '@/components/os/osHelpers';
import { idleMoney, mechanicRanking, responseCycle, topDeclined, type Opp } from '@/lib/commercialFunnel';

type Range = { from: Date; to: Date };

/** Só o valor muda de cor, e só quando pede ação */
const TONE: Record<string, string> = {
  ok: 'text-ofc-text', warn: 'text-ofc-warning', bad: 'text-ofc-warning', crit: 'text-ofc-danger',
};

const dias = (d: number) => (d < 1 ? 'menos de 1 dia' : `${d.toFixed(1).replace('.', ',')} dia${d >= 1.95 ? 's' : ''}`);

/**
 * Análises do Comercial: dinheiro parado, o que mais recusam, desempenho por mecânico e tempo de resposta.
 * Só lê o que a tela já carregou (funil) — não consulta nada novo.
 */
export default function ComercialInsights({ opps, answered, range }: { opps: Opp[]; answered: Opp[]; range: Range }) {
  const idle = useMemo(() => idleMoney(opps), [opps]);
  const declined = useMemo(() => topDeclined(answered), [answered]);
  const ranking = useMemo(() => mechanicRanking(opps, range), [opps, range]);
  const cycle = useMemo(() => responseCycle(answered), [answered]);
  const maxDecl = Math.max(1, ...declined.map(d => d.declinedValue));

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-ofc-title font-bold text-ofc-text">Análises</h2>
        <p className="text-xs text-ofc-text-3">Onde está o dinheiro parado, o que o cliente recusa e quem converte mais. Parado = situação de agora; o resto vale para o período escolhido.</p>
      </div>

      {/* Dinheiro parado */}
      <div className="bg-ofc-surface border border-ofc-line rounded-ofc-card shadow-ofc p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="text-ofc-section font-semibold text-ofc-text">Dinheiro esperando resposta</div>
          <div className="text-sm"><strong>{fmtBRL(idle.total)}</strong> <span className="text-ofc-text-3">aguardando o cliente</span></div>
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 mt-3">
          {idle.buckets.map(b => (
            <div key={b.key} className="rounded-ofc border border-ofc-line px-3 py-2.5">
              <div className="text-ofc-caption font-semibold text-ofc-text-2">{b.label}</div>
              <div className={`text-lg font-bold tabular-nums ${b.n ? TONE[b.tone] : 'text-ofc-text-3'}`}>{fmtBRL(b.value)}</div>
              <div className="text-ofc-label text-ofc-text-3">{b.n} orçamento{b.n === 1 ? '' : 's'}</div>
            </div>
          ))}
        </div>
        {idle.ready.n > 0 && (
          <p className="text-xs text-ofc-text-3 mt-2">
            Fora desse total: <strong className="text-ofc-text">{idle.ready.n} check-up{idle.ready.n === 1 ? '' : 's'} pronto{idle.ready.n === 1 ? '' : 's'} sem enviar</strong>
            {idle.ready.value > 0 && <> ({fmtBRL(idle.ready.value)})</>} — o cliente nem recebeu o orçamento ainda.
          </p>
        )}
      </div>

      <div className="grid lg:grid-cols-2 gap-4">
        {/* O que mais recusam */}
        <div className="bg-ofc-surface border border-ofc-line rounded-ofc-card shadow-ofc p-4">
          <div className="text-ofc-section font-semibold text-ofc-text">O que mais recusam</div>
          <p className="text-[11px] text-ofc-text-3 mb-3">Itens do check-up que o cliente marcou “agora não”, nos orçamentos respondidos no período.</p>
          {declined.length === 0 ? (
            <p className="text-sm text-ofc-text-3 py-4 text-center">Nenhum item recusado no período.</p>
          ) : (
            <ul className="space-y-2.5">
              {declined.map(d => (
                <li key={d.label}>
                  <div className="flex justify-between gap-2 text-sm">
                    <span className="font-semibold truncate">{d.label}</span>
                    <span className="font-bold shrink-0">{fmtBRL(d.declinedValue)}</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-ofc-muted mt-1 overflow-hidden">
                    <div className="h-full rounded-full bg-ofc-danger" style={{ width: `${(d.declinedValue / maxDecl) * 100}%` }} />
                  </div>
                  <div className="text-[11px] text-ofc-text-3 mt-0.5">recusado {d.declined} de {d.offered} vez{d.offered === 1 ? '' : 'es'} ({Math.round((d.declined / d.offered) * 100)}%)</div>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Tempo de resposta */}
        <div className="bg-ofc-surface border border-ofc-line rounded-ofc-card shadow-ofc p-4">
          <div className="text-ofc-section font-semibold text-ofc-text">Quanto o cliente demora para responder</div>
          <p className="text-[11px] text-ofc-text-3 mb-3">Do envio do orçamento até a resposta, e quanto aprovam em cada faixa.</p>
          {cycle.n === 0 ? (
            <p className="text-sm text-ofc-text-3 py-4 text-center">Sem respostas com data no período.</p>
          ) : (
            <>
              <div className="flex gap-6 mb-3">
                <div><div className="text-[11px] text-ofc-text-3">Média</div><div className="text-xl font-bold tabular-nums">{dias(cycle.avg!)}</div></div>
                <div><div className="text-[11px] text-ofc-text-3">Típico (mediana)</div><div className="text-xl font-bold tabular-nums">{dias(cycle.median!)}</div></div>
                <div><div className="text-[11px] text-ofc-text-3">Respostas</div><div className="text-xl font-bold tabular-nums">{cycle.n}</div></div>
              </div>
              <ul className="space-y-2">
                {cycle.bands.map(b => (
                  <li key={b.label}>
                    <div className="flex justify-between gap-2 text-sm">
                      <span>{b.label} <span className="text-ofc-text-3 text-xs">({b.n})</span></span>
                      <strong>{b.rate == null ? '—' : `${Math.round(b.rate)}% aprovam`}</strong>
                    </div>
                    <div className="h-1.5 rounded-full bg-ofc-muted mt-1 overflow-hidden">
                      <div className="h-full rounded-full bg-ofc-success" style={{ width: `${b.rate ?? 0}%` }} />
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </div>

      {/* Por mecânico */}
      <div className="bg-ofc-surface border border-ofc-line rounded-ofc-card shadow-ofc overflow-hidden">
        <div className="px-5 pt-4 pb-2">
          <div className="text-ofc-section font-semibold text-ofc-text">Check-ups por mecânico</div>
          <p className="text-[11px] text-ofc-text-3">Quem faz o check-up que o cliente aprova. Conta só check-ups (o orçamento direto na OS não tem mecânico).</p>
        </div>
        {ranking.length === 0 ? (
          <p className="px-5 pb-5 text-sm text-ofc-text-3 text-center">Nenhum check-up respondido no período.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-[11px] text-ofc-text-3 border-y border-ofc-line bg-ofc-muted">
                  <th className="text-left font-semibold px-5 py-2">Mecânico</th>
                  <th className="text-right font-semibold px-3 py-2">Respondidos</th>
                  <th className="text-right font-semibold px-3 py-2">Aprovados</th>
                  <th className="text-right font-semibold px-3 py-2">Taxa</th>
                  <th className="text-right font-semibold px-3 py-2">Valor aprovado</th>
                  <th className="text-right font-semibold px-3 py-2">Ticket</th>
                  <th className="text-right font-semibold px-5 py-2">Em aberto</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ofc-line">
                {ranking.map((m, i) => (
                  <tr key={m.id}>
                    <td className="px-5 py-2.5 font-semibold">{m.name}{i === 0 && m.approvedValue > 0 && <Trophy className="inline w-3.5 h-3.5 ml-1.5 -mt-0.5 text-ofc-text-3" aria-label="Maior valor aprovado" />}</td>
                    <td className="px-3 py-2.5 text-right">{m.answered}</td>
                    <td className="px-3 py-2.5 text-right">{m.approved}</td>
                    <td className="px-3 py-2.5 text-right font-semibold">{m.rate == null ? '—' : `${Math.round(m.rate)}%`}</td>
                    <td className="px-3 py-2.5 text-right font-bold">{fmtBRL(m.approvedValue)}</td>
                    <td className="px-3 py-2.5 text-right text-ofc-text-2">{m.approved ? fmtBRL(m.ticket) : '—'}</td>
                    <td className="px-5 py-2.5 text-right text-ofc-text-3">{m.open}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
