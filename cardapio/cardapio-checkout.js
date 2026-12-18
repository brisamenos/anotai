// ══════════════════════════════════════════
//  CHECKOUT — submitOrder, PIX, cartão MP, troco, WhatsApp
//  Estima Food — Cardápio
// ══════════════════════════════════════════

const _checkoutScriptLoads = {};

function _loadCheckoutScript(src, globalName) {
  if (globalName && window[globalName]) return Promise.resolve(window[globalName]);
  if (_checkoutScriptLoads[src]) return _checkoutScriptLoads[src];

  _checkoutScriptLoads[src] = new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`);
    const done = () => resolve(globalName ? window[globalName] : true);
    const fail = () => {
      delete _checkoutScriptLoads[src];
      reject(new Error('Falha ao carregar recurso de pagamento.'));
    };

    if (existing) {
      if (!globalName || window[globalName]) return done();
      existing.addEventListener('load', done, { once: true });
      existing.addEventListener('error', fail, { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.onload = done;
    script.onerror = fail;
    document.head.appendChild(script);
  });

  return _checkoutScriptLoads[src];
}

async function _ensureQRCodeLib() {
  await _loadCheckoutScript('https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js', 'QRCode');
  if (!window.QRCode) throw new Error('QR Code indisponivel.');
  return window.QRCode;
}

async function _ensureMercadoPagoLib() {
  await _loadCheckoutScript('https://sdk.mercadopago.com/js/v2', 'MercadoPago');
  if (!window.MercadoPago) throw new Error('Mercado Pago indisponivel.');
  return window.MercadoPago;
}
// ══════════════════════════════════════════
//  WHATSAPP — gera link com mensagem pré-pronta
// ══════════════════════════════════════════
function normalizeWaNumero(numero) {
  let n = String(numero || '').replace(/\D/g, '');
  if (!n) return '';
  if (n.length <= 11) n = '55' + n;
  return n;
}

async function ensureWaNumero() {
  const current = normalizeWaNumero(_waNumero);
  if (current) {
    _waNumero = current;
    return current;
  }
  if (!_tenantId || !sb?.from) return '';
  try {
    const { data } = await sb.from('store_config').select('store_whatsapp').single();
    const cfg = Array.isArray(data) ? data[0] : data;
    const found = normalizeWaNumero(cfg?.store_whatsapp);
    if (found) _waNumero = found;
    return found;
  } catch(e) {
    return '';
  }
}

function buildWaLink(orderId, orderNum, numeroOverride) {
  const num = orderNum ? String(orderNum).padStart(3, '0') : '';
  const msg = num ? `Acompanhar pedido *#${num}*` : 'Quero acompanhar meu pedido';
  const numero = normalizeWaNumero(numeroOverride || _waNumero);
  if (!numero) return null;
  _waNumero = numero;
  return `https://wa.me/${numero}?text=${encodeURIComponent(msg)}`;
}

function buildWaProofLink(orderId, orderNum, numeroOverride) {
  const num = orderNum ? String(orderNum).padStart(3, '0') : '';
  const msg = num
    ? `Ola, segue o comprovante do PIX manual do pedido *#${num}*.`
    : 'Ola, segue o comprovante do PIX manual do meu pedido.';
  const numero = normalizeWaNumero(numeroOverride || _waNumero);
  if (!numero) return null;
  _waNumero = numero;
  return `https://wa.me/${numero}?text=${encodeURIComponent(msg)}`;
}

async function resolveOrderWaLinks(order) {
  let numero = normalizeWaNumero(_waNumero);
  if (!numero) numero = await ensureWaNumero();
  return {
    waLink: buildWaLink(order.id, order.order_num, numero),
    proofWaLink: buildWaProofLink(order.id, order.order_num, numero)
  };
}

function configureSuccessWaButton(order, waLink) {
  const waBtnEl  = document.getElementById('success-wa-btn');
  const waLblEl  = document.getElementById('success-wa-label');
  const waHintEl = document.getElementById('success-wa-hint');
  const numFormatado = order.order_num ? '#' + String(order.order_num).padStart(3,'0') : '';
  if (!waBtnEl) return;

  if (waLink) {
    waBtnEl.classList.remove('success-wa-btn-hidden');
    waBtnEl.classList.add('show');
    waBtnEl.href = waLink;
    if (waLblEl)  waLblEl.textContent = numFormatado ? `Acompanhar pedido ${numFormatado} pelo WhatsApp` : 'Acompanhar pelo WhatsApp';
    if (waHintEl) waHintEl.style.display = 'block';
    return;
  }

  waBtnEl.classList.add('success-wa-btn-hidden');
  waBtnEl.classList.remove('show');
  waBtnEl.href = '#';
  if (waHintEl) waHintEl.style.display = 'none';
}

async function renderSuccessWaButton(order) {
  let waLink = buildWaLink(order.id, order.order_num);
  configureSuccessWaButton(order, waLink);
  if (!waLink) {
    const numero = await ensureWaNumero();
    waLink = buildWaLink(order.id, order.order_num, numero);
    configureSuccessWaButton(order, waLink);
  }
  return waLink;
}

function showWaToast(orderId, orderNum) {
  if (!_waNumero) return;
  const link = buildWaLink(orderId, orderNum);
  if (!link) return;
  const num  = orderNum ? String(orderNum).padStart(3,'0') : '';
  const pedidoTxt = num ? `Pedido <strong style="color:#fff">#${num}</strong> confirmado!` : 'Seu pedido esta aguardando pagamento.';

  // Remove toast anterior se existir
  const prev = document.getElementById('wa-track-toast');
  if (prev) prev.remove();

  const el = document.createElement('div');
  el.id = 'wa-track-toast';
  el.style.cssText = `
    position: fixed;
    bottom: 24px; left: 50%; transform: translateX(-50%) translateY(120px);
    z-index: 9999;
    width: calc(100% - 32px); max-width: 400px;
    background: linear-gradient(135deg, #075e54, #128c7e);
    border: 1px solid rgba(255,255,255,.15);
    border-radius: 20px;
    padding: 18px 18px 18px 16px;
    display: flex; align-items: center; gap: 14px;
    box-shadow: 0 16px 48px rgba(0,0,0,.5), 0 0 0 1px rgba(37,211,102,.2);
    cursor: pointer;
    transition: transform .45s cubic-bezier(.34,1.56,.64,1), opacity .35s ease;
    opacity: 0;
  `;
  el.innerHTML = `
    <div style="
      width:52px;height:52px;border-radius:14px;flex-shrink:0;
      background:rgba(255,255,255,.12);
      display:flex;align-items:center;justify-content:center;
    ">
      <svg width="28" height="28" viewBox="0 0 24 24" fill="#25d366"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/></svg>
    </div>
    <div style="flex:1;min-width:0">
      <div style="font-size:15px;font-weight:800;color:#fff;margin-bottom:3px;letter-spacing:-.2px;">
        Acompanhar pelo WhatsApp
      </div>
      <div style="font-size:12.5px;color:rgba(255,255,255,.75);line-height:1.4;">
        ${pedidoTxt} Toque para receber atualizações em tempo real.
      </div>
    </div>
    <div style="
      flex-shrink:0;width:36px;height:36px;border-radius:10px;
      background:rgba(255,255,255,.15);
      display:flex;align-items:center;justify-content:center;
      font-size:18px;
    ">→</div>
    <button onclick="event.stopPropagation();document.getElementById('wa-track-toast').remove()" style="
      position:absolute;top:8px;right:10px;
      background:none;border:none;color:rgba(255,255,255,.45);
      font-size:16px;cursor:pointer;line-height:1;padding:2px;
    ">✕</button>
  `;

  el.onclick = () => {
    window.open(link, '_blank');
    el.remove();
  };

  document.body.appendChild(el);

  // Anima entrada
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      el.style.transform = 'translateX(-50%) translateY(0)';
      el.style.opacity   = '1';
    });
  });

  // Pulsa levemente para chamar atenção
  setTimeout(() => {
    if (!el.parentNode) return;
    el.style.transition = 'transform .18s ease';
    el.style.transform  = 'translateX(-50%) scale(1.03)';
    setTimeout(() => {
      if (!el.parentNode) return;
      el.style.transform = 'translateX(-50%) scale(1)';
    }, 180);
  }, 800);

  // Remove após 18s se não clicar
  setTimeout(() => {
    if (!el.parentNode) return;
    el.style.opacity   = '0';
    el.style.transform = 'translateX(-50%) translateY(120px)';
    setTimeout(() => el.remove(), 400);
  }, 18000);
}

