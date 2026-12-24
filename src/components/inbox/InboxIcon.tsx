import type { ReactNode } from 'react';

/** Ícones de linha do Inbox que não existem no conjunto da marca (components/home/ui) */
const PATHS = {
  send: <path d="M4 12l16-7.5-5 15-3.5-6z" />,
  clip: <path d="M19 11.5l-7.2 7.2a4.6 4.6 0 0 1-6.5-6.5L13 4.5a3.1 3.1 0 0 1 4.4 4.4l-7.6 7.6a1.6 1.6 0 0 1-2.2-2.2l7-7" />,
  mic: <><rect x="9" y="3.5" width="6" height="11" rx="3" /><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v2.5" /></>,
  smile: <><circle cx="12" cy="12" r="8.5" /><path d="M8.5 14c1.8 2.4 5.2 2.4 7 0M9 9.5h.01M15 9.5h.01" /></>,
  dots: <path d="M5.5 12h.01M12 12h.01M18.5 12h.01" strokeWidth={3} />,
  archive: <><rect x="3.5" y="4.5" width="17" height="4.5" rx="1.2" /><path d="M5 9v9a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 18V9M10 13h4" /></>,
  folder: <path d="M3.5 7A1.5 1.5 0 0 1 5 5.5h4l2 2.5h8A1.5 1.5 0 0 1 20.5 9.5V17a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 17z" />,
  back: <path d="M14.5 5.5L8 12l6.5 6.5" />,
  power: <><path d="M12 3.5v8" /><path d="M7 6.8a7.5 7.5 0 1 0 10 0" /></>,
} satisfies Record<string, ReactNode>;

export default function InboxIcon({ name, size = 18, className = '' }: { name: keyof typeof PATHS; size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}
      strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">{PATHS[name]}</svg>
  );
}
