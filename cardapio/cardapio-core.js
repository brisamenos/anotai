// ══════════════════════════════════════════
//  CORE — Tenant, branding, init, realtime, status da loja
//  Estima Food — Cardápio
// ══════════════════════════════════════════

// ── Favicon dinâmico (usa logo da loja) ─────────────────
// Aceita URL absoluta, caminho relativo ou data URL.
// Em caso de falha de carregamento, mantém o favicon padrão.
function setFavicon(url) {
  if (!url) return;
  // Pré-carrega pra garantir que a imagem é válida antes de trocar
  const test = new Image();
  test.onload = () => {
    // Remove favicons existentes
    document.querySelectorAll('link[rel~="icon"], link[rel="shortcut icon"], link[rel="apple-touch-icon"]').forEach(el => el.remove());
    // Favicon padrão (navegador)
    const link = document.createElement('link');
    link.rel  = 'icon';
    link.href = url;
    // Deixa o navegador auto-detectar o type (png/jpg/webp/svg)
    document.head.appendChild(link);
    // Apple touch icon (iOS, PWA "add to home screen")
    const apple = document.createElement('link');
    apple.rel  = 'apple-touch-icon';
    apple.href = url;
    document.head.appendChild(apple);
  };
  test.onerror = () => {}; // mantém favicon atual em caso de falha
  test.src = url;
}

