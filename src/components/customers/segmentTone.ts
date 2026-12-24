import type { Segment } from '@/lib/customerInsights';

/** Cor fixa de cada perfil de cliente nas telas do CRM */
export const SEGMENT_TONE: Record<Segment, string> = {
  lead: 'bg-ofc-muted text-ofc-text-2',
  new: 'bg-ofc-info-soft text-ofc-info',
  loyal: 'bg-ofc-success-soft text-ofc-success',
  regular: 'bg-ofc-success-soft text-ofc-success',
  risk: 'bg-ofc-warning-soft text-ofc-warning',
  gone: 'bg-ofc-danger-soft text-ofc-danger',
};
export const TAG = 'inline-flex items-center gap-1 h-5 px-1.5 rounded-md text-[11px] font-semibold whitespace-nowrap';
