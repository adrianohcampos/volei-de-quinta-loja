// Loja Vôlei de Quinta — front-end (sem frameworks)
const app = document.getElementById('app');
const brl = (n) => Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const digits = (s) => String(s ?? '').replace(/\D/g, '');
const fmtPhone = (s) => digits(s).slice(0, 11).replace(/^(\d{2})(\d)/, '($1) $2').replace(/(\d{4,5})(\d{4})$/, '$1-$2');

// ---------- armazenamento local (com proteção) ----------
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} },
};
let cart = store.get('vq_cart', []); // [{sku, qty, productId, name, variant, image, price}]
const saveCart = () => { store.set('vq_cart', cart); store.del('vq_ship'); updateBadge(); };
function updateBadge() {
  const n = cart.reduce((s, l) => s + l.qty, 0);
  const el = document.getElementById('cart-count');
  el.textContent = n; el.hidden = n === 0;
}

// ---------- API ----------
async function api(path, opts = {}) {
  const res = await fetch('/api' + path, {
    ...opts,
    headers: { 'content-type': 'application/json', ...(opts.headers || {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Algo deu errado. Tente de novo.');
  return data;
}

function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 2600);
}

// ---------- sessão do cliente ----------
let me = null; // { customer, addresses } quando logado
let loginEnabled = false;
let loginRequired = false; // com o e-mail configurado, a compra exige identificação
async function loadMe() {
  try {
    const r = await api('/me');
    loginEnabled = !!r.loginEnabled;
    loginRequired = !!r.loginRequired;
    me = r.customer ? r : null;
  } catch { me = null; }
  renderAccountLink();
}
function renderAccountLink() {
  const a = document.getElementById('acct-link');
  const orders = document.getElementById('orders-link');
  if (me) {
    const first = (me.customer.name || me.customer.email).split(/[\s@]/)[0];
    a.textContent = `Olá, ${first}`; a.href = '#/conta'; a.hidden = false; orders.hidden = true;
  } else {
    a.textContent = 'Entrar'; a.href = '#/entrar'; a.hidden = !loginEnabled; orders.hidden = false;
  }
}

// Identificação: e-mail -> (e-mail novo) nome para cadastro rápido | (e-mail com conta) código de 6 dígitos.
// Com "order", usa o e-mail do pedido e vai direto para o código (convite pós-compra no modo antigo).
function mountLogin(container, { email = '', order = null, onDone, intro = '', cta = 'Continuar' }) {
  let step = order ? 'order' : 'email';
  let sentTo = '';
  const finish = (r) => { me = r; loginEnabled = true; renderAccountLink(); onDone && onDone(); };
  const draw = (msg = '') => {
    if (step === 'email' || step === 'order') {
      container.innerHTML = `${intro}
        <form data-login="email">
          ${order ? '' : `<div class="field"><label for="lg-email">Seu e-mail</label><input id="lg-email" type="email" autocomplete="email" inputmode="email" value="${esc(email)}" placeholder="voce@email.com" required></div>`}
          ${msg}<button class="btn block">${order ? 'Enviar código para o meu e-mail' : esc(cta)}</button>
        </form>`;
      container.querySelector('#lg-email')?.focus();
    } else if (step === 'signup') {
      container.innerHTML = `
        <form data-login="signup">
          <p class="muted" style="margin-top:0">Primeira compra? Só falta seu nome para criar seu cadastro.</p>
          <div class="field"><label>E-mail</label><div class="saved-val">${esc(email)} <button type="button" class="link-btn" data-login="change">trocar</button></div></div>
          <div class="field"><label for="lg-name">Nome completo</label><input id="lg-name" autocomplete="name" placeholder="Nome e sobrenome" required></div>
          ${msg}<button class="btn block">Criar cadastro e continuar</button>
          <p class="muted center" style="font-size:.78rem;margin:10px 0 0">Confira o e-mail: é por ele que você recebe os avisos do pedido e entra em outros aparelhos.</p>
        </form>`;
      container.querySelector('#lg-name').focus();
    } else {
      container.innerHTML = `
        <form data-login="code">
          <p class="muted" style="margin-top:0">Você já tem cadastro. Enviamos um código de 6 números para <b>${esc(sentTo)}</b> (confira também o spam).</p>
          <div class="field"><label for="lg-code">Código</label><input id="lg-code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]*" placeholder="000000" style="font-size:1.6rem;letter-spacing:.4em;text-align:center" required></div>
          ${msg}<button class="btn block">Entrar</button>
          <p class="center" style="margin:10px 0 0"><button type="button" class="link-btn" data-login="resend">Reenviar código</button>${order ? '' : ' · <button type="button" class="link-btn" data-login="change">Trocar e-mail</button>'}</p>
        </form>`;
      const c = container.querySelector('#lg-code');
      c.focus();
      c.addEventListener('input', () => { c.value = digits(c.value).slice(0, 6); if (c.value.length === 6) container.querySelector('form').requestSubmit(); });
    }
  };
  const sendCode = async () => {
    const r = await api('/auth/request-code', { method: 'POST', body: order ? { orderId: order.id, token: order.token } : { email } });
    sentTo = r.emailMasked; step = 'code'; draw();
  };
  container.onsubmit = async (e) => {
    e.preventDefault();
    const btn = container.querySelector('form .btn');
    btn.disabled = true;
    try {
      if (step === 'order') await sendCode();
      else if (step === 'email') {
        email = container.querySelector('#lg-email').value.trim().toLowerCase();
        const r = await api('/auth/start', { method: 'POST', body: { email } });
        if (r.mode === 'signup') { step = 'signup'; draw(); }
        else { sentTo = r.emailMasked; step = 'code'; draw(); }
      } else if (step === 'signup') {
        finish(await api('/auth/signup', { method: 'POST', body: { email, name: container.querySelector('#lg-name').value } }));
      } else {
        const code = container.querySelector('#lg-code').value;
        finish(await api('/auth/verify', { method: 'POST', body: order ? { orderId: order.id, token: order.token, code } : { email, code } }));
      }
    } catch (err) {
      if (/já tem cadastro/i.test(err.message)) { try { await sendCode(); return; } catch {} }
      draw(`<div class="msg err">${esc(err.message)}</div>`);
      if (step === 'signup') container.querySelector('#lg-name').value = '';
    }
  };
  container.onclick = async (e) => {
    const act = e.target.dataset?.login;
    if (act === 'change') { step = 'email'; draw(); }
    if (act === 'resend') { try { await sendCode(); toast('Código reenviado!'); } catch (err) { draw(`<div class="msg err">${esc(err.message)}</div>`); } }
  };
  draw();
}

// ---------- roteador ----------
let cleanup = null;
const routes = [
  [/^#?\/?$/, viewCatalog],
  [/^#\/p\/([\w-]+)$/, viewProduct],
  [/^#\/carrinho$/, viewCart],
  [/^#\/checkout$/, viewCheckout],
  [/^#\/pedido\/([A-Z0-9]+)$/, viewOrder],
  [/^#\/meus-pedidos$/, viewMyOrders],
  [/^#\/entrar$/, viewLogin],
  [/^#\/conta$/, viewAccount],
];
async function router() {
  if (cleanup) { cleanup(); cleanup = null; }
  const [hashPath, qs] = location.hash.split('?');
  const params = new URLSearchParams(qs || '');
  for (const [re, fn] of routes) {
    const m = (hashPath || '').match(re);
    if (m) {
      app.innerHTML = '<div class="loading">Carregando…</div>';
      window.scrollTo(0, 0);
      try { await fn(...m.slice(1), params); } catch (e) { app.innerHTML = `<div class="msg err">${esc(e.message)}</div>`; }
      if (!app.contains(document.activeElement) || document.activeElement === app) app.focus({ preventScroll: true }); // não rouba o foco de um campo da página
      return;
    }
  }
  location.hash = '#/';
}
window.addEventListener('hashchange', router);
updateBadge();
let config = { productionDays: { min: 3, max: 5 } };
await Promise.all([loadMe(), api('/config').then((c) => (config = c)).catch(() => {})]);
router();

// Quadro com o prazo de fabricação (configurável em PRODUCTION_DAYS_MIN/MAX)
function productionText() {
  const { min, max } = config.productionDays || {};
  if (!min && !max) return '';
  return min === max || !max ? `${min} dias úteis` : `de ${min} a ${max} dias úteis`;
}
function productionHTML() {
  const txt = productionText();
  if (!txt) return '';
  return `<div class="production-info">
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M2 21V9.5l5 3v-3l5 3v-3l5 3V3h4v18H2Zm4-4h2v-2H6v2Zm5 0h2v-2h-2v2Zm5 0h2v-2h-2v2Z"/></svg>
    <div><span class="production-label">Prazo de Produção:</span><span class="production-value">${txt}</span></div>
  </div>`;
}

// Prazo total = produção + envio, no mesmo formato do site da Vavi ("de 11 a 13 dias úteis")
function deliveryText(shipDays) {
  const { min = 0, max = min } = config.productionDays || {};
  const a = Number(shipDays) + Number(min || 0);
  const b = Number(shipDays) + Number(max || min || 0);
  return a === b ? `${a} dias úteis` : `de ${a} a ${b} dias úteis`;
}

// Ícones pequenos (SVG embutido)
const ICON = {
  zoom: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M10 3a7 7 0 0 1 5.6 11.2l4.6 4.6-1.4 1.4-4.6-4.6A7 7 0 1 1 10 3Zm0 2a5 5 0 1 0 0 10 5 5 0 0 0 0-10Zm-1 2h2v2h2v2h-2v2H9v-2H7V9h2V7Z"/></svg>',
  ruler: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M3 15.5 15.5 3 21 8.5 8.5 21 3 15.5Zm4.2-.5 1.4 1.4 1-1-1.4-1.4-1 1Zm2.4-2.4 2.1 2.1 1-1-2.1-2.1-1 1Zm2.5-2.5 1.4 1.4 1-1-1.4-1.4-1 1Zm2.4-2.4 2.1 2.1 1-1-2.1-2.1-1 1Z"/></svg>',
  receipt: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M5 2h14v20l-2.5-1.5L14 22l-2-1.5L10 22l-2.5-1.5L5 22V2Zm3 5v2h8V7H8Zm0 4v2h8v-2H8Zm0 4v2h5v-2H8Z"/></svg>',
  box: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M4 7 12 3l8 4v10l-8 4-8-4V7Zm8 2.2L17.5 6.6 12 4.2 6.5 6.6 12 9.2Z"/></svg>',
  truck: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M2 5h12v9h1V8h4l3 4v5h-2a2.5 2.5 0 0 1-5 0H9a2.5 2.5 0 0 1-5 0H2V5Zm15 5v2h3.2L19 10h-2ZM6.5 16a1 1 0 1 0 0 2 1 1 0 0 0 0-2Zm11 0a1 1 0 1 0 0 2 1 1 0 0 0 0-2Z"/></svg>',
  calc: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M6 2h12a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Zm1 3v4h10V5H7Zm0 7v2h2v-2H7Zm4 0v2h2v-2h-2Zm4 0v6h2v-6h-2Zm-8 4v2h2v-2H7Zm4 0v2h2v-2h-2Z"/></svg>',
};
const FREIGHT_NOTE = '<p class="freight-note">O prazo de entrega não contabiliza finais de semana e feriados.</p>';

// Resumo de valores: Itens, Frete e Total
function totalsHTML({ subtotal, freight, waiting = false }) {
  const hasFreight = Number.isFinite(freight);
  return `<div class="totals">
    <h3 class="sec-title totals-title">${ICON.receipt} Resumo</h3>
    <div class="trow"><span>${ICON.box} Itens:</span><b>${brl(subtotal)}</b></div>
    <div class="trow"><span>${ICON.truck} Frete:</span><b>${waiting ? '<span class="muted">calculando…</span>' : hasFreight ? (freight === 0 ? 'Grátis' : brl(freight)) : '<span class="muted">informe o CEP</span>'}</b></div>
    <div class="trow ttotal"><span>${ICON.calc} Total:</span><b>${hasFreight && !waiting ? brl(subtotal + freight) : brl(subtotal)}</b></div>
  </div>`;
}

// Opções de frete + aviso de prazo
function shipOptionsHTML(ship) {
  if (!ship?.options?.length) return '';
  return `<div class="ship-opts">${ship.options.map((o, i) => `
    <label class="ship-opt"><input type="radio" name="ship" value="${i}" ${i === ship.index ? 'checked' : ''}>
      <span class="grow">${esc(o.name)}${o.days != null ? `<small>Prazo: ${deliveryText(o.days)}</small>` : ''}</span><strong>${o.price === 0 ? 'Grátis' : brl(o.price)}</strong></label>`).join('')}
  </div>${FREIGHT_NOTE}`;
}

// ---------- vitrine ----------
async function viewCatalog(params) {
  const products = await api('/products');
  document.title = 'Loja Vôlei de Quinta';
  const norm = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  // categorias automáticas, na ordem em que aparecem, com contagem
  const cats = [];
  for (const p of products) {
    const c = cats.find((x) => x.slug === p.category.slug);
    if (c) c.count++; else cats.push({ ...p.category, count: 1 });
  }
  let cat = cats.some((c) => c.slug === params?.get('cat')) ? params.get('cat') : '';
  let q = params?.get('q') || '';
  const haystack = (p) => norm([p.name, p.productName, p.category.label, ...(p.colors || [])].join(' '));

  app.innerHTML = `
    <section class="hero">
      <div>
        <h1>Vista a camisa do <span>Vôlei de Quinta</span></h1>
        <p>Camisetas oficiais do grupo, produzidas sob demanda e entregues na sua casa. Escolha, pague com Pix e pronto.</p>
        <div class="pill-row"><span class="pill">Pix na hora</span><span class="pill">Feita sob encomenda</span><span class="pill">Rastreio do pedido</span></div>
      </div>
      <img src="/assets/emblema.webp" alt="Emblema Vôlei de Quinta">
    </section>
    ${products.length ? `
      <div class="toolbar">
        ${cats.length > 1 ? `<div class="cats" role="tablist" aria-label="Categorias">
          <button class="cat" data-cat="" role="tab">Todos <small>${products.length}</small></button>
          ${cats.map((c) => `<button class="cat" data-cat="${esc(c.slug)}" role="tab">${esc(c.label)} <small>${c.count}</small></button>`).join('')}
        </div>` : '<div></div>'}
        <label class="search">
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M10 3a7 7 0 0 1 5.6 11.2l4.6 4.6-1.4 1.4-4.6-4.6A7 7 0 1 1 10 3Zm0 2a5 5 0 1 0 0 10 5 5 0 0 0 0-10Z"/></svg>
          <input id="q" type="search" placeholder="Buscar produto, cor…" value="${esc(q)}" aria-label="Buscar produtos" autocomplete="off">
        </label>
      </div>
      <div id="results"></div>` : `
      <div class="empty panel"><img src="/assets/emblema.webp" alt=""><h2>Em breve</h2><p class="muted">As camisetas estão sendo preparadas. Volte daqui a pouco!</p></div>`}
  `;
  if (!products.length) return;

  function draw() {
    const words = norm(q).split(/\s+/).filter(Boolean);
    // sinônimos comuns: "camisa" acha "camiseta", "chapéu" acha "boné"...
    const SYN = { camisa: ['camiseta'], camisas: ['camiseta'], blusa: ['camiseta'], chapeu: ['bone'], bones: ['bone'], moleton: ['moletom'], casaco: ['moletom', 'jaqueta'] };
    const hit = (h, w) => h.includes(w) || (SYN[w] || []).some((x) => h.includes(x));
    const list = products.filter((p) => (!cat || p.category.slug === cat) && words.every((w) => hit(haystack(p), w)));
    document.querySelectorAll('.cat').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.cat === cat)));
    document.getElementById('results').innerHTML = list.length
      ? `<div class="grid">${list.map(cardHTML).join('')}</div>`
      : `<div class="empty panel"><h2>Nada encontrado</h2><p class="muted">Nenhum produto ${q ? `com “${esc(q)}”` : ''}${cat ? ` em ${esc(cats.find((c) => c.slug === cat)?.label)}` : ''}.</p><button class="btn ghost" id="clear">Limpar filtros</button></div>`;
    // mantém o filtro no endereço (dá para compartilhar o link), sem recarregar a página
    const qs = new URLSearchParams();
    if (cat) qs.set('cat', cat);
    if (q.trim()) qs.set('q', q.trim());
    const hash = '#/' + (qs.toString() ? `?${qs}` : '');
    if (location.hash !== hash) history.replaceState(null, '', hash);
  }
  draw();

  const input = document.getElementById('q');
  input.addEventListener('input', () => { q = input.value; draw(); });
  app.onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.cat !== undefined && b.classList.contains('cat')) { cat = b.dataset.cat; draw(); }
    if (b.id === 'clear') { cat = ''; q = ''; input.value = ''; draw(); }
  };
  cleanup = () => { app.onclick = null; };
}
function cardHTML(p) {
  const promo = p.regularPrice && p.price < p.regularPrice;
  return `<a class="card" href="#/p/${esc(p.id)}">
    <div class="img">${p.featured ? '<span class="feat">★ Destaque</span>' : ''}${p.cover ? `<img src="${esc(p.cover)}" alt="${esc(p.name)}" loading="lazy">` : '<img class="placeholder" src="/assets/emblema.webp" alt="">'}</div>
    <div class="body"><h3>${esc(p.name)}</h3>
      <span class="from">a partir de</span><br><span class="price">${brl(p.price)}${promo ? `<s>${brl(p.regularPrice)}</s>` : ''}</span>
    </div></a>`;
}

// ---------- produto ----------
async function viewProduct(id) {
  const p = await api('/products/' + id);
  document.title = `${p.name} · Vôlei de Quinta`;
  const attrs = p.attributes.length ? p.attributes : (p.variations[0]?.values || []).map((_, i) => `Opção ${i + 1}`);
  const choice = attrs.map(() => null);
  if (p.variations.length === 1) p.variations[0].values.forEach((v, i) => (choice[i] = v));
  let qty = 1;
  let photo = 0;
  const found = attrs.findIndex((a) => /tamanho|size/i.test(a));
  const sizeIdx = found >= 0 ? found : attrs.length - 1; // onde fica o link da tabela de medidas

  const valuesFor = (i) => [...new Set(p.variations.map((v) => v.values[i]))];
  const matches = (v, upto) => choice.every((c, j) => j === upto || c === null || v.values[j] === c);
  const selected = () => (choice.every((c) => c !== null) ? p.variations.find((v) => v.values.every((x, i) => x === choice[i])) : null);

  function render() {
    const sel = selected();
    const prices = p.variations.map((v) => v.price);
    const priceHTML = sel
      ? `${brl(sel.price)}${sel.regularPrice > sel.price ? `<s>${brl(sel.regularPrice)}</s>` : ''}`
      : Math.min(...prices) === Math.max(...prices) ? brl(prices[0]) : `<span class="from">a partir de </span>${brl(Math.min(...prices))}`;
    app.innerHTML = `
      <p><a href="#/" class="muted">← Voltar para a loja</a></p>
      <div class="product">
        <div class="gallery">
          <div class="main">${p.photos[photo]
            ? `<button class="zoomable" id="open-zoom" aria-label="Ampliar foto"><img src="${esc(p.photos[photo])}" alt="${esc(p.name)}"><span class="zoom-hint">${ICON.zoom} Ampliar</span></button>`
            : '<img class="placeholder" src="/assets/emblema.webp" alt="">'}</div>
          ${p.photos.length > 1 ? `<div class="thumbs">${p.photos.map((u, i) => `<button data-photo="${i}" aria-current="${i === photo}"><img src="${esc(u)}" alt="Foto ${i + 1}" loading="lazy"></button>`).join('')}</div>` : ''}
        </div>
        <div>
          <h1>${esc(p.name)}</h1>
          <div class="price">${priceHTML}</div>
          ${attrs.map((a, i) => `
            <div class="attr"><label>${esc(a)}${choice[i] ? `: <span style="color:var(--text)">${esc(choice[i])}</span>` : ''}</label>
              <div class="opts">${valuesFor(i).map((val) => {
                const possible = p.variations.some((v) => v.values[i] === val && matches(v, i));
                return `<button class="opt" data-attr="${i}" data-val="${esc(val)}" aria-pressed="${choice[i] === val}" ${possible ? '' : 'disabled'}>${esc(val)}</button>`;
              }).join('')}</div>
              ${p.measurements && i === sizeIdx ? `<button type="button" class="measure-link" id="open-measures">${ICON.ruler} Ver tabela de medidas</button>` : ''}
            </div>`).join('')}
          <div class="attr"><label>Quantidade</label>
            <div class="qty"><button data-q="-1" aria-label="Menos">−</button><span>${qty}</span><button data-q="1" aria-label="Mais">+</button></div>
          </div>
          <button class="btn block" id="add" ${sel ? '' : 'disabled'}>${sel ? 'Adicionar ao carrinho' : 'Escolha as opções'}</button>
          ${p.descriptionHtml ? `<div class="desc">${p.descriptionHtml}</div>` : ''}
        </div>
      </div>`;
  }
  render();
  app.onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.photo) { photo = Number(b.dataset.photo); render(); }
    else if (b.id === 'open-zoom') openLightbox(p.photos, photo, p.name, (i) => { photo = i; render(); });
    else if (b.dataset.attr) {
      const i = Number(b.dataset.attr);
      choice[i] = choice[i] === b.dataset.val ? null : b.dataset.val;
      // limpa escolhas que ficaram impossíveis
      choice.forEach((c, j) => { if (j !== i && c !== null && !p.variations.some((v) => v.values[j] === c && matches(v, j))) choice[j] = null; });
      render();
    } else if (b.dataset.q) { qty = Math.min(50, Math.max(1, qty + Number(b.dataset.q))); render(); }
    else if (b.id === 'open-measures') openMeasures(p.measurements, choice[sizeIdx]);
    else if (b.id === 'add') {
      const sel = selected(); if (!sel) return;
      const line = cart.find((l) => l.sku === sel.sku);
      if (line) line.qty = Math.min(50, line.qty + qty);
      else cart.push({ sku: sel.sku, qty, productId: p.id, name: p.name, variant: sel.values.join(' · '), image: p.photos[0] || '', price: sel.price });
      saveCart();
      toast('Adicionado ao carrinho!');
      setTimeout(() => (location.hash = '#/carrinho'), 400);
    }
  };
  cleanup = () => { app.onclick = null; closeMeasures(); closeLightbox(); };
}

// ---------- fotos em tela cheia com zoom ----------
// Computador: clique amplia no ponto clicado e o mouse percorre a foto.
// Celular: toque amplia, arrastar move, pinça dá zoom, deslizar troca de foto.
let lb = null;
function closeLightbox() {
  if (!lb) return;
  lb.el.remove();
  document.removeEventListener('keydown', lb.onKey);
  document.body.style.overflow = '';
  lb = null;
}
function openLightbox(photos, start, alt, onChange) {
  closeLightbox();
  const el = document.createElement('div');
  el.className = 'lightbox';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', 'Foto ampliada');
  el.innerHTML = `
    <button class="lb-btn lb-close" aria-label="Fechar">✕</button>
    ${photos.length > 1 ? '<button class="lb-btn lb-prev" aria-label="Foto anterior">‹</button><button class="lb-btn lb-next" aria-label="Próxima foto">›</button>' : ''}
    <div class="lb-stage"><img class="lb-img" alt="${esc(alt)}" draggable="false"></div>
    <div class="lb-bar"><span class="lb-count"></span><span class="lb-tip"></span></div>`;
  document.body.appendChild(el);
  document.body.style.overflow = 'hidden';
  const img = el.querySelector('.lb-img');
  const stage = el.querySelector('.lb-stage');
  const touchDevice = matchMedia('(hover: none)').matches;
  let i = start, s = 1, ox = 50, oy = 50;
  const pointers = new Map();
  let pinch = null, drag = null, moved = false;

  const apply = () => {
    img.style.transformOrigin = `${ox}% ${oy}%`;
    img.style.transform = `scale(${s})`;
    el.classList.toggle('zoomed', s > 1);
    el.querySelector('.lb-tip').textContent = s > 1
      ? (touchDevice ? 'Arraste para mover · toque para voltar' : 'Mova o mouse para percorrer · clique para voltar')
      : (touchDevice ? 'Toque para ampliar · pinça para zoom' : 'Clique na foto para ampliar');
  };
  const show = (n) => {
    i = (n + photos.length) % photos.length; s = 1; ox = oy = 50;
    img.src = photos[i];
    el.querySelector('.lb-count').textContent = photos.length > 1 ? `${i + 1} / ${photos.length}` : '';
    onChange && onChange(i);
    apply();
  };
  // posição (%) do ponto x,y dentro da foto, medida na caixa original (sem zoom)
  const box = () => {
    const sr = stage.getBoundingClientRect();
    return { left: sr.left + img.offsetLeft, top: sr.top + img.offsetTop, w: img.offsetWidth || 1, h: img.offsetHeight || 1 };
  };
  const originAt = (x, y) => {
    const r = box();
    return [Math.min(100, Math.max(0, ((x - r.left) / r.w) * 100)), Math.min(100, Math.max(0, ((y - r.top) / r.h) * 100))];
  };
  const clamp = () => { ox = Math.min(100, Math.max(0, ox)); oy = Math.min(100, Math.max(0, oy)); };

  img.addEventListener('pointerdown', (e) => {
    img.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moved = false;
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), s };
      if (s === 1) [ox, oy] = originAt((a.x + b.x) / 2, (a.y + b.y) / 2);
    } else drag = { x: e.clientX, y: e.clientY, ox, oy };
  });
  img.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'mouse' && s > 1 && !pointers.size) { [ox, oy] = originAt(e.clientX, e.clientY); apply(); return; }
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      s = Math.min(4, Math.max(1, pinch.s * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d));
      moved = true; apply();
    } else if (drag && e.pointerType !== 'mouse') {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 8) moved = true;
      if (s > 1) {
        const r = box();
        ox = drag.ox - (dx / (r.w * (s - 1))) * 100;
        oy = drag.oy - (dy / (r.h * (s - 1))) * 100;
        clamp(); apply();
      }
    }
  });
  const end = (e) => {
    const wasDrag = drag;
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (pointers.size) return;
    drag = null;
    if (!wasDrag) return;
    const dx = e.clientX - wasDrag.x;
    if (s === 1 && moved && photos.length > 1 && Math.abs(dx) > 50) return show(i + (dx < 0 ? 1 : -1)); // deslizar troca de foto
    if (!moved) {
      if (s > 1) { s = 1; ox = oy = 50; }
      else { [ox, oy] = originAt(e.clientX, e.clientY); s = 2.5; }
      apply();
    }
  };
  img.addEventListener('pointerup', end);
  img.addEventListener('pointercancel', (e) => { pointers.delete(e.pointerId); pinch = null; drag = null; });
  img.addEventListener('dblclick', (e) => e.preventDefault());

  el.addEventListener('click', (e) => {
    if (e.target.closest('.lb-close') || e.target === el || e.target === stage) closeLightbox();
    else if (e.target.closest('.lb-prev')) show(i - 1);
    else if (e.target.closest('.lb-next')) show(i + 1);
  });
  const onKey = (e) => {
    if (e.key === 'Escape') closeLightbox();
    else if (e.key === 'ArrowLeft' && photos.length > 1) show(i - 1);
    else if (e.key === 'ArrowRight' && photos.length > 1) show(i + 1);
  };
  document.addEventListener('keydown', onKey);
  lb = { el, onKey };
  show(start);
  el.querySelector('.lb-close').focus();
}

