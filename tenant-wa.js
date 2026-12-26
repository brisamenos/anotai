// ═══════════════════════════════════════════════════════
// TENANT-WA.JS — WhatsApp de cada loja: Evolution API ou WuzAPI
// ═══════════════════════════════════════════════════════
// Cada restaurante escolhe o motor em store_config.whatsapp_provider.
// A Evolution continua exatamente como estava (nao mexemos nela aqui).
// A WuzAPI e' a alternativa mais leve: sem findChats, entao a lista de
// conversas e' montada a partir do wa_messages (que ja existe e ja
// recebe as msgs de ambos os motores via webhook).
//
// Peca central: normalizeWuzToBaileys() traduz o evento da WuzAPI
// (whatsmeow) para o MESMO formato que a Evolution (Baileys) ja manda
// hoje — o conteudo interno da mensagem (message.conversation,
// message.imageMessage, etc) usa os mesmos nomes de campo nos dois,
// entao so precisamos remontar o "envelope" (key/messageTimestamp/
// pushName). Assim o wa-chat.js (tela de conversas) nao precisa saber
// qual motor gerou a mensagem — continua lendo o mesmo formato de sempre.

const crypto = require('crypto');
const wuzapi = require('./wuzapi');

let D = null; // dependencias injetadas pelo routes.js (db, log, marcarDirty, sseBroadcast)

function init(deps) {
  D = deps;
}

function isWuzapi(tenantId) {
  const cfg = D.db.prepare('SELECT whatsapp_provider FROM store_config WHERE tenant_id=?').get(tenantId);
  return cfg?.whatsapp_provider === 'wuzapi';
}

function getConfig(tenantId) {
  return D.db.prepare(
    'SELECT whatsapp_provider, wuzapi_token, wuzapi_user_id, wuzapi_webhook_secret, store_name FROM store_config WHERE tenant_id=?'
  ).get(tenantId) || {};
}

function webhookSecretFor(tenantId) {
  const cfg = getConfig(tenantId);
  if (cfg.wuzapi_webhook_secret) return cfg.wuzapi_webhook_secret;
  const secret = crypto.randomBytes(16).toString('hex');
  D.db.prepare('UPDATE store_config SET wuzapi_webhook_secret=? WHERE tenant_id=?').run(secret, tenantId);
  return secret;
}

// ==================== Conexao (WuzAPI) ====================

async function status(tenantId) {
  const cfg = getConfig(tenantId);
  if (!wuzapi.isConfigured()) return { wuzapi_configured: false, status: 'disconnected' };
  if (!cfg.wuzapi_token) return { wuzapi_configured: true, status: 'disconnected' };
  try {
    const st = await wuzapi.getStatus(cfg.wuzapi_token);
    return { wuzapi_configured: true, status: st };
  } catch (e) {
    return { wuzapi_configured: true, status: 'erro: ' + e.message };
  }
}

async function connect(tenantId, baseUrl) {
  if (!wuzapi.isConfigured()) throw new Error('WuzAPI não configurada no servidor (WUZAPI_URL / WUZAPI_ADMIN_TOKEN)');
  let cfg = getConfig(tenantId);
  const tenantRow = D.db.prepare('SELECT slug, nome FROM tenants WHERE id=?').get(tenantId);
  const userName = `estimafood-${tenantRow?.slug || tenantId}`;
  const criarInstancia = async () => {
    const created = await wuzapi.createUser(userName);
    D.db.prepare('UPDATE store_config SET wuzapi_token=?, wuzapi_user_id=? WHERE tenant_id=?')
      .run(created.token, created.id === null ? null : String(created.id), tenantId);
    cfg = getConfig(tenantId);
  };
  if (!cfg.wuzapi_token) await criarInstancia();
  const secret = webhookSecretFor(tenantId);
  const webhook = `${String(baseUrl).replace(/\/$/, '')}/webhook/wuz/${tenantId}/${secret}`;
  try {
    await wuzapi.connect(cfg.wuzapi_token, webhook);
  } catch (e) {
    // A instância desta loja sumiu da WuzAPI (ex.: a WuzAPI reiniciou sem
    // guardar os dados). O token salvo não vale mais: cria de novo e segue,
    // em vez de ficar dando erro para sempre ao tentar conectar.
    if (!wuzapi.tokenInvalido(e)) throw e;
    D.log?.('⚠️', `WuzAPI: instância de ${userName} não existe mais, criando de novo`);
    await criarInstancia();
    await wuzapi.connect(cfg.wuzapi_token, webhook);
  }

  const started = Date.now();
  while (Date.now() - started < 20000) {
    await new Promise(r => setTimeout(r, 1500));
    try {
      if (await wuzapi.getStatus(cfg.wuzapi_token) === 'connected') return { status: 'connected', qr: null };
    } catch (_) {}
    try {
      const qr = await wuzapi.getQr(cfg.wuzapi_token);
      if (qr) return { status: 'connecting', qr };
    } catch (e) {
      if (/logged in/i.test(e.message)) return { status: 'connected', qr: null };
    }
  }
  throw new Error('A WuzAPI não gerou o QR Code. Tente de novo em alguns segundos.');
}