function upsertMeta(selectorAttr, selectorValue, content) {
  if (!content) return;
  let el = document.querySelector(`meta[${selectorAttr}="${selectorValue}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(selectorAttr, selectorValue);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function applyShareMeta(branding, nome) {
  const title = branding?.store_name || nome || 'Cardapio';
  const desc = branding?.store_descricao || 'Faca seu pedido online.';
  const img = branding?.store_logo_url || branding?.store_banner_url || '';
  upsertMeta('property', 'og:type', 'website');
  upsertMeta('property', 'og:title', title);
  upsertMeta('property', 'og:description', desc);
  upsertMeta('property', 'og:url', location.href);
  upsertMeta('name', 'description', desc);
  upsertMeta('name', 'twitter:card', img ? 'summary_large_image' : 'summary');
  upsertMeta('name', 'twitter:title', title);
  upsertMeta('name', 'twitter:description', desc);
  if (img) {
    const url = (img.startsWith('http') || img.startsWith('data:')) ? img : location.origin + img;
    upsertMeta('property', 'og:image', url);
    upsertMeta('name', 'twitter:image', url);
  }
}

function parseHexColor(cor) {
  const raw = String(cor || '').trim();
  const short = raw.match(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/i);
  if (short) {
    return {
      hex: '#' + short.slice(1).map(x => x + x).join('').toLowerCase(),
      r: parseInt(short[1] + short[1], 16),
      g: parseInt(short[2] + short[2], 16),
      b: parseInt(short[3] + short[3], 16)
    };
  }
  const full = raw.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (!full) return null;
  return {
    hex: raw.toLowerCase(),
    r: parseInt(full[1], 16),
    g: parseInt(full[2], 16),
    b: parseInt(full[3], 16)
  };
}

function rgbToHex(r, g, b) {
  const toHex = n => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return '#' + toHex(r) + toHex(g) + toHex(b);
}

function setAccentColor(cor, _tentativa) {
  const root = document.documentElement;
  const base = String(cor || '#f97316').trim() || '#f97316';
  root.style.setProperty('--accent', base);

  const parsed = parseHexColor(base);
  if (!parsed) {
    root.style.setProperty('--accent-g', `linear-gradient(135deg, ${base}, ${base})`);
    return;
  }

  // Cor da loja que some no fundo do tema (ex.: preto no tema escuro):
  // usa a cor sugerida do tema no lugar.
  try {
    const bg = getComputedStyle(root).getPropertyValue('--bg').trim();
    const La = _luminanciaCor(parsed.hex), Lb = _luminanciaCor(bg);
    const alt = window._temaAccentPadrao && parseHexColor(window._temaAccentPadrao);
    if (!_tentativa && La !== null && Lb !== null && alt && parsed.hex.toLowerCase() !== String(window._temaAccentPadrao).toLowerCase()
        && (Math.max(La, Lb) + .05) / (Math.min(La, Lb) + .05) < 1.45) {
      return setAccentColor(window._temaAccentPadrao, 1);
    }
  } catch (e) {}

  // Cor do texto em cima da cor de destaque (branco, ou escuro em cores claras
  // como amarelo e dourado, pra continuar legível)
  try {
    const L = _luminanciaCor(parsed.hex);
    root.style.setProperty('--accent-ink', (1.05 / (L + .05)) >= 2.6 ? '#ffffff' : '#141414');
  } catch (e) { root.style.setProperty('--accent-ink', '#ffffff'); }

  const darker = rgbToHex(parsed.r * 0.82, parsed.g * 0.82, parsed.b * 0.82);
  root.style.setProperty('--accent', parsed.hex);
  root.style.setProperty('--accent-d', darker);
  root.style.setProperty('--accent-g', `linear-gradient(135deg, ${parsed.hex}, ${darker})`);
  root.style.setProperty('--accent-rgb', `${parsed.r},${parsed.g},${parsed.b}`);
}

async function resolveTenant() {
  const p    = new URLSearchParams(location.search);
  let slug = p.get('slug') || p.get('t');
  const tid  = p.get('tenant');
  // Também aceita o slug vindo do CAMINHO da URL (/l/<slug>) — usado no
  // link "instalável" como app. O scope de um PWA é baseado no caminho,
  // não no parâmetro depois do "?", então precisávamos de um caminho de
  // verdade diferente por loja pra o Android não confundir uma loja
  // instalada com outra ao clicar num link de loja diferente.
  if (!slug && !tid) {
    const m = location.pathname.match(/^\/l\/([^/]+)\/?$/);
    if (m) slug = decodeURIComponent(m[1]);
  }
  const fetchInfo = async (qs) => {
    const r = await fetch('/api/tenant-info' + qs);
    const d = await r.json();
    return d.id ? d : null;
  };
  let info = null;
  if (tid)         info = await fetchInfo(`?id=${encodeURIComponent(tid)}`).catch(()=>null);
  if (!info && slug) {
    info = await fetchInfo(`?slug=${encodeURIComponent(slug)}`).catch(()=>null);
    if (!info) return null;
  }
  if (!info) info = await fetchInfo('?default=1').catch(()=>null);
  return info;
}

function applyTema(tema, accentCor) {
  const root = document.documentElement;
  const original = tema || 'classico';
  window._temaOriginal = original;
  // Catálogo único de temas (cardapio-temas.js). Temas antigos repetidos
  // viram o tema atual equivalente (ex.: "moderno" → "classico").
  const cat = window.TEMAS_CARDAPIO;
  const def = cat ? cat.resolver(original) : null;
  const t = def ? def.key : original;
  root.setAttribute('data-tema', t);
  window._temaAccentPadrao = def ? def.accent : '#f97316';

  const vars = def ? def.vars : {
    '--bg':'#f7f7f8','--s1':'#ffffff','--s2':'#f0f1f3','--s3':'#e3e5e9',
    '--border':'rgba(17,24,39,.08)','--border2':'rgba(17,24,39,.14)',
    '--text':'#111827','--muted':'#6b7280','--muted2':'#9ca3af'
  };
  Object.entries(vars).forEach(([k, v]) => root.style.setProperty(k, v));
  root.style.setProperty('--sticky-bg', vars['--bg']);
  // Personalidade do tema: fonte dos títulos e arredondamento dos cantos
  const fontes = cat ? cat.fontes : null;
  root.style.setProperty('--fonte-titulo', fontes ? (fontes[def?.fonte] || fontes.sans) : 'inherit');
  root.style.setProperty('--raio', ((def && def.raio != null) ? def.raio : 10) + 'px');
  root.setAttribute('data-fonte', def?.fonte || 'sans');
  // Marca temas de fundo escuro (o CSS usa pra cores que precisam de ajuste)
  try { const L = _luminanciaCor(vars['--bg']); root.toggleAttribute('data-escuro', L !== null && L < .2); } catch(e) {}

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.content = vars['--bg'] || '#f7f7f8';
}

// ══════════════════════════════════════════
//  BANNER DO CARDÁPIO — imagem ou vídeo, até 5 em slide
// ══════════════════════════════════════════
let _heroBannerTimer = null;

// Lê a lista de banners configurada no gestor (store_banners, novo)
// com fallback pro campo antigo (store_banner_url, single) pra tenants que
// ainda não mexeram na tela nova.
function getBannerList(b) {
  if (!b) return [];
  try {
    const raw = b.store_banners;
    const arr = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (Array.isArray(arr) && arr.length) {
      return arr.filter(x => x && x.url).slice(0, 5);
    }
  } catch(e) {}
  if (b.store_banner_url) return [{ type: 'image', url: b.store_banner_url }];
  return [];
}

function applyHeroBanners(list) {
  const heroBanner = document.getElementById('hero-banner');
  if (!heroBanner) return;
  if (_heroBannerTimer) { clearInterval(_heroBannerTimer); _heroBannerTimer = null; }

  const items = Array.isArray(list) ? list.slice(0, 5) : [];
  if (!items.length) {
    // Loja sem banner: mostra a capa padrão (cor da loja + padrão leve)
    heroBanner.classList.remove('show');
    heroBanner.classList.add('padrao');
    heroBanner.innerHTML = '';
    return;
  }
  heroBanner.classList.remove('padrao');

  const resolveUrl = (u) => (u.startsWith('http') || u.startsWith('data:')) ? u : location.origin + u;
  const slidesHtml = items.map((b, i) => {
    const url = resolveUrl(b.url);
    if (b.type === 'video') {
      return `<div class="hero-banner-slide${i===0?' active':''}" data-i="${i}"><video src="${url}" autoplay muted loop playsinline onerror="this.closest('.hero-banner-slide').style.display='none'"></video></div>`;
    }
    return `<div class="hero-banner-slide${i===0?' active':''}" data-i="${i}"><img src="${url}" alt="banner" loading="lazy" decoding="async" onerror="this.closest('.hero-banner-slide').style.display='none'"></div>`;
  }).join('');
  const dotsHtml = items.length > 1
    ? `<div class="hero-banner-dots">${items.map((_,i)=>`<span class="hero-banner-dot${i===0?' on':''}" data-i="${i}"></span>`).join('')}</div>`
    : '';

  heroBanner.innerHTML = `<div class="hero-banner-slides">${slidesHtml}</div>${dotsHtml}`;
  heroBanner.classList.add('show');
  fixIosVideoAutoplay(heroBanner);

  if (items.length > 1) {
    let idx = 0;
    _heroBannerTimer = setInterval(() => {
      idx = (idx + 1) % items.length;
      heroBanner.querySelectorAll('.hero-banner-slide').forEach(el => el.classList.toggle('active', Number(el.dataset.i) === idx));
      heroBanner.querySelectorAll('.hero-banner-dot').forEach(el => el.classList.toggle('on', Number(el.dataset.i) === idx));
    }, 5000);
  }
}

function _luminanciaCor(cor) {
  const c = parseHexColor(cor); if (!c) return null;
  const f = v => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); };
  return .2126 * f(c.r) + .7152 * f(c.g) + .0722 * f(c.b);
}
function _corTextoLegivel(cor) {
  try {
    const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
    const a = _luminanciaCor(cor), b = _luminanciaCor(bg);
    if (a === null || b === null) return true;
    return (Math.max(a, b) + .05) / (Math.min(a, b) + .05) >= 3;
  } catch (e) { return true; }
}

function applyBranding(b, nome) {
  const n = b?.store_name || nome || 'Cardápio';
  _storeName = n;
  window._storeName = n;
  document.title = n;
  applyShareMeta(b, n);
  document.getElementById('hero-name').textContent = n;
  try { if (typeof efChatSetStoreName === 'function') efChatSetStoreName(n); } catch(e) {}
  if (b?.store_descricao) document.getElementById('hero-desc').textContent = b.store_descricao;
  const cor = b?.store_cor || '#f97316';

  // Aplica tema ANTES da cor de accent, para a paleta correta já estar ativa
  applyTema(b?.store_tema, cor);

  setAccentColor(cor);

  // Cor dos textos personalizada
  // Só aplica se tiver contraste com o fundo do tema — senão (ex.: texto
  // escuro escolhido no tema claro e depois trocado pro escuro) os nomes dos
  // produtos ficavam invisíveis.
  if (b?.store_cor_texto && _corTextoLegivel(b.store_cor_texto)) {
    document.documentElement.style.setProperty('--text', b.store_cor_texto);
  }

  // Carrossel de categorias (restaurante pode ativar igual açougue)
  if (b?.cats_carrossel && _segmento !== 'acougue') {
    _catsCarrossel = true;
  }

  // Logo circular
  const logoWrap = document.getElementById('hero-logo-wrap');
  if (b?.store_logo_url && logoWrap) {
    const img = document.createElement('img');
    img.src = b.store_logo_url;
    img.alt = n;
    img.decoding = 'async';
    img.className = 'hero-logo-img';
    img.onerror = () => { logoWrap.innerHTML = '<span id="hero-emoji"><svg width="26" height="26" viewBox="0 0 24 24" fill="none"><path d="M4 9.5 5.3 4.8A1 1 0 0 1 6.3 4h11.4a1 1 0 0 1 1 .8L20 9.5M4 9.5V19a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V9.5M4 9.5h16M9.5 20v-5h5v5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></span>'; };
    logoWrap.innerHTML = '';
    logoWrap.appendChild(img);
  }

  // Logo no splash de carregamento
  if (b?.store_logo_url) {
    const splashImg   = document.getElementById('splash-logo-img');
    const splashEmoji = document.getElementById('splash-logo-emoji');
    if (splashImg) {
      splashImg.src = b.store_logo_url;
      splashImg.style.display = 'block';
      if (splashEmoji) splashEmoji.style.display = 'none';
      splashImg.onerror = () => { splashImg.style.display = 'none'; if (splashEmoji) splashEmoji.style.display = ''; };
    }
  }

  // Favicon dinâmico — usa o logo da loja
  if (b?.store_logo_url) setFavicon(b.store_logo_url);

  // Portal de boas-vindas do cardápio de mesa/tablet (mesa-tablet.html) —
  // só existe nesse arquivo; em index.html esse elemento não existe, então
  // isso não faz nada (seguro reaproveitar a mesma função pros dois).
  const gateLogoWrap = document.getElementById('mesa-gate-logo-wrap');
  if (gateLogoWrap) {
    const gateImg = document.getElementById('mesa-gate-logo-img');
    const gateEmoji = document.getElementById('mesa-gate-emoji');
    if (b?.store_logo_url && gateImg) {
      gateImg.src = b.store_logo_url;
      gateImg.style.display = 'block';
      if (gateEmoji) gateEmoji.style.display = 'none';
    }
    const gateName = document.getElementById('mesa-gate-storename');
    if (gateName) gateName.textContent = n;
    const gateBg = document.getElementById('mesa-gate-bg');
    if (gateBg && b?.tablet_splash_bg_url) {
      gateBg.style.backgroundImage = `linear-gradient(180deg, rgba(0,0,0,.05), rgba(0,0,0,.25)), url('${b.tablet_splash_bg_url}')`;
    } else if (gateBg && b?.store_banner_url) {
      // Sem fundo específico configurado pro tablet — usa o banner da loja
      // (já existe, fica bonito, e assim não obriga a configurar de novo).
      gateBg.style.backgroundImage = `linear-gradient(180deg, rgba(0,0,0,.05), rgba(0,0,0,.25)), url('${b.store_banner_url}')`;
    }
  }

  // Cabeçalho da marca na faixa direita (layout de totem) — mesma logo e
  // nome do portal de boas-vindas, só que fica sempre visível ali depois
  // que o cliente já entrou no cardápio.
  const sideLogoWrap = document.getElementById('totem-sidebar-logo');
  if (sideLogoWrap) {
    const sideImg = document.getElementById('totem-sidebar-logo-img');
    const sideEmoji = document.getElementById('totem-sidebar-emoji');
    if (b?.store_logo_url && sideImg) {
      sideImg.src = b.store_logo_url;
      sideImg.style.display = 'block';
      if (sideEmoji) sideEmoji.style.display = 'none';
    }
    const sideName = document.getElementById('totem-sidebar-name');
    if (sideName) sideName.textContent = n;
  }

  // Banner — aparece apenas no topo (atrás do cartão). Suporta até 5 banners em slide (imagem ou vídeo).
  applyHeroBanners(getBannerList(b));

  // Tempo de entrega
  if (b?.store_tempo_entrega) {
    const el = document.getElementById('hero-tempo');
    if (el) el.textContent = b.store_tempo_entrega;
    const badge = document.getElementById('badge-tempo');
    if (badge) { badge.style.display = ''; }
    const sep = document.getElementById('sep-tempo');
    if (sep) sep.style.display = '';
    const trustEl = document.getElementById('trust-tempo');
    if (trustEl) trustEl.textContent = b.store_tempo_entrega;
  }

  // Avaliação
  if (b?.store_avaliacao) {
    const el = document.getElementById('hero-aval');
    if (el) el.textContent = b.store_avaliacao;
    const badge = document.getElementById('badge-aval');
    if (badge) badge.style.display = '';
    const sep = document.getElementById('sep-aval');
    if (sep) sep.style.display = '';
    const trustEl = document.getElementById('trust-aval');
    if (trustEl) trustEl.textContent = b.store_avaliacao;
  }

  // WhatsApp
  if (b?.store_whatsapp) {
    _waNumero = b.store_whatsapp.replace(/\D/g, '');
    if (_waNumero.length <= 11) _waNumero = '55' + _waNumero;
  }

  _applyPromoBanner(b);
}

// ── Banner(s) promocional(is) configurável(is) (tipo "Kit Churrasco") ──
// Já funciona em qualquer segmento (era só açougue antes; CSS liberou).
// Suporta até 5 banners em rotação automática a cada 4s (mesmo espírito do
// carrossel de fotos do topo — dots + troca automática).
let _promoBannerTimer = null;
let _promoBannerCfgAtual = null;
let _promoBannerAssinatura = '';
// A cada 30s, confere se algum banner agendado começou ou terminou
setInterval(() => {
  if (!_promoBannerCfgAtual) return;
  let lista = [];
  try { const raw = _promoBannerCfgAtual.promo_banners; lista = Array.isArray(raw) ? raw : (raw ? JSON.parse(raw) : []); } catch (e) {}
  const agora = Date.now();
  const assin = lista.filter(b => b && b.titulo && b.ativo !== false
    && !(b.inicio && Date.parse(b.inicio) > agora) && !(b.fim && Date.parse(b.fim) <= agora)).slice(0, 5)
    .map(b => b.id || b.titulo).join('|');
  if (assin !== _promoBannerAssinatura) _applyPromoBanner(_promoBannerCfgAtual);
}, 30000);

function _applyPromoBanner(cfg) {
  const wrap = document.getElementById('promo-banner');
  if (!wrap) return;
  clearInterval(_promoBannerTimer);
  _promoBannerTimer = null;

  // Formato novo: array em promo_banners. Formato antigo (1 banner só nos
  // campos promo_banner_*) continua funcionando pra quem salvou antes da
  // atualização — só não dá pra editar mais ele na tela nova.
  let lista = [];
  try {
    const raw = cfg?.promo_banners;
    lista = Array.isArray(raw) ? raw : (raw ? JSON.parse(raw) : []);
  } catch(e) { lista = []; }
  if (!lista.length && cfg?.promo_banner_titulo) {
    lista = [{
      titulo: cfg.promo_banner_titulo, destaque: cfg.promo_banner_destaque,
      subtitulo: cfg.promo_banner_subtitulo, cta_texto: cfg.promo_banner_cta_texto,
      image_url: cfg.promo_banner_image_url, selo: cfg.promo_banner_selo,
      categoria: cfg.promo_banner_categoria,
    }];
  }
  // Banners salvos podem estar pausados ou agendados: só entram os que estão
  // ligados e dentro do horário (início/fim) agora. No máximo 5 girando.
  const _agora = Date.now();
  const _noHorario = (b) => {
    if (b.ativo === false) return false;
    const ini = b.inicio ? Date.parse(b.inicio) : NaN;
    const fim = b.fim ? Date.parse(b.fim) : NaN;
    if (!isNaN(ini) && ini > _agora) return false;
    if (!isNaN(fim) && fim <= _agora) return false;
    return true;
  };
  lista = lista.filter(b => b && b.titulo && _noHorario(b)).slice(0, 5);
  // Guarda para reconferir de tempos em tempos (banner que começa/termina
  // com a página aberta aparece/some sem precisar recarregar)
  _promoBannerCfgAtual = cfg;
  _promoBannerAssinatura = lista.map(b => b.id || b.titulo).join('|');

  const ativo = cfg?.promo_banner_ativo && lista.length;
  if (!ativo) { wrap.classList.remove('show'); wrap.innerHTML = ''; return; }

  const _esc = (s) => String(s || '').replace(/</g, '&lt;');
  const slidesHtml = lista.map((b, i) => {
    const titulo    = _esc(b.titulo);
    const destaque  = _esc(b.destaque);
    const subtitulo = _esc(b.subtitulo);
    const ctaTexto  = _esc(b.cta_texto || 'Comprar agora');
    const selo      = _esc(b.selo);
    const categoria = b.categoria || '';
    const produtoId = Number(b.produto_id) || 0;
    const acao = produtoId ? `openItemModal(${produtoId})` : (categoria ? `verMaisCat('${categoria.replace(/'/g,"\\'")}')` : '');
    const bg = b.image_url ? `background-image:url('${b.image_url}')` : '';
    return `<div class="promo-banner-slide${i===0?' active':''}" style="${bg}" data-i="${i}">
      <div class="promo-banner-overlay"></div>
      <div class="promo-banner-content">
        <div class="promo-banner-title">${titulo}${destaque ? ` <span class="promo-banner-destaque">${destaque}</span>` : ''}</div>
        ${subtitulo ? `<div class="promo-banner-sub">${subtitulo}</div>` : ''}
        <button type="button" class="promo-banner-btn" onclick="${acao}">${ctaTexto}</button>
      </div>
      ${selo ? `<div class="promo-banner-selo">${selo}</div>` : ''}
    </div>`;
  }).join('');
  const dotsHtml = lista.length > 1
    ? `<div class="promo-banner-dots">${lista.map((_,i)=>`<span class="promo-banner-dot${i===0?' on':''}" data-i="${i}"></span>`).join('')}</div>`
    : '';
  wrap.innerHTML = slidesHtml + dotsHtml;
  wrap.classList.add('show');

  if (lista.length > 1) {
    let idx = 0;
    _promoBannerTimer = setInterval(() => {
      idx = (idx + 1) % lista.length;
      wrap.querySelectorAll('.promo-banner-slide').forEach(el => el.classList.toggle('active', Number(el.dataset.i) === idx));
      wrap.querySelectorAll('.promo-banner-dot').forEach(el => el.classList.toggle('on', Number(el.dataset.i) === idx));
    }, 4000);
  }
}

// Mostra pedido mínimo e endereço no hero após carregar store_config
function applyDeliveryInfo() {
  // Pedido mínimo — badge no hero
  if (_pedidoMinimo > 0) {
    const el = document.getElementById('hero-minimo');
    const badge = document.getElementById('badge-minimo');
    const sep = document.getElementById('sep-aval');
    if (el) el.textContent = fmt(_pedidoMinimo);
    if (badge) badge.style.display = '';
    if (sep) sep.style.display = '';
  }

  // Pedido mínimo — barra no carrinho (aba delivery é o padrão)
  if (_pedidoMinimoAplica(deliveryType)) _pedidoMinimoBarra(deliveryType);

  // Endereço do estabelecimento — inline elegante
  if (_storeAddress) {
    const bar = document.getElementById('hero-address-bar');
    const txt = document.getElementById('hero-address-txt');
    if (bar) bar.classList.add('show');
    if (txt) txt.textContent = _storeAddress;
  }
}