// ══════════════════════════════════════════
//  SUBMIT
// ══════════════════════════════════════════
function _orderRequestStorageKey() {
  return 'ef_pending_order_req_' + (_tenantId || 'global');
}

function _newOrderRequestId() {
  try {
    if (window.crypto?.randomUUID) return 'ord_' + window.crypto.randomUUID();
  } catch(e) {}
  return 'ord_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 12);
}

function _getOrderRequestId(signature) {
  const key = _orderRequestStorageKey();
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) || 'null');
    if (saved?.id && saved?.signature === signature) return saved.id;
    const id = _newOrderRequestId();
    sessionStorage.setItem(key, JSON.stringify({ id, signature, ts: Date.now() }));
    return id;
  } catch(e) {
    return _newOrderRequestId();
  }
}

function _clearOrderRequestId() {
  try { sessionStorage.removeItem(_orderRequestStorageKey()); } catch(e) {}
}

function _buildOrderRequestSignature(data) {
  try {
    return JSON.stringify(data);
  } catch(e) {
    return String(Date.now());
  }
}

function _restoreConfirmButton() {
  const btn = document.getElementById('confirm-btn');
  if (!btn) return;
  btn.disabled = false;
  btn.innerHTML = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none"><path d="M3 8l3.5 3.5L13 4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg> Confirmar Pedido';
}

// Celebração de tela cheia pra pedidos confirmados na hora (dinheiro,
// cartão/pix na entrega) — PIX online e cartão MP já têm a própria
// celebração ligada à confirmação real do pagamento, essa aqui não mexe
// nelas. Autocontida: não depende do carrinho estar aberto ou fechado.
function _celebrarPedidoConfirmado() {
  const el = document.getElementById('order-celebrate');
  if (!el) return;
  el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 1700);
}

function _orderPayAmount(order) {
  return (parseFloat(order?.total || 0) || 0) + (parseFloat(order?.taxa || 0) || 0);
}

function _openPostOrderChat(order, payload, openChat = true) {
  payload = payload || {};
  if (typeof efChatShowOrderCreated === 'function') {
    efChatShowOrderCreated({
      orderId: order.id,
      orderNum: order.order_num,
      phone: order.phone || document.getElementById('f-phone')?.value || '',
      client: order.client || document.getElementById('f-name')?.value || '',
      storeName: _storeName,
      waLink: payload.waLink || ''
    }, { open: openChat });
  } else if (typeof efChatStart === 'function') {
    efChatStart({
      orderId: order.id,
      orderNum: order.order_num,
      phone: order.phone || document.getElementById('f-phone')?.value || '',
      client: order.client || document.getElementById('f-name')?.value || '',
      storeName: _storeName
    }, { open: openChat });
  }
}

function _emitPixPaymentToChat(order, extra) {
  if (typeof efChatShowPayment !== 'function') return;
  extra = extra || {};
  const amount = _orderPayAmount(order);
  efChatShowPayment(Object.assign({
    orderId: order.id,
    orderNum: order.order_num,
    phone: order.phone || document.getElementById('f-phone')?.value || '',
    client: order.client || document.getElementById('f-name')?.value || '',
    storeName: _storeName,
    amount,
    amountText: 'R$ ' + fmt(amount),
    pix_key: _pixKeyManual || '',
    pix_key_tipo: _pixKeyManualTipo || '',
    bank: _pixKeyManualBanco || '',
    waLink: buildWaLink(order.id, order.order_num),
    proofWaLink: buildWaProofLink(order.id, order.order_num)
  }, extra));
}

async function submitOrder() {
  const name  = document.getElementById('f-name').value.trim();
  const phone = document.getElementById('f-phone').value.trim();
  if (!name)  { toast('⚠️','Informe seu nome');      return; }
  // Tablet da loja (totem.html): o telefone é opcional, só o nome é obrigatório
  if (!phone && !window._tabletModo) { toast('⚠️','Informe seu WhatsApp');  return; }
  if (!cart.length) { toast('⚠️','Carrinho vazio');  return; }
  // Loja fechada bloqueia normalmente — mas libera se o cliente confirmou
  // um pedido agendado no modal de loja fechada (_pedidoAgendadoPara setado).
  { const _pedidoAgendadoSeguro = (typeof _pedidoAgendadoPara !== 'undefined') ? _pedidoAgendadoPara : null;
    if (!_lojaAberta && !_pedidoAgendadoSeguro) {
      // Loja fechada com agendamento liberado: o botão vira "Agendar pedido"
      if (typeof _agendamentoDisponivel === 'function' && _agendamentoDisponivel() && typeof confirmarAgendamento === 'function') { confirmarAgendamento(); return; }
      toast('🔴','Loja fechada'); return; } }
  // Horário escolhido pelo cliente ainda precisa estar disponível
  if (typeof agValidarAntesDeEnviar === 'function' && !agValidarAntesDeEnviar()) return;
  // Sem isso, cancelar a modal de troco (dinheiro) ou a modal "pagar agora/
  // na entrega" (crédito/débito) zera selectedPay, e o pedido seguia sem
  // forma de pagamento nenhuma — imprimia "Forma de Pagamento: -" na comanda.
  if (!selectedPay) { toast('⚠️','Escolha uma forma de pagamento'); return; }

  // Valida pedido mínimo (delivery sempre; retirada só com a chave ligada no gestor)
  if (_pedidoMinimoAplica(deliveryType)) {
    const sub = cart.reduce((s, i) => s + (i.price * (i.qty||1)), 0);
    if (sub < _pedidoMinimo) {
      toast('⚠️', `Pedido mínimo ${deliveryType === 'retirada' ? 'para retirada' : 'delivery'}: R$ ${fmt(_pedidoMinimo)}`);
      return;
    }
  }

  let addr = '';
  if (deliveryType === 'delivery') {
    const rua = document.getElementById('f-rua').value.trim();
    const num = document.getElementById('f-num').value.trim();
    if (!rua) { toast('⚠️','Informe a rua');   return; }
    if (!num) { toast('⚠️','Informe o número'); return; }
    let bairro = document.getElementById('f-bairro').value.trim();
    const compl  = document.getElementById('f-compl').value.trim();
    const refEl  = document.getElementById('f-referencia');
    const referencia = refEl ? refEl.value.trim() : '';
    if (!referencia) { toast('⚠️','Informe um ponto de referência'); if (refEl) refEl.focus(); return; }
    // Valida bairro / distância antes de montar o endereço
    if (typeof validarDelivery === 'function') {
      const v = validarDelivery();
      if (!v.ok) { toast('⚠️', v.motivo); return; }
    }
    // Se o bairro digitado bateu com a lista por fuzzy match, salva o nome
    // canônico (correto) no pedido em vez do que o cliente digitou. Assim o
    // gestor sempre vê "Aldeota" no pedido, mesmo se o cliente digitou "Aldoeta".
    if (typeof feeConfig !== 'undefined' && feeConfig?.tipo === 'por_bairro' && typeof _matchBairro === 'function') {
      const matchCanon = _matchBairro(bairro, feeConfig.bairros || []);
      if (matchCanon?.bairro && matchCanon.bairro.trim()) bairro = matchCanon.bairro.trim();
    }
    addr = [rua, num, bairro, compl, 'Ref: ' + referencia].filter(Boolean).join(', ');
    saveDeliveryAddr();
  } else if (deliveryType === 'mesa') {
    const m = document.getElementById('f-mesa').value.trim();
    if (!m) { toast('⚠️','Informe o número da mesa'); return; }
    addr = 'Mesa ' + m;
  } else {
    addr = (typeof _getSelectedPickupAddr === 'function') ? _getSelectedPickupAddr() : 'Retirada no balcão';
  }

  // Crédito ou débito → abre modal "Pagar agora / Pagar na entrega"
  if (selectedPay === 'credito' || selectedPay === 'debito') {
    _pendingOrderAddr = addr;
    openPagModal(selectedPay);
    return;
  }

  // Dinheiro → modal de troco
  if (selectedPay === 'dinheiro') {
    _pendingOrderAddr = addr;
    openTrocoModal();
    return;
  }

  await _doSubmitOrder(addr, null);
}

