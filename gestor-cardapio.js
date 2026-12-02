// ── Adiciona valor de kg ao campo de pesos ─────────────
function addKgPeso(ctx, gramas) {
  const el = document.getElementById(`${ctx}-pesos`);
  if (!el) return;
  const atual = el.value.trim();
  const valores = atual ? atual.split(',').map(s => parseInt(s.trim())).filter(n => n > 0) : [];
  if (!valores.includes(gramas)) {
    valores.push(gramas);
    valores.sort((a, b) => a - b);
    el.value = valores.join(', ');
  }
}

// ══════════════════════════════════════════
//  AÇOUGUE — Editor dinâmico de cortes e preparos
// ══════════════════════════════════════════

// Estado das listas por contexto (new / edit) e tipo (cortes / preparos / ocasiao / armazenamento)
const _acListState = {
  'new-cortes':          [],
  'new-preparos':        [],
  'new-ocasiao':         [],
  'new-armazenamento':   [],
  'edit-cortes':         [],
  'edit-preparos':       [],
  'edit-ocasiao':        [],
  'edit-armazenamento':  []
};

// Catálogo de cortes disponíveis para seleção
const _AC_CORTES_CATALOG = [
  { id:'tirinha',    nome:'Tirinha',     icon:null },
  { id:'tiras',      nome:'Tiras',       icon:null },
  { id:'inteiro',    nome:'Inteiro',     icon:null },
  { id:'grelha',     nome:'Grelha',      icon:null },
  { id:'espeto',     nome:'Espeto',      icon:null },
  { id:'peca',       nome:'Peça',        icon:null },
  { id:'moido',      nome:'Moído',       icon:null },
  { id:'moido2x',    nome:'Moído 2x',    icon:null },
  { id:'cubos',      nome:'Cubos',       icon:null },
  { id:'picado',     nome:'Picado',      icon:null },
  { id:'strogonoff', nome:'Strogonoff',  icon:null },
  { id:'bife',       nome:'Bife',        icon:null },
  { id:'bifefino',   nome:'Bife Fino',   icon:null },
  { id:'bifemedio',  nome:'Bife Médio',  icon:null },
  { id:'bifegrosso', nome:'Bife Grosso', icon:null },
  { id:'postas',     nome:'Postas',      icon:null },
];

// Catálogo de preparos com ícones do S3
const _AC_PREPAROS_CATALOG = [
  { id:'churrasco',  nome:'Churrasco',  icon:'/cardapio/img/tags/churrasco.png' },
  { id:'grelhar',    nome:'Grelhar',    icon:'/cardapio/img/tags/grellhar.png' },
  { id:'frigideira', nome:'Frigideira', icon:'/cardapio/img/tags/frigideira.png' },
  { id:'forno',      nome:'Forno',      icon:'/cardapio/img/tags/forno.png' },
  { id:'airfryer',   nome:'Airfryer',   icon:'/cardapio/img/tags/airfryer.png' },
  { id:'panela',     nome:'Panela',     icon:'/cardapio/img/tags/panela.png' },
  { id:'ensopado',   nome:'Ensopado',   icon:'/cardapio/img/tags/ensopado.png' },
  { id:'espeto',     nome:'Espeto',     icon:'/cardapio/img/tags/espeto.png' },
  { id:'defumado',   nome:'Defumado',   icon:'/cardapio/img/tags/smoker.png' },
  { id:'dia_a_dia',  nome:'Dia a dia',  icon:'/cardapio/img/tags/dia_a_dia.png' },
  { id:'resfriado',  nome:'Resfriado',  icon:'/cardapio/img/tags/wind.png' },
];

// Catálogo de tipo de ocasião
const _AC_OCASIAO_CATALOG = [
  { id:'churrasco',       nome:'Churrasco',        icon:'/cardapio/img/ocasiao/churrasco.png' },
  { id:'dia_a_dia',       nome:'Dia a dia',         icon:'/cardapio/img/ocasiao/dia_a_dia.png' },
  { id:'final_semana',    nome:'Final de semana',   icon:'/cardapio/img/ocasiao/final_semana.png' },
  { id:'festas',          nome:'Festas',            icon:'/cardapio/img/ocasiao/festas.png' },
  { id:'especial',        nome:'Ocasião especial',  icon:'/cardapio/img/ocasiao/especial.png' },
  { id:'semana',          nome:'Semana',            icon:'/cardapio/img/ocasiao/semana.png' },
];

// Catálogo de armazenamento
const _AC_ARMAZENAMENTO_CATALOG = [
  { id:'resfriado',        nome:'Resfriado',          icon:'/cardapio/img/tags/wind.png' },
  { id:'congelado',        nome:'Congelado',           icon:null },
  { id:'refrigerado',      nome:'Refrigerado',         icon:null },
  { id:'temp_ambiente',    nome:'Temperatura ambiente', icon:null },
];

// ── Renderiza lista dinâmica ──────────────────────────
function renderAcList(ctx, tipo) {
  const key  = `${ctx}-${tipo}`;
  const list = _acListState[key] || [];
  const el   = document.getElementById(`${ctx}-${tipo}-list`);
  if (!el) return;

  const emojis = { cortes:'_meat', preparos:'_pan', ocasiao:'_target', armazenamento:'_snow' };
  const emojiSvg = { _meat:`<svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M7 17c-2-2-3-5-1.5-8.5S11 3.5 15 5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><circle cx="12" cy="12" r="3" stroke="currentColor" stroke-width="1.4"/></svg>`, _pan:`<svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M3 15h12a2 2 0 0 0 0-4H3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><path d="M15 11V8M19 10h-4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>`, _target:`<svg width="16" height="16" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="8" stroke="currentColor" stroke-width="1.4"/><circle cx="12" cy="12" r="4" stroke="currentColor" stroke-width="1.3"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/></svg>`, _snow:`<svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M12 3v18M3 12h18M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>` };

  if (!list.length) {
    el.innerHTML = `<div style="font-size:11.5px;color:var(--muted);padding:6px 2px;font-style:italic">Nenhum item. Clique em "+ Adicionar" para começar.</div>`;
    return;
  }

  el.innerHTML = list.map((item, idx) => {
    const emoji  = emojis[tipo] || '📌';
    const iconEl = item.icon
      ? `<img src="${item.icon}" style="width:32px;height:32px;object-fit:contain;border-radius:6px;flex-shrink:0;display:block" onerror="this.style.opacity='.2'">`
      : `<div style="width:32px;height:32px;border-radius:6px;background:var(--surface);border:1.5px dashed var(--border);display:flex;align-items:center;justify-content:center;flex-shrink:0;font-size:16px;cursor:pointer" onclick="acIconEdit('${ctx}','${tipo}',${idx})" title="Adicionar ícone">${emojiSvg[emojis[tipo]] || emojiSvg._meat}</div>`;

    // Campo de porções — exclusivo para cortes
    const porcaoEl = tipo === 'cortes'
      ? `<div style="display:flex;align-items:center;gap:4px;flex-shrink:0">
           <label style="font-size:10px;color:var(--muted);white-space:nowrap">Porções:</label>
           <input type="number" min="1" max="99" step="1" placeholder="—"
             value="${item.porcoes || ''}"
             onchange="acPorcaoUpdate('${ctx}',${idx},this.value)"
             onclick="event.stopPropagation()"
             title="Nº de porções para este corte"
             style="width:46px;padding:3px 6px;border:1.5px solid var(--border);border-radius:6px;background:var(--surface);color:var(--text);font-size:12px;font-family:inherit;text-align:center;outline:none"
             onfocus="this.style.borderColor='var(--accent)'" onblur="this.style.borderColor='var(--border)'">
         </div>`
      : '';

    return `<div style="display:flex;align-items:center;gap:8px;padding:7px 10px;background:var(--surface2);border:1px solid var(--border);border-radius:8px">
      <div onclick="acIconEdit('${ctx}','${tipo}',${idx})" title="Editar ícone" style="cursor:pointer;flex-shrink:0;position:relative" onmouseenter="this.querySelector('.icon-edit-hint')&&(this.querySelector('.icon-edit-hint').style.opacity='1')" onmouseleave="this.querySelector('.icon-edit-hint')&&(this.querySelector('.icon-edit-hint').style.opacity='0')">
        ${iconEl}
        <div class="icon-edit-hint" style="position:absolute;inset:0;background:rgba(0,0,0,.55);border-radius:6px;display:flex;align-items:center;justify-content:center;opacity:0;transition:opacity .15s;pointer-events:none">
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none"><path d="M11 2l3 3L5 14H2v-3L11 2z" stroke="#fff" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </div>
      </div>
      <span style="flex:1;font-size:12.5px;font-weight:600">${item.nome}</span>
      ${porcaoEl}
      <div style="display:flex;gap:1px;flex-shrink:0">
        <button type="button" onclick="acIconEdit('${ctx}','${tipo}',${idx})" title="Editar ícone" style="width:28px;height:28px;border:none;background:transparent;cursor:pointer;color:var(--muted);font-size:13px;border-radius:4px;display:flex;align-items:center;justify-content:center">
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none"><path d="M11 2l3 3L5 14H2v-3L11 2z" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </button>
        <button type="button" onclick="acListMove('${ctx}','${tipo}',${idx},-1)" title="Mover para cima" ${idx===0?'disabled':''} style="width:28px;height:28px;border:none;background:transparent;cursor:pointer;color:var(--muted);font-size:13px;border-radius:4px;display:flex;align-items:center;justify-content:center;opacity:${idx===0?.3:1}">↑</button>
        <button type="button" onclick="acListMove('${ctx}','${tipo}',${idx},1)" title="Mover para baixo" ${idx===list.length-1?'disabled':''} style="width:28px;height:28px;border:none;background:transparent;cursor:pointer;color:var(--muted);font-size:13px;border-radius:4px;display:flex;align-items:center;justify-content:center;opacity:${idx===list.length-1?.3:1}">↓</button>
        <button type="button" onclick="acListRemove('${ctx}','${tipo}',${idx})" title="Remover item" style="width:28px;height:28px;border:none;background:transparent;cursor:pointer;color:#ef4444;font-size:14px;border-radius:4px;display:flex;align-items:center;justify-content:center">✕</button>
      </div>
    </div>`;
  }).join('');
}

// ── Remove item da lista ──────────────────────────────
function acListRemove(ctx, tipo, idx) {
  const key = `${ctx}-${tipo}`;
  if (_acListState[key]) { _acListState[key].splice(idx, 1); renderAcList(ctx, tipo); }
}

// ── Move item para cima/baixo ─────────────────────────
function acListMove(ctx, tipo, idx, dir) {
  const key  = `${ctx}-${tipo}`;
  const list = _acListState[key];
  if (!list) return;
  const ni = idx + dir;
  if (ni < 0 || ni >= list.length) return;
  [list[idx], list[ni]] = [list[ni], list[idx]];
  renderAcList(ctx, tipo);
}

// ── Atualiza porções de um corte ─────────────────────
function acPorcaoUpdate(ctx, idx, val) {
  const list = _acListState[`${ctx}-cortes`];
  if (!list || !list[idx]) return;
  const n = parseInt(val);
  list[idx].porcoes = (n > 0) ? n : null;
}

// ── Adiciona item à lista ─────────────────────────────
function acListAdd(ctx, tipo, id, nome, icon) {
  const key = `${ctx}-${tipo}`;
  if (!_acListState[key]) _acListState[key] = [];
  if (_acListState[key].find(i => i.id === id)) {
    document.getElementById('ac-list-picker-modal')?.remove(); return;
  }
  _acListState[key].push({ id, nome, icon: icon || null });
  renderAcList(ctx, tipo);
  document.getElementById('ac-list-picker-modal')?.remove();
}

// ── Adiciona item personalizado ───────────────────────
function acListAddCustom(ctx, tipo) {
  const nameEl = document.getElementById('ac-picker-custom-name');
  const nome = (nameEl?.value || '').trim();
  if (!nome) { sbToast('err', 'Informe o nome'); return; }
  const id = nome.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/\s+/g,'_');
  acListAdd(ctx, tipo, id, nome, null);
  if (nameEl) nameEl.value = '';
}

// ── Editor de ícone de item ───────────────────────────
let _acIconCtx = null, _acIconTipo = null, _acIconIdx = null;

function acIconEdit(ctx, tipo, idx) {
  _acIconCtx  = ctx;
  _acIconTipo = tipo;
  _acIconIdx  = idx;

  const item     = (_acListState[`${ctx}-${tipo}`] || [])[idx];
  if (!item) return;

  const nomes = { cortes:'Corte', preparos:'Preparo', ocasiao:'Ocasião', armazenamento:'Armazenamento' };
  const titulo = `Ícone — ${item.nome}`;

  document.getElementById('ac-icon-editor-modal')?.remove();

  const modal = document.createElement('div');
  modal.id = 'ac-icon-editor-modal';
  modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.82);z-index:10000;display:flex;align-items:flex-end;justify-content:center;backdrop-filter:blur(4px)';
  modal.addEventListener('click', e => { if (e.target === modal) modal.remove(); });

  const currentIcon = item.icon || '';
  const previewHtml = currentIcon
    ? `<img id="ac-icon-preview-img" src="${currentIcon}" style="width:80px;height:80px;object-fit:contain;border-radius:14px;border:2px solid var(--accent)" onerror="this.src='';this.style.display='none';document.getElementById('ac-icon-preview-empty').style.display='flex'">`
    : '';
  const emptyStyle  = currentIcon ? 'display:none' : 'display:flex';

  modal.innerHTML = `
  <div onclick="event.stopPropagation()" style="background:var(--surface);border-radius:20px 20px 0 0;padding:24px 20px 32px;width:100%;max-width:480px">
    <div style="width:36px;height:4px;background:var(--border);border-radius:2px;margin:0 auto 18px"></div>

    <!-- Título -->
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:20px">
      <div>
        <div style="font-size:15px;font-weight:800">${titulo}</div>
        <div style="font-size:11.5px;color:var(--muted);margin-top:2px">Editar ícone do item</div>
      </div>
      <button onclick="document.getElementById('ac-icon-editor-modal').remove()" style="border:none;background:var(--surface2);border-radius:50%;width:32px;height:32px;cursor:pointer;color:var(--text);font-size:16px;display:flex;align-items:center;justify-content:center">✕</button>
    </div>

    <!-- Preview atual -->
    <div style="display:flex;flex-direction:column;align-items:center;gap:8px;margin-bottom:22px">
      <div style="font-size:10.5px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.5px;align-self:flex-start">Ícone atual</div>
      <div style="position:relative;width:80px;height:80px">
        ${previewHtml}
        <div id="ac-icon-preview-empty" style="${emptyStyle};width:80px;height:80px;border-radius:14px;border:2px dashed var(--border);align-items:center;justify-content:center;font-size:32px;color:var(--muted)">📌</div>
      </div>
      ${currentIcon ? `<button onclick="acIconRemove()" style="padding:5px 14px;border:1px solid #ef4444;background:rgba(239,68,68,.08);color:#ef4444;border-radius:8px;cursor:pointer;font-size:12px;font-weight:700;font-family:inherit">
        <svg width="11" height="11" viewBox="0 0 16 16" fill="none" style="display:inline-block;vertical-align:middle;margin-right:4px"><path d="M3 3l10 10M13 3L3 13" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
        Remover ícone
      </button>` : ''}
    </div>

    <!-- Upload de arquivo -->
    <div style="margin-bottom:16px">
      <div style="font-size:10.5px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.5px;margin-bottom:8px">
        <svg width="12" height="12" viewBox="0 0 16 16" fill="none" style="display:inline-block;vertical-align:middle;margin-right:4px"><path d="M8 11V3M4 7l4-4 4 4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M2 13h12" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
        Upload de imagem
      </div>
      <label style="display:flex;align-items:center;gap:10px;padding:12px 14px;background:var(--surface2);border:1.5px dashed var(--border);border-radius:10px;cursor:pointer;transition:border-color .15s" onmouseenter="this.style.borderColor='var(--accent)'" onmouseleave="this.style.borderColor='var(--border)'">
        <svg width="18" height="18" viewBox="0 0 16 16" fill="none"><path d="M8 11V3M4 7l4-4 4 4" stroke="var(--accent)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M2 13h12" stroke="var(--accent)" stroke-width="1.5" stroke-linecap="round"/></svg>
        <div>
          <div style="font-size:13px;font-weight:600;color:var(--text)">Clique para selecionar</div>
          <div style="font-size:11px;color:var(--muted);margin-top:1px">PNG, JPG, SVG, WEBP — recomendado fundo transparente</div>
        </div>
        <input type="file" accept="image/*" style="display:none" onchange="acIconUpload(this)">
      </label>
    </div>

    <!-- Link externo -->
    <div style="margin-bottom:22px">
      <div style="font-size:10.5px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.5px;margin-bottom:8px">
        <svg width="12" height="12" viewBox="0 0 16 16" fill="none" style="display:inline-block;vertical-align:middle;margin-right:4px"><path d="M6.5 9.5a3.5 3.5 0 0 0 5 0l2-2a3.5 3.5 0 0 0-5-5L7 4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><path d="M9.5 6.5a3.5 3.5 0 0 0-5 0l-2 2a3.5 3.5 0 0 0 5 5L9 12" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>
        Ou cole um link de imagem
      </div>
      <div style="display:flex;gap:8px">
        <input id="ac-icon-url-input" type="url" placeholder="https://..." value="${currentIcon}" style="flex:1;padding:10px 12px;background:var(--surface2);border:1.5px solid var(--border);border-radius:10px;color:var(--text);font-size:13px;outline:none;font-family:inherit" oninput="acIconPreviewUrl(this.value)" onfocus="this.style.borderColor='var(--accent)'" onblur="this.style.borderColor='var(--border)'">
        <button onclick="acIconApplyUrl()" style="padding:10px 16px;background:var(--accent);border:none;border-radius:10px;color:#000;font-size:13px;font-weight:700;cursor:pointer;font-family:inherit;white-space:nowrap">Aplicar</button>
      </div>
    </div>

    <!-- Botão confirmar -->
    <button onclick="acIconSave()" style="width:100%;padding:13px;background:var(--accent);border:none;border-radius:12px;color:#000;font-size:14px;font-weight:800;cursor:pointer;font-family:inherit">
      ✓ Salvar ícone
    </button>
  </div>`;

  document.body.appendChild(modal);
}

// Preview ao vivo ao colar URL
function acIconPreviewUrl(url) {
  const img   = document.getElementById('ac-icon-preview-img');
  const empty = document.getElementById('ac-icon-preview-empty');
  if (!url) {
    if (img)   { img.src=''; img.style.display='none'; }
    if (empty) empty.style.display = 'flex';
    return;
  }
  if (!img) {
    // Cria elemento de preview se não existia
    const wrap  = document.querySelector('#ac-icon-editor-modal [style*="position:relative"]');
    if (!wrap) return;
    const newImg = document.createElement('img');
    newImg.id = 'ac-icon-preview-img';
    newImg.style.cssText = 'width:80px;height:80px;object-fit:contain;border-radius:14px;border:2px solid var(--accent)';
    newImg.onerror = () => { newImg.style.display='none'; if(empty) empty.style.display='flex'; };
    wrap.insertBefore(newImg, wrap.firstChild);
  }
  const previewImg = document.getElementById('ac-icon-preview-img');
  if (previewImg) {
    previewImg.src = url;
    previewImg.style.display = 'block';
    if (empty) empty.style.display = 'none';
  }
}

// Aplica URL digitada como preview sem salvar
function acIconApplyUrl() {
  const val = (document.getElementById('ac-icon-url-input')?.value || '').trim();
  if (!val) { sbToast('err', 'Cole um link de imagem válido'); return; }
  acIconPreviewUrl(val);
}

// Upload de arquivo → converte para base64 ou URL objeto e faz preview
function acIconUpload(input) {
  const file = input.files?.[0];
  if (!file) return;
  const maxMB = 2;
  if (file.size > maxMB * 1024 * 1024) { sbToast('err', `Imagem muito grande (máx ${maxMB}MB)`); return; }
  const reader = new FileReader();
  reader.onload = e => {
    const url = e.target.result;
    // Preenche o campo URL com base64 para poder salvar
    const inp = document.getElementById('ac-icon-url-input');
    if (inp) inp.value = url;
    acIconPreviewUrl(url);
  };
  reader.readAsDataURL(file);
}

// Remove ícone atual
function acIconRemove() {
  const key  = `${_acIconCtx}-${_acIconTipo}`;
  const item = (_acListState[key] || [])[_acIconIdx];
  if (!item) return;
  item.icon = null;
  renderAcList(_acIconCtx, _acIconTipo);
  document.getElementById('ac-icon-editor-modal')?.remove();
  sbToast('ok', 'Ícone removido');
}

// Salva o ícone (URL do input ou preview gerado por upload)
async function acIconSave() {
  const url  = (document.getElementById('ac-icon-url-input')?.value || '').trim();
  const key  = `${_acIconCtx}-${_acIconTipo}`;
  const item = (_acListState[key] || [])[_acIconIdx];
  if (!item) return;
  item.icon = url || null;
  renderAcList(_acIconCtx, _acIconTipo);
  document.getElementById('ac-icon-editor-modal')?.remove();
  sbToast('ok', url ? 'Ícone atualizado!' : 'Ícone removido');
}

// ── Abre picker de seleção ────────────────────────────
function acListPick(ctx, tipo) {
  const catalogs = {
    cortes:        _AC_CORTES_CATALOG,
    preparos:      _AC_PREPAROS_CATALOG,
    ocasiao:       _AC_OCASIAO_CATALOG,
    armazenamento: _AC_ARMAZENAMENTO_CATALOG,
  };
  const titulos = {
    cortes:        'Adicionar Corte',
    preparos:      'Adicionar Forma de Preparo',
    ocasiao:       'Adicionar Tipo de Ocasião',
    armazenamento: 'Adicionar Armazenamento',
  };
  const emojis = { cortes:'_meat', preparos:'_pan', ocasiao:'_target', armazenamento:'_snow' };
  const emojiSvg = { _meat:`<svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M7 17c-2-2-3-5-1.5-8.5S11 3.5 15 5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><circle cx="12" cy="12" r="3" stroke="currentColor" stroke-width="1.4"/></svg>`, _pan:`<svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M3 15h12a2 2 0 0 0 0-4H3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><path d="M15 11V8M19 10h-4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>`, _target:`<svg width="16" height="16" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="8" stroke="currentColor" stroke-width="1.4"/><circle cx="12" cy="12" r="4" stroke="currentColor" stroke-width="1.3"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/></svg>`, _snow:`<svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M12 3v18M3 12h18M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>` };
  const catalog  = catalogs[tipo] || [];
  const key      = `${ctx}-${tipo}`;
  const existing = (_acListState[key] || []).map(i => i.id);
  const available= catalog.filter(c => !existing.includes(c.id));

  document.getElementById('ac-list-picker-modal')?.remove();

  const modal = document.createElement('div');
  modal.id = 'ac-list-picker-modal';
  modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.78);z-index:9999;display:flex;align-items:flex-end;justify-content:center;backdrop-filter:blur(3px)';
  modal.addEventListener('click', e => { if (e.target === modal) modal.remove(); });

  const titulo = titulos[tipo] || '+ Adicionar';
  const emoji  = emojis[tipo] || '📌';
  const listaHTML = available.length
    ? available.map(item => {
        const iconEl = item.icon
          ? `<img src="${item.icon}" style="width:30px;height:30px;object-fit:contain;flex-shrink:0">`
          : `<span style="font-size:20px;width:30px;text-align:center;flex-shrink:0">${emojiSvg[emojis[tipo]] || emojiSvg._meat}</span>`;
        return `<button type="button" onclick="acListAdd('${ctx}','${tipo}','${item.id}','${item.nome.replace(/'/g,"\\'")}'${item.icon?`,'${item.icon}'`:''})" style="display:flex;align-items:center;gap:10px;padding:10px 12px;background:var(--surface2);border:1px solid var(--border);border-radius:9px;cursor:pointer;color:var(--text);text-align:left;font-family:inherit;font-size:13px;font-weight:500;transition:all .15s" onmouseenter="this.style.borderColor='var(--accent)'" onmouseleave="this.style.borderColor='var(--border)'">${iconEl}<span>${item.nome}</span></button>`;
      }).join('')
    : `<div style="text-align:center;padding:16px;color:var(--muted);font-size:13px">Todos os itens do catálogo já foram adicionados.</div>`;

  modal.innerHTML = `<div onclick="event.stopPropagation()" style="background:var(--surface);border-radius:20px 20px 0 0;padding:20px;width:100%;max-width:520px;max-height:72vh;display:flex;flex-direction:column">
    <div style="width:36px;height:4px;background:var(--border);border-radius:2px;margin:0 auto 14px"></div>
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">
      <div style="font-size:14px;font-weight:700">${titulo}</div>
      <button type="button" onclick="document.getElementById('ac-list-picker-modal').remove()" style="border:none;background:var(--surface2);border-radius:50%;width:30px;height:30px;cursor:pointer;color:var(--text);font-size:16px;display:flex;align-items:center;justify-content:center">✕</button>
    </div>
    <div style="overflow-y:auto;flex:1;display:flex;flex-direction:column;gap:6px">${listaHTML}</div>
    <div style="margin-top:14px;border-top:1px solid var(--border);padding-top:12px;flex-shrink:0">
      <div style="font-size:10.5px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.5px;margin-bottom:7px">Personalizado</div>
      <div style="display:flex;gap:8px">
        <input id="ac-picker-custom-name" class="form-input" placeholder="Nome personalizado..." style="flex:1;font-size:13px">
        <button type="button" onclick="acListAddCustom('${ctx}','${tipo}')" style="padding:8px 14px;background:var(--accent);border:none;border-radius:8px;color:#000;font-weight:700;cursor:pointer;font-family:inherit;font-size:12.5px;white-space:nowrap">+ Adicionar</button>
      </div>
    </div>
  </div>`;

  document.body.appendChild(modal);
}

// ══════════════════════════════════════════
//  CATÁLOGOS GLOBAIS — Atalhos do gestor
//  Permite adicionar, renomear, editar ícone e excluir
//  itens dos catálogos sem abrir nenhum produto
// ══════════════════════════════════════════

// Referência dinâmica aos catálogos (permite edição em tempo real)
const _AC_CATALOGS = {
  cortes:        _AC_CORTES_CATALOG,
  preparos:      _AC_PREPAROS_CATALOG,
  ocasiao:       _AC_OCASIAO_CATALOG,
  armazenamento: _AC_ARMAZENAMENTO_CATALOG,
};

const _AC_CATALOG_META = {
  cortes:        { label: 'Cortes',            svgIcon: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M7 17c-2-2-3-5-1.5-8.5S11 3.5 15 5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><circle cx="12" cy="12" r="3" stroke="currentColor" stroke-width="1.4"/></svg>`, color: 'rgba(34,197,94,.12)',  border: 'rgba(34,197,94,.3)',  text: '#16a34a' },
  preparos:      { label: 'Formas de Preparo', svgIcon: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M3 15h12a2 2 0 0 0 0-4H3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><path d="M15 11V8M19 10h-4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>`,  color: 'rgba(249,115,22,.10)', border: 'rgba(249,115,22,.3)', text: 'var(--accent)' },
  ocasiao:       { label: 'Tipo de Ocasião',   svgIcon: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="8" stroke="currentColor" stroke-width="1.4"/><circle cx="12" cy="12" r="4" stroke="currentColor" stroke-width="1.3"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/></svg>`,  color: 'rgba(139,92,246,.10)', border: 'rgba(139,92,246,.3)', text: '#7c3aed' },
  armazenamento: { label: 'Armazenamento',     svgIcon: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M12 3v18M3 12h18M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>`, color: 'rgba(14,165,233,.10)', border: 'rgba(14,165,233,.3)', text: '#0284c7' },
};

// ── Carrega catálogos do banco via API ───────────────
async function _acCatalogsLoad() {
  try {
    const tid = window._tenantId || '';
    if (!tid) return;
    const r = await fetch('/api/acougue-catalogs', { headers: { 'x-tenant-id': tid } });
    if (!r.ok) return;
    const d = await r.json();
    if (!d.catalogs || typeof d.catalogs !== 'object') return;
    for (const [tipo, items] of Object.entries(d.catalogs)) {
      if (Array.isArray(items) && _AC_CATALOGS[tipo]) {
        _AC_CATALOGS[tipo].length = 0;
        items.forEach(i => _AC_CATALOGS[tipo].push(i));
      }
    }
  } catch(e) {}
}

