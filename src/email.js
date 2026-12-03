// Envio de e-mail pelo Resend (plano grátis: 100/dia, 3.000/mês)
import { getSetting, setSetting, getOrder, updateOrder } from './db.js';
import { parseJSON } from './util.js';

const DAILY_LIMIT = 95; // um pouco abaixo do limite do Resend
const NOTIFY_LIMIT = 80; // avisos de pedido param antes, para sobrar envio de códigos de login

export const emailEnabled = (env) => !!env.RESEND_API_KEY;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const brl = (n) => 'R$ ' + Number(n || 0).toFixed(2).replace('.', ',');

async function bumpDailyCount(env, limit) {
  const day = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
  const key = `email_count_${day}`;
  const count = Number((await getSetting(env, key)) || 0);
  if (count >= limit) return false;
  await setSetting(env, key, String(count + 1), 2 * 86400);
  return true;
}

export async function sendEmail(env, { to, subject, html, text, kind = 'login' }) {
  if (!emailEnabled(env)) return { skipped: 'RESEND_API_KEY não configurada' };
  if (!(await bumpDailyCount(env, kind === 'login' ? DAILY_LIMIT : NOTIFY_LIMIT))) return { skipped: 'limite diário de e-mails' };
  let res;
  try {
    res = await fetch(`${(env.EMAIL_API_BASE || 'https://api.resend.com').replace(/\/$/, '')}/emails`, {
      method: 'POST',
      headers: { authorization: `Bearer ${String(env.RESEND_API_KEY).trim()}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        from: env.EMAIL_FROM || 'Vôlei de Quinta <onboarding@resend.dev>',
        to: [to],
        subject,
        html,
        text,
        ...(env.EMAIL_REPLY_TO ? { reply_to: env.EMAIL_REPLY_TO } : {}),
      }),
      signal: AbortSignal.timeout(10000),
    });
  } catch (e) {
    await setSetting(env, 'last_email_error', `${new Date().toISOString()} · falha de conexão com o Resend: ${e.message}`);
    return { error: 'conexão' };
  }
  if (!res.ok) {
    const body = await res.text();
    console.error('resend', res.status, body.slice(0, 300));
    let reason = body.slice(0, 300);
    try { reason = JSON.parse(body).message || reason; } catch {}
    await setSetting(env, 'last_email_error', `${new Date().toISOString()} · HTTP ${res.status}: ${reason}`);
    return { error: res.status, reason };
  }
  return { ok: true };
}

// ---------- modelos ----------
export async function siteOrigin(env) {
  return (env.PUBLIC_URL || (await getSetting(env, 'site_origin')) || '').replace(/\/$/, '');
}

function layout(origin, title, bodyHtml) {
  const logo = origin ? `<img src="${origin}/assets/emblema.png" width="64" alt="" style="display:block;margin:0 auto 12px">` : '';
  return `<!doctype html><html><body style="margin:0;background:#eef1f8;font-family:Arial,Helvetica,sans-serif;color:#0b1533">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#fff;border-radius:14px;border-top:5px solid #f4b41a">
  <tr><td style="padding:28px 28px 8px;text-align:center">${logo}
  <div style="font-size:13px;letter-spacing:2px;text-transform:uppercase;color:#d99a06;font-weight:bold">Vôlei de Quinta</div>
  <h1 style="font-size:22px;margin:8px 0 0">${esc(title)}</h1></td></tr>
  <tr><td style="padding:12px 28px 28px;font-size:15px;line-height:1.5">${bodyHtml}</td></tr>
  </table><p style="font-size:12px;color:#6b7591;margin:14px 0 0">Loja oficial Vôlei de Quinta${origin ? ` · <a href="${origin}" style="color:#6b7591">${esc(origin.replace(/^https?:\/\//, ''))}</a>` : ''}</p>
  </td></tr></table></body></html>`;
}

const button = (href, label) =>
  `<p style="text-align:center;margin:22px 0 4px"><a href="${href}" style="background:#f4b41a;color:#0b1533;text-decoration:none;font-weight:bold;padding:13px 24px;border-radius:10px;display:inline-block">${esc(label)}</a></p>`;

export async function sendLoginCode(env, email, code) {
  const origin = await siteOrigin(env);
  const html = layout(
    origin,
    'Seu código de acesso',
    `<p style="text-align:center">Use este código para entrar na loja:</p>
     <p style="text-align:center;font-size:34px;font-weight:bold;letter-spacing:8px;margin:10px 0;color:#0b1533">${esc(code)}</p>
     <p style="text-align:center;color:#6b7591;font-size:13px">Vale por 10 minutos. Se não foi você, ignore este e-mail.</p>`
  );
  return sendEmail(env, {
    to: email,
    subject: `${code} é o seu código da loja Vôlei de Quinta`,
    html,
    text: `Seu código de acesso à loja Vôlei de Quinta: ${code}\nVale por 10 minutos. Se não foi você, ignore este e-mail.`,
    kind: 'login',
  });
}

const NOTICES = {
  pago: {
    subject: (o) => `Pagamento confirmado · pedido ${o.id}`,
    title: 'Pagamento confirmado!',
    text: 'Recebemos o seu Pix. Seu pedido foi enviado para produção. A camiseta é feita sob encomenda e avisamos você em cada etapa.',
  },
  producao: {
    subject: (o) => `Seu pedido ${o.id} está em produção`,
    title: 'Em produção',
    text: 'Seu pedido entrou na fila de produção da fábrica. Assim que for despachado, mandamos o código de rastreio.',
  },
  enviado: {
    subject: (o) => `Seu pedido ${o.id} foi enviado`,
    title: 'Pedido a caminho!',
    text: 'Seu pedido saiu para entrega.',
  },
  cancelado: {
    subject: (o) => `Pedido ${o.id} cancelado`,
    title: 'Pedido cancelado',
    text: 'Seu pedido foi cancelado.',
  },
  entregue: {
    subject: (o) => `Pedido ${o.id} entregue`,
    title: 'Pedido entregue',
    text: 'O seu pedido consta como entregue. Bom jogo com a camisa nova! 🏐',
  },
};

// Envia o aviso uma única vez por tipo e por pedido. Nunca lança erro.
export async function notifyOrder(env, orderId, kind, extra = {}) {
  try {
    if (!emailEnabled(env) || !NOTICES[kind]) return;
    const o = await getOrder(env, orderId);
    if (!o?.email) return;
    const sent = new Set(String(o.notified || '').split(',').filter(Boolean));
    if (sent.has(kind)) return;
    sent.add(kind);
    await updateOrder(env, o.id, { notified: [...sent].join(',') }); // marca antes de enviar: evita duplicar
    const n = { ...NOTICES[kind] };
    if (kind === 'cancelado') {
      n.text = `Seu pedido foi cancelado. Motivo: ${extra.reason || 'não informado'}.` +
        (extra.wasPaid ? ' Como o pagamento já tinha sido feito, vamos devolver o valor pelo Pix.' : '') +
        ' Qualquer dúvida, é só responder este e-mail ou falar com a organização do grupo.';
    }
    const origin = await siteOrigin(env);
    const link = origin ? `${origin}/#/pedido/${o.id}?t=${o.access_token}` : null;
    const items = parseJSON(o.items, []);
    const tracking =
      kind === 'enviado' && o.tracking_code
        ? `<p style="background:#f4f6fb;border-radius:10px;padding:12px;text-align:center">${esc(o.carrier || 'Rastreio')}<br><b style="font-size:18px">${esc(o.tracking_code)}</b>${o.tracking_url ? `<br><a href="${esc(o.tracking_url)}" style="color:#0b1533">acompanhar entrega</a>` : ''}</p>`
        : '';
    const html = layout(
      origin,
      n.title,
      `<p>${esc(n.text)}</p>${tracking}
       <table role="presentation" width="100%" style="font-size:14px;border-top:1px solid #e3e7f1;margin-top:12px">
       ${items.map((l) => `<tr><td style="padding:6px 0">${l.qty}× ${esc(l.name)}</td><td align="right">${brl(l.total)}</td></tr>`).join('')}
       <tr><td style="padding:6px 0;border-top:1px solid #e3e7f1"><b>Total</b></td><td align="right" style="border-top:1px solid #e3e7f1"><b>${brl(o.total)}</b></td></tr></table>
       ${link ? button(link, 'Acompanhar pedido') : ''}`
    );
    const text = `${n.title}\n${n.text}\n${kind === 'enviado' && o.tracking_code ? `Rastreio: ${o.tracking_code} ${o.tracking_url || ''}\n` : ''}Pedido ${o.id} · Total ${brl(o.total)}${link ? `\nAcompanhe: ${link}` : ''}`;
    const r = await sendEmail(env, { to: o.email, subject: n.subject(o), html, text, kind: 'notify' });
    if (!r.ok) {
      sent.delete(kind); // libera nova tentativa no próximo evento
      await updateOrder(env, o.id, { notified: [...sent].join(',') });
    }
  } catch (e) {
    console.error('notifyOrder', e);
  }
}