// ─── Troco ───────────────────────────────────────────
let _pendingOrderAddr = '';
let _trocoEscolha    = 'nao'; // 'nao' | 'sim'

function openTrocoModal() {
  _trocoEscolha = 'nao';
  document.getElementById('troco-opt-nao').classList.add('on');
  document.getElementById('troco-opt-sim').classList.remove('on');
  document.getElementById('troco-radio-nao').classList.add('on');
  document.getElementById('troco-radio-sim').classList.remove('on');
  document.getElementById('troco-valor-wrap').classList.remove('show');
  document.getElementById('troco-valor-input').value = '';
  document.getElementById('troco-overlay').classList.add('on');
}

function closeTrocoModal() {
  document.getElementById('troco-overlay').classList.remove('on');
}

function trocoModalCancelar() {
  closeTrocoModal();
  selectedPay = '';
  document.querySelectorAll('.pay-opt').forEach(b => b.classList.remove('on'));
}

function trocoEscolha(el, tipo) {
  _trocoEscolha = tipo;
  document.getElementById('troco-opt-nao').classList.toggle('on', tipo === 'nao');
  document.getElementById('troco-opt-sim').classList.toggle('on', tipo === 'sim');
  document.getElementById('troco-radio-nao').classList.toggle('on', tipo === 'nao');
  document.getElementById('troco-radio-sim').classList.toggle('on', tipo === 'sim');
  document.getElementById('troco-valor-wrap').classList.toggle('show', tipo === 'sim');
  if (tipo === 'sim') setTimeout(() => document.getElementById('troco-valor-input').focus(), 100);
}

async function trocoConfirmar() {
  let troco = null;
  if (_trocoEscolha === 'sim') {
    const v = parseFloat(document.getElementById('troco-valor-input').value || '0');
    // Salva o valor se informado, ou -1 para indicar "precisa de troco, valor não informado"
    troco = (v > 0) ? v : -1;
  }
  closeTrocoModal();
  await _doSubmitOrder(_pendingOrderAddr, troco);
}