async function currentQr(tenantId) {
  const cfg = getConfig(tenantId);
  if (!cfg.wuzapi_token) return { status: 'disconnected', qr: null };
  let st = 'disconnected';
  try { st = await wuzapi.getStatus(cfg.wuzapi_token); } catch (_) {}
  if (st === 'connected') return { status: st, qr: null };
  return { status: st, qr: await wuzapi.getQr(cfg.wuzapi_token).catch(() => null) };
}

async function disconnect(tenantId) {
  const cfg = getConfig(tenantId);
  if (cfg.wuzapi_token) await wuzapi.logout(cfg.wuzapi_token).catch(() => {});
}

async function setProvider(tenantId, provider) {
  const p = provider === 'wuzapi' ? 'wuzapi' : 'evolution';
  D.db.prepare('UPDATE store_config SET whatsapp_provider=? WHERE tenant_id=?').run(p, tenantId);
  return p;
}

// ==================== Envio (WuzAPI) ====================
// numeros com/sem o 9 depois do DDD — algumas contas de WhatsApp ficaram sem o 9
function phoneVariants(n) {
  const list = [n];
  if (n.startsWith('55') && n.length === 13 && n[4] === '9') list.push(n.slice(0, 4) + n.slice(5));
  if (n.startsWith('55') && n.length === 12 && /[6-9]/.test(n[4])) list.push(n.slice(0, 4) + '9' + n.slice(4));
  return list;
}
const _resolved = new Map();

// Descobre, ANTES de enviar, como o número está registrado no WhatsApp (com ou
// sem o 9). Mandar para a forma errada não dá erro: a mensagem aparece como
// enviada, mas não chega a ninguém. Muitos números antigos do Nordeste (ex: DDD
// 88) estão no WhatsApp sem o 9, enquanto o cadastro do cliente tem o 9.
// A resposta fica guardada 24 h por número, então só a 1ª mensagem consulta.
const _UM_DIA = 24 * 3600 * 1000;
async function destino(tenantId, token, digits) {
  const k = `${tenantId}:${digits}`;
  const known = _resolved.get(k);
  if (known && Date.now() - known.at < (known.ttl || _UM_DIA)) return known.to;
  const variantes = phoneVariants(digits);
  if (variantes.length < 2) return digits; // fixo, outro país etc.: não tem dúvida
  try {
    const users = await wuzapi.checkUsers(token, variantes, 8000);
    const found = users.find(u => (u.IsInWhatsapp || u.isInWhatsapp) && (u.JID || u.jid));
    if (found) {
      const to = String(found.JID || found.jid).split('@')[0].split(':')[0];
      _resolved.set(k, { to, at: Date.now() });
      if (_resolved.size > 20000) _resolved.clear();
      return to;
    }
    // Nenhuma das formas está no WhatsApp: tenta como veio e só pergunta de novo em 1 h
    _resolved.set(k, { to: digits, at: Date.now(), ttl: 3600 * 1000 });
  } catch (e) { /* consulta falhou: envia como veio, sem guardar */ }
  return digits;
}

// opc.semPrevia: sem o card do link (segunda tentativa: a WuzAPI baixa o card
// na hora do envio e, se o site demorar, o envio inteiro falha)
async function sendText(tenantId, phone, text, opc = {}) {
  const cfg = getConfig(tenantId);
  if (!cfg.wuzapi_token) throw new Error('WhatsApp (WuzAPI) não conectado para esta loja');
  // Contato que o WhatsApp mandou sem o número (só o código @lid): responde nele mesmo
  if (/@lid$/.test(String(phone))) return wuzapi.sendText(cfg.wuzapi_token, String(phone), text, opc);
  const n = String(phone || '').replace(/\D/g, '');
  const digits = n.startsWith('55') ? n : `55${n}`;
  const first = await destino(tenantId, cfg.wuzapi_token, digits);
  try {
    return await wuzapi.sendText(cfg.wuzapi_token, first, text, opc);
  } catch (err) {
    if (!/no LID found|not (registered|on whatsapp)|not found|invalid/i.test(err.message)) throw err;
    const users = await wuzapi.checkUsers(cfg.wuzapi_token, phoneVariants(digits)).catch(() => []);
    const found = users.find(u => u.IsInWhatsapp || u.isInWhatsapp);
    if (!found) throw err;
    const to = String(found.JID || found.jid || found.Query).split('@')[0];
    if (to === first) throw err;
    _resolved.set(`${tenantId}:${digits}`, { to, at: Date.now() });
    return wuzapi.sendText(cfg.wuzapi_token, to, text, opc);
  }
}

