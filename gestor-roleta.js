// ══════════════════════════════════════════════════════════════
//  MARKETING → ROLETA DE PRÊMIOS
// ══════════════════════════════════════════════════════════════
// O gestor monta a roleta que aparece no cardápio: os prêmios (desconto
// em %, desconto em R$, entrega grátis ou "sem prêmio"), a chance de
// cada um, a cor, e as regras (pedir WhatsApp, quantas vezes o cliente
// pode girar, validade do prêmio, pedido mínimo).
// Fica salva em store_config.roleta_config. O sorteio é no servidor
// (/api/roleta/girar) e o prêmio vira um cupom de uso único do cliente.
// ══════════════════════════════════════════════════════════════

const ROLETA_PADRAO = {
  ativo: false,
  titulo: 'Gire e ganhe',
  subtitulo: '',
  pedir_whatsapp: true,
  frequencia: 'dia',
  validade_horas: 24,
  pedido_minimo: 0,
  fatias: [
    { tipo: 'percent', valor: 10, texto: '10% OFF',        chance: 15, cor: '' },
    { tipo: 'frete',   valor: 0,  texto: 'Entrega grátis', chance: 15, cor: '' },
    { tipo: 'percent', valor: 5,  texto: '5% OFF',         chance: 25, cor: '' },
    { tipo: 'nada',    valor: 0,  texto: 'Tente amanhã',   chance: 15, cor: '' },
    { tipo: 'fixed',   valor: 5,  texto: 'R$ 5 OFF',       chance: 8,  cor: '' },
    { tipo: 'percent', valor: 15, texto: '15% OFF',        chance: 5,  cor: '' },
    { tipo: 'fixed',   valor: 3,  texto: 'R$ 3 OFF',       chance: 12, cor: '' },
    { tipo: 'nada',    valor: 0,  texto: 'Quase!',         chance: 5,  cor: '' }
  ]
};
let _rlCfg = null;
let _rlSujo = false;

function _rlEsc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function _rlMoney(v) { return 'R$ ' + (Number(v) || 0).toFixed(2).replace('.', ','); }
function _rlTid() { try { return _sessao?.tenant_id || JSON.parse(sessionStorage.getItem('sys_session') || '{}').tenant_id || ''; } catch (e) { return ''; } }
function _rlTextoAuto(f) {
  if (f.tipo === 'percent') return `${String(f.valor || 0).replace('.', ',')}% OFF`;
  if (f.tipo === 'fixed') return `R$ ${String(+(f.valor || 0)).replace('.', ',')} OFF`;
  if (f.tipo === 'frete') return 'Entrega grátis';
  return 'Tente amanhã';
}

// Carrega o desenho da roda do cardápio (o mesmo que o cliente vê)
function _rlCarregarRoda() {
  if (window.roletaDesenharEm) return Promise.resolve();
  if (window._rlCarregando) return window._rlCarregando;
  window.__roletaSemAuto = true; // no gestor ela nunca abre sozinha
  // Mesma fonte do cardápio na roda (o gestor não carrega ela por padrão)
  if (!document.getElementById('rl-fonte')) {
    const l = document.createElement('link'); l.id = 'rl-fonte'; l.rel = 'stylesheet';
    l.href = 'https://fonts.googleapis.com/css2?family=Bebas+Neue&display=swap';
    document.head.appendChild(l);
  }
  window._rlCarregando = new Promise((ok) => {
    const s = document.createElement('script');
    s.src = '/cardapio/cardapio-roleta.js?v=' + Date.now();
    s.onload = ok; s.onerror = ok;
    document.head.appendChild(s);
  });
  return window._rlCarregando;
}

