// ══════════════════════════════════════════════════════════════
//  MARKETING → RASPADINHA
// ══════════════════════════════════════════════════════════════
// O gestor monta a raspadinha que abre no cardápio: os prêmios
// (produto grátis do cardápio = Papai Noel, desconto em %, em R$ ou
// entrega grátis), QUANTAS pessoas ganham cada um e "1 ganhador a cada
// N participantes", quantas chances o cliente tem e as regras.
// Fica em store_config.raspadinha_config. Quem decide quem ganha é o
// servidor (/api/raspadinha/raspar) e o prêmio vira um cupom do cliente.
// ══════════════════════════════════════════════════════════════

const RASPA_PADRAO = {
  ativo: false,
  titulo: 'Raspe e ganhe',
  subtitulo: '',
  chances: 3,
  pedir_whatsapp: true,
  abrir_sozinha: true,
  frequencia: 'unica',
  validade_min: 5,
  pedido_minimo: 0,
  premios: [
    { id: 'noel', tipo: 'produto', produto_id: null, valor: 0, ganhadores: 2, a_cada: 10 },
    { id: 'd20', tipo: 'percent', produto_id: null, valor: 20, ganhadores: 5, a_cada: 8 },
    { id: 'd10', tipo: 'percent', produto_id: null, valor: 10, ganhadores: 0, a_cada: 5 }
  ]
};
let _rpCfg = null, _rpSujo = false, _rpProdutos = [], _rpResumo = null;

function _rpEsc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function _rpMoney(v) { return 'R$ ' + (Number(v) || 0).toFixed(2).replace('.', ','); }
function _rpNum(v) { return String(+(+v || 0).toFixed(2)).replace('.', ','); }
function _rpTid() { try { return _sessao?.tenant_id || JSON.parse(sessionStorage.getItem('sys_session') || '{}').tenant_id || ''; } catch (e) { return ''; } }
function _rpTok() { try { return JSON.parse(sessionStorage.getItem('sys_session') || '{}').token || ''; } catch (e) { return ''; } }

// Mesmo arquivo do cardápio, para a prévia ficar idêntica ao que o cliente vê
function _rpCarregarCartela() {
  if (window.raspadinhaPrevia) return Promise.resolve();
  if (window._rpCarregando) return window._rpCarregando;
  window.__raspadinhaSemAuto = true;
  window._rpCarregando = new Promise((ok) => {
    const s = document.createElement('script');
    s.src = '/cardapio/cardapio-raspadinha.js?v=' + Date.now();
    s.onload = ok; s.onerror = ok;
    document.head.appendChild(s);
  });
  return window._rpCarregando;
}

async function raspadinhaRender() {
  const pg = document.getElementById('page-raspadinha');
  if (!pg) return;
  if (!pg.dataset.montada) { pg.innerHTML = _rpEsqueleto(); pg.dataset.montada = '1'; }
  await _rpCarregarCartela();
  try {
    const { data } = await sb.from('menu_items').select('id,name,image_url,price,cat,status').eq('tenant_id', _rpTid());
    _rpProdutos = (Array.isArray(data) ? data : []).filter(i => i && i.id).sort((a, b) => String(a.cat || '').localeCompare(String(b.cat || '')) || String(a.name).localeCompare(String(b.name)));
  } catch (e) { _rpProdutos = []; }
  if (!_rpCfg || !_rpSujo) {
    try {
      const { data } = await sb.from('store_config').select('raspadinha_config').eq('tenant_id', _rpTid()).single();
      const raw = data?.raspadinha_config;
      const c = raw ? (typeof raw === 'string' ? JSON.parse(raw) : raw) : null;
      _rpCfg = c && Array.isArray(c.premios) ? { ...RASPA_PADRAO, ...c } : JSON.parse(JSON.stringify(RASPA_PADRAO));
    } catch (e) { _rpCfg = JSON.parse(JSON.stringify(RASPA_PADRAO)); }
    // Sem produto escolhido ainda: sugere o primeiro do cardápio que tenha foto
    _rpCfg.premios.forEach(p => {
      if (p.tipo === 'produto' && !p.produto_id) { const f = _rpProdutos.find(i => i.image_url && i.status !== 'pausado') || _rpProdutos[0]; if (f) p.produto_id = f.id; }
    });
    _rpSujo = false;
  }
  _rpPreencher();
  _rpCarregarResumo();
}

