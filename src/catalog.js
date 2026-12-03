// Sincronização do catálogo Vavi -> D1 e leitura para a vitrine
import { acquireLock, releaseLock, getSetting, setSetting } from './db.js';
import { listCatalogPage, getDesign } from './vavi.js';
import { nowSec, num, sanitizeHtml, parseJSON } from './util.js';
import { retryPendingVaviOrders } from './orders.js';
import { refreshMeasurements, chartForProduct } from './measurements.js';
import { cleanup as cleanupRateLimits } from './ratelimit.js';

// O plano grátis permite ~50 chamadas externas por requisição; por isso os
// detalhes são buscados em lotes (os mais desatualizados primeiro).
const DETAILS_PER_RUN = 35;

const str = (x) => (x && typeof x === 'object' ? x.value ?? x.name ?? x.label ?? x.title ?? '' : x ?? '');

// Extrai a URL de uma foto, aceitando texto ou objeto em vários formatos
const isUrl = (v) => typeof v === 'string' && /^(https?:)?\/\//i.test(v.trim());
export function photoUrl(p) {
  if (!p) return null;
  if (typeof p === 'string') return isUrl(p) ? p.trim() : null;
  if (typeof p !== 'object') return null;
  for (const k of ['url', 'photoUrl', 'imageUrl', 'src', 'href', 'link', 'fileUrl', 'publicUrl', 'originalUrl', 'largeUrl', 'mediumUrl', 'thumbnailUrl', 'path']) {
    if (isUrl(p[k])) return p[k].trim();
  }
  for (const v of Object.values(p)) if (isUrl(v)) return v.trim(); // qualquer campo com URL
  for (const v of Object.values(p)) if (v && typeof v === 'object') { const u = photoUrl(v); if (u) return u; }
  return null;
}

function findPhotos(d) {
  const list = d.photos ?? d.images ?? d.pictures ?? d.photoUrls ?? d.imageUrls ?? d.mockups ?? [];
  const arr = (Array.isArray(list) ? list : [list]).map(photoUrl).filter(Boolean);
  const cover = photoUrl(d.coverPhotoUrl ?? d.coverUrl ?? d.cover ?? d.coverPhoto ?? null);
  if (cover && !arr.includes(cover)) arr.unshift(cover);
  return [...new Set(arr)];
}

function normalizeDetail(d) {
  const attributes = (d.attributes || []).map((a) => String(typeof a === 'string' ? a : a?.name ?? a?.label ?? a?.title ?? a?.attribute ?? ''));
  const photos = findPhotos(d);
  const variations = (d.variations || [])
    .map((v, i) => {
      const price = num(v.price, 0);
      const promoRaw = v.promotionalPrice ?? v.promotional_price;
      const promo = promoRaw === null || promoRaw === undefined ? null : num(promoRaw, null);
      return {
        sku: v.sku ? String(v.sku) : null,
        values: (v.values || []).map((x) => String(str(x))),
        price,
        promo: promo && promo > 0 && promo < price ? promo : null,
        raw: v,
        position: i,
      };
    })
    .filter((v) => v.sku && v.price > 0);
  return {
    descriptionHtml: sanitizeHtml(d.descriptionHtml ?? d.description ?? ''),
    attributes,
    photos,
    variations,
  };
}

export async function syncDesignDetail(env, id) {
  const now = nowSec();
  const d = await getDesign(env, id);
  if (d) await setSetting(env, 'last_design_raw', JSON.stringify(d).slice(0, 6000));
  const n = d ? normalizeDetail(d) : null;
  if (!n || !n.variations.length) {
    await env.DB.batch([
      env.DB.prepare('UPDATE products SET active = 0, detail_synced_at = ? WHERE id = ?').bind(now, id),
      env.DB.prepare('UPDATE variations SET active = 0 WHERE product_id = ?').bind(id),
    ]);
    return false;
  }
  const effective = n.variations.map((v) => v.promo ?? v.price);
  const stmts = [
    env.DB.prepare(
      `UPDATE products SET description_html = ?, attributes = ?, photos = ?, min_price = ?, regular_min = ?, detail_synced_at = ?,
       cover_url = COALESCE(?, cover_url) WHERE id = ?`
    ).bind(
      n.descriptionHtml,
      JSON.stringify(n.attributes),
      JSON.stringify(n.photos),
      Math.min(...effective),
      Math.min(...n.variations.map((v) => v.price)),
      now,
      n.photos[0] ?? null,
      id
    ),
    env.DB.prepare('UPDATE variations SET active = 0 WHERE product_id = ?').bind(id),
  ];
  for (const v of n.variations) {
    stmts.push(
      env.DB.prepare(
        `INSERT INTO variations (sku, product_id, vals, price, promo_price, raw, position, active) VALUES (?, ?, ?, ?, ?, ?, ?, 1)
         ON CONFLICT(sku) DO UPDATE SET product_id = excluded.product_id, vals = excluded.vals, price = excluded.price,
         promo_price = excluded.promo_price, raw = excluded.raw, position = excluded.position, active = 1`
      ).bind(v.sku, id, JSON.stringify(v.values), v.price, v.promo, JSON.stringify(v.raw), v.position)
    );
  }
  await env.DB.batch(stmts);
  return true;
}

