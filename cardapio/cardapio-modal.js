// ══════════════════════════════════════════
//  MODAL — Modal do item, animações, pizza meio a meio
//  Estima Food — Cardápio
// ══════════════════════════════════════════
// ══════════════════════════════════════════
//  MODAL DO ITEM
// ══════════════════════════════════════════
// Fallback quando o vídeo do item falha ao carregar — volta pra imagem (ou ícone padrão)
function imVideoFallback(videoEl, imgUrl, name) {
  const wrap = videoEl.parentElement;
  if (!wrap) return;
  const unesc = (s) => String(s || '').replace(/%27/g, "'");
  if (imgUrl) {
    wrap.innerHTML = `<img src="${unesc(imgUrl)}" alt="${unesc(name)}" style="width:100%;height:100%;object-fit:cover">`;
  } else {
    wrap.innerHTML = `<div style="opacity:.25"><svg width="48" height="48" viewBox="0 0 48 48" fill="none"><circle cx="24" cy="24" r="16" stroke="currentColor" stroke-width="1.5" opacity=".3"/><path d="M16 24h16M24 16v16" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" opacity=".3"/></svg></div>`;
  }
}

let _imItemId = null;
let _imQty    = 1;
let _pizzaSizeKey = null;

function openItemModal(id) {
  const i = allItems.find(x => x.id === id);
  if (!i) return;
  _imItemId = id;
  _imQty    = 1;
  _halfItem = null;
  _halfPickerOpen = false;
  _pizzaSizeKey = null;

  const imgEl = document.getElementById('im-img');
  if (i.video_url) {
    const fallbackImg = (i.image_url || '').replace(/'/g, '%27');
    // Foto como capa (poster): aparece na hora, enquanto o vídeo carrega.
    // Antes a área ficava vazia até o vídeo baixar (vídeo de celular pesado).
    const capa = i.image_url ? _fotoMini(i.image_url, 1080) : '';
    imgEl.innerHTML = `<video src="${i.video_url}"${capa ? ` poster="${capa}"` : ''} autoplay muted loop playsinline controls preload="metadata" style="width:100%;height:100%;object-fit:cover;background:#000" onerror="imVideoFallback(this,'${fallbackImg}','${(i.name||'').replace(/'/g,'%27')}')"></video>`;
    fixIosVideoAutoplay(imgEl);
  } else if (i.image_url) {
    const _orig = String(i.image_url).replace(/'/g, '%27');
    imgEl.innerHTML = `<img src="${_fotoMini(i.image_url, 1080)}" alt="${i.name}" decoding="async" onerror="if(!this.dataset.o){this.dataset.o=1;this.src='${_orig}'.replace(/%27/g,String.fromCharCode(39))}" style="width:100%;height:100%;object-fit:cover">`;
  } else {
    imgEl.innerHTML = _placeholderProduto(i);
  }
  imgEl.classList.toggle('sem-foto', !i.video_url && !i.image_url);
  document.getElementById('im-name').textContent = i.name;
  document.getElementById('im-desc').textContent = i.description || '';
  const hasPizzaSizesAtOpen = _pizzaHasSizePricing(i);
  const openPrice = hasPizzaSizesAtOpen ? _pizzaMinPrice(i) : (parseFloat(i.price) || 0);
  // hide_price: preço-base é só de vitrine (0 ou irrelevante) — quem cobra de
  // verdade são os adicionais. Mostrar aqui confundiria o cliente.
  if (i.hide_price) {
    document.getElementById('im-price').textContent = 'Escolha as opções abaixo';
  } else {
    document.getElementById('im-price').textContent = (hasPizzaSizesAtOpen ? 'A partir de R$ ' : 'R$ ') + fmt(openPrice) + (i.item_type === 'kg' ? '/kg' : '');
  }
  const old = document.getElementById('im-price-old');
  // Riscado só quando é desconto de verdade (preço zero = valor nas opções)
  if (!i.hide_price && Number(i.price) > 0 && Number(i.price_old) > Number(i.price)) { old.textContent = 'R$ ' + fmt(i.price_old); old.style.display = ''; }
  else old.style.display = 'none';
  // Oferta relâmpago: selo com o relógio e quanto falta, logo abaixo do preço
  let ofEl = document.getElementById('im-oferta-relogio');
  if (!ofEl) {
    ofEl = document.createElement('div');
    ofEl.id = 'im-oferta-relogio';
    const row = document.querySelector('#item-modal-bg .im-price-row') || document.getElementById('im-price').parentNode.parentNode;
    row.parentNode.insertBefore(ofEl, row.nextSibling);
  }
  ofEl.innerHTML = (typeof _ofertaRelogioHtml === 'function') ? _ofertaRelogioHtml(i, 'oferta-relogio-modal') : '';

  // Porção de referência no modal
  let porcaoEl = document.getElementById('im-porcao-ref');
  if (!porcaoEl) {
    porcaoEl = document.createElement('div');
    porcaoEl.id = 'im-porcao-ref';
    porcaoEl.className = 'im-porcao-ref';
    document.getElementById('im-price').parentNode.appendChild(porcaoEl);
  }
  const porcaoGrpM = (i.custom_groups || []).find(g => g.tipo === 'porcao_ref');
  const porcaoRefM = porcaoGrpM?.gramas || 0;
  const pesosGrpM  = (i.custom_groups || []).find(g => g.tipo === 'pesos');
  if (!i.hide_price && porcaoRefM > 0 && i.price > 0) {
    porcaoEl.textContent = `${porcaoRefM}g · R$ ${fmt(i.price * porcaoRefM / 1000)}`;
    porcaoEl.style.display = 'inline-flex';
    // Se tem pesos disponíveis, torna clicável para selecionar gramas
    if (pesosGrpM?.valores?.length) {
      porcaoEl.style.cursor = 'pointer';
      porcaoEl.title = 'Toque para escolher a quantidade';
      porcaoEl.onclick = () => _openPorcaoQuickPicker(i, porcaoRefM);
    } else {
      porcaoEl.style.cursor = '';
      porcaoEl.onclick = null;
    }
  } else {
    porcaoEl.style.display = 'none';
    porcaoEl.onclick = null;
  }
  document.getElementById('im-qty').textContent = _imQty;
  document.getElementById('im-obs').value = '';
  {
    const _pedidoAgendadoSeguroInit = (typeof _pedidoAgendadoPara !== 'undefined') ? _pedidoAgendadoPara : null;
    const _podeAgendarInit = typeof _agendamentoDisponivel === 'function' && _agendamentoDisponivel();
    document.getElementById('im-add-btn').disabled = !_lojaAberta && !_pedidoAgendadoSeguroInit && !_podeAgendarInit;
  }

  // Açougue: oculta botões - 1 + (peso é selecionado pelo seletor de gramas)
  const qtyRow = document.getElementById('im-qty-row');
  if (qtyRow) {
    const isAcougue = document.body.dataset.segmento === 'acougue' || (typeof _segmento !== 'undefined' && _segmento === 'acougue');
    const isKg = i.item_type === 'kg' || (i.custom_groups||[]).some(g => g.tipo === 'pesos' || g.tipo === 'cortes');
    qtyRow.style.display = (isAcougue && isKg) ? 'none' : '';
  }

  // ── Grupos de customização ──
  // Blindado com try/catch: qualquer erro nos dados de um item específico
  // (ex.: grupo de customização com formato inesperado) não pode impedir
  // o modal de abrir — antes, um erro aqui travava a função inteira e o
  // clique parecia "não fazer nada".
  try {
    _imGruposState = {};
    _acougueCortes = {};
    _acougueAtual  = null;
    _pesoConfirmadoPeloUsuario = false;
    renderImGrupos(i);
    // Açougue: pré-seleciona peso somente se NÃO tem cortes (cliente escolhe o corte)
    if (_isAcougueItem(i) && !_isKitItem(i)) {
      const cortesGrp = (i.custom_groups || []).find(g => g.tipo === 'cortes');
      const temCortes  = !!cortesGrp?.opcoes?.length;
      if (!temCortes) {
        // Sem cortes: mostra peso padrão na pill de porção mas não pré-confirma
        const pesosGrp   = (i.custom_groups || []).find(g => g.tipo === 'pesos');
        const pesoPadrao = pesosGrp?.valores?.[0] || 0;
        if (pesoPadrao > 0) _autoSelecionarPorcaoRef('Inteiro', pesoPadrao, false);
      }
      // Com cortes: nada é pré-selecionado — cliente escolhe corte e peso
    }
    // Pré-carrega imagens dos cortes para evitar delay no modal (só kg)
    if (_isAcougueItem(i) && !_isKitItem(i)) {
      const grupos = i.custom_groups || [];
      const cortesGrp = grupos.find(g => g.tipo === 'cortes');
      if (cortesGrp?.opcoes) {
        cortesGrp.opcoes.forEach(o => {
          const n = (o.nome||o.id||'').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'');
          let key = 'default';
          if      (n.includes('strogon'))  key = 'strogonoff';
          else if (n.includes('posta'))    key = 'postas';
          else if (n.includes('tirinha'))  key = 'tirinha';
          else if (n.includes('tira'))     key = 'tiras';
          else if (n.includes('moido') && n.includes('2')) key = 'moido2x';
          else if (n.includes('moido') || n.includes('moida')) key = 'moido';
          else if (n.includes('cubo'))     key = 'cubos';
          else if (n.includes('picado'))   key = 'picado';
          else if (n.includes('grelha'))   key = 'grelha';
          else if (n.includes('peca'))     key = 'peca';
          else if (n.includes('fino'))     key = 'bifefino';
          else if (n.includes('grosso'))   key = 'bifegrosso';
          else if (n.includes('bife'))     key = 'bife';
          else if (n.includes('espeto'))   key = 'espeto';
          else if (n.includes('inteiro') || n.includes('inteira')) key = 'inteiro';
          const url = (o.icon || o.image || o.img || o.image_url) || (_corteImgMap[key] || _corteImgMap.default);
          const preload = new Image(); preload.src = url;
        });
      }
    }
    renderImXsell(i);

    // ── Abas "Informações do Produto" (exclusivo açougue) ──
    const imGruposWrap = document.getElementById('im-grupos-wrap');
    const existingTabs = document.getElementById('im-info-tabs-wrap');
    if (existingTabs) existingTabs.remove();

    if (_isAcougueItem(i) && !_isKitItem(i)) {
      const cgs            = i.custom_groups || [];
      const ocasiaoGrp     = cgs.find(g => g.tipo === 'ocasiao');
      const armazenGrp     = cgs.find(g => g.tipo === 'armazenamento');
      const preparosGrp    = cgs.find(g => g.tipo === 'preparos');
      const hasInfoTab = ocasiaoGrp?.opcoes?.length || armazenGrp?.opcoes?.length || preparosGrp?.opcoes?.length;

      if (hasInfoTab) {
        const _chipHtml = (lista, titulo, resolverIcone) => {
          if (!lista?.length) return '';
          const chips = lista.map(o => {
            const nome = o.nome || o.id || '';
            let icon;
            if (o.icon) {
              icon = `<img src="${o.icon}" style="width:32px;height:32px;object-fit:contain;display:block" onerror="this.outerHTML=${JSON.stringify(resolverIcone ? resolverIcone(nome) : '<svg width=\'18\' height=\'18\' viewBox=\'0 0 16 16\' fill=\'none\'><circle cx=\'8\' cy=\'8\' r=\'5\' stroke=\'currentColor\' stroke-width=\'1.4\' opacity=\'.5\'/></svg>')}">`;
            } else if (resolverIcone) {
              icon = resolverIcone(nome);
            } else {
              icon = `<svg width="18" height="18" viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="5" stroke="currentColor" stroke-width="1.4" opacity=".5"/></svg>`;
            }
            return `<div style="display:flex;flex-direction:column;align-items:center;gap:5px;padding:10px 12px;background:var(--s2,#1a1a1a);border:1.5px solid var(--border,#2a2a2a);border-radius:12px;min-width:70px;max-width:90px;text-align:center;flex-shrink:0">
              <div style="width:40px;height:40px;display:flex;align-items:center;justify-content:center;background:rgba(255,255,255,.04);border-radius:10px">${icon}</div>
              <span style="font-size:11px;font-weight:600;color:var(--text);line-height:1.2">${nome}</span>
            </div>`;
          }).join('');
          return `<div style="margin-bottom:14px">
            <div style="font-size:11px;font-weight:700;color:var(--muted);letter-spacing:.4px;text-transform:uppercase;margin-bottom:8px">${titulo}</div>
            <div style="display:flex;gap:8px;overflow-x:auto;padding-bottom:2px;-webkit-overflow-scrolling:touch;scrollbar-width:none">${chips}</div>
          </div>`;
        };

        const preparoContent = [
          _chipHtml(ocasiaoGrp?.opcoes,     'Tipo de ocasião'),
          _chipHtml(armazenGrp?.opcoes,     'Armazenamento'),
          _chipHtml(preparosGrp?.opcoes,    'Forma de preparo', typeof _getPreparoIcon === 'function' ? _getPreparoIcon : null),
        ].join('');

        const tabsWrap = document.createElement('div');
        tabsWrap.id = 'im-info-tabs-wrap';
        tabsWrap.style.cssText = 'margin-bottom:16px';
        tabsWrap.innerHTML = `
          <div style="font-size:13px;font-weight:700;margin-bottom:10px">Informações do produto</div>
          <div style="display:flex;gap:6px;margin-bottom:14px" id="im-tab-btns">
            <button onclick="imSwitchTab('detalhes')" id="im-tab-btn-detalhes" style="flex:1;padding:8px 12px;border-radius:10px;border:1.5px solid var(--accent,#f97316);background:var(--accent,#f97316);color:#000;font-size:12.5px;font-weight:700;cursor:pointer;font-family:inherit;transition:all .15s">Detalhes</button>
            <button onclick="imSwitchTab('preparo')"  id="im-tab-btn-preparo"  style="flex:1;padding:8px 12px;border-radius:10px;border:1.5px solid var(--border,#2a2a2a);background:transparent;color:var(--muted);font-size:12.5px;font-weight:700;cursor:pointer;font-family:inherit;transition:all .15s">Preparo</button>
          </div>
          <div id="im-tab-panel-detalhes" style="display:block">
            <div style="font-size:13px;color:var(--muted2);line-height:1.6">${i.description || 'Sem descrição adicional.'}</div>
          </div>
          <div id="im-tab-panel-preparo" style="display:none">${preparoContent}</div>
        `;
        imGruposWrap.parentNode.insertBefore(tabsWrap, imGruposWrap);

        // Oculta a descrição duplicada acima (já está na aba Detalhes)
        const descEl = document.getElementById('im-desc');
        if (descEl) descEl.style.display = 'none';
      } else {
        // Sem dados de preparo — mantém descrição normal
        const descEl = document.getElementById('im-desc');
        if (descEl) descEl.style.display = '';
      }
    } else {
      const descEl = document.getElementById('im-desc');
      if (descEl) descEl.style.display = '';
    }

    // ── Ingredientes selecionáveis ──
    const ingrSection = document.getElementById('im-ingr-section');
    const ingrGrid    = document.getElementById('im-ingr-grid');
    const ingrs = Array.isArray(i.ingredients) ? i.ingredients.filter(Boolean) : [];
    if (ingrs.length > 0) {
      ingrGrid.innerHTML = ingrs.map(ingr => `
        <div class="im-ingr-chip" onclick="toggleIngr(this)">
          <div class="chip-dot"></div>
          <span>${ingr}</span>
        </div>`).join('');
      document.getElementById('im-ingr-count').textContent = '0';
      document.getElementById('im-ingr-count').classList.remove('show');
      ingrSection.style.display = '';
      document.getElementById('im-obs').placeholder = 'Observação adicional (opcional)';
    } else {
      ingrSection.style.display = 'none';
      ingrGrid.innerHTML = '';
      document.getElementById('im-obs').placeholder = 'Observação';
    }
  } catch (e) {
    console.error('openItemModal: erro ao montar detalhes do item, abrindo mesmo assim', e);
  }

  document.getElementById('item-modal-bg').classList.add('on');
  const closeFab = document.getElementById('im-close-fab');
  if (closeFab) closeFab.style.display = 'flex';

  // ── Camada de animação (açaí / marmita) ──
  _animFillLevel = 0;
  _initAnimLayer(i);

  // ── Pizza meio a meio ──
  const isPizza = isPizzaItem(i);
  const halfSec = document.getElementById('half-section');
  halfSec.style.display = isPizza ? '' : 'none';
  if (isPizza) {
    // Monta a pizza (inteira / meio a meio) com o visual novo
    _pz2Init(i);
  } else {
    const sizeWrap = document.getElementById('pizza-size-wrap');
    if (sizeWrap) sizeWrap.style.display = 'none';
  }
  updateImAddBtn();
}

// ── Pizza no modo NORMAL com o próprio grupo de sabores ──
// Algumas lojas cadastram a pizza no modo normal e criam um grupo
// "Sabores (escolha até 2)" com todos os sabores — o cliente monta o meio a
// meio por esse grupo. Nesse caso o "Monte sua pizza" não pode aparecer (nem
// ser obrigatório), mesmo a categoria se chamando "Pizzas".
function _grupoSaboresMeio(g) {
  if (!g || g.tipo !== 'checkbox') return false;
  if (!/^\s*sabor(es)?\b/i.test(String(g.nome || ''))) return false;
  const mx = parseInt(g.max) || 0;
  return (mx === 0 || mx >= 2) && Array.isArray(g.opcoes) && g.opcoes.length >= 2;
}
function _itemTemSaboresProprios(i) {
  if (!i) return false;
  if (i.item_type === 'pizza' || i.allow_half || i.meio_a_meio || i.is_pizza || i.tipo === 'pizza') return false;
  const gs = Array.isArray(i.custom_groups) ? i.custom_groups : [];
  if (gs.some(g => g && g.tipo === 'pizza_sizes')) return false;
  return gs.some(_grupoSaboresMeio);
}
// Produto da família pizza (pelo nome ou pela categoria) — usado só para
// escrever os sabores como "1/2 Calabresa, 1/2 Frango" no pedido.
function _itemPareceFamiliaPizza(i) {
  if (!i) return false;
  const cat = allCats.find(c => c.name === (i.cat_key || i.cat));
  return /pizza/i.test([i.name, i.cat, cat?.name, cat?.label].filter(Boolean).join(' '));
}

function isPizzaItem(i) {
  // Detecta pizza por: tipo, meio_a_meio flag, ou categoria
  if (i.meio_a_meio || i.tipo === 'pizza' || i.item_type === 'pizza' || i.is_pizza) return true;
  // Modo normal com grupo próprio de sabores: a loja monta o meio a meio pelo grupo
  if (_itemTemSaboresProprios(i)) return false;
  const cat = allCats.find(c => c.name === (i.cat_key || i.cat));
  if (cat && (cat.meio_a_meio || (cat.name||'').toLowerCase().includes('pizza') || (cat.label||'').toLowerCase().includes('pizza'))) return true;
  return false;
}

function _pizzaSizesGroup(item) {
  const groups = item?.custom_groups || [];
  return groups.find(g => g && (g.tipo === 'pizza_sizes' || g.tipo === 'tamanhos_pizza') && Array.isArray(g.tamanhos)) || null;
}

function _pizzaSizeOptions(item) {
  const group = _pizzaSizesGroup(item);
  return (group?.tamanhos || [])
    .map(s => ({
      key: String(s.key || '').toUpperCase(),
      nome: s.nome || s.label || s.key || '',
      preco: parseFloat(s.preco ?? s.price ?? s.valor)
    }))
    .filter(s => s.key && s.preco > 0);
}

function _pizzaHasSizePricing(item) {
  return _pizzaSizeOptions(item).length > 0;
}

function _pizzaMinPrice(item) {
  const prices = _pizzaSizeOptions(item).map(s => s.preco).filter(p => p > 0);
  return prices.length ? Math.min(...prices) : (parseFloat(item?.price) || 0);
}

function _pizzaPriceForSize(item, key) {
  const k = String(key || '').toUpperCase();
  const found = _pizzaSizeOptions(item).find(s => s.key === k);
  return found ? found.preco : (parseFloat(item?.price) || 0);
}

function _pizzaHalfRule(item) {
  const rule = (_pizzaSizesGroup(item)?.regra_meio || _pizzaSizesGroup(item)?.regra || '').toLowerCase();
  return rule === 'media' ? 'media' : 'maior';
}

function _pizzaCurrentBasePrice(item, halfItem) {
  const hasSizes = _pizzaHasSizePricing(item);
  const sizeKey = hasSizes ? (_pizzaSizeKey || _pizzaSizeOptions(item)[0]?.key) : '';
  const base = hasSizes ? _pizzaPriceForSize(item, sizeKey) : (parseFloat(item?.price) || 0);
  if (!isPizzaItem(item) || !halfItem) return base;
  if (_isWholeFlavorSelected()) return base;

  const half = hasSizes ? _pizzaPriceForSize(halfItem, sizeKey) : (parseFloat(halfItem?.price) || 0);
  if (hasSizes && _pizzaHalfRule(item) === 'maior') return Math.max(base, half);
  return (base + half) / 2;
}

function _pizzaSizeLabel(item) {
  const opt = _pizzaSizeOptions(item).find(s => s.key === _pizzaSizeKey);
  return opt ? `${opt.nome} (${opt.key})` : '';
}

function _pizzaAttr(s) {
  return String(s || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/"/g, '&quot;');
}

function renderPizzaSizePicker(item) {
  const wrap = document.getElementById('pizza-size-wrap');
  const grid = document.getElementById('pizza-size-grid');
  const hint = document.getElementById('pizza-size-hint');
  if (!wrap || !grid) return;

  const sizes = _pizzaSizeOptions(item);
  if (!sizes.length) {
    wrap.style.display = 'none';
    grid.innerHTML = '';
    if (hint) hint.textContent = '';
    return;
  }

  wrap.style.display = '';
  grid.innerHTML = sizes.map(size => {
    const on = _pizzaSizeKey === size.key ? ' on' : '';
    return `<button type="button" class="pizza-size-btn${on}" onclick="selectPizzaSize('${_pizzaAttr(size.key)}')">
      <span class="pizza-size-name">${size.nome}</span>
      <span class="pizza-size-price">R$ ${fmt(size.preco)}</span>
    </button>`;
  }).join('');
  if (hint) hint.textContent = _pizzaSizeKey
    ? 'As bordas aparecem conforme o tamanho escolhido.'
    : 'Escolha Pequena, Media ou Grande para liberar as bordas certas.';
}

function selectPizzaSize(key) {
  const baseItem = allItems.find(x => x.id === _imItemId);
  if (!baseItem) return;
  _pizzaSizeKey = String(key || '').toUpperCase();
  renderPizzaSizePicker(baseItem);
  _applyPizzaSizeToBordas(_pizzaSizeKey);
  renderHalfPicker(baseItem);
  updateHalfUI();
  updateImAddBtn();
  if (typeof _updateImPrice === 'function') _updateImPrice();
}

function _applyPizzaSizeToBordas(sizeKey) {
  const key = String(sizeKey || '').toUpperCase();
  document.querySelectorAll('.grp-section[data-borda-tamanho]').forEach(sec => {
    const bordaTam = String(sec.dataset.bordaTamanho || '').toUpperCase();
    if (bordaTam === key) {
      sec.style.display = '';
    } else {
      sec.style.display = 'none';
      const nomeGrp = sec.dataset.bordaGrupo;
      if (nomeGrp && typeof _imGruposState !== 'undefined' && _imGruposState[nomeGrp]) {
        delete _imGruposState[nomeGrp];
        sec.querySelectorAll('.grp-opt-item.on').forEach(e => e.classList.remove('on'));
      }
    }
  });
}

function _pizzaSelectedSizeKeyFromState() {
  if (_pizzaSizeKey) return _pizzaSizeKey;
  const tamanhoKey = Object.keys(_imGruposState || {}).find(k => (k || '').toLowerCase().trim() === 'tamanho');
  const optName = tamanhoKey ? (_imGruposState[tamanhoKey]?.[0]?.nome || '') : '';
  return (optName.match(/\(([PMG])\)/i)?.[1] || '').toUpperCase();
}

function _pizzaSizedGroupKey(groupName) {
  return (String(groupName || '').match(/\((P|M|G)\)\s*$/i)?.[1] || '').toUpperCase();
}

function _pizzaShouldSkipSizedGroup(g) {
  const groupSize = _pizzaSizedGroupKey(g?.nome);
  if (!groupSize) return false;
  const selectedSize = _pizzaSelectedSizeKeyFromState();
  return !selectedSize || groupSize !== selectedSize;
}

function getPizzaSiblings(item) {
  // Retorna todas as pizzas da mesma categoria, exceto o item atual
  const catKey = item.cat_key || item.cat;
  return allItems.filter(x =>
    x.id !== item.id &&
    (x.cat_key === catKey || x.cat === catKey) &&
    x.status !== 'esgotado'
  );
}

function _isWholeFlavorSelected() {
  const base = allItems.find(x => x.id === _imItemId);
  return !!(base && _halfItem && _halfItem.id === base.id);
}

// ══════════════════════════════════════════════════════
// PIZZA — "MONTE SUA PIZZA" (visual novo)
// Pizza desenhada em SVG com os ingredientes de cada sabor (calabresa,
// bacon, frango, camarão, morango, banana...), escolha Inteira / Meio a
// meio, nomes completos de cada metade e a conta do preço explicada.
// Tudo é montado dentro de #half-section, então o index.html e o
// totem.html funcionam sem mudar o HTML deles.
// ══════════════════════════════════════════════════════
let _pz2Modo  = 'inteira';   // 'inteira' | 'meio'
let _pz2Busca = '';
let _pz2Seq   = 0;           // ids únicos dos <defs> de cada SVG
let _pz2UltimoDesenho = '';

function _pz2Esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
}
function _pz2Norm(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

// ── Receita visual do sabor (base + coberturas), lida do nome/descrição ──
function _pz2Receita(item) {
  const txt = _pz2Norm([item?.name, item?.description, (item?.ingredients || []).join(' ')].join(' '));
  const tem = re => re.test(txt);
  const doce = tem(/chocolate|morango|banana|doce de leite|kit ?kat|ovomaltine|nutella|brigadeiro|prestigio|romeu|goiabada|confete|m ?& ?m|canela|leite condensado|sensacao|amores|sorvete|cereja|abacaxi com coco/);
  const t = [];
  if (doce) {
    let base = 'choco';
    if (tem(/chocolate branco|ninho/)) base = 'branco';
    else if (!tem(/chocolate|kit ?kat|ovomaltine|nutella|brigadeiro|prestigio|amores|morango|confete|m ?& ?m/)) base = 'creme';
    if (tem(/amores/)) t.push(['drizzleBranco', 3]);
    if (tem(/morango/)) t.push(['morango', 6]);
    if (tem(/banana/)) t.push(['banana', 7]);
    if (tem(/kit ?kat/)) t.push(['kitkat', 6]);
    if (tem(/ovomaltine/)) t.push(['crocante', 18]);
    if (tem(/doce de leite/)) t.push(['drizzleCaramelo', 3]);
    if (tem(/canela/)) t.push(['canela', 46]);
    if (tem(/coco/)) t.push(['coco', 14]);
    if (tem(/leite condensado/)) t.push(['drizzleBranco', 2]);
    if (tem(/confete|m ?& ?m/)) t.push(['confete', 12]);
    if (tem(/cereja/)) t.push(['cereja', 5]);
    if (base === 'branco' && !t.length) t.push(['granulado', 14]);
    if (base === 'choco' && !t.some(x => /drizzle|kitkat|crocante|confete/.test(x[0]))) t.push(['granulado', 16]);
    if (base === 'branco') t.push(['granulado', 10]);
    return { doce: true, base, t };
  }
  if (tem(/portuguesa/)) t.push(['presunto', 6], ['ovo', 3], ['cebola', 4], ['azeitona', 5]);
  if (tem(/paulista/)) t.push(['presunto', 5], ['ovo', 2], ['ervilha', 12], ['catupiry', 3]);
  if (tem(/moda da casa|especial|da casa/)) t.push(['calabresa', 4], ['bacon', 3], ['catupiry', 3], ['milho', 8], ['azeitona', 3]);
  if (tem(/mista/)) t.push(['presunto', 7]);
  if (tem(/calabresa|pepperoni/) && !t.some(x => x[0] === 'calabresa')) t.push(['calabresa', 8], ['cebola', 3]);
  if (tem(/bacon/) && !t.some(x => x[0] === 'bacon')) t.push(['bacon', 6]);
  if (tem(/frango/)) t.push(['frango', 10]);
  if (tem(/catupiry|requeij|cream cheese/) && !t.some(x => x[0] === 'catupiry')) t.push(['catupiry', 5]);
  if (tem(/bolonhesa|carne moida/)) t.push(['moida', 18]);
  if (tem(/carne de sol|charque|carne seca/)) t.push(['carne', 8], ['cebola', 3]);
  if (tem(/\bfile\b|mignon|picanha|alcatra/)) t.push(['file', 7], ['cebola', 3]);
  if (tem(/atum/)) t.push(['atum', 9], ['cebola', 4]);
  if (tem(/camarao/)) t.push(['camarao', 6], ['catupiry', 2]);
  if (tem(/4 queijos|quatro queijos|queijos/)) t.push(['queijos', 14]);
  if (tem(/marguerita|margherita|margarita/)) t.push(['tomate', 6], ['manjericao', 6]);
  if (tem(/presunto/) && !t.some(x => x[0] === 'presunto')) t.push(['presunto', 6]);
  if (tem(/milho/) && !t.some(x => x[0] === 'milho')) t.push(['milho', 14]);
  if (tem(/azeitona/) && !t.some(x => x[0] === 'azeitona')) t.push(['azeitona', 6]);
  if (tem(/tomate/) && !t.some(x => x[0] === 'tomate')) t.push(['tomate', 5]);
  if (tem(/\bovo\b/) && !t.some(x => x[0] === 'ovo')) t.push(['ovo', 3]);
  if (tem(/brocolis/)) t.push(['brocolis', 7]);
  if (tem(/palmito/)) t.push(['palmito', 7]);
  if (tem(/pimentao/)) t.push(['pimentao', 6]);
  if (tem(/mussarela|muçarela|mozzarella/) && !t.length) t.push(['azeitona', 3]);
  if (!t.length) t.push(['tomate', 3], ['manjericao', 4]);
  t.push(['oregano', 26]);
  return { doce: false, base: 'queijo', t };
}

// ── Gerador aleatório com semente (mesmo sabor = mesmo desenho sempre) ──
function _pz2Rng(seedTxt) {
  let h = 2166136261;
  for (const ch of String(seedTxt)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  return () => { h += 0x6D2B79F5; let t = h; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ── Desenho de cada cobertura (centro 0,0) ──
const _PZ2_TOP = {
  calabresa: r => `<circle r="10.5" fill="#8f2219"/><circle r="8.8" fill="#bf3a2b"/><circle cx="-3.2" cy="-2.4" r="1.5" fill="#f3c2ad"/><circle cx="2.6" cy="2.8" r="1.3" fill="#f3c2ad"/><circle cx="3.4" cy="-3" r="1" fill="#f3c2ad"/><circle cx="-1.8" cy="3.6" r="1" fill="#f3c2ad"/>`,
  bacon: r => `<path d="M-11 -3.5 q5.5 -4 11 0 t11 0 v7 q-5.5 4 -11 0 t-11 0z" fill="#9d3a28"/><path d="M-10 0 q5 -3 10 0 t10 0" stroke="#f2c0ad" stroke-width="1.8" fill="none" stroke-linecap="round"/>`,
  frango: r => { const a = 4 + r() * 3; return `<path d="M-${a + 3} -1 q2 -${a} ${a + 2} -${a - 1} q${a} 1 ${a - 1} ${a} q-3 ${a - 1} -${a + 3} ${a - 2} q-${a - 1} -1 -${a - 2} -${a - 1}z" fill="#dcae6a" stroke="#a9773c" stroke-width="1"/><path d="M-3 -1 l6 1.2" stroke="#f3d6a4" stroke-width="1"/>`; },
  catupiry: r => `<path d="M-9 0 q0 -7.5 9 -6.5 q9 1 8 7.5 q-1 6.5 -9 5.5 q-8 -1 -8 -6.5z" fill="#fffaf0" stroke="#eadfc6" stroke-width="1"/><path d="M-4 -1 q3 -3 6 0" stroke="#f1e6cf" stroke-width="1.2" fill="none"/>`,
  presunto: r => `<rect x="-8" y="-6.5" width="16" height="13" rx="2.5" fill="#e48d94"/><rect x="-6" y="-4.5" width="12" height="9" rx="2" fill="none" stroke="#f6c6c8" stroke-width="1.1"/>`,
  ovo: r => `<path d="M-10 0 q0 -9 10 -8.5 q10 .5 9.5 8.5 q-.5 9 -10 8.5 q-9.5 -.5 -9.5 -8.5z" fill="#fffdf6" stroke="#efe6d2" stroke-width=".8"/><circle r="4.6" fill="#f6b01e"/><circle cx="-1.4" cy="-1.4" r="1.3" fill="#ffd56a"/>`,
  cebola: r => `<ellipse rx="8.5" ry="6.2" fill="none" stroke="#f1e2f0" stroke-width="2"/><ellipse rx="5" ry="3.4" fill="none" stroke="#e7cfe6" stroke-width="1.3"/>`,
  azeitona: r => `<ellipse rx="5.2" ry="4.4" fill="#262626"/><ellipse rx="2" ry="1.5" fill="#5e5e5e"/><ellipse cx="-2" cy="-2" rx="1.1" ry=".7" fill="#8a8a8a"/>`,
  tomate: r => `<circle r="9" fill="#d8302a"/><circle r="6.8" fill="#f0503f"/><ellipse cx="-2.5" cy="0" rx="1.4" ry="2.4" fill="#ffd2a8"/><ellipse cx="2.5" cy="0" rx="1.4" ry="2.4" fill="#ffd2a8"/>`,
  milho: r => `<ellipse rx="2.9" ry="2.4" fill="#ffd437" stroke="#e2a600" stroke-width=".6"/>`,
  ervilha: r => `<circle r="2.7" fill="#6fae3c" stroke="#4f8a26" stroke-width=".6"/><circle cx="-.8" cy="-.8" r=".8" fill="#a9d97c"/>`,
  carne: r => `<path d="M-8 -4 l6 -3.5 l8 3 l1.5 6.5 l-7.5 3.5 l-8 -3.5z" fill="#7a391c" stroke="#55240f" stroke-width=".8"/><path d="M-4 -2 l5 2" stroke="#a8613a" stroke-width="1"/>`,
  file: r => `<path d="M-10 -3 q10 -5 20 0 q-10 7 -20 0z" fill="#5c2a14" stroke="#3e1a0b" stroke-width=".8"/><path d="M-6 -1 q6 -2 12 0" stroke="#8d4a28" stroke-width="1" fill="none"/>`,
  moida: r => { const n = 3 + Math.floor(r() * 3); let s = ''; for (let k = 0; k < n; k++) s += `<circle cx="${(r() * 8 - 4).toFixed(1)}" cy="${(r() * 8 - 4).toFixed(1)}" r="${(1.6 + r() * 1.6).toFixed(1)}" fill="${k % 2 ? '#6b371f' : '#844629'}"/>`; return s; },
  atum: r => `<path d="M-8 -2 q3 -5 9 -3 q6 3 2 6 q-5 4 -11 -3z" fill="#d8b49b" stroke="#b98d6f" stroke-width=".8"/>`,
  camarao: r => `<path d="M-8 5 q-3 -11 7 -12 q9 0 8.5 8" fill="none" stroke="#e8623f" stroke-width="5.5" stroke-linecap="round"/><path d="M-8 5 q-3 -11 7 -12 q9 0 8.5 8" fill="none" stroke="#ffae92" stroke-width="1.6" stroke-linecap="round" stroke-dasharray="2.5 2.5"/>`,
  queijos: r => { const c = ['#fff6da', '#ffd469', '#f5a43a', '#eef3ea'][Math.floor(r() * 4)]; const blue = c === '#eef3ea' ? `<circle cx="-2" cy="-1" r="1" fill="#5d86a3"/><circle cx="2" cy="2" r=".9" fill="#5d86a3"/>` : ''; return `<path d="M-7 -3 q4 -6 9 -3 q6 2 3 7 q-4 5 -9 2 q-5 -2 -3 -6z" fill="${c}" stroke="rgba(0,0,0,.08)" stroke-width=".7"/>${blue}`; },
  manjericao: r => `<path d="M0 -8 q7.5 5 0 15 q-7.5 -10 0 -15z" fill="#2e8b3a"/><path d="M0 -7 l0 13" stroke="#5fbf62" stroke-width=".8"/>`,
  oregano: r => `<rect x="-1" y="-.5" width="2" height="1" rx=".4" fill="${r() > .5 ? '#4f7323' : '#6a8f2c'}"/>`,
  brocolis: r => `<circle cx="-3" cy="-2" r="3.6" fill="#3c8b39"/><circle cx="2.6" cy="-2.6" r="3.4" fill="#2f7a2e"/><circle cx="0" cy="1.5" r="3.6" fill="#48a043"/><rect x="-1.2" y="3" width="2.4" height="5" rx="1" fill="#8fc46f"/>`,
  palmito: r => `<circle r="6.5" fill="#f7f1dc" stroke="#e5d9b4" stroke-width="1.2"/><circle r="3" fill="none" stroke="#ece2c2" stroke-width="1"/>`,
  pimentao: r => `<path d="M-7 0 a7 7 0 0 1 14 0" fill="none" stroke="${r() > .5 ? '#2f9a3c' : '#d6302a'}" stroke-width="2.6" stroke-linecap="round"/>`,
  morango: r => `<path d="M0 8.5 C-9.5 1.5 -8.5 -7 0 -5 C8.5 -7 9.5 1.5 0 8.5z" fill="#d71d3a"/><path d="M-3 -6 l3 2 l3 -2" stroke="#3a9a3f" stroke-width="2" fill="none" stroke-linecap="round"/><circle cx="-2.5" cy="0" r=".7" fill="#ffd86b"/><circle cx="2" cy="1.5" r=".7" fill="#ffd86b"/><circle cx="0" cy="4" r=".7" fill="#ffd86b"/>`,
  banana: r => `<circle r="8.5" fill="#f9ecbb" stroke="#e2c97f" stroke-width="1"/><circle r="2.6" fill="#c8ab69" opacity=".55"/><circle cx="2.8" cy="-1.8" r=".7" fill="#9c7f45"/><circle cx="-2.6" cy="1.9" r=".7" fill="#9c7f45"/>`,
  kitkat: r => `<rect x="-10" y="-4" width="20" height="8" rx="1.8" fill="#b9732f"/><line x1="-3.3" y1="-4" x2="-3.3" y2="4" stroke="#8b521e" stroke-width="1"/><line x1="3.3" y1="-4" x2="3.3" y2="4" stroke="#8b521e" stroke-width="1"/><rect x="-9" y="-3" width="18" height="2" rx="1" fill="#d39a5c" opacity=".7"/>`,
  crocante: r => `<path d="M-3 -2 l3 -2 l3 2 l-1 3 l-4 0z" fill="${r() > .5 ? '#c98b3e' : '#a86a2a'}"/>`,
  granulado: r => `<rect x="-3" y="-.9" width="6" height="1.8" rx=".9" fill="${['#2a1409', '#3b1f10', '#f4ead4'][Math.floor(r() * 3)]}"/>`,
  canela: r => `<circle r="${(.7 + r() * .7).toFixed(1)}" fill="${r() > .3 ? '#8b4a22' : '#f7efe1'}"/>`,
  coco: r => `<path d="M-4 0 q4 -2 8 0" stroke="#fffdf7" stroke-width="1.6" fill="none" stroke-linecap="round"/>`,
  confete: r => `<circle r="3.6" fill="${['#e53935', '#43a047', '#1e88e5', '#fdd835', '#fb8c00', '#8e24aa'][Math.floor(r() * 6)]}" stroke="rgba(0,0,0,.15)" stroke-width=".5"/>`,
  cereja: r => `<circle r="5.5" fill="#b3112e"/><circle cx="-1.8" cy="-1.8" r="1.4" fill="#ff6b82"/><path d="M0 -5 q3 -6 7 -7" stroke="#3a7a2a" stroke-width="1.1" fill="none"/>`
};
const _PZ2_TAM = { oregano: 0, granulado: 0, canela: 0, milho: 0, ervilha: 0, crocante: 0, coco: 0, moida: 6, confete: 2 };

// Pontos aleatórios dentro de meia pizza (lado -1 esquerda, 1 direita, 0 inteira)
function _pz2Pontos(r, n, lado, raio, raioTop) {
  const pts = [];
  let tent = 0;
  while (pts.length < n && tent < n * 40) {
    tent++;
    const ang = r() * Math.PI * 2, d = Math.sqrt(r()) * (raio - raioTop - 4);
    const x = Math.cos(ang) * d, y = Math.sin(ang) * d;
    if (lado && x * lado < raioTop * .6 + 4) continue;
    if (raioTop > 3 && pts.some(p => (p.x - x) ** 2 + (p.y - y) ** 2 < (raioTop * 1.6) ** 2)) continue;
    pts.push({ x, y });
  }
  return pts;
}

function _pz2Drizzle(r, cor, lado, n) {
  let s = '';
  for (let k = 0; k < n; k++) {
    const y0 = -80 + k * (160 / Math.max(1, n - 1)) + (r() * 16 - 8);
    const x0 = lado > 0 ? 0 : -120, x1 = lado < 0 ? 0 : 120;
    let d = `M${x0} ${y0.toFixed(1)}`;
    for (let x = x0 + 15; x <= x1; x += 15) d += ` Q${(x - 7.5).toFixed(1)} ${(y0 + (r() * 22 - 11)).toFixed(1)} ${x} ${(y0 + (r() * 10 - 5)).toFixed(1)}`;
    s += `<path d="${d}" stroke="${cor}" stroke-width="${(2.4 + r() * 1.2).toFixed(1)}" fill="none" stroke-linecap="round" opacity=".95"/>`;
  }
  return s;
}

// Uma metade (ou a pizza inteira) com base + coberturas
function _pz2Metade(item, lado, ids, escala) {
  const rec = _pz2Receita(item);
  const r = _pz2Rng((item?.id || '') + '|' + (item?.name || '') + '|' + lado);
  const R = 118;
  let s = '';
  // Base (molho + queijo, chocolate, creme...)
  if (!rec.doce) {
    s += `<circle r="${R}" fill="#c4432b"/><circle r="${R - 3}" fill="url(#${ids}q)"/>`;
    // queijo derretido com bolhas e pontinhos de molho
    for (let k = 0; k < 16; k++) {
      const a = r() * Math.PI * 2, d = Math.sqrt(r()) * (R - 14);
      const x = Math.cos(a) * d, y = Math.sin(a) * d;
      if (lado && x * lado < 2) continue;
      s += k % 4 === 0
        ? `<ellipse cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" rx="${(3 + r() * 5).toFixed(1)}" ry="${(2 + r() * 3).toFixed(1)}" fill="#d9752f" opacity=".28"/>`
        : `<ellipse cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" rx="${(4 + r() * 7).toFixed(1)}" ry="${(3 + r() * 5).toFixed(1)}" fill="#fff4c9" opacity=".55"/>`;
    }
  } else {
    const fundo = rec.base === 'choco' ? `url(#${ids}c)` : rec.base === 'branco' ? '#f6ecd4' : `url(#${ids}m)`;
    s += `<circle r="${R}" fill="${fundo}"/>`;
    for (let k = 0; k < 10; k++) {
      const a = r() * Math.PI * 2, d = Math.sqrt(r()) * (R - 14);
      s += `<ellipse cx="${(Math.cos(a) * d).toFixed(1)}" cy="${(Math.sin(a) * d).toFixed(1)}" rx="${(6 + r() * 8).toFixed(1)}" ry="${(3 + r() * 4).toFixed(1)}" fill="#fff" opacity="${rec.base === 'choco' ? '.06' : '.25'}"/>`;
    }
  }
  // Coberturas
  rec.t.forEach(([tipo, qtd]) => {
    const n = Math.max(1, Math.round(qtd * (lado ? 1 : 1.7) * (escala || 1)));
    if (tipo === 'drizzleBranco') { s += _pz2Drizzle(r, '#fbf3e2', lado || 0, n + 1); return; }
    if (tipo === 'drizzleCaramelo') { s += _pz2Drizzle(r, '#b9702a', lado || 0, n + 1); return; }
    const fn = _PZ2_TOP[tipo]; if (!fn) return;
    const raioTop = _PZ2_TAM[tipo] !== undefined ? _PZ2_TAM[tipo] : 10;
    _pz2Pontos(r, n, lado, R, raioTop).forEach(p => {
      s += `<g transform="translate(${p.x.toFixed(1)} ${p.y.toFixed(1)}) rotate(${Math.floor(r() * 360)})" filter="${raioTop > 3 ? `url(#${ids}s)` : ''}">${fn(r)}</g>`;
    });
  });
  return s;
}

// Pizza completa em SVG. direita: item | null (metade vazia) | 'inteira'
function _pz2PizzaSvg(esquerda, direita, opts = {}) {
  const ids = 'pz2_' + (++_pz2Seq) + '_';
  const mini = !!opts.mini;
  const inteira = direita === 'inteira';
  const defs = `<defs>
    <radialGradient id="${ids}b" cx="50%" cy="50%" r="50%"><stop offset="78%" stop-color="#f0c27f"/><stop offset="90%" stop-color="#d9994f"/><stop offset="100%" stop-color="#a8622a"/></radialGradient>
    <radialGradient id="${ids}q" cx="45%" cy="40%" r="65%"><stop offset="0%" stop-color="#ffe9a8"/><stop offset="70%" stop-color="#f8cd63"/><stop offset="100%" stop-color="#eaa847"/></radialGradient>
    <radialGradient id="${ids}c" cx="45%" cy="40%" r="65%"><stop offset="0%" stop-color="#7a4527"/><stop offset="100%" stop-color="#3b1f10"/></radialGradient>
    <radialGradient id="${ids}m" cx="45%" cy="40%" r="65%"><stop offset="0%" stop-color="#fdf0d0"/><stop offset="100%" stop-color="#efcf93"/></radialGradient>
    <clipPath id="${ids}L"><rect x="-150" y="-150" width="150" height="300"/></clipPath>
    <clipPath id="${ids}R"><rect x="0" y="-150" width="150" height="300"/></clipPath>
    <clipPath id="${ids}D"><circle r="118"/></clipPath>
    <filter id="${ids}s" x="-50%" y="-50%" width="200%" height="200%"><feDropShadow dx="0" dy="1.2" stdDeviation="1" flood-color="#3a1a05" flood-opacity=".35"/></filter>
  </defs>`;
  let s = `<svg viewBox="-150 -150 300 300" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${defs}`;
  if (!mini) s += `<ellipse cx="0" cy="8" rx="146" ry="142" fill="rgba(40,20,5,.16)"/>`;
  // Borda (massa)
  s += `<circle r="140" fill="url(#${ids}b)"/>`;
  if (!mini) {
    const r = _pz2Rng('borda' + (esquerda?.name || ''));
    for (let k = 0; k < 22; k++) {
      const a = r() * Math.PI * 2, d = 126 + r() * 10;
      s += `<ellipse cx="${(Math.cos(a) * d).toFixed(1)}" cy="${(Math.sin(a) * d).toFixed(1)}" rx="${(2 + r() * 4).toFixed(1)}" ry="${(1 + r() * 2).toFixed(1)}" fill="#8a4a1c" opacity="${(.15 + r() * .3).toFixed(2)}" transform="rotate(${Math.floor(r() * 180)} ${(Math.cos(a) * d).toFixed(1)} ${(Math.sin(a) * d).toFixed(1)})"/>`;
    }
  }
  const esc = mini ? .8 : 1;
  if (inteira) {
    s += `<g clip-path="url(#${ids}D)">${_pz2Metade(esquerda, 0, ids, esc)}</g>`;
  } else {
    s += `<g clip-path="url(#${ids}L)"><g clip-path="url(#${ids}D)">${_pz2Metade(esquerda, -1, ids, esc)}</g></g>`;
    if (direita) {
      s += `<g class="pz2-metade-dir" clip-path="url(#${ids}R)"><g clip-path="url(#${ids}D)">${_pz2Metade(direita, 1, ids, esc)}</g></g>`;
    } else {
      s += `<g clip-path="url(#${ids}R)"><circle r="118" fill="#f3dcae"/><circle r="104" fill="none" stroke="#d9a35b" stroke-width="2" stroke-dasharray="6 7" opacity=".7"/></g>`;
      s += `<g transform="translate(58 0)"><circle r="20" fill="#fff" opacity=".92"/><path d="M-8 0h16M0 -8v16" stroke="var(--accent,#f97316)" stroke-width="3.4" stroke-linecap="round"/></g>`;
    }
    // Divisão do meio a meio
    s += `<line x1="0" y1="-121" x2="0" y2="121" stroke="#fff7e6" stroke-width="3" opacity=".9"/><line x1="1.6" y1="-121" x2="1.6" y2="121" stroke="#7a3d12" stroke-width="1" opacity=".25"/>`;
  }
  // Brilho do queijo derretido
  if (!mini) s += `<ellipse cx="-38" cy="-44" rx="62" ry="40" fill="#fff" opacity=".09" transform="rotate(-30 -38 -44)"/>`;
  // Cortes das 8 fatias
  if (!mini) {
    for (let k = 0; k < 8; k++) {
      if (!inteira && (k === 2 || k === 6)) continue; // a divisão do meio já é corte
      const a = k * Math.PI / 4;
      s += `<line x1="0" y1="0" x2="${(Math.cos(a) * 119).toFixed(1)}" y2="${(Math.sin(a) * 119).toFixed(1)}" stroke="#6e3511" stroke-width="1.1" opacity=".22"/>`;
    }
  }
  return s + '</svg>';
}

// ── Estilos (injetados uma vez, funcionam no tema claro e escuro) ──
function _pz2InjectStyle() {
  if (document.getElementById('pz2-style')) return;
  const st = document.createElement('style');
  st.id = 'pz2-style';
  st.textContent = `
  .pz2{margin-top:18px;padding:18px 14px 14px;border-radius:20px;background:linear-gradient(180deg,rgba(var(--accent-rgb,249,115,22),.07),transparent 60%);border:1px solid var(--border)}
  .pz2-kicker{display:block;text-align:center;font-size:11px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;color:var(--muted)}
  .pz2-stage{position:relative;width:min(264px,74vw);aspect-ratio:1;margin:10px auto 14px}
  .pz2-stage svg{width:100%;height:100%;display:block;filter:drop-shadow(0 14px 22px rgba(60,25,0,.22))}
  .pz2-stage.anim svg{animation:pz2gira .7s cubic-bezier(.2,.9,.25,1.1)}
  .pz2-stage.anim .pz2-metade-dir{animation:pz2entra .55s ease-out}
  @keyframes pz2gira{from{transform:rotate(-14deg) scale(.94)}to{transform:none}}
  @keyframes pz2entra{from{opacity:0}to{opacity:1}}
  .pz2-seg{display:grid;grid-template-columns:1fr 1fr;gap:6px;padding:5px;border-radius:14px;background:var(--s2);border:1px solid var(--border);margin-bottom:12px}
  .pz2-seg.so1{grid-template-columns:1fr}
  .pz2-seg button{font-family:inherit;border:0;border-radius:10px;padding:10px 6px;background:transparent;color:var(--muted);font-size:14px;font-weight:800;cursor:pointer;display:flex;flex-direction:column;align-items:center;gap:2px;transition:background .18s,color .18s,box-shadow .18s}
  .pz2-seg button small{font-size:11px;font-weight:600;opacity:.8}
  .pz2-seg button.on{background:var(--accent,#f97316);color:var(--accent-ink,#fff);box-shadow:0 6px 16px rgba(var(--accent-rgb,249,115,22),.35)}
  .pz2-halves{display:grid;grid-template-columns:1fr 1fr;gap:8px}
  .pz2-halves.uma{grid-template-columns:1fr}
  .pz2-card{position:relative;display:flex;flex-direction:column;gap:3px;padding:11px 12px 10px;border-radius:14px;background:var(--s2);border:1.5px solid var(--border);min-width:0;text-align:left;font-family:inherit;color:var(--text)}
  .pz2-card small{font-size:10.5px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);display:flex;align-items:center;gap:6px}
  .pz2-card small i{width:8px;height:8px;border-radius:50%;background:var(--accent,#f97316);display:inline-block}
  .pz2-card small i.dir{background:#7c5cff}
  .pz2-card b{font-size:14.5px;font-weight:800;line-height:1.25;word-break:break-word}
  .pz2-card span{font-size:13px;font-weight:700;color:var(--amber,#d97706)}
  .pz2-card.vazia{border-style:dashed;border-color:var(--accent,#f97316);background:rgba(var(--accent-rgb,249,115,22),.06);cursor:pointer}
  .pz2-card.vazia b{color:var(--accent,#f97316)}
  .pz2-card.troca{cursor:pointer}
  .pz2-card.troca:after{content:'Trocar';position:absolute;bottom:10px;right:12px;font-size:11px;font-weight:800;color:var(--accent,#f97316)}
  .pz2-picker{margin-top:10px;border-radius:16px;border:1px solid var(--border);background:var(--s1,var(--s2));overflow:hidden}
  .pz2-picker-top{padding:12px 12px 8px;display:flex;flex-direction:column;gap:8px}
  .pz2-picker-top b{font-size:13px;font-weight:800}
  .pz2-busca{width:100%;box-sizing:border-box;font-family:inherit;font-size:14px;padding:10px 12px;border-radius:11px;border:1px solid var(--border);background:var(--s2);color:var(--text);outline:none}
  .pz2-busca:focus{border-color:var(--accent,#f97316)}
  .pz2-lista{max-height:330px;overflow-y:auto;padding:0 6px 6px}
  .pz2-opt{width:100%;display:flex;align-items:center;gap:12px;padding:8px 8px;border:0;border-radius:12px;background:transparent;color:var(--text);font-family:inherit;text-align:left;cursor:pointer}
  .pz2-opt+.pz2-opt{margin-top:2px}
  .pz2-opt:active,.pz2-opt:hover{background:var(--s2)}
  .pz2-opt.on{background:rgba(var(--accent-rgb,249,115,22),.12)}
  .pz2-opt-ico{width:46px;height:46px;flex-shrink:0;border-radius:50%}
  .pz2-opt-ico svg{width:100%;height:100%;display:block}
  .pz2-opt-txt{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
  .pz2-opt-txt b{font-size:14px;font-weight:700;line-height:1.25;word-break:break-word}
  .pz2-opt-txt small{font-size:11.5px;color:var(--muted);line-height:1.3;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
  .pz2-opt-preco{font-size:13px;font-weight:800;color:var(--amber,#d97706);white-space:nowrap}
  .pz2-opt-chk{width:20px;height:20px;border-radius:50%;border:2px solid var(--border);flex-shrink:0;display:flex;align-items:center;justify-content:center}
  .pz2-opt.on .pz2-opt-chk{background:var(--accent,#f97316);border-color:var(--accent,#f97316)}
  .pz2-opt.on .pz2-opt-chk:after{content:'';width:6px;height:10px;border:solid var(--accent-ink,#fff);border-width:0 2.4px 2.4px 0;transform:rotate(45deg) translate(-1px,-1px)}
  .pz2-vazio{padding:18px;text-align:center;font-size:13px;color:var(--muted)}
  .pz2-conta{margin-top:12px;padding:11px 12px;border-radius:12px;background:var(--s2);font-size:12.5px;line-height:1.45;color:var(--muted);display:none}
  .pz2-conta.on{display:block}
  .pz2-conta strong{color:var(--text);font-weight:800}
  .pz2 .pizza-size-wrap{margin:0 0 12px}
  @media (prefers-reduced-motion:reduce){.pz2-stage.anim svg,.pz2-stage.anim .pz2-metade-dir{animation:none}}
  `;
  document.head.appendChild(st);
}

// ── Monta a seção da pizza quando o produto abre ──
function _pz2Init(item) {
  _pz2InjectStyle();
  const sec = document.getElementById('half-section');
  if (!sec) return;
  sec.innerHTML = `
    <div class="pz2">
      <span class="pz2-kicker">Monte sua pizza</span>
      <div class="pz2-stage" id="pz2-stage"></div>
      <div class="pizza-size-wrap" id="pizza-size-wrap" style="display:none">
        <div class="pizza-size-title">Escolha o tamanho</div>
        <div class="pizza-size-grid" id="pizza-size-grid"></div>
        <div class="pizza-size-hint" id="pizza-size-hint"></div>
      </div>
      <div class="pz2-seg" id="pz2-seg">
        <button type="button" data-m="inteira" onclick="_pz2SetModo('inteira')">Inteira<small>1 sabor</small></button>
        <button type="button" data-m="meio" onclick="_pz2SetModo('meio')">Meio a meio<small>2 sabores</small></button>
      </div>
      <div class="pz2-halves" id="pz2-halves"></div>
      <div class="pz2-picker" id="half-picker-list" style="display:none"></div>
      <div class="pz2-conta" id="half-price-note"></div>
    </div>`;
  // Começa como pizza inteira do sabor aberto: o cliente já pode adicionar,
  // e troca para meio a meio com um toque.
  _pz2Modo = 'inteira';
  _pz2Busca = '';
  _pz2UltimoDesenho = '';
  _halfItem = { ...item };
  _halfPickerOpen = false;
  renderPizzaSizePicker(item);
  renderHalfPicker(item);
  updateHalfUI();
  _updatePizzaVisual();
}

function _pz2Preco(item) {
  const base = allItems.find(x => x.id === _imItemId);
  if (base && _pizzaHasSizePricing(base)) return _pizzaSizeKey ? _pizzaPriceForSize(item, _pizzaSizeKey) : _pizzaMinPrice(item);
  return parseFloat(item?.price) || 0;
}

function _pz2SetModo(m) {
  const base = allItems.find(x => x.id === _imItemId);
  if (!base) return;
  if (m === 'inteira') { selectHalfWhole(); return; }
  _pz2Modo = 'meio';
  if (_isWholeFlavorSelected()) _halfItem = null;
  _halfPickerOpen = !_halfItem;
  renderHalfPicker(base);
  updateHalfUI();
  updateImAddBtn();
  if (typeof _updateImPrice === 'function') _updateImPrice();
  _updatePizzaVisual();
  if (_halfPickerOpen) setTimeout(() => document.getElementById('half-picker-list')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 60);
}

function selectHalfWhole() {
  const base = allItems.find(x => x.id === _imItemId);
  if (!base) return;
  _halfItem = { ...base };
  _pz2Modo = 'inteira';
  _halfPickerOpen = false;
  renderHalfPicker(base);
  updateHalfUI();
  updateImAddBtn();
  if (typeof _updateImPrice === 'function') _updateImPrice();
  _updatePizzaVisual();
}

function renderHalfPicker(baseItem) {
  const list = document.getElementById('half-picker-list');
  if (!list) return;
  const siblings = getPizzaSiblings(baseItem);
  const comBusca = siblings.length > 6;
  list.innerHTML = `
    <div class="pz2-picker-top">
      <b>Escolha o sabor da 2ª metade</b>
      ${comBusca ? `<input class="pz2-busca" id="pz2-busca" type="search" placeholder="Buscar sabor" value="${_pz2Esc(_pz2Busca)}" oninput="_pz2Busca=this.value;_pz2RenderOpcoes()">` : ''}
    </div>
    <div class="pz2-lista" id="pz2-lista"></div>`;
  _pz2RenderOpcoes();
}

function _pz2RenderOpcoes() {
  const base = allItems.find(x => x.id === _imItemId);
  const box = document.getElementById('pz2-lista');
  if (!base || !box) return;
  const q = _pz2Norm(_pz2Busca).trim();
  const sibs = getPizzaSiblings(base).filter(s => !q || _pz2Norm(s.name + ' ' + (s.description || '')).includes(q));
  if (!sibs.length) { box.innerHTML = `<div class="pz2-vazio">Nenhum sabor encontrado</div>`; return; }
  box.innerHTML = sibs.map(s => {
    const on = _halfItem && _halfItem.id === s.id && !_isWholeFlavorSelected() ? ' on' : '';
    const d0 = (s.description || '').trim();
    const desc = (d0 && d0 !== (base.description || '').trim()) ? d0 : (_pz2Receita(s).doce ? 'Pizza doce' : 'Pizza salgada');
    return `<button type="button" class="pz2-opt${on}" onclick="selectHalf(${s.id})">
      <span class="pz2-opt-ico">${_pz2PizzaSvg(s, 'inteira', { mini: true })}</span>
      <span class="pz2-opt-txt"><b>${_pz2Esc(s.name)}</b><small>${_pz2Esc(desc)}</small></span>
      <span class="pz2-opt-preco">R$ ${fmt(_pz2Preco(s))}</span>
      <span class="pz2-opt-chk"></span>
    </button>`;
  }).join('');
}

function selectHalf(id) {
  _halfItem = allItems.find(x => x.id === id) || null;
  _pz2Modo = 'meio';
  _halfPickerOpen = false;
  const baseItem = allItems.find(x => x.id === _imItemId);
  if (baseItem) renderHalfPicker(baseItem);
  updateHalfUI();
  updateImAddBtn();
  if (typeof _updateImPrice === 'function') _updateImPrice();
  _updatePizzaVisual();
  setTimeout(() => document.getElementById('pz2-stage')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60);
}

function updateHalfUI() {
  const base = allItems.find(x => x.id === _imItemId);
  const halves = document.getElementById('pz2-halves');
  if (!base || !halves) return;
  const temIrmas = getPizzaSiblings(base).length > 0;
  if (!temIrmas) _pz2Modo = 'inteira';
  // Botões Inteira / Meio a meio
  const seg = document.getElementById('pz2-seg');
  if (seg) {
    seg.classList.toggle('so1', !temIrmas);
    seg.querySelectorAll('button').forEach(b => {
      b.classList.toggle('on', b.dataset.m === _pz2Modo);
      if (b.dataset.m === 'meio') b.style.display = temIrmas ? '' : 'none';
    });
  }
  const precoBase = _pz2Preco(base);
  const aguardandoTam = _pizzaHasSizePricing(base) && !_pizzaSizeKey;
  const prefixo = aguardandoTam ? 'a partir de ' : '';
  if (_pz2Modo === 'inteira') {
    halves.className = 'pz2-halves uma';
    halves.innerHTML = `<div class="pz2-card"><small><i></i>Pizza inteira</small><b>${_pz2Esc(base.name)}</b><span>${prefixo}R$ ${fmt(precoBase)}</span></div>`;
  } else {
    halves.className = 'pz2-halves';
    const dir = _halfItem && !_isWholeFlavorSelected() ? _halfItem : null;
    halves.innerHTML = `
      <div class="pz2-card"><small><i></i>1ª metade</small><b>${_pz2Esc(base.name)}</b><span>${prefixo}R$ ${fmt(precoBase)}</span></div>
      ${dir
        ? `<div class="pz2-card troca" onclick="toggleHalfPicker()"><small><i class="dir"></i>2ª metade</small><b>${_pz2Esc(dir.name)}</b><span>${prefixo}R$ ${fmt(_pz2Preco(dir))}</span></div>`
        : `<div class="pz2-card vazia" onclick="toggleHalfPicker()"><small><i class="dir"></i>2ª metade</small><b>Escolher sabor</b><span style="color:var(--muted);font-weight:600">Toque para escolher</span></div>`}`;
  }
  // Lista de sabores
  const list = document.getElementById('half-picker-list');
  if (list) list.style.display = (_pz2Modo === 'meio' && (_halfPickerOpen || !_halfItem)) ? '' : 'none';
  // Conta do preço, explicada
  const note = document.getElementById('half-price-note');
  if (note) {
    let txt = '';
    if (_pz2Modo === 'meio' && _halfItem && !_isWholeFlavorSelected() && !aguardandoTam) {
      const p1 = precoBase, p2 = _pz2Preco(_halfItem);
      const total = _pizzaCurrentBasePrice(base, _halfItem);
      const usaMaior = _pizzaHasSizePricing(base) && _pizzaHalfRule(base) === 'maior';
      txt = usaMaior
        ? `Meio a meio cobra o sabor de maior valor: <strong>R$ ${fmt(total)}</strong>`
        : `Meio a meio é a média dos dois sabores: (R$ ${fmt(p1)} + R$ ${fmt(p2)}) ÷ 2 = <strong>R$ ${fmt(total)}</strong>`;
    }
    note.innerHTML = txt;
    note.classList.toggle('on', !!txt);
  }
}

function toggleHalfPicker() {
  _halfPickerOpen = !_halfPickerOpen;
  const list = document.getElementById('half-picker-list');
  if (list) {
    list.style.display = (_halfPickerOpen || (_pz2Modo === 'meio' && !_halfItem)) ? '' : 'none';
    if (_halfPickerOpen) setTimeout(() => list.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 40);
  }
}

function _updatePizzaVisual() {
  const base = allItems.find(x => x.id === _imItemId);
  const stage = document.getElementById('pz2-stage');
  if (!base || !stage) return;
  let dir;
  if (_pz2Modo === 'inteira' || _isWholeFlavorSelected()) dir = 'inteira';
  else dir = _halfItem || null;
  const chave = base.id + '|' + (dir === 'inteira' ? 'inteira' : (dir ? dir.id : 'vazia'));
  if (chave === _pz2UltimoDesenho) return;
  _pz2UltimoDesenho = chave;
  stage.innerHTML = _pz2PizzaSvg(base, dir);
  stage.classList.remove('anim');
  void stage.offsetWidth;
  stage.classList.add('anim');
}

// Compatibilidade: o visual antigo era um canvas animado
function _initPizzaCanvas() { _updatePizzaVisual(); }

function updateImAddBtn() {
  const i = allItems.find(x => x.id === _imItemId);
  if (!i) return;
  const isPizza = isPizzaItem(i);
  const base = parseFloat(i.price);
  let price = base;
  if (isPizza && _halfItem) {
    if (_isWholeFlavorSelected()) {
      price = base; // inteira — preço normal
    } else {
      price = (base + parseFloat(_halfItem.price)) / 2;
    }
  }
  const needsSize = isPizza && _pizzaHasSizePricing(i) && !_pizzaSizeKey;
  const extra = (typeof _calcGruposExtra === 'function') ? _calcGruposExtra(i) : 0;
  price = (isPizza ? _pizzaCurrentBasePrice(i, _halfItem) : (parseFloat(i.price) || 0)) + extra;

  // Kit montável (açougue) — preço não é o do item "kit" (que é só um
  // agrupador, geralmente 0), e sim a soma de cada corte escolhido pelo
  // peso selecionado. Sem isso, o botão sempre mostrava R$ 0,00 mesmo com
  // cortes e pesos já escolhidos no resumo acima.
  let kitMontavelAtivo = false;
  if (_isKitItem(i)) {
    const kitCatsGrp = (i.custom_groups || []).find(g => g.tipo === 'kit_categorias');
    if (kitCatsGrp?.categorias?.length) {
      kitMontavelAtivo = true;
      const fonte = (typeof allItems !== 'undefined' && Array.isArray(allItems)) ? allItems : [];
      price = Object.entries(_kitMontavelSel || {}).reduce((s, [idStr, valor]) => {
        const it = fonte.find(x => x.id === parseInt(idStr));
        if (!it) return s;
        const isUnidade = (typeof _kitMontavelEhUnidade === 'function') ? _kitMontavelEhUnidade(it) : (it.item_type !== 'kg');
        return s + (isUnidade ? (valor * (parseFloat(it.price) || 0)) : ((valor / 1000) * (parseFloat(it.price) || 0)));
      }, 0);
    }
  }
  const kitMontavelVazio = kitMontavelAtivo && !Object.values(_kitMontavelSel || {}).some(p => p > 0);

  // Mesmo raciocínio do botão de finalizar pedido: se a loja está fechada
  // mas o cliente já confirmou que quer agendar, o "Adicionar" (de dentro
  // do produto) também precisa liberar — senão o cliente confirma o
  // agendamento mas trava logo no primeiro item que tenta montar.
  const _pedidoAgendadoSeguro = (typeof _pedidoAgendadoPara !== 'undefined') ? _pedidoAgendadoPara : null;
  const podeAgendadoModal = !_lojaAberta && _pedidoAgendadoSeguro;
  // Loja fechada com agendamento liberado: o botão agenda e já adiciona
  const agendaAoAdicionar = !_lojaAberta && !podeAgendadoModal && typeof _agendamentoDisponivel === 'function' && _agendamentoDisponivel();

  const disabled = (!_lojaAberta && !podeAgendadoModal && !agendaAoAdicionar) || needsSize || (isPizza && !_halfItem) || kitMontavelVazio;
  document.getElementById('im-add-btn').disabled = disabled;
  const label = (!_lojaAberta && !podeAgendadoModal && !agendaAoAdicionar) ? 'Loja fechada' : needsSize ? 'Escolha o tamanho da pizza' : (isPizza && !_halfItem
    ? 'Escolha o sabor da 2ª metade'
    : (kitMontavelVazio
      ? 'Escolha ao menos um corte acima'
      : `<svg width="16" height="16" viewBox="0 0 16 16" fill="none"><path d="M2 2h1.5l1.8 7.5h6.5l1.2-5H5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/><circle cx="7" cy="13" r="1" fill="currentColor"/><circle cx="12" cy="13" r="1" fill="currentColor"/></svg> ${agendaAoAdicionar ? 'Agendar e adicionar' : 'Adicionar'} · R$ ${fmt(price * _imQty)}`));
  document.getElementById('im-add-btn').innerHTML = label;
}


// ══════════════════════════════════════════════════════
//  ANIMAÇÕES VISUAIS AVANÇADAS — Canvas 2D
// ══════════════════════════════════════════════════════

// ── Particle canvas global ────────────────────────────
const _pCanvas = (() => {
  let c = document.getElementById('anim-particle-canvas');
  if (!c) { c = document.createElement('canvas'); c.id='anim-particle-canvas'; c.style.cssText='position:fixed;inset:0;pointer-events:none;z-index:9998;'; document.body.appendChild(c); }
  c.width  = window.innerWidth;
  c.height = window.innerHeight;
  window.addEventListener('resize', () => { c.width=window.innerWidth; c.height=window.innerHeight; });
  return c;
})();
const _pCtx = _pCanvas.getContext('2d');
let _particles = [];
let _pRafId = null;

function _pLoop() {
  _pCtx.clearRect(0, 0, _pCanvas.width, _pCanvas.height);
  _particles = _particles.filter(p => p.life > 0);
  for (const p of _particles) {
    p.x  += p.vx;
    p.y  += p.vy;
    p.vy += p.gravity;
    p.vx *= 0.98;
    p.rot += p.rotV;
    p.life -= p.decay;
    _pCtx.save();
    _pCtx.globalAlpha = Math.max(0, p.life);
    _pCtx.translate(p.x, p.y);
    _pCtx.rotate(p.rot);
    p.draw(_pCtx);
    _pCtx.restore();
  }
  if (_particles.length > 0) _pRafId = requestAnimationFrame(_pLoop);
  else { _pCtx.clearRect(0, 0, _pCanvas.width, _pCanvas.height); _pRafId = null; }
}

function _spawnParticles(list) {
  _particles.push(...list);
  if (!_pRafId) _pRafId = requestAnimationFrame(_pLoop);
}

// ── SVG ingredient shapes (no emoji) ─────────────────
const _ingShapes = {
  morango(ctx, s) {
    ctx.beginPath();
    ctx.moveTo(0, -s*.8);
    ctx.bezierCurveTo(s*.6,-s*.8, s*.9,-s*.2, 0, s*.9);
    ctx.bezierCurveTo(-s*.9,-s*.2, -s*.6,-s*.8, 0, -s*.8);
    ctx.fillStyle = '#e53e3e'; ctx.fill();
    // seeds
    ctx.fillStyle='#c53030';
    for(let i=0;i<4;i++){ctx.beginPath();ctx.arc((Math.random()-.5)*s*.5,(Math.random()-.5)*s*.5,s*.08,0,Math.PI*2);ctx.fill();}
    // leaf
    ctx.beginPath(); ctx.moveTo(0,-s*.8); ctx.bezierCurveTo(-s*.3,-s*1.3,s*.3,-s*1.3,0,-s*.8);
    ctx.fillStyle='#38a169'; ctx.fill();
  },
  banana(ctx, s) {
    ctx.beginPath();
    ctx.ellipse(0, 0, s*.9, s*.35, -0.4, 0, Math.PI*2);
    ctx.fillStyle='#f6e05e'; ctx.fill();
    ctx.strokeStyle='#d69e2e'; ctx.lineWidth=s*.06; ctx.stroke();
  },
  granola(ctx, s) {
    const cols=['#c05621','#9c4221','#b7791f'];
    for(let i=0;i<5;i++){
      ctx.beginPath();
      ctx.arc((Math.random()-.5)*s*.8,(Math.random()-.5)*s*.8,s*.2,0,Math.PI*2);
      ctx.fillStyle=cols[i%3]; ctx.fill();
    }
  },
  mel(ctx, s) {
    ctx.beginPath();
    ctx.moveTo(0,-s);ctx.bezierCurveTo(s*.5,-s*.5,s*.5,s*.2,0,s);ctx.bezierCurveTo(-s*.5,s*.2,-s*.5,-s*.5,0,-s);
    ctx.fillStyle='#d69e2e'; ctx.fill();
  },
  chocolate(ctx, s) {
    ctx.beginPath();
    ctx.roundRect(-s*.6,-s*.4,s*1.2,s*.8,s*.12);
    ctx.fillStyle='#6b3a2a'; ctx.fill();
    ctx.strokeStyle='#8b5e4a'; ctx.lineWidth=s*.06;
    ctx.beginPath(); ctx.moveTo(0,-s*.4); ctx.lineTo(0,s*.4); ctx.stroke();
  },
  coco(ctx, s) {
    ctx.beginPath();
    ctx.ellipse(0,0,s*.9,s*.3,-0.3,0,Math.PI*2);
    ctx.fillStyle='#fff'; ctx.fill();
    ctx.strokeStyle='#d4a76a'; ctx.lineWidth=s*.05; ctx.stroke();
  },
  aveia(ctx, s) {
    ctx.beginPath();
    ctx.ellipse(0,0,s*.8,s*.4,0.2,0,Math.PI*2);
    ctx.fillStyle='#c9a96e'; ctx.fill();
    // fibras
    ctx.strokeStyle='#a07840'; ctx.lineWidth=s*.07;
    for(let i=-1;i<=1;i++){ctx.beginPath();ctx.moveTo(i*s*.3,-s*.3);ctx.lineTo(i*s*.3+s*.1,s*.3);ctx.stroke();}
  },
  fruta(ctx, s) {
    ctx.beginPath();
    ctx.arc(0,0,s*.7,0,Math.PI*2);
    ctx.fillStyle='#805ad5'; ctx.fill();
    ctx.beginPath();
    for(let i=0;i<5;i++){ctx.arc((Math.random()-.5)*s*.5,(Math.random()-.5)*s*.5,s*.1,0,Math.PI*2);}
    ctx.fillStyle='rgba(255,255,255,.3)'; ctx.fill();
  },
  default(ctx, s) {
    ctx.beginPath();
    ctx.arc(0,0,s*.6,0,Math.PI*2);
    const g=ctx.createRadialGradient(0,0,0,0,0,s*.6);
    g.addColorStop(0,'#f97316'); g.addColorStop(1,'#ea580c');
    ctx.fillStyle=g; ctx.fill();
  }
};

function _getIngShape(name) {
  const n = (name||'').toLowerCase();
  if(n.includes('morango')||n.includes('strawb')) return _ingShapes.morango;
  if(n.includes('banana'))                         return _ingShapes.banana;
  if(n.includes('granola')||n.includes('aveia'))   return _ingShapes.aveia;
  if(n.includes('mel')||n.includes('honey'))       return _ingShapes.mel;
  if(n.includes('chocolate')||n.includes('choc'))  return _ingShapes.chocolate;
  if(n.includes('coco')||n.includes('coconut'))    return _ingShapes.coco;
  if(n.includes('granola'))                        return _ingShapes.granola;
  if(n.includes('açaí')||n.includes('acai')||n.includes('mirtilo')||n.includes('uva')) return _ingShapes.fruta;
  return _ingShapes.default;
}

// ── Detecta tipo visual do item ───────────────────────
function _itemVisualType(item) {
  if (!item) return 'normal';
  const cat = allCats.find(c => c.name === (item.cat_key || item.cat));
  const all = ((item.cat_key||'') + ' ' + (item.cat||'') + ' ' + (cat?.label||'') + ' ' + (item.name||'')).toLowerCase();
  if (all.includes('pizza'))                                           return 'pizza';
  if (all.includes('açaí')||all.includes('acai')||all.includes('tigela')||all.includes('bowl')) return 'acai';
  if (all.includes('marmita')||all.includes('quentinha')||all.includes('prato feito')||all.includes('p.f.')) return 'marmita';
  if (all.includes('hamburguer')||all.includes('hamburger')||all.includes('hambúrguer')||all.includes('burger')||all.includes('smash')||all.includes('lanche')||all.includes('sanduíche')||all.includes('sanduiche')) return 'burger';
  return 'normal';
}

// ── Cup wave simulation ───────────────────────────────
let _cupCanvas = null, _cupCtx = null, _cupRaf = null;
let _cupFill = 0, _cupTargetFill = 0, _cupType = 'acai';
const _wavePoints = Array.from({length: 20}, (_,i) => ({ x: i/19, y: 0, vy: 0 }));

function _cupLoop() {
  if (!_cupCanvas) return;
  const W = _cupCanvas.width, H = _cupCanvas.height;
  _cupCtx.clearRect(0, 0, W, H);

  // smooth fill towards target
  _cupFill += (_cupTargetFill - _cupFill) * 0.08;

  // wave physics
  const K=0.15, DAMP=0.88, SPREAD=0.3;
  for (const p of _wavePoints) {
    p.vy += -K * p.y;
    p.vy *= DAMP;
    p.y  += p.vy;
  }
  // neighbour spread
  for (let i=1; i<_wavePoints.length-1; i++) {
    _wavePoints[i].vy += SPREAD * (_wavePoints[i-1].y + _wavePoints[i+1].y - 2*_wavePoints[i].y);
  }

  const fillY = H * (1 - _cupFill);

  // draw liquid
  if (_cupFill > 0.01) {
    _cupCtx.save();
    _cupCtx.beginPath();
    _cupCtx.moveTo(0, H);
    _cupCtx.lineTo(0, fillY + (_wavePoints[0]?.y || 0));
    for (let i=1; i<_wavePoints.length; i++) {
      const px = _wavePoints[i-1].x * W, py = fillY + _wavePoints[i-1].y;
      const cx = _wavePoints[i].x   * W, cy = fillY + _wavePoints[i].y;
      _cupCtx.quadraticCurveTo(px, py, (px+cx)/2, (py+cy)/2);
    }
    _cupCtx.lineTo(W, H);
    _cupCtx.closePath();
    const g = _cupCtx.createLinearGradient(0, fillY, 0, H);
    if (_cupType === 'acai') {
      g.addColorStop(0, 'rgba(107,33,168,.75)');
      g.addColorStop(1, 'rgba(59,7,100,.92)');
    } else {
      g.addColorStop(0, 'rgba(161,94,34,.75)');
      g.addColorStop(1, 'rgba(92,47,14,.92)');
    }
    _cupCtx.fillStyle = g;
    _cupCtx.fill();
    _cupCtx.restore();
  }

  _cupRaf = requestAnimationFrame(_cupLoop);
}

function _startCupAnim(type) {
  _cupType = type;
  _cupFill = 0; _cupTargetFill = 0;
  for (const p of _wavePoints) { p.y = 0; p.vy = 0; }
  if (_cupRaf) { cancelAnimationFrame(_cupRaf); _cupRaf = null; }
  _cupLoop();
}

function _stopCupAnim() {
  if (_cupRaf) { cancelAnimationFrame(_cupRaf); _cupRaf = null; }
}

// ── Init anim layer ───────────────────────────────────
function _initAnimLayer(item) {
  const layer = document.getElementById('im-anim-layer');
  if (!layer) return;
  const vtype = _itemVisualType(item);
  if (vtype !== 'acai' && vtype !== 'marmita' && vtype !== 'burger') {
    layer.style.display = 'none'; layer.innerHTML = ''; _stopCupAnim(); _stopBurgerAnim(); return;
  }
  layer.style.display = 'flex';
  _animFillLevel = 0;

  if (vtype === 'burger') {
    layer.style.alignItems = 'center';
    layer.innerHTML = `<canvas id="burger-canvas" width="160" height="200" style="display:block;filter:drop-shadow(0 6px 16px rgba(0,0,0,.22))"></canvas>`;
    _initBurgerCanvas();
    return;
  }

  if (vtype === 'acai') {
    layer.innerHTML = `
    <div class="anim-cup-container" style="position:relative;width:110px;height:164px">
      <canvas id="cup-wave-canvas" width="74" height="110" style="position:absolute;bottom:22px;left:18px;border-radius:0 0 12px 12px;clip-path:polygon(0 0,100% 0,94% 100%,6% 100%)"></canvas>
      <svg viewBox="0 0 110 164" width="110" height="164" style="position:absolute;top:0;left:0" xmlns="http://www.w3.org/2000/svg">
        <!-- corpo do copo transparente -->
        <path d="M19 32 L28 142 Q28 155 55 155 Q82 155 82 142 L91 32 Z" fill="rgba(255,255,255,.55)" stroke="#c8a882" stroke-width="2"/>
        <!-- borda superior -->
        <rect x="13" y="22" width="84" height="13" rx="5" fill="#e8d5bc" stroke="#c8a882" stroke-width="1.8"/>
        <!-- reflexo lateral -->
        <path d="M26 38 L33 132 Q33 138 38 140 L35 142 Q28 140 27 132 L19 36 Z" fill="rgba(255,255,255,.22)"/>
        <!-- base -->
        <ellipse cx="55" cy="150" rx="27" ry="7" fill="#d4b896" stroke="#c8a882" stroke-width="1.5"/>
        <!-- canudo -->
        <rect x="62" y="0" width="7" height="52" rx="3.5" fill="#f97316"/>
        <rect x="63" y="0" width="2.5" height="52" rx="1.25" fill="rgba(255,255,255,.35)"/>
      </svg>
    </div>`;
  } else {
    layer.innerHTML = `
    <div class="anim-cup-container" style="position:relative;width:120px;height:150px">
      <canvas id="cup-wave-canvas" width="78" height="72" style="position:absolute;bottom:12px;left:21px;border-radius:0 0 4px 4px;clip-path:polygon(0 0,100% 0,100% 100%,0 100%)"></canvas>
      <svg viewBox="0 0 120 150" width="120" height="150" style="position:absolute;top:0;left:0" xmlns="http://www.w3.org/2000/svg">
        <!-- corpo marmita -->
        <rect x="11" y="55" width="98" height="84" rx="7" fill="rgba(232,224,212,.85)" stroke="#b0a090" stroke-width="2.2"/>
        <!-- tampa -->
        <rect x="8"  y="44" width="104" height="18" rx="7" fill="#ddd0bc" stroke="#b0a090" stroke-width="2"/>
        <!-- alça esq -->
        <path d="M22 55 Q17 41 26 37 Q35 33 35 55" fill="none" stroke="#b0a090" stroke-width="2.5" stroke-linecap="round"/>
        <!-- alça dir -->
        <path d="M98 55 Q103 41 94 37 Q85 33 85 55" fill="none" stroke="#b0a090" stroke-width="2.5" stroke-linecap="round"/>
        <!-- divisórias -->
        <line x1="60" y1="73" x2="60" y2="139" stroke="#c8b8a8" stroke-width="1.2" stroke-dasharray="3 2" opacity=".6"/>
        <line x1="11" y1="110" x2="109" y2="110" stroke="#c8b8a8" stroke-width="1.2" stroke-dasharray="3 2" opacity=".6"/>
        <!-- reflexo tampa -->
        <path d="M18 46 Q60 42 102 46" stroke="rgba(255,255,255,.5)" stroke-width="2" fill="none" stroke-linecap="round"/>
      </svg>
    </div>`;
  }

  _cupCanvas = document.getElementById('cup-wave-canvas');
  _cupCtx    = _cupCanvas ? _cupCanvas.getContext('2d') : null;
  _startCupAnim(vtype);
}

let _animFillLevel = 0;

// ── Shoot ingredient particle toward cup ─────────────
function _dropIngredient(name, fromEl) {
  const cup = document.getElementById('cup-wave-canvas');
  if (!cup) return;
  const cupR   = cup.getBoundingClientRect();
  const targetX = cupR.left + cupR.width  * .5;
  const targetY = cupR.top  + cupR.height * .35;

  let startX = targetX, startY = targetY - 130;
  if (fromEl) {
    const r = fromEl.getBoundingClientRect();
    startX = r.left + r.width  / 2;
    startY = r.top  + r.height / 2;
  }

  const drawFn = _getIngShape(name);
  const s = 12 + Math.random() * 6;
  const dx = targetX - startX, dy = targetY - startY;
  const dur = 420 + Math.random() * 80; // ms
  const frames = Math.round(dur / 16);
  let frame = 0;
  const rot0 = (Math.random() - .5) * Math.PI;
  const rotV = (Math.random() - .5) * 0.22;

  function tick() {
    const t    = frame / frames;
    const ease = t < .5 ? 2*t*t : -1+(4-2*t)*t;
    const x    = startX + dx * ease;
    const y    = startY + dy * ease + Math.sin(t * Math.PI) * (-40);
    const life = frame < frames * .85 ? 1 : 1 - (t - .85) / .15;
    _particles.push({
      x, y, vx:0, vy:0, gravity:0, rot: rot0 + rotV*frame, rotV:0,
      life, decay:999,
      draw(ctx) { drawFn(ctx, s); }
    });
    frame++;
    if (frame <= frames) {
      requestAnimationFrame(tick);
    } else {
      _particles.push({x:targetX,y:targetY,vx:0,vy:0,gravity:0,rot:0,rotV:0,life:1,decay:999,draw(){}});
      _landSplash(targetX, targetY);
      _raiseFillLevel();
    }
    if (!_pRafId) _pRafId = requestAnimationFrame(_pLoop);
  }
  tick();
}

function _landSplash(x, y) {
  const n = 10;
  for (let i = 0; i < n; i++) {
    const angle = (i / n) * Math.PI * 2;
    const spd   = 2 + Math.random() * 3;
    _particles.push({
      x, y,
      vx: Math.cos(angle) * spd,
      vy: Math.sin(angle) * spd - 2,
      gravity: 0.18, rot:0, rotV:0,
      life:1, decay: 0.06 + Math.random()*.04,
      draw(ctx) {
        ctx.beginPath(); ctx.arc(0,0,3,0,Math.PI*2);
        ctx.fillStyle='rgba(90,30,120,.7)'; ctx.fill();
      }
    });
  }
  // wave disturbance at hit point
  const wIdx = Math.round(_wavePoints.length * .5 + (Math.random()-.5)*4);
  if (_wavePoints[wIdx]) _wavePoints[wIdx].vy = -8;
}

function _raiseFillLevel() {
  _animFillLevel = Math.min(_animFillLevel + 1, 10);
  _cupTargetFill = _animFillLevel / 10 * 0.72;
}

function _lowerFillLevel() {
  _animFillLevel = Math.max(_animFillLevel - 1, 0);
  _cupTargetFill = _animFillLevel / 10 * 0.72;
}

// ══════════════════════════════════════════════════════
//  PIZZA — Canvas 2D avançado
// ══════════════════════════════════════════════════════
let _pizzaCanvas = null, _pizzaCtx = null, _pizzaRaf = null;
let _pizzaState  = { leftFill:0, rightFill:0, leftColor:'#e89a5a', rightColor:'#e89a5a', leftToppings:[], rightToppings:[], rotate:0 };

const _pizzaColors = ['#c0392b','#27ae60','#2980b9','#8e44ad','#e67e22','#16a085','#c0392b','#f39c12'];
const _toppingShapes = [
  (ctx,x,y,s) => { ctx.beginPath(); ctx.arc(x,y,s*.9,0,Math.PI*2); ctx.fillStyle='#e74c3c'; ctx.fill(); ctx.fillStyle='#c0392b'; ctx.beginPath(); ctx.arc(x-s*.2,y-s*.2,s*.25,0,Math.PI*2); ctx.fill(); },
  (ctx,x,y,s) => { ctx.beginPath(); ctx.ellipse(x,y,s*1.1,s*.5,0.3,0,Math.PI*2); ctx.fillStyle='#e67e22'; ctx.fill(); },
  (ctx,x,y,s) => { ctx.beginPath(); ctx.arc(x,y,s*.8,0,Math.PI*2); ctx.fillStyle='#2ecc71'; ctx.fill(); ctx.strokeStyle='#27ae60'; ctx.lineWidth=.5; ctx.stroke(); },
  (ctx,x,y,s) => { ctx.beginPath(); ctx.moveTo(x,y-s); for(let i=1;i<5;i++){const a=i*Math.PI*2/5-Math.PI/2;ctx.lineTo(x+Math.cos(a)*s*.5,y+Math.sin(a)*s*.5); const a2=a+Math.PI/5; ctx.lineTo(x+Math.cos(a2)*s,y+Math.sin(a2)*s);} ctx.closePath(); ctx.fillStyle='#f1c40f'; ctx.fill(); },
];

function _genToppings(colorIdx) {
  const t = []; const r = 26;
  for (let i=0; i<7; i++) {
    const angle = Math.random() * Math.PI * 2;
    const dist  = 10 + Math.random() * r;
    t.push({ x: Math.cos(angle)*dist, y: Math.sin(angle)*dist, s: 3+Math.random()*2.5, shape: Math.floor(Math.random()*_toppingShapes.length), opacity: 0 });
  }
  return t;
}

function _pizzaLoop() {
  if (!_pizzaCanvas) return;
  const W = _pizzaCanvas.width, H = _pizzaCanvas.height;
  const cx = W/2, cy = H/2, R = W*.44;
  _pizzaCtx.clearRect(0, 0, W, H);

  const ps = _pizzaState;
  ps.leftFill  += (1 - ps.leftFill)  * 0.06;
  ps.rightFill += (ps.rightTarget  - ps.rightFill)  * 0.06;
  ps.rotate    += (0 - ps.rotate) * 0.05;

  _pizzaCtx.save();
  _pizzaCtx.translate(cx, cy);
  _pizzaCtx.rotate(ps.rotate);

  // crust (borda)
  _pizzaCtx.beginPath(); _pizzaCtx.arc(0,0,R+8,0,Math.PI*2);
  const crustG = _pizzaCtx.createRadialGradient(0,0,R,0,0,R+8);
  crustG.addColorStop(0,'#d4a76a'); crustG.addColorStop(1,'#c8935a');
  _pizzaCtx.fillStyle=crustG; _pizzaCtx.fill();

  // base molho
  _pizzaCtx.beginPath(); _pizzaCtx.arc(0,0,R,0,Math.PI*2);
  _pizzaCtx.fillStyle='#d4614e'; _pizzaCtx.fill();

  // queijo base
  _pizzaCtx.beginPath(); _pizzaCtx.arc(0,0,R*.93,0,Math.PI*2);
  const cheeseG = _pizzaCtx.createRadialGradient(-R*.1,-R*.1,0,0,0,R*.93);
  cheeseG.addColorStop(0,'#fef08a'); cheeseG.addColorStop(.6,'#fde047'); cheeseG.addColorStop(1,'#facc15');
  _pizzaCtx.fillStyle=cheeseG; _pizzaCtx.fill();

  // bolhas de queijo
  for(let i=0;i<12;i++){
    const a=i/12*Math.PI*2, d=R*(0.3+i%3*.2);
    _pizzaCtx.beginPath(); _pizzaCtx.arc(Math.cos(a)*d,Math.sin(a)*d,R*.055,0,Math.PI*2);
    _pizzaCtx.fillStyle='rgba(234,179,8,.55)'; _pizzaCtx.fill();
  }

  // metade esquerda highlight
  if (ps.leftFill > 0.02) {
    _pizzaCtx.save();
    _pizzaCtx.beginPath(); _pizzaCtx.moveTo(0,0); _pizzaCtx.arc(0,0,R*.93,-Math.PI/2,Math.PI/2,true); _pizzaCtx.closePath();
    _pizzaCtx.fillStyle = ps.leftColor + '44';
    _pizzaCtx.globalAlpha = ps.leftFill;
    _pizzaCtx.fill();
    _pizzaCtx.restore();
    // toppings esquerda
    _pizzaCtx.save();
    _pizzaCtx.beginPath(); _pizzaCtx.moveTo(0,0); _pizzaCtx.arc(0,0,R*.93,-Math.PI/2,Math.PI/2,true); _pizzaCtx.closePath(); _pizzaCtx.clip();
    for (const t of ps.leftToppings) {
      t.opacity = Math.min(1, t.opacity + 0.05);
      _pizzaCtx.globalAlpha = t.opacity * ps.leftFill;
      _toppingShapes[t.shape](_pizzaCtx, t.x-10, t.y, t.s);
    }
    _pizzaCtx.restore();
  }

  // metade direita highlight
  if (ps.rightFill > 0.02) {
    _pizzaCtx.save();
    _pizzaCtx.beginPath(); _pizzaCtx.moveTo(0,0); _pizzaCtx.arc(0,0,R*.93,-Math.PI/2,Math.PI/2); _pizzaCtx.closePath();
    _pizzaCtx.fillStyle = ps.rightColor + '44';
    _pizzaCtx.globalAlpha = ps.rightFill;
    _pizzaCtx.fill();
    _pizzaCtx.restore();
    // toppings direita
    _pizzaCtx.save();
    _pizzaCtx.beginPath(); _pizzaCtx.moveTo(0,0); _pizzaCtx.arc(0,0,R*.93,-Math.PI/2,Math.PI/2); _pizzaCtx.closePath(); _pizzaCtx.clip();
    for (const t of ps.rightToppings) {
      t.opacity = Math.min(1, t.opacity + 0.05);
      _pizzaCtx.globalAlpha = t.opacity * ps.rightFill;
      _toppingShapes[t.shape](_pizzaCtx, t.x+10, t.y, t.s);
    }
    _pizzaCtx.restore();
  }

  // divisória
  _pizzaCtx.save();
  _pizzaCtx.beginPath(); _pizzaCtx.moveTo(0,-R-8); _pizzaCtx.lineTo(0,R+8);
  _pizzaCtx.strokeStyle='rgba(255,255,255,.7)'; _pizzaCtx.lineWidth=2.5;
  _pizzaCtx.setLineDash([6,4]); _pizzaCtx.stroke();
  _pizzaCtx.restore();

  // pontos de interrogação se vazio
  _pizzaCtx.font = 'bold 22px sans-serif';
  _pizzaCtx.textAlign = 'center'; _pizzaCtx.textBaseline = 'middle';
  if (ps.leftFill < 0.1) { _pizzaCtx.fillStyle='rgba(180,120,60,.5)'; _pizzaCtx.fillText('?', -R*.45, 0); }
  if (ps.rightFill < 0.1) { _pizzaCtx.fillStyle='rgba(180,120,60,.5)'; _pizzaCtx.fillText('?', R*.45, 0); }

  _pizzaCtx.restore();
  _pizzaRaf = requestAnimationFrame(_pizzaLoop);
}

function closeItemModal() {
  document.getElementById('item-modal-bg').classList.remove('on');
  const closeFab = document.getElementById('im-close-fab');
  if (closeFab) closeFab.style.display = 'none';
  // Pausa o vídeo do produto ao fechar, se houver
  const imVideo = document.querySelector('#im-img video');
  if (imVideo) { try { imVideo.pause(); } catch(e) {} }
  _halfItem = null;
  _halfPickerOpen = false;
  const pl = document.getElementById('half-picker-list');
  if (pl) pl.style.display = 'none';
  _stopCupAnim();
  _stopBurgerAnim();
  if (_pizzaRaf) { cancelAnimationFrame(_pizzaRaf); _pizzaRaf = null; }
  _particles = [];
  // Restaura descrição ao fechar
  const descEl = document.getElementById('im-desc');
  if (descEl) descEl.style.display = '';
  document.getElementById('im-info-tabs-wrap')?.remove();
}

// ── Troca de aba no painel "Informações do produto" ──
function imSwitchTab(tab) {
  ['detalhes','preparo'].forEach(t => {
    const btn   = document.getElementById(`im-tab-btn-${t}`);
    const panel = document.getElementById(`im-tab-panel-${t}`);
    const isOn  = t === tab;
    if (btn) {
      btn.style.background   = isOn ? 'var(--accent,#f97316)' : 'transparent';
      btn.style.color        = isOn ? '#000' : 'var(--muted)';
      btn.style.borderColor  = isOn ? 'var(--accent,#f97316)' : 'var(--border,#2a2a2a)';
    }
    if (panel) panel.style.display = isOn ? 'block' : 'none';
  });
}

function imQty(d) {
  _imQty = Math.max(1, _imQty + d);
  document.getElementById('im-qty').textContent = _imQty;
  updateImAddBtn();
}

function toggleIngr(chip) {
  const wasOn = chip.classList.contains('on');
  chip.classList.toggle('on');
  // Atualiza contador
  const total = document.querySelectorAll('#im-ingr-grid .im-ingr-chip.on').length;
  const cnt = document.getElementById('im-ingr-count');
  if (cnt) {
    cnt.textContent = total;
    total > 0 ? cnt.classList.add('show') : cnt.classList.remove('show');
  }
  // Animação ingrediente
  const vtype = _itemVisualType(allItems.find(x => x.id === _imItemId));
  if (vtype === 'acai' || vtype === 'marmita') {
    const isNowOn = chip.classList.contains('on');
    if (isNowOn) {
      const label = chip.querySelector('span')?.textContent?.trim() || '';
      _dropIngredient(label, chip);
    } else {
      _lowerFillLevel();
    }
  }
  if (vtype === 'burger') {
    const isNowOn = chip.classList.contains('on');
    const label = chip.querySelector('span')?.textContent?.trim() || '';
    if (isNowOn) _addBurgerLayer(label);
    else         _removeBurgerLayer(label);
  }
}

// Efeito "voando até o carrinho" — mede se o carrinho realmente cresceu
// (imConfirm tem várias saídas antecipadas de validação: grupo obrigatório
// faltando, peso do açougue não selecionado, etc.) em vez de assumir que
// todo clique adicionou algo. Não toca em nenhuma lógica de imConfirm().
function imConfirmWithFly(btnEl) {
  const beforeQty = cart.reduce((s, c) => s + c.qty, 0);
  const rect = btnEl?.getBoundingClientRect ? btnEl.getBoundingClientRect() : null;
  const imgEl = document.getElementById('im-img')?.querySelector('img');
  const imgSrc = imgEl ? imgEl.src : null;
  imConfirm();
  const afterQty = cart.reduce((s, c) => s + c.qty, 0);
  if (afterQty > beforeQty && rect) {
    _flyToCartFromRect(rect, imgSrc);
  }
}

function _flyToCartFromRect(startRect, imgSrc) {
  const cartFloat = document.getElementById('cart-float');
  const cartBadge = document.getElementById('cart-badge');
  if (!cartFloat) return;
  const endRect = cartFloat.getBoundingClientRect();
  const size = 46;
  const el = document.createElement('div');
  el.className = 'fly-to-cart';
  el.style.width = size + 'px';
  el.style.height = size + 'px';
  el.style.left = (startRect.left + startRect.width/2 - size/2) + 'px';
  el.style.top  = (startRect.top  + startRect.height/2 - size/2) + 'px';
  if (imgSrc) {
    el.style.backgroundImage = `url("${imgSrc}")`;
  } else {
    el.style.background = 'var(--accent-g, var(--accent))';
  }
  document.body.appendChild(el);
  // força um reflow antes de animar, senão o navegador agrupa os estilos
  // inicial+final numa única atualização e não anima nada
  void el.offsetWidth;
  const dx = (endRect.left + endRect.width/2)  - (startRect.left + startRect.width/2);
  const dy = (endRect.top  + endRect.height/2) - (startRect.top  + startRect.height/2);
  el.style.transform = `translate(${dx}px, ${dy}px) scale(.15)`;
  el.style.opacity = '0.15';
  el.style.width = '14px';
  el.style.height = '14px';
  setTimeout(() => {
    el.remove();
    cartBadge?.classList.add('bump');
    cartFloat.classList.add('bump');
    setTimeout(() => {
      cartBadge?.classList.remove('bump');
      cartFloat.classList.remove('bump');
    }, 400);
  }, 560);
}

// Loja fechada com agendamento liberado: adiciona normalmente e, se o item
// entrou mesmo no carrinho (passou nas validações), agenda o pedido.
function imConfirm() {
  const agendado = (typeof _pedidoAgendadoPara !== 'undefined') ? _pedidoAgendadoPara : null;
  const precisaAgendar = !_lojaAberta && !agendado && typeof _agendamentoDisponivel === 'function' && _agendamentoDisponivel();
  if (!_lojaAberta && !agendado && !precisaAgendar) return;
  const qtdAntes = cart.reduce((s, c) => s + (c.qty || 0), 0);
  try { _imConfirmCore(); }
  finally {
    if (precisaAgendar && cart.reduce((s, c) => s + (c.qty || 0), 0) > qtdAntes && typeof _agendarSePreciso === 'function') _agendarSePreciso();
  }
}

function _imConfirmCore() {
  const i   = allItems.find(x => x.id === _imItemId);
  if (!i) return;
  const isPizza = isPizzaItem(i);

  // Validate required grupos
  const grupos = (i.custom_groups || []).filter(g =>
    g?.tipo !== 'pizza_sizes' &&
    !(_pizzaHasSizePricing(i) && (g.nome||'').toLowerCase().trim() === 'tamanho') &&
    !(isPizza && _pizzaShouldSkipSizedGroup(g))
  );
  for (const g of grupos) {
    if (g.required === true) {
      const sel = _imGruposState[g.nome] || [];
      if (!sel.length) { toast('warn', `Escolha: ${g.nome}`); return; }
    }
    // complementos adicionais (checkbox) são opcionais
  }

  const obs = document.getElementById('im-obs').value.trim();

  const selectedIngrs = [...document.querySelectorAll('#im-ingr-grid .im-ingr-chip.on')]
    .map(c => c.querySelector('span')?.textContent?.trim())
    .filter(Boolean);

  // Monta obs final: ingredientes + obs livre
  let obsComIngr = '';
  if (selectedIngrs.length > 0) {
    obsComIngr = selectedIngrs.join(', ');
    if (obs) obsComIngr += ' · ' + obs;
  } else {
    obsComIngr = obs;
  }

  // Pizza meio a meio — precisa de 2ª metade
  if (isPizza && _pizzaHasSizePricing(i) && !_pizzaSizeKey) {
    toast('warn', 'Escolha o tamanho da pizza!');
    document.getElementById('pizza-size-wrap')?.scrollIntoView({behavior:'smooth',block:'center'});
    return;
  }

  if (isPizza && !_halfItem) {
    toast('warn', 'Escolha o sabor da 2ª metade!');
    _halfPickerOpen = true; if (typeof updateHalfUI === 'function') updateHalfUI();
    (document.getElementById('half-picker-list') || document.getElementById('half-section')).scrollIntoView({behavior:'smooth',block:'center'});
    return;
  }

  let cartName  = i.name;
  let cartPrice = isPizza ? _pizzaCurrentBasePrice(i, _halfItem) : parseFloat(i.price);
  let cartObs   = obsComIngr;
  let cartEmoji = i.emoji;
  let cartImg   = i.image_url;

  if (isPizza && _halfItem) {
    if (_isWholeFlavorSelected()) {
      // Inteira com mesmo sabor — preço normal
      cartName  = i.name;
      cartPrice = _pizzaCurrentBasePrice(i, _halfItem);
      cartObs   = obsComIngr ? `Pizza inteira · ${obsComIngr}` : 'Pizza inteira';
      cartImg   = i.image_url || null;
    } else {
      cartName  = `${i.name} / ${_halfItem.name}`;
      cartPrice = _pizzaCurrentBasePrice(i, _halfItem);
      cartObs   = obsComIngr ? `Meio a meio · ${obsComIngr}` : 'Meio a meio';
      cartImg   = i.image_url || null;
    }
  }

  if (isPizza && _pizzaSizeKey) {
    const sizeLabel = _pizzaSizeLabel(i);
    if (sizeLabel) cartObs = [`Tamanho: ${sizeLabel}`, cartObs].filter(Boolean).join(' · ');
  }

  // ── Açougue: valida e monta descrição (só para kg, não kit) ──
  if (_isAcougueItem(i) && !_isKitItem(i)) {
    // Se o cliente não escolheu o peso explicitamente, abre o sheet em quilos
    if (!_pesoConfirmadoPeloUsuario) {
      const cgs = i.custom_groups || [];
      _acouguePesos = (cgs.find(g => g.tipo === 'pesos')?.valores) || [];
      const cortesGrp = cgs.find(g => g.tipo === 'cortes');
      const corteParaSheet = cortesGrp?.opcoes?.[0]?.nome || cortesGrp?.opcoes?.[0]?.id || 'Inteiro';
      openPesoSheet(corteParaSheet);
      return;
    }
    const totalPesoSel = Object.values(_acougueCortes).reduce((s, v) => s + (v.peso || 0), 0);
    if (!totalPesoSel) {
      toast('warn', 'Selecione ao menos um corte e o peso!');
      return;
    }
    // Valida grupos genéricos obrigatórios (radio)
    const _ACOUGUE_TIPOS = ['cortes','preparos','ocasiao','armazenamento','pesos','porcao_ref','kit_itens'];
    for (const g of (i.custom_groups || [])) {
      if (_ACOUGUE_TIPOS.includes(g.tipo)) continue;
      if (g.required === true) {
        const sel = _imGruposState[g.nome] || [];
        if (!sel.length) { toast('warn', `Escolha: ${g.nome}`); return; }
      }
    }
    const acDesc = _buildAcougueDesc();
    const gruposDesc  = _buildGruposDesc(i);
    const gruposExtra = _calcGruposExtra(i);
    const fullDesc = [acDesc, gruposDesc, obsComIngr].filter(Boolean).join(' · ');
    if (fullDesc) cartObs = fullDesc;
    cartPrice = (cartPrice + gruposExtra) * (totalPesoSel / 1000) * _imQty;
    const existing2 = cart.find(c => c.name === cartName && (c.obs||'') === (cartObs||''));
    if (existing2) existing2.qty += 1;
    else cart.push({ ...i, name: cartName, price: cartPrice, obs: cartObs, emoji: cartEmoji, image_url: cartImg, qty: 1 });
    _xsellSelected.clear();
    closeItemModal();
    updateCartFloat();
    const totalKg = totalPesoSel >= 1000
      ? (totalPesoSel/1000).toFixed(1).replace('.',',') + ' kg'
      : totalPesoSel + 'g';
    toast('meat', `${i.name} — ${totalKg} adicionado!`);
    return;
  }

  // ── Kit: monta descrição com todos os itens do kit ──
  // Guarda a seleção estruturada (não só o texto) — é isso que permite o
  // gestor reabrir a tela de seleção depois pra editar/cancelar um corte
  // específico, em vez de só ver um texto solto no pedido.
  let _kitSelecaoParaPedido = null;
  if (_isKitItem(i)) {
    const groups = i.custom_groups || [];
    const _kitCatsGrp = groups.find(g => g.tipo === 'kit_categorias');
    if (_kitCatsGrp?.categorias?.length) {
      // Kit montável: cliente escolheu os cortes na tela — preço real, somado
      // por peso (kg) ou por unidade, dependendo do tipo de cada item.
      const escolhidos = Object.entries(_kitMontavelSel || {}).filter(([, valor]) => valor > 0);
      if (!escolhidos.length) {
        toast('warn', 'Escolha ao menos um corte para montar o kit!');
        return;
      }
      let precoTotal = 0;
      const partesDesc = escolhidos.map(([idStr, valor]) => {
        const itCorte = (typeof allItems !== 'undefined' ? allItems : []).find(x => x.id === parseInt(idStr));
        if (!itCorte) return null;
        const isUnidade = (typeof _kitMontavelEhUnidade === 'function') ? _kitMontavelEhUnidade(itCorte) : (itCorte.item_type !== 'kg');
        precoTotal += isUnidade ? (valor * parseFloat(itCorte.price || 0)) : ((valor / 1000) * parseFloat(itCorte.price || 0));
        const label = isUnidade ? `${valor} un` : (valor >= 1000 ? (valor / 1000).toFixed(1).replace('.', ',') + 'kg' : valor + 'g');
        // Corte/preparo escolhidos pra ESSA carne específica (ex: "Bife fino",
        // "Grelhar") — só existe quando o item tem esses grupos cadastrados.
        const extras = (typeof _kitMontavelExtras !== 'undefined' && (_kitMontavelExtras[idStr] || _kitMontavelExtras[parseInt(idStr)])) || null;
        const extrasTxt = extras && Object.values(extras).length ? ` (${Object.values(extras).join(', ')})` : '';
        return `${label} ${itCorte.name}${extrasTxt}`;
      }).filter(Boolean);
      cartObs = ['Kit: ' + partesDesc.join(' · '), cartObs].filter(Boolean).join(' | ');
      cartPrice = precoTotal;
      _kitSelecaoParaPedido = {
        categorias: _kitCatsGrp.categorias,
        itens: escolhidos.map(([idStr, valor]) => ({
          itemId: parseInt(idStr),
          valor,
          extras: (_kitMontavelExtras[idStr] || _kitMontavelExtras[parseInt(idStr)]) || {}
        }))
      };
    } else {
      const _kitGrp = groups.find(g => g.tipo === 'kit_itens');
      if (_kitGrp?.itens?.length) {
        const _kitDesc = 'Kit: ' + _kitGrp.itens.join(' · ');
        cartObs = [_kitDesc, cartObs].filter(Boolean).join(' | ');
      }
    }
    // Chips informativos do kit (preparo/ocasião/armazenamento) — antes
    // ficavam só na tela como visualização e não chegavam na comanda.
    // Agora vão pro obs como seções nomeadas pra o açougueiro saber.
    const _infoChips = [
      { tipo: 'preparos',     label: 'Forma de preparo' },
      { tipo: 'ocasiao',      label: 'Tipo de ocasião' },
      { tipo: 'armazenamento',label: 'Armazenamento' },
    ];
    for (const info of _infoChips) {
      const grp = groups.find(g => g.tipo === info.tipo);
      const opcoes = grp?.opcoes || [];
      if (!opcoes.length) continue;
      const valores = opcoes.map(o => o.nome || o.id).filter(Boolean).join(', ');
      if (valores) {
        cartObs = [`${info.label}: ${valores}`, cartObs].filter(Boolean).join(' | ');
      }
    }
  }

  // Grupos: add description and extra price
  const gruposDesc  = _buildGruposDesc(i);
  const gruposExtra = _calcGruposExtra(i);
  if (gruposDesc) cartObs = [gruposDesc, cartObs].filter(Boolean).join(' | ');
  cartPrice = cartPrice + gruposExtra;

  const cartItem = {
    ...i,
    name:      cartName,
    price:     cartPrice,
    obs:       cartObs,
    emoji:     cartEmoji,
    image_url: cartImg,
    _grupos:   JSON.parse(JSON.stringify(_imGruposState)),
    ...(_kitSelecaoParaPedido ? { _kitSelecao: _kitSelecaoParaPedido } : {}),
  };

  const existing = cart.find(c => c.name === cartName && (c.obs||'') === (cartObs||''));
  if (existing) existing.qty += _imQty;
  else cart.push({ ...cartItem, qty: _imQty });

  // Add cross-sell items
  const _xsellPrecisaEscolher = [];
  for (const xid of _xsellSelected) {
    const xi = allItems.find(x => x.id === xid);
    if (!xi) continue;
    if (typeof _precisaEscolherOpcoes === 'function' && _precisaEscolherOpcoes(xi)) { _xsellPrecisaEscolher.push(xi); continue; }
    const xexist = cart.find(c => c.id === xi.id && !c.obs);
    if (xexist) xexist.qty += 1;
    else cart.push({ ...xi, qty: 1, obs: '' });
  }
  _xsellSelected.clear();

  closeItemModal();
  updateCartFloat();
  toast('cart', `${isPizza && _halfItem && !_isWholeFlavorSelected() ? 'Pizza meio a meio' : i.name} adicionado!`);
  // Sugestão com escolha obrigatória: abre a tela dela para o cliente escolher (tamanho etc.) em vez de ir sem preço
  if (_xsellPrecisaEscolher.length) {
    const _px = _xsellPrecisaEscolher[0];
    setTimeout(() => { toast('warn', `Escolha as opções de ${_px.name}`); openItemModal(_px.id); }, 450);
  }
  else if (typeof _sugestoesDepoisDeAdicionar === 'function') setTimeout(() => _sugestoesDepoisDeAdicionar(i), 380); // "Quer adicionar mais alguma coisa?"
}
