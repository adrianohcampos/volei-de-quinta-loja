import { nowSec } from './util.js';

export async function getSetting(env, key) {
  const row = await env.DB.prepare('SELECT value, expires_at FROM settings WHERE key = ?').bind(key).first();
  if (!row) return null;
  if (row.expires_at && row.expires_at < nowSec()) return null;
  return row.value;
}

export async function setSetting(env, key, value, ttlSec = null) {
  const exp = ttlSec ? nowSec() + ttlSec : null;
  await env.DB.prepare(
    'INSERT INTO settings (key, value, expires_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at'
  )
    .bind(key, value == null ? null : String(value), exp)
    .run();
}

// Trava simples (evita duas sincronizações ao mesmo tempo). Retorna true se conseguiu.
export async function acquireLock(env, key, ttlSec) {
  const now = nowSec();
  const res = await env.DB.prepare(
    `INSERT INTO settings (key, value, expires_at) VALUES (?, '1', ?)
     ON CONFLICT(key) DO UPDATE SET value = '1', expires_at = excluded.expires_at
     WHERE settings.expires_at IS NULL OR settings.expires_at < ?`
  )
    .bind(key, now + ttlSec, now)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

export async function releaseLock(env, key) {
  await env.DB.prepare('DELETE FROM settings WHERE key = ?').bind(key).run();
}

export async function getOrder(env, id) {
  return env.DB.prepare('SELECT * FROM orders WHERE id = ?').bind(id).first();
}

export async function updateOrder(env, id, fields) {
  const keys = Object.keys(fields);
  if (!keys.length) return;
  const sets = keys.map((k) => `${k} = ?`).join(', ');
  await env.DB.prepare(`UPDATE orders SET ${sets}, updated_at = ? WHERE id = ?`)
    .bind(...keys.map((k) => fields[k]), nowSec(), id)
    .run();
}