async function _doSubmitOrder(addr, troco) {
  const name  = document.getElementById('f-name').value.trim();
  const phone = document.getElementById('f-phone').value.trim();

  // No tablet da loja o aparelho é de todos: não guarda o nome do cliente
  if (!_customer && !window._tabletModo) {
    try { localStorage.setItem(PROFILE_KEY, JSON.stringify({ name, phone })); } catch(e) {}
  }

  // Guarda tenant em memória (fallback se sessionStorage se perder)
  if (_tenantId) {
    try { window._tenantId = _tenantId; } catch(_) {}
  }

  // Validação dura: sem tenant_id não adianta tentar
  if (!_tenantId) {
    toast('❌', 'Erro de conexão com o restaurante. Recarregue a página e tente novamente.');
    return;
  }
  if (!cart.length) {
    toast('⚠️', 'Seu carrinho está vazio.');
    return;
  }

  const btn = document.getElementById('confirm-btn');
  btn.disabled = true;
  btn.innerHTML = '<div class="spin"></div> Enviando…';

  const items = cart.map(i => ({
    id: i.id || null,
    qty: i.qty,
    name: i.name,
    price: i.price,
    cat: i.cat || '',
    cat_key: i.cat_key || i.catKey || i.cat || '',
    obs: i.obs||''
  }));
  // Taxa de serviço do Pix (paga pelo cliente): vai como item do pedido
  const _taxaServicoPedido = getTaxaServicoPix();
  if (_taxaServicoPedido > 0) items.push({ id: null, qty: 1, name: 'Taxa de serviço', price: _taxaServicoPedido, cat: '', cat_key: '_taxa_servico_pix', obs: '', taxa_servico_pix: true });
  const time  = new Date().toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'});
  // Total bruto (o que o cliente efetivamente paga — já considera cashback e cupom)
  const _grossTotal = displayTotal();
  const _cbDesconto = getCashbackDesconto();
  const _fidDescontoPedido = (typeof getFidDesconto === 'function') ? getFidDesconto() : 0;
  const _descFidelidade = (typeof getDescontosFidelidade === 'function') ? getDescontosFidelidade() : 0;
  const _totalSemCashback = Math.max(0, cartSubtotal() - getDiscount() - _descFidelidade) + _taxaServicoPedido;
  const _clientRequestId = _getOrderRequestId(_buildOrderRequestSignature({
    tenant_id: _tenantId,
    client: name,
    phone,
    addr,
    deliveryType,
    selectedPay,
    pag: selectedPay === 'pix' && !_pixAtivoGestor ? 'pix_manual' : selectedPay,
    items,
    total: grandTotal(),
    taxa: getTaxa(),
    troco: troco || null,
    cupom: appliedCupom?.code || '',
    cashback: _cbUsar ? _cbDesconto : 0,
    pontos: _fidDescontoPedido
  }));

  try {
    let customerId = _customer?.id || null;
    try {
      if (!phone) {
        // Sem telefone (tablet da loja): não cria cadastro de cliente
      } else if (_customer) {
        await sb.from('customers').update({
          name, addr,
          orders_count: (_customer.orders_count||0)+1,
          total_spent:  (parseFloat(_customer.total_spent)||0)+_grossTotal,
          last_order_at: new Date().toISOString()
        }).eq('id', _customer.id);
        _customer.orders_count = (_customer.orders_count||0)+1;
        _customer.total_spent  = (parseFloat(_customer.total_spent)||0)+_grossTotal;
        if (typeof _saveCustomerSession === 'function') _saveCustomerSession(_customer);
        updateProfileFab();
      } else {
        const { data: cl } = await sb.from('customers').select('id,orders_count,total_spent').eq('phone', phone).maybeSingle();
        if (cl) {
          customerId = cl.id;
          await sb.from('customers').update({
            name, addr,
            orders_count: (cl.orders_count||0)+1,
            total_spent:  (parseFloat(cl.total_spent)||0)+_grossTotal,
            last_order_at: new Date().toISOString()
          }).eq('id', cl.id);
        } else {
          const { data: ins } = await sb.from('customers').insert({
            tenant_id: _tenantId,
            name, phone, addr,
            orders_count: 1, total_spent: _grossTotal,
            last_order_at: new Date().toISOString()
          }).select().single();
          customerId = ins?.id || null;
        }
      }
    } catch(e) {}

    // CRÍTICO: tenant_id DEVE ser passado explicitamente. Sem ele, o pedido
    // pode cair no tenant errado (no tenant da sessão Supabase ativa no momento)
    // e aparecer no gestor de outro cliente.
    if (!_tenantId) {
      throw new Error('tenant_id ausente — pedido bloqueado para evitar vazamento entre tenants');
    }

    // ── Cupom: confere ANTES de criar o pedido, mas só gasta o uso DEPOIS ──
    // Antes o uso era gasto aqui, antes do pedido: se o servidor recusasse o
    // pedido (loja fechou, bairro fora da área, pedido mínimo), o cliente
    // perdia o cupom. Agora só confere aqui e gasta logo após o pedido criado.
    const _cupomParaGastar = (typeof appliedCupom !== 'undefined' && appliedCupom && appliedCupom.code) ? appliedCupom.code : null;
    if (_cupomParaGastar) {
      try {
        const r = await fetch('/api/cupom/validar', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-tenant-id': _tenantId },
          body: JSON.stringify({ code: _cupomParaGastar, subtotal: cartSubtotal(), consume: false, checkout: true, phone })
        });
        const d = await r.json();
        if (!d.ok) {
          alert('❌ Cupom inválido: ' + (d.error || 'Cupom não pode mais ser usado.') + '\n\nRemova o cupom e tente novamente.');
          throw new Error('Cupom inválido: ' + (d.error || ''));
        }
      } catch(e) {
        if (String(e.message).startsWith('Cupom inválido')) throw e;
        // Erro de rede: prossegue sem bloquear (cupom já foi validado quando aplicou)
        console.warn('[cupom] consume falhou na rede, prossegue:', e.message);
      }
    }

    // Nada a cobrar (cupom cobriu tudo, retirada sem taxa): não gera Pix nem
    // cartão online de R$ 0,00 — o pedido entra direto, sem pagamento pendente.
    if ((grandTotal() + getTaxa()) <= 0.004 && (selectedPay === 'pix' || selectedPay === 'cartao_mp')) {
      selectedPay = 'dinheiro';
    }

    const { data: order, error } = await sb.from('orders').insert({
      tenant_id: _tenantId,
      client_request_id: _clientRequestId,
      // Marca a origem como cardápio público — backend usa isso pra recusar
      // o pedido se a loja estiver fechada (validação server-side; não é
      // coluna real, é descartada antes do INSERT). Ver server.js.
      origem_pedido: 'cardapio_publico',
      // Canal do pedido — diferente de origem_pedido (que só serve pra
      // validação no servidor e nunca é salvo). Esse aqui é salvo de
      // verdade, pra o gestor ver de onde veio o pedido no Kanban (ex:
      // veio do tablet fixo na mesa, não do cardápio normal do celular).
      ...(typeof window._canalPedido !== 'undefined' && window._canalPedido ? { canal: window._canalPedido } : {}),
      // Pedido agendado (loja fechada, cliente confirmou no modal de
      // agendamento) — servidor só aceita pedido com loja fechada quando
      // esse campo vem preenchido. Ver isLojaAbertaServer() em server.js.
      ...(_pedidoAgendadoPara ? { scheduled_for: _pedidoAgendadoPara.toISOString() } : {}),
      client: name, phone, addr,
      items, total: grandTotal(), taxa: getTaxa(),
      status: selectedPay === 'pix' ? 'aguardando_pix'
            : selectedPay === 'cartao_mp' ? 'aguardando_cartao'
            : 'analise',
      time,
      // Fallback de segurança: mesmo com as validações acima, nunca grava
      // pag vazio — se por algum motivo selectedPay chegar aqui sem valor,
      // assume dinheiro em vez de deixar a comanda sem forma de pagamento.
      pag: selectedPay === 'pix' && !_pixAtivoGestor ? 'pix_manual' : (selectedPay || 'dinheiro'),
      pag_momento: (selectedPay === 'cartao_mp') ? 'online'
                 : (selectedPay === 'pix')       ? 'online'
                 : (selectedPay === 'credito' || selectedPay === 'debito') ? 'entrega'
                 : 'entrega',
      troco: troco || null,
      customer_id: customerId,
      // Cupom usado no pedido: o gestor vê no Kanban, na comanda e no WhatsApp
      ...(_cupomParaGastar ? (() => {
        const t = appliedCupom.type || appliedCupom.tipo || '', v = parseFloat(appliedCupom.value ?? appliedCupom.val ?? 0) || 0;
        const desc = t === 'frete' ? 'Entrega grátis'
          : t === 'produto' ? `${appliedCupom.produto_nome || 'Produto'} grátis`
          : (t === 'percent' || t === '%') ? `${String(v).replace('.', ',')}% de desconto`
          : `R$ ${fmt(v)} de desconto`;
        return { cupom_code: String(_cupomParaGastar).slice(0, 40), cupom_desc: desc.slice(0, 120) };
      })() : {}),
      // Ponto da entrega marcado no mapa (taxa por distância): o servidor
      // refaz a conta da taxa com ele e recusa endereço fora da área
      ...((deliveryType === 'delivery' && typeof _geoPonto !== 'undefined' && _geoPonto)
        ? { entrega_lat: +_geoPonto.lat.toFixed(6), entrega_lng: +_geoPonto.lng.toFixed(6) } : {})
    }).select().single();

    if (error) throw error;

    // Pedido criado: agora sim gasta 1 uso do cupom (não trava o pedido se falhar)
    if (_cupomParaGastar) {
      fetch('/api/cupom/validar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-tenant-id': _tenantId },
        body: JSON.stringify({ code: _cupomParaGastar, subtotal: cartSubtotal(), consume: true, phone })
      }).catch(e => console.warn('[cupom] não registrou o uso:', e.message));
    }

    // Celebração imediata só pra formas de pagamento já confirmadas na hora
    // (dinheiro/crédito/débito na entrega). PIX e cartão online têm sua
    // própria celebração, disparada quando o pagamento é confirmado de
    // verdade — não quando o pedido é só criado.
    if (selectedPay !== 'pix' && selectedPay !== 'cartao_mp') {
      _celebrarPedidoConfirmado();
    }

    // ── Debitar cashback se cliente usou ──────────────
    if (_cbUsar && _cbSaldo > 0 && _cbDesconto > 0) {
      try {
        const tid = _tenantId || '';
        const cbResp = await fetch('/api/cashback/usar', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-tenant-id': tid },
          body: JSON.stringify({ phone: phone.replace(/\D/g,''), valor: _cbDesconto })
        });
        const cbData = await cbResp.json().catch(() => ({}));
        if (!cbResp.ok || !cbData.ok) throw new Error(cbData.error || 'Cashback nao aplicado');
      } catch(e) {
        try {
          await sb.from('orders').update({ total: _totalSemCashback }).eq('id', order.id);
          order.total = _totalSemCashback;
        } catch(_) {}
        toast('⚠️','Cashback não pôde ser debitado. O pedido seguirá sem esse desconto.');
      }
      _resetCashbackUI();
    }

    // ── Trocar pontos de fidelidade se o cliente usou ──
    // Os pontos só saem do saldo agora, com o pedido já criado. Se a troca
    // falhar (ex.: saldo mudou), o pedido segue sem esse desconto.
    if (_fidDescontoPedido > 0) {
      try {
        const fr = await fetch('/api/fidelidade/usar', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-tenant-id': _tenantId || '' },
          body: JSON.stringify({ phone: phone.replace(/\D/g,''), order_id: order.id })
        });
        const fd = await fr.json().catch(() => ({}));
        if (!fr.ok || !fd.ok) throw new Error(fd.error || 'Pontos não trocados');
      } catch(e) {
        try {
          const novoTotal = parseFloat(order.total || 0) + _fidDescontoPedido;
          await sb.from('orders').update({ total: novoTotal }).eq('id', order.id);
          order.total = novoTotal;
        } catch(_) {}
        toast('⚠️','Não foi possível trocar seus pontos. O pedido seguirá sem esse desconto.');
      }
      if (typeof _resetFidelidadeUI === 'function') _resetFidelidadeUI();
    }

    // ── Registrar uso do carimbinho se aplicado ──────
    if (_stampElegivel && _stampUsado) {
      try {
        const tid = _tenantId || '';
        await fetch('/api/stamp/usar', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-tenant-id': tid },
          body: JSON.stringify({ phone: phone.replace(/\D/g,'') })
        });
      } catch(e) {}
      _stampElegivel = false; _stampUsado = false;
    }

    cart = [];
    appliedCupom = null;
    _pendingOrderAddr = '';
    _pedidoAgendadoPara = null; // reseta pra não marcar um próximo pedido como agendado por engano
    try { _agModo = 'asap'; _agHoraIso = ''; _agDiaSel = ''; } catch(e) {}
    updateCartFloat();
    if (typeof applyStatus === 'function') applyStatus(); // atualiza texto/estado do botão de confirmar
    document.getElementById('cupom-input').value = '';
    document.getElementById('cupom-msg').innerHTML = '';

    // ── Tela de sucesso ──
    const waLinks = await resolveOrderWaLinks(order);
    const waLink = waLinks.waLink;
    const usarTelaPagamento = selectedPay === 'cartao_mp';
    document.getElementById('cart-content').style.display = usarTelaPagamento ? 'none' : '';
    document.getElementById('success-screen').classList.toggle('on', usarTelaPagamento);
    const numFormatado = order.order_num ? '#' + String(order.order_num).padStart(3,'0') : 'Aguardando pagamento';
    window._lastOrderNum = order.order_num; // para o modal de avaliação
    document.getElementById('success-num').textContent = numFormatado;
    if (!usarTelaPagamento) {
      closeCart();
      _restoreConfirmButton();
    }
    // ── Cartão de Crédito MP ──
    // Mostra o formulário de pagamento ANTES do chat de acompanhamento, pra
    // não competir pela atenção do cliente enquanto ele ainda não pagou.
    if (selectedPay === 'cartao_mp') {
      await _iniciarFluxoCartao(order);
    }

    _openPostOrderChat(order, waLinks, selectedPay !== 'cartao_mp');

    // PIX manual precisa aparecer imediatamente; WhatsApp/rastreio podem esperar.
    let pixFlowPromise = null;
    if (selectedPay === 'pix') {
      pixFlowPromise = _iniciarFluxoPix(order).catch(e => console.error('_iniciarFluxoPix:', e));
    }

    // Botão WhatsApp — aparece sempre que houver número configurado
    if (usarTelaPagamento) configureSuccessWaButton(order, waLink);

    // Convite de cadastro para não-logados
    const inv = document.getElementById('invite-signup');
    if (inv && !_customer) inv.style.display = usarTelaPagamento ? 'flex' : 'none';

    startTracking(order.id, items, name, addr, order.status, order.order_num, {
      total: order.total,
      taxa: order.taxa,
      pag: order.pag,
      troco: order.troco,
      scheduled_for: order.scheduled_for || null
    });
    // ── PIX: gera QR Code MP ou exibe chave manual ──
    if (pixFlowPromise) await pixFlowPromise;

    // 1. Salva no localStorage (celular próprio)
    try {
      localStorage.setItem('ef_order_' + (_tenantId||''), JSON.stringify({
        orderId: order.id, orderNum: order.order_num, items, client: name, phone, total: order.total, taxa: order.taxa, pag: order.pag, troco: order.troco, ts: Date.now()
      }));
    } catch(e) {}
    // 2. Coloca ?acompanhar=ID na URL (compartilhável)
    try {
      const u = new URL(window.location.href);
      u.searchParams.set('acompanhar', order.id);
      window.history.replaceState({}, '', u.toString());
    } catch(e) {}
    _clearOrderRequestId();

    if (!usarTelaPagamento && !window.efChatShowOrderCreated && _tenantPlano === 'premium') {
      showWaToast(order.id, order.order_num);
    }
  } catch(e) {
    console.error('[submitOrder] falhou:', e);
    // Mensagem específica baseada no tipo de erro
    let msg = 'Erro ao enviar pedido. Tente novamente.';
    if (e?.network || /Failed to fetch|Network|rede|esgotado/i.test(e?.message || '')) {
      msg = 'Sem conexão. Verifique sua internet e tente novamente.';
    } else if (/tenant/i.test(e?.message || '')) {
      msg = 'Erro de configuração. Recarregue a página.';
    } else if (e?.message && e.message.length < 80 && !/TypeError/i.test(e.message)) {
      // Mostra a mensagem do servidor se for curta e legível
      msg = 'Erro: ' + e.message;
    }
    toast('❌', msg);
    btn.disabled = false;
    btn.innerHTML = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none"><path d="M3 8l3.5 3.5L13 4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg> Confirmar Pedido';
  }
}

