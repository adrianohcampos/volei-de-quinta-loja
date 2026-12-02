// Loja Vôlei de Quinta — front-end (sem frameworks)
const app = document.getElementById('app');
const brl = (n) => Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const digits = (s) => String(s ?? '').replace(/\D/g, '');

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

// ---------- roteador ----------
let cleanup = null;
const routes = [
  [/^#?\/?$/, viewCatalog],
  [/^#\/p\/([\w-]+)$/, viewProduct],
  [/^#\/carrinho$/, viewCart],
  [/^#\/checkout$/, viewCheckout],
  [/^#\/pedido\/([A-Z0-9]+)$/, viewOrder],
  [/^#\/meus-pedidos$/, viewMyOrders],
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
      app.focus({ preventScroll: true });
      return;
    }
  }
  location.hash = '#/';
}
window.addEventListener('hashchange', router);
updateBadge();
router();

// ---------- vitrine ----------
async function viewCatalog() {
  const products = await api('/products');
  document.title = 'Loja Vôlei de Quinta';
  app.innerHTML = `
    <section class="hero">
      <div>
        <h1>Vista a camisa do <span>Vôlei de Quinta</span></h1>
        <p>Camisetas oficiais do grupo, produzidas sob demanda e entregues na sua casa. Escolha, pague com Pix e pronto.</p>
        <div class="pill-row"><span class="pill">Pix na hora</span><span class="pill">Feita sob encomenda</span><span class="pill">Rastreio do pedido</span></div>
      </div>
      <img src="/assets/emblema.webp" alt="Emblema Vôlei de Quinta">
    </section>
    ${products.length ? `<div class="grid">${products.map(cardHTML).join('')}</div>` : `
      <div class="empty panel"><img src="/assets/emblema.webp" alt=""><h2>Em breve</h2><p class="muted">As camisetas estão sendo preparadas. Volte daqui a pouco!</p></div>`}
  `;
}
function cardHTML(p) {
  const promo = p.regularPrice && p.price < p.regularPrice;
  return `<a class="card" href="#/p/${esc(p.id)}">
    <div class="img">${p.cover ? `<img src="${esc(p.cover)}" alt="${esc(p.name)}" loading="lazy">` : '<img class="placeholder" src="/assets/emblema.webp" alt="">'}</div>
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
          <div class="main">${p.photos[photo] ? `<img src="${esc(p.photos[photo])}" alt="${esc(p.name)}">` : '<img class="placeholder" src="/assets/emblema.webp" alt="">'}</div>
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
    else if (b.dataset.attr) {
      const i = Number(b.dataset.attr);
      choice[i] = choice[i] === b.dataset.val ? null : b.dataset.val;
      // limpa escolhas que ficaram impossíveis
      choice.forEach((c, j) => { if (j !== i && c !== null && !p.variations.some((v) => v.values[j] === c && matches(v, j))) choice[j] = null; });
      render();
    } else if (b.dataset.q) { qty = Math.min(50, Math.max(1, qty + Number(b.dataset.q))); render(); }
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
  cleanup = () => { app.onclick = null; };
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

  function render(msg = '') {
    const opt = ship?.options?.[ship.index];
    app.innerHTML = `
      <h1>Seu carrinho</h1>
      <div class="two">
        <div class="panel">${cart.map((l, i) => `
          <div class="line">
            ${l.image ? `<img src="${esc(l.image)}" alt="">` : '<div></div>'}
            <div><div class="name">${esc(l.name)}</div><div class="meta">${esc(l.variant)} · ${brl(l.price)}</div>
              <div class="row" style="margin-top:6px"><div class="qty"><button data-i="${i}" data-q="-1">−</button><span>${l.qty}</span><button data-i="${i}" data-q="1">+</button></div>
              <button class="link-btn" data-rm="${i}">remover</button></div></div>
            <strong>${brl(l.price * l.qty)}</strong>
          </div>`).join('')}
        </div>
        <div class="panel">
          <h3>Frete</h3>
          <form id="cep-form" class="row" style="flex-wrap:nowrap">
            <div class="field" style="flex:1;margin:0"><label for="cep">CEP de entrega</label><input id="cep" inputmode="numeric" autocomplete="postal-code" placeholder="00000-000" value="${esc(ship?.cep || '')}" required></div>
            <button class="btn ghost" style="align-self:end">Calcular</button>
          </form>
          ${msg}
          ${ship ? `<div class="ship-opts">${ship.options.map((o, i) => `
            <label class="ship-opt"><input type="radio" name="ship" value="${i}" ${i === ship.index ? 'checked' : ''}>
              <span class="grow">${esc(o.name)}${o.days != null ? `<small>até ${esc(o.days)} dias úteis após a produção</small>` : ''}</span><strong>${o.price === 0 ? 'Grátis' : brl(o.price)}</strong></label>`).join('')}
          </div>` : ''}
          <div style="margin-top:16px">
            <div class="sum"><span>Subtotal</span><span>${brl(r.subtotal)}</span></div>
            <div class="sum"><span>Frete</span><span>${opt ? brl(opt.price) : '—'}</span></div>
            <div class="sum total"><span>Total</span><span>${brl(r.subtotal + (opt?.price || 0))}</span></div>
          </div>
          <button class="btn block" id="go" style="margin-top:14px" ${opt ? '' : 'disabled'}>Continuar</button>
          <p class="muted center" style="font-size:.8rem;margin:10px 0 0">Camisetas produzidas sob demanda: o prazo de entrega começa a contar após a produção.</p>
        </div>
      </div>`;
  }
  render();

  app.onsubmit = async (e) => {
    e.preventDefault();
    const cep = digits(document.getElementById('cep').value);
    if (cep.length !== 8) return render('<div class="msg err">Digite um CEP com 8 números.</div>');
    const btn = e.target.querySelector('button'); btn.disabled = true; btn.textContent = '…';
    try {
      const q = await api('/shipping', { method: 'POST', body: { cep, items: cart.map(({ sku, qty }) => ({ sku, qty })) } });
      ship = { quoteId: q.quoteId, cep: cep.replace(/(\d{5})(\d{3})/, '$1-$2'), options: q.options, index: 0, subtotal: q.subtotal };
      store.set('vq_ship', ship);
      render();
    } catch (err) { render(`<div class="msg err">${esc(err.message)}</div>`); }
  };
  app.onchange = (e) => { if (e.target.name === 'ship') { ship.index = Number(e.target.value); store.set('vq_ship', ship); render(); } };
  app.onclick = async (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.q) {
      const l = cart[Number(b.dataset.i)];
      l.qty = Math.min(50, Math.max(1, l.qty + Number(b.dataset.q)));
      saveCart(); ship = null; Object.assign(r, await repriceCart()); render();
    } else if (b.dataset.rm) {
      cart.splice(Number(b.dataset.rm), 1); saveCart(); ship = null;
      if (!cart.length) return viewCart();
      Object.assign(r, await repriceCart()); render();
    } else if (b.id === 'go') location.hash = '#/checkout';
  };
  cleanup = () => { app.onsubmit = app.onchange = app.onclick = null; };
}

// ---------- checkout ----------
async function viewCheckout() {
  document.title = 'Finalizar · Vôlei de Quinta';
  const ship = store.get('vq_ship', null);
  if (!cart.length || !ship) { location.hash = '#/carrinho'; return; }
  const r = await repriceCart();
  const opt = ship.options[ship.index];
  const saved = store.get('vq_buyer', {});
  const v = (k, d = '') => esc(saved[k] ?? d);

  app.innerHTML = `
    <p><a href="#/carrinho" class="muted">← Voltar ao carrinho</a></p>
    <h1>Finalizar pedido</h1>
    <form id="ck" class="two" novalidate>
      <div class="panel">
        <h3>Seus dados</h3>
        <div class="grid-form">
          <div class="field c6"><label for="name">Nome completo</label><input id="name" autocomplete="name" value="${v('name')}" required></div>
          <div class="field c3"><label for="email">E-mail</label><input id="email" type="email" autocomplete="email" value="${v('email')}" required></div>
          <div class="field c3"><label for="phone">Celular (WhatsApp)</label><input id="phone" inputmode="tel" autocomplete="tel" placeholder="(11) 99999-9999" value="${v('phone')}" required></div>
          <div class="field c3"><label for="cpf">CPF</label><input id="cpf" inputmode="numeric" placeholder="000.000.000-00" value="${v('cpf')}" required></div>
        </div>
        <h3 style="margin-top:10px">Endereço de entrega</h3>
        <div class="grid-form">
          <div class="field c2"><label for="cep">CEP</label><input id="cep" value="${esc(ship.cep)}" readonly title="Para mudar o CEP, volte ao carrinho"></div>
          <div class="field c4"><label for="street">Rua</label><input id="street" autocomplete="address-line1" value="${v('street')}" required></div>
          <div class="field c2"><label for="number">Número</label><input id="number" value="${v('number')}" required></div>
          <div class="field c4"><label for="complement">Complemento</label><input id="complement" autocomplete="address-line2" value="${v('complement')}"></div>
          <div class="field c2"><label for="neighborhood">Bairro</label><input id="neighborhood" value="${v('neighborhood')}" required></div>
          <div class="field c3"><label for="city">Cidade</label><input id="city" value="${v('city')}" required></div>
          <div class="field c1"><label for="state">UF</label><input id="state" maxlength="2" value="${v('state')}" required></div>
        </div>
      </div>
      <div class="panel">
        <h3>Resumo</h3>
        ${cart.map((l) => `<div class="sum"><span>${l.qty}× ${esc(l.name)} <small>(${esc(l.variant)})</small></span><span>${brl(l.price * l.qty)}</span></div>`).join('')}
        <div class="sum"><span>Frete · ${esc(opt.name)}</span><span>${brl(opt.price)}</span></div>
        <div class="sum total"><span>Total</span><span>${brl(r.subtotal + opt.price)}</span></div>
        <div id="ck-msg"></div>
        <button class="btn block" id="pay" style="margin-top:14px">Gerar Pix</button>
        <p class="muted center" style="font-size:.8rem;margin:10px 0 0">Na próxima tela aparecem o QR Code e o Pix Copia e Cola. Seus dados são usados apenas para pagamento e entrega.</p>
      </div>
    </form>`;

  // Preenche o endereço pelo CEP (ViaCEP, gratuito)
  if (!saved.street || digits(saved.cep) !== digits(ship.cep)) {
    fetch(`https://viacep.com.br/ws/${digits(ship.cep)}/json/`).then((x) => x.json()).then((a) => {
      if (a.erro) return;
      const set = (id, val) => { const el = document.getElementById(id); if (el && val && !el.value) el.value = val; };
      set('street', a.logradouro); set('neighborhood', a.bairro); set('city', a.localidade); set('state', a.uf);
      if (!document.getElementById('number').value) document.getElementById('number').focus();
    }).catch(() => {});
  }
  const mask = (el, fn) => el.addEventListener('input', () => (el.value = fn(digits(el.value))));
  mask(document.getElementById('cpf'), (d) => d.slice(0, 11).replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2'));
  mask(document.getElementById('phone'), (d) => d.slice(0, 11).replace(/^(\d{2})(\d)/, '($1) $2').replace(/(\d{4,5})(\d{4})$/, '$1-$2'));

  app.onsubmit = async (e) => {
    e.preventDefault();
    const f = (id) => document.getElementById(id).value.trim();
    const buyer = { name: f('name'), email: f('email'), phone: f('phone'), cpf: f('cpf'), cep: digits(ship.cep), street: f('street'), number: f('number'), complement: f('complement'), neighborhood: f('neighborhood'), city: f('city'), state: f('state').toUpperCase() };
    const msg = document.getElementById('ck-msg');
    const btn = document.getElementById('pay');
    btn.disabled = true; btn.textContent = 'Gerando Pix…'; msg.innerHTML = '';
    try {
      const res = await api('/checkout', { method: 'POST', body: { buyer, items: cart.map(({ sku, qty }) => ({ sku, qty })), quoteId: ship.quoteId, shippingIndex: ship.index } });
      const { cpf, ...keep } = buyer; store.set('vq_buyer', keep);
      const mine = store.get('vq_orders', []);
      mine.unshift({ id: res.orderId, t: res.token, at: Date.now() }); store.set('vq_orders', mine.slice(0, 30));
      cart = []; saveCart();
      location.hash = `#/pedido/${res.orderId}?t=${res.token}`;
    } catch (err) {
      msg.innerHTML = `<div class="msg err">${esc(err.message)}</div>`;
      btn.disabled = false; btn.textContent = 'Gerar Pix';
      if (/frete|preços/i.test(err.message)) { store.del('vq_ship'); setTimeout(() => (location.hash = '#/carrinho'), 1800); }
    }
  };
  cleanup = () => { app.onsubmit = null; };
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

  async function load() {
    const o = await api(`/orders/${id}?t=${encodeURIComponent(t || '')}`);
    document.title = `Pedido ${o.id} · Vôlei de Quinta`;
    render(o);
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
      app.innerHTML = `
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

    if (o.status === 'expirado' || o.status === 'cancelado' || o.status === 'erro_pagamento') {
      app.innerHTML = `<div class="empty panel"><img src="/assets/emblema.webp" alt=""><h2>${o.status === 'cancelado' ? (o.paymentMethod === 'pix_direto' ? 'Pedido cancelado' : 'Pagamento não aprovado') : 'Pix expirado'}</h2>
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
    app.innerHTML = `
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
  const mine = store.get('vq_orders', []);
  app.innerHTML = `
    <h1>Meus pedidos</h1>
    <div class="two">
      <div class="panel">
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
