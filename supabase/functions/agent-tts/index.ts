// Lê em voz alta a resposta de um agente (texto → áudio mp3) com a voz de IA da OpenAI.
// Corpo JSON: { text } (já limpo pelo navegador: sem tabela, valores em forma falada), até 4000 caracteres.
// Só usuário logado que é admin da plataforma ou dono/membro de alguma oficina. A chave fica em
// app_settings.openai_api_key (Admin → Configurações), nunca no navegador. Voz e modelo também
// em app_settings (openai_tts_voice / openai_tts_model), com padrão masculino e natural.
import { createClient } from 'jsr:@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const MAX_CHARS = 4000;
const INSTRUCTIONS =
  'Sotaque: brasileiro, paulista, bem natural. Tom: como um áudio de WhatsApp entre dois sócios que se conhecem há anos: ' +
  'descontraído, caloroso, com um leve sorriso na voz. Ritmo: de conversa, um pouco ágil, com pausas curtas e naturais entre as ideias ' +
  '(não entre cada palavra). Entonação: varie bastante, dê ênfase leve no número que importa. Nunca soe como locutor, URA ou leitura de texto.';

/** Texto escrito para a tela soa robótico lido em voz alta: reescreve como fala (Claude rápido) */
const SCRIPT_PROMPT =
  'Você transforma a resposta escrita de um assistente de oficina mecânica num roteiro para ser FALADO em voz alta, ' +
  'como um áudio de WhatsApp de um sócio para o dono da oficina. Regras:\n' +
  '- Português do Brasil coloquial e correto: "tá", "pra", "olha", "então", "beleza" com moderação. Frases curtas.\n' +
  '- Comece direto no assunto, sem "Olá" nem "Claro".\n' +
  '- Valores em reais por extenso do jeito que a gente fala: "45 mil e 850 reais", "uns 778 reais" (arredonde centavos, a não ser que sejam o ponto principal). ' +
  'Datas: "do dia 1 ao dia 6". Porcentagem: "uns 7% a mais".\n' +
  '- Tabelas e listas viram 2 ou 3 frases com o que importa (o maior, o menor, a tendência); os detalhes ficam na tela, pode dizer "o resto tá aí na tela".\n' +
  '- Sem markdown, emoji, símbolo, parênteses ou abreviação (OS vira "ordem de serviço" ou "O.S.").\n' +
  '- Mantenha os números e fatos exatamente; não invente nada. No máximo uns 90 segundos de fala.\n' +
  'Responda SÓ com o texto a ser falado.';

async function toScript(source: string, key: string, model: string): Promise<{ text: string; inTok: number; outTok: number } | null> {
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 12000);
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST', signal: ctl.signal,
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model, max_tokens: 700, system: SCRIPT_PROMPT, messages: [{ role: 'user', content: source.slice(0, 6000) }] }),
    });
    clearTimeout(timer);
    if (!r.ok) { console.error('script', r.status, (await r.text()).slice(0, 200)); return null; }
    const j = await r.json();
    const text = (j.content ?? []).filter((b: any) => b.type === 'text').map((b: any) => b.text).join('').trim();
    return text ? { text, inTok: j.usage?.input_tokens ?? 0, outTok: j.usage?.output_tokens ?? 0 } : null;
  } catch (e) { console.error('script', String(e)); return null; }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const auth = req.headers.get('Authorization');
  if (!auth) return json({ error: 'no auth' }, 401);

  const url = Deno.env.get('SUPABASE_URL')!;
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const userClient = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } });
  const { data: { user } } = await userClient.auth.getUser();
  if (!user) return json({ error: 'unauthorized' }, 401);

  const [{ data: prof }, { data: member }, { data: owner }] = await Promise.all([
    admin.from('profiles').select('role').eq('id', user.id).maybeSingle(),
    admin.from('workshop_members').select('workshop_id').eq('profile_id', user.id).limit(1).maybeSingle(),
    admin.from('workshops').select('id').eq('profile_id', user.id).limit(1).maybeSingle(),
  ]);
  if (prof?.role !== 'admin' && !member && !owner) return json({ error: 'forbidden' }, 403);

  const { data: rows } = await admin.from('app_settings').select('key, value')
    .in('key', ['openai_api_key', 'openai_tts_voice', 'openai_tts_model', 'anthropic_api_key', 'ai_tts_script_model']);
  const cfg: Record<string, string> = {};
  for (const r of rows ?? []) cfg[r.key] = (r.value ?? '').trim();
  // 501: o navegador entende "sem voz de IA" e usa a voz do aparelho
  if (!cfg.openai_api_key) return json({ error: 'Voz de IA não configurada', fallback: true }, 501);

  const body = await req.json().catch(() => null);
  const text = typeof body?.text === 'string' ? body.text.trim().slice(0, MAX_CHARS) : '';
  if (!text) return json({ error: 'Texto vazio' }, 400);
  // Resposta original (com tabela) vira roteiro falado; se falhar, lê o texto limpo que veio do navegador
  const source = typeof body?.source === 'string' ? body.source.trim() : '';
  const scriptModel = cfg.ai_tts_script_model || 'claude-haiku-5-5';
  const script = source && cfg.anthropic_api_key ? await toScript(source, cfg.anthropic_api_key, scriptModel) : null;
  if (script) {
    admin.from('ai_usage_log').insert({ feature: 'agent_tts_script', created_by: user.id, model: scriptModel,
      input_tokens: script.inTok, output_tokens: script.outTok }).then(() => {}, () => {});
  }
  const input = (script?.text ?? text).slice(0, MAX_CHARS);

  const model = cfg.openai_tts_model || 'gpt-4o-mini-tts';
  const r = await fetch('https://api.openai.com/v1/audio/speech', {
    method: 'POST',
    headers: { Authorization: `Bearer ${cfg.openai_api_key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model, voice: cfg.openai_tts_voice || 'onyx', input, response_format: 'mp3',
      ...(model.startsWith('gpt-') ? { instructions: INSTRUCTIONS } : {}),
    }),
  });
  if (!r.ok) {
    const err = await r.text().catch(() => '');
    console.error('openai tts', r.status, err.slice(0, 300));
    return json({ error: 'Não consegui gerar o áudio agora', fallback: true }, 502);
  }
  // Registro de uso (custo por caractere): mesma tabela dos outros recursos de IA
  admin.from('ai_usage_log').insert({ feature: 'agent_tts', created_by: user.id, model, input_tokens: input.length }).then(() => {}, () => {});
  return new Response(r.body, { headers: { ...CORS, 'Content-Type': 'audio/mpeg', 'Cache-Control': 'no-store' } });
});
