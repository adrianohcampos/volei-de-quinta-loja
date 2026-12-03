// Todas as rotas /api/* da loja
import { json, HttpError, nowSec, safeEqual, hmacHex, parseJSON } from './util.js';
import { getSetting, setSetting, getOrder } from './db.js';
import { maybeSync, runSync, listProducts, getProduct, priceItems } from './catalog.js';
import {
  quoteShipping, createCheckout, refreshPayment, expireIfNeeded, publicOrder,
  handleMercadoPagoWebhook, handleVaviEvent, sendOrderToVavi,
  paymentMode, reportPaid, markPaidManually, cancelOrder, setOrderCost, simulateFreight, buildPackage, checkVaviDraft,
} from './orders.js';
import { pixConfig } from './pix.js';
import {
  requestCode, verifyCode, startLogin, quickSignup, getSession, requireSession, sessionCookie, logout, profile, updateProfile,
  deleteAddress, importFromOrder,
} from './auth.js';
import { emailEnabled } from './email.js';
import { whatsappEnabled, sendWhatsapp } from './whatsapp.js';
import { adminOverview, setMapEntry, refreshMeasurements } from './measurements.js';
import { limit, peek, hit, clear, clientIp } from './ratelimit.js';
import { adminProducts, updateAdminProduct, moveFeatured, finance } from './admin.js';
import { webhookKey } from './mercadopago.js';
import {
  getToken, getCustomerId, listWebhooks, createWebhook, regenerateWebhookSecret, pingWebhook,
} from './vavi.js';

const readJson = async (request) => {
  try {
    return await request.json();
  } catch {
    throw new HttpError(400, 'JSON inválido.');
  }
};

// Painel: chave no cabeçalho Authorization. 10 erros em 15 min bloqueiam o IP por 15 min.
async function requireAdmin(request, env) {
  const h = request.headers.get('authorization') || '';
  const key = h.replace(/^Bearer\s+/i, '').trim();
  const configured = String(env.ADMIN_KEY || '').trim();
  if (!configured) {
    throw new HttpError(503, 'O segredo ADMIN_KEY não existe neste Worker. Cadastre em Settings > Variables and Secrets (nome exatamente ADMIN_KEY).');
  }
  if (configured.length < 12) {
    throw new HttpError(503, `A ADMIN_KEY cadastrada tem ${configured.length} caracteres; por segurança, o mínimo é 12. Troque o segredo por uma senha maior.`);
  }
  const failKey = `admin-fail:${clientIp(request)}`;
  if ((await peek(env, failKey, 900)) >= 10) throw new HttpError(429, 'Muitas tentativas erradas. O painel está bloqueado para este acesso por 15 minutos.');
  if (!safeEqual(key, configured)) {
    await hit(env, failKey, 900);
    throw new HttpError(401, 'Chave inválida.');
  }
}

// ------------------------------------------------------------------ Webhook da Vavi
async function vaviWebhook(request, env, waitUntil) {
  const raw = await request.text();
  const secret = await getSetting(env, 'vavi_webhook_secret');
  if (!secret) throw new HttpError(503, 'Webhook ainda não configurado (rode "Configurar webhook" no painel).');
  const header = request.headers.get('x-webhook-signature') || '';
  const parts = Object.fromEntries(header.split(',').map((p) => p.trim().split('=', 2)).filter((p) => p.length === 2));
  if (!parts.t || !parts.v1) throw new HttpError(401, 'Assinatura ausente.');
  const expected = await hmacHex(secret, `${parts.t}.${raw}`);
  if (!safeEqual(expected, parts.v1.toLowerCase())) throw new HttpError(401, 'Assinatura inválida.');
  if (Math.abs(nowSec() - Number(parts.t)) > 7 * 24 * 3600) throw new HttpError(401, 'Evento antigo demais.');

  const evt = parseJSON(raw, null);
  if (!evt) throw new HttpError(400, 'JSON inválido.');
  if (evt.test || evt.data?.test) return json({ ok: true, test: true });

  const eventId = evt.webhookSentId || request.headers.get('x-webhook-id');
  if (eventId) {
    const ins = await env.DB.prepare('INSERT OR IGNORE INTO webhook_events (id, source, received_at) VALUES (?, ?, ?)')
      .bind(String(eventId), 'vavi', nowSec())
      .run();
    if ((ins.meta?.changes ?? 0) === 0) return json({ ok: true, duplicate: true });
  }
  // Responde rápido e processa em seguida (recomendação da Vavi)
  waitUntil(
    handleVaviEvent(env, evt).catch(async (e) => {
      console.error('vavi webhook', e);
      if (eventId) await env.DB.prepare('DELETE FROM webhook_events WHERE id = ?').bind(String(eventId)).run();
    })
  );
  return json({ ok: true });
}

