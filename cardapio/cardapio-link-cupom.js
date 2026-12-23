// ══════════════════════════════════════════════════════════════
//  CUPOM POR LINK — cardápio público
// ══════════════════════════════════════════════════════════════
// O gestor cria em Marketing → Cupom por link um link para uma pessoa
// divulgar. O link /c/<token> conta quem abriu (server.js) e abre o
// cardápio com ?cupom=CODIGO&lk=token. Aqui:
//  1. tira os parâmetros da barra de endereço e guarda o cupom (7 dias);
//  2. avisa o servidor que a pessoa entrou no cardápio pelo link;
//  3. confere o cupom e deixa guardado para o carrinho aplicar sozinho
//     (window._cupomVitrinePendente → openCart → applyCupom);
//  4. mostra um aviso de boas-vindas e um cartão acima das categorias.
// Carregado depois do cardapio-bundle.js.
// ══════════════════════════════════════════════════════════════
(function () {
  'use strict';
  const tid = () => window._tenantId || '';
  const chave = () => 'ef_cupom_link_' + tid();
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const dinheiro = v => 'R$ ' + (Number(v) || 0).toFixed(2).replace('.', ',');
  const DIAS = 7;

  function ler() { try { return JSON.parse(localStorage.getItem(chave()) || 'null'); } catch (e) { return null; } }
  function gravar(v) { try { if (v) localStorage.setItem(chave(), JSON.stringify(v)); else localStorage.removeItem(chave()); } catch (e) {} }
  function visitante() {
    try {
      let v = localStorage.getItem('ef_visitante');
      if (!v) { v = 'v' + Date.now().toString(36) + Math.random().toString(36).slice(2, 9); localStorage.setItem('ef_visitante', v); }
      return v;
    } catch (e) { return ''; }
  }
  function textoDesconto(c) {
    const t = c.type;
    if (t === 'percent' || t === '%') return `${String(+(+c.value).toFixed(2)).replace('.', ',')}% de desconto`;
    if (t === 'fixed') return `${dinheiro(c.value)} de desconto`;
    if (t === 'frete') return 'Entrega grátis';
    if (t === 'produto') return `${c.produto_nome || 'Produto'} grátis`;
    return 'Desconto';
  }
  function textoGrande(c) {
    const t = c.type;
    if (t === 'percent' || t === '%') return `${String(+(+c.value).toFixed(2)).replace('.', ',')}%<small>OFF</small>`;
    if (t === 'fixed') return `R$${String(+(+c.value).toFixed(2)).replace('.', ',')}<small>OFF</small>`;
    if (t === 'frete') return 'Frete<small>GRÁTIS</small>';
    return 'Grátis<small>PRÊMIO</small>';
  }

  function css() {
    if (document.getElementById('lc-css')) return;
    const st = document.createElement('style'); st.id = 'lc-css';
    st.textContent = `
.lc-bg{position:fixed;inset:0;z-index:2147482500;display:flex;align-items:flex-end;justify-content:center;background:rgba(10,10,14,.55);opacity:0;transition:opacity .25s ease}
.lc-bg.on{opacity:1}
.lc-box{width:100%;max-width:430px;background:#fff;color:#16161d;border-radius:24px 24px 0 0;padding:22px 20px calc(18px + env(safe-area-inset-bottom,0px));
  transform:translateY(100%);transition:transform .38s cubic-bezier(.2,.9,.25,1);font-family:'DM Sans',sans-serif;text-align:center;box-shadow:0 -10px 40px rgba(0,0,0,.25)}
.lc-bg.on .lc-box{transform:none}
@media(min-width:560px){.lc-bg{align-items:center}.lc-box{border-radius:24px}}
.lc-de{font-size:13px;font-weight:700;color:var(--accent,#7c3aed);letter-spacing:.2px}
.lc-tit{font-family:'Fraunces',serif;font-weight:900;font-size:26px;line-height:1.1;margin:6px 0 0}
.lc-ticket{position:relative;display:flex;align-items:stretch;margin:18px auto 0;max-width:330px;border-radius:16px;overflow:hidden;
  background:var(--accent,#7c3aed);color:var(--accent-ink,#fff);box-shadow:0 10px 24px rgba(var(--accent-rgb,124,58,237),.35)}
.lc-ticket::before,.lc-ticket::after{content:"";position:absolute;left:64%;width:22px;height:22px;margin-left:-11px;border-radius:50%;background:#fff}
.lc-ticket::before{top:-11px}.lc-ticket::after{bottom:-11px}
.lc-val{flex:0 0 64%;display:flex;align-items:center;justify-content:center;padding:18px 8px;font-family:'Bricolage Grotesque','DM Sans',sans-serif;font-weight:800;font-size:40px;letter-spacing:-1px;line-height:1}
.lc-val small{display:block;font-size:13px;letter-spacing:2px;margin:6px 0 0 6px;opacity:.85;font-family:'DM Sans',sans-serif}
.lc-cod{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;border-left:2px dashed rgba(255,255,255,.55);padding:10px 6px}
.lc-cod span{font-size:10.5px;font-weight:700;letter-spacing:1.4px;opacity:.85}
.lc-cod b{font-size:15px;font-weight:800;letter-spacing:.8px;word-break:break-all}
.lc-txt{font-size:14px;line-height:1.45;color:#4a4a55;margin:16px auto 0;max-width:330px}
.lc-txt b{color:#16161d}
.lc-cond{font-size:12px;color:#7a7a85;margin-top:8px}
.lc-bt{width:100%;margin-top:18px;padding:15px;border:0;border-radius:14px;cursor:pointer;font:800 16px 'DM Sans',sans-serif;background:var(--accent,#7c3aed);color:var(--accent-ink,#fff)}
.lc-bt:focus-visible,.lc-card:focus-visible{outline:3px solid var(--accent,#7c3aed);outline-offset:2px}
.lc-card{display:flex;align-items:center;gap:12px;width:calc(100% - 32px);margin:12px 16px 4px;padding:10px 12px;box-sizing:border-box;border-radius:16px;cursor:pointer;text-align:left;
  font-family:'DM Sans',sans-serif;background:rgba(var(--accent-rgb,124,58,237),.08);border:1.5px dashed rgba(var(--accent-rgb,124,58,237),.55);color:inherit}
.lc-card .lc-ic{width:42px;height:42px;flex-shrink:0;border-radius:12px;display:flex;align-items:center;justify-content:center;background:var(--accent,#7c3aed);color:var(--accent-ink,#fff)}
.lc-card .lc-ic svg{width:24px;height:24px}
.lc-card .lc-c-t{display:block;font-weight:800;font-size:14.5px;line-height:1.2}
.lc-card .lc-c-s{display:block;font-size:12px;opacity:.72;margin-top:2px}
.lc-card .lc-c-b{margin-left:auto;flex-shrink:0;font-size:12px;font-weight:800;padding:6px 11px;border-radius:999px;background:var(--accent,#7c3aed);color:var(--accent-ink,#fff)}
`;
    document.head.appendChild(st);
  }
  const svgTicket = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M3 8.5V6.5a1.5 1.5 0 0 1 1.5-1.5h15A1.5 1.5 0 0 1 21 6.5v2a3.5 3.5 0 0 0 0 7v2a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5v-2a3.5 3.5 0 0 0 0-7Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M14.5 5v14" stroke="currentColor" stroke-width="1.6" stroke-dasharray="2 2.2"/><path d="M7 14.5l4.5-5M7.4 9.6h.01M11.1 14.4h.01" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';

  function condicoes(c) {
    const p = [];
    if (c.min_order > 0) p.push(`Pedido mínimo de ${dinheiro(c.min_order)}`);
    if (c.type === 'produto') p.push('Coloque o produto no carrinho para ele sair de graça');
    return p.join('. ');
  }

  function boasVindas(c, nome) {
    css();
    const bg = document.createElement('div');
    bg.className = 'lc-bg';
    bg.setAttribute('role', 'dialog'); bg.setAttribute('aria-modal', 'true'); bg.setAttribute('aria-labelledby', 'lc-tit');
    const cond = condicoes(c);
    bg.innerHTML = `<div class="lc-box">
      <div class="lc-de">${nome ? `Presente de ${esc(nome)}` : 'Cupom especial para você'}</div>
      <h2 class="lc-tit" id="lc-tit">Você ganhou ${esc(c.type === 'produto' ? textoDesconto(c) : textoDesconto(c).charAt(0).toLowerCase() + textoDesconto(c).slice(1))}</h2>
      <div class="lc-ticket"><div class="lc-val">${textoGrande(c)}</div><div class="lc-cod"><span>CUPOM</span><b>${esc(c.code)}</b></div></div>
      <p class="lc-txt">O cupom já está guardado e <b>entra sozinho no carrinho</b> quando você for fechar o pedido.</p>
      ${cond ? `<div class="lc-cond">${esc(cond)}</div>` : ''}
      <button class="lc-bt" type="button">Ver o cardápio</button>
    </div>`;
    document.body.appendChild(bg);
    requestAnimationFrame(() => bg.classList.add('on'));
    const fechar = () => { bg.classList.remove('on'); setTimeout(() => bg.remove(), 320); document.removeEventListener('keydown', tecla); };
    const tecla = e => { if (e.key === 'Escape') fechar(); };
    bg.querySelector('.lc-bt').onclick = fechar;
    bg.addEventListener('click', e => { if (e.target === bg) fechar(); });
    document.addEventListener('keydown', tecla);
    setTimeout(() => { try { bg.querySelector('.lc-bt').focus(); } catch (e) {} }, 400);
  }

  let $card = null;
  function cartao(c) {
    css();
    const ref = document.getElementById('cupom-faixa') || document.getElementById('sticky-bar') || document.getElementById('menu-wrap');
    if (!ref || !ref.parentNode) return;
    if (!$card || !$card.isConnected) {
      $card = document.createElement('button');
      $card.type = 'button';
      $card.className = 'lc-card';
    }
    // Fica antes dos cartões da raspadinha e da roleta
    let antes = ref;
    while (antes.previousElementSibling && /(^|\s)(rp-aviso|rl-aviso)(\s|$)/.test(antes.previousElementSibling.className)) antes = antes.previousElementSibling;
    if ($card.nextSibling !== antes) antes.parentNode.insertBefore($card, antes);
    const ativo = typeof appliedCupom !== 'undefined' && appliedCupom && String(appliedCupom.code || '').toUpperCase() === String(c.code).toUpperCase();
    $card.innerHTML = `<span class="lc-ic">${svgTicket}</span><span><span class="lc-c-t">Cupom ${esc(c.code)}: ${esc(textoDesconto(c))}</span><span class="lc-c-s">${ativo ? 'Aplicado no seu carrinho' : 'Entra sozinho no carrinho'}</span></span><span class="lc-c-b">${ativo ? 'Ativo' : 'Usar'}</span>`;
    $card.setAttribute('aria-label', `Cupom ${c.code}: ${textoDesconto(c)}. Toque para usar.`);
    $card.onclick = () => {
      window._cupomVitrinePendente = c.code;
      const temItens = typeof cart !== 'undefined' && Array.isArray(cart) && cart.length;
      if (temItens && typeof openCart === 'function') openCart();
      else if (typeof toast === 'function') toast('ok', `Cupom ${c.code} guardado. Escolha seus produtos: ele entra sozinho no carrinho.`);
    };
  }
  function vigiar(c) {
    try {
      const alvo = document.getElementById('menu-wrap')?.parentNode;
      if (!alvo || !window.MutationObserver) return;
      let t = 0;
      new MutationObserver(() => { clearTimeout(t); t = setTimeout(() => cartao(c), 160); }).observe(alvo, { childList: true });
    } catch (e) {}
  }

  async function validar(code) {
    try {
      const r = await fetch('/api/cupom/validar', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-tenant-id': tid() }, body: JSON.stringify({ code }) });
      return await r.json();
    } catch (e) { return null; }
  }

  async function iniciar() {
    const u = new URL(location.href);
    const codeUrl = (u.searchParams.get('cupom') || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 30);
    const lk = (u.searchParams.get('lk') || '').replace(/[^\w-]/g, '').slice(0, 40);
    if (codeUrl || lk) {
      u.searchParams.delete('cupom'); u.searchParams.delete('lk');
      try { history.replaceState(history.state, '', u.pathname + (u.searchParams.toString() ? '?' + u.searchParams : '') + u.hash); } catch (e) {}
    }
    let nome = '';
    if (lk) {
      try {
        const r = await fetch('/api/cupom-link/entrou', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-tenant-id': tid() }, body: JSON.stringify({ token: lk, visitante: visitante() }) });
        const d = await r.json();
        if (d && d.ok) nome = d.nome || '';
      } catch (e) {}
    }
    const guardado = ler();
    const novo = !!codeUrl;
    const code = codeUrl || (guardado && Date.now() - guardado.quando < DIAS * 864e5 ? guardado.code : '');
    if (!code) { if (guardado) gravar(null); return; }
    const c = await validar(code);
    if (!c || !c.ok) {
      gravar(null);
      if (novo && typeof toast === 'function') toast('warn', c && c.error ? `Esse cupom não está valendo: ${c.error.toLowerCase()}.` : 'Esse cupom não está mais valendo.');
      return;
    }
    gravar({ code: c.code, quando: novo ? Date.now() : guardado.quando, nome: nome || (guardado && guardado.nome) || '' });
    window._cupomVitrinePendente = c.code;
    cartao(c);
    vigiar(c);
    if (novo) setTimeout(() => boasVindas(c, nome), 700);
  }

  let n = 0;
  (function esperar() {
    if (window._tabletModo) return;
    if (tid() && document.getElementById('menu-wrap')) { iniciar(); return; }
    if (++n < 60) setTimeout(esperar, 400);
  })();
})();