function _rpEsqueleto() {
  return `
  <div class="gz-page-head">
    <div>
      <div class="gz-page-title">Raspadinha</div>
      <div class="gz-page-sub">Abre no cardápio para o cliente raspar. Achou o Papai Noel ou um desconto, ganha e usa no pedido</div>
    </div>
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <button class="btn bg" onclick="raspadinhaVerComoCliente()">Raspar como o cliente</button>
      <button class="btn bp" id="rp-salvar" onclick="raspadinhaSalvar()">Salvar raspadinha</button>
    </div>
  </div>

  <div class="gz-stats-grid" style="grid-template-columns:repeat(auto-fit,minmax(150px,1fr))">
    <div class="gz-stat-card" style="--sc:#16a34a"><div class="gz-stat-val" id="rp-st-part">0</div><div class="gz-stat-lbl">Participantes</div></div>
    <div class="gz-stat-card" style="--sc:#f59e0b"><div class="gz-stat-val" id="rp-st-hoje">0</div><div class="gz-stat-lbl">Jogaram hoje</div></div>
    <div class="gz-stat-card" style="--sc:#dc2626"><div class="gz-stat-val" id="rp-st-gan">0</div><div class="gz-stat-lbl">Ganhadores</div></div>
    <div class="gz-stat-card" style="--sc:#0ea5e9"><div class="gz-stat-val" id="rp-st-ped">0</div><div class="gz-stat-lbl">Pedidos com prêmio</div></div>
    <div class="gz-stat-card" style="--sc:#8b5cf6"><div class="gz-stat-val" id="rp-st-vendas">R$ 0,00</div><div class="gz-stat-lbl">Vendas com prêmio</div></div>
    <div class="gz-stat-card" style="--sc:#ec4899"><div class="gz-stat-val" id="rp-st-cont">0</div><div class="gz-stat-lbl">WhatsApps coletados</div></div>
  </div>

  <div class="rp-g-grid">
    <div style="display:flex;flex-direction:column;gap:14px;min-width:0">
      <div class="pf-card">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px">
          <div>
            <div class="pf-card-title">Raspadinha no cardápio</div>
            <div class="pf-card-sub" id="rp-status-txt">Desligada: o cliente não vê a raspadinha</div>
          </div>
          <div class="toggle" id="rp-ativo" role="switch" tabindex="0" aria-label="Ligar a raspadinha no cardápio" onclick="raspadinhaToggleAtivo()" onkeydown="if(event.key===' '||event.key==='Enter'){event.preventDefault();raspadinhaToggleAtivo()}"></div>
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px;margin-top:14px">
          <div><label class="form-label" for="rp-titulo">Título</label><input class="form-input" id="rp-titulo" maxlength="40" oninput="raspadinhaCampo('titulo', this.value)"></div>
          <div><label class="form-label" for="rp-sub">Texto abaixo do título (opcional)</label><input class="form-input" id="rp-sub" maxlength="90" placeholder="Em branco: explica as chances e o prêmio sozinho" oninput="raspadinhaCampo('subtitulo', this.value)"></div>
        </div>
        <label class="rp-g-check">
          <input type="checkbox" id="rp-abrir" onchange="raspadinhaCampo('abrir_sozinha', this.checked)">
          <span><b>Abrir sozinha quando o cliente entra no cardápio</b>
            <span>Abre uma vez por visita, só para quem ainda não jogou. Também fica um cartão da raspadinha acima das categorias.</span>
          </span>
        </label>
      </div>

      <div class="pf-card">
        <div class="pf-card-title">Prêmios</div>
        <div class="pf-card-sub">O produto grátis fica escondido atrás do <b>Papai Noel</b>. Os descontos aparecem como etiquetas. O cliente ganha o que achar.</div>
        <div id="rp-premios" style="margin-top:12px;display:flex;flex-direction:column;gap:10px"></div>
        <button class="btn bg" id="rp-add" style="margin-top:10px" onclick="raspadinhaAddPremio()">+ Adicionar prêmio</button>
      </div>

      <div class="pf-card">
        <div class="pf-card-title">Regras</div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:10px;margin-top:12px">
          <div>
            <label class="form-label" for="rp-chances">Chances de cada cliente</label>
            <select class="form-input" id="rp-chances" onchange="raspadinhaCampo('chances', +this.value)">
              ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<option value="${n}">${n} ${n === 1 ? 'bloquinho' : 'bloquinhos'} de 9</option>`).join('')}
            </select>
          </div>
          <div>
            <label class="form-label" for="rp-freq">Quantas vezes pode jogar</label>
            <select class="form-input" id="rp-freq" onchange="raspadinhaCampo('frequencia', this.value)">
              <option value="unica">Uma vez só</option>
              <option value="dia">Uma vez por dia</option>
              <option value="semana">Uma vez por semana</option>
            </select>
          </div>
          <div>
            <label class="form-label" for="rp-val">Tempo para fazer o pedido depois de ganhar</label>
            <select class="form-input" id="rp-val" onchange="raspadinhaCampo('validade_min', +this.value)">
              <option value="3">3 minutos</option><option value="5">5 minutos</option><option value="10">10 minutos</option><option value="15">15 minutos</option>
              <option value="20">20 minutos</option><option value="30">30 minutos</option><option value="60">1 hora</option><option value="120">2 horas</option>
              <option value="360">6 horas</option><option value="720">12 horas</option><option value="1440">1 dia</option><option value="2880">2 dias</option>
            </select>
          </div>
          <div>
            <label class="form-label" for="rp-min">Pedido mínimo para usar o prêmio</label>
            <input class="form-input" id="rp-min" type="number" min="0" step="0.01" placeholder="Sem mínimo" oninput="raspadinhaCampo('pedido_minimo', parseFloat(this.value) || 0)">
          </div>
        </div>
        <div class="rp-g-aviso">Quem ganha vê um relógio com os minutos e segundos correndo. Se não fizer o pedido até zerar, perde o prêmio. Se você diminuir esse tempo, a mudança vale também para quem já ganhou e ainda não pediu.</div>
        <label class="rp-g-check">
          <input type="checkbox" id="rp-wa" onchange="raspadinhaCampo('pedir_whatsapp', this.checked)">
          <span><b>Pedir o WhatsApp para raspar</b> (recomendado)
            <span>O prêmio fica preso ao número do cliente: ninguém usa o prêmio de outra pessoa e cada número joga só no limite escolhido. Você ainda ganha o contato.</span>
          </span>
        </label>
      </div>
    </div>

    <div class="rp-g-lado">
      <div class="pf-card" style="text-align:center">
        <div class="pf-card-title" style="text-align:left">Como fica</div>
        <div class="rp-g-prev" id="rp-prev" aria-hidden="true"></div>
        <button class="btn bp" style="width:100%" onclick="raspadinhaVerComoCliente()">Raspar como o cliente</button>
        <div style="font-size:11.5px;color:var(--muted);margin-top:8px">Na prévia é só teste: não gera cupom nem conta participante.</div>
      </div>
      <div class="pf-card" style="margin-top:14px">
        <div class="pf-card-title">Nova rodada</div>
        <div class="pf-card-sub">Volta a contar os participantes e os ganhadores do zero (por exemplo, para a promoção de Ano Novo). Quem já jogou continua no histórico.</div>
        <button class="btn bg" style="width:100%;margin-top:10px" onclick="raspadinhaZerar()">Zerar a contagem</button>
      </div>
    </div>
  </div>

  <div class="pf-card" style="margin-top:14px">
    <div class="pf-card-title">Últimos jogos</div>
    <div class="pf-card-sub">Quem raspou, o que ganhou e se já usou no pedido</div>
    <div id="rp-ultimos" style="margin-top:10px;overflow-x:auto"></div>
  </div>

  <style>
    .rp-g-grid{display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:14px;margin-top:14px;align-items:start}
    .rp-g-lado{position:sticky;top:12px}
    .rp-g-aviso{margin-top:12px;padding:10px 12px;border-radius:10px;background:rgba(220,38,38,.08);border:1px solid rgba(220,38,38,.25);font-size:12.5px;line-height:1.45;color:var(--text)}
    .rp-g-check{display:flex;align-items:flex-start;gap:10px;margin-top:12px;cursor:pointer;font-size:13px}
    .rp-g-check input{width:17px;height:17px;margin-top:1px;flex-shrink:0}
    .rp-g-check span span{display:block;color:var(--muted);font-size:12px;margin-top:2px}
    .rp-g-prev{position:relative;margin:10px auto 14px;border-radius:16px;overflow:hidden;padding:16px 14px 14px;
      background:radial-gradient(120% 70% at 50% 0%,#1d7a52 0%,#0f5235 48%,#093823 100%)}
    .rp-g-prev::before{content:"";position:absolute;left:0;right:0;top:0;height:5px;background:repeating-linear-gradient(-45deg,#d62828 0 8px,#fff 8px 16px)}
    .rp-g-prev .rp-g-noel{width:52px;height:55px;margin:0 auto}
    .rp-g-prev .rp-g-noel svg{width:100%;height:100%}
    .rp-g-prev .rp-g-tit{font-family:'Fraunces',Georgia,serif;font-weight:900;font-size:20px;color:#fff;margin-top:2px}
    .rp-g-prev .rp-g-sub{font-size:11.5px;color:rgba(255,255,255,.8);margin-top:3px}
    .rp-g-cartela{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;padding:8px;margin-top:10px;border-radius:12px;background:#fff8ec;box-shadow:inset 0 0 0 2px #e6c36a}
    .rp-g-cartela div{aspect-ratio:1;border-radius:8px;display:flex;align-items:center;justify-content:center;font:800 10px 'DM Sans',sans-serif;color:rgba(110,72,8,.75);
      background:linear-gradient(135deg,#f6dc8a,#d9a83a 30%,#fbe7a6 50%,#c99528 72%,#f0d07a)}
    .rp-g-cartela div.ab{background:#fffdf8;box-shadow:inset 0 0 0 1px rgba(160,120,40,.2)}
    .rp-g-cartela div.ab svg{width:80%;height:auto}
    .rp-p{border:1px solid var(--border);border-radius:12px;background:var(--surface2);padding:10px}
    .rp-p-top{display:grid;grid-template-columns:46px minmax(170px,225px) minmax(0,1fr) 34px;gap:8px;align-items:center}
    .rp-p-fig{width:46px;height:46px;border-radius:10px;background:#0f5235;display:flex;align-items:center;justify-content:center;overflow:hidden}
    .rp-p-fig svg{width:44px;height:44px}
    .rp-p-fig img{width:100%;height:100%;object-fit:cover}
    .rp-p .form-input{padding:8px 9px;font-size:13px;min-width:0;width:100%}
    .rp-p-del{width:32px;height:32px;border-radius:8px;border:1px solid var(--border);background:transparent;color:var(--muted);cursor:pointer;font-size:15px}
    .rp-p-del:hover{color:#ef4444;border-color:rgba(239,68,68,.4)}
    .rp-p-reg{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-top:8px}
    .rp-p-reg label{font-size:11.5px;font-weight:700;color:var(--muted);display:block;margin-bottom:3px}
    .rp-p-txt{font-size:12px;color:var(--muted);margin-top:8px;line-height:1.45}
    .rp-p-txt b{color:var(--text)}
    .rp-p-sit{display:inline-block;margin-top:6px;font-size:11.5px;font-weight:700;padding:3px 9px;border-radius:999px;background:rgba(34,197,94,.12);color:#16a34a}
    .rp-p-sit.esg{background:rgba(239,68,68,.12);color:#dc2626}
    .rp-val{position:relative}
    .rp-val span{position:absolute;right:10px;top:50%;transform:translateY(-50%);font-size:12px;color:var(--muted);pointer-events:none}
    .rp-tab{width:100%;border-collapse:collapse;font-size:12.5px;min-width:560px}
    .rp-tab th{text-align:left;color:var(--muted);font-weight:700;font-size:11.5px;padding:8px;border-bottom:1px solid var(--border)}
    .rp-tab td{padding:9px 8px;border-bottom:1px solid var(--border)}
    @media(max-width:900px){.rp-g-grid{grid-template-columns:1fr}.rp-g-lado{position:static;order:-1}}
    @media(max-width:560px){.rp-p-top{grid-template-columns:46px minmax(0,1fr) 34px}.rp-p-top>:nth-child(3){grid-column:1/-1}}
  </style>`;
}

function _rpPreencher() {
  const c = _rpCfg;
  const set = (id, v) => { const el = document.getElementById(id); if (el && document.activeElement !== el) el.value = v; };
  set('rp-titulo', c.titulo || '');
  set('rp-sub', c.subtitulo || '');
  set('rp-chances', String(c.chances || 3));
  set('rp-freq', c.frequencia || 'unica');
  // Configs antigas guardavam horas: mostra em minutos (a lista tem 1 dia, 2 dias)
  const vmin = parseInt(c.validade_min, 10) || ((parseInt(c.validade_horas, 10) || 24) * 60);
  const sel = document.getElementById('rp-val');
  if (sel && ![...sel.options].some(o => +o.value === vmin)) sel.insertAdjacentHTML('beforeend', `<option value="${vmin}">${vmin >= 60 ? (vmin / 60) + ' horas' : vmin + ' minutos'}</option>`);
  c.validade_min = vmin;
  set('rp-val', String(vmin));
  set('rp-min', c.pedido_minimo ? c.pedido_minimo : '');
  const wa = document.getElementById('rp-wa'); if (wa) wa.checked = c.pedir_whatsapp !== false;
  const ab = document.getElementById('rp-abrir'); if (ab) ab.checked = c.abrir_sozinha !== false;
  const tg = document.getElementById('rp-ativo');
  if (tg) { tg.classList.toggle('on', !!c.ativo); tg.setAttribute('aria-checked', c.ativo ? 'true' : 'false'); }
  const st = document.getElementById('rp-status-txt');
  if (st) st.textContent = c.ativo ? 'Ligada: a raspadinha aparece no cardápio' : 'Desligada: o cliente não vê a raspadinha';
  _rpRenderPremios();
}

function _rpProduto(id) { return _rpProdutos.find(i => Number(i.id) === Number(id)) || null; }
function _rpFigura(p) {
  if (p.tipo === 'produto') return { s: 'noel' };
  if (p.tipo === 'frete') return { s: 'frete' };
  return { s: p.tipo === 'percent' ? 'pct' : 'reais', v: p.valor };
}
function _rpTexto(p) {
  if (p.tipo === 'produto') { const it = _rpProduto(p.produto_id); return `${it ? it.name : 'Produto'} grátis`; }
  if (p.tipo === 'percent') return `${_rpNum(p.valor)}% de desconto`;
  if (p.tipo === 'fixed') return `${_rpMoney(p.valor)} de desconto`;
  return 'Entrega grátis';
}
// Explica em português o que os números querem dizer
function _rpExplica(p) {
  const g = Math.max(0, parseInt(p.ganhadores, 10) || 0), n = Math.max(1, parseInt(p.a_cada, 10) || 1);
  const faixa = k => `${k * n + 1} a ${(k + 1) * n}`;
  if (!g) return `<b>Sem limite:</b> sai para 1 pessoa a cada ${n} participantes, enquanto a raspadinha estiver ligada.`;
  if (g === 1) return `<b>1 pessoa ganha</b>, sorteada entre os participantes ${faixa(0)}. Depois disso, este prêmio acaba.`;
  if (g <= 3) return `<b>${g} pessoas ganham:</b> ` + Array.from({ length: g }, (_, k) => `${k === 0 ? 'uma' : k === g - 1 ? 'e outra' : 'outra'} entre os participantes ${faixa(k)}`).join(', ') + '. Depois disso, este prêmio acaba.';
  return `<b>${g} pessoas ganham:</b> 1 a cada ${n} participantes, até o participante ${g * n} mais ou menos. Depois disso, este prêmio acaba.`;
}

function _rpRenderPremios() {
  const box = document.getElementById('rp-premios'); if (!box) return;
  const ps = _rpCfg.premios;
  const sit = id => (_rpResumo && Array.isArray(_rpResumo.premios)) ? _rpResumo.premios.find(x => x.id === id) : null;
  const opcoesProd = sel => {
    let ult = null, s = '';
    _rpProdutos.forEach(i => {
      if (i.cat !== ult) { if (ult !== null) s += '</optgroup>'; s += `<optgroup label="${_rpEsc(i.cat || 'Sem categoria')}">`; ult = i.cat; }
      s += `<option value="${i.id}" ${Number(i.id) === Number(sel) ? 'selected' : ''}>${_rpEsc(i.name)} · ${_rpMoney(i.price)}${i.status === 'pausado' ? ' (pausado)' : ''}</option>`;
    });
    return s + (ult !== null ? '</optgroup>' : '');
  };
  box.innerHTML = ps.map((p, i) => {
    const it = p.tipo === 'produto' ? _rpProduto(p.produto_id) : null;
    const fig = it && it.image_url ? `<img src="${_rpEsc(it.image_url)}" alt="">` : (window.raspadinhaFigura ? window.raspadinhaFigura(_rpFigura(p)) : '');
    const s = sit(p.id);
    const situacao = s ? (s.esgotado ? `<span class="rp-p-sit esg">Acabou: ${s.ganhos} de ${s.limite} já ganharam</span>` : `<span class="rp-p-sit">Já ganharam: ${s.ganhos}${s.limite ? ` de ${s.limite}` : ''}</span>`) : '';
    return `<div class="rp-p">
      <div class="rp-p-top">
        <div class="rp-p-fig" title="${p.tipo === 'produto' ? 'Papai Noel' : ''}">${p.tipo === 'produto' && window.raspadinhaSvgNoel ? window.raspadinhaSvgNoel() : fig}</div>
        <select class="form-input" aria-label="Tipo do prêmio ${i + 1}" onchange="raspadinhaPremio(${i},'tipo',this.value)">
          <option value="produto" ${p.tipo === 'produto' ? 'selected' : ''}>Produto grátis (Papai Noel)</option>
          <option value="percent" ${p.tipo === 'percent' ? 'selected' : ''}>Desconto em %</option>
          <option value="fixed" ${p.tipo === 'fixed' ? 'selected' : ''}>Desconto em R$</option>
          <option value="frete" ${p.tipo === 'frete' ? 'selected' : ''}>Entrega grátis</option>
        </select>
        ${p.tipo === 'produto'
          ? `<select class="form-input" aria-label="Produto que o cliente ganha" onchange="raspadinhaPremio(${i},'produto_id',+this.value)">${_rpProdutos.length ? opcoesProd(p.produto_id) : '<option value="">Cadastre produtos no cardápio</option>'}</select>`
          : p.tipo === 'frete' ? '<div style="font-size:12.5px;color:var(--muted)">A taxa de entrega sai de graça</div>'
          : `<div class="rp-val"><input class="form-input" type="number" min="0" step="${p.tipo === 'percent' ? '1' : '0.5'}" aria-label="Valor do desconto" value="${p.valor || ''}" oninput="raspadinhaPremio(${i},'valor',parseFloat(this.value)||0)" style="padding-right:34px"><span>${p.tipo === 'percent' ? '%' : 'R$'}</span></div>`}
        <button class="rp-p-del" title="Tirar este prêmio" aria-label="Tirar o prêmio ${i + 1}" onclick="raspadinhaDelPremio(${i})" ${ps.length <= 1 ? 'disabled' : ''}>✕</button>
      </div>
      <div class="rp-p-reg">
        <div><label for="rp-g-${i}">Quantas pessoas ganham</label><input class="form-input" id="rp-g-${i}" type="number" min="0" step="1" placeholder="0 = sem limite" value="${p.ganhadores || ''}" oninput="raspadinhaPremio(${i},'ganhadores',parseInt(this.value)||0)"></div>
        <div><label for="rp-n-${i}">1 ganhador a cada</label><div class="rp-val"><input class="form-input" id="rp-n-${i}" type="number" min="1" step="1" value="${p.a_cada || 10}" oninput="raspadinhaPremio(${i},'a_cada',Math.max(1,parseInt(this.value)||1))" style="padding-right:92px"><span>participantes</span></div></div>
      </div>
      <div class="rp-p-txt" id="rp-txt-${i}">${_rpExplica(p)}</div>
      ${situacao}
    </div>`;
  }).join('');
  const add = document.getElementById('rp-add'); if (add) add.disabled = ps.length >= 6;
  _rpDesenharPrevia();
}

function _rpDesenharPrevia() {
  const el = document.getElementById('rp-prev'); if (!el) return;
  const c = _rpCfg;
  const pp = c.premios.find(p => p.tipo === 'produto');
  const it = pp ? _rpProduto(pp.produto_id) : null;
  const fig = window.raspadinhaFigura || (() => '');
  const outros = c.premios.filter(p => p.tipo !== 'produto');
  const abertos = { 1: pp ? { s: 'noel' } : null, 5: outros[0] ? _rpFigura(outros[0]) : null, 6: { s: 'vazio' } };
  el.innerHTML = `<div class="rp-g-noel">${window.raspadinhaSvgNoel ? window.raspadinhaSvgNoel() : ''}</div>
    <div class="rp-g-tit">${_rpEsc(c.titulo || 'Raspe e ganhe')}</div>
    <div class="rp-g-sub">${_rpEsc(c.subtitulo || `${c.chances} ${c.chances == 1 ? 'chance' : 'chances'}${it ? ` · ache o Papai Noel e ganhe ${it.name}` : ''}`)}</div>
    <div class="rp-g-cartela">${Array.from({ length: 9 }, (_, i) => abertos[i] ? `<div class="ab">${fig(abertos[i])}</div>` : '<div>RASPE</div>').join('')}</div>`;
}

function raspadinhaCampo(k, v) { _rpCfg[k] = v; _rpSujo = true; if (k === 'titulo' || k === 'subtitulo' || k === 'chances') _rpDesenharPrevia(); }
function raspadinhaPremio(i, k, v) {
  const p = _rpCfg.premios[i]; if (!p) return;
  p[k] = v; _rpSujo = true;
  if (k === 'tipo') {
    if (v === 'produto' && !p.produto_id) { const f = _rpProdutos.find(x => x.image_url) || _rpProdutos[0]; if (f) p.produto_id = f.id; }
    if (v === 'percent' && !(p.valor > 0)) p.valor = 10;
    if (v === 'fixed' && !(p.valor > 0)) p.valor = 5;
    _rpRenderPremios();
    return;
  }
  if (k === 'produto_id') { _rpRenderPremios(); return; }
  const t = document.getElementById('rp-txt-' + i); if (t) t.innerHTML = _rpExplica(p);
  if (k === 'valor') _rpDesenharPrevia();
}
function raspadinhaAddPremio() {
  if (_rpCfg.premios.length >= 6) return;
  _rpCfg.premios.push({ id: 'p' + Date.now().toString(36), tipo: 'percent', produto_id: null, valor: 10, ganhadores: 0, a_cada: 10 });
  _rpSujo = true; _rpRenderPremios();
}
function raspadinhaDelPremio(i) {
  if (_rpCfg.premios.length <= 1) return;
  _rpCfg.premios.splice(i, 1); _rpSujo = true; _rpRenderPremios();
}
function raspadinhaToggleAtivo() {
  _rpCfg.ativo = !_rpCfg.ativo; _rpSujo = true; _rpPreencher();
  raspadinhaSalvar(true);
}

function _rpValidar() {
  const ps = _rpCfg.premios;
  if (!ps.length) return 'Coloque pelo menos 1 prêmio na raspadinha.';
  for (let i = 0; i < ps.length; i++) {
    const p = ps[i];
    if (p.tipo === 'produto' && !_rpProduto(p.produto_id)) return `Escolha o produto do prêmio ${i + 1}.`;
    if ((p.tipo === 'percent' || p.tipo === 'fixed') && !(p.valor > 0)) return `Coloque o valor do desconto do prêmio ${i + 1}.`;
    if (p.tipo === 'percent' && p.valor > 100) return `O desconto do prêmio ${i + 1} passa de 100%.`;
    if (!(parseInt(p.a_cada, 10) >= 1)) return `Diga a cada quantos participantes sai o prêmio ${i + 1}.`;
  }
  return '';
}

async function raspadinhaSalvar(silencioso) {
  const erro = _rpValidar();
  if (erro) { sbToast('err', erro); if (silencioso) { _rpCfg.ativo = false; _rpPreencher(); } return; }
  const btn = document.getElementById('rp-salvar');
  if (btn) { btn.disabled = true; btn.textContent = 'Salvando...'; }
  const c = _rpCfg;
  const cfg = {
    ativo: !!c.ativo, titulo: String(c.titulo || 'Raspe e ganhe').trim().slice(0, 40), subtitulo: String(c.subtitulo || '').trim().slice(0, 90),
    chances: Math.min(9, Math.max(1, parseInt(c.chances, 10) || 3)), pedir_whatsapp: c.pedir_whatsapp !== false, abrir_sozinha: c.abrir_sozinha !== false,
    frequencia: c.frequencia || 'unica', validade_min: Math.max(1, parseInt(c.validade_min, 10) || 5),
    validade_horas: Math.max(1, Math.ceil((parseInt(c.validade_min, 10) || 5) / 60)), pedido_minimo: Math.max(0, parseFloat(c.pedido_minimo) || 0),
    premios: c.premios.map(p => ({
      id: p.id, tipo: p.tipo, produto_id: p.tipo === 'produto' ? Number(p.produto_id) : null,
      valor: p.tipo === 'percent' || p.tipo === 'fixed' ? (parseFloat(p.valor) || 0) : 0,
      ganhadores: Math.max(0, parseInt(p.ganhadores, 10) || 0), a_cada: Math.max(1, parseInt(p.a_cada, 10) || 1)
    }))
  };
  try {
    const { error } = await sb.from('store_config').update({ raspadinha_config: JSON.stringify(cfg) }).eq('tenant_id', _rpTid());
    if (error) throw error;
    _rpSujo = false;
    sbToast('ok', cfg.ativo ? 'Raspadinha salva e ligada no cardápio.' : 'Raspadinha salva. Ela está desligada no cardápio.');
  } catch (e) {
    sbToast('err', 'Não foi possível salvar a raspadinha: ' + (e?.message || e));
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Salvar raspadinha'; }
  }
}

async function raspadinhaVerComoCliente() {
  await _rpCarregarCartela();
  if (!window.raspadinhaPrevia) { sbToast('err', 'Não foi possível abrir a prévia.'); return; }
  const erro = _rpValidar();
  if (erro) { sbToast('err', erro); return; }
  const c = _rpCfg;
  window.raspadinhaPrevia({
    titulo: c.titulo, subtitulo: c.subtitulo, chances: c.chances, frequencia: c.frequencia, pedido_minimo: c.pedido_minimo, validade_min: c.validade_min,
    premios: c.premios.map(p => {
      const it = p.tipo === 'produto' ? _rpProduto(p.produto_id) : null;
      return { tipo: p.tipo, valor: p.valor, figura: _rpFigura(p).s, texto: _rpTexto(p), produto: it ? { id: it.id, nome: it.name, foto: it.image_url || '' } : null };
    })
  });
}

async function raspadinhaZerar() {
  if (!confirm('Zerar a contagem de participantes e de ganhadores?\n\nOs prêmios voltam a sair do começo, como numa promoção nova. Quem já jogou continua no histórico.')) return;
  try {
    const r = await fetch('/api/raspadinha/zerar', { method: 'POST', headers: { 'x-tenant-id': _rpTid(), ...(_rpTok() ? { Authorization: 'Bearer ' + _rpTok() } : {}) } });
    const d = await r.json();
    if (!d.ok) throw new Error(d.error || 'erro');
    sbToast('ok', 'Contagem zerada. A raspadinha começa uma rodada nova.');
    _rpCarregarResumo();
  } catch (e) { sbToast('err', 'Não foi possível zerar: ' + (e?.message || e)); }
}

async function _rpCarregarResumo() {
  try {
    const r = await fetch('/api/raspadinha/resumo', { headers: { 'x-tenant-id': _rpTid(), ...(_rpTok() ? { Authorization: 'Bearer ' + _rpTok() } : {}) } });
    const d = await r.json();
    if (!d.ok) return;
    _rpResumo = d;
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    set('rp-st-part', d.participantes); set('rp-st-hoje', d.jogos_hoje); set('rp-st-gan', d.ganhadores);
    set('rp-st-ped', d.pedidos); set('rp-st-vendas', _rpMoney(d.vendas)); set('rp-st-cont', d.contatos);
    if (!_rpSujo) _rpRenderPremios();
    const box = document.getElementById('rp-ultimos'); if (!box) return;
    if (!d.ultimos.length) { box.innerHTML = '<div style="font-size:12.5px;color:var(--muted);padding:6px 2px">Ninguém raspou ainda. Com a raspadinha ligada, ela abre no cardápio para o cliente raspar.</div>'; return; }
    const quando = s => { const dt = new Date(String(s).replace(' ', 'T') + 'Z'); return isNaN(dt) ? '' : dt.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }); };
    const tel = p => { const x = String(p || '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, ''); return x.length >= 10 ? `(${x.slice(0, 2)}) ${x.slice(2, -4)}-${x.slice(-4)}` : (x || '—'); };
    box.innerHTML = `<table class="rp-tab"><thead><tr><th>Quando</th><th>Nº</th><th>Cliente</th><th>Resultado</th><th>Cupom</th><th>Usou?</th></tr></thead><tbody>` +
      d.ultimos.map(u => `<tr>
        <td>${quando(u.created_at)}</td>
        <td>${u.participante || '—'}</td>
        <td>${u.nome ? _rpEsc(u.nome) + '<br>' : ''}<span style="color:var(--muted)">${tel(u.phone)}</span></td>
        <td>${u.status === 'ganhou' && u.premio ? `<b>${_rpEsc(u.premio.texto)}</b>` : u.status === 'jogando' ? '<span style="color:var(--muted)">Ainda raspando</span>' : '<span style="color:var(--muted)">Não ganhou</span>'}</td>
        <td>${u.cupom_code ? `<code style="font-size:12px">${_rpEsc(u.cupom_code)}</code>` : '—'}</td>
        <td>${u.pedido ? `<b style="color:var(--success,#22c55e)">Pedido #${_rpEsc(u.pedido)}</b>` : (u.cupom_code ? '<span style="color:var(--muted)">Ainda não</span>' : '—')}</td>
      </tr>`).join('') + '</tbody></table>';
  } catch (e) {}
}
