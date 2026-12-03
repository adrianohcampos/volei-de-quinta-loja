// Fluxo do pedido: frete -> checkout Pix -> pagamento -> envio para a Vavi -> acompanhamento
import { getOrder, updateOrder, setSetting } from './db.js';
import { priceItems } from './catalog.js';
import { simulateShipping, createIntegrationOrder, getIntegrationOrder } from './vavi.js';
import { createPixPayment, getPayment, webhookKey } from './mercadopago.js';
import { pixConfig, buildPixPayload, qrSvgDataUrl } from './pix.js';
import { notifyOrder } from './email.js';
import { notifyAdmin } from './whatsapp.js';
import { getAddress, rememberAddress, updateProfile } from './auth.js';
import {
  HttpError, nowSec, num, round2, onlyDigits, clean, isValidCPF, randomId, randomToken, parseJSON, formatCep,
} from './util.js';

// ------------------------------------------------------------------ Frete
// A doc da Vavi não descreve a resposta do /Simulate, então a leitura procura
// as opções de frete em qualquer formato razoável (lista, lista aninhada ou
// objeto com uma chave por serviço) e reconhece nomes de campos comuns.
const PRICE_KEYS = ['price', 'value', 'amount', 'cost', 'freightAmount', 'freightValue', 'freight', 'shippingPrice', 'shippingCost',
  'finalPrice', 'totalPrice', 'total', 'customPrice', 'custom_price', 'valor', 'valorFrete', 'vlrFrete', 'preco', 'preço', 'priceWithDiscount', 'discountedPrice'];
const DAYS_KEYS = ['deliveryTime', 'deliveryDays', 'days', 'deadline', 'deadlineDays', 'estimatedDays', 'businessDays', 'delivery_time',
  'custom_delivery_time', 'prazo', 'prazoEntrega', 'prazoDias', 'diasUteis', 'maxDays', 'deliveryDeadline'];
const NAME_KEYS = ['serviceName', 'service', 'name', 'modality', 'modalidade', 'servico', 'serviço', 'description', 'descricao', 'title', 'type'];
const CARRIER_KEYS = ['carrierName', 'carrier', 'company', 'companyName', 'logisticsCompany', 'logisticCompany', 'transportadora', 'shippingCompany'];

const pick = (o, keys) => { for (const k of keys) if (o[k] !== undefined && o[k] !== null && o[k] !== '') return o[k]; return undefined; };
const asText = (v) => (v && typeof v === 'object' ? v.name ?? v.description ?? v.title ?? '' : v ?? '');
function firstNumber(...vals) {
  for (const v of vals) {
    if (v && typeof v === 'object') continue;
    const n = num(v, NaN);
    if (Number.isFinite(n)) return n;
  }
  return NaN;
}
function priceOf(o) {
  let p = firstNumber(...PRICE_KEYS.map((k) => o[k]));
  if (!Number.isFinite(p)) for (const k of ['price', 'value', 'freight', 'cost']) if (o[k] && typeof o[k] === 'object') { p = firstNumber(o[k].value, o[k].amount, o[k].total); if (Number.isFinite(p)) break; }
  return p;
}
function daysOf(o) {
  const toNum = (v) => (typeof v === 'string' ? (v.match(/\d+/) || [])[0] : v); // "5 dias úteis" -> 5
  let d = firstNumber(...DAYS_KEYS.map((k) => toNum(o[k])));
  const range = o.delivery_range || o.deliveryRange || o.deliveryTimeRange;
  if (!Number.isFinite(d) && range && typeof range === 'object') d = firstNumber(range.max, range.min);
  return Number.isFinite(d) ? d : null;
}
const looksLikeOption = (o) => o && typeof o === 'object' && !Array.isArray(o) && Number.isFinite(priceOf(o));

// Busca em largura a primeira lista (ou mapa) de opções com preço
function findOptions(d) {
  const queue = [{ v: d, depth: 0 }];
  while (queue.length) {
    const { v, depth } = queue.shift();
    if (!v || typeof v !== 'object' || depth > 5) continue;
    if (Array.isArray(v)) {
      const opts = v.filter(looksLikeOption);
      if (opts.length) return opts;
      v.forEach((x) => queue.push({ v: x, depth: depth + 1 }));
      continue;
    }
    // objeto com uma chave por serviço: { "PAC": { price: 20 }, "SEDEX": { price: 35 } }
    const entries = Object.entries(v).filter(([, x]) => looksLikeOption(x));
    if (entries.length >= 1 && entries.length === Object.values(v).filter((x) => x && typeof x === 'object').length && !looksLikeOption(v)) {
      return entries.map(([k, x]) => ({ name: k, ...x }));
    }
    Object.values(v).forEach((x) => queue.push({ v: x, depth: depth + 1 }));
  }
  // a própria resposta é uma única opção
  return looksLikeOption(d) ? [d] : [];
}