// ══════════════════════════════════════════
//  PIX — QR Code / Chave Manual
// ══════════════════════════════════════════
function _pixCopiar() {
  const v = document.getElementById('pix-copy-code')?.value;
  if (!v) return;
  navigator.clipboard.writeText(v)
    .then(() => toast('✓','Código PIX copiado!'))
    .catch(() => {});
}
function _pixCopiarManual() {
  const v = document.getElementById('pix-manual-key-show')?.value;
  if (!v) return;
  navigator.clipboard.writeText(v)
    .then(() => toast('✓','Chave PIX copiada!'))
    .catch(() => {});
}
function _stopPixPoll() {
  if (_pixPollTimer) { clearInterval(_pixPollTimer); _pixPollTimer = null; }
  _pixMpId = null;
}
function _setPixPagoConfirmado(confirmado) {
  const wrap    = document.getElementById('pix-qr-wrap');
  const waiting = document.getElementById('pix-waiting-wrap');
  const paid    = document.getElementById('pix-paid-wrap');
  const lbl     = document.getElementById('pix-status-label');

  if (wrap) wrap.classList.toggle('pix-paid', !!confirmado);
  if (waiting) waiting.style.display = confirmado ? 'none' : '';
  if (paid) paid.style.display = confirmado ? 'flex' : 'none';
  if (lbl) {
    lbl.style.display = confirmado ? 'none' : '';
    if (!confirmado) lbl.textContent = '⏳ Aguardando pagamento...';
  }
}
function _mostrarPixGerandoQRCode() {
  const wrap = document.getElementById('pix-qr-wrap');
  const qrEl = document.getElementById('pix-qr-img');
  const codeActions = document.getElementById('pix-code-actions');
  const codeInput = document.getElementById('pix-copy-code');
  const lbl = document.getElementById('pix-status-label');

  if (wrap) wrap.style.display = '';
  _setPixPagoConfirmado(false);
  if (qrEl) {
    qrEl.innerHTML = '<div class="pix-qr-loading"><div class="spin"></div><span>Gerando QR Code PIX...</span></div>';
  }
  if (codeActions) codeActions.style.display = 'none';
  if (codeInput) codeInput.value = '';
  if (lbl) lbl.textContent = 'Gerando QR Code PIX...';
}
async function _renderPixQRCode(pd) {
  const qrEl = document.getElementById('pix-qr-img');
  if (!qrEl) return;
  qrEl.innerHTML = '';

  if (pd?.qr_code_base64) {
    const qrB64 = String(pd.qr_code_base64 || '').replace(/[\r\n\s"]/g, '');
    const qrSrc = qrB64.startsWith('data:image/') ? qrB64 : `data:image/png;base64,${qrB64}`;
    qrEl.innerHTML = `<img src="${qrSrc}" alt="QR Code PIX">`;
  } else {
    const QRCodeLib = await _ensureQRCodeLib();
    new QRCodeLib(qrEl, { text: pd.qr_code, width: 180, height: 180, colorDark: '#000000', colorLight: '#ffffff', correctLevel: QRCodeLib.CorrectLevel.M });
  }

  const codeInput = document.getElementById('pix-copy-code');
  const codeActions = document.getElementById('pix-code-actions');
  const lbl = document.getElementById('pix-status-label');
  if (codeInput) codeInput.value = pd.qr_code || '';
  if (codeActions) codeActions.style.display = 'flex';
  if (lbl) lbl.textContent = '⏳ Aguardando pagamento...';
}
function _startPixPoll(mpId, orderId) {
  _stopPixPoll();
  _pixMpId = mpId;
  _pixPollTimer = setInterval(async () => {
    try {
      const r = await fetch(`/api/pix/status?mp_payment_id=${mpId}`, {
        headers: { 'x-tenant-id': _tenantId }
      });
      const d = await r.json();
      const lbl = document.getElementById('pix-status-label');
      if (d.status === 'aprovado') {
        _setPixPagoConfirmado(true);
        if (typeof efChatUpdatePayment === 'function') {
          efChatUpdatePayment({ orderId, status: 'paid' });
        }
        _stopPixPoll();
        try {
          await fetch('/api/pix/vincular', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-tenant-id': _tenantId },
            body: JSON.stringify({ mp_payment_id: mpId, order_id: orderId })
          });
        } catch(e) {}
      } else if (d.status === 'rejeitado' || d.status === 'cancelado') {
        _setPixPagoConfirmado(false);
        if (lbl) lbl.textContent = '❌ Pagamento não realizado. Tente outra forma.';
        if (typeof efChatUpdatePayment === 'function') {
          efChatUpdatePayment({ orderId, status: d.status === 'cancelado' ? 'cancelado' : 'failed' });
        }
        _stopPixPoll();
      }
    } catch(e) {}
  }, 4000);
}
async function _iniciarFluxoPix(order) {
  const sec = document.getElementById('pix-section');
  if (!sec) return;
  sec.style.display = '';
  document.getElementById('pix-qr-wrap').style.display            = 'none';
  document.getElementById('pix-manual-success-wrap').style.display = 'none';
  _setPixPagoConfirmado(false);
  const errWrap = document.getElementById('pix-error-wrap');
  if (errWrap) errWrap.style.display = 'none';

  const _showPixManual = () => {
    document.getElementById('pix-qr-wrap').style.display = 'none';
    const errWrap = document.getElementById('pix-error-wrap');
    if (errWrap) errWrap.style.display = 'none';
    document.getElementById('pix-manual-success-wrap').style.display = '';
    document.getElementById('pix-manual-key-show').value             = _pixKeyManual;
    document.getElementById('pix-manual-banco-lbl').textContent      = _pixKeyManualBanco ? `🏦 ${_pixKeyManualBanco}` : '';
    document.getElementById('pix-manual-valor-show').textContent     = 'R$ ' + fmt(parseFloat(order.total) + parseFloat(order.taxa || 0));
    _emitPixPaymentToChat(order, { mode: 'manual', status: 'waiting' });
  };

  // Mostra fallback: se tem chave manual configurada, usa ela; senão, mostra bloco de erro com retry
  const _marcarPixManualFallback = async () => {
    if (!order?.id || order.pag === 'pix_manual') return;
    try {
      const { error } = await sb.from('orders').update({ pag: 'pix_manual' }).eq('id', order.id);
      if (!error) order.pag = 'pix_manual';
      else console.warn('[pix] fallback manual nao sincronizado:', error.message || error);
    } catch(e) {
      console.warn('[pix] fallback manual nao sincronizado:', e.message || e);
    }
  };

  const _showFallback = async (msg) => {
    if (_pixKeyManual) {
      _showPixManual();
      _marcarPixManualFallback();
      return;
      document.getElementById('pix-manual-banco-lbl').textContent      = _pixKeyManualBanco ? `🏦 ${_pixKeyManualBanco}` : '';
    }
    if (errWrap) {
      document.getElementById('pix-qr-wrap').style.display = 'none';
      errWrap.style.display = '';
      const msgEl = document.getElementById('pix-error-msg');
      if (msgEl) msgEl.textContent = msg || 'Verifique sua conexão e tente novamente.';
      const btn = document.getElementById('pix-retry-btn');
      if (btn) btn.onclick = () => _iniciarFluxoPix(order);
      _emitPixPaymentToChat(order, { mode: 'online', status: 'failed', pix_key: '' });
    } else {
      sec.style.display = 'none';
      _emitPixPaymentToChat(order, { mode: 'online', status: 'failed', pix_key: '' });
      toast('❌', msg || 'Erro ao gerar PIX. Entre em contato com o restaurante.');
    }
  };

  try {
    if (!_pixAtivoGestor) {
      // PIX MP não está ativo — usa só chave manual (se configurada)
      if (_pixKeyManual) {
        _showPixManual();
        return;
        document.getElementById('pix-manual-success-wrap').style.display = '';
        document.getElementById('pix-manual-key-show').value             = _pixKeyManual;
        document.getElementById('pix-manual-banco-lbl').textContent      = _pixKeyManualBanco ? `🏦 ${_pixKeyManualBanco}` : '';
        document.getElementById('pix-manual-valor-show').textContent     = 'R$ ' + fmt(parseFloat(order.total) + parseFloat(order.taxa || 0));
      } else { sec.style.display = 'none'; }
      return;
    }
    _emitPixPaymentToChat(order, { mode: 'online', status: 'loading', pix_key: '' });
    _mostrarPixGerandoQRCode();
    const pr = await fetch('/api/pix/criar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-tenant-id': _tenantId },
      body: JSON.stringify({ valor: parseFloat(order.total) + parseFloat(order.taxa || 0), order_id: order.id, client: order.client, phone: order.phone })
    });
    const pd = await pr.json().catch(() => null);
    if (!pr.ok) {
      const msg = pd?.error ? `Erro: ${pd.error}` : `Erro do servidor (${pr.status}).`;
      console.error('[pix/criar]', pr.status, pd);
      await _showFallback(msg);
      return;
    }
    if (pd?.qr_code) {
      document.getElementById('pix-qr-wrap').style.display = '';
      _setPixPagoConfirmado(false);
      await _renderPixQRCode(pd);
      _emitPixPaymentToChat(order, {
        mode: 'online',
        status: 'waiting',
        pix_key: '',
        qr_code: pd.qr_code || '',
        qr_code_base64: pd.qr_code_base64 || '',
        mp_payment_id: pd.mp_payment_id || ''
      });
      _startPixPoll(pd.mp_payment_id, order.id);
      return;
    }
    // Resposta OK mas sem qr_code (caso raro)
    await _showFallback('Resposta inesperada do servidor. Tente novamente.');
  } catch(e) {
    console.error('_iniciarFluxoPix:', e);
    await _showFallback('Sem conexão com o servidor. Verifique sua internet.');
  }
}