async function roletaRender() {
  const pg = document.getElementById('page-roleta');
  if (!pg) return;
  if (!pg.dataset.montada) { pg.innerHTML = _rlEsqueleto(); pg.dataset.montada = '1'; }
  await _rlCarregarRoda();
  if (!_rlCfg || !_rlSujo) {
    try {
      const { data } = await sb.from('store_config').select('roleta_config').eq('tenant_id', _rlTid()).single();
      const raw = data?.roleta_config;
      const c = raw ? (typeof raw === 'string' ? JSON.parse(raw) : raw) : null;
      _rlCfg = c && Array.isArray(c.fatias) && c.fatias.length ? { ...ROLETA_PADRAO, ...c } : JSON.parse(JSON.stringify(ROLETA_PADRAO));
    } catch (e) { _rlCfg = JSON.parse(JSON.stringify(ROLETA_PADRAO)); }
    _rlSujo = false;
  }
  _rlPreencher();
  _rlCarregarResumo();
}

function _rlEsqueleto() {
  return `
  <div class="gz-page-head">
    <div>
      <div class="gz-page-title">Roleta de prêmios</div>
      <div class="gz-page-sub">Aparece como um cartão no cardápio. O cliente toca, gira e ganha um prêmio para usar no pedido</div>
    </div>
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <button class="btn bg" onclick="roletaVerComoCliente()">Girar como o cliente</button>
      <button class="btn bp" id="rl-salvar" onclick="roletaSalvar()">Salvar roleta</button>
    </div>
  </div>

  <div class="gz-stats-grid" style="grid-template-columns:repeat(auto-fit,minmax(150px,1fr))">
    <div class="gz-stat-card" style="--sc:#f59e0b"><div class="gz-stat-val" id="rl-st-hoje">0</div><div class="gz-stat-lbl">Giros hoje</div></div>
    <div class="gz-stat-card" style="--sc:#8b5cf6"><div class="gz-stat-val" id="rl-st-total">0</div><div class="gz-stat-lbl">Giros no total</div></div>
    <div class="gz-stat-card" style="--sc:#22c55e"><div class="gz-stat-val" id="rl-st-pedidos">0</div><div class="gz-stat-lbl">Pedidos com prêmio</div></div>
    <div class="gz-stat-card" style="--sc:#0ea5e9"><div class="gz-stat-val" id="rl-st-vendas">R$ 0,00</div><div class="gz-stat-lbl">Vendas com prêmio</div></div>
    <div class="gz-stat-card" style="--sc:#ec4899"><div class="gz-stat-val" id="rl-st-contatos">0</div><div class="gz-stat-lbl">WhatsApps coletados</div></div>
  </div>

  <div class="rl-g-grid">
    <div style="display:flex;flex-direction:column;gap:14px;min-width:0">
      <div class="pf-card">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px">
          <div>
            <div class="pf-card-title">Roleta no cardápio</div>
            <div class="pf-card-sub" id="rl-status-txt">Desligada: o cliente não vê a roleta</div>
          </div>
          <div class="toggle" id="rl-ativo" role="switch" tabindex="0" onclick="roletaToggleAtivo()" onkeydown="if(event.key===' '||event.key==='Enter'){event.preventDefault();roletaToggleAtivo()}"></div>
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px;margin-top:14px">
          <div><label class="form-label" for="rl-titulo">Título</label><input class="form-input" id="rl-titulo" maxlength="40" oninput="roletaCampo('titulo', this.value)"></div>
          <div><label class="form-label" for="rl-sub">Texto abaixo do título (opcional)</label><input class="form-input" id="rl-sub" maxlength="90" placeholder="Ex: Um giro por dia. Boa sorte!" oninput="roletaCampo('subtitulo', this.value)"></div>
        </div>
      </div>

      <div class="pf-card">
        <div class="pf-card-title">Prêmios da roleta</div>
        <div class="pf-card-sub">Cada linha é uma fatia. A chance diz quantas vezes em cada 100 giros a roleta para nela.</div>
        <div id="rl-fatias" style="margin-top:12px;display:flex;flex-direction:column;gap:8px"></div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:10px;flex-wrap:wrap">
          <button class="btn bg" id="rl-add" onclick="roletaAddFatia()">+ Adicionar prêmio</button>
          <div id="rl-soma" style="font-size:12px;font-weight:700"></div>
        </div>
      </div>

      <div class="pf-card">
        <div class="pf-card-title">Regras</div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px;margin-top:12px">
          <div>
            <label class="form-label" for="rl-freq">Quantas vezes o cliente pode girar</label>
            <select class="form-input" id="rl-freq" onchange="roletaCampo('frequencia', this.value)">
              <option value="dia">Uma vez por dia</option>
              <option value="semana">Uma vez por semana</option>
              <option value="unica">Uma vez só</option>
            </select>
          </div>
          <div>
            <label class="form-label" for="rl-val">O prêmio vale por</label>
            <select class="form-input" id="rl-val" onchange="roletaCampo('validade_horas', +this.value)">
              <option value="2">2 horas</option><option value="6">6 horas</option><option value="12">12 horas</option>
              <option value="24">1 dia</option><option value="48">2 dias</option><option value="72">3 dias</option><option value="168">7 dias</option>
            </select>
          </div>
          <div>
            <label class="form-label" for="rl-min">Pedido mínimo para usar o prêmio</label>
            <input class="form-input" id="rl-min" type="number" min="0" step="0.01" placeholder="Sem mínimo" oninput="roletaCampo('pedido_minimo', parseFloat(this.value) || 0)">
          </div>
        </div>
        <label style="display:flex;align-items:flex-start;gap:10px;margin-top:12px;cursor:pointer;font-size:13px">
          <input type="checkbox" id="rl-wa" style="width:17px;height:17px;margin-top:1px;flex-shrink:0" onchange="roletaCampo('pedir_whatsapp', this.checked)">
          <span><b>Pedir o WhatsApp para girar</b> (recomendado)
            <span style="display:block;color:var(--muted);font-size:12px;margin-top:2px">O prêmio fica preso ao número do cliente: ninguém usa o prêmio de outra pessoa, e cada número gira só no limite escolhido. Você ainda ganha o contato.</span>
          </span>
        </label>
      </div>
    </div>

    <div class="rl-g-lado">
      <div class="pf-card" style="text-align:center">
        <div class="pf-card-title" style="text-align:left">Como fica</div>
        <div class="rl-g-prev"><svg id="rl-prev" viewBox="0 0 400 400" role="img" aria-label="Prévia da roleta"></svg>
          <div class="rl-g-ponteiro"></div></div>
        <button class="btn bp" style="width:100%" onclick="roletaVerComoCliente()">Girar como o cliente</button>
        <div style="font-size:11.5px;color:var(--muted);margin-top:8px">Na prévia o giro é de teste: não gera cupom nem conta como giro.</div>
      </div>
    </div>
  </div>

  <div class="pf-card" style="margin-top:14px">
    <div class="pf-card-title">Últimos giros</div>
    <div class="pf-card-sub">Quem girou, o que ganhou e se já usou no pedido</div>
    <div id="rl-ultimos" style="margin-top:10px;overflow-x:auto"></div>
  </div>

  <style>
    .rl-g-grid{display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:14px;margin-top:14px;align-items:start}
    .rl-g-lado{position:sticky;top:12px}
    .rl-g-prev{position:relative;width:100%;max-width:260px;margin:10px auto 14px}
    .rl-g-prev svg{width:100%;height:auto;display:block;filter:drop-shadow(0 10px 16px rgba(0,0,0,.35))}
    .rl-g-ponteiro{position:absolute;left:50%;top:-6px;width:22px;height:30px;transform:translateX(-50%);
      background:linear-gradient(160deg,#fff3c4,#e9b23a 45%,#8a5208);clip-path:polygon(50% 100%,0 25%,20% 0,80% 0,100% 25%);filter:drop-shadow(0 2px 2px rgba(0,0,0,.4))}
    .rl-f{display:grid;grid-template-columns:28px 150px 84px minmax(110px,1fr) 78px 38px 34px;gap:6px;align-items:center;padding:8px;border:1px solid var(--border);border-radius:10px;background:var(--surface2)}
    .rl-f .rl-n{width:22px;height:22px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:800;color:#fff;border:2px solid rgba(255,255,255,.4)}
    .rl-f .form-input{padding:8px 9px;font-size:13px;min-width:0}
    .rl-f input[type=color]{width:36px;height:34px;padding:2px;border:1px solid var(--border);border-radius:8px;background:var(--surface);cursor:pointer}
    .rl-f .rl-del{width:32px;height:32px;border-radius:8px;border:1px solid var(--border);background:transparent;color:var(--muted);cursor:pointer;font-size:15px}
    .rl-f .rl-del:hover{color:#ef4444;border-color:rgba(239,68,68,.4)}
    .rl-f .rl-pct{position:relative}
    .rl-f .rl-pct span{position:absolute;right:9px;top:50%;transform:translateY(-50%);font-size:12px;color:var(--muted);pointer-events:none}
    .rl-f .rl-ch{display:none;font-weight:500}
    .rl-cab{display:grid;grid-template-columns:28px 150px 84px minmax(110px,1fr) 78px 38px 34px;gap:6px;padding:0 9px;font-size:11px;font-weight:700;color:var(--muted)}
    .rl-tab{width:100%;border-collapse:collapse;font-size:12.5px;min-width:560px}
    .rl-tab th{text-align:left;color:var(--muted);font-weight:700;font-size:11.5px;padding:8px;border-bottom:1px solid var(--border)}
    .rl-tab td{padding:9px 8px;border-bottom:1px solid var(--border)}
    @media(max-width:900px){.rl-g-grid{grid-template-columns:1fr}.rl-g-lado{position:static;order:-1}}
    @media(max-width:640px){
      .rl-cab{display:none}
      .rl-f .rl-ch{display:inline}
      .rl-f .rl-chw input{padding-right:96px!important}
      .rl-f{grid-template-columns:28px 1fr 1fr 38px 34px;grid-template-areas:"n tipo tipo cor del" "n valor chance chance chance" "n texto texto texto texto"}
      .rl-f>:nth-child(1){grid-area:n;align-self:start;margin-top:6px}.rl-f>:nth-child(2){grid-area:tipo}.rl-f>:nth-child(3){grid-area:valor}
      .rl-f>:nth-child(4){grid-area:texto}.rl-f>:nth-child(5){grid-area:chance}.rl-f>:nth-child(6){grid-area:cor}.rl-f>:nth-child(7){grid-area:del}
    }
  </style>`;
}

