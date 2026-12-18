// ════════════════════════════════════════════════════════
// ZERAR CONTAGEM DE PEDIDOS
// ════════════════════════════════════════════════════════
async function _buscarProximoNumeroPedido() {
  const { data, error } = await sb.from('orders')
    .select('id,order_num')
    .gt('id', _orderNumOffset)
    .order('id', { ascending: false })
    .limit(1000);
  if (error) throw new Error(error.message);
  const maxOrderNum = (data || []).reduce((max, o) => Math.max(max, Number(o.order_num || 0)), 0);
  return maxOrderNum + 1;
}

async function abrirModalZerarPedidos() {
  const input = document.getElementById('zerar-confirmar');
  if (input) input.value = '';
  const btn = document.getElementById('btn-confirmar-zerar');
  if (btn) { btn.disabled = true; btn.style.opacity = '.5'; btn.style.cursor = 'not-allowed'; }

  // Busca o último ID para mostrar ao gestor
  const contEl = document.getElementById('zerar-contagem');
  if (contEl) contEl.textContent = 'Verificando...';
  try {
    const proxNum = await _buscarProximoNumeroPedido();
    if (contEl) contEl.innerHTML = proxNum > 1
      ? `O próximo pedido é <strong>#${proxNum}</strong>. Após zerar, passará a ser <strong>#1</strong>.`
      : '<span style="color:var(--muted)">Nenhum pedido registrado ainda.</span>';
  } catch(e) {
    if (contEl) contEl.textContent = 'Não foi possível verificar.';
  }

  openModal('modal-zerar-pedidos');
}

function _zerarValidar(input) {
  const ok = input.value.trim().toUpperCase() === 'ZERAR';
  const btn = document.getElementById('btn-confirmar-zerar');
  btn.disabled      = !ok;
  btn.style.opacity = ok ? '1' : '.5';
  btn.style.cursor  = ok ? 'pointer' : 'not-allowed';
}

async function confirmarZerarPedidos() {
  const input = document.getElementById('zerar-confirmar');
  if (input.value.trim().toUpperCase() !== 'ZERAR') return;
  const btn = document.getElementById('btn-confirmar-zerar');
  btn.disabled = true;
  btn.textContent = 'Zerando...';

  try {
    // Pega o ID máximo atual do banco para usar como novo offset
    const res = await fetch('/api/orders/reset-counter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-tenant-id': _sessao.tenant_id },
      body: JSON.stringify({ confirmacao: 'ZERAR' })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Tente novamente');

    // Salva o offset no store_config do tenant
    const novoOffset = Number(data.order_num_offset || 0);

    // Atualiza localmente
    _orderNumOffset = novoOffset;
    if (data.order_auto_reset_last_date) _orderAutoResetLastDate = data.order_auto_reset_last_date;
    ordersKanban = ordersKanban.map(o => ({ ...o, num: _orderNum(o.id, o.order_num) }));
    renderKanban();

    closeModal('modal-zerar-pedidos');
    _renderConfiguracoes(); // atualiza o painel de config imediatamente
    sbToast('ok', 'Contagem zerada! Próximo pedido será #1.');
  } catch(e) {
    sbToast('err', 'Erro ao zerar contagem: ' + (e.message || 'Tente novamente'));
    btn.disabled = false;
    btn.textContent = 'Confirmar reset';
  }
}

// ── Configurações ─────────────────────────────────────
function _resetDiarioDataLabel(iso) {
  const parts = String(iso || '').split('-');
  if (parts.length === 3 && parts[0].length === 4) return `${parts[2]}/${parts[1]}/${parts[0]}`;
  return 'ainda nao executado';
}

function _renderResetDiarioConfig() {
  const toggle = document.getElementById('cfg-reset-diario-toggle');
  const status = document.getElementById('cfg-reset-diario-status');
  const badge  = document.getElementById('cfg-reset-diario-badge');
  const ativo  = !!_orderAutoResetDaily;

  if (toggle) {
    if ('checked' in toggle) toggle.checked = ativo;
    else toggle.classList.toggle('on', ativo);
    toggle.setAttribute('aria-pressed', ativo ? 'true' : 'false');
  }
  if (status) {
    status.textContent = ativo
      ? `Ativo. Vai zerar automaticamente todo dia as 00:00 (horario de Brasilia). Ultimo reset: ${_resetDiarioDataLabel(_orderAutoResetLastDate)}.`
      : 'Desativado por padrao. Ao ativar, zera no proximo 00:00 (horario de Brasilia).';
  }
  if (badge) {
    badge.textContent = ativo ? 'Ativo' : 'Desativado';
    badge.style.background = ativo ? 'rgba(34,197,94,.12)' : 'rgba(148,163,184,.14)';
    badge.style.borderColor = ativo ? 'rgba(34,197,94,.28)' : 'rgba(148,163,184,.24)';
    badge.style.color = ativo ? 'var(--success)' : 'var(--muted)';
  }
}

async function toggleResetDiarioPedidos(input) {
  const isCheckbox = !!input && 'checked' in input;
  const ativar = isCheckbox ? !!input.checked : !input?.classList?.contains('on');
  if (input && !isCheckbox) input.classList.toggle('on', ativar);
  if (input) {
    input.disabled = true;
    input.style.pointerEvents = 'none';
    input.style.opacity = '.65';
  }
  try {
    const { error } = await sb.from('store_config')
      .update({ order_auto_reset_daily: ativar ? 1 : 0 })
      .eq('tenant_id', _sessao.tenant_id);
    if (error) throw error;

    _orderAutoResetDaily = ativar;
    _renderResetDiarioConfig();
    sbToast('ok', ativar
      ? 'Reset diario ativado. Vai zerar no proximo 00:00 de Brasilia.'
      : 'Reset diario desativado.');
  } catch(e) {
    if (input) {
      if (isCheckbox) input.checked = !ativar;
      else input.classList.toggle('on', !ativar);
    }
    sbToast('err', 'Erro ao salvar reset diario: ' + (e?.message || e || 'Tente novamente'));
    _renderResetDiarioConfig();
  } finally {
    if (input) {
      input.disabled = false;
      input.style.pointerEvents = '';
      input.style.opacity = '';
    }
  }
}

async function _renderConfiguracoes() {
  renderSoundConfig();
  _renderResetDiarioConfig();
  const el = document.getElementById('cfg-prox-pedido');
  if (!el) return;
  try {
    const proxNum = await _buscarProximoNumeroPedido();
    el.innerHTML = proxNum > 1
      ? `Próximo pedido: <strong>#${proxNum}</strong> &nbsp;·&nbsp; Offset atual: ${_orderNumOffset}`
      : 'Nenhum pedido registrado ainda.';
  } catch(e) { el.textContent = '—'; }
  // Carrega taxa de serviço atual
  try {
    const inp = document.getElementById('cfg-taxa-servico-input');
    if (inp) inp.value = _taxaServicoPct > 0 ? _taxaServicoPct : '';
  } catch(e) {}
}

async function salvarTaxaServico() {
  const val = parseFloat(document.getElementById('cfg-taxa-servico-input')?.value) || 0;
  try {
    const { error } = await sb.from('store_config').update({ taxa_servico_pct: val }).eq('tenant_id', _sessao.tenant_id);
    if (error) throw error;
    _taxaServicoPct = val;
    sbToast('ok', val > 0 ? `Taxa de serviço salva: ${val}%` : 'Taxa de serviço desativada');
  } catch(e) {
    sbToast('err', 'Erro ao salvar: ' + (e?.message || e));
  }
}

// ── Backup completo (dados + imagens) ────────────────
async function baixarBackupCompleto() {
  const btn  = document.getElementById('btn-backup-completo');
  const info = document.getElementById('cfg-backup-info');
  if (btn) { btn.disabled = true; btn.textContent = 'Gerando backup...'; }
  if (info) info.textContent = 'Coletando dados e imagens...';

  try {
    const tid = _sessao?.tenant_id;
    if (!tid) throw new Error('Sessão inválida — faça login novamente.');

    const res = await fetch('/api/backup-completo-gestor', {
      headers: { 'x-tenant-id': tid, ...(_sessao?.token ? { 'Authorization': 'Bearer ' + _sessao.token } : {}) }
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || `Erro ${res.status}`);
    }

    // Determina nome do arquivo pelo header Content-Disposition
    const cd       = res.headers.get('Content-Disposition') || '';
    const match    = cd.match(/filename="([^"]+)"/);
    const filename = match ? match[1] : `backup-completo-${new Date().toISOString().slice(0,10)}.json.gz`;

    const blob = await res.blob();
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement('a');
    a.href     = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    const kb = Math.round(blob.size / 1024);
    if (info) info.textContent = `Backup gerado! (${kb} KB)`;
    sbToast('ok', `Backup baixado! (${kb} KB)`);
  } catch(e) {
    if (info) info.textContent = 'Erro: ' + e.message;
    sbToast('err', 'Erro ao gerar backup: ' + e.message);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Baixar backup completo'; }
  }
}

// ════════════════════════════════════════════════════════
// CARTEIRA & SAQUES
// ════════════════════════════════════════════════════════
const _fmtR = v => 'R$ ' + parseFloat(v||0).toFixed(2).replace('.',',');

let _saquesSSE = null;
let _pixAtivoGestor = true;

function conectarSaquesSSE() {
  if (_saquesSSE) return;
  const tid = _sessao?.tenant_id;
  if (!tid) return;
  _saquesSSE = new EventSource('/sse/saques-rt:'+tid);
  _saquesSSE.addEventListener('saques:INSERT', () => carregarCarteira());
  _saquesSSE.addEventListener('saques:UPDATE', (e) => {
    try {
      const d = JSON.parse(e.data);
      carregarCarteira();
      if (d.status === 'pago')      sbToast('ok', 'Saque pago! Verifique seu PIX.');
      else if (d.status === 'aprovado')  sbToast('ok', 'Saque aprovado. Pagamento em processamento.');
      else if (d.status === 'cancelado') sbToast('err', 'Saque cancelado. Entre em contato com o suporte.');
    } catch(ex) { carregarCarteira(); }
  });
  _saquesSSE.onerror = () => { _saquesSSE.close(); _saquesSSE = null; setTimeout(conectarSaquesSSE, 5000); };
}

// ════════════════════════════════════════════════════
// PAGAMENTOS ONLINE — PIX e Cartão
// ════════════════════════════════════════════════════

let _pixOnlineAtivo    = false;
let _pixCfgCarregada   = false; // evita ligar o online clicando antes de carregar o estado real
let _cartaoOnlineAtivo = false; // false até o admin configurar a public key

function _renderPixOnlineToggle(ativo) {
  _pixOnlineAtivo = ativo;
  const btn    = document.getElementById('btn-pix-online-toggle');
  const status = document.getElementById('pix-online-status-txt');
  const card   = document.getElementById('card-pix-online');
  const manual = document.getElementById('pix-manual-config-wrap');
  if (btn) {
    btn.textContent = ativo ? 'Ligado' : 'Desligado';
    btn.className   = 'btn ' + (ativo ? 'bp' : 'bg');
    btn.title       = ativo ? 'Clique para desligar o PIX online' : 'Clique para ligar o PIX online';
  }
  if (status) status.textContent = ativo
    ? 'Ligado: o cliente paga pelo QR Code na hora de fechar o pedido'
    : 'Desligado: o cliente recebe a chave PIX pelo WhatsApp (recebimento manual)';
  if (card)  card.style.borderColor = ativo ? 'rgba(31,157,87,.35)' : '';
  if (manual) manual.style.display  = ativo ? 'none' : '';
}