export function parseShippingOptions(data, allowPickup) {
  return findOptions(data)
    .filter((o) => !o.error && !o.errorMessage && o.available !== false && o.isAvailable !== false)
    .map((o) => {
      const carrier = clean(asText(pick(o, CARRIER_KEYS)), 40).replace(/^vavi.*$/i, ''); // o cliente não vê o nome do fornecedor
      const service = clean(asText(pick(o, NAME_KEYS)), 60);
      const name = clean([carrier, service].filter(Boolean).filter((x, i, arr) => arr.indexOf(x) === i).join(' · ') || 'Entrega', 80);
      return { name, price: round2(priceOf(o)), days: daysOf(o) };
    })
    .filter((o) => Number.isFinite(o.price) && o.price >= 0)
    .filter((o) => allowPickup || !/retirada|retirar|pickup|f[aá]brica/i.test(o.name))
    .sort((a, b) => a.price - b.price)
    .slice(0, 6);
}

// Monta o pacote com as medidas reais de cada variação (vindas da Vavi:
// weightKg, widthCm, heightCm, depthCm). As peças são empilhadas: a altura soma,
// largura e comprimento usam a maior peça. Sem medidas, usa ITEM_WEIGHT_KG.
export async function buildPackage(env, items) {
  const fallbackKg = num(env.ITEM_WEIGHT_KG, 0.25);
  let weight = 0, heightMm = 0, widthMm = 0, lengthMm = 0, measured = 0, units = 0;
  for (const it of items) {
    const qty = Math.max(1, Math.floor(Number(it.qty) || 1));
    units += qty;
    const row = await env.DB.prepare('SELECT raw FROM variations WHERE sku = ?').bind(String(it.sku)).first();
    const v = parseJSON(row?.raw, {}) || {};
    const kg = num(v.weightKg ?? v.weight ?? v.pesoKg, NaN);
    const w = num(v.widthCm ?? v.width ?? v.larguraCm, NaN);
    const h = num(v.heightCm ?? v.height ?? v.alturaCm, NaN);
    const d = num(v.depthCm ?? v.lengthCm ?? v.length ?? v.depth ?? v.comprimentoCm, NaN);
    if (Number.isFinite(kg) && kg > 0) { weight += kg * qty; measured++; } else weight += fallbackKg * qty;
    heightMm += (Number.isFinite(h) && h > 0 ? h * 10 : 20) * qty;
    if (Number.isFinite(w) && w > 0) widthMm = Math.max(widthMm, w * 10);
    if (Number.isFinite(d) && d > 0) lengthMm = Math.max(lengthMm, d * 10);
  }
  return {
    weight: round2(Math.max(weight, 0.05)),
    height: Math.round(Math.min(Math.max(heightMm, 20), 1000)),
    width: Math.round(widthMm || 300),
    length: Math.round(lengthMm || 400),
    units,
    usedRealMeasures: measured === items.length && items.length > 0,
  };
}

// Chama o /Simulate da Vavi e lê as opções. Guarda a resposta bruta para o painel.
export async function simulateFreight(env, cepDigits, subtotal, pkg) {
  const request = {
    zipCode: formatCep(cepDigits),
    amount: subtotal,
    weight: pkg.weight,
    height: pkg.height,
    width: pkg.width,
    length: pkg.length,
  };
  let status = null;
  let raw = '';
  let options = [];
  let allOptions = [];
  try {
    const r = await simulateShipping(env, request);
    status = r.status;
    raw = (r.text || '').slice(0, 4000);
    if (r.ok) {
      allOptions = parseShippingOptions(r.data, true);
      options = parseShippingOptions(r.data, env.ALLOW_FACTORY_PICKUP === 'true');
    }
  } catch (e) {
    raw = `erro: ${e.message}`;
  }
  await setSetting(env, 'last_simulate_raw', `HTTP ${status ?? '-'} · ${new Date().toISOString()}\n${raw}`);
  return { request, status, raw, options, allOptions };
}

