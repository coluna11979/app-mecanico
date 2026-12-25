import { Check, Search, Star, User, X } from 'lucide-react';
import CarFields from './CarFields';
import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '@/lib/supabase';
import { toast } from '@/components/ui/Toast';
import LicensePlate from './LicensePlate';
import { fmtDur, fmtPhone } from './osHelpers';
import { useServiceCategories } from '@/lib/serviceCategories';
import { teamPerformance, type PerfOs, type ServiceType } from '@/lib/teamPerformance';
import { fetchAll } from '@/lib/fetchAll';
import { findDuplicatesRemote } from '@/components/customers/CustomerForm';
import { maskPhone } from '@/lib/customers';
import { lookupPlate } from '@/lib/techCatalog';
import { carFromPlate, engineNote, ENGINE_OPTIONS } from '@/lib/plateToCar';
import { useFeature } from '@/lib/modules';
import type { Customer, ServiceRecommendation, Vehicle, WorkshopMechanic } from '@/types/database';

type CustomerWithVehicles = Customer & { vehicles: Vehicle[] };
type Match = { customer: Customer; vehicle: Vehicle | null };


const plateNorm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
const digits = (s: string) => s.replace(/\D/g, '');
/** Parece placa (antiga AAA1234 ou Mercosul AAA1A23), mesmo incompleta */
/** Placa completa (antiga ou Mercosul): só então consulta os dados do carro */
const PLATE_FULL = /^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/;
const PLATE_WARN: Record<string, string> = {
  not_found: 'Placa não encontrada. Preencha o carro abaixo.',
  not_configured: 'Busca por placa ainda não ativada. Preencha o carro abaixo.',
  limit: 'Limite diário de consultas por placa atingido. Preencha o carro abaixo.',
  unavailable: 'Consulta de placa fora do ar agora. Preencha o carro abaixo.',
};
const looksLikePlate = (s: string) => /^[A-Z]{3}[0-9][A-Z0-9]?[0-9]{0,2}$/.test(plateNorm(s));

export interface NewOsPreset {
  title?: string;
  /** Vários serviços já escolhidos (ex.: recomendações do cliente) */
  titles?: string[];
  category?: string;
  free?: boolean;       // check-up gratuito
  schedule?: boolean;   // abrir já em "Agendar"
  when?: string;        // data/hora do agendamento já escolhida (AAAA-MM-DDTHH:mm), ex.: clicou no horário da Agenda
  mechanicId?: string;  // responsável já escolhido
  customerId?: string;  // abrir com o cliente já escolhido (ex.: vindo da ficha do cliente)
  vehicleId?: string | null;
}

interface Props {
  workshopId: string;
  preset?: NewOsPreset;
  onClose: () => void;
  /** isCheckup = OS de check-up para fazer agora (não agendada) → quem chamou pode abrir o checklist */
  onCreated: (osId: string, number: number | null, isCheckup: boolean) => void;
  /** Abre o cadastro de colaboradores (aba Equipe) */
  onManageTeam?: () => void;
}

/**
 * Abertura rápida de OS, do jeito do balcão:
 * 1. o carro (clientes recentes ou busca por placa/nome/telefone; novo é cadastrado na hora)
 * 2. os serviços (vários) e o relato do cliente
 * 3. quem executa (equipe da oficina ou mecânico da plataforma), KM e quando.
 * Cada serviço escolhido entra como item da OS; os valores são lançados na página da OS.
 */
