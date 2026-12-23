// ══════════════════════════════════════════════════════════════
//  MARKETING → CUPOM POR LINK
// ══════════════════════════════════════════════════════════════
// O gestor cria um link com cupom para uma pessoa divulgar (influencer,
// parceiro, cliente). Quem abre o link cai no cardápio com o cupom já
// guardado, e ele entra sozinho no carrinho. A tela mostra, por link,
// quantos abriram, quantas pessoas entraram no cardápio, quantos pedidos
// usaram o cupom e quanto venderam. Rotas em routes.js (/api/cupom-links).
// ══════════════════════════════════════════════════════════════

let _lkLista = [], _lkProdutos = null;
function _lkEsc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function _lkMoney(v) { return 'R$ ' + (Number(v) || 0).toFixed(2).replace('.', ','); }
function _lkTid() { try { return _sessao?.tenant_id || JSON.parse(sessionStorage.getItem('sys_session') || '{}').tenant_id || ''; } catch (e) { return ''; } }
function _lkHeaders(json) {
  let tok = ''; try { tok = JSON.parse(sessionStorage.getItem('sys_session') || '{}').token || ''; } catch (e) {}
  return { 'x-tenant-id': _lkTid(), ...(tok ? { Authorization: 'Bearer ' + tok } : {}), ...(json ? { 'Content-Type': 'application/json' } : {}) };
}
function _lkUrl(l) { return location.origin + '/c/' + l.token; }
function _lkDesconto(c) {
  if (!c || !c.existe) return 'Cupom apagado';
  if (c.type === 'percent' || c.type === '%') return `${String(+c.value).replace('.', ',')}% de desconto`;
  if (c.type === 'fixed') return `${_lkMoney(c.value)} de desconto`;
  if (c.type === 'frete') return 'Entrega grátis';
  if (c.type === 'produto') return `${c.produto_nome || 'Produto'} grátis`;
  return 'Desconto';
}
// Código sugerido a partir do nome: "Maria Silva" + 10% → MARIA10
function _lkSugerirCodigo() {
  const cod = document.getElementById('lk-code');
  if (!cod || cod.dataset.mexeu) return;
  const nome = (document.getElementById('lk-nome')?.value || '').trim().split(/\s+/)[0] || '';
  const tipo = document.getElementById('lk-tipo')?.value;
  const val = parseFloat(document.getElementById('lk-valor')?.value) || 0;
  const base = nome.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
  const fim = tipo === 'percent' && val ? String(Math.round(val)) : tipo === 'frete' ? 'FRETE' : tipo === 'produto' ? 'BRINDE' : tipo === 'fixed' && val ? String(Math.round(val)) + 'OFF' : '';
  cod.value = base ? (base + fim).slice(0, 20) : '';
}

async function linksRender() {
  const pg = document.getElementById('page-links');
  if (!pg) return;
  if (!pg.dataset.montada) { pg.innerHTML = _lkEsqueleto(); pg.dataset.montada = '1'; }
  _lkTipoMudou();
  await _lkCarregar();
}

