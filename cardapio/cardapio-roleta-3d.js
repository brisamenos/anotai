// ══════════════════════════════════════════════════════════════
//  ROLETA 3D — a roda de prêmios desenhada como objeto de verdade
// ══════════════════════════════════════════════════════════════
// Usa three.js (cardapio/three-r128.min.js, licença MIT) e só é carregado
// quando o cliente abre a roleta. Modelo de roleta de prêmios de evento:
// painéis com acabamento brilhante, aro de alumínio, pinos de metal nas
// divisas, lingueta de borracha no topo que bate nos pinos, centro cromado,
// luz de estúdio com reflexo e sombra real.
//
//   const roda = new Roda3D(elementoContainer, fatias, { cores })
//   roda.setRot(graus)   → gira (graus no sentido horário)
//   roda.bater(forca)    → lingueta bate num pino
//   roda.destruir()
// ══════════════════════════════════════════════════════════════
(function () {
  'use strict';
  const T = window.THREE;

  function clarear(hex, p) {
    const n = parseInt(String(hex).slice(1), 16); const r = n >> 16, g = (n >> 8) & 255, b = n & 255;
    const f = v => Math.max(0, Math.min(255, Math.round(p >= 0 ? v + (255 - v) * p : v * (1 + p))));
    return '#' + [f(r), f(g), f(b)].map(v => v.toString(16).padStart(2, '0')).join('');
  }
  function lum(hex) { const n = parseInt(String(hex).slice(1), 16); return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255; }

  // ── Arte da face (o "adesivo" impresso nos painéis) ───────────
  function arteFace(fatias, cores, tam) {
    const S = tam || 2048, c = document.createElement('canvas');
    c.width = c.height = S;
    const g = c.getContext('2d'), R = S / 2, n = fatias.length, seg = (Math.PI * 2) / n;
    g.translate(R, R);
    for (let i = 0; i < n; i++) {
      const a0 = -Math.PI / 2 + i * seg, a1 = a0 + seg, cor = cores[i];
      g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, R, a0, a1); g.closePath();
      // Tinta com leve variação de luz (perto do centro um pouco mais escuro)
      const gr = g.createRadialGradient(0, 0, R * 0.15, 0, 0, R);
      gr.addColorStop(0, clarear(cor, -0.12)); gr.addColorStop(0.55, cor); gr.addColorStop(1, clarear(cor, 0.06));
      g.fillStyle = gr; g.fill();
    }
    // Granulado bem fino de impressão (tira o aspecto de cor chapada)
    const img = g.getImageData(0, 0, S, S); const d = img.data; // (get/putImageData não usam o translate)
    for (let k = 0; k < d.length; k += 4) { const z = (Math.random() - 0.5) * 7; d[k] += z; d[k + 1] += z; d[k + 2] += z; }
    g.putImageData(img, 0, 0);
    // Divisas: filete claro com sombra
    g.lineCap = 'round';
    for (let i = 0; i < n; i++) {
      const a = -Math.PI / 2 + i * seg;
      g.save(); g.rotate(a);
      g.strokeStyle = 'rgba(0,0,0,.22)'; g.lineWidth = S * 0.006; g.beginPath(); g.moveTo(R * 0.2, S * 0.0025); g.lineTo(R * 0.985, S * 0.0025); g.stroke();
      g.strokeStyle = '#f4f6f8'; g.lineWidth = S * 0.0045; g.beginPath(); g.moveTo(R * 0.2, 0); g.lineTo(R * 0.985, 0); g.stroke();
      g.restore();
    }
    // Anel interno em volta do centro
    g.strokeStyle = '#f4f6f8'; g.lineWidth = S * 0.006; g.beginPath(); g.arc(0, 0, R * 0.2, 0, Math.PI * 2); g.stroke();
    // Textos: ao longo do raio, de dentro para fora (como nas roletas de evento)
    const familia = "'Inter','Helvetica Neue',Arial,sans-serif";
    for (let i = 0; i < n; i++) {
      const f = fatias[i], cor = cores[i];
      const meio = -Math.PI / 2 + i * seg + seg / 2;
      const escuro = lum(cor) < 0.6;
      const corTxt = f.tipo === 'nada' ? (escuro ? 'rgba(255,255,255,.78)' : 'rgba(30,34,40,.62)') : (escuro ? '#ffffff' : '#111827');
      const palavras = String(f.texto || '').toUpperCase().trim().split(/\s+/).filter(Boolean);
      const comp = R * 0.6; // comprimento disponível ao longo do raio
      const rMeio = R * 0.6;
      const larg = 2 * rMeio * Math.sin(seg / 2) * 0.78; // largura da fatia no meio
      let linhas = [palavras.join(' ')];
      g.font = `900 100px ${familia}`;
      const medir = (t, px) => { g.font = `900 ${px}px ${familia}`; return g.measureText(t).width; };
      let fs = Math.min(larg * 0.62, comp / (medir(linhas[0], 100) / 100));
      if (palavras.length > 1 && fs < larg * 0.38) {
        // Quebra em duas linhas lado a lado na fatia
        const meioIdx = Math.ceil(palavras.length / 2);
        linhas = [palavras.slice(0, meioIdx).join(' '), palavras.slice(meioIdx).join(' ')];
        const maior = Math.max(medir(linhas[0], 100), medir(linhas[1], 100)) / 100;
        fs = Math.min(larg * 0.4, comp / maior);
      }
      fs = Math.max(S * 0.018, Math.min(fs, S * 0.075));
      g.save(); g.rotate(meio);
      g.font = `900 ${fs}px ${familia}`; g.textAlign = 'center'; g.textBaseline = 'middle';
      const passo = fs * 1.02;
      linhas.forEach((t, j) => {
        const y = (j - (linhas.length - 1) / 2) * passo;
        if (escuro) { g.fillStyle = 'rgba(0,0,0,.28)'; g.fillText(t, R * 0.6 + S * 0.0012, y + S * 0.0016); }
        g.fillStyle = corTxt; g.fillText(t, R * 0.6, y);
      });
      g.restore();
    }
    return c;
  }

  // ── Cena ──────────────────────────────────────────────────────
  class Roda3D {
    constructor(box, fatias, opts) {
      this.box = box; this.fatias = fatias; this.opts = opts || {};
      this.n = fatias.length; this.rot = 0;
      this.flap = 0; this.flapV = 0; this.vivo = true; this._precisa = true;
      const cores = this.opts.cores || fatias.map(() => '#888888');
      const W = box.clientWidth || 320, H = box.clientHeight || W;

      const r = this.renderer = new T.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance', preserveDrawingBuffer: !!this.opts.foto });
      r.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
      r.setSize(W, H);
      r.outputEncoding = T.sRGBEncoding;
      r.toneMapping = T.NoToneMapping; // cor fiel à da loja
      r.shadowMap.enabled = true; r.shadowMap.type = T.PCFSoftShadowMap;
      r.domElement.style.cssText = 'width:100%;height:100%;display:block';
      box.appendChild(r.domElement);

      const cena = this.cena = new T.Scene();
      const pm = new T.PMREMGenerator(r);
      this._env = pm.fromScene(new T.RoomEnvironment(), 0.04).texture;
      pm.dispose();
      const env = this._env;

      const cam = this.cam = new T.PerspectiveCamera(30, W / H, 0.1, 50);
      cam.position.set(0, -0.02, 4.38); cam.lookAt(0, 0.02, 0);

      // Luz de estúdio: principal de cima/frente (faz a sombra), preenchimento suave
      const key = new T.DirectionalLight(0xffffff, 0.78);
      key.position.set(0.9, 2.3, 5); key.castShadow = true;
      key.shadow.mapSize.set(1024, 1024); key.shadow.radius = 6; key.shadow.bias = -0.0006;
      const sc = key.shadow.camera; sc.left = -1.8; sc.right = 1.8; sc.top = 1.8; sc.bottom = -1.8; sc.near = 1; sc.far = 10;
      cena.add(key);
      cena.add(new T.HemisphereLight(0xffffff, 0x8c929c, 0.42));

      // Parede atrás (só recebe a sombra)
      const parede = new T.Mesh(new T.PlaneGeometry(8, 8), new T.ShadowMaterial({ opacity: 0.22 }));
      parede.position.z = -0.32; parede.receiveShadow = true; cena.add(parede);

      // Grupo fixo (inclinado de leve para dar profundidade) e grupo que gira
      const base = this.base = new T.Group();
      base.rotation.x = -0.1; base.rotation.y = 0.0;
      cena.add(base);
      const giro = this.giro = new T.Group();
      base.add(giro);

      const R = 1;
      // Corpo da roda (lateral e fundo em laca escura)
      const corpo = new T.Mesh(new T.CylinderGeometry(R * 0.97, R * 0.97, 0.09, 128, 1, false),
        new T.MeshPhysicalMaterial({ color: 0x1d2128, roughness: 0.35, metalness: 0.1, clearcoat: 0.6, clearcoatRoughness: 0.25, envMap: env, envMapIntensity: 0.6 }));
      corpo.rotation.x = Math.PI / 2; corpo.position.z = -0.01; corpo.castShadow = true; giro.add(corpo);

      // Face impressa com verniz brilhante
      const tex = this.tex = new T.CanvasTexture(arteFace(fatias, cores, this.opts.res || 2048));
      tex.encoding = T.sRGBEncoding; tex.anisotropy = Math.min(8, r.capabilities.getMaxAnisotropy());
      const face = new T.Mesh(new T.CircleGeometry(R * 0.955, 160),
        new T.MeshPhysicalMaterial({ map: tex, roughness: 0.6, metalness: 0.0, clearcoat: 0.45, clearcoatRoughness: 0.18, envMap: env, envMapIntensity: 0.12 }));
      face.position.z = 0.036; face.receiveShadow = true; giro.add(face);

      // Aro de alumínio escovado
      const metal = new T.MeshStandardMaterial({ color: 0xdfe3e8, metalness: 1.0, roughness: 0.22, envMap: env, envMapIntensity: 1.1 });
      const aro = new T.Mesh(new T.TorusGeometry(R * 0.975, 0.042, 28, 200), metal);
      aro.position.z = 0.02; aro.castShadow = true; giro.add(aro);
      const aroInt = new T.Mesh(new T.TorusGeometry(R * 0.945, 0.012, 16, 200),
        new T.MeshStandardMaterial({ color: 0x9aa1ab, metalness: 1, roughness: 0.3, envMap: env }));
      aroInt.position.z = 0.04; giro.add(aroInt);

      // Pinos nas divisas (é neles que a lingueta bate)
      const pinoMat = new T.MeshStandardMaterial({ color: 0xf2f4f7, metalness: 1.0, roughness: 0.12, envMap: env });
      const pinoGeo = new T.CylinderGeometry(0.018, 0.018, 0.11, 20);
      const cabGeo = new T.SphereGeometry(0.026, 20, 14);
      this.pinos = [];
      for (let i = 0; i < this.n; i++) {
        const a = Math.PI / 2 - i * (Math.PI * 2 / this.n); // a partir do topo, sentido horário
        const x = Math.cos(a) * R * 0.905, y = Math.sin(a) * R * 0.905;
        const p = new T.Mesh(pinoGeo, pinoMat); p.rotation.x = Math.PI / 2; p.position.set(x, y, 0.09); p.castShadow = true; giro.add(p);
        const cab = new T.Mesh(cabGeo, pinoMat); cab.position.set(x, y, 0.145); cab.scale.z = 0.7; cab.castShadow = true; giro.add(cab);
      }

      // Centro cromado
      const cromo = new T.MeshStandardMaterial({ color: 0xffffff, metalness: 1, roughness: 0.08, envMap: env, envMapIntensity: 1.2 });
      const perfil = [];
      const rc = 0.2;
      for (let k = 0; k <= 24; k++) { const t = k / 24; perfil.push(new T.Vector2(rc * Math.sin(t * Math.PI / 2) * (0.98 + 0.02 * t), 0.09 * Math.cos(t * Math.PI / 2))); }
      perfil.reverse();
      const domo = new T.Mesh(new T.LatheGeometry(perfil, 64), cromo);
      domo.rotation.x = Math.PI / 2; domo.position.z = 0.04; domo.castShadow = true; giro.add(domo);
      const anelC = new T.Mesh(new T.TorusGeometry(rc, 0.016, 16, 96), new T.MeshStandardMaterial({ color: 0x2a2f37, metalness: 0.6, roughness: 0.35, envMap: env }));
      anelC.position.z = 0.045; giro.add(anelC);
      // Miolo na cor da loja
      if (this.opts.corLoja) {
        const miolo = new T.Mesh(new T.SphereGeometry(0.07, 32, 20), new T.MeshPhysicalMaterial({ color: new T.Color(this.opts.corLoja), roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.05, envMap: env, envMapIntensity: 0.5 }));
        miolo.scale.z = 0.55; miolo.position.z = 0.13; giro.add(miolo);
      }

      // Suporte da lingueta (fixo, no topo) + lingueta de borracha
      const suporte = new T.Mesh(new T.BoxGeometry(0.14, 0.12, 0.13), new T.MeshStandardMaterial({ color: 0x23272e, metalness: 0.25, roughness: 0.45, envMap: env, envMapIntensity: 0.4 }));
      suporte.position.set(0, R * 1.075, 0.12); suporte.castShadow = true; base.add(suporte);
      const parafuso = new T.Mesh(new T.CylinderGeometry(0.022, 0.022, 0.03, 20), cromo);
      parafuso.rotation.x = Math.PI / 2; parafuso.position.set(0, R * 1.075, 0.195); base.add(parafuso);
      const piv = this.pivo = new T.Group(); piv.position.set(0, R * 1.06, 0.16); base.add(piv);
      const forma = new T.Shape();
      forma.moveTo(-0.07, 0.03); forma.quadraticCurveTo(0, 0.08, 0.07, 0.03);
      forma.lineTo(0.014, -0.25); forma.quadraticCurveTo(0, -0.28, -0.014, -0.25); forma.closePath();
      const ling = new T.Mesh(new T.ExtrudeGeometry(forma, { depth: 0.035, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.008, bevelSegments: 4 }),
        new T.MeshPhysicalMaterial({ color: new T.Color(this.opts.corLingueta || '#8e0f1b'), roughness: 0.55, clearcoat: 0.35, clearcoatRoughness: 0.3, envMap: env, envMapIntensity: 0.15 }));
      ling.position.z = -0.03; ling.castShadow = true; piv.add(ling);

      this._loop = this._loop.bind(this);
      this._ro = window.ResizeObserver ? new ResizeObserver(() => this._resize()) : null;
      if (this._ro) this._ro.observe(box);
      requestAnimationFrame(this._loop);
    }

    _resize() {
      const W = this.box.clientWidth, H = this.box.clientHeight;
      if (!W || !H) return;
      this.renderer.setSize(W, H); this.cam.aspect = W / H; this.cam.updateProjectionMatrix(); this._precisa = true;
    }

    setRot(graus) { this.rot = graus; this._precisa = true; }
    // Lingueta: tranco proporcional à velocidade da roda
    bater(forca) { this.flapV -= Math.min(0.9, 0.25 + (forca || 0.5) * 0.6); this._precisa = true; }

    _loop() {
      if (!this.vivo) return;
      // Mola da lingueta
      const k = 0.22, amort = 0.72;
      this.flapV = (this.flapV + (-k * this.flap)) * amort;
      this.flap += this.flapV;
      if (this.flap < -0.6) { this.flap = -0.6; this.flapV = 0; }
      const mexendo = Math.abs(this.flap) > 0.0005 || Math.abs(this.flapV) > 0.0005;
      if (this._precisa || mexendo) {
        this.giro.rotation.z = -this.rot * Math.PI / 180;
        this.pivo.rotation.z = this.flap;
        this.renderer.render(this.cena, this.cam);
        this._precisa = false;
      }
      requestAnimationFrame(this._loop);
    }

    foto() { this.renderer.render(this.cena, this.cam); return this.renderer.domElement.toDataURL('image/png'); }

    destruir() {
      this.vivo = false;
      try { if (this._ro) this._ro.disconnect(); } catch (e) {}
      try {
        this.cena.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) { (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => { if (m.map) m.map.dispose(); m.dispose(); }); } });
        if (this._env) this._env.dispose();
        this.renderer.dispose();
        if (this.renderer.forceContextLoss) this.renderer.forceContextLoss();
        this.renderer.domElement.remove();
      } catch (e) {}
    }
  }

  Roda3D.arteFace = arteFace;
  window.Roda3D = Roda3D;
})();
