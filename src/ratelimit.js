// Limite de tentativas por IP (proteção contra abuso e força bruta).
// Se a tabela ainda não existir (migração 0005 não rodada), não bloqueia nada.
import { HttpError, nowSec } from './util.js';

export const clientIp = (request) =>
  request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'local';

// Conta +1 e lança 429 se passar de `max` dentro de `windowSec`.
export async function limit(env, request, bucket, max, windowSec, message = 'Muitas tentativas. Aguarde alguns minutos e tente de novo.') {
  const count = await hit(env, `${bucket}:${clientIp(request)}`, windowSec);
  if (count > max) throw new HttpError(429, message);
}

// Só consulta, sem contar (para o bloqueio do painel)
export async function peek(env, key, windowSec) {
  try {
    const row = await env.DB.prepare('SELECT count, window_start FROM rate_limits WHERE key = ?').bind(key).first();
    if (!row || row.window_start < nowSec() - windowSec) return 0;
    return row.count;
  } catch {
    return 0;
  }
}

export async function hit(env, key, windowSec) {
  const now = nowSec();
  try {
    const row = await env.DB.prepare(
      `INSERT INTO rate_limits (key, count, window_start) VALUES (?, 1, ?)
       ON CONFLICT(key) DO UPDATE SET
         count = CASE WHEN rate_limits.window_start < ? THEN 1 ELSE rate_limits.count + 1 END,
         window_start = CASE WHEN rate_limits.window_start < ? THEN ? ELSE rate_limits.window_start END
       RETURNING count`
    )
      .bind(key, now, now - windowSec, now - windowSec, now)
      .first();
    return row?.count || 1;
  } catch {
    return 0; // tabela ausente: não bloqueia
  }
}

export async function clear(env, key) {
  try { await env.DB.prepare('DELETE FROM rate_limits WHERE key = ?').bind(key).run(); } catch {}
}

export async function cleanup(env) {
  try { await env.DB.prepare('DELETE FROM rate_limits WHERE window_start < ?').bind(nowSec() - 2 * 86400).run(); } catch {}
}
