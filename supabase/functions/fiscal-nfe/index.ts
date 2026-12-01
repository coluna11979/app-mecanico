// NF-e de peças e NFC-e (cupom sem CPF) pela Focus NFe. Uma função, seis ações:
//   save_token   (dono)    guarda o token da Focus em fiscal_secrets (nunca volta para o navegador)
//   emit         (membro)  monta a nota das peças da OS (NF-e ou, com modelo 'nfce', o cupom), envia e acompanha alguns segundos
//   check_status (membro)  consulta a Focus e atualiza a nota que ficou "processando"
//   cancel       (membro)  cancela nota autorizada (a Sefaz só aceita até 24 h depois)
//   download_xml (membro)  devolve o arquivo XML de uma nota, para baixar
//   export_xml   (membro)  ZIP com os XMLs de produção de um período (pastas NF-e / NFC-e) + resumo.csv, para o contador
// Ambiente (homologação/produção) vem de fiscal_config; começa sempre em homologação.
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { zipSync, strToU8 } from 'npm:fflate@0.8.2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
// Arquivo para baixar (o navegador recebe como Blob)
const bin = (bytes: Uint8Array, filename: string) =>
  new Response(bytes, {
    status: 200,
    headers: { ...CORS, 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${filename}"` },
  });

const HOST = { homologacao: 'https://homologacao.focusnfe.com.br', producao: 'https://api.focusnfe.com.br' } as const;
type Ambiente = keyof typeof HOST;

const HOMOLOG_NAME = 'NF-E EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL';
const digits = (s: unknown) => String(s ?? '').replace(/\D/g, '');
const money = (n: number) => Math.round(n * 100) / 100;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const notaBase = (n: { modelo?: string; serie: number; numero: number }) =>
  `${n.modelo === 'nfce' ? 'NFC-e' : 'NF-e'}-serie${n.serie}-n${n.numero}`;

class Bad extends Error {
  constructor(msg: string, public status = 400) { super(msg); }
}

async function focus(host: string, token: string, method: string, path: string, body?: unknown) {
  const res = await fetch(`${host}${path}`, {
    method,
    headers: {
      Authorization: `Basic ${btoa(`${token}:`)}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { mensagem: text.slice(0, 500) }; }
  return { status: res.status, data };
}

const full = (host: string, p?: string | null) => (!p ? null : p.startsWith('http') ? p : `${host}${p}`);

// Os arquivos ficam na Focus; baixa sem login e, se recusar, com o token da loja
async function baixarArquivo(url: string, basic: string) {
  let r = await fetch(url);
  if (!r.ok && basic) r = await fetch(url, { headers: { Authorization: basic } });
  if (!r.ok) throw new Bad(`Não consegui baixar o arquivo da nota (${r.status}).`, 502);
  return new Uint8Array(await r.arrayBuffer());
}

// Resposta da Focus → colunas da nota
function fromFocus(host: string, d: any) {
  const status = d?.status as string | undefined;
  const erros = Array.isArray(d?.erros) ? d.erros.map((e: any) => e.mensagem).join('; ') : '';
  return {
    status: status ?? null,
    chave_nfe: d?.chave_nfe ?? null,
    danfe_url: full(host, d?.caminho_danfe),
    xml_url: full(host, d?.caminho_xml_nota_fiscal),
    mensagem: (d?.mensagem_sefaz || d?.mensagem || erros || '').toString().slice(0, 500) || null,
  };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });

  const url = Deno.env.get('SUPABASE_URL')!;
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) return json({ error: 'sem login' }, 401);
    const userClient = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: authHeader } } });
    const { data: { user } } = await userClient.auth.getUser();
    if (!user) return json({ error: 'sem login' }, 401);

    const body = await req.json();
    const action: string = body.action;

    // ── Guardar token (só o dono da oficina) ────────────────────────────────
    if (action === 'save_token') {
      const workshopId: string = body.workshop_id;
      const token = String(body.token ?? '').trim();
      if (!workshopId || token.length < 10) throw new Bad('Informe o token da Focus NFe.');
      const { data: isOwner } = await admin.rpc('is_workshop_owner', { _workshop_id: workshopId, _user_id: user.id });
      if (!isOwner) throw new Bad('Só o dono da oficina guarda o token.', 403);
      const { data: cfg } = await admin.from('fiscal_config').select('workshop_id').eq('workshop_id', workshopId).maybeSingle();
      if (!cfg) throw new Bad('Salve primeiro os dados fiscais da loja.');
      const { error } = await admin.from('fiscal_secrets')
        .upsert({ workshop_id: workshopId, focus_token: token, updated_at: new Date().toISOString() });
      if (error) throw new Error(error.message);
      await admin.from('fiscal_config').update({ token_set: true }).eq('workshop_id', workshopId);
      return json({ ok: true });
    }

    // ── Carrega config + token da loja ──────────────────────────────────────
    const loadShop = async (workshopId: string) => {
      const { data: fc } = await admin.from('fiscal_config').select('*').eq('workshop_id', workshopId).maybeSingle();
      if (!fc) throw new Bad('A loja ainda não tem dados fiscais cadastrados.');
      const { data: sec } = await admin.from('fiscal_secrets').select('focus_token').eq('workshop_id', workshopId).maybeSingle();
      if (!sec?.focus_token) throw new Bad('Falta o token da Focus NFe nas configurações fiscais.');
      const ambiente = fc.ambiente as Ambiente;
      return { fc, token: sec.focus_token as string, ambiente, host: HOST[ambiente] };
    };
    // Autorização para baixar arquivo da Focus quando o link pedir login
    const basicFor = async (workshopId: string) => {
      const { data: sec } = await admin.from('fiscal_secrets').select('focus_token').eq('workshop_id', workshopId).maybeSingle();
      return sec?.focus_token ? `Basic ${btoa(`${sec.focus_token}:`)}` : '';
    };

    // Atualiza a nota com o que a Focus respondeu
    const applyStatus = async (emissionId: string, host: string, d: any) => {
      const f = fromFocus(host, d);
      const patch: Record<string, unknown> = { focus_response: d, updated_at: new Date().toISOString() };
      if (f.status && ['processando_autorizacao', 'autorizado', 'erro_autorizacao', 'cancelado', 'denegado'].includes(f.status)) patch.status = f.status;
      if (f.chave_nfe) patch.chave_nfe = f.chave_nfe;
      if (f.danfe_url) patch.danfe_url = f.danfe_url;
      if (f.xml_url) patch.xml_url = f.xml_url;
      if (f.mensagem) patch.mensagem = f.mensagem;
      const { data } = await admin.from('nfe_emissions').update(patch).eq('id', emissionId).select('*').single();
      return data;
    };

    // ── Emitir ──────────────────────────────────────────────────────────────
    if (action === 'emit') {
      const osId: string = body.service_order_id;
      if (!osId) throw new Bad('Informe a OS.');
      // RLS: se a OS não é de uma loja do usuário, não aparece
      const { data: os } = await userClient.from('service_orders').select('id, workshop_id, number, customer_id, discount').eq('id', osId).maybeSingle();
      if (!os) throw new Bad('OS não encontrada.', 404);

      const { fc, token, ambiente, host } = await loadShop(os.workshop_id);

      // Uma nota ativa por OS e ambiente
      const { data: existing } = await admin.from('nfe_emissions').select('id, status').eq('service_order_id', osId).eq('ambiente', ambiente)
        .in('status', ['processando_autorizacao', 'autorizado']).limit(1);
      if (existing?.length) throw new Bad(existing[0].status === 'autorizado' ? 'Esta OS já tem nota autorizada.' : 'Esta OS já tem uma nota em processamento.');

      // NF-e (modelo 55) exige destinatário; NFC-e (modelo 65, cupom) vai para consumidor não identificado
      const modelo: 'nfe' | 'nfce' = body.modelo === 'nfce' ? 'nfce' : 'nfe';
      const isNfce = modelo === 'nfce';
      let cust: any = null;
      let doc = '';
      if (!isNfce) {
        const { data: c } = await admin.from('customers').select('*').eq('id', os.customer_id).maybeSingle();
        cust = c;
        if (!cust) throw new Bad('A OS não tem cliente. A NF-e precisa do destinatário.');
        doc = digits(cust.cnpj) || digits(cust.cpf);
        if (doc.length !== 11 && doc.length !== 14) throw new Bad('Cliente sem CPF/CNPJ válido.');
        const falta = [
          !cust.full_name && 'nome', !digits(cust.cep) && 'CEP', !cust.address && 'endereço', !cust.address_number && 'número',
          !cust.neighborhood && 'bairro', !cust.city && 'cidade', !cust.state && 'UF', !cust.city_ibge && 'código IBGE da cidade',
        ].filter(Boolean);
        if (falta.length) throw new Bad(`Complete o cadastro do cliente: falta ${falta.join(', ')}.`);
      }
      // Forma de pagamento do cupom (NFC-e): 01 dinheiro, 03 crédito, 04 débito, 17 PIX, 99 outros
      const formaPg = ['01', '03', '04', '17', '99'].includes(String(body.forma_pagamento)) ? String(body.forma_pagamento) : '01';

      const { data: items } = await admin.from('service_order_items')
        .select('id, kind, description, quantity, unit_price, part_id').eq('service_order_id', osId).order('position');
      const parts = (items ?? []).filter((i) => i.kind === 'part');
      if (!parts.length) throw new Bad('A OS não tem peças. Esta nota emite só peças (serviços entram na Fase 2).');
      const laborTotal = (items ?? []).filter((i) => i.kind === 'labor').reduce((s, i) => s + i.quantity * i.unit_price, 0);

      const partIds = [...new Set(parts.map((p) => p.part_id).filter(Boolean))] as string[];
      const { data: catalog } = partIds.length
        ? await admin.from('workshop_parts').select('id, name, code, unit, ncm, cfop, csosn, origem, sale_price').in('id', partIds)
        : { data: [] as any[] };
      const byId = new Map((catalog ?? []).map((p: any) => [p.id, p]));
      const semNcm = parts.filter((p) => !p.part_id || !byId.get(p.part_id)?.ncm).map((p) => p.description);
      if (semNcm.length) throw new Bad(`Peças sem NCM no catálogo: ${semNcm.slice(0, 5).join(', ')}${semNcm.length > 5 ? '…' : ''}. Preencha o NCM em Peças.`);

      // Valor de cada peça na nota: o que a oficina ajustou na tela (body.prices); senão o valor da OS;
      // se a OS não tem valor na peça (preço embutido no serviço), o preço de balcão do catálogo.
      const overrides: Record<string, number> = body.prices && typeof body.prices === 'object' ? body.prices : {};
      const hasOverrides = Object.keys(overrides).length > 0;
      for (const p of parts) {
        const o = overrides[p.id];
        if (o !== undefined && Number.isFinite(Number(o)) && Number(o) >= 0) p.unit_price = Math.round(Number(o) * 10000) / 10000; // até 4 casas: total ÷ quantidade nem sempre fecha em centavos
        else if (!(p.unit_price > 0)) p.unit_price = money(Number((byId.get(p.part_id!) as any)?.sale_price ?? 0));
      }
      const semValor = parts.filter((p) => !(p.unit_price > 0)).map((p) => p.description);
      if (semValor.length) throw new Bad(`Peças sem valor para a nota: ${semValor.slice(0, 5).join(', ')}. Informe o valor de cada uma.`);

      // Desconto da OS repartido entre peças e serviço, só a parte das peças vai na nota.
      // Com valores ajustados à mão, o valor digitado já é o final: sem desconto extra.
      const partsGross = money(parts.reduce((s, i) => s + i.quantity * i.unit_price, 0));
      const share = partsGross + laborTotal > 0 ? partsGross / (partsGross + laborTotal) : 1;
      let discountLeft = hasOverrides ? 0 : money(Number(os.discount ?? 0) * share);
      const discountTotal = discountLeft;

      const isSimples = fc.crt === 1 || fc.crt === 2;
      const homolog = ambiente === 'homologacao';
      const pad = (n: number) => String(n).padStart(2, '0');
      const sp = new Date(Date.now() - 3 * 3600 * 1000 - 60 * 1000);
      const dataEmissao = `${sp.getUTCFullYear()}-${pad(sp.getUTCMonth() + 1)}-${pad(sp.getUTCDate())}T${pad(sp.getUTCHours())}:${pad(sp.getUTCMinutes())}:${pad(sp.getUTCSeconds())}-03:00`;

      const itens = parts.map((p, idx) => {
        const cat: any = byId.get(p.part_id!);
        const bruto = money(p.quantity * p.unit_price);
        const desc = idx === parts.length - 1 ? discountLeft : money(discountTotal * (bruto / (partsGross || 1)));
        discountLeft = money(discountLeft - desc);
        return {
          numero_item: idx + 1,
          codigo_produto: cat.code || cat.id.slice(0, 8),
          descricao: String(p.description).slice(0, 120),
          cfop: cat.cfop || fc.cfop_padrao,
          unidade_comercial: (cat.unit || 'UN').toString().toUpperCase().slice(0, 6),
          quantidade_comercial: p.quantity,
          valor_unitario_comercial: p.unit_price,
          unidade_tributavel: (cat.unit || 'UN').toString().toUpperCase().slice(0, 6),
          quantidade_tributavel: p.quantity,
          valor_unitario_tributavel: p.unit_price,
          codigo_ncm: cat.ncm,
          valor_bruto: bruto,
          ...(desc > 0 ? { valor_desconto: desc } : {}),
          icms_origem: cat.origem ?? 0,
          icms_situacao_tributaria: cat.csosn || fc.csosn_padrao,
          pis_situacao_tributaria: isSimples ? '49' : '01',
          cofins_situacao_tributaria: isSimples ? '49' : '01',
        };
      });
      const valorProdutos = money(itens.reduce((s, i) => s + i.valor_bruto, 0));
      const valorTotal = money(valorProdutos - discountTotal);

      // Numeração atômica, depois a nota é registrada antes de falar com a Focus
      const { data: num, error: numErr } = await admin.rpc(isNfce ? 'nfce_next_number' : 'nfe_next_number', { _workshop_id: os.workshop_id });
      const n = Array.isArray(num) ? num[0] : num;
      if (numErr || !n) throw new Error(numErr?.message ?? 'falha ao reservar o número da nota');
      const reference = `${modelo}-${os.workshop_id.slice(0, 8)}-${n.serie}-${n.numero}-${Date.now()}`;

      const { data: row, error: insErr } = await admin.from('nfe_emissions').insert({
        workshop_id: os.workshop_id, service_order_id: osId, reference, ambiente, serie: n.serie, numero: n.numero, modelo,
        valor_total: valorTotal, destinatario_nome: isNfce ? 'Consumidor não identificado' : cust.full_name,
        destinatario_doc: isNfce ? null : doc, created_by: user.id,
      }).select('*').single();
      if (insErr) throw new Error(insErr.message);

      // Cupom (NFC-e): sem destinatário, com a forma de pagamento. Mesmos itens e impostos da NF-e.
      const payload = isNfce ? {
        natureza_operacao: fc.natureza_operacao,
        data_emissao: dataEmissao,
        tipo_documento: 1,
        finalidade_emissao: 1,
        consumidor_final: 1,
        presenca_comprador: 1,
        local_destino: 1,
        modalidade_frete: 9,
        serie: n.serie,
        numero: n.numero,
        cnpj_emitente: fc.cnpj,
        valor_produtos: valorProdutos,
        valor_desconto: discountTotal,
        valor_total: valorTotal,
        formas_pagamento: [{ forma_pagamento: formaPg, valor_pagamento: valorTotal }],
        items: itens,
      } : {
        natureza_operacao: fc.natureza_operacao,
        data_emissao: dataEmissao,
        tipo_documento: 1,
        finalidade_emissao: 1,
        consumidor_final: 1,
        presenca_comprador: 1,
        local_destino: String(cust.state).toUpperCase() === String(fc.uf ?? '').toUpperCase() ? 1 : 2,
        modalidade_frete: 9,
        serie: n.serie,
        numero: n.numero,
        cnpj_emitente: fc.cnpj,
        ...(doc.length === 14 ? { cnpj_destinatario: doc } : { cpf_destinatario: doc }),
        nome_destinatario: homolog ? HOMOLOG_NAME : cust.full_name,
        indicador_inscricao_estadual_destinatario: 9,
        logradouro_destinatario: cust.address,
        numero_destinatario: cust.address_number,
        bairro_destinatario: cust.neighborhood,
        codigo_municipio_destinatario: cust.city_ibge,
        municipio_destinatario: cust.city,
        uf_destinatario: String(cust.state).toUpperCase(),
        cep_destinatario: digits(cust.cep),
        pais_destinatario: 'Brasil',
        ...(cust.email ? { email_destinatario: cust.email } : {}),
        valor_produtos: valorProdutos,
        valor_desconto: discountTotal,
        valor_total: valorTotal,
        itens,
      };

      const post = await focus(host, token, 'POST', `/v2/${modelo}?ref=${encodeURIComponent(reference)}`, payload);
      if (post.status >= 400 && post.status !== 422) {
        await admin.from('nfe_emissions').update({ status: 'erro_autorizacao', mensagem: fromFocus(host, post.data).mensagem ?? `Focus respondeu ${post.status}`, focus_response: post.data }).eq('id', row.id);
        throw new Bad(`A Focus recusou o envio (${post.status}): ${fromFocus(host, post.data).mensagem ?? 'confira o token e os dados'}`, 502);
      }
      if (post.status === 422) {
        const m = fromFocus(host, post.data).mensagem ?? 'dados recusados';
        await admin.from('nfe_emissions').update({ status: 'erro_autorizacao', mensagem: m, focus_response: post.data }).eq('id', row.id);
        throw new Bad(`Nota recusada: ${m}`, 422);
      }

      // Acompanha por até ~24 s; se não autorizar, a tela continua consultando
      let current = row;
      for (let i = 0; i < 8; i++) {
        await sleep(3000);
        const g = await focus(host, token, 'GET', `/v2/${modelo}/${encodeURIComponent(reference)}`);
        if (g.data) current = (await applyStatus(row.id, host, g.data)) ?? current;
        if (current.status !== 'processando_autorizacao') break;
      }
      return json({ ok: true, emission: current });
    }

    // ── Baixar o XML de uma nota ────────────────────────────────────────────
    if (action === 'download_xml') {
      const { data: em } = await userClient.from('nfe_emissions').select('*').eq('id', body.emission_id).maybeSingle();
      if (!em) throw new Bad('Nota não encontrada.', 404);
      if (!em.xml_url) throw new Bad('Esta nota não tem XML (só nota autorizada tem).');
      const xml = await baixarArquivo(em.xml_url, await basicFor(em.workshop_id));
      return bin(xml, `${notaBase(em)}.xml`);
    }

    // ── Exportar XMLs de um período (ZIP para o contador) ───────────────────
    if (action === 'export_xml') {
      const workshopId: string = body.workshop_id;
      const de = String(body.de ?? ''), ate = String(body.ate ?? '');
      if (!workshopId) throw new Bad('Informe a loja.');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(de) || !/^\d{4}-\d{2}-\d{2}$/.test(ate)) throw new Bad('Escolha a data inicial e a final.');
      if (ate < de) throw new Bad('A data final é antes da inicial.');
      const modelos = (Array.isArray(body.modelos) ? body.modelos : []).filter((m: string) => m === 'nfe' || m === 'nfce');
      if (!modelos.length) throw new Bad('Marque ao menos um tipo de nota.');

      const inicio = new Date(`${de}T00:00:00-03:00`).toISOString();
      const fim = new Date(new Date(`${ate}T00:00:00-03:00`).getTime() + 86400000).toISOString();
      // RLS: só notas das lojas do usuário. Só produção (as de teste não valem para o contador).
      const { data: ems, error: qErr } = await userClient.from('nfe_emissions').select('*')
        .eq('workshop_id', workshopId).eq('ambiente', 'producao').in('modelo', modelos)
        .in('status', ['autorizado', 'cancelado']).gte('created_at', inicio).lt('created_at', fim)
        .order('created_at').limit(1000);
      if (qErr) throw new Error(qErr.message);
      if (!ems?.length) throw new Bad('Nenhuma nota de produção nesse período.', 404);

      const basic = await basicFor(workshopId);
      const files: Record<string, Uint8Array> = {};
      const falhas = new Set<string>();
      const fila = [...ems];
      // Baixa de 5 em 5 para não sobrecarregar a Focus
      while (fila.length) {
        await Promise.all(fila.splice(0, 5).map(async (n: any) => {
          const pasta = n.modelo === 'nfce' ? 'NFC-e' : 'NF-e';
          try {
            if (n.xml_url) files[`${pasta}/${notaBase(n)}.xml`] = await baixarArquivo(n.xml_url, basic);
            const canc = full(HOST.producao, n.focus_response?.caminho_xml_cancelamento);
            if (n.status === 'cancelado' && canc) files[`${pasta}/${notaBase(n)}-cancelamento.xml`] = await baixarArquivo(canc, basic);
          } catch { falhas.add(n.id); }
        }));
      }

      // Resumo para o contador abrir no Excel (separador ; e BOM para acentos)
      const q = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const linhas = ['Modelo;Série;Número;Data de emissão;Situação;Valor (R$);Chave de acesso;Destinatário;Cupom/DANFE;Observação'];
      for (const n of ems as any[]) {
        linhas.push([
          n.modelo === 'nfce' ? 'NFC-e' : 'NF-e', n.serie, n.numero,
          new Date(n.created_at).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }),
          n.status === 'cancelado' ? 'Cancelada' : 'Autorizada',
          Number(n.valor_total).toFixed(2).replace('.', ','),
          n.chave_nfe ?? '', n.destinatario_nome ?? '', n.danfe_url ?? '',
          falhas.has(n.id) ? 'XML não baixado: pegue pela chave no portal da Sefaz' : '',
        ].map(q).join(';'));
      }
      files['resumo.csv'] = strToU8('\uFEFF' + linhas.join('\r\n'));

      return bin(zipSync(files, { level: 6 }), `XMLs-${de}_a_${ate}.zip`);
    }

    // ── Consultar / cancelar: partem de uma nota existente ──────────────────
    if (action === 'check_status' || action === 'cancel') {
      const { data: em } = await userClient.from('nfe_emissions').select('*').eq('id', body.emission_id).maybeSingle();
      if (!em) throw new Bad('Nota não encontrada.', 404);
      const { token, host } = await loadShop(em.workshop_id);
      const base = HOST[em.ambiente as Ambiente];
      if (base !== host) throw new Bad('O ambiente da loja mudou depois desta nota. Consulte no ambiente original.');

      if (action === 'check_status') {
        const g = await focus(host, token, 'GET', `/v2/${em.modelo === 'nfce' ? 'nfce' : 'nfe'}/${encodeURIComponent(em.reference)}`);
        if (g.status >= 400) throw new Bad(`Focus respondeu ${g.status}: ${fromFocus(host, g.data).mensagem ?? ''}`, 502);
        return json({ ok: true, emission: await applyStatus(em.id, host, g.data) });
      }

      const motivo = String(body.motivo ?? '').trim();
      if (em.status !== 'autorizado') throw new Bad('Só nota autorizada pode ser cancelada.');
      if (motivo.length < 15) throw new Bad('O motivo precisa ter pelo menos 15 caracteres.');
      const del = await focus(host, token, 'DELETE', `/v2/${em.modelo === 'nfce' ? 'nfce' : 'nfe'}/${encodeURIComponent(em.reference)}`, { justificativa: motivo });
      const st = del.data?.status as string | undefined;
      if (del.status >= 400 || (st && st !== 'cancelado')) {
        throw new Bad(`Cancelamento recusado: ${fromFocus(host, del.data).mensagem ?? `Focus respondeu ${del.status}`}. A Sefaz só aceita até 24 h depois da emissão.`, 422);
      }
      const { data } = await admin.from('nfe_emissions').update({
        status: 'cancelado', cancel_reason: motivo, cancelled_at: new Date().toISOString(), focus_response: del.data, updated_at: new Date().toISOString(),
      }).eq('id', em.id).select('*').single();
      return json({ ok: true, emission: data });
    }

    throw new Bad('Ação desconhecida.');
  } catch (e) {
    if (e instanceof Bad) return json({ error: e.message }, e.status);
    console.error('[fiscal-nfe]', e);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