// ══════════════════════════════════════════
//  CARTÃO DE CRÉDITO — Mercado Pago SDK
// ══════════════════════════════════════════

// Máscara CPF
// ══════════════════════════════════════════
//  MODAL: PAGAR AGORA / PAGAR NA ENTREGA
// ══════════════════════════════════════════
let _pagEscolha    = 'entrega'; // 'entrega' | 'agora'
let _pagTipoAtual  = '';        // 'credito' | 'debito'

function openPagModal(tipo) {
  _pagEscolha   = 'entrega';
  _pagTipoAtual = tipo;

  const title = document.getElementById('pag-modal-title');
  const sub   = document.getElementById('pag-modal-sub');
  const badge = document.getElementById('pag-taxa-badge');
  const desc  = document.getElementById('pag-opt-agora-desc');
  const ico   = document.getElementById('pag-opt-agora-ico');

  if (title) title.textContent = tipo === 'credito' ? 'Pagar com crédito' : 'Pagar com débito';
  const _isRet = deliveryType === 'retirada' || deliveryType === 'mesa';
  if (sub) sub.textContent = _isRet ? 'Escolha se vai pagar agora (online) ou no balcão' : 'Escolha se vai pagar agora (online) ou na entrega';
  const lblE = document.getElementById('pag-lbl-entrega');
  const descE = document.getElementById('pag-desc-entrega');
  if (lblE)  lblE.textContent  = _isRet ? 'Pagar no balcão' : 'Pagar na entrega';
  if (descE) descE.textContent = _isRet ? 'Você paga quando vier retirar o pedido.' : 'Você paga quando o pedido chegar. Tenha o cartão em mãos.';

  // Mostra opção "Pagar agora" só se o cartão online estiver disponível
  const optAgora = document.getElementById('pag-opt-agora');
  if (optAgora) optAgora.style.display = _cartaoAtivo ? '' : 'none';

  // taxa não exibida para o cliente
  if (desc)  desc.textContent  = 'Pagamento online seguro. O pedido é confirmado na hora.';
  if (ico) ico.textContent = tipo === 'credito' ? '💳' : '🏧';

  // Reset seleção para "entrega"
  pagEscolha('entrega');
  document.getElementById('pag-overlay').classList.add('on');
}

function closePagModal() {
  document.getElementById('pag-overlay').classList.remove('on');
}

function pagModalCancelar() {
  closePagModal();
  selectedPay = '';
  document.querySelectorAll('.pay-opt').forEach(b => b.classList.remove('on'));
}

function pagEscolha(tipo) {
  _pagEscolha = tipo;
  document.getElementById('pag-opt-entrega').classList.toggle('on', tipo === 'entrega');
  document.getElementById('pag-opt-agora').classList.toggle('on',   tipo === 'agora');
  document.getElementById('pag-radio-entrega').classList.toggle('on', tipo === 'entrega');
  document.getElementById('pag-radio-agora').classList.toggle('on',   tipo === 'agora');
}

async function pagConfirmar() {
  closePagModal();
  if (_pagEscolha === 'agora') {
    // Troca para cartao_mp e segue o fluxo online
    selectedPay = 'cartao_mp';
    document.querySelectorAll('.pay-opt').forEach(b => b.classList.remove('on'));
    const mpBtn = document.getElementById('pay-opt-cartao-mp');
    if (mpBtn) mpBtn.classList.add('on');
  } else {
    // Mantém credito/debito — paga na entrega, segue para submit normal
    // selectedPay já tem 'credito' ou 'debito' — não muda
  }
  // Se havia addr pendente (vem de dinheiro/troco flow), usa ele; senão inicia submit normal
  // Verifica se há pendingOrderAddr (só tem se veio pelo modal de troco)
  if (_pendingOrderAddr) {
    await _doSubmitOrder(_pendingOrderAddr, null);
  } else {
    await _iniciarSubmit();
  }
}

