// Referências de trabalho do mecânico (mechanics.work_reference): uma por linha, no formato do
// cadastro "Nome · (11) 99999-9999 — o que fez". O admin também pode escrever texto livre.
export type WorkReference = {
  name: string;
  phone: string | null;
  note: string;
  /** Dá para ligar: número possível e que não é o do próprio mecânico */
  callable: boolean;
  /** Por que não dá para ligar */
  problem: string | null;
};

const digits = (s: string | null | undefined) => {
  const d = (s ?? '').replace(/\D/g, '');
  return d.length > 11 && d.startsWith('55') ? d.slice(2) : d;
};

/** DDD de 11 a 99 e número que não é só um dígito repetido (99999-9999, 9000-0000) */
function possiblePhone(d: string): boolean {
  return (d.length === 10 || d.length === 11) && Number(d.slice(0, 2)) >= 11 && new Set(d.slice(3)).size > 1;
}

const PHONE = /\(?\d{2}\)?[\s.-]?\d{4,5}[\s.-]?\d{4}(?!\d)/;

export function parseReferences(text: string | null | undefined, ownPhone: string | null | undefined): WorkReference[] {
  return (text ?? '').split('\n').map(l => l.trim()).filter(Boolean).map(line => {
    const phone = line.match(PHONE)?.[0] ?? null;
    const [before, after = ''] = phone ? [line.slice(0, line.indexOf(phone)), line.slice(line.indexOf(phone) + phone.length)] : [line];
    const trim = (s: string) => s.replace(/^[\s·—–-]+|[\s·—–-]+$/g, '');
    const d = digits(phone);
    const problem = !phone ? 'sem telefone' : !possiblePhone(d) ? 'telefone inválido' : d === digits(ownPhone) ? 'telefone do próprio mecânico' : null;
    return { name: trim(before), phone, note: trim(after), callable: !problem, problem };
  });
}

/** Sequência com cara de telefone; período de anos (2015 - 2019) fica */
const hidePhones = (s: string) => s
  .replace(/\+?\(?\d[\d\s().-]{6,}\d/g, n => n.replace(/\D/g, '').length < 8 || /^(19|20)\d{2}\D+(19|20)\d{2}$/.test(n) ? n : '')
  .replace(/\s{2,}/g, ' ').replace(/^[\s·—–-]+|[\s·—–-]+$/g, '');

/**
 * O que a oficina vê: quem indicou e o que fez, sem o telefone (é contato de outra pessoa, dado para a nossa avaliação).
 * Fica de fora a referência com telefone falso ou do próprio mecânico.
 */
export function referencesForWorkshop(text: string | null | undefined, ownPhone: string | null | undefined): { name: string; note: string }[] {
  return parseReferences(text, ownPhone)
    .filter(r => r.callable || !r.phone)
    .map(r => ({ name: hidePhones(r.name), note: hidePhones(r.note) }))
    .filter(r => r.name);
}

export type ReferenceFilter = 'all' | 'with' | 'callable' | 'none';

export function matchesReference(refs: WorkReference[], filter: ReferenceFilter): boolean {
  if (filter === 'with') return refs.length > 0;
  if (filter === 'callable') return refs.some(r => r.callable);
  if (filter === 'none') return refs.length === 0;
  return true;
}
