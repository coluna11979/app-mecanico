// Busca de telefone, CPF ou CNPJ sem ligar para a formatação: "(11) 95800-2000",
// "11958002000" e "+55 11 95800-2000" acham o mesmo cadastro.
const digits = (s: string | null | undefined) => (s ?? '').replace(/\D/g, '');

/** Só vale quando o que foi digitado é um número (3 dígitos ou mais); texto usa a busca normal. */
export function matchesNumber(search: string, values: (string | null | undefined)[]): boolean {
  if (!/^[\d\s()+./-]+$/.test(search.trim())) return false;
  const q = digits(search);
  if (q.length < 3) return false;
  // Número colado do WhatsApp vem com o 55 do Brasil na frente (e às vezes 0 antes do DDD)
  const short = q.replace(/^55(?=\d{10,11}$)/, '').replace(/^0(?=\d{10,11}$)/, '');
  return values.some(v => { const d = digits(v); return d.includes(q) || d.includes(short); });
}

/** "11" ou "(11)" = busca por DDD. Devolve o DDD digitado, ou null se não for só isso. */
export function dddOf(search: string): string | null {
  return search.trim().match(/^\(?([1-9][1-9])\)?$/)?.[1] ?? null;
}

export function hasDdd(phone: string | null | undefined, ddd: string): boolean {
  return digits(phone).replace(/^0+/, '').replace(/^55(?=\d{10,11}$)/, '').startsWith(ddd);
}
