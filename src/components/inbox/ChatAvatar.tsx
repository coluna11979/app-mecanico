import { useState } from 'react';
import { chatTitle, useMediaUrl, type WaChat } from '@/lib/inbox';

/** Tons neutros e quentes da marca: cada contato fica sempre com o mesmo */
const TONES = ['bg-steel-200 text-steel-800', 'bg-brand-100 text-brand-800', 'bg-pending-100 text-pending-800', 'bg-steel-800 text-white', 'bg-brand-50 text-brand-700', 'bg-steel-100 text-steel-700'];
const toneOf = (id: string) => TONES[[...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % TONES.length];

/** Foto do WhatsApp do contato (ou as iniciais) */
export default function ChatAvatar({ chat, size = 44 }: { chat: WaChat; size?: number }) {
  const [broken, setBroken] = useState(false);
  // Foto salva no nosso storage (caminho) → link temporário
  const stored = chat.avatar_url && !/^https?:/.test(chat.avatar_url) ? chat.avatar_url : null;
  const signedUrl = useMediaUrl(stored);
  const src = stored ? signedUrl : chat.avatar_url;
  const name = chatTitle(chat);
  const initials = /\p{L}/u.test(name)
    ? name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase()
    : '#';
  const style = { width: size, height: size };
  if (src && !broken) {
    return <img src={src} alt="" style={style} onError={() => setBroken(true)} className="rounded-full object-cover shrink-0 bg-steel-100" />;
  }
  return (
    <div style={style} className={`rounded-full shrink-0 grid place-items-center font-bold text-[13px] ${toneOf(chat.id)}`}>
      {initials}
    </div>
  );
}