// ---------- tabela de medidas (janela) ----------
function closeMeasures() {
  document.getElementById('measures-modal')?.remove();
  document.removeEventListener('keydown', measuresKey);
  document.body.style.overflow = '';
}
function measuresKey(e) { if (e.key === 'Escape') closeMeasures(); }
function openMeasures(m, selectedSize) {
  if (!m) return;
  closeMeasures();
  const wrap = document.createElement('div');
  wrap.id = 'measures-modal';
  wrap.className = 'modal-backdrop';
  wrap.innerHTML = `
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="m-title">
      <header><h2 id="m-title">${ICON.ruler} ${esc(m.name)}</h2><button class="modal-x" data-close aria-label="Fechar">✕</button></header>
      <div class="modal-body">
        ${m.description ? `<p>${esc(m.description)}</p>` : ''}
        <p class="muted" style="font-size:.82rem">Medidas em <b>centímetros (cm)</b>, com a peça esticada sobre uma superfície plana.</p>
        <div class="measure-grid ${m.imageUrl ? '' : 'no-img'}">
          ${m.imageUrl ? `<img src="${esc(m.imageUrl)}" alt="Como as medidas são tiradas" loading="lazy">` : ''}
          <div class="table-wrap"><table class="measure-table">
            <thead><tr><th>Tamanho</th>${m.columns.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead>
            <tbody>${m.rows.map((r) => `<tr class="${selectedSize && r.label === selectedSize ? 'sel' : ''}"><th>${esc(r.label)}</th>${r.values.map((v) => `<td>${esc(v)}</td>`).join('')}</tr>`).join('')}</tbody>
          </table></div>
        </div>
      </div>
      <footer><button class="btn ghost" data-close>Fechar</button></footer>
    </div>`;
  wrap.addEventListener('click', (e) => { if (e.target === wrap || e.target.closest('[data-close]')) closeMeasures(); });
  document.body.appendChild(wrap);
  document.body.style.overflow = 'hidden';
  document.addEventListener('keydown', measuresKey);
  wrap.querySelector('.modal-x').focus();
}