export async function runSync(env, { detailsLimit = DETAILS_PER_RUN } = {}) {
  if (!(await acquireLock(env, 'sync_lock', 180))) return { skipped: 'sincronização já em andamento' };
  const stats = { listed: 0, deactivated: 0, details: 0, errors: [] };
  try {
    const startedAt = nowSec();
    let page = 1;
    let totalPages = 1;
    let order = 0;
    do {
      const data = await listCatalogPage(env, page);
      const items = data.items || [];
      if (page === 1) await setSetting(env, 'last_catalog_raw', JSON.stringify({ ...data, items: items.slice(0, 2) }).slice(0, 4000));
      totalPages = Number(data.totalPages || 1);
      if (Number(data.currentPage || page) !== page) break; // página além do fim volta para a 1
      const stmts = items.map((it) =>
        env.DB.prepare(
          `INSERT INTO products (id, code, name, product_name, cover_url, active, list_order, seen_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)
           ON CONFLICT(id) DO UPDATE SET code = excluded.code, name = excluded.name, product_name = excluded.product_name,
           cover_url = COALESCE(excluded.cover_url, products.cover_url), active = 1, list_order = excluded.list_order, seen_at = excluded.seen_at`
        ).bind(String(it.id), it.code ?? null, it.name ?? 'Produto', it.productName ?? null, photoUrl(it.coverPhotoUrl ?? it.coverUrl ?? it.cover ?? it.photos?.[0] ?? null), order++, startedAt)
      );
      if (stmts.length) await env.DB.batch(stmts);
      stats.listed += items.length;
      page++;
    } while (page <= totalPages && page <= 20);

    // Sumiu da lista => sai de venda
    const gone = await env.DB.prepare('SELECT id FROM products WHERE active = 1 AND seen_at < ?').bind(startedAt).all();
    for (const row of gone.results || []) {
      await env.DB.batch([
        env.DB.prepare('UPDATE products SET active = 0 WHERE id = ?').bind(row.id),
        env.DB.prepare('UPDATE variations SET active = 0 WHERE product_id = ?').bind(row.id),
      ]);
      stats.deactivated++;
    }

    // Detalhes (preços, variações, fotos), os mais antigos primeiro
    const toDetail = await env.DB.prepare('SELECT id FROM products WHERE active = 1 ORDER BY detail_synced_at ASC LIMIT ?')
      .bind(detailsLimit)
      .all();
    for (const row of toDetail.results || []) {
      try {
        await syncDesignDetail(env, row.id);
        stats.details++;
      } catch (e) {
        stats.errors.push(`${row.id}: ${e.message}`);
      }
    }

    // Aproveita para reenviar à Vavi pedidos pagos que falharam
    stats.retried = await retryPendingVaviOrders(env, 3);
    // Tabelas de medidas (uma vez por dia; não derruba a sincronização se falhar)
    try {
      const m = await refreshMeasurements(env);
      if (!m.skipped) stats.medidas = m.report?.map((x) => `${x.produto}: ${x.tabela || x.como}`);
    } catch (e) {
      stats.errors.push(`medidas: ${e.message}`);
    }
    await cleanupRateLimits(env);
    await setSetting(env, 'last_sync', String(nowSec()));
    await setSetting(env, 'last_sync_stats', JSON.stringify(stats));
    return stats;
  } finally {
    await releaseLock(env, 'sync_lock');
  }
}

// Chamado nas visitas: sincroniza em segundo plano se passou o intervalo.
export async function maybeSync(env, waitUntil) {
  const last = Number((await getSetting(env, 'last_sync')) || 0);
  const interval = Number(env.SYNC_INTERVAL_MIN || 60) * 60;
  if (!last) {
    // Primeira visita: sincroniza antes de responder para a vitrine não vir vazia.
    await runSync(env).catch((e) => console.error('sync', e));
    return;
  }
  if (nowSec() - last > interval) waitUntil(runSync(env).catch((e) => console.error('sync', e)));
}

const effectivePrice = (v) => (v.promo_price && v.promo_price < v.price ? v.promo_price : v.price);