async function salvarPixManual() {
  const tid  = _sessao?.tenant_id;
  if (!tid) return;
  const key  = document.getElementById('pix-manual-key-input')?.value.trim();
  const tipo = document.getElementById('pix-manual-tipo-select')?.value || 'aleatoria';
  if (!key) { sbToast('err', 'Informe a chave PIX'); return; }
  const btn = document.getElementById('btn-salvar-pix-manual');
  if (btn) btn.disabled = true;
  try {
    const r = await fetch('/api/pix/gestor-config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-tenant-id': tid },
      body: JSON.stringify({ pix_key_manual: key, pix_key_manual_tipo: tipo })
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Erro');
    sbToast('ok', 'Chave PIX manual salva!');
  } catch(e) { sbToast('err', 'Erro: ' + e.message); }
  finally { const b = document.getElementById('btn-salvar-pix-manual'); if (b) b.disabled = false; }
}

function _renderCartaoOnlineToggle(ativo, disponivel) {
  _cartaoOnlineAtivo = ativo;
  const btn    = document.getElementById('btn-cartao-online-toggle');
  const status = document.getElementById('cartao-online-status-txt');
  const card   = document.getElementById('card-cartao-online');
  if (!disponivel) {
    if (btn)    { btn.textContent = 'Indisponível'; btn.className = 'btn bg'; btn.disabled = true; }
    if (status) status.textContent = 'Ainda não disponível: aguardando a habilitação pelo suporte';
    return;
  }
  if (btn) {
    btn.textContent = ativo ? 'Ligado' : 'Desligado';
    btn.className   = 'btn ' + (ativo ? 'bp' : 'bg');
    btn.disabled    = false;
  }
  if (status) status.textContent = ativo ? 'Ligado: o cliente pode pagar com cartão no cardápio' : 'Desligado: o cartão não aparece no cardápio';
  if (card)  card.style.borderColor = ativo ? 'rgba(31,157,87,.35)' : '';
}

async function carregarConfigPixGestor() {
  const tid = _sessao?.tenant_id;
  if (!tid) return;
  try {
    const r = await fetch('/api/pix/config', { headers: { 'x-tenant-id': tid } });
    if (!r.ok) return;
    const d = await r.json();
    // PIX: mostra o que o cardápio realmente usa. Loja que nunca escolheu
    // (sem "Manual" salvo e sem chave manual) cai no PIX online da conta
    // configurada; antes o painel mostrava "Desligado" nesse caso.
    const _temChaveManualG = !!(d.pix_key_manual && String(d.pix_key_manual).trim());
    const _pixOnlineEfetivo = d.pix_ativo === true
      || (d.pix_ativo_definido !== true && d.mp_configurado === true && !_temChaveManualG);
    _renderPixOnlineToggle(_pixOnlineEfetivo);
    _pixCfgCarregada = true;
    // Plano por porcentagem: Pix sempre online (o botão fica travado em Ligado)
    const _btnPix = document.getElementById('btn-pix-online-toggle');
    if (_btnPix) _btnPix.disabled = !!d.pix_so_online;
    if (d.pix_so_online) {
      const _st = document.getElementById('pix-online-status-txt');
      if (_st) _st.textContent = 'Ligado: no plano por porcentagem o Pix é sempre online (QR Code na hora de fechar o pedido)';
      const _mw = document.getElementById('pix-manual-config-wrap');
      if (_mw) _mw.style.display = 'none';
      if (_btnPix) _btnPix.title = 'No plano por porcentagem o Pix é sempre online';
    }
    // Preenche campos da chave manual se existirem
    const keyEl  = document.getElementById('pix-manual-key-input');
    const tipoEl = document.getElementById('pix-manual-tipo-select');
    if (keyEl  && d.pix_key_manual)      keyEl.value  = d.pix_key_manual;
    if (tipoEl && d.pix_key_manual_tipo) tipoEl.value = d.pix_key_manual_tipo;
    // Cartão — só aparece se admin configurou a public key
    const cartaoDisponivel = !!d.cartao_disponivel;
    const cartaoAtivo      = d.cartao_online_ativo !== false && cartaoDisponivel;
    _renderCartaoOnlineToggle(cartaoAtivo, cartaoDisponivel);
    // Mantém _pixAtivoGestor sincronizado (usado no fluxo PIX do cardápio)
    _pixAtivoGestor = _pixOnlineEfetivo;
  } catch(e) {}
}

async function togglePixOnline() {
  const tid = _sessao?.tenant_id;
  if (!tid) return;
  if (!_pixCfgCarregada) { await carregarConfigPixGestor(); if (!_pixCfgCarregada) { sbToast('err', 'Não foi possível carregar a configuração do PIX. Tente de novo.'); return; } }
  const btn = document.getElementById('btn-pix-online-toggle');
  if (btn) btn.disabled = true;
  try {
    const novoEstado = !_pixOnlineAtivo;
    const r = await fetch('/api/pix/gestor-config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-tenant-id': tid },
      body: JSON.stringify({ pix_ativo: novoEstado })
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Erro');
    _renderPixOnlineToggle(d.pix_ativo !== false);
    sbToast('ok', novoEstado ? 'PIX Online ativado!' : 'PIX Online desativado!');
  } catch(e) { sbToast('err', 'Erro: ' + e.message); }
  finally { const b = document.getElementById('btn-pix-online-toggle'); if (b) b.disabled = false; }
}

async function toggleCartaoOnline() {
  const tid = _sessao?.tenant_id;
  if (!tid) return;
  const btn = document.getElementById('btn-cartao-online-toggle');
  if (btn) btn.disabled = true;
  try {
    const novoEstado = !_cartaoOnlineAtivo;
    const r = await fetch('/api/pix/gestor-config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-tenant-id': tid },
      body: JSON.stringify({ cartao_online_ativo: novoEstado })
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Erro');
    _renderCartaoOnlineToggle(d.cartao_online_ativo !== false, true);
    sbToast('ok', novoEstado ? 'Cartão Online ativado!' : 'Cartão Online desativado!');
  } catch(e) { sbToast('err', 'Erro: ' + e.message); }
  finally { const b = document.getElementById('btn-cartao-online-toggle'); if (b) b.disabled = false; }
}