async function sendPresence(tenantId, phone) {
  const cfg = getConfig(tenantId);
  if (!cfg.wuzapi_token) return;
  await wuzapi.sendPresence(cfg.wuzapi_token, String(phone || '').replace(/\D/g, '')).catch(() => {});
}

// imageBase64 aceita data URL completa ou base64 puro (mesmo padrão do sendWAImage do Evolution)
async function sendImage(tenantId, phone, imageBase64, caption) {
  const cfg = getConfig(tenantId);
  if (!cfg.wuzapi_token) throw new Error('WhatsApp (WuzAPI) não conectado para esta loja');
  const n = String(phone || '').replace(/\D/g, '');
  const digits = n.startsWith('55') ? n : `55${n}`;
  const first = await destino(tenantId, cfg.wuzapi_token, digits);
  return wuzapi.sendImage(cfg.wuzapi_token, first, imageBase64, caption || '');
}

// opts: { title, text, footer, buttonText, sections:[{title, rows:[{id,title,description}]}] }
// Lista interativa nativa do WhatsApp — usada pelo catálogo de pedido por voz (categorias, itens, sabores de pizza).
async function sendList(tenantId, phone, opts) {
  const cfg = getConfig(tenantId);
  if (!cfg.wuzapi_token) throw new Error('WhatsApp (WuzAPI) não conectado para esta loja');
  const n = String(phone || '').replace(/\D/g, '');
  const digits = n.startsWith('55') ? n : `55${n}`;
  const first = await destino(tenantId, cfg.wuzapi_token, digits);
  return wuzapi.sendList(cfg.wuzapi_token, first, opts);
}

// opts: { text, footer, buttons:[{id,text}], image }
// Igual ao sendText: se o número não existir assim no WhatsApp (com/sem o 9), acha o certo e tenta de novo.
async function sendButtons(tenantId, phone, opts) {
  const cfg = getConfig(tenantId);
  if (!cfg.wuzapi_token) throw new Error('WhatsApp (WuzAPI) não conectado para esta loja');
  const n = String(phone || '').replace(/\D/g, '');
  const digits = n.startsWith('55') ? n : `55${n}`;
  const first = await destino(tenantId, cfg.wuzapi_token, digits);
  try {
    return await wuzapi.sendButtons(cfg.wuzapi_token, first, opts);
  } catch (err) {
    if (!/no LID found|not (registered|on whatsapp)|not found|invalid/i.test(err.message)) throw err;
    const users = await wuzapi.checkUsers(cfg.wuzapi_token, phoneVariants(digits)).catch(() => []);
    const found = users.find(u => u.IsInWhatsapp || u.isInWhatsapp);
    if (!found) throw err;
    const to = String(found.JID || found.jid || found.Query).split('@')[0];
    if (to === first) throw err;
    _resolved.set(`${tenantId}:${digits}`, { to, at: Date.now() });
    return wuzapi.sendButtons(cfg.wuzapi_token, to, opts);
  }
}

// opts: { text, footer, cards:[{ image, text, footer, buttons:[{id,text}] }] }
// Carrossel nativo (cartões com foto e botão) — usado no pedido pelo WhatsApp.
async function sendCarousel(tenantId, phone, opts) {
  const cfg = getConfig(tenantId);
  if (!cfg.wuzapi_token) throw new Error('WhatsApp (WuzAPI) não conectado para esta loja');
  const n = String(phone || '').replace(/\D/g, '');
  const digits = n.startsWith('55') ? n : `55${n}`;
  const first = await destino(tenantId, cfg.wuzapi_token, digits);
  return wuzapi.sendCarousel(cfg.wuzapi_token, first, opts);
}

// tipo: 'image' | 'video' | 'audio' | 'document'
async function downloadMedia(tenantId, tipo, media) {
  const cfg = getConfig(tenantId);
  if (!cfg.wuzapi_token) throw new Error('WhatsApp (WuzAPI) não conectado para esta loja');
  return wuzapi.downloadMedia(cfg.wuzapi_token, tipo, media);
}

