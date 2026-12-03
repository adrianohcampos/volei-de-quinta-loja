// Cliente da API da VAVI Estampas (https://developers.vaviestampas.com.br)
import { getSetting, setSetting } from './db.js';
import { HttpError, decodeJwtPayload, parseJSON } from './util.js';

const base = (env) => (env.VAVI_API_BASE || 'https://api.printbee.com.br').replace(/\/$/, '');

async function requestToken(env) {
  if (!env.VAVI_CLIENT_ID || !env.VAVI_CLIENT_SECRET) {
    throw new HttpError(500, 'VAVI_CLIENT_ID / VAVI_CLIENT_SECRET não configurados.');
  }
  const url = `${base(env)}/api/Auth/Token`;
  // A doc usa "grantType" na tabela e "grant_type" no texto: enviamos os dois.
  let res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      grantType: 'client_credentials',
      grant_type: 'client_credentials',
      clientId: env.VAVI_CLIENT_ID,
      clientSecret: env.VAVI_CLIENT_SECRET,
    }),
  });
  if (res.status === 400 || res.status === 415) {
    // Alternativa: formulário no padrão OAuth.
    res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: env.VAVI_CLIENT_ID,
        client_secret: env.VAVI_CLIENT_SECRET,
        clientId: env.VAVI_CLIENT_ID,
        clientSecret: env.VAVI_CLIENT_SECRET,
      }),
    });
  }
  const text = await res.text();
  const data = parseJSON(text, {});
  const token = data.access_token || data.accessToken || data.token || data.data?.access_token || data.data?.accessToken;
  if (!res.ok || !token) {
    throw new HttpError(502, `Falha ao autenticar na Vavi (HTTP ${res.status}).`, { body: text.slice(0, 500) });
  }
  const expiresIn = Number(data.expires_in || data.expiresIn || 1800);
  await setSetting(env, 'vavi_token', token, Math.max(60, expiresIn - 120));
  return token;
}

export async function getToken(env, force = false) {
  if (!force) {
    const cached = await getSetting(env, 'vavi_token');
    if (cached) return cached;
  }
  return requestToken(env);
}

export async function vaviFetch(env, path, { method = 'GET', body, query } = {}) {
  const url = new URL(base(env) + path);
  if (query) for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null) url.searchParams.set(k, v);

  const doFetch = async (token) =>
    fetch(url, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/json',
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

  let res = await doFetch(await getToken(env));
  if (res.status === 401) res = await doFetch(await getToken(env, true));
  const text = await res.text();
  return { status: res.status, ok: res.ok, data: text ? parseJSON(text, { raw: text }) : null, text };
}

export async function getCustomerId(env) {
  if (env.VAVI_CUSTOMER_ID) return env.VAVI_CUSTOMER_ID;
  const payload = decodeJwtPayload(await getToken(env)) || {};
  const id = payload.customer_id || payload.customerId || payload.CustomerId;
  if (!id) throw new HttpError(500, 'Não achei o customer_id no token da Vavi. Defina VAVI_CUSTOMER_ID.');
  return id;
}

// ---- Catálogo ----
export async function listCatalogPage(env, pageNumber, pageSize = 50) {
  const r = await vaviFetch(env, '/api/Customers/Designs/Catalog', {
    query: { pageNumber, pageSize, sort: 'CreatedAt DESC' },
  });
  if (!r.ok) throw new HttpError(502, `Vavi catálogo HTTP ${r.status}`, { body: r.text?.slice(0, 300) });
  return r.data || {};
}

export async function getDesign(env, id) {
  const r = await vaviFetch(env, `/api/Customers/Designs/Catalog/${encodeURIComponent(id)}`);
  if (r.status === 204) return null; // fora de venda
  if (!r.ok) throw new HttpError(502, `Vavi design HTTP ${r.status}`);
  return r.data;
}

// ---- Frete ----
export async function simulateShipping(env, body) {
  return vaviFetch(env, '/api/Customers/Simulate', { method: 'POST', body });
}

// ---- Pedidos ----
export async function createIntegrationOrder(env, body) {
  return vaviFetch(env, '/api/Customers/Integrations/Orders', { method: 'POST', body });
}

export async function getIntegrationOrder(env, identifier) {
  return vaviFetch(env, `/api/Customers/Integrations/Orders/${encodeURIComponent(identifier)}`);
}

export async function getVaviOrder(env, identifier) {
  return vaviFetch(env, `/api/Customers/Orders/${encodeURIComponent(identifier)}`);
}

// ---- Webhooks ----
export const WEBHOOK_EVENTS = [
  'order.created',
  'order.status_changed',
  'order.tracking',
  'integration_order.received',
  'integration_order.converted',
  'integration_order.failed',
  'integration_order.discarded',
  'integration_order.reopened',
];

export async function listWebhooks(env, customerId) {
  return vaviFetch(env, `/api/Customers/${customerId}/Webhooks`);
}

export async function createWebhook(env, customerId, url) {
  return vaviFetch(env, `/api/Customers/${customerId}/Webhooks`, {
    method: 'POST',
    body: { url, name: 'Loja Vôlei de Quinta', eventTypes: JSON.stringify(WEBHOOK_EVENTS), customHeaders: null },
  });
}

export async function regenerateWebhookSecret(env, customerId, webhookId) {
  return vaviFetch(env, `/api/Customers/${customerId}/Webhooks/${webhookId}/Regenerate`, { method: 'POST' });
}

export async function pingWebhook(env, customerId, webhookId) {
  return vaviFetch(env, `/api/Customers/${customerId}/Webhooks/${webhookId}/Ping`, { method: 'POST' });
}
