// Login do cliente: e-mail + código de 6 dígitos, sessão de 1 ano (renovada a cada visita)
import { HttpError, nowSec, clean, onlyDigits, isValidCPF, randomId, randomToken, safeEqual } from './util.js';
import { sendLoginCode, emailEnabled } from './email.js';

const SESSION_DAYS = 365;
const COOKIE = 'vq_session';
const CODE_TTL = 10 * 60;
const MAX_ATTEMPTS = 5;
const RESEND_WAIT = 60; // segundos entre envios
const MAX_SENDS_PER_HOUR = 5;

async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const normEmail = (e) => clean(e, 120).toLowerCase();
const validEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);
const codeHash = (env, email, code) => sha256(`${email}|${code}|${String(env.ADMIN_KEY || '').trim()}`);

export async function requestCode(env, rawEmail) {
  const email = normEmail(rawEmail);
  if (!validEmail(email)) throw new HttpError(400, 'E-mail inválido.');
  if (!emailEnabled(env)) throw new HttpError(503, 'O login por e-mail ainda não foi configurado na loja.');
  const now = nowSec();
  const row = await env.DB.prepare('SELECT * FROM login_codes WHERE email = ?').bind(email).first();
  if (row?.last_sent_at && now - row.last_sent_at < RESEND_WAIT) {
    throw new HttpError(429, `Aguarde ${RESEND_WAIT - (now - row.last_sent_at)} segundos para pedir outro código.`);
  }
  let windowStart = row?.window_start || now;
  let sends = row?.sends || 0;
  if (now - windowStart > 3600) { windowStart = now; sends = 0; }
  if (sends >= MAX_SENDS_PER_HOUR) throw new HttpError(429, 'Muitos códigos pedidos. Tente de novo em uma hora.');

  const n = crypto.getRandomValues(new Uint32Array(1))[0] % 1000000;
  const code = String(n).padStart(6, '0');
  await env.DB.prepare(
    `INSERT INTO login_codes (email, code_hash, expires_at, attempts, last_sent_at, window_start, sends) VALUES (?, ?, ?, 0, ?, ?, ?)
     ON CONFLICT(email) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0,
       last_sent_at = excluded.last_sent_at, window_start = excluded.window_start, sends = excluded.sends`
  )
    .bind(email, await codeHash(env, email, code), now + CODE_TTL, now, windowStart, sends + 1)
    .run();
  const r = await sendLoginCode(env, email, code);
  if (!r.ok) {
    // libera um novo pedido de código logo em seguida
    await env.DB.prepare('UPDATE login_codes SET last_sent_at = 0, sends = MAX(sends - 1, 0) WHERE email = ?').bind(email).run();
    if (r.skipped) throw new HttpError(503, 'Limite diário de e-mails da loja atingido. Tente de novo amanhã ou compre sem login.');
    throw new HttpError(502, 'Não conseguimos enviar o e-mail agora. Tente de novo em alguns minutos.');
  }
  return { sent: true, email };
}

export async function verifyCode(env, rawEmail, rawCode) {
  const email = normEmail(rawEmail);
  const code = onlyDigits(rawCode);
  const row = await env.DB.prepare('SELECT * FROM login_codes WHERE email = ?').bind(email).first();
  if (!row?.code_hash || row.expires_at < nowSec()) throw new HttpError(400, 'Código expirado. Peça um novo.');
  if (row.attempts >= MAX_ATTEMPTS) throw new HttpError(429, 'Muitas tentativas. Peça um novo código.');
  if (code.length !== 6 || !safeEqual(await codeHash(env, email, code), row.code_hash)) {
    await env.DB.prepare('UPDATE login_codes SET attempts = attempts + 1 WHERE email = ?').bind(email).run();
    const left = MAX_ATTEMPTS - row.attempts - 1;
    throw new HttpError(400, left > 0 ? `Código incorreto. Restam ${left} tentativa(s).` : 'Código incorreto. Peça um novo código.');
  }
  await env.DB.prepare('UPDATE login_codes SET code_hash = NULL WHERE email = ?').bind(email).run();

  const now = nowSec();
  let customer = await env.DB.prepare('SELECT * FROM customers WHERE email = ?').bind(email).first();
  if (!customer) {
    const id = 'C' + randomId(11);
    await env.DB.prepare('INSERT INTO customers (id, email, created_at, updated_at) VALUES (?, ?, ?, ?)').bind(id, email, now, now).run();
    customer = await env.DB.prepare('SELECT * FROM customers WHERE id = ?').bind(id).first();
  }
  // O dono do e-mail confirmou com o código: a conta fica confirmada e qualquer
  // sessão aberta por cadastro rápido (sem código) é encerrada.
  if (customer.verified === 0) {
    await env.DB.batch([
      env.DB.prepare('UPDATE customers SET verified = 1, updated_at = ? WHERE id = ?').bind(now, customer.id),
      env.DB.prepare('DELETE FROM sessions WHERE customer_id = ? AND verified = 0').bind(customer.id),
    ]);
    customer = await env.DB.prepare('SELECT * FROM customers WHERE id = ?').bind(customer.id).first();
  }
  const token = await createSession(env, customer.id, 1);
  return { token, customer };
}

