// Funções do painel: produtos (destaque e custo) e financeiro
import { HttpError, num, round2, parseJSON, nowSec } from './util.js';

// ---------- produtos ----------
export async function adminProducts(env) {
  const { results } = await env.DB.prepare(
    `SELECT id, name, product_name, cover_url, photos, min_price, active, featured, featured_order, unit_cost, list_order
     FROM products WHERE active = 1 ORDER BY featured DESC, featured_order ASC, list_order ASC`
  ).all();
  return (results || []).map((p) => ({
    id: p.id,
    name: p.name,
    productName: p.product_name,
    cover: p.cover_url || parseJSON(p.photos, [])[0] || null,
    price: p.min_price,
    featured: !!p.featured,
    unitCost: p.unit_cost,
  }));
}

export async function updateAdminProduct(env, id, body) {
  const p = await env.DB.prepare('SELECT id, featured FROM products WHERE id = ?').bind(id).first();
  if (!p) throw new HttpError(404, 'Produto não encontrado.');
  if (body.featured !== undefined) {
    if (body.featured && !p.featured) {
      const max = await env.DB.prepare('SELECT COALESCE(MAX(featured_order), 0) AS m FROM products WHERE featured = 1').first();
      await env.DB.prepare('UPDATE products SET featured = 1, featured_order = ? WHERE id = ?').bind((max?.m || 0) + 1, id).run();
    } else if (!body.featured) {
      await env.DB.prepare('UPDATE products SET featured = 0, featured_order = 0 WHERE id = ?').bind(id).run();
    }
  }
  if (body.unitCost !== undefined) {
    const v = body.unitCost === '' || body.unitCost === null ? null : round2(num(body.unitCost, NaN));
    if (v !== null && !(v >= 0 && v < 10000)) throw new HttpError(400, 'Custo inválido.');
    await env.DB.prepare('UPDATE products SET unit_cost = ? WHERE id = ?').bind(v, id).run();
  }
  return { ok: true };
}

// Sobe/desce um destaque na ordem
export async function moveFeatured(env, id, dir) {
  const { results } = await env.DB.prepare('SELECT id FROM products WHERE featured = 1 AND active = 1 ORDER BY featured_order, list_order').all();
  const ids = (results || []).map((r) => r.id);
  const i = ids.indexOf(id);
  const j = i + (dir === 'up' ? -1 : 1);
  if (i < 0 || j < 0 || j >= ids.length) return { ok: true };
  [ids[i], ids[j]] = [ids[j], ids[i]];
  await env.DB.batch(ids.map((pid, k) => env.DB.prepare('UPDATE products SET featured_order = ? WHERE id = ?').bind(k + 1, pid)));
  return { ok: true };
}

// ---------- financeiro ----------
// Lucro = valor pago pelo cliente - custo pago à Vavi (produção + frete) - taxa do pagamento.
// Custo real (informado no pedido) tem prioridade; senão, estimativa pelo custo por peça + frete cobrado.
export async function finance(env, from, to) {
  const f = Number(from) || 0;
  const t = Number(to) || nowSec() + 86400;
  const { results } = await env.DB.prepare(
    `SELECT id, created_at, paid_at, status, buyer, items, subtotal, shipping_amount, total, vavi_cost, payment_fee, payment_method, cancel_reason
     FROM orders WHERE paid_at IS NOT NULL AND paid_at >= ? AND paid_at < ? ORDER BY paid_at DESC`
  )
    .bind(f, t)
    .all();
  const costs = {};
  const prods = await env.DB.prepare('SELECT id, unit_cost FROM products').all();
  for (const p of prods.results || []) costs[p.id] = p.unit_cost;

  const rows = [];
  const tot = { orders: 0, revenue: 0, shipping: 0, cost: 0, fees: 0, profit: 0, withCost: 0, missingCost: 0, estimated: 0, cancelled: 0, cancelledValue: 0 };
  for (const o of results || []) {
    const cancelled = o.status === 'cancelado';
    const items = parseJSON(o.items, []);
    let estimate = null;
    if (items.length && items.every((l) => costs[l.productId] != null)) {
      estimate = round2(items.reduce((s, l) => s + costs[l.productId] * l.qty, 0) + (o.shipping_amount || 0));
    }
    const cost = o.vavi_cost != null ? o.vavi_cost : estimate;
    const source = o.vavi_cost != null ? 'real' : estimate != null ? 'estimado' : 'sem custo';
    const fee = o.payment_fee || 0;
    const profit = cost != null ? round2(o.total - cost - fee) : null;
    rows.push({
      id: o.id, paidAt: o.paid_at, buyer: parseJSON(o.buyer, {}).name || '', items: items.map((l) => `${l.qty}× ${l.name}`),
      total: o.total, shipping: o.shipping_amount, cost, costSource: source, realCost: o.vavi_cost, estimate, fee, profit,
      cancelled, cancelReason: o.cancel_reason, method: o.payment_method,
    });
    if (cancelled) { tot.cancelled++; tot.cancelledValue += o.total; continue; }
    tot.orders++;
    tot.revenue += o.total;
    tot.shipping += o.shipping_amount || 0;
    tot.fees += fee;
    if (cost != null) {
      tot.withCost++; tot.cost += cost; tot.profit += profit;
      if (source === 'estimado') tot.estimated++;
    } else tot.missingCost++;
  }
  for (const k of ['revenue', 'shipping', 'cost', 'fees', 'profit', 'cancelledValue']) tot[k] = round2(tot[k]);
  const revenueWithCost = rows.filter((r) => !r.cancelled && r.cost != null).reduce((s, r) => s + r.total, 0);
  tot.margin = revenueWithCost ? Math.round((tot.profit / revenueWithCost) * 1000) / 10 : null;
  return { from: f, to: t, totals: tot, rows };
}
