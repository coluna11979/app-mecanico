import type { Lead } from '@/types/database';

export type Temperatura = 'quente' | 'morno' | 'frio' | 'convertido' | 'perdido';

/**
 * Classifica o lead em temperatura com base em sinais objetivos:
 * - convertido/perdido: sai do funil
 * - status cadastro_iniciado ou interessado: quente
 * - contato recente (<3 dias): quente
 * - contato médio (3-10 dias): morno
 * - sem contato há 10+ dias (ou nunca): frio
 */
export function calcTemperatura(l: Lead): Temperatura {
  if (l.status === 'convertido') return 'convertido';
  if (l.status === 'perdido')    return 'perdido';
  if (l.status === 'cadastro_iniciado' || l.status === 'interessado') return 'quente';

  const ref = l.last_contact_at ?? l.created_at;
  const dias = (Date.now() - new Date(ref).getTime()) / (1000 * 60 * 60 * 24);
  if (dias < 3)  return 'quente';
  if (dias < 10) return 'morno';
  return 'frio';
}

export const TEMPERATURA_META: Record<Temperatura, { label: string; badgeCls: string; dotCls: string }> = {
  quente:     { label: 'Quente',     badgeCls: 'bg-ofc-danger-soft text-ofc-danger border-ofc-danger/30',       dotCls: 'bg-ofc-danger' },
  morno:      { label: 'Morno',      badgeCls: 'bg-ofc-warning/10 text-ofc-warning border-ofc-warning/30', dotCls: 'bg-ofc-warning' },
  frio:       { label: 'Frio',       badgeCls: 'bg-ofc-muted text-ofc-text-2 border-ofc-line',         dotCls: 'bg-ofc-navy' },
  convertido: { label: 'Convertido', badgeCls: 'bg-ofc-success/10 text-ofc-success border-ofc-success/30', dotCls: 'bg-ofc-success' },
  perdido:    { label: 'Perdido',    badgeCls: 'bg-ofc-muted text-ofc-text-2 border-ofc-line',     dotCls: 'bg-ofc-line-strong' },
};
