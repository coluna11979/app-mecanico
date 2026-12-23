// Consulta técnica: placa → carro (marca, modelo, versão, ano, cilindrada, combustível).
// Ordem, do mais barato para o mais caro:
//   1) carro já cadastrado nos clientes da oficina (grátis)
//   2) placa já consultada por qualquer oficina (cache, grátis)
//   3) serviço pago de consulta de placa (Simples API) — grava no cache
// Só oficinas com o módulo `consulta` e a ferramenta `consulta.placa` (fora do plano Gestão Completa) ligados, com teto diário de consultas pagas por oficina.
// A chave fica em app_settings.plate_api_token (Admin → Configurações), nunca no navegador.
// O cache guarda só o que a oficina usa (nada de tabela FIPE, preços ou ficha técnica de fábrica).
import { createClient } from 'jsr:@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const PROVIDER_URL = 'https://api.simplesapi.com.br/v1/vehicle/plate';
const DAILY_PAID_LIMIT = 150;
const NOT_FOUND_TTL_DAYS = 30;
const PLATE_RE = /^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/;

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const int = (v: unknown) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.round(n) : null; };

/** Potência em cv: a API manda um valor por combustível (gasolina/etanol) ou um número só; fica o da gasolina */
const powerCv = (v: unknown): number | null => {
  if (v && typeof v === 'object') { const o = v as Record<string, unknown>; return int(o.gasolina) ?? int(o.etanol) ?? int(o.diesel); }
  return int(v);
};

type Car = { make: string | null; model: string | null; version: string | null; year: number | null; fuel: string | null; engine_cc: number | null; color: string | null; power_cv: number | null };

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const authHeader = req.headers.get('Authorization');
  if (!authHeader) return json({ error: 'no auth' }, 401);

  const url = Deno.env.get('SUPABASE_URL')!;
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const userClient = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: authHeader } } });
  const { data: { user } } = await userClient.auth.getUser();
  if (!user) return json({ error: 'unauthorized' }, 401);

  const body = await req.json().catch(() => ({}));
  const workshopId = str(body.workshop_id);
  const plate = String(body.plate ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!workshopId) return json({ error: 'workshop_id obrigatório' }, 400);
  if (!PLATE_RE.test(plate)) return json({ status: 'invalid' });

  // Com o token do usuário: a própria RLS diz se ele enxerga os módulos desta oficina
  const { data: mods } = await userClient.from('workshop_modules')
    .select('enabled_modules, disabled_modules').eq('workshop_id', workshopId).maybeSingle();
  if (!mods) return json({ error: 'forbidden' }, 403);
  if (!(mods.enabled_modules ?? []).includes('consulta') || (mods.disabled_modules ?? []).includes('consulta')) {
    return json({ error: 'Módulo Consulta técnica não está ligado para esta oficina.' }, 403);
  }

  if ((mods.disabled_modules ?? []).includes('consulta.placa')) {
    return json({ error: 'A consulta de placa não faz parte do plano desta oficina.' }, 403);
  }

  // 1) Carro de cliente desta oficina (também pela RLS do usuário)
  const { data: own } = await userClient.from('vehicles')
    .select('id, plate, make, model, year, color, tech_vehicle_id').eq('workshop_id', workshopId).eq('plate', plate).limit(1).maybeSingle();
  if (own) {
    return json({
      status: 'found', source: 'cliente', plate, vehicle_id: own.id, tech_vehicle_id: own.tech_vehicle_id,
      car: { make: own.make, model: own.model, version: null, year: own.year, fuel: null, engine_cc: null, color: own.color ?? null, power_cv: null } as Car,
    });
  }

  // 2) Cache
  const { data: hit } = await admin.from('tech_plate_cache').select('*').eq('plate', plate).maybeSingle();
  if (hit?.found) {
    return json({ status: 'found', source: 'cache', plate,
      car: { make: hit.make, model: hit.model, version: hit.version, year: hit.model_year ?? hit.year, fuel: hit.fuel, engine_cc: hit.engine_cc, color: hit.color ?? null, power_cv: hit.power_cv ?? null } as Car });
  }
  if (hit && Date.now() - new Date(hit.created_at).getTime() < NOT_FOUND_TTL_DAYS * 86400e3) return json({ status: 'not_found', plate });

  // Só o grátis: quem chama pergunta antes de gastar uma consulta paga
  if (body.free_only === true) return json({ status: 'paid_needed', plate });

  // 3) Serviço pago
  const { data: setting } = await admin.from('app_settings').select('value').eq('key', 'plate_api_token').maybeSingle();
  const token = setting?.value?.trim();
  if (!token) return json({ status: 'not_configured', plate });

  const since = new Date(Date.now() - 86400e3).toISOString();
  const { count } = await admin.from('tech_plate_cache').select('plate', { count: 'exact', head: true })
    .eq('workshop_id', workshopId).gte('created_at', since);
  if ((count ?? 0) >= DAILY_PAID_LIMIT) return json({ status: 'limit', plate });

  let res: Response;
  try {
    res = await fetch(PROVIDER_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ plate }),
      signal: AbortSignal.timeout(20000),
    });
  } catch (e) {
    console.error('tech-plate-lookup fetch', (e as Error).message);
    return json({ status: 'unavailable', plate });
  }
  const data = await res.json().catch(() => null);
  // Cada chamada ao serviço pago fica registrada com quem pediu (painel Admin → Consumo)
  const { error: logErr } = await admin.from('ai_usage_log').insert({
    workshop_id: workshopId, feature: 'placa_simples', model: 'simplesapi', created_by: user.id,
    ok: res.ok || res.status === 404, error: res.ok || res.status === 404 ? null : `HTTP ${res.status}`,
  });
  if (logErr) console.error('tech-plate-lookup log', logErr.message);
  if (res.status === 404) {
    await admin.from('tech_plate_cache').upsert({ plate, found: false, workshop_id: workshopId, raw: null, created_at: new Date().toISOString() });
    return json({ status: 'not_found', plate });
  }
  const info = data?.vehicle_info;
  if (!res.ok || !info || !str(info.model)) {
    console.error('tech-plate-lookup provider', res.status, JSON.stringify(data)?.slice(0, 300));
    return json({ status: 'unavailable', plate });
  }

  const row = {
    plate, found: true, make: str(info.brand), model: str(info.model), version: str(info.version),
    year: int(info.year), model_year: int(info.model_year), fuel: str(info.fuel), engine_cc: int(info.engine_cc),
    color: str(info.color), power_cv: powerCv(data?.fipe?.specs?.power_cv),
    // Só o que a oficina usa, nas colunas acima. O resto da resposta da API (tabela FIPE, preços, pesos…) é descartado.
    raw: null,
    workshop_id: workshopId, created_at: new Date().toISOString(),
  };
  const { error } = await admin.from('tech_plate_cache').upsert(row);
  if (error) console.error('tech-plate-lookup cache', error.message);
  return json({ status: 'found', source: 'servico', plate,
    car: { make: row.make, model: row.model, version: row.version, year: row.model_year ?? row.year, fuel: row.fuel, engine_cc: row.engine_cc, color: row.color, power_cv: row.power_cv } as Car });
});
