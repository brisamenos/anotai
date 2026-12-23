// ══════════════════════════════════════════════════════════════
//  RASPADINHA DE PRÊMIOS — cardápio público
// ══════════════════════════════════════════════════════════════
// Configurada pelo gestor em Marketing → Raspadinha.
// Abre sozinha quando o cliente entra no cardápio (se o gestor deixar) e
// fica também como um cartão acima das categorias. São 9 bloquinhos
// (3 × 3) e o cliente pode raspar só alguns (as "chances").
// Achou o Papai Noel, ganha o produto que o gestor escolheu (aparece a
// foto do produto); achou uma etiqueta, ganha aquele desconto.
//
// Quem decide é o SERVIDOR: /api/raspadinha/jogar começa o jogo e
// /api/raspadinha/raspar devolve o que tem embaixo de cada bloco na hora
// em que o cliente raspa. O prêmio vira um cupom de uso único do cliente,
// que entra sozinho no carrinho (window._cupomVitrinePendente → openCart).
//
// Arquivo separado do cardapio-bundle.js, carregado depois dele (usa
// openCart, openItemModal, cart, allItems, toast, PROFILE_KEY, _fotoMini).
// ══════════════════════════════════════════════════════════════
(function () {
  'use strict';

  const RP = { cfg: null, aberta: false, previa: false, jogo: null, ocupado: false };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const tid = () => window._tenantId || '';
  const keyEstado = () => 'raspa_' + tid();
  const calmo = () => { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } };
  const dinheiro = v => 'R$ ' + (Number(v) || 0).toFixed(2).replace('.', ',');
  const num = v => String(+(+v || 0).toFixed(2)).replace('.', ',');

  function lerEstado() { try { return JSON.parse(localStorage.getItem(keyEstado()) || 'null'); } catch (e) { return null; } }
  function gravarEstado(e) { if (RP.previa) return; try { localStorage.setItem(keyEstado(), JSON.stringify(e)); } catch (_) {} }
  function deviceId() {
    try {
      let d = localStorage.getItem('roleta_device');
      if (!d) { d = 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10); localStorage.setItem('roleta_device', d); }
      return d;
    } catch (e) { return 'd' + Math.random().toString(36).slice(2, 12); }
  }
  function jaJogouNoPeriodo(est, freq) {
    if (!est || !est.quando || est.status === 'jogando') return false;
    if (freq === 'unica') return true;
    if (freq === 'semana') return Date.now() - est.quando < 7 * 864e5;
    const dia = t => new Date(t - 3 * 36e5).toISOString().slice(0, 10);
    return dia(est.quando) === dia(Date.now());
  }
  function dataPremio(p) { return new Date(String(p.expires_at).replace(' ', 'T') + (String(p.expires_at).includes('Z') ? '' : 'Z')); }
  // Prazo do prêmio no relógio DESTE aparelho: o servidor diz quantos
  // segundos faltam (restam_seg) e a contagem parte daí, mesmo que o
  // relógio do celular esteja adiantado ou atrasado.
  function marcarPrazo(p) {
    if (!p) return p;
    if (typeof p.restam_seg === 'number' && p.code) { p.prazo = Date.now() + p.restam_seg * 1000; delete p.restam_seg; }
    return p;
  }
  function prazoMs(p) {
    if (!p) return 0;
    if (p.prazo) return p.prazo;
    if (!p.expires_at) return 0;
    const t = dataPremio(p).getTime();
    return isNaN(t) ? 0 : t;
  }
  function premioValido(p) {
    if (!p || !p.code || p.usado) return false;
    const t = prazoMs(p);
    return !(t && t < Date.now());
  }
  function relogio(ms) {
    const s = Math.max(0, Math.ceil(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    const d2 = n => String(n).padStart(2, '0');
    return h ? `${h}:${d2(m)}:${d2(x)}` : `${d2(m)}:${d2(x)}`;
  }
  const svgRelogio = '<svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true"><circle cx="12" cy="13" r="8" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M12 9v4.5l3 2" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><path d="M9.5 2.8h5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>';
  function textoValidade(p) {
    if (!p || !p.expires_at) return '';
    const d = dataPremio(p);
    if (isNaN(d)) return '';
    const dd = d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: 'America/Sao_Paulo' });
    const hh = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });
    return `Vale até ${dd} às ${hh}`;
  }
  function foto(url, w) {
    if (!url) return '';
    try { return typeof _fotoMini === 'function' ? _fotoMini(url, w || 600) : url; } catch (e) { return url; }
  }

  // ── Figuras (ilustrações em SVG, nada de emoji) ───────────────
  let _uid = 0;
  function svgNoel() {
    const u = 'rpn' + (++_uid);
    let barba = '';
    for (let k = 0; k <= 16; k++) {
      const t = Math.PI * k / 16;
      barba += `<circle cx="${(100 - 50 * Math.cos(t)).toFixed(1)}" cy="${(132 + 54 * Math.sin(t)).toFixed(1)}" r="${k === 0 || k === 16 ? 11 : 14}"/>`;
    }
    return `<svg class="rp-noel" viewBox="0 0 200 210" aria-hidden="true">
  <defs>
    <linearGradient id="${u}h" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ee4b3f"/><stop offset=".55" stop-color="#cf2621"/><stop offset="1" stop-color="#a11616"/></linearGradient>
    <radialGradient id="${u}f" cx="45%" cy="38%" r="70%"><stop offset="0" stop-color="#ffdcc4"/><stop offset=".7" stop-color="#f7c3a0"/><stop offset="1" stop-color="#eaa985"/></radialGradient>
    <linearGradient id="${u}p" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff"/><stop offset=".7" stop-color="#f3f6f9"/><stop offset="1" stop-color="#dde4ec"/></linearGradient>
    <linearGradient id="${u}b" gradientUnits="userSpaceOnUse" x1="0" y1="120" x2="0" y2="205"><stop offset="0" stop-color="#fff"/><stop offset=".6" stop-color="#f4f7fa"/><stop offset="1" stop-color="#d8e0e9"/></linearGradient>
    <radialGradient id="${u}n" cx="38%" cy="32%" r="65%"><stop offset="0" stop-color="#ffb9a6"/><stop offset="1" stop-color="#df6b58"/></radialGradient>
    <radialGradient id="${u}o" cx="38%" cy="32%" r="70%"><stop offset="0" stop-color="#fff"/><stop offset=".75" stop-color="#eef2f6"/><stop offset="1" stop-color="#cfd8e2"/></radialGradient>
  </defs>
  <g class="rp-noel-chapeu">
    <path d="M42 90 C 48 50, 84 24, 120 26 C 148 28, 168 46, 174 72 C 177 86, 175 100, 170 112 C 165 102, 161 94, 156 90 Z" fill="url(#${u}h)"/>
    <path d="M120 26 C 148 28, 168 46, 174 72 C 177 86, 175 100, 170 112 C 168 104, 166 98, 164 94 C 168 80, 164 62, 152 48 C 144 38, 132 30, 120 26 Z" fill="#7d0d0d" opacity=".28"/>
    <path d="M70 46 C 80 36, 96 30, 110 30" stroke="#fff" stroke-opacity=".28" stroke-width="5" fill="none" stroke-linecap="round"/>
    <g class="rp-noel-pompom"><circle cx="170" cy="118" r="14" fill="url(#${u}o)"/><circle cx="165" cy="113" r="4.5" fill="#fff"/></g>
  </g>
  <ellipse cx="100" cy="118" rx="42" ry="38" fill="url(#${u}f)"/>
  <g fill="url(#${u}b)"><path d="M52 122 C 56 136, 66 146, 80 148 C 90 140, 110 140, 120 148 C 134 146, 144 136, 148 122 C 156 136, 156 152, 144 172 C 124 190, 76 190, 56 172 C 44 152, 44 136, 52 122 Z"/>${barba}</g>
  <path d="M66 160 C 70 168, 76 174, 84 178 M134 160 C 130 168, 124 174, 116 178 M93 188 C 97 191, 103 191, 107 188" stroke="#c9d3de" stroke-width="2.6" fill="none" stroke-linecap="round"/>
  <path d="M89 149 Q 100 163 111 149 Q 100 153 89 149 Z" fill="#8f2424"/>
  <path d="M94 154 Q 100 158 106 154" stroke="#e06a6a" stroke-width="2.4" fill="none" stroke-linecap="round"/>
  <path d="M100 136 C 92 127, 77 127, 68 135 C 61 141, 63 150, 72 148 C 81 146, 92 143, 100 139 C 108 143, 119 146, 128 148 C 137 150, 139 141, 132 135 C 123 127, 108 127, 100 136 Z" fill="#fff"/>
  <path d="M100 139 C 92 143, 81 146, 72 148 C 67 149, 64 146, 63 143 C 70 143, 85 141, 100 136 C 115 141, 130 143, 137 143 C 136 146, 133 149, 128 148 C 119 146, 108 143, 100 139 Z" fill="#d9e1ea"/>
  <ellipse cx="73" cy="126" rx="10" ry="6.5" fill="#f07c69" opacity=".42"/>
  <ellipse cx="127" cy="126" rx="10" ry="6.5" fill="#f07c69" opacity=".42"/>
  <ellipse cx="100" cy="126" rx="9" ry="8" fill="url(#${u}n)"/>
  <ellipse cx="97" cy="123" rx="3" ry="2.1" fill="#fff" opacity=".65"/>
  <g class="rp-noel-olhos">
    <ellipse cx="83" cy="113" rx="4.6" ry="5.6" fill="#33221d"/><ellipse cx="117" cy="113" rx="4.6" ry="5.6" fill="#33221d"/>
    <circle cx="84.6" cy="110.8" r="1.7" fill="#fff"/><circle cx="118.6" cy="110.8" r="1.7" fill="#fff"/>
  </g>
  <path d="M72 106 C 76 100, 88 99, 93 104 C 87 104, 80 105, 72 109 Z" fill="#fff"/>
  <path d="M128 106 C 124 100, 112 99, 107 104 C 113 104, 120 105, 128 109 Z" fill="#fff"/>
  <path d="M38 92 C 37 80, 50 76, 62 79 C 74 74, 88 77, 100 76 C 113 75, 126 76, 138 79 C 151 76, 163 81, 162 93 C 164 104, 151 107, 140 103 C 128 107, 113 105, 100 105 C 86 107, 72 107, 60 103 C 48 108, 36 103, 38 92 Z" fill="url(#${u}p)"/>
  <path d="M60 103 C 72 107, 86 107, 100 105 C 113 105, 128 107, 140 103 C 151 107, 164 104, 162 93 C 159 99, 150 101, 140 98 C 128 101, 113 100, 100 100 C 86 101, 72 101, 60 98 C 49 101, 40 98, 38 92 C 36 103, 48 108, 60 103 Z" fill="#c4cfda" opacity=".75"/>
  <circle cx="58" cy="84" r="3" fill="#fff"/><circle cx="96" cy="81" r="2.5" fill="#fff"/><circle cx="134" cy="83" r="3" fill="#fff"/>
</svg>`;
  }
  // Etiqueta de desconto (vermelha com borda dourada e cordão)
  function svgEtiqueta(l1, l2) {
    const u = 'rpe' + (++_uid);
    const t1 = String(l1), grande = t1.length <= 3 ? 30 : t1.length <= 5 ? 25 : 19;
    return `<svg class="rp-etq" viewBox="0 0 120 120" aria-hidden="true">
  <defs>
    <linearGradient id="${u}r" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e53b33"/><stop offset="1" stop-color="#a5121a"/></linearGradient>
    <linearGradient id="${u}g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffe69a"/><stop offset=".5" stop-color="#d9a92e"/><stop offset="1" stop-color="#ffe08a"/></linearGradient>
  </defs>
  <path d="M28 22 C 18 10, 30 4, 36 14" stroke="#d9a92e" stroke-width="2.4" fill="none" stroke-linecap="round"/>
  <g transform="rotate(-10 62 62)">
    <path d="M34 30 H98 a9 9 0 0 1 9 9 V87 a9 9 0 0 1 -9 9 H34 L14 63 Z" fill="url(#${u}r)" stroke="url(#${u}g)" stroke-width="3.2" stroke-linejoin="round"/>
    <path d="M38 36 H96 a5 5 0 0 1 5 5 V48 C 80 44, 56 46, 30 52 L 22 61 Z" fill="#fff" opacity=".12"/>
    <circle cx="29" cy="63" r="5.2" fill="#fff8ec" stroke="url(#${u}g)" stroke-width="2"/>
    <text x="69" y="${t1.length <= 3 ? 69 : 67}" text-anchor="middle" font-family="'Bricolage Grotesque','DM Sans',sans-serif" font-weight="800" font-size="${grande}" fill="#fff" letter-spacing="-.5">${esc(t1)}</text>
    <text x="69" y="86" text-anchor="middle" font-family="'DM Sans',sans-serif" font-weight="700" font-size="11.5" fill="#ffe08a" letter-spacing="1.6">${esc(l2)}</text>
  </g>
</svg>`;
  }
  // Bola de Natal: o "não foi dessa vez"
  function svgBola() {
    const u = 'rpb' + (++_uid);
    return `<svg class="rp-bola" viewBox="0 0 120 120" aria-hidden="true">
  <defs>
    <radialGradient id="${u}v" cx="36%" cy="32%" r="75%"><stop offset="0" stop-color="#3fae7a"/><stop offset=".55" stop-color="#17744a"/><stop offset="1" stop-color="#0b4a2e"/></radialGradient>
    <linearGradient id="${u}g" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#b8862b"/><stop offset=".5" stop-color="#ffe08a"/><stop offset="1" stop-color="#b8862b"/></linearGradient>
  </defs>
  <path d="M60 10 C 50 10, 50 22, 60 22 C 70 22, 70 10, 60 10" stroke="#c99a3a" stroke-width="2.4" fill="none"/>
  <rect x="50" y="20" width="20" height="11" rx="2.5" fill="url(#${u}g)"/>
  <circle cx="60" cy="68" r="38" fill="url(#${u}v)"/>
  <path d="M24 62 C 40 72, 80 72, 96 62" stroke="#ffe08a" stroke-width="3" fill="none" opacity=".85"/>
  <path d="M26 78 C 42 88, 78 88, 94 78" stroke="#ffe08a" stroke-width="2" fill="none" opacity=".55"/>
  <g fill="#ffe08a" opacity=".9"><circle cx="40" cy="71" r="2.2"/><circle cx="60" cy="74" r="2.2"/><circle cx="80" cy="71" r="2.2"/></g>
  <ellipse cx="45" cy="50" rx="9" ry="13" fill="#fff" opacity=".22" transform="rotate(35 45 50)"/>
  <circle cx="41" cy="46" r="3.4" fill="#fff" opacity=".7"/>
</svg>`;
  }
  function figuraHtml(f) {
    if (!f) return '';
    if (f.s === 'noel') return svgNoel();
    if (f.s === 'pct') return svgEtiqueta(num(f.v) + '%', 'OFF');
    if (f.s === 'reais') return svgEtiqueta('R$' + num(f.v), 'OFF');
    if (f.s === 'frete') return svgEtiqueta('GRÁTIS', 'ENTREGA');
    return svgBola();
  }
  function figuraTexto(f) {
    if (!f) return '';
    return f.s === 'noel' ? 'Papai Noel' : f.s === 'pct' ? `${num(f.v)}% OFF` : f.s === 'reais' ? `R$ ${num(f.v)} OFF` : f.s === 'frete' ? 'Entrega grátis' : 'Não foi';
  }

  // ── Som (gerado na hora, sem arquivo) ─────────────────────────
  let _ac = null, _raspSom = null;
  function audio() {
    try { if (!_ac) _ac = new (window.AudioContext || window.webkitAudioContext)(); if (_ac.state === 'suspended') _ac.resume(); } catch (e) { _ac = null; }
    return _ac;
  }
  // Chiado da raspagem: ruído filtrado que só soa enquanto o dedo mexe
  function somRaspar(forca) {
    const ac = audio(); if (!ac) return;
    if (!_raspSom) {
      const buf = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      const src = ac.createBufferSource(); src.buffer = buf; src.loop = true;
      const bp = ac.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 3200; bp.Q.value = .8;
      const g = ac.createGain(); g.gain.value = 0;
      src.connect(bp); bp.connect(g); g.connect(ac.destination); src.start();
      _raspSom = g;
    }
    const t = ac.currentTime;
    _raspSom.gain.cancelScheduledValues(t);
    _raspSom.gain.setTargetAtTime(Math.min(.16, .05 + forca * .12), t, .015);
    _raspSom.gain.setTargetAtTime(0, t + .07, .04);
  }
  function somSino(fqs, passo, vol) {
    const ac = audio(); if (!ac) return;
    fqs.forEach((fq, i) => {
      const t = ac.currentTime + i * passo;
      [1, 2.76, 5.4].forEach((h, k) => {
        const o = ac.createOscillator(), g = ac.createGain();
        o.type = 'sine'; o.frequency.value = fq * h;
        const v = (vol || .12) / (k + 1) / (k === 0 ? 1 : 1.6);
        g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(v, t + .008); g.gain.exponentialRampToValueAtTime(.0001, t + (k ? .35 : 1.1));
        o.connect(g); g.connect(ac.destination); o.start(t); o.stop(t + 1.2);
      });
    });
  }
  const somAchou = () => somSino([783.99, 987.77, 1174.66, 1567.98], .1, .13);
  const somVazio = () => somSino([523.25], 0, .06);
  const somPerdeu = () => somSino([659.25, 523.25, 392], .16, .07);
  function vibrar(ms) { try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) {} }

  // ── Estilo ────────────────────────────────────────────────────
  function css() {
    if (document.getElementById('rp-css')) return;
    const st = document.createElement('style'); st.id = 'rp-css';
    st.textContent = `
.rp-bg{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:flex-end;justify-content:center;
  background:rgba(8,20,14,.62);backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px);opacity:0;transition:opacity .3s ease}
.rp-bg.on{opacity:1}
.rp-box{position:relative;width:100%;max-width:430px;max-height:96vh;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;box-sizing:border-box;
  color:#fff;border-radius:26px 26px 0 0;padding:20px 18px calc(18px + env(safe-area-inset-bottom,0px));
  background:radial-gradient(120% 70% at 50% 0%,#1d7a52 0%,#0f5235 48%,#093823 100%);
  box-shadow:0 -12px 50px rgba(0,0,0,.35);transform:translateY(100%);transition:transform .42s cubic-bezier(.2,.9,.25,1);font-family:'DM Sans',sans-serif}
.rp-bg.on .rp-box{transform:none}
@media(min-width:560px){.rp-bg{align-items:center;padding:20px}.rp-box{border-radius:26px;transform:translateY(30px) scale(.97)}}
.rp-box::before{content:"";position:absolute;inset:0;pointer-events:none;border-radius:inherit;
  background-image:radial-gradient(2px 2px at 12% 18%,rgba(255,255,255,.5) 50%,transparent 51%),radial-gradient(1.5px 1.5px at 78% 9%,rgba(255,255,255,.45) 50%,transparent 51%),
  radial-gradient(2px 2px at 88% 34%,rgba(255,255,255,.35) 50%,transparent 51%),radial-gradient(1.5px 1.5px at 30% 6%,rgba(255,255,255,.4) 50%,transparent 51%),
  radial-gradient(2.5px 2.5px at 6% 52%,rgba(255,255,255,.25) 50%,transparent 51%),radial-gradient(1.5px 1.5px at 60% 22%,rgba(255,255,255,.3) 50%,transparent 51%),
  radial-gradient(2px 2px at 95% 70%,rgba(255,255,255,.22) 50%,transparent 51%),radial-gradient(1.5px 1.5px at 45% 14%,rgba(255,255,255,.35) 50%,transparent 51%)}
.rp-faixa{position:absolute;left:0;right:0;top:0;height:7px;background:repeating-linear-gradient(-45deg,#d62828 0 10px,#fff 10px 20px);opacity:.95}
.rp-x{position:absolute;right:12px;top:16px;width:36px;height:36px;border-radius:50%;border:0;background:rgba(255,255,255,.14);color:#fff;cursor:pointer;display:flex;align-items:center;justify-content:center;z-index:3}
.rp-x:focus-visible,.rp-cta:focus-visible,.rp-sec:focus-visible,.rp-cel:focus-visible{outline:3px solid #ffe08a;outline-offset:2px}
.rp-topo{position:relative;text-align:center;padding:8px 26px 0}
.rp-selo{width:74px;height:78px;margin:0 auto -2px;filter:drop-shadow(0 6px 10px rgba(0,0,0,.25))}
.rp-selo .rp-noel{width:100%;height:100%}
.rp-tit{margin:0;font-family:'Fraunces',serif;font-weight:900;font-size:30px;line-height:1.05;letter-spacing:-.4px;color:#fff;text-shadow:0 2px 0 rgba(0,0,0,.15)}
.rp-sub{margin:7px auto 0;max-width:330px;font-size:13.5px;line-height:1.4;color:rgba(255,255,255,.82)}
.rp-sub b{color:#ffe08a;font-weight:700}
.rp-premios{display:flex;gap:6px;justify-content:center;flex-wrap:wrap;margin:12px 0 0}
.rp-box.jogando .rp-premios{display:none}
.rp-chip{display:flex;align-items:center;gap:6px;padding:4px 10px 4px 4px;border-radius:999px;background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.14);font-size:11.5px;font-weight:700;color:#fff;max-width:100%}
.rp-chip .rp-chip-i{width:24px;height:24px;border-radius:50%;flex-shrink:0;overflow:hidden;background:#fff8ec;display:flex;align-items:center;justify-content:center}
.rp-chip .rp-chip-i img{width:100%;height:100%;object-fit:cover}
.rp-chip .rp-chip-i svg{width:27px;height:27px}
.rp-chip span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.rp-form{margin:16px 0 0;background:rgba(0,0,0,.18);border:1px solid rgba(255,255,255,.12);border-radius:16px;padding:12px}
.rp-form label{display:block;font-size:12.5px;font-weight:700;margin:0 0 6px;color:#fff}
.rp-in{width:100%;box-sizing:border-box;padding:13px 14px;border-radius:12px;border:2px solid transparent;background:#fff;color:#0f1117;font:600 16px 'DM Sans',sans-serif;outline:none}
.rp-in:focus{border-color:#ffe08a}
.rp-nota{font-size:11.5px;color:rgba(255,255,255,.7);margin-top:6px}
.rp-erro{min-height:0;font-size:12.5px;font-weight:700;color:#ffd0c9;margin-top:8px}
.rp-erro:empty{display:none}
.rp-cta{width:100%;margin-top:12px;padding:15px 16px;border:0;border-radius:14px;cursor:pointer;font:800 16px 'DM Sans',sans-serif;color:#fff;
  background:linear-gradient(180deg,#e63b35,#c21d1d);box-shadow:0 6px 0 #8f1212,0 10px 22px rgba(0,0,0,.3);transition:transform .12s ease,box-shadow .12s ease}
.rp-cta:active{transform:translateY(4px);box-shadow:0 2px 0 #8f1212,0 6px 12px rgba(0,0,0,.25)}
.rp-cta:disabled{opacity:.7;cursor:default}
.rp-sec{width:100%;margin-top:8px;padding:11px;border:0;background:transparent;color:rgba(255,255,255,.78);font:600 14px 'DM Sans',sans-serif;cursor:pointer}
.rp-chances{display:flex;align-items:center;justify-content:center;gap:10px;margin:16px 0 0;font-size:13px;font-weight:700;color:rgba(255,255,255,.88)}
.rp-chances i{display:inline-block;width:16px;height:16px;border-radius:50%;background:radial-gradient(circle at 35% 30%,#fff5c9,#f1c24b 55%,#b9861f);box-shadow:0 0 0 2px rgba(255,224,138,.25);transition:transform .3s ease,opacity .3s ease}
.rp-chances i.usada{opacity:.25;transform:scale(.75);background:rgba(255,255,255,.6);box-shadow:none}
.rp-palco{position:relative;margin:12px auto 0;max-width:360px}
.rp-grade{display:grid;grid-template-columns:repeat(3,1fr);gap:9px;padding:11px;border-radius:20px;
  background:linear-gradient(180deg,#fff8ec,#f3e6cf);box-shadow:inset 0 0 0 3px #e6c36a,inset 0 0 0 6px #fff8ec,0 14px 30px rgba(0,0,0,.3)}
.rp-cel{position:relative;aspect-ratio:1;border-radius:14px;overflow:hidden;background:#fffdf8;box-shadow:inset 0 0 0 1px rgba(160,120,40,.18);
  touch-action:none;-webkit-user-select:none;user-select:none;cursor:pointer;outline:none}
.rp-cel .rp-fig{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px}
.rp-cel .rp-fig svg{width:78%;height:auto;max-height:80%}
.rp-cel .rp-fig .rp-bola{width:62%}
.rp-cel .rp-fig em{font-style:normal;font-size:10.5px;font-weight:800;color:#8a6a2c;letter-spacing:.3px;margin-top:-4px}
.rp-cel canvas{position:absolute;inset:0;width:100%;height:100%;transition:opacity .45s ease}
.rp-cel.feita canvas{opacity:0;pointer-events:none}
.rp-cel.trava{cursor:default}
.rp-cel.trava canvas{filter:saturate(.35) brightness(.92)}
.rp-cel .rp-espera{position:absolute;inset:0;display:flex;align-items:center;justify-content:center}
.rp-cel .rp-espera i{width:22px;height:22px;border-radius:50%;border:3px solid #e6c36a;border-top-color:transparent;animation:rpgiro .8s linear infinite}
@keyframes rpgiro{to{transform:rotate(360deg)}}
.rp-cel.cai{animation:rpcai .62s cubic-bezier(.3,1.35,.5,1) both}
@keyframes rpcai{0%{transform:translateY(-120%) rotate(-6deg);opacity:0}60%{opacity:1}100%{transform:none;opacity:1}}
.rp-cel.achou{box-shadow:inset 0 0 0 3px #f1c24b,0 0 0 3px rgba(241,194,75,.35)}
.rp-cel.achou .rp-fig{animation:rppop .7s cubic-bezier(.3,1.6,.5,1) both}
@keyframes rppop{0%{transform:scale(.4) rotate(-8deg)}100%{transform:none}}
.rp-cel.achou::after{content:"";position:absolute;inset:-30%;pointer-events:none;z-index:-0;
  background:repeating-conic-gradient(from 0deg,rgba(255,214,102,.38) 0 10deg,transparent 10deg 26deg);animation:rpraios 6s linear infinite;mix-blend-mode:multiply}
@keyframes rpraios{to{transform:rotate(360deg)}}
.rp-cel.fim{background:#f6efe2}
.rp-cel.fim .rp-fig{opacity:.55;filter:saturate(.55)}
.rp-cel.fim.noel-aqui{background:#fffdf8;box-shadow:inset 0 0 0 3px #d62828}
.rp-cel.fim.noel-aqui .rp-fig{opacity:1;filter:none}
.rp-cel .rp-aqui{position:absolute;left:50%;bottom:4px;transform:translateX(-50%);font-size:9.5px;font-weight:800;white-space:nowrap;color:#fff;background:#d62828;padding:2px 7px;border-radius:999px}
.rp-noel .rp-noel-olhos{transform-origin:100px 113px;animation:rppisca 4.2s ease-in-out infinite}
@keyframes rppisca{0%,92%,100%{transform:scaleY(1)}95%{transform:scaleY(.1)}}
.rp-noel .rp-noel-pompom{transform-origin:160px 96px;animation:rppompom 2.6s ease-in-out infinite}
@keyframes rppompom{0%,100%{transform:rotate(0)}50%{transform:rotate(9deg)}}
.rp-selo .rp-noel,.rp-cel.achou .rp-noel{animation:rpbalanca 2.4s ease-in-out infinite;transform-origin:50% 90%}
@keyframes rpbalanca{0%,100%{transform:rotate(-4deg)}50%{transform:rotate(4deg) translateY(-2px)}}
.rp-dica{text-align:center;font-size:12.5px;color:rgba(255,255,255,.75);margin:10px 0 0;min-height:17px}
.rp-trava-msg{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:20px;text-align:center;border-radius:20px;
  background:rgba(9,56,35,.55);backdrop-filter:blur(2px);-webkit-backdrop-filter:blur(2px);font-weight:800;font-size:14px;color:#fff}
.rp-res{text-align:center;margin-top:14px}
.rp-res:empty{display:none}
.rp-res .rp-k{font-size:12px;font-weight:800;letter-spacing:1.4px;text-transform:uppercase;color:#ffe08a}
.rp-res .rp-p{font-family:'Fraunces',serif;font-weight:900;font-size:24px;line-height:1.15;margin-top:4px}
.rp-res .rp-d{font-size:13px;color:rgba(255,255,255,.8);margin-top:6px;line-height:1.4}
.rp-ganhou{position:absolute;inset:0;z-index:2;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:10px;border-radius:20px;
  background:radial-gradient(80% 70% at 50% 40%,rgba(255,236,170,.98),rgba(255,248,236,.98) 70%);color:#2a1a10;animation:rpentra .5s ease both}
@keyframes rpentra{from{opacity:0;transform:scale(.9)}to{opacity:1;transform:none}}
.rp-ganhou .rp-luz{position:absolute;left:50%;top:42%;width:340px;height:340px;margin:-170px 0 0 -170px;pointer-events:none;
  background:repeating-conic-gradient(from 0deg,rgba(241,180,40,.28) 0 8deg,transparent 8deg 22deg);border-radius:50%;
  -webkit-mask:radial-gradient(circle,#000 30%,transparent 68%);mask:radial-gradient(circle,#000 30%,transparent 68%);animation:rpraios 9s linear infinite}
.rp-ganhou .rp-prod{position:relative;width:min(58%,190px);aspect-ratio:1;border-radius:50%;overflow:hidden;background:#fff;
  box-shadow:0 0 0 6px #fff,0 0 0 9px #f1c24b,0 18px 34px rgba(120,70,0,.35);animation:rpsobe .9s cubic-bezier(.25,1.4,.45,1) .15s both}
.rp-ganhou .rp-prod img{width:100%;height:100%;object-fit:cover}
.rp-ganhou .rp-prod.sem-foto{background:#fff8ec;display:flex;align-items:center;justify-content:center}
.rp-ganhou .rp-prod.sem-foto svg{width:86%;height:auto}
@keyframes rpsobe{0%{transform:translateY(60px) scale(.3);opacity:0}100%{transform:none;opacity:1}}
.rp-ganhou .rp-mini{position:absolute;width:62px;height:66px;left:calc(50% + min(29%,95px) - 40px);top:calc(42% - min(29%,95px) - 30px);transform:rotate(14deg);
  filter:drop-shadow(0 4px 6px rgba(0,0,0,.2));animation:rpsobe .9s cubic-bezier(.25,1.4,.45,1) .45s both}
.rp-ganhou .rp-mini svg{width:100%;height:100%}
.rp-ganhou .rp-k{position:relative;margin-top:14px;font-size:11.5px;font-weight:800;letter-spacing:1.4px;text-transform:uppercase;color:#b4231f}
.rp-ganhou .rp-p{position:relative;font-family:'Fraunces',serif;font-weight:900;font-size:21px;line-height:1.15;margin-top:3px;color:#2a1a10;padding:0 6px}
.rp-ganhou .rp-v{position:relative;font-size:12px;color:#7a5a3a;margin-top:5px;font-weight:600}
.rp-aviso{position:relative;display:flex;align-items:center;gap:12px;width:calc(100% - 32px);margin:12px 16px 4px;padding:10px 12px 10px 10px;box-sizing:border-box;
  border:0;border-radius:16px;cursor:pointer;text-align:left;font-family:'DM Sans',sans-serif;color:#fff;overflow:hidden;
  background:radial-gradient(120% 140% at 0% 0%,#1d7a52 0%,#0f5235 55%,#093823 100%);box-shadow:0 6px 18px rgba(9,56,35,.28)}
.rp-aviso::after{content:"";position:absolute;left:0;right:0;top:0;height:4px;background:repeating-linear-gradient(-45deg,#d62828 0 8px,#fff 8px 16px)}
.rp-aviso .rp-av-noel{width:50px;height:53px;flex-shrink:0}
.rp-aviso .rp-av-noel svg{width:100%;height:100%}
.rp-aviso .rp-av-foto{width:50px;height:50px;border-radius:50%;object-fit:cover;flex-shrink:0;box-shadow:0 0 0 3px #f1c24b}
.rp-aviso .rp-av-txt{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.rp-aviso .rp-av-t{font-family:'Fraunces',serif;font-weight:900;font-size:16px;line-height:1.15}
.rp-aviso .rp-av-s{font-size:12px;color:rgba(255,255,255,.8);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.rp-aviso .rp-av-btn{flex-shrink:0;padding:9px 14px;border-radius:999px;font-weight:800;font-size:13px;background:linear-gradient(180deg,#e63b35,#c21d1d);box-shadow:0 3px 0 #8f1212}
.rp-aviso.premio .rp-av-btn{background:#f1c24b;color:#3a2600;box-shadow:0 3px 0 #b88a1d}
.rp-av-tempo{display:flex!important;align-items:center;gap:5px;color:#ffe08a!important;font-weight:700}
.rp-av-tempo b{font-variant-numeric:tabular-nums;font-size:13px}
.rp-av-tempo.acabando{color:#ffb4a8!important}
.rp-relogio{position:relative;display:inline-flex;align-items:center;gap:8px;margin-top:9px;padding:7px 14px 7px 10px;border-radius:999px;background:#b4231f;color:#fff;font-size:13px;font-weight:700;box-shadow:0 4px 12px rgba(180,35,31,.3)}
.rp-relogio .rp-rel-ic{display:flex;font-size:18px}
.rp-relogio b{font-size:19px;font-weight:800;font-variant-numeric:tabular-nums;letter-spacing:.5px}
.rp-relogio.acabando{animation:rppulso 1s ease-in-out infinite}
@keyframes rppulso{50%{transform:scale(1.06)}}
#rp-pilula{position:fixed;left:50%;top:calc(10px + env(safe-area-inset-top,0px));transform:translateX(-50%);z-index:2147482990;display:flex;align-items:center;gap:8px;
  max-width:calc(100% - 20px);padding:7px 7px 7px 12px;border:0;border-radius:999px;cursor:pointer;font-family:'DM Sans',sans-serif;color:#fff;
  background:linear-gradient(180deg,#c62a24,#9e1717);box-shadow:0 8px 24px rgba(120,10,10,.4),0 0 0 2px rgba(255,224,138,.55);animation:rpdesce .4s cubic-bezier(.2,.9,.25,1) both}
@keyframes rpdesce{from{transform:translate(-50%,-30px);opacity:0}}
#rp-pilula .rp-pl-ic{display:flex;font-size:18px;color:#ffe08a}
#rp-pilula .rp-pl-t{font-size:12.5px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#rp-pilula b{font-size:16px;font-weight:800;font-variant-numeric:tabular-nums;color:#ffe08a}
#rp-pilula .rp-pl-bt{padding:6px 12px;border-radius:999px;background:#fff;color:#9e1717;font-size:12.5px;font-weight:800}
#rp-pilula.acabando{animation:rppulsop 1s ease-in-out infinite}
@keyframes rppulsop{50%{box-shadow:0 8px 24px rgba(120,10,10,.4),0 0 0 5px rgba(255,224,138,.8)}}
@media(prefers-reduced-motion:reduce){#rp-pilula,.rp-relogio.acabando,.rp-cel.cai,.rp-cel.achou .rp-fig,.rp-ganhou,.rp-ganhou .rp-prod,.rp-ganhou .rp-mini{animation:none}
  .rp-noel .rp-noel-olhos,.rp-noel .rp-noel-pompom,.rp-selo .rp-noel,.rp-cel.achou .rp-noel,.rp-ganhou .rp-luz,.rp-cel.achou::after{animation:none}}
`;
    document.head.appendChild(st);
  }

  // ── Camada dourada de raspar (desenhada no canvas) ────────────
  function pintarCapa(cv) {
    const r = cv.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(40, Math.round(r.width)), h = Math.max(40, Math.round(r.height));
    cv.width = w * dpr; cv.height = h * dpr;
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, '#f6dc8a'); g.addColorStop(.28, '#d9a83a'); g.addColorStop(.5, '#fbe7a6'); g.addColorStop(.72, '#c99528'); g.addColorStop(1, '#f0d07a');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    // brilho diagonal
    const s = ctx.createLinearGradient(0, h, w, 0);
    s.addColorStop(.35, 'rgba(255,255,255,0)'); s.addColorStop(.5, 'rgba(255,255,255,.35)'); s.addColorStop(.65, 'rgba(255,255,255,0)');
    ctx.fillStyle = s; ctx.fillRect(0, 0, w, h);
    // textura fina
    ctx.globalAlpha = .07; ctx.fillStyle = '#000';
    for (let i = 0; i < (w * h) / 22; i++) ctx.fillRect(Math.random() * w, Math.random() * h, 1, 1);
    ctx.globalAlpha = 1;
    // floquinhos
    ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = 1.2; ctx.lineCap = 'round';
    const floco = (x, y, t) => { for (let k = 0; k < 6; k++) { const a = k * Math.PI / 3; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(a) * t, y + Math.sin(a) * t); ctx.stroke(); } };
    floco(w * .18, h * .2, 5); floco(w * .82, h * .78, 5); floco(w * .84, h * .18, 3.5); floco(w * .16, h * .82, 3.5);
    // moldura
    ctx.strokeStyle = 'rgba(140,96,20,.35)'; ctx.lineWidth = 2; ctx.setLineDash([4, 4]);
    ctx.strokeRect(6, 6, w - 12, h - 12); ctx.setLineDash([]);
    // texto
    ctx.fillStyle = 'rgba(110,72,8,.78)';
    ctx.font = `800 ${Math.round(w * .15)}px 'DM Sans', sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('RASPE', w / 2, h / 2 + 1);
    ctx.fillStyle = 'rgba(255,255,255,.4)';
    ctx.fillText('RASPE', w / 2, h / 2 - .5);
    return { ctx, w, h };
  }

  // ── Janela ────────────────────────────────────────────────────
  let $bg = null;
  function q(sel) { return $bg ? $bg.querySelector(sel) : null; }

  function fechar() {
    if (!$bg) return;
    $bg.classList.remove('on');
    const el = $bg; $bg = null; RP.aberta = false;
    setTimeout(() => el.remove(), 340);
    document.removeEventListener('keydown', teclaEsc);
    try { sessionStorage.setItem('raspa_fechou_' + tid(), '1'); } catch (e) {}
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
  function premioPrincipal(c) { return (c.premios || []).find(p => p.figura === 'noel') || null; }
  function subtitulo(c) {
    if (c.subtitulo) return esc(c.subtitulo);
    const n = c.chances, pp = premioPrincipal(c);
    const ch = `Você tem <b>${n} ${n === 1 ? 'chance' : 'chances'}</b>.`;
    return pp ? `${ch} Ache o Papai Noel e ganhe <b>${esc(pp.produto ? pp.produto.nome : pp.texto.replace(/ grátis$/, ''))}</b>.` : `${ch} O que você achar, você ganha.`;
  }
  function chipsPremios(c) {
    return (c.premios || []).slice(0, 4).map(p => {
      const ic = p.produto && p.produto.foto ? `<img src="${esc(foto(p.produto.foto, 120))}" alt="">` : figuraHtml({ s: p.figura, v: p.valor });
      return `<div class="rp-chip"><span class="rp-chip-i">${ic}</span><span>${esc(p.texto)}</span></div>`;
    }).join('');
  }

  function abrir() {
    const c = RP.cfg; if (!c || !c.ativo || RP.aberta) return;
    css();
    RP.aberta = true;
    const est = lerEstado();
    $bg = document.createElement('div');
    $bg.className = 'rp-bg';
    $bg.setAttribute('role', 'dialog'); $bg.setAttribute('aria-modal', 'true'); $bg.setAttribute('aria-labelledby', 'rp-tit');
    const precisaTel = c.pedir_whatsapp && !(est && est.token && est.status === 'jogando');
    $bg.innerHTML = `
      <div class="rp-box">
        <div class="rp-faixa" aria-hidden="true"></div>
        <button class="rp-x" type="button" aria-label="Fechar"><svg width="14" height="14" viewBox="0 0 14 14"><path d="M2 2l10 10M12 2L2 12" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg></button>
        <div class="rp-topo">
          <div class="rp-selo">${svgNoel()}</div>
          <h2 class="rp-tit" id="rp-tit">${esc(c.titulo || 'Raspe e ganhe')}</h2>
          <p class="rp-sub">${subtitulo(c)}</p>
          <div class="rp-premios">${chipsPremios(c)}</div>
        </div>
        ${precisaTel ? `<div class="rp-form">
          <label for="rp-tel">Seu WhatsApp para participar</label>
          <input class="rp-in" id="rp-tel" type="tel" inputmode="numeric" autocomplete="tel" placeholder="(88) 99999-9999" value="${esc(mascaraTel(telefoneSalvo()))}">
          <div class="rp-nota">O prêmio fica guardado nesse número e só vale para ele.</div>
          <div class="rp-erro" role="alert"></div>
          <button class="rp-cta rp-comecar" type="button">Começar a raspar</button>
        </div>` : '<div class="rp-erro" role="alert" style="text-align:center"></div>'}
        <div class="rp-chances" aria-live="polite"></div>
        <div class="rp-palco"><div class="rp-grade" role="group" aria-label="Bloquinhos da raspadinha"></div></div>
        <div class="rp-dica"></div>
        <div class="rp-res" aria-live="polite"></div>
        <button class="rp-sec rp-depois" type="button">Agora não</button>
      </div>`;
    document.body.appendChild($bg);
    requestAnimationFrame(() => $bg && $bg.classList.add('on'));
    q('.rp-x').onclick = () => fechar();
    q('.rp-depois').onclick = () => fechar();
    $bg.addEventListener('click', e => { if (e.target === $bg) fechar(); });
    document.addEventListener('keydown', teclaEsc);
    const tel = q('#rp-tel');
    if (tel) tel.addEventListener('input', () => { tel.value = mascaraTel(tel.value); });
    const bt = q('.rp-comecar');
    if (bt) bt.onclick = () => comecar();

    montarGrade(precisaTel);
    // Já jogou neste período: mostra como ficou
    if (est && est.status && est.status !== 'jogando' && jaJogouNoPeriodo(est, c.frequencia)) {
      mostrarFinal({ status: est.status, raspadas: est.raspadas || [], tabuleiro: est.tabuleiro, premio: est.premio }, { jaTinha: true });
      const f = q('.rp-form'); if (f) f.remove();
      q('.rp-box').classList.add('jogando');
      return;
    }
    if (!precisaTel) setTimeout(() => comecar(), 380);
  }

  function erro(msg) { const el = q('.rp-erro'); if (el) el.textContent = msg || ''; }

  function desenharChances() {
    const box = q('.rp-chances'); if (!box) return;
    const c = RP.cfg, j = RP.jogo;
    const usadas = j ? j.raspadas.length + (j.pendentes || 0) : 0;
    let s = '<span>Chances</span>';
    for (let i = 0; i < c.chances; i++) s += `<i class="${i < usadas ? 'usada' : ''}" aria-hidden="true"></i>`;
    box.innerHTML = s;
    box.setAttribute('aria-label', `Você tem ${Math.max(0, c.chances - usadas)} de ${c.chances} chances`);
  }

  function montarGrade(travada) {
    const grade = q('.rp-grade'); if (!grade) return;
    grade.innerHTML = '';
    for (let i = 0; i < 9; i++) {
      const cel = document.createElement('div');
      cel.className = 'rp-cel';
      cel.dataset.c = i;
      cel.tabIndex = 0;
      cel.setAttribute('role', 'button');
      cel.setAttribute('aria-label', `Bloquinho ${i + 1}: raspar`);
      cel.innerHTML = '<div class="rp-fig"></div><canvas aria-hidden="true"></canvas>';
      grade.appendChild(cel);
    }
    const palco = q('.rp-palco');
    if (travada) {
      const m = document.createElement('div'); m.className = 'rp-trava-msg'; m.textContent = 'Digite seu WhatsApp e toque em "Começar a raspar"';
      palco.appendChild(m);
    }
    requestAnimationFrame(() => { grade.querySelectorAll('canvas').forEach(cv => { cv._capa = pintarCapa(cv); }); });
    desenharChances();
  }

  // Os bloquinhos "descem" para a cartela, um de cada vez
  function animarQueda() {
    const cels = $bg ? [...$bg.querySelectorAll('.rp-cel')] : [];
    cels.forEach((cel, i) => {
      cel.classList.remove('cai'); void cel.offsetWidth;
      cel.style.animationDelay = (Math.floor(i / 3) * 140 + (i % 3) * 60) + 'ms';
      cel.classList.add('cai');
    });
  }

  async function comecar() {
    if (RP.ocupado || !$bg) return;
    const c = RP.cfg;
    const telEl = q('#rp-tel');
    const phone = telEl ? telEl.value.replace(/\D/g, '') : (lerEstado() || {}).telefone || '';
    if (c.pedir_whatsapp && telEl && phone.length < 10 && !RP.previa) { erro('Digite seu WhatsApp com DDD para participar.'); telEl.focus(); return; }
    erro('');
    audio();
    RP.ocupado = true;
    const bt = q('.rp-comecar'); if (bt) { bt.disabled = true; bt.textContent = 'Preparando a cartela…'; }
    let d;
    if (RP.previa) d = { ok: true, token: 'previa', chances: c.chances, status: 'jogando', raspadas: [] };
    else {
      let nome = '';
      try { nome = (JSON.parse(localStorage.getItem('estima_profile') || '{}').name || document.getElementById('f-name')?.value || '').trim(); } catch (e) {}
      try {
        const r = await fetch('/api/raspadinha/jogar', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-tenant-id': tid() }, body: JSON.stringify({ phone, nome, device: deviceId() }) });
        d = await r.json();
      } catch (e) { d = { ok: false, error: 'Sem conexão. Tente de novo.' }; }
    }
    RP.ocupado = false;
    if (!$bg) return;
    if (!d.ok) {
      if (d.ja_jogou) {
        gravarEstado({ quando: Date.now(), status: d.status, token: d.token, raspadas: d.raspadas, tabuleiro: d.tabuleiro, premio: marcarPrazo(d.premio), telefone: phone });
        const f = q('.rp-form'); if (f) f.remove();
        const m = q('.rp-trava-msg'); if (m) m.remove();
        const bx = q('.rp-box'); if (bx) bx.classList.add('jogando');
        mostrarFinal(d, { jaTinha: true });
        return;
      }
      erro(d.error || 'Não foi possível começar agora.');
      if (bt) { bt.disabled = false; bt.textContent = 'Começar a raspar'; }
      return;
    }
    RP.jogo = { token: d.token, raspadas: d.raspadas || [], status: d.status, pendentes: 0 };
    gravarEstado({ quando: Date.now(), status: 'jogando', token: d.token, raspadas: RP.jogo.raspadas, telefone: phone });
    const f = q('.rp-form'); if (f) f.remove();
    const m = q('.rp-trava-msg'); if (m) m.remove();
    const bx = q('.rp-box'); if (bx) bx.classList.add('jogando');
    // Continua um jogo começado: os blocos já raspados aparecem abertos
    RP.jogo.raspadas.forEach(r => abrirCelula(r.c, r.f, true));
    desenharChances();
    animarQueda();
    const dica = q('.rp-dica'); if (dica) dica.textContent = 'Passe o dedo nos quadradinhos para raspar';
    ligarRaspagem();
  }

  function cel(i) { return $bg && $bg.querySelector(`.rp-cel[data-c="${i}"]`); }
  function abrirCelula(i, f, semAnim) {
    const el = cel(i); if (!el) return;
    el.querySelector('.rp-fig').innerHTML = figuraHtml(f) + (f.s === 'vazio' ? '<em>Não foi</em>' : '');
    el.classList.add('feita');
    el.setAttribute('aria-label', `Bloquinho ${i + 1}: ${figuraTexto(f)}`);
    if (f.s !== 'vazio') el.classList.add('achou');
    if (semAnim) el.classList.remove('cai');
  }

  // ── Raspagem com o dedo / mouse ───────────────────────────────
  function ligarRaspagem() {
    const grade = q('.rp-grade'); if (!grade || grade._ligada) return;
    grade._ligada = true;
    grade.querySelectorAll('.rp-cel').forEach(el => {
      let ativo = false, ultimo = null, movido = 0, checar = 0;
      const pos = e => { const r = el.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
      const risco = (a, b) => {
        const capa = el.querySelector('canvas')._capa; if (!capa) return;
        const ctx = capa.ctx;
        ctx.globalCompositeOperation = 'destination-out';
        ctx.lineWidth = Math.max(26, capa.w * .3); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x + .01, b.y); ctx.stroke();
        ctx.globalCompositeOperation = 'source-over';
      };
      el.addEventListener('pointerdown', e => {
        if (!podeRaspar(el)) return;
        e.preventDefault();
        try { el.setPointerCapture(e.pointerId); } catch (_) {}
        ativo = true; ultimo = pos(e); movido = 0;
        pedirFigura(el);
        risco(ultimo, ultimo);
      });
      el.addEventListener('pointermove', e => {
        if (!ativo) return;
        const p = pos(e);
        const dist = Math.hypot(p.x - ultimo.x, p.y - ultimo.y);
        movido += dist;
        risco(ultimo, p); ultimo = p;
        somRaspar(Math.min(1, dist / 18));
        if (++checar % 6 === 0 && limpo(el) > .52) terminarCelula(el);
      });
      const soltar = () => {
        if (!ativo) return;
        ativo = false;
        if (el.classList.contains('feita')) return;
        // Só tocou (sem arrastar) ou já raspou bastante: termina sozinho
        if (movido < 8 || limpo(el) > .4) raspaSozinho(el);
      };
      el.addEventListener('pointerup', soltar);
      el.addEventListener('pointercancel', soltar);
      el.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && podeRaspar(el)) { e.preventDefault(); pedirFigura(el); raspaSozinho(el); } });
    });
  }
  function podeRaspar(el) {
    const j = RP.jogo; if (!j || j.status !== 'jogando' || el.classList.contains('feita') || el.classList.contains('trava')) return false;
    if (el._pedida) return true;
    return j.raspadas.length + (j.pendentes || 0) < RP.cfg.chances;
  }
  function limpo(el) {
    const capa = el.querySelector('canvas')._capa; if (!capa) return 0;
    try {
      const cv = capa.ctx.canvas, passo = 8;
      const d = capa.ctx.getImageData(0, 0, cv.width, cv.height).data;
      let t = 0, z = 0;
      for (let y = 0; y < cv.height; y += passo) for (let x = 0; x < cv.width; x += passo) { t++; if (d[(y * cv.width + x) * 4 + 3] < 40) z++; }
      return t ? z / t : 0;
    } catch (e) { return 1; }
  }
  // Raspagem automática (toque simples, teclado): três passadas rápidas
  function raspaSozinho(el) {
    if (el._auto) return; el._auto = true;
    const capa = el.querySelector('canvas')._capa;
    if (!capa || calmo()) { terminarCelula(el); return; }
    const { ctx, w, h } = capa, t0 = performance.now(), dur = 520;
    const linhas = [[.15, .25, .85, .3], [.85, .5, .15, .55], [.15, .78, .85, .8]];
    let ult = null;
    (function passo(t) {
      const k = Math.max(0, Math.min(1, (t - t0) / dur)), seg = Math.min(2, Math.floor(k * 3)), kk = k * 3 - seg;
      const L = linhas[seg];
      const p = { x: (L[0] + (L[2] - L[0]) * kk) * w, y: (L[1] + (L[3] - L[1]) * kk) * h };
      ctx.globalCompositeOperation = 'destination-out'; ctx.lineWidth = w * .34; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo((ult || p).x, (ult || p).y); ctx.lineTo(p.x + .01, p.y); ctx.stroke();
      ctx.globalCompositeOperation = 'source-over';
      ult = (k * 3) % 1 < .05 && seg > 0 ? null : p;
      somRaspar(.7);
      if (k < 1) requestAnimationFrame(passo); else terminarCelula(el);
    })(t0);
  }

  // Pede ao servidor o que tem embaixo do bloco (uma vez por bloco)
  function pedirFigura(el) {
    if (el._pedida) return el._pedida;
    const j = RP.jogo, i = +el.dataset.c;
    j.pendentes = (j.pendentes || 0) + 1;
    desenharChances();
    travarSeAcabou();
    const fig = el.querySelector('.rp-fig');
    fig.innerHTML = '<div class="rp-espera"><i></i></div>';
    el._pedida = (async () => {
      let d;
      if (RP.previa) d = sortearPrevia(i);
      else {
        try {
          const r = await fetch('/api/raspadinha/raspar', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-tenant-id': tid() }, body: JSON.stringify({ token: j.token, celula: i }) });
          d = await r.json();
        } catch (e) { d = { ok: false, error: 'Sem conexão. Tente de novo.' }; }
      }
      j.pendentes = Math.max(0, (j.pendentes || 0) - 1);
      if (!d.ok) {
        el._pedida = null; el._auto = false;
        fig.innerHTML = '';
        const cv = el.querySelector('canvas'); cv._capa = pintarCapa(cv);
        erro(d.error || 'Não foi possível raspar agora.');
        desenharChances();
        if (d.fim) mostrarFinal(d, {});
        return null;
      }
      fig.innerHTML = figuraHtml(d.figura) + (d.figura.s === 'vazio' ? '<em>Não foi</em>' : '');
      el._resp = d;
      if (el._esperandoFim) terminarCelula(el);
      return d;
    })();
    return el._pedida;
  }

  async function terminarCelula(el) {
    if (el.classList.contains('feita')) return;
    if (!el._resp) { el._esperandoFim = true; if (el._pedida) await el._pedida; if (!el._resp) return; }
    el._esperandoFim = false;
    const d = el._resp, j = RP.jogo, i = +el.dataset.c;
    el.classList.add('feita');
    if (!j.raspadas.find(r => r.c === i)) j.raspadas.push({ c: i, f: d.figura });
    j.status = d.status;
    desenharChances();
    if (d.figura.s !== 'vazio') {
      el.classList.add('achou'); somAchou(); vibrar([30, 40, 60]);
      el.setAttribute('aria-label', `Bloquinho ${i + 1}: ${figuraTexto(d.figura)}`);
    } else { somVazio(); el.setAttribute('aria-label', `Bloquinho ${i + 1}: não foi`); }
    gravarEstado({ ...(lerEstado() || {}), quando: Date.now(), status: d.status, token: j.token, raspadas: j.raspadas, tabuleiro: d.tabuleiro || null, premio: marcarPrazo(d.premio) || null });
    travarSeAcabou();
    if (d.status !== 'jogando') setTimeout(() => mostrarFinal(d, {}), d.status === 'ganhou' ? 1100 : 650);
    else {
      const restam = RP.cfg.chances - j.raspadas.length;
      const dica = q('.rp-dica'); if (dica) dica.textContent = restam > 0 ? `Ainda ${restam === 1 ? 'resta 1 chance' : `restam ${restam} chances`}. Escolha outro quadradinho` : '';
    }
  }
  function travarSeAcabou() {
    const j = RP.jogo; if (!j || !$bg) return;
    const cheio = j.raspadas.length + (j.pendentes || 0) >= RP.cfg.chances || j.status !== 'jogando';
    $bg.querySelectorAll('.rp-cel').forEach(el => {
      const livre = !el.classList.contains('feita') && !el._pedida;
      el.classList.toggle('trava', cheio && livre);
      if (cheio && livre) el.setAttribute('aria-disabled', 'true'); else el.removeAttribute('aria-disabled');
    });
  }

  // Fim do jogo: abre o resto da cartela e mostra o resultado
  function mostrarFinal(d, o) {
    if (!$bg) return;
    RP.jogo = RP.jogo || { raspadas: d.raspadas || [] };
    RP.jogo.status = d.status;
    const dica = q('.rp-dica'); if (dica) dica.textContent = '';
    (d.raspadas || []).forEach(r => { const el = cel(r.c); if (el && !el.classList.contains('feita')) abrirCelula(r.c, r.f, true); });
    const tab = d.tabuleiro;
    if (Array.isArray(tab)) {
      tab.forEach((f, i) => {
        const el = cel(i); if (!el || !f || el.classList.contains('feita')) return;
        el.querySelector('.rp-fig').innerHTML = figuraHtml(f);
        el.classList.add('feita', 'fim');
        if (f.s === 'noel' && d.status !== 'ganhou') { el.classList.add('noel-aqui'); el.insertAdjacentHTML('beforeend', '<span class="rp-aqui">Estava aqui</span>'); }
      });
    }
    $bg.querySelectorAll('.rp-cel').forEach(el => { el.classList.remove('trava'); el.tabIndex = -1; });
    desenharChances();
    const res = q('.rp-res'), dep = q('.rp-depois');
    const p = marcarPrazo(d.premio);
    if (d.status === 'ganhou' && p) {
      if (!RP.previa && p.code) { const e0 = lerEstado() || {}; gravarEstado({ ...e0, status: 'ganhou', premio: p }); ligarRelogio(); }
      const valido = RP.previa || premioValido(p);
      if (!o.jaTinha) { festa(); }
      const palco = q('.rp-palco');
      const prod = p.produto;
      const fotoProd = prod && prod.foto ? `<div class="rp-prod"><img src="${esc(foto(prod.foto, 600))}" alt="${esc(prod.nome)}"></div>`
        : `<div class="rp-prod sem-foto">${figuraHtml({ s: p.figura, v: p.valor })}</div>`;
      const ganhou = document.createElement('div');
      ganhou.className = 'rp-ganhou';
      ganhou.innerHTML = `<div class="rp-luz" aria-hidden="true"></div>${fotoProd}${prod ? `<div class="rp-mini" aria-hidden="true">${svgNoel()}</div>` : ''}
        <div class="rp-k">${p.figura === 'noel' ? 'Você achou o Papai Noel!' : 'Você ganhou!'}</div>
        <div class="rp-p">${esc(p.texto)}</div>
        ${valido ? `<div class="rp-relogio"><span class="rp-rel-ic">${svgRelogio}</span><b data-rp-relogio>${relogio(prazoMs(p) - Date.now())}</b><span>para fazer o pedido</span></div>` : `<div class="rp-v">${p.usado ? 'Este prêmio já foi usado no seu pedido' : 'O tempo acabou e este prêmio expirou'}</div>`}`;
      palco.appendChild(ganhou);
      const ehProd = p.tipo === 'produto' && prod;
      res.innerHTML = valido ? `<button class="rp-cta rp-usar" type="button">${ehProd ? `Pegar meu ${esc(nomeCurto(prod.nome))}` : 'Usar no meu pedido'}</button>
        <div class="rp-d" style="margin-top:10px">${ehProd ? 'Escolha como quer o seu e coloque no carrinho: ele sai de graça.' : 'O desconto entra sozinho no carrinho.'}${p.min_order ? ` Pedido mínimo de ${dinheiro(p.min_order)}.` : ''} Se o tempo acabar antes de você fazer o pedido, o prêmio é perdido.</div>` : '';
      const usar = q('.rp-usar'); if (usar) usar.onclick = () => usarPremio(p);
      if (usar) setTimeout(() => { try { usar.scrollIntoView({ behavior: calmo() ? 'auto' : 'smooth', block: 'end' }); } catch (e) {} }, o.jaTinha ? 0 : 900);
      if (dep) dep.textContent = 'Ver o cardápio';
    } else {
      if (!o.jaTinha) { somPerdeu(); vibrar(60); }
      const c = RP.cfg;
      const volta = c.frequencia === 'unica' ? 'Obrigado por participar!' : c.frequencia === 'semana' ? 'Você pode raspar de novo na semana que vem.' : 'Volte amanhã para raspar de novo.';
      res.innerHTML = `<div class="rp-k">${o.jaTinha ? 'Você já participou' : 'Não foi dessa vez'}</div>
        <div class="rp-p">${Array.isArray(tab) && tab.some(f => f && f.s === 'noel') ? 'O Papai Noel estava escondido ali' : 'Quase!'}</div>
        <div class="rp-d">${esc(volta)}</div>`;
      if (dep) dep.textContent = 'Ver o cardápio';
    }
    atualizarAviso();
  }
  function nomeCurto(n) {
    const s = String(n || '').split('|')[0].trim();
    return s.length > 22 ? 'prêmio' : s.charAt(0).toLowerCase() + s.slice(1);
  }

  // Confete dourado e vermelho
  function festa() {
    if (calmo() || !$bg) return;
    const box = q('.rp-box'); if (!box) return;
    const cv = document.createElement('canvas');
    cv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:4';
    box.appendChild(cv);
    const r = box.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = r.width * dpr; cv.height = box.scrollHeight * dpr; cv.style.height = box.scrollHeight + 'px';
    const ctx = cv.getContext('2d'); ctx.scale(dpr, dpr);
    const cores = ['#f1c24b', '#ffe08a', '#d62828', '#ffffff', '#2fa36b'];
    const ps = Array.from({ length: 120 }, () => ({ x: r.width / 2 + (Math.random() - .5) * 80, y: box.scrollTop + r.height * .45, vx: (Math.random() - .5) * 9, vy: -Math.random() * 11 - 4, r: Math.random() * 6, vr: (Math.random() - .5) * .3, c: cores[Math.floor(Math.random() * cores.length)], w: 5 + Math.random() * 5, h: 7 + Math.random() * 6 }));
    const t0 = performance.now();
    (function quadro(t) {
      ctx.clearRect(0, 0, r.width, box.scrollHeight);
      let vivos = 0;
      for (const p of ps) {
        p.vy += .28; p.vx *= .99; p.x += p.vx; p.y += p.vy; p.r += p.vr;
        if (p.y < box.scrollHeight + 20) vivos++;
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.fillStyle = p.c;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.r * 2)) + 1); ctx.restore();
      }
      if (vivos && t - t0 < 4200) requestAnimationFrame(quadro); else cv.remove();
    })(t0);
  }

  // Guarda o prêmio para o carrinho aplicar sozinho
  function guardarPremio(p) {
    if (!p || !p.code || RP.previa) return;
    window._cupomVitrinePendente = p.code;
    const est = lerEstado();
    const tel = (est && est.telefone) || '';
    const inp = document.getElementById('f-phone');
    if (inp && tel && !inp.value.replace(/\D/g, '')) { inp.value = mascaraTel(tel); try { inp.dispatchEvent(new Event('input')); } catch (e) {} }
  }
  function usarPremio(p) {
    if (RP.previa) { fechar(); return; }
    guardarPremio(p);
    fechar();
    const prodId = p.tipo === 'produto' && p.produto ? Number(p.produto.id) : 0;
    const jaNoCarrinho = prodId && typeof cart !== 'undefined' && Array.isArray(cart) && cart.some(i => Number(i.id) === prodId);
    if (jaNoCarrinho && typeof openCart === 'function') { setTimeout(() => openCart(), 380); return; }
    const existe = prodId && typeof allItems !== 'undefined' && Array.isArray(allItems) && allItems.some(x => Number(x.id) === prodId);
    if (existe && typeof openItemModal === 'function') {
      setTimeout(() => { try { openItemModal(allItems.find(x => Number(x.id) === prodId).id); } catch (e) {} }, 380);
      if (typeof toast === 'function') setTimeout(() => toast('ok', 'Coloque no carrinho: o prêmio já entra de graça.'), 420);
      return;
    }
    const temItens = typeof cart !== 'undefined' && Array.isArray(cart) && cart.length;
    if (temItens && typeof openCart === 'function') { setTimeout(() => openCart(), 380); return; }
    if (typeof toast === 'function') toast('ok', 'Prêmio guardado! Ele entra sozinho no carrinho.');
  }

  // Prévia do gestor: sorteio aqui mesmo, sem servidor e sem cupom
  function sortearPrevia(i) {
    const c = RP.cfg, j = RP.jogo;
    if (j._sorteio === undefined) {
      j._sorteio = c.premios.length && Math.random() < .7 ? Math.floor(Math.random() * c.premios.length) : -1;
      j._revela = 1 + Math.floor(Math.random() * c.chances);
    }
    const k = j.raspadas.length + 1;
    const fig = p => ({ s: p.figura, v: p.valor });
    let figura = { s: 'vazio' }, status = 'jogando', premio = null;
    if (j._sorteio >= 0 && k === j._revela) {
      const p = c.premios[j._sorteio];
      figura = fig(p); status = 'ganhou';
      premio = { tipo: p.tipo, valor: p.valor, figura: p.figura, texto: p.texto, produto: p.produto, code: 'PREVIA', prazo: Date.now() + (c.validade_min || 5) * 60000 };
    } else if (k >= c.chances) status = 'perdeu';
    let tabuleiro = null;
    if (status !== 'jogando') {
      tabuleiro = Array(9).fill(null);
      [...j.raspadas, { c: i, f: figura }].forEach(r => { tabuleiro[r.c] = r.f; });
      const livres = tabuleiro.map((x, n) => x ? -1 : n).filter(n => n >= 0).sort(() => Math.random() - .5);
      const extras = [];
      const pp = c.premios.find(p => p.figura === 'noel'); if (pp) extras.push(fig(pp));
      c.premios.filter(p => p.figura !== 'noel').slice(0, 2).forEach(p => extras.push(fig(p)));
      livres.forEach((n, x) => { tabuleiro[n] = extras[x] || { s: 'vazio' }; });
    }
    return { ok: true, figura, status, premio, tabuleiro, raspadas: [...j.raspadas, { c: i, f: figura }] };
  }

  // ── Cartão da raspadinha dentro do cardápio ───────────────────
  let $aviso = null;
  function atualizarAviso() {
    if (RP.previa) return;
    const c = RP.cfg;
    const sumir = () => { if ($aviso) $aviso.remove(); $aviso = null; };
    if (!c || !c.ativo) return sumir();
    css();
    const est = lerEstado();
    const temPremio = est && est.status === 'ganhou' && premioValido(est.premio);
    if (jaJogouNoPeriodo(est, c.frequencia) && !temPremio) return sumir();
    const ref = document.getElementById('cupom-faixa') || document.getElementById('sticky-bar') || document.getElementById('menu-wrap');
    if (!ref || !ref.parentNode) return;
    if (!$aviso || !$aviso.isConnected) {
      $aviso = document.createElement('button');
      $aviso.type = 'button';
      $aviso.className = 'rp-aviso';
      $aviso.onclick = () => abrir();
    }
    // Fica logo antes da roleta, se a loja tiver as duas
    const roleta = ref.previousElementSibling && ref.previousElementSibling.classList.contains('rl-aviso') ? ref.previousElementSibling : null;
    const antes = roleta || ref;
    if ($aviso.nextSibling !== antes) antes.parentNode.insertBefore($aviso, antes);
    const p = temPremio ? est.premio : null;
    $aviso.classList.toggle('premio', !!p);
    if (p) {
      const img = p.produto && p.produto.foto ? `<img class="rp-av-foto" src="${esc(foto(p.produto.foto, 120))}" alt="">` : `<span class="rp-av-noel">${svgNoel()}</span>`;
      $aviso.innerHTML = img + `<span class="rp-av-txt"><span class="rp-av-t">Seu prêmio: ${esc(p.texto)}</span><span class="rp-av-s rp-av-tempo">${svgRelogio} Faltam <b data-rp-relogio>${relogio(prazoMs(p) - Date.now())}</b> para pedir</span></span><span class="rp-av-btn">Usar</span>`;
      $aviso.setAttribute('aria-label', `Seu prêmio da raspadinha: ${p.texto}. Toque para usar.`);
      $aviso.onclick = () => usarPremio(p);
    } else {
      const pp = premioPrincipal(c);
      const sub = pp ? `Ache o Papai Noel e ganhe ${pp.produto ? pp.produto.nome : pp.texto}` : 'O que você achar, você ganha';
      $aviso.innerHTML = `<span class="rp-av-noel">${svgNoel()}</span><span class="rp-av-txt"><span class="rp-av-t">${esc(c.titulo || 'Raspe e ganhe')}</span><span class="rp-av-s">${esc(sub)}</span></span><span class="rp-av-btn">Raspar</span>`;
      $aviso.setAttribute('aria-label', `${c.titulo || 'Raspe e ganhe'}: abrir a raspadinha`);
      $aviso.onclick = () => abrir();
    }
  }
  function vigiarMenu() {
    try {
      const alvo = document.getElementById('menu-wrap')?.parentNode;
      if (!alvo || !window.MutationObserver) return;
      let t = 0;
      new MutationObserver(() => { clearTimeout(t); t = setTimeout(() => { if (RP.cfg && !RP.aberta) atualizarAviso(); }, 140); })
        .observe(alvo, { childList: true });
    } catch (e) {}
  }

  // Abre sozinha na entrada: só se ainda não jogou, uma vez por visita,
  // e sem atropelar outra janela aberta (produto, carrinho, roleta)
  function abrirNaEntrada() {
    const c = RP.cfg; if (!c || !c.abrir_sozinha) return;
    try { if (sessionStorage.getItem('raspa_fechou_' + tid())) return; } catch (e) {}
    const est = lerEstado();
    if (jaJogouNoPeriodo(est, c.frequencia)) return;
    let tent = 0;
    (function tentar() {
      const ocupado = document.querySelector('.rl-bg, .lc-bg, .modal-overlay.on, #drawer-bg.on, #success-screen.on');
      if (!ocupado && document.visibilityState !== 'hidden') { abrir(); return; }
      if (++tent < 20) setTimeout(tentar, 1500);
    })();
  }

  // ── Relógio do prêmio ─────────────────────────────────────────
  // Quem ganhou tem X minutos (o gestor escolhe) para fazer o pedido.
  // Enquanto o prêmio vale, aparece uma pílula no topo com o tempo correndo
  // (minutos e segundos), o cartão do cardápio e a tela do prêmio também.
  // Zerou sem pedido: o prêmio é perdido e sai do carrinho. O servidor
  // confere o mesmo prazo na hora de fechar o pedido.
  let _relT = 0, _pedidoBase;
  function ligarRelogio() {
    if (RP.previa || _relT) return;
    _pedidoBase = window._lastOrderNum;
    _relT = setInterval(tique, 1000);
    tique();
  }
  function desligarRelogio() { clearInterval(_relT); _relT = 0; const pl = document.getElementById('rp-pilula'); if (pl) pl.remove(); }
  function tique() {
    const est = lerEstado(), p = est && est.premio;
    if (!p || est.status !== 'ganhou' || p.usado) { desligarRelogio(); return; }
    const falta = prazoMs(p) - Date.now();
    if (falta <= 0) { expirar(est); return; }
    const txt = relogio(falta);
    document.querySelectorAll('[data-rp-relogio]').forEach(el => { el.textContent = txt; });
    document.querySelectorAll('.rp-relogio,.rp-av-tempo,#rp-pilula').forEach(el => el.classList.toggle('acabando', falta < 60000));
    pilula(p, txt);
    // Fez um pedido depois de ganhar? Confere se o prêmio foi usado nele
    if (window._lastOrderNum && window._lastOrderNum !== _pedidoBase) { _pedidoBase = window._lastOrderNum; conferirUso(p); }
  }
  function pilula(p, txt) {
    let pl = document.getElementById('rp-pilula');
    if (RP.aberta) { if (pl) pl.remove(); return; }
    if (!pl) {
      css();
      pl = document.createElement('button');
      pl.type = 'button'; pl.id = 'rp-pilula';
      pl.onclick = () => { const e = lerEstado(); if (e && e.premio) usarPremio(e.premio); };
      document.body.appendChild(pl);
    }
    const curto = p.tipo === 'produto' && p.produto ? nomeCurto(p.produto.nome) : 'desconto';
    pl.innerHTML = `<span class="rp-pl-ic">${svgRelogio}</span><span class="rp-pl-t">Seu ${esc(curto === 'prêmio' ? 'prêmio' : curto)} grátis expira em</span><b data-rp-relogio>${txt}</b><span class="rp-pl-bt">Pedir</span>`;
    if (p.tipo !== 'produto') pl.querySelector('.rp-pl-t').textContent = `Seu ${p.texto.toLowerCase()} expira em`;
    pl.setAttribute('aria-label', `Seu prêmio da raspadinha expira em ${txt}. Toque para fazer o pedido.`);
  }
  function expirar(est) {
    const p = est.premio;
    desligarRelogio();
    gravarEstado({ ...est, premio: { ...p, expirado: true, prazo: 1 } });
    if (window._cupomVitrinePendente && String(window._cupomVitrinePendente).toUpperCase() === String(p.code).toUpperCase()) window._cupomVitrinePendente = null;
    try {
      if (typeof appliedCupom !== 'undefined' && appliedCupom && String(appliedCupom.code || '').toUpperCase() === String(p.code).toUpperCase()) {
        appliedCupom = null;
        const inp = document.getElementById('cupom-input'); if (inp) inp.value = '';
        const msg = document.getElementById('cupom-msg'); if (msg) msg.innerHTML = '<div class="cupom-err">O tempo acabou e o prêmio da raspadinha expirou</div>';
        if (typeof renderCartDrawer === 'function') renderCartDrawer();
        if (typeof updateCartFloat === 'function') updateCartFloat();
      }
    } catch (e) {}
    document.querySelectorAll('[data-rp-relogio]').forEach(el => { el.textContent = '00:00'; });
    const usar = q('.rp-usar'); if (usar) { usar.disabled = true; usar.textContent = 'O tempo acabou'; }
    if (typeof toast === 'function') toast('warn', 'O tempo acabou e o prêmio da raspadinha expirou.');
    atualizarAviso();
  }
  async function conferirUso(p) {
    try {
      const r = await fetch('/api/cupom/validar', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-tenant-id': tid() }, body: JSON.stringify({ code: p.code }) });
      const d = await r.json();
      if (d && d.ok === false && /esgotado|inválido/i.test(d.error || '')) {
        const est = lerEstado();
        if (est && est.premio) gravarEstado({ ...est, premio: { ...est.premio, usado: true } });
        desligarRelogio(); atualizarAviso();
      }
    } catch (e) {}
  }
  // Ao voltar ao cardápio, pega do servidor o tempo que falta de verdade
  async function atualizarPrazoDoServidor(est) {
    if (!est || !RP.cfg || !jaJogouNoPeriodo(est, RP.cfg.frequencia)) return;
    try {
      const r = await fetch('/api/raspadinha/jogar', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-tenant-id': tid() }, body: JSON.stringify({ phone: est.telefone || '', device: deviceId() }) });
      const d = await r.json();
      if (!d || !d.ja_jogou) return;
      const atual = lerEstado() || {};
      if (d.premio && d.premio.valido) gravarEstado({ ...atual, premio: marcarPrazo(d.premio) });
      else if (d.premio) gravarEstado({ ...atual, premio: { ...(atual.premio || d.premio), prazo: 1, expirado: true } });
      tique(); atualizarAviso();
    } catch (e) {}
  }

  // ── Início ────────────────────────────────────────────────────
  async function iniciar() {
    if (!tid() || window._tabletModo) return;
    try {
      const r = await fetch('/api/raspadinha/config', { headers: { 'x-tenant-id': tid() } });
      const c = await r.json();
      if (!c || !c.ativo || !Array.isArray(c.premios) || !c.premios.length) return;
      RP.cfg = c;
    } catch (e) { return; }
    const est = lerEstado();
    if (est && est.status === 'ganhou' && premioValido(est.premio)) { guardarPremio(est.premio); ligarRelogio(); atualizarPrazoDoServidor(est); }
    atualizarAviso();
    vigiarMenu();
    setTimeout(abrirNaEntrada, 1400);
  }

  window.raspadinhaAbrir = () => abrir();
  // Prévia para o gestor (Marketing → Raspadinha)
  window.raspadinhaPrevia = function (cfg) {
    RP.previa = true;
    RP.cfg = { ativo: true, titulo: 'Raspe e ganhe', chances: 3, frequencia: 'unica', pedir_whatsapp: false, premios: [], ...cfg, pedir_whatsapp: false };
    RP.jogo = null; RP.aberta = false; RP.ocupado = false;
    if ($bg) { $bg.remove(); $bg = null; }
    abrir();
  };
  window.raspadinhaSvgNoel = svgNoel;
  window.raspadinhaFigura = figuraHtml;

  let tentativas = 0;
  (function esperar() {
    if (window.__raspadinhaSemAuto) return;
    if (tid()) { iniciar(); return; }
    if (++tentativas < 60) setTimeout(esperar, 500);
  })();
})();
