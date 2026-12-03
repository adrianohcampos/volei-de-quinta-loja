// Painel do organizador: pedidos, produtos, financeiro, integrações e diagnóstico
const root = document.getElementById('adm');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const brl = (n) => Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dt = (s) => (s ? new Date(s * 1000).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—');
const ss = {
  get(k, d) { try { return sessionStorage.getItem(k) ?? d; } catch { return d; } },
  set(k, v) { try { sessionStorage.setItem(k, v); } catch {} },
  del(k) { try { sessionStorage.removeItem(k); } catch {} },
};
let key = ss.get('vq_admin', '');
let tab = ss.get('vq_admin_tab', 'pedidos');
let filter = 'todos';
let period = ss.get('vq_admin_period', 'mes');
let data = {}; // st, orders, products, ms

async function api(path, method = 'GET', body) {
  const res = await fetch('/api/admin' + path, {
    method,
    headers: { authorization: `Bearer ${key}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const out = await res.json().catch(() => ({}));
  if (res.status === 401 || res.status === 503 || (res.status === 429 && /painel/.test(out.error || ''))) {
    ss.del('vq_admin'); key = ''; login(out.error || 'Chave inválida.'); throw new Error('401');
  }
  if (!res.ok) throw new Error(out.error || `HTTP ${res.status}`);
  return out;
}

function login(msg = '') {
  root.innerHTML = `<form class="panel" id="login" style="max-width:380px;margin:40px auto">
    <h2>Entrar no painel</h2>${msg ? `<div class="msg err">${esc(msg)}</div>` : ''}
    <div class="field"><label for="k">ADMIN_KEY</label><input id="k" type="password" autocomplete="current-password" required></div>
    <button class="btn block">Entrar</button></form>`;
  document.getElementById('login').onsubmit = (e) => {
    e.preventDefault();
    key = document.getElementById('k').value.trim();
    ss.set('vq_admin', key);
    render();
  };
}

const STATUS = {
  aguardando_pagamento: ['Aguardando Pix', ''], pago: ['Pago, enviando à Vavi', 'gold'], enviado_vavi: ['Rascunho na Vavi: CONVERTER NO PORTAL', 'gold'],
  confirmado: ['Na Vavi', 'ok'], erro_vavi: ['Erro ao enviar à Vavi', 'warn'], descartado_vavi: ['Descartado na Vavi: reembolsar', 'warn'],
  expirado: ['Pix expirado', ''], cancelado: ['Cancelado', ''], erro_pagamento: ['Erro no Pix', 'warn'],
};
const needsYou = (o) => ['enviado_vavi', 'erro_vavi', 'descartado_vavi', 'pago'].includes(o.rawStatus) || (o.rawStatus === 'aguardando_pagamento' && o.customerReportedAt);
const FILTERS = {
  todos: ['Todos', () => true],
  voce: ['Precisam de você', needsYou],
  pix: ['Aguardando Pix', (o) => o.rawStatus === 'aguardando_pagamento'],
  andamento: ['Em andamento', (o) => ['pago', 'enviado_vavi', 'confirmado', 'erro_vavi'].includes(o.rawStatus)],
  cancelados: ['Cancelados / expirados', (o) => ['cancelado', 'expirado', 'descartado_vavi', 'erro_pagamento'].includes(o.rawStatus)],
};

// ------------------------------------------------------------------ montagem
async function render(flash = '') {
  if (!key) return login();
  root.innerHTML = '<div class="loading">Carregando…</div>';
  try {
    const [st, orders, products, ms] = await Promise.all([
      api('/status'), api('/orders'), api('/products').catch(() => []), api('/measurements').catch(() => null),
    ]);
    data = { st, orders, products, ms };
  } catch (e) {
    if (e.message !== '401') root.innerHTML = `<div class="msg err">${esc(e.message)}</div>`;
    return;
  }
  const { st, orders } = data;
  const todo = orders.filter(needsYou);
  const direct = st.paymentMode === 'pix_direto';
  const problems = st.vavi !== 'ok' || !st.webhookConfigured || (direct ? String(st.pixDireto).startsWith('FALTANDO') : st.mercadoPago !== 'configurado');
  if (/^#VQ/.test(location.hash)) tab = 'pedidos';
  const T = (id, label, extra = '') => `<button class="tab" role="tab" data-tab="${id}" aria-selected="${tab === id}">${label}${extra}</button>`;
  root.innerHTML = `
    ${flash}
    <nav class="tabs" role="tablist">
      ${T('pedidos', 'Pedidos', todo.length ? ` <span class="badge">${todo.length}</span>` : '')}
      ${T('produtos', 'Produtos')}
      ${T('financeiro', 'Financeiro')}
      ${T('integracoes', 'Integrações', problems ? ' <span class="badge warn" title="Há integrações pendentes">!</span>' : '')}
      ${T('diagnostico', 'Diagnóstico')}
    </nav>
    <section class="tabpanel" data-panel="pedidos" ${tab === 'pedidos' ? '' : 'hidden'}>${ordersHTML(todo, direct)}</section>
    <section class="tabpanel" data-panel="produtos" ${tab === 'produtos' ? '' : 'hidden'}>${productsHTML()}</section>
    <section class="tabpanel" data-panel="financeiro" ${tab === 'financeiro' ? '' : 'hidden'}><div id="fin"><div class="loading">Carregando…</div></div></section>
    <section class="tabpanel" data-panel="integracoes" ${tab === 'integracoes' ? '' : 'hidden'}>${integrationsHTML(direct)}</section>
    <section class="tabpanel" data-panel="diagnostico" ${tab === 'diagnostico' ? '' : 'hidden'}>${diagnosticsHTML()}</section>`;
  if (tab === 'financeiro') loadFinance();
}

// ------------------------------------------------------------------ Pedidos
function ordersHTML(todo, direct) {
  const { st, orders } = data;
  const list = orders.filter(FILTERS[filter][1]);
  return `
    <div class="kpis">
      <div class="panel kpi">Produtos à venda<b>${st.counts.products}</b></div>
      <div class="panel kpi">Pedidos<b>${st.counts.orders}</b></div>
      <div class="panel kpi">Precisam de você<b>${todo.length}</b></div>
    </div>
    <div class="panel">
      <h3>Pedidos</h3>
      ${direct ? `<p class="muted" style="font-size:.85rem"><b>Pix direto:</b> confira no extrato um Pix com o <b>valor exato</b> do pedido e clique em <b>Marcar como pago</b>. O pedido segue sozinho para a Vavi.</p>` : ''}
      <p class="muted" style="font-size:.85rem">Pedidos com <span class="tag gold">CONVERTER NO PORTAL</span> já foram pagos e estão como rascunho no portal da Vavi: confira o frete e converta.</p>
      <div class="chips">${Object.entries(FILTERS).map(([k, [label, fn]]) => `<button class="chip-f" data-filter="${k}" aria-pressed="${filter === k}">${label} <small>${orders.filter(fn).length}</small></button>`).join('')}</div>
      <div class="scroll"><table>
        <thead><tr><th>Pedido</th><th>Data</th><th>Cliente</th><th>Itens</th><th>Total</th><th>Status</th><th></th></tr></thead>
        <tbody>${list.map(orderRow).join('') || '<tr><td colspan="7" class="muted">Nenhum pedido aqui.</td></tr>'}</tbody>
      </table></div>
    </div>`;
}

function orderRow(o) {
  const [label, cls] = STATUS[o.rawStatus] || [o.rawStatus, ''];
  const cancelled = o.rawStatus === 'cancelado';
  return `<tr id="row-${esc(o.id)}" class="${location.hash === '#' + o.id ? 'hl' : ''}">
    <td><a href="/#/pedido/${esc(o.id)}?t=${esc(o.accessToken)}" target="_blank" rel="noopener">${esc(o.id)}</a>${o.nsu ? `<br><small class="muted">${esc(o.nsu)}</small>` : ''}</td>
    <td>${dt(o.createdAt)}</td>
    <td>${esc(o.buyer.name)}<br><small class="muted">${esc(o.buyer.phone)} · ${esc(o.buyer.city)}/${esc(o.buyer.state)}</small></td>
    <td>${o.items.map((l) => `${l.qty}× ${esc(l.name)}`).join('<br>')}</td>
    <td>${brl(o.total)}<br><small class="muted">frete ${brl(o.shipping.amount)}</small></td>
    <td><span class="tag ${cls}">${esc(label)}</span>
      ${o.rawStatus === 'aguardando_pagamento' && o.customerReportedAt ? `<br><span class="tag gold" style="margin-top:4px">Cliente avisou que pagou · ${dt(o.customerReportedAt)}</span>` : ''}
      <br><small class="muted">${o.paymentMethod === 'pix_direto' ? 'Pix direto' : 'Mercado Pago'}${o.paidAt ? ` · pago ${dt(o.paidAt)}` : ''}</small>
      ${o.vaviStatus ? `<br><small class="muted">Vavi: ${esc(o.vaviStatus)}</small>` : ''}
      ${o.tracking ? `<br><small>${esc(o.tracking.code)}</small>` : ''}
      ${o.vaviError && !cancelled ? `<br><small style="color:var(--err)">${esc(o.vaviError)}</small>` : ''}
      ${cancelled && o.cancelReason ? `<br><small style="color:var(--err)">Motivo: ${esc(o.cancelReason)}</small>` : ''}</td>
    <td class="actions">
      ${['pago', 'erro_vavi', 'enviado_vavi'].includes(o.rawStatus) ? `<button class="btn sm" data-act="resend" data-id="${esc(o.id)}">Reenviar à Vavi</button>` : ''}
      ${['pago', 'erro_vavi', 'enviado_vavi', 'descartado_vavi'].includes(o.rawStatus) ? `<button class="btn sm ghost" data-act="check-vavi" data-id="${esc(o.id)}">Verificar na Vavi</button>` : ''}
      ${o.paymentMethod === 'pix_direto' && !o.cancelReason && ['aguardando_pagamento', 'expirado', 'cancelado'].includes(o.rawStatus) ? `<button class="btn sm" data-act="mark-paid" data-id="${esc(o.id)}" data-total="${esc(brl(o.total))}">Marcar como pago</button>` : ''}
      ${o.paymentMethod !== 'pix_direto' && ['aguardando_pagamento', 'expirado'].includes(o.rawStatus) ? `<button class="btn sm ghost" data-act="check" data-id="${esc(o.id)}">Checar Pix</button>` : ''}
      ${!(cancelled && o.cancelReason) ? `<button class="btn sm danger" data-act="cancel" data-id="${esc(o.id)}" data-paid="${o.paidAt ? 1 : ''}" data-total="${esc(brl(o.total))}">Cancelar</button>` : ''}
    </td>
  </tr>`;
}

// Janela de cancelamento com motivo
function openCancel(btn) {
  const id = btn.dataset.id;
  const paid = !!btn.dataset.paid;
  const wrap = document.createElement('div');
  wrap.className = 'modal-backdrop';
  wrap.innerHTML = `<form class="modal" role="dialog" aria-modal="true" aria-labelledby="c-title">
    <header><h2 id="c-title">Cancelar pedido ${esc(id)}</h2><button type="button" class="modal-x" data-close aria-label="Fechar">✕</button></header>
    <div class="modal-body">
      ${paid ? `<div class="msg err" style="margin-top:0">Este pedido já foi <b>pago</b> (${esc(btn.dataset.total)}). Depois de cancelar, devolva o valor ao cliente e cancele/descarte também na Vavi.</div>` : ''}
      <div class="field"><label for="c-reason">Motivo (o cliente vai ver)</label>
        <textarea id="c-reason" rows="3" maxlength="300" required placeholder="Ex.: pagamento não identificado"></textarea></div>
      <div class="chips" style="margin-bottom:10px">${['Pagamento não identificado', 'Cliente pediu o cancelamento', 'Endereço de entrega incorreto', 'Produto indisponível no momento']
        .map((r) => `<button type="button" class="chip-f" data-reason="${esc(r)}">${esc(r)}</button>`).join('')}</div>
      <label class="check"><input type="checkbox" id="c-notify" checked> Avisar o cliente por e-mail</label>
      <div id="c-msg"></div>
    </div>
    <footer><button type="button" class="btn ghost" data-close>Voltar</button><button class="btn danger">Cancelar pedido</button></footer>
  </form>`;
  document.body.appendChild(wrap);
  const ta = wrap.querySelector('#c-reason');
  ta.focus();
  const close = () => wrap.remove();
  wrap.addEventListener('click', (e) => {
    if (e.target === wrap || e.target.closest('[data-close]')) close();
    const r = e.target.closest('[data-reason]');
    if (r) { ta.value = r.dataset.reason; ta.focus(); }
  });
  wrap.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  wrap.querySelector('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const b = wrap.querySelector('footer .btn.danger');
    b.disabled = true;
    try {
      const r = await api(`/orders/${id}/cancel`, 'POST', { reason: ta.value, notify: wrap.querySelector('#c-notify').checked });
      close();
      render(`<div class="msg ok"><b>${esc(r.mensagem)}</b></div>`);
    } catch (err) {
      b.disabled = false;
      if (err.message !== '401') wrap.querySelector('#c-msg').innerHTML = `<div class="msg err">${esc(err.message)}</div>`;
    }
  });
}

// ------------------------------------------------------------------ Produtos
function productsHTML() {
  const { products, ms } = data;
  const feats = products.filter((p) => p.featured);
  return `
    <div class="panel">
      <h3>Produtos da loja</h3>
      <p class="muted" style="font-size:.85rem;margin-top:0">Marque com <b>★</b> os produtos em <b>destaque</b>: eles aparecem primeiro na vitrine, com o selo "Destaque", na ordem das setas.
        Em <b>Custo por peça</b>, informe quanto a Vavi cobra para produzir cada peça; a aba Financeiro usa esse valor para estimar o lucro.</p>
      <div class="scroll"><table>
        <thead><tr><th></th><th>Produto</th><th>Preço (a partir de)</th><th>Custo por peça</th><th>Margem estimada</th><th>Destaque</th></tr></thead>
        <tbody>${products.map((p) => {
          const i = feats.indexOf(p);
          const margin = p.unitCost != null ? p.price - p.unitCost : null;
          return `<tr>
            <td>${p.cover ? `<img src="${esc(p.cover)}" alt="" class="thumb">` : ''}</td>
            <td><b>${esc(p.name)}</b><br><small class="muted">${esc(p.productName || '')}</small></td>
            <td>${brl(p.price)}</td>
            <td><form class="cost-form" data-pid="${esc(p.id)}"><input name="cost" inputmode="decimal" value="${p.unitCost != null ? String(p.unitCost).replace('.', ',') : ''}" placeholder="R$ 0,00" aria-label="Custo por peça de ${esc(p.name)}"><button class="btn sm ghost">Salvar</button></form></td>
            <td>${margin != null ? `${brl(margin)} <small class="muted">(${Math.round((margin / p.price) * 100)}%)</small>` : '<small class="muted">—</small>'}</td>
            <td class="feat-cell">
              <button class="star ${p.featured ? 'on' : ''}" data-act="feature" data-id="${esc(p.id)}" data-on="${p.featured ? 1 : ''}" aria-label="${p.featured ? 'Tirar do destaque' : 'Colocar em destaque'}" title="${p.featured ? 'Tirar do destaque' : 'Colocar em destaque'}">★</button>
              ${p.featured ? `<button class="btn sm ghost" data-act="move-up" data-id="${esc(p.id)}" ${i === 0 ? 'disabled' : ''} aria-label="Subir">↑</button><button class="btn sm ghost" data-act="move-down" data-id="${esc(p.id)}" ${i === feats.length - 1 ? 'disabled' : ''} aria-label="Descer">↓</button>` : ''}
            </td>
          </tr>`;
        }).join('') || '<tr><td colspan="6" class="muted">Nenhum produto sincronizado.</td></tr>'}</tbody>
      </table></div>
    </div>
    <div class="panel" style="margin-top:18px">
      <h3>Tabelas de medidas</h3>
      <p class="muted" style="font-size:.85rem;margin-top:0">A loja busca as tabelas no guia de medidas da Vavi e mostra o botão <b>"Ver tabela de medidas"</b> nos produtos. Se a ligação automática errar, escolha a tabela certa (ou cole o ID dela).</p>
      ${ms ? `
        ${ms.listError ? `<div class="msg err" style="font-size:.85rem">Não consegui ler a lista de tabelas da Vavi (${esc(ms.listError)}). Você ainda pode colar o ID de uma tabela.</div>` : ''}
        ${ms.types.length ? ms.types.map((t) => `
          <form class="measure-row" data-pn="${esc(t.productName)}">
            <div class="mr-name"><b>${esc(t.productName)}</b><br><small class="muted">${t.current ? `mostrando: ${esc(t.current.name)}` : 'sem tabela'}</small></div>
            <select name="choice" aria-label="Tabela para ${esc(t.productName)}">
              <option value="auto" ${t.choice === 'auto' ? 'selected' : ''}>Automático${t.auto ? ` (${esc(t.auto.name)})` : ' (nenhuma encontrada)'}</option>
              <option value="none" ${t.choice === 'none' ? 'selected' : ''}>Sem tabela</option>
              ${ms.list.map((m) => `<option value="${esc(m.id)}" ${t.choice === m.id ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}
              ${t.choice !== 'auto' && t.choice !== 'none' && !ms.list.some((m) => m.id === t.choice) ? `<option value="${esc(t.choice)}" selected>ID ${esc(t.choice.slice(0, 8))}…</option>` : ''}
            </select>
            <input name="manual" placeholder="ou cole o ID da tabela" aria-label="ID da tabela">
            <button class="btn sm">Salvar</button>
          </form>`).join('') : '<p class="muted">Nenhum produto sincronizado ainda.</p>'}
        <div class="row" style="margin-top:10px"><button class="btn sm ghost" data-act="measure-refresh">Atualizar tabelas agora</button></div>` : '<p class="muted">Não foi possível carregar.</p>'}
    </div>`;
}

// ------------------------------------------------------------------ Financeiro
const PERIODS = {
  mes: ['Este mês', () => { const d = new Date(); return [new Date(d.getFullYear(), d.getMonth(), 1), null]; }],
  anterior: ['Mês passado', () => { const d = new Date(); return [new Date(d.getFullYear(), d.getMonth() - 1, 1), new Date(d.getFullYear(), d.getMonth(), 1)]; }],
  '30d': ['Últimos 30 dias', () => [new Date(Date.now() - 30 * 86400000), null]],
  ano: ['Este ano', () => [new Date(new Date().getFullYear(), 0, 1), null]],
  tudo: ['Tudo', () => [null, null]],
};
let finData = null;
async function loadFinance() {
  const box = document.getElementById('fin');
  if (!box) return;
  const [a, b] = PERIODS[period][1]();
  const qs = new URLSearchParams();
  if (a) qs.set('from', Math.floor(a.getTime() / 1000));
  if (b) qs.set('to', Math.floor(b.getTime() / 1000));
  try { finData = await api('/finance?' + qs); } catch (e) { if (e.message !== '401') box.innerHTML = `<div class="msg err">${esc(e.message)}</div>`; return; }
  const { totals: t, rows } = finData;
  box.innerHTML = `
    <div class="row" style="justify-content:space-between;margin-bottom:14px">
      <div class="chips" style="margin:0">${Object.entries(PERIODS).map(([k, [l]]) => `<button class="chip-f" data-period="${k}" aria-pressed="${period === k}">${l}</button>`).join('')}</div>
      <button class="btn sm ghost" data-act="csv" ${rows.length ? '' : 'disabled'}>Baixar planilha (CSV)</button>
    </div>
    <div class="kpis">
      <div class="panel kpi">Pedidos pagos<b>${t.orders}</b></div>
      <div class="panel kpi">Recebido dos clientes<b>${brl(t.revenue)}</b><small class="muted">inclui ${brl(t.shipping)} de frete</small></div>
      <div class="panel kpi">Pago à Vavi<b>${brl(t.cost)}</b><small class="muted">${t.estimated ? `${t.estimated} estimado(s)` : 'todos informados'}</small></div>
      <div class="panel kpi">Taxas de pagamento<b>${brl(t.fees)}</b></div>
      <div class="panel kpi profit">Lucro<b>${brl(t.profit)}</b><small class="muted">${t.margin != null ? `margem ${String(t.margin).replace('.', ',')}%` : '—'}</small></div>
    </div>
    ${t.missingCost ? `<div class="msg err"><b>${t.missingCost} pedido(s) sem custo</b> ficaram fora do lucro. Informe o custo real no pedido (abaixo) ou o <b>custo por peça</b> na aba Produtos.</div>` : ''}
    ${t.cancelled ? `<p class="muted" style="font-size:.85rem">${t.cancelled} pedido(s) pago(s) e depois cancelado(s) (${brl(t.cancelledValue)}) não entram nos totais; confira se o reembolso foi feito.</p>` : ''}
    <div class="panel">
      <h3>Pedidos do período</h3>
      <p class="muted" style="font-size:.85rem;margin-top:0"><b>Lucro = valor pago pelo cliente − valor pago à Vavi (produção + frete) − taxa do pagamento.</b>
        Ao converter o rascunho no portal da Vavi, informe em <b>Pago à Vavi</b> o valor real cobrado. Enquanto não informar, a loja estima com o custo por peça + o frete cobrado.</p>
      <div class="scroll"><table>
        <thead><tr><th>Pedido</th><th>Pago em</th><th>Cliente</th><th>Recebido</th><th>Pago à Vavi</th><th>Taxa</th><th>Lucro</th></tr></thead>
        <tbody>${rows.map((r) => `<tr class="${r.cancelled ? 'muted-row' : ''}">
          <td>${esc(r.id)}${r.cancelled ? '<br><span class="tag">cancelado</span>' : ''}</td>
          <td>${dt(r.paidAt)}</td>
          <td>${esc(r.buyer)}<br><small class="muted">${esc(r.items.join(', '))}</small></td>
          <td>${brl(r.total)}<br><small class="muted">frete ${brl(r.shipping)}</small></td>
          <td><form class="vcost-form" data-oid="${esc(r.id)}"><input name="cost" inputmode="decimal" value="${r.realCost != null ? String(r.realCost).replace('.', ',') : ''}" placeholder="${r.estimate != null ? 'estim. ' + brl(r.estimate) : 'R$ 0,00'}" aria-label="Valor pago à Vavi"><button class="btn sm ghost">Salvar</button></form>
            <small class="muted">${r.costSource === 'real' ? 'valor real' : r.costSource === 'estimado' ? 'estimado' : 'sem custo'}</small></td>
          <td>${r.fee ? brl(r.fee) : '—'}</td>
          <td>${r.cancelled ? '<small class="muted">fora do total</small>' : `<b class="${r.profit == null ? '' : r.profit >= 0 ? 'pos' : 'neg'}">${r.profit == null ? '—' : brl(r.profit)}</b>`}</td>
        </tr>`).join('') || '<tr><td colspan="7" class="muted">Nenhum pedido pago neste período.</td></tr>'}</tbody>
      </table></div>
    </div>`;
}

function downloadCsv() {
  if (!finData) return;
  const head = ['Pedido', 'Pago em', 'Cliente', 'Itens', 'Recebido', 'Frete', 'Pago à Vavi', 'Origem do custo', 'Taxa', 'Lucro', 'Cancelado', 'Motivo'];
  const num = (n) => (n == null ? '' : String(n).replace('.', ','));
  const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [head, ...finData.rows.map((r) => [r.id, dt(r.paidAt), r.buyer, r.items.join(' | '), num(r.total), num(r.shipping), num(r.cost), r.costSource, num(r.fee), num(r.profit), r.cancelled ? 'sim' : '', r.cancelReason || ''])];
  const csv = '﻿' + lines.map((l) => l.map(cell).join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `financeiro-${period}-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ------------------------------------------------------------------ Integrações
function integrationsHTML(direct) {
  const { st } = data;
  return `
    <div class="panel">
      <h3>Integrações</h3>
      <div class="sum"><span>Vavi (login)</span><span class="tag ${st.vavi === 'ok' ? 'ok' : 'warn'}">${esc(st.vavi)}</span></div>
      <div class="sum"><span>Forma de pagamento</span><span class="tag gold">${direct ? 'Pix direto (confirmação manual)' : 'Mercado Pago (automático)'}</span></div>
      ${direct
        ? `<div class="sum"><span>Pix direto</span><span class="tag ${st.pixDireto.startsWith('FALTANDO') ? 'warn' : 'ok'}">${esc(st.pixDireto)}</span></div>`
        : `<div class="sum"><span>Mercado Pago</span><span class="tag ${st.mercadoPago === 'configurado' ? 'ok' : 'warn'}">${esc(st.mercadoPago)}</span></div>`}
      <div class="sum"><span>E-mail (cadastro, login e avisos)</span><span class="tag ${st.email.startsWith('ativo') ? 'ok' : 'warn'}">${esc(st.email)}</span></div>
      <div class="sum"><span>WhatsApp (avisos para você)</span><span class="tag ${st.whatsapp.startsWith('ativo') ? 'ok' : 'warn'}">${esc(st.whatsapp)}</span></div>
      <div class="sum"><span>Webhook Vavi</span><span class="tag ${st.webhookConfigured ? 'ok' : 'warn'}">${st.webhookConfigured ? 'configurado' : 'pendente'}</span></div>
      <div class="sum"><span>Última sincronização do catálogo</span><span>${dt(st.lastSync)}</span></div>
      <div class="row" style="margin-top:12px">
        <button class="btn sm" data-act="sync">Sincronizar catálogo agora</button>
        <button class="btn sm ghost" data-act="setup-webhook">${st.webhookConfigured ? 'Reconfigurar' : 'Configurar'} webhook Vavi</button>
        ${st.webhookConfigured ? '<button class="btn sm ghost" data-act="ping-webhook">Testar webhook</button>' : ''}
        ${st.whatsapp.startsWith('ativo') ? '<button class="btn sm ghost" data-act="test-whatsapp">Testar WhatsApp</button>' : ''}
      </div>
    </div>`;
}

// ------------------------------------------------------------------ Diagnóstico
function diagnosticsHTML() {
  const { st, ms } = data;
  const block = (title, content) => `<p class="muted" style="font-size:.8rem;margin:0">${title}</p><pre>${esc(content || '—')}</pre>`;
  return `
    <div class="two">
      <div class="panel">
        <h3>Testar cotação de frete</h3>
        <form id="test-ship" class="row" style="margin:0 0 10px;flex-wrap:nowrap">
          <div class="field" style="flex:1;margin:0"><label for="ts-cep">CEP</label><input id="ts-cep" inputmode="numeric" placeholder="01310-100"></div>
          <div class="field" style="width:70px;margin:0"><label for="ts-qty">Qtd.</label><input id="ts-qty" inputmode="numeric" value="1"></div>
          <button class="btn sm" style="align-self:end">Testar</button>
        </form>
        <pre id="ts-out" hidden></pre>
        ${block('Resultado da última sincronização:', JSON.stringify(st.lastSyncStats, null, 1))}
        ${st.lastEmailError ? block('Último erro de envio de e-mail:', st.lastEmailError) : ''}
        ${st.lastWhatsappError ? block('Último erro do WhatsApp:', st.lastWhatsappError) : ''}
        ${ms?.report ? block('Última atualização das tabelas de medidas:', JSON.stringify(ms.report, null, 1)) : ''}
      </div>
      <div class="panel">
        <h3>Respostas da Vavi</h3>
        ${block('Última cotação de frete:', st.lastSimulateRaw)}
        ${block('Lista do catálogo (2 primeiros itens):', st.lastCatalogRaw)}
        ${block('Detalhe do último produto sincronizado:', st.lastDesignRaw)}
      </div>
    </div>`;
}

// ------------------------------------------------------------------ eventos
root.addEventListener('click', async (e) => {
  const t = e.target.closest('.tab');
  if (t) {
    tab = t.dataset.tab;
    ss.set('vq_admin_tab', tab);
    root.querySelectorAll('.tab').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
    root.querySelectorAll('.tabpanel').forEach((p) => (p.hidden = p.dataset.panel !== tab));
    if (tab === 'financeiro') loadFinance();
    return;
  }
  const f = e.target.closest('[data-filter]');
  if (f) {
    filter = f.dataset.filter;
    root.querySelector('[data-panel=pedidos]').innerHTML = ordersHTML(data.orders.filter(needsYou), data.st.paymentMode === 'pix_direto');
    return;
  }
  const p = e.target.closest('[data-period]');
  if (p) { period = p.dataset.period; ss.set('vq_admin_period', period); loadFinance(); return; }

  const b = e.target.closest('button[data-act]');
  if (!b) return;
  const act = b.dataset.act;
  if (act === 'cancel') return openCancel(b);
  if (act === 'csv') return downloadCsv();
  b.disabled = true; const old = b.textContent; b.textContent = '…';
  try {
    let r;
    if (act === 'sync') r = await api('/sync', 'POST');
    if (act === 'setup-webhook') r = await api('/setup-webhook', 'POST');
    if (act === 'ping-webhook') r = await api('/ping-webhook', 'POST');
    if (act === 'test-whatsapp') r = await api('/test-whatsapp', 'POST');
    if (act === 'resend') r = await api(`/orders/${b.dataset.id}/resend`, 'POST');
    if (act === 'check') r = await api(`/orders/${b.dataset.id}/check-payment`, 'POST');
    if (act === 'check-vavi') r = await api(`/orders/${b.dataset.id}/check-vavi`, 'POST');
    if (act === 'measure-refresh') { const x = await api('/measurements', 'POST', {}); r = { mensagem: x.mensagem, produtos: x.report?.produtos }; }
    if (act === 'feature') { await api(`/products/${b.dataset.id}`, 'POST', { featured: !b.dataset.on }); return render(); }
    if (act === 'move-up' || act === 'move-down') { await api(`/products/${b.dataset.id}/${act === 'move-up' ? 'up' : 'down'}`, 'POST'); return render(); }
    if (act === 'mark-paid') {
      if (!confirm(`Confirma que o Pix de ${b.dataset.total} do pedido ${b.dataset.id} caiu na conta? O pedido será enviado para a Vavi.`)) return;
      r = await api(`/orders/${b.dataset.id}/mark-paid`, 'POST');
    }
    render(`<div class="msg ok">${r?.mensagem ? `<b>${esc(r.mensagem)}</b>` : 'Feito.'}${r && !r.mensagem ? `<pre style="margin:8px 0 0">${esc(JSON.stringify(r, null, 2))}</pre>` : ''}</div>`);
  } catch (err) {
    if (err.message !== '401') render(`<div class="msg err">${esc(err.message)}</div>`);
  } finally { b.disabled = false; b.textContent = old; }
});

root.addEventListener('submit', async (e) => {
  const form = e.target;
  e.preventDefault();
  try {
    if (form.classList.contains('measure-row')) {
      const r = await api('/measurements', 'POST', { productName: form.dataset.pn, value: form.manual.value.trim() || form.choice.value });
      return render(`<div class="msg ok">${esc(r.mensagem || 'Feito.')}</div>`);
    }
    if (form.classList.contains('cost-form')) {
      await api(`/products/${form.dataset.pid}`, 'POST', { unitCost: form.cost.value.trim().replace(/\./g, '').replace(',', '.') });
      return render('<div class="msg ok">Custo por peça salvo.</div>');
    }
    if (form.classList.contains('vcost-form')) {
      await api(`/orders/${form.dataset.oid}/cost`, 'POST', { cost: form.cost.value.trim().replace(/\./g, '').replace(',', '.') });
      return loadFinance();
    }
    if (form.id === 'test-ship') {
      const out = document.getElementById('ts-out');
      out.hidden = false; out.textContent = 'Consultando a Vavi…';
      out.textContent = JSON.stringify(await api('/test-shipping', 'POST', { cep: document.getElementById('ts-cep').value, qty: document.getElementById('ts-qty').value }), null, 2);
    }
  } catch (err) {
    if (err.message !== '401') render(`<div class="msg err">${esc(err.message)}</div>`);
  }
});

// Link do WhatsApp (/admin#VQ...): destaca e rola até o pedido
let scrolledTo = '';
const scrollToOrder = () => { const id = location.hash.slice(1); const el = id && document.getElementById('row-' + id); if (el && scrolledTo !== id) { scrolledTo = id; el.scrollIntoView({ block: 'center' }); } };
new MutationObserver(scrollToOrder).observe(root, { childList: true });
window.addEventListener('hashchange', () => render());
document.getElementById('logout').onclick = (e) => { e.preventDefault(); ss.del('vq_admin'); key = ''; login(); };
render();
