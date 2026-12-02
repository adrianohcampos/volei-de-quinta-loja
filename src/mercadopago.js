// Pix via API de Pagamentos do Mercado Pago
import { HttpError, parseJSON, hmacHex } from './util.js';

const base = (env) => (env.MP_API_BASE || 'https://api.mercadopago.com').replace(/\/$/, '');

function auth(env) {
  if (!env.MP_ACCESS_TOKEN) throw new HttpError(500, 'MP_ACCESS_TOKEN não configurado.');
  return { authorization: `Bearer ${env.MP_ACCESS_TOKEN}` };
}

// Data no fuso de Brasília no formato aceito pelo MP: 2026-12-01T10:30:00.000-03:00
function toMpDate(epochSec) {
  return new Date((epochSec - 3 * 3600) * 1000).toISOString().replace('Z', '-03:00');
}

export async function createPixPayment(env, { orderId, total, description, buyer, expiresAt, notificationUrl }) {
  const [firstName, ...rest] = buyer.name.split(' ');
  const body = {
    transaction_amount: total,
    description,
    payment_method_id: 'pix',
    external_reference: orderId,
    date_of_expiration: toMpDate(expiresAt),
    statement_descriptor: 'VOLEIDEQUINTA',
    payer: {
      email: buyer.email,
      first_name: firstName,
      last_name: rest.join(' ') || firstName,
      identification: { type: 'CPF', number: buyer.cpf },
    },
    ...(notificationUrl ? { notification_url: notificationUrl } : {}),
  };
  const res = await fetch(`${base(env)}/v1/payments`, {
    method: 'POST',
    headers: { ...auth(env), 'content-type': 'application/json', 'x-idempotency-key': `pix-${orderId}` },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  const data = parseJSON(text, {});
  if (!res.ok) {
    throw new HttpError(502, 'Não foi possível gerar o Pix agora. Tente novamente em instantes.', {
      mp: data.message || text.slice(0, 300),
    });
  }
  const td = data.point_of_interaction?.transaction_data || {};
  return {
    id: String(data.id),
    status: data.status,
    qr: td.qr_code,
    qrBase64: td.qr_code_base64,
    ticketUrl: td.ticket_url,
  };
}

export async function getPayment(env, paymentId) {
  const res = await fetch(`${base(env)}/v1/payments/${encodeURIComponent(paymentId)}`, { headers: auth(env) });
  if (!res.ok) throw new HttpError(502, `Mercado Pago HTTP ${res.status}`);
  return res.json();
}

// Chave secreta que vai na URL de notificação (derivada do ADMIN_KEY).
export async function webhookKey(env) {
  return (await hmacHex(String(env.ADMIN_KEY || 'sem-chave').trim(), 'mp-webhook')).slice(0, 32);
}