// ==================== Bot-echo suppression ====================
// Quando o robo manda uma mensagem via WuzAPI (sendWA), o proprio webhook da
// WuzAPI ecoa essa mensagem de volta como fromMe:true — sem isso, o sistema
// pensaria que um HUMANO (gestor) mandou a mensagem e pausaria a IA nela mesma.
// Guarda o ID por ate 6h (tempo de sobra pra qualquer atraso de webhook).
const _botSent = new Map();
const _BOT_SENT_TTL = 6 * 3600 * 1000;

function markBotSent(id) {
  if (!id) return;
  _botSent.set(id, Date.now());
  if (_botSent.size > 2000) {
    const cutoff = Date.now() - _BOT_SENT_TTL;
    for (const [k, t] of _botSent) if (t < cutoff) _botSent.delete(k);
  }
}

function wasBotSent(id) {
  if (!id) return false;
  const t = _botSent.get(id);
  if (t === undefined) return false;
  if (Date.now() - t > _BOT_SENT_TTL) { _botSent.delete(id); return false; }
  return true;
}

// ── O eco às vezes chega ANTES da resposta do envio ──
// Aí o ID ainda não está guardado e a mensagem do robô parecia ser do gestor:
// o robô ficava 30 min mudo para aquele cliente. Por isso o envio é anotado
// antes de começar (loja + 8 últimos dígitos + texto).
const _emEnvio = new Map();
const _fim8 = v => String(v || '').split('@')[0].split(':')[0].replace(/\D/g, '').slice(-8);
const _soTexto = v => String(v || '').replace(/\s+/g, ' ').trim();
function marcarEnvio(tenantId, phone, texto) {
  const k = `${tenantId}:${_fim8(phone)}`;
  const e = { texto: texto === undefined || texto === null ? null : _soTexto(texto), ate: Date.now() + 100 * 1000 };
  const lista = (_emEnvio.get(k) || []).filter(x => x.ate > Date.now());
  lista.push(e); _emEnvio.set(k, lista);
  if (_emEnvio.size > 5000) for (const [kk, l] of _emEnvio) if (!l.some(x => x.ate > Date.now())) _emEnvio.delete(kk);
  return () => { e.ate = Date.now() + 15 * 1000; }; // terminou: ainda espera o eco por 15 s
}
function _ehEcoDoRobo(tenantId, phone, texto) {
  const t = _soTexto(texto);
  return (_emEnvio.get(`${tenantId}:${_fim8(phone)}`) || []).some(e => e.ate > Date.now() && (e.texto === null || !t || e.texto === t));
}

// ── Mensagem que saiu da loja: foi o gestor digitando? ──
// Só o gestor de verdade silencia o robô. Não conta:
//  - o próprio robô (ID guardado ou envio em andamento);
//  - a saudação/ausência automática do WhatsApp Business: sai até 5 s depois
//    da mensagem do cliente, tempo em que ninguém lê e digita uma resposta.
//    Se o gestor já estava na conversa, vale como mensagem dele.
const _ultimaDoCliente = new Map();
const _decididas = new Map(); // a mesma mensagem é avaliada em mais de um lugar
function clienteFalou(tenantId, phone) {
  _ultimaDoCliente.set(`${tenantId}:${_fim8(phone)}`, Date.now());
  if (_ultimaDoCliente.size > 20000) _ultimaDoCliente.clear();
}
function foiGestor(tenantId, phone, msgId, texto, jaPausado) {
  const k = `${tenantId}:${msgId}`;
  if (msgId && _decididas.has(k)) return _decididas.get(k);
  let r = true;
  if (wasBotSent(msgId)) r = false;
  else if (_ehEcoDoRobo(tenantId, phone, texto)) { markBotSent(msgId); r = false; }
  else if (!jaPausado && Date.now() - (_ultimaDoCliente.get(`${tenantId}:${_fim8(phone)}`) || 0) <= 5000) {
    r = false;
    D?.log?.('ℹ️', `[PAUSA] mensagem automática do WhatsApp Business para ${phone}: o robô continua ativo [${tenantId}]`);
  }
  if (msgId) { _decididas.set(k, r); if (_decididas.size > 5000) _decididas.delete(_decididas.keys().next().value); }
  return r;
}