// ------------------------------------------------------------------ Admin
async function setupVaviWebhook(env, origin) {
  const base = env.PUBLIC_URL || origin;
  if (!base.startsWith('https://')) throw new HttpError(400, 'O webhook precisa de uma URL https pública (publique a loja antes).');
  const url = `${base}/api/webhooks/vavi`;
  const customerId = await getCustomerId(env);
  const list = await listWebhooks(env, customerId);
  const arr = Array.isArray(list.data) ? list.data : list.data?.items || list.data?.data || [];
  const existing = arr.find((w) => (w.url || w.Url) === url);
  let r;
  if (existing) {
    r = await regenerateWebhookSecret(env, customerId, existing.id || existing.Id);
  } else {
    r = await createWebhook(env, customerId, url);
  }
  if (!r.ok) throw new HttpError(502, `Vavi recusou o webhook (HTTP ${r.status}): ${(r.text || '').slice(0, 300)}`);
  const d = r.data || {};
  const secret = d.secret || d.data?.secret || d.Secret;
  const webhookId = d.id || d.data?.id || existing?.id;
  if (!secret) throw new HttpError(502, 'A Vavi não devolveu o secret do webhook.', { body: r.text?.slice(0, 300) });
  await setSetting(env, 'vavi_webhook_secret', secret);
  if (webhookId) await setSetting(env, 'vavi_webhook_id', webhookId);
  return { ok: true, url, webhookId, customerId, reused: !!existing };
}