function _lkEsqueleto() {
  return `
  <div class="gz-page-head">
    <div>
      <div class="gz-page-title">Cupom por link</div>
      <div class="gz-page-sub">Crie um link com desconto para uma pessoa divulgar. Quem abre já entra no cardápio com o cupom aplicado, e você vê quantos abriram e quantos compraram</div>
    </div>
  </div>

  <div class="gz-stats-grid" style="grid-template-columns:repeat(auto-fit,minmax(150px,1fr))">
    <div class="gz-stat-card" style="--sc:#8b5cf6"><div class="gz-stat-val" id="lk-st-links">0</div><div class="gz-stat-lbl">Links ativos</div></div>
    <div class="gz-stat-card" style="--sc:#0ea5e9"><div class="gz-stat-val" id="lk-st-cliques">0</div><div class="gz-stat-lbl">Abriram o link</div></div>
    <div class="gz-stat-card" style="--sc:#f59e0b"><div class="gz-stat-val" id="lk-st-entraram">0</div><div class="gz-stat-lbl">Entraram no cardápio</div></div>
    <div class="gz-stat-card" style="--sc:#16a34a"><div class="gz-stat-val" id="lk-st-pedidos">0</div><div class="gz-stat-lbl">Pedidos com o cupom</div></div>
    <div class="gz-stat-card" style="--sc:#ec4899"><div class="gz-stat-val" id="lk-st-vendas">R$ 0,00</div><div class="gz-stat-lbl">Vendas com o cupom</div></div>
  </div>

  <div class="pf-card" style="margin-top:14px">
    <div class="pf-card-title">Criar um link</div>
    <div class="pf-card-sub">Um link para cada pessoa: assim você sabe quem trouxe mais clientes</div>
    <div class="lk-form">
      <div><label class="form-label" for="lk-nome">Nome de quem vai divulgar</label><input class="form-input" id="lk-nome" maxlength="60" placeholder="Ex.: Maria Silva" oninput="_lkSugerirCodigo()"></div>
      <div><label class="form-label" for="lk-tipo">Desconto</label>
        <select class="form-input" id="lk-tipo" onchange="_lkTipoMudou();_lkSugerirCodigo()">
          <option value="percent">Desconto em %</option><option value="fixed">Desconto em R$</option>
          <option value="frete">Entrega grátis</option><option value="produto">Produto grátis</option>
        </select></div>
      <div id="lk-valor-box"><label class="form-label" for="lk-valor" id="lk-valor-lbl">Valor do desconto (%)</label><input class="form-input" id="lk-valor" type="number" min="0" step="1" value="10" oninput="_lkSugerirCodigo()"></div>
      <div id="lk-prod-box" style="display:none"><label class="form-label" for="lk-prod">Produto que sai de graça</label><select class="form-input" id="lk-prod"><option value="">Carregando...</option></select></div>
      <div><label class="form-label" for="lk-code">Código do cupom</label><input class="form-input" id="lk-code" maxlength="20" placeholder="MARIA10" style="text-transform:uppercase" oninput="this.dataset.mexeu=this.value?'1':''"></div>
      <div><label class="form-label" for="lk-min">Pedido mínimo (opcional)</label><input class="form-input" id="lk-min" type="number" min="0" step="0.01" placeholder="Sem mínimo"></div>
      <div><label class="form-label" for="lk-usos">Quantas vezes pode ser usado</label><input class="form-input" id="lk-usos" type="number" min="1" step="1" placeholder="Sem limite"></div>
      <div><label class="form-label" for="lk-ate">Vale até (opcional)</label><input class="form-input" id="lk-ate" type="date"></div>
    </div>
    <button class="btn bp" id="lk-criar" style="margin-top:12px" onclick="linksCriar()">Criar link</button>
  </div>

  <div class="pf-card" style="margin-top:14px">
    <div class="pf-card-title">Seus links</div>
    <div class="pf-card-sub">"Abriram" conta cada vez que alguém toca no link. "Entraram" conta pessoas diferentes que chegaram ao cardápio. Pedidos e vendas contam quem fechou o pedido com o cupom</div>
    <div id="lk-lista" style="margin-top:12px;display:flex;flex-direction:column;gap:10px"></div>
  </div>

  <style>
    .lk-form{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:10px;margin-top:12px}
    .lk-item{border:1px solid var(--border);border-radius:14px;background:var(--surface2);padding:12px 14px}
    .lk-item.off{opacity:.6}
    .lk-top{display:flex;align-items:flex-start;gap:12px;flex-wrap:wrap}
    .lk-nome{font-weight:800;font-size:15px}
    .lk-desc{font-size:12.5px;color:var(--muted);margin-top:2px}
    .lk-desc code{font-size:12px;font-weight:800;color:var(--text);background:var(--surface);border:1px solid var(--border);padding:1px 6px;border-radius:6px}
    .lk-acoes{margin-left:auto;display:flex;gap:6px;flex-wrap:wrap}
    .lk-url{display:flex;align-items:center;gap:8px;margin-top:10px;padding:8px 10px;border-radius:10px;background:var(--surface);border:1px dashed var(--border);font-size:12.5px}
    .lk-url span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}
    .lk-nums{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px;margin-top:10px}
    .lk-num{background:var(--surface);border:1px solid var(--border);border-radius:10px;padding:8px 10px}
    .lk-num b{display:block;font-size:17px;font-weight:800}
    .lk-num span{font-size:11px;color:var(--muted)}
    .lk-barra{height:6px;border-radius:99px;background:var(--border);margin-top:10px;overflow:hidden;display:flex}
    .lk-barra i{display:block;height:100%}
    .lk-legenda{font-size:11.5px;color:var(--muted);margin-top:5px}
    @media(max-width:640px){.lk-nums{grid-template-columns:repeat(2,minmax(0,1fr))}.lk-acoes{margin-left:0}}
  </style>`;
}