// ---------- carrinho + frete ----------
async function repriceCart() {
  if (!cart.length) return { subtotal: 0, lines: [] };
  const r = await api('/cart/price', { method: 'POST', body: { items: cart.map(({ sku, qty }) => ({ sku, qty })) } });
  const bySku = Object.fromEntries(r.lines.map((l) => [l.sku, l]));
  const before = cart.length;
  cart = cart.filter((l) => bySku[l.sku]).map((l) => ({ ...l, price: bySku[l.sku].unitPrice }));
  if (cart.length !== before) { saveCart(); toast('Um item saiu de venda e foi removido.'); }
  store.set('vq_cart', cart);
  return r;
}

async function viewCart() {
  document.title = 'Carrinho · Vôlei de Quinta';
  const r = await repriceCart();
  if (!cart.length) {
    app.innerHTML = `<div class="empty panel"><img src="/assets/emblema.webp" alt=""><h2>Carrinho vazio</h2><p class="muted">Nada aqui ainda. Bora escolher uma camiseta?</p><a class="btn" href="#/">Ver camisetas</a></div>`;
    return;
  }
  let ship = store.get('vq_ship', null); // {quoteId, cep, options, index, subtotal}
  if (ship && Math.abs(ship.subtotal - r.subtotal) > 0.009) ship = null;
  // CEP: o do frete atual, o guardado neste navegador ou, para cliente logado em
  // aparelho novo, o do endereço usado mais recentemente na conta.
  let cep = digits(ship?.cep || store.get('vq_cep', '') || me?.addresses?.[0]?.cep || '');
  let pending = false;   // quantidade mudou e o frete vai ser recalculado
  let quoting = false;
  let timer = null;
  let msg = '';
  const fmtCep = (d) => digits(d).slice(0, 8).replace(/^(\d{5})(\d)/, '$1-$2');
  const localSubtotal = () => Math.round(cart.reduce((sum, l) => sum + l.price * l.qty, 0) * 100) / 100;

  function render() {
    const opt = !pending && !quoting ? ship?.options?.[ship.index] : null;
    const typed = document.getElementById('cep')?.value;
    app.innerHTML = `
      <h1>Seu carrinho</h1>
      <div class="two">
        <div class="panel">${cart.map((l, i) => `
          <div class="line">
            ${l.image ? `<img src="${esc(l.image)}" alt="">` : '<div></div>'}
            <div><div class="name">${esc(l.name)}</div><div class="meta">${esc(l.variant)} · ${brl(l.price)}</div>
              <div class="row" style="margin-top:6px"><div class="qty"><button data-i="${i}" data-q="-1" aria-label="Menos">−</button><span>${l.qty}</span><button data-i="${i}" data-q="1" aria-label="Mais">+</button></div>
              <button class="link-btn" data-rm="${i}">remover</button></div></div>
            <strong>${brl(l.price * l.qty)}</strong>
          </div>`).join('')}
        </div>
        <div class="panel">
          ${totalsHTML({ subtotal: pending ? localSubtotal() : r.subtotal, freight: opt?.price, waiting: pending || quoting })}
          ${productionHTML()}
          <h3 class="sec-title">${ICON.truck} Frete</h3>
          <form id="cep-form" class="row" style="flex-wrap:nowrap">
            <div class="field" style="flex:1;margin:0"><label for="cep">CEP de entrega</label><input id="cep" inputmode="numeric" autocomplete="postal-code" placeholder="00000-000" value="${esc(typed ?? fmtCep(cep))}" required></div>
            <button class="btn ghost" style="align-self:end">Calcular</button>
          </form>
          ${me?.addresses?.some((a) => a.cep !== cep) ? `<div class="row" style="margin-top:8px;gap:6px">${[...new Map(me.addresses.filter((a) => a.cep !== cep).map((a) => [a.cep, a])).values()].slice(0, 3).map((a) =>
            `<button type="button" class="chip" data-cep="${esc(a.cep)}">📍 ${esc(fmtCep(a.cep))} · ${esc(a.street.split(' ').slice(0, 3).join(' '))}</button>`).join('')}</div>` : ''}
          ${msg}
          ${pending || quoting ? '<p class="muted" style="margin:12px 0 0"><span class="pulse"></span>Recalculando frete…</p>' : shipOptionsHTML(ship)}
          <button class="btn block" id="go" style="margin-top:16px" ${opt ? '' : 'disabled'}>Continuar</button>
        </div>
      </div>`;
  }

  async function quote(c) {
    quoting = true; msg = ''; render();
    try {
      const q = await api('/shipping', { method: 'POST', body: { cep: c, items: cart.map(({ sku, qty }) => ({ sku, qty })) } });
      const keepName = ship?.options?.[ship.index]?.name; // mantém a transportadora escolhida, se ainda existir
      const idx = Math.max(0, q.options.findIndex((o) => o.name === keepName));
      ship = { quoteId: q.quoteId, cep: fmtCep(c), options: q.options, index: idx, subtotal: q.subtotal };
      cep = c; store.set('vq_ship', ship); store.set('vq_cep', c);
    } catch (err) { ship = null; msg = `<div class="msg err">${esc(err.message)}</div>`; }
    quoting = false;
    const typed = document.getElementById('cep'); if (typed) typed.value = fmtCep(cep);
    render();
  }

  // Mudou quantidade ou removeu item: atualiza na hora e recalcula o frete
  // 0,8 s depois do último clique (assim não consulta a cada clique).
  function cartChanged() {
    store.set('vq_cart', cart); updateBadge();
    if (!cart.length) { store.del('vq_ship'); clearTimeout(timer); return viewCart(); }
    const typed = digits(document.getElementById('cep')?.value);
    if (typed.length === 8) cep = typed;
    pending = true; msg = ''; render();
    clearTimeout(timer);
    timer = setTimeout(async () => {
      Object.assign(r, await repriceCart());
      pending = false;
      if (cep.length === 8) await quote(cep); else { ship = null; render(); }
    }, 800);
  }

  render();
  if (!ship && cep.length === 8) quote(cep); // CEP lembrado: já mostra o frete

  app.onsubmit = async (e) => {
    e.preventDefault();
    const c = digits(document.getElementById('cep').value);
    if (c.length !== 8) { msg = '<div class="msg err">Digite um CEP com 8 números.</div>'; return render(); }
    clearTimeout(timer); pending = false;
    if (!pending) Object.assign(r, await repriceCart());
    await quote(c);
  };
  app.onchange = (e) => { if (e.target.name === 'ship') { ship.index = Number(e.target.value); store.set('vq_ship', ship); render(); } };
  app.onclick = async (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.q) {
      const l = cart[Number(b.dataset.i)];
      l.qty = Math.min(50, Math.max(1, l.qty + Number(b.dataset.q)));
      cartChanged();
    } else if (b.dataset.rm) {
      cart.splice(Number(b.dataset.rm), 1);
      cartChanged();
    } else if (b.dataset.cep) {
      document.getElementById('cep').value = fmtCep(b.dataset.cep);
      document.getElementById('cep-form').requestSubmit();
    } else if (b.id === 'go') {
      if (!pending && !quoting) location.hash = !me && loginRequired ? '#/entrar?volta=checkout' : '#/checkout';
    }
  };
  cleanup = () => { clearTimeout(timer); app.onsubmit = app.onchange = app.onclick = null; };
}