async function admin(path, request, env, url) {
  await requireAdmin(request, env);
  const m = request.method;

  if (path === '/admin/status' && m === 'GET') {
    let vavi = 'ok';
    try {
      await getToken(env);
    } catch (e) {
      vavi = e.message;
    }
    const counts = await env.DB.prepare(
      `SELECT (SELECT COUNT(*) FROM products WHERE active = 1) AS products,
              (SELECT COUNT(*) FROM variations WHERE active = 1) AS variations,
              (SELECT COUNT(*) FROM orders) AS orders`
    ).first();
    return json({
      vavi,
      paymentMode: paymentMode(env),
      mercadoPago: env.MP_ACCESS_TOKEN ? 'configurado' : paymentMode(env) === 'mercadopago' ? 'FALTANDO MP_ACCESS_TOKEN' : 'não usado',
      pixDireto: (() => {
        try {
          const c = pixConfig(env);
          return `chave ${c.key} · ${c.name} · ${c.city}`;
        } catch (e) {
          return paymentMode(env) === 'pix_direto' ? 'FALTANDO: ' + e.message : 'não usado';
        }
      })(),
      counts,
      lastSync: Number((await getSetting(env, 'last_sync')) || 0),
      lastSyncStats: parseJSON(await getSetting(env, 'last_sync_stats'), null),
      webhookConfigured: !!(await getSetting(env, 'vavi_webhook_secret')),
      lastSimulateRaw: await getSetting(env, 'last_simulate_raw'),
      email: emailEnabled(env) ? `ativo · remetente ${env.EMAIL_FROM || 'onboarding@resend.dev'}` : 'desligado (falta RESEND_API_KEY)',
      lastEmailError: await getSetting(env, 'last_email_error'),
      whatsapp: whatsappEnabled(env) ? `ativo · +${String(env.CALLMEBOT_PHONE).replace(/\D/g, '').slice(0, 2)} •••• ${String(env.CALLMEBOT_PHONE).replace(/\D/g, '').slice(-4)}` : 'desligado (falta CALLMEBOT_PHONE / CALLMEBOT_APIKEY)',
      lastWhatsappError: await getSetting(env, 'last_whatsapp_error'),
      lastCatalogRaw: await getSetting(env, 'last_catalog_raw'),
      lastDesignRaw: await getSetting(env, 'last_design_raw'),
      mpWebhookUrl: `${env.PUBLIC_URL || url.origin}/api/webhooks/mercadopago?k=${await webhookKey(env)}`,
    });
  }
  if (path === '/admin/test-shipping' && m === 'POST') {
    const b = await readJson(request);
    const cep = String(b.cep || '').replace(/\D/g, '');
    if (cep.length !== 8) throw new HttpError(400, 'CEP inválido.');
    // Item de teste: o SKU informado ou a primeira variação à venda; quantidade opcional
    const v = b.sku
      ? await env.DB.prepare('SELECT sku, price, promo_price FROM variations WHERE sku = ? AND active = 1').bind(String(b.sku)).first()
      : await env.DB.prepare('SELECT sku, price, promo_price FROM variations WHERE active = 1 LIMIT 1').first();
    if (!v) throw new HttpError(400, 'Nenhum produto à venda para testar.');
    const qty = Math.min(50, Math.max(1, Math.floor(Number(b.qty) || 1)));
    const unit = v.promo_price && v.promo_price < v.price ? v.promo_price : v.price;
    const pkg = await buildPackage(env, [{ sku: v.sku, qty }]);
    const r = await simulateFreight(env, cep, Math.round(unit * qty * 100) / 100, pkg);
    return json({
      item: `${qty}× ${v.sku}`,
      medidas: pkg.usedRealMeasures ? 'reais (da Vavi)' : `estimadas (ITEM_WEIGHT_KG = ${env.ITEM_WEIGHT_KG || 0.25} kg)`,
      enviado: r.request,
      httpStatus: r.status,
      opcoesNaLoja: r.options,
      retiradaFiltrada: r.allOptions.filter((o) => !r.options.some((x) => x.name === o.name)),
      respostaBruta: r.raw,
      resultado: r.options.length ? 'ok' : 'NENHUMA opção reconhecida: a loja usaria a Entrega padrão',
    });
  }
  if (path === '/admin/test-whatsapp' && m === 'POST') {
    if (!whatsappEnabled(env)) throw new HttpError(400, 'Cadastre os segredos CALLMEBOT_PHONE e CALLMEBOT_APIKEY no Worker.');
    const r = await sendWhatsapp(env, `✅ *Teste da loja Vôlei de Quinta*\nOs avisos de pedido vão chegar aqui. ${new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}`);
    if (!r.ok) throw new HttpError(502, `CallMeBot recusou: ${r.body || r.error}`);
    return json({ ok: true });
  }
  if (path === '/admin/products' && m === 'GET') return json(await adminProducts(env));
  let pm = path.match(/^\/admin\/products\/([\w-]+)$/);
  if (pm && m === 'POST') return json(await updateAdminProduct(env, pm[1], await readJson(request)));
  pm = path.match(/^\/admin\/products\/([\w-]+)\/(up|down)$/);
  if (pm && m === 'POST') return json(await moveFeatured(env, pm[1], pm[2]));
  if (path === '/admin/finance' && m === 'GET') return json(await finance(env, url.searchParams.get('from'), url.searchParams.get('to')));
  if (path === '/admin/measurements' && m === 'GET') return json(await adminOverview(env));
  if (path === '/admin/measurements' && m === 'POST') {
    const b = await readJson(request);
    if (b.productName) await setMapEntry(env, String(b.productName), String(b.value || 'auto').trim());
    const r = await refreshMeasurements(env, { force: true });
    return json({ mensagem: r.listOk ? `Tabelas atualizadas (${r.tables} disponíveis na Vavi).` : 'Não consegui ler a lista de tabelas da Vavi; usei o que estava salvo.', ...(await adminOverview(env)) });
  }
  if (path === '/admin/sync' && m === 'POST') return json(await runSync(env, { detailsLimit: 40 }));
  if (path === '/admin/setup-webhook' && m === 'POST') return json(await setupVaviWebhook(env, url.origin));
  if (path === '/admin/ping-webhook' && m === 'POST') {
    const id = await getSetting(env, 'vavi_webhook_id');
    if (!id) throw new HttpError(400, 'Configure o webhook primeiro.');
    const r = await pingWebhook(env, await getCustomerId(env), id);
    return json({ status: r.status, body: r.data });
  }
  if (path === '/admin/orders' && m === 'GET') {
    const { results } = await env.DB.prepare('SELECT * FROM orders ORDER BY created_at DESC LIMIT 200').all();
    return json(
      (results || []).map((o) => ({
        ...publicOrder(o, env),
        rawStatus: o.status,
        buyer: parseJSON(o.buyer, {}),
        accessToken: o.access_token,
        mpPaymentId: o.mp_payment_id,
        vaviDraftId: o.vavi_draft_id,
        vaviOrderId: o.vavi_order_id,
        vaviError: o.vavi_error,
        paymentMethod: o.payment_method || 'mercadopago',
        customerReportedAt: o.customer_reported_at,
        cancelReason: o.cancel_reason,
        cancelledAt: o.cancelled_at,
        paidAt: o.paid_at,
        pix: null,
      }))
    );
  }
  let mm = path.match(/^\/admin\/orders\/([A-Z0-9]+)\/(resend|check-payment|mark-paid|cancel|check-vavi|cost)$/);
  if (mm && m === 'POST') {
    let o = await getOrder(env, mm[1]);
    if (!o) throw new HttpError(404, 'Pedido não encontrado.');
    if (mm[2] === 'check-vavi') {
      return json(await checkVaviDraft(env, o));
    }
    if (mm[2] === 'mark-paid') {
      o = await markPaidManually(env, o.id);
    } else if (mm[2] === 'cancel') {
      const b = await readJson(request);
      return json(await cancelOrder(env, o.id, b.reason, { notifyCustomer: b.notify !== false }));
    } else if (mm[2] === 'cost') {
      const b = await readJson(request);
      return json(await setOrderCost(env, o.id, b.cost));
    } else if (mm[2] === 'resend') {
      if (!['pago', 'erro_vavi', 'enviado_vavi'].includes(o.status)) throw new HttpError(400, 'Só pedidos pagos podem ser enviados.');
      o = await sendOrderToVavi(env, o);
      return json({ status: o.status, vaviDraftId: o.vavi_draft_id, vaviError: o.vavi_error, respostaVavi: await getSetting(env, 'last_vavi_send_raw') });
    } else {
      o = await refreshPayment(env, { ...o, status: o.status === 'expirado' ? 'aguardando_pagamento' : o.status }, { force: true });
    }
    return json({ status: o.status, vaviError: o.vavi_error });
  }
  throw new HttpError(404, 'Rota não encontrada.');
}

