// Painel do organizador: status das integrações, sincronização, webhook e pedidos
const root = document.getElementById('adm');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const brl = (n) => Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dt = (s) => (s ? new Date(s * 1000).toLocaleString('pt-BR') : '—');
let key = sessionStorage.getItem('vq_admin') || '';
let tab = (() => { try { return sessionStorage.getItem('vq_admin_tab') || 'pedidos'; } catch { return 'pedidos'; } })();

async function api(path, method = 'GET') {
  const res = await fetch('/api/admin' + path, { method, headers: { authorization: `Bearer ${key}` } });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 || res.status === 503) { sessionStorage.removeItem('vq_admin'); key = ''; login(data.error || 'Chave inválida.'); throw new Error('401'); }
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function login(msg = '') {
  root.innerHTML = `<form class="panel" id="login" style="max-width:380px;margin:40px auto">
    <h2>Entrar no painel</h2>${msg ? `<div class="msg err">${esc(msg)}</div>` : ''}
    <div class="field"><label for="k">ADMIN_KEY</label><input id="k" type="password" autocomplete="current-password" required></div>
    <button class="btn block">Entrar</button></form>`;
  document.getElementById('login').onsubmit = (e) => {
    e.preventDefault();
    key = document.getElementById('k').value.trim();
    try { sessionStorage.setItem('vq_admin', key); } catch {}
    render();
  };
}

const STATUS = {
  aguardando_pagamento: ['Aguardando Pix', ''], pago: ['Pago, enviando à Vavi', 'gold'], enviado_vavi: ['Rascunho na Vavi: CONVERTER NO PORTAL', 'gold'],
  confirmado: ['Na Vavi', 'ok'], erro_vavi: ['Erro ao enviar à Vavi', 'warn'], descartado_vavi: ['Descartado na Vavi: reembolsar', 'warn'],
  expirado: ['Pix expirado', ''], cancelado: ['Cancelado', ''], erro_pagamento: ['Erro no Pix', 'warn'],
};