async function createSession(env, customerId, verified) {
  const now = nowSec();
  const token = randomToken(32);
  await env.DB.prepare('INSERT INTO sessions (token_hash, customer_id, created_at, expires_at, last_seen_at, verified) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(await sha256(token), customerId, now, now + SESSION_DAYS * 86400, now, verified)
    .run();
  return token;
}

// E-mail já conhecido (tem conta ou pedidos)? Então precisa do código para entrar.
async function emailKnown(env, email) {
  const c = await env.DB.prepare('SELECT 1 FROM customers WHERE email = ?').bind(email).first();
  if (c) return true;
  const o = await env.DB.prepare('SELECT 1 FROM orders WHERE email = ? LIMIT 1').bind(email).first();
  return !!o;
}

// Passo 1 da identificação: e-mail novo -> cadastro rápido; e-mail conhecido -> código.
export async function startLogin(env, rawEmail) {
  const email = normEmail(rawEmail);
  if (!validEmail(email)) throw new HttpError(400, 'E-mail inválido.');
  if (!(await emailKnown(env, email))) return { mode: 'signup', email };
  const r = await requestCode(env, email);
  return { mode: 'code', email: r.email };
}

// Cadastro rápido (nome + e-mail), só para e-mail que ainda não tem conta.
// A conta nasce "não confirmada"; quando o dono do e-mail entrar com código,
// as sessões abertas assim são encerradas.
export async function quickSignup(env, rawEmail, rawName) {
  const email = normEmail(rawEmail);
  if (!validEmail(email)) throw new HttpError(400, 'E-mail inválido.');
  const name = clean(rawName, 100).replace(/\s+/g, ' ');
  if (name.split(' ').length < 2) throw new HttpError(400, 'Informe nome e sobrenome.');
  if (await emailKnown(env, email)) throw new HttpError(409, 'Este e-mail já tem cadastro. Entre com o código enviado por e-mail.');
  const now = nowSec();
  const id = 'C' + randomId(11);
  await env.DB.prepare('INSERT INTO customers (id, email, name, created_at, updated_at, verified) VALUES (?, ?, ?, ?, ?, 0)')
    .bind(id, email, name, now, now)
    .run();
  const customer = await env.DB.prepare('SELECT * FROM customers WHERE id = ?').bind(id).first();
  const token = await createSession(env, id, 0);
  return { token, customer };
}

function readCookie(request) {
  const m = (request.headers.get('cookie') || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([a-f0-9]{32,128})`));
  return m ? m[1] : null;
}

export function sessionCookie(request, token, maxAge = SESSION_DAYS * 86400) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

// Retorna { customer, token, renew } ou null
export async function getSession(env, request) {
  const token = readCookie(request);
  if (!token) return null;
  const hash = await sha256(token);
  const s = await env.DB.prepare('SELECT * FROM sessions WHERE token_hash = ?').bind(hash).first();
  if (!s || s.expires_at < nowSec()) return null;
  const customer = await env.DB.prepare('SELECT * FROM customers WHERE id = ?').bind(s.customer_id).first();
  if (!customer) return null;
  let renew = false;
  if (nowSec() - (s.last_seen_at || 0) > 86400) {
    // Renova por mais 1 ano a cada dia de uso: na prática, o cliente não é deslogado.
    await env.DB.prepare('UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE token_hash = ?')
      .bind(nowSec(), nowSec() + SESSION_DAYS * 86400, hash)
      .run();
    renew = true;
  }
  return { customer, token, renew };
}

export async function logout(env, request) {
  const token = readCookie(request);
  if (token) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(token)).run();
}

export async function requireSession(env, request) {
  const s = await getSession(env, request);
  if (!s) throw new HttpError(401, 'Entre com seu e-mail para continuar.');
  return s;
}

// ---------- perfil e endereços ----------
const maskCpf = (c) => (c && c.length === 11 ? `***.${c.slice(3, 6)}.${c.slice(6, 9)}-**` : null);

export async function profile(env, customer) {
  const { results } = await env.DB.prepare(
    'SELECT * FROM addresses WHERE customer_id = ? ORDER BY last_used_at DESC, created_at DESC LIMIT 10'
  )
    .bind(customer.id)
    .all();
  return {
    customer: {
      email: customer.email,
      name: customer.name || '',
      phone: customer.phone || '',
      cpfMasked: maskCpf(customer.cpf),
      hasCpf: !!customer.cpf,
    },
    addresses: (results || []).map((a) => ({
      id: a.id, cep: a.cep, street: a.street, number: a.number, complement: a.complement,
      neighborhood: a.neighborhood, city: a.city, state: a.state,
    })),
  };
}

export async function updateProfile(env, customer, body) {
  const f = {};
  if (body.name !== undefined) {
    const name = clean(body.name, 100).replace(/\s+/g, ' ');
    if (name && name.split(' ').length < 2) throw new HttpError(400, 'Informe nome e sobrenome.');
    f.name = name;
  }
  if (body.phone !== undefined) {
    const phone = onlyDigits(body.phone).slice(0, 13);
    if (phone && phone.length < 10) throw new HttpError(400, 'Telefone com DDD inválido.');
    f.phone = phone;
  }
  if (body.cpf !== undefined && body.cpf !== '') {
    const cpf = onlyDigits(body.cpf);
    if (!isValidCPF(cpf)) throw new HttpError(400, 'CPF inválido.');
    f.cpf = cpf;
  }
  const keys = Object.keys(f);
  if (keys.length) {
    await env.DB.prepare(`UPDATE customers SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
      .bind(...keys.map((k) => f[k]), nowSec(), customer.id)
      .run();
  }
  return env.DB.prepare('SELECT * FROM customers WHERE id = ?').bind(customer.id).first();
}

// Salva (ou reaproveita) o endereço usado numa compra
export async function rememberAddress(env, customerId, b) {
  const same = await env.DB.prepare(
    'SELECT id FROM addresses WHERE customer_id = ? AND cep = ? AND lower(street) = lower(?) AND lower(number) = lower(?) AND lower(COALESCE(complement, \'\')) = lower(?)'
  )
    .bind(customerId, b.cep, b.street, b.number, b.complement || '')
    .first();
  const now = nowSec();
  if (same) {
    await env.DB.prepare('UPDATE addresses SET neighborhood = ?, city = ?, state = ?, last_used_at = ? WHERE id = ?')
      .bind(b.neighborhood, b.city, b.state, now, same.id)
      .run();
    return same.id;
  }
  const id = 'A' + randomId(11);
  await env.DB.prepare(
    `INSERT INTO addresses (id, customer_id, cep, street, number, complement, neighborhood, city, state, created_at, last_used_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(id, customerId, b.cep, b.street, b.number, b.complement || '', b.neighborhood, b.city, b.state, now, now)
    .run();
  return id;
}

export async function getAddress(env, customerId, addressId) {
  return env.DB.prepare('SELECT * FROM addresses WHERE id = ? AND customer_id = ?').bind(String(addressId || ''), customerId).first();
}

export async function deleteAddress(env, customerId, addressId) {
  await env.DB.prepare('DELETE FROM addresses WHERE id = ? AND customer_id = ?').bind(String(addressId || ''), customerId).run();
}

// Depois de uma compra sem login, o cliente entra e "importa" os dados daquele pedido.
export async function importFromOrder(env, customer, order) {
  if (!order || order.email !== customer.email) throw new HttpError(404, 'Pedido não encontrado para esta conta.');
  const b = JSON.parse(order.buyer || '{}');
  const f = {};
  if (!customer.name && b.name) f.name = b.name;
  if (!customer.phone && b.phone) f.phone = b.phone;
  if (!customer.cpf && b.cpf) f.cpf = b.cpf;
  const keys = Object.keys(f);
  if (keys.length) {
    await env.DB.prepare(`UPDATE customers SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
      .bind(...keys.map((k) => f[k]), nowSec(), customer.id)
      .run();
  }
  if (b.cep && b.street) await rememberAddress(env, customer.id, b);
}