// ── Contato oculto (LID) ──
// O WhatsApp às vezes manda só um código no lugar do número. Quando o número
// vem junto, guardamos o par para usar nas mensagens em que ele não vier.
function _lidGuardar(tenantId, lid, phone) {
  if (!tenantId || !lid || !phone) return;
  try { D.db.prepare('INSERT INTO wa_lid (tenant_id,lid,phone) VALUES (?,?,?) ON CONFLICT(tenant_id,lid) DO UPDATE SET phone=excluded.phone WHERE phone<>excluded.phone').run(tenantId, lid, phone); } catch (e) {}
}
function _lidBuscar(tenantId, lid) {
  try { return D.db.prepare('SELECT phone FROM wa_lid WHERE tenant_id=? AND lid=?').get(tenantId, lid)?.phone || ''; } catch (e) { return ''; }
}

// ==================== Webhook: WuzAPI -> formato Baileys ====================

function webhookSecretMatches(tenantId, secret) {
  const cfg = getConfig(tenantId);
  const s = cfg.wuzapi_webhook_secret || '';
  return !!s && String(secret || '').length === s.length &&
    crypto.timingSafeEqual(Buffer.from(String(secret)), Buffer.from(s));
}

// Recebe o corpo cru do webhook da WuzAPI ({type:'Message', event:{Info,Message}})
// e devolve uma lista de mensagens no MESMO formato que o webhook da Evolution ja produz
// (m.key.remoteJid/id/fromMe, m.messageTimestamp, m.pushName, m.message.*) — o resto do
// sistema (salvar em wa_messages, SSE, pausa da IA) continua identico para os dois motores.
function normalizeWuzToBaileys(body, tenantId) {
  if (body?.type !== 'Message' || !body.event) return [];
  const info = body.event.Info || {};
  const message = body.event.Message || {};
  const chat = String(info.Chat || '');
  if (info.IsGroup || chat.endsWith('@g.us') || chat.startsWith('status@') || chat.endsWith('@newsletter')) return [];

  // Contas novas mandam o numero real como LID (@lid); o numero de verdade vem em SenderAlt/RecipientAlt.
  // Em mensagem recebida, quem pode vir em @lid e o Sender (o contato) -> resolve com SenderAlt.
  // Em mensagem fromMe (nos enviando pelo proprio zap), o Sender e sempre o nosso numero normal;
  // quem pode vir em @lid ali e o CHAT (o contato pra quem mandamos) -> resolve com RecipientAlt.
  // Sem esse segundo caso, uma resposta manual pra um contato "LID" grava um remoteJid tipo
  // "xxxx@lid" que nunca bate com a chave (pausa:tenant:telefone) usada pelas mensagens recebidas
  // desse mesmo contato, e a IA nao pausa quando o gestor assume a conversa.
  const rawSender = String(info.Sender || chat || '');
  const senderAlt = String(info.SenderAlt || '');
  const recipientAlt = String(info.RecipientAlt || '');
  let remoteJid = chat || rawSender;
  if (remoteJid.endsWith('@lid')) {
    if (remoteJid === chat && recipientAlt.endsWith('@s.whatsapp.net')) remoteJid = recipientAlt;
    else if (senderAlt.endsWith('@s.whatsapp.net') && !info.IsFromMe) remoteJid = senderAlt;
    else if (rawSender.endsWith('@s.whatsapp.net') && !info.IsFromMe) remoteJid = rawSender;
    const lid = chat.split('@')[0].split(':')[0];
    if (remoteJid.endsWith('@s.whatsapp.net')) _lidGuardar(tenantId, lid, remoteJid.split('@')[0].split(':')[0]);
    else { const f = _lidBuscar(tenantId, lid); if (f) remoteJid = f + '@s.whatsapp.net'; }
  }
  // Sem o número do aparelho ("5588...:12@s.whatsapp.net")
  remoteJid = remoteJid.replace(/:\d+@/, '@');

  return [{
    key: {
      remoteJid,
      id: info.ID,
      fromMe: !!info.IsFromMe
    },
    messageTimestamp: info.Timestamp ? Math.floor(new Date(info.Timestamp).getTime() / 1000) : Math.floor(Date.now() / 1000),
    pushName: info.PushName || '',
    message
  }];
}

module.exports = {
  init,
  isWuzapi,
  getConfig,
  status,
  connect,
  currentQr,
  disconnect,
  setProvider,
  sendText,
  sendPresence,
  sendImage,
  sendList,
  sendButtons,
  sendCarousel,
  downloadMedia,
  webhookSecretMatches,
  normalizeWuzToBaileys,
  markBotSent,
  wasBotSent,
  marcarEnvio,
  clienteFalou,
  foiGestor
};
