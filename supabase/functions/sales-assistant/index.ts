// Assistente de vendas do admin: ficha da oficina e mensagem pronta para vender a assinatura mensal (VIP).
// Só admin. Nada é enviado daqui: a mensagem volta para a tela e o admin copia/manda ele mesmo.
// Chave e modelo da IA vêm de app_settings (painel admin → Configurações → Inteligência Artificial).
import { createClient } from 'jsr:@supabase/supabase-js@2';
import Anthropic from 'npm:@anthropic-ai/sdk';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const TIPOS: Record<string, string> = {
  primeiro_contato: 'Primeiro contato: apresentar-se e abrir conversa, sem empurrar preço logo de cara.',
  ativacao: 'A oficina se cadastrou mas não começou a usar: oferecer ajuda para dar o primeiro passo (ex.: lançar a primeira OS junto).',
  follow_up: 'Follow-up de uma conversa que já começou e esfriou: retomar com leveza e um motivo concreto.',
  proposta: 'Proposta da assinatura: valor, o que inclui e a condição, com um próximo passo claro.',
  objecao: 'Responder a uma objeção que a oficina levantou (veja o contexto).',
  reengajamento: 'A oficina usava e sumiu: perguntar o que aconteceu e reabrir a porta.',
};

const daysSince = (iso: string | null) =>
  iso ? Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000) : null;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const url = Deno.env.get('SUPABASE_URL')!;
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  let userId: string | null = null, model: string | null = null, workshopId: string | null = null;
  let inTok = 0, outTok = 0;
  const log = (row: Record<string, unknown>) =>
    admin.from('ai_usage_log').insert({
      workshop_id: workshopId, feature: 'sales_assistant', created_by: userId, model,
      input_tokens: inTok || null, output_tokens: outTok || null, ...row,
    });

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) return json({ error: 'no auth' }, 401);
    const userClient = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: authHeader } } });
    const { data: { user } } = await userClient.auth.getUser();
    if (!user) return json({ error: 'unauthorized' }, 401);
    userId = user.id;
    const { data: prof } = await admin.from('profiles').select('role, full_name').eq('id', user.id).maybeSingle();
    if (prof?.role !== 'admin') return json({ error: 'Só o admin usa o assistente de vendas' }, 403);

    const body = await req.json();
    const acao = body.acao === 'mensagem' ? 'mensagem' : 'ficha';
    const tipo = String(body.tipo ?? 'primeiro_contato');
    if (acao === 'mensagem' && !TIPOS[tipo]) return json({ error: 'tipo inválido' }, 400);
    const contexto = String(body.contexto ?? '').trim().slice(0, 1500);

    // Alvo: oficina cadastrada ou lead de oficina
    let alvo: Record<string, unknown>;
    let contatoFiltro: { col: string; id: string };
    if (body.workshop_id) {
      workshopId = String(body.workshop_id);
      const { data: rows, error } = await userClient.rpc('admin_vendas_oportunidades');
      if (error) throw new Error(error.message);
      const w = (rows ?? []).find((r: any) => r.workshop_id === workshopId);
      if (!w) return json({ error: 'Oficina não encontrada' }, 404);
      alvo = {
        tipo: 'oficina já cadastrada no app (plano grátis)',
        nome_oficina: w.nome, cidade: [w.cidade, w.estado].filter(Boolean).join('/'),
        nome_do_dono: w.dono_nome,
        dias_desde_cadastro: daysSince(w.criado_em),
        dias_desde_ultimo_acesso: daysSince(w.ultimo_acesso),
        quantidade_de_acessos: w.acessos,
        ordens_de_servico_total: w.os_total, os_ultimos_30_dias: w.os_30d, os_ultimos_7_dias: w.os_7d,
        dias_desde_ultima_os: daysSince(w.ultima_os),
        demandas_de_mecanico_publicadas: w.demandas_total,
        mecanicos_na_equipe_cadastrados: w.equipe,
        // faturamento fica de fora de propósito: nunca falar do dinheiro da oficina
      };
      contatoFiltro = { col: 'workshop_id', id: workshopId };
    } else if (body.lead_id) {
      const { data: l } = await admin.from('leads')
        .select('id, name, cidade, estado, origem, status, notas, created_at, last_contact_at, intent')
        .eq('id', body.lead_id).maybeSingle();
      if (!l) return json({ error: 'Lead não encontrado' }, 404);
      alvo = {
        tipo: 'lead de oficina (ainda NÃO tem conta no app)',
        nome: l.name, cidade: [l.cidade, l.estado].filter(Boolean).join('/'),
        origem: l.origem, status_no_funil: l.status, anotacoes_do_lead: l.notas,
        dias_desde_entrada: daysSince(l.created_at), dias_desde_ultimo_contato: daysSince(l.last_contact_at),
      };
      contatoFiltro = { col: 'lead_id', id: l.id };
    } else return json({ error: 'workshop_id ou lead_id obrigatório' }, 400);

    const [{ data: pb }, { data: contato }, { data: cfgRows }] = await Promise.all([
      admin.from('admin_vendas_playbook').select('*').eq('id', 1).maybeSingle(),
      admin.from('admin_vendas_contatos').select('estagio, ultimo_contato, proximo_contato, notas, motivo_perda')
        .eq(contatoFiltro.col, contatoFiltro.id).maybeSingle(),
      admin.from('app_settings').select('key, value').in('key', ['anthropic_api_key', 'ai_agent_model', 'ai_invoice_model', 'ai_vision_model']),
    ]);
    const cfg: Record<string, string> = {};
    for (const r of cfgRows ?? []) cfg[r.key] = (r.value ?? '').trim();
    if (!cfg.anthropic_api_key) return json({ error: 'A IA ainda não foi configurada (Configurações → Inteligência Artificial).' }, 503);
    model = cfg.ai_agent_model || cfg.ai_invoice_model || cfg.ai_vision_model;
    if (!model) return json({ error: 'Modelo da IA não configurado no painel admin.' }, 503);

    const vazio = '(não preenchido no playbook — não invente; se precisar, diga que passa os detalhes na conversa)';
    const playbook = [
      `Produto: ${pb?.produto || 'Assinatura MecânicoApp Gestão'}`,
      `Preço: ${pb?.preco || vazio}`,
      `O que inclui: ${pb?.inclui || vazio}`,
      `Para quem é: ${pb?.publico || vazio}`,
      `Diferenciais: ${pb?.diferenciais || vazio}`,
      `Oferta/condição de entrada: ${pb?.oferta || vazio}`,
      `Objeções conhecidas e respostas: ${pb?.objecoes || vazio}`,
      `Tom de voz: ${pb?.tom || 'Direto, linguagem de oficina.'}`,
    ].join('\n');

    const system = [
      'Você é o assistente de vendas do MecânicoApp, um app de gestão para oficinas mecânicas (OS, orçamento, clientes, equipe, financeiro) que também conecta oficinas a mecânicos verificados por demanda.',
      'Quem vende é o admin do MecânicoApp, falando direto com o dono da oficina, quase sempre por WhatsApp. Seu trabalho é ajudá-lo a vender a ASSINATURA MENSAL.',
      '',
      'REGRAS:',
      '- Use só os fatos do PLAYBOOK e dos DADOS DA OFICINA. Nunca invente preço, desconto, prazo, bônus ou funcionalidade.',
      '- Nunca fale do faturamento, lucro ou dinheiro da oficina, nem prometa que ela vai faturar mais.',
      '- Não diga que está "monitorando" a oficina nem cite números internos de uso de forma invasiva. Pode dizer algo natural como "vi que vocês já começaram a lançar OS".',
      '- Mensagem de WhatsApp: curta (até ~600 caracteres), português do Brasil falado, sem formalidade, no máximo 1 emoji, termina com uma pergunta ou um próximo passo simples.',
      '- Trate o dono pelo primeiro nome quando souber.',
      '',
      'PLAYBOOK:',
      playbook,
    ].join('\n');

    const dados = [
      'DADOS DA OFICINA:', JSON.stringify(alvo, null, 1),
      '', 'HISTÓRICO DE CONTATO DO ADMIN:', contato ? JSON.stringify(contato, null, 1) : '(nenhum contato registrado ainda)',
      contexto ? `\nCONTEXTO EXTRA DO ADMIN:\n${contexto}` : '',
      `\nHoje: ${new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })}. Quem assina as mensagens: ${prof.full_name ?? 'equipe MecânicoApp'}.`,
    ].join('\n');

    const pedido = acao === 'ficha'
      ? `${dados}

Monte a ficha de vendas desta oficina. Responda SÓ com JSON válido, sem texto fora dele, neste formato:
{"momento":"uma frase: em que momento a oficina está (ex.: cadastrou e não começou / usa todo dia / sumiu)",
 "resumo":"2-3 frases sobre quem é e como usa o app",
 "chance":"alta | media | baixa",
 "por_que":"por que essa chance, em 1 frase",
 "dor_provavel":"a dor mais provável que a assinatura resolve para ela",
 "argumento":"o argumento principal para esta oficina, em 1-2 frases",
 "abordagem":"o tipo de mensagem recomendado agora: primeiro_contato | ativacao | follow_up | proposta | reengajamento",
 "objecoes":[{"objecao":"...","resposta":"..."}],
 "proximo_passo":"o que o admin deve fazer agora, em 1 frase"}
Máximo 3 objeções.`
      : `${dados}

Escreva a mensagem de WhatsApp. Objetivo: ${TIPOS[tipo]}
Responda SÓ com JSON válido, sem texto fora dele:
{"mensagem":"texto pronto para colar","alternativas":["outra versão mais curta","outra versão com outro gancho"],"dica":"1 frase de dica para o admin sobre como conduzir depois"}`;

    const client = new Anthropic({ apiKey: cfg.anthropic_api_key });
    const response = await client.messages.create({
      model, max_tokens: 1500, system, messages: [{ role: 'user', content: pedido }],
    } as any);
    inTok = response.usage?.input_tokens ?? 0;
    outTok = response.usage?.output_tokens ?? 0;
    const text = response.content.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('').trim();
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) throw new Error('a IA não devolveu o formato esperado');
    const out = JSON.parse(m[0]);

    await log({ ok: true });
    return json({ ok: true, acao, resultado: out });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await log({ ok: false, error: msg.slice(0, 500) }).catch(() => {});
    return json({ error: msg }, 500);
  }
});
