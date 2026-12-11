// ══════════════════════════════════════════════════════════════
//  ROLETA DE PRÊMIOS — cardápio público
// ══════════════════════════════════════════════════════════════
// Configurada pelo gestor em Marketing → Roleta de prêmios.
// No cardápio aparece um cartão (junto da faixa de cupom). O cliente toca,
// abre a janela com a roda 3D (cardapio-roleta-3d.js + three.js, que só
// carregam nessa hora), gira, o SERVIDOR sorteia (/api/roleta/girar) e a
// roda anima até a fatia sorteada. O prêmio vira um cupom de uso único do
// cliente, que entra sozinho no carrinho (mesmo caminho do cupom da
// faixa: window._cupomVitrinePendente → openCart → applyCupom).
//
// Arquivo separado do cardapio-bundle.js de propósito: é carregado
// depois dele e só usa funções globais que o bundle já expõe
// (openCart, cart, toast, PROFILE_KEY).
// ══════════════════════════════════════════════════════════════
(function () {
  'use strict';

  const RL = { cfg: null, girando: false, rot: 0, premio: null, aberta: false, previa: false };
  const VERSAO_3D = '3';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const tid = () => window._tenantId || '';
  const keyEstado = () => 'roleta_' + tid();
  const calmo = () => { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } };
  const dinheiro = v => 'R$ ' + (Number(v) || 0).toFixed(2).replace('.', ',');

  function lerEstado() { try { return JSON.parse(localStorage.getItem(keyEstado()) || 'null'); } catch (e) { return null; } }
  function gravarEstado(e) { if (RL.previa) return; try { localStorage.setItem(keyEstado(), JSON.stringify(e)); } catch (_) {} }
  function deviceId() {
    try {
      let d = localStorage.getItem('roleta_device');
      if (!d) { d = 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10); localStorage.setItem('roleta_device', d); }
      return d;
    } catch (e) { return 'd' + Math.random().toString(36).slice(2, 12); }
  }
  // Já girou neste período (neste aparelho)? Quem manda de verdade é o servidor.
  function jaGirouNoPeriodo(est, freq) {
    if (!est || !est.quando) return false;
    if (freq === 'unica') return true;
    if (freq === 'semana') return Date.now() - est.quando < 7 * 864e5;
    const dia = t => new Date(t - 3 * 36e5).toISOString().slice(0, 10); // dia em Brasília
    return dia(est.quando) === dia(Date.now());
  }
  function dataPremio(p) { return new Date(String(p.expires_at).replace(' ', 'T') + (String(p.expires_at).includes('Z') ? '' : 'Z')); }
  function premioValido(p) {
    if (!p || !p.code) return false;
    if (!p.expires_at) return true;
    const t = dataPremio(p).getTime();
    return !(t && t < Date.now());
  }
  function textoValidade(p) {
    if (!p || !p.expires_at) return '';
    const d = dataPremio(p);
    if (isNaN(d)) return '';
    const dd = d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: 'America/Sao_Paulo' });
    const hh = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });
    return `Válido até ${dd} às ${hh}`;
  }
  function nomePremio(p) {
    return p.tipo === 'frete' ? 'Entrega grátis' : p.tipo === 'percent' ? `${String(p.valor).replace('.', ',')}% de desconto` : `${dinheiro(p.valor)} de desconto`;
  }

  // ── Som (gerado na hora, sem arquivo) ─────────────────────────
  let _ac = null;
  function audio() {
    try { if (!_ac) _ac = new (window.AudioContext || window.webkitAudioContext)(); if (_ac.state === 'suspended') _ac.resume(); } catch (e) { _ac = null; }
    return _ac;
  }
  // Estalo curto e seco, como a lingueta de borracha batendo no pino
  function somTick(forca) {
    const ac = audio(); if (!ac) return;
    const t = ac.currentTime, dur = 0.035;
    const buf = ac.createBuffer(1, Math.floor(ac.sampleRate * dur), ac.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 6);
    const src = ac.createBufferSource(); src.buffer = buf;
    const bp = ac.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 2300; bp.Q.value = 1.4;
    const g = ac.createGain(); g.gain.value = 0.35 + Math.min(0.4, (forca || 0.5) * 0.4);
    src.connect(bp); bp.connect(g); g.connect(ac.destination); src.start(t);
  }
  function somGanhou() {
    const ac = audio(); if (!ac) return;
    [523.25, 659.25, 783.99, 1046.5].forEach((fq, i) => {
      const t = ac.currentTime + i * 0.09, o = ac.createOscillator(), g = ac.createGain();
      o.type = 'sine'; o.frequency.value = fq;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.14, t + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t + (i === 3 ? 0.9 : 0.3));
      o.connect(g); g.connect(ac.destination); o.start(t); o.stop(t + 1);
    });
  }
  function somNada() {
    const ac = audio(); if (!ac) return;
    [392, 330].forEach((fq, i) => {
      const t = ac.currentTime + i * 0.16, o = ac.createOscillator(), g = ac.createGain();
      o.type = 'sine'; o.frequency.value = fq;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.1, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.38);
      o.connect(g); g.connect(ac.destination); o.start(t); o.stop(t + 0.42);
    });
  }
  function vibrar(ms) { try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) {} }

  // ── Cores ─────────────────────────────────────────────────────
  function corBase() {
    // Na tela do gestor a cor do painel não é a da loja: ele informa a da loja aqui
    if (/^#[0-9a-f]{6}$/i.test(String(window.__roletaCorLoja || ''))) return window.__roletaCorLoja;
    let a = '#f97316';
    try { a = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || a; } catch (e) {}
    return /^#[0-9a-f]{6}$/i.test(a) ? a : '#f97316';
  }
  function clarear(hex, p) {
    const n = parseInt(hex.slice(1), 16); const r = n >> 16, g = (n >> 8) & 255, b = n & 255;
    const f = v => Math.max(0, Math.min(255, Math.round(p >= 0 ? v + (255 - v) * p : v * (1 + p))));
    return '#' + [f(r), f(g), f(b)].map(v => v.toString(16).padStart(2, '0')).join('');
  }
  // Paleta de roleta de evento: cor da loja, branco, grafite e cinza claro,
  // alternados. A cor escolhida pelo gestor numa fatia tem prioridade.
  function coresFatias(fatias) {
    const ciclo = [corBase(), '#ffffff', '#1f2937', '#eceef1'];
    return fatias.map((f, i) => f.cor || ciclo[i % ciclo.length]);
  }

  // ── Estilo (segue o tema do cardápio) ─────────────────────────
  function css() {
    if (document.getElementById('rl-css')) return;
    const st = document.createElement('style'); st.id = 'rl-css';
    st.textContent = `
.rl-bg{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:flex-end;justify-content:center;
  background:rgba(15,17,23,.55);backdrop-filter:blur(3px);-webkit-backdrop-filter:blur(3px);opacity:0;transition:opacity .28s ease}
.rl-bg.on{opacity:1}
.rl-box{position:relative;width:100%;max-width:440px;max-height:96vh;overflow-y:auto;overscroll-behavior:contain;box-sizing:border-box;
  background:var(--s1,#fff);color:var(--text,#0f1117);border-radius:22px 22px 0 0;padding:16px 16px calc(16px + env(safe-area-inset-bottom,0px));
  box-shadow:0 -10px 40px rgba(0,0,0,.18);transform:translateY(100%);transition:transform .38s cubic-bezier(.2,.9,.25,1)}
.rl-bg.on .rl-box{transform:none}
@media(min-width:560px){.rl-bg{align-items:center;padding:20px}.rl-box{border-radius:22px;transform:translateY(24px) scale(.98)}}
.rl-alca{width:40px;height:4px;border-radius:4px;background:var(--s3,#e4e8ef);margin:-6px auto 10px}
@media(min-width:560px){.rl-alca{display:none}}
.rl-topo{display:flex;align-items:flex-start;gap:12px}
.rl-topo-txt{flex:1;min-width:0}
.rl-tit{margin:0;font-size:20px;font-weight:800;line-height:1.2;letter-spacing:-.2px;color:var(--text,#0f1117)}
.rl-sub{margin:4px 0 0;font-size:13px;line-height:1.4;color:var(--muted,#6b7280)}
.rl-x{flex-shrink:0;width:36px;height:36px;border-radius:50%;border:0;background:var(--s2,#f1f3f7);color:var(--text,#0f1117);font-size:16px;line-height:1;cursor:pointer}
.rl-palco{position:relative;width:100%;aspect-ratio:1/0.96;max-height:min(54vh,420px);margin:14px auto 0;border-radius:18px;overflow:hidden;
  background:radial-gradient(120% 95% at 50% 32%,#ffffff 0%,#f2f4f7 55%,#e2e6ec 100%);box-shadow:inset 0 0 0 1px rgba(0,0,0,.04)}
.rl-palco canvas{touch-action:manipulation;cursor:pointer}
.rl-palco.venceu{animation:rl-brilha 1.2s ease-out 1}
@keyframes rl-brilha{0%{box-shadow:inset 0 0 0 1px rgba(0,0,0,.04),0 0 0 0 var(--accent,#f97316)}40%{box-shadow:inset 0 0 0 1px rgba(0,0,0,.04),0 0 0 6px color-mix(in srgb,var(--accent,#f97316) 35%,transparent)}100%{box-shadow:inset 0 0 0 1px rgba(0,0,0,.04),0 0 0 0 transparent}}
.rl-carregando{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;color:var(--muted,#6b7280);font-size:12.5px;font-weight:600}
.rl-carregando i{width:58%;aspect-ratio:1;border-radius:50%;background:conic-gradient(from 0deg,#e6e9ee,#f6f7f9,#e6e9ee);animation:rl-gira 1.6s linear infinite;box-shadow:inset 0 0 0 10px #f6f7f9,0 10px 24px rgba(0,0,0,.08)}
@keyframes rl-gira{to{transform:rotate(360deg)}}
.rl-2d{position:absolute;inset:7%;border-radius:50%;box-shadow:0 0 0 7px #d9dde3,0 0 0 9px #9aa1ab,0 14px 28px rgba(0,0,0,.22);overflow:hidden}
.rl-2d img{width:100%;height:100%;display:block;will-change:transform}
.rl-2d-pt{position:absolute;left:50%;top:3.2%;width:7%;aspect-ratio:.55;transform:translateX(-50%);transform-origin:50% 12%;z-index:2;
  background:linear-gradient(180deg,#b3141f,#7e0b14);clip-path:polygon(0 0,100% 0,62% 100%,38% 100%);filter:drop-shadow(0 2px 2px rgba(0,0,0,.35));transition:transform .12s}
.rl-2d-pt.bate{transform:translateX(-50%) rotate(-16deg);transition:transform .03s}
.rl-form{margin-top:14px}
.rl-form label{display:block;font-size:12.5px;font-weight:700;margin:0 0 6px 2px;color:var(--text,#0f1117)}
.rl-in{width:100%;box-sizing:border-box;height:48px;padding:0 14px;border-radius:12px;border:1.5px solid var(--border2,rgba(0,0,0,.14));background:var(--s1,#fff);color:var(--text,#0f1117);font-size:16px;outline:none}
.rl-in:focus{border-color:var(--accent,#f97316)}
.rl-nota{font-size:11.5px;color:var(--muted,#6b7280);margin:6px 2px 0;line-height:1.35}
.rl-erro{min-height:16px;font-size:12.5px;color:var(--red,#ef4444);margin-top:8px;font-weight:600}
.rl-cta{display:block;width:100%;height:52px;margin-top:6px;border:0;border-radius:14px;cursor:pointer;background:var(--accent,#f97316);color:#fff;
  font-size:15.5px;font-weight:800;letter-spacing:.1px;box-shadow:0 6px 16px rgba(0,0,0,.14);transition:transform .1s,filter .15s}
.rl-cta:active{transform:scale(.985)}
.rl-cta[disabled]{filter:saturate(.6) brightness(.95);cursor:default}
.rl-sec{display:block;margin:8px auto 0;background:none;border:0;color:var(--muted,#6b7280);font-size:13px;font-weight:600;cursor:pointer;padding:8px}
.rl-x:focus-visible,.rl-cta:focus-visible,.rl-sec:focus-visible,.rl-copiar:focus-visible{outline:2px solid var(--accent,#f97316);outline-offset:2px}
.rl-res{margin-top:14px;animation:rl-sobe .4s cubic-bezier(.2,.9,.25,1)}
@keyframes rl-sobe{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}
.rl-res .rl-k{font-size:12.5px;font-weight:800;color:var(--accent,#f97316);letter-spacing:.2px}
.rl-res .rl-p{font-size:26px;font-weight:900;line-height:1.15;margin-top:2px;color:var(--text,#0f1117);letter-spacing:-.3px}
.rl-res .rl-d{font-size:13px;color:var(--muted,#6b7280);margin-top:4px;line-height:1.4}
.rl-cod{display:flex;align-items:center;justify-content:space-between;gap:10px;margin:12px 0 4px;padding:8px 8px 8px 14px;border-radius:12px;
  border:1.5px dashed color-mix(in srgb,var(--accent,#f97316) 60%,transparent);background:color-mix(in srgb,var(--accent,#f97316) 7%,var(--s1,#fff))}
.rl-cod b{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:17px;letter-spacing:1.5px;color:var(--text,#0f1117)}
.rl-copiar{border:0;border-radius:9px;padding:8px 12px;font-size:12px;font-weight:700;background:var(--s1,#fff);color:var(--text,#0f1117);box-shadow:0 1px 3px rgba(0,0,0,.12);cursor:pointer}
.rl-val{font-size:11.5px;color:var(--muted,#6b7280);margin:4px 2px 10px}
.rl-confete{position:fixed;inset:0;pointer-events:none;z-index:2147483001}
.rl-aviso{position:relative;display:flex;align-items:center;gap:12px;margin:10px 16px 6px;padding:10px 10px 10px 12px;border-radius:var(--r,14px);
  background:var(--s1,#fff);border:1px solid var(--border,rgba(0,0,0,.09));box-shadow:0 4px 14px rgba(0,0,0,.05);cursor:pointer;-webkit-tap-highlight-color:transparent;
  color:var(--text,#0f1117);text-align:left;width:calc(100% - 32px);box-sizing:border-box;font:inherit;overflow:hidden}
.rl-aviso::after{content:"";position:absolute;left:0;top:0;bottom:0;width:4px;background:var(--accent,#f97316)}
.rl-aviso:active{transform:scale(.99)}
.rl-aviso:focus-visible{outline:2px solid var(--accent,#f97316);outline-offset:2px}
.rl-aviso .rl-mini{width:48px;height:48px;flex-shrink:0;animation:rl-gira 10s linear infinite;filter:drop-shadow(0 3px 4px rgba(0,0,0,.22))}
.rl-aviso.premio .rl-mini{animation:none}
.rl-aviso .rl-av-txt{flex:1;min-width:0}
.rl-aviso .rl-av-t{display:block;font-size:14px;font-weight:800;line-height:1.25;color:var(--text,#0f1117)}
.rl-aviso .rl-av-t b{color:var(--accent,#f97316)}
.rl-aviso .rl-av-s{display:block;font-size:12px;color:var(--muted,#6b7280);margin-top:2px;line-height:1.3}
.rl-aviso .rl-av-btn{flex-shrink:0;padding:9px 14px;border-radius:99px;background:var(--accent,#f97316);color:#fff;font-size:12.5px;font-weight:800;box-shadow:0 3px 10px rgba(0,0,0,.12)}
.rl-aviso.premio .rl-av-btn{background:var(--s2,#f1f3f7);color:var(--text,#0f1117);box-shadow:none}
.rl-aviso .rl-av-ponto{position:absolute;top:9px;right:9px;width:8px;height:8px;border-radius:50%;background:var(--red,#ef4444);animation:rl-ponto 1.8s ease-out infinite}
@keyframes rl-ponto{0%{box-shadow:0 0 0 0 rgba(239,68,68,.55)}70%,100%{box-shadow:0 0 0 8px rgba(239,68,68,0)}}
@media (prefers-reduced-motion: reduce){.rl-aviso .rl-mini,.rl-aviso .rl-av-ponto,.rl-carregando i{animation:none!important}}
`;
    document.head.appendChild(st);
  }

  // ── Carrega a roda 3D (só quando abre a roleta) ───────────────
  let _p3d = null;
  function carregarScript(src) {
    return new Promise((ok, falha) => {
      const s = document.createElement('script'); s.src = src; s.async = false;
      s.onload = ok; s.onerror = () => falha(new Error('falhou ' + src));
      document.head.appendChild(s);
    });
  }
  function carregar3D() {
    if (window.Roda3D) return Promise.resolve(true);
    if (!_p3d) {
      _p3d = (async () => {
        if (!window.THREE) await carregarScript('/cardapio/three-r128.min.js');
        if (!window.THREE.RoomEnvironment) await carregarScript('/cardapio/three-room-env.js');
        await carregarScript('/cardapio/cardapio-roleta-3d.js?v=' + VERSAO_3D);
        return !!window.Roda3D;
      })().catch(() => { _p3d = null; return false; });
    }
    return _p3d;
  }
  // Baixa os arquivos antes, sem executar, assim que o cartão aparece
  let _prefetch = false;
  function preBaixar3D() {
    if (_prefetch || window.Roda3D) return; _prefetch = true;
    const vai = () => ['/cardapio/three-r128.min.js', '/cardapio/three-room-env.js', '/cardapio/cardapio-roleta-3d.js?v=' + VERSAO_3D].forEach(h => {
      const l = document.createElement('link'); l.rel = 'prefetch'; l.as = 'script'; l.href = h; document.head.appendChild(l);
    });
    if (window.requestIdleCallback) requestIdleCallback(vai, { timeout: 6000 }); else setTimeout(vai, 3000);
  }
  function temWebGL() {
    try { const c = document.createElement('canvas'); return !!(window.WebGLRenderingContext && (c.getContext('webgl') || c.getContext('experimental-webgl'))); } catch (e) { return false; }
  }

  // Palco: roda 3D (ou, sem 3D no aparelho, a mesma arte girando em 2D)
  let roda = null, $img2d = null, $pt2d = null;
  async function montarRoda($palco, fatias) {
    const cores = coresFatias(fatias);
    const ok = temWebGL() && await carregar3D();
    if (!$palco.isConnected) return;
    $palco.querySelector('.rl-carregando')?.remove();
    if (ok) {
      try {
        roda = new window.Roda3D($palco, fatias, { cores, corLoja: corBase() });
        roda.setRot(RL.rot);
        roda.renderer.domElement.addEventListener('click', () => girar());
        return;
      } catch (e) { roda = null; }
    }
    // Plano B em 2D: a mesma arte impressa (não precisa do three.js)
    if (!window.Roda3D) { try { await carregarScript('/cardapio/cardapio-roleta-3d.js?v=' + VERSAO_3D); } catch (e) {} }
    if (!$palco.isConnected) return;
    let arte = null;
    try { if (window.Roda3D) arte = window.Roda3D.arteFace(fatias, cores, 900); } catch (e) {}
    const wrap = document.createElement('div'); wrap.className = 'rl-2d';
    $img2d = document.createElement('img'); $img2d.alt = '';
    if (arte) $img2d.src = arte.toDataURL('image/png');
    else $img2d.src = 'data:image/svg+xml;utf8,' + encodeURIComponent(miniRodaSvg(fatias, 400));
    wrap.appendChild($img2d);
    $pt2d = document.createElement('div'); $pt2d.className = 'rl-2d-pt';
    $palco.appendChild(wrap); $palco.appendChild($pt2d);
    $img2d.style.transform = `rotate(${RL.rot}deg)`;
    wrap.addEventListener('click', () => girar());
  }
  function rodaRot(graus) {
    if (roda) roda.setRot(graus);
    else if ($img2d) $img2d.style.transform = `rotate(${graus}deg)`;
  }
  let _batT = 0;
  function rodaBate(forca) {
    if (roda) { roda.bater(forca); return; }
    if ($pt2d) { $pt2d.classList.add('bate'); clearTimeout(_batT); _batT = setTimeout(() => $pt2d && $pt2d.classList.remove('bate'), 50); }
  }
  function desmontarRoda() {
    if (roda) { try { roda.destruir(); } catch (e) {} }
    roda = null; $img2d = null; $pt2d = null;
  }

  // ── Confete (cores do cardápio) ───────────────────────────────
  function confete() {
    if (calmo()) return;
    const cv = document.createElement('canvas'); cv.className = 'rl-confete';
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = innerWidth * dpr; cv.height = innerHeight * dpr;
    document.body.appendChild(cv);
    const ctx = cv.getContext('2d'); ctx.scale(dpr, dpr);
    const cores = [corBase(), clarear(corBase(), 0.45), '#fbbf24', '#ffffff', '#1f2937'];
    const ps = Array.from({ length: 110 }, (_, i) => ({
      x: innerWidth / 2 + (Math.random() - .5) * 120, y: innerHeight * .35,
      vx: (Math.random() - .5) * 11, vy: -Math.random() * 13 - 4,
      w: 5 + Math.random() * 6, h: 3 + Math.random() * 4, r: Math.random() * 6, vr: (Math.random() - .5) * .3,
      c: cores[i % cores.length], o: 1
    }));
    const t0 = performance.now();
    (function quadro(t) {
      ctx.clearRect(0, 0, innerWidth, innerHeight);
      let vivos = 0;
      for (const p of ps) {
        p.vy += 0.34; p.vx *= 0.99; p.x += p.vx; p.y += p.vy; p.r += p.vr;
        if (t - t0 > 1600) p.o -= 0.025;
        if (p.o <= 0 || p.y > innerHeight + 30) continue;
        vivos++;
        ctx.save(); ctx.globalAlpha = Math.max(0, p.o); ctx.translate(p.x, p.y); ctx.rotate(p.r);
        ctx.fillStyle = p.c; ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.r * 2)) + 1);
        ctx.restore();
      }
      if (vivos && t - t0 < 4000) requestAnimationFrame(quadro); else cv.remove();
    })(t0);
  }

  // ── Janela ────────────────────────────────────────────────────
  let $bg = null, $palco = null;

  function fechar() {
    if (!$bg || RL.girando) return;
    $bg.classList.remove('on');
    const el = $bg; $bg = null; RL.aberta = false;
    setTimeout(() => { desmontarRoda(); el.remove(); }, 320);
    document.removeEventListener('keydown', teclaEsc);
    atualizarAviso();
  }
  function teclaEsc(e) { if (e.key === 'Escape') fechar(); }

  function telefoneSalvo() {
    try {
      const inp = document.getElementById('f-phone');
      if (inp && inp.value.replace(/\D/g, '').length >= 10) return inp.value;
      const p = JSON.parse(localStorage.getItem(typeof PROFILE_KEY !== 'undefined' ? PROFILE_KEY : 'estima_profile') || '{}');
      return p.phone || '';
    } catch (e) { return ''; }
  }
  function mascaraTel(v) {
    const d = String(v || '').replace(/\D/g, '').slice(0, 11);
    if (d.length <= 2) return d ? '(' + d : '';
    if (d.length <= 7) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
    return `(${d.slice(0, 2)}) ${d.slice(2, d.length - 4)}-${d.slice(-4)}`;
  }

  function abrir(opts = {}) {
    const c = RL.cfg; if (!c || !c.ativo || RL.aberta) return;
    css();
    RL.aberta = true;
    const est = lerEstado();
    $bg = document.createElement('div');
    $bg.className = 'rl-bg';
    if (window.__roletaCorLoja) $bg.style.setProperty('--accent', corBase());
    $bg.setAttribute('role', 'dialog'); $bg.setAttribute('aria-modal', 'true'); $bg.setAttribute('aria-labelledby', 'rl-tit');
    const sub = c.subtitulo || (c.frequencia === 'unica' ? 'Gire uma vez e use o prêmio no seu pedido.' : c.frequencia === 'semana' ? 'Um giro por semana. O prêmio entra direto no seu pedido.' : 'Um giro por dia. O prêmio entra direto no seu pedido.');
    $bg.innerHTML = `
      <div class="rl-box">
        <div class="rl-alca" aria-hidden="true"></div>
        <div class="rl-topo">
          <div class="rl-topo-txt">
            <h2 class="rl-tit" id="rl-tit">${esc(c.titulo || 'Gire e ganhe')}</h2>
            <p class="rl-sub">${esc(sub)}</p>
          </div>
          <button class="rl-x" type="button" aria-label="Fechar">✕</button>
        </div>
        <div class="rl-palco" role="img" aria-label="Roleta de prêmios"><div class="rl-carregando"><i></i>Preparando a roleta…</div></div>
        <div class="rl-acao">
          ${c.pedir_whatsapp ? `<div class="rl-form">
            <label for="rl-tel">Seu WhatsApp</label>
            <input class="rl-in" id="rl-tel" type="tel" inputmode="numeric" autocomplete="tel" placeholder="(88) 99999-9999" value="${esc(mascaraTel(telefoneSalvo()))}">
            <div class="rl-nota">O prêmio fica guardado nesse número e só vale para ele.</div>
          </div>` : ''}
          <div class="rl-erro" role="alert"></div>
          <button class="rl-cta rl-girar" type="button">Girar a roleta</button>
          <button class="rl-sec" type="button">Agora não</button>
        </div>
        <div class="rl-res-wrap" aria-live="polite"></div>
      </div>`;
    document.body.appendChild($bg);
    requestAnimationFrame(() => $bg && $bg.classList.add('on'));
    $palco = $bg.querySelector('.rl-palco');
    montarRoda($palco, c.fatias);
    $bg.querySelector('.rl-x').onclick = () => fechar();
    $bg.querySelector('.rl-sec').onclick = () => fechar();
    $bg.addEventListener('click', e => { if (e.target === $bg) fechar(); });
    document.addEventListener('keydown', teclaEsc);
    const tel = $bg.querySelector('#rl-tel');
    if (tel) tel.addEventListener('input', () => { tel.value = mascaraTel(tel.value); });
    $bg.querySelector('.rl-girar').onclick = () => girar();

    // Já ganhou e o prêmio ainda vale: mostra direto
    if (opts.mostrarPremio && est && premioValido(est.premio)) mostrarResultado(est.premio, { jaTinha: true });
    else if (opts.mostrarPremio && est && jaGirouNoPeriodo(est, c.frequencia)) mostrarResultado({ tipo: 'nada' }, { jaTinha: true });
  }

  function erro(msg) { const el = $bg && $bg.querySelector('.rl-erro'); if (el) el.textContent = msg || ''; }

  async function girar() {
    if (RL.girando || !$bg) return;
    if ($bg.querySelector('.rl-res')) return; // já tem resultado na tela
    const c = RL.cfg;
    const telEl = $bg.querySelector('#rl-tel');
    const phone = telEl ? telEl.value.replace(/\D/g, '') : '';
    if (c.pedir_whatsapp && phone.length < 10 && !RL.previa) { erro('Digite seu WhatsApp com DDD para girar.'); telEl && telEl.focus(); return; }
    erro('');
    audio(); // libera o som no toque do cliente
    RL.girando = true;
    const cta = $bg.querySelector('.rl-girar');
    cta.disabled = true; cta.textContent = 'Girando…';
    const sec = $bg.querySelector('.rl-acao .rl-sec'); if (sec) sec.style.visibility = 'hidden';
    if (telEl) telEl.disabled = true;
    let nome = '';
    try { nome = (JSON.parse(localStorage.getItem('estima_profile') || '{}').name || document.getElementById('f-name')?.value || '').trim(); } catch (e) {}

    // Começa a girar já, enquanto o servidor sorteia
    const n = c.fatias.length, seg = 360 / n;
    const inicio = performance.now();
    const rotIni = RL.rot;
    let girandoLivre = true, resp = null;
    let ultimoSeg = Math.floor(rotIni / seg), ultimoAng = rotIni, ultimoT = inicio;
    function aplicarRot(ang, t) {
      const agora = t || performance.now();
      const vel = Math.abs(ang - ultimoAng) / Math.max(1, agora - ultimoT); // graus por ms
      ultimoAng = ang; ultimoT = agora;
      RL.rot = ang; rodaRot(ang);
      const s = Math.floor(ang / seg);
      if (s !== ultimoSeg) { ultimoSeg = s; const forca = Math.min(1, vel / 0.6); rodaBate(forca); somTick(forca); }
    }
    const vel0 = 0.6; // graus por ms no giro livre
    (function livre(t) {
      if (!girandoLivre) return;
      const dt = t - inicio;
      // Acelera durante 0,45 s até a velocidade de giro e segue nela
      const acel = 450;
      aplicarRot(rotIni + (dt < acel ? vel0 * dt * dt / (2 * acel) : vel0 * (dt - acel / 2)), t);
      requestAnimationFrame(livre);
    })(inicio);

    if (RL.previa) {
      // Prévia do gestor: sorteia aqui mesmo pelas chances, sem cupom de verdade
      await new Promise(r => setTimeout(r, 700));
      const fs = c.fatias, soma = fs.reduce((a, f) => a + (parseFloat(f.chance) || 0), 0) || fs.length;
      let alvo = Math.random() * soma, i = 0;
      for (; i < fs.length; i++) { alvo -= (parseFloat(fs[i].chance) || (soma === fs.length ? 1 : 0)); if (alvo < 0) break; }
      i = Math.min(i, fs.length - 1);
      const f = fs[i];
      const exp = new Date(Date.now() + (c.validade_horas || 24) * 36e5).toISOString().replace('T', ' ').slice(0, 19);
      resp = { ok: true, indice: i, premio: { texto: f.texto, tipo: f.tipo, valor: f.valor, ...(f.tipo !== 'nada' ? { code: 'GIROTESTE', expires_at: exp, min_order: c.pedido_minimo || 0 } : {}) } };
    } else try {
      const r = await fetch('/api/roleta/girar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-tenant-id': tid() },
        body: JSON.stringify({ phone, nome, device: deviceId() })
      });
      resp = await r.json();
    } catch (e) { resp = { ok: false, error: 'Sem conexão. Tente de novo.' }; }

    if (!resp.ok) {
      girandoLivre = false;
      await desacelerarAte(RL.rot + 140 + Math.random() * 60, 1300, aplicarRot);
      RL.girando = false;
      cta.disabled = false; cta.textContent = 'Girar a roleta';
      if (sec) sec.style.visibility = '';
      if (telEl) telEl.disabled = false;
      if (resp.ja_girou) {
        const est = lerEstado() || {};
        gravarEstado({ ...est, quando: est.quando || Date.now(), premio: resp.premio || est.premio || null, telefone: phone || est.telefone || '' });
        mostrarResultado(resp.premio && premioValido(resp.premio) ? resp.premio : { tipo: 'nada' }, { jaTinha: true, aviso: resp.error });
        return;
      }
      erro(resp.error || 'Não foi possível girar agora.');
      return;
    }

    // Para no meio da fatia sorteada (com um desvio pequeno, como na vida real)
    girandoLivre = false;
    const desvio = (Math.random() - 0.5) * seg * 0.6;
    const alvoNaRoda = resp.indice * seg + seg / 2 + desvio;
    const atual = RL.rot;
    let final = Math.ceil(atual / 360) * 360 + (360 - alvoNaRoda);
    final += (calmo() ? 1 : 4 + Math.floor(Math.random() * 2)) * 360;
    while (final - atual < 360 * (calmo() ? 1 : 3.5)) final += 360;
    await desacelerarAte(final, calmo() ? 1500 : 5600 + Math.random() * 800, aplicarRot);

    const p = resp.premio || {};
    gravarEstado({ quando: Date.now(), premio: p, telefone: phone });
    RL.premio = p;
    RL.girando = false;
    if ($palco) $palco.classList.add('venceu');
    setTimeout(() => mostrarResultado(p, {}), 700);
  }

  // Freia como roda de verdade: começa na velocidade atual e para no alvo
  function desacelerarAte(alvo, dur, aplicar) {
    return new Promise(res => {
      const de = RL.rot, dist = alvo - de, t0 = performance.now();
      function q(t) {
        const k = Math.min(1, (t - t0) / dur);
        const e = 1 - Math.pow(1 - k, 3.2);
        aplicar(de + dist * e, t);
        if (k < 1) requestAnimationFrame(q); else res();
      }
      requestAnimationFrame(q);
    });
  }

  function mostrarResultado(p, o) {
    if (!$bg) return;
    const acao = $bg.querySelector('.rl-acao'); if (acao) acao.style.display = 'none';
    const box = $bg.querySelector('.rl-res-wrap');
    const ganhou = p && p.tipo !== 'nada' && p.code;
    const freq = RL.cfg.frequencia;
    const volta = freq === 'unica' ? 'Obrigado por participar.' : freq === 'semana' ? 'Volte na semana que vem e gire de novo.' : 'Volte amanhã e gire de novo.';
    if (ganhou) {
      const min = parseFloat(p.min_order || 0) || 0;
      box.innerHTML = `<div class="rl-res">
        <div class="rl-k">${o.jaTinha ? 'Seu prêmio' : 'Você ganhou'}</div>
        <div class="rl-p">${esc(nomePremio(p))}</div>
        <div class="rl-d">${o.aviso ? esc(o.aviso) + ' ' : ''}${p.tipo === 'frete' ? 'A entrega do seu pedido sai de graça.' : 'O desconto entra no total do seu pedido.'}${min > 0 ? ` Pedido mínimo de ${dinheiro(min)}.` : ''}</div>
        <div class="rl-cod"><b>${esc(p.code)}</b><button type="button" class="rl-copiar">Copiar</button></div>
        <div class="rl-val">${esc(textoValidade(p))}${textoValidade(p) ? ' · ' : ''}uso único</div>
        <button class="rl-cta rl-usar" type="button">Usar no meu pedido</button>
        <button class="rl-sec rl-depois" type="button">Continuar no cardápio</button>
      </div>`;
      if (!o.jaTinha) { somGanhou(); vibrar([30, 50, 30, 50, 90]); confete(); }
      box.querySelector('.rl-copiar').onclick = async (e) => {
        try { await navigator.clipboard.writeText(p.code); e.target.textContent = 'Copiado'; } catch (_) { e.target.textContent = p.code; }
      };
      box.querySelector('.rl-usar').onclick = () => usarPremio(p);
      box.querySelector('.rl-depois').onclick = () => { guardarPremio(p); fechar(); };
    } else {
      box.innerHTML = `<div class="rl-res">
        <div class="rl-k">${o.jaTinha ? 'Você já girou' : 'Não foi dessa vez'}</div>
        <div class="rl-p">${o.jaTinha ? 'Até a próxima' : 'Quase!'}</div>
        <div class="rl-d">${esc(volta)}</div>
        <button class="rl-cta rl-depois" type="button" style="margin-top:14px">Ver o cardápio</button>
      </div>`;
      if (!o.jaTinha) somNada();
      box.querySelector('.rl-depois').onclick = () => fechar();
    }
    try { box.scrollIntoView({ behavior: calmo() ? 'auto' : 'smooth', block: 'nearest' }); } catch (e) {}
    atualizarAviso();
  }

  // Guarda o prêmio para o carrinho aplicar sozinho
  function guardarPremio(p) {
    if (!p || !p.code || RL.previa) return;
    window._cupomVitrinePendente = p.code;
    const est = lerEstado();
    const tel = (est && est.telefone) || '';
    const inp = document.getElementById('f-phone');
    if (inp && tel && !inp.value.replace(/\D/g, '')) { inp.value = mascaraTel(tel); try { inp.dispatchEvent(new Event('input')); } catch (e) {} }
  }
  function usarPremio(p) {
    if (RL.previa) { fechar(); return; }
    guardarPremio(p);
    fechar();
    const temItens = typeof cart !== 'undefined' && Array.isArray(cart) && cart.length;
    if (temItens && typeof openCart === 'function') { setTimeout(() => openCart(), 360); return; }
    if (typeof toast === 'function') toast('🎁', 'Prêmio guardado! Ele entra sozinho no carrinho.');
  }

  // ── Cartão da roleta dentro do cardápio ───────────────────────
  // Junto da faixa de cupom (acima das categorias). A roleta só abre quando
  // o cliente toca nele. Depois de ganhar, mostra o prêmio guardado; se não
  // ganhou, some até poder girar de novo.
  let $aviso = null;
  // Miniatura da roda com cara de peça real (aro de metal, pinos, centro cromado)
  function miniRodaSvg(fatias, px) {
    const cores = coresFatias(fatias), n = fatias.length, R = 16.2;
    let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40" width="${px || 48}" height="${px || 48}">
      <defs><linearGradient id="rlm-a" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset=".45" stop-color="#c9ced6"/><stop offset=".55" stop-color="#eef0f3"/><stop offset="1" stop-color="#8f97a3"/></linearGradient>
      <radialGradient id="rlm-c" cx="40%" cy="35%" r="70%"><stop offset="0" stop-color="#fff"/><stop offset=".6" stop-color="#c4c9d1"/><stop offset="1" stop-color="#7d8592"/></radialGradient>
      <radialGradient id="rlm-s" cx="50%" cy="50%" r="50%"><stop offset=".7" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".18"/></radialGradient></defs>
      <circle cx="20" cy="20" r="19.6" fill="url(#rlm-a)"/><circle cx="20" cy="20" r="17.4" fill="#1d2128"/>`;
    for (let i = 0; i < n; i++) {
      const a0 = (i * 360 / n - 90) * Math.PI / 180, a1 = ((i + 1) * 360 / n - 90) * Math.PI / 180;
      s += `<path d="M20 20 L${(20 + R * Math.cos(a0)).toFixed(2)} ${(20 + R * Math.sin(a0)).toFixed(2)} A${R} ${R} 0 0 1 ${(20 + R * Math.cos(a1)).toFixed(2)} ${(20 + R * Math.sin(a1)).toFixed(2)} Z" fill="${cores[i]}" stroke="#f4f6f8" stroke-width=".45"/>`;
    }
    s += `<circle cx="20" cy="20" r="${R}" fill="url(#rlm-s)"/>`;
    for (let i = 0; i < n; i++) { const a = (i * 360 / n - 90) * Math.PI / 180; s += `<circle cx="${(20 + 15.3 * Math.cos(a)).toFixed(2)}" cy="${(20 + 15.3 * Math.sin(a)).toFixed(2)}" r=".95" fill="url(#rlm-c)"/>`; }
    return s + '<circle cx="20" cy="20" r="4.6" fill="url(#rlm-c)" stroke="#5b626d" stroke-width=".4"/></svg>';
  }
  function atualizarAviso() {
    if (RL.previa) return;
    const c = RL.cfg;
    const sumir = () => { if ($aviso) $aviso.remove(); $aviso = null; };
    if (!c || !c.ativo) return sumir();
    css();
    const est = lerEstado();
    const temPremio = est && premioValido(est.premio) && est.premio.tipo !== 'nada';
    if (jaGirouNoPeriodo(est, c.frequencia) && !temPremio) return sumir();
    const ref = document.getElementById('cupom-faixa') || document.getElementById('sticky-bar') || document.getElementById('menu-wrap');
    if (!ref || !ref.parentNode) return;
    if (!$aviso || !$aviso.isConnected) {
      $aviso = document.createElement('button');
      $aviso.type = 'button';
      $aviso.className = 'rl-aviso';
      $aviso.onclick = () => abrir({ mostrarPremio: true });
    }
    if ($aviso.nextSibling !== ref) ref.parentNode.insertBefore($aviso, ref);
    const mini = miniRodaSvg(c.fatias, 48).replace('<svg ', '<svg class="rl-mini" aria-hidden="true" ');
    const p = temPremio ? est.premio : null;
    $aviso.classList.toggle('premio', !!p);
    if (p) {
      const rot = p.tipo === 'frete' ? 'Entrega grátis' : p.tipo === 'percent' ? `${String(p.valor).replace('.', ',')}% OFF` : `${dinheiro(p.valor)} OFF`;
      const val = textoValidade(p);
      $aviso.innerHTML = mini + `<span class="rl-av-txt"><span class="rl-av-t">Seu prêmio: <b>${esc(rot)}</b></span><span class="rl-av-s">${val ? esc(val.replace('Válido', 'Vale')) + ' · ' : ''}já entra no carrinho</span></span><span class="rl-av-btn">Ver</span>`;
      $aviso.setAttribute('aria-label', `Seu prêmio da roleta: ${rot}. Entra sozinho no carrinho.`);
    } else {
      const temFrete = c.fatias.some(f => f.tipo === 'frete'), temDesc = c.fatias.some(f => f.tipo === 'percent' || f.tipo === 'fixed');
      const sub = temDesc && temFrete ? 'Desconto ou entrega grátis no pedido' : temFrete ? 'Entrega grátis no seu pedido' : 'Desconto no seu pedido';
      $aviso.innerHTML = mini + `<span class="rl-av-txt"><span class="rl-av-t">${esc(c.titulo || 'Gire e ganhe')}</span><span class="rl-av-s">${sub}</span></span><span class="rl-av-btn">Girar</span><span class="rl-av-ponto" aria-hidden="true"></span>`;
      $aviso.setAttribute('aria-label', `${c.titulo || 'Gire e ganhe'}: abrir a roleta de prêmios`);
      preBaixar3D();
    }
  }
  // A faixa de cupom é desenhada depois do menu: reposiciona o cartão junto dela
  function vigiarMenu() {
    try {
      const alvo = document.getElementById('menu-wrap')?.parentNode;
      if (!alvo || !window.MutationObserver) return;
      let t = 0;
      new MutationObserver(() => { clearTimeout(t); t = setTimeout(() => { if (RL.cfg && !RL.aberta) atualizarAviso(); }, 120); })
        .observe(alvo, { childList: true });
    } catch (e) {}
  }

  // ── Início ────────────────────────────────────────────────────
  async function iniciar() {
    if (!tid()) return;
    try {
      const r = await fetch('/api/roleta/config', { headers: { 'x-tenant-id': tid() } });
      const c = await r.json();
      if (!c || !c.ativo || !Array.isArray(c.fatias) || c.fatias.length < 2) return;
      RL.cfg = c;
    } catch (e) { return; }
    const est = lerEstado();
    if (est && premioValido(est.premio) && est.premio.tipo !== 'nada') guardarPremio(est.premio);
    atualizarAviso();
    vigiarMenu();
  }

  window.roletaAbrir = () => abrir({ mostrarPremio: true });
  // Prévia para o gestor (Marketing → Roleta): abre a janela com uma config qualquer
  window.roletaPrevia = function (cfg) {
    RL.previa = true;
    RL.cfg = { ativo: true, titulo: 'Gire e ganhe', frequencia: 'dia', pedir_whatsapp: false, ...cfg };
    RL.rot = 0; RL.aberta = false; RL.girando = false;
    if ($bg) { desmontarRoda(); $bg.remove(); $bg = null; }
    abrir();
  };
  // Tela do gestor: monta a roda 3D (parada) num elemento e devolve um
  // jeito de desmontar. Sem 3D no aparelho, mostra a miniatura.
  window.roletaMontarEm = async function (el, fatias) {
    const cores = coresFatias(fatias || []);
    if (temWebGL() && await carregar3D()) {
      try { const r = new window.Roda3D(el, fatias, { cores, corLoja: corBase() }); return () => r.destruir(); } catch (e) {}
    }
    el.innerHTML = miniRodaSvg(fatias || [], 220);
    return () => { el.innerHTML = ''; };
  };
  window.roletaCoresPadrao = coresFatias;

  // Espera o cardápio descobrir a loja (window._tenantId)
  let tentativas = 0;
  (function esperar() {
    if (window.__roletaSemAuto) return;
    if (tid()) { iniciar(); return; }
    if (++tentativas < 60) setTimeout(esperar, 500);
  })();
})();