// ══════════════════════════════════════════
//  STATUS
// ══════════════════════════════════════════
function _storeOpenAtivo(store_open) {
  if (store_open === false || store_open === 0) return false;
  if (typeof store_open === 'string') {
    const v = store_open.trim().toLowerCase();
    if (v === 'false' || v === '0' || v === 'fechado') return false;
  }
  return true;
}

function _parseHorariosConfig(horarios) {
  if (!horarios) return null;
  if (typeof horarios === 'object') return horarios;
  try {
    const parsed = JSON.parse(horarios);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch(e) {
    return null;
  }
}

function _horarioAtivo(cfg) {
  if (!cfg) return false;
  if (cfg.ativo === true || cfg.ativo === 1) return true;
  if (typeof cfg.ativo === 'string') {
    const v = cfg.ativo.trim().toLowerCase();
    return v === 'true' || v === '1' || v === 'sim';
  }
  return false;
}

function _horaParaMinutos(valor) {
  const raw = String(valor || '').trim().toLowerCase().replace(/\s+/g, '');
  const match = raw.match(/^(\d{1,2})(?:(?::|h)(\d{1,2}))?h?$/);
  if (!match) return null;
  const h = parseInt(match[1], 10);
  const m = match[2] === undefined ? 0 : parseInt(match[2], 10);
  if (h === 24 && m === 0) return 1440;
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

// Normaliza o cfg de um dia para uma lista de janelas [{abertura,fechamento}].
// Suporta o formato novo (cfg.janelas = [...]) e o formato antigo, de
// compatibilidade (cfg.abertura/cfg.fechamento direto no dia — 1 janela só).
function _cpJanelasDia(cfg) {
  if (!cfg) return [];
  if (Array.isArray(cfg.janelas) && cfg.janelas.length) return cfg.janelas;
  if (cfg.abertura || cfg.fechamento) return [{ abertura: cfg.abertura, fechamento: cfg.fechamento }];
  return [];
}

function _horarioAbertoNoMinuto(cfg, minutoAtual, usandoDiaAnterior) {
  if (!_horarioAtivo(cfg)) return false;
  const janelas = _cpJanelasDia(cfg);
  if (!janelas.length) return false;
  return janelas.some(j => {
    const abertura = _horaParaMinutos(j.abertura) ?? 0;
    const fechamento = _horaParaMinutos(j.fechamento) ?? 1439;
    if (abertura === fechamento) return true;
    if (fechamento > abertura) {
      return !usandoDiaAnterior && minutoAtual >= abertura && minutoAtual < fechamento;
    }
    return usandoDiaAnterior ? minutoAtual < fechamento : minutoAtual >= abertura;
  });
}

// ── Hora de agora no horário de Brasília ──
// Os horários da loja são de Brasília. Antes a conta usava o relógio e o fuso
// do aparelho do cliente: um tablet com fuso errado (muito comum em tablet
// novo, que vem com o fuso da China ou UTC) ou com o relógio atrasado via a
// loja "fechada" com ela aberta. Agora a conta é sempre em Brasília, e quem
// quiser pode corrigir o relógio pelo do servidor em window._efRelogioOffset
// (milissegundos a somar; o tablet da loja faz isso).
function _agoraMs() {
  const off = Number(window._efRelogioOffset) || 0;
  return Date.now() + (Math.abs(off) < 7 * 864e5 ? off : 0);
}
function _agoraLojaBR() {
  const p = {};
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', second:'2-digit', hour12:false })
      .formatToParts(new Date(_agoraMs())).forEach(x => { if (x.type !== 'literal') p[x.type] = x.value; });
  } catch (e) {
    const d = new Date(_agoraMs());
    return { dia: d.getDay(), min: d.getHours() * 60 + d.getMinutes(), seg: d.getSeconds(), ymd: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` };
  }
  const hora = p.hour === '24' ? 0 : +p.hour;
  return { dia: new Date(Date.UTC(+p.year, +p.month - 1, +p.day)).getUTCDay(), min: hora * 60 + (+p.minute), seg: +p.second || 0, ymd: `${p.year}-${p.month}-${p.day}` };
}

// ── Recesso (fechamento programado) ──────────────────────────────────
// O gestor programa em Cardápio público: de um dia até outro a loja não abre.
// recesso_config = { ativo, inicio, fim, msg, agendar } — datas 'AAAA-MM-DD'
// em Brasília, as duas fechadas. Mesma regra do servidor (_recessoLer etc.).
let _recessoCfg = null;
let _recessoAvisado = false;
function _recessoAplicar(raw) {
  let c = raw;
  if (typeof c === 'string') { try { c = JSON.parse(c); } catch(e) { c = null; } }
  const ymd = /^\d{4}-\d{2}-\d{2}$/;
  const vale = c && typeof c === 'object' && (c.ativo === true || c.ativo === 1) && ymd.test(c.inicio || '') && ymd.test(c.fim || '') && c.fim >= c.inicio;
  _recessoCfg = vale ? { inicio: c.inicio, fim: c.fim, msg: String(c.msg || '').trim(), agendar: c.agendar === true || c.agendar === 1 } : null;
}
function _recessoNoDia(ymd) { return !!_recessoCfg && ymd >= _recessoCfg.inicio && ymd <= _recessoCfg.fim; }
function _recessoYmdMais(ymd, n) { return new Date(Date.parse(ymd + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10); }
function _recessoCurto(ymd) { return ymd.slice(8, 10) + '/' + ymd.slice(5, 7); }
// A loja não liberou agendar para depois da volta: até o fim do recesso, esses dias não aparecem
function _recessoBarraDepois(ymd) { return !!_recessoCfg && !_recessoCfg.agendar && _agoraLojaBR().ymd <= _recessoCfg.fim && ymd > _recessoCfg.fim; }
// Fechada agora por causa do recesso
function _recessoAgora() { return !!_recessoCfg && !_lojaAberta && _recessoNoDia(_agoraLojaBR().ymd); }

function isLojaAberta(horarios, store_open) {
  if (!_storeOpenAtivo(store_open)) return false;
  const h = _parseHorariosConfig(horarios);
  const _br = _agoraLojaBR();
  const recHoje = _recessoNoDia(_br.ymd);
  if (!h || !Object.keys(h).length) return !recHoje;

  const dias = ['dom','seg','ter','qua','qui','sex','sab'];
  const idxHoje = _br.dia;
  const minutoAtual = _br.min;

  return (!recHoje && _horarioAbertoNoMinuto(h[dias[idxHoje]], minutoAtual, false))
      || (!_recessoNoDia(_recessoYmdMais(_br.ymd, -1)) && _horarioAbertoNoMinuto(h[dias[(idxHoje + 6) % 7]], minutoAtual, true));
}

let _cachedHorarios = null;
let _cachedStoreOpen = undefined;

// ── Próximo horário de abertura (usado no modal de loja fechada) ──
// Varre hoje + próximos 7 dias procurando a primeira janela que ainda vai
// abrir. Retorna { data: Date, label: 'hoje às 18:00' | 'amanhã às 08:00' |
// 'segunda às 08:00' } ou null se não achar nada configurado (nesse caso o
// modal só fala "fechada no momento", sem prometer um horário).
function _calcularProximaAbertura() {
  const h = _cachedHorarios;
  const dias = ['dom','seg','ter','qua','qui','sex','sab'];
  const nomesDia = { dom:'domingo', seg:'segunda', ter:'terça', qua:'quarta', qui:'quinta', sex:'sexta', sab:'sábado' };
  const _br = _agoraLojaBR();
  const minutoAtual = _br.min;
  if (!h || !Object.keys(h).length) {
    // Sem horário cadastrado, só dá para dizer quando volta do recesso
    if (!_recessoNoDia(_br.ymd)) return null;
    const volta = _recessoYmdMais(_recessoCfg.fim, 1);
    return { data: new Date(volta + 'T09:00:00-03:00'), label: `${nomesDia[dias[new Date(volta + 'T12:00:00Z').getUTCDay()]]}, ${_recessoCurto(volta)}` };
  }

  let limite = 7, pulouRecesso = false;
  for (let offset = 0; offset <= limite; offset++) {
    const idxDia = (_br.dia + offset) % 7;
    const ymdDia = _recessoYmdMais(_br.ymd, offset);
    // Dia de recesso não abre: pula para depois da volta e procura a partir dali
    if (_recessoNoDia(ymdDia)) {
      pulouRecesso = true;
      offset = Math.round((Date.parse(_recessoCfg.fim) - Date.parse(_br.ymd)) / 864e5);
      limite = offset + 7;
      continue;
    }
    const cfgDia = h[dias[idxDia]];
    if (!_horarioAtivo(cfgDia)) continue;
    const janelas = _cpJanelasDia(cfgDia).slice().sort((a, b) => (_horaParaMinutos(a.abertura) ?? 0) - (_horaParaMinutos(b.abertura) ?? 0));
    for (const j of janelas) {
      const aberturaMin = _horaParaMinutos(j.abertura);
      if (aberturaMin === null) continue;
      // No dia de hoje (offset 0), só conta se a abertura ainda não passou
      if (offset === 0 && aberturaMin <= minutoAtual) continue;
      // Instante certo da abertura (em Brasília), seja qual for o fuso do aparelho
      const data = new Date(_agoraMs() + ((offset * 1440 + aberturaMin - minutoAtual) * 60 - _br.seg) * 1000);
      data.setMilliseconds(0);
      const horaTxt = String(Math.floor(aberturaMin / 60)).padStart(2, '0') + ':' + String(aberturaMin % 60).padStart(2, '0');
      let label;
      if (pulouRecesso) label = `${nomesDia[dias[idxDia]]}, ${_recessoCurto(ymdDia)}, às ${horaTxt}`;
      else if (offset === 0) label = `hoje às ${horaTxt}`;
      else if (offset === 1) label = `amanhã às ${horaTxt}`;
      else label = `${nomesDia[dias[idxDia]]} às ${horaTxt}`;
      return { data, label, ymd: ymdDia };
    }
  }
  return null;
}

// ── Modal "loja fechada / agendar pedido" ──────────────────────────────
function abrirModalAgendamento() {
  const ov = document.getElementById('agendamento-overlay');
  if (!ov) return;
  const proxima = _calcularProximaAbertura();
  const txtEl = document.getElementById('agnd-proxima-abertura');
  if (txtEl) {
    txtEl.textContent = proxima
      ? `Abrimos ${proxima.label}.`
      : 'Ainda não temos um horário certo pra reabrir — mas você já pode deixar seu pedido garantido.';
  }
  ov.style.display = 'flex';
}

function fecharModalAgendamento() {
  const ov = document.getElementById('agendamento-overlay');
  if (ov) ov.style.display = 'none';
}

function confirmarAgendamento() {
  // Loja com escolha de horário: o cliente escolhe o dia e a hora no carrinho
  if (_agEscolhaAtiva()) {
    fecharModalAgendamento();
    _agModo = 'agendar';
    agRender();
    applyStatus();
    try {
      if (typeof toast === 'function') toast('ok', _pedidoAgendadoPara
        ? 'Combinado! Escolha o dia e o horário no carrinho.'
        : 'No momento não há horários disponíveis para agendar.');
    } catch(e) {}
    return;
  }
  const proxima = _calcularProximaAbertura();
  _pedidoAgendadoPara = proxima ? proxima.data : new Date();
  fecharModalAgendamento();
  applyStatus(); // recalcula o botão de confirmar com _pedidoAgendadoPara já setado
  try {
    const proxTxt = proxima ? proxima.label : 'assim que abrirmos';
    if (typeof toast === 'function') toast('ok', `Combinado! Monte seu pedido — vamos prepará-lo para ${proxTxt}.`);
  } catch(e) {}
}

// ══════════════════════════════════════════
//  AGENDAMENTO COM HORÁRIO ESCOLHIDO
// ══════════════════════════════════════════
// Liga pelo gestor (Configurações do cardápio). O cliente escolhe o dia e o
// horário em que quer receber ou retirar; só aparecem horários em que a loja
// está aberta, respeitando a antecedência mínima e o limite de dias. Tudo é
// calculado no horário de Brasília, igual à validação do servidor.
function _agAplicarConfig(raw) {
  let c = raw;
  if (typeof c === 'string') { try { c = JSON.parse(c); } catch(e) { c = null; } }
  c = (c && typeof c === 'object') ? c : {};
  const n = (v, d) => (v === undefined || v === null || v === '' || !isFinite(+v)) ? d : +v;
  _agendamentoCfg = {
    escolher_horario: c.escolher_horario === true || c.escolher_horario === 1,
    dias: Math.max(0, Math.min(30, Math.round(n(c.dias, 2)))),
    antecedencia: Math.max(0, Math.round(n(c.antecedencia, 60))),
    intervalo: [15, 30, 60].includes(+c.intervalo) ? +c.intervalo : 30,
  };
  if (!_agendamentoCfg.escolher_horario) { _agModo = 'asap'; _agDiaSel = ''; _agHoraIso = ''; }
}

function _agEscolhaAtiva() {
  if (_recessoAgora() && !_recessoCfg.agendar) return false;
  return typeof _agendamentoCfg !== 'undefined' && !!_agendamentoCfg.escolher_horario && deliveryType !== 'mesa';
}

// Data/hora de agora em Brasília: { y, m, d, min }
function _agAgoraBR() {
  const p = {};
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hour12:false })
    .formatToParts(new Date(_agoraMs())).forEach(x => { if (x.type !== 'literal') p[x.type] = x.value; });
  const h = p.hour === '24' ? 0 : +p.hour;
  return { y: +p.year, m: +p.month, d: +p.day, min: h * 60 + (+p.minute) };
}

const _agPad2 = n => String(n).padStart(2, '0');
const _agHoraTxt = min => _agPad2(Math.floor(min / 60)) + ':' + _agPad2(min % 60);

// Lista de dias com os horários disponíveis:
// [{ dia:'AAAA-MM-DD', rotulo:'Hoje', horarios:[{ iso, txt }] }]
function _agGerarDias() {
  const cfg = _agendamentoCfg;
  const step = cfg.intervalo || 30;
  const agora = _agAgoraBR();
  const limite = agora.min + (cfg.antecedencia || 0); // em minutos a partir de hoje 00:00
  const h = _cachedHorarios && Object.keys(_cachedHorarios).length ? _cachedHorarios : null;
  const dias = ['dom','seg','ter','qua','qui','sex','sab'];
  const nomes = ['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'];
  const out = [];
  // Durante o recesso (com agendamento liberado) o limite de dias conta da volta
  const hojeYmd = agora.y + '-' + _agPad2(agora.m) + '-' + _agPad2(agora.d);
  const ateDia = _recessoNoDia(hojeYmd) && _recessoCfg.agendar
    ? Math.round((Date.parse(_recessoCfg.fim) - Date.parse(hojeYmd)) / 864e5) + Math.max(1, cfg.dias) : cfg.dias;
  for (let off = 0; off <= ateDia; off++) {
    const dt = new Date(Date.UTC(agora.y, agora.m - 1, agora.d + off));
    const dow = dt.getUTCDay();
    const ymdOff = dt.toISOString().slice(0, 10);
    if (_recessoBarraDepois(ymdOff)) break;
    const recDia = _recessoNoDia(ymdOff), recOntem = _recessoNoDia(_recessoYmdMais(ymdOff, -1));
    const faixas = []; // [inicio, fim) em minutos deste dia
    if (!h) { if (!recDia) faixas.push([0, 1440]); }
    else {
      const cfgDia = h[dias[dow]];
      if (!recDia && _horarioAtivo(cfgDia)) {
        _cpJanelasDia(cfgDia).forEach(j => {
          const a = _horaParaMinutos(j.abertura) ?? 0, f = _horaParaMinutos(j.fechamento) ?? 1439;
          if (a === f) faixas.push([0, 1440]);
          else if (f > a) faixas.push([a, f]);
          else faixas.push([a, 1440]); // vira a meia-noite: o resto entra no dia seguinte
        });
      }
      // Janela do dia anterior que passou da meia-noite
      const cfgOntem = h[dias[(dow + 6) % 7]];
      if (!recOntem && _horarioAtivo(cfgOntem)) {
        _cpJanelasDia(cfgOntem).forEach(j => {
          const a = _horaParaMinutos(j.abertura) ?? 0, f = _horaParaMinutos(j.fechamento) ?? 1439;
          if (f < a && f > 0) faixas.push([0, f]);
        });
      }
    }
    const mins = new Set();
    faixas.forEach(([a, f]) => {
      for (let t = Math.ceil(a / step) * step; t < f; t += step) {
        if (off * 1440 + t >= limite) mins.add(t);
      }
    });
    if (!mins.size) continue;
    const ymd = dt.getUTCFullYear() + '-' + _agPad2(dt.getUTCMonth() + 1) + '-' + _agPad2(dt.getUTCDate());
    const rotulo = off === 0 ? 'Hoje' : off === 1 ? 'Amanhã' : nomes[dow] + ', ' + _agPad2(dt.getUTCDate()) + '/' + _agPad2(dt.getUTCMonth() + 1);
    const horarios = [...mins].sort((x, y) => x - y).map(t => ({ iso: ymd + 'T' + _agHoraTxt(t) + ':00-03:00', txt: _agHoraTxt(t) }));
    out.push({ dia: ymd, rotulo, horarios });
  }
  return out;
}

function _agRotuloIso(iso) {
  const d = _agGerarDias().find(x => iso && iso.startsWith(x.dia));
  const hora = iso ? iso.slice(11, 16) : '';
  if (!d) return hora;
  return d.rotulo.toLowerCase() + ' às ' + hora;
}

// Desenha o bloco "Quando?" no carrinho e mantém _pedidoAgendadoPara em dia
function agRender() {
  const box = document.getElementById('agnd-horario-block');
  const ativo = _agEscolhaAtiva();
  if (!box) {
    if (!ativo && typeof _agHoraIso !== 'undefined' && _agHoraIso) { _agHoraIso = ''; _pedidoAgendadoPara = null; }
    return;
  }
  if (!ativo) {
    box.style.display = 'none';
    if (_agHoraIso) { _agHoraIso = ''; _agModo = 'asap'; _pedidoAgendadoPara = null; }
    return;
  }
  box.style.display = '';
  const titulo = document.getElementById('agh-titulo');
  if (titulo) titulo.textContent = deliveryType === 'retirada' ? 'Quando você vai retirar?' : 'Quando você quer receber?';

  const dias = _agGerarDias();
  const btnAsap = document.getElementById('agh-asap');
  // Loja fechada: só dá pra agendar
  if (!_lojaAberta) _agModo = 'agendar';
  if (btnAsap) btnAsap.style.display = _lojaAberta ? '' : 'none';
  document.getElementById('agh-modos')?.classList.toggle('so-agendar', !_lojaAberta);
  document.getElementById('agh-asap')?.classList.toggle('on', _agModo === 'asap');
  document.getElementById('agh-agendar')?.classList.toggle('on', _agModo === 'agendar');

  const escolha = document.getElementById('agh-escolha');
  const vazio = document.getElementById('agh-vazio');
  if (_agModo !== 'agendar') {
    if (escolha) escolha.style.display = 'none';
    if (vazio) vazio.style.display = 'none';
    _agHoraIso = ''; _pedidoAgendadoPara = null;
    return;
  }
  if (!dias.length) {
    if (escolha) escolha.style.display = 'none';
    if (vazio) vazio.style.display = '';
    _agHoraIso = ''; _pedidoAgendadoPara = null;
    return;
  }
  if (vazio) vazio.style.display = 'none';
  if (escolha) escolha.style.display = '';

  // Mantém a escolha se ainda existir; senão, cai no primeiro horário possível
  let dia = dias.find(d => d.dia === _agDiaSel) || dias[0];
  _agDiaSel = dia.dia;
  if (!dia.horarios.some(x => x.iso === _agHoraIso)) _agHoraIso = dia.horarios[0].iso;
  _pedidoAgendadoPara = new Date(_agHoraIso);

  const diasEl = document.getElementById('agh-dias');
  if (diasEl) diasEl.innerHTML = dias.map(d =>
    `<button type="button" class="agh-dia${d.dia === _agDiaSel ? ' on' : ''}" onclick="agEscolherDia('${d.dia}')">${d.rotulo}</button>`).join('');
  const sel = document.getElementById('agh-hora');
  if (sel) sel.innerHTML = dia.horarios.map(x => `<option value="${x.iso}"${x.iso === _agHoraIso ? ' selected' : ''}>${x.txt}</option>`).join('');
  const resumo = document.getElementById('agh-resumo');
  if (resumo) resumo.textContent = (deliveryType === 'retirada' ? 'Pronto para retirar ' : 'Entrega ') + _agRotuloIso(_agHoraIso) + '.';
}

function agEscolherModo(modo) {
  _agModo = (modo === 'agendar' || !_lojaAberta) ? 'agendar' : 'asap';
  agRender();
  applyStatus();
}
function agEscolherDia(dia) {
  _agDiaSel = dia; _agHoraIso = '';
  agRender();
  applyStatus();
}
function agEscolherHora(iso) {
  _agHoraIso = iso;
  agRender();
  applyStatus();
}

// Antes de enviar: confirma que o horário escolhido ainda está disponível
function agValidarAntesDeEnviar() {
  if (!_agEscolhaAtiva() || _agModo !== 'agendar') return true;
  const escolhido = _agHoraIso;
  const ok = !!escolhido && _agGerarDias().some(d => d.horarios.some(x => x.iso === escolhido));
  if (!ok) {
    agRender();
    try { toast('⚠️', escolhido ? 'Esse horário não está mais disponível. Escolha outro.' : 'Escolha o dia e o horário do agendamento.'); } catch(e) {}
    return false;
  }
  return true;
}

// ── Modal info da loja ────────────────────────────────
function openStoreInfoModal() {
  const ov = document.getElementById('store-info-overlay');
  if (!ov) return;

  // Nome e descrição
  document.getElementById('sinfo-name').textContent = document.getElementById('hero-name')?.textContent || '';
  document.getElementById('sinfo-desc').textContent = document.getElementById('hero-desc')?.textContent || '';

  // Endereço
  const addrRow = document.getElementById('sinfo-addr-row');
  if (_storeAddress) {
    document.getElementById('sinfo-addr').textContent = _storeAddress;
    addrRow.style.display = 'flex';
  } else {
    addrRow.style.display = 'none';
  }

  // Tempo de entrega
  const tempoTxt = document.getElementById('hero-tempo')?.textContent || '';
  const tempoRow = document.getElementById('sinfo-tempo-row');
  if (tempoTxt) {
    document.getElementById('sinfo-tempo').textContent = tempoTxt;
    tempoRow.style.display = 'flex';
  } else {
    tempoRow.style.display = 'none';
  }

  // Horários
  const diasNome = { dom:'Domingo', seg:'Segunda-feira', ter:'Terça-feira', qua:'Quarta-feira', qui:'Quinta-feira', sex:'Sexta-feira', sab:'Sábado' };
  const ordem    = ['seg','ter','qua','qui','sex','sab','dom'];
  const hoje     = ['dom','seg','ter','qua','qui','sex','sab'][_agoraLojaBR().dia];
  const h        = _cachedHorarios || {};

  const rows = ordem.map(d => {
    const cfg    = h[d] || {};
    const isHoje = d === hoje;
    const aberto = _horarioAtivo(cfg);
    const janelas = _cpJanelasDia(cfg);
    const horarioTxt = janelas.length
      ? janelas.map(j => `${j.abertura||'?'} – ${j.fechamento||'?'}`).join(', ')
      : '?';
    const badge  = isHoje ? `<span style="font-size:10px;background:var(--accent);color:#fff;border-radius:4px;padding:1px 6px;margin-left:6px;font-weight:700">hoje</span>` : '';
    return `<div style="display:flex;justify-content:space-between;align-items:center;padding:10px 2px;border-bottom:1px solid var(--border)">
      <span style="font-size:13.5px;font-weight:${isHoje?'700':'500'};color:var(--text);display:flex;align-items:center">${diasNome[d]}${badge}</span>
      <span style="font-size:13.5px;font-weight:${isHoje?'700':'500'};color:${aberto?'var(--text)':'var(--muted)'};font-variant-numeric:tabular-nums">${aberto ? horarioTxt : 'Fechado'}</span>
    </div>`;
  }).join('');

  // Recesso programado (o de agora ou o que ainda vai começar)
  const aviRec = _recessoCfg && _recessoCfg.fim >= _agoraLojaBR().ymd
    ? `<div style="margin:4px 0 8px;padding:11px 13px;border-radius:10px;background:var(--s2);border:1px solid var(--border);font-size:13.5px;line-height:1.45;color:var(--text)"><b>${_recessoCfg.inicio === _recessoCfg.fim ? 'Fechado em ' + _recessoCurto(_recessoCfg.inicio) : 'De recesso de ' + _recessoCurto(_recessoCfg.inicio) + ' a ' + _recessoCurto(_recessoCfg.fim)}</b></div>` : '';
  document.getElementById('sinfo-horarios').innerHTML = aviRec + rows || '<div style="font-size:13px;color:var(--muted);padding:8px 0">Horários não cadastrados</div>';
  ov.style.display = 'flex';
}

function closeStoreInfoModal() {
  const ov = document.getElementById('store-info-overlay');
  if (ov) ov.style.display = 'none';
}

// ── Scroll spy: sincroniza aba ativa ao rolar ─────────
let _scrollSpyActive = false;
function initScrollSpy() {
  if (_scrollSpyActive) return; // só registra uma vez
  _scrollSpyActive = true;

  let ticking = false;
  window.addEventListener('scroll', () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => {
      const stickyH = (document.querySelector('.sticky-bar')?.offsetHeight || 56) + 8;
      const sections = document.querySelectorAll('#menu-wrap .section[data-cat]');
      let current = '';
      sections.forEach(s => {
        if (s.getBoundingClientRect().top <= stickyH) current = s.dataset.cat;
      });
      document.querySelectorAll('.cat-btn').forEach(b => {
        const isOn = b.dataset.key === current;
        if (isOn !== b.classList.contains('on')) {
          b.classList.toggle('on', isOn);
          if (isOn) b.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
        }
      });
      ticking = false;
    });
  }, { passive: true });
}

// Agendamento disponível pra loja fechada (gestor permite ou cliente escolhe horário)
function _agendamentoDisponivel() {
  if (_recessoCfg && !_lojaAberta && !_recessoCfg.agendar) { // de recesso só agenda se a loja liberou
    const prox = _calcularProximaAbertura();
    if (_recessoAgora() || (prox && prox.ymd && _recessoBarraDepois(prox.ymd))) return false;
  }
  const permitir = (typeof _permitirAgendamento !== 'undefined') ? _permitirAgendamento : false;
  const escolha = (typeof _agEscolhaAtiva === 'function') && _agEscolhaAtiva();
  return !!(permitir || escolha);
}

// Loja fechada e o cliente ainda não agendou: agenda agora (se o gestor
// permite). Devolve true quando dá pra seguir com o pedido.
function _agendarSePreciso() {
  if (_lojaAberta) return true;
  const ag = () => (typeof _pedidoAgendadoPara !== 'undefined') ? _pedidoAgendadoPara : null;
  if (ag()) return true;
  if (!_agendamentoDisponivel()) return false;
  confirmarAgendamento();
  return !!ag();
}

// Ação do aviso de status do topo: agenda (loja fechada) ou mostra horários
function heroStatusAcao() {
  const agendado = (typeof _pedidoAgendadoPara !== 'undefined') ? _pedidoAgendadoPara : null;
  if (!_lojaAberta && !agendado && _agendamentoDisponivel()) { confirmarAgendamento(); return; }
  openStoreInfoModal();
}

// Horário em que a janela aberta agora termina ("23:00"), ou '' se não houver
function _calcularFechamentoAtual() {
  const h = _cachedHorarios;
  if (!h || !Object.keys(h).length) return '';
  const dias = ['dom','seg','ter','qua','qui','sex','sab'];
  const _br = _agoraLojaBR();
  const min = _br.min;
  const fmtH = m => String(Math.floor((m % 1440) / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  const hoje = h[dias[_br.dia]], ontem = h[dias[(_br.dia + 6) % 7]];
  if (_horarioAtivo(hoje)) {
    for (const j of _cpJanelasDia(hoje)) {
      const ab = _horaParaMinutos(j.abertura) ?? 0, fe = _horaParaMinutos(j.fechamento) ?? 1439;
      if (ab === fe) return '';
      if (fe > ab && min >= ab && min < fe) return fmtH(fe);
      if (fe < ab && min >= ab) return fmtH(fe);
    }
  }
  if (_horarioAtivo(ontem)) {
    for (const j of _cpJanelasDia(ontem)) {
      const ab = _horaParaMinutos(j.abertura) ?? 0, fe = _horaParaMinutos(j.fechamento) ?? 1439;
      if (fe < ab && min < fe) return fmtH(fe);
    }
  }
  return '';
}

// ── Aviso de recesso ao entrar no cardápio ───────────────────────────
// Diz que a loja está de recesso e quando volta. O cliente fecha e continua
// vendo o cardápio normalmente. Aparece uma vez por visita.
function _recessoMostrarAviso() {
  if (_recessoAvisado || window._tabletModo || !_recessoAgora()) return;
  _recessoAvisado = true;
  const prox = _calcularProximaAbertura();
  const umDia = _recessoCfg.inicio === _recessoCfg.fim;
  const podeAgendar = _agendamentoDisponivel();
  const ov = document.createElement('div');
  ov.id = 'recesso-aviso';
  ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-labelledby', 'recesso-tit');
  ov.style.cssText = 'position:fixed;inset:0;z-index:9250;background:rgba(0,0,0,.6);display:flex;align-items:center;justify-content:center;padding:18px';
  ov.innerHTML = `
    <div style="position:relative;width:min(400px,100%);max-height:92vh;overflow:auto;background:var(--s1,#fff);border-radius:20px;box-shadow:0 24px 70px rgba(0,0,0,.4)">
      <img src="/recesso-cena.svg?v=1" alt="" style="display:block;width:100%;aspect-ratio:600/260;height:auto;border-radius:20px 20px 0 0">
      <button type="button" id="recesso-x" aria-label="Fechar aviso" style="position:absolute;right:10px;top:10px;width:36px;height:36px;border-radius:50%;border:none;background:rgba(9,20,48,.6);color:#fff;cursor:pointer;display:flex;align-items:center;justify-content:center"><svg viewBox="0 0 16 16" fill="none" width="14" height="14"><path d="M3 3l10 10M13 3L3 13" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button>
      <div style="padding:20px 22px 22px;text-align:center">
        <div id="recesso-tit" style="font-family:'Fraunces',serif;font-size:22px;font-weight:900;line-height:1.2;color:var(--text)">${umDia ? 'Hoje não vamos abrir' : 'Estamos de recesso'}</div>
        <div id="recesso-volta" style="font-size:15px;line-height:1.5;color:var(--text);margin-top:8px"></div>
        <div id="recesso-msg" style="font-size:14px;line-height:1.5;color:var(--muted);margin-top:8px;white-space:pre-wrap"></div>
        <button type="button" id="recesso-ok" class="agnd-btn-primary" style="width:100%;margin-top:18px">${podeAgendar ? 'Ver cardápio e agendar pedido' : 'Ver cardápio'}</button>
      </div>
    </div>`;
  ov.querySelector('#recesso-volta').textContent = prox ? `Voltamos ${prox.label}.` : `Fechado até ${_recessoCurto(_recessoCfg.fim)}.`;
  const m = ov.querySelector('#recesso-msg');
  if (_recessoCfg.msg) m.textContent = _recessoCfg.msg; else m.remove();
  const fecha = () => ov.remove();
  ov.addEventListener('click', e => { if (e.target === ov) fecha(); });
  ov.querySelector('#recesso-x').onclick = fecha;
  ov.querySelector('#recesso-ok').onclick = fecha;
  document.body.appendChild(ov);
}

function applyStatus(store_open, horarios, recesso) {
  if (recesso !== undefined) _recessoAplicar(recesso);
  if (horarios !== undefined) _cachedHorarios = _parseHorariosConfig(horarios);
  if (store_open !== undefined) _cachedStoreOpen = store_open;
  _lojaAberta = isLojaAberta(_cachedHorarios, _cachedStoreOpen);
  const _deRecesso = _recessoAgora();
  if (!_deRecesso) document.getElementById('recesso-aviso')?.remove(); // loja reabriu com a página aberta
  const dot  = document.getElementById('status-dot');
  const txt  = document.getElementById('status-txt');
  const badge= document.getElementById('status-badge');
  const btn  = document.getElementById('confirm-btn');
  if (dot)  { dot.style.background = ''; dot.classList.toggle('closed', !_lojaAberta); }
  if (badge) badge.classList.toggle('closed', !_lojaAberta);
  // Um único aviso de status no topo (antes eram 3: o "Fechado" vermelho,
  // o botão "Loja fechada, deixe seu pedido agendado" e a faixa "Esta loja
  // está fechada..."). As faixas antigas ficam sempre escondidas.
  ['closed-banner', 'closed-banner-lg'].forEach(id => {
    const el = document.getElementById(id);
    if (el) { el.style.display = 'none'; el.classList.remove('show'); }
  });
  const _agSeguro = (typeof _pedidoAgendadoPara !== 'undefined') ? _pedidoAgendadoPara : null;
  const _podeAgendar = !_lojaAberta && _agendamentoDisponivel();
  if (txt) {
    txt.textContent = _lojaAberta ? 'Aberto agora' : _deRecesso ? 'De recesso' : 'Fechado';
    txt.className = 'hero-meta-status ' + (_lojaAberta ? 'open' : 'closed');
  }
  const sub = document.getElementById('hero-status-sub');
  if (sub) {
    let t = '';
    if (_lojaAberta) {
      const fecha = _calcularFechamentoAtual();
      if (fecha) t = '· até ' + fecha;
    } else if (_agSeguro) {
      t = '· pedido agendado';
    } else {
      const prox = _calcularProximaAbertura();
      if (prox) t = (_deRecesso ? '· volta ' : '· abre ') + prox.label;
    }
    sub.textContent = t;
  }
  const statusBox = document.getElementById('hero-status-btn');
  const statusBtnTxt = document.getElementById('hero-status-btn-txt');
  if (statusBox) {
    statusBox.classList.toggle('closed', !_lojaAberta);
    statusBox.classList.toggle('can-schedule', _podeAgendar && !_agSeguro);
  }
  if (statusBtnTxt) statusBtnTxt.textContent = (_podeAgendar && !_agSeguro) ? 'Agendar pedido' : 'Horários';
  // Bloco "Quando?" do carrinho (agendamento com horário escolhido)
  try { if (typeof agRender === 'function') agRender(); } catch(e) {}
  if (btn) {
    // typeof-guard: se por acaso o cardapio-state.js estiver desatualizado
    // (arquivo antigo, sem essa variável ainda), acessar direto quebraria
    // TODO o carregamento do cardápio bem aqui — só quando a loja está
    // fechada (loja aberta nem chega a avaliar isso, por causa do &&).
    const _pedidoAgendadoSeguro = (typeof _pedidoAgendadoPara !== 'undefined') ? _pedidoAgendadoPara : null;
    const podeAgendado = !_lojaAberta && _pedidoAgendadoSeguro;
    // Loja aberta, mas o cliente escolheu um horário: o botão também avisa que é agendado
    const agendadoEscolhido = _lojaAberta && _pedidoAgendadoSeguro && typeof _agModo !== 'undefined' && _agModo === 'agendar';
    const precisaAgendar = !_lojaAberta && !podeAgendado && _agendamentoDisponivel();
    btn.disabled = (!_lojaAberta && !podeAgendado && !precisaAgendar) || cart.length === 0;
    if (precisaAgendar && cart.length) btn.innerHTML = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none"><path d="M8 4v4l2.5 2.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><circle cx="8" cy="8" r="6" stroke="currentColor" stroke-width="1.6"/></svg> Loja fechada · Agendar pedido';
    else if (!_lojaAberta && !podeAgendado) btn.innerHTML = _deRecesso ? 'Loja de recesso' : 'Loja fechada';
    else if (cart.length === 0) btn.innerHTML = podeAgendado ? 'Adicione itens para agendar' : 'Adicione itens ao carrinho';
    else if (podeAgendado || agendadoEscolhido) btn.innerHTML = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none"><path d="M8 4v4l2.5 2.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><circle cx="8" cy="8" r="6" stroke="currentColor" stroke-width="1.6"/></svg> Confirmar Pedido Agendado';
    else btn.innerHTML = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none"><path d="M3 8l3.5 3.5L13 4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg> Confirmar Pedido';
  }
  // O modal automático de "loja fechada, quer agendar?" saiu: agendar agora
  // é pelo botão do aviso de status no topo ou pelo botão do carrinho.
}

// ══════════════════════════════════════════
//  INIT
// ══════════════════════════════════════════
async function init() {
  clearSearchInput(); // Limpa antes de qualquer coisa
  document.getElementById('menu-wrap').innerHTML =
    '<div style="padding:60px 0;text-align:center"><div style="font-size:32px">⏳</div></div>';
  try {
    const info = await resolveTenant();
    if (!info) {
      document.getElementById('hero-name').textContent = 'Restaurante não encontrado';
      document.getElementById('menu-wrap').innerHTML =
        '<div class="empty-state"><div class="empty-state-icon"><svg width="32" height="32" viewBox="0 0 32 32" fill="none"><circle cx="16" cy="16" r="12" stroke="currentColor" stroke-width="1.8"/><path d="M10 16c0-3.3 2.7-6 6-6s6 2.7 6 6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M10 19h12" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></div><div class="empty-state-text">Verifique o link e tente novamente.</div></div>';
      hideSplash(); return;
    }
    _tenantId = info.id;
    try {
      window._tenantId = _tenantId;
      if (typeof efChatSetTenant === 'function') efChatSetTenant(_tenantId);
    } catch(e) {}
    _tenantPlano = (info.plano || 'pro').toLowerCase();
    // Sempre grava cardapio_session (chave dedicada, não conflita com gestor)
    sessionStorage.setItem('cardapio_session', JSON.stringify({ tenant_id: _tenantId, ts: Date.now() }));
    // Grava sys_session SOMENTE se não houver sessão de gestor/admin válida
    // (garante compatibilidade com versões antigas do api-client.js) — e
    // NUNCA quando este cardápio está rodando dentro do preview ao vivo
    // embutido no painel do gestor (iframe #cp-iframe em gestor.html).
    // Nesse iframe, sessionStorage é COMPARTILHADO com a aba do gestor
    // (mesma origem) — escrever aqui arriscava sobrescrever a sessão de
    // login do próprio gestor (perdendo token/nome/role) toda vez que o
    // preview recarregava, por exemplo depois de qualquer edição no
    // cardápio público. Isso derrubava o gestor silenciosamente (401 nas
    // chamadas seguintes) até ele sair e entrar de novo.
    const _dentroDeIframe = (function () {
      try { return window.self !== window.top; } catch (e) { return true; } // acesso bloqueado = trata como iframe, por segurança
    })();
    if (!_dentroDeIframe) {
      try {
        const _ex = JSON.parse(sessionStorage.getItem('sys_session') || 'null');
        if (!_ex || !(_ex.nome || _ex.role)) {
          sessionStorage.setItem('sys_session', JSON.stringify({ tenant_id: _tenantId, ts: Date.now() }));
        }
      } catch(e) {
        sessionStorage.setItem('sys_session', JSON.stringify({ tenant_id: _tenantId, ts: Date.now() }));
      }
    }
    applyBranding(info.branding, info.nome);

    const [itemsR, catsR, cuponsR, cfgR, pixCfgR] = await Promise.all([
      sb.from('menu_items').select('*').not('status','eq','pausado').order('sort_order', { nullsFirst: false }).order('id'),
      sb.from('categories').select('*').eq('ativo', true).order('sort_order'),
      sb.from('cupons').select('*').eq('ativo', true),
      sb.from('store_config').select('store_open,horarios_config,recesso_config,delivery_fee_config,store_whatsapp,order_num_offset,pedido_minimo,pedido_minimo_retirada,store_address,store_lat,store_lng,tipos_entrega,pickup_addresses,store_tempo_entrega,store_tempo_retirada,mostrar_indicacao_preparo,permitir_agendamento,promo_automatica,agendamento_config').single(),
      fetch('/api/pix/config', { headers: { 'x-tenant-id': _tenantId } }).then(r => r.ok ? r.json() : {}).catch(() => ({}))
    ]);

    allItems  = (itemsR.data  || []).map(x => ({
      ...x,
      id: Number(x.id),
      ingredients: (() => { try { return Array.isArray(x.ingredients) ? x.ingredients : JSON.parse(x.ingredients||'[]'); } catch(e){ return []; } })(),
      custom_groups: (() => { try { return Array.isArray(x.custom_groups) ? x.custom_groups : JSON.parse(x.custom_groups||'[]'); } catch(e){ return []; } })(),
      destaque: !!x.destaque
    }));
    allCats   = (catsR.data   || []);
    _cardapioTirarOcultos();
    // Cupom: filtra os expirados e sem usos disponíveis no client
    // (server-side há também rechecagem no /api/cupom/validar antes de fechar pedido)
    const _agoraISO = new Date().toISOString().slice(0, 19).replace('T', ' ');
    allCupons = (cuponsR.data || []).filter(c => {
      if (!c || c.ativo === false) return false;
      // expires_at: se vazio = sem validade; se preenchido, deve ser futuro
      if (c.expires_at && String(c.expires_at).trim() && String(c.expires_at) <= _agoraISO) return false;
      // uses_left: -1 = ilimitado; 0 ou menor = esgotado; >0 = ainda disponível
      if (c.uses_left !== undefined && c.uses_left !== null && c.uses_left !== -1 && parseInt(c.uses_left) <= 0) return false;
      return true;
    });
    // Faixa animada do cupom em destaque (acima das categorias)
    try { if (typeof renderCupomFaixa === 'function') renderCupomFaixa(); } catch (e) {}

    try {
      window._cardapioItems = allItems;
      window._cardapioCats = allCats;
      window._cardapioCupons = allCupons;
      if (typeof window.efChatRefreshNudges === 'function') window.efChatRefreshNudges();
    } catch(e) {}

    if (cfgR.data) {
      const c = cfgR.data;
      feeConfig     = c.delivery_fee_config || {};
      _feeConfigCarregado = true;
      promoAutomatica = c.promo_automatica || {};
      _pedidoMinimo = parseFloat(c.pedido_minimo) || 0;
      _pedidoMinimoRetirada = c.pedido_minimo_retirada === 1 || c.pedido_minimo_retirada === true || c.pedido_minimo_retirada === '1';
      _storeAddress = c.store_address || '';
      _storeLat     = parseFloat(c.store_lat) || null;
      _storeLng     = parseFloat(c.store_lng) || null;
      // Seção "Não sabe qual carne escolher?" — liga/desliga pelo gestor.
      // Sem essa coluna configurada ainda (null/undefined), mantém ligada
      // por padrão pra não sumir de quem nunca mexeu nessa opção.
      _mostrarIndicacaoPreparo = c.mostrar_indicacao_preparo !== 0 && c.mostrar_indicacao_preparo !== false;
      _permitirAgendamento = c.permitir_agendamento !== 0 && c.permitir_agendamento !== false;
      _agAplicarConfig(c.agendamento_config);
      // Só agora, com _permitirAgendamento já certo, aplica o status —
      // é ele quem decide se mostra o modal de loja fechada + agendamento.
      applyStatus(c.store_open, c.horarios_config, c.recesso_config || null);
      setTimeout(_recessoMostrarAviso, 500);
      _tiposEntrega = Array.isArray(c.tipos_entrega) ? c.tipos_entrega : ['delivery','retirada','mesa'];
      // Múltiplos endereços de retirada
      try {
        const pa = c.pickup_addresses;
        _pickupAddresses = pa ? (Array.isArray(pa) ? pa : JSON.parse(pa)) : [];
      } catch(e) { _pickupAddresses = []; }
      // Pausa rápida de delivery/retirada — remove a(s) modalidade(s)
      // pausada(s) dos tipos disponíveis. Considera prazo (se definido) e
      // quais modalidades o gestor escolheu pausar.
      const _pausaAtiva = (modalidade) => {
        if (!feeConfig?.delivery_pausado) return false;
        const modalidades = Array.isArray(feeConfig.delivery_pausado_modalidades) && feeConfig.delivery_pausado_modalidades.length
          ? feeConfig.delivery_pausado_modalidades : ['delivery'];
        if (!modalidades.includes(modalidade)) return false;
        if (feeConfig.delivery_pausado_ate) {
          const expira = new Date(feeConfig.delivery_pausado_ate);
          if (!isNaN(expira) && expira <= new Date()) return false;
        }
        return true;
      };
      const _pausaDelivery = _pausaAtiva('delivery');
      const _pausaRetirada = _pausaAtiva('retirada');
      if (_pausaDelivery) _tiposEntrega = _tiposEntrega.filter(t => t !== 'delivery');
      if (_pausaRetirada) _tiposEntrega = _tiposEntrega.filter(t => t !== 'retirada');

      if (_pausaDelivery || _pausaRetirada) {
        const nomesPausados = [_pausaDelivery ? 'delivery' : null, _pausaRetirada ? 'retirada' : null].filter(Boolean).join(' e ');
        const mensagemPausa = `⏸ ${nomesPausados.charAt(0).toUpperCase() + nomesPausados.slice(1)} temporariamente pausado${_pausaDelivery && _pausaRetirada ? 's' : ''} no momento.`;

        // Aviso fixo no topo (sempre visível enquanto navega o cardápio)
        try {
          const banner = document.getElementById('delivery-pausado-banner');
          if (!banner) {
            const div = document.createElement('div');
            div.id = 'delivery-pausado-banner';
            div.style.cssText = 'position:sticky;top:0;z-index:90;background:rgba(245,158,11,.95);color:#fff;text-align:center;padding:8px 12px;font-size:12.5px;font-weight:700;box-shadow:0 2px 8px rgba(0,0,0,.15)';
            div.textContent = mensagemPausa;
            document.body.insertBefore(div, document.body.firstChild);
          } else {
            banner.textContent = mensagemPausa;
            banner.style.display = '';
          }
        } catch (e) {}

        // Popup uma vez por visita — reforça o aviso pra quem abre o
        // cardápio direto num item (link compartilhado), sem passar pela
        // tela inicial onde o banner já chama atenção.
        try {
          const _chaveSessao = 'pausaPopupMostrado_' + (feeConfig.delivery_pausado_ate || 'indef');
          if (!sessionStorage.getItem(_chaveSessao) && !document.getElementById('delivery-pausado-popup')) {
            const overlay = document.createElement('div');
            overlay.id = 'delivery-pausado-popup';
            overlay.style.cssText = 'position:fixed;inset:0;z-index:9990;display:flex;align-items:center;justify-content:center;padding:20px;background:rgba(15,23,42,.55);backdrop-filter:blur(3px)';
            overlay.innerHTML = `
              <div style="max-width:340px;width:100%;background:#fff;border-radius:18px;padding:26px 22px;text-align:center;box-shadow:0 24px 60px rgba(0,0,0,.3)">
                <div style="font-size:38px;margin-bottom:10px">⏸️</div>
                <div style="font-size:16px;font-weight:800;color:#1f2937;margin-bottom:8px">Atenção</div>
                <div style="font-size:13.5px;color:#4b5563;line-height:1.5;margin-bottom:20px">${mensagemPausa}</div>
                <button onclick="document.getElementById('delivery-pausado-popup')?.remove()" style="width:100%;padding:12px;border:none;border-radius:12px;background:#111827;color:#fff;font-weight:700;font-size:14px;cursor:pointer">Entendi</button>
              </div>`;
            document.body.appendChild(overlay);
            overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });
            sessionStorage.setItem(_chaveSessao, '1');
          }
        } catch (e) {}
      } else {
        const banner = document.getElementById('delivery-pausado-banner');
        if (banner) banner.style.display = 'none';
      }
      try {
        const segR = await fetch('/api/tenant-segmento', { headers: { 'x-tenant-id': _tenantId } });
        if (segR.ok) {
          const segD = await segR.json();
          if (segD.segmento === 'acougue') {
            _segmento = 'acougue';
            _tiposEntrega = _tiposEntrega.filter(t => t !== 'mesa');
            document.body.setAttribute('data-segmento','acougue');
            // applyStatus já rodou antes do segmento ser conhecido (linha acima),
            // então o banner "Esta loja está fechada..." pode ter ficado visível
            // por engano no açougue (que já mostra o status no cartão da loja).
            // Reaplica agora que _segmento está definido, sem refazer a request.
            applyStatus();
          }
        }
      } catch(e) {}
      // Sincroniza offset de numeração com o gestor
      _orderNumOffset = parseInt(c.order_num_offset) || 0;
      // Fallback: se não veio pelo branding, pega do store_config direto
      if (!_waNumero && c.store_whatsapp) {
        _waNumero = c.store_whatsapp.replace(/\D/g, '');
        if (_waNumero.length <= 11) _waNumero = '55' + _waNumero;
      }
    }

    // A configuração da loja não chegou (internet fraca ou servidor ocupado):
    // tenta de novo por trás. Sem isso, na hora de finalizar, o cliente via
    // "a taxa de entrega ainda não foi configurada pela loja" por engano.
    if (!cfgR.data) _recarregarConfigEntrega();

    // _pixAtivoGestor decide se o fluxo tenta gerar QR online (vs cair pro PIX
    // manual). Cai pro "MP configurado" (tenant OU global) SÓ quando o gestor
    // nunca mexeu no toggle (pix_ativo_definido === false) — ou seja, nunca
    // escolheu explicitamente "Manual". Se ele escolheu Manual de propósito
    // (pix_ativo === false, salvo por togglePixOnline), isso é respeitado
    // sempre, mesmo com uma conta MP global disponível na plataforma.
    _aplicarPixCfg(pixCfgR);

    // Cartão online (cartao_mp) bloqueado no cardápio — fica só cartão na entrega.
    // (bloco de ativação do cartão online desabilitado propositalmente)

    buildCats();
    buildCategoriaShowcase();
    renderPreparoFilterSection();
    renderMenu();
    subscribeRealtime();
    loadCustomerSession();
    if (typeof loadFavoritos === 'function') loadFavoritos();
    if (typeof loadRepeatOrderBanner === 'function') loadRepeatOrderBanner();
    setupPlanFeatures();
    applyTiposEntrega();
    applyDeliveryInfo();
    if (typeof restoreCartDraft === 'function') restoreCartDraft();
    setInterval(() => applyStatus(undefined, undefined), 60000);
    // ── Polling de adicionais esgotados (defesa contra realtime indisponível) ──
    // A cada 30s recarrega a lista. Se mudou e o modal está aberto, re-renderiza.
    setInterval(async () => {
      try {
        const before = JSON.stringify([..._addonsEsgotadosSet].sort());
        await loadAddonsEsgotados();
        const after = JSON.stringify([..._addonsEsgotadosSet].sort());
        if (before === after) return; // sem mudança, nada a fazer
        const modal = document.getElementById('item-modal-bg');
        if (modal && modal.classList.contains('on') && _imItemId != null) {
          const item = allItems.find(x => x.id === _imItemId);
          if (item && typeof _renderImGruposNow === 'function') _renderImGruposNow(item);
        }
      } catch(e) {}
    }, 30000);
  } catch(e) {
    console.error(e);
    document.getElementById('menu-wrap').innerHTML =
      '<div class="empty-state"><div class="empty-state-icon"><svg width="32" height="32" viewBox="0 0 32 32" fill="none"><path d="M16 4L2 28h28L16 4z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M16 14v6M16 23v1" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></div><div class="empty-state-text">Erro ao carregar o cardápio.</div></div>';
  }
  hideSplash();
  _abrirProdutoDoLink();
}

// Link com &produto=ID (o botão "Ver no cardápio" dos destaques mandados
// pelo WhatsApp): abre o produto direto, pronto para escolher e adicionar.
// Depois tira o parâmetro do endereço, para não reabrir ao recarregar.
function _abrirProdutoDoLink() {
  try {
    const u = new URL(location.href);
    const id = u.searchParams.get('produto');
    if (!id) return;
    u.searchParams.delete('produto');
    try { history.replaceState(history.state, '', u.pathname + (u.search || '') + u.hash); } catch (e) {}
    const item = (allItems || []).find(x => String(x.id) === String(id));
    if (!item || typeof openItemModal !== 'function') return;
    setTimeout(() => { try { openItemModal(item.id); } catch (e) {} }, 450);
  } catch (e) {}
}

function hideSplash() {
  setTimeout(() => document.getElementById('splash').classList.add('out'), 300);
}

// Limpa campo de busca — o Chrome ignora autocomplete="off" e preenche com dados salvos
// Esta função garante que o campo sempre inicie vazio
function clearSearchInput() {
  const el = document.getElementById('search-input');
  if (!el) return;
  el.value = '';
  el.setAttribute('readonly', '');
  // Remove readonly após um tick para permitir digitação normal
  requestAnimationFrame(() => {
    setTimeout(() => el.removeAttribute('readonly'), 200);
  });
}

// ══════════════════════════════════════════
//  PLAN FEATURES
// ══════════════════════════════════════════
function setupPlanFeatures() {
  // Botão rastrear em tempo real — sempre visível
  const tBtn = document.getElementById('success-tracker-btn');
  if (tBtn) tBtn.style.display = '';
}

// ══════════════════════════════════════════
//  REALTIME
// ══════════════════════════════════════════
// ── Aplica a config de PIX (chamada no load inicial e no resync em tempo real) ──
function _aplicarPixCfg(pixCfgR) {
  // Se já existe chave PIX manual salva e o gestor nunca ligou o online
  // de propósito (pix_ativo_gestor !== true), respeita a chave manual —
  // mesmo com MP configurado (conta global/tenant). Sem essa checagem,
  // tenant que configurou a chave manual mas nunca clicou no toggle
  // "Online"/"Manual" caía no fallback abaixo e gerava QR online mesmo assim.
  const _temChaveManual = !!(pixCfgR.pix_key_manual && String(pixCfgR.pix_key_manual).trim());
  _pixAtivoGestor    = pixCfgR.pix_ativo_gestor === true
                     || (pixCfgR.pix_ativo_definido !== true && pixCfgR.mp_configurado === true && !_temChaveManual);
  _pixKeyManual      = pixCfgR.pix_key_manual      || '';
  _pixKeyManualTipo  = pixCfgR.pix_key_manual_tipo  || 'aleatoria';
  _pixKeyManualBanco = pixCfgR.pix_key_manual_banco || '';

  // Mostra PIX se: pix_ativo OU chave manual OU conta MP configurada (tenant/global).
  // A última condição é defesa contra estado inconsistente: se MP está configurado
  // tecnicamente o PIX online deveria funcionar, mesmo que o toggle pix_ativo
  // esteja false por algum motivo.
  const podeMostrarPix = pixCfgR.pix_ativo === true
                      || !!_pixKeyManual
                      || pixCfgR.mp_configurado === true;
  const pixBtn = document.querySelector('[data-pay="pix"]');
  if (pixBtn) pixBtn.style.display = podeMostrarPix ? '' : 'none';
  // Taxa de serviço do Pix: aparece no resumo quando o cliente escolhe Pix
  const _txAntes = _taxaServicoPix;
  _taxaServicoPix = Math.max(0, parseFloat(pixCfgR.taxa_servico_pix) || 0);
  if (_txAntes !== _taxaServicoPix) { try { if (document.getElementById('totals-wrap')) renderTotals(); const _ctf = document.getElementById('cart-total-float'); if (_ctf) _ctf.textContent = fmt(displayTotal()); } catch (e) {} }
}

// ── Rebusca /api/pix/config e reaplica ─────────────────────────────────
// Sem isso, um cliente com o cardápio já aberto numa aba ficava com o
// estado antigo de _pixAtivoGestor em memória: se o gestor mudasse pra
// Manual DEPOIS que o cliente abriu a página, o pedido dele ainda tentava
// gerar QR Code online da conta global, porque o front nunca recarregava
// essa config sozinho. Chamada pelo listener de realtime do store_config.
let _pixResyncEmAndamento = false;
async function _resyncPixConfig() {
  if (_pixResyncEmAndamento || !_tenantId) return;
  _pixResyncEmAndamento = true;
  try {
    const r = await fetch('/api/pix/config', { headers: { 'x-tenant-id': _tenantId } });
    if (r.ok) _aplicarPixCfg(await r.json());
  } catch (e) { console.warn('[pix] resync falhou:', e.message); }
  finally { _pixResyncEmAndamento = false; }
}

function subscribeRealtime() {
  sb.channel('menu-rt')
    .on('postgres_changes',{event:'*',table:'menu_items'},()=>reloadMenu())
    .on('postgres_changes',{event:'*',table:'categories'},()=>reloadMenu())
    .on('postgres_changes',{event:'*',table:'addons_esgotados'}, ()=>onAddonsEsgotadosChanged())
    .subscribe();
  sb.channel('store-config-rt')
    .on('postgres_changes',{event:'UPDATE',table:'store_config'}, p => {
      const cfg = p.new;
      // Status aberto/fechado
      if (cfg.permitir_agendamento !== undefined) _permitirAgendamento = cfg.permitir_agendamento !== 0 && cfg.permitir_agendamento !== false;
      if (cfg.agendamento_config !== undefined) { _agAplicarConfig(cfg.agendamento_config); agRender(); }
      applyStatus(cfg.store_open, cfg.horarios_config || _cachedHorarios, cfg.recesso_config);
      // Offset de numeração — atualiza imediatamente quando gestor zera a contagem
      if (cfg.order_num_offset !== undefined) {
        _orderNumOffset = parseInt(cfg.order_num_offset) || 0;
      }
      // Branding completo — atualiza logo, banner, cor, nome, etc. em tempo real
      applyBrandingLive(cfg);
      // PIX manual/online — reflete na hora qualquer mudança feita pelo gestor,
      // mesmo que o cliente já esteja com o cardápio aberto.
      _resyncPixConfig();
    })
    .subscribe();
}

// ── Reforço contra conexão SSE "morta" em segundo plano ──
// Em celular, o navegador pode suspender/matar a conexão em tempo real
// quando a tela bloqueia ou o app vai pra segundo plano, sem disparar
// nenhum erro perceptível — a aba fica "viva" mas para de receber
// atualizações (por isso mudanças no gestor às vezes não aparecem pro
// cliente que já estava com o cardápio aberto). Ao voltar a ficar visível,
// busca os dados direto do servidor, independente do estado da conexão.
let _lastFocusRefetch = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  const now = Date.now();
  if (now - _lastFocusRefetch < 4000) return; // evita refetch duplicado se disparar 2x seguidas
  _lastFocusRefetch = now;
  try { if (typeof reloadMenu === 'function') reloadMenu(); } catch(e) {}
  sb.from('store_config').select('*').single().then(({ data, error }) => {
    if (!error && data) applyBrandingLive(data);
  }).catch(() => {});
});

// ── Recarrega lista de adicionais esgotados e atualiza UI em tempo real ──
// Cliente pode estar com modal aberto vendo o produto — re-renderiza grupos pra
// mostrar os adicionais como esgotados (ou disponíveis) na hora que o gestor pausa/libera.
async function onAddonsEsgotadosChanged() {
  await loadAddonsEsgotados();
  // Se o modal de produto está aberto, re-renderiza os grupos com o estado novo
  const modal = document.getElementById('item-modal-bg');
  if (modal && modal.classList.contains('on') && typeof _imItemId !== 'undefined' && _imItemId != null) {
    const item = (typeof allItems !== 'undefined' && Array.isArray(allItems))
      ? allItems.find(x => x.id === _imItemId) : null;
    // Usa _renderImGruposNow direto pra evitar refetch (acabamos de carregar)
    if (item && typeof _renderImGruposNow === 'function') {
      try { _renderImGruposNow(item); } catch(e) { console.warn('[realtime] re-render falhou:', e); }
    }
  }
}

// Aplica mudanças de branding vindas do SSE (store_config row completo)
// Diferente de applyBranding(): não recria elementos, atualiza os existentes
function applyBrandingLive(cfg) {
  if (!cfg) return;
  applyShareMeta(cfg, cfg.store_name || document.getElementById('hero-name')?.textContent || 'Cardapio');

  // Nome e descrição
  if (cfg.store_name) {
    _storeName = cfg.store_name;
    window._storeName = cfg.store_name;
    document.title = cfg.store_name;
    const el = document.getElementById('hero-name');
    if (el) el.textContent = cfg.store_name;
    try { if (typeof efChatSetStoreName === 'function') efChatSetStoreName(cfg.store_name); } catch(e) {}
  }
  if (cfg.store_descricao) {
    const el = document.getElementById('hero-desc');
    if (el) el.textContent = cfg.store_descricao;
  }

  // Tema visual — aplica paleta antes da cor de accent
  if (cfg.store_tema) {
    applyTema(cfg.store_tema, cfg.store_cor || '#f97316');
  }

  // Cor principal — atualiza CSS variable instantaneamente
  if (cfg.store_cor) {
    setAccentColor(cfg.store_cor);
  }

  // Logo circular
  if (cfg.store_logo_url) {
    const logoWrap = document.getElementById('hero-logo-wrap');
    if (logoWrap) {
      const existing = logoWrap.querySelector('img');
      if (existing) { existing.src = cfg.store_logo_url; }
      else {
        const img = document.createElement('img');
        img.src = cfg.store_logo_url;
        img.className = 'hero-logo-img';
        img.onerror = () => { logoWrap.innerHTML = '<span id="hero-emoji"><svg width="26" height="26" viewBox="0 0 24 24" fill="none"><path d="M4 9.5 5.3 4.8A1 1 0 0 1 6.3 4h11.4a1 1 0 0 1 1 .8L20 9.5M4 9.5V19a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V9.5M4 9.5h16M9.5 20v-5h5v5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></span>'; };
        logoWrap.innerHTML = '';
        logoWrap.appendChild(img);
      }
    }
    // Atualiza favicon ao mudar o logo em tempo real
    setFavicon(cfg.store_logo_url);
  }

  // Banner — aceita atualização ao vivo tanto do array novo (store_banners) quanto do legado (store_banner_url)
  if (cfg.store_banners !== undefined || cfg.store_banner_url) {
    applyHeroBanners(getBannerList(cfg));
  }

  // Tempo e avaliação
  if (cfg.store_tempo_entrega) {
    const el = document.getElementById('hero-tempo');
    if (el) { el.textContent = cfg.store_tempo_entrega; }
    const badge = document.getElementById('badge-tempo');
    if (badge) { badge.style.display = ''; }
    const sep = document.getElementById('sep-tempo');
    if (sep) sep.style.display = '';
    const trustEl = document.getElementById('trust-tempo');
    if (trustEl) trustEl.textContent = cfg.store_tempo_entrega;
  }
  if (cfg.store_avaliacao) {
    const el = document.getElementById('hero-aval');
    if (el) { el.textContent = cfg.store_avaliacao; }
    const badge = document.getElementById('badge-aval');
    if (badge) badge.style.display = '';
    const trustEl = document.getElementById('trust-aval');
    if (trustEl) trustEl.textContent = cfg.store_avaliacao;
  }

  // WhatsApp
  if (cfg.store_whatsapp) {
    _waNumero = cfg.store_whatsapp.replace(/\D/g, '');
    if (_waNumero.length <= 11) _waNumero = '55' + _waNumero;
  }

  if (cfg.promo_banner_ativo !== undefined || cfg.promo_banners !== undefined) {
    _applyPromoBanner(cfg);
  }

  // Estimativa dinâmica de tempo (ajusta conforme backlog atual)
  // Não bloqueia render — atualiza quando chegar
  fetch('/api/tempo-estimado', { headers: { 'x-tenant-id': _tenantId } })
    .then(r => r.ok ? r.json() : null)
    .then(d => {
      if (!d || !d.tempo_estimado) return;
      const el = document.getElementById('hero-tempo');
      if (el) {
        el.textContent = d.tempo_estimado;
        if (d.alta_demanda) el.title = 'Muitos pedidos agora';
      }
      const trustEl = document.getElementById('trust-tempo');
      if (trustEl) trustEl.textContent = d.tempo_estimado;
      const badge = document.getElementById('badge-tempo');
      if (badge) badge.textContent = d.tempo_estimado;
      // Aviso discreto de muitos pedidos: logo abaixo do "Aberto/Fechado"
      // (antes ficava colado na capa, atrás do logo da loja)
      let warn = document.getElementById('alta-demanda-warn');
      if (d.alta_demanda) {
        if (!warn) {
          warn = document.createElement('div');
          warn.id = 'alta-demanda-warn';
          warn.style.cssText = 'background:rgba(245,158,11,.1);border:1px solid rgba(245,158,11,.3);color:#92400e;padding:8px 12px;font-size:12px;line-height:1.4;font-weight:600;border-radius:10px;margin:10px 0 0';
          const status = document.getElementById('hero-status-btn');
          if (status && status.parentElement) status.parentElement.insertBefore(warn, status.nextSibling);
          else return;
        }
        warn.textContent = `Muitos pedidos agora: a entrega está levando ${d.tempo_estimado}.`;
      } else if (warn) warn.remove();
    })
    .catch(()=>{});
}

// O gestor pode esconder do cardápio do cliente uma categoria inteira ou um
// produto solto ("Onde aparece" no gestor de cardápio → cardapio_oculto = 1).
// Categoria escondida leva junto todos os produtos dela. Item e categoria
// se ligam pelo id ou pelo NOME (cat_key/cat), igual ao resto do cardápio.
function _cardapioTirarOcultos() {
  const oc = new Set();
  (allCats || []).forEach(c => {
    if (Number(c.cardapio_oculto) === 1) { oc.add('id:' + c.id); if (c.name) oc.add('n:' + c.name); }
  });
  if (oc.size) allCats = allCats.filter(c => Number(c.cardapio_oculto) !== 1);
  allItems = (allItems || []).filter(i => {
    if (Number(i.cardapio_oculto) === 1) return false;
    if (!oc.size) return true;
    if (i.category_id != null && i.category_id !== '' && oc.has('id:' + i.category_id)) return false;
    if (i.cat_key && oc.has('n:' + i.cat_key)) return false;
    if (!i.cat_key && i.cat && oc.has('n:' + i.cat)) return false;
    return true;
  });
}

async function reloadMenu() {
  const [itemsR, catsR] = await Promise.all([
    sb.from('menu_items').select('*').not('status','eq','pausado').order('sort_order', { nullsFirst: false }).order('id'),
    sb.from('categories').select('*').eq('ativo',true).order('sort_order')
  ]);
  allItems = (itemsR.data || []).map(x => ({
    ...x,
    id: Number(x.id),
    ingredients: (() => { try { return Array.isArray(x.ingredients) ? x.ingredients : JSON.parse(x.ingredients||'[]'); } catch(e){ return []; } })(),
    custom_groups: (() => { try { return Array.isArray(x.custom_groups) ? x.custom_groups : JSON.parse(x.custom_groups||'[]'); } catch(e){ return []; } })(),
    destaque: !!x.destaque
  }));
  allCats  = (catsR.data  || []);
  _cardapioTirarOcultos();
  try {
    window._cardapioItems = allItems;
    window._cardapioCats = allCats;
    if (typeof window.efChatRefreshNudges === 'function') window.efChatRefreshNudges();
  } catch(e) {}
  await loadAddonsEsgotados();
  buildCats();
  buildCategoriaShowcase();
  renderPreparoFilterSection();
  renderMenu();
}

// ── Adicionais globalmente esgotados ──
// Carrega a lista do tenant. Usado pra desabilitar opções no modal de produto.
async function loadAddonsEsgotados() {
  if (!_tenantId) return;
  try {
    const r = await fetch('/api/addons-esgotados', {
      headers: { 'x-tenant-id': _tenantId }
    });
    if (!r.ok) return;
    const data = await r.json();
    _addonsEsgotadosSet = new Set(data.esgotados || []);
  } catch(e) {
    console.warn('[addons-esgotados] falha ao carregar:', e?.message);
  }
}


// ══════════════════════════════════════════
//  BARRA DE NAVEGAÇÃO INFERIOR (Cardápio / Busca / Pedidos)
// ══════════════════════════════════════════
function setBnavActive(id) {
  document.querySelectorAll('.bnav-item').forEach(b => b.classList.remove('on'));
  const btn = document.getElementById(id);
  if (btn) btn.classList.add('on');
}

function toggleSearchPanel(forceOpen) {
  const panel = document.getElementById('search-panel');
  const input = document.getElementById('search-input');
  if (!panel) return;
  const willOpen = (typeof forceOpen === 'boolean') ? forceOpen : !panel.classList.contains('on');
  panel.classList.toggle('on', willOpen);
  if (willOpen) {
    setTimeout(() => input && input.focus(), 260);
  } else if (input) {
    input.value = '';
    input.blur();
    if (typeof onSearch === 'function') onSearch('');
  }
}

function bnavGoCardapio() {
  setBnavActive('bnav-cardapio');
  toggleSearchPanel(false);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function bnavGoBusca() {
  setBnavActive('bnav-busca');
  const sticky = document.getElementById('sticky-bar');
  toggleSearchPanel(true);
  if (sticky) sticky.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// Botão "Pedidos" — mostra os pedidos/compras do cliente (Minha Conta).
// Sem conta/pedido nenhum ainda registrado neste navegador -> direciona pro cadastro.
function bnavGoPedidos() {
  setBnavActive('bnav-pedidos');
  if (typeof _customer !== 'undefined' && _customer) {
    openAccount();
  } else {
    openAuth('register');
  }
}

// Botão "Favoritos" — agora exige conta; sem login, mostra convite pra criar.
function bnavGoFavoritos() {
  setBnavActive('bnav-favoritos');
  openFavoritos();
}
function openFavoritos() {
  if (typeof renderFavoritosPage === 'function') renderFavoritosPage();
  document.getElementById('favoritos-overlay')?.classList.add('on');
}
function closeFavoritos() {
  document.getElementById('favoritos-overlay')?.classList.remove('on');
  setBnavActive('bnav-cardapio');
}

// ── Bootstrap ──
init();

// ── Garante limpeza do campo de busca (Chrome autofill) ──
document.addEventListener('DOMContentLoaded', clearSearchInput);
window.addEventListener('load', clearSearchInput);
setTimeout(clearSearchInput, 100);
setTimeout(clearSearchInput, 400);

// Busca de novo só a configuração de entrega, quando ela não chegou junto com
// o resto do cardápio. Tenta algumas vezes, com intervalo crescente.
let _recarregandoEntrega = null;
function _recarregarConfigEntrega() {
  if (_feeConfigCarregado) return Promise.resolve(true);
  if (_recarregandoEntrega) return _recarregandoEntrega;
  _recarregandoEntrega = (async () => {
    for (const espera of [0, 2000, 5000, 10000]) {
      if (espera) await new Promise(r => setTimeout(r, espera));
      try {
        const { data } = await sb.from('store_config').select('delivery_fee_config').single();
        if (data) {
          feeConfig = data.delivery_fee_config || {};
          _feeConfigCarregado = true;
          break;
        }
      } catch (e) { /* tenta de novo */ }
    }
    _recarregandoEntrega = null;
    return _feeConfigCarregado;
  })();
  return _recarregandoEntrega;
}
