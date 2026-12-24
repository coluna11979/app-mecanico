/** Bolinha do resultado do item: verde OK, âmbar atenção, vermelho urgente */
const CLS: Record<string, string> = { ok: 'bg-signal-500', warn: 'bg-pending-500', urgent: 'bg-alert-500', na: 'bg-steel-300' };

export function Dot({ status, className = '' }: { status: string; className?: string }) {
  return <span aria-hidden className={`inline-block w-2 h-2 rounded-full shrink-0 ${CLS[status] ?? 'bg-steel-300'} ${className}`} />;
}
