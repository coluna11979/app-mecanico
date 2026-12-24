import type { StatusKey } from '@/components/oficina-ui/status';

/** Status da OS → chip fixo (cancelada com orçamento recusado tem chip próprio) */
export const osStatusKey = (os: { status: string; quote_status?: string | null }) =>
  (os.quote_status === 'declined' ? 'declined' : os.status) as StatusKey;