// ── Salva catálogos no banco via API ─────────────────
async function _acCatalogsSave() {
  try {
    const tid = window._tenantId || '';
    if (!tid) return;
    const data = {};
    for (const [tipo, arr] of Object.entries(_AC_CATALOGS)) data[tipo] = arr;
    await fetch('/api/acougue-catalogs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-tenant-id': tid },
      body: JSON.stringify(data)
    });
  } catch(e) {}
}

// ── Renderiza os 4 cards de atalho ──────────────────
function renderAcCatalogCards() {
  const wrap = document.getElementById('acougue-catalog-cards');
  if (!wrap) return;
  wrap.innerHTML = Object.entries(_AC_CATALOG_META).map(([tipo, meta]) => {
    const list   = _AC_CATALOGS[tipo] || [];
    const count  = list.length;
    const thumbs = list.slice(0, 4).map(item => {
      if (item.icon) return `<img src="${item.icon}" style="width:24px;height:24px;object-fit:contain;border-radius:5px;flex-shrink:0" onerror="this.style.opacity='.2'">`;
      return `<span style="font-size:16px;width:24px;text-align:center;flex-shrink:0">${meta.svgIcon||''}</span>`;
    }).join('');
    const moreLabel = count > 4 ? `<span style="font-size:10px;color:var(--muted);margin-left:2px">+${count-4}</span>` : '';

    return `<div style="background:${meta.color};border:1.5px solid ${meta.border};border-radius:14px;padding:14px 16px;display:flex;flex-direction:column;gap:10px">
      <!-- Cabeçalho -->
      <div style="display:flex;align-items:center;gap:8px">
        <span style="font-size:20px">${meta.svgIcon||''}</span>
        <div style="flex:1;min-width:0">
          <div style="font-size:12.5px;font-weight:800;color:${meta.text}">${meta.label}</div>
          <div style="font-size:11px;color:var(--muted);margin-top:1px">${count} item${count!==1?'s':''} no catálogo</div>
        </div>
      </div>
      <!-- Thumbs dos itens -->
      <div style="display:flex;align-items:center;gap:4px;min-height:24px">
        ${thumbs || `<span style="font-size:11px;color:var(--muted);font-style:italic">Nenhum item ainda</span>`}
        ${moreLabel}
      </div>
      <!-- Ações -->
      <div style="display:flex;gap:6px">
        <button onclick="openAcCatalogManager('${tipo}')" style="flex:1;display:flex;align-items:center;justify-content:center;gap:5px;padding:7px 10px;background:${meta.color};border:1.5px solid ${meta.border};border-radius:8px;cursor:pointer;font-size:12px;font-weight:700;color:${meta.text};font-family:inherit;transition:all .15s" onmouseenter="this.style.opacity='.75'" onmouseleave="this.style.opacity='1'">
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none"><path d="M11 2l3 3L5 14H2v-3L11 2z" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
          Gerenciar
        </button>
        <button onclick="openAcCatalogAddItem('${tipo}')" style="display:flex;align-items:center;justify-content:center;gap:4px;padding:7px 10px;background:var(--surface);border:1.5px solid ${meta.border};border-radius:8px;cursor:pointer;font-size:12px;font-weight:700;color:${meta.text};font-family:inherit;transition:all .15s" title="Adicionar item ao catálogo" onmouseenter="this.style.opacity='.75'" onmouseleave="this.style.opacity='1'">
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none"><path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
        </button>
      </div>
    </div>`;
  }).join('');
}

// ── Abre o gerenciador completo de um catálogo ──────
function openAcCatalogManager(tipo) {
  const meta = _AC_CATALOG_META[tipo];
  const list = _AC_CATALOGS[tipo] || [];
  document.getElementById('ac-catalog-manager-modal')?.remove();

  const modal = document.createElement('div');
  modal.id = 'ac-catalog-manager-modal';
  modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.82);z-index:9990;display:flex;align-items:flex-end;justify-content:center;backdrop-filter:blur(4px)';
  modal.addEventListener('click', e => { if (e.target === modal) { modal.remove(); renderAcCatalogCards(); } });

  modal.innerHTML = `<div onclick="event.stopPropagation()" style="background:var(--surface);border-radius:20px 20px 0 0;width:100%;max-width:560px;max-height:88vh;display:flex;flex-direction:column">
    <!-- Handle -->
    <div style="padding:12px 20px 0;flex-shrink:0"><div style="width:36px;height:4px;background:var(--border);border-radius:2px;margin:0 auto"></div></div>
    <!-- Header -->
    <div style="padding:16px 20px 14px;border-bottom:1px solid var(--border);flex-shrink:0;display:flex;align-items:center;gap:12px">
      <div style="width:40px;height:40px;border-radius:12px;background:${meta.color};border:1.5px solid ${meta.border};display:flex;align-items:center;justify-content:center;font-size:22px;flex-shrink:0">${meta.svgIcon||''}</div>
      <div style="flex:1">
        <div style="font-size:15px;font-weight:800">${meta.label}</div>
        <div style="font-size:12px;color:var(--muted);margin-top:2px">Gerencie os itens que aparecem no seletor dos produtos</div>
      </div>
      <button onclick="document.getElementById('ac-catalog-manager-modal').remove();renderAcCatalogCards()" style="border:none;background:var(--surface2);border-radius:50%;width:32px;height:32px;cursor:pointer;color:var(--text);font-size:16px;display:flex;align-items:center;justify-content:center;flex-shrink:0">✕</button>
    </div>
    <!-- Lista de itens -->
    <div id="ac-catalog-manager-list" style="overflow-y:auto;flex:1;padding:12px 20px;display:flex;flex-direction:column;gap:6px"></div>
    <!-- Footer: adicionar -->
    <div style="padding:14px 20px;border-top:1px solid var(--border);flex-shrink:0">
      <button onclick="openAcCatalogAddItem('${tipo}')" style="width:100%;display:flex;align-items:center;justify-content:center;gap:8px;padding:12px;background:${meta.color};border:1.5px solid ${meta.border};border-radius:12px;cursor:pointer;font-size:13.5px;font-weight:700;color:${meta.text};font-family:inherit">
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
        Adicionar novo item ao catálogo
      </button>
    </div>
  </div>`;

  document.body.appendChild(modal);
  _renderAcCatalogManagerList(tipo);
}

function _renderAcCatalogManagerList(tipo) {
  const meta = _AC_CATALOG_META[tipo];
  const list = _AC_CATALOGS[tipo] || [];
  const wrap = document.getElementById('ac-catalog-manager-list');
  if (!wrap) return;

  if (!list.length) {
    wrap.innerHTML = `<div style="text-align:center;padding:32px 0;color:var(--muted)">
      <div style="font-size:36px;margin-bottom:10px">${meta.svgIcon||''}</div>
      <div style="font-size:13px">Nenhum item ainda.<br>Adicione o primeiro item abaixo.</div>
    </div>`;
    return;
  }

  wrap.innerHTML = list.map((item, idx) => {
    const iconEl = item.icon
      ? `<img src="${item.icon}" style="width:36px;height:36px;object-fit:contain;border-radius:8px;display:block" onerror="this.style.opacity='.2'">`
      : `<div style="width:36px;height:36px;border-radius:8px;background:var(--surface2);border:1.5px dashed var(--border);display:flex;align-items:center;justify-content:center;font-size:20px">${meta.svgIcon||''}</div>`;

    return `<div style="display:flex;align-items:center;gap:10px;padding:10px 12px;background:var(--surface2);border:1px solid var(--border);border-radius:10px">
      <!-- Ícone clicável -->
      <div onclick="openAcCatalogIconEdit('${tipo}',${idx})" title="Editar ícone" style="cursor:pointer;flex-shrink:0;position:relative;border-radius:8px;overflow:hidden">
        ${iconEl}
        <div style="position:absolute;inset:0;background:rgba(0,0,0,.5);display:flex;align-items:center;justify-content:center;opacity:0;transition:opacity .15s;border-radius:8px" onmouseenter="this.style.opacity='1'" onmouseleave="this.style.opacity='0'">
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none"><path d="M11 2l3 3L5 14H2v-3L11 2z" stroke="#fff" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </div>
      </div>
      <!-- Nome editável inline -->
      <input value="${item.nome}" style="flex:1;background:transparent;border:none;outline:none;font-size:13px;font-weight:600;color:var(--text);font-family:inherit;padding:0;min-width:0"
        onblur="acCatalogRename('${tipo}',${idx},this.value)"
        onkeydown="if(event.key==='Enter')this.blur()"
        title="Clique para renomear">
      <!-- Ações -->
      <div style="display:flex;gap:2px;flex-shrink:0">
        <button onclick="openAcCatalogIconEdit('${tipo}',${idx})" title="Editar ícone" style="width:30px;height:30px;border:none;background:transparent;cursor:pointer;color:var(--muted);border-radius:6px;display:flex;align-items:center;justify-content:center" onmouseenter="this.style.background='var(--surface)'" onmouseleave="this.style.background='transparent'">
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none"><path d="M11 2l3 3L5 14H2v-3L11 2z" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </button>
        <button onclick="acCatalogMoveItem('${tipo}',${idx},-1)" title="Mover para cima" ${idx===0?'disabled style="opacity:.25"':''} style="width:30px;height:30px;border:none;background:transparent;cursor:pointer;color:var(--muted);border-radius:6px;display:flex;align-items:center;justify-content:center;font-size:13px" onmouseenter="this.style.background='var(--surface)'" onmouseleave="this.style.background='transparent'">↑</button>
        <button onclick="acCatalogMoveItem('${tipo}',${idx},1)" title="Mover para baixo" ${idx===list.length-1?'disabled style="opacity:.25"':''} style="width:30px;height:30px;border:none;background:transparent;cursor:pointer;color:var(--muted);border-radius:6px;display:flex;align-items:center;justify-content:center;font-size:13px" onmouseenter="this.style.background='var(--surface)'" onmouseleave="this.style.background='transparent'">↓</button>
        <button onclick="acCatalogDeleteItem('${tipo}',${idx})" title="Excluir" style="width:30px;height:30px;border:none;background:transparent;cursor:pointer;color:#ef4444;border-radius:6px;display:flex;align-items:center;justify-content:center;font-size:15px" onmouseenter="this.style.background='rgba(239,68,68,.08)'" onmouseleave="this.style.background='transparent'">✕</button>
      </div>
    </div>`;
  }).join('');
}

// ── Renomeia item do catálogo ────────────────────────
function acCatalogRename(tipo, idx, novoNome) {
  const nome = (novoNome || '').trim();
  if (!nome) return;
  const item = (_AC_CATALOGS[tipo] || [])[idx];
  if (!item) return;
  item.nome = nome;
  _acCatalogsSave();
}

// ── Move item no catálogo ────────────────────────────
function acCatalogMoveItem(tipo, idx, dir) {
  const list = _AC_CATALOGS[tipo];
  if (!list) return;
  const ni = idx + dir;
  if (ni < 0 || ni >= list.length) return;
  [list[idx], list[ni]] = [list[ni], list[idx]];
  _acCatalogsSave();
  _renderAcCatalogManagerList(tipo);
}

// ── Exclui item do catálogo ──────────────────────────
function acCatalogDeleteItem(tipo, idx) {
  const list = _AC_CATALOGS[tipo];
  if (!list) return;
  const nome = list[idx]?.nome || 'item';
  if (!confirm(`Excluir "${nome}" do catálogo de ${_AC_CATALOG_META[tipo]?.label}?`)) return;
  list.splice(idx, 1);
  _acCatalogsSave().then(() => sbToast('ok', `"${nome}" excluído do catálogo`));
  _renderAcCatalogManagerList(tipo);
  renderAcCatalogCards();
}

// ── Abre formulário para adicionar item ao catálogo ──
function openAcCatalogAddItem(tipo) {
  const meta = _AC_CATALOG_META[tipo];
  document.getElementById('ac-catalog-add-modal')?.remove();

  const modal = document.createElement('div');
  modal.id = 'ac-catalog-add-modal';
  modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.82);z-index:9995;display:flex;align-items:center;justify-content:center;padding:20px;backdrop-filter:blur(4px)';
  modal.addEventListener('click', e => { if (e.target === modal) modal.remove(); });

  modal.innerHTML = `<div onclick="event.stopPropagation()" style="background:var(--surface);border-radius:16px;padding:24px;width:100%;max-width:400px;box-shadow:0 20px 60px rgba(0,0,0,.5)">
    <div style="display:flex;align-items:center;gap:10px;margin-bottom:20px">
      <span style="font-size:22px">${meta.svgIcon||''}</span>
      <div>
        <div style="font-size:14px;font-weight:800">Novo item — ${meta.label}</div>
        <div style="font-size:11.5px;color:var(--muted);margin-top:2px">Será adicionado ao catálogo global</div>
      </div>
    </div>
    <div style="display:flex;flex-direction:column;gap:14px">
      <div>
        <label style="font-size:11px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.4px;display:block;margin-bottom:6px">Nome</label>
        <input id="ac-cat-add-nome" class="form-input" placeholder="Ex: Espetinho, Defumado, Piquenique..." style="width:100%" autofocus>
      </div>
      <div>
        <label style="font-size:11px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.4px;display:block;margin-bottom:6px">Link do ícone <span style="font-weight:400;text-transform:none">(opcional)</span></label>
        <input id="ac-cat-add-icon" class="form-input" type="url" placeholder="https://..." style="width:100%" oninput="acCatAddIconPreview(this.value)">
        <div style="margin-top:8px;display:flex;align-items:center;gap:10px">
          <div id="ac-cat-add-preview" style="width:40px;height:40px;border-radius:8px;border:1.5px dashed var(--border);background:var(--surface2);display:flex;align-items:center;justify-content:center;font-size:22px;flex-shrink:0">${meta.svgIcon||''}</div>
          <label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-size:12px;color:var(--muted);background:var(--surface2);border:1px solid var(--border);border-radius:8px;padding:6px 12px">
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none"><path d="M8 11V3M4 7l4-4 4 4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M2 13h12" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
            Upload
            <input type="file" accept="image/*" style="display:none" onchange="acCatAddIconUpload(this)">
          </label>
        </div>
      </div>
    </div>
    <div style="display:flex;gap:10px;margin-top:22px">
      <button onclick="document.getElementById('ac-catalog-add-modal').remove()" style="flex:1;padding:11px;background:var(--surface2);border:1px solid var(--border);border-radius:10px;color:var(--text);font-size:13px;font-weight:600;cursor:pointer;font-family:inherit">Cancelar</button>
      <button onclick="acCatalogConfirmAdd('${tipo}')" style="flex:1;padding:11px;background:var(--accent);border:none;border-radius:10px;color:#000;font-size:13px;font-weight:800;cursor:pointer;font-family:inherit">
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none" style="display:inline-block;vertical-align:middle;margin-right:5px"><path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
        Adicionar
      </button>
    </div>
  </div>`;

  document.body.appendChild(modal);
  setTimeout(() => document.getElementById('ac-cat-add-nome')?.focus(), 80);
}

// Preview live do ícone no formulário de adição
function acCatAddIconPreview(url) {
  const prev = document.getElementById('ac-cat-add-preview');
  if (!prev) return;
  if (url) {
    prev.innerHTML = `<img src="${url}" style="width:36px;height:36px;object-fit:contain;border-radius:6px" onerror="this.parentElement.textContent='❌'">`;
  } else {
    const tipo = document.getElementById('ac-catalog-add-modal')?.querySelector('button[onclick*="acCatalogConfirmAdd"]')?.getAttribute('onclick')?.match(/'(\w+)'/)?.[1] || '';
    prev.innerHTML = (_AC_CATALOG_META[tipo]?.emoji) || '📌';
    prev.style.fontSize = '22px';
  }
}

// Upload no formulário de adição
function acCatAddIconUpload(input) {
  const file = input.files?.[0];
  if (!file) return;
  if (file.size > 2 * 1024 * 1024) { sbToast('err', 'Máximo 2MB'); return; }
  const reader = new FileReader();
  reader.onload = e => {
    const inp = document.getElementById('ac-cat-add-icon');
    if (inp) inp.value = e.target.result;
    acCatAddIconPreview(e.target.result);
  };
  reader.readAsDataURL(file);
}

// Confirma adição de item ao catálogo
async function acCatalogConfirmAdd(tipo) {
  const nome = (document.getElementById('ac-cat-add-nome')?.value || '').trim();
  if (!nome) { sbToast('err', 'Informe o nome do item'); return; }
  const icon = (document.getElementById('ac-cat-add-icon')?.value || '').trim() || null;
  const id   = nome.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/\s+/g,'_');

  const list = _AC_CATALOGS[tipo];
  if (!list) return;
  if (list.find(i => i.id === id)) { sbToast('err', `"${nome}" já existe no catálogo`); return; }
  list.push({ id, nome, icon });

  sbLoading(true);
  await _acCatalogsSave();
  sbLoading(false);

  document.getElementById('ac-catalog-add-modal')?.remove();
  _renderAcCatalogManagerList(tipo);
  renderAcCatalogCards();
  sbToast('ok', `"${nome}" adicionado ao catálogo!`);
}

// ── Editor de ícone direto pelo gerenciador de catálogo ──
let _acCatalogIconTipo = null, _acCatalogIconIdx = null;

function openAcCatalogIconEdit(tipo, idx) {
  _acCatalogIconTipo = tipo;
  _acCatalogIconIdx  = idx;
  const item = (_AC_CATALOGS[tipo] || [])[idx];
  if (!item) return;
  const meta = _AC_CATALOG_META[tipo];

  document.getElementById('ac-catalog-icon-modal')?.remove();
  const modal = document.createElement('div');
  modal.id = 'ac-catalog-icon-modal';
  modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.88);z-index:9998;display:flex;align-items:flex-end;justify-content:center;backdrop-filter:blur(5px)';
  modal.addEventListener('click', e => { if (e.target === modal) modal.remove(); });

  const currentIcon = item.icon || '';
  const previewSrc  = currentIcon ? `<img id="ac-cat-icon-prev-img" src="${currentIcon}" style="width:80px;height:80px;object-fit:contain;border-radius:14px;border:2px solid var(--accent)" onerror="this.style.opacity='.2'">` : '';
  const emptyStyle  = currentIcon ? 'display:none' : 'display:flex';

  modal.innerHTML = `<div onclick="event.stopPropagation()" style="background:var(--surface);border-radius:20px 20px 0 0;padding:24px 20px 32px;width:100%;max-width:480px">
    <div style="width:36px;height:4px;background:var(--border);border-radius:2px;margin:0 auto 18px"></div>
    <!-- Header -->
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:20px">
      <div>
        <div style="font-size:15px;font-weight:800">${meta.svgIcon||''} Editar ícone</div>
        <div style="font-size:12px;color:var(--muted);margin-top:3px">
          <span style="font-weight:600;color:${meta.text}">${item.nome}</span> — ${meta.label}
        </div>
      </div>
      <button onclick="document.getElementById('ac-catalog-icon-modal').remove()" style="border:none;background:var(--surface2);border-radius:50%;width:32px;height:32px;cursor:pointer;color:var(--text);font-size:16px;display:flex;align-items:center;justify-content:center">✕</button>
    </div>
    <!-- Preview atual -->
    <div style="display:flex;flex-direction:column;align-items:center;gap:10px;margin-bottom:20px">
      <div style="font-size:10.5px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.4px;align-self:flex-start">Ícone atual</div>
      <div style="position:relative;width:80px;height:80px">
        ${previewSrc}
        <div id="ac-cat-icon-prev-empty" style="${emptyStyle};width:80px;height:80px;border-radius:14px;border:2px dashed var(--border);align-items:center;justify-content:center;font-size:34px">${meta.svgIcon||''}</div>
      </div>
      ${currentIcon ? `<button onclick="acCatalogIconRemove()" style="padding:5px 16px;border:1px solid #ef4444;background:rgba(239,68,68,.08);color:#ef4444;border-radius:8px;cursor:pointer;font-size:12px;font-weight:700;font-family:inherit">✕ Remover ícone</button>` : ''}
    </div>
    <!-- Upload -->
    <div style="margin-bottom:14px">
      <div style="font-size:10.5px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.4px;margin-bottom:8px">Upload de imagem</div>
      <label style="display:flex;align-items:center;gap:10px;padding:12px 14px;background:var(--surface2);border:1.5px dashed var(--border);border-radius:10px;cursor:pointer" onmouseenter="this.style.borderColor='var(--accent)'" onmouseleave="this.style.borderColor='var(--border)'">
        <svg width="18" height="18" viewBox="0 0 16 16" fill="none"><path d="M8 11V3M4 7l4-4 4 4" stroke="var(--accent)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M2 13h12" stroke="var(--accent)" stroke-width="1.5" stroke-linecap="round"/></svg>
        <div>
          <div style="font-size:13px;font-weight:600">Clique para selecionar</div>
          <div style="font-size:11px;color:var(--muted)">PNG, JPG, SVG, WEBP (máx 2MB)</div>
        </div>
        <input type="file" accept="image/*" style="display:none" onchange="acCatalogIconUpload(this)">
      </label>
    </div>
    <!-- Link -->
    <div style="margin-bottom:20px">
      <div style="font-size:10.5px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.4px;margin-bottom:8px">Ou cole um link de imagem</div>
      <div style="display:flex;gap:8px">
        <input id="ac-catalog-icon-url" type="url" placeholder="https://..." value="${currentIcon}" style="flex:1;padding:10px 12px;background:var(--surface2);border:1.5px solid var(--border);border-radius:10px;color:var(--text);font-size:13px;outline:none;font-family:inherit" oninput="acCatalogIconPreviewUrl(this.value)" onfocus="this.style.borderColor='var(--accent)'" onblur="this.style.borderColor='var(--border)'">
        <button onclick="acCatalogIconApplyUrl()" style="padding:10px 14px;background:var(--surface2);border:1.5px solid var(--border);border-radius:10px;color:var(--text);font-size:13px;font-weight:600;cursor:pointer;font-family:inherit">Ver</button>
      </div>
    </div>
    <!-- Salvar -->
    <button onclick="acCatalogIconSave()" style="width:100%;padding:13px;background:var(--accent);border:none;border-radius:12px;color:#000;font-size:14px;font-weight:800;cursor:pointer;font-family:inherit">✓ Salvar ícone</button>
  </div>`;

  document.body.appendChild(modal);
}

function acCatalogIconPreviewUrl(url) {
  const img   = document.getElementById('ac-cat-icon-prev-img');
  const empty = document.getElementById('ac-cat-icon-prev-empty');
  if (!url) {
    if (img) img.style.display = 'none';
    if (empty) empty.style.display = 'flex';
    return;
  }
  if (!img) {
    const wrap = document.querySelector('#ac-catalog-icon-modal [style*="position:relative"]');
    if (!wrap) return;
    const newImg = document.createElement('img');
    newImg.id = 'ac-cat-icon-prev-img';
    newImg.style.cssText = 'width:80px;height:80px;object-fit:contain;border-radius:14px;border:2px solid var(--accent)';
    newImg.onerror = () => { newImg.style.display='none'; if(empty) empty.style.display='flex'; };
    wrap.insertBefore(newImg, wrap.firstChild);
  }
  const previewImg = document.getElementById('ac-cat-icon-prev-img');
  if (previewImg) { previewImg.src = url; previewImg.style.display='block'; if(empty) empty.style.display='none'; }
}

function acCatalogIconApplyUrl() {
  const val = (document.getElementById('ac-catalog-icon-url')?.value || '').trim();
  if (!val) { sbToast('err', 'Cole um link válido'); return; }
  acCatalogIconPreviewUrl(val);
}

function acCatalogIconUpload(input) {
  const file = input.files?.[0];
  if (!file) return;
  if (file.size > 2 * 1024 * 1024) { sbToast('err', 'Máximo 2MB'); return; }
  const reader = new FileReader();
  reader.onload = e => {
    const inp = document.getElementById('ac-catalog-icon-url');
    if (inp) inp.value = e.target.result;
    acCatalogIconPreviewUrl(e.target.result);
  };
  reader.readAsDataURL(file);
}

async function acCatalogIconRemove() {
  const list = _AC_CATALOGS[_acCatalogIconTipo];
  const item = list?.[_acCatalogIconIdx];
  if (!item) return;
  item.icon = null;
  sbLoading(true);
  await _acCatalogsSave();
  sbLoading(false);
  _renderAcCatalogManagerList(_acCatalogIconTipo);
  renderAcCatalogCards();
  document.getElementById('ac-catalog-icon-modal')?.remove();
  sbToast('ok', 'Ícone removido');
}

async function acCatalogIconSave() {
  const url  = (document.getElementById('ac-catalog-icon-url')?.value || '').trim();
  const list = _AC_CATALOGS[_acCatalogIconTipo];
  const item = list?.[_acCatalogIconIdx];
  if (!item) return;
  item.icon = url || null;
  sbLoading(true);
  await _acCatalogsSave();
  sbLoading(false);
  _renderAcCatalogManagerList(_acCatalogIconTipo);
  renderAcCatalogCards();
  document.getElementById('ac-catalog-icon-modal')?.remove();
  sbToast('ok', url ? 'Ícone atualizado!' : 'Ícone removido');
}

// ── Detecta segmento do tenant e mostra campos açougue ──
let _gestorSegmento = 'restaurante';
// ── Aplica opções de tipo corretas em ambos os selects ──
function _applySegmentoOptions(segmento) {
  const isAcougue = segmento === 'acougue';

  // Opções por segmento
  const opts = isAcougue
    ? [
        { value: 'normal', label: 'Normal' },
        { value: 'kg',     label: 'Por Kg 🥩' },
        { value: 'kit',    label: 'Kit / Combo 📦' },
      ]
    : [
        { value: 'normal', label: 'Normal' },
        { value: 'pizza',  label: 'Pizza (sabor)' },
        { value: 'kg',     label: 'Por peso (preço do kg) ⚖️' },
      ];

  ['new-item-type', 'edit-item-type'].forEach(id => {
    const sel = document.getElementById(id);
    if (!sel) return;
    const cur = sel.value; // preserva seleção atual
    sel.innerHTML = opts.map(o =>
      `<option value="${o.value}"${cur === o.value ? ' selected' : ''}>${o.label}</option>`
    ).join('');
    // Se a seleção atual não existe mais, vai para 'normal'
    if (!opts.find(o => o.value === cur)) {
      sel.value = 'normal';
      togglePizzaOptions(id === 'new-item-type' ? 'new' : 'edit');
    }
  });
}

async function detectSegmento() {
  // 1. Aplica imediatamente usando cache do sessionStorage (evita flash)
  const cached = sessionStorage.getItem('_ef_segmento');
  if (cached) {
    _gestorSegmento = cached;
    _applySegmentoOptions(cached);
  }

  // 2. Busca da API e atualiza
  try {
    const r = await fetch('/api/tenant-segmento', { headers: { 'x-tenant-id': window._tenantId || (typeof _sessao !== 'undefined' && _sessao?.tenant_id) || '' } });
    if (r.ok) {
      const d = await r.json();
      _gestorSegmento = d.segmento || 'restaurante';
      sessionStorage.setItem('_ef_segmento', _gestorSegmento);
      _applySegmentoOptions(_gestorSegmento);
    }
  } catch {}

  // 3. Painel de catálogos açougue
  const panel = document.getElementById('acougue-catalog-panel');
  if (panel && _gestorSegmento === 'acougue') {
    panel.style.display = '';
    await _acCatalogsLoad();
    renderAcCatalogCards();
  } else if (panel) {
    panel.style.display = 'none';
  }
}