function _rlPreencher() {
  const c = _rlCfg;
  const set = (id, v) => { const el = document.getElementById(id); if (el && document.activeElement !== el) el.value = v; };
  set('rl-titulo', c.titulo || '');
  set('rl-sub', c.subtitulo || '');
  set('rl-freq', c.frequencia || 'dia');
  set('rl-val', String(c.validade_horas || 24));
  set('rl-min', c.pedido_minimo ? c.pedido_minimo : '');
  const wa = document.getElementById('rl-wa'); if (wa) wa.checked = c.pedir_whatsapp !== false;
  const tg = document.getElementById('rl-ativo');
  if (tg) { tg.classList.toggle('on', !!c.ativo); tg.setAttribute('aria-checked', c.ativo ? 'true' : 'false'); }
  const st = document.getElementById('rl-status-txt');
  if (st) st.textContent = c.ativo ? 'Ligada: o cartão da roleta aparece no cardápio, acima das categorias' : 'Desligada: o cliente não vê a roleta';
  _rlRenderFatias();
}

function _rlCoresPadrao() {
  // Mesmas cores que o cardápio usa quando a fatia não tem cor escolhida
  let ac = '#f97316';
  try { const v = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(); if (/^#[0-9a-f]{6}$/i.test(v)) ac = v; } catch (e) {}
  return [ac, '#2b1458', '#e11d48', '#0f766e', '#a0450f', '#1d4ed8', '#b45309', '#7e22ce'];
}

function _rlRenderFatias() {
  const box = document.getElementById('rl-fatias'); if (!box) return;
  const fs = _rlCfg.fatias;
  const pad = _rlCoresPadrao();
  const corDe = (f, i) => f.cor || (f.tipo === 'nada' ? (i % 2 ? '#1f1a2e' : '#2a2440') : pad[i % pad.length]);
  box.innerHTML = `<div class="rl-cab"><span></span><span>Prêmio</span><span>Valor</span><span>Texto na roleta</span><span>Chance</span><span>Cor</span><span></span></div>` +
    fs.map((f, i) => `
    <div class="rl-f">
      <div class="rl-n" style="background:${corDe(f, i)}">${i + 1}</div>
      <select class="form-input" aria-label="Prêmio da fatia ${i + 1}" onchange="roletaFatia(${i},'tipo',this.value)">
        <option value="percent" ${f.tipo === 'percent' ? 'selected' : ''}>Desconto em %</option>
        <option value="fixed" ${f.tipo === 'fixed' ? 'selected' : ''}>Desconto em R$</option>
        <option value="frete" ${f.tipo === 'frete' ? 'selected' : ''}>Entrega grátis</option>
        <option value="nada" ${f.tipo === 'nada' ? 'selected' : ''}>Sem prêmio</option>
      </select>
      <div class="rl-pct"><input class="form-input" type="number" min="0" step="${f.tipo === 'percent' ? '1' : '0.5'}" aria-label="Valor da fatia ${i + 1}"
        value="${f.tipo === 'frete' || f.tipo === 'nada' ? '' : (f.valor || '')}" ${f.tipo === 'frete' || f.tipo === 'nada' ? 'disabled placeholder="—"' : ''}
        oninput="roletaFatia(${i},'valor',parseFloat(this.value)||0)" style="padding-right:28px;width:100%">${f.tipo === 'percent' ? '<span>%</span>' : f.tipo === 'fixed' ? '<span>R$</span>' : ''}</div>
      <input class="form-input" maxlength="24" aria-label="Texto da fatia ${i + 1}" value="${_rlEsc(f.texto)}" oninput="roletaFatia(${i},'texto',this.value)">
      <div class="rl-pct rl-chw"><input class="form-input" type="number" min="0" max="100" step="1" aria-label="Chance da fatia ${i + 1} em porcentagem" value="${f.chance ?? ''}" oninput="roletaFatia(${i},'chance',parseFloat(this.value)||0)" style="padding-right:22px;width:100%"><span>%<b class="rl-ch"> de chance</b></span></div>
      <input type="color" aria-label="Cor da fatia ${i + 1}" value="${corDe(f, i)}" oninput="roletaFatia(${i},'cor',this.value)">
      <button class="rl-del" title="Tirar este prêmio" aria-label="Tirar o prêmio ${i + 1}" onclick="roletaDelFatia(${i})" ${fs.length <= 2 ? 'disabled' : ''}>✕</button>
    </div>`).join('');
  const soma = fs.reduce((a, f) => a + (parseFloat(f.chance) || 0), 0);
  const el = document.getElementById('rl-soma');
  if (el) {
    el.textContent = Math.abs(soma - 100) < 0.01 ? 'Chances somam 100% ✓' : `Chances somam ${String(+soma.toFixed(1)).replace('.', ',')}% (o ideal é 100%)`;
    el.style.color = Math.abs(soma - 100) < 0.01 ? 'var(--success,#22c55e)' : '#f59e0b';
  }
  const add = document.getElementById('rl-add'); if (add) add.disabled = fs.length >= 12;
  _rlDesenharPrevia();
}

function _rlDesenharPrevia() {
  const svg = document.getElementById('rl-prev');
  if (svg && window.roletaDesenharEm) window.roletaDesenharEm(svg, _rlCfg.fatias);
}

function roletaCampo(k, v) { _rlCfg[k] = v; _rlSujo = true; }
function roletaFatia(i, k, v) {
  const f = _rlCfg.fatias[i]; if (!f) return;
  const textoEraAuto = !f.texto || f.texto === _rlTextoAuto(f);
  f[k] = v;
  if ((k === 'tipo' || k === 'valor') && textoEraAuto) f.texto = _rlTextoAuto(f);
  if (k === 'tipo' && (v === 'frete' || v === 'nada')) f.valor = 0;
  _rlSujo = true;
  // Tipo muda os campos da linha; o resto só redesenha a prévia (não perde o foco)
  if (k === 'tipo') _rlRenderFatias();
  else {
    if (k === 'valor' && textoEraAuto) { const inp = document.querySelectorAll('#rl-fatias .rl-f')[i]?.querySelectorAll('input')[1]; if (inp) inp.value = f.texto; }
    const soma = _rlCfg.fatias.reduce((a, x) => a + (parseFloat(x.chance) || 0), 0);
    const el = document.getElementById('rl-soma');
    if (el) { el.textContent = Math.abs(soma - 100) < 0.01 ? 'Chances somam 100% ✓' : `Chances somam ${String(+soma.toFixed(1)).replace('.', ',')}% (o ideal é 100%)`; el.style.color = Math.abs(soma - 100) < 0.01 ? 'var(--success,#22c55e)' : '#f59e0b'; }
    if (k === 'cor') { const n = document.querySelectorAll('#rl-fatias .rl-n')[i]; if (n) n.style.background = v; }
    _rlDesenharPrevia();
  }
}
function roletaAddFatia() {
  if (_rlCfg.fatias.length >= 12) return;
  _rlCfg.fatias.push({ tipo: 'percent', valor: 5, texto: '5% OFF', chance: 0, cor: '' });
  _rlSujo = true; _rlRenderFatias();
}
function roletaDelFatia(i) {
  if (_rlCfg.fatias.length <= 2) return;
  _rlCfg.fatias.splice(i, 1); _rlSujo = true; _rlRenderFatias();
}
function roletaToggleAtivo() {
  _rlCfg.ativo = !_rlCfg.ativo; _rlSujo = true; _rlPreencher();
  roletaSalvar(true);
}

function _rlValidar() {
  const fs = _rlCfg.fatias;
  if (fs.length < 2) return 'Coloque pelo menos 2 prêmios na roleta.';
  for (let i = 0; i < fs.length; i++) {
    const f = fs[i];
    if (!String(f.texto || '').trim()) return `Escreva o texto da fatia ${i + 1}.`;
    if ((f.tipo === 'percent' || f.tipo === 'fixed') && !(f.valor > 0)) return `Coloque o valor do desconto da fatia ${i + 1}.`;
    if (f.tipo === 'percent' && f.valor > 100) return `O desconto da fatia ${i + 1} passa de 100%.`;
  }
  const soma = fs.reduce((a, f) => a + (parseFloat(f.chance) || 0), 0);
  if (soma <= 0) return 'Coloque a chance dos prêmios (a soma ideal é 100%).';
  if (!fs.some(f => f.tipo !== 'nada' && (parseFloat(f.chance) || 0) > 0)) return 'Pelo menos um prêmio de verdade precisa ter chance de sair.';
  return '';
}

async function roletaSalvar(silencioso) {
  const erro = _rlValidar();
  if (erro) { sbToast('err', erro); if (silencioso) { _rlCfg.ativo = false; _rlPreencher(); } return; }
  const btn = document.getElementById('rl-salvar');
  if (btn) { btn.disabled = true; btn.textContent = 'Salvando...'; }
  const cfg = {
    ativo: !!_rlCfg.ativo, titulo: String(_rlCfg.titulo || 'Gire e ganhe').trim().slice(0, 40), subtitulo: String(_rlCfg.subtitulo || '').trim().slice(0, 90),
    pedir_whatsapp: _rlCfg.pedir_whatsapp !== false, frequencia: _rlCfg.frequencia || 'dia',
    validade_horas: parseInt(_rlCfg.validade_horas, 10) || 24, pedido_minimo: Math.max(0, parseFloat(_rlCfg.pedido_minimo) || 0),
    fatias: _rlCfg.fatias.map(f => ({ tipo: f.tipo, valor: f.tipo === 'frete' || f.tipo === 'nada' ? 0 : (parseFloat(f.valor) || 0), texto: String(f.texto || '').trim().slice(0, 24), chance: Math.max(0, parseFloat(f.chance) || 0), cor: /^#[0-9a-f]{6}$/i.test(f.cor || '') ? f.cor : '' }))
  };
  try {
    const { error } = await sb.from('store_config').update({ roleta_config: JSON.stringify(cfg) }).eq('tenant_id', _rlTid());
    if (error) throw error;
    _rlSujo = false;
    sbToast('ok', cfg.ativo ? 'Roleta salva e ligada no cardápio.' : 'Roleta salva. Ela está desligada no cardápio.');
  } catch (e) {
    sbToast('err', 'Não foi possível salvar a roleta: ' + (e?.message || e));
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Salvar roleta'; }
  }
}

async function roletaVerComoCliente() {
  await _rlCarregarRoda();
  if (!window.roletaPrevia) { sbToast('err', 'Não foi possível abrir a prévia.'); return; }
  const erro = _rlValidar();
  if (erro) { sbToast('err', erro); return; }
  window.roletaPrevia({ ..._rlCfg, ativo: true });
}

async function _rlCarregarResumo() {
  try {
    const tok = (() => { try { return JSON.parse(sessionStorage.getItem('sys_session') || '{}').token || ''; } catch (e) { return ''; } })();
    const r = await fetch('/api/roleta/resumo', { headers: { 'x-tenant-id': _rlTid(), ...(tok ? { Authorization: 'Bearer ' + tok } : {}) } });
    const d = await r.json();
    if (!d.ok) return;
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    set('rl-st-hoje', d.giros_hoje); set('rl-st-total', d.giros); set('rl-st-pedidos', d.pedidos);
    set('rl-st-vendas', _rlMoney(d.vendas)); set('rl-st-contatos', d.contatos);
    const box = document.getElementById('rl-ultimos'); if (!box) return;
    if (!d.ultimos.length) { box.innerHTML = '<div style="font-size:12.5px;color:var(--muted);padding:6px 2px">Ninguém girou ainda. Com a roleta ligada, o cartão dela aparece no cardápio para o cliente tocar e girar.</div>'; return; }
    const quando = s => { const dt = new Date(String(s).replace(' ', 'T') + 'Z'); return isNaN(dt) ? '' : dt.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }); };
    const tel = p => { const x = String(p || '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, ''); return x.length >= 10 ? `(${x.slice(0, 2)}) ${x.slice(2, -4)}-${x.slice(-4)}` : (x || '—'); };
    box.innerHTML = `<table class="rl-tab"><thead><tr><th>Quando</th><th>Cliente</th><th>Ganhou</th><th>Cupom</th><th>Usou?</th></tr></thead><tbody>` +
      d.ultimos.map(u => `<tr>
        <td>${quando(u.created_at)}</td>
        <td>${u.nome ? _rlEsc(u.nome) + '<br>' : ''}<span style="color:var(--muted)">${tel(u.phone)}</span></td>
        <td>${u.premio && u.premio.tipo !== 'nada' ? _rlEsc(u.premio.texto) : '<span style="color:var(--muted)">Sem prêmio</span>'}</td>
        <td>${u.cupom_code ? `<code style="font-size:12px">${_rlEsc(u.cupom_code)}</code>` : '—'}</td>
        <td>${u.pedido ? `<b style="color:var(--success,#22c55e)">Pedido #${_rlEsc(u.pedido)}</b>` : (u.cupom_code ? '<span style="color:var(--muted)">Ainda não</span>' : '—')}</td>
      </tr>`).join('') + '</tbody></table>';
  } catch (e) {}
}
