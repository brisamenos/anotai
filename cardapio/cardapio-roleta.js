// ══════════════════════════════════════════════════════════════
//  ROLETA DE PRÊMIOS — cardápio público
// ══════════════════════════════════════════════════════════════
// Configurada pelo gestor em Marketing → Roleta de prêmios.
// O cliente gira, o SERVIDOR sorteia (/api/roleta/girar) e a roda só
// anima até a fatia sorteada. O prêmio vira um cupom de uso único do
// cliente, que entra sozinho no carrinho (mesmo caminho do cupom da
// faixa: window._cupomVitrinePendente → openCart → applyCupom).
//
// Arquivo separado do cardapio-bundle.js de propósito: é carregado
// depois dele e só usa funções globais que o bundle já expõe
// (openCart, cart, toast, fmt, PROFILE_KEY).
// ══════════════════════════════════════════════════════════════
(function () {
  'use strict';

  const RL = { cfg: null, girando: false, rot: 0, premio: null, aberta: false };
  const NS = 'http://www.w3.org/2000/svg';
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

  // Já girou neste período (neste aparelho)? Só decide se abre sozinha;
  // quem manda de verdade é o servidor.
  function jaGirouNoPeriodo(est, freq) {
    if (!est || !est.quando) return false;
    if (freq === 'unica') return true;
    if (freq === 'semana') return Date.now() - est.quando < 7 * 864e5;
    const dia = t => new Date(t - 3 * 36e5).toISOString().slice(0, 10); // dia em Brasília
    return dia(est.quando) === dia(Date.now());
  }
  function premioValido(p) {
    if (!p || !p.code) return false;
    if (!p.expires_at) return true;
    const t = new Date(String(p.expires_at).replace(' ', 'T') + (String(p.expires_at).includes('Z') ? '' : 'Z')).getTime();
    return !(t && t < Date.now());
  }

  // ── Som (gerado na hora, sem arquivo) ─────────────────────────
  let _ac = null;
  function audio() {
    try { if (!_ac) _ac = new (window.AudioContext || window.webkitAudioContext)(); if (_ac.state === 'suspended') _ac.resume(); } catch (e) { _ac = null; }
    return _ac;
  }
  function somTick() {
    const ac = audio(); if (!ac) return;
    const t = ac.currentTime, o = ac.createOscillator(), g = ac.createGain(), f = ac.createBiquadFilter();
    o.type = 'triangle'; o.frequency.setValueAtTime(1900, t); o.frequency.exponentialRampToValueAtTime(900, t + 0.03);
    f.type = 'highpass'; f.frequency.value = 600;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.16, t + 0.003); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.045);
    o.connect(f); f.connect(g); g.connect(ac.destination); o.start(t); o.stop(t + 0.05);
  }
  function somGanhou() {
    const ac = audio(); if (!ac) return;
    const notas = [523.25, 659.25, 783.99, 1046.5, 1318.5];
    notas.forEach((fq, i) => {
      const t = ac.currentTime + i * 0.085, o = ac.createOscillator(), o2 = ac.createOscillator(), g = ac.createGain();
      o.type = 'sine'; o2.type = 'triangle'; o.frequency.value = fq; o2.frequency.value = fq * 2;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.18, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + (i === notas.length - 1 ? 1.1 : 0.32));
      const g2 = ac.createGain(); g2.gain.value = 0.25;
      o.connect(g); o2.connect(g2); g2.connect(g); g.connect(ac.destination);
      o.start(t); o2.start(t); o.stop(t + 1.2); o2.stop(t + 1.2);
    });
  }
  function somNada() {
    const ac = audio(); if (!ac) return;
    [392, 311.1].forEach((fq, i) => {
      const t = ac.currentTime + i * 0.18, o = ac.createOscillator(), g = ac.createGain();
      o.type = 'sine'; o.frequency.value = fq;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.12, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
      o.connect(g); g.connect(ac.destination); o.start(t); o.stop(t + 0.45);
    });
  }
  function vibrar(ms) { try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) {} }

  // ── Estilo ────────────────────────────────────────────────────
  function css() {
    if (document.getElementById('rl-css')) return;
    const st = document.createElement('style'); st.id = 'rl-css';
    st.textContent = `
.rl-bg{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;padding:16px;
  background:radial-gradient(120% 90% at 50% 30%,rgba(28,14,52,.92),rgba(6,4,14,.96));backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);
  opacity:0;transition:opacity .35s ease;overflow-y:auto;overscroll-behavior:contain}
.rl-bg.on{opacity:1}
.rl-box{position:relative;width:100%;max-width:420px;margin:auto;color:#fff;text-align:center;transform:translateY(18px) scale(.97);transition:transform .45s cubic-bezier(.2,.9,.25,1.15)}
.rl-bg.on .rl-box{transform:none}
.rl-x{position:absolute;top:-4px;right:-2px;width:38px;height:38px;border-radius:50%;border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.08);color:#fff;font-size:18px;line-height:1;cursor:pointer;z-index:5}
.rl-x:focus-visible,.rl-cta:focus-visible,.rl-hub:focus-visible,.rl-sec:focus-visible{outline:3px solid #ffd76a;outline-offset:3px}
.rl-loja{display:inline-block;font-size:11px;font-weight:700;letter-spacing:.08em;color:rgba(255,255,255,.7);padding:5px 12px;border-radius:99px;background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.1);margin-bottom:8px;max-width:80%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.rl-tit{font-family:'Bebas Neue',Impact,sans-serif;font-size:46px;line-height:.92;letter-spacing:1.5px;margin:0;
  background:linear-gradient(180deg,#fff6cf 0%,#ffd45c 45%,#e8a019 70%,#fff1b0 100%);-webkit-background-clip:text;background-clip:text;color:transparent;
  filter:drop-shadow(0 3px 0 rgba(120,60,0,.55)) drop-shadow(0 8px 18px rgba(255,170,40,.25))}
.rl-sub{font-size:13.5px;color:rgba(255,255,255,.78);margin:8px auto 0;max-width:320px;line-height:1.4}
.rl-palco{position:relative;width:min(86vw,350px);aspect-ratio:1;margin:18px auto 6px}
.rl-raios{position:absolute;inset:-22%;border-radius:50%;pointer-events:none;
  background:repeating-conic-gradient(from 0deg,rgba(255,214,110,.16) 0 7deg,transparent 7deg 22deg);
  -webkit-mask:radial-gradient(circle,#000 30%,transparent 70%);mask:radial-gradient(circle,#000 30%,transparent 70%);
  animation:rl-raios 40s linear infinite}
.rl-palco.girando .rl-raios{animation-duration:9s}
@keyframes rl-raios{to{transform:rotate(360deg)}}
.rl-roda-wrap{position:absolute;inset:0;filter:drop-shadow(0 18px 28px rgba(0,0,0,.55)) drop-shadow(0 0 22px rgba(255,190,60,.18))}
.rl-roda{width:100%;height:100%;display:block;will-change:transform}
.rl-bulb{transition:fill .12s}
.rl-bulb.a{animation:rl-pisca 1.1s steps(1) infinite}
.rl-bulb.b{animation:rl-pisca 1.1s steps(1) infinite .55s}
.rl-palco.girando .rl-bulb.a,.rl-palco.girando .rl-bulb.b{animation-duration:.34s}
.rl-palco.venceu .rl-bulb{animation:rl-pisca .26s steps(1) infinite}
@keyframes rl-pisca{0%{fill:#fffbe6;filter:url(#rl-glow)}50%{fill:#8a5a12;filter:none}}
@keyframes rl-borda{0%{stroke-opacity:1}50%{stroke-opacity:.15}}
.rl-ponteiro{position:absolute;left:50%;top:-3.5%;width:13%;transform:translateX(-50%) rotate(0deg);transform-origin:50% 22%;z-index:3;
  filter:drop-shadow(0 4px 4px rgba(0,0,0,.5));transition:transform .16s cubic-bezier(.3,1.8,.5,1)}
.rl-ponteiro.flap{transform:translateX(-50%) rotate(-20deg);transition:transform .03s linear}
.rl-hub{position:absolute;left:50%;top:50%;width:25%;aspect-ratio:1;transform:translate(-50%,-50%);border-radius:50%;border:0;padding:0;cursor:pointer;z-index:4;
  background:radial-gradient(circle at 35% 30%,#fff7d1 0%,#ffd45c 28%,#d18a12 62%,#8a4f06 100%);
  box-shadow:0 6px 14px rgba(0,0,0,.45),inset 0 -4px 8px rgba(90,40,0,.45),inset 0 3px 6px rgba(255,255,255,.6);transition:transform .12s}
.rl-hub span{position:absolute;inset:11%;border-radius:50%;display:flex;align-items:center;justify-content:center;
  background:radial-gradient(circle at 40% 30%,var(--rl-a1,#ff7a3d),var(--rl-a2,#c2410c));box-shadow:inset 0 3px 8px rgba(0,0,0,.35),inset 0 -2px 4px rgba(255,255,255,.25);
  font-family:'Bebas Neue',Impact,sans-serif;font-size:clamp(17px,5vw,23px);letter-spacing:1px;color:#fff;text-shadow:0 2px 0 rgba(0,0,0,.35)}
.rl-hub:active{transform:translate(-50%,-50%) scale(.93)}
.rl-hub[disabled]{cursor:default}
.rl-hub:not([disabled]) span{animation:rl-pulso 1.6s ease-in-out infinite}
@keyframes rl-pulso{0%,100%{box-shadow:inset 0 3px 8px rgba(0,0,0,.35),0 0 0 0 rgba(255,215,106,.0)}50%{box-shadow:inset 0 3px 8px rgba(0,0,0,.35),0 0 0 6px rgba(255,215,106,.28)}}
.rl-form{margin:14px auto 0;max-width:330px;text-align:left}
.rl-form label{display:block;font-size:12px;font-weight:700;color:rgba(255,255,255,.75);margin:0 0 6px 2px}
.rl-in{width:100%;box-sizing:border-box;padding:13px 14px;border-radius:12px;border:1.5px solid rgba(255,255,255,.18);background:rgba(255,255,255,.07);color:#fff;font-size:16px;outline:none}
.rl-in:focus{border-color:#ffd45c;background:rgba(255,255,255,.1)}
.rl-in::placeholder{color:rgba(255,255,255,.4)}
.rl-nota{font-size:11px;color:rgba(255,255,255,.5);margin:6px 2px 0;line-height:1.35}
.rl-erro{min-height:18px;font-size:12.5px;color:#fda4af;margin-top:8px;font-weight:600}
.rl-cta{display:block;width:100%;max-width:330px;margin:12px auto 0;padding:15px 18px;border:0;border-radius:14px;cursor:pointer;
  font-family:'Bebas Neue',Impact,sans-serif;font-size:23px;letter-spacing:1.4px;color:#3a1d00;
  background:linear-gradient(180deg,#fff1b0 0%,#ffd45c 40%,#f0a91c 100%);box-shadow:0 6px 0 #9a5b08,0 12px 22px rgba(0,0,0,.4);transition:transform .1s,box-shadow .1s}
.rl-cta:active{transform:translateY(4px);box-shadow:0 2px 0 #9a5b08,0 6px 12px rgba(0,0,0,.4)}
.rl-cta[disabled]{filter:grayscale(.5) brightness(.8);cursor:default}
.rl-sec{display:block;margin:10px auto 0;background:none;border:0;color:rgba(255,255,255,.7);font-size:13px;font-weight:600;text-decoration:underline;text-underline-offset:3px;cursor:pointer;padding:6px}
.rl-res{position:absolute;left:0;right:0;bottom:0;top:0;display:flex;align-items:flex-end;justify-content:center;z-index:6;pointer-events:none;padding-bottom:4px}
.rl-card{pointer-events:auto;width:100%;max-width:360px;border-radius:22px;padding:24px 20px 18px;color:#fff;
  background:linear-gradient(165deg,rgba(52,26,90,.97),rgba(20,10,38,.98));border:1px solid rgba(255,215,106,.35);
  box-shadow:0 0 0 1px rgba(0,0,0,.4),0 24px 60px rgba(0,0,0,.6),inset 0 1px 0 rgba(255,255,255,.08);
  transform:translateY(30px) scale(.9);opacity:0;transition:transform .5s cubic-bezier(.2,1.2,.3,1),opacity .3s}
.rl-res.on .rl-card{transform:none;opacity:1}
.rl-card .rl-k{font-family:'Bebas Neue',Impact,sans-serif;font-size:20px;letter-spacing:2px;color:#ffd45c}
.rl-card .rl-p{font-family:'Bebas Neue',Impact,sans-serif;font-size:52px;line-height:.95;letter-spacing:1px;margin:6px 0 4px;
  background:linear-gradient(180deg,#fff 0%,#ffe9a3 60%,#ffc94a 100%);-webkit-background-clip:text;background-clip:text;color:transparent}
.rl-card .rl-d{font-size:13.5px;color:rgba(255,255,255,.8);line-height:1.45}
.rl-cod{display:flex;align-items:center;justify-content:space-between;gap:10px;margin:14px 0 4px;padding:10px 12px 10px 16px;border-radius:12px;border:1.5px dashed rgba(255,215,106,.6);background:rgba(255,215,106,.08)}
.rl-cod b{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:19px;letter-spacing:2px;color:#ffe08a}
.rl-cod button{border:0;border-radius:8px;padding:7px 11px;font-size:12px;font-weight:700;background:rgba(255,255,255,.12);color:#fff;cursor:pointer}
.rl-val{font-size:11.5px;color:rgba(255,255,255,.6);margin-top:6px}
.rl-confete{position:fixed;inset:0;pointer-events:none;z-index:2147483001}
.rl-aviso{position:relative;display:flex;align-items:center;gap:12px;margin:10px 16px 6px;padding:10px 10px 10px 12px;border-radius:var(--r,14px);
  background:var(--s1,#fff);border:1px solid var(--border,rgba(0,0,0,.09));box-shadow:0 4px 14px rgba(0,0,0,.05);cursor:pointer;-webkit-tap-highlight-color:transparent;
  color:var(--text,#0f1117);text-align:left;width:calc(100% - 32px);box-sizing:border-box;font:inherit;overflow:hidden}
.rl-aviso::after{content:"";position:absolute;left:0;top:0;bottom:0;width:4px;background:var(--accent,#f97316)}
.rl-aviso:active{transform:scale(.99)}
.rl-aviso:focus-visible{outline:2px solid var(--accent,#f97316);outline-offset:2px}
.rl-aviso .rl-mini{width:46px;height:46px;flex-shrink:0;animation:rl-minigira 9s linear infinite;filter:drop-shadow(0 2px 3px rgba(0,0,0,.25))}
.rl-aviso.premio .rl-mini{animation:none}
@keyframes rl-minigira{to{transform:rotate(360deg)}}
.rl-aviso .rl-av-txt{flex:1;min-width:0}
.rl-aviso .rl-av-t{display:block;font-size:14px;font-weight:800;line-height:1.25;color:var(--text,#0f1117)}
.rl-aviso .rl-av-t b{color:var(--accent,#f97316)}
.rl-aviso .rl-av-s{display:block;font-size:12px;color:var(--muted,#6b7280);margin-top:2px;line-height:1.3}
.rl-aviso .rl-av-btn{flex-shrink:0;padding:9px 14px;border-radius:99px;background:var(--accent,#f97316);color:#fff;font-size:12.5px;font-weight:800;letter-spacing:.2px;box-shadow:0 3px 10px rgba(0,0,0,.12)}
.rl-aviso.premio .rl-av-btn{background:var(--s2,#f1f3f7);color:var(--text,#0f1117);box-shadow:none}
.rl-aviso .rl-av-ponto{position:absolute;top:9px;right:9px;width:8px;height:8px;border-radius:50%;background:var(--red,#ef4444);box-shadow:0 0 0 0 rgba(239,68,68,.6);animation:rl-ponto 1.8s ease-out infinite}
@keyframes rl-ponto{0%{box-shadow:0 0 0 0 rgba(239,68,68,.55)}70%,100%{box-shadow:0 0 0 8px rgba(239,68,68,0)}}
.rl-tit,.rl-hub span,.rl-cta,.rl-card .rl-k,.rl-card .rl-p{text-transform:uppercase}
@media (prefers-reduced-motion: reduce){.rl-raios,.rl-aviso .rl-mini,.rl-aviso .rl-av-ponto,.rl-bulb.a,.rl-bulb.b,.rl-hub span{animation:none!important}}
@media (max-height:700px){.rl-tit{font-size:38px}.rl-palco{width:min(74vw,300px);margin-top:12px}}
`;
    document.head.appendChild(st);
  }

  // ── Desenho da roda (SVG) ─────────────────────────────────────
  const CX = 200, CY = 200, R_SEG = 168;
  function polar(r, ang) { const a = (ang - 90) * Math.PI / 180; return [CX + r * Math.cos(a), CY + r * Math.sin(a)]; }
  function corBase() {
    let a = '#f97316';
    try { a = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || a; } catch (e) {}
    return /^#[0-9a-f]{6}$/i.test(a) ? a : '#f97316';
  }
  function clarear(hex, p) {
    const n = parseInt(hex.slice(1), 16); let r = n >> 16, g = (n >> 8) & 255, b = n & 255;
    const f = v => Math.max(0, Math.min(255, Math.round(p >= 0 ? v + (255 - v) * p : v * (1 + p))));
    return '#' + [f(r), f(g), f(b)].map(v => v.toString(16).padStart(2, '0')).join('');
  }
  function luminancia(hex) { const n = parseInt(hex.slice(1), 16); return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255; }
  function coresFatias(fatias) {
    const ac = corBase();
    const padrao = [ac, '#2b1458', '#e11d48', '#0f766e', clarear(ac, -0.35), '#1d4ed8', '#b45309', '#7e22ce'];
    return fatias.map((f, i) => f.cor || (f.tipo === 'nada' ? (i % 2 ? '#1f1a2e' : '#2a2440') : padrao[i % padrao.length]));
  }

  function desenharRoda(svg, fatias) {
    const n = fatias.length, seg = 360 / n, cores = coresFatias(fatias);
    let defs = `
      <defs>
        <radialGradient id="rl-aro" cx="50%" cy="50%" r="50%">
          <stop offset="86%" stop-color="#7a4706"/><stop offset="90%" stop-color="#ffe7a0"/><stop offset="94%" stop-color="#d79a24"/><stop offset="98%" stop-color="#fff2c2"/><stop offset="100%" stop-color="#8a5208"/>
        </radialGradient>
        <linearGradient id="rl-aro2" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#fff3c4"/><stop offset=".35" stop-color="#e9b23a"/><stop offset=".6" stop-color="#a9690c"/><stop offset="1" stop-color="#ffd86b"/>
        </linearGradient>
        <radialGradient id="rl-brilho" cx="38%" cy="28%" r="75%">
          <stop offset="0" stop-color="#fff" stop-opacity=".30"/><stop offset=".45" stop-color="#fff" stop-opacity=".06"/><stop offset="1" stop-color="#fff" stop-opacity="0"/>
        </radialGradient>
        <radialGradient id="rl-sombra" cx="50%" cy="50%" r="50%">
          <stop offset=".78" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".45"/>
        </radialGradient>
        <filter id="rl-glow" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="2.4" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
        <filter id="rl-txt" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="1.6" stdDeviation="1.1" flood-color="#000" flood-opacity=".55"/></filter>`;
    cores.forEach((c, i) => {
      defs += `<radialGradient id="rl-s${i}" cx="200" cy="200" r="${R_SEG}" gradientUnits="userSpaceOnUse">
        <stop offset=".18" stop-color="${clarear(c, -0.35)}"/><stop offset=".62" stop-color="${c}"/><stop offset=".97" stop-color="${clarear(c, 0.18)}"/><stop offset="1" stop-color="${clarear(c, -0.25)}"/></radialGradient>`;
    });
    defs += '</defs>';

    // Aro com luzes
    let aro = `<circle cx="200" cy="200" r="198" fill="url(#rl-aro2)"/><circle cx="200" cy="200" r="191" fill="url(#rl-aro)"/>
      <circle cx="200" cy="200" r="${R_SEG + 4}" fill="#3a2205"/>`;
    const nb = Math.max(16, n * 3);
    let luzes = '';
    for (let i = 0; i < nb; i++) {
      const [x, y] = polar(182, i * 360 / nb);
      luzes += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="5.2" fill="#5a3a0a" stroke="#3b2405" stroke-width="1"/>
        <circle class="rl-bulb ${i % 2 ? 'b' : 'a'}" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.8" fill="#fffbe6"/>`;
    }

    // Fatias + textos (giram juntos)
    let fat = '', txt = '', div = '';
    const corda = 2 * 118 * Math.sin(Math.PI / n);
    fatias.forEach((f, i) => {
      const a0 = i * seg, a1 = (i + 1) * seg;
      const [x0, y0] = polar(R_SEG, a0), [x1, y1] = polar(R_SEG, a1);
      fat += `<path d="M200 200 L${x0.toFixed(2)} ${y0.toFixed(2)} A${R_SEG} ${R_SEG} 0 ${seg > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)} Z" fill="url(#rl-s${i})"/>`;
      const [dx, dy] = polar(R_SEG, a0);
      div += `<line x1="200" y1="200" x2="${dx.toFixed(2)}" y2="${dy.toFixed(2)}" stroke="#ffe7a0" stroke-opacity=".85" stroke-width="2"/>`;
      // Texto: linha grande + linha menor ("10%" / "OFF"), de frente para fora
      const palavras = String(f.texto || '').toUpperCase().trim().split(/\s+/);
      let l1 = palavras[0] || '', l2 = palavras.slice(1).join(' ');
      if (l1.length <= 2 && palavras.length > 2) { l1 = palavras.slice(0, 2).join(' '); l2 = palavras.slice(2).join(' '); }
      const claro = luminancia(cores[i]) > 0.62;
      const corTxt = f.tipo === 'nada' ? '#d9d2ee' : (claro ? '#2a1600' : '#ffffff');
      const fs1 = Math.max(15, Math.min(n <= 6 ? 40 : 34, corda / Math.max(2.2, l1.length * 0.56)));
      const fs2 = Math.max(11, Math.min(20, corda / Math.max(3, l2.length * 0.6)));
      const meio = a0 + seg / 2;
      txt += `<g transform="rotate(${meio.toFixed(2)} 200 200)" filter="url(#rl-txt)" font-family="'Bebas Neue',Impact,sans-serif" text-anchor="middle" fill="${corTxt}">
        <text x="200" y="${l2 ? 82 : 92}" font-size="${fs1.toFixed(1)}" letter-spacing="1">${esc(l1)}</text>
        ${l2 ? `<text x="200" y="${(82 + fs2 + 3).toFixed(1)}" font-size="${fs2.toFixed(1)}" letter-spacing="1.2" opacity=".95">${esc(l2)}</text>` : ''}
      </g>`;
    });
    // Pinos dourados nas divisas
    let pinos = '';
    fatias.forEach((f, i) => {
      const [px, py] = polar(R_SEG - 6, i * seg);
      pinos += `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="4" fill="url(#rl-aro2)" stroke="#6b3d05" stroke-width=".8"/>`;
    });

    svg.innerHTML = defs + aro + luzes +
      `<g class="rl-giro" style="transform-origin:200px 200px">
        ${fat}${div}
        <circle cx="200" cy="200" r="${R_SEG}" fill="url(#rl-sombra)"/>
        ${txt}${pinos}
        <circle class="rl-vence" cx="200" cy="200" r="0" fill="none"/>
      </g>
      <circle cx="200" cy="200" r="${R_SEG}" fill="url(#rl-brilho)" pointer-events="none"/>
      <circle cx="200" cy="200" r="54" fill="#2b1803" opacity=".5"/>`;
    ajustarTextos(svg, n);
    try { if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => ajustarTextos(svg, n)); } catch (e) {}
    return svg.querySelector('.rl-giro');
  }

  // Cada texto tem que caber na largura da fatia naquela altura: mede o
  // texto já desenhado (com a fonte que carregou de verdade) e diminui o
  // que passar. Sem isso, com outra fonte ou texto comprido, invadia a
  // fatia vizinha.
  function ajustarTextos(svg, n) {
    try {
      svg.querySelectorAll('.rl-giro text').forEach(t => {
        if (!t.dataset.fs) t.dataset.fs = t.getAttribute('font-size');
        t.setAttribute('font-size', t.dataset.fs);
        const fs = parseFloat(t.dataset.fs);
        const y = parseFloat(t.getAttribute('y'));
        const r = 200 - y + fs * 0.35;             // raio no meio da letra
        const max = 2 * r * Math.sin(Math.PI / n) * 0.84;
        const larg = t.getComputedTextLength ? t.getComputedTextLength() : 0;
        if (larg > max && larg > 0) t.setAttribute('font-size', Math.max(9, fs * max / larg).toFixed(1));
      });
    } catch (e) {}
  }

  function ponteiroSvg() {
    return `<svg viewBox="0 0 60 80" class="rl-ponteiro" aria-hidden="true">
      <defs><linearGradient id="rl-pg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff3c4"/><stop offset=".45" stop-color="#e9b23a"/><stop offset="1" stop-color="#8a5208"/></linearGradient>
      <radialGradient id="rl-gema" cx="40%" cy="35%" r="65%"><stop offset="0" stop-color="#ffd1dc"/><stop offset=".45" stop-color="#e11d48"/><stop offset="1" stop-color="#6b0a20"/></radialGradient></defs>
      <path d="M30 78 L6 26 A24 24 0 1 1 54 26 Z" fill="url(#rl-pg)" stroke="#6b3d05" stroke-width="1.5"/>
      <circle cx="30" cy="22" r="11" fill="url(#rl-gema)" stroke="#6b3d05" stroke-width="1"/>
      <ellipse cx="26" cy="18" rx="4" ry="2.6" fill="#fff" opacity=".7"/>
    </svg>`;
  }

  // ── Confete ───────────────────────────────────────────────────
  function confete() {
    if (calmo()) return;
    const cv = document.createElement('canvas'); cv.className = 'rl-confete';
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = innerWidth * dpr; cv.height = innerHeight * dpr;
    document.body.appendChild(cv);
    const ctx = cv.getContext('2d'); ctx.scale(dpr, dpr);
    const cores = ['#ffd45c', '#fff1b0', corBase(), '#ffffff', '#e11d48', '#34d399', '#60a5fa'];
    const ps = Array.from({ length: 160 }, (_, i) => ({
      x: innerWidth / 2 + (Math.random() - .5) * 80, y: innerHeight * .42,
      vx: (Math.random() - .5) * 13, vy: -Math.random() * 15 - 5,
      w: 6 + Math.random() * 7, h: 4 + Math.random() * 5, r: Math.random() * 6, vr: (Math.random() - .5) * .35,
      c: cores[i % cores.length], o: 1
    }));
    const t0 = performance.now();
    (function quadro(t) {
      const dt = Math.min(2.2, 1);
      ctx.clearRect(0, 0, innerWidth, innerHeight);
      let vivos = 0;
      for (const p of ps) {
        p.vy += 0.38 * dt; p.vx *= 0.992; p.x += p.vx * dt; p.y += p.vy * dt; p.r += p.vr;
        if (t - t0 > 1800) p.o -= 0.02;
        if (p.o <= 0 || p.y > innerHeight + 30) continue;
        vivos++;
        ctx.save(); ctx.globalAlpha = Math.max(0, p.o); ctx.translate(p.x, p.y); ctx.rotate(p.r);
        ctx.fillStyle = p.c; ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.r * 2)) + 1);
        ctx.restore();
      }
      if (vivos && t - t0 < 4200) requestAnimationFrame(quadro); else cv.remove();
    })(t0);
  }

  // ── Modal ─────────────────────────────────────────────────────
  let $bg = null, $giro = null, $palco = null, $ponteiro = null;

  function fechar(marcar = true) {
    if (!$bg || RL.girando) return;
    $bg.classList.remove('on');
    const el = $bg; $bg = null; RL.aberta = false;
    setTimeout(() => el.remove(), 350);
    document.removeEventListener('keydown', teclaEsc);
    if (marcar) { try { sessionStorage.setItem('roleta_fechou_' + tid(), '1'); } catch (e) {} }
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
    const ac = corBase();
    $bg = document.createElement('div');
    $bg.className = 'rl-bg';
    $bg.setAttribute('role', 'dialog'); $bg.setAttribute('aria-modal', 'true'); $bg.setAttribute('aria-labelledby', 'rl-tit');
    $bg.style.setProperty('--rl-a1', clarear(ac, 0.15)); $bg.style.setProperty('--rl-a2', clarear(ac, -0.3));
    const loja = window._storeName || '';
    const precisaTel = c.pedir_whatsapp;
    $bg.innerHTML = `
      <div class="rl-box">
        <button class="rl-x" aria-label="Fechar">✕</button>
        ${loja ? `<div class="rl-loja">${esc(loja)}</div>` : ''}
        <h2 class="rl-tit" id="rl-tit">${esc(c.titulo || 'Gire e ganhe')}</h2>
        <p class="rl-sub">${esc(c.subtitulo || (c.frequencia === 'unica' ? 'Gire uma vez e use o prêmio no seu pedido.' : c.frequencia === 'semana' ? 'Um giro por semana. O prêmio entra direto no seu pedido.' : 'Um giro por dia. O prêmio entra direto no seu pedido.'))}</p>
        <div class="rl-palco">
          <div class="rl-raios"></div>
          ${ponteiroSvg()}
          <div class="rl-roda-wrap"><svg class="rl-roda" viewBox="0 0 400 400" role="img" aria-label="Roleta de prêmios"></svg></div>
          <button class="rl-hub" aria-label="Girar a roleta"><span>GIRAR</span></button>
        </div>
        ${precisaTel ? `<div class="rl-form">
          <label for="rl-tel">Seu WhatsApp</label>
          <input class="rl-in" id="rl-tel" type="tel" inputmode="numeric" autocomplete="tel" placeholder="(88) 99999-9999" value="${esc(mascaraTel(telefoneSalvo()))}">
          <div class="rl-nota">O prêmio fica guardado nesse número e só vale para ele.</div>
        </div>` : ''}
        <div class="rl-erro" role="alert"></div>
        <button class="rl-cta">GIRAR A ROLETA</button>
        <button class="rl-sec">Agora não</button>
        <div class="rl-res" aria-live="polite"></div>
      </div>`;
    document.body.appendChild($bg);
    requestAnimationFrame(() => $bg && $bg.classList.add('on'));
    $palco = $bg.querySelector('.rl-palco');
    $ponteiro = $bg.querySelector('.rl-ponteiro');
    $giro = desenharRoda($bg.querySelector('.rl-roda'), c.fatias);
    $giro.style.transform = `rotate(${RL.rot}deg)`;
    $bg.querySelector('.rl-x').onclick = () => fechar();
    $bg.querySelector('.rl-sec').onclick = () => fechar();
    $bg.addEventListener('click', e => { if (e.target === $bg) fechar(); });
    document.addEventListener('keydown', teclaEsc);
    const tel = $bg.querySelector('#rl-tel');
    if (tel) tel.addEventListener('input', () => { tel.value = mascaraTel(tel.value); });
    const go = () => girar();
    $bg.querySelector('.rl-hub').onclick = go;
    $bg.querySelector('.rl-cta').onclick = go;

    // Já ganhou e o prêmio ainda vale: mostra direto
    if (opts.mostrarPremio && est && premioValido(est.premio)) {
      mostrarResultado(est.premio, { jaTinha: true });
    } else if (opts.mostrarPremio && est && jaGirouNoPeriodo(est, c.frequencia)) {
      mostrarResultado(est.premio && est.premio.tipo === 'nada' ? est.premio : { tipo: 'nada', texto: '' }, { jaTinha: true });
    }
  }

  function erro(msg) { const el = $bg && $bg.querySelector('.rl-erro'); if (el) el.textContent = msg || ''; }

  async function girar() {
    if (RL.girando || !$bg) return;
    const c = RL.cfg;
    const telEl = $bg.querySelector('#rl-tel');
    const phone = telEl ? telEl.value.replace(/\D/g, '') : '';
    if (c.pedir_whatsapp && phone.length < 10 && !RL.previa) { erro('Digite seu WhatsApp com DDD para girar.'); telEl && telEl.focus(); return; }
    erro('');
    audio(); // libera o som no toque do cliente
    RL.girando = true;
    const hub = $bg.querySelector('.rl-hub'), cta = $bg.querySelector('.rl-cta');
    hub.disabled = true; cta.disabled = true; cta.textContent = 'GIRANDO...';
    let nome = '';
    try { nome = (JSON.parse(localStorage.getItem('estima_profile') || '{}').name || document.getElementById('f-name')?.value || '').trim(); } catch (e) {}

    // Começa a girar já (sensação imediata) enquanto o servidor sorteia
    const inicio = performance.now();
    let pedidoFeito = false, resp = null;
    const rotIni = RL.rot;
    let girandoLivre = true;
    let ultimoSeg = Math.floor(((rotIni % 360) + 360) % 360 / (360 / c.fatias.length));
    $palco.classList.add('girando');
    const vel0 = 0.55; // graus por ms no giro livre
    function livre(t) {
      if (!girandoLivre) return;
      const ang = rotIni + vel0 * (t - inicio) * Math.min(1, (t - inicio) / 400);
      aplicarRot(ang);
      requestAnimationFrame(livre);
    }
    function aplicarRot(ang) {
      RL.rot = ang;
      $giro.style.transform = `rotate(${ang}deg)`;
      const seg = 360 / c.fatias.length;
      const s = Math.floor(ang / seg);
      if (s !== ultimoSeg) { ultimoSeg = s; tick(); }
    }
    requestAnimationFrame(livre);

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
      pedidoFeito = true;
    } catch (e) { resp = { ok: false, error: 'Sem conexão. Tente de novo.' }; }

    if (!resp.ok) {
      // Não sorteou: freia suave e volta a ficar parado
      girandoLivre = false;
      await desacelerarAte(RL.rot + 120 + Math.random() * 60, 1200, aplicarRot);
      $palco.classList.remove('girando');
      RL.girando = false;
      hub.disabled = false; cta.disabled = false; cta.textContent = 'GIRAR A ROLETA';
      if (resp.ja_girou) {
        const est = lerEstado() || {};
        gravarEstado({ ...est, quando: est.quando || Date.now(), premio: resp.premio || est.premio || null, telefone: phone || est.telefone || '' });
        if (resp.premio && premioValido(resp.premio)) { mostrarResultado(resp.premio, { jaTinha: true, aviso: resp.error }); return; }
        mostrarResultado({ tipo: 'nada', texto: '' }, { jaTinha: true, aviso: resp.error });
        return;
      }
      erro(resp.error || 'Não foi possível girar agora.');
      return;
    }

    // Calcula onde parar: meio da fatia sorteada, com um pequeno desvio
    girandoLivre = false;
    const n = c.fatias.length, seg = 360 / n;
    const desvio = (Math.random() - 0.5) * seg * 0.55;
    const alvoNaRoda = resp.indice * seg + seg / 2 + desvio; // onde a fatia está na roda
    const atual = RL.rot;
    let final = Math.ceil(atual / 360) * 360 + (360 - alvoNaRoda);
    const voltas = calmo() ? 1 : 5 + Math.floor(Math.random() * 2);
    final += voltas * 360;
    while (final - atual < 360 * (calmo() ? 1 : 4)) final += 360;
    await desacelerarAte(final, calmo() ? 1400 : 5200 + Math.random() * 700, aplicarRot, true);

    $palco.classList.remove('girando');
    const p = resp.premio || {};
    gravarEstado({ quando: Date.now(), premio: p, telefone: phone });
    RL.premio = p;
    RL.girando = false;
    marcarVencedora(resp.indice);
    setTimeout(() => mostrarResultado(p, {}), 1300);
  }

  // Desaceleração com cara de roda de verdade: começa na velocidade do
  // giro livre e vai freando até parar exatamente no alvo.
  function desacelerarAte(alvo, dur, aplicar, comTicks) {
    return new Promise(res => {
      const de = RL.rot, dist = alvo - de, t0 = performance.now();
      function q(t) {
        const k = Math.min(1, (t - t0) / dur);
        const e = 1 - Math.pow(1 - k, 4);
        aplicar(de + dist * e);
        if (k < 1) requestAnimationFrame(q); else res();
      }
      requestAnimationFrame(q);
    });
  }

  let _flapT = 0;
  function tick() {
    somTick();
    if (!$ponteiro) return;
    $ponteiro.classList.add('flap');
    clearTimeout(_flapT);
    _flapT = setTimeout(() => $ponteiro && $ponteiro.classList.remove('flap'), 45);
  }

  function marcarVencedora(idx) {
    if (!$giro) return;
    const n = RL.cfg.fatias.length, seg = 360 / n;
    const a0 = idx * seg, a1 = (idx + 1) * seg;
    const [x0, y0] = polar(R_SEG - 2, a0), [x1, y1] = polar(R_SEG - 2, a1);
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', `M200 200 L${x0} ${y0} A${R_SEG - 2} ${R_SEG - 2} 0 0 1 ${x1} ${y1} Z`);
    p.setAttribute('fill', 'none'); p.setAttribute('stroke', '#fff6cf'); p.setAttribute('stroke-width', '5');
    p.setAttribute('filter', 'url(#rl-glow)');
    p.style.animation = 'rl-borda .5s steps(1) infinite';
    $giro.appendChild(p);
    $palco.classList.add('venceu');
  }

  function textoValidade(p) {
    if (!p.expires_at) return '';
    const d = new Date(String(p.expires_at).replace(' ', 'T') + (String(p.expires_at).includes('Z') ? '' : 'Z'));
    if (isNaN(d)) return '';
    const dd = d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: 'America/Sao_Paulo' });
    const hh = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });
    return `Válido até ${dd} às ${hh}`;
  }

  function mostrarResultado(p, o) {
    if (!$bg) return;
    const box = $bg.querySelector('.rl-res');
    const ganhou = p && p.tipo !== 'nada' && p.code;
    const freq = RL.cfg.frequencia;
    const volta = freq === 'unica' ? '' : freq === 'semana' ? 'Volte na semana que vem e gire de novo.' : 'Volte amanhã e gire de novo.';
    if (ganhou) {
      const grande = p.tipo === 'frete' ? 'ENTREGA GRÁTIS' : p.tipo === 'percent' ? `${String(p.valor).replace('.', ',')}% OFF` : `${dinheiro(p.valor)} OFF`;
      const min = parseFloat(p.min_order || 0) || 0;
      box.innerHTML = `<div class="rl-card">
        <div class="rl-k">${o.jaTinha ? 'SEU PRÊMIO' : 'VOCÊ GANHOU!'}</div>
        <div class="rl-p">${esc(grande)}</div>
        <div class="rl-d">${o.aviso ? esc(o.aviso) + '<br>' : ''}${p.tipo === 'frete' ? 'A entrega do seu pedido sai de graça.' : 'O desconto entra no total do seu pedido.'}${min > 0 ? `<br>Pedido mínimo de ${dinheiro(min)}.` : ''}</div>
        <div class="rl-cod"><b>${esc(p.code)}</b><button type="button" class="rl-copiar">Copiar</button></div>
        <div class="rl-val">${esc(textoValidade(p))} · uso único</div>
        <button class="rl-cta rl-usar">USAR NO MEU PEDIDO</button>
        <button class="rl-sec rl-depois">Ver o cardápio</button>
      </div>`;
      if (!o.jaTinha) { somGanhou(); vibrar([40, 60, 40, 60, 120]); confete(); }
      box.querySelector('.rl-copiar').onclick = async (e) => {
        try { await navigator.clipboard.writeText(p.code); e.target.textContent = 'Copiado'; } catch (_) { e.target.textContent = p.code; }
      };
      box.querySelector('.rl-usar').onclick = () => usarPremio(p);
      box.querySelector('.rl-depois').onclick = () => { guardarPremio(p); fechar(); };
    } else {
      box.innerHTML = `<div class="rl-card">
        <div class="rl-k">${o.jaTinha ? 'VOCÊ JÁ GIROU' : 'QUASE!'}</div>
        <div class="rl-p" style="font-size:40px">${o.jaTinha ? 'ATÉ A PRÓXIMA' : 'NÃO FOI DESSA VEZ'}</div>
        <div class="rl-d">${esc(o.aviso && !o.jaTinha ? o.aviso : volta || 'Obrigado por participar.')}</div>
        <button class="rl-cta rl-depois" style="margin-top:16px">VER O CARDÁPIO</button>
      </div>`;
      if (!o.jaTinha) somNada();
      box.querySelector('.rl-depois').onclick = () => fechar();
    }
    $bg.querySelector('.rl-form') && ($bg.querySelector('.rl-form').style.visibility = 'hidden');
    $bg.querySelector('.rl-box > .rl-cta').style.visibility = 'hidden';
    $bg.querySelector('.rl-box > .rl-sec').style.visibility = 'hidden';
    requestAnimationFrame(() => box.classList.add('on'));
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
    if (RL.previa) { fechar(false); return; }
    guardarPremio(p);
    fechar();
    const temItens = typeof cart !== 'undefined' && Array.isArray(cart) && cart.length;
    if (temItens && typeof openCart === 'function') { setTimeout(() => openCart(), 380); return; }
    if (typeof toast === 'function') toast('🎁', 'Prêmio guardado! Ele entra sozinho no carrinho.');
  }

  // ── Aviso da roleta dentro do cardápio ────────────────────────
  // Um cartão com as cores da loja, junto da faixa de cupom (acima das
  // categorias). A roleta só abre quando o cliente toca nele — nada de
  // tela cheia abrindo sozinha. Depois de ganhar, o cartão mostra o prêmio
  // guardado; se não ganhou, some até poder girar de novo.
  let $aviso = null;
  function miniRoda(c) {
    const cores = coresFatias(c.fatias), n = c.fatias.length;
    let mini = '<svg class="rl-mini" viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="19.5" fill="#e9b23a"/><circle cx="20" cy="20" r="18" fill="#7a4706"/>';
    for (let i = 0; i < n; i++) {
      const a0 = (i * 360 / n - 90) * Math.PI / 180, a1 = ((i + 1) * 360 / n - 90) * Math.PI / 180;
      mini += `<path d="M20 20 L${(20 + 16.5 * Math.cos(a0)).toFixed(2)} ${(20 + 16.5 * Math.sin(a0)).toFixed(2)} A16.5 16.5 0 0 1 ${(20 + 16.5 * Math.cos(a1)).toFixed(2)} ${(20 + 16.5 * Math.sin(a1)).toFixed(2)} Z" fill="${cores[i]}"/>`;
    }
    return mini + '<circle cx="20" cy="20" r="5" fill="#ffd45c" stroke="#8a5208" stroke-width="1"/></svg>';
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
    const p = temPremio ? est.premio : null;
    $aviso.classList.toggle('premio', !!p);
    if (p) {
      const rot = p.tipo === 'frete' ? 'Entrega grátis' : p.tipo === 'percent' ? `${String(p.valor).replace('.', ',')}% OFF` : `${dinheiro(p.valor)} OFF`;
      const val = textoValidade(p);
      $aviso.innerHTML = miniRoda(c) + `<span class="rl-av-txt"><span class="rl-av-t">Seu prêmio: <b>${esc(rot)}</b></span><span class="rl-av-s">${val ? esc(val.replace('Válido', 'Vale')) + ' · ' : ''}já entra no carrinho</span></span><span class="rl-av-btn">Ver</span>`;
      $aviso.setAttribute('aria-label', `Seu prêmio da roleta: ${rot}. Entra sozinho no carrinho.`);
    } else {
      const temFrete = c.fatias.some(f => f.tipo === 'frete'), temDesc = c.fatias.some(f => f.tipo === 'percent' || f.tipo === 'fixed');
      const sub = temDesc && temFrete ? 'Desconto ou entrega grátis no pedido' : temFrete ? 'Entrega grátis no seu pedido' : 'Desconto no seu pedido';
      $aviso.innerHTML = miniRoda(c) + `<span class="rl-av-txt"><span class="rl-av-t">${esc(c.titulo || 'Gire e ganhe')}</span><span class="rl-av-s">${sub}</span></span><span class="rl-av-btn">Girar</span><span class="rl-av-ponto" aria-hidden="true"></span>`;
      $aviso.setAttribute('aria-label', `${c.titulo || 'Gire e ganhe'}: abrir a roleta de prêmios`);
    }
  }
  // A faixa de cupom é desenhada depois do menu: reposiciona o aviso junto dela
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
    // Prêmio guardado e ainda válido: deixa pronto para o carrinho
    if (est && premioValido(est.premio) && est.premio.tipo !== 'nada') guardarPremio(est.premio);
    atualizarAviso();
    vigiarMenu();
  }

  window.roletaAbrir = () => abrir({ mostrarPremio: true });
  // Prévia para o gestor (Marketing → Roleta): desenha a roda com uma config qualquer
  window.roletaPrevia = function (cfg) {
    RL.previa = true;
    RL.cfg = { ativo: true, titulo: 'Gire e ganhe', frequencia: 'dia', pedir_whatsapp: false, ...cfg };
    RL.rot = 0; RL.aberta = false; RL.girando = false;
    if ($bg) { $bg.remove(); $bg = null; }
    abrir();
  };
  // Desenha só a roda (parada) num <svg> — usado na tela do gestor
  window.roletaDesenharEm = function (svg, fatias) { css(); desenharRoda(svg, fatias || []); };

  // Espera o cardápio descobrir a loja (window._tenantId)
  let tentativas = 0;
  (function esperar() {
    if (window.__roletaSemAuto) return;
    if (tid()) { iniciar(); return; }
    if (++tentativas < 60) setTimeout(esperar, 500);
  })();
})();