async function render(flash = '') {
  if (!key) return login();
  root.innerHTML = '<div class="loading">Carregando…</div>';
  let st, orders, ms;
  try { [st, orders, ms] = await Promise.all([api('/status'), api('/orders'), api('/measurements').catch(() => null)]); } catch (e) { if (e.message !== '401') root.innerHTML = `<div class="msg err">${esc(e.message)}</div>`; return; }
  const todo = orders.filter((o) => ['enviado_vavi', 'erro_vavi', 'descartado_vavi', 'pago'].includes(o.rawStatus) || (o.rawStatus === 'aguardando_pagamento' && o.customerReportedAt));
  const direct = st.paymentMode === 'pix_direto';
  // Integrações obrigatórias com problema (marca a aba com "!")
  const problems = st.vavi !== 'ok' || !st.webhookConfigured || (direct ? String(st.pixDireto).startsWith('FALTANDO') : st.mercadoPago !== 'configurado');
  if (/^#VQ/.test(location.hash)) tab = 'pedidos'; // link do WhatsApp abre direto nos pedidos
  root.innerHTML = `
    ${flash}
    <nav class="tabs" role="tablist">
      <button class="tab" role="tab" data-tab="pedidos" aria-selected="${tab === 'pedidos'}">Pedidos${todo.length ? ` <span class="badge">${todo.length}</span>` : ''}</button>
      <button class="tab" role="tab" data-tab="integracoes" aria-selected="${tab === 'integracoes'}">Integrações e Diagnóstico${problems ? ' <span class="badge warn" title="Há integrações pendentes">!</span>' : ''}</button>
    </nav>
    <section class="tabpanel" data-panel="pedidos" ${tab === 'pedidos' ? '' : 'hidden'}>
    <div class="kpis">
      <div class="panel kpi">Produtos à venda<b>${st.counts.products}</b></div>
      <div class="panel kpi">Variações<b>${st.counts.variations}</b></div>
      <div class="panel kpi">Pedidos<b>${st.counts.orders}</b></div>
      <div class="panel kpi">Precisam de você<b>${todo.length}</b></div>
    </div>
    <div class="panel">
      <h3>Pedidos</h3>
      ${direct ? `<p class="muted" style="font-size:.85rem"><b>Pix direto:</b> confira no extrato do banco um Pix com o <b>valor exato</b> do pedido (os centavos identificam cada um) e clique em <b>Marcar como pago</b>. O pedido segue sozinho para a Vavi.</p>` : ''}
      <p class="muted" style="font-size:.85rem">Pedidos com <span class="tag gold">CONVERTER NO PORTAL</span> já foram pagos e estão como rascunho no portal da Vavi. Entre no portal, confira o frete e converta em pedido de produção.</p>
      <div class="scroll"><table>
        <thead><tr><th>Pedido</th><th>Data</th><th>Cliente</th><th>Itens</th><th>Total</th><th>Status</th><th></th></tr></thead>
        <tbody>${orders.map((o) => {
          const [label, cls] = STATUS[o.rawStatus] || [o.rawStatus, ''];
          return `<tr id="row-${esc(o.id)}" class="${location.hash === '#' + o.id ? 'hl' : ''}">
            <td><a href="/#/pedido/${esc(o.id)}?t=${esc(o.accessToken)}" target="_blank">${esc(o.id)}</a>${o.nsu ? `<br><small class="muted">${esc(o.nsu)}</small>` : ''}</td>
            <td>${dt(o.createdAt)}</td>
            <td>${esc(o.buyer.name)}<br><small class="muted">${esc(o.buyer.phone)} · ${esc(o.buyer.city)}/${esc(o.buyer.state)}</small></td>
            <td>${o.items.map((l) => `${l.qty}× ${esc(l.name)}`).join('<br>')}</td>
            <td>${brl(o.total)}<br><small class="muted">frete ${brl(o.shipping.amount)}</small></td>
            <td><span class="tag ${cls}">${esc(label)}</span>${o.rawStatus === 'aguardando_pagamento' && o.customerReportedAt ? `<br><span class="tag gold" style="margin-top:4px">Cliente avisou que pagou · ${dt(o.customerReportedAt)}</span>` : ''}<br><small class="muted">${o.paymentMethod === 'pix_direto' ? 'Pix direto' : 'Mercado Pago'}</small>${o.vaviStatus ? `<br><small class="muted">Vavi: ${esc(o.vaviStatus)}</small>` : ''}${o.tracking ? `<br><small>${esc(o.tracking.code)}</small>` : ''}${o.vaviError ? `<br><small style="color:var(--err)">${esc(o.vaviError)}</small>` : ''}</td>
            <td>${['pago', 'erro_vavi', 'enviado_vavi'].includes(o.rawStatus) ? `<button class="btn sm" data-act="resend" data-id="${esc(o.id)}">Reenviar à Vavi</button>` : ''}
                ${['pago', 'erro_vavi', 'enviado_vavi', 'descartado_vavi'].includes(o.rawStatus) ? `<button class="btn sm ghost" data-act="check-vavi" data-id="${esc(o.id)}" style="margin-top:4px">Verificar na Vavi</button>` : ''}
                ${o.paymentMethod === 'pix_direto' && ['aguardando_pagamento', 'expirado', 'cancelado'].includes(o.rawStatus) ? `<button class="btn sm" data-act="mark-paid" data-id="${esc(o.id)}" data-total="${esc(brl(o.total))}">Marcar como pago</button>` : ''}
                ${o.paymentMethod !== 'pix_direto' && ['aguardando_pagamento', 'expirado'].includes(o.rawStatus) ? `<button class="btn sm ghost" data-act="check" data-id="${esc(o.id)}">Checar Pix</button>` : ''}
                ${['aguardando_pagamento', 'expirado'].includes(o.rawStatus) ? `<button class="btn sm ghost" data-act="cancel" data-id="${esc(o.id)}" style="margin-top:4px">Cancelar</button>` : ''}</td>
          </tr>`;
        }).join('') || '<tr><td colspan="7" class="muted">Nenhum pedido ainda.</td></tr>'}</tbody>
      </table></div>
    </div>
    </section>
    <section class="tabpanel" data-panel="integracoes" ${tab === 'integracoes' ? '' : 'hidden'}>
    <div class="two">
      <div class="panel">
        <h3>Integrações</h3>
        <div class="sum"><span>Vavi (login)</span><span class="tag ${st.vavi === 'ok' ? 'ok' : 'warn'}">${esc(st.vavi)}</span></div>
        <div class="sum"><span>Forma de pagamento</span><span class="tag gold">${direct ? 'Pix direto (confirmação manual)' : 'Mercado Pago (automático)'}</span></div>
        ${direct
          ? `<div class="sum"><span>Pix direto</span><span class="tag ${st.pixDireto.startsWith('FALTANDO') ? 'warn' : 'ok'}">${esc(st.pixDireto)}</span></div>`
          : `<div class="sum"><span>Mercado Pago</span><span class="tag ${st.mercadoPago === 'configurado' ? 'ok' : 'warn'}">${esc(st.mercadoPago)}</span></div>`}
        <div class="sum"><span>E-mail (login e avisos)</span><span class="tag ${st.email.startsWith('ativo') ? 'ok' : 'warn'}">${esc(st.email)}</span></div>
        <div class="sum"><span>WhatsApp (avisos para você)</span><span class="tag ${st.whatsapp.startsWith('ativo') ? 'ok' : 'warn'}">${esc(st.whatsapp)}</span></div>
        <div class="sum"><span>Webhook Vavi</span><span class="tag ${st.webhookConfigured ? 'ok' : 'warn'}">${st.webhookConfigured ? 'configurado' : 'pendente'}</span></div>
        <div class="sum"><span>Última sincronização</span><span>${dt(st.lastSync)}</span></div>
        <div class="row" style="margin-top:12px">
          <button class="btn sm" data-act="sync">Sincronizar catálogo agora</button>
          <button class="btn sm ghost" data-act="setup-webhook">${st.webhookConfigured ? 'Reconfigurar' : 'Configurar'} webhook Vavi</button>
          ${st.webhookConfigured ? '<button class="btn sm ghost" data-act="ping-webhook">Testar webhook</button>' : ''}
          ${st.whatsapp.startsWith('ativo') ? '<button class="btn sm ghost" data-act="test-whatsapp">Testar WhatsApp</button>' : ''}
        </div>
      </div>
      <div class="panel">
        <h3>Diagnóstico</h3>
        <p class="muted" style="font-size:.8rem;margin:0">Resultado da última sincronização:</p>
        <pre>${esc(JSON.stringify(st.lastSyncStats, null, 1) || '—')}</pre>
        ${st.lastWhatsappError ? `<p class="muted" style="font-size:.8rem;margin:0">Último erro do WhatsApp:</p><pre>${esc(st.lastWhatsappError)}</pre>` : ''}
        ${st.lastEmailError ? `<p class="muted" style="font-size:.8rem;margin:0">Último erro de envio de e-mail:</p><pre>${esc(st.lastEmailError)}</pre>` : ''}
        <form id="test-ship" class="row" style="margin:0 0 10px;flex-wrap:nowrap">
          <div class="field" style="flex:1;margin:0"><label for="ts-cep">Testar cotação de frete (CEP)</label><input id="ts-cep" inputmode="numeric" placeholder="01310-100"></div>
          <div class="field" style="width:70px;margin:0"><label for="ts-qty">Qtd.</label><input id="ts-qty" inputmode="numeric" value="1"></div>
          <button class="btn sm" style="align-self:end">Testar</button>
        </form>
        <pre id="ts-out" hidden></pre>
        <p class="muted" style="font-size:.8rem;margin:0">Resposta bruta da última cotação de frete da Vavi:</p>
        <pre>${esc(st.lastSimulateRaw || '—')}</pre>
        <p class="muted" style="font-size:.8rem;margin:0">Resposta bruta da Vavi: lista do catálogo (2 primeiros itens)</p>
        <pre>${esc(st.lastCatalogRaw || '—')}</pre>
        <p class="muted" style="font-size:.8rem;margin:0">Resposta bruta da Vavi: detalhe do último produto sincronizado</p>
        <pre>${esc(st.lastDesignRaw || '—')}</pre>
      </div>
    </div>
    <div class="panel" style="margin-top:18px">
      <h3>Tabelas de medidas</h3>
      <p class="muted" style="font-size:.85rem;margin-top:0">A loja busca as tabelas no guia de medidas da Vavi e mostra o botão <b>"Ver tabela de medidas"</b> nos produtos. Cada tipo de produto é ligado à tabela de nome parecido; se a ligação automática errar, escolha a tabela certa (ou cole o ID dela).</p>
      ${ms ? `
        ${ms.listError ? `<div class="msg err" style="font-size:.85rem">Não consegui ler a lista de tabelas da Vavi (${esc(ms.listError)}). Você ainda pode colar o ID de uma tabela.</div>` : ''}
        ${ms.types.length ? ms.types.map((t, i) => `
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
        <div class="row" style="margin-top:10px"><button class="btn sm ghost" data-act="measure-refresh">Atualizar tabelas agora</button></div>
        ${ms.report ? `<pre style="margin-top:10px">${esc(JSON.stringify(ms.report, null, 1))}</pre>` : ''}` : '<p class="muted">Não foi possível carregar.</p>'}
    </div>
    </section>`;
}

// Troca de aba sem recarregar os dados
root.addEventListener('click', (e) => {
  const t = e.target.closest('.tab');
  if (!t) return;
  tab = t.dataset.tab;
  try { sessionStorage.setItem('vq_admin_tab', tab); } catch {}
  root.querySelectorAll('.tab').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
  root.querySelectorAll('.tabpanel').forEach((p) => (p.hidden = p.dataset.panel !== tab));
});
root.addEventListener('submit', async (e) => {
  const mf = e.target.closest('.measure-row');
  if (!mf) return;
  e.preventDefault();
  const value = mf.manual.value.trim() || mf.choice.value;
  try {
    const res = await fetch('/api/admin/measurements', { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify({ productName: mf.dataset.pn, value }) });
    const r = await res.json();
    render(`<div class="msg ${res.ok ? 'ok' : 'err'}">${esc(r.mensagem || r.error || 'Feito.')}</div>`);
  } catch (err) { render(`<div class="msg err">${esc(err.message)}</div>`); }
});
root.addEventListener('submit', async (e) => {
  if (e.target.id !== 'test-ship') return;
  e.preventDefault();
  const out = document.getElementById('ts-out');
  out.hidden = false; out.textContent = 'Consultando a Vavi…';
  try {
    const res = await fetch('/api/admin/test-shipping', { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify({ cep: document.getElementById('ts-cep').value, qty: document.getElementById('ts-qty').value }) });
    out.textContent = JSON.stringify(await res.json(), null, 2);
  } catch (err) { out.textContent = err.message; }
});
root.addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-act]');
  if (!b) return;
  b.disabled = true; const old = b.textContent; b.textContent = '…';
  try {
    let r;
    const act = b.dataset.act;
    if (act === 'sync') r = await api('/sync', 'POST');
    if (act === 'setup-webhook') r = await api('/setup-webhook', 'POST');
    if (act === 'ping-webhook') r = await api('/ping-webhook', 'POST');
    if (act === 'test-whatsapp') r = await api('/test-whatsapp', 'POST');
    if (act === 'resend') r = await api(`/orders/${b.dataset.id}/resend`, 'POST');
    if (act === 'check') r = await api(`/orders/${b.dataset.id}/check-payment`, 'POST');
    if (act === 'measure-refresh') r = await fetch('/api/admin/measurements', { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: '{}' }).then((x) => x.json()).then((x) => ({ mensagem: x.mensagem || x.error, produtos: x.report?.produtos }));
    if (act === 'check-vavi') r = await api(`/orders/${b.dataset.id}/check-vavi`, 'POST');
    if (act === 'mark-paid') {
      if (!confirm(`Confirma que o Pix de ${b.dataset.total} do pedido ${b.dataset.id} caiu na conta? O pedido será enviado para a Vavi.`)) return;
      r = await api(`/orders/${b.dataset.id}/mark-paid`, 'POST');
    }
    if (act === 'cancel') {
      if (!confirm(`Cancelar o pedido ${b.dataset.id}?`)) return;
      r = await api(`/orders/${b.dataset.id}/cancel`, 'POST');
    }
    render(`<div class="msg ok">${r?.mensagem ? `<b>${esc(r.mensagem)}</b>` : 'Feito.'}<pre style="margin:8px 0 0">${esc(JSON.stringify(r, null, 2))}</pre></div>`);
  } catch (err) {
    if (err.message !== '401') render(`<div class="msg err">${esc(err.message)}</div>`);
  } finally { b.disabled = false; b.textContent = old; }
});
// Link do WhatsApp (/admin#VQ...): destaca e rola até o pedido
let scrolledTo = '';
const scrollToOrder = () => { const id = location.hash.slice(1); const el = id && document.getElementById('row-' + id); if (el && scrolledTo !== id) { scrolledTo = id; el.scrollIntoView({ block: 'center' }); } };
new MutationObserver(scrollToOrder).observe(root, { childList: true });
window.addEventListener('hashchange', () => render());
document.getElementById('logout').onclick = (e) => { e.preventDefault(); sessionStorage.removeItem('vq_admin'); key = ''; login(); };
render();
