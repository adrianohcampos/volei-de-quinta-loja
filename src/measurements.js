// Tabelas de medidas da Vavi.
// ATENÇÃO: /api/Measurements NÃO faz parte da documentação oficial da API; é a
// consulta que o próprio site da Vavi usa no guia de medidas. Por isso a loja
// guarda uma cópia de cada tabela no banco: se a consulta mudar ou sair do ar,
// continua mostrando a última versão conhecida.
import { getSetting, setSetting } from './db.js';
import { nowSec, parseJSON, clean } from './util.js';
import { vaviFetch } from './vavi.js';

const base = (env) => (env.VAVI_API_BASE || 'https://api.printbee.com.br').replace(/\/$/, '');
const norm = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const REFRESH_EVERY = 24 * 3600;

// Tenta sem login (como o site da Vavi) e, se precisar, com o token da API
async function getJson(env, path) {
  try {
    const res = await fetch(base(env) + path, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
    if (res.ok) return { ok: true, status: res.status, data: await res.json() };
    if (res.status !== 401 && res.status !== 403) return { ok: false, status: res.status, text: (await res.text()).slice(0, 300) };
  } catch (e) {
    return { ok: false, status: 0, text: e.message };
  }
  const r = await vaviFetch(env, path);
  return { ok: r.ok, status: r.status, data: r.data, text: r.text?.slice(0, 300) };
}

function asList(data) {
  const arr = Array.isArray(data) ? data : data?.items || data?.data || data?.results || data?.value || [];
  return (Array.isArray(arr) ? arr : [])
    .filter((m) => m && (m.id || m.Id))
    .map((m) => ({ id: String(m.id || m.Id), name: clean(m.name || m.Name || m.title || '', 80) }));
}

export function normalizeChart(d) {
  if (!d || !(d.id || d.Id)) return null;
  const columns = (d.columnHeaders || d.columns || d.headers || []).map((c) => clean(typeof c === 'string' ? c : c?.name || c?.label || '', 40));
  const rows = (d.rows || [])
    .slice()
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    .map((r) => ({ label: clean(r.label ?? r.name ?? '', 20), values: (r.values || []).map((v) => (v === null || v === undefined ? '' : String(v)).slice(0, 12)) }));
  if (!rows.length) return null;
  const img = d.imageUrl || d.image || null;
  return {
    id: String(d.id || d.Id),
    name: clean(d.name || '', 80),
    description: clean(d.description || '', 600),
    columns,
    rows,
    imageUrl: typeof img === 'string' && /^https:\/\//.test(img) ? img : null,
  };
}

export async function fetchMeasurementList(env) {
  for (const path of ['/api/Measurements', '/api/Measurements?pageSize=200', '/api/Measurements/List']) {
    const r = await getJson(env, path);
    const list = r.ok ? asList(r.data) : [];
    if (list.length) {
      await setSetting(env, 'measure_list', JSON.stringify(list));
      return { ok: true, list, path };
    }
    if (path === '/api/Measurements') await setSetting(env, 'measure_list_error', `HTTP ${r.status}: ${r.text || ''}`.slice(0, 300));
  }
  return { ok: false, list: parseJSON(await getSetting(env, 'measure_list'), []) };
}

export async function fetchChart(env, id) {
  const r = await getJson(env, `/api/Measurements/${encodeURIComponent(id)}`);
  const chart = r.ok ? normalizeChart(r.data) : null;
  if (chart) await setSetting(env, `measure_chart_${id}`, JSON.stringify(chart));
  return { ok: !!chart, status: r.status, chart, error: chart ? null : `HTTP ${r.status}: ${r.text || 'resposta sem tabela'}` };
}

// Escolhe a tabela cujo nome mais combina com o tipo de produto
// ("Camiseta Dry Fit Poliéster" -> "Camiseta Dry Fit").
export function autoMatch(productName, list) {
  const p = norm(productName);
  const pw = new Set(p.split(' '));
  let best = null;
  let bestScore = 0;
  for (const m of list) {
    const words = norm(m.name).split(' ').filter(Boolean);
    if (!words.length) continue;
    const hits = words.filter((w) => pw.has(w) || pw.has(w.replace(/s$/, ''))).length;
    if (hits !== words.length) continue; // todas as palavras da tabela precisam estar no produto
    const score = hits * 10 + (p.startsWith(norm(m.name)) ? 5 : 0);
    if (score > bestScore) { best = m; bestScore = score; }
  }
  return best;
}

// Mapa manual do painel: { "Camiseta Dry Fit Poliéster": "<id>" | "none" }
export async function getMap(env) {
  return parseJSON(await getSetting(env, 'measure_map'), {}) || {};
}

export async function setMapEntry(env, productName, value) {
  const map = await getMap(env);
  if (!value || value === 'auto') delete map[productName];
  else map[productName] = value;
  await setSetting(env, 'measure_map', JSON.stringify(map));
  return map;
}

async function productTypes(env) {
  const { results } = await env.DB.prepare('SELECT DISTINCT product_name FROM products WHERE active = 1 AND product_name IS NOT NULL').all();
  return (results || []).map((r) => r.product_name).filter(Boolean);
}

// Resolve tipo de produto -> tabela e baixa as tabelas usadas. Uma vez por dia (ou quando forçado).
export async function refreshMeasurements(env, { force = false } = {}) {
  const last = Number((await getSetting(env, 'measure_last')) || 0);
  if (!force && nowSec() - last < REFRESH_EVERY) return { skipped: true };
  await setSetting(env, 'measure_last', String(nowSec()));
  const { list, ok: listOk } = await fetchMeasurementList(env);
  const map = await getMap(env);
  const resolved = {};
  const report = [];
  for (const pn of await productTypes(env)) {
    let id = map[pn];
    let how = 'manual';
    if (!id) {
      const m = autoMatch(pn, list);
      id = m?.id;
      how = 'automático';
    }
    if (!id || id === 'none') {
      report.push({ produto: pn, tabela: null, como: id === 'none' ? 'sem tabela (manual)' : 'nenhuma encontrada' });
      continue;
    }
    const r = await fetchChart(env, id);
    const cached = parseJSON(await getSetting(env, `measure_chart_${id}`), null);
    if (r.ok || cached) resolved[pn] = id;
    report.push({ produto: pn, tabela: (r.chart || cached)?.name || id, como: how, atualizada: r.ok, erro: r.ok ? undefined : r.error });
  }
  await setSetting(env, 'measure_resolved', JSON.stringify(resolved));
  await setSetting(env, 'measure_report', JSON.stringify({ quando: new Date().toISOString(), listaDisponivel: listOk, tabelas: list.length, produtos: report }));
  return { listOk, tables: list.length, report };
}

export async function chartForProduct(env, productName) {
  if (!productName) return null;
  const resolved = parseJSON(await getSetting(env, 'measure_resolved'), {}) || {};
  const id = resolved[productName];
  return id ? parseJSON(await getSetting(env, `measure_chart_${id}`), null) : null;
}

export async function adminOverview(env) {
  const list = parseJSON(await getSetting(env, 'measure_list'), []) || [];
  const map = await getMap(env);
  const resolved = parseJSON(await getSetting(env, 'measure_resolved'), {}) || {};
  const types = [];
  for (const pn of await productTypes(env)) {
    const id = resolved[pn];
    const chart = id ? parseJSON(await getSetting(env, `measure_chart_${id}`), null) : null;
    types.push({ productName: pn, choice: map[pn] || 'auto', auto: autoMatch(pn, list), current: chart ? { id, name: chart.name } : null });
  }
  return {
    list,
    types,
    report: parseJSON(await getSetting(env, 'measure_report'), null),
    listError: list.length ? null : await getSetting(env, 'measure_list_error'),
  };
}