// Wrapper para não duplicar código de validação no submitOrder
async function _iniciarSubmit() {
  const name  = document.getElementById('f-name').value.trim();
  const phone = document.getElementById('f-phone').value.trim();
  if (!name)  { toast('⚠️','Informe seu nome');      return; }
  // Tablet da loja (totem.html): o telefone é opcional, só o nome é obrigatório
  if (!phone && !window._tabletModo) { toast('⚠️','Informe seu WhatsApp');  return; }
  if (!cart.length) { toast('⚠️','Carrinho vazio');  return; }
  // Loja fechada bloqueia normalmente — mas libera se o cliente confirmou
  // um pedido agendado no modal de loja fechada (_pedidoAgendadoPara setado).
  { const _pedidoAgendadoSeguro = (typeof _pedidoAgendadoPara !== 'undefined') ? _pedidoAgendadoPara : null;
    if (!_lojaAberta && !_pedidoAgendadoSeguro) {
      // Loja fechada com agendamento liberado: o botão vira "Agendar pedido"
      if (typeof _agendamentoDisponivel === 'function' && _agendamentoDisponivel() && typeof confirmarAgendamento === 'function') { confirmarAgendamento(); return; }
      toast('🔴','Loja fechada'); return; } }
  // Horário escolhido pelo cliente ainda precisa estar disponível
  if (typeof agValidarAntesDeEnviar === 'function' && !agValidarAntesDeEnviar()) return;
  if (!selectedPay) { toast('⚠️','Escolha uma forma de pagamento'); return; }

  if (_pedidoMinimoAplica(deliveryType)) {
    const sub = cart.reduce((s, i) => s + (i.price * (i.qty||1)), 0);
    if (sub < _pedidoMinimo) {
      toast('⚠️', `Pedido mínimo ${deliveryType === 'retirada' ? 'para retirada' : 'delivery'}: R$ ${fmt(_pedidoMinimo)}`);
      return;
    }
  }

  let addr = '';
  if (deliveryType === 'delivery') {
    const rua = document.getElementById('f-rua').value.trim();
    const num = document.getElementById('f-num').value.trim();
    if (!rua) { toast('⚠️','Informe a rua');   return; }
    if (!num) { toast('⚠️','Informe o número'); return; }
    let bairro = document.getElementById('f-bairro').value.trim();
    const compl  = document.getElementById('f-compl').value.trim();
    const refEl  = document.getElementById('f-referencia');
    const referencia = refEl ? refEl.value.trim() : '';
    if (!referencia) { toast('⚠️','Informe um ponto de referência'); if (refEl) refEl.focus(); return; }
    // Valida bairro / distância antes de montar o endereço
    if (typeof validarDelivery === 'function') {
      const v = validarDelivery();
      if (!v.ok) { toast('⚠️', v.motivo); return; }
    }
    // Se o bairro digitado bateu com a lista por fuzzy match, salva o nome
    // canônico (correto) no pedido em vez do que o cliente digitou. Assim o
    // gestor sempre vê "Aldeota" no pedido, mesmo se o cliente digitou "Aldoeta".
    if (typeof feeConfig !== 'undefined' && feeConfig?.tipo === 'por_bairro' && typeof _matchBairro === 'function') {
      const matchCanon = _matchBairro(bairro, feeConfig.bairros || []);
      if (matchCanon?.bairro && matchCanon.bairro.trim()) bairro = matchCanon.bairro.trim();
    }
    addr = [rua, num, bairro, compl, 'Ref: ' + referencia].filter(Boolean).join(', ');
    saveDeliveryAddr();
  } else if (deliveryType === 'mesa') {
    const m = document.getElementById('f-mesa').value.trim();
    if (!m) { toast('⚠️','Informe o número da mesa'); return; }
    addr = 'Mesa ' + m;
  } else {
    addr = (typeof _getSelectedPickupAddr === 'function') ? _getSelectedPickupAddr() : 'Retirada no balcão';
  }
  await _doSubmitOrder(addr, null);
}

function maskCpf(el) {
  let v = el.value.replace(/\D/g, '').slice(0, 11);
  if (v.length > 9) v = v.replace(/(\d{3})(\d{3})(\d{3})(\d{0,2})/, '$1.$2.$3-$4');
  else if (v.length > 6) v = v.replace(/(\d{3})(\d{3})(\d{0,3})/, '$1.$2.$3');
  else if (v.length > 3) v = v.replace(/(\d{3})(\d{0,3})/, '$1.$2');
  el.value = v;
}

// ══════════════════════════════════════════
//  CARTÃO DE CRÉDITO — Mercado Pago SDK v2
//  Usa cardForm com callback onSubmit (padrão correto)
// ══════════════════════════════════════════

let _cartaoPendingOrder = null;

async function _initMpCardForm(valor) {
  if (!_mpPublicKey) return;

  // Destrói instância anterior
  if (_mpCardForm) {
    try { _mpCardForm.unmount(); } catch(e) {}
    _mpCardForm = null;
  }
  // Limpa containers dos iframes
  ['mp-cardNumber-container','mp-expiration-container','mp-securityCode-container'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.innerHTML = '';
  });

  if (!_mpInstance) {
    const MercadoPagoLib = await _ensureMercadoPagoLib();
    _mpInstance = new MercadoPagoLib(_mpPublicKey, { locale: 'pt-BR' });
  }

  // Preenche e-mail oculto (MP exige payer.email para tokenização)
  const phoneRaw = document.getElementById('f-phone')?.value.replace(/\D/g,'') || 'cliente';
  const emailHidden = document.getElementById('mp-cardholderEmail');
  if (emailHidden) emailHidden.value = phoneRaw + '@estima.app';

  const _btn  = document.getElementById('cartao-pagar-btn');
  const _erro = document.getElementById('cartao-erro');

  _mpCardForm = _mpInstance.cardForm({
    amount: String(parseFloat(valor).toFixed(2)),
    iframe: true,
    form: {
      id:                  'mp-card-form',
      cardholderName:      { id: 'mp-cardholderName',       placeholder: 'Como está no cartão' },
      cardholderEmail:     { id: 'mp-cardholderEmail' },
      cardNumber:          { id: 'mp-cardNumber-container',   placeholder: '•••• •••• •••• ••••' },
      expirationDate:      { id: 'mp-expiration-container',   placeholder: 'MM/AA' },
      securityCode:        { id: 'mp-securityCode-container', placeholder: '•••' },
      identificationType:  { id: 'mp-identificationType' },
      identificationNumber:{ id: 'mp-docNumber',              placeholder: '000.000.000-00' },
      installments:        { id: 'mp-installments' },
      issuer:              { id: 'mp-issuer' },
    },
    callbacks: {
      onFormMounted: (err) => {
        if (err) {
          console.warn('[MP] CardForm mount error:', err);
          if (_erro) {
            _erro.textContent = 'Não foi possível carregar o formulário de pagamento. Tente novamente em instantes.';
            _erro.style.display = '';
          }
        }
      },
      // O MP exige o campo "issuer" (banco emissor) preenchido pra tokenizar.
      // Na maioria dos cartões só existe 1 opção — seleciona automaticamente
      // assim que o SDK identifica a bandeira, sem precisar o cliente escolher.
      onIssuersReceived: (err, issuers) => {
        if (err || !issuers?.length) {
          console.warn('[MP] onIssuersReceived erro/vazio:', err, issuers);
          return;
        }
        const sel = document.getElementById('mp-issuer');
        if (!sel) return;
        sel.innerHTML = issuers.map(i => `<option value="${i.id}">${i.name}</option>`).join('');
        sel.value = issuers[0].id;
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      },
      onPaymentMethodsReceived: (err, data) => {
        if (err || !data?.length) return;
        const pm = data[0];
        const icons = { visa:'💳', master:'🟠', elo:'🔵', amex:'🔶', hipercard:'🔴', diners:'🟤' };
        const bandeira = document.getElementById('cartao-bandeira');
        const bIcon    = document.getElementById('cartao-bandeira-icon');
        const bNome    = document.getElementById('cartao-bandeira-nome');
        if (bIcon) bIcon.textContent = icons[pm.id] || '💳';
        if (bNome) bNome.textContent = pm.name || pm.id;
        if (bandeira) bandeira.style.display = 'flex';
      },
      onSubmit: async (event) => {
        event.preventDefault();
        if (_btn) { _btn.disabled = true; _btn.textContent = 'Processando...'; }
        if (_erro) { _erro.style.display = 'none'; _erro.textContent = ''; }

        try {
          // Valida CPF antes de tokenizar
          const cpf = document.getElementById('mp-docNumber')?.value.replace(/\D/g,'');
          if (!cpf || cpf.length !== 11) throw new Error('Informe um CPF válido');

          // SDK v2: getCardFormData() é método direto do event (não de event.data)
          const formData = typeof event.getCardFormData === 'function'
            ? event.getCardFormData()
            : (typeof event.data?.getCardFormData === 'function' ? event.data.getCardFormData() : null);

          if (!formData) throw new Error('Não foi possível obter os dados do cartão. Verifique os campos.');

          const { token, installments, paymentMethodId, issuerId, identificationType, identificationNumber, cardholderName } = formData;

          if (!token) throw new Error('Não foi possível processar o cartão. Verifique os dados.');

          const order = _cartaoPendingOrder;
          if (!order) throw new Error('Pedido não encontrado. Feche e tente novamente.');

          const res = await fetch('/api/cartao/criar', {
            method:  'POST',
            headers: { 'Content-Type': 'application/json', 'x-tenant-id': _tenantId },
            body: JSON.stringify({
              card_token:            token,
              payment_method_id:     paymentMethodId,
              issuer_id:             issuerId,
              valor:                 parseFloat(order.total) + parseFloat(order.taxa || 0),
              order_id:              order.id,
              client:                order.client,
              email:                 document.getElementById('mp-cardholderEmail')?.value || 'cliente@estima.app',
              identification_type:   identificationType || 'CPF',
              identification_number: cpf,
            })
          });
          const d = await res.json();

          if (d.ok) {
            _cartaoMostrarResultado('aprovado', d);
          } else if (d.status === 'em_processo') {
            _cartaoMostrarResultado('em_processo', d);
          } else {
            _cartaoMostrarResultado('rejeitado', d);
          }
        } catch(e) {
          if (_erro) {
            _erro.textContent  = e.message || 'Erro ao processar. Verifique os dados.';
            _erro.style.display = '';
          }
          if (_btn) { _btn.disabled = false; _btn.textContent = 'Pagar com cartão'; }
        }
      },
      onError: (err) => {
        console.warn('[MP] CardForm error:', err);
      }
    }
  });
}