export async function quoteShipping(env, { cep, items }) {
  const digits = onlyDigits(cep);
  if (digits.length !== 8) throw new HttpError(400, 'CEP inválido.');
  const priced = await priceItems(env, items);
  if (!priced.lines.length) throw new HttpError(400, 'Carrinho vazio ou produtos indisponíveis.');

  const pkg = await buildPackage(env, priced.lines.map((l) => ({ sku: l.sku, qty: l.qty })));
  let { options } = await simulateFreight(env, digits, priced.subtotal, pkg);
  if (!options.length) {
    options = [{ name: 'Entrega padrão', price: num(env.SHIPPING_FALLBACK_PRICE, 25), days: null }];
  }

  const id = randomToken(10);
  await env.DB.prepare('INSERT INTO shipping_quotes (id, cep, subtotal, options, expires_at) VALUES (?, ?, ?, ?, ?)')
    .bind(id, digits, priced.subtotal, JSON.stringify(options), nowSec() + 45 * 60)
    .run();
  // limpeza oportunista
  await env.DB.prepare('DELETE FROM shipping_quotes WHERE expires_at < ?').bind(nowSec() - 3600).run();
  return { quoteId: id, subtotal: priced.subtotal, options: options.map((o, i) => ({ index: i, ...o })) };
}