async function _lkTipoMudou() {
  const tipo = document.getElementById('lk-tipo')?.value || 'percent';
  const vb = document.getElementById('lk-valor-box'), pb = document.getElementById('lk-prod-box'), lbl = document.getElementById('lk-valor-lbl'), v = document.getElementById('lk-valor');
  if (vb) vb.style.display = (tipo === 'percent' || tipo === 'fixed') ? '' : 'none';
  if (pb) pb.style.display = tipo === 'produto' ? '' : 'none';
  if (lbl) lbl.textContent = tipo === 'fixed' ? 'Valor do desconto (R$)' : 'Valor do desconto (%)';
  if (v) v.step = tipo === 'fixed' ? '0.5' : '1';
  if (tipo === 'produto' && !_lkProdutos) {
    try { const { data } = await sb.from('menu_items').select('id,name,price,cat,status').eq('tenant_id', _lkTid()); _lkProdutos = (data || []).filter(i => i && i.id).sort((a, b) => String(a.name).localeCompare(String(b.name), 'pt-BR')); } catch (e) { _lkProdutos = []; }
    const sel = document.getElementById('lk-prod');
    if (sel) sel.innerHTML = '<option value="">Escolha o produto</option>' + _lkProdutos.map(i => `<option value="${i.id}">${_lkEsc(i.name)} · ${_lkMoney(i.price)}</option>`).join('');
  }
}

async function linksCriar() {
  const g = id => document.getElementById(id);
  const body = {
    nome: g('lk-nome').value.trim(), tipo: g('lk-tipo').value, valor: parseFloat(g('lk-valor').value) || 0,
    produto_id: parseInt(g('lk-prod')?.value, 10) || null, code: g('lk-code').value.trim(),
    minimo: parseFloat(g('lk-min').value) || 0, usos: g('lk-usos').value, ate: g('lk-ate').value
  };
  if (!body.nome) { sbToast('err', 'Escreva o nome de quem vai divulgar o link.'); g('lk-nome').focus(); return; }
  const bt = g('lk-criar'); bt.disabled = true; bt.textContent = 'Criando...';
  try {
    const r = await fetch('/api/cupom-links/criar', { method: 'POST', headers: _lkHeaders(true), body: JSON.stringify(body) });
    const d = await r.json();
    if (!d.ok) throw new Error(d.error || 'erro');
    ['lk-nome', 'lk-code', 'lk-min', 'lk-usos', 'lk-ate'].forEach(id => { const e = g(id); if (e) { e.value = ''; delete e.dataset.mexeu; } });
    sbToast('ok', `Link criado com o cupom ${d.code}. Copie e mande para a pessoa divulgar.`);
    await _lkCarregar();
    const novo = _lkLista.find(l => l.token === d.token);
    if (novo) linksCopiar(novo.id, true);
  } catch (e) { sbToast('err', e.message === 'erro' ? 'Não foi possível criar o link.' : e.message); }
  finally { bt.disabled = false; bt.textContent = 'Criar link'; }
}