function _cartaoMostrarResultado(tipo, d) {
  const wrap = document.getElementById('mp-card-form');
  const res  = document.getElementById('cartao-result-wrap');
  const icon = document.getElementById('cartao-result-icon');
  const tit  = document.getElementById('cartao-result-title');
  const msg  = document.getElementById('cartao-result-msg');
  const btn  = document.getElementById('cartao-pagar-btn');

  if (wrap) wrap.style.display = 'none';
  if (res)  res.style.display  = '';

  const detalhes = {
    cc_rejected_insufficient_amount:   'Saldo insuficiente no cartão.',
    cc_rejected_bad_filled_security_code: 'CVV incorreto.',
    cc_rejected_bad_filled_date:       'Data de validade incorreta.',
    cc_rejected_bad_filled_card_number:'Número do cartão inválido.',
    cc_rejected_call_for_authorize:    'Ligue para o banco para autorizar.',
    cc_rejected_card_disabled:         'Cartão desabilitado. Contate o banco.',
    cc_rejected_duplicated_payment:    'Pagamento duplicado detectado.',
    cc_rejected_high_risk:             'Pagamento recusado por segurança.',
  };
  const detalhe = detalhes[d?.status_detail] || '';

  if (tipo === 'aprovado') {
    if (icon) icon.textContent = '✅';
    if (tit)  { tit.textContent = 'Pagamento aprovado!'; tit.style.color = '#22c55e'; }
    if (msg)  msg.textContent  = `${d.last_four ? 'Final ••••' + d.last_four + ' — ' : ''}Pedido confirmado e enviado para preparo.`;
  } else if (tipo === 'em_processo') {
    if (icon) icon.textContent = '⏳';
    if (tit)  { tit.textContent = 'Pagamento em análise'; tit.style.color = '#f59e0b'; }
    if (msg)  msg.textContent  = 'O banco está analisando. Você receberá confirmação em breve.';
  } else {
    if (icon) icon.textContent = '❌';
    if (tit)  { tit.textContent = 'Pagamento recusado'; tit.style.color = '#ef4444'; }
    if (msg)  msg.textContent  = detalhe || 'Não foi possível processar. Tente outro cartão ou forma de pagamento.';
    // Botão tentar novamente
    if (res) {
      const old = res.querySelector('.cartao-retry-btn');
      if (old) old.remove();
      const tryBtn = document.createElement('button');
      tryBtn.className  = 'cartao-retry-btn';
      tryBtn.textContent = 'Tentar novamente';
      tryBtn.style.cssText = 'margin-top:12px;padding:9px 20px;background:var(--accent-g,linear-gradient(135deg,#f97316,#ea580c));color:#fff;border:none;border-radius:9px;font-size:13px;font-weight:700;cursor:pointer;font-family:inherit';
      tryBtn.onclick = () => {
        res.style.display = 'none';
        if (wrap) wrap.style.display = '';
        if (btn)  { btn.disabled = false; btn.textContent = 'Pagar com cartão'; }
      };
      msg.after(tryBtn);
    }
  }
  if (btn) { btn.disabled = false; btn.textContent = 'Pagar com cartão'; }
}

async function _iniciarFluxoCartao(order) {
  _cartaoPendingOrder = order;
  const sec  = document.getElementById('cartao-section');
  const form = document.getElementById('mp-card-form');
  const res  = document.getElementById('cartao-result-wrap');
  const erro = document.getElementById('cartao-erro');
  if (sec)  sec.style.display  = '';
  if (form) form.style.display = '';
  if (res)  res.style.display  = 'none';
  if (erro) { erro.style.display = 'none'; erro.textContent = ''; }
  try {
    await _initMpCardForm(parseFloat(order.total) + parseFloat(order.taxa || 0));
  } catch(e) {
    console.warn('[cartao] init falhou:', e);
    if (erro) {
      let detalheTxto = '';
      try {
        if (e && e.message) detalheTxto = e.message;
        else if (e && e.name) detalheTxto = e.name;
        else if (e && Array.isArray(e.cause) && e.cause.length) detalheTxto = e.cause.map(c => c.description || c.message || JSON.stringify(c)).join('; ');
        else if (e && typeof e === 'object') detalheTxto = JSON.stringify(e).slice(0, 200);
        else if (e) detalheTxto = String(e);
      } catch(_) {}
      const detalhe = detalheTxto ? ` [${detalheTxto}]` : ' [erro sem detalhe — verifique console]';
      erro.textContent = 'Nao foi possivel carregar o pagamento online. Verifique a internet e tente novamente.' + detalhe;
      erro.style.display = '';
    }
  }
}

function resetCart() {
  _stopPixPoll();
  _resetCashbackUI();
  const ps = document.getElementById('pix-section');
  if (ps) ps.style.display = 'none';
  _setPixPagoConfirmado(false);
  // Reset cartão
  const cs = document.getElementById('cartao-section');
  if (cs) cs.style.display = 'none';
  _cartaoPendingOrder = null;
  if (_mpCardForm) { try { _mpCardForm.unmount(); } catch(e) {} _mpCardForm = null; }
  try { localStorage.removeItem('ef_order_' + (_tenantId||'')); } catch(e) {}
  try {
    const u = new URL(window.location.href);
    u.searchParams.delete('acompanhar');
    window.history.replaceState({}, '', u.toString());
  } catch(e) {}
  document.getElementById('success-screen').classList.remove('on');
  document.getElementById('cart-content').style.display = '';
  document.getElementById('cart-items').innerHTML = '';
  const inv = document.getElementById('invite-signup');
  if (inv) inv.style.display = 'none';
  // Reseta botão WA para próximo pedido
  const waBtn = document.getElementById('success-wa-btn');
  if (waBtn) { waBtn.classList.add('success-wa-btn-hidden'); waBtn.classList.remove('show'); waBtn.href = '#'; }
  const waHint = document.getElementById('success-wa-hint');
  if (waHint) waHint.style.display = 'none';
  renderTotals();
  closeCart();
}
