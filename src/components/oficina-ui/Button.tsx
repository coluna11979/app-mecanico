import type { ButtonHTMLAttributes } from 'react';
import { LoaderCircle, type LucideIcon } from 'lucide-react';
import { cx, FOCUS } from './cx';

const VARIANT = {
  primary:   'bg-ofc-primary text-ofc-on-primary hover:bg-ofc-primary-hover',
  secondary: 'bg-ofc-surface text-ofc-text border border-ofc-line-strong hover:bg-ofc-muted',
  ghost:     'text-ofc-text-2 hover:bg-ofc-muted hover:text-ofc-text',
  danger:    'bg-ofc-surface text-ofc-danger border border-ofc-danger/30 hover:bg-ofc-danger-soft',
};

/* 44px de altura no celular (toque), compacto no computador */
const SIZE = {
  sm: 'h-11 sm:h-8 px-3 text-ofc-caption',
  md: 'h-11 sm:h-10 px-4 text-ofc-body',
};

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: keyof typeof VARIANT;
  size?: keyof typeof SIZE;
  icon?: LucideIcon;
  loading?: boolean;
};

/** Mesmo visual do botão, para <Link> */
export const buttonClass = (variant: keyof typeof VARIANT = 'secondary', size: keyof typeof SIZE = 'md', className?: string) =>
  cx('inline-flex items-center justify-center gap-2 rounded-ofc font-bold whitespace-nowrap transition-colors select-none touch-manipulation', FOCUS, VARIANT[variant], SIZE[size], className);

export function Button({ variant = 'secondary', size = 'md', icon: Icon, loading, disabled, className, children, type = 'button', ...rest }: ButtonProps) {
  return (
    <button type={type} disabled={disabled || loading} aria-busy={loading || undefined}
      className={cx('inline-flex items-center justify-center gap-2 rounded-ofc font-bold whitespace-nowrap transition-colors select-none touch-manipulation disabled:opacity-50 disabled:cursor-not-allowed', FOCUS, VARIANT[variant], SIZE[size], className)}
      {...rest}>
      {loading ? <LoaderCircle className="w-4 h-4 animate-spin" aria-hidden /> : Icon && <Icon className="w-4 h-4" aria-hidden />}
      {children}
    </button>
  );
}
