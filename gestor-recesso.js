// ══════════════════════════════════════════════════════════════
//  RECESSO — fechamento programado da loja
// ══════════════════════════════════════════════════════════════
// Cardápio público → "Recesso e fechamento programado": de um dia até outro a
// loja não abre. Fica em store_config.recesso_config:
//   { ativo, inicio:'AAAA-MM-DD', fim:'AAAA-MM-DD', msg, agendar }
// Quem fecha e reabre é a data (servidor e cardápio fazem a conta em Brasília);
// aqui só se escolhe o período. Também ficam aqui o aviso de fim de ano (abre
// uma vez, com X para fechar) e a faixa "Loja de recesso" no topo do gestor.
(function () {
  let salvo = null;        // recesso salvo no banco (ou null)
  let horarios = {};       // horarios_config, para dizer quando volta
  let mexeu = false;       // datas alteradas e ainda não salvas
  let salvando = false;

  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const sessao = () => (typeof _sessao !== 'undefined' && _sessao) || null;
  const RE = /^\d{4}-\d{2}-\d{2}$/;
  const NOMES = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
  const CHAVES = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'];
  const hoje = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const mais = (ymd, n) => new Date(Date.parse(ymd + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
  const curto = ymd => ymd.slice(8, 10) + '/' + ymd.slice(5, 7);
  const dow = ymd => new Date(ymd + 'T12:00:00Z').getUTCDay();
  const comDia = ymd => NOMES[dow(ymd)] + ', ' + curto(ymd);
  const ler = raw => {
    let c = raw;
    if (typeof c === 'string') { try { c = JSON.parse(c); } catch (e) { c = null; } }
    return c && typeof c === 'object' ? c : null;
  };
  const valido = c => !!c && (c.ativo === true || c.ativo === 1) && RE.test(c.inicio || '') && RE.test(c.fim || '') && c.fim >= c.inicio;
  // Vale até o último dia; depois disso o card volta a ficar em branco
  const vigente = c => valido(c) && c.fim >= hoje();
  const agora = c => vigente(c) && c.inicio <= hoje();

  // Primeiro dia em que a loja abre depois do recesso
  function volta(fim) {
    const temH = horarios && Object.keys(horarios).length;
    for (let i = 1; i <= 7; i++) {
      const d = mais(fim, i);
      if (!temH) return comDia(d);
      const dc = horarios[CHAVES[dow(d)]];
      if (!dc || !(dc.ativo === true || dc.ativo === 1 || dc.ativo === 'true')) continue;
      const jan = (Array.isArray(dc.janelas) && dc.janelas.length ? dc.janelas : [{ abertura: dc.abertura }]).map(j => j.abertura).filter(Boolean).sort();
      return comDia(d) + (jan[0] ? ', às ' + jan[0] : '');
    }
    return '';
  }

  // ── Card em Cardápio público ──────────────────────────────────
  const rot = 'display:block;font-size:11px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.4px;margin-bottom:5px';
  const inp = "width:100%;box-sizing:border-box;background:var(--surface2);border:1px solid var(--border);border-radius:8px;padding:10px 12px;color:var(--text);font-family:'DM Sans',sans-serif;font-size:14px;outline:none";

  function desenhar() {
    const el = $('cp-recesso-corpo');
    if (!el) return;
    const c = vigente(salvo) ? salvo : null;
    const emCurso = agora(c);
    el.innerHTML = `
      ${c ? `<div id="cp-rec-status" style="display:flex;align-items:center;gap:9px;margin-bottom:14px;padding:11px 13px;border-radius:9px;background:rgba(245,158,11,.1);border:1px solid rgba(245,158,11,.3);font-size:12.5px;line-height:1.45;color:var(--text)">
        <span style="flex:none;width:8px;height:8px;border-radius:50%;background:${emCurso ? '#d97706' : '#2563eb'}"></span>
        <span><b>${emCurso ? 'Loja de recesso agora' : 'Recesso programado'}</b>: ${c.inicio === c.fim ? curto(c.inicio) : curto(c.inicio) + ' a ' + curto(c.fim)}</span>
      </div>` : ''}
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin-bottom:12px">
        <div><label for="cp-rec-ini" style="${rot}">Primeiro dia fechado</label><input type="date" id="cp-rec-ini" min="${c && c.inicio < hoje() ? c.inicio : hoje()}" value="${c ? c.inicio : ''}" style="${inp}"></div>
        <div><label for="cp-rec-fim" style="${rot}">Último dia fechado</label><input type="date" id="cp-rec-fim" min="${hoje()}" value="${c ? c.fim : ''}" style="${inp}"></div>
      </div>
      <label for="cp-rec-msg" style="${rot}">Recado para o cliente (opcional)</label>
      <input type="text" id="cp-rec-msg" maxlength="200" placeholder="Ex.: Boas festas! Obrigado por este ano com a gente." value="${esc(c ? c.msg : '')}" style="${inp};margin-bottom:12px">
      <label style="display:flex;align-items:flex-start;gap:10px;cursor:pointer;margin-bottom:12px">
        <input type="checkbox" id="cp-rec-ag" ${c && c.agendar ? 'checked' : ''} style="width:16px;height:16px;margin-top:1px;accent-color:var(--accent);flex:none">
        <span><span style="font-size:12.5px;font-weight:700;color:var(--text)">Aceitar pedido agendado para depois da volta</span><span style="display:block;font-size:11px;color:var(--muted);margin-top:2px;line-height:1.45">Desligado, o cliente vê o cardápio, mas não consegue pedir durante o recesso.</span></span>
      </label>
      <div id="cp-rec-resumo" aria-live="polite" style="display:none;margin-bottom:12px;padding:11px 13px;border-radius:9px;background:var(--surface2);font-size:12.5px;line-height:1.5;color:var(--text)"></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button type="button" id="cp-rec-salvar" class="btn bp" style="flex:1 1 170px;justify-content:center">${c ? 'Salvar alteração' : 'Programar recesso'}</button>
        ${c ? `<button type="button" id="cp-rec-tirar" class="btn bg" style="flex:1 1 130px;justify-content:center">${emCurso ? 'Reabrir agora' : 'Cancelar recesso'}</button>` : ''}
      </div>`;
    ['cp-rec-ini', 'cp-rec-fim', 'cp-rec-msg', 'cp-rec-ag'].forEach(id => $(id).addEventListener('change', () => { mexeu = true; resumo(id); }));
    $('cp-rec-msg').addEventListener('input', () => { mexeu = true; });
    $('cp-rec-salvar').onclick = salvar;
    if ($('cp-rec-tirar')) $('cp-rec-tirar').onclick = () => tirar();
    mexeu = false;
    resumo();
  }

  function resumo(quem) {
    const ini = $('cp-rec-ini'), fim = $('cp-rec-fim'), el = $('cp-rec-resumo');
    if (!ini || !el) return;
    // Mudou o começo para depois do fim: leva o fim junto
    if (quem === 'cp-rec-ini' && ini.value && fim.value && fim.value < ini.value) fim.value = ini.value;
    if (ini.value) fim.min = ini.value > hoje() ? ini.value : hoje();
    const ok = RE.test(ini.value) && RE.test(fim.value) && fim.value >= ini.value;
    el.style.display = ok ? '' : 'none';
    if (!ok) return;
    const n = Math.round((Date.parse(fim.value) - Date.parse(ini.value)) / 864e5) + 1;
    const v = volta(fim.value);
    el.innerHTML = `${n === 1 ? `Fechada na <b>${comDia(ini.value)}</b>` : `Fechada de <b>${comDia(ini.value)}</b> até <b>${comDia(fim.value)}</b> (${n} dias)`}.${v ? ` Volta <b>${v}</b>.` : ''}`
      .replace('Fechada na <b>sábado', 'Fechada no <b>sábado').replace('Fechada na <b>domingo', 'Fechada no <b>domingo');
  }

  // Lê o formulário: { ativo:true, ... } ou { erro }
  function doForm() {
    const ini = $('cp-rec-ini')?.value || '', fim = $('cp-rec-fim')?.value || '';
    if (!RE.test(ini) || !RE.test(fim)) return { erro: 'Recesso: escolha o primeiro e o último dia fechado.' };
    if (fim < ini) return { erro: 'Recesso: o último dia precisa ser igual ou depois do primeiro.' };
    if (fim < hoje()) return { erro: 'Recesso: essas datas já passaram.' };
    return { ativo: true, inicio: ini, fim, msg: ($('cp-rec-msg')?.value || '').trim(), agendar: !!$('cp-rec-ag')?.checked };
  }

  async function gravar(cfg) {
    const { error } = await sb.from('store_config').upsert({ tenant_id: sessao()?.tenant_id, recesso_config: JSON.stringify(cfg) });
    if (error) throw new Error(error.message || 'tente de novo');
    salvo = cfg;
    desenhar(); faixa();
    setTimeout(() => { try { cpRecarregarIframe(); } catch (e) {} }, 600);
  }

  async function salvar() {
    if (salvando) return;
    const c = doForm();
    if (c.erro) { sbToast('err', c.erro.replace('Recesso: ', '').replace(/^./, m => m.toUpperCase())); return; }
    salvando = true;
    try {
      await gravar(c);
      sbToast('ok', agora(c) ? 'Pronto: a loja está de recesso.' : 'Recesso programado: a loja fecha sozinha em ' + curto(c.inicio) + '.');
    } catch (e) { sbToast('err', 'Não salvou: ' + e.message); }
    finally { salvando = false; }
  }

  async function tirar() {
    if (salvando) return;
    const era = agora(salvo);
    if (!confirm(era ? 'Encerrar o recesso e voltar ao horário normal agora?' : 'Cancelar o recesso programado?')) return;
    salvando = true;
    try {
      await gravar({ ativo: false });
      sbToast('ok', era ? 'Recesso encerrado. A loja voltou ao horário normal.' : 'Recesso cancelado.');
    } catch (e) { sbToast('err', 'Não salvou: ' + e.message); }
    finally { salvando = false; }
  }

  // ── Faixa no topo do gestor enquanto a loja está de recesso ───
  function faixa() {
    let el = $('recesso-faixa');
    const app = document.querySelector('.app');
    if (!agora(salvo)) { if (el) { el.remove(); app?.style.removeProperty('top'); } return; }
    if (!el) {
      el = document.createElement('div');
      el.id = 'recesso-faixa';
      el.style.cssText = 'flex:none;display:flex;align-items:center;justify-content:center;gap:6px 14px;flex-wrap:wrap;padding:8px 14px;background:#fde9c4;color:#5c3a05;font-size:13px;line-height:1.35;text-align:center';
      const topo = document.querySelector('nav.topnav');
      if (!topo) return;
      topo.insertAdjacentElement('afterend', el);
    }
    const v = volta(salvo.fim);
    el.innerHTML = `<span><b>Loja de recesso até ${curto(salvo.fim)}.</b> O cardápio não recebe pedidos${salvo.agendar ? ' para agora, só agendados' : ''}.${v ? ` Volta ${v}.` : ''}</span>
      <button type="button" style="border:1px solid #b98a35;background:#fff6e3;color:#5c3a05;border-radius:8px;padding:6px 12px;font:inherit;font-weight:700;cursor:pointer">Reabrir agora</button>`;
    el.querySelector('button').onclick = () => tirar();
    // No celular o painel é fixo logo abaixo do topo: a faixa entra no meio
    el.style.position = ''; app?.style.removeProperty('top');
    if (app && getComputedStyle(app).position === 'fixed') {
      const topo = app.getBoundingClientRect().top;
      Object.assign(el.style, { position: 'fixed', top: topo + 'px', left: '0', right: '0', zIndex: '60' });
      app.style.setProperty('top', (topo + el.offsetHeight) + 'px', 'important');
    }
  }
  window.addEventListener('resize', () => { if ($('recesso-faixa')) faixa(); });

  // ── Aviso de fim de ano: "sua loja vai parar?" ────────────────
  // De 15/12 a 02/01, uma vez por loja. No X não volta mais neste fim de ano.
  // Quem foi configurar e não salvou vê de novo só no dia seguinte.
  const chave = () => { const h = hoje(); return `recesso_aviso:${sessao()?.tenant_id}:${h.slice(5, 7) === '01' ? +h.slice(0, 4) - 1 : h.slice(0, 4)}`; };
  function epoca() { const md = hoje().slice(5); return md >= '12-15' || md <= '01-02'; }
  function podeAvisar() {
    const s = sessao();
    if (!s?.tenant_id || s.role === 'garcom' || !epoca() || vigente(salvo)) return false;
    let v = null; try { v = localStorage.getItem(chave()); } catch (e) {}
    return v !== 'fechou' && v !== hoje();
  }
  function lembrar(v) { try { localStorage.setItem(chave(), v); } catch (e) {} }

  function irParaCard() {
    nav('cardapio-publico');
    let n = 0;
    (function achar() {
      const card = $('cp-recesso-card');
      if (card && card.offsetParent && $('cp-rec-ini')) {
        // Espera o resto da página (logo, banners) assentar antes de rolar
        setTimeout(() => {
          card.scrollIntoView({ behavior: 'smooth', block: 'start' });
          card.style.transition = 'box-shadow .3s';
          card.style.boxShadow = '0 0 0 3px var(--accent)';
          setTimeout(() => { card.style.boxShadow = ''; }, 2600);
        }, 350);
        return;
      }
      if (++n < 40) setTimeout(achar, 200);
    })();
  }

  function abrirAviso() {
    if ($('recesso-popup')) return;
    const ov = document.createElement('div');
    ov.id = 'recesso-popup';
    ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-labelledby', 'recesso-popup-t');
    ov.style.cssText = 'position:fixed;inset:0;z-index:10080;display:flex;align-items:center;justify-content:center;padding:18px;background:rgba(15,23,42,.62)';
    ov.innerHTML = `
      <div style="position:relative;width:min(480px,100%);max-height:92vh;overflow:auto;background:var(--surface);color:var(--text);border-radius:20px;box-shadow:0 28px 90px rgba(2,6,23,.5)">
        <img src="/recesso-cena.svg?v=1" alt="" style="display:block;width:100%;aspect-ratio:600/260;height:auto;border-radius:20px 20px 0 0">
        <button type="button" id="recesso-popup-x" aria-label="Fechar" title="Fechar" style="position:absolute;right:12px;top:12px;width:38px;height:38px;border-radius:50%;border:none;background:rgba(9,20,48,.62);color:#fff;cursor:pointer;display:flex;align-items:center;justify-content:center"><svg width="15" height="15" viewBox="0 0 16 16" fill="none"><path d="M3 3l10 10M13 3L3 13" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button>
        <div style="padding:22px 24px 24px">
          <div id="recesso-popup-t" style="font-size:22px;font-weight:800;line-height:1.22;letter-spacing:-.2px">Sua loja vai parar no fim de ano?</div>
          <div style="font-size:14.5px;line-height:1.55;color:var(--muted);margin-top:10px">Escolha os dias, por exemplo de 28/12 a 03/01. A loja fecha e reabre sozinha, e o cliente que entrar no cardápio ou chamar no WhatsApp fica sabendo quando vocês voltam.</div>
          <button type="button" id="recesso-popup-ir" class="btn bp" style="width:100%;justify-content:center;margin-top:18px;padding:13px 16px;font-size:14.5px">Programar recesso</button>
        </div>
      </div>`;
    document.body.appendChild(ov);
    $('recesso-popup-x').onclick = () => { lembrar('fechou'); ov.remove(); };
    $('recesso-popup-ir').onclick = () => { lembrar(hoje()); ov.remove(); irParaCard(); };
  }

  // Espera a sessão, busca o recesso salvo e só abre o aviso quando não houver
  // outra janela na frente (comunicado do sistema, cobrança)
  async function iniciar() {
    try {
      const { data } = await sb.from('store_config').select('recesso_config,horarios_config').single();
      if (data) { salvo = ler(data.recesso_config); horarios = ler(data.horarios_config) || {}; }
    } catch (e) { return; }
    faixa();
    if (podeAvisar()) setTimeout(function tentar() {
      if (!podeAvisar()) return;
      if (document.querySelector('#admin-ann-popup, #aviso-cobranca-pct') || document.visibilityState === 'hidden') { setTimeout(tentar, 1500); return; }
      abrirAviso();
    }, 3500);
    setInterval(faixa, 60e3); // entra e sai sozinha na virada do dia
  }
  let t = 0;
  (function esperar() {
    if (sessao()?.tenant_id && typeof sb !== 'undefined') { iniciar(); return; }
    if (++t < 1200) setTimeout(esperar, 500);
  })();

  // Chamadas pelo resto do gestor
  window.recessoCarregar = (raw, hs) => { salvo = ler(raw); if (hs) horarios = hs; desenhar(); faixa(); };
  window.recessoPendente = () => (mexeu && ($('cp-rec-ini')?.value || $('cp-rec-fim')?.value) ? doForm() : null);
  window.recessoAtualizou = raw => { salvo = ler(raw); if (!mexeu) desenhar(); faixa(); };
})();