function renderGestor(){
  // Chama detectSegmento uma vez
  if (!renderGestor._segChecked) { renderGestor._segChecked = true; detectSegmento(); }
  try {
    const cl=document.getElementById('cat-list');
    if(!cl) return;
    if(!categories.length){
      cl.innerHTML='<div class="pf-empty"><strong>Nenhuma categoria ainda</strong>Use o botão Nova categoria para começar o cardápio.</div>';
      return;
    }
    // Busca do cabeçalho: mostra só categorias/itens que combinam e abre as categorias sozinha
    const _nb = t => String(t||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
    const _q = _nb(window._gestorBusca).trim();
    let _achou = 0;
    // Filtro "Mais vendidos": só os produtos marcados (de qualquer categoria)
    // e as categorias marcadas inteiras, todas abertas, com o botão de tirar.
    const _soMV = !!window._gestorSoMaisVendidos;
    _mvAtualizarContagem();
    cl.innerHTML=categories.map((cat,idx)=>{
      let catItems=items.filter(i=>i.catKey===cat.name||i.cat===cat.name);
      let aberta = cat.open;
      if (_soMV) {
        if (!cat.promo) catItems = catItems.filter(i => i.destaque);
        if (!cat.promo && !catItems.length) return '';
        aberta = true;
      }
      if (_q) {
        const catBate = _nb(cat.label).includes(_q);
        const filtrados = catItems.filter(i => _nb(i.name).includes(_q));
        if (!catBate && !filtrados.length) return '';
        if (!catBate) catItems = filtrados;
        aberta = true;
      }
      _achou++;
      return `
      ${cat.promo && !_soMV ? '<div class="cat-promo-banner">Categoria inteira em Mais vendidos</div>' : ''}
      <div class="cat-row" draggable="true" data-cat-id="${cat.id}"
           ondragstart="catDragStart(event,${cat.id})"
           ondragover="catDragOver(event)"
           ondrop="catDrop(event,${cat.id})"
           ondragend="catDragEnd(event)">
        <div class="cat-head" onclick="toggleCat(${cat.id})">
          <span class="cat-drag" onmousedown="event.stopPropagation()" title="Arrastar para reordenar">⠿</span>
          <div>
            <div class="cat-name">${cat.label}</div>
            <span class="cat-badge">${catItems.length} ite${catItems.length===1?'m':'ns'}</span>${_visTags(cat.garcomOculto, cat.cardapioOculto, 'Esta categoria')}
          </div>
          <div class="cat-actions">
            <div class="sw"><select onclick="event.stopPropagation()" style="font-size:11.5px;padding:4px 22px 4px 9px" onchange="handleCatAction(${cat.id},this.value,this)"><option value="">Ações</option><option value="edit">Editar</option><option value="duplicate">Duplicar</option><option value="pause">Pausar todos os itens</option><option value="unpause">Despausar todos os itens</option><option value="garcom">Onde aparece</option><option value="delete">Excluir</option></select></div>
            <div class="cat-toggle${aberta?' open':''}"><svg width="12" height="12" viewBox="0 0 16 16" fill="none"><path d="M4 6l4 4 4-4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg></div>
          </div>
        </div>
        ${aberta?`<div class="cat-items">
          ${_soMV && cat.promo ? `<div class="mv-cat-aviso"><span>A categoria inteira está em Mais vendidos, então todos os produtos dela aparecem lá.</span><button type="button" class="mv-tirar" onclick="event.stopPropagation();tirarCategoriaMaisVendidos(${cat.id})">Tirar categoria</button></div>` : ''}
          ${catItems.map(item=>`
            <div class="cat-item-row" data-id="${item.id}" draggable="true" ondragstart="itemDragStart(event,${item.id})" ondragover="itemDragOver(event)" ondrop="itemDrop(event,${item.id})" ondragend="itemDragEnd(event)" onclick="openEditItem(+this.dataset.id)">
              <span class="cat-drag" style="cursor:grab;padding:0 6px 0 2px;opacity:.35;flex-shrink:0;font-size:16px;align-self:center" onmousedown="event.stopPropagation()" title="Arrastar para reordenar">⠿</span>
              <div class="cat-item-thumb">${item.imageUrl
                ? `<img src="${_fotoMini(item.imageUrl, 320)}" style="width:36px;height:36px;object-fit:cover;border-radius:6px;display:block">`
                : `<svg viewBox="0 0 24 24" fill="none" width="18" height="18" style="opacity:.35"><path d="M3 6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6z" stroke="currentColor" stroke-width="1.5"/><path d="M3 16l5-5 3 3 3-4 4 6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="8.5" cy="9.5" r="1.5" fill="currentColor" opacity=".5"/></svg>`
              }</div>
              <div class="cat-item-info" style="flex:1;min-width:0">
                <div class="cat-item-name">${item.name}${item.destaque?' <span class="ptag">mais vendido</span>':(item.promo?' <span class="ptag">promo</span>':'')}${item.itemType==='pizza'?' <span style="font-size:9px;background:rgba(245,158,11,.15);color:var(--accent3);border-radius:4px;padding:1px 4px;font-weight:700;margin-left:2px">🍕</span>':''}${item.itemType==='kg'?' <span style="font-size:9px;background:rgba(34,197,94,.15);color:#16a34a;border-radius:4px;padding:1px 4px;font-weight:700;margin-left:2px">KG</span>':''}</div>
                <div class="cat-item-price">R$ ${item.price.toFixed(2).replace('.',',')}${item.itemType==='kg'?'<span style="font-size:10px;color:var(--muted)">/kg</span>':''}<span class="cip-st"> · ${item.status==='active'?'<span style="color:var(--success)">Disponível</span>':item.status==='esgotado'?'<span style="color:var(--danger)">Esgotado</span>':'<span style="color:var(--accent3)">Pausado</span>'}</span>${_visTags(item.garcomOculto && !cat.garcomOculto, item.cardapioOculto && !cat.cardapioOculto, 'Este produto')}</div>
              </div>
              <div class="cat-item-acts" style="display:flex;gap:4px;flex-shrink:0;align-items:center">
                ${_soMV && item.destaque ? `<button type="button" class="mv-tirar" data-id="${item.id}" onclick="event.stopPropagation();tirarMaisVendido(+this.dataset.id)" title="Tirar este produto de Mais vendidos">Tirar</button>` : ''}
                <button class="btn bg" style="font-size:10.5px;padding:3px 8px" data-id="${item.id}" onclick="event.stopPropagation();duplicateItem(+this.dataset.id)" title="Duplicar item" aria-label="Duplicar item"><svg width="13" height="13" viewBox="0 0 16 16" fill="none"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5" stroke="currentColor" stroke-width="1.4"/><path d="M10.5 3.5v-.5a1 1 0 0 0-1-1H3.5a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1H4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg><span class="cia-lbl">Duplicar</span></button>
                <button class="stbadge-mini ${scClass(item.status)}" data-id="${item.id}" onclick="event.stopPropagation();quickToggleStatus(+this.dataset.id,this)" title="Alterar disponibilidade">${_statusBtnHtml(item.status)}</button>
                <button class="btn bg" style="font-size:10.5px;padding:3px 8px" data-id="${item.id}" onclick="event.stopPropagation();openEditItem(+this.dataset.id)"><svg class="cia-ico" width="13" height="13" viewBox="0 0 16 16" fill="none"><path d="M10.5 2.5l3 3L6 13H3v-3l7.5-7.5z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>Editar</button>
              </div>
            </div>
          `).join('')}
          <div class="cat-add" data-cat="${cat.name.replace(/"/g,'&quot;')}" onclick="openAddItemModal(this.dataset.cat)">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>
            Adicionar item
          </div>
        </div>`:''}
      </div>`;
    }).join('');
    if (_soMV) {
      const aviso = `<div class="mv-faixa"><div><strong>Mostrando só os Mais vendidos</strong><span>Toque em Tirar para o produto sair da faixa Mais vendidos do cardápio e do carrossel do WhatsApp.</span></div><button type="button" class="btn bg" onclick="gestorFiltrarMaisVendidos(false)">Mostrar tudo</button></div>`;
      cl.innerHTML = aviso + (_achou ? cl.innerHTML : '<div class="pf-empty"><strong>Nenhum produto em Mais vendidos</strong>Para colocar um produto aqui, abra o produto em Editar e ligue a opção Mais vendidos.</div>');
    } else if (_q && !_achou) cl.innerHTML = '<div class="pf-empty"><strong>Nada encontrado</strong>Nenhuma categoria ou item combina com a busca.</div>';
  } catch(e) { console.error('renderGestor error:', e); }
}

function gestorBuscar(q){ window._gestorBusca = q || ''; renderGestor(); }

// ── Mais vendidos (antigo "Destaque") ─────────────────────────────────
function gestorFiltrarMaisVendidos(ligar) {
  window._gestorSoMaisVendidos = typeof ligar === 'boolean' ? ligar : !window._gestorSoMaisVendidos;
  const b = document.getElementById('btn-mais-vendidos');
  if (b) b.classList.toggle('on', !!window._gestorSoMaisVendidos);
  renderGestor();
  try { document.getElementById('cat-list')?.scrollIntoView({ block: 'start', behavior: 'smooth' }); } catch (e) {}
}
// Estilo do filtro (vai aqui, e não no gestor.css, para não depender do
// cache do arquivo de estilo e passar por cima do gestor-pro.css)
function _mvCss() {
  if (document.getElementById('mv-css')) return;
  const st = document.createElement('style');
  st.id = 'mv-css';
  st.textContent = `
#btn-mais-vendidos.on{background:var(--accent) !important;color:#fff !important;border-color:var(--accent) !important}
#btn-mais-vendidos #mv-count{display:inline-flex;align-items:center;justify-content:center;min-width:18px;height:18px;padding:0 5px;border-radius:9px;background:var(--accent) !important;color:#fff !important;font-size:10.5px;font-weight:700;line-height:1;margin-left:2px}
#btn-mais-vendidos.on #mv-count{background:#fff !important;color:var(--accent) !important}
#cat-list .mv-faixa{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 14px;margin-bottom:12px;border:1px solid var(--border);border-left:3px solid var(--accent);border-radius:10px;background:var(--s2)}
#cat-list .mv-faixa strong{display:block;font-size:13px;margin-bottom:2px}
#cat-list .mv-faixa span{display:block;font-size:11.5px;color:var(--muted);line-height:1.4}
#cat-list .mv-faixa .btn{flex-shrink:0}
#cat-list .mv-tirar{border:1px solid var(--border);background:var(--s1);color:var(--danger,#dc2626);font-size:10.5px;font-weight:600;padding:3px 9px;border-radius:6px;cursor:pointer;font-family:inherit;line-height:1.4}
#cat-list .mv-tirar:hover{border-color:var(--danger,#dc2626)}
#cat-list .mv-cat-aviso{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 14px;font-size:12px;color:var(--muted);background:var(--s2);border-bottom:1px solid var(--border)}
#cat-list .mv-cat-aviso .mv-tirar{flex-shrink:0}
#cat-list .cat-promo-banner{font-size:11px;font-weight:600;color:var(--accent);margin:0 0 4px 4px}
@media (max-width:560px){#cat-list .mv-faixa{flex-direction:column;align-items:stretch}}
/* Celular: botões do topo do gestor de cardápio 2 por fileira, sem o texto vazar */
@media (max-width:560px){
  #page-gestor .ph > div:last-child > .pf-search{flex:1 1 100% !important;width:100% !important}
  #page-gestor .ph > div:last-child > .btn{flex:1 1 calc(50% - 4px) !important;min-width:0 !important;justify-content:center}
}
`;
  document.head.appendChild(st);
}
function _mvAtualizarContagem() {
  _mvCss();
  const el = document.getElementById('mv-count');
  if (!el) return;
  const n = items.filter(i => i.destaque).length + categories.filter(c => c.promo).length;
  el.textContent = n ? String(n) : '';
  el.style.display = n ? '' : 'none';
}
async function tirarMaisVendido(id) {
  const it = items.find(i => i.id === id);
  if (!it) return;
  const antes = { destaque: it.destaque, promo: it.promo };
  it.destaque = false; it.promo = false;
  renderGestor();
  try {
    const { error } = await sb.from('menu_items').update({ destaque: false, promo: false }).eq('id', id);
    if (error) throw error;
    sbToast('ok', `"${it.name}" saiu de Mais vendidos`);
  } catch (e) {
    Object.assign(it, antes);
    renderGestor();
    if (_isSessaoExpiradaError(e)) _avisarSessaoExpirada();
    else sbToast('err', 'Não consegui tirar: ' + (e?.message || 'tente novamente'));
  }
}
async function tirarCategoriaMaisVendidos(catId) {
  const cat = categories.find(c => c.id === catId);
  if (!cat) return;
  cat.promo = false;
  renderGestor();
  try {
    const { error } = await sb.from('categories').update({ promo: false }).eq('id', catId);
    if (error) throw error;
    sbToast('ok', `A categoria "${cat.label}" saiu de Mais vendidos`);
  } catch (e) {
    cat.promo = true;
    renderGestor();
    if (_isSessaoExpiradaError(e)) _avisarSessaoExpirada();
    else sbToast('err', 'Não consegui tirar: ' + (e?.message || 'tente novamente'));
  }
}

function toggleCat(id){
  const cat=categories.find(c=>c.id===id);
  if(cat) cat.open=!cat.open;
  renderGestor();
}

function _catPrinterRoutes() {
  if (typeof window._getPrintSetoresCategoria === 'function') return window._getPrintSetoresCategoria();
  try {
    const parsed = JSON.parse(localStorage.getItem('printSetoresCategoria') || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch { return {}; }
}

function _catPrinterOptionsHtml(current) {
  const printers = typeof window._printAvailablePrinters === 'function'
    ? window._printAvailablePrinters()
    : [];
  const opts = [`<option value="" ${current ? '' : 'selected'}>Cozinha padrão</option>`];
  printers.forEach(p => {
    const value = String(p.value || '').trim();
    if (!value) return;
    const label = p.label || value;
    opts.push(`<option value="${escapeHtml(value)}" ${value === current ? 'selected' : ''}>${escapeHtml(label)}</option>`);
  });
  return opts.join('');
}

function _catPrinterRouteKeyWithFallback(cat) {
  // Preferência: ID (novo, único de verdade). Se essa loja nunca teve o
  // problema de colisão de nome, o registro antigo por nome ainda existe
  // e continua sendo respeitado aqui — ninguém perde configuração.
  const routes = _catPrinterRoutes();
  const idKey = 'id:' + cat.id;
  if (routes[idKey]) return idKey;
  if (cat.name && routes[cat.name]) return cat.name;
  if (cat.label && routes[cat.label]) return cat.label;
  return idKey; // nada salvo ainda — próxima gravação já vai pro formato novo
}

function _populateCatPrinterSelect(selectId, catKey) {
  const sel = document.getElementById(selectId);
  if (!sel) return;
  const routes = _catPrinterRoutes();
  const current = catKey ? (routes[catKey] || '') : '';
  sel.innerHTML = _catPrinterOptionsHtml(current);
}

// ══════════════════════════════════════════════════════════════════════
//  BANNERS E OFERTAS
//  Banners: ficam salvos (até 15), dá para editar, duplicar, pausar e
//  agendar (começa em tal hora, dura 1h/2h/1 dia...). O cardápio mostra só
//  os que estão ligados e dentro do horário (no máximo 5 girando) — ver
//  _applyPromoBanner em cardapio-core.js.
//  Ofertas programadas: "produto X por R$ Y, de tal hora até tal hora".
//  Ficam em store_config.ofertas_programadas; o SERVIDOR troca o preço no
//  início e devolve no fim (ver _ofertasProcessar em server.js), e o
//  cardápio mostra o selo com o relógio.
//  Toda ação (salvar, duplicar, pausar, excluir) já grava na hora.
// ══════════════════════════════════════════════════════════════════════
const PROMO_BANNER_MAX = 15;
let _promoBanners = [];
let _promoBannerAtivo = false;
let _ofertas = [];
let _boItens = [];          // produtos (com o preço original, se já estiverem em oferta)
let _boAba = 'banners';
let _boEdit = null;          // { tipo:'banner'|'oferta', idx, dados }
let _boTick = null;

const _BO_DURACOES = [
  { k: '1h',  l: '1 hora',          ms: 3600e3 },
  { k: '2h',  l: '2 horas',         ms: 2 * 3600e3 },
  { k: '6h',  l: '6 horas',         ms: 6 * 3600e3 },
  { k: 'dia', l: 'Até o fim do dia' },
  { k: '24h', l: '24 horas',        ms: 24 * 3600e3 },
  { k: '7d',  l: '7 dias',          ms: 7 * 24 * 3600e3 },
  { k: 'sem', l: 'Sem hora para acabar' },
  { k: 'custom', l: 'Escolher data' },
];
const _boUid = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const _boEsc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const _boMoeda = (v) => 'R$ ' + (parseFloat(v) || 0).toFixed(2).replace('.', ',');

// ISO -> valor do <input type="datetime-local"> no fuso do aparelho
function _boDtLocal(iso) {
  if (!iso) return '';
  const d = new Date(iso); if (isNaN(d)) return '';
  const z = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}`;
}
function _boDtTexto(iso) {
  const d = new Date(iso); if (isNaN(d)) return '';
  const hoje = new Date(); const amanha = new Date(Date.now() + 864e5);
  const hora = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === hoje.toDateString()) return 'hoje ' + hora;
  if (d.toDateString() === amanha.toDateString()) return 'amanhã ' + hora;
  return d.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' }).replace('.', '') + ' ' + hora;
}
function _boFalta(iso) {
  const ms = Date.parse(iso) - Date.now();
  if (!(ms > 0)) return '';
  const min = Math.ceil(ms / 60000), h = Math.floor(min / 60);
  if (h >= 48) return 'até ' + _boDtTexto(iso);
  if (h >= 1) return 'termina em ' + h + 'h' + (min % 60 ? ' ' + (min % 60) + 'min' : '');
  return 'termina em ' + min + 'min';
}
// Situação de um banner/oferta agora: no ar, agendado, encerrado ou pausado
function _boSituacao(o) {
  const agora = Date.now();
  if (o.ativo === false) return { cls: 'pausado', txt: 'Pausado' };
  if (o.inicio && Date.parse(o.inicio) > agora) return { cls: 'agendado', txt: 'Começa ' + _boDtTexto(o.inicio) };
  if (o.fim && Date.parse(o.fim) <= agora) return { cls: 'encerrado', txt: 'Encerrado ' + _boDtTexto(o.fim) };
  return { cls: 'noar', txt: 'No ar' + (o.fim ? ' · ' + _boFalta(o.fim) : '') };
}
function _boFimDe(inicioIso, durK, fimCustom) {
  const ini = inicioIso ? new Date(inicioIso) : new Date();
  const d = _BO_DURACOES.find(x => x.k === durK);
  if (!d || durK === 'sem') return '';
  if (durK === 'custom') { const f = fimCustom ? new Date(fimCustom) : null; return f && !isNaN(f) ? f.toISOString() : ''; }
  if (durK === 'dia') { const f = new Date(ini); f.setHours(23, 59, 0, 0); return f.toISOString(); }
  return new Date(ini.getTime() + d.ms).toISOString();
}

// ── Abrir / carregar ──
async function openPromoBannerModal() {
  _boCss();
  openModal('modal-promo-banner');
  _boEdit = null;
  const box = document.getElementById('bo-conteudo');
  if (box) box.innerHTML = '<div class="bo-vazio">Carregando...</div>';
  try {
    const [cfgR, itR] = await Promise.all([
      sb.from('store_config').select('promo_banner_ativo,promo_banners,ofertas_programadas,promo_banner_titulo,promo_banner_destaque,promo_banner_subtitulo,promo_banner_cta_texto,promo_banner_image_url,promo_banner_selo,promo_banner_categoria').single(),
      sb.from('menu_items').select('id,name,price,price_old,image_url,status,hide_price,oferta_id,oferta_preco_original').order('name'),
    ]);
    if (cfgR.error) throw cfgR.error;
    const d = cfgR.data || {};
    _promoBannerAtivo = !!d.promo_banner_ativo && d.promo_banner_ativo !== '0';
    try { const raw = d.promo_banners; _promoBanners = Array.isArray(raw) ? raw : (raw ? JSON.parse(raw) : []); } catch (e) { _promoBanners = []; }
    if (!Array.isArray(_promoBanners)) _promoBanners = [];
    // Banner criado na versão antiga (um só, nos campos promo_banner_*): o
    // cardápio continua mostrando ele, então ele entra na lista para dar
    // para editar. Na primeira gravação passa para o formato novo.
    if (!_promoBanners.length && d.promo_banner_titulo) {
      _promoBanners = [{
        titulo: d.promo_banner_titulo || '', destaque: d.promo_banner_destaque || '',
        subtitulo: d.promo_banner_subtitulo || '', cta_texto: d.promo_banner_cta_texto || '',
        image_url: d.promo_banner_image_url || '', selo: d.promo_banner_selo || '',
        categoria: d.promo_banner_categoria || '', produto_id: null, ativo: true, inicio: '', fim: '',
      }];
    }
    _promoBanners.forEach(b => { if (!b.id) b.id = _boUid('b'); });
    try { const raw = d.ofertas_programadas; _ofertas = Array.isArray(raw) ? raw : (raw ? JSON.parse(raw) : []); } catch (e) { _ofertas = []; }
    if (!Array.isArray(_ofertas)) _ofertas = [];
    _boItens = (itR.data || []).map(x => ({
      id: Number(x.id), name: x.name, image_url: x.image_url, status: x.status, hide_price: !!x.hide_price,
      // preço normal do produto (se ele já está em oferta agora, o preço de antes)
      precoNormal: x.oferta_id && x.oferta_preco_original != null ? parseFloat(x.oferta_preco_original) : (parseFloat(x.price) || 0),
    }));
    boRender();
    clearInterval(_boTick);
    // Enquanto a janela está aberta, atualiza "No ar · termina em..." a cada 30s
    _boTick = setInterval(() => {
      const m = document.getElementById('modal-promo-banner');
      if (!m || getComputedStyle(m).display === 'none') { clearInterval(_boTick); return; }
      if (!_boEdit) boRender();
    }, 30000);
  } catch (e) {
    if (box) box.innerHTML = `<div class="bo-vazio">Não consegui carregar: ${_boEsc(e.message || 'tente de novo')}</div>`;
  }
}
function boTrocarAba(aba) {
  _boAba = aba; _boEdit = null;
  document.querySelectorAll('#modal-promo-banner .bo-aba').forEach(b => b.classList.toggle('on', b.dataset.aba === aba));
  boRender();
}
function boRender() {
  const box = document.getElementById('bo-conteudo');
  if (!box) return;
  if (_boEdit) { box.innerHTML = _boEdit.tipo === 'banner' ? _boFormBanner() : _boFormOferta(); _boPosRender(); return; }
  box.innerHTML = _boAba === 'banners' ? _boListaBanners() : _boListaOfertas();
}
function _boChip(o) { const s = _boSituacao(o); return `<span class="bo-chip ${s.cls}">${_boEsc(s.txt)}</span>`; }
function _boAcoes(tipo, i, o) {
  return `<div class="bo-acoes">
    <button type="button" onclick="boEditar('${tipo}',${i})">Editar</button>
    <button type="button" onclick="boDuplicar('${tipo}',${i})">Duplicar</button>
    <button type="button" onclick="boPausar('${tipo}',${i})">${o.ativo === false ? 'Ativar' : 'Pausar'}</button>
    <button type="button" class="bo-excluir" onclick="boExcluir(this,'${tipo}',${i})">Excluir</button>
  </div>`;
}

// ── Lista de banners ──
function _boListaBanners() {
  const noAr = _promoBanners.filter(b => _boSituacao(b).cls === 'noar').length;
  const linhas = _promoBanners.map((b, i) => `
    <div class="bo-linha">
      <div class="bo-thumb" style="${b.image_url ? `background-image:url('${_boEsc(b.image_url)}')` : ''}">${b.image_url ? '' : '<svg width="18" height="18" viewBox="0 0 16 16" fill="none"><rect x="1.5" y="3" width="13" height="10" rx="1.5" stroke="currentColor" stroke-width="1.3"/><path d="M1.5 10l3.5-3 3 2.5 2.5-2 4 3.5" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>'}</div>
      <div class="bo-info">
        <div class="bo-titulo">${_boEsc(b.titulo || 'Sem título')}${b.destaque ? ' <b>' + _boEsc(b.destaque) + '</b>' : ''}</div>
        ${_boChip(b)}
      </div>
      ${_boAcoes('banner', i, b)}
    </div>`).join('');
  return `
    <label class="bo-mestre">
      <input type="checkbox" ${_promoBannerAtivo ? 'checked' : ''} onchange="boMestre(this.checked)">
      <span><strong>Mostrar banners no cardápio</strong><small>Desligado, nenhum banner aparece, nem os agendados.</small></span>
    </label>
    ${linhas || '<div class="bo-vazio">Nenhum banner salvo ainda.</div>'}
    ${noAr > 5 ? '<div class="bo-aviso">Tem mais de 5 banners no ar ao mesmo tempo: o cardápio mostra só os 5 primeiros.</div>' : ''}
    ${_promoBanners.length < PROMO_BANNER_MAX ? '<button type="button" class="btn bp bo-novo" onclick="boNovo(\'banner\')">+ Novo banner</button>' : `<div class="bo-aviso">Limite de ${PROMO_BANNER_MAX} banners salvos. Exclua um para criar outro.</div>`}`;
}
// ── Lista de ofertas ──
function _boListaOfertas() {
  const linhas = _ofertas.map((o, i) => {
    const it = _boItens.find(x => x.id === Number(o.item_id));
    const normal = it ? it.precoNormal : 0;
    const pct = normal > 0 && o.preco < normal ? Math.round((1 - o.preco / normal) * 100) : 0;
    return `
    <div class="bo-linha">
      <div class="bo-thumb" style="${it?.image_url ? `background-image:url('${_boEsc(it.image_url)}')` : ''}">${it?.image_url ? '' : '<svg width="18" height="18" viewBox="0 0 24 24" fill="none"><path d="M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="7.5" cy="7.5" r="1.5" fill="currentColor"/></svg>'}</div>
      <div class="bo-info">
        <div class="bo-titulo">${_boEsc(it ? it.name : 'Produto apagado')}</div>
        <div class="bo-preco">${normal ? `<s>${_boMoeda(normal)}</s> ` : ''}<b>${_boMoeda(o.preco)}</b>${pct ? ` <span>-${pct}%</span>` : ''}</div>
        ${_boChip(o)}
      </div>
      ${_boAcoes('oferta', i, o)}
    </div>`;
  }).join('');
  return `
    <div class="bo-dica">Só os produtos daqui aparecem na faixa <strong>Promoções</strong> do cardápio. Escolha o produto, o preço e o horário: no começo da oferta o preço muda sozinho no cardápio, no WhatsApp e no garçom, com um selo de relógio mostrando quanto falta, e no fim volta ao preço normal. Para uma promoção sem data para acabar, escolha "Sem hora para acabar".</div>
    ${linhas || '<div class="bo-vazio">Nenhuma oferta programada ainda.</div>'}
    <button type="button" class="btn bp bo-novo" onclick="boNovo('oferta')">+ Nova oferta</button>`;
}

// ── Formulários ──
function _boCamposAgenda(d) {
  const agendar = !!d._agendar;
  return `
    <div class="bo-campo">
      <label class="bo-rotulo">Quando começa</label>
      <div class="bo-seg">
        <button type="button" class="${agendar ? '' : 'on'}" onclick="boSetAgendar(false)">Agora</button>
        <button type="button" class="${agendar ? 'on' : ''}" onclick="boSetAgendar(true)">Agendar</button>
      </div>
      ${agendar ? `<input type="datetime-local" class="form-input" id="bo-inicio" value="${_boDtLocal(d.inicio)}" onchange="boCampo('inicio', this.value ? new Date(this.value).toISOString() : '')">` : ''}
    </div>
    <div class="bo-campo">
      <label class="bo-rotulo">Quanto tempo fica no ar</label>
      <div class="bo-chips">${_BO_DURACOES.map(x => `<button type="button" class="${d._dur === x.k ? 'on' : ''}" onclick="boSetDuracao('${x.k}')">${x.l}</button>`).join('')}</div>
      ${d._dur === 'custom' ? `<input type="datetime-local" class="form-input" id="bo-fim" value="${_boDtLocal(d.fim)}" onchange="boCampo('fim', this.value ? new Date(this.value).toISOString() : '')">` : ''}
      <div class="bo-resumo" id="bo-resumo">${_boResumoAgenda(d)}</div>
    </div>`;
}
function _boResumoAgenda(d) {
  const ini = d._agendar && d.inicio ? d.inicio : null;
  const fim = _boFimDe(ini || new Date().toISOString(), d._dur, d.fim);
  const comeco = ini ? 'Começa ' + _boDtTexto(ini) : 'Começa assim que salvar';
  return comeco + (fim ? ' e termina ' + _boDtTexto(fim) + '.' : ', sem hora para acabar.');
}
function _boFormBanner() {
  const b = _boEdit.dados;
  const cats = (categories || []).map(c => `<option value="cat:${_boEsc(c.name)}" ${!b.produto_id && b.categoria === c.name ? 'selected' : ''}>Categoria: ${_boEsc(c.label || c.name)}</option>`).join('');
  const prods = _boItens.map(it => `<option value="prod:${it.id}" ${Number(b.produto_id) === it.id ? 'selected' : ''}>Produto: ${_boEsc(it.name)}</option>`).join('');
  return `
    <button type="button" class="bo-voltar" onclick="boCancelar()">Voltar para a lista</button>
    <h3 class="bo-h3">${_boEdit.idx < 0 ? 'Novo banner' : 'Editar banner'}</h3>
    <div class="bo-foto">
      <div class="bo-foto-prev" style="${b.image_url ? `background-image:url('${_boEsc(b.image_url)}')` : ''}">${b.image_url ? '' : 'Sem foto'}</div>
      <div>
        <button type="button" class="btn bg" onclick="document.getElementById('bo-foto-in').click()">${b.image_url ? 'Trocar foto' : 'Escolher foto'}</button>
        <input type="file" id="bo-foto-in" accept="image/jpeg,image/jpg,image/png,image/webp" style="display:none" onchange="boFotoBanner(this)">
        <small>Foto deitada fica melhor (ex.: 1200 x 600).</small>
      </div>
    </div>
    <div class="bo-campo"><label class="bo-rotulo">Título</label><input class="form-input" maxlength="40" placeholder="Ex.: Kit" value="${_boEsc(b.titulo)}" oninput="boCampo('titulo', this.value)"></div>
    <div class="bo-campo"><label class="bo-rotulo">Palavra em destaque (opcional)</label><input class="form-input" maxlength="30" placeholder="Ex.: Churrasco" value="${_boEsc(b.destaque)}" oninput="boCampo('destaque', this.value)"></div>
    <div class="bo-campo"><label class="bo-rotulo">Subtítulo (opcional)</label><input class="form-input" maxlength="80" placeholder="Ex.: Só hoje, com 20% de desconto" value="${_boEsc(b.subtitulo)}" oninput="boCampo('subtitulo', this.value)"></div>
    <div class="bo-2col">
      <div class="bo-campo"><label class="bo-rotulo">Texto do botão</label><input class="form-input" maxlength="24" placeholder="Comprar agora" value="${_boEsc(b.cta_texto)}" oninput="boCampo('cta_texto', this.value)"></div>
      <div class="bo-campo"><label class="bo-rotulo">Selo (opcional)</label><input class="form-input" maxlength="24" placeholder="Ex.: Só hoje" value="${_boEsc(b.selo)}" oninput="boCampo('selo', this.value)"></div>
    </div>
    <div class="bo-campo"><label class="bo-rotulo">Ao tocar no banner</label>
      <div class="sw" style="width:100%"><select class="form-input" style="width:100%" onchange="boDestinoBanner(this.value)">
        <option value="">Não abre nada</option>${cats}${prods}
      </select></div>
    </div>
    ${_boCamposAgenda(b)}
    <div class="bo-botoes">
      <button type="button" class="btn bg" onclick="boCancelar()">Cancelar</button>
      <button type="button" class="btn bp" onclick="boSalvarEdicao()">Salvar banner</button>
    </div>`;
}
function _boFormOferta() {
  const o = _boEdit.dados;
  const it = _boItens.find(x => x.id === Number(o.item_id));
  const normal = it ? it.precoNormal : 0;
  const pct = normal > 0 && o.preco > 0 && o.preco < normal ? Math.round((1 - o.preco / normal) * 100) : '';
  return `
    <button type="button" class="bo-voltar" onclick="boCancelar()">Voltar para a lista</button>
    <h3 class="bo-h3">${_boEdit.idx < 0 ? 'Nova oferta' : 'Editar oferta'}</h3>
    <div class="bo-campo">
      <label class="bo-rotulo">Produto</label>
      ${it ? `<div class="bo-prod-escolhido"><div class="bo-thumb" style="${it.image_url ? `background-image:url('${_boEsc(it.image_url)}')` : ''}"></div><div><b>${_boEsc(it.name)}</b><small>Preço normal: ${_boMoeda(normal)}</small></div><button type="button" class="btn bg" onclick="boCampo('item_id', null, true)">Trocar</button></div>`
        : `<input class="form-input" id="bo-busca-prod" placeholder="Busque o produto pelo nome" oninput="boBuscarProduto(this.value)" autocomplete="off"><div class="bo-prod-lista" id="bo-prod-lista">${_boListaProdutos('')}</div>`}
    </div>
    ${it ? `
    <div class="bo-2col">
      <div class="bo-campo"><label class="bo-rotulo">Preço da oferta (R$)</label><input class="form-input" id="bo-preco" type="number" inputmode="decimal" step="0.01" min="0" placeholder="Ex.: 13,90" value="${o.preco || ''}" oninput="boPrecoOferta(this.value)"></div>
      <div class="bo-campo"><label class="bo-rotulo">ou desconto (%)</label><input class="form-input" id="bo-pct" type="number" inputmode="numeric" step="1" min="1" max="95" placeholder="Ex.: 20" value="${pct}" oninput="boPctOferta(this.value)"></div>
    </div>
    <div class="bo-resumo" id="bo-preco-resumo">${_boResumoPreco(o, normal)}</div>
    ${_boCamposAgenda(o)}` : ''}
    <div class="bo-botoes">
      <button type="button" class="btn bg" onclick="boCancelar()">Cancelar</button>
      <button type="button" class="btn bp" onclick="boSalvarEdicao()" ${it ? '' : 'disabled'}>Salvar oferta</button>
    </div>`;
}
function _boResumoPreco(o, normal) {
  if (!(o.preco > 0)) return 'Digite o preço da oferta ou a porcentagem de desconto.';
  if (normal > 0 && o.preco >= normal) return 'O preço da oferta precisa ser menor que o preço normal (' + _boMoeda(normal) + ').';
  return 'No cardápio vai aparecer <s>' + _boMoeda(normal) + '</s> <b>' + _boMoeda(o.preco) + '</b>' + (normal > 0 ? ' (-' + Math.round((1 - o.preco / normal) * 100) + '%)' : '') + ', com o relógio de oferta.';
}
function _boListaProdutos(q) {
  const n = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const qq = n(q).trim();
  const lista = _boItens.filter(it => !it.hide_price && (!qq || n(it.name).includes(qq))).slice(0, 30);
  if (!lista.length) return '<div class="bo-vazio">Nenhum produto encontrado.</div>';
  return lista.map(it => `<button type="button" onclick="boEscolherProduto(${it.id})"><span>${_boEsc(it.name)}</span><small>${_boMoeda(it.precoNormal)}</small></button>`).join('');
}
function boBuscarProduto(q) { const l = document.getElementById('bo-prod-lista'); if (l) l.innerHTML = _boListaProdutos(q); }
function boEscolherProduto(id) { _boEdit.dados.item_id = id; boRender(); setTimeout(() => document.getElementById('bo-preco')?.focus(), 50); }
function boPrecoOferta(v) {
  const o = _boEdit.dados; o.preco = Math.round((parseFloat(String(v).replace(',', '.')) || 0) * 100) / 100;
  const it = _boItens.find(x => x.id === Number(o.item_id)); const normal = it ? it.precoNormal : 0;
  const p = document.getElementById('bo-pct'); if (p) p.value = normal > 0 && o.preco > 0 && o.preco < normal ? Math.round((1 - o.preco / normal) * 100) : '';
  const r = document.getElementById('bo-preco-resumo'); if (r) r.innerHTML = _boResumoPreco(o, normal);
}
function boPctOferta(v) {
  const o = _boEdit.dados; const pct = parseFloat(v) || 0;
  const it = _boItens.find(x => x.id === Number(o.item_id)); const normal = it ? it.precoNormal : 0;
  o.preco = pct > 0 && pct < 100 ? Math.round(normal * (1 - pct / 100) * 100) / 100 : 0;
  const p = document.getElementById('bo-preco'); if (p) p.value = o.preco || '';
  const r = document.getElementById('bo-preco-resumo'); if (r) r.innerHTML = _boResumoPreco(o, normal);
}
function _boPosRender() { /* nada por enquanto */ }

// ── Edição ──
function boNovo(tipo) {
  const base = { id: _boUid(tipo === 'banner' ? 'b' : 'o'), ativo: true, inicio: '', fim: '', _agendar: false, _dur: tipo === 'banner' ? 'sem' : '2h' };
  const dados = tipo === 'banner'
    ? { ...base, titulo: '', destaque: '', subtitulo: '', cta_texto: '', image_url: '', selo: '', categoria: '', produto_id: null }
    : { ...base, item_id: null, preco: 0 };
  _boEdit = { tipo, idx: -1, dados };
  boRender();
}
function boEditar(tipo, i) {
  const src = tipo === 'banner' ? _promoBanners[i] : _ofertas[i];
  if (!src) return;
  const dados = JSON.parse(JSON.stringify(src));
  dados._agendar = !!(src.inicio && Date.parse(src.inicio) > Date.now());
  dados._dur = src.fim ? 'custom' : 'sem';
  _boEdit = { tipo, idx: i, dados };
  boRender();
}
function boCancelar() { _boEdit = null; boRender(); }
function boCampo(k, v, rerender) {
  if (!_boEdit) return;
  _boEdit.dados[k] = v;
  if (rerender) boRender();
  else { const r = document.getElementById('bo-resumo'); if (r) r.textContent = _boResumoAgenda(_boEdit.dados); }
}
function boSetAgendar(sim) {
  const d = _boEdit.dados; d._agendar = sim;
  if (sim && !(d.inicio && Date.parse(d.inicio) > Date.now())) {
    const t = new Date(Date.now() + 864e5); t.setHours(11, 0, 0, 0); d.inicio = t.toISOString(); // sugestão: amanhã 11h
  }
  boRender();
}
function boSetDuracao(k) {
  const d = _boEdit.dados; d._dur = k;
  if (k === 'custom' && !d.fim) d.fim = _boFimDe(d._agendar ? d.inicio : null, '24h');
  boRender();
}
function boDestinoBanner(v) {
  const b = _boEdit.dados;
  b.categoria = v.startsWith('cat:') ? v.slice(4) : '';
  b.produto_id = v.startsWith('prod:') ? Number(v.slice(5)) : null;
}
async function boFotoBanner(input) {
  const file = input.files && input.files[0];
  input.value = '';
  if (!file) return;
  if (file.size > 8 * 1024 * 1024) { sbToast('err', 'Foto muito grande. Use uma de até 8MB.'); return; }
  sbLoading(true);
  try {
    const ext = ({ 'image/png': 'png', 'image/webp': 'webp' })[file.type] || 'jpg';
    const caminho = `banners/${_sessao?.tenant_id || 'loja'}-${Date.now()}.${ext}`;
    const bucket = sb.storage.from('menu-images');
    const { data, error } = await bucket.upload(caminho, file, { upsert: true });
    if (error) throw new Error(error.message || 'falha no envio');
    const url = data?.publicUrl || data?.url || bucket.getPublicUrl(caminho).data.publicUrl;
    if (!url) throw new Error('sem endereço da foto');
    _boEdit.dados.image_url = url;
    boRender();
  } catch (e) {
    sbToast('err', 'Não consegui enviar a foto: ' + (e.message || 'tente de novo'));
  } finally { sbLoading(false); }
}
async function boSalvarEdicao() {
  const { tipo, idx, dados } = _boEdit;
  const d = { ...dados };
  // Horário: "Agora" = começa no momento em que salvou. Editando algo que já
  // está no ar sem mexer na duração (data escolhida ou sem fim), mantém o começo.
  const jaNoAr = idx >= 0 && d.inicio && Date.parse(d.inicio) <= Date.now();
  const inicio = d._agendar && d.inicio ? d.inicio : (jaNoAr && (d._dur === 'custom' || d._dur === 'sem') ? d.inicio : new Date().toISOString());
  if (d._agendar && !(Date.parse(d.inicio) > 0)) { sbToast('err', 'Escolha a data e a hora em que começa.'); return; }
  const fim = _boFimDe(inicio, d._dur, d.fim);
  if (fim && Date.parse(fim) <= Date.parse(inicio)) { sbToast('err', 'A hora de terminar precisa ser depois do começo.'); return; }
  d.inicio = inicio; d.fim = fim;
  delete d._agendar; delete d._dur;
  if (tipo === 'banner') {
    if (!String(d.titulo || '').trim()) { sbToast('err', 'Coloque um título no banner.'); return; }
    if (idx < 0) _promoBanners.unshift(d); else _promoBanners[idx] = d;
    _boEdit = null;
    await _boGravar('banners', idx < 0 ? 'Banner criado' : 'Banner salvo');
  } else {
    const it = _boItens.find(x => x.id === Number(d.item_id));
    if (!it) { sbToast('err', 'Escolha o produto.'); return; }
    if (!(d.preco > 0)) { sbToast('err', 'Coloque o preço da oferta.'); return; }
    if (d.preco >= it.precoNormal) { sbToast('err', 'O preço da oferta precisa ser menor que ' + _boMoeda(it.precoNormal) + '.'); return; }
    // Outra oferta do mesmo produto no mesmo horário?
    const choca = _ofertas.some((o, j) => j !== idx && o.ativo !== false && Number(o.item_id) === it.id
      && (Date.parse(o.inicio || 0) || 0) < (fim ? Date.parse(fim) : Infinity) && (o.fim ? Date.parse(o.fim) : Infinity) > Date.parse(inicio));
    if (choca) { sbToast('err', 'Esse produto já tem outra oferta nesse horário. Pause ou mude a outra primeiro.'); return; }
    d.item_id = it.id;
    if (idx < 0) _ofertas.unshift(d); else _ofertas[idx] = d;
    _boEdit = null;
    await _boGravar('ofertas', idx < 0 ? 'Oferta programada' : 'Oferta salva');
  }
}
function boDuplicar(tipo, i) {
  const lista = tipo === 'banner' ? _promoBanners : _ofertas;
  if (tipo === 'banner' && lista.length >= PROMO_BANNER_MAX) { sbToast('err', `Limite de ${PROMO_BANNER_MAX} banners salvos.`); return; }
  const copia = JSON.parse(JSON.stringify(lista[i]));
  copia.id = _boUid(tipo === 'banner' ? 'b' : 'o');
  // A cópia nasce pausada e já abre para ajustar (data, preço, texto...)
  copia.ativo = false;
  if (tipo === 'banner') copia.titulo = copia.titulo || '';
  lista.splice(i + 1, 0, copia);
  _boGravar(tipo === 'banner' ? 'banners' : 'ofertas', 'Cópia criada (pausada)').then(() => {
    boEditar(tipo, i + 1);
    _boEdit.dados.ativo = true; // ao salvar a edição, a cópia já entra ligada
  });
}
function boPausar(tipo, i) {
  const lista = tipo === 'banner' ? _promoBanners : _ofertas;
  const o = lista[i]; if (!o) return;
  o.ativo = o.ativo === false;
  _boGravar(tipo === 'banner' ? 'banners' : 'ofertas', o.ativo ? 'Ativado' : 'Pausado');
}
function boExcluir(btn, tipo, i) {
  // Dois toques para excluir (sem janela de confirmação, que não funciona no app de computador)
  if (!btn.dataset.armado) {
    btn.dataset.armado = '1'; btn.textContent = 'Toque de novo';
    setTimeout(() => { if (btn.isConnected) { delete btn.dataset.armado; btn.textContent = 'Excluir'; } }, 3000);
    return;
  }
  const lista = tipo === 'banner' ? _promoBanners : _ofertas;
  lista.splice(i, 1);
  _boGravar(tipo === 'banner' ? 'banners' : 'ofertas', 'Excluído');
}
async function boMestre(ligado) {
  _promoBannerAtivo = !!ligado;
  await _boGravar('banners', ligado ? 'Banners ligados no cardápio' : 'Banners desligados no cardápio');
}
async function _boGravar(oque, msg) {
  try {
    const payload = { tenant_id: _sessao?.tenant_id };
    if (oque === 'banners') {
      payload.promo_banner_ativo = _promoBannerAtivo ? 1 : 0;
      payload.promo_banners = JSON.stringify(_promoBanners.map(b => { const c = { ...b }; delete c._agendar; delete c._dur; return c; }));
      // Limpa o banner do formato antigo: agora tudo fica na lista nova (senão
      // um banner excluído daqui voltaria a aparecer no cardápio pelos campos antigos)
      payload.promo_banner_titulo = '';
    } else {
      payload.ofertas_programadas = _ofertas.map(o => ({ id: o.id, item_id: Number(o.item_id), preco: o.preco, inicio: o.inicio || '', fim: o.fim || '', ativo: o.ativo !== false }));
    }
    const { error } = await sb.from('store_config').upsert(payload);
    if (error) throw error;
    if (msg) sbToast('ok', msg);
  } catch (e) {
    sbToast('err', 'Não consegui salvar: ' + (e.message || 'tente de novo'));
  }
  boRender();
}

function _boCss() {
  if (document.getElementById('bo-css')) return;
  const st = document.createElement('style'); st.id = 'bo-css';
  st.textContent = `
#modal-promo-banner .bo-modal{width:520px;max-width:calc(100vw - 24px);max-height:90vh;overflow-y:auto}
#modal-promo-banner h2{margin-bottom:12px}
#modal-promo-banner .bo-abas{display:flex;gap:4px;padding:4px;background:var(--s2);border-radius:10px;margin-bottom:14px}
#modal-promo-banner .bo-aba{flex:1;border:0;background:transparent;color:var(--muted);font:600 13px/1 inherit;padding:10px 8px;border-radius:7px;cursor:pointer;font-family:inherit}
#modal-promo-banner .bo-aba.on{background:var(--s1);color:var(--text);box-shadow:0 1px 3px rgba(0,0,0,.08)}
#modal-promo-banner .bo-mestre{display:flex;align-items:flex-start;gap:10px;padding:11px 12px;background:var(--s2);border:1px solid var(--border);border-radius:10px;margin-bottom:12px;cursor:pointer}
#modal-promo-banner .bo-mestre input{width:17px;height:17px;margin-top:1px;accent-color:var(--accent)}
#modal-promo-banner .bo-mestre strong{display:block;font-size:13px}
#modal-promo-banner .bo-mestre small,.bo-dica{display:block;font-size:11.5px;color:var(--muted);line-height:1.45}
#modal-promo-banner .bo-dica{padding:10px 12px;background:var(--s2);border-radius:10px;margin-bottom:12px}
#modal-promo-banner .bo-linha{display:grid;grid-template-columns:52px 1fr;gap:10px 12px;align-items:center;padding:12px 0;border-bottom:1px solid var(--border)}
#modal-promo-banner .bo-thumb{width:52px;height:52px;border-radius:9px;background:var(--s2) center/cover no-repeat;border:1px solid var(--border);display:flex;align-items:center;justify-content:center;color:var(--muted)}
#modal-promo-banner .bo-info{min-width:0}
#modal-promo-banner .bo-titulo{font-size:13.5px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#modal-promo-banner .bo-titulo b{color:var(--accent)}
#modal-promo-banner .bo-preco{font-size:12.5px;margin:2px 0}
#modal-promo-banner .bo-preco s{color:var(--muted)}
#modal-promo-banner .bo-preco span{color:#15803d !important;font-weight:700}
#modal-promo-banner .bo-chip{display:inline-block;margin-top:4px;font-size:10.5px;font-weight:700;padding:2px 8px;border-radius:999px;background:var(--s2);color:var(--muted)}
#modal-promo-banner .bo-chip.noar{background:color-mix(in srgb,#16a34a 14%,transparent);color:#15803d !important}
#modal-promo-banner .bo-chip.agendado{background:color-mix(in srgb,#2563eb 13%,transparent);color:#1d4ed8 !important}
#modal-promo-banner .bo-chip.encerrado{color:var(--muted) !important}
#modal-promo-banner .bo-chip.pausado{background:color-mix(in srgb,#f59e0b 16%,transparent);color:#b45309 !important}
#modal-promo-banner .bo-acoes{grid-column:1/-1;display:flex;gap:6px;flex-wrap:wrap}
#modal-promo-banner .bo-acoes button{border:1px solid var(--border);background:var(--s1);color:var(--text);font:600 11.5px/1 inherit;font-family:inherit;padding:7px 11px;border-radius:7px;cursor:pointer}
#modal-promo-banner .bo-acoes .bo-excluir{color:var(--danger,#dc2626) !important}
#modal-promo-banner .bo-acoes .bo-excluir[data-armado]{background:var(--danger,#dc2626) !important;color:#fff !important;border-color:transparent !important}
#modal-promo-banner .bo-vazio{font-size:12.5px;color:var(--muted);text-align:center;padding:18px 8px}
#modal-promo-banner .bo-aviso{font-size:11.5px;color:#b45309;background:color-mix(in srgb,#f59e0b 12%,transparent);padding:9px 11px;border-radius:9px;margin-top:10px}
#modal-promo-banner .bo-novo{width:100%;justify-content:center;margin-top:14px}
#modal-promo-banner .bo-voltar{border:0 !important;background:none !important;color:var(--accent) !important;font-size:12.5px !important;font-weight:700 !important;padding:0 !important;margin-bottom:8px;cursor:pointer}
#modal-promo-banner .bo-voltar::before{content:'‹ ';font-size:15px}
#modal-promo-banner .bo-h3{font-size:15px;margin:0 0 12px}
#modal-promo-banner .bo-campo{margin-bottom:12px;min-width:0}
#modal-promo-banner .bo-rotulo{display:block;font-size:11.5px;font-weight:700;color:var(--muted);margin-bottom:6px}
#modal-promo-banner .bo-2col{display:grid;grid-template-columns:1fr 1fr;gap:10px}
#modal-promo-banner .bo-foto{display:flex;gap:12px;align-items:center;margin-bottom:14px}
#modal-promo-banner .bo-foto-prev{width:120px;height:62px;border-radius:9px;background:var(--s2) center/cover no-repeat;border:1px solid var(--border);display:flex;align-items:center;justify-content:center;font-size:11px;color:var(--muted);flex-shrink:0}
#modal-promo-banner .bo-foto small{display:block;font-size:11px;color:var(--muted);margin-top:5px}
#modal-promo-banner .bo-seg{display:inline-flex;gap:4px;padding:3px;background:var(--s2);border-radius:9px;margin-bottom:8px}
#modal-promo-banner .bo-seg button{border:0;background:transparent;color:var(--muted);font:600 12.5px/1 inherit;font-family:inherit;padding:8px 16px;border-radius:7px;cursor:pointer}
#modal-promo-banner .bo-seg button.on{background:var(--s1);color:var(--text);box-shadow:0 1px 3px rgba(0,0,0,.08)}
#modal-promo-banner .bo-chips{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px}
#modal-promo-banner .bo-chips button{border:1px solid var(--border);background:var(--s1);color:var(--text);font:500 12px/1 inherit;font-family:inherit;padding:8px 11px;border-radius:999px;cursor:pointer}
#modal-promo-banner .bo-chips button.on{background:var(--accent);border-color:var(--accent);color:#fff;font-weight:700}
#modal-promo-banner .bo-resumo{font-size:12px;color:var(--text);background:var(--s2);border-radius:9px;padding:9px 11px;line-height:1.45;margin-bottom:12px}
#modal-promo-banner .bo-resumo s{color:var(--muted)}
#modal-promo-banner .bo-prod-lista{max-height:220px;overflow-y:auto;border:1px solid var(--border);border-radius:9px;margin-top:6px}
#modal-promo-banner .bo-prod-lista button{display:flex;justify-content:space-between;gap:10px;width:100%;border:0;border-bottom:1px solid var(--border);background:var(--s1);color:var(--text);font:500 13px/1.3 inherit;font-family:inherit;padding:10px 12px;cursor:pointer;text-align:left}
#modal-promo-banner .bo-prod-lista button:last-child{border-bottom:0}
#modal-promo-banner .bo-prod-lista small{color:var(--muted);white-space:nowrap}
#modal-promo-banner .bo-prod-escolhido{display:flex;align-items:center;gap:10px;padding:9px;border:1px solid var(--border);border-radius:10px}
#modal-promo-banner .bo-prod-escolhido .bo-thumb{width:42px;height:42px}
#modal-promo-banner .bo-prod-escolhido > div:nth-child(2){flex:1;min-width:0}
#modal-promo-banner .bo-prod-escolhido b{display:block;font-size:13px}
#modal-promo-banner .bo-prod-escolhido small{font-size:11.5px;color:var(--muted)}
#modal-promo-banner .bo-botoes{display:flex;gap:8px;margin-top:6px}
#modal-promo-banner .bo-botoes .btn{flex:1;justify-content:center}
@media (max-width:560px){#modal-promo-banner .bo-2col{grid-template-columns:1fr}}
`;
  document.head.appendChild(st);
}

function prepareAddCategoryModal() {
  _populateCatPrinterSelect('cat-printer-input', '');
  _newCatImageFile = null;
  const thumb = document.getElementById('cat-img-thumb');
  const placeholder = document.getElementById('cat-img-placeholder');
  const removeBtn = document.getElementById('cat-img-remove');
  if (thumb) { thumb.src = ''; thumb.style.display = 'none'; }
  if (placeholder) placeholder.style.display = 'block';
  if (removeBtn) removeBtn.style.display = 'none';
}
window.prepareAddCategoryModal = prepareAddCategoryModal;

let _newCatImageFile = null;
function handleAddCatImageSelect(inputEl) {
  const file = inputEl.files && inputEl.files[0];
  if (!file) return;
  _newCatImageFile = file;
  const thumb = document.getElementById('cat-img-thumb');
  const placeholder = document.getElementById('cat-img-placeholder');
  const removeBtn = document.getElementById('cat-img-remove');
  const url = URL.createObjectURL(file);
  if (thumb) { thumb.src = url; thumb.style.display = 'block'; }
  if (placeholder) placeholder.style.display = 'none';
  if (removeBtn) removeBtn.style.display = 'inline-flex';
  inputEl.value = '';
}
function removeAddCatImage() {
  _newCatImageFile = null;
  const thumb = document.getElementById('cat-img-thumb');
  const placeholder = document.getElementById('cat-img-placeholder');
  const removeBtn = document.getElementById('cat-img-remove');
  if (thumb) { thumb.src = ''; thumb.style.display = 'none'; }
  if (placeholder) placeholder.style.display = 'block';
  if (removeBtn) removeBtn.style.display = 'none';
}

let _editCatImageFile = null;
let _editCatImageRemove = false;
function handleEditCatImageSelect(inputEl) {
  const file = inputEl.files && inputEl.files[0];
  if (!file) return;
  _editCatImageFile = file;
  _editCatImageRemove = false;
  const thumb = document.getElementById('edit-cat-img-thumb');
  const placeholder = document.getElementById('edit-cat-img-placeholder');
  const removeBtn = document.getElementById('edit-cat-img-remove');
  const url = URL.createObjectURL(file);
  if (thumb) { thumb.src = url; thumb.style.display = 'block'; }
  if (placeholder) placeholder.style.display = 'none';
  if (removeBtn) removeBtn.style.display = 'inline-flex';
  inputEl.value = '';
}
function removeEditCatImage() {
  _editCatImageFile = null;
  _editCatImageRemove = true;
  const thumb = document.getElementById('edit-cat-img-thumb');
  const placeholder = document.getElementById('edit-cat-img-placeholder');
  const removeBtn = document.getElementById('edit-cat-img-remove');
  if (thumb) { thumb.src = ''; thumb.style.display = 'none'; }
  if (placeholder) placeholder.style.display = 'block';
  if (removeBtn) removeBtn.style.display = 'none';
}

function _saveCatPrinterRoute(catKey, printer) {
  if (!catKey || typeof window.setPrintSetorCategoria !== 'function') return;
  window.setPrintSetorCategoria(catKey, printer || '');
}

function handleCatAction(id, action, selectEl) {
  if (!action) return;
  if (selectEl) selectEl.value = ''; // sempre volta pro "Ações ▾", nunca fica travado num rótulo antigo
  if (action === 'edit') {
    const cat = categories.find(c => c.id === id);
    if (!cat) return;
    document.getElementById('edit-cat-id').value   = id;
    document.getElementById('edit-cat-name').value = cat.label;
    document.getElementById('edit-cat-type').value = cat.type || 'Itens principais';
    const _promoChk = document.getElementById('edit-cat-promo');
    if (_promoChk) _promoChk.checked = !!cat.promo;
    _populateCatPrinterSelect('edit-cat-printer', _catPrinterRouteKeyWithFallback(cat));
    _editCatImageFile = null;
    _editCatImageRemove = false;
    const thumb = document.getElementById('edit-cat-img-thumb');
    const placeholder = document.getElementById('edit-cat-img-placeholder');
    const removeBtn = document.getElementById('edit-cat-img-remove');
    if (cat.imageUrl) {
      if (thumb) { thumb.src = cat.imageUrl; thumb.style.display = 'block'; }
      if (placeholder) placeholder.style.display = 'none';
      if (removeBtn) removeBtn.style.display = 'inline-flex';
    } else {
      if (thumb) { thumb.src = ''; thumb.style.display = 'none'; }
      if (placeholder) placeholder.style.display = 'block';
      if (removeBtn) removeBtn.style.display = 'none';
    }
    openModal('modal-edit-cat');
  } else if (action === 'duplicate') {
    duplicateCategory(id);
  } else if (action === 'delete') {
    deleteCatById(id);
  } else if (action === 'pause' || action === 'unpause') {
    // (antes "cat" não existia aqui e o botão dava erro sem fazer nada)
    const cat = categories.find(c => c.id === id);
    if (cat) _pausarTodosItensCategoria(cat, action === 'pause');
  } else if (action === 'garcom') {
    abrirVisibilidadeGarcom(id);
  }
}

// Pausa (ou despausa) todos os itens de uma categoria de uma vez.
// Antes esse botão só mostrava "Categoria pausada!" sem alterar nada —
// agora atualiza cada item de verdade e só confirma sucesso depois de
// checar se a gravação realmente aconteceu (mesmo cuidado de sempre com
// sessão expirada: erro 4xx não lança exceção, precisa checar {error}).
async function _pausarTodosItensCategoria(cat, pausar) {
  const alvo = items.filter(i => i.catKey === cat.name || i.cat === cat.name);
  if (!alvo.length) { sbToast('err', 'Nenhum item encontrado nessa categoria'); return; }
  const novoStatus = pausar ? 'pausado' : 'active';
  // Ao despausar, só mexe em quem estava pausado — não sobrescreve quem
  // já estava "esgotado" de propósito.
  const alvoFiltrado = pausar ? alvo : alvo.filter(i => i.status === 'pausado');
  if (!alvoFiltrado.length) { sbToast('ok', 'Nenhum item pausado nessa categoria'); return; }
  const statusAnteriores = alvoFiltrado.map(i => i.status);
  alvoFiltrado.forEach(i => { i.status = novoStatus; });
  renderGestor();
  sbLoading(true);
  const results = await Promise.all(alvoFiltrado.map(i => sb.from('menu_items').update({ status: novoStatus }).eq('id', i.id)));
  sbLoading(false);
  const falhou = results.find(r => r?.error);
  if (falhou) {
    // Reverte só os que realmente falharam seria ideal, mas como o
    // Promise.all não diz qual item corresponde a qual erro nessa forma
    // simples, reverte todos pra evitar mostrar um estado que não bate
    // com o banco — mais seguro do que arriscar inconsistência.
    alvoFiltrado.forEach((i, idx) => { i.status = statusAnteriores[idx]; });
    renderGestor();
    if (_isSessaoExpiradaError(falhou.error)) _avisarSessaoExpirada();
    else sbToast('err', 'Erro ao ' + (pausar?'pausar':'despausar') + ' categoria: ' + (falhou.error.message || 'tente novamente'));
    return;
  }
  sbToast('ok', `${alvoFiltrado.length} item(ns) ${pausar?'pausado(s)':'reativado(s)'}!`);
}

// ── Duplicar categoria (cria cópia com todos os itens) ────
async function duplicateCategory(id) {
  const cat = categories.find(c => c.id === id);
  if (!cat) return;
  const novoLabel = cat.label + ' (cópia)';
  const novoName  = cat.name + '_copia_' + Date.now().toString().slice(-4);
  sbLoading(true);
  try {
    // 1. Cria nova categoria
    const { data: newCat, error: catErr } = await sb.from('categories').insert({
      name:       novoName,
      label:      novoLabel,
      type:       cat.type  || 'Itens principais',
      promo:      false,
      image_url:  cat.imageUrl || null,
      sort_order: categories.length + 1
    }).select().single();
    if (catErr || !newCat) throw new Error(catErr?.message || 'Erro ao criar categoria');

    categories.push({ id: newCat.id, name: newCat.name, label: newCat.label, type: newCat.type, promo: false, imageUrl: newCat.image_url || null, open: false });

    // 2. Duplica todos os itens desta categoria
    const catItems = items.filter(i => i.catKey === cat.name || i.cat === cat.name);
    let itensCriados = 0;
    for (const it of catItems) {
      if (!_sessao?.tenant_id) { sbToast('err', 'Sessão sem tenant'); break; }
      const { data: newItem, error: itemErr } = await sb.from('menu_items').insert({
        tenant_id:    _sessao.tenant_id,
        emoji:        it.emoji        || '🍽️',
        name:         it.name,
        description:  it.desc         || '',
        price:        it.price        || 0,
        price_old:    it.priceOld     || null,
        price_mesa:   it.priceMesa    || null,
        cat:          newCat.label,
        cat_key:      newCat.name,
        item_type:    it.itemType     || 'normal',
        allow_half:   it.allowHalf    || false,
        max_flavors:  it.maxFlavors   || 1,
        promo:        it.promo        || false,
        destaque:     it.destaque     || false,
        status:       it.status       || 'active',
        days:         it.days         || [1,1,1,1,1,1,1],
        ingredients:  it.ingredients  || [],
        custom_groups: it.customGroups || [],
        image_url:    it.imageUrl     || null
      }).select().single();
      if (!itemErr && newItem) { items.push(mapItem(newItem)); itensCriados++; }
    }

    renderGestor(); renderTable(); populateCatSelects();
    sbToast('ok', `"${novoLabel}" criada com ${itensCriados} item(s) duplicado(s)!`);
  } catch(e) {
    sbToast('err', 'Erro ao duplicar categoria: ' + e.message);
  } finally {
    sbLoading(false);
  }
}

// ── Duplicar item ─────────────────────────────────────────
async function duplicateItem(id) {
  const it = items.find(i => i.id === id);
  if (!it) return;
  sbLoading(true);
  try {
    if (!_sessao?.tenant_id) { sbLoading(false); sbToast('err', 'Sessão sem tenant'); return; }
    const { data: newItem, error } = await sb.from('menu_items').insert({
      tenant_id:    _sessao.tenant_id,
      emoji:        it.emoji        || '🍽️',
      name:         it.name + ' (cópia)',
      description:  it.desc         || '',
      price:        it.price        || 0,
      price_old:    it.priceOld     || null,
      price_mesa:   it.priceMesa    || null,
      cat:          it.cat,
      cat_key:      it.catKey,
      item_type:    it.itemType     || 'normal',
      allow_half:   it.allowHalf    || false,
      max_flavors:  it.maxFlavors   || 1,
      promo:        false,
      destaque:     false,
      status:       'active',
      days:         it.days         || [1,1,1,1,1,1,1],
      ingredients:  it.ingredients  || [],
      custom_groups: it.customGroups || [],
      image_url:    it.imageUrl     || null
    }).select().single();
    if (error || !newItem) throw new Error(error?.message || 'Resposta inválida');
    items.push(mapItem(newItem));
    renderGestor(); renderTable();
    sbToast('ok', `"${it.name}" duplicado!`);
  } catch(e) {
    sbToast('err', 'Erro ao duplicar item: ' + e.message);
  } finally {
    sbLoading(false);
  }
}

async function saveEditCategory() {
  const id   = parseInt(document.getElementById('edit-cat-id').value);
  const name = document.getElementById('edit-cat-name').value.trim();
  const type = document.getElementById('edit-cat-type').value;
  const printer = document.getElementById('edit-cat-printer')?.value || '';
  const promo = document.getElementById('edit-cat-promo')?.checked || false;
  if (!name) { sbToast('err','Informe o nome'); return; }
  sbLoading(true);
  // Só atualiza 'label', 'type' e 'promo' — nunca muda 'name' (chave interna usada pelo catKey dos itens)
  const { error } = await sb.from('categories').update({
    label: name, type, promo
  }).eq('id', id);
  if (error) { sbLoading(false); sbToast('err','Erro ao salvar'); return; }
  const cat = categories.find(c => c.id === id);
  if (cat) { cat.label = name; cat.type = type; cat.promo = promo; }
  if (cat) _saveCatPrinterRoute('id:' + cat.id, printer);

  // Imagem: nova imagem selecionada, remoção pedida, ou nada muda
  if (_editCatImageFile) {
    try {
      const url = await uploadCategoryImage(_editCatImageFile, id);
      await sb.from('categories').update({ image_url: url }).eq('id', id);
      if (cat) cat.imageUrl = url;
    } catch (e) { sbToast('err', 'Categoria salva, mas erro ao enviar imagem: ' + (e.message || '')); }
  } else if (_editCatImageRemove) {
    try {
      await sb.from('categories').update({ image_url: null }).eq('id', id);
      if (cat) cat.imageUrl = null;
    } catch (e) { sbToast('err', 'Categoria salva, mas erro ao remover imagem'); }
  }
  _editCatImageFile = null;
  _editCatImageRemove = false;

  sbLoading(false);
  closeModal('modal-edit-cat');
  renderGestor();
  populateCatSelects();
  sbToast('ok', 'Categoria atualizada!');
}

async function deleteCatById(id) {
  const catId = id || parseInt(document.getElementById('edit-cat-id').value);
  const cat = categories.find(c => c.id === catId);
  if (!cat) return;

  // Itens ficam ligados à categoria pelo NOME (cat_key/cat), não por um id
  // fixo — então se a categoria for excluída e os itens não, eles continuam
  // existindo soltos com esse nome antigo, e qualquer tela que remonta a
  // lista de categorias a partir dos itens (Novo Pedido, Setores por
  // Categoria) faz essa categoria "reaparecer" como fantasma.
  const catItems = items.filter(i => i.catKey === cat.name || i.cat === cat.name);

  let apagarItensTambem = false;
  if (catItems.length) {
    if (!await showConfirmDialog(
      'Excluir categoria?',
      `Esta categoria tem ${catItems.length} item(ns) cadastrado(s).`
    )) return;
    apagarItensTambem = await showConfirmDialog(
      'Excluir os itens junto?',
      `Se sim, os ${catItems.length} item(ns) desta categoria serao apagados permanentemente (sem volta). Se nao, eles continuam no cardapio soltos, sem categoria — e podem reaparecer em telas como "Novo pedido" e "Setores por categoria" ate serem excluidos manualmente.`
    );
  } else {
    if (!await showConfirmDialog('Excluir categoria?', 'Esta categoria nao tem itens.')) return;
  }

  sbLoading(true);

  if (apagarItensTambem && catItems.length) {
    const { error: itemsErr } = await sb.from('menu_items').delete().in('id', catItems.map(i => i.id));
    if (itemsErr) {
      sbLoading(false);
      console.error('[deleteCatById] itens', itemsErr);
      sbToast('err', 'Erro ao excluir itens: ' + (itemsErr.message || 'servidor indisponivel'));
      return;
    }
    items = items.filter(i => !catItems.some(ci => ci.id === i.id));
  }

  const { error } = await sb.from('categories').delete().eq('id', catId);
  sbLoading(false);
  if (error) {
    console.error('[deleteCatById]', error);
    const detalhe = error.message || error.details || error.hint || error.code || 'motivo desconhecido';
    sbToast('err', 'Erro ao excluir: ' + detalhe);
    return;
  }
  if (cat) _saveCatPrinterRoute('id:' + cat.id, '');
  categories = categories.filter(c => c.id !== catId);
  closeModal('modal-edit-cat');
  renderGestor();
  populateCatSelects();
  sbToast('ok', apagarItensTambem ? 'Categoria e itens excluidos!' : 'Categoria excluida!');
}

async function addCategory() {
  const nameEl = document.getElementById('cat-name-input');
  const typeEl = document.getElementById('cat-type-input');
  const printerEl = document.getElementById('cat-printer-input');
  const name   = nameEl ? nameEl.value.trim() : '';
  const type   = typeEl ? typeEl.value : 'Itens principais';
  const printer = printerEl ? printerEl.value : '';

  console.log('[ADD-CAT] chamado | nome:', name, '| tipo:', type);

  if (!name) { sbToast('err', 'Informe o nome da categoria'); return; }

  const novoSlug = name.toLowerCase().replace(/\s+/g, '_');
  const duplicada = categories.find(c => c.name.toLowerCase() === novoSlug || c.label.toLowerCase() === name.toLowerCase());
  if (duplicada) { sbToast('err', `Já existe uma categoria chamada "${name}" (ou com nome interno igual) — escolha um nome diferente`); return; }

  const payload = {
    name:       novoSlug,
    label:      name,
    type:       type || 'Itens principais',
    promo:      false,
    sort_order: categories.length + 1
  };
  console.log('[ADD-CAT] payload:', payload);

  sbLoading(true);
  const { data, error } = await sb.from('categories').insert(payload).select().single();
  sbLoading(false);

  console.log('[ADD-CAT] resposta | data:', data, '| error:', error);

  if (error || !data) {
    sbToast('err', 'Erro ao criar categoria: ' + (error?.message || 'resposta inválida'));
    console.error('[ADD-CAT] ❌', error);
    return;
  }

  console.log('[ADD-CAT] ✅ categoria criada id:', data.id);
  const novaCategoria = {
    id:    data.id,
    name:  data.name,
    label: data.label || name,
    type:  data.type  || type,
    promo: false,
    imageUrl: null,
    open:  false
  };
  categories.push(novaCategoria);
  if (printer) _saveCatPrinterRoute('id:' + data.id, printer);

  // Se uma imagem foi escolhida, faz o upload agora que já existe um ID real
  if (_newCatImageFile) {
    try {
      const url = await uploadCategoryImage(_newCatImageFile, data.id);
      await sb.from('categories').update({ image_url: url }).eq('id', data.id);
      novaCategoria.imageUrl = url;
    } catch (e) { sbToast('err', 'Categoria criada, mas erro ao enviar imagem: ' + (e.message || '')); }
    _newCatImageFile = null;
  }

  closeModal('modal-add-cat');
  if (nameEl) nameEl.value = '';
  if (printerEl) printerEl.value = '';
  renderGestor();
  populateCatSelects();
  sbToast('ok', `Categoria "${name}" criada!`);
}

function handleGestorAction(val){
  document.getElementById('gestor-actions').value='';
  if(val==='pdv') nav('pdv');
  else if(val==='edicao') nav('edicao');
  else if(val==='imagens') nav('imagens');
}

// ─────────────────────────────────────────
// TABLE — EDIÇÃO EM MASSA
// ─────────────────────────────────────────
function scLabel(s){return s==='active'?'Disponível':s==='esgotado'?'Esgotado':'Pausado'}
function scClass(s){return s==='active'?'sta':s==='esgotado'?'ste':'stp'}

function getFiltered(){
  return items.filter(i=>{
    const q=filters.search.toLowerCase();
    if(q&&!i.name.toLowerCase().includes(q)&&!i.cat.toLowerCase().includes(q)) return false;
    if(filters.cat&&i.catKey!==filters.cat) return false;
    if(filters.status&&i.status!==filters.status) return false;
    return true;
  });
}

function renderTable(){
  if (typeof atualizarQualidadeCardapio === 'function') { try { atualizarQualidadeCardapio(); } catch(e) { console.warn('[qualidade]', e); } }
  const data=getFiltered();
  const rc=document.getElementById('row-count');
  if(rc) rc.textContent=data.length+' registro'+(data.length!==1?'s':'');
  const tb=document.getElementById('table-body');
  if(!tb) return;
  tb.innerHTML=data.map(item=>`
    <tr>
      <td><input type="checkbox" class="cb row-cb" onchange="onRowCheck()"></td>
      <td><div class="icell"><div class="ithumb">${item.emoji}</div><div><div class="iname">${item.name}${item.promo?'<span class="ptag"><svg width="11" height="11" viewBox="0 0 16 16" fill="none" style="display:inline-block;vertical-align:middle;flex-shrink:0" xmlns="http://www.w3.org/2000/svg"><path d="M9 2H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V6z" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/><path d="M9 2v4h4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/><path d="M5 9h6M5 12h4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg> Promo</span>':''}</div><div class="icat">${item.cat}</div></div></div></td>
      <td><div>${item.priceOld?`<div style="font-size:10.5px;color:var(--muted);text-decoration:line-through">R$ ${item.priceOld.toFixed(2).replace('.',',')}</div>`:''}<input class="pinput" value="R$ ${item.price.toFixed(2).replace('.',',')}" onchange="updatePrice(${item.id},this.value)"></div></td>
      <td style="color:var(--muted);font-size:12px">${item.cat}</td>
      <td><div class="dps">${item.days.map((on,i)=>`<div class="dp${on?' on':''}" onclick="toggleDay(${item.id},${i},this)">${DAYS[i]}</div>`).join('')}</div></td>
      <td><div class="stbadge ${scClass(item.status)}" onclick="cycleStatus(${item.id},this)"><div class="stdot"></div>&nbsp;${scLabel(item.status)}</div></td>
      <td><button class="btn bg" style="font-size:10.5px;padding:3px 8px" onclick="openEditItem(${item.id})">Editar</button></td>
    </tr>`).join('');
}

function onRowCheck(){
  const checked=document.querySelectorAll('.row-cb:checked').length;
  const btn=document.getElementById('bulk-btn');
  if(btn) btn.style.display=checked>0?'inline-flex':'none';
}

function toggleAll(cb){
  document.querySelectorAll('.row-cb').forEach(c=>c.checked=cb.checked);
  onRowCheck();
}

function filterCat(v){filters.cat=v;renderTable();}
function filterSt(v){filters.status=v;renderTable();}
function filterSearch(v){filters.search=v;renderTable();}
async function saveAll() {
  sbLoading(true);
  const results = await Promise.all(items.map(it =>
    sb.from('menu_items').update({
      price: it.price, status: it.status, days: it.days
    }).eq('id', it.id)
  ));
  sbLoading(false);
  const falhou = results.find(r => r?.error);
  if (falhou) {
    if (_isSessaoExpiradaError(falhou.error)) _avisarSessaoExpirada();
    else sbToast('err', 'Algumas alterações não foram salvas: ' + (falhou.error.message || 'erro desconhecido'));
    return;
  }
  showToast(_ICON_SAV,'Alterações salvas no banco!');
}

function updatePrice(id, val) {
  const n = parseFloat(val.replace('R$','').replace(',','.').trim());
  const it = items.find(i => i.id === id);
  if (it && !isNaN(n)) {
    it.price = n;
    sb.from('menu_items').update({price:n}).eq('id',id).then(({ error }) => {
      if (error) {
        if (_isSessaoExpiradaError(error)) _avisarSessaoExpirada();
        else sbToast('err', 'Erro ao salvar preço: ' + (error.message || 'tente novamente'));
      }
    });
  }
}

function toggleDay(id,dayIdx,el){
  el.classList.toggle('on');
  const it=items.find(i=>i.id===id);
  if(it) it.days[dayIdx]=el.classList.contains('on')?1:0;
}

const _SC = [
  { key:'active',   cls:'sta', label:'Disponível' },
  { key:'esgotado', cls:'ste', label:'Esgotado'   },
  { key:'pausado',  cls:'stp', label:'Pausado'    },
];
// Botão de disponibilidade na lista do gestor: no computador só o ícone; no
// celular o texto aparece junto (a classe cia-lbl é escondida no computador).
function _statusBtnHtml(status) {
  const lbl = status === 'active' ? 'Disponível' : status === 'esgotado' ? 'Esgotado' : 'Pausado';
  return _statusIcon(status) + '<span class="cia-lbl">' + lbl + '</span>';
}
// Selos "fora do garçom" / "fora do cardápio" na lista do gestor.
function _visTags(semGarcom, semCardapio, quem) {
  let h = '';
  if (semGarcom) h += ' <span class="vis-tag" title="' + quem + ' não aparece no app do garçom">fora do garçom</span>';
  if (semCardapio) h += ' <span class="vis-tag" title="' + quem + ' não aparece no cardápio do cliente">fora do cardápio</span>';
  return h;
}
function _statusIcon(status) {
  if (status === 'active')   return '<svg width="11" height="11" viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="6" stroke="currentColor" stroke-width="1.5"/><path d="M6 5.5l5 2.5-5 2.5V5.5z" fill="currentColor"/></svg>';
  if (status === 'esgotado') return '<svg width="11" height="11" viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="6" stroke="currentColor" stroke-width="1.5"/><path d="M5.5 5.5l5 5M10.5 5.5l-5 5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
  return '<svg width="11" height="11" viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="6" stroke="currentColor" stroke-width="1.5"/><path d="M6 5h1.5v6H6zM8.5 5H10v6H8.5z" fill="currentColor"/></svg>';
}
// Detecta se o erro devolvido pelo api-client é de sessão de gestor
// inválida/expirada (401), pra avisar o usuário de forma clara em vez de
// deixar a escrita falhar silenciosamente (o cliente REST não lança
// exceção em 4xx, ele só devolve { error }, então quem chama precisa
// checar o campo explicitamente).
function _isSessaoExpiradaError(error) {
  if (!error) return false;
  if (error.status === 401) return true;
  const msg = String(error.message || '').toLowerCase();
  return msg.includes('sessão') && (msg.includes('inválida') || msg.includes('expirada'));
}
function _avisarSessaoExpirada() {
  sbToast('err', 'Sua sessão expirou. Faça login novamente para salvar as alterações.');
  setTimeout(() => { if (typeof confirmarLogout === 'function') window.location.href = 'login.html'; }, 2500);
}

async function quickToggleStatus(id, el) {
  const it = items.find(i => i.id === id);
  if (!it) return;
  const cur  = _SC.findIndex(s => s.key === it.status);
  const next = _SC[(cur + 1) % _SC.length];
  it.status  = next.key;
  _SC.forEach(s => el.classList.remove(s.cls));
  el.classList.add(next.cls);
  el.innerHTML = el.closest('.cat-item-acts') ? _statusBtnHtml(next.key) : _statusIcon(next.key);
  el.title = next.label;
  const row = el.closest('.cat-item-row');
  if (row) {
    const priceEl = row.querySelector('.cat-item-price');
    if (priceEl) priceEl.innerHTML = priceEl.innerHTML.replace(
      /<span style="color:var\(--(?:success|danger|accent3)\)">[^<]+<\/span>/,
      next.key==='active'   ? '<span style="color:var(--success)">Disponível</span>'  :
      next.key==='esgotado' ? '<span style="color:var(--danger)">Esgotado</span>'     :
                              '<span style="color:var(--accent3)">Pausado</span>'
    );
  }
  try {
    const { error } = await sb.from('menu_items').update({ status: next.key }).eq('id', id);
    if (error) throw error;
    sbToast('ok', `"${it.name}" → ${next.label}`);
  } catch(e) {
    it.status = _SC[cur].key;
    if (_isSessaoExpiradaError(e)) _avisarSessaoExpirada();
    else sbToast('err', 'Erro ao salvar status: ' + (e?.message || 'tente novamente'));
  }
  renderTable();
}
async function cycleStatus(id, el) {
  const it = items.find(i => i.id === id);
  if (!it) return;
  const cur  = _SC.findIndex(s => s.key === it.status);
  const next = _SC[(cur + 1) % _SC.length];
  it.status  = next.key;
  _SC.forEach(s => el.classList.remove(s.cls));
  el.classList.add(next.cls);
  el.innerHTML = `<div class="stdot"></div>&nbsp;${next.label}`;
  try {
    const { error } = await sb.from('menu_items').update({ status: next.key }).eq('id', id);
    if (error) throw error;
  } catch(e) {
    it.status = _SC[cur].key;
    el.classList.remove(next.cls);
    el.classList.add(_SC[cur].cls);
    el.innerHTML = `<div class="stdot"></div>&nbsp;${_SC[cur].label}`;
    if (_isSessaoExpiradaError(e)) _avisarSessaoExpirada();
    else sbToast('err', 'Erro ao salvar status: ' + (e?.message || 'tente novamente'));
  }
}

function setPizzaMax(ctx, val, el) {
  document.querySelectorAll(`#${ctx}-pizza-options .pz-max-btn`).forEach(b => b.classList.remove('on'));
  el.classList.add('on');
  document.getElementById(`${ctx}-max-flavors`).value = val;
  // Auto-sync meio-a-meio: if max >= 2, suggest enabling it
}

const PIZZA_SIZE_DEFS = [
  { key: 'P', nome: 'Pequena' },
  { key: 'M', nome: 'Media' },
  { key: 'G', nome: 'Grande' }
];

function _pizzaSizeInputId(ctx, key) {
  return `${ctx}-pizza-price-${String(key || '').toLowerCase()}`;
}

function readPizzaSizePrices(ctx) {
  const tamanhos = PIZZA_SIZE_DEFS.map(def => {
    const el = document.getElementById(_pizzaSizeInputId(ctx, def.key));
    const raw = String(el?.value || '').replace(',', '.');
    const preco = parseFloat(raw);
    return preco > 0 ? { key: def.key, nome: def.nome, preco } : null;
  }).filter(Boolean);

  if (!tamanhos.length) return null;

  const ruleEl = document.getElementById(`${ctx}-pizza-half-rule`);
  return {
    tipo: 'pizza_sizes',
    regra_meio: ruleEl?.value || 'maior',
    tamanhos
  };
}

function fillPizzaSizePrices(ctx, customGroups) {
  PIZZA_SIZE_DEFS.forEach(def => {
    const el = document.getElementById(_pizzaSizeInputId(ctx, def.key));
    if (el) el.value = '';
  });
  const ruleEl = document.getElementById(`${ctx}-pizza-half-rule`);
  if (ruleEl) ruleEl.value = 'maior';

  const group = (customGroups || []).find(g => g?.tipo === 'pizza_sizes');
  if (!group) return;
  (group.tamanhos || []).forEach(size => {
    const key = String(size.key || '').toUpperCase();
    const el = document.getElementById(_pizzaSizeInputId(ctx, key));
    const preco = parseFloat(size.preco);
    if (el && preco > 0) el.value = preco.toFixed(2);
  });
  if (ruleEl && group.regra_meio) ruleEl.value = group.regra_meio;
}

function pizzaMinPriceFromGroup(group) {
  const prices = (group?.tamanhos || []).map(s => parseFloat(s.preco)).filter(p => p > 0);
  return prices.length ? Math.min(...prices) : 0;
}

function syncPizzaBasePrice(ctx) {
  const group = readPizzaSizePrices(ctx);
  const minPrice = pizzaMinPriceFromGroup(group);
  const priceEl = document.getElementById(`${ctx}-price`);
  if (priceEl && minPrice > 0) priceEl.value = minPrice.toFixed(2);
}

function togglePizzaOptions(ctx) {
  const typeEl    = document.getElementById(ctx+'-item-type');
  const pizzaBox  = document.getElementById(ctx+'-pizza-options');
  const acougueBox= document.getElementById(ctx+'-acougue-options');
  const kitBox    = document.getElementById(ctx+'-kit-options');
  if (!typeEl) return;
  const val = typeEl.value;

  if (pizzaBox)   pizzaBox.style.display = val === 'pizza' ? '' : 'none';
  if (kitBox)     kitBox.style.display   = val === 'kit'   ? '' : 'none';
  if (val === 'kit') renderKitCatsPicker(ctx);

  // Abre o painel açougue para kg E kit (fora do açougue, "por peso" é só o
  // preço do quilo: o peso em gramas é digitado na hora de lançar no gestor)
  const isAcougue = (val === 'kg' && _gestorSegmento === 'acougue') || val === 'kit';
  const priceElKg = document.getElementById(ctx + '-price');
  if (priceElKg) {
    let dica = document.getElementById(ctx + '-kg-dica');
    if (!dica) {
      dica = document.createElement('div');
      dica.id = ctx + '-kg-dica';
      dica.style.cssText = 'font-size:11px;color:var(--muted);margin-top:4px;line-height:1.4';
      dica.textContent = 'Preço do quilo (1 kg). Na hora de lançar no gestor você digita o peso em gramas (ex.: 270) e o valor é calculado sozinho.';
      priceElKg.insertAdjacentElement('afterend', dica);
    }
    dica.style.display = (val === 'kg' && _gestorSegmento !== 'acougue') ? '' : 'none';
  }
  if (acougueBox) acougueBox.style.display = isAcougue ? '' : 'none';

  // Campos exclusivos de kg (cortes, pesos, porção)
  const kgOnly = document.getElementById(ctx+'-kg-only-fields');
  if (kgOnly) kgOnly.style.display = val === 'kg' ? '' : 'none';

  // Header contextual
  const header = document.getElementById(ctx+'-acougue-header');
  if (header) {
    header.textContent = val === 'kit'
      ? '📦 Informações do Kit'
      : '🥩 Opções do Açougue';
  }
}

// ── Lê cortes/preparos selecionados ──────────────────
// ── Preview ao vivo do preço da porção ───────────────
function updatePorcaoPreview(ctx) {
  const gramas  = parseInt(document.getElementById(`${ctx}-porcao-ref`)?.value) || 0;
  const priceEl = document.getElementById(`${ctx}-price`);
  const preview = document.getElementById(`${ctx}-porcao-preview`);
  if (!preview) return;
  const priceKg = parseFloat(priceEl?.value) || 0;
  if (gramas > 0 && priceKg > 0) {
    const val = (priceKg * gramas / 1000).toFixed(2).replace('.', ',');
    preview.textContent = `≈ R$ ${val} / ${gramas}g`;
    preview.style.display = 'inline-block';
  } else {
    preview.style.display = 'none';
  }
}

function readAcougueOptions(ctx) {
  const cortesList        = _acListState[`${ctx}-cortes`]        || [];
  const preparosList      = _acListState[`${ctx}-preparos`]      || [];
  const ocasiaoList       = _acListState[`${ctx}-ocasiao`]       || [];
  const armazenamentoList = _acListState[`${ctx}-armazenamento`] || [];
  const pesosRaw          = document.getElementById(`${ctx}-pesos`)?.value || '';
  const pesos             = pesosRaw.split(',').map(s => parseInt(s.trim())).filter(n => n > 0);
  const porcaoRef         = parseInt(document.getElementById(`${ctx}-porcao-ref`)?.value) || 0;
  return {
    cortes:              cortesList.map(i => i.id),
    preparos:            preparosList.map(i => i.id),
    _cortesList:         cortesList,
    _preparosList:       preparosList,
    _ocasiaoList:        ocasiaoList,
    _armazenamentoList:  armazenamentoList,
    pesos,
    porcaoRef
  };
}

// ── Preenche cortes/preparos no edit ─────────────────
function fillAcougueOptions(ctx, customGroups) {
  // Limpa todas as listas
  _acListState[`${ctx}-cortes`]          = [];
  _acListState[`${ctx}-preparos`]        = [];
  _acListState[`${ctx}-ocasiao`]         = [];
  _acListState[`${ctx}-armazenamento`]   = [];

  if (!Array.isArray(customGroups)) {
    ['cortes','preparos','ocasiao','armazenamento'].forEach(t => renderAcList(ctx, t));
    return;
  }
  const cg = typeof customGroups[0] === 'string' ? [] : customGroups;
  const cortesGroup        = cg.find(g => g.tipo === 'cortes');
  const preparosGroup      = cg.find(g => g.tipo === 'preparos');
  const pesosGroup         = cg.find(g => g.tipo === 'pesos');
  const porcaoGroup        = cg.find(g => g.tipo === 'porcao_ref');
  const ocasiaoGroup       = cg.find(g => g.tipo === 'ocasiao');
  const armazenamentoGroup = cg.find(g => g.tipo === 'armazenamento');

  const _resolveList = (group, catalog, isCortes) => {
    if (!group?.opcoes) return [];
    return group.opcoes.map(o => {
      const id = o.id || (o.nome||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/\s+/g,'_');
      const catalogItem = catalog.find(c => c.id === id);
      const entry = {
        id,
        nome: o.nome || catalogItem?.nome || (id.charAt(0).toUpperCase()+id.slice(1)),
        icon: o.icon || catalogItem?.icon || null
      };
      if (isCortes && o.porcoes) entry.porcoes = o.porcoes;
      return entry;
    });
  };

  _acListState[`${ctx}-cortes`]         = _resolveList(cortesGroup,        _AC_CORTES_CATALOG,   true);
  _acListState[`${ctx}-preparos`]       = _resolveList(preparosGroup,      _AC_PREPAROS_CATALOG, false);
  _acListState[`${ctx}-ocasiao`]        = _resolveList(ocasiaoGroup,       _AC_OCASIAO_CATALOG,  false);
  _acListState[`${ctx}-armazenamento`]  = _resolveList(armazenamentoGroup, _AC_ARMAZENAMENTO_CATALOG, false);

  ['cortes','preparos','ocasiao','armazenamento'].forEach(t => renderAcList(ctx, t));

  if (pesosGroup?.valores) {
    const el = document.getElementById(`${ctx}-pesos`);
    if (el) el.value = pesosGroup.valores.join(', ');
  }
  const refEl = document.getElementById(`${ctx}-porcao-ref`);
  if (refEl) {
    refEl.value = porcaoGroup?.gramas || '';
    updatePorcaoPreview(ctx);
  }
}

// ── Lê itens do kit ───────────────────────────────────
function readKitItens(ctx) {
  const raw = document.getElementById(`${ctx}-kit-itens`)?.value || '';
  return raw.split('\n').map(s => s.trim()).filter(Boolean);
}

// ── Kit montável — cliente escolhe os cortes das categorias liberadas ──
function renderKitCatsPicker(ctx, selecionadas) {
  const wrap = document.getElementById(`${ctx}-kit-cats`);
  if (!wrap) return;
  const sel = new Set(selecionadas || []);
  if (!categories.length) {
    wrap.innerHTML = '<div style="font-size:11px;color:var(--muted)">Nenhuma categoria cadastrada ainda</div>';
    return;
  }
  wrap.innerHTML = categories.map(c => `
    <label style="display:flex;align-items:center;gap:6px;padding:6px 10px;background:var(--s2);border:1.5px solid ${sel.has(c.name)?'var(--accent)':'var(--border)'};border-radius:8px;cursor:pointer;font-size:12px;font-weight:600">
      <input type="checkbox" class="${ctx}-kit-cat-chk" value="${c.name.replace(/"/g,'&quot;')}" ${sel.has(c.name)?'checked':''}
        onchange="this.closest('label').style.borderColor=this.checked?'var(--accent)':'var(--border)'"
        style="width:14px;height:14px;accent-color:var(--accent);cursor:pointer">
      ${c.label}
    </label>
  `).join('');
}
function readKitCats(ctx) {
  return Array.from(document.querySelectorAll(`.${ctx}-kit-cat-chk:checked`)).map(el => el.value);
}
function populateCatSelects() {
  const opts = categories.length
    ? categories.map(c => `<option value="${c.name}">${c.label}</option>`).join('')
    : '<option value="">Nenhuma categoria — crie uma primeiro</option>';
  ['new-cat','edit-cat'].forEach(id => {
    const el = document.getElementById(id);
    if (el) { const prev = el.value; el.innerHTML = opts; el.value = prev; }
  });
}

async function addItem() {
  const name = document.getElementById('new-name').value.trim();
  console.log('[ADD-ITEM] chamado | nome:', name);
  if (!name) { sbToast('err', 'Informe o nome do item'); return; }

  let price      = parseFloat(document.getElementById('new-price').value) || 0;
  const priceOld = parseFloat(document.getElementById('new-price-old').value) || null;
  const priceMesa = parseFloat(document.getElementById('new-price-mesa')?.value) || null;
  const catEl    = document.getElementById('new-cat');
  const catKey   = catEl ? catEl.value : '';
  const catLabel = catEl ? (catEl.options[catEl.selectedIndex]?.text || catKey) : catKey;
  const selEmo   = document.querySelector('#emoji-grid .emo-btn.on');
  const emoji    = (selEmo ? selEmo.textContent.trim() : '') || '🍽️';
  const desc     = document.getElementById('new-desc').value.trim();
  const ingrRaw  = document.getElementById('new-ingredients').value.trim();
  const ingredients  = ingrRaw ? ingrRaw.split(',').map(s => s.trim()).filter(Boolean) : [];
  const itemType     = document.getElementById('new-item-type').value || 'normal';
  const allowHalf    = itemType === 'pizza' && document.getElementById('new-meio-meio')?.classList.contains('on');
  const maxFlavors   = itemType === 'pizza' ? (parseInt(document.getElementById('new-max-flavors')?.value) || 1) : 1;
  const status       = document.getElementById('new-status').value || 'active';
  const destaque     = document.getElementById('new-destaque')?.classList.contains('on') || false;
  const hidePrice    = document.getElementById('new-hide-price')?.classList.contains('on') || false;
  const _AC_TIPOS_F  = ['cortes','preparos','ocasiao','armazenamento','pesos','porcao_ref','kit_itens','pizza_sizes'];
  let customGroups = readGrupos('new').filter(g => !_AC_TIPOS_F.includes(g.tipo));

  if (itemType === 'pizza') {
    const pizzaSizeGroup = readPizzaSizePrices('new');
    if (pizzaSizeGroup) {
      customGroups = customGroups.filter(g => g.tipo !== 'pizza_sizes');
      customGroups.unshift(pizzaSizeGroup);
      const minPizzaPrice = pizzaMinPriceFromGroup(pizzaSizeGroup);
      if (minPizzaPrice > 0) price = minPizzaPrice;
    }
  }

  // Açougue: adiciona cortes/preparos/pesos ao custom_groups (kg = tudo; kit = só info)
  const itemTypeNew = document.getElementById('new-item-type').value || 'normal';
  if (itemTypeNew === 'kg' || itemTypeNew === 'kit') {
    const ac = readAcougueOptions('new');
    if (itemTypeNew === 'kg') {
      if (ac._cortesList.length) customGroups.push({ tipo: 'cortes',    opcoes: ac._cortesList.map(i => ({ id: i.id, nome: i.nome, icon: i.icon || null, ...(i.porcoes ? { porcoes: i.porcoes } : {}) })) });
      if (ac.pesos.length)       customGroups.push({ tipo: 'pesos',     valores: ac.pesos });
      if (ac.porcaoRef > 0)      customGroups.push({ tipo: 'porcao_ref', gramas: ac.porcaoRef });
    }
    if (ac._preparosList.length)      customGroups.push({ tipo: 'preparos',      opcoes: ac._preparosList.map(i => ({ id: i.id, nome: i.nome, icon: i.icon || null })) });
    if (ac._ocasiaoList.length)       customGroups.push({ tipo: 'ocasiao',       opcoes: ac._ocasiaoList.map(i => ({ id: i.id, nome: i.nome, icon: i.icon || null })) });
    if (ac._armazenamentoList.length) customGroups.push({ tipo: 'armazenamento', opcoes: ac._armazenamentoList.map(i => ({ id: i.id, nome: i.nome, icon: i.icon || null })) });
  }
  // Kit: salva itens no custom_groups
  if (itemTypeNew === 'kit') {
    const kitItens = readKitItens('new');
    if (kitItens.length) customGroups.push({ tipo: 'kit_itens', itens: kitItens });
    const kitCats = readKitCats('new');
    if (kitCats.length) customGroups.push({ tipo: 'kit_categorias', categorias: kitCats });
  }

  console.log('[ADD-ITEM] campos | catKey:', catKey, '| catLabel:', catLabel, '| price:', price, '| emoji:', emoji, '| status:', status);

  if (!catKey) { sbToast('err', 'Selecione uma categoria'); return; }
  if (price < 0) { sbToast('err', 'Preço inválido'); return; }
  if (!_sessao?.tenant_id) { sbToast('err', 'Sessão sem tenant'); return; }

  const payload = {
    tenant_id: _sessao.tenant_id,
    emoji, name,
    cat:          catLabel,
    cat_key:      catKey,
    price,
    price_old:    priceOld,
    price_mesa:   priceMesa,
    description:  desc,
    ingredients,
    item_type:    itemType,
    allow_half:   allowHalf,
    max_flavors:  maxFlavors,
    promo:        destaque,
    destaque,
    hide_price:   hidePrice,
    custom_groups: customGroups,
    status,
    days: [1,1,1,1,1,1,1]
  };
  console.log('[ADD-ITEM] payload enviado:', payload);

  sbLoading(true);
  const { data, error } = await sb.from('menu_items').insert(payload).select().single();
  sbLoading(false);

  console.log('[ADD-ITEM] resposta | data:', data, '| error:', error);

  if (error || !data) {
    sbToast('err', 'Erro ao salvar item: ' + (error?.message || 'resposta inválida do servidor'));
    console.error('[ADD-ITEM] ❌', error);
    return;
  }

  console.log('[ADD-ITEM] ✅ item criado id:', data.id);

  if (_newItemImageUrl) {
    try {
      await sb.from('menu_items').update({ image_url: _newItemImageUrl }).eq('id', data.id);
      data.image_url = _newItemImageUrl;
    } catch(e) { sbToast('err', 'Item criado, mas erro ao salvar foto'); }
    _newItemImageUrl = null;
  } else if (_newItemImageFile) {
    try {
      const url = await uploadItemImage(_newItemImageFile, data.id);
      await sb.from('menu_items').update({ image_url: url }).eq('id', data.id);
      data.image_url = url;
    } catch(e) { sbToast('err', 'Item criado, mas erro ao enviar foto'); }
    _newItemImageFile = null;
  }

  if (_newItemVideoFile) {
    try {
      const vurl = await uploadItemVideo(_newItemVideoFile, data.id);
      await sb.from('menu_items').update({ video_url: vurl }).eq('id', data.id);
      data.video_url = vurl;
    } catch(e) { sbToast('err', 'Item criado, mas erro ao enviar vídeo'); }
    _newItemVideoFile = null;
  }
  _newItemVideoUrl = null;
  _newItemVideoRemove = false;

  items.push(mapItem(data));

  ['new-name','new-desc','new-ingredients','new-price','new-price-old','new-price-mesa'].forEach(id => {
    const el = document.getElementById(id); if (el) el.value = '';
  });
  const t  = document.getElementById('new-img-thumb');        if(t)  { t.src = ''; t.style.display = 'none'; }
  _newItemImageUrl = null;
  const p2 = document.getElementById('new-img-placeholder');  if(p2) p2.style.display = 'flex';
  const c2 = document.getElementById('new-img-change');        if(c2) c2.style.display = 'none';
  const pr = document.getElementById('new-img-preview');       if(pr) pr.style.border  = '2px dashed var(--border)';
  if (typeof removeNewItemVideo === 'function') removeNewItemVideo();
  const ni = document.getElementById('new-item-type');         if(ni) ni.value = 'normal';
  const ns = document.getElementById('new-status');            if(ns) ns.value = 'active';
  const nd = document.getElementById('new-destaque');          if(nd) nd.classList.remove('on');
  const ng = document.getElementById('new-grupos-list');       if(ng) ng.innerHTML = '';
  fillPizzaSizePrices('new', []);
  // Limpa listas dinâmicas de açougue
  ['cortes','preparos','ocasiao','armazenamento'].forEach(t => {
    _acListState[`new-${t}`] = [];
    renderAcList('new', t);
  });
  togglePizzaOptions('new');

  closeModal('modal-add-item');
  renderTable(); renderGestor(); renderPDV();
  sbToast('ok', `"${name}" adicionado ao cardápio!`);
}

function openEditItem(id) {
  editingId = +id;  // garante número para comparar com i.id
  const it = items.find(i => i.id === editingId);
  if (!it) return;

  populateCatSelects();

  document.getElementById('edit-name').value        = it.name;
  document.getElementById('edit-desc').value        = it.desc || '';
  document.getElementById('edit-ingredients').value = (it.ingredients || []).join(', ');
  document.getElementById('edit-price').value       = it.price;
  document.getElementById('edit-price-old').value   = it.priceOld || '';
  { const _pm = document.getElementById('edit-price-mesa'); if (_pm) _pm.value = it.priceMesa || ''; }
  document.getElementById('edit-cat').value         = it.catKey;
  document.getElementById('edit-status').value      = it.status;
  document.getElementById('edit-item-type').value   = it.itemType || 'normal';
  togglePizzaOptions('edit');
  const meioel = document.getElementById('edit-meio-meio');
  if (meioel) meioel.classList.toggle('on', !!it.allowHalf);
  // Set max flavors buttons
  const mf = it.maxFlavors || 1;
  document.getElementById('edit-max-flavors').value = mf;
  document.querySelectorAll('#edit-pizza-options .pz-max-btn').forEach(b => {
    b.classList.toggle('on', parseInt(b.dataset.val) === mf);
  });
  fillPizzaSizePrices('edit', it.customGroups || []);

  // Reset image file state and show existing image
  _editItemImageFile = null;
  _editItemImageUrl  = null;
  const thumb = document.getElementById('edit-img-thumb');
  const placeholder = document.getElementById('edit-img-placeholder');
  const change = document.getElementById('edit-img-change');
  const preview = document.getElementById('edit-img-preview');
  if (it.imageUrl) {
    thumb.src = it.imageUrl; thumb.style.display = 'block';
    placeholder.style.display = 'none';
    change.style.display = 'block';
    preview.style.border = '2px solid var(--accent)';
  } else {
    thumb.src = ''; thumb.style.display = 'none';
    placeholder.style.display = 'flex';
    change.style.display = 'none';
    preview.style.border = '2px dashed var(--border)';
  }

  // Reset video file state and show existing video
  _editItemVideoFile = null;
  _editItemVideoUrl  = null;
  _editItemVideoRemove = false;
  const vthumb = document.getElementById('edit-video-thumb');
  const vplaceholder = document.getElementById('edit-video-placeholder');
  const vchange = document.getElementById('edit-video-change');
  const vremove = document.getElementById('edit-video-remove');
  const vpreview = document.getElementById('edit-video-preview');
  if (it.videoUrl) {
    vthumb.src = it.videoUrl; vthumb.style.display = 'block';
    vplaceholder.style.display = 'none';
    vchange.style.display = 'block';
    vremove.style.display = 'block';
    vpreview.style.border = '2px solid var(--accent)';
  } else {
    vthumb.src = ''; vthumb.style.display = 'none';
    vplaceholder.style.display = 'flex';
    vchange.style.display = 'none';
    vremove.style.display = 'none';
    vpreview.style.border = '2px dashed var(--border)';
  }

  const _desel = document.getElementById('edit-destaque');
  if (_desel) _desel.classList.toggle('on', !!it.destaque);
  const _hpsel = document.getElementById('edit-hide-price');
  if (_hpsel) _hpsel.classList.toggle('on', !!it.hidePrice);

  // Tipos exclusivos do açougue — não devem aparecer como grupos genéricos
  const _ACOUGUE_TIPOS = ['cortes','preparos','ocasiao','armazenamento','pesos','porcao_ref','kit_itens','pizza_sizes'];
  const genericGroups = (it.customGroups || []).filter(g => !_ACOUGUE_TIPOS.includes(g.tipo));
  renderGrupos('edit', genericGroups);

  // Açougue: preenche cortes/preparos/pesos (também para kit)
  if (it.itemType === 'kg' || it.itemType === 'kit') {
    fillAcougueOptions('edit', it.customGroups || []);
  } else {
    // Limpa listas dinâmicas
    ['cortes','preparos','ocasiao','armazenamento'].forEach(t => {
      _acListState[`edit-${t}`] = [];
      renderAcList('edit', t);
    });
    const ep = document.getElementById('edit-pesos'); if (ep) ep.value = '';
  }

  // Kit: preenche itens
  if (it.itemType === 'kit') {
    const cg = Array.isArray(it.customGroups) ? it.customGroups : [];
    const kitGroup = cg.find(g => g.tipo === 'kit_itens');
    const el = document.getElementById('edit-kit-itens');
    if (el) el.value = kitGroup?.itens?.join('\n') || '';
    const kitCatsGroup = cg.find(g => g.tipo === 'kit_categorias');
    renderKitCatsPicker('edit', kitCatsGroup?.categorias || []);
  } else {
    const el = document.getElementById('edit-kit-itens'); if (el) el.value = '';
  }

  openModal('modal-edit-item');
  loadImgGallery('edit');
}

function selectEditEmoji(el, emoji) {
  document.querySelectorAll('#edit-emoji-grid .emo-btn').forEach(b => b.classList.remove('on'));
  el.classList.add('on');
  const prev = document.getElementById('edit-emoji-current');
  if (prev) prev.textContent = emoji;
}

async function saveEditItem() {
  console.log('[EDIT-ITEM] saveEditItem chamado | editingId:', editingId);
  const it = items.find(i => i.id === editingId);
  if (!it) { sbToast('err', 'Item não encontrado'); return; }

  const novoNome = document.getElementById('edit-name').value.trim();
  if (!novoNome) { sbToast('err', 'Informe o nome do item'); return; }

  it.name        = novoNome;
  it.desc        = document.getElementById('edit-desc').value.trim();
  // Antes usava "|| it.price" — como 0 é "falso" em JS, digitar 0 no preço
  // nunca salvava de verdade, sempre voltava pro preço antigo. Isso quebrava
  // exatamente quem usa hide_price (preço 0, valor real só nos adicionais).
  const _novoPrecoRaw = parseFloat(document.getElementById('edit-price').value);
  it.price       = isNaN(_novoPrecoRaw) ? it.price : _novoPrecoRaw;
  it.priceOld    = parseFloat(document.getElementById('edit-price-old').value) || null;
  { const _pm = document.getElementById('edit-price-mesa'); if (_pm) it.priceMesa = parseFloat(_pm.value) || null; }
  const catEl    = document.getElementById('edit-cat');
  it.catKey      = catEl ? catEl.value : it.catKey;
  it.cat         = catEl ? (catEl.options[catEl.selectedIndex]?.text || it.catKey) : it.catKey;
  it.status      = document.getElementById('edit-status')?.value || it.status;
  const ingrRaw  = document.getElementById('edit-ingredients').value;
  it.ingredients = ingrRaw ? ingrRaw.split(',').map(s => s.trim()).filter(Boolean) : [];
  it.itemType    = document.getElementById('edit-item-type')?.value || 'normal';
  const meioEl   = document.getElementById('edit-meio-meio');
  it.allowHalf   = it.itemType === 'pizza' && meioEl && meioEl.classList.contains('on');
  it.maxFlavors  = it.itemType === 'pizza' ? (parseInt(document.getElementById('edit-max-flavors')?.value) || 1) : 1;
  it.destaque    = document.getElementById('edit-destaque')?.classList.contains('on') || false;
  it.hidePrice   = document.getElementById('edit-hide-price')?.classList.contains('on') || false;
  // readGrupos retorna só grupos genéricos (radio/checkbox) — filtra resíduos de tipos açougue
  const _AC_TIPOS_FILTER = ['cortes','preparos','ocasiao','armazenamento','pesos','porcao_ref','kit_itens','pizza_sizes'];
  it.customGroups = readGrupos('edit').filter(g => !_AC_TIPOS_FILTER.includes(g.tipo));

  if (it.itemType === 'pizza') {
    const pizzaSizeGroup = readPizzaSizePrices('edit');
    if (pizzaSizeGroup) {
      it.customGroups = it.customGroups.filter(g => g.tipo !== 'pizza_sizes');
      it.customGroups.unshift(pizzaSizeGroup);
      const minPizzaPrice = pizzaMinPriceFromGroup(pizzaSizeGroup);
      if (minPizzaPrice > 0) {
        it.price = minPizzaPrice;
        const editPriceEl = document.getElementById('edit-price');
        if (editPriceEl) editPriceEl.value = minPizzaPrice.toFixed(2);
      }
    }
  }

  // Açougue: adiciona cortes/preparos/pesos (kg = tudo; kit = só info)
  if (it.itemType === 'kg' || it.itemType === 'kit') {
    const ac = readAcougueOptions('edit');
    if (it.itemType === 'kg') {
      if (ac._cortesList.length)   it.customGroups.push({ tipo: 'cortes',   opcoes: ac._cortesList.map(i => ({ id: i.id, nome: i.nome, icon: i.icon || null, ...(i.porcoes ? { porcoes: i.porcoes } : {}) })) });
      if (ac.pesos.length)         it.customGroups.push({ tipo: 'pesos',    valores: ac.pesos });
      if (ac.porcaoRef > 0)        it.customGroups.push({ tipo: 'porcao_ref', gramas: ac.porcaoRef });
    }
    if (ac._preparosList.length)      it.customGroups.push({ tipo: 'preparos',      opcoes: ac._preparosList.map(i => ({ id: i.id, nome: i.nome, icon: i.icon || null })) });
    if (ac._ocasiaoList.length)       it.customGroups.push({ tipo: 'ocasiao',       opcoes: ac._ocasiaoList.map(i => ({ id: i.id, nome: i.nome, icon: i.icon || null })) });
    if (ac._armazenamentoList.length) it.customGroups.push({ tipo: 'armazenamento', opcoes: ac._armazenamentoList.map(i => ({ id: i.id, nome: i.nome, icon: i.icon || null })) });
  }
  // Kit: salva itens
  if (it.itemType === 'kit') {
    const kitItens = readKitItens('edit');
    if (kitItens.length) it.customGroups.push({ tipo: 'kit_itens', itens: kitItens });
    const kitCats = readKitCats('edit');
    if (kitCats.length) it.customGroups.push({ tipo: 'kit_categorias', categorias: kitCats });
  }

  const selEmo = document.querySelector('#edit-emoji-grid .emo-btn.on');
  if (selEmo && selEmo.textContent.trim()) it.emoji = selEmo.textContent.trim();

  sbLoading(true);
  const updatePayload = {
    name:         it.name,
    description:  it.desc,
    price:        it.price,
    price_old:    it.priceOld || null,
    price_mesa:   it.priceMesa || null,
    cat:          it.cat,
    cat_key:      it.catKey,
    status:       it.status,
    emoji:        it.emoji,
    ingredients:  it.ingredients,
    item_type:    it.itemType,
    allow_half:   it.allowHalf,
    max_flavors:  it.maxFlavors,
    destaque:     it.destaque,
    promo:        it.destaque,
    hide_price:   it.hidePrice,
    custom_groups: it.customGroups
  };
  console.log('[EDIT-ITEM] payload:', updatePayload);
  const { error } = await sb.from('menu_items').update(updatePayload).eq('id', editingId);
  sbLoading(false);
  console.log('[EDIT-ITEM] resposta error:', error);

  if (error) {
    sbToast('err', 'Erro ao atualizar item: ' + (error.message || 'servidor indisponível'));
    console.error('[saveEditItem]', error);
    return;
  }

  // Upload / reutilização de imagem
  if (_editItemImageUrl) {
    try {
      await sb.from('menu_items').update({ image_url: _editItemImageUrl }).eq('id', editingId);
      it.imageUrl = _editItemImageUrl;
    } catch(e) { sbToast('err', 'Item salvo, mas erro ao salvar foto'); }
    _editItemImageUrl = null;
  } else if (_editItemImageFile) {
    try {
      const url = await uploadItemImage(_editItemImageFile, editingId);
      await sb.from('menu_items').update({ image_url: url }).eq('id', editingId);
      it.imageUrl = url;
    } catch(e) { sbToast('err', 'Item salvo, mas erro ao enviar foto'); }
    _editItemImageFile = null;
  }

  // Upload / remoção de vídeo (a troca ou remoção apaga o arquivo antigo do servidor)
  const oldVideoUrl = it.videoUrl || null;
  if (_editItemVideoFile) {
    try {
      const vurl = await uploadItemVideo(_editItemVideoFile, editingId);
      await sb.from('menu_items').update({ video_url: vurl }).eq('id', editingId);
      it.videoUrl = vurl;
      if (oldVideoUrl && oldVideoUrl !== vurl) sb.storage.from('menu-videos').remove(oldVideoUrl).catch(()=>{});
    } catch(e) { sbToast('err', 'Item salvo, mas erro ao enviar vídeo'); }
    _editItemVideoFile = null;
  } else if (_editItemVideoRemove) {
    try {
      await sb.from('menu_items').update({ video_url: null }).eq('id', editingId);
      it.videoUrl = null;
      if (oldVideoUrl) sb.storage.from('menu-videos').remove(oldVideoUrl).catch(()=>{});
    } catch(e) { sbToast('err', 'Item salvo, mas erro ao remover vídeo'); }
  }
  _editItemVideoRemove = false;

  closeModal('modal-edit-item');
  renderTable(); renderGestor(); renderPDV();
  sbToast('ok', `"${it.name}" atualizado!`);
}

async function deleteItem() {
  const it = items.find(i => i.id === editingId);
  if (!it) { sbToast('err', 'Item não encontrado'); return; }
  const name = it.name;
  if (!await showConfirmDialog(`Excluir "${name}"?`, 'Esta ação não pode ser desfeita.')) return;
  sbLoading(true);
  const { error } = await sb.from('menu_items').delete().eq('id', editingId);
  sbLoading(false);
  if (error) {
    sbToast('err', 'Erro ao excluir item: ' + (error.message || 'servidor indisponível'));
    console.error('[deleteItem]', error);
    return;
  }
  // Apaga o arquivo de vídeo do servidor junto (não é compartilhado entre itens, ao contrário da foto)
  if (it.videoUrl) sb.storage.from('menu-videos').remove(it.videoUrl).catch(()=>{});
  items = items.filter(i => i.id !== editingId);
  closeModal('modal-edit-item');
  renderTable(); renderGestor(); renderPDV();
  if (typeof renderImagens === 'function') renderImagens();
  sbToast('ok', `"${name}" removido do cardápio!`);
}

function showConfirmDialog(title, msg) {
  return new Promise(resolve => {
    let el = document.getElementById('confirm-dialog');
    if (!el) {
      el = document.createElement('div');
      el.id = 'confirm-dialog';
      el.style.cssText = 'display:none;position:fixed;inset:0;background:rgba(0,0,0,.8);z-index:9998;align-items:center;justify-content:center;backdrop-filter:blur(4px)';
      el.innerHTML = `<div style="background:var(--surface);border:1px solid var(--border);border-radius:16px;padding:28px 24px;max-width:360px;width:90%;text-align:center">
        <div id="cd-title" style="font-family:'Playfair Display',sans-serif;font-size:16px;font-weight:800;margin-bottom:8px"></div>
        <div id="cd-msg" style="font-size:12.5px;color:var(--muted);margin-bottom:22px;line-height:1.5"></div>
        <div style="display:flex;gap:10px">
          <button id="cd-cancel" style="flex:1;padding:10px;border-radius:8px;background:var(--surface2);border:1px solid var(--border);color:var(--text);font-family:'DM Sans',sans-serif;font-size:13px;font-weight:600;cursor:pointer">Cancelar</button>
          <button id="cd-ok" style="flex:1;padding:10px;border-radius:8px;background:var(--danger);border:none;color:#fff;font-family:'DM Sans',sans-serif;font-size:13px;font-weight:600;cursor:pointer">🗑 Excluir</button>
        </div>
      </div>`;
      document.body.appendChild(el);
    }
    document.getElementById('cd-title').textContent = title;
    document.getElementById('cd-msg').textContent   = msg;
    el.style.display = 'flex';
    const close = (val) => { el.style.display = 'none'; resolve(val); };
    document.getElementById('cd-ok').onclick     = () => close(true);
    document.getElementById('cd-cancel').onclick  = () => close(false);
    el.onclick = (e) => { if (e.target === el) close(false); };
  });
}

function applyBulk(){
  const checked=[...document.querySelectorAll('.row-cb:checked')];
  const rows=document.querySelectorAll('#table-body tr');
  const data=getFiltered();
  const st=document.getElementById('bulk-status').value;
  const pct=parseFloat(document.getElementById('bulk-pct').value)||0;
  checked.forEach(cb=>{
    const row=cb.closest('tr');
    const idx=[...rows].indexOf(row);
    if(idx>=0&&data[idx]){
      if(st) data[idx].status=st;
      if(pct) data[idx].price=Math.max(0,data[idx].price*(1+pct/100));
    }
  });
  closeModal('modal-bulk');
  renderTable();
  showToast('<svg width="14" height="14" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" style="display:inline-block;vertical-align:middle;flex-shrink:0"><path d="M3 8l3.5 3.5L13 5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',`Ação aplicada em ${checked.length} item(s)!`);
}

// ─────────────────────────────────────────
// IMAGENS
// ─────────────────────────────────────────
function renderImagens() {
  const g = document.getElementById('img-grid');
  if (!g) return;
  g.innerHTML = items.map(i => `
    <div style="background:var(--surface);border:1px solid var(--border);border-radius:12px;overflow:hidden;transition:all .2s"
         onmouseenter="this.style.borderColor='var(--accent)'"
         onmouseleave="this.style.borderColor='var(--border)'">
      <div style="height:110px;background:var(--surface2);display:flex;align-items:center;justify-content:center;font-size:48px;border-bottom:1px solid var(--border);position:relative;overflow:hidden">
        ${i.imageUrl
          ? `<img src="${_fotoMini(i.imageUrl, 320)}" style="width:100%;height:100%;object-fit:cover">`
          : `<div>${i.emoji}</div>`}
      </div>
      <div style="padding:10px">
        <div style="font-weight:600;font-size:12.5px">${i.name}</div>
        <div style="font-size:11px;color:var(--muted);margin-top:1px">${i.cat}</div>
        <div style="display:grid;grid-template-columns:${i.imageUrl ? '1fr 1fr' : '1fr'};gap:6px;margin-top:7px">
          <button class="btn bg" style="justify-content:center;font-size:11px;padding:4px"
            onclick="event.stopPropagation();triggerImageUpload(${i.id},'${i.name.replace(/'/g,'')}')">
            ${_ICON_IMG} ${i.imageUrl ? 'Alterar' : 'Adicionar foto'}
          </button>
          ${i.imageUrl ? `<button class="btn bo" style="justify-content:center;font-size:11px;padding:4px"
            onclick="event.stopPropagation();openReplicarImagemModal(${i.id})">
            <svg width="11" height="11" viewBox="0 0 16 16" fill="none" style="display:inline-block;vertical-align:middle;flex-shrink:0"><path d="M6 3H3a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/><path d="M10 4h3a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/><path d="M5 8h6M9 6l2 2-2 2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>
            Replicar
          </button>` : ''}
        </div>
      </div>
    </div>`).join('');
}

// ═══════════════════════════════════════════════════════════
// APLICAR GRUPOS EM LOTE — copia grupos do item em edição
// para outros itens do cardápio (mesma categoria ou outras).
// ═══════════════════════════════════════════════════════════
let _agGruposSelecionados = [];   // grupos do item atual, com flag selecionado
let _agItensSelecionados  = new Set(); // ids dos itens destino
let _agModo               = 'mesclar'; // 'mesclar' | 'substituir'

function openAplicarGruposModal() {
  // Lê os grupos atualmente no formulário de edição (não precisa ter salvo ainda)
  const gruposAtuais = (typeof readGrupos === 'function') ? readGrupos('edit') : [];
  if (!gruposAtuais.length) {
    sbToast('err', 'Adicione pelo menos um grupo antes de aplicar em outros itens.');
    return;
  }
  _agGruposSelecionados = gruposAtuais.map((g, i) => ({ ...g, _idx: i, _sel: true }));
  _agItensSelecionados  = new Set();
  _agModo               = 'mesclar';
  agSetModo('mesclar');
  agRenderGrupos();
  agRenderItens('');
  agAtualizarContagem();
  const el = document.getElementById('ag-busca-item');
  if (el) el.value = '';
  openModal('modal-aplicar-grupos');
}

function agSetModo(modo) {
  _agModo = modo;
  const wM = document.getElementById('ag-modo-mesclar-wrap');
  const wS = document.getElementById('ag-modo-substituir-wrap');
  if (wM) wM.style.borderColor = modo === 'mesclar'    ? 'var(--accent)' : 'var(--border)';
  if (wS) wS.style.borderColor = modo === 'substituir' ? 'var(--accent)' : 'var(--border)';
}

function agRenderGrupos() {
  const list = document.getElementById('ag-grupos-list');
  if (!list) return;
  if (!_agGruposSelecionados.length) {
    list.innerHTML = '<div style="font-size:12px;color:var(--muted);text-align:center;padding:8px">Nenhum grupo configurado.</div>';
    return;
  }
  list.innerHTML = _agGruposSelecionados.map((g, i) => {
    const nOpcoes = (g.opcoes || []).length;
    const tipoLbl = g.tipo === 'checkbox' ? `Múltipla (${g.min||0}–${g.max||1})` : 'Escolha 1';
    return `
    <label style="display:flex;align-items:center;gap:10px;padding:8px 10px;background:var(--surface);border:1px solid var(--border);border-radius:7px;cursor:pointer">
      <input type="checkbox" ${g._sel ? 'checked' : ''} onchange="agToggleGrupo(${i})" style="width:15px;height:15px;accent-color:var(--accent);cursor:pointer">
      <div style="flex:1;min-width:0">
        <div style="font-size:12.5px;font-weight:600;color:var(--text)">${(g.nome||'(sem nome)').replace(/</g,'&lt;')}</div>
        <div style="font-size:10.5px;color:var(--muted);margin-top:1px">${tipoLbl} · ${nOpcoes} ${nOpcoes === 1 ? 'opção' : 'opções'}${g.required ? ' · obrigatório' : ''}</div>
      </div>
    </label>`;
  }).join('');
}

function agToggleGrupo(i) {
  if (_agGruposSelecionados[i]) {
    _agGruposSelecionados[i]._sel = !_agGruposSelecionados[i]._sel;
  }
}

function agSelecionarTodosGrupos(marcar) {
  _agGruposSelecionados.forEach(g => { g._sel = !!marcar; });
  agRenderGrupos();
}

function agRenderItens(filtro) {
  const list = document.getElementById('ag-itens-list');
  if (!list) return;
  const f = (filtro || '').trim().toLowerCase();
  // Agrupa por categoria (mantém a ordem das categories globais)
  const cats = (typeof categories !== 'undefined' && Array.isArray(categories)) ? categories : [];
  const todosItens = (typeof items !== 'undefined' && Array.isArray(items)) ? items : [];
  // Exclui o próprio item sendo editado da lista de destinos
  const itensDisponiveis = todosItens.filter(i => i.id !== editingId);
  // Ordena por cat + nome
  const porCat = new Map();
  for (const cat of cats) porCat.set(cat.name, { cat, items: [] });
  // Bucket fallback pra itens sem categoria reconhecida
  porCat.set('__sem_cat__', { cat: { name: '__sem_cat__', label: 'Sem categoria' }, items: [] });
  for (const it of itensDisponiveis) {
    if (f && !(it.name||'').toLowerCase().includes(f)) continue;
    const key = porCat.has(it.catKey) ? it.catKey : '__sem_cat__';
    porCat.get(key).items.push(it);
  }
  const html = [];
  for (const { cat, items: its } of porCat.values()) {
    if (!its.length) continue;
    const catSelId = `ag-cat-${(cat.name||'').replace(/[^a-zA-Z0-9]/g,'_')}`;
    const allSel   = its.every(i => _agItensSelecionados.has(i.id));
    const someSel  = its.some(i => _agItensSelecionados.has(i.id));
    html.push(`
      <div style="margin-top:6px">
        <label style="display:flex;align-items:center;gap:8px;padding:6px 8px;background:var(--surface);border-radius:6px;cursor:pointer;font-weight:700;font-size:11.5px;color:var(--muted)">
          <input type="checkbox" id="${catSelId}" ${allSel ? 'checked' : ''} ${(someSel && !allSel) ? 'data-indeterminate="1"' : ''} onchange="agToggleCategoria('${(cat.name||'').replace(/'/g,"\\'")}', this.checked)" style="width:14px;height:14px;accent-color:var(--accent);cursor:pointer">
          <span style="text-transform:uppercase;letter-spacing:.5px">${(cat.label||cat.name||'Categoria').replace(/</g,'&lt;')}</span>
          <span style="margin-left:auto;font-size:10px;color:var(--muted)">${its.length} ${its.length === 1 ? 'item' : 'itens'}</span>
        </label>`);
    for (const it of its) {
      const sel = _agItensSelecionados.has(it.id);
      const temGrupos = Array.isArray(it.customGroups) && it.customGroups.length > 0;
      html.push(`
        <label style="display:flex;align-items:center;gap:10px;padding:6px 10px 6px 24px;border-radius:6px;cursor:pointer;font-size:12.5px">
          <input type="checkbox" ${sel ? 'checked' : ''} onchange="agToggleItem(${it.id}, this.checked)" style="width:14px;height:14px;accent-color:var(--accent);cursor:pointer">
          <span style="flex:1;color:var(--text)">${(it.name||'').replace(/</g,'&lt;')}</span>
          ${temGrupos ? '<span title="Já tem grupos configurados" style="font-size:10px;color:#fbbf24;background:rgba(245,158,11,.12);padding:1px 5px;border-radius:99px">tem grupos</span>' : ''}
        </label>`);
    }
    html.push('</div>');
  }
  if (!html.length) {
    list.innerHTML = '<div style="font-size:12px;color:var(--muted);text-align:center;padding:12px">Nenhum item encontrado.</div>';
  } else {
    list.innerHTML = html.join('');
  }
  // Ajusta indeterminate (não pode ser setado via atributo HTML)
  list.querySelectorAll('input[data-indeterminate="1"]').forEach(el => { el.indeterminate = true; });
}

function agToggleItem(id, marcar) {
  if (marcar) _agItensSelecionados.add(id);
  else _agItensSelecionados.delete(id);
  agAtualizarContagem();
  // Re-renderiza só pra atualizar o checkbox da categoria (all/some/none)
  const busca = document.getElementById('ag-busca-item');
  agRenderItens(busca ? busca.value : '');
}

function agToggleCategoria(catName, marcar) {
  const todosItens = (typeof items !== 'undefined' && Array.isArray(items)) ? items : [];
  const busca = document.getElementById('ag-busca-item');
  const f = busca ? (busca.value||'').trim().toLowerCase() : '';
  for (const it of todosItens) {
    if (it.id === editingId) continue;
    const key = it.catKey || '__sem_cat__';
    if (key !== catName) continue;
    if (f && !(it.name||'').toLowerCase().includes(f)) continue;
    if (marcar) _agItensSelecionados.add(it.id);
    else _agItensSelecionados.delete(it.id);
  }
  agAtualizarContagem();
  agRenderItens(f);
}

function agSelecionarTodosItens(marcar) {
  const todosItens = (typeof items !== 'undefined' && Array.isArray(items)) ? items : [];
  const busca = document.getElementById('ag-busca-item');
  const f = busca ? (busca.value||'').trim().toLowerCase() : '';
  for (const it of todosItens) {
    if (it.id === editingId) continue;
    if (f && !(it.name||'').toLowerCase().includes(f)) continue;
    if (marcar) _agItensSelecionados.add(it.id);
    else _agItensSelecionados.delete(it.id);
  }
  agAtualizarContagem();
  agRenderItens(f);
}

function agMesmaCategoria() {
  // Marca todos os itens da mesma categoria do item em edição
  const itAtual = (typeof items !== 'undefined' ? items : []).find(i => i.id === editingId);
  if (!itAtual) return;
  const catAtual = itAtual.catKey;
  _agItensSelecionados = new Set();
  for (const it of items) {
    if (it.id === editingId) continue;
    if ((it.catKey || '__sem_cat__') === (catAtual || '__sem_cat__')) {
      _agItensSelecionados.add(it.id);
    }
  }
  agAtualizarContagem();
  const busca = document.getElementById('ag-busca-item');
  agRenderItens(busca ? busca.value : '');
}

function agFiltrarItens(valor) {
  agRenderItens(valor || '');
}

function agAtualizarContagem() {
  const n = _agItensSelecionados.size;
  const el = document.getElementById('ag-contagem');
  if (el) el.textContent = `${n} ${n === 1 ? 'item selecionado' : 'itens selecionados'}`;
  const btn = document.getElementById('ag-btn-aplicar');
  if (btn) {
    const grpsSel = _agGruposSelecionados.filter(g => g._sel).length;
    btn.disabled = (n === 0 || grpsSel === 0);
    btn.style.opacity = btn.disabled ? '0.5' : '1';
    btn.style.pointerEvents = btn.disabled ? 'none' : '';
  }
}

async function aplicarGruposEmLote() {
  const grupos = _agGruposSelecionados.filter(g => g._sel).map(g => {
    const { _idx, _sel, ...clean } = g;
    return clean;
  });
  if (!grupos.length) { sbToast('err','Selecione ao menos um grupo.'); return; }
  const alvos = Array.from(_agItensSelecionados);
  if (!alvos.length) { sbToast('err','Selecione ao menos um item de destino.'); return; }

  const modo = _agModo;
  const msg = modo === 'substituir'
    ? `Tem certeza? Isso vai APAGAR todos os grupos atuais de ${alvos.length} ${alvos.length===1?'item':'itens'} e colocar apenas os ${grupos.length} grupo(s) selecionados.`
    : `Confirmar: adicionar ${grupos.length} grupo(s) em ${alvos.length} ${alvos.length===1?'item':'itens'} (mantendo os existentes)?`;
  if (!confirm(msg)) return;

  // Tipos exclusivos do açougue — nunca copiamos esses grupos em lote
  const _AC_TIPOS = ['cortes','preparos','ocasiao','armazenamento','pesos','porcao_ref','kit_itens','pizza_sizes'];
  const gruposCopiaveis = grupos.filter(g => !_AC_TIPOS.includes(g.tipo));
  if (!gruposCopiaveis.length) {
    sbToast('err','Os grupos selecionados são exclusivos do açougue e não podem ser copiados em lote.');
    return;
  }

  sbLoading(true);
  let sucesso = 0, falhas = 0;
  try {
    for (const id of alvos) {
      const itDest = items.find(i => i.id === id);
      if (!itDest) { falhas++; continue; }
      // Preserva grupos exclusivos do açougue já existentes no destino
      const gruposDestAtuais = Array.isArray(itDest.customGroups) ? itDest.customGroups : [];
      const preservados = gruposDestAtuais.filter(g => _AC_TIPOS.includes(g.tipo));
      let finalGrupos;
      if (modo === 'substituir') {
        finalGrupos = [...preservados, ...gruposCopiaveis];
      } else {
        // Mesclar: mantém todos os atuais + adiciona novos (ignorando duplicatas por nome case-insensitive)
        const nomesExistentes = new Set(gruposDestAtuais.map(g => (g.nome||'').toLowerCase().trim()).filter(Boolean));
        const novosSemDup = gruposCopiaveis.filter(g => !nomesExistentes.has((g.nome||'').toLowerCase().trim()));
        finalGrupos = [...gruposDestAtuais, ...novosSemDup];
      }
      try {
        const { error } = await sb.from('menu_items').update({ custom_groups: finalGrupos }).eq('id', id);
        if (error) { falhas++; console.warn('[aplicarGrupos] falhou id=', id, error); continue; }
        // Atualiza cache local
        itDest.customGroups = finalGrupos;
        sucesso++;
      } catch(e) {
        falhas++;
        console.warn('[aplicarGrupos] exceção id=', id, e);
      }
    }
  } finally {
    sbLoading(false);
  }
  closeModal('modal-aplicar-grupos');
  if (sucesso && !falhas) {
    sbToast('ok', `✅ Grupos aplicados em ${sucesso} ${sucesso===1?'item':'itens'}!`);
  } else if (sucesso && falhas) {
    sbToast('ok', `Aplicado em ${sucesso} ${sucesso===1?'item':'itens'}. ${falhas} ${falhas===1?'falhou':'falharam'}.`);
  } else {
    sbToast('err', `Nenhum item foi atualizado. Tente novamente.`);
  }
}

// ─────────────────────────────────────────

// ═══════════════════════════════════════════════════════════
// REPLICAR IMAGEM EM OUTROS PRODUTOS
// ═══════════════════════════════════════════════════════════
let _riItensSelecionados = new Set();
let _riSourceItem = null;
let _riAllItensCache = [];

function _riIsValidImageUrl(url) {
  const clean = String(url || '').trim();
  return !!clean && clean !== window.location.href && !clean.endsWith('#') && !clean.startsWith('blob:');
}

function _riSetSourcePreview(url, name) {
  const thumb = document.getElementById('ri-thumb');
  const empty = document.getElementById('ri-no-img');
  const title = document.getElementById('ri-source-name');
  if (thumb) {
    thumb.src = url;
    thumb.style.display = 'block';
  }
  if (empty) empty.style.display = 'none';
  if (title) title.textContent = name || 'Produto atual';
}

async function _riResolveSourceImage(itemId, sourceItem, explicitSource) {
  if (explicitSource) return sourceItem?.imageUrl || null;

  const selectedGalleryUrl = (typeof _editItemImageUrl !== 'undefined' && _editItemImageUrl) ? _editItemImageUrl : null;
  const selectedFile = (typeof _editItemImageFile !== 'undefined' && _editItemImageFile) ? _editItemImageFile : null;

  if (selectedFile) {
    sbLoading(true);
    try {
      const url = await uploadItemImage(selectedFile, itemId);
      const { error } = await sb.from('menu_items').update({ image_url: url }).eq('id', itemId);
      if (error) throw error;
      _editItemImageFile = null;
      _editItemImageUrl = url;
      if (sourceItem) sourceItem.imageUrl = url;
      const thumb = document.getElementById('edit-img-thumb');
      if (thumb) thumb.src = url;
      return url;
    } catch(e) {
      sbToast('err', 'Erro ao preparar a foto para replicar.');
      return null;
    } finally {
      sbLoading(false);
    }
  }

  if (selectedGalleryUrl) {
    try {
      const { error } = await sb.from('menu_items').update({ image_url: selectedGalleryUrl }).eq('id', itemId);
      if (error) throw error;
      if (sourceItem) sourceItem.imageUrl = selectedGalleryUrl;
    } catch(e) {
      sbToast('err', 'Erro ao salvar a foto do produto atual.');
      return null;
    }
    return selectedGalleryUrl;
  }

  return sourceItem?.imageUrl
      || document.getElementById('edit-img-thumb')?.getAttribute('src')
      || document.getElementById('edit-img-thumb')?.src
      || null;
}

async function openReplicarImagemModal(sourceItemId = null) {
  if (!document.getElementById('modal-replicar-imagem')) {
    sbToast('err', 'Atalho de replicar imagem indisponível.');
    return;
  }

  const allItems = (typeof items !== 'undefined' && Array.isArray(items)) ? items : [];
  const explicitId = sourceItemId ? Number(sourceItemId) : null;
  const _id = explicitId || ((typeof editingId !== 'undefined' && editingId) ? Number(editingId) : Number(window._editItemId || 0));
  if (!_id) { sbToast('err', 'Salve o item antes de replicar a imagem.'); return; }

  const sourceItem = allItems.find(it => Number(it.id) === Number(_id)) || { id: _id, name: 'Item atual', imageUrl: null, cat: '', catKey: '' };
  const sourceUrl = await _riResolveSourceImage(_id, sourceItem, !!explicitId);

  if (!_riIsValidImageUrl(sourceUrl)) {
    sbToast('err', 'Esse item ainda não tem imagem salva. Envie uma foto antes de replicar.');
    return;
  }

  _riSourceItem = { ...sourceItem, imageUrl: sourceUrl };
  _riAllItensCache = allItems.filter(it => Number(it.id) !== Number(_id));
  _riItensSelecionados = new Set();

  const busca = document.getElementById('ri-busca-item');
  if (busca) busca.value = '';
  _riSetSourcePreview(sourceUrl, _riSourceItem.name);
  riRender('');
  openModal('modal-replicar-imagem');
}

function riRender(filtro) {
  const list = document.getElementById('ri-itens-list');
  if (!list) return;

  const term = (filtro || '').toLowerCase().trim();
  const filtered = _riAllItensCache.filter(it => {
    if (!term) return true;
    return (it.name || '').toLowerCase().includes(term)
        || (it.cat || '').toLowerCase().includes(term)
        || (it.catKey || '').toLowerCase().includes(term);
  });

  if (!filtered.length) {
    list.innerHTML = '<div style="font-size:12px;color:var(--muted);text-align:center;padding:16px">Nenhum produto encontrado</div>';
    riAtualizarContagem();
    return;
  }

  // Agrupa por categoria pra ficar organizado
  const porCategoria = {};
  filtered.forEach(it => {
    const cat = it.cat || 'Sem categoria';
    if (!porCategoria[cat]) porCategoria[cat] = [];
    porCategoria[cat].push(it);
  });

  let html = '';
  for (const cat of Object.keys(porCategoria).sort()) {
    html += `<div style="font-size:10.5px;color:var(--muted);font-weight:700;text-transform:uppercase;margin-top:8px;margin-bottom:4px;padding-left:4px">${escapeHtml(cat)}</div>`;
    for (const it of porCategoria[cat]) {
      const checked = _riItensSelecionados.has(it.id);
      const hasImg = !!it.imageUrl;
      const thumb = hasImg
        ? `<img src="${escapeHtml(it.imageUrl)}" style="width:32px;height:32px;object-fit:cover;border-radius:4px;flex-shrink:0">`
        : `<div style="width:32px;height:32px;background:var(--surface);border-radius:4px;display:flex;align-items:center;justify-content:center;flex-shrink:0;color:var(--muted);font-size:14px">📷</div>`;
      const warning = hasImg
        ? `<span style="font-size:9.5px;color:#fbbf24;margin-left:auto">já tem imagem</span>`
        : `<span style="font-size:9.5px;color:#86efac;margin-left:auto">sem imagem</span>`;
      html += `
        <label data-ri-id="${it.id}" style="display:flex;align-items:center;gap:8px;padding:6px 8px;background:var(--surface);border-radius:6px;cursor:pointer;border:1px solid ${checked ? 'var(--accent)' : 'transparent'}" onmouseenter="this.style.background='var(--surface3)'" onmouseleave="this.style.background='var(--surface)'">
          <input type="checkbox" ${checked ? 'checked' : ''} onchange="riToggleItem(${it.id}, this.checked)" style="accent-color:var(--accent);flex-shrink:0">
          ${thumb}
          <span style="font-size:12px;color:var(--text);flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(it.name || '')}</span>
          ${warning}
        </label>`;
    }
  }
  list.innerHTML = html;
  riAtualizarContagem();
}

function riToggleItem(id, checked) {
  if (checked) _riItensSelecionados.add(id);
  else _riItensSelecionados.delete(id);
  riAtualizarContagem();
  // Atualiza só a borda do label clicado, sem re-render completo (mais performático)
  const list = document.getElementById('ri-itens-list');
  if (!list) return;
  const lbl = list.querySelector(`label[data-ri-id="${id}"]`);
  if (lbl) lbl.style.border = '1px solid ' + (checked ? 'var(--accent)' : 'transparent');
}

function riAtualizarContagem() {
  const c = document.getElementById('ri-contagem');
  if (c) {
    const n = _riItensSelecionados.size;
    c.textContent = `${n} produto${n===1?'':'s'} selecionado${n===1?'':'s'}`;
  }
}

function riSelecionarTodos(marcar) {
  _riItensSelecionados = new Set();
  if (marcar) {
    // Pega só os itens visíveis (depois de filtrar)
    const term = (document.getElementById('ri-busca-item')?.value || '').toLowerCase().trim();
    const filtered = _riAllItensCache.filter(it => {
      if (!term) return true;
      return (it.name || '').toLowerCase().includes(term)
          || (it.cat || '').toLowerCase().includes(term)
          || (it.catKey || '').toLowerCase().includes(term);
    });
    filtered.forEach(it => _riItensSelecionados.add(it.id));
  }
  const term = document.getElementById('ri-busca-item')?.value || '';
  riRender(term);
}

function riMesmaCategoria() {
  if (!_riSourceItem) return;
  const catKey = _riSourceItem.catKey || _riSourceItem.cat || '';
  const catLabel = _riSourceItem.cat || '';
  _riItensSelecionados = new Set();
  _riAllItensCache.forEach(it => {
    if ((it.catKey || it.cat || '') === catKey || (catLabel && it.cat === catLabel)) _riItensSelecionados.add(it.id);
  });
  const term = document.getElementById('ri-busca-item')?.value || '';
  riRender(term);
}

function riSemImagem() {
  _riItensSelecionados = new Set();
  _riAllItensCache.forEach(it => {
    if (!it.imageUrl) _riItensSelecionados.add(it.id);
  });
  const term = document.getElementById('ri-busca-item')?.value || '';
  riRender(term);
}

function riFiltrar(term) {
  riRender(term);
}

async function replicarImagemEmLote() {
  const ids = Array.from(_riItensSelecionados);
  if (!ids.length) { sbToast('err', 'Selecione pelo menos 1 produto.'); return; }

  const url = _riSourceItem?.imageUrl || null;
  if (!_riIsValidImageUrl(url)) { sbToast('err', 'Imagem não encontrada.'); return; }

  const allItems = (typeof items !== 'undefined' && Array.isArray(items)) ? items : [];
  const sobrescritas = ids.filter(id => {
    const it = allItems.find(x => Number(x.id) === Number(id));
    return it?.imageUrl && it.imageUrl !== url;
  }).length;
  if (sobrescritas && !confirm(`Isso vai substituir a imagem atual de ${sobrescritas} ${sobrescritas===1?'produto':'produtos'}. Continuar?`)) return;

  const btn = document.getElementById('ri-btn-aplicar');
  if (btn) { btn.disabled = true; btn.textContent = `Aplicando em ${ids.length}...`; }

  let sucesso = 0, falhas = 0;
  // Atualiza em lote no banco e no cache local
  for (const id of ids) {
    try {
      const { error } = await sb.from('menu_items').update({ image_url: url }).eq('id', id);
      if (error) { falhas++; continue; }
      sucesso++;
      // Atualiza cache em memória pra refletir na UI sem reload
      const it = allItems.find(x => Number(x.id) === Number(id));
      if (it) it.imageUrl = url;
    } catch (e) {
      falhas++;
    }
  }

  if (btn) { btn.disabled = false; btn.textContent = 'Replicar imagem'; }
  closeModal('modal-replicar-imagem');

  try { if (typeof renderImagens === 'function') renderImagens(); } catch(_) {}
  try { if (typeof renderGestor === 'function') renderGestor(); } catch(_) {}
  try { if (typeof renderTable === 'function') renderTable(); } catch(_) {}
  try { if (typeof renderPDV === 'function') renderPDV(); } catch(_) {}

  if (sucesso && !falhas) sbToast('ok', `✅ Imagem replicada em ${sucesso} ${sucesso===1?'produto':'produtos'}!`);
  else if (sucesso && falhas) sbToast('ok', `Replicada em ${sucesso}. ${falhas} ${falhas===1?'falhou':'falharam'}.`);
  else sbToast('err', 'Nenhum produto foi atualizado. Tente novamente.');
}

// Helper: escapeHtml (caso ainda não exista no escopo)
if (typeof escapeHtml === 'undefined') {
  window.escapeHtml = function(s) {
    return String(s || '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  };
}

// ═══════════════════════════════════════════════════════════
// REPLICAR VÍDEO EM OUTROS PRODUTOS
// ═══════════════════════════════════════════════════════════
let _rvItensSelecionados = new Set();
let _rvSourceItem = null;
let _rvAllItensCache = [];

function _rvIsValidVideoUrl(url) {
  const clean = String(url || '').trim();
  return !!clean && clean !== window.location.href && !clean.endsWith('#') && !clean.startsWith('blob:');
}

function _rvSetSourcePreview(url, name) {
  const thumb = document.getElementById('rv-thumb');
  const empty = document.getElementById('rv-no-video');
  const title = document.getElementById('rv-source-name');
  if (thumb) {
    thumb.src = url;
    thumb.style.display = 'block';
    thumb.play?.().catch(()=>{});
  }
  if (empty) empty.style.display = 'none';
  if (title) title.textContent = name || 'Produto atual';
}

// Garante que o vídeo escolhido no modal de edição já esteja salvo no servidor
// antes de replicar (caso o usuário tenha selecionado um arquivo mas ainda não salvo o item)
async function _rvResolveSourceVideo(itemId, sourceItem, explicitSource) {
  if (explicitSource) return sourceItem?.videoUrl || null;

  const selectedFile = (typeof _editItemVideoFile !== 'undefined' && _editItemVideoFile) ? _editItemVideoFile : null;

  if (selectedFile) {
    sbLoading(true);
    try {
      const url = await uploadItemVideo(selectedFile, itemId);
      const { error } = await sb.from('menu_items').update({ video_url: url }).eq('id', itemId);
      if (error) throw error;
      _editItemVideoFile = null;
      if (sourceItem) sourceItem.videoUrl = url;
      const thumb = document.getElementById('edit-video-thumb');
      if (thumb) thumb.src = url;
      return url;
    } catch(e) {
      sbToast('err', 'Erro ao preparar o vídeo para replicar.');
      return null;
    } finally {
      sbLoading(false);
    }
  }

  return sourceItem?.videoUrl
      || document.getElementById('edit-video-thumb')?.getAttribute('src')
      || document.getElementById('edit-video-thumb')?.src
      || null;
}

async function openReplicarVideoModal(sourceItemId = null) {
  if (!document.getElementById('modal-replicar-video')) {
    sbToast('err', 'Atalho de replicar vídeo indisponível.');
    return;
  }

  const allItems = (typeof items !== 'undefined' && Array.isArray(items)) ? items : [];
  const explicitId = sourceItemId ? Number(sourceItemId) : null;
  const _id = explicitId || ((typeof editingId !== 'undefined' && editingId) ? Number(editingId) : Number(window._editItemId || 0));
  if (!_id) { sbToast('err', 'Salve o item antes de replicar o vídeo.'); return; }

  const sourceItem = allItems.find(it => Number(it.id) === Number(_id)) || { id: _id, name: 'Item atual', videoUrl: null, cat: '', catKey: '' };
  const sourceUrl = await _rvResolveSourceVideo(_id, sourceItem, !!explicitId);

  if (!_rvIsValidVideoUrl(sourceUrl)) {
    sbToast('err', 'Esse item ainda não tem vídeo salvo. Envie um vídeo antes de replicar.');
    return;
  }

  _rvSourceItem = { ...sourceItem, videoUrl: sourceUrl };
  _rvAllItensCache = allItems.filter(it => Number(it.id) !== Number(_id));
  _rvItensSelecionados = new Set();

  const busca = document.getElementById('rv-busca-item');
  if (busca) busca.value = '';
  _rvSetSourcePreview(sourceUrl, _rvSourceItem.name);
  rvRender('');
  openModal('modal-replicar-video');
}

function rvRender(filtro) {
  const list = document.getElementById('rv-itens-list');
  if (!list) return;

  const term = (filtro || '').toLowerCase().trim();
  const filtered = _rvAllItensCache.filter(it => {
    if (!term) return true;
    return (it.name || '').toLowerCase().includes(term)
        || (it.cat || '').toLowerCase().includes(term)
        || (it.catKey || '').toLowerCase().includes(term);
  });

  if (!filtered.length) {
    list.innerHTML = '<div style="font-size:12px;color:var(--muted);text-align:center;padding:16px">Nenhum produto encontrado</div>';
    rvAtualizarContagem();
    return;
  }

  const porCategoria = {};
  filtered.forEach(it => {
    const cat = it.cat || 'Sem categoria';
    if (!porCategoria[cat]) porCategoria[cat] = [];
    porCategoria[cat].push(it);
  });

  let html = '';
  for (const cat of Object.keys(porCategoria).sort()) {
    html += `<div style="font-size:10.5px;color:var(--muted);font-weight:700;text-transform:uppercase;margin-top:8px;margin-bottom:4px;padding-left:4px">${escapeHtml(cat)}</div>`;
    for (const it of porCategoria[cat]) {
      const checked = _rvItensSelecionados.has(it.id);
      const hasVideo = !!it.videoUrl;
      const hasImg = !!it.imageUrl;
      const thumb = hasImg
        ? `<img src="${escapeHtml(it.imageUrl)}" style="width:32px;height:32px;object-fit:cover;border-radius:4px;flex-shrink:0">`
        : `<div style="width:32px;height:32px;background:var(--surface);border-radius:4px;display:flex;align-items:center;justify-content:center;flex-shrink:0;color:var(--muted);font-size:14px">🎬</div>`;
      const warning = hasVideo
        ? `<span style="font-size:9.5px;color:#fbbf24;margin-left:auto">já tem vídeo</span>`
        : `<span style="font-size:9.5px;color:#86efac;margin-left:auto">sem vídeo</span>`;
      html += `
        <label data-rv-id="${it.id}" style="display:flex;align-items:center;gap:8px;padding:6px 8px;background:var(--surface);border-radius:6px;cursor:pointer;border:1px solid ${checked ? 'var(--accent)' : 'transparent'}" onmouseenter="this.style.background='var(--surface3)'" onmouseleave="this.style.background='var(--surface)'">
          <input type="checkbox" ${checked ? 'checked' : ''} onchange="rvToggleItem(${it.id}, this.checked)" style="accent-color:var(--accent);flex-shrink:0">
          ${thumb}
          <span style="font-size:12px;color:var(--text);flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(it.name || '')}</span>
          ${warning}
        </label>`;
    }
  }
  list.innerHTML = html;
  rvAtualizarContagem();
}

function rvToggleItem(id, checked) {
  if (checked) _rvItensSelecionados.add(id);
  else _rvItensSelecionados.delete(id);
  rvAtualizarContagem();
  const list = document.getElementById('rv-itens-list');
  if (!list) return;
  const lbl = list.querySelector(`label[data-rv-id="${id}"]`);
  if (lbl) lbl.style.border = '1px solid ' + (checked ? 'var(--accent)' : 'transparent');
}

function rvAtualizarContagem() {
  const c = document.getElementById('rv-contagem');
  if (c) {
    const n = _rvItensSelecionados.size;
    c.textContent = `${n} produto${n===1?'':'s'} selecionado${n===1?'':'s'}`;
  }
}

function rvSelecionarTodos(marcar) {
  _rvItensSelecionados = new Set();
  if (marcar) {
    const term = (document.getElementById('rv-busca-item')?.value || '').toLowerCase().trim();
    const filtered = _rvAllItensCache.filter(it => {
      if (!term) return true;
      return (it.name || '').toLowerCase().includes(term)
          || (it.cat || '').toLowerCase().includes(term)
          || (it.catKey || '').toLowerCase().includes(term);
    });
    filtered.forEach(it => _rvItensSelecionados.add(it.id));
  }
  const term = document.getElementById('rv-busca-item')?.value || '';
  rvRender(term);
}

function rvMesmaCategoria() {
  if (!_rvSourceItem) return;
  const catKey = _rvSourceItem.catKey || _rvSourceItem.cat || '';
  const catLabel = _rvSourceItem.cat || '';
  _rvItensSelecionados = new Set();
  _rvAllItensCache.forEach(it => {
    if ((it.catKey || it.cat || '') === catKey || (catLabel && it.cat === catLabel)) _rvItensSelecionados.add(it.id);
  });
  const term = document.getElementById('rv-busca-item')?.value || '';
  rvRender(term);
}

function rvSemVideo() {
  _rvItensSelecionados = new Set();
  _rvAllItensCache.forEach(it => {
    if (!it.videoUrl) _rvItensSelecionados.add(it.id);
  });
  const term = document.getElementById('rv-busca-item')?.value || '';
  rvRender(term);
}

function rvFiltrar(term) {
  rvRender(term);
}

async function replicarVideoEmLote() {
  const ids = Array.from(_rvItensSelecionados);
  if (!ids.length) { sbToast('err', 'Selecione pelo menos 1 produto.'); return; }

  const url = _rvSourceItem?.videoUrl || null;
  if (!_rvIsValidVideoUrl(url)) { sbToast('err', 'Vídeo não encontrado.'); return; }

  const allItems = (typeof items !== 'undefined' && Array.isArray(items)) ? items : [];
  const sobrescritas = ids.filter(id => {
    const it = allItems.find(x => Number(x.id) === Number(id));
    return it?.videoUrl && it.videoUrl !== url;
  }).length;
  if (sobrescritas && !confirm(`Isso vai substituir o vídeo atual de ${sobrescritas} ${sobrescritas===1?'produto':'produtos'} (o vídeo antigo será apagado do servidor). Continuar?`)) return;

  const btn = document.getElementById('rv-btn-aplicar');
  if (btn) { btn.disabled = true; btn.textContent = `Aplicando em ${ids.length}...`; }

  let sucesso = 0, falhas = 0;
  for (const id of ids) {
    try {
      const it = allItems.find(x => Number(x.id) === Number(id));
      const oldUrl = it?.videoUrl || null;
      const { error } = await sb.from('menu_items').update({ video_url: url }).eq('id', id);
      if (error) { falhas++; continue; }
      sucesso++;
      if (it) it.videoUrl = url;
      // Apaga o vídeo antigo que foi substituído (não fica órfão no servidor)
      if (oldUrl && oldUrl !== url) sb.storage.from('menu-videos').remove(oldUrl).catch(()=>{});
    } catch (e) {
      falhas++;
    }
  }

  if (btn) { btn.disabled = false; btn.textContent = 'Replicar vídeo'; }
  closeModal('modal-replicar-video');

  try { if (typeof renderGestor === 'function') renderGestor(); } catch(_) {}
  try { if (typeof renderTable === 'function') renderTable(); } catch(_) {}
  try { if (typeof renderPDV === 'function') renderPDV(); } catch(_) {}

  if (sucesso && !falhas) sbToast('ok', `✅ Vídeo replicado em ${sucesso} ${sucesso===1?'produto':'produtos'}!`);
  else if (sucesso && falhas) sbToast('ok', `Replicado em ${sucesso}. ${falhas} ${falhas===1?'falhou':'falharam'}.`);
  else sbToast('err', 'Nenhum produto foi atualizado. Tente novamente.');
}


// ─────────────────────────────────────────
// ONDE APARECE (garçom e cardápio do cliente)
// Por padrão tudo aparece nos dois lugares. Aqui o gestor desliga, por
// categoria inteira ou produto solto, o que não deve aparecer:
//   garcom_oculto   = 1 → some do app do garçom
//   cardapio_oculto = 1 → some do cardápio do cliente (link, totem e robô)
// ─────────────────────────────────────────
const _GV_COLS = [
  { k: 'g', campo: 'garcom_oculto',   nome: 'Garçom',   dica: 'App do garçom' },
  { k: 'c', campo: 'cardapio_oculto', nome: 'Cardápio', dica: 'Cardápio do cliente' }
];
const _gv = { cats: [], itens: [], orig: null, abertas: new Set(), busca: '' };
const _gvEsc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function _gvGarantirModal() {
  if (document.getElementById('modal-garcom-vis')) return;
  const st = document.createElement('style');
  st.textContent = `
#modal-garcom-vis .modal{width:600px;max-width:calc(100vw - 24px);max-height:calc(100vh - 40px);display:flex;flex-direction:column}
.gv-topo{font-size:13px;color:var(--muted);line-height:1.5;margin:-4px 0 12px}
.gv-ferr{display:flex;gap:8px;align-items:center;margin-bottom:10px}
.gv-ferr .form-input{flex:1;min-width:0;height:38px}
.gv-ferr .btn{white-space:nowrap}
.gv-resumo{font-size:12.5px;font-weight:600;margin-bottom:8px;color:var(--muted)}
.gv-resumo b{color:var(--text)}
.gv-lista{overflow-y:auto;flex:1;min-height:120px;border:1px solid var(--border);border-radius:12px}
.gv-cab{position:sticky;top:0;z-index:1;display:flex;align-items:center;gap:8px;padding:8px 12px;background:var(--surface);border-bottom:1px solid var(--border);font-size:11.5px;font-weight:700;color:var(--muted)}
.gv-cab .gv-nome{flex:1}
.gv-col{width:68px;flex-shrink:0;display:flex;justify-content:center;text-align:center}
.gv-cat{border-bottom:1px solid var(--border)}
.gv-cat:last-child{border-bottom:0}
.gv-linha{display:flex;align-items:center;gap:8px;padding:10px 12px}
.gv-cat > .gv-linha{background:var(--surface2)}
.gv-nome{flex:1;min-width:0}
.gv-cat-t{display:flex;align-items:center;gap:6px;background:none;border:0;padding:0;font:inherit;color:var(--text);cursor:pointer;text-align:left;max-width:100%}
.gv-cat-t strong{font-size:14px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.gv-cat-t svg{flex-shrink:0;color:var(--muted);transition:transform .15s}
.gv-cat-t.on svg{transform:rotate(180deg)}
.gv-sub{font-size:11.5px;color:var(--muted);margin-top:2px}
.gv-sub .gv-alerta{color:#dc2626!important;font-weight:650}
.gv-item{padding:8px 12px 8px 26px;border-top:1px solid var(--border)}
.gv-item .gv-nome{font-size:13.5px;line-height:1.35}
.gv-item small{display:block;font-size:11px;color:var(--muted)}
.gv-sw{position:relative;display:inline-flex;width:40px;height:24px;cursor:pointer;flex-shrink:0}
.gv-sw input{position:absolute;inset:0;opacity:0;margin:0;cursor:pointer;z-index:1}
.gv-sw span{position:absolute;inset:0;border-radius:24px;background:var(--border);transition:background .15s}
.gv-sw span::after{content:'';position:absolute;top:3px;left:3px;width:18px;height:18px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.25);transition:transform .15s}
.gv-sw input:checked + span{background:var(--success,#16a34a)}
.gv-sw input:checked + span::after{transform:translateX(16px)}
.gv-sw input:focus-visible + span{outline:2px solid var(--accent,#3b82f6);outline-offset:2px}
.gv-sw input:disabled{cursor:not-allowed}
.gv-sw input:disabled + span{opacity:.4}
.gv-rodape{display:flex;gap:8px;justify-content:flex-end;margin-top:14px}
@media(max-width:480px){
  .gv-col{width:56px}
  .gv-ferr .btn{padding:0 10px}
  .gv-item{padding-left:18px}
  .gv-rodape .btn{flex:1}
}
@media(prefers-reduced-motion:reduce){.gv-sw span,.gv-sw span::after,.gv-cat-t svg{transition:none}}`;
  document.head.appendChild(st);
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.id = 'modal-garcom-vis';
  bg.innerHTML = `
  <div class="modal">
    <button class="modal-close" onclick="closeModal('modal-garcom-vis')" aria-label="Fechar"></button>
    <h2>Onde aparece</h2>
    <div class="gv-topo">Ligado aparece, desligado some. Garçom é o app do garçom; Cardápio é o que o cliente vê no link, no totem e no robô do WhatsApp. Desligar a categoria esconde todos os produtos dela.</div>
    <div class="gv-ferr">
      <input class="form-input" type="search" id="gv-busca" placeholder="Buscar produto ou categoria" aria-label="Buscar produto ou categoria">
      <button class="btn bg" type="button" data-gv="tudo">Ligar tudo</button>
    </div>
    <div class="gv-resumo" id="gv-resumo"></div>
    <div class="gv-lista" id="gv-lista"></div>
    <div class="gv-rodape">
      <button class="btn bg" type="button" onclick="closeModal('modal-garcom-vis')">Cancelar</button>
      <button class="btn bp" type="button" data-gv="salvar">Salvar</button>
    </div>
  </div>`;
  document.body.appendChild(bg);
  bg.addEventListener('input', ev => {
    if (ev.target.id !== 'gv-busca') return;
    _gv.busca = ev.target.value;
    _gvRender();
  });
  bg.addEventListener('change', ev => {
    const t = ev.target;
    const k = t.dataset.gvK;
    if (!k) return;
    if (t.dataset.gvCat) {
      const c = _gv.cats.find(x => String(x.id) === t.dataset.gvCat);
      if (!c) return;
      c[k] = !t.checked;
      // ligar a categoria inteira mostra todos os produtos dela nesse lugar
      if (t.checked) _gvItensDaCat(c).forEach(i => { i[k] = false; });
    } else if (t.dataset.gvItem) {
      const i = _gv.itens.find(x => String(x.id) === t.dataset.gvItem);
      if (!i) return;
      i[k] = !t.checked;
    }
    _gvRender();
  });
  bg.addEventListener('click', ev => {
    const ab = ev.target.closest('[data-gv-abrir]');
    if (ab) {
      const id = ab.dataset.gvAbrir;
      if (_gv.abertas.has(id)) _gv.abertas.delete(id); else _gv.abertas.add(id);
      _gvRender();
      return;
    }
    const b = ev.target.closest('[data-gv]');
    if (!b) return;
    if (b.dataset.gv === 'tudo') {
      [..._gv.cats, ..._gv.itens].forEach(x => { x.g = false; x.c = false; });
      _gvRender();
    }
    if (b.dataset.gv === 'salvar') _gvSalvar();
  });
}

function _gvItensDaCat(c) {
  return _gv.itens.filter(i => (i.category_id != null && i.category_id !== '' && Number(i.category_id) === Number(c.id)) || i.cat_key === c.name || (!i.cat_key && i.cat === c.name));
}

async function abrirVisibilidadeGarcom(catId) {
  _gvGarantirModal();
  _gv.busca = '';
  const busca = document.getElementById('gv-busca');
  if (busca) busca.value = '';
  document.getElementById('gv-lista').innerHTML = '<div style="padding:18px;font-size:13px;color:var(--muted)">Carregando...</div>';
  document.getElementById('gv-resumo').textContent = '';
  openModal('modal-garcom-vis');
  try {
    const [cr, ir] = await Promise.all([
      sb.from('categories').select('*').order('sort_order'),
      sb.from('menu_items').select('*').order('sort_order').order('id')
    ]);
    if (cr.error || ir.error) throw (cr.error || ir.error);
    _gv.cats = (cr.data || []).map(c => ({ id: c.id, name: c.name, label: c.label || c.name, g: Number(c.garcom_oculto) === 1, c: Number(c.cardapio_oculto) === 1 }));
    _gv.itens = (ir.data || []).map(i => ({ id: i.id, name: i.name, cat: i.cat, cat_key: i.cat_key, category_id: i.category_id, status: i.status, g: Number(i.garcom_oculto) === 1, c: Number(i.cardapio_oculto) === 1 }));
    _gv.orig = {
      cats: Object.fromEntries(_gv.cats.map(c => [c.id, { g: c.g, c: c.c }])),
      itens: Object.fromEntries(_gv.itens.map(i => [i.id, { g: i.g, c: i.c }]))
    };
    _gv.abertas = new Set(catId != null ? [String(catId)] : []);
    _gvRender();
  } catch (e) {
    document.getElementById('gv-lista').innerHTML = '<div style="padding:18px;font-size:13px;color:var(--danger)">Não foi possível carregar o cardápio. Feche e tente de novo.</div>';
  }
}

function _gvSw(attrs, ligado, desligado, rotulo) {
  return `<label class="gv-sw" title="${_gvEsc(rotulo)}"><input type="checkbox" ${attrs} ${ligado ? 'checked' : ''} ${desligado ? 'disabled' : ''} aria-label="${_gvEsc(rotulo)}"><span></span></label>`;
}

function _gvRender() {
  const lista = document.getElementById('gv-lista');
  if (!lista) return;
  const nb = t => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const q = nb(_gv.busca).trim();
  const tot = { g: 0, c: 0, n: 0 };
  const corpo = _gv.cats.map(c => {
    const itens = _gvItensDaCat(c);
    const vis = {};
    _GV_COLS.forEach(({ k }) => { vis[k] = c[k] ? 0 : itens.filter(i => !i[k]).length; tot[k] += vis[k]; });
    tot.n += itens.length;
    let mostrar = itens;
    let aberta = _gv.abertas.has(String(c.id));
    if (q) {
      const catBate = nb(c.label).includes(q);
      const filtrados = itens.filter(i => nb(i.name).includes(q));
      if (!catBate && !filtrados.length) return '';
      if (!catBate) mostrar = filtrados;
      aberta = true;
    }
    // resumo da categoria: só fala do que está diferente do normal
    const partes = _GV_COLS.map(({ k, nome }) => {
      if (c[k]) return `<span class="gv-alerta">fora do ${nome.toLowerCase()}</span>`;
      if (vis[k] < itens.length) return `${nome.toLowerCase()}: ${vis[k]} de ${itens.length}`;
      return '';
    }).filter(Boolean);
    const sub = `${itens.length} produto${itens.length === 1 ? '' : 's'}${partes.length ? ' · ' + partes.join(' · ') : ''}`;
    return `<div class="gv-cat">
      <div class="gv-linha">
        <div class="gv-nome">
          <button type="button" class="gv-cat-t${aberta ? ' on' : ''}" data-gv-abrir="${c.id}" aria-expanded="${aberta}"><strong>${_gvEsc(c.label)}</strong><svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M4 6l4 4 4-4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
          <div class="gv-sub">${sub}</div>
        </div>
        ${_GV_COLS.map(({ k, nome }) => `<div class="gv-col">${_gvSw(`data-gv-cat="${c.id}" data-gv-k="${k}"`, !c[k], false, `${c.label} no ${nome.toLowerCase()}`)}</div>`).join('')}
      </div>
      ${aberta ? (mostrar.length ? mostrar.map(i => `
      <div class="gv-linha gv-item">
        <div class="gv-nome">${_gvEsc(i.name)}${i.status === 'pausado' ? '<small>pausado</small>' : i.status === 'esgotado' ? '<small>esgotado</small>' : ''}</div>
        ${_GV_COLS.map(({ k, nome }) => `<div class="gv-col">${_gvSw(`data-gv-item="${i.id}" data-gv-k="${k}"`, !c[k] && !i[k], c[k], `${i.name} no ${nome.toLowerCase()}`)}</div>`).join('')}
      </div>`).join('') : '<div class="gv-linha gv-item"><div class="gv-nome" style="color:var(--muted);font-size:12.5px">Nenhum produto nesta categoria.</div></div>') : ''}
    </div>`;
  }).join('');
  const cab = `<div class="gv-cab"><span class="gv-nome">Categoria e produtos</span>${_GV_COLS.map(({ nome, dica }) => `<span class="gv-col" title="${dica}">${nome}</span>`).join('')}</div>`;
  lista.innerHTML = cab + (corpo || '<div style="padding:18px;font-size:13px;color:var(--muted)">Nada encontrado.</div>');
  document.getElementById('gv-resumo').innerHTML = `Garçom vê <b>${tot.g} de ${tot.n}</b> · Cardápio mostra <b>${tot.c} de ${tot.n}</b>`;
}

async function _gvSalvar() {
  const o = _gv.orig;
  if (!o) return;
  const mud = (atual, antes) => {
    const p = {};
    _GV_COLS.forEach(({ k, campo }) => { if (antes[k] !== atual[k]) p[campo] = atual[k] ? 1 : 0; });
    return Object.keys(p).length ? p : null;
  };
  const cats = _gv.cats.map(c => ({ c, p: mud(c, o.cats[c.id]) })).filter(x => x.p);
  const itens = _gv.itens.map(i => ({ i, p: mud(i, o.itens[i.id]) })).filter(x => x.p);
  if (!cats.length && !itens.length) { closeModal('modal-garcom-vis'); sbToast('ok', 'Nada foi alterado'); return; }
  sbLoading(true);
  const results = await Promise.all([
    ...cats.map(({ c, p }) => sb.from('categories').update(p).eq('id', c.id)),
    ...itens.map(({ i, p }) => sb.from('menu_items').update(p).eq('id', i.id))
  ]);
  sbLoading(false);
  const falhou = results.find(r => r?.error);
  if (falhou) {
    if (_isSessaoExpiradaError(falhou.error)) _avisarSessaoExpirada();
    else sbToast('err', 'Não foi possível salvar tudo. Abra de novo e confira.');
    return;
  }
  // atualiza a lista do gestor na hora (o tempo real também atualiza)
  cats.forEach(({ c }) => { const g = categories.find(x => x.id === c.id); if (g) { g.garcomOculto = c.g; g.cardapioOculto = c.c; } });
  itens.forEach(({ i }) => { const g = items.find(x => x.id === i.id); if (g) { g.garcomOculto = i.g; g.cardapioOculto = i.c; } });
  renderGestor();
  closeModal('modal-garcom-vis');
  sbToast('ok', 'Salvo. O garçom e o cardápio já mostram só o que está ligado.');
}
window.abrirVisibilidadeGarcom = abrirVisibilidadeGarcom;