// ---------- checkout ----------
async function viewCheckout() {
  document.title = 'Finalizar · Vôlei de Quinta';
  let ship = store.get('vq_ship', null);
  if (!cart.length || !ship) { location.hash = '#/carrinho'; return; }
  if (!me && loginRequired) { location.hash = '#/entrar?volta=checkout'; return; }
  const r = await repriceCart();
  const c = me?.customer || null;
  const saved = c ? { name: c.name, phone: c.phone } : store.get('vq_buyer', {});
  const v = (k, d = '') => esc(saved[k] ?? d);
  const addrs = me?.addresses || [];
  const fmtCep = (d) => digits(d).slice(0, 8).replace(/^(\d{5})(\d)/, '$1-$2');
  let addressId = addrs.find((a) => a.cep === digits(ship.cep))?.id || null; // endereço salvo escolhido (null = digitar)
  let editCpf = !c?.hasCpf;
  let quoting = false;
  let cepOk = true;      // CEP digitado foi encontrado
  let lookedUp = '';     // último CEP consultado
  const LOCKABLE = ['street', 'neighborhood', 'city', 'state'];
  const prefill = !c && digits(saved.cep) === digits(ship.cep); // visitante: dados guardados no aparelho

  function summaryHTML() {
    const opt = !quoting ? ship?.options?.[ship.index] : null;
    return `
      ${cart.map((l) => `<div class="sum"><span>${l.qty}× ${esc(l.name)} <small>(${esc(l.variant)})</small></span><span>${brl(l.price * l.qty)}</span></div>`).join('')}
      ${totalsHTML({ subtotal: r.subtotal, freight: opt?.price, waiting: quoting })}
      ${productionHTML()}
      <h3 class="sec-title">${ICON.truck} Frete${ship ? ` <small class="muted" style="text-transform:none;font-family:inherit;font-size:.8rem">para ${esc(fmtCep(ship.cep))}</small>` : ''}</h3>
      ${quoting ? '<p class="muted"><span class="pulse"></span>Calculando frete…</p>'
        : ship ? shipOptionsHTML(ship)
        : '<p class="muted">Informe um CEP válido para calcular o frete.</p>'}`;
  }
  const drawSummary = () => {
    document.getElementById('summary').innerHTML = summaryHTML();
    document.getElementById('pay').disabled = quoting || !ship || (!addressId && !cepOk);
  };

  function render() {
    app.innerHTML = `
      <p><a href="#/carrinho" class="muted">← Voltar ao carrinho</a></p>
      <h1>Finalizar pedido</h1>
      <ol class="flow"><li class="done">Carrinho</li><li class="done">Identificação</li><li class="now">Pagamento</li></ol>
      <form id="ck" class="two" novalidate>
        <div class="panel">
          <h3>Seus dados</h3>
          ${c ? `<p class="muted" style="margin-top:0">Comprando como <b>${esc(c.email)}</b> · <button type="button" class="link-btn" id="switch-acct">não é você?</button></p>` : ''}
          <div class="grid-form">
            <div class="field c6"><label for="name">Nome completo</label><input id="name" autocomplete="name" value="${v('name')}" required></div>
            ${c ? '' : `<div class="field c3"><label for="email">E-mail</label><input id="email" type="email" autocomplete="email" value="${v('email')}" required></div>`}
            <div class="field c3"><label for="phone">Celular (WhatsApp)</label><input id="phone" inputmode="tel" autocomplete="tel" placeholder="(11) 99999-9999" value="${esc(fmtPhone(saved.phone))}" required></div>
            ${editCpf
              ? `<div class="field c3"><label for="cpf">CPF</label><input id="cpf" inputmode="numeric" placeholder="000.000.000-00" required></div>`
              : `<div class="field c3"><label>CPF</label><div class="saved-val">${esc(c.cpfMasked)} <button type="button" class="link-btn" id="chg-cpf">alterar</button></div></div>`}
          </div>
          <h3 style="margin-top:10px">Endereço de entrega</h3>
          ${addrs.length ? `<div class="ship-opts" style="margin-bottom:12px">${addrs.map((a) => `
            <label class="ship-opt"><input type="radio" name="addr" value="${esc(a.id)}" ${addressId === a.id ? 'checked' : ''}>
              <span class="grow">${esc(a.street)}, ${esc(a.number)}${a.complement ? ' · ' + esc(a.complement) : ''}<small>${esc(a.neighborhood)} · ${esc(a.city)}/${esc(a.state)} · ${esc(fmtCep(a.cep))}</small></span></label>`).join('')}
            <label class="ship-opt"><input type="radio" name="addr" value="" ${addressId ? '' : 'checked'}><span class="grow">Outro endereço</span></label>
          </div>` : ''}
          <div id="addr-form" ${addressId ? 'hidden' : ''}>
            <div class="grid-form">
              <div class="field c2"><label for="cep">CEP</label><input id="cep" inputmode="numeric" autocomplete="postal-code" placeholder="00000-000" value="${esc(fmtCep(ship.cep))}" required></div>
              <div class="field c4 cep-help" id="cep-msg"><a href="https://buscacepinter.correios.com.br/app/endereco/index.php" target="_blank" rel="noopener">Não sei meu CEP</a></div>
              <div class="field c4"><label for="street">Rua</label><input id="street" autocomplete="address-line1" value="${prefill ? v('street') : ''}" required></div>
              <div class="field c2"><label for="number">Número</label><input id="number" value="${prefill ? v('number') : ''}" required></div>
              <div class="field c4"><label for="complement">Complemento</label><input id="complement" autocomplete="address-line2" value="${prefill ? v('complement') : ''}"></div>
              <div class="field c2"><label for="neighborhood">Bairro</label><input id="neighborhood" value="${prefill ? v('neighborhood') : ''}" required></div>
              <div class="field c3"><label for="city">Cidade</label><input id="city" value="${prefill ? v('city') : ''}" required></div>
              <div class="field c1"><label for="state">UF</label><input id="state" maxlength="2" value="${prefill ? v('state') : ''}" required></div>
            </div>
          </div>
        </div>
        <div class="panel">
          <h3>Seu pedido</h3>
          <div id="summary"></div>
          <div id="ck-msg"></div>
          <button class="btn block" id="pay" style="margin-top:14px">Gerar Pix</button>
          <p class="muted center" style="font-size:.8rem;margin:10px 0 0">Na próxima tela aparecem o QR Code e o Pix Copia e Cola. Seus dados são usados apenas para pagamento e entrega.</p>
        </div>
      </form>`;
    drawSummary();
    const mask = (el, fn) => el && el.addEventListener('input', () => (el.value = fn(digits(el.value))));
    mask(document.getElementById('cpf'), (d) => d.slice(0, 11).replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2'));
    mask(document.getElementById('phone'), (d) => d.slice(0, 11).replace(/^(\d{2})(\d)/, '($1) $2').replace(/(\d{4,5})(\d{4})$/, '$1-$2'));
    const cepEl = document.getElementById('cep');
    cepEl.addEventListener('input', () => { cepEl.value = fmtCep(cepEl.value); if (digits(cepEl.value).length === 8) onCep(); });
    cepEl.addEventListener('change', onCep); // ao sair do campo
    if (!addressId) lookupCep(digits(ship.cep), { keepTyped: prefill });
  }

  // Busca o endereço do CEP e trava os campos que o CEP define
  async function lookupCep(cep, { keepTyped = false, focusNext = false } = {}) {
    lookedUp = cep;
    const msg = document.getElementById('cep-msg');
    let a = null;
    try { a = await (await fetch(`https://viacep.com.br/ws/${cep}/json/`)).json(); } catch { a = null; }
    if (lookedUp !== cep) return; // usuário já digitou outro CEP
    if (a && a.erro) {
      cepOk = false;
      msg.innerHTML = '<span class="cep-err">CEP não encontrado. Confira os números.</span>';
      for (const id of LOCKABLE) { const el = document.getElementById(id); el.value = ''; el.readOnly = false; el.classList.remove('locked'); }
      drawSummary();
      return false;
    }
    cepOk = true;
    msg.innerHTML = '<a href="https://buscacepinter.correios.com.br/app/endereco/index.php" target="_blank" rel="noopener">Não sei meu CEP</a>';
    if (!a) return true; // serviço de CEP fora do ar: deixa o cliente preencher (o servidor confere depois)
    const vals = { street: a.logradouro, neighborhood: a.bairro, city: a.localidade, state: a.uf };
    for (const id of LOCKABLE) {
      const el = document.getElementById(id);
      if (vals[id]) { el.value = vals[id]; el.readOnly = true; el.classList.add('locked'); el.title = 'Definido pelo CEP'; }
      else { if (el.classList.contains('locked') || !keepTyped) el.value = ''; el.readOnly = false; el.classList.remove('locked'); el.title = ''; }
    }
    const next = ['street', 'number'].map((id) => document.getElementById(id)).find((el) => !el.readOnly && !el.value);
    if (focusNext && next) next.focus(); // só quando o cliente trocou o CEP
    return true;
  }

  async function requote(cep) {
    quoting = true; drawSummary();
    try {
      const q = await api('/shipping', { method: 'POST', body: { cep, items: cart.map(({ sku, qty }) => ({ sku, qty })) } });
      ship = { quoteId: q.quoteId, cep: fmtCep(cep), options: q.options, index: 0, subtotal: q.subtotal };
      store.set('vq_ship', ship);
    } catch (err) {
      ship = null;
      document.getElementById('ck-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`;
    }
    quoting = false; drawSummary();
  }

  async function onCep() {
    const cep = digits(document.getElementById('cep').value);
    if (cep.length !== 8) { cepOk = false; document.getElementById('cep-msg').innerHTML = '<span class="cep-err">Digite os 8 números do CEP.</span>'; drawSummary(); return; }
    if (cep === lookedUp && ship && digits(ship.cep) === cep) return;
    document.getElementById('ck-msg').innerHTML = '';
    const found = await lookupCep(cep, { focusNext: true });
    if (found !== false && cep !== digits(ship?.cep)) await requote(cep);
  }

  render();
  // ao abrir a página, foco no primeiro campo vazio (nome; se já veio do cadastro, o celular)
  (['name', 'phone', 'cpf'].map((id) => document.getElementById(id)).find((el) => el && !el.value) || document.getElementById('name'))?.focus();

  app.onchange = async (e) => {
    if (e.target.name === 'ship') { ship.index = Number(e.target.value); store.set('vq_ship', ship); drawSummary(); }
    if (e.target.name === 'addr') {
      addressId = e.target.value || null;
      document.getElementById('addr-form').hidden = !!addressId;
      const cep = addressId ? addrs.find((a) => a.id === addressId).cep : digits(document.getElementById('cep').value);
      if (!addressId) { lookedUp = ''; onCep(); }
      else if (cep !== digits(ship?.cep)) await requote(cep);
      else drawSummary();
    }
  };
  app.onclick = async (e) => {
    if (e.target.id === 'switch-acct') {
      await api('/auth/logout', { method: 'POST' }).catch(() => {});
      me = null; renderAccountLink(); location.hash = '#/entrar?volta=checkout'; return;
    }
    if (e.target.id !== 'chg-cpf') return;
    editCpf = true;
    const keep = Object.fromEntries(['name', 'phone', 'cep', ...LOCKABLE, 'number', 'complement'].map((id) => [id, document.getElementById(id)?.value]));
    render();
    for (const [id, val] of Object.entries(keep)) { const el = document.getElementById(id); if (el && val && !el.readOnly) el.value = val; }
    document.getElementById('cpf').focus();
  };

  app.onsubmit = async (e) => {
    e.preventDefault();
    const f = (id) => (document.getElementById(id)?.value || '').trim();
    const msg = document.getElementById('ck-msg');
    if (!addressId && digits(f('cep')) !== digits(ship?.cep)) { await onCep(); }
    if (!ship || quoting) { msg.innerHTML = '<div class="msg err">Informe o CEP para calcular o frete.</div>'; return; }
    if (!addressId && !cepOk) { msg.innerHTML = '<div class="msg err">CEP não encontrado. Confira os números.</div>'; return; }
    const buyer = { name: f('name'), phone: f('phone') };
    if (!c) buyer.email = f('email');
    if (editCpf) buyer.cpf = f('cpf');
    if (!addressId) Object.assign(buyer, { cep: digits(f('cep')), street: f('street'), number: f('number'), complement: f('complement'), neighborhood: f('neighborhood'), city: f('city'), state: f('state').toUpperCase() });
    const btn = document.getElementById('pay');
    btn.disabled = true; btn.textContent = 'Gerando Pix…'; msg.innerHTML = '';
    try {
      const res = await api('/checkout', { method: 'POST', body: { buyer, addressId, items: cart.map(({ sku, qty }) => ({ sku, qty })), quoteId: ship.quoteId, shippingIndex: ship.index } });
      if (!c) { const { cpf, ...keep } = buyer; store.set('vq_buyer', keep); }
      const mine = store.get('vq_orders', []);
      mine.unshift({ id: res.orderId, t: res.token, at: Date.now() }); store.set('vq_orders', mine.slice(0, 30));
      cart = []; saveCart();
      if (c) loadMe(); // atualiza endereços/dados salvos
      location.hash = `#/pedido/${res.orderId}?t=${res.token}`;
    } catch (err) {
      if (/Entre com seu e-mail/i.test(err.message)) { me = null; renderAccountLink(); location.hash = '#/entrar?volta=checkout'; return; }
      msg.innerHTML = `<div class="msg err">${esc(err.message)}</div>`;
      btn.disabled = false; btn.textContent = 'Gerar Pix';
      if (/frete|preços/i.test(err.message)) await requote(addressId ? addrs.find((a) => a.id === addressId).cep : digits(f('cep')));
    }
  };
  cleanup = () => { app.onsubmit = app.onchange = app.onclick = null; };
}

// ---------- pedido / pagamento / acompanhamento ----------
const STEP_BY_VAVI = {
  Open: 3, WaitingPayment: 3, PaymentReceived: 3, ProductionQueue: 3, Production: 3, ProductionCompleted: 3,
  WaitingFinalPayment: 3, UnderReview: 3, Dispatch: 4, Transit: 4, Delivered: 5, Attended: 5,
};
const VAVI_LABEL = {
  Rascunho: 'Pedido recebido pela fábrica, aguardando conferência', Open: 'Pedido aberto na fábrica', WaitingPayment: 'Aguardando liberação da fábrica',
  PaymentReceived: 'Liberado para produção', ProductionQueue: 'Na fila de produção', Production: 'Em produção', ProductionCompleted: 'Produção concluída',
  WaitingFinalPayment: 'Aguardando liberação de envio', Dispatch: 'Preparando envio', Transit: 'A caminho', Delivered: 'Entregue', Attended: 'Entregue',
  UnderReview: 'Em análise pela fábrica', Lost: 'Extraviado: fale com a organização', Returned: 'Devolvido: fale com a organização', Canceled: 'Cancelado pela fábrica: fale com a organização',
};

async function viewOrder(id, params) {
  const t = params.get('t');
  let timer = null; let poll = null;
  cleanup = () => { clearInterval(timer); clearTimeout(poll); app.onclick = null; };

  app.innerHTML = '<div id="order-main"></div><div id="save-card"></div>';
  const main = document.getElementById('order-main');
  let saveShown = false;

  // Convite para salvar os dados (fica fora da área que atualiza sozinha)
  function showSaveCard(o) {
    if (saveShown || me || !loginEnabled || ['expirado', 'cancelado', 'erro_pagamento'].includes(o.status)) return;
    saveShown = true;
    const card = document.getElementById('save-card');
    card.innerHTML = `<div class="panel save-card"><h3>Compre mais rápido da próxima vez</h3><div id="save-login"></div></div>`;
    mountLogin(document.getElementById('save-login'), {
      order: { id, token: t },
      intro: '<p class="muted" style="margin-top:0">Confirme seu e-mail com um código e guardamos seus dados e endereço. Na próxima compra, é só escolher a camiseta e gerar o Pix. Você também recebe os avisos do pedido por e-mail.</p>',
      onDone: () => { card.innerHTML = '<div class="msg ok">Pronto! Seus dados foram salvos e você está conectado neste aparelho.</div>'; },
    });
  }

  async function load() {
    const o = await api(`/orders/${id}?t=${encodeURIComponent(t || '')}`);
    document.title = `Pedido ${o.id} · Vôlei de Quinta`;
    render(o);
    showSaveCard(o);
    if (o.status === 'aguardando_pagamento') poll = setTimeout(load, o.paymentMethod === 'pix_direto' ? 15000 : 5000);
    else if (['pago', 'enviado_vavi'].includes(o.status)) poll = setTimeout(load, 20000);
  }

  function render(o) {
    clearInterval(timer);
    const wa = o.contactWhatsapp ? `<a href="https://wa.me/${esc(o.contactWhatsapp)}?text=${encodeURIComponent('Olá! Sobre meu pedido ' + o.id)}" target="_blank" rel="noopener">falar com a organização</a>` : 'falar com a organização';
    const summary = `
      <div class="panel" style="margin-top:18px">
        <h3>Itens</h3>
        ${o.items.map((l) => `<div class="sum"><span>${l.qty}× ${esc(l.name)}</span><span>${brl(l.total)}</span></div>`).join('')}
        <div class="sum"><span>Frete · ${esc(o.shipping.name)}</span><span>${brl(o.shipping.amount)}</span></div>
        ${o.adjustment < 0 ? `<div class="sum"><span>Desconto de identificação do Pix</span><span>−${brl(-o.adjustment)}</span></div>` : ''}
        <div class="sum total"><span>Total</span><span>${brl(o.total)}</span></div>
      </div>`;

    if (o.status === 'aguardando_pagamento' && o.pix) {
      const direct = o.paymentMethod === 'pix_direto';
      const waPaid = o.contactWhatsapp
        ? `<a class="btn ghost" target="_blank" rel="noopener" href="https://wa.me/${esc(o.contactWhatsapp)}?text=${encodeURIComponent(`Olá! Paguei o pedido ${o.id} da loja Vôlei de Quinta (${brl(o.total)}). Segue o comprovante.`)}">Enviar comprovante no WhatsApp</a>`
        : '';
      const statusLine = direct
        ? o.customerReported
          ? '<span class="pulse"></span>Recebemos seu aviso! O organizador vai conferir o pagamento e esta página atualiza sozinha.'
          : '<span class="pulse"></span>Aguardando pagamento · válido até <b>' + new Date(o.pix.expiresAt * 1000).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) + '</b>'
        : '<span class="pulse"></span>Aguardando pagamento · expira em <span class="timer" id="timer">--:--</span>';
      main.innerHTML = `
        <h1>Pague com Pix</h1>
        <p class="muted">Pedido <strong>${esc(o.id)}</strong>. ${direct
          ? 'Pague o valor <b>exato</b> abaixo. A confirmação é feita pelo organizador do grupo.'
          : 'Assim que o pagamento cair, esta tela atualiza sozinha.'}</p>
        <div class="panel pix">
          ${o.pix.qrImage ? `<img class="qr" alt="QR Code Pix" src="${esc(o.pix.qrImage)}">` : ''}
          <div>
            <p style="margin:0">${statusLine}</p>
            <p class="muted" style="margin:.6em 0 0">Abra o app do seu banco, escolha <b>Pix › Ler QR Code</b> ou use o <b>Pix Copia e Cola</b>:</p>
            <div class="copy-box"><div class="field" style="flex:1;margin:0"><input id="pixcode" readonly value="${esc(o.pix.qr)}" aria-label="Código Pix copia e cola"></div><button class="btn" id="copy">Copiar</button></div>
            <p style="font-size:1.4rem;font-weight:800;margin:6px 0">${brl(o.total)}</p>
            ${direct && !o.customerReported ? `<div class="row" style="margin-top:12px"><button class="btn" id="paid">Já paguei</button>${waPaid}</div>` : ''}
            ${direct && o.customerReported ? `<div class="row" style="margin-top:12px">${waPaid}</div>` : ''}
          </div>
        </div>${summary}`;
      if (!direct) {
        const tick = () => {
          const s = Math.max(0, o.pix.expiresAt - Math.floor(Date.now() / 1000));
          const el = document.getElementById('timer');
          if (el) el.textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
          if (s === 0) { clearInterval(timer); clearTimeout(poll); load(); }
        };
        tick(); timer = setInterval(tick, 1000);
      }
      return;
    }

    if (o.status === 'cancelado' && o.cancelReason) {
      main.innerHTML = `<div class="empty panel"><img src="/assets/emblema.webp" alt=""><h2>Pedido cancelado</h2>
        <p class="muted">O pedido <b>${esc(o.id)}</b> foi cancelado.</p>
        <div class="msg err" style="text-align:left;max-width:520px;margin:12px auto"><b>Motivo:</b> ${esc(o.cancelReason)}</div>
        ${o.paidAt ? `<p class="muted">Como o pagamento já tinha sido feito, o valor será devolvido pelo Pix. Dúvidas? ${wa}.</p>` : `<p class="muted">Dúvidas? ${wa}.</p>`}
        <a class="btn" href="#/">Voltar para a loja</a></div>${summary}`;
      return;
    }
    if (o.status === 'expirado' || o.status === 'cancelado' || o.status === 'erro_pagamento') {
      main.innerHTML = `<div class="empty panel"><img src="/assets/emblema.webp" alt=""><h2>${o.status === 'cancelado' ? (o.paymentMethod === 'pix_direto' ? 'Pedido cancelado' : 'Pagamento não aprovado') : 'Pix expirado'}</h2>
        <p class="muted">${o.status === 'cancelado' && o.paymentMethod === 'pix_direto' ? `O pedido <b>${esc(o.id)}</b> foi cancelado.` : `O pedido <b>${esc(o.id)}</b> não foi pago a tempo.`} Se você pagou, ${wa} com o comprovante.</p>
        <a class="btn" href="#/">Voltar para a loja</a></div>${summary}`;
      return;
    }

    let step = 2;
    if (o.status === 'confirmado') step = STEP_BY_VAVI[o.vaviStatus] ?? 3;
    const problem = ['Lost', 'Returned', 'Canceled'].includes(o.vaviStatus) || o.status === 'descartado_vavi';
    const labels = ['Pedido feito', 'Pagamento confirmado', 'Em produção', 'A caminho', 'Entregue'];
    const statusText = problem
      ? (VAVI_LABEL[o.vaviStatus] || 'Houve um problema com o pedido: a organização vai entrar em contato.')
      : o.status === 'confirmado' ? (VAVI_LABEL[o.vaviStatus] || 'Em produção')
      : 'Pagamento confirmado! Seu pedido foi enviado para produção.';
    main.innerHTML = `
      <h1>Pedido ${esc(o.id)}</h1>
      <div class="msg ${problem ? 'err' : 'ok'}">${esc(statusText)}</div>
      <ol class="steps">${labels.map((l, i) => `<li class="${i + 1 <= step ? 'done' : i === step ? 'now' : ''}">${l}</li>`).join('')}</ol>
      ${o.tracking ? `<div class="panel"><h3>Rastreio</h3><p style="margin:0">${esc(o.tracking.carrier || 'Transportadora')}: <b>${esc(o.tracking.code)}</b>
        ${o.tracking.url ? ` · <a href="${esc(o.tracking.url)}" target="_blank" rel="noopener">acompanhar entrega</a>` : ''}</p></div>` : ''}
      <p class="muted">Guarde o link desta página para acompanhar. Dúvidas? ${wa}.</p>
      ${summary}`;
  }

  app.onclick = async (e) => {
    if (e.target.id === 'paid') {
      e.target.disabled = true;
      try {
        await api(`/orders/${id}/paid?t=${encodeURIComponent(t || '')}`, { method: 'POST' });
        toast('Aviso enviado ao organizador!');
        clearTimeout(poll); await load();
      } catch (err) { toast(err.message); e.target.disabled = false; }
      return;
    }
    if (e.target.id !== 'copy') return;
    const input = document.getElementById('pixcode');
    try { await navigator.clipboard.writeText(input.value); } catch { input.select(); document.execCommand('copy'); }
    toast('Código Pix copiado!');
  };
  await load();
}

// ---------- meus pedidos ----------
async function viewMyOrders() {
  document.title = 'Meus pedidos · Vôlei de Quinta';
  if (me) { location.hash = '#/conta'; return; }
  const mine = store.get('vq_orders', []);
  app.innerHTML = `
    <h1>Meus pedidos</h1>
    <div class="two">
      <div class="panel">
        ${loginEnabled ? '<div class="msg login-hint" style="margin-top:0"><a href="#/entrar"><b>Entre com seu e-mail</b></a> para ver todos os seus pedidos, em qualquer aparelho.</div>' : ''}
        <h3>Pedidos feitos neste aparelho</h3>
        ${mine.length ? mine.map((o) => `<div class="sum"><a href="#/pedido/${esc(o.id)}?t=${esc(o.t)}">${esc(o.id)}</a><span>${new Date(o.at).toLocaleDateString('pt-BR')}</span></div>`).join('') : '<p class="muted">Nenhum pedido salvo neste aparelho.</p>'}
      </div>
      <form class="panel" id="lookup">
        <h3>Buscar pedido</h3>
        <div class="field"><label for="oid">Número do pedido</label><input id="oid" placeholder="VQ…" required></div>
        <div class="field"><label for="oemail">E-mail usado na compra</label><input id="oemail" type="email" required></div>
        <div id="lk-msg"></div>
        <button class="btn block">Ver pedido</button>
      </form>
    </div>`;
  app.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const r = await api('/orders/lookup', { method: 'POST', body: { orderId: document.getElementById('oid').value, email: document.getElementById('oemail').value } });
      location.hash = `#/pedido/${r.orderId}?t=${r.token}`;
    } catch (err) { document.getElementById('lk-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
  };
  cleanup = () => { app.onsubmit = null; };
}

// ---------- entrar ----------
async function viewLogin(params) {
  const checkout = params.get('volta') === 'checkout';
  document.title = (checkout ? 'Identificação' : 'Entrar') + ' · Vôlei de Quinta';
  const back = checkout ? '#/checkout' : '#/conta';
  if (me) { location.hash = back; return; }
  app.innerHTML = `
    ${checkout ? `<ol class="flow"><li class="done">Carrinho</li><li class="now">Identificação</li><li>Pagamento</li></ol>` : ''}
    <div class="panel" style="max-width:440px;margin:10px auto">
      <h1 style="font-size:1.8rem">${checkout ? 'Identifique-se' : 'Entrar'}</h1><div id="login-box"></div>
    </div>`;
  if (!loginEnabled) {
    document.getElementById('login-box').innerHTML = checkout
      ? (location.hash = '#/checkout', '')
      : '<p class="muted">O cadastro ainda não está disponível.</p><a class="btn" href="#/">Ver produtos</a>';
    return;
  }
  mountLogin(document.getElementById('login-box'), {
    email: store.get('vq_buyer', {}).email || '',
    cta: checkout ? 'Continuar para o pagamento' : 'Continuar',
    intro: `<p class="muted" style="margin-top:0">${checkout
      ? 'Digite seu e-mail para finalizar. Primeira compra? É só informar seu nome, sem senha. Você continua conectado neste aparelho.'
      : 'Digite seu e-mail. Sem senha: se você já tem cadastro, enviamos um código; se não, é só informar seu nome.'}</p>`,
    onDone: () => { toast(checkout ? 'Pronto! Agora é só finalizar.' : 'Pronto, você entrou!'); location.hash = back; },
  });
}

// ---------- minha conta ----------
const ORDER_STATUS = {
  aguardando_pagamento: 'Aguardando Pix', pago: 'Pago', enviado_vavi: 'Pago · indo para produção', confirmado: 'Em andamento',
  erro_vavi: 'Pago · em conferência', descartado_vavi: 'Em análise', expirado: 'Pix expirado', cancelado: 'Cancelado', erro_pagamento: 'Erro no pagamento',
};
async function viewAccount() {
  document.title = 'Minha conta · Vôlei de Quinta';
  if (!me) { location.hash = '#/entrar'; return; }
  const orders = await api('/me/orders').catch(() => []);
  const c = me.customer;
  app.innerHTML = `
    <h1>Minha conta</h1>
    <div class="two">
      <div>
        <div class="panel">
          <h3>Meus pedidos</h3>
          ${orders.length ? orders.map((o) => `
            <a class="order-row" href="#/pedido/${esc(o.id)}?t=${esc(o.token)}">
              <span><b>${esc(o.id)}</b> <small class="muted">${new Date(o.createdAt * 1000).toLocaleDateString('pt-BR')}</small><br>
              <small class="muted">${esc(o.items.join(', '))}</small></span>
              <span style="text-align:right">${brl(o.total)}<br><small class="tag-mini">${esc(o.status === 'confirmado' && VAVI_LABEL[o.vaviStatus] ? VAVI_LABEL[o.vaviStatus] : ORDER_STATUS[o.status] || o.status)}</small></span>
            </a>`).join('') : '<p class="muted">Você ainda não fez pedidos com este e-mail.</p><a class="btn" href="#/">Ver camisetas</a>'}
        </div>
      </div>
      <div>
        <form class="panel" id="prof">
          <h3>Meus dados</h3>
          <p class="muted" style="margin-top:0">${esc(c.email)}</p>
          <div class="field"><label for="p-name">Nome completo</label><input id="p-name" value="${esc(c.name)}" autocomplete="name"></div>
          <div class="field"><label for="p-phone">Celular (WhatsApp)</label><input id="p-phone" inputmode="tel" value="${esc(fmtPhone(c.phone))}" autocomplete="tel"></div>
          <div class="field"><label for="p-cpf">CPF ${c.hasCpf ? `<small>(salvo: ${esc(c.cpfMasked)})</small>` : ''}</label><input id="p-cpf" inputmode="numeric" placeholder="${c.hasCpf ? 'deixe vazio para manter' : '000.000.000-00'}"></div>
          <div id="p-msg"></div>
          <button class="btn block">Salvar</button>
        </form>
        <div class="panel" style="margin-top:18px">
          <h3>Endereços salvos</h3>
          ${me.addresses.length ? me.addresses.map((a) => `
            <div class="sum"><span>${esc(a.street)}, ${esc(a.number)}${a.complement ? ' · ' + esc(a.complement) : ''}<br><small>${esc(a.neighborhood)} · ${esc(a.city)}/${esc(a.state)} · ${esc(a.cep.replace(/(\d{5})(\d{3})/, '$1-$2'))}</small></span>
            <button class="link-btn" data-del="${esc(a.id)}">remover</button></div>`).join('') : '<p class="muted">Os endereços usados nas compras ficam salvos aqui.</p>'}
        </div>
        <p class="center"><button class="btn ghost" id="logout">Sair desta conta</button></p>
      </div>
    </div>`;
  app.onsubmit = async (e) => {
    e.preventDefault();
    const f = (id) => document.getElementById(id).value.trim();
    try {
      me = { ...me, ...(await api('/me', { method: 'PUT', body: { name: f('p-name'), phone: f('p-phone'), cpf: f('p-cpf') } })) };
      renderAccountLink(); toast('Dados salvos!'); viewAccount();
    } catch (err) { document.getElementById('p-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
  };
  app.onclick = async (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.del) { me = { ...me, ...(await api('/me/addresses/' + b.dataset.del, { method: 'DELETE' })) }; viewAccount(); }
    if (b.id === 'logout') { await api('/auth/logout', { method: 'POST' }); me = null; renderAccountLink(); toast('Você saiu da conta.'); location.hash = '#/'; }
  };
  cleanup = () => { app.onsubmit = app.onclick = null; };
}