// ------------------------------------------------------------------ Roteador
export async function onRequest(context) {
  const { request, env } = context;
  const waitUntil = (p) => context.waitUntil(p);
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api/, '').replace(/\/$/, '') || '/';
  const m = request.method;

  try {
    if (!env.DB) throw new HttpError(500, 'Banco D1 não vinculado (binding "DB").');
    // Requisições que alteram dados só podem vir da própria loja (webhooks são a exceção)
    if (m !== 'GET' && m !== 'HEAD' && !path.startsWith('/webhooks/')) {
      const origin = request.headers.get('origin');
      if (origin && origin !== url.origin) throw new HttpError(403, 'Origem não permitida.');
    }

    if (path === '/config' && m === 'GET') {
      const min = Number(env.PRODUCTION_DAYS_MIN || 3);
      const max = Number(env.PRODUCTION_DAYS_MAX || min);
      return json({ productionDays: { min, max } }, 200, { 'cache-control': 'public, max-age=300' });
    }
    if (path === '/products' && m === 'GET') {
      await maybeSync(env, waitUntil);
      return json(await listProducts(env), 200, { 'cache-control': 'public, max-age=60' });
    }
    let mm = path.match(/^\/products\/([\w-]+)$/);
    if (mm && m === 'GET') {
      const p = await getProduct(env, mm[1]);
      if (!p) throw new HttpError(404, 'Produto indisponível.');
      return json(p, 200, { 'cache-control': 'public, max-age=60' });
    }
    if (path === '/cart/price' && m === 'POST') {
      const body = await readJson(request);
      return json(await priceItems(env, body.items));
    }
    if (path === '/shipping' && m === 'POST') {
      await limit(env, request, 'shipping', 80, 3600);
      return json(await quoteShipping(env, await readJson(request)));
    }
    if (path === '/checkout' && m === 'POST') {
      await limit(env, request, 'checkout', 15, 3600, 'Muitos pedidos em pouco tempo. Aguarde um pouco e tente de novo.');
      const session = await getSession(env, request);
      if (!session && emailEnabled(env)) throw new HttpError(401, 'Entre com seu e-mail para finalizar a compra.');
      return json(await createCheckout(env, url.origin, await readJson(request), session), 201);
    }

    // ---------- conta do cliente ----------
    // O e-mail pode vir digitado ou de um pedido (orderId + token do link do pedido)
    const emailFrom = async (b) => {
      if (b.orderId && b.token) {
        const o = await getOrder(env, String(b.orderId));
        if (!o || !safeEqual(o.access_token, String(b.token))) throw new HttpError(404, 'Pedido não encontrado.');
        return o.email;
      }
      return b.email;
    };
    if (path === '/auth/start' && m === 'POST') {
      await limit(env, request, 'auth-start', 15, 3600);
      const b = await readJson(request);
      await setSetting(env, 'site_origin', url.origin);
      if (!emailEnabled(env)) throw new HttpError(503, 'O cadastro ainda não foi configurado na loja.');
      const r = await startLogin(env, b.email);
      return json(r.mode === 'code' ? { mode: 'code', emailMasked: r.email.replace(/^(.{2})[^@]*(@.*)$/, '$1•••$2') } : { mode: 'signup' });
    }
    if (path === '/auth/signup' && m === 'POST') {
      await limit(env, request, 'auth-signup', 5, 3600, 'Muitos cadastros feitos daqui. Tente de novo mais tarde.');
      const b = await readJson(request);
      if (!emailEnabled(env)) throw new HttpError(503, 'O cadastro ainda não foi configurado na loja.');
      const { token, customer } = await quickSignup(env, b.email, b.name);
      return json(await profile(env, customer), 200, { 'set-cookie': sessionCookie(request, token) });
    }
    if (path === '/auth/request-code' && m === 'POST') {
      await limit(env, request, 'auth-start', 15, 3600);
      const b = await readJson(request);
      await setSetting(env, 'site_origin', url.origin);
      const r = await requestCode(env, await emailFrom(b));
      return json({ sent: true, emailMasked: r.email.replace(/^(.{2})[^@]*(@.*)$/, '$1•••$2') });
    }
    if (path === '/auth/verify' && m === 'POST') {
      await limit(env, request, 'auth-verify', 30, 3600);
      const b = await readJson(request);
      const { token, customer } = await verifyCode(env, await emailFrom(b), b.code);
      if (b.orderId && b.token) { b.importOrderId = b.orderId; b.importToken = b.token; }
      let c = customer;
      if (b.importOrderId && b.importToken) {
        const o = await getOrder(env, String(b.importOrderId));
        if (o && safeEqual(o.access_token, String(b.importToken))) {
          await importFromOrder(env, customer, o).catch(() => {});
          c = await env.DB.prepare('SELECT * FROM customers WHERE id = ?').bind(customer.id).first();
        }
      }
      return json(await profile(env, c), 200, { 'set-cookie': sessionCookie(request, token) });
    }
    if (path === '/auth/logout' && m === 'POST') {
      await logout(env, request);
      return json({ ok: true }, 200, { 'set-cookie': sessionCookie(request, '0'.repeat(32), 0) });
    }
    if (path === '/me' && m === 'GET') {
      const s = await getSession(env, request);
      if (!s) return json({ customer: null, loginEnabled: emailEnabled(env), loginRequired: emailEnabled(env) });
      return json({ ...(await profile(env, s.customer)), loginEnabled: true, loginRequired: true }, 200, s.renew ? { 'set-cookie': sessionCookie(request, s.token) } : {});
    }
    if (path === '/me' && m === 'PUT') {
      const s = await requireSession(env, request);
      const c = await updateProfile(env, s.customer, await readJson(request));
      return json(await profile(env, c));
    }
    mm = path.match(/^\/me\/addresses\/(A[A-Z0-9]+)$/);
    if (mm && m === 'DELETE') {
      const s = await requireSession(env, request);
      await deleteAddress(env, s.customer.id, mm[1]);
      return json(await profile(env, s.customer));
    }
    if (path === '/me/orders' && m === 'GET') {
      const s = await requireSession(env, request);
      const { results } = await env.DB.prepare(
        'SELECT id, access_token, created_at, status, vavi_status, total, items, tracking_code FROM orders WHERE email = ? ORDER BY created_at DESC LIMIT 50'
      )
        .bind(s.customer.email)
        .all();
      return json(
        (results || []).map((o) => ({
          id: o.id, token: o.access_token, createdAt: o.created_at, status: o.status, vaviStatus: o.vavi_status,
          total: o.total, items: parseJSON(o.items, []).map((l) => `${l.qty}× ${l.name}`), tracking: o.tracking_code,
        }))
      );
    }

    mm = path.match(/^\/orders\/([A-Z0-9]+)$/);
    if (mm && m === 'GET') {
      let o = await getOrder(env, mm[1]);
      if (!o || !safeEqual(o.access_token, url.searchParams.get('t') || '')) throw new HttpError(404, 'Pedido não encontrado.');
      o = await refreshPayment(env, o).catch(() => o);
      o = await expireIfNeeded(env, o);
      return json(publicOrder(o, env));
    }
    mm = path.match(/^\/orders\/([A-Z0-9]+)\/paid$/);
    if (mm && m === 'POST') {
      await limit(env, request, 'report-paid', 20, 3600);
      let o = await getOrder(env, mm[1]);
      if (!o || !safeEqual(o.access_token, url.searchParams.get('t') || '')) throw new HttpError(404, 'Pedido não encontrado.');
      o = await reportPaid(env, o);
      return json(publicOrder(o, env));
    }
    if (path === '/orders/lookup' && m === 'POST') {
      await limit(env, request, 'lookup', 10, 3600);
      const b = await readJson(request);
      const o = await getOrder(env, String(b.orderId || '').trim().toUpperCase());
      if (!o || o.email !== String(b.email || '').trim().toLowerCase()) throw new HttpError(404, 'Pedido não encontrado para este e-mail.');
      return json({ orderId: o.id, token: o.access_token });
    }

    if (path === '/webhooks/mercadopago' && m === 'POST') {
      if (!safeEqual(url.searchParams.get('k') || '', await webhookKey(env))) throw new HttpError(401, 'Não autorizado.');
      const body = parseJSON(await request.text(), {});
      waitUntil(handleMercadoPagoWebhook(env, url, body).catch((e) => console.error('mp webhook', e)));
      return json({ ok: true });
    }
    if (path === '/webhooks/vavi' && m === 'POST') return await vaviWebhook(request, env, waitUntil);

    if (path.startsWith('/admin/')) return await admin(path, request, env, url);

    throw new HttpError(404, 'Rota não encontrada.');
  } catch (e) {
    if (e instanceof HttpError) {
      if (e.status >= 500) console.error(e.message, e.extra || '');
      return json({ error: e.message }, e.status);
    }
    console.error(e);
    // Banco sem as tabelas/colunas de uma atualização: diz qual migração rodar
    const msg = String(e?.message || e);
    if (/no such (table|column)/i.test(msg)) {
      const m = /cancel_reason|vavi_cost|payment_fee|featured|unit_cost|rate_limits/i.test(msg) ? '0005_admin' : /verified/i.test(msg) ? '0004_cadastro_rapido' : /customers|addresses|login_codes|sessions|notified/i.test(msg) ? '0003_contas' : /payment_method|customer_reported_at/i.test(msg) ? '0002_pix_direto' : null;
      return json({
        error: m
          ? `O banco de dados da loja precisa ser atualizado: rode uma vez no Console do D1 o arquivo migrations/${m}.console.sql.`
          : 'O banco de dados da loja está incompleto: rode o schema.console.sql no Console do D1.',
      }, 500);
    }
    return json({ error: 'Erro interno. Tente novamente.' }, 500);
  }
}
