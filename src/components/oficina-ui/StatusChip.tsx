import { STATUS, type StatusKey, type Tone } from './status';
import { cx } from './cx';

const TONE: Record<Tone, string> = {
  neutral:  'bg-ofc-muted text-ofc-text-2',
  info:     'bg-ofc-info-soft text-ofc-info',
  progress: 'bg-ofc-navy text-white',
  success:  'bg-ofc-success-soft text-ofc-success',
  warning:  'bg-ofc-warning-soft text-ofc-warning',
  danger:   'bg-ofc-danger-soft text-ofc-danger',
};

export function StatusChip({ status, label }: { status: StatusKey; label?: string }) {
  const s = STATUS[status];
  const Icon = s.icon;
  return (
    <span className={cx('inline-flex items-center gap-1.5 h-6 px-2 rounded-ofc text-ofc-caption font-semibold whitespace-nowrap', TONE[s.tone])}>
      <Icon className="w-3.5 h-3.5" aria-hidden />
      {label ?? s.label}
    </span>
  );
}