async function _lkCarregar() {
  try {
    const r = await fetch('/api/cupom-links', { headers: _lkHeaders() });
    const d = await r.json();
    if (!d.ok) throw new Error(d.error || 'erro');
    _lkLista = d.links || [];
  } catch (e) { _lkLista = []; }
  _lkRenderLista();
}

function _lkRenderLista() {
  const box = document.getElementById('lk-lista'); if (!box) return;
  const soma = k => _lkLista.reduce((a, l) => a + (Number(l[k]) || 0), 0);
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  set('lk-st-links', _lkLista.filter(l => l.ativo).length); set('lk-st-cliques', soma('cliques')); set('lk-st-entraram', soma('entraram'));
  set('lk-st-pedidos', soma('pedidos')); set('lk-st-vendas', _lkMoney(soma('vendas')));
  if (!_lkLista.length) { box.innerHTML = '<div style="font-size:12.5px;color:var(--muted);padding:4px 2px">Nenhum link ainda. Crie o primeiro acima e mande para quem vai divulgar.</div>'; return; }
  box.innerHTML = _lkLista.map(l => {
    const c = l.cupom || {};
    const conv = l.entraram ? Math.round(l.pedidos / l.entraram * 100) : 0;
    const max = Math.max(l.cliques, l.entraram, l.pedidos, 1);
    const venc = c.expires_at ? new Date(String(c.expires_at).replace(' ', 'T') + 'Z') : null;
    const vencido = venc && venc.getTime() < Date.now();
    const esgotado = c.uses_left !== null && c.uses_left !== undefined && Number(c.uses_left) === 0;
    const extra = [c.min_order > 0 ? `mínimo ${_lkMoney(c.min_order)}` : '', Number(c.uses_left) > 0 ? `restam ${c.uses_left} usos` : '', esgotado ? 'usos esgotados' : '',
      venc ? (vencido ? 'venceu' : 'vale até ' + venc.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })) : ''].filter(Boolean).join(' · ');
    return `<div class="lk-item ${l.ativo ? '' : 'off'}">
      <div class="lk-top">
        <div style="min-width:0">
          <div class="lk-nome">${_lkEsc(l.nome)}${l.ativo ? '' : ' <span class="pf-chip">Pausado</span>'}${vencido || esgotado ? ' <span class="pf-chip">Cupom não vale mais</span>' : ''}</div>
          <div class="lk-desc">Cupom <code>${_lkEsc(l.code)}</code> · ${_lkEsc(_lkDesconto(c))}${extra ? ' · ' + _lkEsc(extra) : ''}</div>
        </div>
        <div class="lk-acoes">
          <button class="btn bp pf-sm" onclick="linksCopiar(${l.id})">Copiar link</button>
          <button class="btn bg pf-sm" onclick="linksWhatsapp(${l.id})">Mandar no WhatsApp</button>
          <button class="btn bg pf-sm" onclick="linksAtivo(${l.id}, ${l.ativo ? 'false' : 'true'})">${l.ativo ? 'Pausar' : 'Ativar'}</button>
          <button class="btn bd pf-sm pf-icon" title="Apagar link" aria-label="Apagar o link de ${_lkEsc(l.nome)}" onclick="linksExcluir(${l.id})"><svg width="12" height="12" viewBox="0 0 16 16" fill="none"><path d="M3 4h10M6 4V2.5A.5.5 0 0 1 6.5 2h3a.5.5 0 0 1 .5.5V4M5 4l.7 9.5a.5.5 0 0 0 .5.5h3.6a.5.5 0 0 0 .5-.5L11 4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
        </div>
      </div>
      <div class="lk-url"><svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M6.5 9.5l3-3M7 4.5l1-1a2.8 2.8 0 0 1 4 4l-1 1M9 11.5l-1 1a2.8 2.8 0 0 1-4-4l1-1" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg><span>${_lkEsc(_lkUrl(l))}</span></div>
      <div class="lk-nums">
        <div class="lk-num"><b>${l.cliques}</b><span>Abriram o link</span></div>
        <div class="lk-num"><b>${l.entraram}</b><span>Entraram no cardápio</span></div>
        <div class="lk-num"><b>${l.pedidos}</b><span>Pedidos com o cupom</span></div>
        <div class="lk-num"><b>${_lkMoney(l.vendas)}</b><span>Vendas</span></div>
        <div class="lk-num"><b>${conv}%</b><span>Compraram</span></div>
      </div>
      <div class="lk-barra" aria-hidden="true"><i style="width:${l.cliques / max * 100}%;background:#0ea5e9"></i></div>
      <div class="lk-barra" aria-hidden="true" style="margin-top:4px"><i style="width:${l.entraram / max * 100}%;background:#f59e0b"></i></div>
      <div class="lk-barra" aria-hidden="true" style="margin-top:4px"><i style="width:${l.pedidos / max * 100}%;background:#16a34a"></i></div>
      <div class="lk-legenda">${l.entraram ? `De ${l.entraram} ${l.entraram === 1 ? 'pessoa que entrou' : 'pessoas que entraram'}, ${l.pedidos} ${l.pedidos === 1 ? 'fez pedido' : 'fizeram pedido'} com o cupom.` : 'Ninguém entrou pelo link ainda.'}${l.ultimo_pedido ? ' Último pedido em ' + new Date(String(l.ultimo_pedido).replace(' ', 'T') + (String(l.ultimo_pedido).includes('Z') ? '' : 'Z')).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }) + '.' : ''}</div>
    </div>`;
  }).join('');
}

