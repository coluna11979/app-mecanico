// Filtro por data do cadastro (telas do admin). Os dias valem no horário de quem está usando.
export type DatePreset = 'all' | 'today' | 'yesterday' | '7d' | '30d' | 'custom';
/** from/to = "AAAA-MM-DD" dos campos de data; só contam no preset "custom" */
export type DateFilterValue = { preset: DatePreset; from: string; to: string };
/** Início incluído, fim não incluído. null = sem limite. */
export type DateRange = { start: string | null; end: string | null };

export const ANY_DATE: DateFilterValue = { preset: 'all', from: '', to: '' };

/** Meia-noite local, `add` dias depois */
function midnight(d: Date, add = 0): string {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + add).toISOString();
}

function parseDay(s: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  // Ano incompleto enquanto a pessoa digita ("0002") não conta
  if (!m || Number(m[1]) < 2000) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

export function dateRangeOf(v: DateFilterValue, now = new Date()): DateRange {
  switch (v.preset) {
    case 'today':     return { start: midnight(now), end: midnight(now, 1) };
    case 'yesterday': return { start: midnight(now, -1), end: midnight(now) };
    case '7d':        return { start: midnight(now, -6), end: midnight(now, 1) };
    case '30d':       return { start: midnight(now, -29), end: midnight(now, 1) };
    case 'custom': {
      let a = parseDay(v.from), b = parseDay(v.to);
      if (a && b && a > b) [a, b] = [b, a]; // datas trocadas
      return { start: a && midnight(a), end: b && midnight(b, 1) };
    }
    default: return { start: null, end: null };
  }
}

export function inDateRange(iso: string, r: DateRange): boolean {
  const t = new Date(iso).getTime();
  return (!r.start || t >= new Date(r.start).getTime()) && (!r.end || t < new Date(r.end).getTime());
}
