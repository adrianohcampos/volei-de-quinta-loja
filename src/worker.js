// Ponto de entrada do Worker: /api/* vai para o código da loja,
// o resto (site, imagens) é servido direto da pasta public/.
import { onRequest } from './api.js';
import { runSync } from './catalog.js';

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      return onRequest({ request, env, waitUntil: (p) => ctx.waitUntil(p) });
    }
    return env.ASSETS.fetch(request);
  },

  // Atualização do catálogo da Vavi de hora em hora (Cron Trigger)
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runSync(env).catch((e) => console.error('sync agendado', e)));
  },
};