// ---------- categorias automáticas (pelo tipo de produto da Vavi) ----------
const slugify = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// "Camiseta Dry Fit Poliéster" -> "Camisetas"; "Boné Dad Hat" -> "Bonés"; "Moletom" -> "Moletons"
export function pluralPt(word) {
  const w = String(word || '').trim();
  if (!w) return w;
  const lower = w.toLowerCase();
  if (/[aeiouáéíóúâêôãõ]$/.test(lower)) return w + 's';
  if (/m$/.test(lower)) return w.slice(0, -1) + 'ns';
  if (/[aeou]l$/.test(lower)) return w.slice(0, -1) + 'is';
  if (/[rz]$/.test(lower)) return w + 'es';
  if (/s$/.test(lower)) return w;
  return w + 's';
}

export function categoryOf(productName, fallbackName) {
  const first = String(productName || fallbackName || 'Produtos').trim().split(/\s+/)[0] || 'Produtos';
  const label = pluralPt(first.charAt(0).toUpperCase() + first.slice(1).toLowerCase());
  return { slug: slugify(label), label };
}

export async function listProducts(env) {
  const { results } = await env.DB.prepare(
    `SELECT p.* FROM products p WHERE p.active = 1 AND p.detail_synced_at > 0
       AND EXISTS (SELECT 1 FROM variations v WHERE v.product_id = p.id AND v.active = 1)
     ORDER BY p.list_order ASC`
  ).all();
  // Destaques primeiro (na ordem escolhida no painel), depois a ordem da Vavi
  (results || []).sort((a, b) => (b.featured || 0) - (a.featured || 0) || (a.featured ? (a.featured_order || 0) - (b.featured_order || 0) : 0) || a.list_order - b.list_order);
  // Cores de cada produto (para a busca achar "azul", "preta"...)
  const vars = await env.DB.prepare('SELECT product_id, vals, raw FROM variations WHERE active = 1').all();
  const colors = {};
  const attrsOf = Object.fromEntries((results || []).map((p) => [p.id, parseJSON(p.attributes, [])]));
  for (const v of vars.results || []) {
    const attrs = attrsOf[v.product_id];
    if (!attrs) continue;
    const idx = attrs.findIndex((a) => /^(cor|cores|color|colour)$/i.test(String(a).trim()));
    const color = parseJSON(v.raw, {})?.color || (idx >= 0 ? parseJSON(v.vals, [])[idx] : null);
    if (color) (colors[v.product_id] ||= new Set()).add(String(color));
  }
  return (results || []).map((p) => ({
    id: p.id,
    name: p.name,
    productName: p.product_name,
    category: categoryOf(p.product_name, p.name),
    colors: [...(colors[p.id] || [])],
    cover: p.cover_url || parseJSON(p.photos, [])[0] || null,
    price: p.min_price,
    regularPrice: p.regular_min,
    featured: !!p.featured,
  }));
}

export async function getProduct(env, id) {
  const p = await env.DB.prepare('SELECT * FROM products WHERE id = ? AND active = 1').bind(id).first();
  if (!p) return null;
  const { results } = await env.DB.prepare(
    'SELECT sku, vals, price, promo_price FROM variations WHERE product_id = ? AND active = 1 ORDER BY position'
  )
    .bind(id)
    .all();
  if (!results?.length) return null;
  const photos = parseJSON(p.photos, []);
  return {
    id: p.id,
    name: p.name,
    productName: p.product_name,
    descriptionHtml: p.description_html || '',
    measurements: await chartForProduct(env, p.product_name).catch(() => null),
    attributes: parseJSON(p.attributes, []),
    photos: photos.length ? photos : p.cover_url ? [p.cover_url] : [],
    variations: results.map((v) => ({
      sku: v.sku,
      values: parseJSON(v.vals, []),
      price: effectivePrice(v),
      regularPrice: v.price,
    })),
  };
}

// Busca preços atuais de uma lista de SKUs (o preço NUNCA vem do navegador).
export async function priceItems(env, items) {
  if (!Array.isArray(items) || !items.length) return { lines: [], subtotal: 0, qty: 0 };
  const lines = [];
  for (const it of items.slice(0, 30)) {
    const qty = Math.floor(Number(it.qty));
    if (!it.sku || !(qty >= 1 && qty <= 50)) continue;
    const v = await env.DB.prepare(
      `SELECT v.sku, v.vals, v.price, v.promo_price, p.name, p.id AS product_id FROM variations v JOIN products p ON p.id = v.product_id
       WHERE v.sku = ? AND v.active = 1 AND p.active = 1`
    )
      .bind(String(it.sku))
      .first();
    if (!v) continue;
    const unit = effectivePrice(v);
    const vals = parseJSON(v.vals, []);
    lines.push({
      sku: v.sku,
      productId: v.product_id,
      name: [v.name, ...vals].join(' · '),
      qty,
      unitPrice: unit,
      total: Math.round(unit * qty * 100) / 100,
    });
  }
  const subtotal = Math.round(lines.reduce((s, l) => s + l.total, 0) * 100) / 100;
  const qty = lines.reduce((s, l) => s + l.qty, 0);
  return { lines, subtotal, qty };
}