export default function NewOsModal({ workshopId, preset, onClose, onCreated, onManageTeam }: Props) {
  const nav = useNavigate();
  // Categorias da oficina (as mesmas em todas as lojas do dono) — um toque adiciona
  const catList = useServiceCategories(workshopId);
  const QUICK_SERVICES: { label: string; category: string }[] = catList.names
    .filter(c => c !== 'Check-up' && c !== 'Outro')
    .map(c => ({ label: c, category: c }));

  // 1. Carro / cliente
  const [query, setQuery]       = useState('');
  const [results, setResults]   = useState<Match[]>([]);
  const [recent, setRecent]     = useState<Match[]>([]);
  const [searching, setSearching] = useState(false);
  const [picked, setPicked]     = useState<Match | null>(null);
  const [newCar, setNewCar]     = useState(false);   // cadastrar carro (e cliente, se não houver)
  const [dups, setDups]         = useState<{ id: string; full_name: string; reason: string }[]>([]);
  const [ignoreDups, setIgnoreDups] = useState(false);
  const [car, setCar]           = useState({ plate: '', make: '', model: '', year: '' });
  const [person, setPerson]     = useState({ name: '', phone: '' });
  // Dados do carro trazidos pela placa (módulo Consulta técnica): marca, modelo, ano e motor
  // Motor e combustível da placa → Obs. técnicas do carro ("Motor 1.8 · Flex"). Nem toda placa traz a
  // cilindrada: nesse caso o lojista escolhe o motor (needEngine).
  const [plateEngine, setPlateEngine] = useState('');
  const [plateFuel, setPlateFuel] = useState('');
  const [platePower, setPlatePower] = useState('');
  const [plateColor, setPlateColor] = useState('');
  const [needEngine, setNeedEngine] = useState(false);
  const [plateInfo, setPlateInfo] = useState<{ kind: 'busy' | 'ok' | 'warn'; text: string } | null>(null);
  const lookedPlate = useRef('');
  const canPlate = useFeature()('consulta.placa');
  const [recs, setRecs]         = useState<ServiceRecommendation[]>([]);
  const [lastKm, setLastKm]     = useState<number | null>(null);

  // 2. Serviços (vários)
  const [services, setServices] = useState<string[]>(() => preset?.titles?.length ? preset.titles : preset?.title ? [preset.title] : []);
  const [category, setCategory] = useState(preset?.category ?? '');
  const [custom, setCustom]     = useState('');
  const [report, setReport]     = useState('');

  // 3. Execução
  const [mechs, setMechs]       = useState<WorkshopMechanic[]>([]);
  const [mechId, setMechId]     = useState(preset?.mechanicId ?? '');
  const [platform, setPlatform] = useState(false); // mecânico de fora, chamado pela plataforma
  const [km, setKm]             = useState('');
  /** Média de km que o carro roda por mês (vai para o cadastro do carro; avisa da próxima troca) */
  const [monthlyKm, setMonthlyKm] = useState('');
  const [schedule, setSchedule] = useState(!!preset?.schedule);
  const [when, setWhen]         = useState(preset?.when ?? '');
  const [saving, setSaving]     = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => { searchRef.current?.focus(); }, []);

  // Histórico de 12 meses → quem tem mais habilidade em cada tipo de serviço
  const [history, setHistory] = useState<PerfOs[]>([]);
  useEffect(() => {
    const since = new Date(); since.setFullYear(since.getFullYear() - 1);
    fetchAll((a, b) => supabase.from('service_orders')
      .select('id, number, title, status, quote_status, category, labor_cost, created_at, started_at, completed_at, estimated_hours, workshop_mechanic_id, rework_of_id, rework_cause, rework_mechanic_id, pauses:service_order_pauses(started_at, ended_at, reason)')
      .eq('workshop_id', workshopId).gte('created_at', since.toISOString()).order('id').range(a, b))
      .then(({ data }) => setHistory(data as unknown as PerfOs[]));
  }, [workshopId]);
  const skillByType = useMemo(() => {
    if (!history.length || !mechs.length) return new Map<string, ServiceType>();
    const to = new Date(); to.setDate(to.getDate() + 1);
    const from = new Date(); from.setFullYear(from.getFullYear() - 1);
    const { serviceTypes } = teamPerformance(history, mechs.map(m => ({ id: m.id, name: m.name, active: true })), { from, to });
    return new Map(serviceTypes.map(t => [t.category, t]));
  }, [history, mechs]);
  const skill = category ? skillByType.get(category) : undefined;
  const suggested = skill?.mechanics.find(x => x.count >= 2 && mechs.some(m => m.id === x.id)) ?? null;

  useEffect(() => {
    supabase.from('workshop_mechanics').select('*').eq('workshop_id', workshopId).eq('active', true).order('name')
      .then(({ data }) => setMechs((data as WorkshopMechanic[]) ?? []));
    // Clientes recentes (últimas OS), para escolher sem digitar
    supabase.from('service_orders').select('created_at, customer:customers(*), vehicle:vehicles(*)')
      .eq('workshop_id', workshopId).not('customer_id', 'is', null)
      .order('created_at', { ascending: false }).limit(40)
      .then(({ data }) => {
        const seen = new Set<string>();
        const list: Match[] = [];
        for (const o of (data ?? []) as unknown as { customer: Customer | null; vehicle: Vehicle | null }[]) {
          if (!o.customer) continue;
          const key = `${o.customer.id}-${o.vehicle?.id ?? 'x'}`;
          if (seen.has(key)) continue;
          seen.add(key);
          list.push({ customer: o.customer, vehicle: o.vehicle });
          if (list.length >= 6) break;
        }
        setRecent(list);
      });
  }, [workshopId]);

  // Veio com cliente/carro definidos (ficha do cliente): já deixa escolhido
  useEffect(() => {
    if (!preset?.customerId) return;
    let alive = true;
    supabase.from('customers').select('*, vehicles(*)').eq('id', preset.customerId).maybeSingle()
      .then(({ data }) => {
        if (!alive || !data) return;
        const { vehicles, ...customer } = data as CustomerWithVehicles;
        const vehicle = vehicles?.find(v => v.id === preset.vehicleId) ?? (vehicles?.length === 1 ? vehicles[0] : null);
        choose({ customer, vehicle });
      });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset?.customerId, preset?.vehicleId]);

  // Busca por placa, nome ou telefone (com pequena espera enquanto digita)
  useEffect(() => {
    if (picked) return;
    const q = query.trim();
    if (q.length < 2) { setResults([]); return; }
    let alive = true;
    const t = setTimeout(async () => {
      setSearching(true);
      const found: Match[] = [];
      const seen = new Set<string>();
      const plate = plateNorm(q);
      if (plate.length >= 3 && /[A-Z]/.test(plate) && /[0-9]/.test(plate)) {
        const { data } = await supabase.from('vehicles').select('*, customer:customers(*)')
          .eq('workshop_id', workshopId).ilike('plate', `%${plate}%`).limit(6);
        for (const v of (data ?? []) as (Vehicle & { customer: Customer | null })[]) {
          if (!v.customer) continue;
          found.push({ customer: v.customer, vehicle: v }); seen.add(v.id);
        }
      }
      const tel = digits(q);
      const filter = tel.length >= 4 && tel.length === q.replace(/[\s()-]/g, '').length
        ? `phone.ilike.%${tel.slice(-8)}%`
        : `full_name.ilike.%${q.replace(/[,()%]/g, ' ').trim()}%`;
      const { data: cs } = await supabase.from('customers').select('*, vehicles(*)')
        .eq('workshop_id', workshopId).or(filter).limit(6);
      for (const c of (cs ?? []) as CustomerWithVehicles[]) {
        const { vehicles, ...customer } = c;
        if (!vehicles?.length) { found.push({ customer, vehicle: null }); continue; }
        for (const v of vehicles) if (!seen.has(v.id)) { found.push({ customer, vehicle: v }); seen.add(v.id); }
      }
      if (!alive) return;
      setResults(found.slice(0, 8));
      setSearching(false);
    }, 300);
    return () => { alive = false; clearTimeout(t); };
  }, [query, picked, workshopId]);

  // Placa completa no cadastro do carro → preenche marca, modelo, ano e cor (uma consulta por placa digitada)
  useEffect(() => {
    const p = plateNorm(car.plate);
    if (!PLATE_FULL.test(p)) { lookedPlate.current = ''; setPlateInfo(null); setPlateEngine(''); setPlateFuel(''); setPlatePower(''); setPlateColor(''); setNeedEngine(false); return; }
    if (!newCar || !canPlate || lookedPlate.current === p) return;
    lookedPlate.current = p;
    setPlateInfo({ kind: 'busy', text: 'Buscando os dados da placa…' });
    lookupPlate(workshopId, p).then(r => {
      if (lookedPlate.current !== p) return; // a placa mudou enquanto buscava
      if (r.status !== 'found') {
        setPlateInfo(PLATE_WARN[r.status] ? { kind: 'warn', text: PLATE_WARN[r.status] } : null);
        return;
      }
      const c = carFromPlate(r.car);
      setCar(prev => (plateNorm(prev.plate) === p ? { ...prev, make: c.make, model: c.model, year: c.year } : prev));
      setPlateEngine(c.engine); setPlateFuel(c.fuel); setPlatePower(c.power); setPlateColor(c.color); setNeedEngine(!c.engine);
      const details = [c.engine, c.power, c.fuel, c.color].filter(Boolean).join(' · ');
      setPlateInfo({ kind: 'ok', text: `Dados da placa preenchidos${details ? ` (${details})` : ''}. Confira antes de abrir a OS.` });
    });
  }, [car.plate, newCar, canPlate, workshopId]);

  // Ao escolher o carro: recomendações pendentes e último KM
  useEffect(() => {
    if (!picked) { setRecs([]); setLastKm(null); setMonthlyKm(''); return; }
    setMonthlyKm(picked.vehicle?.monthly_km ? String(picked.vehicle.monthly_km) : '');
    supabase.from('service_recommendations').select('*')
      .eq('customer_id', picked.customer.id).eq('status', 'pending').order('recommended_at', { ascending: false })
      .then(({ data }) => setRecs((data as ServiceRecommendation[]) ?? []));
    if (picked.vehicle) {
      supabase.from('service_orders').select('km_reading').eq('vehicle_id', picked.vehicle.id)
        .not('km_reading', 'is', null).order('created_at', { ascending: false }).limit(1)
        .then(({ data }) => setLastKm((data?.[0] as { km_reading: number } | undefined)?.km_reading ?? null));
    }
  }, [picked]);

  function choose(p: Match) {
    setPicked(p);
    setNewCar(!p.vehicle); // cliente sem carro cadastrado → já abre o cadastro do carro
    setCar({ plate: '', make: '', model: '', year: '' });
  }

  /** Troca o cadastro novo pelo cliente que já existe (e o carro da mesma placa, se houver) */
  async function pickExisting(customerId: string) {
    const { data } = await supabase.from('customers').select('*, vehicles(*)').eq('id', customerId).maybeSingle();
    if (!data) return;
    const { vehicles, ...customer } = data as CustomerWithVehicles;
    const plate = plateNorm(car.plate);
    const vehicle = vehicles?.find(v => plateNorm(v.plate) === plate) ?? null;
    setDups([]); setIgnoreDups(false);
    setPicked({ customer, vehicle: vehicle ?? vehicles?.[0] ?? null });
    setNewCar(!vehicle && !!plate);          // placa nova para esse cliente → continua cadastrando só o carro
    if (vehicle) setCar({ plate: '', make: '', model: '', year: '' });
    toast.success(`Usando o cadastro de ${customer.full_name.split('')[0]}`);
  }

  function startNew() {
    const q = query.trim();
    setPicked(null);
    setNewCar(true);
    setCar({ plate: looksLikePlate(q) ? plateNorm(q) : '', make: '', model: '', year: '' });
    const onlyDigits = digits(q);
    setPerson({
      name:  !looksLikePlate(q) && onlyDigits.length < 4 ? q : '',
      phone: onlyDigits.length >= 8 && !looksLikePlate(q) ? q : '',
    });
  }

  function reset() {
    setPicked(null); setNewCar(false); setResults([]); setQuery('');
    setTimeout(() => searchRef.current?.focus(), 0);
  }

  function toggleService(label: string, cat?: string) {
    setServices(list => {
      const has = list.includes(label);
      const next = has ? list.filter(s => s !== label) : [...list, label];
      if (!has && cat && !category) setCategory(cat);
      if (has && next.length === 0) setCategory('');
      return next;
    });
  }
  function addCustom() {
    const v = custom.trim();
    if (!v) return;
    if (!services.includes(v)) setServices(s => [...s, v]);
    setCustom('');
  }
  function addRecommendation(r: ServiceRecommendation) {
    if (!services.includes(r.description)) setServices(s => [...s, r.description]);
  }

  const hasCustomer = !!picked || (newCar && person.name.trim().length > 0);
  const carOk = !newCar || !car.plate.trim() || (car.make.trim() && car.model.trim());
  const allServices = custom.trim() && !services.includes(custom.trim()) ? [...services, custom.trim()] : services;
  // Serviço é opcional na abertura: muita gente marcava qualquer um só para abrir. Os serviços entram depois, pelo catálogo da OS
  const canSave = hasCustomer && !!carOk && (!schedule || !!when);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!hasCustomer) { toast.error('Escolha ou cadastre o cliente'); return; }
    if (!carOk) { toast.error('Informe marca e modelo do carro'); return; }
    if (schedule && !when) { toast.error('Escolha a data do agendamento'); return; }

    setSaving(true);
    try {
      // Cadastro repetido? (mesmo telefone ou placa de alguém que já existe)
      if (!ignoreDups && newCar) {
        const found = await findDuplicatesRemote(workshopId,
          { phone: picked ? '' : person.phone, plate: car.plate }, picked?.customer.id);
        if (found.length) { setDups(found); setSaving(false); return; }
      }

      // Cliente
      let customerId = picked?.customer.id ?? null;
      if (!customerId) {
        const { data, error } = await supabase.from('customers').insert({
          workshop_id: workshopId, full_name: person.name.trim(), phone: person.phone.trim() || null,
        }).select('id').single();
        if (error) throw error;
        customerId = data.id;
      }

      // Veículo
      const monthlyKmNum = monthlyKm ? Math.min(20000, parseInt(digits(monthlyKm), 10) || 0) || null : null;
      let vehicleId = newCar ? null : picked?.vehicle?.id ?? null;
      if (newCar && (car.plate.trim() || car.make.trim())) {
        const { data, error } = await supabase.from('vehicles').insert({
          workshop_id: workshopId, customer_id: customerId,
          plate: plateNorm(car.plate) || 'S/P',
          make: car.make.trim() || 'Não informado',
          model: car.model.trim() || 'Não informado',
          year: car.year ? parseInt(car.year, 10) || null : null,
          ...(engineNote(plateEngine, plateFuel, platePower) ? { notes: engineNote(plateEngine, plateFuel, platePower) } : {}),
          ...(plateColor ? { color: plateColor } : {}),
          ...(monthlyKmNum ? { monthly_km: monthlyKmNum } : {}),
        }).select('id').single();
        if (error) throw error;
        vehicleId = data.id;
      }

      // Carro já cadastrado: guarda a média de km/mês (não trava a OS se não salvar)
      if (vehicleId && !newCar && monthlyKmNum && monthlyKmNum !== picked?.vehicle?.monthly_km) {
        await supabase.from('vehicles').update({ monthly_km: monthlyKmNum }).eq('id', vehicleId);
      }

      // OS
      const { data: os, error } = await supabase.from('service_orders').insert({
        workshop_id: workshopId,
        customer_id: customerId,
        vehicle_id: vehicleId,
        title: allServices.join(' + ') || report.trim().slice(0, 80) || 'Serviço a definir',
        category: category || null,
        description: report.trim() || null,
        km_reading: km ? parseInt(digits(km), 10) || null : null,
        scheduled_at: schedule && when ? new Date(when).toISOString() : null,
        workshop_mechanic_id: platform ? null : mechId || null,
        executor: platform ? 'platform' : mechId ? 'workshop' : null,
        status: 'open',
        price: 0,
      }).select('id, number').single();
      if (error) throw error;

      // Cada serviço vira um item (valor preenchido depois, na página da OS)
      if (allServices.length) {
        const { error: itErr } = await supabase.from('service_order_items').insert(allServices.map((s, i) => ({
          service_order_id: os.id, workshop_id: workshopId, kind: 'labor',
          description: s, quantity: 1, unit_price: 0, position: i,
        })));
        if (itErr) console.warn('[NewOsModal] itens não criados:', itErr.message);
      }

      if (platform) toast.info('Lance os valores dos serviços e toque em "Chamar mecânico" no Caixa — os serviços já vão preenchidos.');

      const isCheckup = !(schedule && when)
        && (category === 'Check-up' || allServices.some(s => /check-?up/i.test(s)));
      onCreated(os.id, os.number, isCheckup);
    } catch (err: any) {
      console.error('[NewOsModal] erro:', err);
      toast.error('Não foi possível abrir a OS: ' + (err?.message ?? 'erro'));
      setSaving(false);
    }
  }

  const MatchRow = ({ r }: { r: Match }) => (
    <button type="button" onClick={() => choose(r)}
      className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-ofc-primary-soft transition">
      {r.vehicle ? <LicensePlate plate={r.vehicle.plate} size="sm" /> : <span className="w-[70px] grid place-items-center text-ofc-text-3"><User className="w-6 h-6" aria-hidden /></span>}
      <div className="min-w-0 flex-1">
        <div className="font-semibold text-sm text-ofc-text truncate">
          {r.vehicle ? `${r.vehicle.make} ${r.vehicle.model}` : 'Sem carro cadastrado'}
        </div>
        <div className="text-xs text-ofc-text-3 truncate">{r.customer.full_name}{r.customer.phone ? ` · ${fmtPhone(r.customer.phone)}` : ''}</div>
      </div>
      <span className="text-xs font-semibold text-ofc-info shrink-0">Escolher</span>
    </button>
  );

  const q = query.trim();

  return (
    <div className="fixed inset-0 bg-ofc-navy/60 z-50 flex items-end sm:items-center justify-center sm:p-4" onClick={onClose}>
      <form onSubmit={save} onClick={e => e.stopPropagation()}
        className="bg-ofc-surface w-full sm:max-w-xl rounded-t-3xl sm:rounded-ofc-card max-h-[94vh] flex flex-col shadow-ofc-pop">
        <div className="px-6 pt-5 pb-3 border-b border-ofc-line flex items-center justify-between">
          <div>
            <h2 className="text-xl font-bold">{preset?.free ? 'Check-up gratuito' : 'Nova OS'}</h2>
            <p className="text-xs text-ofc-text-3">Os valores você lança em seguida, na página da OS.</p>
          </div>
          <button type="button" onClick={onClose} className="text-ofc-text-3 hover:text-ofc-text-2 text-xl"><X className="w-4 h-4" aria-hidden /></button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {/* ── 1. Cliente e carro ── */}
          <section>
            <div className="text-sm font-bold text-ofc-text mb-2">1. Cliente e carro</div>

            {!picked && !newCar && (
              <>
                <div className="relative">
                  <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-ofc-text-3"><Search className="w-4 h-4" aria-hidden /></span>
                  <input ref={searchRef} className="input !pl-10 text-base" value={query} onChange={e => setQuery(e.target.value)}
                    placeholder="Buscar por placa, nome ou telefone" autoComplete="off" />
                </div>

                <div className="mt-2 border border-ofc-line rounded-ofc overflow-hidden divide-y divide-ofc-line">
                  {q.length < 2 ? (
                    <>
                      {recent.length > 0 && (
                        <div className="px-4 pt-2.5 pb-1 text-[10px] font-bold text-ofc-text-3 uppercase tracking-widest bg-ofc-muted/60">Clientes recentes</div>
                      )}
                      {recent.map(r => <MatchRow key={`${r.customer.id}-${r.vehicle?.id ?? 'x'}`} r={r} />)}
                    </>
                  ) : (
                    <>
                      {searching && results.length === 0 && <div className="px-4 py-3 text-sm text-ofc-text-3">Buscando…</div>}
                      {!searching && results.length === 0 && <div className="px-4 py-3 text-sm text-ofc-text-3">Nenhum cliente encontrado.</div>}
                      {results.map(r => <MatchRow key={`${r.customer.id}-${r.vehicle?.id ?? 'x'}`} r={r} />)}
                    </>
                  )}
                  <button type="button" onClick={startNew}
                    className="w-full px-4 py-3 text-left text-sm font-semibold text-ofc-info hover:bg-ofc-primary-soft transition">
                    Cliente novo{looksLikePlate(query) ? ` — cadastrar a placa ${plateNorm(query)}` : ' — cadastrar agora'}
                  </button>
                </div>
              </>
            )}

            {/* Selecionado */}
            {picked && (
              <div className="border-2 border-ofc-success/30 bg-ofc-success-soft rounded-ofc p-3">
                <div className="flex items-center gap-3">
                  {picked.vehicle && !newCar ? <LicensePlate plate={picked.vehicle.plate} size="sm" /> : <span className="grid place-items-center text-ofc-text-3"><User className="w-6 h-6" aria-hidden /></span>}
                  <div className="min-w-0 flex-1">
                    {picked.vehicle && !newCar && <div className="font-semibold text-sm">{picked.vehicle.make} {picked.vehicle.model}{picked.vehicle.year ? ` · ${picked.vehicle.year}` : ''}</div>}
                    <div className="text-xs text-ofc-text-2">{picked.customer.full_name}{picked.customer.phone ? ` · ${fmtPhone(picked.customer.phone)}` : ''}</div>
                    {lastKm != null && !newCar && <div className="text-[11px] text-ofc-text-3">Último KM registrado: {lastKm.toLocaleString('pt-BR')}</div>}
                  </div>
                  <button type="button" onClick={reset} className="text-xs text-ofc-text-3 hover:text-ofc-text font-semibold">Trocar</button>
                </div>
                {!newCar && (
                  <button type="button" onClick={() => setNewCar(true)} className="mt-2 text-xs text-ofc-info font-semibold hover:underline">
                    + Outro carro deste cliente
                  </button>
                )}
              </div>
            )}

            {/* Cadastro rápido: carro (e cliente, se novo) */}
            {newCar && (
              <div className="mt-3 bg-ofc-muted/60 rounded-ofc p-4 space-y-3">
                {!picked && (
                  <>
                    <div className="text-[10px] font-bold text-ofc-text-3 uppercase tracking-widest">Cliente</div>
                    <div className="grid grid-cols-2 gap-2">
                      <input className="input !py-2" placeholder="Nome *" value={person.name}
                        onChange={e => setPerson(p => ({ ...p, name: e.target.value }))} />
                      <input className="input !py-2" placeholder="Telefone / WhatsApp" inputMode="tel" value={person.phone}
                        onChange={e => { setPerson(p => ({ ...p, phone: maskPhone(e.target.value) })); setDups([]); setIgnoreDups(false); }} />
                    </div>
                  </>
                )}
                <div className="text-[10px] font-bold text-ofc-text-3 uppercase tracking-widest pt-1">Carro</div>
                <input className="input !py-2 uppercase font-mono" placeholder="Placa" value={car.plate}
                  onChange={e => { setCar(c => ({ ...c, plate: e.target.value.toUpperCase() })); setDups([]); setIgnoreDups(false); }} />
                {plateInfo && (
                  <p className={`text-xs ${plateInfo.kind === 'warn' ? 'text-ofc-warning' : plateInfo.kind === 'ok' ? 'text-ofc-success' : 'text-ofc-text-3'}`}>
                    {plateInfo.text}
                  </p>
                )}
                <CarFields value={car} onChange={v => setCar(c => ({ ...c, ...v }))} />
                {needEngine && (
                  <select className="input !py-2" value={plateEngine} onChange={e => setPlateEngine(e.target.value)} aria-label="Motor">
                    <option value="">Motor (a placa não informou)…</option>
                    {ENGINE_OPTIONS.map(m => <option key={m} value={m}>{m}</option>)}
                  </select>
                )}
                {dups.length > 0 && !ignoreDups && (
                  <div className="bg-ofc-warning-soft border border-ofc-warning/30 rounded-ofc p-3 text-sm space-y-2">
                    <div className="font-semibold text-ofc-warning">Esse cliente parece já estar cadastrado:</div>
                    {dups.map(d => (
                      <div key={d.id} className="flex flex-wrap items-center justify-between gap-2">
                        <span><strong>{d.full_name}</strong> <span className="text-xs text-ofc-text-2">· {d.reason}</span></span>
                        <button type="button" onClick={() => pickExisting(d.id)}
                          className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-ofc-success text-white hover:bg-ofc-success">Usar este cliente</button>
                      </div>
                    ))}
                    <button type="button" onClick={() => { setIgnoreDups(true); setDups([]); }} className="text-xs text-ofc-text-2 hover:underline">
                      Não é a mesma pessoa — cadastrar assim mesmo
                    </button>
                  </div>
                )}
                {!picked && (
                  <button type="button" onClick={reset} className="text-xs text-ofc-text-3 hover:underline">← Voltar e escolher um cliente cadastrado</button>
                )}
              </div>
            )}
            {/* KM do carro: hoje e quanto roda por mês (a média avisa da próxima troca) */}
            {(picked || newCar) && (
              <div className="mt-3">
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="label">KM hoje</label>
                    <input className="input" inputMode="numeric" value={km} onChange={e => setKm(e.target.value)}
                      placeholder={lastKm != null && !newCar ? `último: ${lastKm.toLocaleString('pt-BR')}` : 'Ex.: 85000'} />
                  </div>
                  <div>
                    <label className="label">Média de km por mês</label>
                    <input className="input" inputMode="numeric" value={monthlyKm} onChange={e => setMonthlyKm(digits(e.target.value).slice(0, 5))}
                      placeholder="Ex.: 1000" />
                  </div>
                </div>
                <p className="mt-1.5 text-[11px] text-ofc-text-3">Com a média, o sistema avisa quando o carro estiver perto da próxima troca de óleo.</p>
              </div>
            )}
          </section>

          {/* ── 2. Serviços ── */}
          <section>
            <div className="text-sm font-bold text-ofc-text">2. Quais serviços? <span className="font-medium text-ofc-text-3">(opcional)</span></div>
            <div className="text-xs text-ofc-text-3 mb-2">Se ainda não sabe, deixe em branco: ao abrir a OS você escolhe o serviço e as peças pelo catálogo.</div>

            {recs.length > 0 && (
              <div className="mb-3 bg-ofc-warning-soft border border-ofc-warning/30 rounded-ofc p-3">
                <div className="text-[11px] font-bold text-ofc-warning mb-1.5">Recomendado anteriormente para este cliente</div>
                <div className="flex flex-wrap gap-1.5">
                  {recs.map(r => (
                    <button type="button" key={r.id} onClick={() => addRecommendation(r)} disabled={services.includes(r.description)}
                      className="text-xs px-3 py-1.5 rounded-full border border-ofc-warning/30 bg-ofc-surface text-ofc-warning hover:bg-ofc-warning-soft disabled:opacity-50">
                      {services.includes(r.description) ? <Check className="inline w-3 h-3 mr-1" aria-hidden /> : '+ '}{r.description}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="flex flex-wrap gap-1.5 mb-2">
              {QUICK_SERVICES.map(s => {
                const on = services.includes(s.label);
                return (
                  <button type="button" key={s.label} onClick={() => toggleService(s.label, s.category)}
                    className={`text-xs px-3 py-1.5 rounded-full border transition ${
                      on ? 'bg-ofc-primary text-ofc-on-primary border-ofc-primary/40' : 'bg-ofc-surface text-ofc-text-2 border-ofc-line hover:border-ofc-primary/40'}`}>
                    {on && <Check className="inline w-3.5 h-3.5 mr-1" aria-hidden />}{s.label}
                  </button>
                );
              })}
            </div>
            <div className="flex gap-2">
              <input className="input !py-2" placeholder="Outro serviço (ex.: Troca de correia dentada)" value={custom}
                onChange={e => setCustom(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addCustom(); } }} />
              <button type="button" onClick={addCustom} disabled={!custom.trim()} className="btn-ghost !py-2 border border-ofc-line shrink-0">+ Adicionar</button>
            </div>

            {services.filter(s => !QUICK_SERVICES.some(q => q.label === s)).length > 0 && (
              <div className="flex flex-wrap gap-1.5 mt-2">
                {services.filter(s => !QUICK_SERVICES.some(q => q.label === s)).map(s => (
                  <span key={s} className="inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-full bg-ofc-primary text-ofc-on-primary">
                    {s}
                    <button type="button" onClick={() => toggleService(s)} className="opacity-80 hover:opacity-100"><X className="w-4 h-4" aria-hidden /></button>
                  </span>
                ))}
              </div>
            )}

            <textarea className="input mt-3" rows={2} placeholder="O que o cliente relatou? (ex.: barulho na suspensão dianteira)"
              value={report} onChange={e => setReport(e.target.value)} />
          </section>

          {/* ── 3. Quem vai executar ── */}
          <section>
            <div className="text-sm font-bold text-ofc-text mb-2">3. Quem vai executar?</div>
            <div className="grid grid-cols-2 gap-2 mb-3">
              <button type="button" onClick={() => setPlatform(false)}
                className={`rounded-ofc border-2 p-3 text-left transition ${!platform ? 'border-ofc-primary/40 bg-ofc-primary-soft' : 'border-ofc-line hover:border-ofc-primary/40'}`}>
                <div className="font-semibold text-sm">Equipe da oficina</div>
                <div className="text-xs text-ofc-text-3">Seus próprios colaboradores</div>
              </button>
              <button type="button" onClick={() => setPlatform(true)}
                className={`rounded-ofc border-2 p-3 text-left transition ${platform ? 'border-ofc-primary/40 bg-ofc-primary-soft' : 'border-ofc-line hover:border-ofc-primary/40'}`}>
                <div className="font-semibold text-sm">Mecânico da plataforma</div>
                <div className="text-xs text-ofc-text-3">Chamar um profissional de fora</div>
              </button>
            </div>

            {platform && (
              <div className="text-xs text-ofc-text-2 bg-ofc-muted/60 rounded-ofc px-3 py-2.5">
                A OS é aberta com esses serviços. Depois de lançar os valores, toque em <strong>Chamar mecânico</strong> no Caixa:
                os serviços e o valor sugerido para o mecânico já vêm preenchidos.
              </div>
            )}
            {!platform && <>

            {/* Sugestão: quem tem mais habilidade neste tipo de serviço */}
            {suggested && skill && (
              <div className="mb-2.5 rounded-ofc bg-ofc-success-soft border border-ofc-success/30 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm text-ofc-success min-w-0">
                  Para <strong>{category}</strong>, o mais indicado é <strong>{suggested.name}</strong>
                  <span className="block text-[11px] text-ofc-success">
                    {suggested.level} · fez {suggested.count}×
                    {suggested.avgMin != null && ` · leva ~${fmtDur(suggested.avgMin)}`}
                    {suggested.vsShop != null && suggested.vsShop > 0 && ` · ${suggested.vsShop}% mais rápido que a média`}
                    {suggested.returns === 0 ? ' · sem retornos' : ` · ${suggested.returns} retorno${suggested.returns > 1 ? 's' : ''}`}
                    {suggested.confidence === 'baixa' && ' · poucos dados'}
                  </span>
                </div>
                {mechId !== suggested.id ? (
                  <button type="button" onClick={() => setMechId(suggested.id)} className="btn-primary text-xs !py-1.5 !bg-ofc-success shrink-0">
                    Escolher {suggested.name.split(' ')[0]}
                  </button>
                ) : <span className="text-xs font-semibold text-ofc-success shrink-0">Escolhido</span>}
              </div>
            )}

            {mechs.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                <button type="button" onClick={() => setMechId('')}
                  className={`text-xs px-3 py-1.5 rounded-full border transition ${!mechId ? 'bg-ofc-navy text-white border-ofc-navy' : 'bg-ofc-surface text-ofc-text-2 border-ofc-line'}`}>
                  Definir depois
                </button>
                {mechs.map(m => (
                  <button type="button" key={m.id} onClick={() => setMechId(m.id)}
                    className={`text-xs px-3 py-1.5 rounded-full border transition ${mechId === m.id ? 'bg-ofc-primary text-ofc-on-primary border-ofc-primary/40' : 'bg-ofc-surface text-ofc-text-2 border-ofc-line hover:border-ofc-primary/40'}`}>
                    {mechId === m.id && <Check className="inline w-3.5 h-3.5 mr-1" aria-hidden />}{suggested?.id === m.id && <Star className="inline w-3.5 h-3.5 mr-1" aria-hidden />}{m.name}{m.specialty ? ` · ${m.specialty}` : ''}
                  </button>
                ))}
              </div>
            ) : (
              <div className="text-xs text-ofc-text-3 bg-ofc-muted/60 rounded-ofc px-3 py-2.5">
                Nenhum colaborador cadastrado ainda.{' '}
                {onManageTeam && (
                  <button type="button" onClick={onManageTeam} className="text-ofc-info font-semibold hover:underline">Cadastrar colaboradores →</button>
                )}
              </div>
            )}
            </>}
          </section>

          {/* ── 4. KM e quando ── */}
          <section className="grid sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <label className="label">Quando</label>
              <div className="flex gap-2">
                <button type="button" onClick={() => setSchedule(false)}
                  className={`flex-1 text-sm font-semibold py-2.5 rounded-ofc border-2 transition ${!schedule ? 'border-ofc-primary/40 bg-ofc-primary-soft text-ofc-info' : 'border-ofc-line text-ofc-text-2'}`}>
                  Agora
                </button>
                <button type="button" onClick={() => setSchedule(true)}
                  className={`flex-1 text-sm font-semibold py-2.5 rounded-ofc border-2 transition ${schedule ? 'border-ofc-primary/40 bg-ofc-primary-soft text-ofc-info' : 'border-ofc-line text-ofc-text-2'}`}>
                  Agendar
                </button>
              </div>
            </div>
            {schedule && <input className="input sm:col-span-2" type="datetime-local" value={when} onChange={e => setWhen(e.target.value)} />}
          </section>
        </div>

        <div className="px-6 py-4 border-t border-ofc-line flex gap-3 items-center">
          <button type="button" onClick={onClose} className="btn-ghost flex-1">Cancelar</button>
          <button className="btn-primary flex-[2]" disabled={saving || !canSave}
            title={!canSave ? 'Escolha o cliente e pelo menos um serviço' : undefined}>
            {saving ? 'Abrindo…' : schedule ? 'Agendar OS' : 'Abrir OS →'}
          </button>
        </div>
      </form>
    </div>
  );
}