function _lkMensagem(l) {
  const c = l.cupom || {};
  return `Olha esse presente: ${_lkDesconto(c).toLowerCase().startsWith('r$') ? _lkDesconto(c) : _lkDesconto(c).charAt(0).toLowerCase() + _lkDesconto(c).slice(1)} no cardápio com o cupom ${l.code}. É só abrir o link que o desconto já vem aplicado: ${_lkUrl(l)}`;
}
async function linksCopiar(id, silencioso) {
  const l = _lkLista.find(x => x.id === id); if (!l) return;
  try { await navigator.clipboard.writeText(_lkUrl(l)); if (!silencioso) sbToast('ok', 'Link copiado. É só colar e mandar.'); }
  catch (e) { prompt('Copie o link:', _lkUrl(l)); }
}
function linksWhatsapp(id) {
  const l = _lkLista.find(x => x.id === id); if (!l) return;
  window.open('https://wa.me/?text=' + encodeURIComponent(_lkMensagem(l)), '_blank', 'noopener');
}
async function linksAtivo(id, ativo) {
  try {
    const r = await fetch('/api/cupom-links/ativo', { method: 'POST', headers: _lkHeaders(true), body: JSON.stringify({ id, ativo }) });
    const d = await r.json(); if (!d.ok) throw new Error(d.error);
    sbToast('ok', ativo ? 'Link ativado: o cupom volta a valer.' : 'Link pausado: quem abrir vai para o cardápio sem o cupom.');
    _lkCarregar();
  } catch (e) { sbToast('err', 'Não foi possível mudar o link.'); }
}
async function linksExcluir(id) {
  const l = _lkLista.find(x => x.id === id); if (!l) return;
  if (!confirm(`Apagar o link de ${l.nome}?\n\nO cupom ${l.code} deixa de valer e os números deste link somem. Os pedidos já feitos continuam no histórico.`)) return;
  try {
    const r = await fetch('/api/cupom-links/excluir', { method: 'POST', headers: _lkHeaders(true), body: JSON.stringify({ id }) });
    const d = await r.json(); if (!d.ok) throw new Error(d.error);
    sbToast('ok', 'Link apagado.');
    _lkCarregar();
  } catch (e) { sbToast('err', 'Não foi possível apagar o link.'); }
}
