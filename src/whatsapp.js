// Avisos para o WhatsApp do organizador via CallMeBot (grátis, uso pessoal).
// https://www.callmebot.com/blog/free-api-whatsapp-messages/
import { getOrder, getSetting, setSetting } from './db.js';
import { parseJSON } from './util.js';

export const whatsappEnabled = (env) => !!(env.CALLMEBOT_PHONE && env.CALLMEBOT_APIKEY);

const brl = (n) => 'R$ ' + Number(n || 0).toFixed(2).replace('.', ',');
const fmtPhone = (d) => String(d || '').replace(/^(\d{2})(\d{4,5})(\d{4})$/, '($1) $2-$3');

// Envia texto para o WhatsApp do organizador. Nunca lança erro (não pode travar a venda).
export async function sendWhatsapp(env, text) {
  if (!whatsappEnabled(env)) return { skipped: true };
  try {
    const phone = '+' + String(env.CALLMEBOT_PHONE).replace(/\D/g, '');
    const url =
      `${(env.CALLMEBOT_API_BASE || 'https://api.callmebot.com').replace(/\/$/, '')}/whatsapp.php` +
      `?phone=${encodeURIComponent(phone)}&text=${encodeURIComponent(text.slice(0, 1500))}&apikey=${encodeURIComponent(env.CALLMEBOT_APIKEY)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    const body = (await res.text()).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    if (!res.ok || /error|invalid|not valid|apikey is/i.test(body)) {
      await setSetting(env, 'last_whatsapp_error', `HTTP ${res.status}: ${body.slice(0, 300)}`);
      return { error: res.status, body };
    }
    return { ok: true };
  } catch (e) {
    await setSetting(env, 'last_whatsapp_error', e.message).catch(() => {});
    return { error: e.message };
  }
}

async function adminLink(env, orderId) {
  const origin = (env.PUBLIC_URL || (await getSetting(env, 'site_origin')) || '').replace(/\/$/, '');
  return origin ? `${origin}/admin#${orderId}` : '';
}

function orderLines(o) {
  const buyer = parseJSON(o.buyer, {});
  const items = parseJSON(o.items, []);
  return [
    `👤 ${buyer.name || '-'}${buyer.phone ? ` · ${fmtPhone(buyer.phone)}` : ''}`,
    ...items.map((l) => `📦 ${l.qty}× ${l.name} — ${brl(l.total)}`),
    `🚚 ${o.shipping_name || 'Frete'} — ${brl(o.shipping_amount)}`,
    `📍 ${buyer.city || ''}/${buyer.state || ''}`,
  ];
}

// kind: novo | avisou_pagamento | pago_auto | erro_vavi | descartado
export async function notifyAdmin(env, orderId, kind) {
  if (!whatsappEnabled(env)) return;
  const o = await getOrder(env, orderId).catch(() => null);
  if (!o) return;
  const link = await adminLink(env, o.id);
  const direct = o.payment_method === 'pix_direto';
  let msg;
  switch (kind) {
    case 'novo':
      msg = [
        `🛒 *Novo pedido ${o.id}*`,
        direct ? `💰 Valor exato do Pix: *${brl(o.total)}*` : `💰 Total: *${brl(o.total)}* (Mercado Pago confirma sozinho)`,
        ...orderLines(o),
        direct ? `\nConfira no extrato um Pix de *${brl(o.total)}* e libere no painel:` : '\nAcompanhe no painel:',
        link,
      ];
      break;
    case 'avisou_pagamento':
      msg = [
        `💸 *Cliente avisou que pagou ${o.id}*`,
        `Procure no extrato um Pix de *${brl(o.total)}*.`,
        ...orderLines(o).slice(0, 1),
        `\nSe caiu, clique em *Marcar como pago*:`,
        link,
      ];
      break;
    case 'pago_auto':
      msg = [
        `✅ *Pedido ${o.id} pago* (${brl(o.total)})`,
        ...orderLines(o),
        `\nJá foi enviado à Vavi como rascunho: converta no portal da Vavi.`,
        link,
      ];
      break;
    case 'erro_vavi':
      msg = [`⚠️ *Pedido ${o.id}: erro ao enviar à Vavi*`, o.vavi_error ? String(o.vavi_error).slice(0, 200) : '', `\nVeja no painel:`, link];
      break;
    case 'descartado':
      msg = [`⚠️ *Pedido ${o.id} foi descartado na Vavi*`, `Se o cliente já pagou, faça o reembolso (${brl(o.total)}).`, link];
      break;
    default:
      return;
  }
  await sendWhatsapp(env, msg.filter((l) => l !== '').join('\n'));
}