async function carregarCarteira() {
  try {
    const tid = _sessao?.tenant_id;
    if (!tid) return;
    const _fetchTenant = (url) => {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 10000);
      return fetch(url, { headers: { 'x-tenant-id': tid }, signal: ctrl.signal })
        .finally(() => clearTimeout(timer));
    };
    const [cartRes, saqRes] = await Promise.all([
      _fetchTenant('/api/carteira'),
      _fetchTenant('/api/saques/meus')
    ]);
    const cart   = cartRes.ok ? await cartRes.json() : {};
    const saques = saqRes.ok  ? await saqRes.json()  : [];

    const se = id => document.getElementById(id);
    if (se('crt-saldo'))       se('crt-saldo').textContent       = _fmtR(cart.saldo_disponivel);
    if (se('crt-total'))       se('crt-total').textContent       = _fmtR(cart.total_recebido);
    if (se('crt-sacado'))      se('crt-sacado').textContent      = _fmtR(cart.total_sacado);
    if (se('crt-npag'))        se('crt-npag').textContent        = cart.total_pagamentos || 0;
    if (se('crt-pix-count'))   se('crt-pix-count').textContent   = String(cart.pix_count || 0);
    if (se('crt-cartao-count'))se('crt-cartao-count').textContent= String(cart.cartao_count || 0);
    if (se('crt-pix-total'))   se('crt-pix-total').textContent   = _fmtR(cart.pix_recebido);
    if (se('crt-cartao-total'))se('crt-cartao-total').textContent = _fmtR(cart.cartao_recebido);

    // Aviso de PIX pendentes
    if (cart.pendentes_count > 0) {
      let avisoEl = se('crt-pendentes-aviso');
      if (!avisoEl) {
        avisoEl = document.createElement('div');
        avisoEl.id = 'crt-pendentes-aviso';
        avisoEl.style.cssText = 'background:rgba(249,115,22,.1);border:1px solid rgba(249,115,22,.25);border-radius:10px;padding:10px 14px;font-size:12px;color:var(--orange);margin-bottom:16px';
        const cardsEl = se('crt-saldo')?.closest('.card')?.parentElement;
        if (cardsEl?.nextElementSibling) cardsEl.parentElement.insertBefore(avisoEl, cardsEl.nextElementSibling);
      }
      avisoEl.innerHTML = `<strong>${cart.pendentes_count} PIX pendente(s)</strong> aguardando confirmação — ${_fmtR(cart.pendentes_valor)}. Não entram no saldo até confirmação.`;
      avisoEl.style.display = '';
    } else {
      const av = se('crt-pendentes-aviso'); if (av) av.style.display = 'none';
    }

    const saldo = parseFloat(cart.saldo_disponivel || 0);
    if (se('saque-valor-preview')) se('saque-valor-preview').textContent = _fmtR(saldo);
    const temPendente = saques.some(s => s.status === 'pendente');
    if (se('saque-form-wrap'))      se('saque-form-wrap').style.display      = temPendente ? 'none' : '';
    if (se('saque-pendente-aviso')) se('saque-pendente-aviso').style.display = temPendente ? '' : 'none';
    if (se('btn-solicitar-saque'))  se('btn-solicitar-saque').disabled       = saldo < 1;

    // Plano por porcentagem: taxa de 7% sobre o valor dos Pix online
    _crtPct = Number(cart.cobranca_pct || 0);
    const taxaInfo = se('crt-taxa-info');
    if (taxaInfo) {
      if (_crtPct > 0) {
        const pctTxt = String(_crtPct).replace('.', ',') + '%';
        taxaInfo.innerHTML = _crtResumoDiaHtml(cart.taxa_dia) + `<div class="pf-card" style="display:flex;gap:14px;align-items:flex-start;border-left:4px solid var(--accent)">
            <div style="flex:none;width:40px;height:40px;border-radius:12px;background:var(--accent-glow, rgba(37,99,235,.12));color:var(--accent);display:flex;align-items:center;justify-content:center;font-weight:800;font-size:13px">${pctTxt}</div>
            <div style="min-width:0">
              <div style="font-weight:800;font-size:14px">Plano por porcentagem · sem mensalidade</div>
              <div style="font-size:12.5px;color:var(--muted);line-height:1.55;margin-top:3px">${cart.cobranca_pix_manual
                ? `A taxa da plataforma é de <b style="color:var(--text)">${pctTxt} sobre o valor de cada Pix</b>, manual ou online. Pagamentos em dinheiro, cartão na maquininha e outros não têm taxa.`
                : `A taxa da plataforma é de <b style="color:var(--text)">${pctTxt} sobre o valor de cada Pix online</b>. Vale apenas para Pix online: pagamentos em dinheiro, cartão na maquininha e outros não têm taxa.${cart.mp_proprio ? '' : ' A taxa já sai descontada de cada Pix: o valor líquido de cada pagamento é o que fica para a loja.'}`}</div>
            </div>
          </div>`;
        taxaInfo.style.display = '';
      } else if (cart.taxa_servico_pix) {
        // Taxa de serviço do Pix: paga pelo cliente, a loja só repassa
        const tx = cart.taxa_servico_pix;
        const _fR = v => 'R$ ' + (parseFloat(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        const acum = Math.max(0, parseFloat(tx.saldo) || 0);
        taxaInfo.innerHTML = `<div class="pf-card" style="display:flex;gap:14px;align-items:flex-start;border-left:4px solid var(--accent)">
            <div style="flex:none;width:40px;height:40px;border-radius:12px;background:var(--accent-glow, rgba(37,99,235,.12));color:var(--accent);display:flex;align-items:center;justify-content:center;font-weight:800;font-size:12px">${_fR(tx.valor).replace('R$ ', '')}</div>
            <div style="min-width:0">
              <div style="font-weight:800;font-size:14px">Taxa de serviço do Pix · paga pelo cliente</div>
              <div style="font-size:12.5px;color:var(--muted);line-height:1.55;margin-top:3px">Cada pedido pago no Pix tem <b style="color:var(--text)">${_fR(tx.valor)} de taxa de serviço</b>, que o cliente paga junto com o pedido (aparece no total). ${tx.acumula
                ? `Esse valor fica guardado e, quando chega a ${_fR(tx.limite)}, os próximos Pix do cardápio vão para a plataforma, um de cada vez, até acertar (nunca um valor maior que o que falta). Não sai nada do valor dos seus produtos.${acum > 0.004 ? ` <span style="white-space:nowrap">Acumulado agora: <b style="color:var(--text)">${_fR(acum)}</b>.</span>` : ''}`
                : 'A taxa de serviço já sai de cada Pix, junto com a taxa do pagamento. Não sai nada do valor dos seus produtos.'}</div>
              ${tx.acumula ? `<button type="button" onclick="const h=document.getElementById('crt-tx-hist');const ab=h.style.display==='none';h.style.display=ab?'':'none';this.textContent=ab?'Esconder histórico':'Ver histórico'" style="margin-top:10px;font-size:12.5px;font-weight:700;padding:6px 14px;border-radius:99px;border:1px solid var(--border2);background:var(--surface2);color:var(--text);cursor:pointer">Ver histórico</button>
              <div id="crt-tx-hist" style="display:none;margin-top:10px">${_crtTaxaServicoHist(tx.historico || [])}</div>` : ''}
            </div>
          </div>`;
        taxaInfo.style.display = '';
      } else {
        taxaInfo.style.display = 'none';
        taxaInfo.innerHTML = '';
      }
    }

    _renderSaqueHistorico(saques);
    _renderPixHistorico(cart.ultimos_pagamentos || []);
    _renderCartaoHistorico(cart.ultimos_cartao || []);

    // ── Esconde TUDO da carteira quando MP próprio está ativo ──
    // (mostra só o card de configuração MP próprio, no topo)
    const blocoInterno = document.getElementById('carteira-bloco-interno');
    if (blocoInterno) {
      blocoInterno.style.display = cart.mp_proprio ? 'none' : '';
    }
    // Carrega config MP do gestor para preencher o card de cima
    _carregarMpProprio();
  } catch(e) {
    sbToast('err', 'Erro ao carregar carteira: ' + e.message);
  }
}

// ═══════════════════════════════════════════════════════
// MERCADO PAGO PRÓPRIO (gestor)
// ═══════════════════════════════════════════════════════
async function _carregarMpProprio() {
  try {
    const tid = _sessao?.tenant_id;
    if (!tid) return;
    const r = await fetch('/api/gestor/mp-config', { headers: { 'x-tenant-id': tid } });
    if (!r.ok) return;
    const d = await r.json();
    _renderMpProprio(d);
  } catch(e) { /* silencia */ }
}

function _renderMpProprio(d) {
  const se = id => document.getElementById(id);
  const ativo = !!d.mp_token_configurado;

  // Badge de status
  const badge = se('mp-proprio-badge');
  if (badge) {
    if (ativo) {
      badge.textContent = 'Sua conta';
      badge.style.background = 'rgba(34,197,94,.12)';
      badge.style.color      = '#16a34a';
      badge.style.borderColor = 'rgba(34,197,94,.30)';
    } else {
      badge.textContent = 'Conta da plataforma';
      badge.style.background = 'rgba(99,102,241,.10)';
      badge.style.color      = '#6366f1';
      badge.style.borderColor = 'rgba(99,102,241,.25)';
    }
  }

  // Avisos
  if (se('mp-proprio-aviso-ativo'))  se('mp-proprio-aviso-ativo').style.display  = ativo ? '' : 'none';
  if (se('mp-proprio-aviso-global')) se('mp-proprio-aviso-global').style.display = ativo ? 'none' : '';

  // Inputs (mostra mascarado quando configurado)
  if (se('mp-proprio-token')) se('mp-proprio-token').value = d.mp_token_mascarado || '';
  if (se('mp-proprio-pk'))    se('mp-proprio-pk').value    = d.mp_public_key_mascarado || '';

  // Aviso de saldo pendente: só relevante quando NÃO está ativo ainda E tem saldo
  if (se('mp-proprio-aviso-saldo')) {
    const saldo = parseFloat(d.saldo_carteira_pendente || 0);
    if (!ativo && saldo >= 1) {
      se('mp-proprio-aviso-saldo').style.display = '';
      if (se('mp-proprio-saldo-valor')) se('mp-proprio-saldo-valor').textContent = _fmtR(saldo);
    } else {
      se('mp-proprio-aviso-saldo').style.display = 'none';
    }
  }

  // Botão de limpar só aparece se tiver algo configurado
  if (se('btn-mp-proprio-limpar')) se('btn-mp-proprio-limpar').style.display = ativo ? '' : 'none';
}

async function salvarMpProprio() {
  const tid = _sessao?.tenant_id;
  if (!tid) return;
  const tokenEl = document.getElementById('mp-proprio-token');
  const pkEl    = document.getElementById('mp-proprio-pk');
  const token = (tokenEl?.value || '').trim();
  const pk    = (pkEl?.value || '').trim();

  // Se ambos estão mascarados (sem mudança), não faz nada
  const tokenInalterado = token.startsWith('•') || token === '';
  const pkInalterado    = pk.startsWith('•') || pk === '';
  if (tokenInalterado && pkInalterado) {
    sbToast('err', 'Cole o Access Token (e Public Key, se quiser cartão) para salvar.');
    return;
  }

  // Confirmação clara: ele tá ativando recebimento direto
  if (!confirm(
    'Tem certeza que quer ativar sua conta Mercado Pago própria?\n\n' +
    '• Os pagamentos PIX e cartão dos seus pedidos vão direto pra ela\n' +
    '• PIX e cartão online serão ativados automaticamente no cardápio\n' +
    '• Não terá mais carteira/saques na plataforma\n' +
    '• Você pode reverter a qualquer momento'
  )) return;

  const body = {};
  if (!tokenInalterado) body.mp_token = token;
  if (!pkInalterado)    body.mp_public_key = pk;

  const btn = document.getElementById('btn-mp-proprio-salvar');
  if (btn) btn.disabled = true;
  try {
    const r = await fetch('/api/gestor/mp-config', {
      method: 'POST',
      headers: { 'x-tenant-id': tid, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const d = await r.json();
    if (!r.ok) { sbToast('err', d.error || 'Erro ao salvar'); return; }
    sbToast('ok', 'Conta Mercado Pago ativada!');
    _renderMpProprio(d);
    // Recarrega a carteira pra esconder o bloco interno
    await carregarCarteira();
  } catch(e) {
    sbToast('err', 'Erro: ' + e.message);
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function limparMpProprio() {
  const tid = _sessao?.tenant_id;
  if (!tid) return;
  if (!confirm(
    'Voltar a usar a conta da plataforma?\n\n' +
    '• Os próximos pagamentos voltarão a passar pela carteira interna\n' +
    '• Você precisará solicitar saques novamente\n' +
    '• Sua conta MP será removida do sistema'
  )) return;

  const btn = document.getElementById('btn-mp-proprio-limpar');
  if (btn) btn.disabled = true;
  try {
    const r = await fetch('/api/gestor/mp-config', {
      method: 'POST',
      headers: { 'x-tenant-id': tid, 'Content-Type': 'application/json' },
      body: JSON.stringify({ limpar: true })
    });
    const d = await r.json();
    if (!r.ok) { sbToast('err', d.error || 'Erro ao limpar'); return; }
    sbToast('ok', 'Voltou a usar a conta da plataforma.');
    // Limpa inputs
    const t = document.getElementById('mp-proprio-token'); if (t) t.value = '';
    const p = document.getElementById('mp-proprio-pk');    if (p) p.value = '';
    _renderMpProprio(d);
    await carregarCarteira();
  } catch(e) {
    sbToast('err', 'Erro: ' + e.message);
  } finally {
    if (btn) btn.disabled = false;
  }
}

function showPayTab(tab) {
  const isPix = tab === 'pix';
  const pixDiv    = document.getElementById('pix-historico');
  const cartaoDiv = document.getElementById('cartao-historico');
  const btnPix    = document.getElementById('tab-pix-hist');
  const btnCartao = document.getElementById('tab-cartao-hist');
  if (pixDiv)    pixDiv.style.display    = isPix ? '' : 'none';
  if (cartaoDiv) cartaoDiv.style.display = isPix ? 'none' : '';
  if (btnPix) {
    btnPix.style.background = isPix ? 'var(--accent)' : 'var(--surface2)';
    btnPix.style.color      = isPix ? '#fff' : 'var(--muted)';
  }
  if (btnCartao) {
    btnCartao.style.background = isPix ? 'var(--surface2)' : 'var(--accent)';
    btnCartao.style.color      = isPix ? 'var(--muted)' : '#fff';
  }
}

    // Cards de saldo
    const se = id => document.getElementById(id);

function _renderSaqueHistorico(saques) {
  const el = document.getElementById('saque-historico');
  if (!el) return;
  if (!saques.length) { el.innerHTML = '<div style="color:var(--muted);font-size:13px;text-align:center;padding:20px">Nenhum saque solicitado ainda.</div>'; return; }
  const badge = { pendente:'background:rgba(249,115,22,.15);color:var(--orange)', aprovado:'background:rgba(59,130,246,.15);color:var(--accent)', pago:'background:rgba(34,197,94,.15);color:var(--success)', cancelado:'background:rgba(239,68,68,.15);color:var(--danger)' };
  const label = { pendente:'Pendente', aprovado:'Aprovado', pago:'Pago', cancelado:'Cancelado' };
  el.innerHTML = saques.map(s => `
    <div style="display:flex;align-items:center;justify-content:space-between;padding:12px 0;border-bottom:1px solid var(--border);flex-wrap:wrap;gap:8px">
      <div>
        <div style="font-weight:600;font-size:13px">${_fmtR(s.valor_liquido)}</div>
        <div style="font-size:12.5px;color:var(--muted);margin-top:2px">${s.pix_key_tipo?.toUpperCase()}: ${s.pix_key} · ${new Date(s.created_at).toLocaleDateString('pt-BR')}</div>
        ${s.obs_admin ? `<div style="font-size:12.5px;color:var(--muted);margin-top:2px">${s.obs_admin}</div>` : ''}
      </div>
      <span style="font-size:11px;font-weight:700;padding:3px 10px;border-radius:99px;${badge[s.status]||badge.pendente}">${label[s.status]||s.status}</span>
    </div>`).join('');
}

let _crtPct = 0; // plano por porcentagem: % da taxa sobre o Pix online (0 = não é)

// Quadro do dia (plano por porcentagem), discreto: total de Pix online do
// último dia fechado e quanto falta repassar. Sem taxa, sem histórico.
// Histórico da taxa de serviço do Pix: o que juntou por dia (toque para ver
// os pedidos e os clientes que pagaram), cada repasse e as taxas devolvidas
function _crtTaxaServicoHist(lista) {
  if (!lista.length) return '<div style="font-size:12.5px;color:var(--muted);padding:10px 0">Nada ainda. Os pedidos no Pix com a taxa aparecem aqui.</div>';
  const _fR = v => 'R$ ' + (parseFloat(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const dia = v => { const p = String(v || '').split('-'); return p.length === 3 ? p[2] + '/' + p[1] : ''; };
  const quando = v => { const d = new Date(String(v || '').replace(' ', 'T') + 'Z'); return isNaN(d) ? '' : d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: 'America/Sao_Paulo' }) + ' ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }); };
  const num = n => '#' + String(n).padStart(3, '0');
  return `<div style="border:1px solid var(--border);border-radius:10px;max-height:420px;overflow:auto">` + lista.map((h, k) => {
    const comPedidos = (h.tipo === 'acumulado' || h.tipo === 'aberto') && h.pedidos > 0;
    let titulo, sub, cor = 'var(--text)';
    if (h.tipo === 'repasse') {
      titulo = 'Taxa de serviço repassada' + (h.pedido ? ' · pedido ' + num(h.pedido) : '');
      cor = 'var(--success)';
      const partes = [quando(h.quando)];
      if (h.cliente) partes.push('pago por ' + _escHtmlCrt(h.cliente));
      sub = partes.join(' · ') + `<div style="margin-top:3px;color:var(--text-2)">Havia <b>${_fR(h.pendente_antes)}</b> de taxa pendente: esse Pix foi para a plataforma para quitar.${h.credito_depois > 0.004 ? ` Sobrou <b>${_fR(h.credito_depois)}</b> de crédito para as próximas taxas.` : ''}${h.falta_depois > 0.004 ? ` Ficou faltando <b>${_fR(h.falta_depois)}</b>.` : ''}</div>`;
    } else if (h.tipo === 'ajuste') {
      titulo = 'Pedido cancelado · taxa devolvida'; sub = quando(h.quando); cor = 'var(--success)';
    } else {
      titulo = `Taxa de serviço · ${h.pedidos} pedido${h.pedidos === 1 ? '' : 's'} no Pix`;
      sub = dia(h.dia) + (h.tipo === 'aberto' ? ' · ainda não fechou (entra às 4h)' : '');
    }
    return `<div style="padding:9px 12px;border-bottom:1px solid var(--border)">
      <div ${comPedidos ? `role="button" tabindex="0" onclick="_crtTaxaServicoPedidos('${h.dia}', ${k}, this)" onkeydown="if(event.key==='Enter')this.click()" style="cursor:pointer"` : ''}>
        <div style="display:flex;justify-content:space-between;gap:10px;align-items:baseline">
          <div style="min-width:0;font-size:13px;font-weight:600">${titulo}</div>
          <div style="white-space:nowrap;font-weight:800;color:${cor}">${_fR(h.valor)}</div>
        </div>
        <div style="font-size:11.5px;color:var(--muted)">${sub}${comPedidos ? ' · <span style="color:var(--accent);font-weight:700">ver pedidos</span>' : ''}</div>
      </div>
      <div id="crt-tx-ped-${k}" style="display:none;margin-top:8px"></div>
    </div>`;
  }).join('') + '</div>';
}
function _escHtmlCrt(t) { return String(t || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]); }
// Abre/fecha a lista de pedidos (cliente, número, valor e os R$ 0,99) de um dia
async function _crtTaxaServicoPedidos(diaIso, k, el) {
  const box = document.getElementById('crt-tx-ped-' + k); if (!box) return;
  if (box.style.display !== 'none') { box.style.display = 'none'; return; }
  box.style.display = ''; box.innerHTML = '<div style="font-size:12px;color:var(--muted)">Carregando…</div>';
  try {
    const tid = _sessao?.tenant_id;
    const h = { 'x-tenant-id': tid };
    const r = await fetch('/api/carteira/taxa-servico-pedidos?dia=' + encodeURIComponent(diaIso), { headers: typeof financeMergeHeaders === 'function' ? financeMergeHeaders(h) : h });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.message || d.error || 'Não foi possível carregar');
    const _fR = v => 'R$ ' + (parseFloat(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const hora = v => { const x = new Date(String(v || '').replace(' ', 'T') + 'Z'); return isNaN(x) ? '' : x.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }); };
    if (!d.pedidos.length) { box.innerHTML = '<div style="font-size:12px;color:var(--muted)">Nenhum pedido.</div>'; return; }
    box.innerHTML = `<div style="background:var(--surface2);border-radius:8px;padding:4px 10px">` + d.pedidos.map(p => `
      <div style="display:flex;justify-content:space-between;gap:10px;align-items:baseline;padding:6px 0;border-bottom:1px dashed var(--border);${p.cancelado ? 'opacity:.55' : ''}">
        <div style="min-width:0;font-size:12.5px"><b>#${String(p.pedido).padStart(3, '0')}</b> · ${_escHtmlCrt(p.cliente)}
          <div style="font-size:11px;color:var(--muted)">${hora(p.hora)} · ${p.pag} · pedido ${_fR(p.total)}${p.cancelado ? ' · <b>cancelado (não conta)</b>' : ''}</div></div>
        <div style="white-space:nowrap;font-size:12.5px;font-weight:700;${p.cancelado ? 'text-decoration:line-through' : ''}">${_fR(p.taxa_servico)}</div>
      </div>`).join('') + `<div style="display:flex;justify-content:space-between;padding:7px 0;font-size:12.5px;font-weight:800"><span>Total da taxa no dia</span><span>${_fR(d.total)}</span></div></div>`;
  } catch (e) { box.innerHTML = `<div style="font-size:12px;color:var(--danger)">${_escHtmlCrt(e.message)}</div>`; }
}
function _crtResumoDiaHtml(t) {
  if (!t || !t.dia) return '';
  const _fmtR = v => 'R$ ' + (parseFloat(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const [y, m, d] = t.dia.split('-').map(Number);
  const dm = String(d).padStart(2, '0') + '/' + String(m).padStart(2, '0');
  const ontem = (() => { const [a, b, c] = t.hoje.split('-').map(Number); return new Date(Date.UTC(a, b - 1, c - 1)).toISOString().slice(0, 10); })();
  const refTxt = t.dia === ontem ? 'Ontem, ' + dm : 'Dia ' + dm;
  const falta = t.modo === 'diario' ? Math.max(0, parseFloat(t.saldo) || 0) : 0;
  const caixa = (rot, val, cor) => `<div style="background:var(--accent-dim);border-radius:10px;padding:12px 14px;min-width:0">
      <div style="font-size:11.5px;color:var(--muted)">${rot}</div>
      <div style="font-size:20px;font-weight:800;margin-top:2px;white-space:nowrap;color:${cor || 'var(--text)'}">${val}</div></div>`;
  return `<div class="pf-card" style="margin-bottom:14px">
      <div style="display:flex;justify-content:space-between;align-items:baseline;gap:12px;flex-wrap:wrap;margin-bottom:12px">
        <div style="font-weight:800;font-size:15px">${t.manual ? 'Pix' : 'Pix online'}</div>
        <div style="font-size:12.5px;color:var(--muted)">${refTxt}</div>
      </div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px">
        ${caixa('Total recebido', _fmtR(t.pix_valor))}
        ${falta > 0.004 ? caixa('Falta repassar', _fmtR(falta)) : caixa('A repassar', 'Nada pendente', 'var(--success)')}
      </div>
    </div>`;
}
function _renderPixHistorico(pagamentos) {
  const el = document.getElementById('pix-historico');
  if (!el) return;
  if (!pagamentos.length) { el.innerHTML = '<div style="color:var(--muted);font-size:13px;text-align:center;padding:20px">Nenhum pagamento PIX ainda.</div>'; return; }
  const badge = { aprovado:'background:rgba(34,197,94,.15);color:var(--success)', pendente:'background:rgba(249,115,22,.15);color:var(--orange)', rejeitado:'background:rgba(239,68,68,.15);color:var(--danger)', cancelado:'background:rgba(239,68,68,.15);color:var(--danger)' };
  el.innerHTML = pagamentos.map(p => Number(p.repasse_taxa_servico) === 1 ? `
    <div style="display:flex;align-items:center;justify-content:space-between;padding:10px 0;border-bottom:1px solid var(--border);flex-wrap:wrap;gap:8px">
      <div>
        <div style="font-weight:600;font-size:13px">${_fmtR(p.valor)} <span style="font-weight:500;color:var(--muted);font-size:12.5px">repassado como taxa de serviço</span></div>
        <div style="font-size:12.5px;color:var(--muted);margin-top:2px">${p.payer_name||'—'} · Pedido #${_orderNum(p.order_id||0)} · ${new Date(p.created_at).toLocaleDateString('pt-BR')}</div>
        ${p.taxa_abatido != null ? `<div style="font-size:12px;margin-top:5px;padding:6px 10px;border-radius:8px;background:var(--surface2);color:var(--text-2,var(--muted));line-height:1.45">
          Abatido da taxa de serviço: <b style="color:var(--text)">${_fmtR(p.taxa_abatido)}</b>
          · faltava ${_fmtR(p.taxa_faltava)}
          · ${Number(p.taxa_falta_depois) > 0.004 ? `agora falta <b style="color:var(--orange)">${_fmtR(p.taxa_falta_depois)}</b>` : '<b style="color:var(--success)">quitou tudo</b>'}
        </div>` : ''}
      </div>
      <span style="font-size:11px;font-weight:700;padding:3px 10px;border-radius:99px;background:rgba(37,99,235,.14);color:var(--accent)">taxa de serviço</span>
    </div>` : `
    <div style="display:flex;align-items:center;justify-content:space-between;padding:10px 0;border-bottom:1px solid var(--border);flex-wrap:wrap;gap:8px">
      <div>
        <div style="font-weight:600;font-size:13px">${_fmtR(p.valor)} <span style="font-weight:500;color:var(--muted);font-size:12.5px">líquido ${_fmtR(p.valor_liquido)}${_crtPct > 0 && parseFloat(p.taxa || 0) > 0 ? ` · taxa ${String(Math.round(parseFloat(p.taxa) / parseFloat(p.valor || 1) * 100) || _crtPct).replace('.', ',')}% (${_fmtR(p.taxa)})` : ''}</span></div>
        <div style="font-size:12.5px;color:var(--muted);margin-top:2px">${p.payer_name||'—'} · Pedido #${_orderNum(p.order_id||0)} · ${new Date(p.created_at).toLocaleDateString('pt-BR')}</div>
        ${p.mp_source === 'manual' || p.pix_destino ? `<div style="font-size:12px;color:var(--text-2,var(--muted));margin-top:3px">${p.mp_source === 'manual' ? 'Pix manual, direto na chave da loja' : 'Pix online'}${p.pix_destino ? ` · caiu em: ${String(p.pix_destino).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}` : ''}</div>` : ''}
      </div>
      <div style="display:flex;align-items:center;gap:6px">
        <span style="font-size:11px;font-weight:700;padding:3px 10px;border-radius:99px;${badge[p.status]||badge.pendente}" id="pix-status-${p.mp_payment_id}">${p.status}</span>
        ${p.status==='pendente' ? `<button onclick="_verificarPixAgora('${p.mp_payment_id}', this)" style="font-size:11px;font-weight:700;padding:4px 10px;border-radius:99px;border:1px solid var(--border2);background:var(--surface2);color:var(--text);cursor:pointer;white-space:nowrap">Verificar agora</button>` : ''}
      </div>
    </div>`).join('');
}

// Reconsulta um pagamento PIX específico direto no Mercado Pago, sem esperar
// o webhook ou o job de 60s. Útil quando o cliente já pagou mas o pedido
// ficou preso em "aguardando pagamento" (webhook não chegou por algum motivo).
async function _verificarPixAgora(mpPaymentId, btnEl) {
  const tid = _sessao?.tenant_id;
  if (!tid || !mpPaymentId) return;
  const textoOriginal = btnEl.textContent;
  btnEl.disabled = true;
  btnEl.textContent = 'Verificando...';
  try {
    const r = await fetch('/api/pix/status?mp_payment_id=' + encodeURIComponent(mpPaymentId), {
      headers: { 'x-tenant-id': tid }
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Erro ao verificar');
    if (d.status === 'aprovado') {
      sbToast('ok', 'Pagamento confirmado! O pedido já entrou no Kanban.');
    } else if (d.status === 'pendente') {
      sbToast('err', 'Ainda pendente no Mercado Pago (status real: ' + (d.mp_status||'pendente') + '). Confira no seu extrato MP.');
    } else {
      sbToast('err', 'Status no Mercado Pago: ' + (d.mp_status||d.status));
    }
    await carregarCarteira();
  } catch (e) {
    sbToast('err', 'Erro: ' + e.message);
    btnEl.disabled = false;
    btnEl.textContent = textoOriginal;
  }
}

function _renderCartaoHistorico(pagamentos) {
  const el = document.getElementById('cartao-historico');
  if (!el) return;
  if (!pagamentos.length) { el.innerHTML = '<div style="color:var(--muted);font-size:13px;text-align:center;padding:20px">Nenhum pagamento por cartão ainda.</div>'; return; }
  const badge = { aprovado:'background:rgba(34,197,94,.15);color:var(--success)', rejeitado:'background:rgba(239,68,68,.15);color:var(--danger)', pendente:'background:rgba(249,115,22,.15);color:var(--orange)' };
  el.innerHTML = pagamentos.map(p => {
    const liq = parseFloat(p.valor||0) * 0.93;
    return `
    <div style="display:flex;align-items:center;justify-content:space-between;padding:10px 0;border-bottom:1px solid var(--border);flex-wrap:wrap;gap:8px">
      <div>
        <div style="font-weight:600;font-size:13px">${_fmtR(p.valor)} <span style="font-weight:500;color:var(--muted);font-size:12.5px">líquido ${_fmtR(liq)}</span></div>
        <div style="font-size:12.5px;color:var(--muted);margin-top:2px">
          ${p.payer_name||'—'} · Pedido #${_orderNum(p.order_id||0)} ·
          ${p.payment_method_id ? p.payment_method_id.charAt(0).toUpperCase()+p.payment_method_id.slice(1) : 'Cartão'}
          ${p.last_four_digits ? '••••'+p.last_four_digits : ''} ·
          ${new Date(p.created_at).toLocaleDateString('pt-BR')}
        </div>
      </div>
      <span style="font-size:11px;font-weight:700;padding:3px 10px;border-radius:99px;${badge[p.status]||badge.pendente}">${p.status}</span>
    </div>`;
  }).join('');
}

async function solicitarSaque() {
  const pixKey  = document.getElementById('saque-pix-key')?.value.trim();
  const pixTipo = document.getElementById('saque-pix-tipo')?.value || 'aleatoria';
  if (!pixKey) { sbToast('err', 'Informe a chave PIX'); return; }

  const btn = document.getElementById('btn-solicitar-saque');
  if (btn) { btn.disabled = true; btn.textContent = 'Solicitando...'; }
  try {
    const tid = _sessao?.tenant_id;
    const res = await fetch('/api/saques/solicitar', {
      method: 'POST',
      headers: { 'Content-Type':'application/json', 'x-tenant-id': tid },
      body: JSON.stringify({ pix_key: pixKey, pix_key_tipo: pixTipo })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erro');
    sbToast('ok', `Saque de ${_fmtR(data.valor)} solicitado! Pagamento em até 24 horas úteis.`);
    await carregarCarteira();
  } catch(e) {
    sbToast('err', 'Erro: ' + e.message);
    if (btn) { btn.disabled = false; btn.textContent = 'Solicitar saque'; }
  }
}

// ══════════════════════════════════════════
//  GRUPOS DE CUSTOMIZAÇÃO
// ══════════════════════════════════════════
function addGrupo(ctx) {
  var list = document.getElementById(ctx + '-grupos-list');
  if (!list) return;
  var div = document.createElement('div');
  div.className = 'grp-wrap';
  div.innerHTML = _grupoHtml({nome:'', tipo:'radio', min:0, max:1, required:false, opcoes:[]});
  list.appendChild(div);
  _refreshGrupoMoveBtns(list);
}

function _grupoHtml(g) {
  var isCheck = g.tipo === 'checkbox';
  var isReq   = g.required === true;
  var optsHtml = (g.opcoes||[]).map(_optHtml).join('');
  var html = '<div class="grp-header">';
  html += '<input class="grp-title-input" placeholder="Nome do grupo" value="' + (g.nome||'').replace(/"/g,'&quot;') + '">';
  html += '<div class="grp-move-btns">';
  html += '<button type="button" class="grp-move grp-move-up" title="Mover grupo para cima" onclick="moveGrupo(this,-1)">▲</button>';
  html += '<button type="button" class="grp-move grp-move-down" title="Mover grupo para baixo" onclick="moveGrupo(this,1)">▼</button>';
  html += '</div>';
  html += '<button type="button" class="grp-del" onclick="delGrupo(this)">×</button>';
  html += '</div>';
  html += '<div class="grp-type-row">';
  html += '<button type="button" class="grp-type-btn ' + (!isCheck?'on':'') + '" onclick="setGrupoTipo(this,\'radio\')">● Escolha 1</button>';
  html += '<button type="button" class="grp-type-btn ' + (isCheck?'on':'') + '" onclick="setGrupoTipo(this,\'checkbox\')">☑ Múltipla</button>';
  html += '</div>';
  html += '<div style="display:flex;align-items:center;gap:8px;margin:6px 0 2px">';
  html += '<label style="display:flex;align-items:center;gap:5px;font-size:12px;color:var(--muted);cursor:pointer">';
  html += '<input type="checkbox" class="grp-required" ' + (isReq?'checked':'') + ' style="accent-color:var(--accent);width:14px;height:14px">';
  html += 'Obrigatório</label>';
  html += '</div>';
  html += '<div class="grp-min-max" style="display:' + (isCheck?'flex':'none') + '">';
  html += '<label style="font-size:11px;color:var(--muted);align-self:center">Mín</label>';
  html += '<input type="number" class="grp-min" min="0" max="99" value="' + (g.min||0) + '">';
  html += '<label style="font-size:11px;color:var(--muted);align-self:center">Máx</label>';
  html += '<input type="number" class="grp-max" min="1" max="99" value="' + (g.max||1) + '">';
  html += '</div>';
  html += '<div class="grp-opts-list">' + optsHtml + '</div>';
  html += '<button type="button" class="grp-add-opt" onclick="addGrupoOpt(this)">+ Adicionar opção</button>';
  return html;
}

function _optHtml(o) {
  // Estado de "esgotado" — lê do Set global do gestor.
  // Se o Set ainda não foi carregado (usuário não passou pela tela "Adicionais Esgotados"),
  // _carregarEsgotadosBg() é disparado em background pra atualizar os botões depois.
  var nomeNorm = (typeof _normAddonGestor === 'function')
    ? _normAddonGestor(o.nome || '')
    : String(o.nome||'').toLowerCase().trim().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
  var esgotado = (typeof _addonsEsgSet !== 'undefined' && _addonsEsgSet && _addonsEsgSet.has)
    ? _addonsEsgSet.has(nomeNorm)
    : false;
  if (typeof _carregarEsgotadosBg === 'function') _carregarEsgotadosBg();

  // Botão de pausa: ⏸ cinza quando disponível, ▶ laranja quando esgotado
  var pauseStyle = esgotado
    ? 'background:rgba(249,115,22,.15);color:var(--accent);border:1px solid var(--accent)'
    : 'background:none;color:var(--muted);border:1px solid var(--border)';
  var pauseTitle = esgotado
    ? 'Esgotado em todos os pratos — clique para liberar'
    : 'Pausar este adicional em todos os pratos';
  var pauseIcon = esgotado
    ? '<svg width="11" height="11" viewBox="0 0 16 16" fill="none"><path d="M5 3l8 5-8 5V3z" fill="currentColor"/></svg>'
    : '<svg width="11" height="11" viewBox="0 0 16 16" fill="none"><rect x="4" y="3" width="3" height="10" rx="1" fill="currentColor"/><rect x="9" y="3" width="3" height="10" rx="1" fill="currentColor"/></svg>';

  // Dias disponíveis do adicional — default: todos os dias ligados
  var dias = (Array.isArray(o.dias) && o.dias.length === 7) ? o.dias : [1,1,1,1,1,1,1];
  var diasCustom = dias.some(function(d){ return !d; });
  var diasStyle = diasCustom
    ? 'background:rgba(249,115,22,.15);color:var(--accent);border:1px solid var(--accent)'
    : 'background:none;color:var(--muted);border:1px solid var(--border)';
  var diasTitle = diasCustom ? 'Dias disponíveis (personalizado)' : 'Dias disponíveis (todos os dias)';

  var html = '<div class="grp-opt-row" data-nome-norm="' + nomeNorm + '" data-dias=\'' + JSON.stringify(dias) + '\'>';
  html += '<div class="grp-opt-row-main">';
  html += '<input class="grp-opt-name" placeholder="Nome da opção" value="' + (o.nome||'').replace(/"/g,'&quot;') + '" onchange="_atualizarPauseBtnRow(this)">';
  html += '<input class="grp-opt-price" type="number" step="0.01" min="0" placeholder="+R$" value="' + (o.preco||'') + '">';
  html += '<input class="grp-opt-max" type="number" step="1" min="1" max="999" placeholder="Máx" title="Quantidade máxima que o cliente pode escolher desta opção (vazio = sem limite). Vale para grupos de Múltipla" value="' + (parseInt(o.max) > 0 ? parseInt(o.max) : '') + '">';
  html += '<button type="button" class="grp-opt-dias-btn" title="' + diasTitle + '" style="width:28px;height:28px;border-radius:6px;cursor:pointer;display:flex;align-items:center;justify-content:center;flex-shrink:0;transition:all .15s;' + diasStyle + '" onclick="toggleOptDiasPanel(this)">📅</button>';
  html += '<button type="button" class="grp-opt-pause" title="' + pauseTitle + '" style="width:28px;height:28px;border-radius:6px;cursor:pointer;display:flex;align-items:center;justify-content:center;flex-shrink:0;transition:all .15s;' + pauseStyle + '" onclick="_togglePauseRow(this)">' + pauseIcon + '</button>';
  html += '<button type="button" class="grp-opt-del" onclick="delGrupoOpt(this)">×</button>';
  html += '</div>';
  html += '<div class="grp-opt-dias-panel" style="display:none">' + _optDiasHtml(dias) + '</div>';
  html += '</div>';
  return html;
}

// ── Gera os 7 toggles de dia (dom..sáb) para uma opção/adicional ──
function _optDiasHtml(dias) {
  var d = (Array.isArray(dias) && dias.length === 7) ? dias : [1,1,1,1,1,1,1];
  var labels = ['D','S','T','Q','Q','S','S'];
  return d.map(function(on, i) {
    return '<div class="dp' + (on ? ' on' : '') + '" onclick="_toggleOptDia(this,' + i + ')">' + labels[i] + '</div>';
  }).join('');
}

// ── Abre/fecha o painel de dias de UM adicional ──
function toggleOptDiasPanel(btn) {
  var row = btn.closest('.grp-opt-row');
  if (!row) return;
  var panel = row.querySelector('.grp-opt-dias-panel');
  if (!panel) return;
  panel.style.display = (panel.style.display === 'none') ? 'flex' : 'none';
}

// ── Alterna um dia específico de UM adicional e atualiza o data-dias da linha ──
function _toggleOptDia(el, idx) {
  el.classList.toggle('on');
  var row = el.closest('.grp-opt-row');
  if (!row) return;
  var panel = row.querySelector('.grp-opt-dias-panel');
  var dias = Array.from(panel.querySelectorAll('.dp')).map(function(d) { return d.classList.contains('on') ? 1 : 0; });
  row.dataset.dias = JSON.stringify(dias);
  var btn = row.querySelector('.grp-opt-dias-btn');
  if (!btn) return;
  var allOn = dias.every(function(d) { return d === 1; });
  if (allOn) {
    btn.style.background = 'none'; btn.style.color = 'var(--muted)'; btn.style.border = '1px solid var(--border)';
    btn.title = 'Dias disponíveis (todos os dias)';
  } else {
    btn.style.background = 'rgba(249,115,22,.15)'; btn.style.color = 'var(--accent)'; btn.style.border = '1px solid var(--accent)';
    btn.title = 'Dias disponíveis (personalizado)';
  }
}

// ── Atualiza o botão de pausa de UMA linha (chamado quando o usuário muda o nome do adicional) ──
function _atualizarPauseBtnRow(inputNome) {
  var row = inputNome.closest('.grp-opt-row');
  if (!row) return;
  var nomeNorm = (typeof _normAddonGestor === 'function')
    ? _normAddonGestor(inputNome.value || '')
    : String(inputNome.value||'').toLowerCase().trim().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
  row.dataset.nomeNorm = nomeNorm;
  _refreshPauseBtnStateRow(row);
}

// ── Reflete o estado atual (esgotado/disponível) no botão de pausa de UMA linha ──
function _refreshPauseBtnStateRow(row) {
  if (!row) return;
  var btn = row.querySelector('.grp-opt-pause');
  if (!btn) return;
  var nomeNorm = row.dataset.nomeNorm || '';
  var esgotado = (typeof _addonsEsgSet !== 'undefined' && _addonsEsgSet && _addonsEsgSet.has)
    ? _addonsEsgSet.has(nomeNorm) : false;
  if (esgotado) {
    btn.style.background = 'rgba(249,115,22,.15)';
    btn.style.color      = 'var(--accent)';
    btn.style.border     = '1px solid var(--accent)';
    btn.title            = 'Esgotado em todos os pratos — clique para liberar';
    btn.innerHTML        = '<svg width="11" height="11" viewBox="0 0 16 16" fill="none"><path d="M5 3l8 5-8 5V3z" fill="currentColor"/></svg>';
  } else {
    btn.style.background = 'none';
    btn.style.color      = 'var(--muted)';
    btn.style.border     = '1px solid var(--border)';
    btn.title            = 'Pausar este adicional em todos os pratos';
    btn.innerHTML        = '<svg width="11" height="11" viewBox="0 0 16 16" fill="none"><rect x="4" y="3" width="3" height="10" rx="1" fill="currentColor"/><rect x="9" y="3" width="3" height="10" rx="1" fill="currentColor"/></svg>';
  }
}

// ── Atualiza TODAS as linhas visíveis (chamado depois de carregar o Set do servidor) ──
function _refreshTodosPauseBtns() {
  document.querySelectorAll('.grp-opt-row').forEach(_refreshPauseBtnStateRow);
}

// ── Carrega esgotados em background (idempotente; só a 1ª chamada faz fetch) ──
var _esgotadosBgFetched = false;
async function _carregarEsgotadosBg() {
  if (_esgotadosBgFetched) return;
  _esgotadosBgFetched = true;
  try {
    var tid = '';
    try { tid = JSON.parse(sessionStorage.getItem('sys_session')||'{}').tenant_id||''; } catch(e) {}
    if (!tid) { _esgotadosBgFetched = false; return; }
    var r = await fetch('/api/addons-esgotados', { headers: { 'x-tenant-id': tid } });
    if (!r.ok) { _esgotadosBgFetched = false; return; }
    var data = await r.json();
    if (typeof _addonsEsgSet !== 'undefined') {
      _addonsEsgSet = new Set(data.esgotados || []);
    } else {
      window._addonsEsgSet = new Set(data.esgotados || []);
    }
    _refreshTodosPauseBtns();
  } catch(e) { _esgotadosBgFetched = false; }
}

// ── Toggle pausa: pega o nome do input, chama o endpoint, atualiza TODAS as linhas com mesmo nome ──
async function _togglePauseRow(btn) {
  var row = btn.closest('.grp-opt-row');
  if (!row) return;
  var inputNome = row.querySelector('.grp-opt-name');
  var nome = (inputNome?.value || '').trim();
  if (!nome) {
    if (typeof sbToast === 'function') sbToast('err', 'Digite o nome do adicional antes de pausar');
    return;
  }
  var nomeNorm = (typeof _normAddonGestor === 'function')
    ? _normAddonGestor(nome)
    : nome.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
  row.dataset.nomeNorm = nomeNorm;

  var jaEsgotado = (typeof _addonsEsgSet !== 'undefined' && _addonsEsgSet && _addonsEsgSet.has)
    ? _addonsEsgSet.has(nomeNorm) : false;
  var ativando = !jaEsgotado;

  // Otimista: atualiza Set local e TODAS as linhas com mesmo nome_norm
  if (typeof _addonsEsgSet !== 'undefined') {
    if (ativando) _addonsEsgSet.add(nomeNorm); else _addonsEsgSet.delete(nomeNorm);
  }
  document.querySelectorAll('.grp-opt-row').forEach(function(r){
    if (r.dataset.nomeNorm === nomeNorm) _refreshPauseBtnStateRow(r);
  });
  // Desabilita o botão durante a chamada
  btn.disabled = true; btn.style.opacity = '0.6'; btn.style.cursor = 'wait';

  try {
    var tid = '';
    try { tid = JSON.parse(sessionStorage.getItem('sys_session')||'{}').tenant_id||''; } catch(e) {}
    if (!tid) throw new Error('sem tenant');
    var url = '/api/addons-esgotados' + (!ativando ? '?nome=' + encodeURIComponent(nome) : '');
    var r = await fetch(url, {
      method: ativando ? 'POST' : 'DELETE',
      headers: { 'Content-Type':'application/json', 'x-tenant-id': tid },
      body: ativando ? JSON.stringify({ nome: nome }) : undefined
    });
    if (!r.ok) throw new Error('falhou');
    if (typeof sbToast === 'function') {
      sbToast('ok', ativando ? (nome + ': pausado em todos os pratos') : (nome + ': disponível novamente'));
    }
  } catch(e) {
    // Reverte
    if (typeof _addonsEsgSet !== 'undefined') {
      if (ativando) _addonsEsgSet.delete(nomeNorm); else _addonsEsgSet.add(nomeNorm);
    }
    document.querySelectorAll('.grp-opt-row').forEach(function(r){
      if (r.dataset.nomeNorm === nomeNorm) _refreshPauseBtnStateRow(r);
    });
    if (typeof sbToast === 'function') sbToast('err', 'Erro ao salvar');
  } finally {
    btn.disabled = false; btn.style.opacity = ''; btn.style.cursor = 'pointer';
  }
}

function delGrupo(btn)    {
  var list = btn.closest('.grp-wrap') && btn.closest('.grp-wrap').parentElement;
  btn.closest('.grp-wrap').remove();
  if (list) _refreshGrupoMoveBtns(list);
}
function delGrupoOpt(btn) { btn.closest('.grp-opt-row').remove(); }

// ── Move um grupo (bloco de adicionais) uma posição pra cima (-1) ou pra baixo (+1) ──
function moveGrupo(btn, dir) {
  var wrap = btn.closest('.grp-wrap');
  if (!wrap) return;
  var list = wrap.parentElement;
  if (!list) return;
  if (dir < 0) {
    var prev = wrap.previousElementSibling;
    if (prev) list.insertBefore(wrap, prev);
  } else {
    var next = wrap.nextElementSibling;
    if (next) list.insertBefore(next, wrap);
  }
  _refreshGrupoMoveBtns(list);
}

// ── Desabilita a seta ▲ do primeiro grupo e a ▼ do último ──
function _refreshGrupoMoveBtns(list) {
  if (!list) return;
  var wraps = Array.from(list.querySelectorAll('.grp-wrap'));
  wraps.forEach(function(w, i) {
    var up   = w.querySelector('.grp-move-up');
    var down = w.querySelector('.grp-move-down');
    if (up)   up.disabled   = (i === 0);
    if (down) down.disabled = (i === wraps.length - 1);
  });
}

function setGrupoTipo(btn, tipo) {
  var wrap = btn.closest('.grp-wrap');
  wrap.querySelectorAll('.grp-type-btn').forEach(function(b){ b.classList.remove('on'); });
  btn.classList.add('on');
  var mm = wrap.querySelector('.grp-min-max');
  if (mm) mm.style.display = (tipo === 'checkbox') ? 'flex' : 'none';
}

function addGrupoOpt(btn) {
  var list = btn.closest('.grp-wrap').querySelector('.grp-opts-list');
  var tmp = document.createElement('div');
  tmp.innerHTML = _optHtml({});
  list.appendChild(tmp.firstElementChild);
}

function renderGrupos(ctx, grupos) {
  var list = document.getElementById(ctx + '-grupos-list');
  if (!list) return;
  list.innerHTML = '';
  (grupos||[]).forEach(function(g) {
    var div = document.createElement('div');
    div.className = 'grp-wrap';
    div.innerHTML = _grupoHtml(g);
    list.appendChild(div);
  });
  _refreshGrupoMoveBtns(list);
}

function readGrupos(ctx) {
  var list = document.getElementById(ctx + '-grupos-list');
  if (!list) return [];
  return Array.from(list.querySelectorAll('.grp-wrap')).map(function(wrap) {
    var nameEl  = wrap.querySelector('.grp-title-input');
    var tipoBtn = wrap.querySelector('.grp-type-btn.on');
    var minEl   = wrap.querySelector('.grp-min');
    var maxEl   = wrap.querySelector('.grp-max');
    var tipo    = (tipoBtn && tipoBtn.textContent.indexOf('Múltipla') >= 0) ? 'checkbox' : 'radio';
    var opcoes  = Array.from(wrap.querySelectorAll('.grp-opt-row')).map(function(row) {
      var n = (row.querySelector('.grp-opt-name') || {}).value || '';
      var p = parseFloat((row.querySelector('.grp-opt-price') || {}).value) || 0;
      var dias;
      try { dias = JSON.parse(row.dataset.dias || '[]'); } catch(e) { dias = []; }
      if (!Array.isArray(dias) || dias.length !== 7) dias = [1,1,1,1,1,1,1];
      var opt = { nome: n.trim(), preco: p };
      var mx = parseInt((row.querySelector('.grp-opt-max') || {}).value) || 0;
      if (mx > 0) opt.max = mx;
      if (dias.some(function(d){ return !d; })) opt.dias = dias; // só grava se for personalizado (economiza espaço/compat)
      return opt;
    }).filter(function(o){ return o.nome; });
    var reqEl = wrap.querySelector('.grp-required');
    return {
      nome:     (nameEl ? nameEl.value : '').trim(),
      tipo:     tipo,
      required: reqEl ? reqEl.checked : false,
      min:      tipo === 'radio' ? 0 : (parseInt(minEl ? minEl.value : 0) || 0),
      max:      parseInt(maxEl ? maxEl.value : 1) || 1,
      opcoes:   opcoes
    };
  }).filter(function(g){ return g.nome || g.opcoes.length; });
}



// ═══════════════════════════════════════════════════════
// CLIENTES — Base de clientes cadastrados no cardápio
// ═══════════════════════════════════════════════════════

let _cliModalId = null;

// Utilidade local segura (elv não é global)
function _cliSet(id, val) {
  const el = document.getElementById(id);
  if (el) el.textContent = val;
}

function cliTab(tab) {
  _cliTab = tab;
  ['todos', 'aniversario', 'inativos'].forEach(t => {
    const b = document.getElementById('btn-cli-tab-' + t);
    if (!b) return;
    if (t === tab) {
      b.style.background  = 'var(--accent)';
      b.style.color       = '#fff';
      b.style.borderColor = 'var(--accent)';
    } else {
      b.style.background  = '';
      b.style.color       = '';
      b.style.borderColor = '';
    }
  });
  renderClientes();
}

async function cliCarregar() {
  sbLoading(true);
  try {
    // Endpoint dedicado: faz JOIN com orders e fidelidade no servidor
    const tid = (() => {
      try { return JSON.parse(sessionStorage.getItem('sys_session') || '{}').tenant_id || null; } catch { return null; }
    })();

    const res = await fetch('/api/clientes-gestor', {
      headers: { 'Content-Type': 'application/json', 'x-tenant-id': tid || '' }
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || `HTTP ${res.status}`);
    }

    cliData = await res.json();

    // Enriquece com campos computados no client
    cliData = cliData.map(c => ({
      ...c,
      _lastOrderDate: c.last_order_at ? new Date(c.last_order_at) : null,
      _createdDate:   c.created_at    ? new Date(c.created_at)    : null,
      _birthdayMMDD:  c.birthday      ? c.birthday.slice(5)       : null  // MM-DD
    }));

    _cliTab = 'todos';
    cliTab('todos');
    renderClientes();
  } catch (e) {
    console.error('[Clientes] Erro:', e);
    sbToast('err', 'Erro ao carregar clientes: ' + e.message);
  }
  sbLoading(false);
}

function _cliDiasAteAniv(mmdd) {
  if (!mmdd) return 9999;
  const hoje = new Date();
  const [m, d] = mmdd.split('-').map(Number);
  let aniv = new Date(hoje.getFullYear(), m - 1, d);
  if (aniv < hoje) aniv = new Date(hoje.getFullYear() + 1, m - 1, d);
  return Math.round((aniv - hoje) / 86400000);
}

function renderClientes() {
  const hoje    = new Date();
  const mes     = String(hoje.getMonth() + 1).padStart(2, '0');
  const diaHoje = `${mes}-${String(hoje.getDate()).padStart(2, '0')}`;
  const lim30   = new Date(hoje - 30 * 86400000);

  const enriched = cliData.map(c => ({
    ...c,
    isAnivHoje: c._birthdayMMDD === diaHoje,
    isAnivMes:  c._birthdayMMDD?.startsWith(mes) || false,
    diasAteAniv: _cliDiasAteAniv(c._birthdayMMDD),
    isInativo:  !c._lastOrderDate || c._lastOrderDate < lim30
  }));

  // Stats
  _cliSet('cli-st-total',       enriched.length);
  _cliSet('cli-st-aniv-hoje',   enriched.filter(c => c.isAnivHoje).length);
  _cliSet('cli-st-aniv-mes',    enriched.filter(c => c.isAnivMes).length);
  _cliSet('cli-st-com-pedido',  enriched.filter(c => c.orders_count > 0).length);

  // Banner aniversariantes hoje
  const anivHoje = enriched.filter(c => c.isAnivHoje);
  const banner = document.getElementById('cli-aniv-banner');
  if (banner) {
    banner.style.display = anivHoje.length ? 'block' : 'none';
    _cliSet('cli-aniv-hoje-badge', anivHoje.length);
    const list = document.getElementById('cli-aniv-hoje-list');
    if (list) list.innerHTML = anivHoje.map(c =>
      `<div style="background:rgba(139,92,246,.2);border:1px solid rgba(139,92,246,.3);border-radius:8px;padding:6px 12px;font-size:12px;font-weight:600">
        ${c.name || '?'} ${c.phone ? `<span style="color:var(--muted);font-weight:400">${c.phone}</span>` : ''}
      </div>`
    ).join('');
  }

  // Filtro por aba
  let lista = [...enriched];
  if (_cliTab === 'aniversario') lista = lista.filter(c => c._birthdayMMDD);
  else if (_cliTab === 'inativos') lista = lista.filter(c => c.isInativo && c.orders_count > 0);

  // Busca
  const search = (document.getElementById('cli-search')?.value || '').trim().toLowerCase();
  if (search) lista = lista.filter(c =>
    (c.name  || '').toLowerCase().includes(search) ||
    (c.phone || '').includes(search) ||
    (c.email || '').toLowerCase().includes(search)
  );

  // Ordenação
  const order = document.getElementById('cli-order')?.value || 'recente';
  if      (order === 'nome')        lista.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  else if (order === 'pedidos')     lista.sort((a, b) => b.orders_count - a.orders_count);
  else if (order === 'gasto')       lista.sort((a, b) => b.total_spent  - a.total_spent);
  else if (order === 'aniversario') lista.sort((a, b) => a.diasAteAniv  - b.diasAteAniv);
  else                              lista.sort((a, b) => (b._createdDate || 0) - (a._createdDate || 0));

  const txt = `${lista.length} cliente${lista.length !== 1 ? 's' : ''}`;
  _cliSet('cli-count',  txt);
  _cliSet('cli-count2', txt);

  const tbody = document.getElementById('cli-tbody');
  const empty = document.getElementById('cli-empty');
  if (!tbody) return;

  if (!lista.length) {
    tbody.innerHTML = '';
    if (empty) empty.style.display = 'block';
    return;
  }
  if (empty) empty.style.display = 'none';

  tbody.innerHTML = lista.map(c => {
    // Aniversário
    const anivStr = c.birthday ? (() => {
      const [y, m2, d2] = c.birthday.split('-');
      const label = `${d2}/${m2}${y && y !== '0000' ? `/${y.slice(2)}` : ''}`;
      if (c.isAnivHoje) return `<span style="color:var(--purple);font-weight:700">🎂 ${label} hoje!</span>`;
      if (c.isAnivMes)  return `<span style="color:var(--accent3)">📅 ${label}</span>`;
      return `<span style="color:var(--muted)">${label}</span>`;
    })() : `<span style="color:var(--border2)">—</span>`;

    // Último pedido
    const ultimoStr = c.last_order_at ? (() => {
      const d3   = new Date(c.last_order_at);
      const diff = Math.floor((hoje - d3) / 86400000);
      const label = d3.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' });
      const cor  = diff > 60 ? 'var(--danger)' : diff > 30 ? 'var(--accent3)' : 'var(--success)';
      const ago  = diff === 0 ? 'hoje' : diff === 1 ? 'ontem' : `${diff}d atrás`;
      return `<span style="color:${cor}">${label}</span><br><span style="font-size:10px;color:var(--muted)">${ago}</span>`;
    })() : `<span style="color:var(--muted)">Nenhum</span>`;

    // Fidelidade
    const fidStr = c.fid_pts !== null
      ? `<span style="background:rgba(139,92,246,.18);color:var(--purple);padding:2px 8px;border-radius:99px;font-size:11px;font-weight:700">${c.fid_pts} pts</span>`
      : `<span style="color:var(--border2)">—</span>`;

    // Gasto
    const gastoStr = c.total_spent > 0
      ? `<span style="color:var(--success);font-weight:600">R$ ${parseFloat(c.total_spent).toFixed(2).replace('.', ',')}</span>`
      : `<span style="color:var(--muted)">R$ 0,00</span>`;

    return `<tr>
      <td>
        <div style="font-weight:600;font-size:13px">${c.name || '—'}</div>
        ${c.email ? `<div style="font-size:11px;color:var(--muted)">${c.email}</div>` : ''}
        ${c.addr  ? `<div style="font-size:10px;color:var(--muted)">${c.addr.slice(0, 40)}${c.addr.length > 40 ? '…' : ''}</div>` : ''}
      </td>
      <td style="font-size:13px">${c.phone || '—'}</td>
      <td>${anivStr}</td>
      <td style="text-align:center;font-weight:700;font-size:14px;color:var(--accent)">${c.orders_count}</td>
      <td>${gastoStr}</td>
      <td>${ultimoStr}</td>
      <td>${fidStr}</td>
      <td>
        <button class="btn bp" style="font-size:11px;padding:4px 10px" onclick="openClienteModal(${c.id})">Ver</button>
      </td>
    </tr>`;
  }).join('');
}

// ── Modal: abre detalhes ─────────────────────────────
async function openClienteModal(id) {
  const c = cliData.find(x => x.id === id);
  if (!c) return;
  _cliModalId = id;

  _cliSet('modal-cli-title', `${c.name || 'Cliente'}`);
  document.getElementById('edit-cli-id').value          = c.id;
  document.getElementById('edit-cli-nome').value        = c.name     || '';
  document.getElementById('edit-cli-phone').value       = c.phone    || '';
  document.getElementById('edit-cli-email').value       = c.email    || '';
  document.getElementById('edit-cli-aniversario').value = c.birthday || '';
  document.getElementById('edit-cli-addr').value        = c.addr     || '';

  _cliSet('cli-det-orders', c.orders_count);
  document.getElementById('cli-det-gasto').textContent =
    `R$ ${parseFloat(c.total_spent || 0).toFixed(2).replace('.', ',')}`;
  document.getElementById('cli-det-pts').textContent =
    c.fid_pts !== null ? `${c.fid_pts} pts` : '—';
  document.getElementById('cli-det-criado').textContent =
    c.created_at ? new Date(c.created_at).toLocaleDateString('pt-BR') : '—';
  document.getElementById('cli-det-ultimo').textContent =
    c.last_order_at ? new Date(c.last_order_at).toLocaleDateString('pt-BR') : 'Nenhum';

  cliModalTab('info');
  openModal('modal-cliente-detalhe');
}

// ── Modal: troca de aba ──────────────────────────────
function cliModalTab(tab) {
  document.getElementById('cli-modal-info').style.display    = tab === 'info'    ? 'block' : 'none';
  document.getElementById('cli-modal-pedidos').style.display = tab === 'pedidos' ? 'block' : 'none';
  document.getElementById('cli-tab-info').classList.toggle('active',    tab === 'info');
  document.getElementById('cli-tab-pedidos').classList.toggle('active', tab === 'pedidos');
  if (tab === 'pedidos') cliCarregarPedidos(_cliModalId);
}

// ── Modal: carrega pedidos do cliente ────────────────
async function cliCarregarPedidos(id) {
  const listEl = document.getElementById('cli-pedidos-list');
  if (!listEl) return;
  listEl.innerHTML = '<div style="text-align:center;padding:32px;color:var(--muted)">Carregando...</div>';

  const c = cliData.find(x => x.id === id);
  if (!c) { listEl.innerHTML = '<div style="text-align:center;padding:32px;color:var(--muted)">Cliente não encontrado</div>'; return; }

  // Busca por customer_id; fallback por phone
  let { data: orders } = await sb.from('orders')
    .select('id,client,items,total,taxa,pag,status,created_at,addr,mesa_num')
    .eq('customer_id', c.id)
    .order('id', { ascending: false })
    .limit(30);

  if ((!orders || !orders.length) && c.phone) {
    const r2 = await sb.from('orders')
      .select('id,client,items,total,taxa,pag,status,created_at,addr,mesa_num')
      .eq('phone', c.phone)
      .order('id', { ascending: false })
      .limit(30);
    orders = r2.data || [];
  }
  orders = orders || [];

  if (!orders.length) {
    listEl.innerHTML = '<div style="text-align:center;padding:32px;color:var(--muted)">Nenhum pedido encontrado</div>';
    return;
  }

  const stLabel = { analise:'Aguardando', producao:'Preparo', pronto:'Pronto', saiu:'Saiu', entregue:'Entregue', cancelado:'Cancelado', finalizado:'✅ Finalizado', aguardando_pix:'⏳ Aguard. PIX', aguardando_cartao:'💳 Aguard. Cartão' };
  const stCor   = { analise:'var(--accent3)', producao:'var(--accent)', pronto:'var(--success)', saiu:'var(--accent2)', entregue:'var(--success)', cancelado:'var(--danger)', finalizado:'var(--success)', aguardando_pix:'var(--muted)', aguardando_cartao:'var(--muted)' };

  listEl.innerHTML = orders.map(o => {
    const items = Array.isArray(o.items) ? o.items : (() => { try { return JSON.parse(o.items) } catch { return [] } })();
    const itStr = items.map(i => `${i.qty}x ${i.name}`).join(', ');
    const total = parseFloat(o.total || 0) + parseFloat(o.taxa || 0);
    const data  = o.created_at ? new Date(o.created_at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
    const st    = o.status || 'analise';
    return `<div style="background:var(--surface2);border:1px solid var(--border);border-radius:10px;padding:12px 14px">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
        <div style="font-weight:700;font-size:13px">Pedido #${o.id}</div>
        <span style="color:${stCor[st]||'var(--muted)'};font-size:11.5px;font-weight:600">${stLabel[st]||st}</span>
      </div>
      <div style="font-size:12px;color:var(--muted2);margin-bottom:6px">${itStr || 'Sem itens'}</div>
      <div style="display:flex;justify-content:space-between;align-items:center;font-size:11.5px">
        <span style="color:var(--muted)">${data}${o.addr ? ` · ${o.addr.slice(0, 30)}` : ''}</span>
        <span style="font-weight:700;color:var(--success)">R$ ${total.toFixed(2).replace('.', ',')}</span>
      </div>
    </div>`;
  }).join('');
}

// ── Salvar edição do cliente ─────────────────────────
async function saveCliente() {
  const id       = parseInt(document.getElementById('edit-cli-id').value);
  if (!id) return;
  const nome     = document.getElementById('edit-cli-nome').value.trim();
  const phone    = document.getElementById('edit-cli-phone').value.trim();
  const email    = document.getElementById('edit-cli-email').value.trim() || null;
  const birthday = document.getElementById('edit-cli-aniversario').value || null;
  const addr     = document.getElementById('edit-cli-addr').value.trim() || null;

  if (!nome) { sbToast('err', 'Informe o nome'); return; }

  sbLoading(true);
  const { error } = await sb.from('customers').update({ name: nome, phone, email, birthday, addr }).eq('id', id);
  sbLoading(false);

  if (error) { sbToast('err', 'Erro ao salvar: ' + error.message); return; }

  // Atualiza cache local
  const idx = cliData.findIndex(x => x.id === id);
  if (idx >= 0) Object.assign(cliData[idx], {
    name: nome, phone, email, birthday, addr,
    _birthdayMMDD: birthday ? birthday.slice(5) : null
  });

  closeModal('modal-cliente-detalhe');
  renderClientes();
  sbToast('ok', `${nome} atualizado!`);
}

// ── Excluir cliente ──────────────────────────────────
async function deleteCliente() {
  const id = parseInt(document.getElementById('edit-cli-id').value);
  const c  = cliData.find(x => x.id === id);
  if (!c) return;
  if (!confirm(`Excluir "${c.name || 'este cliente'}"? Ação irreversível.`)) return;

  sbLoading(true);
  const { error } = await sb.from('customers').delete().eq('id', id);
  sbLoading(false);

  if (error) { sbToast('err', 'Erro ao excluir'); return; }

  cliData = cliData.filter(x => x.id !== id);
  closeModal('modal-cliente-detalhe');
  renderClientes();
  sbToast('ok', `${c.name || 'Cliente'} removido`);
}

// ── Cadastrar cliente ────────────────────────────────
// Grava em "customers" pelo mesmo caminho da edição: o servidor sempre usa a
// loja do login (x-tenant-id da sessão) e recusa tenant_id diferente no corpo,
// então o cliente fica só nesta loja. Outra loja pode ter o mesmo telefone
// cadastrado separado — cada loja tem a sua lista.
function _cliMascaraTel(el) {
  const d = String(el.value || '').replace(/\D/g, '').slice(0, 11);
  let v = d;
  if (d.length > 2)  v = `(${d.slice(0, 2)}) ${d.slice(2)}`;
  if (d.length > 6)  v = `(${d.slice(0, 2)}) ${d.slice(2, d.length - 4)}-${d.slice(-4)}`;
  el.value = v;
}

function abrirNovoCliente() {
  ['novo-cli-nome', 'novo-cli-phone', 'novo-cli-email', 'novo-cli-aniversario', 'novo-cli-addr'].forEach(id => {
    const el = document.getElementById(id); if (el) el.value = '';
  });
  const av = document.getElementById('novo-cli-aviso'); if (av) { av.style.display = 'none'; av.innerHTML = ''; }
  const btn = document.getElementById('novo-cli-btn'); if (btn) { btn.disabled = false; btn.textContent = 'Cadastrar'; }
  openModal('modal-cliente-novo');
  setTimeout(() => document.getElementById('novo-cli-nome')?.focus(), 80);
}

async function salvarNovoCliente() {
  const nome     = (document.getElementById('novo-cli-nome')?.value || '').trim();
  const phone    = (document.getElementById('novo-cli-phone')?.value || '').trim();
  const email    = (document.getElementById('novo-cli-email')?.value || '').trim() || null;
  const birthday = document.getElementById('novo-cli-aniversario')?.value || null;
  const addr     = (document.getElementById('novo-cli-addr')?.value || '').trim() || null;
  const digitos  = phone.replace(/\D/g, '');
  const aviso    = document.getElementById('novo-cli-aviso');

  if (!nome) { sbToast('err', 'Informe o nome do cliente'); document.getElementById('novo-cli-nome')?.focus(); return; }
  if (digitos.length < 10) { sbToast('err', 'Informe o WhatsApp com DDD'); document.getElementById('novo-cli-phone')?.focus(); return; }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { sbToast('err', 'E-mail inválido'); return; }

  // Já existe nesta loja? Compara pelos últimos 8 dígitos (com ou sem 9, com ou sem DDD)
  const fim8 = digitos.slice(-8);
  const jaExiste = (cliData || []).find(c => String(c.phone || '').replace(/\D/g, '').slice(-8) === fim8);
  if (jaExiste) {
    if (aviso) {
      aviso.style.display = 'block';
      aviso.innerHTML = `Esse WhatsApp já está cadastrado em <b>${_escHtmlCli(jaExiste.name || 'um cliente')}</b>. `
        + `<a href="#" onclick="closeModal('modal-cliente-novo');openClienteModal(${jaExiste.id});return false" style="color:var(--accent);font-weight:700">Abrir cadastro</a>`;
    }
    return;
  }

  const btn = document.getElementById('novo-cli-btn');
  if (btn) { btn.disabled = true; btn.textContent = 'Cadastrando...'; }
  sbLoading(true);
  const { data, error } = await sb.from('customers').insert({ name: nome, phone, email, birthday, addr });
  sbLoading(false);
  if (btn) { btn.disabled = false; btn.textContent = 'Cadastrar'; }

  if (error) {
    const msg = /unique/i.test(error.message || '') ? 'Esse WhatsApp já está cadastrado nesta loja.' : ('Erro ao cadastrar: ' + (error.message || 'tente de novo'));
    sbToast('err', msg);
    return;
  }

  const novo = Array.isArray(data) ? data[0] : data;
  const agora = new Date().toISOString();
  cliData.unshift({
    id: novo?.id, name: nome, phone, email, birthday, addr,
    created_at: novo?.created_at || agora,
    orders_count: 0, total_spent: 0, last_order_at: null, fid_pts: null, fid_id: null,
    _lastOrderDate: null, _createdDate: new Date(novo?.created_at || agora),
    _birthdayMMDD: birthday ? birthday.slice(5) : null
  });
  closeModal('modal-cliente-novo');
  renderClientes();
  sbToast('ok', `${nome} cadastrado!`);
  // Recarrega do servidor para trazer o id e os dados oficiais
  if (!novo?.id && typeof cliCarregar === 'function') cliCarregar();
}

function _escHtmlCli(v) {
  return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ── Fim CLIENTES ─────────────────────────────────────