// ------------------------------------------------------------------ Checkout
// Cidade, UF (e rua/bairro, quando o CEP for de rua) vêm sempre da base de CEPs,
// para o endereço bater com o CEP mesmo se alguém alterar a página.
async function enforceCepAddress(env, buyer) {
  let a;
  try {
    const res = await fetch(`${(env.CEP_API_BASE || 'https://viacep.com.br/ws').replace(/\/$/, '')}/${buyer.cep}/json/`, {
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return;
    a = await res.json();
  } catch {
    return; // serviço de CEP fora do ar: não trava a venda
  }
  if (a?.erro) throw new HttpError(400, 'CEP não encontrado. Confira os números.');
  if (a?.localidade) buyer.city = clean(a.localidade, 80);
  if (a?.uf) buyer.state = clean(a.uf, 2).toUpperCase();
  if (a?.logradouro) buyer.street = clean(a.logradouro, 120);
  if (a?.bairro) buyer.neighborhood = clean(a.bairro, 80);
}

function validateBuyer(b = {}) {
  const buyer = {
    name: clean(b.name, 100).replace(/\s+/g, ' '),
    email: clean(b.email, 120).toLowerCase(),
    phone: onlyDigits(b.phone).slice(0, 13),
    cpf: onlyDigits(b.cpf),
    cep: onlyDigits(b.cep),
    street: clean(b.street, 120),
    number: clean(b.number, 20),
    complement: clean(b.complement, 80),
    neighborhood: clean(b.neighborhood, 80),
    city: clean(b.city, 80),
    state: clean(b.state, 2).toUpperCase(),
  };
  const errs = [];
  if (buyer.name.split(' ').length < 2) errs.push('Informe nome e sobrenome.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(buyer.email)) errs.push('E-mail inválido.');
  if (buyer.phone.length < 10) errs.push('Telefone com DDD inválido.');
  if (!isValidCPF(buyer.cpf)) errs.push('CPF inválido.');
  if (buyer.cep.length !== 8) errs.push('CEP inválido.');
  if (!buyer.street || !buyer.number || !buyer.neighborhood || !buyer.city) errs.push('Endereço incompleto.');
  if (!/^[A-Z]{2}$/.test(buyer.state)) errs.push('UF inválida.');
  if (errs.length) throw new HttpError(400, errs.join(' '));
  return buyer;
}

export async function createCheckout(env, origin, body, session = null) {
  let raw = { ...(body.buyer || {}) };
  const customer = session?.customer || null;
  if (customer) {
    // Logado: e-mail é sempre o da conta; o que não vier no formulário sai do perfil salvo
    raw.email = customer.email;
    if (!raw.name) raw.name = customer.name;
    if (!raw.phone) raw.phone = customer.phone;
    if (!raw.cpf) raw.cpf = customer.cpf;
    if (body.addressId) {
      const a = await getAddress(env, customer.id, body.addressId);
      if (!a) throw new HttpError(400, 'Endereço salvo não encontrado.');
      raw = { ...raw, cep: a.cep, street: a.street, number: a.number, complement: a.complement, neighborhood: a.neighborhood, city: a.city, state: a.state };
    }
  }
  const buyer = validateBuyer(raw);
  await enforceCepAddress(env, buyer);
  const priced = await priceItems(env, body.items);
  if (!priced.lines.length) throw new HttpError(400, 'Carrinho vazio ou produtos indisponíveis.');
  if (priced.lines.length !== (body.items || []).length) {
    throw new HttpError(409, 'Algum produto do carrinho saiu de venda. Revise o carrinho.');
  }

  const quote = await env.DB.prepare('SELECT * FROM shipping_quotes WHERE id = ?').bind(String(body.quoteId || '')).first();
  if (!quote || quote.expires_at < nowSec() || quote.cep !== buyer.cep) {
    throw new HttpError(409, 'Calcule o frete novamente.');
  }
  if (Math.abs(quote.subtotal - priced.subtotal) > 0.009) {
    throw new HttpError(409, 'Os preços foram atualizados. Calcule o frete novamente.');
  }
  const option = parseJSON(quote.options, [])[Number(body.shippingIndex)];
  if (!option) throw new HttpError(400, 'Escolha uma opção de frete.');

  await setSetting(env, 'site_origin', origin);
  if (customer) {
    await updateProfile(env, customer, { name: buyer.name, phone: buyer.phone, cpf: buyer.cpf });
    await rememberAddress(env, customer.id, buyer);
  }
  const mode = paymentMode(env);
  let total = round2(priced.subtotal + option.price);
  const id = 'VQ' + randomId(7);
  const accessToken = randomToken(16);
  const now = nowSec();

  if (mode === 'pix_direto') {
    const cfg = pixConfig(env); // valida a configuração antes de criar o pedido
    // Centavos de identificação: cada Pix em aberto fica com um valor único,
    // o que facilita achar o pagamento no extrato (é um pequeno desconto).
    if (env.PIX_UNIQUE_CENTS !== 'false' && total > 1) {
      const { results } = await env.DB.prepare(
        "SELECT total FROM orders WHERE status = 'aguardando_pagamento' AND payment_method = 'pix_direto'"
      ).all();
      const taken = new Set((results || []).map((r) => Math.round(r.total * 100)));
      const base = Math.round(total * 100);
      const free = [];
      for (let c = 1; c <= 99; c++) if (!taken.has(base - c)) free.push(c);
      if (free.length) total = (base - free[Math.floor(Math.random() * free.length)]) / 100;
    }
    const expiresAt = now + Number(env.PIX_DIRECT_VALIDITY_HOURS || 48) * 3600;
    const payload = buildPixPayload({ ...cfg, amount: total, txid: id });
    await env.DB.prepare(
      `INSERT INTO orders (id, access_token, email, created_at, updated_at, status, buyer, items, subtotal, shipping_amount, shipping_name, total, pix_expires_at, payment_method, pix_qr)
       VALUES (?, ?, ?, ?, ?, 'aguardando_pagamento', ?, ?, ?, ?, ?, ?, ?, 'pix_direto', ?)`
    )
      .bind(id, accessToken, buyer.email, now, now, JSON.stringify(buyer), JSON.stringify(priced.lines), priced.subtotal, option.price, option.name, total, expiresAt, payload)
      .run();
    await notifyAdmin(env, id, 'novo');
    return { orderId: id, token: accessToken };
  }

  // ---- Mercado Pago (confirmação automática)
  const expiresAt = now + Number(env.PIX_EXPIRATION_MIN || 30) * 60;
  await env.DB.prepare(
    `INSERT INTO orders (id, access_token, email, created_at, updated_at, status, buyer, items, subtotal, shipping_amount, shipping_name, total, pix_expires_at, payment_method)
     VALUES (?, ?, ?, ?, ?, 'aguardando_pagamento', ?, ?, ?, ?, ?, ?, ?, 'mercadopago')`
  )
    .bind(id, accessToken, buyer.email, now, now, JSON.stringify(buyer), JSON.stringify(priced.lines), priced.subtotal, option.price, option.name, total, expiresAt)
    .run();

  const host = new URL(origin).hostname;
  const isLocal = host === 'localhost' || host === '127.0.0.1';
  const publicBase = env.PUBLIC_URL || (isLocal ? null : origin);
  const notificationUrl = publicBase ? `${publicBase}/api/webhooks/mercadopago?k=${await webhookKey(env)}` : null;

  let pix;
  try {
    pix = await createPixPayment(env, {
      orderId: id,
      total,
      description: `${env.STORE_NAME || 'Vôlei de Quinta'} - pedido ${id}`,
      buyer,
      expiresAt,
      notificationUrl,
    });
  } catch (e) {
    await updateOrder(env, id, { status: 'erro_pagamento' });
    throw e;
  }
  await updateOrder(env, id, {
    mp_payment_id: pix.id,
    pix_qr: pix.qr,
    pix_qr_base64: pix.qrBase64,
    pix_ticket_url: pix.ticketUrl,
    mp_checked_at: now,
  });
  await notifyAdmin(env, id, 'novo');
  return { orderId: id, token: accessToken };
}

// ------------------------------------------------------------------ Pix direto: confirmação manual
export function paymentMode(env) {
  return env.PAYMENT_MODE === 'mercadopago' ? 'mercadopago' : 'pix_direto';
}

// O cliente avisa que pagou (só sinaliza para o organizador conferir o extrato)
export async function reportPaid(env, order) {
  if (order.payment_method !== 'pix_direto' || order.status !== 'aguardando_pagamento') return order;
  if (!order.customer_reported_at) {
    await updateOrder(env, order.id, { customer_reported_at: nowSec() });
    await notifyAdmin(env, order.id, 'avisou_pagamento');
  }
  return getOrder(env, order.id);
}

// O organizador confirma que o dinheiro caiu na conta
export async function markPaidManually(env, id) {
  const res = await env.DB.prepare(
    `UPDATE orders SET status = 'pago', paid_at = ?, updated_at = ?, cancel_reason = NULL, cancelled_at = NULL WHERE id = ? AND payment_method = 'pix_direto'
     AND status IN ('aguardando_pagamento','expirado','cancelado')`
  )
    .bind(nowSec(), nowSec(), id)
    .run();
  if ((res.meta?.changes ?? 0) === 0) throw new HttpError(400, 'Pedido não está aguardando Pix direto.');
  const sent = await sendOrderToVavi(env, await getOrder(env, id));
  await notifyOrder(env, id, 'pago');
  if (sent?.status === 'erro_vavi') await notifyAdmin(env, id, 'erro_vavi');
  return sent;
}

// Cancelamento pelo painel, em qualquer etapa, com motivo. Não reativa sozinho depois.
export async function cancelOrder(env, id, rawReason, { notifyCustomer = true } = {}) {
  const reason = clean(rawReason, 300);
  if (reason.length < 3) throw new HttpError(400, 'Informe o motivo do cancelamento.');
  const o = await getOrder(env, id);
  if (!o) throw new HttpError(404, 'Pedido não encontrado.');
  if (o.status === 'cancelado' && o.cancel_reason) throw new HttpError(400, 'Este pedido já foi cancelado.');
  await updateOrder(env, id, { status: 'cancelado', cancel_reason: reason, cancelled_at: nowSec() });
  const wasPaid = !!o.paid_at;
  if (notifyCustomer) await notifyOrder(env, id, 'cancelado', { reason, wasPaid });
  const pendencias = [];
  if (wasPaid) pendencias.push(`Devolva o pagamento de R$ ${Number(o.total).toFixed(2).replace('.', ',')} ao cliente (${o.payment_method === 'pix_direto' ? 'Pix de volta' : 'Devolver no Mercado Pago'}).`);
  if (o.vavi_draft_id || o.vavi_order_id || ['enviado_vavi', 'confirmado', 'erro_vavi'].includes(o.status)) {
    pendencias.push(o.vavi_order_id || o.status === 'confirmado'
      ? 'O pedido já estava na produção da Vavi: cancele também no portal da Vavi.'
      : 'Descarte o rascunho no portal da Vavi.');
  }
  return {
    mensagem: `Pedido ${id} cancelado.${notifyCustomer ? ' O cliente foi avisado por e-mail.' : ''}${pendencias.length ? ' Pendências: ' + pendencias.join(' ') : ''}`,
    pendencias,
  };
}

// Custo real pago à Vavi (produção + frete) informado no painel; vazio volta para a estimativa
export async function setOrderCost(env, id, value) {
  const o = await getOrder(env, id);
  if (!o) throw new HttpError(404, 'Pedido não encontrado.');
  const v = value === '' || value === null || value === undefined ? null : round2(num(value, NaN));
  if (v !== null && !(v >= 0 && v < 100000)) throw new HttpError(400, 'Valor inválido.');
  await updateOrder(env, id, { vavi_cost: v });
  return { ok: true, vaviCost: v };
}

// ------------------------------------------------------------------ Pagamento
export async function applyPayment(env, order, payment) {
  if (!order || !payment) return order;
  if (String(payment.external_reference) !== order.id) return order;
  const status = payment.status;
  if (status === 'approved') {
    if (num(payment.transaction_amount) + 0.01 < order.total) {
      await updateOrder(env, order.id, { vavi_error: `Valor pago (${payment.transaction_amount}) menor que o total.` });
      return getOrder(env, order.id);
    }
    // Atualização atômica: só um processo marca como pago e envia para a Vavi
    const res = await env.DB.prepare(
      `UPDATE orders SET status = 'pago', paid_at = ?, updated_at = ? WHERE id = ? AND cancel_reason IS NULL
       AND status IN ('aguardando_pagamento','expirado','cancelado','erro_pagamento')`
    )
      .bind(nowSec(), nowSec(), order.id)
      .run();
    // taxa do Mercado Pago (para o financeiro)
    const fee = Array.isArray(payment.fee_details) && payment.fee_details.length
      ? payment.fee_details.reduce((t, f) => t + num(f.amount), 0)
      : payment.transaction_details?.net_received_amount != null ? num(payment.transaction_amount) - num(payment.transaction_details.net_received_amount) : null;
    if (fee !== null && Number.isFinite(fee)) await updateOrder(env, order.id, { payment_fee: round2(fee) });
    if ((res.meta?.changes ?? 0) > 0) {
      const sent = await sendOrderToVavi(env, await getOrder(env, order.id));
      await notifyOrder(env, order.id, 'pago');
      await notifyAdmin(env, order.id, sent?.status === 'erro_vavi' ? 'erro_vavi' : 'pago_auto');
    }
  } else if (['rejected', 'cancelled', 'refunded', 'charged_back'].includes(status)) {
    if (order.status === 'aguardando_pagamento') {
      await updateOrder(env, order.id, { status: status === 'cancelled' ? 'expirado' : 'cancelado' });
    }
  }
  return getOrder(env, order.id);
}

export async function refreshPayment(env, order, { force = false } = {}) {
  if (!order?.mp_payment_id || order.status !== 'aguardando_pagamento') return order;
  if (!force && nowSec() - (order.mp_checked_at || 0) < 8) return order;
  await updateOrder(env, order.id, { mp_checked_at: nowSec() });
  const payment = await getPayment(env, order.mp_payment_id);
  return applyPayment(env, await getOrder(env, order.id), payment);
}

export async function handleMercadoPagoWebhook(env, url, body) {
  const type = body?.type || body?.topic || url.searchParams.get('type') || url.searchParams.get('topic');
  const id = body?.data?.id || url.searchParams.get('data.id') || url.searchParams.get('id');
  if (!id || (type && type !== 'payment')) return { ignored: true };
  // Nunca confiamos no corpo do aviso: consultamos o pagamento direto no Mercado Pago.
  const payment = await getPayment(env, id);
  const order = await getOrder(env, String(payment.external_reference || ''));
  if (!order) return { ignored: 'pedido não encontrado' };
  if (!order.mp_payment_id) await updateOrder(env, order.id, { mp_payment_id: String(payment.id) });
  await applyPayment(env, order, payment);
  return { ok: true };
}

// ------------------------------------------------------------------ Vavi
// Confere na Vavi se o rascunho do pedido existe (busca pelo code = id do pedido).
// Se não existir, volta o pedido para "pago" para poder reenviar.
export async function checkVaviDraft(env, order) {
  const r = await getIntegrationOrder(env, order.vavi_draft_id || order.id);
  let r2 = r;
  if (r.status === 204 && order.vavi_draft_id) r2 = await getIntegrationOrder(env, order.id); // tenta também pelo code
  const paidish = ['pago', 'enviado_vavi', 'erro_vavi', 'confirmado', 'descartado_vavi'].includes(order.status);
  if (r2.status === 204) {
    if (paidish && order.status !== 'confirmado') {
      await updateOrder(env, order.id, { status: 'pago', vavi_draft_id: null, vavi_status: null, vavi_error: 'Não encontrado na Vavi: pronto para reenviar.' });
    }
    return { existe: false, mensagem: 'A Vavi não tem esse pedido. O status voltou para "Pago": clique em Reenviar à Vavi.', pedido: await getOrder(env, order.id) };
  }
  if (!r2.ok) return { existe: null, mensagem: `A Vavi respondeu HTTP ${r2.status}.`, resposta: (r2.text || '').slice(0, 500) };
  const d = r2.data || {};
  const st = String(d.status ?? d.Status ?? '');
  const f = {};
  const draftId = d.id ?? d.draftId;
  if (draftId) f.vavi_draft_id = String(draftId);
  if (/fail/i.test(st)) { f.status = 'erro_vavi'; f.vavi_status = 'Failed'; f.vavi_error = String(d.failureReason || 'Falha de normalização na Vavi'); }
  else if (/discard/i.test(st)) { f.status = 'descartado_vavi'; f.vavi_status = 'Discarded'; }
  else if (/convert/i.test(st)) { f.status = 'confirmado'; if (d.orderId) f.vavi_order_id = String(d.orderId); if (d.orderNSU || d.orderNsu) f.vavi_nsu = String(d.orderNSU || d.orderNsu); }
  else if (st) { f.vavi_status = `Rascunho (${st})`; if (order.status !== 'confirmado') f.status = 'enviado_vavi'; }
  if (Object.keys(f).length) await updateOrder(env, order.id, f);
  return {
    existe: true,
    mensagem: `O rascunho existe na Vavi${st ? ` com status "${st}"` : ''}. Procure pelo número ${order.id} ou pelo nome do comprador na área de pedidos de integração do portal.`,
    rascunho: { id: draftId, status: st, criadoEm: d.receivedAt ?? d.createdAt ?? null },
    resposta: JSON.stringify(d).slice(0, 800),
  };
}

export async function sendOrderToVavi(env, order) {
  if (!order) return null;
  const buyer = parseJSON(order.buyer, {});
  const items = parseJSON(order.items, []);
  const body = {
    code: order.id,
    requestClientId: order.id,
    buyer: {
      name: buyer.name,
      email: buyer.email,
      phone: buyer.phone,
      taxId: buyer.cpf,
      zipCode: buyer.cep,
      street: buyer.street,
      number: buyer.number,
      complement: buyer.complement || '',
      neighborhood: buyer.neighborhood,
      city: buyer.city,
      state: buyer.state,
    },
    status: `pago (${order.payment_method === 'pix_direto' ? 'Pix direto' : 'Pix Mercado Pago'}) - frete escolhido: ${order.shipping_name}`,
    freightAmount: order.shipping_amount,
    paidAmount: order.total,
    items: items.map((l) => ({ name: l.name, sku: l.sku, quantity: l.qty, unitPrice: l.unitPrice })),
  };
  try {
    const r = await createIntegrationOrder(env, body);
    await setSetting(env, 'last_vavi_send_raw', `${order.id} · HTTP ${r.status} · ${new Date().toISOString()}\n${(r.text || '').slice(0, 1500)}`);
    if (r.status === 202 || r.ok) {
      const d = r.data || {};
      const draftId = d.draftId ?? d.id ?? d.integrationOrderId ?? d.data?.draftId ?? null;
      const failed = /fail/i.test(String(d.status ?? '')) || d.failureReason;
      await updateOrder(env, order.id, {
        status: failed ? 'erro_vavi' : 'enviado_vavi',
        vavi_draft_id: draftId ? String(draftId) : null,
        vavi_status: failed ? 'Failed' : 'Rascunho',
        vavi_error: failed ? String(d.failureReason || 'Falha de normalização na Vavi') : null,
      });
    } else {
      await updateOrder(env, order.id, {
        status: 'erro_vavi',
        vavi_error: `HTTP ${r.status}: ${(r.text || '').slice(0, 300)}`,
      });
    }
  } catch (e) {
    await updateOrder(env, order.id, { status: 'erro_vavi', vavi_error: e.message });
  }
  return getOrder(env, order.id);
}

export async function retryPendingVaviOrders(env, limit = 3) {
  const { results } = await env.DB.prepare(
    `SELECT * FROM orders WHERE (status = 'pago' OR (status = 'erro_vavi' AND vavi_draft_id IS NULL)) ORDER BY paid_at LIMIT ?`
  )
    .bind(limit)
    .all();
  for (const o of results || []) await sendOrderToVavi(env, o);
  return results?.length || 0;
}

export async function handleVaviEvent(env, evt) {
  const d = evt.data || {};
  const tr = d.tracking || {};
  const draftId = d.draftId ?? d.integrationOrderId ?? null;
  const orderId = d.orderId ?? tr.orderId ?? null;
  const nsu = d.orderNSU ?? d.orderNsu ?? tr.orderNSU ?? null;
  const code = d.code ?? d.externalId ?? d.externalNumber ?? d.requestClientId ?? d.purchaseOrder ?? tr.purchaseOrder ?? null;

  let order = null;
  if (orderId) order = await env.DB.prepare('SELECT * FROM orders WHERE vavi_order_id = ?').bind(String(orderId)).first();
  if (!order && draftId) order = await env.DB.prepare('SELECT * FROM orders WHERE vavi_draft_id = ?').bind(String(draftId)).first();
  if (!order && code) order = await getOrder(env, String(code));
  if (!order) return { ignored: 'pedido não encontrado' };

  const f = {};
  if (orderId && !order.vavi_order_id) f.vavi_order_id = String(orderId);
  if (nsu) f.vavi_nsu = String(nsu);
  if (draftId && !order.vavi_draft_id) f.vavi_draft_id = String(draftId);

  switch (evt.eventType) {
    case 'integration_order.received':
      f.vavi_status = 'Rascunho';
      if (order.status === 'pago' || order.status === 'erro_vavi') f.status = 'enviado_vavi';
      break;
    case 'integration_order.converted':
      f.status = 'confirmado';
      f.vavi_status = 'Open';
      f.vavi_error = null;
      break;
    case 'integration_order.failed':
      f.status = 'erro_vavi';
      f.vavi_status = 'Failed';
      f.vavi_error = String(d.failureReason || 'Falha na Vavi');
      break;
    case 'integration_order.discarded':
      f.status = 'descartado_vavi';
      f.vavi_status = 'Discarded';
      break;
    case 'integration_order.reopened':
      f.status = 'enviado_vavi';
      f.vavi_status = 'Rascunho';
      f.vavi_order_id = null;
      break;
    case 'order.created':
      f.status = 'confirmado';
      f.vavi_status = d.status || d.newStatus || 'Open';
      break;
    case 'order.status_changed':
      f.status = 'confirmado';
      if (d.newStatus) f.vavi_status = String(d.newStatus);
      break;
    case 'order.tracking':
      f.status = 'confirmado';
      if (d.status) f.vavi_status = String(d.status);
      if (tr.trackingCode) f.tracking_code = String(tr.trackingCode);
      if (tr.trackingUrl) f.tracking_url = String(tr.trackingUrl);
      if (tr.carrierName || tr.serviceName) f.carrier = [tr.carrierName, tr.serviceName].filter(Boolean).join(' · ');
      break;
    default:
      return { ignored: evt.eventType };
  }
  if (order.cancel_reason) delete f.status; // cancelado no painel: só registra o que a Vavi informou
  await updateOrder(env, order.id, f);

  // Avisos ao organizador no WhatsApp
  if (evt.eventType === 'integration_order.failed') await notifyAdmin(env, order.id, 'erro_vavi');
  if (evt.eventType === 'integration_order.discarded') await notifyAdmin(env, order.id, 'descartado');

  // Avisos por e-mail ao cliente (cada um é enviado uma vez só)
  if (order.cancel_reason) return { ok: true, cancelado: true };
  const vs = String(f.vavi_status || '');
  if (['Delivered', 'Attended'].includes(vs)) await notifyOrder(env, order.id, 'entregue');
  else if (evt.eventType === 'order.tracking' && (f.tracking_code || ['Transit', 'Dispatch'].includes(vs))) await notifyOrder(env, order.id, 'enviado');
  else if (['Transit', 'Dispatch'].includes(vs)) await notifyOrder(env, order.id, 'enviado');
  else if (['Production', 'ProductionQueue'].includes(vs)) await notifyOrder(env, order.id, 'producao');
  return { ok: true };
}

// ------------------------------------------------------------------ Visão pública do pedido
export function publicOrder(o, env) {
  const buyer = parseJSON(o.buyer, {});
  const expired = o.status === 'aguardando_pagamento' && o.pix_expires_at < nowSec() && !o.customer_reported_at;
  return {
    id: o.id,
    cancelReason: o.status === 'cancelado' ? o.cancel_reason || null : null,
    status: expired ? 'expirado' : o.status,
    vaviStatus: o.vavi_status,
    createdAt: o.created_at,
    paidAt: o.paid_at,
    items: parseJSON(o.items, []),
    subtotal: o.subtotal,
    shipping: { name: o.shipping_name, amount: o.shipping_amount },
    total: o.total,
    buyer: { name: buyer.name, city: buyer.city, state: buyer.state },
    paymentMethod: o.payment_method || 'mercadopago',
    adjustment: round2(o.total - o.subtotal - o.shipping_amount),
    customerReported: !!o.customer_reported_at,
    pix:
      o.status === 'aguardando_pagamento' && !expired && o.pix_qr
        ? {
            qr: o.pix_qr,
            qrImage:
              o.payment_method === 'pix_direto'
                ? qrSvgDataUrl(o.pix_qr)
                : o.pix_qr_base64 ? `data:image/png;base64,${o.pix_qr_base64}` : null,
            ticketUrl: o.pix_ticket_url,
            expiresAt: o.pix_expires_at,
          }
        : null,
    tracking: o.tracking_code ? { code: o.tracking_code, url: o.tracking_url, carrier: o.carrier } : null,
    nsu: o.vavi_nsu,
    contactWhatsapp: env.CONTACT_WHATSAPP || null,
  };
}

export async function expireIfNeeded(env, order) {
  if (order.payment_method === 'pix_direto' && order.customer_reported_at) return order; // organizador vai conferir
  if (order.status === 'aguardando_pagamento' && order.pix_expires_at < nowSec() - 120) {
    // Confere uma última vez antes de expirar
    const fresh = await refreshPayment(env, order, { force: true }).catch(() => order);
    if (fresh.status === 'aguardando_pagamento') {
      await updateOrder(env, order.id, { status: 'expirado' });
      return getOrder(env, order.id);
    }
    return fresh;
  }
  return order;
}
