export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

/** Anel de foco igual em todos os controles */
export const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ofc-primary focus-visible:ring-offset-2';
