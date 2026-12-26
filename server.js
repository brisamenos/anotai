// ═══════════════════════════════════════════════════════
// ESTIMA FOOD — Servidor Multi-Tenant (SQLite + REST + SSE)
// ═══════════════════════════════════════════════════════
'use strict'

const http   = require('http')
const fs     = require('fs')
const path   = require('path')
const crypto = require('crypto')
const zlib   = require('zlib')
const Database = require('better-sqlite3')

// ── Todas as rotas especiais em um único arquivo — edite só routes.js ──
const handleRoutes = require('./routes')
const { buildOrderTrackingMessage } = require('./order-message')
const phoneUtils = require('./phone-utils')
const _tenantWa = require('./tenant-wa') // WhatsApp de cada loja: Evolution (como sempre foi) ou WuzAPI (alternativa leve)
const _waCardFoto = require('./wa-card-foto') // foto dos cartões do carrossel no pedido pelo WhatsApp
const _areaEntrega = require('./area-entrega')
const tvIndoor = require('./tv-indoor') // TV indoor: vídeos da loja na TV do estabelecimento
const estima = require('./estima') // Estima: assistente de voz do gestor (add-on por loja)
const outdoor = require('./outdoor')    // Outdoor: rede de TVs com anunciantes (produto separado) // conta da taxa por distância (mesma do cardápio e do gestor)

const PORT        = process.env.PORT           || 3001
const EVO_URL     = (process.env.EVOLUTION_URL || 'https://projeto-evolution-api.xtknqq.easypanel.host').replace(/\/+$/,'')
const EVO_KEY     = process.env.EVOLUTION_KEY  || '429683C4C977415CAAFCCE10F7D57E11'
const EVO_INST    = process.env.EVOLUTION_INST || 'estima-food'
const PUBLIC_BASE_URL = (process.env.PUBLIC_BASE_URL || process.env.APP_URL || process.env.BASE_URL || 'https://estimafood.evocrm.sbs').replace(/\/+$/,'')
const LOCAL_DATA_DIR = path.join(__dirname, '.dev-data')
const DB_PATH     = process.env.DB_PATH        || (process.platform === 'win32' ? path.join(LOCAL_DATA_DIR, 'estima.db') : '/app/data/estima.db')
const MP_TOKEN    = process.env.MP_ACCESS_TOKEN || ''   // Token do Mercado Pago (prod ou test)
const TAXA_PIX    = parseFloat(process.env.TAXA_PIX || '1.00')  // R$1,00 fixo por pagamento
const UPLOADS_DIR = process.env.UPLOADS_DIR    || (process.platform === 'win32' ? path.join(LOCAL_DATA_DIR, 'uploads') : '/app/data/uploads')
// Ícones padrão de açougue customizados pelo admin ficam aqui — dentro do
// volume persistente /app/data, e não em cardapio/img (que faz parte do
// código-fonte e é sobrescrito a cada deploy).
const ICONES_PADRAO_DIR = path.join(UPLOADS_DIR, 'icones-padrao')
const BACKUP_PATH = path.join(path.dirname(DB_PATH), 'backup.json')

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true })
fs.mkdirSync(UPLOADS_DIR, { recursive: true })
fs.mkdirSync(ICONES_PADRAO_DIR, { recursive: true })

function log(emoji, msg, data) {
  const t = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })
  console.log(`[${t}] ${emoji}  ${msg}`, data ? JSON.stringify(data) : '')
}

// Rede de segurança: um erro inesperado numa rotina (job, webhook, etc.) não
// pode derrubar o sistema de TODAS as lojas. Registra no log e segue no ar.
// Procure no log por "ERRO NÃO TRATADO" para achar a causa.
process.on('unhandledRejection', (e) => {
  try { log('🔥', 'ERRO NÃO TRATADO (promessa): ' + (e && e.stack ? e.stack : String(e))) } catch (_) {}
})
process.on('uncaughtException', (e) => {
  try { log('🔥', 'ERRO NÃO TRATADO: ' + (e && e.stack ? e.stack : String(e))) } catch (_) {}
})
// Memória a cada 5 min no log: se o EasyPanel reiniciar o sistema por falta de
// memória, a última linha antes da queda mostra quanto estava usando.
setInterval(() => {
  try { const m = process.memoryUsage(); log('📊', `Memória: ${Math.round(m.rss / 1048576)} MB em uso (heap ${Math.round(m.heapUsed / 1048576)} MB)`) } catch (_) {}
}, 5 * 60 * 1000).unref()

const _dbExistia = fs.existsSync(DB_PATH)
log('💾', `Banco: ${DB_PATH}`)
log(_dbExistia ? '✅' : '🆕', _dbExistia
  ? 'Banco existente encontrado — dados preservados'
  : 'Banco NOVO — se aparecer após deploy, o volume /app/data NÃO está montado!')
log('📁', `Uploads: ${UPLOADS_DIR}`)

// ════════════════════════════════════════════════════════
// BANCO SQLite
// ════════════════════════════════════════════════════════
const db = new Database(DB_PATH)
db.pragma('journal_mode = WAL')
db.pragma('synchronous = NORMAL')
db.pragma('cache_size = -16384')
db.pragma('temp_store = MEMORY')
db.pragma('mmap_size = 134217728')
db.pragma('foreign_keys = ON')
// Sem isso, quando duas escritas chegam quase juntas (ex: dois dispositivos
// salvando ao mesmo tempo), a segunda falha na hora com "database is locked"
// em vez de simplesmente esperar a primeira terminar (que leva milissegundos)
// e seguir normalmente. 5s é bem mais que suficiente pra qualquer escrita
// individual — só evita a falha de corrida entre dispositivos.
db.pragma('busy_timeout = 5000')

db.exec(`
  CREATE TABLE IF NOT EXISTS tenants (
    id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(8)))),
    nome TEXT NOT NULL, plano TEXT DEFAULT 'basic', ativo INTEGER DEFAULT 1,
    slug TEXT UNIQUE, expires_at TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS sys_users (
    id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(8)))),
    tenant_id TEXT REFERENCES tenants(id) ON DELETE CASCADE,
    nome TEXT NOT NULL, email TEXT UNIQUE NOT NULL,
    senha_hash TEXT NOT NULL, role TEXT DEFAULT 'gestor',
    ativo INTEGER DEFAULT 1, ultimo_acesso TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS store_config (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id TEXT UNIQUE NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    store_open INTEGER DEFAULT 1, caixa_open INTEGER DEFAULT 0,
    delivery_fee_config TEXT DEFAULT '{}', fid_config TEXT DEFAULT '{}',
    evo_automacoes TEXT DEFAULT '{}', evo_aniv_last TEXT,
    wa_server_url TEXT, sidebar_state TEXT DEFAULT '{}',
    store_name TEXT, store_descricao TEXT,
    store_logo_url TEXT, store_banner_url TEXT,
    store_cor TEXT DEFAULT '#3b82f6',
    store_tempo_entrega TEXT DEFAULT '30-45 min',
    store_tempo_retirada TEXT DEFAULT '30-40 min',
    store_avaliacao TEXT DEFAULT '5.0',
    store_whatsapp TEXT, gestor_tema TEXT,
    order_auto_reset_daily INTEGER DEFAULT 0,
    order_auto_reset_last_date TEXT
  );
  CREATE TABLE IF NOT EXISTS categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name TEXT NOT NULL, label TEXT, type TEXT DEFAULT 'Itens principais',
    promo INTEGER DEFAULT 0, emoji TEXT, sort_order INTEGER DEFAULT 0, ativo INTEGER DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS menu_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name TEXT NOT NULL, description TEXT, price REAL NOT NULL,
    price_old REAL, category_id INTEGER REFERENCES categories(id),
    cat TEXT, cat_key TEXT, emoji TEXT, image_url TEXT,
    promo INTEGER DEFAULT 0, status TEXT DEFAULT 'ativo',
    item_type TEXT DEFAULT 'normal',
    allow_half INTEGER DEFAULT 0, max_flavors INTEGER DEFAULT 1,
    days TEXT DEFAULT '[1,1,1,1,1,1,1]',
    ingredients TEXT DEFAULT '[]',
    fiscal_ncm TEXT, fiscal_cfop TEXT, fiscal_icms_origem TEXT,
    fiscal_icms_situacao TEXT, fiscal_cest TEXT, fiscal_unidade TEXT,
    fiscal_codigo_produto TEXT, fiscal_pis_situacao TEXT, fiscal_cofins_situacao TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS cupons (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    code TEXT NOT NULL, type TEXT DEFAULT 'percent', value REAL NOT NULL,
    min_order REAL DEFAULT 0, uses_left INTEGER DEFAULT -1,
    ativo INTEGER DEFAULT 1, expires_at TEXT,
    UNIQUE(tenant_id, code)
  );
  CREATE TABLE IF NOT EXISTS mesas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    num INTEGER NOT NULL, status TEXT DEFAULT 'free',
    guests INTEGER DEFAULT 0, opened_at TEXT,
    total REAL DEFAULT 0, pag_forma TEXT,
    taxa_servico REAL DEFAULT 0,
    clientes_json TEXT DEFAULT '[]',
    pagamentos_json TEXT DEFAULT '[]',
    updated_at TEXT DEFAULT (datetime('now')),
    UNIQUE(tenant_id, num)
  );
  CREATE TABLE IF NOT EXISTS garcons (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    nome TEXT NOT NULL, usuario TEXT NOT NULL, senha TEXT NOT NULL,
    ativo INTEGER DEFAULT 1,
    UNIQUE(tenant_id, usuario)
  );
  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    client TEXT, phone TEXT, addr TEXT, items TEXT DEFAULT '[]',
    total REAL DEFAULT 0, taxa REAL DEFAULT 0, pag TEXT DEFAULT 'dinheiro',
    troco REAL, status TEXT DEFAULT 'analise', mesa_num INTEGER,
    garcom_id INTEGER, garcom_nome TEXT, customer_id INTEGER,
    client_request_id TEXT,
    session_ref TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS fiscal_config (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id TEXT UNIQUE NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    enabled INTEGER DEFAULT 0,
    ambiente TEXT DEFAULT 'homologacao',
    emit_mode TEXT DEFAULT 'fechamento',
    token_homologacao TEXT,
    token_producao TEXT,
    cnpj_emitente TEXT,
    inscricao_estadual_emitente TEXT,
    regime_tributario_emitente TEXT DEFAULT '1',
    nome_emitente TEXT,
    nome_fantasia_emitente TEXT,
    telefone_emitente TEXT,
    logradouro_emitente TEXT,
    numero_emitente TEXT,
    bairro_emitente TEXT,
    municipio_emitente TEXT,
    uf_emitente TEXT DEFAULT 'CE',
    cep_emitente TEXT,
    csc_id TEXT,
    csc_token TEXT,
    serie TEXT,
    proximo_numero INTEGER,
    natureza_operacao TEXT DEFAULT 'VENDA AO CONSUMIDOR',
    ncm_padrao TEXT,
    cfop_padrao TEXT DEFAULT '5102',
    icms_origem_padrao TEXT DEFAULT '0',
    icms_situacao_padrao TEXT DEFAULT '102',
    unidade_padrao TEXT DEFAULT 'UN',
    updated_at TEXT DEFAULT (datetime('now')),
    created_at TEXT DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS fiscal_nfce (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    origem_tipo TEXT DEFAULT 'order',
    origem_id TEXT,
    order_id INTEGER,
    mesa_num INTEGER,
    session_ref TEXT,
    referencia TEXT NOT NULL,
    ambiente TEXT DEFAULT 'homologacao',
    status TEXT DEFAULT 'pendente',
    total REAL DEFAULT 0,
    forma_pagamento TEXT,
    payload_json TEXT DEFAULT '{}',
    response_json TEXT DEFAULT '{}',
    chave_nfe TEXT,
    numero TEXT,
    serie TEXT,
    protocolo TEXT,
    caminho_xml TEXT,
    caminho_danfe TEXT,
    qr_code TEXT,
    mensagem TEXT,
    emitted_at TEXT,
    canceled_at TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now')),
    UNIQUE(tenant_id, referencia)
  );
  CREATE INDEX IF NOT EXISTS idx_fiscal_nfce_tenant_status ON fiscal_nfce(tenant_id, status, created_at);
  CREATE INDEX IF NOT EXISTS idx_fiscal_nfce_origem ON fiscal_nfce(tenant_id, origem_tipo, origem_id);
  CREATE TABLE IF NOT EXISTS chat_threads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    order_id INTEGER NOT NULL,
    order_num INTEGER,
    client TEXT,
    phone TEXT NOT NULL,
    status TEXT DEFAULT 'open',
    last_message TEXT,
    last_sender TEXT,
    last_at TEXT DEFAULT (datetime('now')),
    unread_store INTEGER DEFAULT 0,
    unread_client INTEGER DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now')),
    UNIQUE(tenant_id, order_id)
  );
  CREATE TABLE IF NOT EXISTS chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    thread_id INTEGER NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE,
    order_id INTEGER NOT NULL,
    sender TEXT NOT NULL,
    author_name TEXT,
    body TEXT NOT NULL,
    kind TEXT DEFAULT 'text',
    created_at TEXT DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS order_chat_threads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    order_id INTEGER NOT NULL,
    order_num INTEGER,
    client TEXT,
    phone TEXT NOT NULL,
    status TEXT DEFAULT 'open',
    last_message TEXT,
    last_sender TEXT,
    last_at TEXT DEFAULT (datetime('now')),
    unread_store INTEGER DEFAULT 0,
    unread_client INTEGER DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS order_chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    thread_id INTEGER NOT NULL REFERENCES order_chat_threads(id) ON DELETE CASCADE,
    order_id INTEGER NOT NULL,
    sender TEXT NOT NULL,
    author_name TEXT,
    body TEXT NOT NULL,
    kind TEXT DEFAULT 'text',
    created_at TEXT DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS order_chat_drafts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    thread_id INTEGER NOT NULL REFERENCES order_chat_threads(id) ON DELETE CASCADE,
    phone TEXT NOT NULL,
    client TEXT,
    items TEXT DEFAULT '[]',
    delivery_type TEXT,
    addr TEXT,
    pag TEXT,
    step TEXT DEFAULT 'items',
    status TEXT DEFAULT 'draft',
    meta TEXT DEFAULT '{}',
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now')),
    UNIQUE(tenant_id, thread_id)
  );
  CREATE TABLE IF NOT EXISTS movimentos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    description TEXT, tipo TEXT DEFAULT 'entrada', val REAL DEFAULT 0,
    pag TEXT, time TEXT DEFAULT (datetime('now')),
    created_at TEXT DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS estoque (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name TEXT NOT NULL, qty REAL DEFAULT 0, unit TEXT DEFAULT 'un',
    min_qty REAL DEFAULT 0, cost REAL DEFAULT 0,
    updated_at TEXT DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS fidelidade (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name TEXT NOT NULL, phone TEXT, birthday TEXT, pts INTEGER DEFAULT 0,
    max_pts INTEGER DEFAULT 500, orders_count INTEGER DEFAULT 0,
    resgates INTEGER DEFAULT 0, created_at TEXT DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS customers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name TEXT, phone TEXT, addr TEXT, orders_count INTEGER DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now')),
    UNIQUE(tenant_id, phone)
  );
  CREATE TABLE IF NOT EXISTS customer_enderecos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    customer_id INTEGER NOT NULL,
    label TEXT,
    cep TEXT, rua TEXT, numero TEXT, bairro TEXT, complemento TEXT, referencia TEXT,
    is_default INTEGER DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_customer_enderecos_cliente ON customer_enderecos(tenant_id, customer_id);
  CREATE TABLE IF NOT EXISTS ratings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    order_id INTEGER, client TEXT, phone TEXT,
    nota INTEGER NOT NULL DEFAULT 5, comentario TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS pagamentos_pix (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    order_id INTEGER,
    mp_payment_id TEXT UNIQUE,
    mp_external_ref TEXT,
    valor REAL NOT NULL,
    taxa REAL NOT NULL DEFAULT 1.0,
    valor_liquido REAL NOT NULL,
    status TEXT DEFAULT 'pendente',
    payer_name TEXT, payer_doc TEXT,
    qr_code TEXT, qr_code_base64 TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    paid_at TEXT
  );
  CREATE TABLE IF NOT EXISTS saques (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    tenant_nome TEXT,
    valor_solicitado REAL NOT NULL,
    num_pagamentos INTEGER DEFAULT 0,
    taxa_total REAL DEFAULT 0,
    valor_liquido REAL NOT NULL,
    pix_key TEXT NOT NULL,
    pix_key_tipo TEXT DEFAULT 'aleatoria',
    status TEXT DEFAULT 'pendente',
    obs_admin TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    paid_at TEXT
  );
  CREATE TABLE IF NOT EXISTS admin_alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tipo TEXT DEFAULT 'aviso',
    titulo TEXT,
    mensagem TEXT NOT NULL,
    display_mode TEXT DEFAULT 'banner',
    bg_color TEXT DEFAULT '',
    text_color TEXT DEFAULT '',
    font_family TEXT DEFAULT '',
    target_all INTEGER DEFAULT 1,
    target_tenants TEXT DEFAULT '[]',
    ativo INTEGER DEFAULT 1,
    created_by TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now')),
    expires_at TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_pix_tenant    ON pagamentos_pix(tenant_id);
  CREATE INDEX IF NOT EXISTS idx_pix_status    ON pagamentos_pix(tenant_id, status);
  CREATE INDEX IF NOT EXISTS idx_saques_tenant ON saques(tenant_id);
  CREATE INDEX IF NOT EXISTS idx_admin_alerts_ativo ON admin_alerts(ativo, created_at);
  CREATE INDEX IF NOT EXISTS idx_orders_tenant     ON orders(tenant_id);
  CREATE INDEX IF NOT EXISTS idx_orders_status     ON orders(tenant_id, status);
  CREATE INDEX IF NOT EXISTS idx_orders_phone      ON orders(tenant_id, phone);
  CREATE INDEX IF NOT EXISTS idx_order_chat_threads_tenant_last ON order_chat_threads(tenant_id, last_at);
  CREATE INDEX IF NOT EXISTS idx_order_chat_threads_order ON order_chat_threads(tenant_id, order_id);
  CREATE INDEX IF NOT EXISTS idx_order_chat_threads_phone ON order_chat_threads(tenant_id, phone);
  CREATE INDEX IF NOT EXISTS idx_order_chat_messages_thread ON order_chat_messages(tenant_id, thread_id, id);
  CREATE INDEX IF NOT EXISTS idx_order_chat_drafts_thread ON order_chat_drafts(tenant_id, thread_id);
  CREATE INDEX IF NOT EXISTS idx_menu_tenant       ON menu_items(tenant_id);
  CREATE INDEX IF NOT EXISTS idx_mesas_tenant      ON mesas(tenant_id);
  CREATE INDEX IF NOT EXISTS idx_fidelidade_tenant ON fidelidade(tenant_id);
  CREATE INDEX IF NOT EXISTS idx_customers_phone   ON customers(tenant_id, phone);
`)

// Criação isolada, com seu próprio try/catch — de propósito FORA do bloco
// gigante de cima. Se qualquer outra coisa naquele bloco falhar (banco já
// existente com alguma particularidade, por exemplo), essa tabela ainda
// assim é criada, porque não depende de mais nada ter dado certo antes
// dela. E se por algum motivo essa criação em si falhar, o log mostra
// exatamente o erro, em vez de travar o servidor inteiro escondido lá no
// meio de centenas de outras linhas.
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS pwa_installs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL,
      device_id TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now')),
      UNIQUE(tenant_id, device_id)
    );
    CREATE INDEX IF NOT EXISTS idx_pwa_installs_tenant ON pwa_installs(tenant_id);
  `)
} catch(e) { console.error('⚠️ Falha ao criar tabela pwa_installs:', e.message) }

// ════════════════════════════════════════════════════════
// MIGRATIONS
// ════════════════════════════════════════════════════════
const MIGRATIONS = [
  { version:1,  description:'expires_at em tenants',           up:`ALTER TABLE tenants ADD COLUMN expires_at TEXT` },
  { version:2,  description:'evo_instance em store_config',    up:`ALTER TABLE store_config ADD COLUMN evo_instance TEXT` },
  { version:3,  description:'label/type/promo em categories',  up:[`ALTER TABLE categories ADD COLUMN label TEXT`,`ALTER TABLE categories ADD COLUMN type TEXT DEFAULT 'Itens principais'`,`ALTER TABLE categories ADD COLUMN promo INTEGER DEFAULT 0`,`UPDATE categories SET label = name WHERE label IS NULL`] },
  { version:4,  description:'colunas menu_items',              up:[`ALTER TABLE menu_items ADD COLUMN price_old REAL`,`ALTER TABLE menu_items ADD COLUMN cat TEXT`,`ALTER TABLE menu_items ADD COLUMN cat_key TEXT`,`ALTER TABLE menu_items ADD COLUMN emoji TEXT`,`ALTER TABLE menu_items ADD COLUMN promo INTEGER DEFAULT 0`,`ALTER TABLE menu_items ADD COLUMN item_type TEXT DEFAULT 'normal'`,`ALTER TABLE menu_items ADD COLUMN allow_half INTEGER DEFAULT 0`,`ALTER TABLE menu_items ADD COLUMN max_flavors INTEGER DEFAULT 1`,`ALTER TABLE menu_items ADD COLUMN days TEXT DEFAULT '[1,1,1,1,1,1,1]'`,`ALTER TABLE menu_items ADD COLUMN ingredients TEXT DEFAULT '[]'`] },
  { version:5,  description:'branding store_config',           up:[`ALTER TABLE store_config ADD COLUMN store_name TEXT`,`ALTER TABLE store_config ADD COLUMN store_descricao TEXT`,`ALTER TABLE store_config ADD COLUMN store_logo_url TEXT`,`ALTER TABLE store_config ADD COLUMN store_banner_url TEXT`,`ALTER TABLE store_config ADD COLUMN store_cor TEXT DEFAULT '#3b82f6'`,`ALTER TABLE store_config ADD COLUMN store_tempo_entrega TEXT DEFAULT '30-45 min'`,`ALTER TABLE store_config ADD COLUMN store_avaliacao TEXT DEFAULT '5.0'`,`ALTER TABLE store_config ADD COLUMN store_whatsapp TEXT`] },
  { version:6,  description:'gestor_tema em store_config',     up:`ALTER TABLE store_config ADD COLUMN gestor_tema TEXT` },
  { version:7,  description:'total/pag_forma em mesas',        up:[`ALTER TABLE mesas ADD COLUMN total REAL DEFAULT 0`,`ALTER TABLE mesas ADD COLUMN pag_forma TEXT`] },
  { version:8,  description:'ia_config em store_config',       up:`ALTER TABLE store_config ADD COLUMN ia_config TEXT` },
  { version:9,  description:'tenant _global',                  up:[`INSERT OR IGNORE INTO tenants (id,nome,plano,slug) VALUES ('_global','Global Config','premium','_global')`,`INSERT OR IGNORE INTO store_config (tenant_id) VALUES ('_global')`] },
  { version:10, description:'horarios_config em store_config', up:`ALTER TABLE store_config ADD COLUMN horarios_config TEXT` },
  { version:11, description:'colunas customers',               up:[`ALTER TABLE customers ADD COLUMN total_spent REAL DEFAULT 0`,`ALTER TABLE customers ADD COLUMN last_order_at TEXT`,`ALTER TABLE customers ADD COLUMN email TEXT`,`ALTER TABLE customers ADD COLUMN birthday TEXT`] },
  { version:12, description:'senha_hash em customers',         up:`ALTER TABLE customers ADD COLUMN senha_hash TEXT` },
  { version:13, description:'customer_id em orders',           up:`ALTER TABLE orders ADD COLUMN customer_id INTEGER` },
  { version:14, description:'tabela ratings',                  up:`CREATE TABLE IF NOT EXISTS ratings (id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, order_id INTEGER, client TEXT, phone TEXT, nota INTEGER NOT NULL DEFAULT 5, comentario TEXT, created_at TEXT DEFAULT (datetime('now')))` },
  { version:15, description:'troco em orders',                 up:`ALTER TABLE orders ADD COLUMN troco REAL` },
  { version:16, description:'order_num_offset em store_config', up:`ALTER TABLE store_config ADD COLUMN order_num_offset INTEGER DEFAULT 0` },
  { version:17, description:'tabelas pix e saques',             up:[
    `CREATE TABLE IF NOT EXISTS pagamentos_pix (id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, order_id INTEGER, mp_payment_id TEXT UNIQUE, mp_external_ref TEXT, valor REAL NOT NULL, taxa REAL NOT NULL DEFAULT 1.0, valor_liquido REAL NOT NULL, status TEXT DEFAULT 'pendente', payer_name TEXT, payer_doc TEXT, qr_code TEXT, qr_code_base64 TEXT, created_at TEXT DEFAULT (datetime('now')), paid_at TEXT)`,
    `CREATE TABLE IF NOT EXISTS saques (id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, tenant_nome TEXT, valor_solicitado REAL NOT NULL, num_pagamentos INTEGER DEFAULT 0, taxa_total REAL DEFAULT 0, valor_liquido REAL NOT NULL, pix_key TEXT NOT NULL, pix_key_tipo TEXT DEFAULT 'aleatoria', status TEXT DEFAULT 'pendente', obs_admin TEXT, created_at TEXT DEFAULT (datetime('now')), paid_at TEXT)`,
    `CREATE INDEX IF NOT EXISTS idx_pix_tenant ON pagamentos_pix(tenant_id)`,
    `CREATE INDEX IF NOT EXISTS idx_saques_tenant ON saques(tenant_id)`
  ]},
  { version:18, description:'custom_groups e destaque em menu_items', up:[
    `ALTER TABLE menu_items ADD COLUMN custom_groups TEXT DEFAULT '[]'`,
    `ALTER TABLE menu_items ADD COLUMN destaque INTEGER DEFAULT 0`
  ]},
  { version:19, description:'sort_order em menu_items', up:`ALTER TABLE menu_items ADD COLUMN sort_order INTEGER DEFAULT 0` },
  { version:20, description:'cashback em customers e store_config', up:[
    `ALTER TABLE customers ADD COLUMN cashback_saldo REAL DEFAULT 0`,
    `ALTER TABLE store_config ADD COLUMN cashback_config TEXT DEFAULT '{}'`,
  ]},
  { version:21, description:'pedido_minimo, endereco, gps e tipos_entrega em store_config', up:[
    `ALTER TABLE store_config ADD COLUMN pedido_minimo REAL DEFAULT 0`,
    `ALTER TABLE store_config ADD COLUMN store_address TEXT`,
    `ALTER TABLE store_config ADD COLUMN store_lat REAL`,
    `ALTER TABLE store_config ADD COLUMN store_lng REAL`,
    `ALTER TABLE store_config ADD COLUMN tipos_entrega TEXT DEFAULT '["delivery","retirada","mesa"]'`,
  ]},
  { version:22, description:'tabela pagamentos_cartao e mp_public_key em store_config', up:[
    `CREATE TABLE IF NOT EXISTS pagamentos_cartao (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      order_id INTEGER,
      mp_payment_id TEXT UNIQUE,
      mp_external_ref TEXT,
      valor REAL NOT NULL,
      status TEXT DEFAULT 'pendente',
      status_detail TEXT,
      payer_name TEXT,
      payer_email TEXT,
      last_four_digits TEXT,
      payment_method_id TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      paid_at TEXT
    )`,
    `CREATE INDEX IF NOT EXISTS idx_cartao_tenant ON pagamentos_cartao(tenant_id)`,
    `CREATE INDEX IF NOT EXISTS idx_cartao_status ON pagamentos_cartao(tenant_id, status)`,
  ]},
  { version:23, description:'tabela wa_messages (cache de msgs WhatsApp)', up:[
    `CREATE TABLE IF NOT EXISTS wa_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      remote_jid TEXT NOT NULL,
      msg_id TEXT NOT NULL,
      payload TEXT NOT NULL,
      from_me INTEGER DEFAULT 0,
      ts INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now')),
      UNIQUE(tenant_id, msg_id)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_wa_jid ON wa_messages(tenant_id, remote_jid, ts)`
  ]},
  { version:24, description:'segmento em tenants (restaurante|acougue)', up:
    `ALTER TABLE tenants ADD COLUMN segmento TEXT DEFAULT 'restaurante'`
  },
  { version:25, description:'tabela print_jobs (fila de impressão para agente local)', up:
    `CREATE TABLE IF NOT EXISTS print_jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL,
      html TEXT NOT NULL,
      format TEXT DEFAULT 'A4',
      printer TEXT,
      status TEXT DEFAULT 'pending',
      error TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      done_at TEXT
    )`
  },
  { version:26, description:'print_config em store_config', up:
    `ALTER TABLE store_config ADD COLUMN print_config TEXT`
  },
  { version:27, description:'store_tema em store_config (tema visual do cardapio publico)', up:
    `ALTER TABLE store_config ADD COLUMN store_tema TEXT DEFAULT 'classico'`
  },
  { version:28, description:'time e pag_momento em orders', up:[
    `ALTER TABLE orders ADD COLUMN time TEXT`,
    `ALTER TABLE orders ADD COLUMN pag_momento TEXT DEFAULT 'entrega'`
  ]},
  { version:29, description:'cor_texto e cats_carrossel em store_config', up:[
    `ALTER TABLE store_config ADD COLUMN store_cor_texto TEXT`,
    `ALTER TABLE store_config ADD COLUMN cats_carrossel INTEGER DEFAULT 0`
  ]},
  { version:30, description:'order_num sequencial por tenant', up:[
    `ALTER TABLE orders ADD COLUMN order_num INTEGER`
  ]},
  { version:31, description:'taxa_servico_pct em store_config', up:
    `ALTER TABLE store_config ADD COLUMN taxa_servico_pct REAL DEFAULT 0`
  },
  { version:32, description:'tabela radio_messages (áudios push-to-talk com expiração 10h)', up:
    `CREATE TABLE IF NOT EXISTS radio_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL,
      from_id TEXT NOT NULL,
      from_nome TEXT NOT NULL,
      to_id TEXT NOT NULL,
      audio TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now'))
    )`
  },
  { version:33, description:'tabela fornecedores', up:
    `CREATE TABLE IF NOT EXISTS fornecedores (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL,
      nome TEXT NOT NULL,
      contato TEXT,
      telefone TEXT,
      email TEXT,
      cnpj TEXT,
      endereco TEXT,
      obs TEXT,
      ativo INTEGER DEFAULT 1,
      created_at TEXT DEFAULT (datetime('now'))
    )`
  },
  { version:34, description:'tabela contas_pagar', up:
    `CREATE TABLE IF NOT EXISTS contas_pagar (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL,
      descricao TEXT NOT NULL,
      valor REAL NOT NULL,
      vencimento TEXT NOT NULL,
      categoria TEXT DEFAULT 'outros',
      fornecedor_id INTEGER,
      recorrente INTEGER DEFAULT 0,
      recorrencia TEXT,
      status TEXT DEFAULT 'pendente',
      pago_em TEXT,
      obs TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    )`
  },
  { version:35, description:'fornecedor_id no estoque', up:
    `ALTER TABLE estoque ADD COLUMN fornecedor_id INTEGER`
  },
  { version:36, description:'finaliza pedidos entregue antigos (>12h)', up:
    // Pedidos que ficaram em 'entregue' por mais de 12 horas são marcados como 'finalizado'.
    // Motivo: mudança no fluxo de delivery (pronto→saiu→entregue→finalizado) fez com que
    // pedidos antigos, que antes sumiam do kanban ao chegar em 'entregue', passassem a ficar
    // visíveis aguardando clique em "Finalizar" — poluindo o kanban com centenas de pedidos
    // históricos. Esta migração limpa esse backlog uma única vez.
    `UPDATE orders SET status='finalizado' WHERE status='entregue' AND created_at < datetime('now','-12 hours')`
  },
  { version:37, description:'tabela wa_followup_sent (idempotência do follow-up de pedido perdido)', up:[
    `CREATE TABLE IF NOT EXISTS wa_followup_sent (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      phone TEXT NOT NULL,
      tipo TEXT NOT NULL DEFAULT 'pedido_perdido',
      anchor_ts INTEGER NOT NULL,
      sent_at TEXT DEFAULT (datetime('now')),
      UNIQUE(tenant_id, phone, tipo, anchor_ts)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_wa_fup_sent_at ON wa_followup_sent(sent_at)`
  ]},
  { version:38, description:'tabela addons_esgotados (adicionais globalmente esgotados por tenant)', up:[
    `CREATE TABLE IF NOT EXISTS addons_esgotados (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      nome_norm TEXT NOT NULL,
      nome_original TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      UNIQUE(tenant_id, nome_norm)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_addons_esg_tenant ON addons_esgotados(tenant_id)`
  ]},
  { version:39, description:'audit log admin + faturas + updated_at em tenants', up:[
    // updated_at em tenants (usado pelo cálculo de churn: quem ficou inativo nos últimos 30d)
    `ALTER TABLE tenants ADD COLUMN updated_at TEXT`,
    // backfill: usa created_at para registros existentes
    `UPDATE tenants SET updated_at = created_at WHERE updated_at IS NULL`,
    // Audit log: rastreia ações administrativas (deletar/pausar/renovar/cobrar/mudar preço)
    `CREATE TABLE IF NOT EXISTS admin_audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      admin_id TEXT,
      admin_nome TEXT,
      admin_email TEXT,
      acao TEXT NOT NULL,
      alvo_tipo TEXT,
      alvo_id TEXT,
      alvo_nome TEXT,
      detalhes TEXT,
      ip TEXT,
      user_agent TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    )`,
    `CREATE INDEX IF NOT EXISTS idx_audit_acao ON admin_audit_log(acao)`,
    `CREATE INDEX IF NOT EXISTS idx_audit_alvo ON admin_audit_log(alvo_id)`,
    `CREATE INDEX IF NOT EXISTS idx_audit_data ON admin_audit_log(created_at DESC)`,
    // Faturas (cobranças mensais dos restaurantes pagando o SaaS)
    `CREATE TABLE IF NOT EXISTS faturas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      plano TEXT,
      valor REAL NOT NULL,
      meses INTEGER DEFAULT 1,
      metodo TEXT DEFAULT 'pix',
      status TEXT DEFAULT 'pendente',
      link_pagamento TEXT,
      mp_payment_id TEXT,
      mp_external_ref TEXT,
      qr_code TEXT,
      qr_code_base64 TEXT,
      vence_em TEXT,
      pago_em TEXT,
      cancelado_em TEXT,
      obs TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    )`,
    `CREATE INDEX IF NOT EXISTS idx_faturas_tenant  ON faturas(tenant_id)`,
    `CREATE INDEX IF NOT EXISTS idx_faturas_status  ON faturas(status)`,
    `CREATE INDEX IF NOT EXISTS idx_faturas_mp      ON faturas(mp_payment_id)`,
    `CREATE INDEX IF NOT EXISTS idx_faturas_extref  ON faturas(mp_external_ref)`,
  ]},
  { version:40, description:'mp_source em pagamentos (qual conta MP processou: tenant ou global)', up:[
    `ALTER TABLE pagamentos_pix    ADD COLUMN mp_source TEXT DEFAULT 'global'`,
    `ALTER TABLE pagamentos_cartao ADD COLUMN mp_source TEXT DEFAULT 'global'`,
  ]},
  { version:41, description:'cartao fidelidade carimbinho: stamp_progress + stamp_config', up:[
    `CREATE TABLE IF NOT EXISTS stamp_progress (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      phone TEXT NOT NULL,
      compras INTEGER DEFAULT 0,
      ultimo_resgate INTEGER DEFAULT 0,
      UNIQUE(tenant_id, phone)
    )`,
    `ALTER TABLE store_config ADD COLUMN stamp_config TEXT DEFAULT '{}'`
  ]},
  { version:42, description:'pickup_addresses em store_config (múltiplos pontos de retirada)', up:
    `ALTER TABLE store_config ADD COLUMN pickup_addresses TEXT DEFAULT '[]'`
  },
  { version:43, description:'telegram_backup_config em store_config (config do backup automático para Telegram)', up:
    `ALTER TABLE store_config ADD COLUMN telegram_backup_config TEXT DEFAULT '{}'`
  },
  { version:44, description:'ia_pausa: persistir pausa da IA entre reinícios do servidor', up:
    `CREATE TABLE IF NOT EXISTS ia_pausa (
      tenant_id TEXT NOT NULL,
      phone TEXT NOT NULL,
      pausado_em INTEGER NOT NULL,
      PRIMARY KEY (tenant_id, phone)
    )`
  },
  { version:45, description:'orders.wa_track: cliente optou por receber atualizações do pedido via WhatsApp', up:
    `ALTER TABLE orders ADD COLUMN wa_track INTEGER DEFAULT 0`
  },
  { version:46, description:'Sistema de indicações com comissão recorrente (12 meses)', up:
    `CREATE TABLE IF NOT EXISTS indicadores (
       id INTEGER PRIMARY KEY AUTOINCREMENT,
       codigo TEXT NOT NULL UNIQUE,
       nome TEXT NOT NULL,
       email TEXT,
       phone TEXT,
       chave_pix TEXT,
       comissao_pct REAL NOT NULL DEFAULT 30.0,
       comissao_meses INTEGER NOT NULL DEFAULT 12,
       ativo INTEGER NOT NULL DEFAULT 1,
       observacoes TEXT,
       created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
     );
     CREATE TABLE IF NOT EXISTS leads_indicacao (
       id INTEGER PRIMARY KEY AUTOINCREMENT,
       indicador_id INTEGER NOT NULL REFERENCES indicadores(id) ON DELETE CASCADE,
       nome_cliente TEXT NOT NULL,
       phone_cliente TEXT NOT NULL,
       nome_estabelecimento TEXT NOT NULL,
       segmento TEXT,
       cidade TEXT,
       observacoes TEXT,
       status TEXT NOT NULL DEFAULT 'novo',
       tenant_id_convertido TEXT REFERENCES tenants(id) ON DELETE SET NULL,
       data_conversao TIMESTAMP,
       valor_plano REAL DEFAULT 99.90,
       created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
     );
     CREATE TABLE IF NOT EXISTS comissoes (
       id INTEGER PRIMARY KEY AUTOINCREMENT,
       indicador_id INTEGER NOT NULL REFERENCES indicadores(id) ON DELETE CASCADE,
       lead_id INTEGER NOT NULL REFERENCES leads_indicacao(id) ON DELETE CASCADE,
       mes_referencia TEXT NOT NULL,
       valor_pagamento REAL NOT NULL,
       comissao_valor REAL NOT NULL,
       status TEXT NOT NULL DEFAULT 'a_pagar',
       data_pagamento_indicador TIMESTAMP,
       observacoes TEXT,
       created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
       UNIQUE(lead_id, mes_referencia)
     );
     CREATE INDEX IF NOT EXISTS idx_leads_indicador ON leads_indicacao(indicador_id);
     CREATE INDEX IF NOT EXISTS idx_leads_status ON leads_indicacao(status);
     CREATE INDEX IF NOT EXISTS idx_comissoes_indicador ON comissoes(indicador_id);
     CREATE INDEX IF NOT EXISTS idx_comissoes_status ON comissoes(status);`
  },
  { version:47, description:'Acesso dos indicadores ao painel próprio', up:[
    `ALTER TABLE indicadores ADD COLUMN senha_hash TEXT`,
    `ALTER TABLE indicadores ADD COLUMN ultimo_acesso TIMESTAMP`,
    `CREATE TABLE IF NOT EXISTS indicador_sessions (
       token TEXT PRIMARY KEY,
       indicador_id INTEGER NOT NULL,
       nome TEXT,
       email TEXT,
       codigo TEXT,
       ts INTEGER NOT NULL
     )`
  ] },
  { version:48, description:'Tutorial dos indicadores com progresso', up:[
    `CREATE TABLE IF NOT EXISTS indicador_tutorial_videos (
       id INTEGER PRIMARY KEY AUTOINCREMENT,
       titulo TEXT NOT NULL,
       descricao TEXT,
       video_url TEXT NOT NULL,
       sort_order INTEGER DEFAULT 0,
       ativo INTEGER DEFAULT 1,
       created_at TEXT DEFAULT (datetime('now')),
       updated_at TEXT
     )`,
    `CREATE INDEX IF NOT EXISTS idx_ind_tut_videos_order ON indicador_tutorial_videos(ativo, sort_order, id)`,
    `CREATE TABLE IF NOT EXISTS indicador_tutorial_progress (
       indicador_id INTEGER NOT NULL REFERENCES indicadores(id) ON DELETE CASCADE,
       video_id INTEGER NOT NULL REFERENCES indicador_tutorial_videos(id) ON DELETE CASCADE,
       concluido INTEGER DEFAULT 0,
       completed_at TEXT,
       updated_at TEXT DEFAULT (datetime('now')),
       PRIMARY KEY (indicador_id, video_id)
     )`,
    `CREATE INDEX IF NOT EXISTS idx_ind_tut_prog_ind ON indicador_tutorial_progress(indicador_id, video_id)`
  ] },
  { version:49, description:'Permissao do indicador criar login gestor', up:
    `ALTER TABLE indicadores ADD COLUMN pode_criar_gestor INTEGER DEFAULT 0`
  },
  { version:50, description:'tempo separado de retirada em store_config', up:
    `ALTER TABLE store_config ADD COLUMN store_tempo_retirada TEXT DEFAULT '30-40 min'`
  },
  { version:51, description:'comunicados do admin para gestores', up:[
    `CREATE TABLE IF NOT EXISTS admin_alerts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tipo TEXT DEFAULT 'aviso',
      titulo TEXT,
      mensagem TEXT NOT NULL,
      display_mode TEXT DEFAULT 'banner',
      bg_color TEXT DEFAULT '',
      text_color TEXT DEFAULT '',
      font_family TEXT DEFAULT '',
      target_all INTEGER DEFAULT 1,
      target_tenants TEXT DEFAULT '[]',
      ativo INTEGER DEFAULT 1,
      created_by TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      expires_at TEXT
    )`,
    `CREATE INDEX IF NOT EXISTS idx_admin_alerts_ativo ON admin_alerts(ativo, created_at)`
  ] },
  { version:52, description:'estilo visual dos comunicados admin', up:[
    `ALTER TABLE admin_alerts ADD COLUMN bg_color TEXT DEFAULT ''`,
    `ALTER TABLE admin_alerts ADD COLUMN text_color TEXT DEFAULT ''`,
    `ALTER TABLE admin_alerts ADD COLUMN font_family TEXT DEFAULT ''`
  ] },
  { version:53, description:'modulo de entregas, rotas e historico de status', up:[
    `CREATE TABLE IF NOT EXISTS entregadores (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      nome TEXT NOT NULL,
      telefone TEXT,
      comissao_tipo TEXT DEFAULT 'fixa',
      comissao_valor REAL DEFAULT 0,
      ativo INTEGER DEFAULT 1,
      created_at TEXT DEFAULT (datetime('now'))
    )`,
    `CREATE INDEX IF NOT EXISTS idx_entregadores_tenant ON entregadores(tenant_id, ativo)`,
    `CREATE TABLE IF NOT EXISTS rotas_entrega (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      entregador_id INTEGER REFERENCES entregadores(id),
      status TEXT DEFAULT 'aberta',
      pedidos_count INTEGER DEFAULT 0,
      total_pedidos REAL DEFAULT 0,
      dinheiro_previsto REAL DEFAULT 0,
      comissao_total REAL DEFAULT 0,
      iniciado_em TEXT,
      finalizado_em TEXT,
      obs TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    )`,
    `CREATE INDEX IF NOT EXISTS idx_rotas_entrega_tenant ON rotas_entrega(tenant_id, status)`,
    `CREATE TABLE IF NOT EXISTS entregas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      entregador_id INTEGER REFERENCES entregadores(id),
      rota_id INTEGER REFERENCES rotas_entrega(id),
      status TEXT DEFAULT 'pendente',
      taxa_entrega REAL DEFAULT 0,
      valor_pedido REAL DEFAULT 0,
      valor_receber REAL DEFAULT 0,
      comissao REAL DEFAULT 0,
      recebido REAL DEFAULT 0,
      problema TEXT,
      assigned_at TEXT,
      saiu_at TEXT,
      entregue_at TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      UNIQUE(tenant_id, order_id)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_entregas_tenant_status ON entregas(tenant_id, status)`,
    `CREATE INDEX IF NOT EXISTS idx_entregas_order ON entregas(order_id)`,
    `CREATE TABLE IF NOT EXISTS order_status_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      old_status TEXT,
      new_status TEXT NOT NULL,
      actor_type TEXT DEFAULT 'sistema',
      actor_id TEXT,
      actor_name TEXT,
      origem TEXT,
      note TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    )`,
    `CREATE INDEX IF NOT EXISTS idx_order_status_history_order ON order_status_history(tenant_id, order_id, created_at)`
  ] },
  { version:54, description:'ficha tecnica e movimentos de estoque por pedido', up:[
    `CREATE TABLE IF NOT EXISTS estoque_receitas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      item_id INTEGER NOT NULL REFERENCES menu_items(id) ON DELETE CASCADE,
      estoque_id INTEGER NOT NULL REFERENCES estoque(id) ON DELETE CASCADE,
      qty REAL NOT NULL DEFAULT 0,
      unit TEXT,
      ativo INTEGER DEFAULT 1,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      UNIQUE(tenant_id, item_id, estoque_id)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_estoque_receitas_item ON estoque_receitas(tenant_id, item_id, ativo)`,
    `CREATE TABLE IF NOT EXISTS estoque_movimentos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      estoque_id INTEGER NOT NULL REFERENCES estoque(id) ON DELETE CASCADE,
      order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
      item_id INTEGER REFERENCES menu_items(id) ON DELETE SET NULL,
      tipo TEXT NOT NULL,
      qty REAL NOT NULL DEFAULT 0,
      saldo_antes REAL DEFAULT 0,
      saldo_depois REAL DEFAULT 0,
      origem TEXT,
      note TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      UNIQUE(tenant_id, estoque_id, order_id, item_id, tipo)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_estoque_movimentos_tenant ON estoque_movimentos(tenant_id, estoque_id, created_at)`
  ] },
  { version:55, description:'app do entregador com sessao gps e mensagens', up:[
    `CREATE TABLE IF NOT EXISTS entregador_sessions (
      token TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      entregador_id INTEGER NOT NULL REFERENCES entregadores(id) ON DELETE CASCADE,
      ts INTEGER NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_entregador_sessions_driver ON entregador_sessions(tenant_id, entregador_id, ts)`,
    `CREATE TABLE IF NOT EXISTS entregador_locations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      entregador_id INTEGER NOT NULL REFERENCES entregadores(id) ON DELETE CASCADE,
      entrega_id INTEGER REFERENCES entregas(id) ON DELETE SET NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      accuracy REAL DEFAULT 0,
      updated_at TEXT DEFAULT (datetime('now')),
      UNIQUE(tenant_id, entregador_id)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_entregador_locations_tenant ON entregador_locations(tenant_id, entregador_id, updated_at)`,
    `CREATE TABLE IF NOT EXISTS entrega_mensagens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      entrega_id INTEGER REFERENCES entregas(id) ON DELETE SET NULL,
      order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
      entregador_id INTEGER REFERENCES entregadores(id) ON DELETE SET NULL,
      tipo TEXT,
      message TEXT NOT NULL,
      ok INTEGER DEFAULT 0,
      error TEXT,
      lat REAL,
      lng REAL,
      created_at TEXT DEFAULT (datetime('now'))
    )`,
    `CREATE INDEX IF NOT EXISTS idx_entrega_mensagens_entrega ON entrega_mensagens(tenant_id, entrega_id, created_at)`
  ] },
  { version:56, description:'sequencia editavel no app do entregador', up:[
    `ALTER TABLE entregas ADD COLUMN sequencia INTEGER`,
    `CREATE INDEX IF NOT EXISTS idx_entregas_rota_seq ON entregas(tenant_id, entregador_id, status, sequencia)`
  ] },
  { version:57, description:'updated_at em orders para automacao de pedidos em rota', up:[
    `ALTER TABLE orders ADD COLUMN updated_at TEXT`,
    `UPDATE orders SET updated_at = created_at WHERE updated_at IS NULL`
  ] },
  { version:58, description:'modo popup para comunicados admin', up:
    `ALTER TABLE admin_alerts ADD COLUMN display_mode TEXT DEFAULT 'banner'`
  },
  { version:59, description:'idempotencia na criacao de pedidos', up:[
    `ALTER TABLE orders ADD COLUMN client_request_id TEXT`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_client_request ON orders(tenant_id, client_request_id) WHERE client_request_id IS NOT NULL`
  ] },
  { version:60, description:'reset diario automatico da numeracao de pedidos', up:[
    `ALTER TABLE store_config ADD COLUMN order_auto_reset_daily INTEGER DEFAULT 0`,
    `ALTER TABLE store_config ADD COLUMN order_auto_reset_last_date TEXT`
  ] },
  { version:61, description:'assinatura recorrente de planos SaaS', up:[
    `CREATE TABLE IF NOT EXISTS plano_assinaturas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      plano TEXT NOT NULL,
      valor REAL NOT NULL,
      status TEXT DEFAULT 'pending',
      mp_preapproval_id TEXT UNIQUE,
      mp_external_ref TEXT UNIQUE,
      payer_email TEXT,
      payment_method_id TEXT,
      last_authorized_payment_id TEXT,
      last_payment_id TEXT,
      last_payment_status TEXT,
      next_payment_at TEXT,
      started_at TEXT,
      canceled_at TEXT,
      updated_at TEXT DEFAULT (datetime('now')),
      created_at TEXT DEFAULT (datetime('now'))
    )`,
    `CREATE INDEX IF NOT EXISTS idx_plano_ass_tenant ON plano_assinaturas(tenant_id, created_at)`,
    `CREATE INDEX IF NOT EXISTS idx_plano_ass_status ON plano_assinaturas(status)`,
    `CREATE INDEX IF NOT EXISTS idx_plano_ass_extref ON plano_assinaturas(mp_external_ref)`,
    `CREATE INDEX IF NOT EXISTS idx_plano_ass_preapproval ON plano_assinaturas(mp_preapproval_id)`
  ] },
  { version:62, description:'pedidos online pendentes sem numero publico', up:
    `UPDATE orders
     SET order_num=NULL
     WHERE status='aguardando_cartao'
        OR (status='aguardando_pix' AND COALESCE(pag,'')!='pix_manual')`
  },
  { version:63, description:'chat interno por pedido e tenant', up:[
    `CREATE TABLE IF NOT EXISTS chat_threads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      order_id INTEGER NOT NULL,
      order_num INTEGER,
      client TEXT,
      phone TEXT NOT NULL,
      status TEXT DEFAULT 'open',
      last_message TEXT,
      last_sender TEXT,
      last_at TEXT DEFAULT (datetime('now')),
      unread_store INTEGER DEFAULT 0,
      unread_client INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      UNIQUE(tenant_id, order_id)
    )`,
    `CREATE TABLE IF NOT EXISTS chat_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      thread_id INTEGER NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE,
      order_id INTEGER NOT NULL,
      sender TEXT NOT NULL,
      author_name TEXT,
      body TEXT NOT NULL,
      kind TEXT DEFAULT 'text',
      created_at TEXT DEFAULT (datetime('now'))
    )`,
    `ALTER TABLE chat_threads ADD COLUMN tenant_id TEXT`,
    `ALTER TABLE chat_threads ADD COLUMN order_id INTEGER`,
    `ALTER TABLE chat_threads ADD COLUMN order_num INTEGER`,
    `ALTER TABLE chat_threads ADD COLUMN client TEXT`,
    `ALTER TABLE chat_threads ADD COLUMN phone TEXT DEFAULT ''`,
    `ALTER TABLE chat_threads ADD COLUMN status TEXT DEFAULT 'open'`,
    `ALTER TABLE chat_threads ADD COLUMN last_message TEXT`,
    `ALTER TABLE chat_threads ADD COLUMN last_sender TEXT`,
    `ALTER TABLE chat_threads ADD COLUMN last_at TEXT`,
    `ALTER TABLE chat_threads ADD COLUMN unread_store INTEGER DEFAULT 0`,
    `ALTER TABLE chat_threads ADD COLUMN unread_client INTEGER DEFAULT 0`,
    `ALTER TABLE chat_threads ADD COLUMN created_at TEXT`,
    `ALTER TABLE chat_threads ADD COLUMN updated_at TEXT`,
    `ALTER TABLE chat_messages ADD COLUMN tenant_id TEXT`,
    `ALTER TABLE chat_messages ADD COLUMN thread_id INTEGER`,
    `ALTER TABLE chat_messages ADD COLUMN order_id INTEGER`,
    `ALTER TABLE chat_messages ADD COLUMN sender TEXT DEFAULT 'client'`,
    `ALTER TABLE chat_messages ADD COLUMN author_name TEXT`,
    `ALTER TABLE chat_messages ADD COLUMN body TEXT DEFAULT ''`,
    `ALTER TABLE chat_messages ADD COLUMN kind TEXT DEFAULT 'text'`,
    `ALTER TABLE chat_messages ADD COLUMN created_at TEXT`,
    `SELECT 1`,
    `SELECT 1`,
    `SELECT 1`,
    `SELECT 1`
  ] },
  { version:64, description:'chat interno isolado de tabelas antigas', up:[
    `CREATE TABLE IF NOT EXISTS order_chat_threads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      order_id INTEGER NOT NULL,
      order_num INTEGER,
      client TEXT,
      phone TEXT NOT NULL,
      status TEXT DEFAULT 'open',
      last_message TEXT,
      last_sender TEXT,
      last_at TEXT DEFAULT (datetime('now')),
      unread_store INTEGER DEFAULT 0,
      unread_client INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS order_chat_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      thread_id INTEGER NOT NULL REFERENCES order_chat_threads(id) ON DELETE CASCADE,
      order_id INTEGER NOT NULL,
      sender TEXT NOT NULL,
      author_name TEXT,
      body TEXT NOT NULL,
      kind TEXT DEFAULT 'text',
      created_at TEXT DEFAULT (datetime('now'))
    )`,
    `CREATE INDEX IF NOT EXISTS idx_order_chat_threads_tenant_last ON order_chat_threads(tenant_id, last_at)`,
    `CREATE INDEX IF NOT EXISTS idx_order_chat_threads_order ON order_chat_threads(tenant_id, order_id)`,
    `CREATE INDEX IF NOT EXISTS idx_order_chat_threads_phone ON order_chat_threads(tenant_id, phone)`,
    `CREATE INDEX IF NOT EXISTS idx_order_chat_messages_thread ON order_chat_messages(tenant_id, thread_id, id)`
  ] },
  { version:65, description:'rascunho de pedido guiado no chat interno', up:[
    `CREATE TABLE IF NOT EXISTS order_chat_drafts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      thread_id INTEGER NOT NULL REFERENCES order_chat_threads(id) ON DELETE CASCADE,
      phone TEXT NOT NULL,
      client TEXT,
      items TEXT DEFAULT '[]',
      delivery_type TEXT,
      addr TEXT,
      pag TEXT,
      step TEXT DEFAULT 'items',
      status TEXT DEFAULT 'draft',
      meta TEXT DEFAULT '{}',
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      UNIQUE(tenant_id, thread_id)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_order_chat_drafts_thread ON order_chat_drafts(tenant_id, thread_id)`
  ] },
  { version:66, description:'clientes individuais por mesa', up:
    `ALTER TABLE mesas ADD COLUMN clientes_json TEXT DEFAULT '[]'`
  },
  { version:67, description:'recebimentos parciais por cliente na mesa', up:
    `ALTER TABLE mesas ADD COLUMN pagamentos_json TEXT DEFAULT '[]'`
  },
  { version:68, description:'modulo fiscal NFC-e Focus', up:[
    `CREATE TABLE IF NOT EXISTS fiscal_config (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT UNIQUE NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      enabled INTEGER DEFAULT 0,
      ambiente TEXT DEFAULT 'homologacao',
      emit_mode TEXT DEFAULT 'fechamento',
      token_homologacao TEXT,
      token_producao TEXT,
      cnpj_emitente TEXT,
      inscricao_estadual_emitente TEXT,
      regime_tributario_emitente TEXT DEFAULT '1',
      nome_emitente TEXT,
      nome_fantasia_emitente TEXT,
      telefone_emitente TEXT,
      logradouro_emitente TEXT,
      numero_emitente TEXT,
      bairro_emitente TEXT,
      municipio_emitente TEXT,
      uf_emitente TEXT DEFAULT 'CE',
      cep_emitente TEXT,
      csc_id TEXT,
      csc_token TEXT,
      serie TEXT,
      proximo_numero INTEGER,
      natureza_operacao TEXT DEFAULT 'VENDA AO CONSUMIDOR',
      ncm_padrao TEXT,
      cfop_padrao TEXT DEFAULT '5102',
      icms_origem_padrao TEXT DEFAULT '0',
      icms_situacao_padrao TEXT DEFAULT '102',
      unidade_padrao TEXT DEFAULT 'UN',
      updated_at TEXT DEFAULT (datetime('now')),
      created_at TEXT DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS fiscal_nfce (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      origem_tipo TEXT DEFAULT 'order',
      origem_id TEXT,
      order_id INTEGER,
      mesa_num INTEGER,
      session_ref TEXT,
      referencia TEXT NOT NULL,
      ambiente TEXT DEFAULT 'homologacao',
      status TEXT DEFAULT 'pendente',
      total REAL DEFAULT 0,
      forma_pagamento TEXT,
      payload_json TEXT DEFAULT '{}',
      response_json TEXT DEFAULT '{}',
      chave_nfe TEXT,
      numero TEXT,
      serie TEXT,
      protocolo TEXT,
      caminho_xml TEXT,
      caminho_danfe TEXT,
      qr_code TEXT,
      mensagem TEXT,
      emitted_at TEXT,
      canceled_at TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      UNIQUE(tenant_id, referencia)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_fiscal_nfce_tenant_status ON fiscal_nfce(tenant_id, status, created_at)`,
    `CREATE INDEX IF NOT EXISTS idx_fiscal_nfce_origem ON fiscal_nfce(tenant_id, origem_tipo, origem_id)`,
    `ALTER TABLE menu_items ADD COLUMN fiscal_ncm TEXT`,
    `ALTER TABLE menu_items ADD COLUMN fiscal_cfop TEXT`,
    `ALTER TABLE menu_items ADD COLUMN fiscal_icms_origem TEXT`,
    `ALTER TABLE menu_items ADD COLUMN fiscal_icms_situacao TEXT`,
    `ALTER TABLE menu_items ADD COLUMN fiscal_cest TEXT`,
    `ALTER TABLE menu_items ADD COLUMN fiscal_unidade TEXT`,
    `ALTER TABLE menu_items ADD COLUMN fiscal_codigo_produto TEXT`,
    `ALTER TABLE menu_items ADD COLUMN fiscal_pis_situacao TEXT`,
    `ALTER TABLE menu_items ADD COLUMN fiscal_cofins_situacao TEXT`
  ] },
  { version:69, description:'mime dos audios do EstimaFone', up:
    `ALTER TABLE radio_messages ADD COLUMN audio_mime TEXT DEFAULT 'audio/webm'`
  },
  { version:70, description:'nome customizado da mesa (garcom pode renomear)', up:
    `ALTER TABLE mesas ADD COLUMN nome TEXT`
  },
  { version:71, description:'plano unico com tudo incluso (essencial/premium/fiscal viram um so) + valor de mensalidade personalizado por tenant', up:[
    `ALTER TABLE tenants ADD COLUMN valor_mensalidade REAL`,
    `UPDATE tenants SET plano='premium' WHERE plano != 'premium'`
  ] },
  { version:72, description:'validade do preco promocional/personalizado do tenant (expira e volta pro valor geral automaticamente)', up:
    `ALTER TABLE tenants ADD COLUMN valor_mensalidade_expira_em TEXT`
  },
  { version:73, description:'telefone dedicado para cobranca automatica (admin cadastra por tenant, separado do whatsapp da loja)', up:
    `ALTER TABLE tenants ADD COLUMN telefone_cobranca TEXT`
  },
  { version:74, description:'imagem de categoria (icone redondo no cardapio, alem do emoji)', up:
    `ALTER TABLE categories ADD COLUMN image_url TEXT`
  },
  { version:75, description:'banner promocional configuravel no cardapio (tipo "Kit Churrasco")', up:
    [`ALTER TABLE store_config ADD COLUMN promo_banner_ativo INTEGER DEFAULT 0`,
     `ALTER TABLE store_config ADD COLUMN promo_banner_titulo TEXT`,
     `ALTER TABLE store_config ADD COLUMN promo_banner_destaque TEXT`,
     `ALTER TABLE store_config ADD COLUMN promo_banner_subtitulo TEXT`,
     `ALTER TABLE store_config ADD COLUMN promo_banner_cta_texto TEXT`,
     `ALTER TABLE store_config ADD COLUMN promo_banner_image_url TEXT`,
     `ALTER TABLE store_config ADD COLUMN promo_banner_selo TEXT`,
     `ALTER TABLE store_config ADD COLUMN promo_banner_categoria TEXT`]
  },
  { version:76, description:'banners promocionais viram lista (ate 5, com rotacao automatica no cardapio)', up:
    `ALTER TABLE store_config ADD COLUMN promo_banners TEXT`
  },
  { version:77, description:'favoritos do cliente exigem conta (tabela customer_favoritos)', up:
    `CREATE TABLE IF NOT EXISTS customer_favoritos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      customer_id INTEGER NOT NULL,
      item_id INTEGER NOT NULL,
      created_at TEXT DEFAULT (datetime('now')),
      UNIQUE(tenant_id, customer_id, item_id)
    );
    CREATE INDEX IF NOT EXISTS idx_customer_favoritos_cliente ON customer_favoritos(tenant_id, customer_id);`
  },
  { version:78, description:'liga/desliga a seção "Não sabe qual carne escolher?" no cardápio do açougue', up:
    `ALTER TABLE store_config ADD COLUMN mostrar_indicacao_preparo INTEGER DEFAULT 1`
  },
  { version:79, description:'esconde o preço do item no cardápio (usado quando o preço real está só nos adicionais)', up:
    `ALTER TABLE menu_items ADD COLUMN hide_price INTEGER DEFAULT 0`
  },
  { version:80, description:'agendamento de pedido quando a loja está fechada', up:
    `ALTER TABLE orders ADD COLUMN scheduled_for TEXT;
     ALTER TABLE store_config ADD COLUMN permitir_agendamento INTEGER DEFAULT 1`
  },
  { version:81, description:'fundo do portal de boas-vindas do cardápio de mesa/tablet', up:
    `ALTER TABLE store_config ADD COLUMN tablet_splash_bg_url TEXT`
  },
  { version:82, description:'identifica de qual canal veio o pedido (ex: tablet fixo na mesa)', up:
    `ALTER TABLE orders ADD COLUMN canal TEXT`
  },
  { version:83, description:'add-on de pedido por voz via WhatsApp — liga/desliga por tenant, ativado só pelo admin', up:
    `ALTER TABLE tenants ADD COLUMN voz_ativo INTEGER DEFAULT 0`
  },
  { version:84, description:'log de uso do pedido por voz (WhatsApp) — controla limite de áudios por telefone/hora, evita custo de transcrição sem controle', up:
    `CREATE TABLE IF NOT EXISTS voz_uso_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL,
      phone TEXT NOT NULL,
      ts INTEGER NOT NULL
    )`
  },
  { version:85, description:'rascunho de pedido por voz aguardando confirmação do cliente (sim/não) antes de criar o pedido de verdade', up:
    `CREATE TABLE IF NOT EXISTS voz_pedidos_pendentes (
      tenant_id TEXT NOT NULL,
      phone TEXT NOT NULL,
      dados TEXT NOT NULL,
      ts INTEGER NOT NULL,
      PRIMARY KEY (tenant_id, phone)
    )`
  },
  { version:86, description:'registra se a mensagem de cobranca foi realmente entregue no WhatsApp (antes a fatura pendente aparecia como "Enviada" mesmo quando o envio falhava)', up:[
    `ALTER TABLE faturas ADD COLUMN wa_enviado_em TEXT`,
    `ALTER TABLE faturas ADD COLUMN wa_erro TEXT`,
    `ALTER TABLE faturas ADD COLUMN wa_tentativas INTEGER DEFAULT 0`
  ]},
  { version:87, description:'WhatsApp da loja por WuzAPI (alternativa mais leve a Evolution) + controle de lida do chat', up:[
    `ALTER TABLE store_config ADD COLUMN whatsapp_provider TEXT NOT NULL DEFAULT 'evolution'`,
    `ALTER TABLE store_config ADD COLUMN wuzapi_token TEXT`,
    `ALTER TABLE store_config ADD COLUMN wuzapi_user_id TEXT`,
    `ALTER TABLE store_config ADD COLUMN wuzapi_webhook_secret TEXT`,
    `CREATE TABLE IF NOT EXISTS wa_reads (
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      remote_jid TEXT NOT NULL,
      last_read_ts INTEGER DEFAULT 0,
      PRIMARY KEY (tenant_id, remote_jid)
    )`
  ]},
  { version:88, description:'último bairro do cliente (pedido por voz reaproveita endereço salvo pra calcular taxa sem perguntar de novo)', up:
    `ALTER TABLE customers ADD COLUMN last_bairro TEXT` },
  { version:89, description:'pedido mínimo também na retirada (chave liga/desliga no gestor, desligada por padrão)', up:
    `ALTER TABLE store_config ADD COLUMN pedido_minimo_retirada INTEGER DEFAULT 0` },
  { version:90, description:'estoque: guarda quantas unidades do produto cada baixa cobriu (permite ajustar a baixa quando o pedido muda ou é cancelado) e a data da última alteração', up:[
    `ALTER TABLE estoque_movimentos ADD COLUMN prod_qty REAL DEFAULT 0`,
    `ALTER TABLE estoque_movimentos ADD COLUMN updated_at TEXT`
  ] },
  { version:91, description:'agendamento com horário escolhido pelo cliente (liga/desliga, dias à frente, antecedência e intervalo)', up:
    `ALTER TABLE store_config ADD COLUMN agendamento_config TEXT` },
  { version:92, description:'teste do pedido por IA para clientes que já existem (admin libera até uma data, sem cobrança)', up:
    `ALTER TABLE tenants ADD COLUMN ia_teste_ate TEXT` },
  { version:93, description:'escolher no gestor de cardápio quais categorias e produtos aparecem no app do garçom (0 = aparece, padrão)', up:[
    `ALTER TABLE categories ADD COLUMN garcom_oculto INTEGER DEFAULT 0`,
    `ALTER TABLE menu_items ADD COLUMN garcom_oculto INTEGER DEFAULT 0`
  ]},
  { version:94, description:'escolher no gestor de cardápio quais categorias e produtos aparecem no cardápio do cliente (0 = aparece, padrão)', up:[
    `ALTER TABLE categories ADD COLUMN cardapio_oculto INTEGER DEFAULT 0`,
    `ALTER TABLE menu_items ADD COLUMN cardapio_oculto INTEGER DEFAULT 0`
  ]},
  { version:95, description:'aviso pelo WhatsApp de suporte quando o WhatsApp da loja desconecta', up:[
    `CREATE TABLE IF NOT EXISTS wa_desconexao (tenant_id TEXT PRIMARY KEY, desde TEXT, avisos INTEGER DEFAULT 0, ultimo_aviso TEXT)`
  ]},
  { version:96, description:'pedido pelo WhatsApp: lembrete quando o cliente para no meio do pedido', up:[
    `ALTER TABLE voz_pedidos_pendentes ADD COLUMN lembrete_em INTEGER`
  ]},
  { version:97, description:'preço do salão (garçom/mesa) separado do preço do delivery — vazio = usa o preço normal', up:[
    `ALTER TABLE menu_items ADD COLUMN price_mesa REAL`
  ]},
  { version:98, description:'admin pode mandar o Pix online de uma loja com Mercado Pago próprio para a conta da plataforma (liga/desliga por loja) e marca os Pix que entraram assim', up:[
    `ALTER TABLE tenants ADD COLUMN pix_conta_plataforma INTEGER DEFAULT 0`,
    `ALTER TABLE pagamentos_pix ADD COLUMN via_plataforma INTEGER DEFAULT 0`
  ]},
  { version:99, description:'Pix na conta da plataforma com meta: valor da meta, faixa de valor do Pix que pode passar, quando ligou e quando a meta foi atingida', up:[
    `ALTER TABLE tenants ADD COLUMN pix_plat_meta REAL`,
    `ALTER TABLE tenants ADD COLUMN pix_plat_min REAL`,
    `ALTER TABLE tenants ADD COLUMN pix_plat_max REAL`,
    `ALTER TABLE tenants ADD COLUMN pix_plat_desde TEXT`,
    `ALTER TABLE tenants ADD COLUMN pix_plat_concluido_em TEXT`
  ]},
  { version:100, description:'Pix na conta da plataforma programado: uma vez (1 ou 2 Pix) ou todo dia (1 ou 2 por dia, com horário "a partir de" de cada um e dias da semana)', up:[
    `ALTER TABLE tenants ADD COLUMN pix_plat_modo TEXT`,
    `ALTER TABLE tenants ADD COLUMN pix_plat_qtd INTEGER`,
    `ALTER TABLE tenants ADD COLUMN pix_plat_horarios TEXT`,
    `ALTER TABLE tenants ADD COLUMN pix_plat_dias TEXT`
  ]},
  { version:101, description:'Pix na conta da plataforma como taxa por dia (%): porcentagem, base (todas as vendas ou só Pix online), limite de sobra e a conta corrente da taxa de cada loja (cobrança do dia × Pix que abateram)', up:[
    `ALTER TABLE tenants ADD COLUMN pix_plat_pct REAL`,
    `ALTER TABLE tenants ADD COLUMN pix_plat_base TEXT`,
    `ALTER TABLE tenants ADD COLUMN pix_plat_sobra REAL`,
    `CREATE TABLE IF NOT EXISTS pix_plat_taxa (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL,
      tipo TEXT NOT NULL,
      ref_dia TEXT,
      base REAL,
      pct REAL,
      valor REAL NOT NULL,
      pagamento_id INTEGER,
      obs TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    )`,
    `CREATE UNIQUE INDEX IF NOT EXISTS ux_pix_plat_taxa_dia ON pix_plat_taxa(tenant_id, ref_dia) WHERE tipo='taxa'`,
    `CREATE UNIQUE INDEX IF NOT EXISTS ux_pix_plat_taxa_pix ON pix_plat_taxa(pagamento_id) WHERE tipo='pix'`,
    `CREATE INDEX IF NOT EXISTS ix_pix_plat_taxa_tenant ON pix_plat_taxa(tenant_id, created_at)`
  ]},
  { version:102, description:'cobrança por porcentagem: loja sem mensalidade que paga 7% do valor de cada Pix online', up:[
    `ALTER TABLE tenants ADD COLUMN cobranca_pct INTEGER DEFAULT 0`
  ]},
  { version:103, description:'aviso da nova cobrança (7% do Pix online) no gestor: quem recebeu, quem concordou ou pediu para falar, e o registro de cada aceite', up:[
    `ALTER TABLE tenants ADD COLUMN aviso_pct INTEGER DEFAULT 0`,
    `ALTER TABLE tenants ADD COLUMN aviso_pct_status TEXT`,
    `ALTER TABLE tenants ADD COLUMN aviso_pct_em TEXT`,
    `ALTER TABLE tenants ADD COLUMN aviso_pct_nome TEXT`,
    `CREATE TABLE IF NOT EXISTS cobranca_pct_aceites (
      id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id TEXT NOT NULL, acao TEXT NOT NULL,
      user_id TEXT, nome TEXT, email TEXT, ip TEXT, user_agent TEXT, texto TEXT,
      ativado INTEGER DEFAULT 0, created_at TEXT DEFAULT (datetime('now')))`,
    `CREATE INDEX IF NOT EXISTS ix_cobranca_pct_aceites_tenant ON cobranca_pct_aceites(tenant_id, created_at)`
  ]},
  { version:104, description:'taxa por dia: Pix que abatem a taxa contam só depois que a taxa foi ligada (ou recomeçada), mesmo cobrando dias anteriores', up:[
    `ALTER TABLE tenants ADD COLUMN pix_plat_pix_desde TEXT`
  ]},
  { version:105, description:'aviso de pagamento confirmado no WhatsApp da loja quando o Pix (repasse) cai na conta da plataforma, para loja com Pix manual', up:[
    `ALTER TABLE pagamentos_pix ADD COLUMN wa_repasse_ok INTEGER DEFAULT 0`,
    `UPDATE pagamentos_pix SET wa_repasse_ok=2 WHERE COALESCE(via_plataforma,0)=1`
  ]},
  { version:106, description:'taxa de serviço do Pix (R$ 0,99 pago pelo cliente em cada pedido no Pix): acumula por loja e, a partir de R$ 15, o próximo Pix vai para a conta da plataforma', up:[
    `ALTER TABLE tenants ADD COLUMN taxa_pix_cliente INTEGER DEFAULT 0`
  ]},
  { version:107, description:'cobrança por porcentagem: guarda o vencimento da mensalidade de antes de ligar, para voltar a ele ao desligar', up:[
    `ALTER TABLE tenants ADD COLUMN expires_antes_pct TEXT`
  ]},
  { version:108, description:'marca o Pix que foi para a conta da plataforma para quitar a taxa de serviço (só esse aparece no histórico da loja)', up:[
    `ALTER TABLE pagamentos_pix ADD COLUMN via_taxa_servico INTEGER DEFAULT 0`
  ]},
  { version:109, description:'cupom: divulgar no cardápio (faixa animada e selo nos produtos)', up:[
    `ALTER TABLE cupons ADD COLUMN vitrine INTEGER DEFAULT 1`
  ]},
  { version:110, description:'taxa de serviço: mínimo para repassar escolhido pelo admin (vazio = automático)', up:[
    `ALTER TABLE tenants ADD COLUMN taxa_pix_minimo REAL`
  ]},
  { version:111, description:'cupons: produto grátis e cupom só para um cliente (voucher)', up:[
    `ALTER TABLE cupons ADD COLUMN produto_id INTEGER`,
    `ALTER TABLE cupons ADD COLUMN produto_nome TEXT`,
    `ALTER TABLE cupons ADD COLUMN cliente_phone TEXT`,
    `ALTER TABLE cupons ADD COLUMN cliente_nome TEXT`
  ]},
  { version:112, description:'pedido guarda o cupom usado (código e o que ele deu)', up:[
    `ALTER TABLE orders ADD COLUMN cupom_code TEXT`,
    `ALTER TABLE orders ADD COLUMN cupom_desc TEXT`
  ]},
  { version:113, description:'roleta de prêmios no cardápio (config, giros e cupom gerado pela roleta)', up:[
    `ALTER TABLE store_config ADD COLUMN roleta_config TEXT`,
    `ALTER TABLE cupons ADD COLUMN origem TEXT`,
    `CREATE TABLE IF NOT EXISTS roleta_giros (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL,
      phone TEXT,
      nome TEXT,
      device TEXT,
      fatia INTEGER,
      premio TEXT,
      cupom_code TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    )`,
    `CREATE INDEX IF NOT EXISTS idx_roleta_giros_tenant ON roleta_giros (tenant_id, created_at)`
  ]},
  { version:114, description:'admin pode zerar a carteira da loja (conta só o que vier depois)', up:[
    `ALTER TABLE tenants ADD COLUMN carteira_zerada_em TEXT`
  ]},
  { version:115, description:'admin corrige pagamento Pix: chave onde o Pix caiu (pix_destino)', up:[
    `ALTER TABLE pagamentos_pix ADD COLUMN pix_destino TEXT`
  ]},
  { version:116, description:'cardápio de tablet como recurso adicional (liga no admin, valor por loja) e ajustes da loja', up:[
    `ALTER TABLE tenants ADD COLUMN tablet_ativo INTEGER DEFAULT 0`,
    `ALTER TABLE tenants ADD COLUMN tablet_valor REAL`,
    `ALTER TABLE store_config ADD COLUMN tablet_config TEXT`
  ]},
  { version:117, description:'tablet da mesa pede a conta: aviso para o garçom e o gestor', up:[
    `ALTER TABLE mesas ADD COLUMN chamado_em TEXT`,
    `ALTER TABLE mesas ADD COLUMN chamado_tipo TEXT`
  ]},  { version:118, description:'raspadinha de prêmios no cardápio (config, contagem de ganhadores e jogos)', up:[
    `ALTER TABLE store_config ADD COLUMN raspadinha_config TEXT`,
    `ALTER TABLE store_config ADD COLUMN raspadinha_estado TEXT`,
    `CREATE TABLE IF NOT EXISTS raspadinha_jogos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL,
      token TEXT NOT NULL,
      phone TEXT,
      nome TEXT,
      device TEXT,
      status TEXT DEFAULT 'jogando',
      participante INTEGER,
      premio_idx INTEGER DEFAULT -1,
      premio TEXT,
      revela_em INTEGER DEFAULT 0,
      raspadas TEXT,
      tabuleiro TEXT,
      cupom_code TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      fim_em TEXT
    )`,
    `CREATE INDEX IF NOT EXISTS idx_raspadinha_jogos_tenant ON raspadinha_jogos (tenant_id, created_at)`,
    `CREATE INDEX IF NOT EXISTS idx_raspadinha_jogos_token ON raspadinha_jogos (token)`
  ]},
  { version:119, description:'cupom por link: link com cupom para uma pessoa divulgar, com contagem de quem abriu', up:[
    `CREATE TABLE IF NOT EXISTS cupom_links (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL,
      token TEXT NOT NULL,
      nome TEXT,
      cupom_code TEXT,
      ativo INTEGER DEFAULT 1,
      created_at TEXT DEFAULT (datetime('now'))
    )`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_cupom_links_token ON cupom_links (token)`,
    `CREATE INDEX IF NOT EXISTS idx_cupom_links_tenant ON cupom_links (tenant_id)`,
    `CREATE TABLE IF NOT EXISTS cupom_link_visitas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL,
      link_id INTEGER NOT NULL,
      visitante TEXT,
      tipo TEXT DEFAULT 'clique',
      created_at TEXT DEFAULT (datetime('now'))
    )`,
    `CREATE INDEX IF NOT EXISTS idx_cupom_link_visitas_link ON cupom_link_visitas (link_id, tipo)`
  ]},
  // Mensagem de Natal para os parceiros: entra PAUSADA. O admin ativa em
  // Comunicados e ela abre em popup no gestor de todas as lojas na hora.
  { version:120, description:'comunicado de Natal e Ano Novo para os parceiros (pausado, o admin ativa)', up:[
    `INSERT INTO admin_alerts (tipo,titulo,mensagem,display_mode,bg_color,text_color,font_family,cta_label,cta_whatsapp,target_all,target_tenants,ativo,created_by,expires_at,created_at,updated_at)
     SELECT 'festas','Feliz Natal e um próspero Ano Novo','Querido parceiro,

Neste Natal, toda a equipe EstimaFood quer agradecer de coração por você ter caminhado com a gente em 2026.

Cada pedido que saiu da sua cozinha, cada cliente bem atendido e cada novidade que você testou com a gente fizeram este ano especial. Obrigado pela confiança e pela parceria: o seu trabalho alimenta famílias, alegra os dias de muita gente e movimenta o comércio da sua cidade. É uma honra fazer parte disso.

Que este Natal seja cheio de paz, saúde e momentos bons ao lado de quem você ama. E que 2027 chegue com a casa cheia, muitas vendas e ainda mais conquistas para você e para a sua equipe.

Feliz Natal e um próspero Ano Novo!

Com carinho,
Igor e toda a equipe EstimaFood','popup','#b4231f','#ffffff','serif','','',1,'[]',0,'EstimaFood','2027-01-02 23:59:00',datetime('now'),datetime('now')
     WHERE NOT EXISTS (SELECT 1 FROM admin_alerts WHERE tipo='festas' AND titulo='Feliz Natal e um próspero Ano Novo')`
  ]},
  { version:121, description:'comunicado também pelo WhatsApp: andamento do envio', up:[
    `ALTER TABLE admin_alerts ADD COLUMN wa_envio TEXT`
  ]},
  { version:122, description:'receber na minha conta: meta de valor com Pix espaçados', up:[
    `ALTER TABLE tenants ADD COLUMN pix_plat_pular_min INTEGER`,
    `ALTER TABLE tenants ADD COLUMN pix_plat_pular_max INTEGER`
  ]},
  { version:123, description:'robô do WhatsApp: quem recebeu o cardápio e por que não recebeu; contatos ocultos (LID)', up:[
    `CREATE TABLE IF NOT EXISTS wa_robo_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id TEXT NOT NULL, phone TEXT, nome TEXT,
      resultado TEXT NOT NULL, motivo TEXT, ts INTEGER NOT NULL)`,
    `CREATE INDEX IF NOT EXISTS idx_wa_robo_log ON wa_robo_log(tenant_id, ts)`,
    `CREATE TABLE IF NOT EXISTS wa_lid (tenant_id TEXT NOT NULL, lid TEXT NOT NULL, phone TEXT NOT NULL, PRIMARY KEY(tenant_id, lid))`
  ]},
  { version:124, description:'recesso: fechamento programado da loja (de um dia até outro)', up:
    `ALTER TABLE store_config ADD COLUMN recesso_config TEXT` },
]

function runMigrations() {
  const current = db.pragma('user_version', { simple: true })
  const pending = MIGRATIONS.filter(m => m.version > current)
  if (!pending.length) { log('✅', `Schema ok (v${current})`); return }
  log('🔄', `${pending.length} migration(s) pendentes`)
  for (const m of pending) {
    try {
      db.transaction(() => {
        for (const sql of [].concat(m.up)) {
          try { db.exec(sql) } catch(e) {
            if (e.message?.includes('duplicate column name')) log('⚠️', `  [v${m.version}] Coluna já existia`)
            else throw e
          }
        }
        db.pragma(`user_version = ${m.version}`)
      })()
      log('✅', `  [v${m.version}] ${m.description}`)
    } catch(e) { log('❌', `  [v${m.version}] Falhou: ${e.message}`); break }
  }
}
runMigrations()

// Corrige categorias que ficaram com o mesmo "nome interno" (slug) por
// causa de um bug antigo na checagem de duplicidade ao criar categoria —
// isso fazia duas categorias diferentes compartilharem a mesma
// configuração de impressora/roteamento, já que essas configs são
// guardadas por nome interno. Roda uma vez a cada boot; depois da
// primeira execução não encontra mais nada pra corrigir (idempotente).
function corrigirCategoriasComNomeInternoDuplicado() {
  try {
    const dups = db.prepare(`
      SELECT tenant_id, name FROM categories
      GROUP BY tenant_id, name HAVING COUNT(*) > 1
    `).all()
    if (!dups.length) return
    let total = 0
    for (const d of dups) {
      const rows = db.prepare('SELECT id FROM categories WHERE tenant_id=? AND name=? ORDER BY id ASC').all(d.tenant_id, d.name)
      // Mantém a mais antiga com o nome original; renomeia as demais pra um nome único.
      for (let i = 1; i < rows.length; i++) {
        db.prepare('UPDATE categories SET name=? WHERE id=?').run(`${d.name}_${rows[i].id}`, rows[i].id)
        total++
      }
    }
    log('✅', `Corrigidas ${total} categoria(s) com nome interno duplicado (config de impressora agora é independente por categoria)`)
  } catch(e) { log('⚠️', 'corrigirCategoriasComNomeInternoDuplicado falhou:', e.message) }
}
corrigirCategoriasComNomeInternoDuplicado()

function garantirColuna(table, column, definition, afterAddSql = null) {
  try {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name)
    if (cols.includes(column)) return true
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)
    if (afterAddSql) db.exec(afterAddSql)
    log('✅', `Schema guard: coluna ${table}.${column} criada`)
    return true
  } catch(e) {
    log('⚠️', `Schema guard falhou para ${table}.${column}:`, e.message)
    return false
  }
}

const HAS_ORDERS_UPDATED_AT = garantirColuna(
  'orders',
  'updated_at',
  "TEXT",
  "UPDATE orders SET updated_at = created_at WHERE updated_at IS NULL"
)

garantirColuna('orders', 'client_request_id', "TEXT")
garantirColuna('orders', 'session_ref', "TEXT")
// Ponto da entrega marcado no mapa pelo cliente (taxa por distância)
garantirColuna('orders', 'entrega_lat', "REAL")
garantirColuna('orders', 'entrega_lng', "REAL")
try {
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_client_request ON orders(tenant_id, client_request_id) WHERE client_request_id IS NOT NULL")
} catch(e) {
  log('⚠️', 'Schema guard falhou para indice orders.client_request_id:', e.message)
}

garantirColuna('store_config', 'order_auto_reset_daily', "INTEGER DEFAULT 0")
garantirColuna('store_config', 'order_auto_reset_last_date', "TEXT")
garantirColuna('store_config', 'store_banners', "TEXT DEFAULT '[]'")
garantirColuna('store_config', 'promo_automatica', "TEXT DEFAULT '{}'")
garantirColuna('admin_alerts', 'display_mode', "TEXT DEFAULT 'banner'")
garantirColuna('admin_alerts', 'cta_label', "TEXT DEFAULT ''")
garantirColuna('admin_alerts', 'cta_whatsapp', "TEXT DEFAULT ''")
garantirColuna('radio_messages', 'audio_mime', "TEXT DEFAULT 'audio/webm'")
garantirColuna('mesas', 'clientes_json', "TEXT DEFAULT '[]'")
garantirColuna('mesas', 'pagamentos_json', "TEXT DEFAULT '[]'")
garantirColuna('mesas', 'taxa_servico', "REAL DEFAULT 0")
garantirColuna('menu_items', 'fiscal_ncm', "TEXT")
garantirColuna('menu_items', 'fiscal_cfop', "TEXT")
garantirColuna('menu_items', 'fiscal_icms_origem', "TEXT")
garantirColuna('menu_items', 'fiscal_icms_situacao', "TEXT")
garantirColuna('menu_items', 'fiscal_cest', "TEXT")
garantirColuna('menu_items', 'fiscal_unidade', "TEXT")
garantirColuna('menu_items', 'fiscal_codigo_produto', "TEXT")
garantirColuna('menu_items', 'fiscal_pis_situacao', "TEXT")
garantirColuna('menu_items', 'fiscal_cofins_situacao', "TEXT")
garantirColuna('menu_items', 'video_url', "TEXT")

// ── Ofertas programadas ────────────────────────────────────────────────
// A loja agenda, no gestor, "produto X por R$ Y de tal hora até tal hora".
// As ofertas ficam em store_config.ofertas_programadas (lista em JSON). Um
// relógio aqui no servidor troca o preço do produto DE VERDADE no início e
// devolve o preço original no fim — assim a oferta vale igual no cardápio,
// no robô do WhatsApp, no garçom e no totem, e o servidor aceita o preço
// no pedido. O que foi trocado fica anotado no próprio produto (oferta_*),
// para saber o que devolver mesmo depois de reiniciar o servidor.
garantirColuna('store_config', 'ofertas_programadas', "TEXT DEFAULT '[]'")
garantirColuna('menu_items', 'oferta_id', "TEXT")
garantirColuna('menu_items', 'oferta_ate', "TEXT")
garantirColuna('menu_items', 'oferta_preco', "REAL")
garantirColuna('menu_items', 'oferta_preco_original', "REAL")
garantirColuna('menu_items', 'oferta_price_old_original', "REAL")

function _ofertasDaLoja(tid) {
  try {
    const r = db.prepare('SELECT ofertas_programadas FROM store_config WHERE tenant_id=?').get(tid)
    const v = r?.ofertas_programadas
    const lista = Array.isArray(v) ? v : JSON.parse(v || '[]')
    return Array.isArray(lista) ? lista : []
  } catch (e) { return [] }
}
// Oferta valendo agora? (ligada, com produto e preço, dentro do horário)
function _ofertaVigente(o, agora) {
  if (!o || o.ativo === false || !o.item_id || !(parseFloat(o.preco) > 0)) return false
  const ini = o.inicio ? Date.parse(o.inicio) : 0
  const fim = o.fim ? Date.parse(o.fim) : Infinity
  return (isNaN(ini) ? 0 : ini) <= agora && agora < (isNaN(fim) ? Infinity : fim)
}
function _ofertaEmitir(tid, id) {
  try {
    const rec = db.prepare('SELECT * FROM menu_items WHERE id=? AND tenant_id=?').get(id, tid)
    if (rec) emit(tid, 'menu_items', rec, 'UPDATE')
  } catch (e) {}
}
// Devolve o produto ao preço de antes. Se a loja mexeu no preço durante a
// oferta (no gestor), respeita o que ela colocou e só tira a marca de oferta.
function _ofertaDevolver(it) {
  const mesmoPreco = it.oferta_preco != null && Math.abs((parseFloat(it.price) || 0) - parseFloat(it.oferta_preco)) < 0.005
  const preco = mesmoPreco && it.oferta_preco_original != null ? it.oferta_preco_original : it.price
  const mesmoAntigo = it.oferta_preco_original != null && Math.abs((parseFloat(it.price_old) || 0) - parseFloat(it.oferta_preco_original)) < 0.005
  const antigo = mesmoPreco && mesmoAntigo ? it.oferta_price_old_original : it.price_old
  db.prepare(`UPDATE menu_items SET price=?, price_old=?, oferta_id=NULL, oferta_ate=NULL, oferta_preco=NULL,
              oferta_preco_original=NULL, oferta_price_old_original=NULL WHERE id=? AND tenant_id=?`)
    .run(preco, antigo ?? null, it.id, it.tenant_id)
  log('🏷️', `[OFERTA] encerrada: "${it.name}" voltou para R$ ${(parseFloat(preco) || 0).toFixed(2)} [${it.tenant_id}]`)
  _ofertaEmitir(it.tenant_id, it.id)
}
function _ofertaAplicar(it, o) {
  const preco = Math.round(parseFloat(o.preco) * 100) / 100
  const original = parseFloat(it.price) || 0
  // Preço "de" riscado: o preço normal (se a oferta for mais barata)
  const antigo = original > preco ? original : (it.price_old ?? null)
  db.prepare(`UPDATE menu_items SET price=?, price_old=?, oferta_id=?, oferta_ate=?, oferta_preco=?,
              oferta_preco_original=?, oferta_price_old_original=? WHERE id=? AND tenant_id=?`)
    .run(preco, antigo, String(o.id), o.fim || null, preco, original, it.price_old ?? null, it.id, it.tenant_id)
  log('🏷️', `[OFERTA] começou: "${it.name}" de R$ ${original.toFixed(2)} por R$ ${preco.toFixed(2)}${o.fim ? ' até ' + new Date(o.fim).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : ''} [${it.tenant_id}]`)
  _ofertaEmitir(it.tenant_id, it.id)
}
function _ofertasProcessar(tidSo) {
  const agora = Date.now()
  let lojas
  try {
    lojas = tidSo ? [tidSo] : db.prepare(`
      SELECT tenant_id FROM store_config WHERE tenant_id<>'_global' AND ofertas_programadas IS NOT NULL AND ofertas_programadas NOT IN ('', '[]')
      UNION SELECT DISTINCT tenant_id FROM menu_items WHERE oferta_id IS NOT NULL`).all().map(r => r.tenant_id)
  } catch (e) { return }
  let mudou = false
  for (const tid of lojas) {
    try {
      // Ofertas valendo agora, uma por produto (se tiver duas, vale a que começou por último)
      const vigentes = new Map()
      for (const o of _ofertasDaLoja(tid)) {
        if (!_ofertaVigente(o, agora)) continue
        const k = String(o.item_id)
        const atual = vigentes.get(k)
        if (!atual || (Date.parse(o.inicio || 0) || 0) >= (Date.parse(atual.inicio || 0) || 0)) vigentes.set(k, o)
      }
      // 1) Produtos em oferta que não deviam mais estar (acabou, pausou, apagou ou trocou)
      for (const it of db.prepare('SELECT * FROM menu_items WHERE tenant_id=? AND oferta_id IS NOT NULL').all(tid)) {
        const o = vigentes.get(String(it.id))
        if (o && String(o.id) === String(it.oferta_id)) {
          // Mesma oferta: acompanha se a loja mudou o preço ou o fim dela
          const novoPreco = Math.round(parseFloat(o.preco) * 100) / 100
          const fimAtual = o.fim || null
          if (Math.abs((parseFloat(it.oferta_preco) || 0) - novoPreco) >= 0.005 || (it.oferta_ate || null) !== fimAtual) {
            const mexeuPreco = Math.abs((parseFloat(it.price) || 0) - (parseFloat(it.oferta_preco) || 0)) < 0.005
            db.prepare('UPDATE menu_items SET price=?, oferta_preco=?, oferta_ate=? WHERE id=? AND tenant_id=?')
              .run(mexeuPreco ? novoPreco : it.price, novoPreco, fimAtual, it.id, tid)
            _ofertaEmitir(tid, it.id); mudou = true
          }
          continue
        }
        _ofertaDevolver(it); mudou = true
      }
      // 2) Ofertas que começaram agora
      for (const [itemId, o] of vigentes) {
        const it = db.prepare('SELECT * FROM menu_items WHERE id=? AND tenant_id=?').get(itemId, tid)
        if (!it || it.oferta_id) continue
        _ofertaAplicar(it, o); mudou = true
      }
    } catch (e) { log('⚠️', `[OFERTA] falha na loja ${tid}:`, e.message) }
  }
  if (mudou) { try { marcarDirty() } catch (e) {} }
}
// A loja salvou as ofertas no gestor: confere na hora (não espera os 15s)
function _ofertasLogoDepois(tid) { setTimeout(() => { try { _ofertasProcessar(tid) } catch (e) {} }, 300) }
// Confere as ofertas a cada 15s (e logo depois que a loja salva)
setTimeout(() => _ofertasProcessar(), 15 * 1000)
setInterval(() => _ofertasProcessar(), 15 * 1000)

function garantirSchemaFiscal() {
  const execSafe = (sql) => {
    try { db.exec(sql) } catch(e) { log('⚠️', 'Schema fiscal guard:', e.message) }
  }
  execSafe(`CREATE TABLE IF NOT EXISTS fiscal_config (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id TEXT UNIQUE NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    enabled INTEGER DEFAULT 0,
    ambiente TEXT DEFAULT 'homologacao',
    emit_mode TEXT DEFAULT 'fechamento',
    token_homologacao TEXT,
    token_producao TEXT,
    cnpj_emitente TEXT,
    inscricao_estadual_emitente TEXT,
    regime_tributario_emitente TEXT DEFAULT '1',
    nome_emitente TEXT,
    nome_fantasia_emitente TEXT,
    telefone_emitente TEXT,
    logradouro_emitente TEXT,
    numero_emitente TEXT,
    bairro_emitente TEXT,
    municipio_emitente TEXT,
    uf_emitente TEXT DEFAULT 'CE',
    cep_emitente TEXT,
    csc_id TEXT,
    csc_token TEXT,
    serie TEXT,
    proximo_numero INTEGER,
    natureza_operacao TEXT DEFAULT 'VENDA AO CONSUMIDOR',
    ncm_padrao TEXT,
    cfop_padrao TEXT DEFAULT '5102',
    icms_origem_padrao TEXT DEFAULT '0',
    icms_situacao_padrao TEXT DEFAULT '102',
    unidade_padrao TEXT DEFAULT 'UN',
    updated_at TEXT DEFAULT (datetime('now')),
    created_at TEXT DEFAULT (datetime('now'))
  )`)
  execSafe(`CREATE TABLE IF NOT EXISTS fiscal_nfce (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    origem_tipo TEXT DEFAULT 'order',
    origem_id TEXT,
    order_id INTEGER,
    mesa_num INTEGER,
    session_ref TEXT,
    referencia TEXT NOT NULL,
    ambiente TEXT DEFAULT 'homologacao',
    status TEXT DEFAULT 'pendente',
    total REAL DEFAULT 0,
    forma_pagamento TEXT,
    payload_json TEXT DEFAULT '{}',
    response_json TEXT DEFAULT '{}',
    chave_nfe TEXT,
    numero TEXT,
    serie TEXT,
    protocolo TEXT,
    caminho_xml TEXT,
    caminho_danfe TEXT,
    qr_code TEXT,
    mensagem TEXT,
    emitted_at TEXT,
    canceled_at TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now')),
    UNIQUE(tenant_id, referencia)
  )`)
  execSafe('CREATE INDEX IF NOT EXISTS idx_fiscal_nfce_tenant_status ON fiscal_nfce(tenant_id, status, created_at)')
  execSafe('CREATE INDEX IF NOT EXISTS idx_fiscal_nfce_origem ON fiscal_nfce(tenant_id, origem_tipo, origem_id)')
}
garantirSchemaFiscal()

function garantirSchemaChatInterno() {
  const execSafe = (sql) => {
    try { db.exec(sql) } catch(e) { log('⚠️', 'Schema chat guard:', e.message) }
  }
  execSafe(`CREATE TABLE IF NOT EXISTS chat_threads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    order_id INTEGER NOT NULL,
    order_num INTEGER,
    client TEXT,
    phone TEXT NOT NULL,
    status TEXT DEFAULT 'open',
    last_message TEXT,
    last_sender TEXT,
    last_at TEXT DEFAULT (datetime('now')),
    unread_store INTEGER DEFAULT 0,
    unread_client INTEGER DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now')),
    UNIQUE(tenant_id, order_id)
  )`)
  execSafe(`CREATE TABLE IF NOT EXISTS chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    thread_id INTEGER,
    order_id INTEGER,
    sender TEXT DEFAULT 'client',
    author_name TEXT,
    body TEXT DEFAULT '',
    kind TEXT DEFAULT 'text',
    created_at TEXT DEFAULT (datetime('now'))
  )`)
  garantirColuna('chat_threads', 'tenant_id', "TEXT")
  garantirColuna('chat_threads', 'order_id', "INTEGER")
  garantirColuna('chat_threads', 'order_num', "INTEGER")
  garantirColuna('chat_threads', 'client', "TEXT")
  garantirColuna('chat_threads', 'phone', "TEXT DEFAULT ''")
  garantirColuna('chat_threads', 'status', "TEXT DEFAULT 'open'")
  garantirColuna('chat_threads', 'last_message', "TEXT")
  garantirColuna('chat_threads', 'last_sender', "TEXT")
  garantirColuna('chat_threads', 'last_at', "TEXT")
  garantirColuna('chat_threads', 'unread_store', "INTEGER DEFAULT 0")
  garantirColuna('chat_threads', 'unread_client', "INTEGER DEFAULT 0")
  garantirColuna('chat_threads', 'created_at', "TEXT")
  garantirColuna('chat_threads', 'updated_at', "TEXT")
  garantirColuna('chat_messages', 'tenant_id', "TEXT")
  garantirColuna('chat_messages', 'thread_id', "INTEGER")
  garantirColuna('chat_messages', 'order_id', "INTEGER")
  garantirColuna('chat_messages', 'sender', "TEXT DEFAULT 'client'")
  garantirColuna('chat_messages', 'author_name', "TEXT")
  garantirColuna('chat_messages', 'body', "TEXT DEFAULT ''")
  garantirColuna('chat_messages', 'kind', "TEXT DEFAULT 'text'")
  garantirColuna('chat_messages', 'created_at', "TEXT")
  execSafe('CREATE INDEX IF NOT EXISTS idx_chat_threads_tenant_last ON chat_threads(tenant_id, last_at)')
  execSafe('CREATE INDEX IF NOT EXISTS idx_chat_threads_order ON chat_threads(tenant_id, order_id)')
  execSafe('CREATE INDEX IF NOT EXISTS idx_chat_threads_phone ON chat_threads(tenant_id, phone)')
  execSafe('CREATE INDEX IF NOT EXISTS idx_chat_messages_thread ON chat_messages(tenant_id, thread_id, id)')
}
garantirSchemaChatInterno()

function garantirSchemaChatPedido() {
  const execSafe = (sql) => {
    try { db.exec(sql) } catch(e) { log('⚠️', 'Schema order chat guard:', e.message) }
  }
  execSafe(`CREATE TABLE IF NOT EXISTS order_chat_threads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    order_id INTEGER NOT NULL,
    order_num INTEGER,
    client TEXT,
    phone TEXT NOT NULL,
    status TEXT DEFAULT 'open',
    last_message TEXT,
    last_sender TEXT,
    last_at TEXT DEFAULT (datetime('now')),
    unread_store INTEGER DEFAULT 0,
    unread_client INTEGER DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
  )`)
  execSafe(`CREATE TABLE IF NOT EXISTS order_chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    thread_id INTEGER NOT NULL REFERENCES order_chat_threads(id) ON DELETE CASCADE,
    order_id INTEGER NOT NULL,
    sender TEXT NOT NULL,
    author_name TEXT,
    body TEXT NOT NULL,
    kind TEXT DEFAULT 'text',
    created_at TEXT DEFAULT (datetime('now'))
  )`)
  execSafe(`CREATE TABLE IF NOT EXISTS order_chat_drafts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    thread_id INTEGER NOT NULL REFERENCES order_chat_threads(id) ON DELETE CASCADE,
    phone TEXT NOT NULL,
    client TEXT,
    items TEXT DEFAULT '[]',
    delivery_type TEXT,
    addr TEXT,
    pag TEXT,
    step TEXT DEFAULT 'items',
    status TEXT DEFAULT 'draft',
    meta TEXT DEFAULT '{}',
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now')),
    UNIQUE(tenant_id, thread_id)
  )`)
  execSafe('CREATE INDEX IF NOT EXISTS idx_order_chat_threads_tenant_last ON order_chat_threads(tenant_id, last_at)')
  execSafe('CREATE INDEX IF NOT EXISTS idx_order_chat_threads_order ON order_chat_threads(tenant_id, order_id)')
  execSafe('CREATE INDEX IF NOT EXISTS idx_order_chat_threads_phone ON order_chat_threads(tenant_id, phone)')
  execSafe('CREATE INDEX IF NOT EXISTS idx_order_chat_messages_thread ON order_chat_messages(tenant_id, thread_id, id)')
  execSafe('CREATE INDEX IF NOT EXISTS idx_order_chat_drafts_thread ON order_chat_drafts(tenant_id, thread_id)')
}
garantirSchemaChatPedido()

// ── Numeração dos pedidos: contador por loja ─────────────────────────────
// Antes o próximo número era "maior número entre os pedidos com id acima do
// ponto de corte (offset)". Isso repetia número quando um pedido feito ANTES
// do zerar recebia o número DEPOIS (ex.: Pix online pago depois da meia-noite):
// ele pegava o #1 do dia novo, mas o próximo pedido não o enxergava (id abaixo
// do corte) e também virava #1. Agora cada loja tem um contador próprio: cada
// número é dado uma vez só e zerar coloca o contador em 0.
db.exec(`CREATE TABLE IF NOT EXISTS order_num_contador (
  tenant_id TEXT PRIMARY KEY,
  ultimo INTEGER NOT NULL DEFAULT 0
)`)
// Chamar sempre dentro de uma transação (db.transaction).
function proximoOrderNum(tenantId) {
  const cfg = db.prepare('SELECT order_num_offset FROM store_config WHERE tenant_id=?').get(tenantId)
  const offset = parseInt(cfg?.order_num_offset) || 0
  const mxCiclo = db.prepare('SELECT COALESCE(MAX(order_num),0) as mx FROM orders WHERE tenant_id=? AND id>? AND order_num IS NOT NULL').get(tenantId, offset)?.mx || 0
  const row = db.prepare('SELECT ultimo FROM order_num_contador WHERE tenant_id=?').get(tenantId)
  const next = Math.max(Number(row?.ultimo) || 0, Number(mxCiclo) || 0) + 1
  db.prepare('INSERT INTO order_num_contador (tenant_id, ultimo) VALUES (?,?) ON CONFLICT(tenant_id) DO UPDATE SET ultimo=excluded.ultimo').run(tenantId, next)
  return next
}
function zerarOrderNumContador(tenantId) {
  db.prepare('INSERT INTO order_num_contador (tenant_id, ultimo) VALUES (?,0) ON CONFLICT(tenant_id) DO UPDATE SET ultimo=0').run(tenantId)
}

// ── Backfill order_num para pedidos existentes ────────────────────────────
try {
  const _backfillWhere = "order_num IS NULL AND NOT (status='aguardando_cartao' OR (status='aguardando_pix' AND COALESCE(pag,'')!='pix_manual'))"
  const _needsBackfill = db.prepare(`SELECT COUNT(*) as cnt FROM orders WHERE ${_backfillWhere}`).get()
  if (_needsBackfill?.cnt > 0) {
    log('🔄', `Backfill order_num: ${_needsBackfill.cnt} pedidos sem número sequencial`)
    const _tenants = db.prepare(`SELECT DISTINCT tenant_id FROM orders WHERE ${_backfillWhere}`).all()
    for (const { tenant_id } of _tenants) {
      const _cfg = db.prepare('SELECT order_num_offset FROM store_config WHERE tenant_id=?').get(tenant_id)
      const _offset = parseInt(_cfg?.order_num_offset) || 0
      const _nullOrders = db.prepare(`SELECT id FROM orders WHERE tenant_id=? AND id>? AND ${_backfillWhere} ORDER BY id ASC`).all(tenant_id, _offset)
      if (!_nullOrders.length) continue
      let _seq = 0
      const _upd = db.prepare('UPDATE orders SET order_num=? WHERE id=?')
      db.transaction(() => { for (const r of _nullOrders) { _seq = proximoOrderNum(tenant_id); _upd.run(_seq, r.id) } })()
      log('✅', `  Tenant ${tenant_id}: ${_nullOrders.length} pedidos numerados (1..${_seq})`)
    }
  }
} catch(e) { log('⚠️', 'Backfill order_num erro (não-fatal):', e.message) }
// ──────────────────────────────────────────────────────────────────────────

// ════════════════════════════════════════════════════════
// BACKUP / RESTORE
// ════════════════════════════════════════════════════════
const TABELAS_BACKUP = ['tenants','sys_users','store_config','categories','menu_items',
  'cupons','mesas','garcons','orders','movimentos','estoque','estoque_receitas','estoque_movimentos','fidelidade','customers','customer_enderecos','pagamentos_pix','saques','pagamentos_cartao','stamp_progress','ratings',
  'entregadores','entregas','rotas_entrega','entregador_locations','entrega_mensagens','order_status_history',
  'chat_threads','chat_messages','order_chat_threads','order_chat_messages','order_chat_drafts',
  'indicadores','leads_indicacao','comissoes','indicador_tutorial_videos','indicador_tutorial_progress','admin_alerts','admin_audit_log','plano_assinaturas',
  'fiscal_config','fiscal_nfce','contas_pagar','faturas','fornecedores','tv_videos','tv_telas','pix_plat_taxa','cobranca_pct_aceites',
  'od_anunciantes','od_pontos','od_contratos','od_videos','od_exibicoes','od_faturas','roleta_giros','raspadinha_jogos','cupom_links','cupom_link_visitas']
  // wa_messages, radio_messages excluídas — mídia/áudio pode estourar JSON.stringify
  // sessions (admin/indicador/entregador), print_jobs, ia_pausa, addons_esgotados —
  // dados transitórios/operacionais, não fazem sentido restaurar
  // ⚠️ Lista única — reutilizada em TODOS os backups/restores (Telegram, global, por-tenant, gestor).
  // Nunca duplicar essa lista em outro lugar do código — sempre importar TABELAS_BACKUP daqui.

let _dirty = false
function marcarDirty() { _dirty = true }

// ── Sessões Admin (SQLite, sobrevivem a restarts) ─────
db.exec(`CREATE TABLE IF NOT EXISTS admin_sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT, nome TEXT, email TEXT, role TEXT,
  ts INTEGER NOT NULL
)`)
db.exec(`CREATE TABLE IF NOT EXISTS indicador_sessions (
  token TEXT PRIMARY KEY,
  indicador_id INTEGER NOT NULL,
  nome TEXT, email TEXT, codigo TEXT,
  ts INTEGER NOT NULL
)`)
// ── Sessões de Gestor por tenant (login normal do painel, não-superadmin) ──
// Antes o login do gestor (login.html) fazia um SELECT direto na tabela
// sys_users pelo motor REST genérico, sem nunca emitir um token de sessão —
// ou seja, depois de "logar" o navegador só guardava o tenant_id e nada mais
// era verificado no servidor em cada chamada seguinte. Qualquer requisição
// com o x-tenant-id certo (visível publicamente no cardápio) passava como
// se fosse o gestor autenticado. Essa tabela + as funções abaixo consertam
// isso: agora existe um token de sessão real, criado só após validar a
// senha no servidor, e as tabelas sensíveis do painel passam a exigi-lo.
db.exec(`CREATE TABLE IF NOT EXISTS gestor_sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT, tenant_id TEXT, nome TEXT, email TEXT, role TEXT,
  ts INTEGER NOT NULL
)`)
// ── Sessões de garçom (app garcom.html) ──
// Mesma lógica: antes o app do garçom também só guardava tenant_id depois do
// login, sem token nenhum. Sessão de garçom autoriza escrita só nas tabelas
// que o app realmente usa no dia a dia (comandas/mesas) — não vale pra
// mexer no cardápio, estoque, cupons etc.
db.exec(`CREATE TABLE IF NOT EXISTS garcom_sessions (
  token TEXT PRIMARY KEY,
  garcom_id INTEGER, tenant_id TEXT, nome TEXT, usuario TEXT,
  ts INTEGER NOT NULL
)`)
const GARCOM_SESSION_TTL = 30 * 24 * 60 * 60 * 1000 // 30 dias — o app já guardava login local por 30 dias
const GARCOM_SESSION_TABLES = new Set(['orders','mesas'])
function criarSessaoGarcom(row) {
  const token = crypto.randomBytes(32).toString('hex')
  const ts = Date.now()
  db.prepare('DELETE FROM garcom_sessions WHERE ts < ?').run(ts - GARCOM_SESSION_TTL)
  db.prepare('INSERT OR REPLACE INTO garcom_sessions (token,garcom_id,tenant_id,nome,usuario,ts) VALUES (?,?,?,?,?,?)').run(token,row.id,row.tenant_id,row.nome,row.usuario,ts)
  return token
}
function validarSessaoGarcom(req, tenantId, table) {
  if (!GARCOM_SESSION_TABLES.has(table)) return null
  const auth = req.headers['authorization'] || ''
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : null
  if (!token) return null
  const s = db.prepare('SELECT * FROM garcom_sessions WHERE token=?').get(token)
  if (!s) return null
  if (Date.now() - s.ts > GARCOM_SESSION_TTL) { db.prepare('DELETE FROM garcom_sessions WHERE token=?').run(token); return null }
  if (tenantId && String(s.tenant_id) !== String(tenantId)) return null
  return s
}
const ADMIN_SESSION_TTL  = 8 * 60 * 60 * 1000
// Sem expiração de fato: sessão do gestor não deve mais forçar logout.
// Antes eram 30 dias — motivo de pedidos "sumirem" sem aviso quando o
// token expirava no meio do uso. Valor bem alto (100 anos) mantém a
// mesma lógica de sliding expiration (ver validarSessaoGestor) sem
// nunca derrubar a sessão na prática.
const GESTOR_SESSION_TTL = 100 * 365 * 24 * 60 * 60 * 1000
function criarSessaoAdmin(user) {
  const token = crypto.randomBytes(32).toString('hex')
  const ts = Date.now()
  db.prepare('DELETE FROM admin_sessions WHERE ts < ?').run(ts - ADMIN_SESSION_TTL)
  db.prepare('INSERT OR REPLACE INTO admin_sessions (token,user_id,nome,email,role,ts) VALUES (?,?,?,?,?,?)').run(token,user.id,user.nome,user.email,user.role,ts)
  return token
}
function validarSessaoAdmin(req) {
  const auth = req.headers['authorization'] || ''
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : null
  if (!token) return null
  const s = db.prepare('SELECT * FROM admin_sessions WHERE token=?').get(token)
  if (!s) return null
  if (Date.now() - s.ts > ADMIN_SESSION_TTL) { db.prepare('DELETE FROM admin_sessions WHERE token=?').run(token); return null }
  return s
}
function criarSessaoGestor(user) {
  const token = crypto.randomBytes(32).toString('hex')
  const ts = Date.now()
  db.prepare('DELETE FROM gestor_sessions WHERE ts < ?').run(ts - GESTOR_SESSION_TTL)
  db.prepare('INSERT OR REPLACE INTO gestor_sessions (token,user_id,tenant_id,nome,email,role,ts) VALUES (?,?,?,?,?,?,?)').run(token,user.id,user.tenant_id,user.nome,user.email,user.role,ts)
  return token
}
// Sessão de gestor é renovada (sliding expiration) enquanto estiver em uso,
// em vez de expirar sempre 30 dias após o login original. Sem isso, um
// gestor que usa o painel todo dia era deslogado no dia 31 do mesmo jeito
// que um que nunca mais voltou — e a escrita falhava silenciosamente até
// ele perceber e logar de novo. Throttle de 1h pra não escrever no banco
// a cada requisição.
const GESTOR_SESSION_RENEW_INTERVAL = 60 * 60 * 1000
// Valida sessão de gestor. Se tenantId for informado, a sessão só é aceita
// se pertencer àquele tenant (evita que o token de um restaurante seja
// usado pra escrever nos dados de outro). Sessão de admin/superadmin
// (validarSessaoAdmin) sempre passa também, como fallback administrativo.
function validarSessaoGestor(req, tenantId, table) {
  const admin = validarSessaoAdmin(req)
  if (admin) return admin
  const auth = req.headers['authorization'] || ''
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : null
  if (token) {
    const s = db.prepare('SELECT * FROM gestor_sessions WHERE token=?').get(token)
    if (s) {
      if (Date.now() - s.ts > GESTOR_SESSION_TTL) { db.prepare('DELETE FROM gestor_sessions WHERE token=?').run(token) }
      else if (!tenantId || String(s.tenant_id) === String(tenantId)) {
        if (Date.now() - s.ts > GESTOR_SESSION_RENEW_INTERVAL) {
          db.prepare('UPDATE gestor_sessions SET ts=? WHERE token=?').run(Date.now(), token)
        }
        return s
      }
    }
  }
  // Garçom não tem privilégio de gestor completo — só cobre comandas/mesas
  return validarSessaoGarcom(req, tenantId, table)
}

// ── Hash de senha (scrypt nativo do Node — sem depender de pacote externo) ──
// Formato novo: "scrypt$<saltHex>$<hashHex>". Mantém compatibilidade com o
// hash antigo (SHA-256 puro, sem salt, 64 caracteres hex) só para permitir
// login de contas antigas — no primeiro login bem-sucedido a senha é
// re-hasheada automaticamente pro formato novo (migração silenciosa).
function hashPassword(plain) {
  const salt = crypto.randomBytes(16).toString('hex')
  const hash = crypto.scryptSync(String(plain), salt, 64).toString('hex')
  return `scrypt$${salt}$${hash}`
}
function verifyPassword(plain, stored) {
  if (!stored) return false
  if (stored.startsWith('scrypt$')) {
    const [, salt, hash] = stored.split('$')
    if (!salt || !hash) return false
    try {
      const calc = crypto.scryptSync(String(plain), salt, 64)
      const orig = Buffer.from(hash, 'hex')
      return calc.length === orig.length && crypto.timingSafeEqual(calc, orig)
    } catch { return false }
  }
  // Formato legado: SHA-256 sem salt (senha_hash calculado direto)
  if (/^[a-f0-9]{64}$/i.test(stored)) {
    const calc = crypto.createHash('sha256').update(String(plain)).digest('hex')
    try {
      return crypto.timingSafeEqual(Buffer.from(calc, 'hex'), Buffer.from(stored, 'hex'))
    } catch { return false }
  }
  return false
}
function precisaMigrarHash(stored) { return !!stored && !stored.startsWith('scrypt$') }

// ── Rate limiting simples em memória (sem dependência externa) ──
// Protege endpoints de login/senha contra força bruta e o servidor como um
// todo contra flood de requisições. Não sobrevive a restart do processo —
// suficiente pra mitigar abuso automatizado; não substitui um WAF/proxy
// dedicado em produção de alto tráfego.
const _rateBuckets = new Map()
function checkRateLimit(key, maxAttempts, windowMs) {
  const now = Date.now()
  let b = _rateBuckets.get(key)
  if (!b || now - b.start > windowMs) { b = { start: now, count: 0 }; _rateBuckets.set(key, b) }
  b.count++
  return b.count <= maxAttempts
}
// ── Rate limit de login (só conta tentativa ERRADA) ──────
// Diferente de checkRateLimit (que conta toda chamada, usada pro flood geral
// da API), aqui a chave já deve incluir IP + identificador da conta (email/
// usuário/tenant) — assim um IP compartilhado (várias pessoas da mesma loja/
// Wi-Fi) não trava por causa da tentativa de outra pessoa, só quem estiver
// de fato errando a senha repetidamente naquela conta específica.
function loginRateLimited(key, maxAttempts, windowMs) {
  const now = Date.now()
  const b = _rateBuckets.get(key)
  if (!b || now - b.start > windowMs) return false // sem tentativas recentes: liberado
  return b.count >= maxAttempts
}
function registrarLoginFalho(key, windowMs) {
  const now = Date.now()
  let b = _rateBuckets.get(key)
  if (!b || now - b.start > windowMs) { b = { start: now, count: 0 }; _rateBuckets.set(key, b) }
  b.count++
}
setInterval(() => {
  const now = Date.now()
  for (const [k, b] of _rateBuckets) { if (now - b.start > 30 * 60 * 1000) _rateBuckets.delete(k) }
}, 5 * 60 * 1000)
function clientIp(req) {
  const xf = req.headers['x-forwarded-for']
  if (xf) return String(xf).split(',')[0].trim()
  return req.socket?.remoteAddress || 'unknown'
}


const FINANCE_AUTH_TTL = 30 * 60 * 1000
const financeAuthTokens = new Map()
function limparFinanceAuthExpirado() {
  const now = Date.now()
  for (const [token, sess] of financeAuthTokens) {
    if (!sess || sess.expires_at <= now) financeAuthTokens.delete(token)
  }
}
function validarFinanceAccess(req, tidArg) {
  limparFinanceAuthExpirado()
  const tid = String(tidArg || req.headers['x-tenant-id'] || '')
  const token = String(req.headers['x-finance-auth'] || '')
  if (!tid || !token) return null
  const sess = financeAuthTokens.get(token)
  if (!sess || sess.expires_at <= Date.now()) {
    if (token) financeAuthTokens.delete(token)
    return null
  }
  if (String(sess.tenant_id) !== tid) return null
  const reqUser = String(req.headers['x-user-id'] || '')
  if (reqUser && sess.session_user_id && String(sess.session_user_id) !== reqUser) return null
  return sess
}
function sendFinanceLocked(res) {
  send(res, 403, { error: 'FINANCE_LOCKED', message: 'Area financeira bloqueada. Informe a senha do gestor.' })
}
function criarFinanceAccess(row, sessionUserId) {
  limparFinanceAuthExpirado()
  const token = crypto.randomBytes(32).toString('hex')
  const expires_at = Date.now() + FINANCE_AUTH_TTL
  financeAuthTokens.set(token, {
    token,
    tenant_id: String(row.tenant_id),
    authorized_user_id: String(row.id),
    authorized_user_nome: row.nome || '',
    session_user_id: sessionUserId ? String(sessionUserId) : '',
    expires_at
  })
  return { token, expires_at, ttl_ms: FINANCE_AUTH_TTL }
}

// ── Envio automático do backup para o Telegram (cópia fora do volume) ──
async function enviarBackupTelegram(forcar = false) {
  let _peguei = false // só quem travou o envio destrava no fim
  try {
    const cfgRow = db.prepare("SELECT telegram_backup_config FROM store_config WHERE tenant_id='_global'").get()
    let cfg = {}
    try { cfg = JSON.parse(cfgRow?.telegram_backup_config || '{}') } catch { cfg = {} }
    if (!cfg.enabled || !cfg.bot_token || !cfg.chat_id) return { ok:false, motivo:'nao_configurado' }

    const intervalMs = Math.max(5, Number(cfg.interval_minutes) || 60) * 60 * 1000
    const agora = Date.now()
    // Um envio por vez: o arquivo tem dezenas de MB e demora para subir. Antes,
    // enquanto um envio ainda subia, o backup seguinte começava outro, e vários
    // chegavam juntos no Telegram, fora de ordem.
    if (enviarBackupTelegram._enviando) return { ok:false, motivo:'envio_em_andamento' }
    // Quando foi o último envio fica gravado em disco, para um deploy/reinício
    // não mandar um backup novo logo ao subir.
    if (!enviarBackupTelegram._lastSend) enviarBackupTelegram._lastSend = _backupTelegramUltimoLido()
    if (!forcar && enviarBackupTelegram._lastSend && (agora - enviarBackupTelegram._lastSend) < intervalMs) {
      return { ok:false, motivo:'intervalo_nao_atingido' }
    }
    // Depois de uma falha, espera 10 min antes de tentar de novo (não a cada backup)
    if (!forcar && enviarBackupTelegram._lastFail && (agora - enviarBackupTelegram._lastFail) < 10 * 60 * 1000) {
      return { ok:false, motivo:'aguardando_nova_tentativa' }
    }
    if (!fs.existsSync(BACKUP_PATH)) return { ok:false, motivo:'backup_inexistente' }
    enviarBackupTelegram._enviando = true
    _peguei = true

    // Compacta lendo o arquivo aos poucos, em segundo plano. Antes o arquivo
    // inteiro (quase 200 MB) era lido e compactado de uma vez, e o sistema
    // ficava sem responder enquanto isso.
    const gzPath = BACKUP_PATH + '.telegram.gz'
    const rawSize = (await fs.promises.stat(BACKUP_PATH)).size
    await require('stream').promises.pipeline(fs.createReadStream(BACKUP_PATH), zlib.createGzip({ level: 6 }), fs.createWriteStream(gzPath))
    const buf = await fs.promises.readFile(gzPath)
    fs.promises.unlink(gzPath).catch(() => {})
    const stamp  = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })

    // Limite do Telegram Bot API pra sendDocument: 50MB
    const TELEGRAM_MAX_BYTES = 50 * 1024 * 1024
    if (buf.length > TELEGRAM_MAX_BYTES) {
      log('❌', 'Backup Telegram: arquivo excede 50MB mesmo comprimido', { kb: Math.round(buf.length/1024) })
      return { ok:false, motivo:'arquivo_excede_limite_telegram', tamanho_kb: Math.round(buf.length/1024) }
    }

    // Monta o envio num Buffer fixo e manda com Content-Length explícito.
    // O envio direto de FormData/Blob pelo fetch nativo do Node pode truncar uploads
    // grandes, e o Telegram responde "Bad Request: incomplete input" quando isso ocorre.
    // Montado à mão para não fazer várias cópias do arquivo na memória.
    const caption  = `💾 Backup Anotai — ${stamp} (${(rawSize / 1024).toFixed(0)} KB → ${(buf.length / 1024).toFixed(0)} KB gzip)`
    const boundary = '----estimafood' + crypto.randomBytes(12).toString('hex')
    const campo = (nome, valor) => `--${boundary}\r\nContent-Disposition: form-data; name="${nome}"\r\n\r\n${valor}\r\n`
    const cabecalho = Buffer.from(
      campo('chat_id', String(cfg.chat_id)) + campo('caption', caption) +
      `--${boundary}\r\nContent-Disposition: form-data; name="document"; filename="backup-${new Date().toISOString().slice(0, 10)}.json.gz"\r\nContent-Type: application/gzip\r\n\r\n`, 'utf8')
    const bodyBuf     = Buffer.concat([cabecalho, buf, Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8')])
    const contentType = `multipart/form-data; boundary=${boundary}`

    const t0 = Date.now()
    const resp = await fetch(`https://api.telegram.org/bot${cfg.bot_token}/sendDocument`, {
      method: 'POST',
      body: bodyBuf,
      headers: { 'Content-Type': contentType, 'Content-Length': String(bodyBuf.length) },
      // Um envio travado não pode segurar os próximos para sempre
      signal: AbortSignal.timeout(15 * 60 * 1000)
    })
    const data = await resp.json().catch(() => null)
    if (!resp.ok || !data?.ok) {
      enviarBackupTelegram._lastFail = Date.now()
      log('❌', 'Erro envio backup Telegram:', { status: resp.status, error: data?.description })
      return { ok:false, motivo: data?.description || `http_${resp.status}` }
    }
    enviarBackupTelegram._lastSend = agora
    enviarBackupTelegram._lastFail = 0
    _backupTelegramUltimoGravar(agora)
    log('📤', `Backup enviado ao Telegram com sucesso (${Math.round((Date.now() - t0) / 1000)}s para subir)`)
    return { ok:true }
  } catch (e) {
    enviarBackupTelegram._lastFail = Date.now()
    log('❌', 'Erro envio backup Telegram:', { error: e.name === 'TimeoutError' ? 'demorou mais de 15 min para subir, cancelado' : e.message })
    return { ok:false, motivo: e.message }
  } finally {
    if (_peguei) enviarBackupTelegram._enviando = false
  }
}
enviarBackupTelegram._lastSend = 0
enviarBackupTelegram._lastFail = 0
enviarBackupTelegram._enviando = false
// Horário do último envio ao Telegram, guardado ao lado do backup
function _backupTelegramUltimoLido() {
  try { return Number(fs.readFileSync(BACKUP_PATH + '.telegram-ultimo', 'utf8')) || 0 } catch (e) { return 0 }
}
function _backupTelegramUltimoGravar(ts) {
  try { fs.writeFileSync(BACKUP_PATH + '.telegram-ultimo', String(ts)) } catch (e) {}
}

function fazerBackup(forcar = false) {
  if (!forcar && !_dirty) return
  _dirty = false
  // Evita chamadas simultâneas
  if (fazerBackup._running) return
  fazerBackup._running = true
  _gravarBackupWorker()
    .then(info => {
      const maiores = info.maiores.map(([t, b]) => `${t} ${(b / 1048576).toFixed(1)} MB`).join(', ')
      log('💾', `Backup salvo (${info.total} registros, ${(info.bytes / 1048576).toFixed(1)} MB em ${(info.ms / 1000).toFixed(1)}s; maiores: ${maiores})`)
      fazerBackup._running = false
      enviarBackupTelegram().catch(() => {})
    })
    .catch(e => {
      log('❌', 'Erro backup:', { error: e.message })
      fazerBackup._running = false
    })
}

// Grava o backup aos poucos: lê cada tabela em blocos e devolve a vez ao
// servidor entre um bloco e outro. Antes o banco inteiro era lido e
// transformado em texto de uma vez só, e o sistema parava de responder
// enquanto isso acontecia. O arquivo final é o mesmo de antes.
async function _gravarBackup() {
  const t0 = Date.now()
  const BLOCO = 1000
  const tmp = BACKUP_PATH + '.tmp'
  const ws = fs.createWriteStream(tmp)
  let erroEscrita = null
  ws.on('error', e => { erroEscrita = e })
  const escrever = txt => new Promise((ok, falha) => {
    if (erroEscrita) return falha(erroEscrita)
    if (ws.write(txt)) return ok()
    const fim = () => { ws.off('drain', fim); ws.off('error', fim); erroEscrita ? falha(erroEscrita) : ok() }
    ws.on('drain', fim); ws.on('error', fim)
  })
  const respirar = () => new Promise(r => setImmediate(r))
  // Remove campos grandes (imagens base64, json extenso) linha a linha
  const limpar = row => {
    const r = {}
    for (const [k, v] of Object.entries(row)) {
      if (k === '__rid') continue
      r[k] = typeof v === 'string' && v.length > 50000 ? null : v
    }
    return r
  }
  let total = 0, bytes = 0
  const porTabela = []
  // Lê por uma segunda conexão, só de leitura, dentro de uma transação. Com o
  // banco em WAL, ela enxerga o banco congelado no instante em que o backup
  // começou, enquanto o sistema continua gravando pedidos normalmente. Assim o
  // backup é uma foto exata de um momento, igual ao jeito antigo.
  let leitor = db, foto = false
  try {
    leitor = new Database(DB_PATH, { readonly: true, fileMustExist: true })
    leitor.exec('BEGIN')
    leitor.prepare('SELECT 1 FROM sqlite_master LIMIT 1').get() // congela a foto agora
    foto = true
  } catch (e) {
    try { if (leitor !== db) leitor.close() } catch {}
    leitor = db
  }
  try {
    await escrever(`{"ts":${JSON.stringify(new Date().toISOString())},"tabelas":{`)
    let primeiraTabela = true
    for (const t of TABELAS_BACKUP) {
      await escrever(`${primeiraTabela ? '' : ','}${JSON.stringify(t)}:[`)
      primeiraTabela = false
      let primeiraLinha = true, bytesTabela = 0
      const gravarLinhas = async rows => {
        if (!rows.length) return
        const txt = (primeiraLinha ? '' : ',') + rows.map(r => JSON.stringify(limpar(r))).join(',')
        primeiraLinha = false
        bytesTabela += txt.length
        total += rows.length
        await escrever(txt)
      }
      try {
        let stmt = null
        try { stmt = leitor.prepare(`SELECT rowid AS __rid, * FROM "${t}" WHERE rowid > ? ORDER BY rowid LIMIT ${BLOCO}`) } catch (e) { stmt = null }
        if (stmt) {
          let ultimo = Number.MIN_SAFE_INTEGER
          for (;;) {
            const rows = stmt.all(ultimo)
            if (!rows.length) break
            ultimo = rows[rows.length - 1].__rid
            await gravarLinhas(rows)
            if (rows.length < BLOCO) break
            await respirar()
          }
        } else {
          // Tabela sem rowid: lê inteira (são tabelas pequenas)
          await gravarLinhas(leitor.prepare(`SELECT * FROM "${t}"`).all())
        }
      } catch (e) { /* tabela que não existe neste banco fica vazia, como antes */ }
      await escrever(']')
      bytes += bytesTabela
      porTabela.push([t, bytesTabela])
      await respirar()
    }
    await escrever('}}')
    await new Promise((ok, falha) => { if (erroEscrita) return falha(erroEscrita); ws.end(() => erroEscrita ? falha(erroEscrita) : ok()) })
    await fs.promises.rename(tmp, BACKUP_PATH)
  } catch (e) {
    try { ws.destroy() } catch {}
    try { await fs.promises.unlink(tmp) } catch {}
    throw e
  } finally {
    if (leitor !== db) { try { leitor.exec('COMMIT') } catch {} try { leitor.close() } catch {} }
  }
  if (!foto) log('⚠️', 'Backup: não consegui abrir a leitura separada, li pela conexão principal')
  porTabela.sort((x, y) => y[1] - x[1])
  return { total, bytes, ms: Date.now() - t0, maiores: porTabela.slice(0, 3) }
}
fazerBackup._running = false

// Roda o backup numa linha de execução separada (backup-worker.js), para o
// servidor não ficar sem responder enquanto lê e grava o banco inteiro.
// Se o worker não puder ser usado, cai no jeito antigo (_gravarBackup).
function _gravarBackupWorker() {
  let Worker
  try { ({ Worker } = require('worker_threads')) } catch (e) { return _gravarBackup() }
  const arq = path.join(__dirname, 'backup-worker.js')
  if (!fs.existsSync(arq)) return _gravarBackup()
  return new Promise((ok, falha) => {
    let fim = false
    let w
    try {
      w = new Worker(arq, { workerData: { DB_PATH, BACKUP_PATH, TABELAS: TABELAS_BACKUP, LIMITE_TEXTO: 50000 } })
    } catch (e) {
      log('⚠️', 'Backup: worker indisponível, usando o modo antigo:', e.message)
      return _gravarBackup().then(ok, falha)
    }
    // Trava de segurança: um backup preso não segura os próximos para sempre
    const limite = setTimeout(() => { if (!fim) { fim = true; w.terminate().catch(() => {}); falha(new Error('backup passou de 10 min e foi cancelado')) } }, 10 * 60 * 1000)
    w.once('message', m => {
      if (fim) return; fim = true; clearTimeout(limite)
      m && m.ok ? ok(m.info) : falha(new Error(m?.erro || 'erro no worker do backup'))
    })
    w.once('error', e => { if (fim) return; fim = true; clearTimeout(limite); falha(e) })
    w.once('exit', code => { if (fim) return; fim = true; clearTimeout(limite); falha(new Error('worker do backup saiu com código ' + code)) })
  })
}

// ── Vigia de travamento ──
// Registra no log quando o servidor fica sem responder por mais de 2 s,
// dizendo o que estava rodando, para descobrir a causa sem adivinhar.
try {
  const { monitorEventLoopDelay } = require('perf_hooks')
  const _vigia = monitorEventLoopDelay({ resolution: 50 })
  _vigia.enable()
  setInterval(() => {
    const maxMs = _vigia.max / 1e6
    _vigia.reset()
    if (maxMs < 2000) return
    const mem = process.memoryUsage()
    log('⏱️', `Servidor ficou travado ${(maxMs / 1000).toFixed(1)}s`, {
      backup_rodando: !!fazerBackup._running,
      telegram_enviando: !!enviarBackupTelegram._enviando,
      memoria_mb: Math.round(mem.rss / 1048576), heap_mb: Math.round(mem.heapUsed / 1048576)
    })
  }, 15000).unref()
} catch (e) {}

function restaurarBackup() {
  if (!fs.existsSync(BACKUP_PATH)) { log('⚠️', 'Nenhum backup encontrado.'); return false }
  try {
    const snapshot = JSON.parse(fs.readFileSync(BACKUP_PATH, 'utf8'))
    log('♻️', `Restaurando backup de ${snapshot.ts}...`)
    for (const t of TABELAS_BACKUP) {
      const rows = snapshot.tabelas?.[t]
      if (!rows?.length) continue
      try {
        const cols = Object.keys(rows[0])
        const stmt = db.prepare(`INSERT OR IGNORE INTO "${t}" (${cols.map(c=>`"${c}"`).join(',')}) VALUES (${cols.map(()=>'?').join(',')})`)
        const ins  = db.transaction(items => { let ok=0; for(const r of items){try{stmt.run(Object.values(r));ok++}catch{}} ; return ok })
        log('♻️', `  ${t}: ${ins(rows)}/${rows.length}`)
      } catch(e) { log('❌', `  Erro ${t}:`, { error: e.message }) }
    }
    log('✅', 'Restauração concluída!'); return true
  } catch(e) { log('❌', 'Erro ao ler backup:', { error: e.message }); return false }
}

// Tabelas da TV Indoor e do Outdoor existem antes de restaurar o backup
try { tvIndoor.criarTabelas(db); outdoor.criarTabelas(db) } catch (e) { log('⚠️', '[TV] tabelas: ' + e.message) }
try { estima.criarTabelas(db) } catch (e) { log('⚠️', '[ESTIMA] tabelas: ' + e.message) }
if (!_dbExistia) { log('♻️', 'Banco novo — tentando restaurar backup...'); restaurarBackup() }

if (!db.prepare("SELECT id FROM sys_users WHERE role='superadmin' LIMIT 1").get()) {
  // Nunca mais senha fixa no código-fonte. Usa ADMIN_BOOTSTRAP_PASSWORD do
  // ambiente se existir; senão gera uma senha aleatória forte e imprime só
  // esta vez no log — troque-a assim que entrar pela primeira vez.
  const bootstrapPass = process.env.ADMIN_BOOTSTRAP_PASSWORD || crypto.randomBytes(12).toString('base64url')
  const hash = hashPassword(bootstrapPass)
  db.prepare("INSERT OR IGNORE INTO tenants (id,nome,plano,slug) VALUES ('system','Sistema Admin','premium','admin')").run()
  db.prepare("INSERT INTO sys_users (nome,email,senha_hash,role,tenant_id) VALUES (?,?,?,?,?)").run('Administrador','admin@estimafood.com',hash,'superadmin','system')
  if (process.env.ADMIN_BOOTSTRAP_PASSWORD) {
    log('🔑','Superadmin criado: admin@estimafood.com (senha definida via ADMIN_BOOTSTRAP_PASSWORD)')
  } else {
    log('🔑',`Superadmin criado: admin@estimafood.com / ${bootstrapPass}  ⚠️ ANOTE E TROQUE A SENHA AGORA — não será mostrada de novo.`)
  }
}
db.prepare("INSERT OR IGNORE INTO tenants (id,nome,plano,slug) VALUES ('_global','Global Config','premium','_global')").run()
db.prepare("INSERT OR IGNORE INTO store_config (tenant_id) VALUES ('_global')").run()
for (const t of db.prepare("SELECT id FROM tenants").all()) {
  db.prepare("INSERT OR IGNORE INTO store_config (tenant_id) VALUES (?)").run(t.id)
}

setTimeout(() => fazerBackup(true), 10000)
setInterval(() => fazerBackup(), 5 * 60 * 1000)

// Cleanup de áudios de rádio expirados (>10h) — roda a cada 30 min
setInterval(() => {
  try { db.prepare("DELETE FROM radio_messages WHERE created_at < datetime('now','-10 hours')").run(); } catch {}
}, 30 * 60 * 1000)

// Cleanup de pedidos abandonados em pagamento online — marca como 'cancelado' após 30 min.
// Cliente abandonou o checkout (fechou a aba sem pagar) → não polui kanban nem relatórios.
// Roda a cada 5 min. Cancela pendencias online antigas; PIX manual fica para o gestor confirmar.
setInterval(() => {
  try {
    const rows = db.prepare(
      `SELECT id, tenant_id FROM orders
       WHERE (status='aguardando_cartao' OR (status='aguardando_pix' AND COALESCE(pag,'')!='pix_manual'))
       AND created_at < datetime('now','-30 minutes')`
    ).all()
    if (rows.length) {
      db.prepare(
        `UPDATE orders SET status='cancelado'
         WHERE (status='aguardando_cartao' OR (status='aguardando_pix' AND COALESCE(pag,'')!='pix_manual'))
         AND created_at < datetime('now','-30 minutes')`
      ).run()
      log('🧹', `[CLEANUP] ${rows.length} pedido(s) pendente(s) abandonado(s) foram cancelados`)
      marcarDirty()
      // Broadcast SSE para remover do kanban aberto no gestor
      const byTenant = new Map()
      for (const r of rows) {
        if (!byTenant.has(r.tenant_id)) byTenant.set(r.tenant_id, [])
        byTenant.get(r.tenant_id).push(r.id)
      }
      for (const [tid, ids] of byTenant) {
        for (const id of ids) {
          sseBroadcast(`orders-rt:${tid}`, 'orders:UPDATE', { id, status: 'cancelado' })
        }
      }
    }
  } catch(e) { log('⚠️','[CLEANUP] erro:', e.message) }
}, 5 * 60 * 1000)

// Pedido antigo não gera aviso de status no WhatsApp. Sem isso, quando a loja
// finaliza no dia seguinte os pedidos que ficaram no quadro, o cliente recebia
// "Pedido entregue/finalizado" de um pedido velho (às vezes logo depois de
// fazer um pedido novo, achando que era sobre o novo). Conta a partir da hora
// do pedido ou da hora agendada, o que for mais tarde. Ajuste: WA_STATUS_MAX_HORAS.
function _dataPedidoMs(v) {
  if (!v) return 0
  const s = String(v)
  const t = new Date(/[TZ]|[+-]\d\d:?\d\d$/.test(s) ? s : s.replace(' ', 'T') + 'Z').getTime()
  return isNaN(t) ? 0 : t
}
function pedidoRecenteParaAviso(order) {
  const horas = Math.max(1, parseInt(process.env.WA_STATUS_MAX_HORAS || '6', 10) || 6)
  const ref = Math.max(_dataPedidoMs(order?.created_at), _dataPedidoMs(order?.scheduled_for))
  if (!ref) return true
  return Date.now() - ref <= horas * 3600 * 1000
}

// ── Controle dos avisos de pedido no WhatsApp ────────────────────────────
// Cada aviso (pedido recebido, pagamento confirmado, em preparo, pronto...)
// sai no máximo UMA vez por pedido — registrado no banco, vale mesmo depois
// de reiniciar o servidor. Antes o mesmo pedido podia receber "Pagamento
// confirmado" duas vezes (webhook + consulta do Mercado Pago, por exemplo) e,
// logo em seguida, "Pedido recebido" e "Pedido confirmado", que só repetiam
// o que o cliente já sabia.
db.exec(`CREATE TABLE IF NOT EXISTS wa_avisos_pedido (
  tenant_id TEXT NOT NULL,
  order_id INTEGER NOT NULL,
  tipo TEXT NOT NULL,
  enviado_em INTEGER NOT NULL,
  PRIMARY KEY (tenant_id, order_id, tipo)
)`)
function avisoPedidoReservar(tid, orderId, tipo) {
  try { return db.prepare('INSERT OR IGNORE INTO wa_avisos_pedido (tenant_id, order_id, tipo, enviado_em) VALUES (?,?,?,?)').run(tid, Number(orderId), tipo, Date.now()).changes === 1 }
  catch (e) { return true }
}
function avisoPedidoLiberar(tid, orderId, tipo) {
  try { db.prepare('DELETE FROM wa_avisos_pedido WHERE tenant_id=? AND order_id=? AND tipo=?').run(tid, Number(orderId), tipo) } catch (e) {}
}
function avisoPedidoJa(tid, orderId, tipos) {
  try {
    return !!db.prepare(`SELECT 1 FROM wa_avisos_pedido WHERE tenant_id=? AND order_id=? AND tipo IN (${tipos.map(() => '?').join(',')}) LIMIT 1`).get(tid, Number(orderId), ...tipos)
  } catch (e) { return false }
}
const _AVISO_ORDEM = { analise: 1, producao: 2, pronto: 3, saiu: 4, entregue: 5, finalizado: 6 }
// Devolve o motivo para NÃO mandar o aviso desse status (ou '' se pode mandar).
function avisoStatusRedundante(tid, orderId, status) {
  if (avisoPedidoJa(tid, orderId, ['st_' + status])) return 'já enviado'
  if (status === 'analise' && avisoPedidoJa(tid, orderId, ['recebido', 'pix_cobranca', 'pagamento_confirmado']))
    return 'o cliente já recebeu a confirmação do pedido'
  if (status === 'producao' && avisoPedidoJa(tid, orderId, ['pagamento_confirmado']))
    return 'o aviso de pagamento já disse que o pedido entrou em preparo'
  const r = _AVISO_ORDEM[status]
  if (r) {
    const maiores = Object.keys(_AVISO_ORDEM).filter(k => _AVISO_ORDEM[k] > r).map(k => 'st_' + k)
    if (maiores.length && avisoPedidoJa(tid, orderId, maiores)) return 'um status mais adiantado já foi avisado'
  }
  return ''
}
// Mudanças de status em sequência rápida (ex.: aceitar e já marcar "pronto")
// viram UMA mensagem só: espera alguns segundos e manda só o status em que o
// pedido parou. Ajuste: WA_STATUS_JANELA_SEG (padrão 20).
const _avisoStatusTimers = new Map()
function agendarAvisoStatus(tid, orderId, status, enviar) {
  const k = `${tid}:${orderId}`
  const ant = _avisoStatusTimers.get(k)
  if (ant) { clearTimeout(ant.timer); log('🔕', `[wa] aviso "${ant.status}" do pedido ${orderId} trocado por "${status}" (mudou rápido)`) }
  const seg = Math.max(0, parseInt(process.env.WA_STATUS_JANELA_SEG || '20', 10) || 0)
  const timer = setTimeout(async () => {
    _avisoStatusTimers.delete(k)
    try {
      const atual = db.prepare('SELECT status FROM orders WHERE id=? AND tenant_id=?').get(orderId, tid)
      if (!atual || atual.status !== status) return
      const motivo = avisoStatusRedundante(tid, orderId, status)
      if (motivo) { log('🔕', `[wa] aviso "${status}" do pedido ${orderId} não enviado: ${motivo}`); return }
      if (!avisoPedidoReservar(tid, orderId, 'st_' + status)) return
      const ok = await enviar()
      if (!ok) avisoPedidoLiberar(tid, orderId, 'st_' + status)
    } catch (e) { avisoPedidoLiberar(tid, orderId, 'st_' + status); log('❌', `[wa] aviso de status falhou #${orderId}:`, e.message) }
  }, seg * 1000)
  _avisoStatusTimers.set(k, { timer, status })
}

function pedidoOnlineAguardandoPagamento(order) {
  const status = String(order?.status || '').toLowerCase()
  const pag = String(order?.pag || '').toLowerCase()
  return status === 'aguardando_cartao'
    || (status === 'aguardando_pix' && pag !== 'pix_manual')
}

function atribuirOrderNumSeNecessario(tid, orderId) {
  if (!tid || !orderId) return null
  const txFn = db.transaction((tenantId, id) => {
    const atual = db.prepare('SELECT id, order_num FROM orders WHERE id=? AND tenant_id=?').get(id, tenantId)
    if (!atual) return null
    if (atual.order_num) {
      db.prepare('UPDATE order_chat_threads SET order_num=?, updated_at=datetime(\'now\') WHERE order_id=? AND tenant_id=?')
        .run(atual.order_num, id, tenantId)
      return Number(atual.order_num)
    }
    const next = proximoOrderNum(tenantId)
    db.prepare('UPDATE orders SET order_num=? WHERE id=? AND tenant_id=? AND order_num IS NULL').run(next, id, tenantId)
    db.prepare('UPDATE order_chat_threads SET order_num=?, updated_at=datetime(\'now\') WHERE order_id=? AND tenant_id=?')
      .run(next, id, tenantId)
    return next
  })
  return txFn(tid, orderId)
}

function numeroPedidoComOffset(order, offset = 0) {
  if (order?.order_num) return Number(order.order_num)
  const id = Number(order?.id || 0)
  const off = Number(offset || 0)
  return id > off ? Math.max(1, id - off) : id
}

function numeroPedidoPad(order, offset = 0) {
  const num = numeroPedidoComOffset(order, offset)
  return num ? String(num).padStart(3, '0') : ''
}

function numeroPedidoServidor(tid, order) {
  const cfg = db.prepare("SELECT order_num_offset FROM store_config WHERE tenant_id=?").get(tid)
  return numeroPedidoComOffset(order, cfg?.order_num_offset)
}

function numeroPedidoChat(order, opts = {}) {
  if (!order) return ''
  if (order.order_num) return Number(order.order_num)
  if (opts.fallback && !pedidoOnlineAguardandoPagamento(order)) {
    return numeroPedidoServidor(order.tenant_id, order)
  }
  return ''
}

function registrarMovimentoFinalizacaoAuto(tid, order) {
  if (!tid || !order) return
  if (_pedidoEhTaxaAdm(tid, order.id)) return // taxa administrativa: não entra no caixa
  const num = numeroPedidoServidor(tid, order)
  // Só vale lançamento feito depois que ESTE pedido foi criado: a numeração
  // recomeça todo dia e um "Pedido #3" de outro dia fazia pular o lançamento.
  const existe = db.prepare(
    "SELECT id FROM movimentos WHERE tenant_id=? AND tipo='entrada' AND description LIKE ? AND datetime(created_at) >= datetime(?, '-1 minute') LIMIT 1"
  ).get(tid, `Pedido #${num} %`, order.created_at || '1970-01-01')
  if (existe) return
  const total = (parseFloat(order.total || 0) || 0) + (parseFloat(order.taxa || 0) || 0)
  const time = new Date().toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'America/Fortaleza'
  })
  db.prepare(
    "INSERT INTO movimentos (tenant_id,description,tipo,val,pag,time) VALUES (?,?,?,?,?,?)"
  ).run(tid, `Pedido #${num} - ${order.client || 'Cliente'}`, 'entrada', total, order.pag || 'PIX', time)
}

let _saiuDiagFeito = false
function finalizarPedidosSaiuAntigos() {
  try {
    if (!HAS_ORDERS_UPDATED_AT) return
    // datetime() devolve NULL para data vazia ou em formato estranho: aí vale a
    // data de criação (antes, updated_at = '' deixava o pedido preso para sempre).
    // Também finaliza o que foi FEITO há mais de 12h, mesmo que o horário de
    // saída esteja recente ou estranho (rede de segurança).
    const rows = db.prepare(
      `SELECT * FROM orders
       WHERE status='saiu'
       AND (COALESCE(datetime(updated_at), datetime(created_at)) < datetime('now','-8 hours')
            OR datetime(created_at) < datetime('now','-12 hours'))`
    ).all()
    // Diagnóstico (uma vez por início do servidor): pedidos em "saiu" que não
    // venceram — mostra os horários gravados dos mais antigos.
    if (!_saiuDiagFeito) {
      _saiuDiagFeito = true
      try {
        const tot = db.prepare("SELECT COUNT(*) AS n FROM orders WHERE status='saiu'").get().n
        const amostra = db.prepare(`SELECT id, tenant_id, created_at, updated_at, time FROM orders WHERE status='saiu' ORDER BY id ASC LIMIT 3`).all()
        log('🔎', `[CLEANUP saiu] diagnóstico: ${tot} pedido(s) em "saiu", ${rows.length} passaram do prazo. Agora (UTC): ${db.prepare("SELECT datetime('now') AS d").get().d}. Mais antigos: ${JSON.stringify(amostra)}`)
      } catch (e) { log('⚠️', '[CLEANUP saiu] diagnóstico falhou:', e.message) }
    }
    if (!rows.length) return

    // Um pedido por vez: se um der erro, os outros finalizam normalmente
    // (antes era tudo num bloco só, e um único pedido com problema travava todos).
    const finalizados = []
    for (const order of rows) {
      try {
        try { registrarMovimentoFinalizacaoAuto(order.tenant_id, order) }
        catch (e) { log('⚠️', `[CLEANUP saiu] pedido ${order.id}: não lançou no caixa (${e.message})`) }
        const r = db.prepare(
          "UPDATE orders SET status='finalizado', updated_at=datetime('now') WHERE id=? AND tenant_id=? AND status='saiu'"
        ).run(order.id, order.tenant_id)
        if (!r.changes) continue
        try {
          registrarStatusPedido(order.tenant_id, order.id, 'saiu', 'finalizado', {
            actor_type: 'system',
            actor_name: 'Auto finalizacao',
            origem: 'auto-finalizar-saiu',
            note: 'Pedido auto-finalizado apos 8h em saiu pra entrega'
          })
        } catch (e) { log('⚠️', `[CLEANUP saiu] pedido ${order.id}: histórico não registrado (${e.message})`) }
        finalizados.push(order)
      } catch (e) { log('⚠️', `[CLEANUP saiu] pedido ${order.id} (${order.tenant_id}) não finalizou: ${e.message}`) }
    }
    if (!finalizados.length) return

    log('🧹', `[CLEANUP] ${finalizados.length} pedido(s) em "saiu pra entrega" há >8h foram auto-finalizados`)
    marcarDirty()
    for (const order of finalizados) {
      sseBroadcast(`orders-rt:${order.tenant_id}`, 'orders:UPDATE', {
        id: order.id,
        tenant_id: order.tenant_id,
        status: 'finalizado'
      })
    }
  } catch(e) { log('⚠️','[CLEANUP saiu] erro:', e.message) }
}

// Loja com Pix manual que está pagando os 7% pelo QR Code da plataforma: o
// comprovante sai no nome da plataforma, não da loja. Para o cliente não
// precisar mandar comprovante, a loja avisa no WhatsApp que o pagamento foi
// confirmado. Só para loja manual (conta própria não precisa) e só para
// cliente que conversa com a loja pelo WhatsApp (regra anti-ban do sistema).
function avisarRepasseConfirmado() {
  try {
    const rows = db.prepare(`SELECT id, tenant_id, order_id, valor FROM pagamentos_pix
      WHERE status='aprovado' AND COALESCE(via_plataforma,0)=1 AND COALESCE(wa_repasse_ok,0)=0
      AND created_at >= datetime('now','-1 day') LIMIT 20`).all()
    for (const p of rows) {
      const marcar = v => db.prepare('UPDATE pagamentos_pix SET wa_repasse_ok=? WHERE id=?').run(v, p.id)
      const manual = typeof handleRoutes.cobrancaPctManualTenant === 'function' && handleRoutes.cobrancaPctManualTenant(db, p.tenant_id, MP_TOKEN)
      const ord = p.order_id ? db.prepare('SELECT * FROM orders WHERE id=? AND tenant_id=?').get(p.order_id, p.tenant_id) : null
      if (!manual || !ord || !ord.phone) { marcar(2); continue }
      if (parseInt(ord.wa_track || 0) !== 1) { marcar(2); log('🔕', `[anti-ban] Pagamento confirmado (repasse) não enviado: pedido #${ord.id} sem conversa no WhatsApp`); continue }
      marcar(1) // marca antes de enviar: nunca manda duas vezes
      const cfg = db.prepare('SELECT evo_instance, store_name FROM store_config WHERE tenant_id=?').get(p.tenant_id)
      const loja = cfg?.store_name || db.prepare('SELECT nome FROM tenants WHERE id=?').get(p.tenant_id)?.nome || ''
      const nome = String(ord.client || '').trim().split(' ')[0]
      const num = numeroPedidoServidor(p.tenant_id, ord)
      const valor = (parseFloat(p.valor) || 0).toFixed(2).replace('.', ',')
      const msg = `✅ *Pagamento confirmado!*\n\n${nome ? 'Olá, *' + nome + '*! ' : ''}Recebemos o seu Pix de *R$ ${valor}*${num ? ' do pedido *#' + num + '*' : ''}.\n\nNão precisa enviar comprovante. Seu pedido já está sendo preparado. 😊${loja ? '\n\n_' + loja + '_' : ''}`
      const inst = _waInstanceFor(p.tenant_id, cfg)
      sendWA(ord.phone, msg, inst, _autoDelayMs()).then(r => {
        if (r?.ok) log('📤', `[REPASSE] Pagamento confirmado enviado → ${ord.phone} pedido #${num || ord.id}`)
        else log('⚠️', `[REPASSE] Pagamento confirmado não enviado → ${ord.phone}`)
      }).catch(e => log('⚠️', '[REPASSE] aviso falhou:', e.message))
    }
  } catch (e) { if (!/no such column/.test(e.message)) log('⚠️', '[REPASSE] aviso:', e.message) }
}
setInterval(avisarRepasseConfirmado, 20 * 1000)

setTimeout(finalizarPedidosSaiuAntigos, 15 * 1000)
setInterval(finalizarPedidosSaiuAntigos, 5 * 60 * 1000)

// Cleanup de pedidos em 'entregue' abandonados — finaliza automaticamente após 6 horas.
// Motivo: o novo fluxo de delivery (saiu → entregue → finalizado) exige clique em "Finalizar"
// pelo gestor. Se o gestor esquece, pedidos acumulam no kanban. Após 6h sem ação, assumimos
// que já foi de fato finalizado e limpamos automaticamente.
// Roda a cada 30 min.
// Cleanup de pedidos em 'entregue' abandonados — finaliza automaticamente após 6 horas.
// APENAS para tenants de segmento 'restaurante'. No açougue, pedidos em 'entregue' são
// legítimos — ficam na coluna esperando o gestor clicar em "Finalizar" para registrar o
// movimento financeiro. Não devemos limpar automaticamente.
// Motivo: o novo fluxo de delivery (saiu → entregue → finalizado) exige clique em "Finalizar"
// pelo gestor. Se o gestor esquece, pedidos acumulam no kanban. Após 6h sem ação, assumimos
// que já foi de fato finalizado e limpamos automaticamente (só restaurante).
// Roda a cada 30 min.
setInterval(() => {
  try {
    const rows = db.prepare(
      `SELECT o.id, o.tenant_id FROM orders o
       JOIN tenants t ON t.id = o.tenant_id
       WHERE o.status='entregue'
       AND o.created_at < datetime('now','-6 hours')
       AND COALESCE(t.segmento, 'restaurante') != 'acougue'`
    ).all()
    if (rows.length) {
      const ids = rows.map(r => r.id)
      const placeholders = ids.map(() => '?').join(',')
      db.prepare(
        `UPDATE orders SET status='finalizado' WHERE id IN (${placeholders})`
      ).run(...ids)
      log('🧹', `[CLEANUP] ${rows.length} pedido(s) restaurante em "entregue" há >6h foram auto-finalizados`)
      marcarDirty()
      const byTenant = new Map()
      for (const r of rows) {
        if (!byTenant.has(r.tenant_id)) byTenant.set(r.tenant_id, [])
        byTenant.get(r.tenant_id).push(r.id)
      }
      for (const [tid, ids] of byTenant) {
        for (const id of ids) {
          sseBroadcast(`orders-rt:${tid}`, 'orders:UPDATE', { id, status: 'finalizado' })
        }
      }
    }
  } catch(e) { log('⚠️','[CLEANUP entregue] erro:', e.message) }
}, 30 * 60 * 1000)

// ════════════════════════════════════════════════════════
// SSE — Server-Sent Events
// ════════════════════════════════════════════════════════
const sseClients = new Map()

function sseSubscribe(channel, res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no',
    'Access-Control-Allow-Origin': '*',
  })
  res.write(': connected\n\n')
  if (!sseClients.has(channel)) sseClients.set(channel, new Set())
  const set = sseClients.get(channel)
  set.add(res)
  const ka = setInterval(() => { try { res.write(': ping\n\n') } catch { clearInterval(ka) } }, 25000)
  res.on('close', () => { clearInterval(ka); set.delete(res); if (set.size === 0) sseClients.delete(channel) })
}

function sseBroadcast(channel, event, data) {
  const clients = sseClients.get(channel)
  if (!clients?.size) return
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
  for (const r of clients) { try { r.write(msg) } catch { clients.delete(r) } }
}

const TABLE_CHANNELS = {
  orders:           (tid) => [`orders-rt:${tid}`],
  mesas:            (tid) => [`mesas-rt:${tid}`],
  store_config:     (tid) => [`store-config-rt:${tid}`],
  menu_items:       (tid) => [`menu-rt:${tid}`],
  categories:       (tid) => [`cats-rt:${tid}`, `menu-rt:${tid}`],
  garcons:          (tid) => [`orders-rt:${tid}`],
  saques:           (tid) => [`saques-rt:${tid}`, `saques-admin`],
  customers:        (tid) => [`customers-rt:${tid}`],
  estoque:          (tid) => [`estoque-rt:${tid}`],
  estoque_receitas: (tid) => [`estoque-rt:${tid}`],
  estoque_movimentos:(tid) => [`estoque-rt:${tid}`],
  addons_esgotados: (tid) => [`menu-rt:${tid}`],
  entregadores:     (tid) => [`entregas-rt:${tid}`],
  entregas:         (tid) => [`entregas-rt:${tid}`],
  rotas_entrega:    (tid) => [`entregas-rt:${tid}`],
  entregador_locations:(tid) => [`entregas-rt:${tid}`],
  entrega_mensagens:(tid) => [`entregas-rt:${tid}`],
}
const GARCOM_PREFIXES = ['garcom-mesas-', 'garcom-orders-']

// Avisa as telas do gestor da loja que algo foi salvo (ver createServer).
// Ignora rotas que gravam o tempo todo e não mudam nada que o gestor veja
// (impressão, localização do entregador, rádio, sinais de vida).
const _GESTOR_SYNC_IGNORAR = /^\/(sse\/|api\/print-queue|api\/print\b|api\/printers|api\/entregador\/localizacao|api\/radio|api\/rastreio-wa|api\/ia-|api\/evo|api\/gestor-login|api\/gestor-logout|api\/garcom-login|api\/entregador-login|api\/finance)/
function _gestorSyncAvisar(tid, url, origem) {
  try {
    if (!tid || tid === 'global') return
    const canal = `gestor-sync:${tid}`
    if (!sseClients.get(canal)?.size) return
    const caminho = String(url || '').split('?')[0]
    if (_GESTOR_SYNC_IGNORAR.test(caminho)) return
    sseBroadcast(canal, 'mudou', { p: caminho, o: origem || '' })
  } catch (_) {}
}

function emit(tenantId, table, record, type) {
  const tid = tenantId || record?.tenant_id
  if (!tid || tid === 'global') return
  const event = `${table}:${type}`
  for (const ch of (TABLE_CHANNELS[table]?.(tid) || [])) sseBroadcast(ch, event, record)
  if (table === 'orders' || table === 'mesas') {
    for (const [ch] of sseClients) {
      if (ch.endsWith(`:${tid}`)) {
        for (const prefix of GARCOM_PREFIXES) {
          if (ch.startsWith(prefix)) { sseBroadcast(ch, event, record); break }
        }
      }
    }
  }
}

// ════════════════════════════════════════════════════════
// REST ENGINE
// ════════════════════════════════════════════════════════
const BRASILIA_TZ = 'America/Sao_Paulo'
let _resetDiarioPedidosTimer = null

function brasiliaParts(date = new Date()) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: BRASILIA_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
  const out = {}
  for (const part of fmt.formatToParts(date)) {
    if (part.type !== 'literal') out[part.type] = part.value
  }
  if (out.hour === '24') out.hour = '00'
  return out
}

function brasiliaDateString(date = new Date()) {
  const p = brasiliaParts(date)
  return `${p.year}-${p.month}-${p.day}`
}

// Loja permite agendamento quando fechada? Padrão sim (config não existe
// ainda pra quem nunca mexeu nisso — não pode quebrar quem já confiava
// que dava pra deixar pedido agendado antes desse toggle existir).
function _permiteAgendamentoServer(tenantId) {
  try {
    const cfg = db.prepare('SELECT permitir_agendamento FROM store_config WHERE tenant_id=?').get(tenantId)
    if (!cfg || cfg.permitir_agendamento === null || cfg.permitir_agendamento === undefined) return true
    return !!cfg.permitir_agendamento
  } catch(e) { return true }
}

// ── Loja aberta? (validação SERVER-SIDE) ──────────────────────────────────
// Porte fiel da lógica de cardapio-core.js (isLojaAberta / _horarioAbertoNoMinuto
// / _horaParaMinutos etc). Antes, "loja fechada" só era checado no JS do
// cardápio (client-side) — ou seja, dava pra criar pedido com a loja fechada
// bastando chamar POST /api/orders direto (sem passar pela tela). Agora o
// próprio backend recusa o pedido nesse caso, igual já faz com bairro
// bloqueado / delivery pausado logo abaixo.
function _storeOpenAtivoServer(store_open) {
  if (store_open === false || store_open === 0) return false
  if (typeof store_open === 'string') {
    const v = store_open.trim().toLowerCase()
    if (v === 'false' || v === '0' || v === 'fechado') return false
  }
  return true
}
function _horarioAtivoServer(cfg) {
  if (!cfg) return false
  if (cfg.ativo === true || cfg.ativo === 1) return true
  if (typeof cfg.ativo === 'string') {
    const v = cfg.ativo.trim().toLowerCase()
    return v === 'true' || v === '1' || v === 'sim'
  }
  return false
}
function _horaParaMinutosServer(valor) {
  const raw = String(valor || '').trim().toLowerCase().replace(/\s+/g, '')
  const match = raw.match(/^(\d{1,2})(?:(?::|h)(\d{1,2}))?h?$/)
  if (!match) return null
  const h = parseInt(match[1], 10)
  const m = match[2] === undefined ? 0 : parseInt(match[2], 10)
  if (h === 24 && m === 0) return 1440
  if (h < 0 || h > 23 || m < 0 || m > 59) return null
  return h * 60 + m
}
function _janelasDiaServer(cfg) {
  if (!cfg) return []
  if (Array.isArray(cfg.janelas) && cfg.janelas.length) return cfg.janelas
  if (cfg.abertura || cfg.fechamento) return [{ abertura: cfg.abertura, fechamento: cfg.fechamento }]
  return []
}
function _horarioAbertoNoMinutoServer(cfg, minutoAtual, usandoDiaAnterior) {
  if (!_horarioAtivoServer(cfg)) return false
  const janelas = _janelasDiaServer(cfg)
  if (!janelas.length) return false
  return janelas.some(j => {
    const abertura = _horaParaMinutosServer(j.abertura) ?? 0
    const fechamento = _horaParaMinutosServer(j.fechamento) ?? 1439
    if (abertura === fechamento) return true
    if (fechamento > abertura) return !usandoDiaAnterior && minutoAtual >= abertura && minutoAtual < fechamento
    return usandoDiaAnterior ? minutoAtual < fechamento : minutoAtual >= abertura
  })
}
// Retorna { aberto, motivo } — motivo só preenchido quando aberto=false, pra
// devolver uma mensagem clara no erro 503.
// Decide se uma modalidade ('delivery' ou 'retirada') está pausada agora,
// considerando: (a) se a pausa foi configurada pra incluir essa modalidade
// (padrão: só delivery, pra manter compatível com configs antigas que só
// tinham o campo delivery_pausado sem escolher modalidade), e (b) se ainda
// não passou do prazo, quando um prazo foi definido — sem prazo, fica
// pausado até o gestor desmarcar manualmente.
// Não escreve nada de volta no banco quando expira: é sempre calculado na
// hora, então nunca fica "preso" pausado por engano.
function deliveryPausaAtiva(feeConfig, modalidade) {
  if (!feeConfig?.delivery_pausado) return false
  const modalidades = Array.isArray(feeConfig.delivery_pausado_modalidades) && feeConfig.delivery_pausado_modalidades.length
    ? feeConfig.delivery_pausado_modalidades
    : ['delivery']
  if (!modalidades.includes(modalidade)) return false
  if (feeConfig.delivery_pausado_ate) {
    const expira = new Date(feeConfig.delivery_pausado_ate)
    if (!isNaN(expira) && expira <= new Date()) return false
  }
  return true
}

// ── Agendamento com horário escolhido pelo cliente ─────────────────────
// agendamento_config = { escolher_horario, dias, antecedencia, intervalo }
//   escolher_horario: cliente escolhe dia e hora no carrinho (padrão: desligado)
//   dias: até quantos dias à frente (0 = só hoje)
//   antecedencia: minutos mínimos entre agora e o horário escolhido
//   intervalo: de quantos em quantos minutos aparecem os horários
function _agendamentoConfigServer(tenantId) {
  const pad = { escolher_horario: false, dias: 2, antecedencia: 60, intervalo: 30 }
  try {
    const row = db.prepare('SELECT agendamento_config FROM store_config WHERE tenant_id=?').get(tenantId)
    const c = row?.agendamento_config ? JSON.parse(row.agendamento_config) : {}
    return {
      escolher_horario: c.escolher_horario === true || c.escolher_horario === 1,
      dias: Number.isFinite(+c.dias) ? Math.max(0, Math.min(30, Math.round(+c.dias))) : pad.dias,
      antecedencia: Number.isFinite(+c.antecedencia) ? Math.max(0, Math.round(+c.antecedencia)) : pad.antecedencia,
      intervalo: [15, 30, 60].includes(+c.intervalo) ? +c.intervalo : pad.intervalo,
    }
  } catch (e) { return pad }
}

// ── Recesso (fechamento programado) ────────────────────────────────────
// recesso_config = { ativo, inicio, fim, msg, agendar }
//   inicio / fim: 'AAAA-MM-DD' em Brasília, os dois dias fechados
//   msg: recado opcional da loja para o cliente
//   agendar: aceita, até o fim do recesso, pedido agendado para depois da volta
// A loja fecha e reabre sozinha pelas datas; nada é regravado no banco.
// Janela que começou no dia anterior ao recesso e passa da meia-noite segue
// aberta até o horário dela. Mesma regra em cardapio-core.js (_recesso...).
const _RE_YMD = /^\d{4}-\d{2}-\d{2}$/
function _recessoLer(raw) {
  let c = raw
  if (typeof c === 'string') { try { c = JSON.parse(c) } catch (e) { c = null } }
  if (!c || typeof c !== 'object' || !(c.ativo === true || c.ativo === 1)) return null
  if (!_RE_YMD.test(c.inicio || '') || !_RE_YMD.test(c.fim || '') || c.fim < c.inicio) return null
  return { inicio: c.inicio, fim: c.fim, msg: String(c.msg || '').trim().slice(0, 200), agendar: c.agendar === true || c.agendar === 1 }
}
function _recessoServer(tenantId) {
  try { return _recessoLer(db.prepare('SELECT recesso_config FROM store_config WHERE tenant_id=?').get(tenantId)?.recesso_config) } catch (e) { return null }
}
// Dia em que não dá para agendar: o recesso e, se a loja não liberou, depois dele
const _recessoBarraDia = (rec, ymd, hoje) => _diaNoRecesso(rec, ymd) || (!!rec && !rec.agendar && hoje <= rec.fim && ymd > rec.fim)
const _diaNoRecesso = (rec, ymd) => !!rec && ymd >= rec.inicio && ymd <= rec.fim
const _ymdBrasilia = (d = new Date()) => { const p = brasiliaParts(d); return `${p.year}-${p.month}-${p.day}` }
const _ymdMais = (ymd, n) => new Date(Date.parse(ymd + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10)
const _ymdCurto = ymd => ymd.slice(8, 10) + '/' + ymd.slice(5, 7)
// Primeiro dia que a loja abre depois do recesso: "segunda, 04/01, às 18:00"
function _recessoVolta(rec, horarios) {
  const dias = ['dom','seg','ter','qua','qui','sex','sab']
  const nomes = ['domingo','segunda','terça','quarta','quinta','sexta','sábado']
  const temH = horarios && Object.keys(horarios).length
  for (let i = 1; i <= 7; i++) {
    const ymd = _ymdMais(rec.fim, i), dow = new Date(ymd + 'T12:00:00Z').getUTCDay()
    if (!temH) return `${nomes[dow]}, ${_ymdCurto(ymd)}`
    const dc = horarios[dias[dow]]
    if (!_horarioAtivoServer(dc)) continue
    const abre = _janelasDiaServer(dc).map(j => _horaParaMinutosServer(j.abertura)).filter(m => m !== null).sort((a, b) => a - b)[0]
    if (abre === undefined) continue
    return `${nomes[dow]}, ${_ymdCurto(ymd)}, às ${String(Math.floor(abre / 60)).padStart(2, '0')}:${String(abre % 60).padStart(2, '0')}`
  }
  return ''
}
// "Estamos de recesso até 03/01. Voltamos segunda, 04/01, às 18:00."
function _recessoTexto(rec, horarios) {
  const volta = _recessoVolta(rec, horarios)
  return (rec.inicio === rec.fim ? `Hoje, ${_ymdCurto(rec.fim)}, não vamos abrir.` : `Estamos de recesso até ${_ymdCurto(rec.fim)}.`)
    + (volta ? ` Voltamos ${volta}.` : '') + (rec.msg ? ` ${rec.msg}` : '')
}

// Confere se o horário escolhido cai dentro do funcionamento da loja e do
// limite de dias. A antecedência mínima fica só no cardápio (que já nem
// mostra horário perto demais); aqui só barra horário que já passou, pra
// não recusar pedido legítimo por diferença de relógio do celular.
function _validarHorarioAgendado(tenantId, iso, agCfg) {
  const d = new Date(iso)
  if (isNaN(d.getTime())) return { ok: false, motivo: 'Horário de agendamento inválido.' }
  if (d.getTime() < Date.now() - 10 * 60 * 1000) return { ok: false, motivo: 'Esse horário já passou. Escolha outro horário.' }
  const pd = brasiliaParts(d), ph = brasiliaParts(new Date())
  const diaAg = Date.UTC(+pd.year, +pd.month - 1, +pd.day)
  const diaHoje = Date.UTC(+ph.year, +ph.month - 1, +ph.day)
  // Durante o recesso (com agendamento liberado) o limite de dias conta da volta
  const rec = _recessoServer(tenantId), hojeYmd = _ymdBrasilia(), agYmd = _ymdBrasilia(d)
  const limite = rec && rec.agendar && _diaNoRecesso(rec, hojeYmd)
    ? Math.round((Date.parse(rec.fim) - diaHoje) / 86400000) + Math.max(1, agCfg.dias) : agCfg.dias
  if (Math.round((diaAg - diaHoje) / 86400000) > limite) {
    return { ok: false, motivo: 'Esse dia passa do limite de agendamento. Escolha um dia mais próximo.' }
  }
  try {
    const cfg = db.prepare('SELECT horarios_config FROM store_config WHERE tenant_id=?').get(tenantId)
    const horarios = cfg?.horarios_config ? JSON.parse(cfg.horarios_config) : null
    if (!_diaNoRecesso(rec, agYmd) && _recessoBarraDia(rec, agYmd, hojeYmd)) return { ok: false, motivo: `A loja estará de recesso de ${_ymdCurto(rec.inicio)} a ${_ymdCurto(rec.fim)} e ainda não aceita agendamento para depois da volta.` }
    const recDia = _diaNoRecesso(rec, agYmd), recOntem = _diaNoRecesso(rec, _ymdMais(agYmd, -1))
    const foraRecesso = { ok: false, motivo: rec ? `A loja estará de recesso nesse dia (${_ymdCurto(rec.inicio)} a ${_ymdCurto(rec.fim)}). Escolha outro dia.` : '' }
    if (!horarios || !Object.keys(horarios).length) return recDia ? foraRecesso : { ok: true }
    const dias = ['dom','seg','ter','qua','qui','sex','sab']
    const idx = new Date(diaAg).getUTCDay()
    const minuto = (+pd.hour) * 60 + (+pd.minute)
    const aberto = (!recDia && _horarioAbertoNoMinutoServer(horarios[dias[idx]], minuto, false))
                || (!recOntem && _horarioAbertoNoMinutoServer(horarios[dias[(idx + 6) % 7]], minuto, true))
    if (!aberto && recDia) return foraRecesso
    if (!aberto) return { ok: false, motivo: 'A loja estará fechada nesse horário. Escolha outro horário.' }
  } catch (e) { log('⚠️', 'validar horário agendado:', e.message) }
  return { ok: true }
}

function isLojaAbertaServer(tenantId) {
  try {
    const cfg = db.prepare('SELECT store_open, horarios_config, recesso_config FROM store_config WHERE tenant_id=?').get(tenantId)
    if (!cfg) return { aberto: true } // sem config cadastrada — não bloqueia (comportamento anterior)
    let horarios = null
    try { horarios = cfg.horarios_config ? JSON.parse(cfg.horarios_config) : null } catch(e) { horarios = null }
    const rec = _recessoLer(cfg.recesso_config), hojeYmd = _ymdBrasilia()
    const recHoje = _diaNoRecesso(rec, hojeYmd), recOntem = _diaNoRecesso(rec, _ymdMais(hojeYmd, -1))
    const fechadaRecesso = () => ({ aberto: false, motivo: _recessoTexto(rec, horarios), recesso: rec })
    if (!_storeOpenAtivoServer(cfg.store_open)) return recHoje ? fechadaRecesso() : { aberto: false, motivo: 'Loja fechada no momento.' }
    if (!horarios || !Object.keys(horarios).length) return recHoje ? fechadaRecesso() : { aberto: true } // sem horário configurado — só respeita o toggle manual
    const agora = new Date(new Date().toLocaleString('en-US', { timeZone: BRASILIA_TZ }))
    const dias = ['dom','seg','ter','qua','qui','sex','sab']
    const idxHoje = agora.getDay()
    const minutoAtual = agora.getHours() * 60 + agora.getMinutes()
    const abertoHoje  = !recHoje && _horarioAbertoNoMinutoServer(horarios[dias[idxHoje]], minutoAtual, false)
    const abertoOntem = !recOntem && _horarioAbertoNoMinutoServer(horarios[dias[(idxHoje + 6) % 7]], minutoAtual, true)
    if (abertoHoje || abertoOntem) return { aberto: true }
    if (recHoje) return fechadaRecesso()
    return { aberto: false, motivo: 'Loja fechada no momento — fora do horário de funcionamento.' }
  } catch(e) {
    log('⚠️', 'isLojaAbertaServer erro:', e.message)
    return { aberto: true } // falha na checagem não deve travar pedidos legítimos
  }
}

function msUntilNextBrasiliaMidnight(now = new Date()) {
  const p = brasiliaParts(now)
  let targetUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day) + 1, 3, 0, 5)
  while (targetUtc <= now.getTime()) targetUtc += 24 * 60 * 60 * 1000
  return Math.max(1000, targetUtc - now.getTime())
}

function executarResetDiarioPedidos(opts = {}) {
  const hoje = brasiliaDateString()
  let tenants = db.prepare(`
    SELECT tenant_id
      FROM store_config
     WHERE COALESCE(order_auto_reset_daily,0)=1
       AND COALESCE(order_auto_reset_last_date,'')<>?
  `).all(hoje)
  if (!tenants.length) return 0
  // Servidor reiniciado no meio do dia sem o reset de hoje registrado: se a
  // loja já teve pedido hoje, NÃO zera agora (os próximos pedidos repetiriam
  // os números de hoje). Só marca o dia como feito; zera na próxima meia-noite.
  if (opts.inicializacao) {
    const p = brasiliaParts()
    const meiaNoiteUtc = new Date(Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), 3, 0, 0)).toISOString().slice(0, 19).replace('T', ' ')
    const marcar = db.prepare('UPDATE store_config SET order_auto_reset_last_date=? WHERE tenant_id=?')
    tenants = tenants.filter(r => {
      const teve = db.prepare('SELECT 1 FROM orders WHERE tenant_id=? AND created_at>=? AND order_num IS NOT NULL LIMIT 1').get(r.tenant_id, meiaNoiteUtc)
      if (teve) { marcar.run(hoje, r.tenant_id); log('INFO', `Reset diario adiado para a proxima meia-noite (loja ja teve pedido hoje): ${r.tenant_id}`) }
      return !teve
    })
    if (!tenants.length) { marcarDirty(); return 0 }
  }

  const offset = db.prepare('SELECT COALESCE(MAX(id),0) as max_id FROM orders').get()?.max_id || 0
  const updateCfg = db.prepare(`
    UPDATE store_config
       SET order_num_offset=?,
           order_auto_reset_last_date=?
     WHERE tenant_id=?
  `)

  db.transaction(() => {
    for (const row of tenants) { updateCfg.run(offset, hoje, row.tenant_id); zerarOrderNumContador(row.tenant_id) }
  })()

  marcarDirty()
  for (const row of tenants) {
    const payload = {
      tenant_id: row.tenant_id,
      order_num_offset: offset,
      order_auto_reset_daily: true,
      order_auto_reset_last_date: hoje,
    }
    sseBroadcast(`store-config-rt:${row.tenant_id}`, 'store_config:UPDATE', payload)
    sseBroadcast(`orders-rt:${row.tenant_id}`, 'store_config:UPDATE', payload)
  }
  log('INFO', `Reset diario de pedidos executado para ${tenants.length} tenant(s); offset=${offset}`)
  return tenants.length
}

function agendarResetDiarioPedidos() {
  if (_resetDiarioPedidosTimer) clearTimeout(_resetDiarioPedidosTimer)
  const ms = msUntilNextBrasiliaMidnight()
  _resetDiarioPedidosTimer = setTimeout(() => {
    try {
      executarResetDiarioPedidos()
    } catch (e) {
      log('WARN', 'Reset diario de pedidos falhou:', e.message)
    } finally {
      agendarResetDiarioPedidos()
    }
  }, ms)
}

try {
  const n = executarResetDiarioPedidos({ inicializacao: true })
  if (n > 0) log('INFO', `Reset diario pendente aplicado na inicializacao: ${n} tenant(s)`)
} catch (e) {
  log('WARN', 'Reset diario na inicializacao falhou:', e.message)
}
agendarResetDiarioPedidos()

const TABLE_COLS = {
  tenants:      ['id','nome','plano','ativo','slug','segmento','expires_at','updated_at','created_at','valor_mensalidade','valor_mensalidade_expira_em','telefone_cobranca','cobranca_pct','taxa_pix_cliente','aviso_pct','aviso_pct_status','aviso_pct_em','aviso_pct_nome','voz_ativo','tv_ativo','tv_limite','ia_teste_ate','carteira_zerada_em','tablet_ativo','tablet_valor'],
  sys_users:    ['id','tenant_id','nome','email','senha_hash','role','ativo','ultimo_acesso','created_at'],
  store_config: ['id','tenant_id','store_open','caixa_open','delivery_fee_config','fid_config','evo_automacoes','evo_aniv_last','wa_server_url','sidebar_state','evo_instance','store_name','store_descricao','store_logo_url','store_banner_url','store_banners','store_cor','store_cor_texto','store_tema','cats_carrossel','store_tempo_entrega','store_tempo_retirada','store_avaliacao','store_whatsapp','gestor_tema','ia_config','horarios_config','order_num_offset','order_auto_reset_daily','order_auto_reset_last_date','cashback_config','pedido_minimo','pedido_minimo_retirada','store_address','store_lat','store_lng','tipos_entrega','print_config','taxa_servico_pct','stamp_config','pickup_addresses','telegram_backup_config','promo_banner_ativo','promo_banner_titulo','promo_banner_destaque','promo_banner_subtitulo','promo_banner_cta_texto','promo_banner_image_url','promo_banner_selo','promo_banner_categoria','promo_banners','mostrar_indicacao_preparo','permitir_agendamento','tablet_splash_bg_url','promo_automatica','agendamento_config','ofertas_programadas','roleta_config','tablet_config','raspadinha_config','recesso_config'],
  categories:   ['id','tenant_id','name','label','type','promo','emoji','image_url','sort_order','ativo','garcom_oculto','cardapio_oculto'],
  menu_items:   ['id','tenant_id','name','description','price','price_old','price_mesa','category_id','cat','cat_key','emoji','image_url','video_url','promo','status','item_type','allow_half','max_flavors','days','ingredients','custom_groups','destaque','sort_order','hide_price','garcom_oculto','cardapio_oculto','fiscal_ncm','fiscal_cfop','fiscal_icms_origem','fiscal_icms_situacao','fiscal_cest','fiscal_unidade','fiscal_codigo_produto','fiscal_pis_situacao','fiscal_cofins_situacao','created_at','oferta_id','oferta_ate','oferta_preco','oferta_preco_original','oferta_price_old_original'],
  cupons:       ['id','tenant_id','code','type','value','min_order','uses_left','ativo','expires_at','vitrine','produto_id','produto_nome','cliente_phone','cliente_nome','origem'],
  mesas:        ['id','tenant_id','num','status','guests','opened_at','total','pag_forma','taxa_servico','clientes_json','pagamentos_json','nome','updated_at','chamado_em','chamado_tipo'],
  garcons:      ['id','tenant_id','nome','usuario','senha','ativo'],
  orders:       ['id','tenant_id','client','phone','addr','items','total','taxa','pag','pag_momento','troco','time','status','mesa_num','session_ref','garcom_id','garcom_nome','customer_id','client_request_id','order_num','wa_track','scheduled_for','canal','entrega_lat','entrega_lng','cupom_code','cupom_desc','created_at'],
  movimentos:   ['id','tenant_id','description','tipo','val','pag','time','created_at'],
  estoque:      ['id','tenant_id','name','qty','unit','min_qty','cost','fornecedor_id','updated_at'],
  estoque_receitas: ['id','tenant_id','item_id','estoque_id','qty','unit','ativo','created_at','updated_at'],
  estoque_movimentos: ['id','tenant_id','estoque_id','order_id','item_id','tipo','qty','prod_qty','saldo_antes','saldo_depois','origem','note','created_at','updated_at'],
  fidelidade:   ['id','tenant_id','name','phone','birthday','pts','max_pts','orders_count','resgates','created_at'],
  customers:    ['id','tenant_id','name','phone','addr','orders_count','total_spent','last_order_at','email','birthday','senha_hash','cashback_saldo','created_at'],
  customer_enderecos: ['id','tenant_id','customer_id','label','cep','rua','numero','bairro','complemento','referencia','is_default','created_at'],
  ratings:      ['id','tenant_id','order_id','client','phone','nota','comentario','created_at'],
  pagamentos_cartao: ['id','tenant_id','order_id','mp_payment_id','mp_external_ref','valor','status','status_detail','payer_name','payer_email','last_four_digits','payment_method_id','created_at','paid_at','mp_source'],
  stamp_progress: ['id','tenant_id','phone','compras','ultimo_resgate'],
  entregadores: ['id','tenant_id','nome','telefone','comissao_tipo','comissao_valor','ativo','created_at'],
  entregas: ['id','tenant_id','order_id','entregador_id','rota_id','sequencia','status','taxa_entrega','valor_pedido','valor_receber','comissao','recebido','problema','assigned_at','saiu_at','entregue_at','created_at','updated_at'],
  rotas_entrega: ['id','tenant_id','entregador_id','status','pedidos_count','total_pedidos','dinheiro_previsto','comissao_total','iniciado_em','finalizado_em','obs','created_at','updated_at'],
  entregador_locations: ['id','tenant_id','entregador_id','entrega_id','lat','lng','accuracy','updated_at'],
  entrega_mensagens: ['id','tenant_id','entrega_id','order_id','entregador_id','tipo','message','ok','error','lat','lng','created_at'],
  order_status_history: ['id','tenant_id','order_id','old_status','new_status','actor_type','actor_id','actor_name','origem','note','created_at'],
  fornecedores: ['id','tenant_id','nome','contato','telefone','email','cnpj','endereco','obs','ativo','created_at'],
  contas_pagar: ['id','tenant_id','descricao','valor','vencimento','categoria','fornecedor_id','recorrente','recorrencia','status','pago_em','obs','created_at'],
  faturas:      ['id','tenant_id','plano','valor','meses','metodo','status','link_pagamento','mp_payment_id','mp_external_ref','qr_code','qr_code_base64','vence_em','pago_em','cancelado_em','obs','created_at','wa_enviado_em','wa_erro','wa_tentativas'],
  plano_assinaturas: ['id','tenant_id','plano','valor','status','mp_preapproval_id','mp_external_ref','payer_email','payment_method_id','last_authorized_payment_id','last_payment_id','last_payment_status','next_payment_at','started_at','canceled_at','updated_at','created_at'],
  admin_audit_log: ['id','admin_id','admin_nome','admin_email','acao','alvo_tipo','alvo_id','alvo_nome','detalhes','ip','user_agent','created_at'],
  admin_alerts: ['id','tipo','titulo','mensagem','display_mode','bg_color','text_color','font_family','cta_label','cta_whatsapp','target_all','target_tenants','ativo','created_by','created_at','updated_at','expires_at'],
}
// Colunas que NUNCA aparecem na resposta GET — mas ainda funcionam como filtro WHERE e em escrita
// Campos de pagamento dentro de store_config.ia_config que o upsert genérico
// do painel nunca pode alterar (ver merge no POST de store_config).
const CAMPOS_PAGAMENTO_IA = ['pix_ativo', 'pix_key_manual', 'pix_key_manual_tipo', 'pix_key_manual_banco', 'pag_online_ativo', 'cartao_online_ativo']

const STRIP_FROM_OUTPUT = {
  sys_users:    new Set(['senha_hash']),
  garcons:      new Set(['senha']),
  customers:    new Set(['senha_hash']),
  store_config: new Set([]),
}

const NO_TENANT_FILTER = new Set(['tenants','sys_users','admin_audit_log','admin_alerts'])
// Tabelas em NO_TENANT_FILTER são dados de plataforma (contas de gestor de
// TODOS os restaurantes, tenants, auditoria) — nunca devem ser acessíveis
// sem sessão de admin válida, em nenhum método, nem GET.
const ADMIN_ONLY_TABLES = NO_TENANT_FILTER
// Tabelas tenant-scoped que o CARDÁPIO PÚBLICO (cliente, sem login) precisa
// escrever normalmente: cadastro/login de cliente, endereço salvo, criar/
// atualizar o próprio pedido, avaliar o pedido. Todo o resto das tabelas do
// painel (cardápio/gestão, caixa, estoque, mesas, entregadores, etc.) passa
// a exigir sessão de gestor válida para POST/PATCH/DELETE.
const CUSTOMER_WRITABLE_TABLES = new Set(['orders','ratings','customers','customer_enderecos'])

const FINANCE_REST_RULES = {
  movimentos:   new Set(['GET','PATCH','DELETE']),
  contas_pagar: new Set(['GET','POST','PATCH','DELETE']),
  fornecedores: new Set(['GET','POST','PATCH','DELETE']),
  faturas:      new Set(['GET','POST','PATCH','DELETE']),
}
const JSON_FIELDS = {
  orders:       new Set(['items']),
  mesas:        new Set(['clientes_json','pagamentos_json']),
  menu_items:   new Set(['days','ingredients','custom_groups']),
  store_config: new Set(['delivery_fee_config','fid_config','evo_automacoes','sidebar_state','horarios_config','cashback_config','tipos_entrega','stamp_config','promo_automatica','agendamento_config','ofertas_programadas','recesso_config']),
  admin_audit_log: new Set(['detalhes']),
  admin_alerts: new Set(['target_tenants']),
}
const BOOL_FIELDS  = new Set(['ativo','store_open','caixa_open','order_auto_reset_daily','destaque','target_all'])
const SSE_TABLES   = new Set(['orders','mesas','store_config','menu_items','categories','garcons','customers','estoque','estoque_receitas','estoque_movimentos','addons_esgotados','entregadores','entregas','rotas_entrega','entregador_locations','entrega_mensagens'])

function jsonParse(v) { if(typeof v!=='string')return v; try{return JSON.parse(v)}catch{return v} }

function phoneLookupArgs(raw) {
  return phoneUtils.phoneLookupArgs(raw)
}

function phoneLookupSql(col = 'phone') {
  return phoneUtils.phoneLookupSql(col)
}

function waInboundOptInHours() {
  const n = parseInt(process.env.WA_INBOUND_OPTIN_HOURS || '24', 10)
  return Math.min(72, Math.max(1, Number.isFinite(n) ? n : 24))
}

function clienteIniciouWhatsappRecentemente(tenantId, phone) {
  if (!tenantId || !phone) return false
  const variants = phoneUtils.phoneLookupVariants(phone)
    .map(v => String(v || '').replace(/\D/g, ''))
    .filter(v => v.length >= 8)
  if (!variants.length) return false

  const jids = [...new Set(variants.flatMap(v => [
    `${v}@s.whatsapp.net`,
    `${v}@c.us`
  ]))]
  if (!jids.length) return false

  const hours = waInboundOptInHours()
  const since = Math.floor(Date.now() / 1000) - hours * 3600
  const q = jids.map(() => '?').join(',')

  try {
    const row = db.prepare(`
      SELECT id, ts
      FROM wa_messages
      WHERE tenant_id=?
        AND from_me=0
        AND remote_jid IN (${q})
        AND (
          (ts > 0 AND ts >= ?)
          OR (ts = 0 AND created_at >= datetime('now', ?))
        )
      ORDER BY ts DESC, created_at DESC
      LIMIT 1
    `).get(tenantId, ...jids, since, `-${hours} hours`)
    return !!row
  } catch(e) {
    log('⚠️', '[wa_track] falha ao checar conversa recente:', e.message)
    return false
  }
}

function waTrackingTextInfo(text) {
  const raw = String(text || '').trim()
  const norm = raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\w\s#*]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const numMatch = raw.match(/#\s*\*?\s*(\d{1,6})\s*\*?/)
    || norm.match(/pedido\s*(?:numero|nro|no|n)?\.?\s*[*#:]?\s*(\d{1,6})/i)
    || norm.match(/numero\s*(?:do\s+pedido)?\s*[*#:]?\s*(\d{1,6})/i)
  const wantsTracking = /\b(acompanhar\s+(meu\s+|o\s+)?pedido|quero\s+acompanhar\s+(meu\s+)?pedido|rastrear\s+(meu\s+|o\s+)?pedido|rastreio\s+(do\s+)?pedido|meu\s+pedido|status\s+(do\s+)?pedido|cade\s+(meu|o)\s+pedido|onde\s+(esta|ta)\s+(meu|o)\s+pedido|quanto\s+(tempo|falta)|pedido\s+(saiu|chegou|ta|esta|ainda|atrasou|atrasado|demorando|pronto|saira|sai)|saiu\s+(da|para|pra)\s+entrega|ja\s+saiu|ja\s+(fiz|pedi)\s+(meu\s+|um\s+)?pedido|acabei\s+de\s+(fazer|pedir))\b/i.test(norm)
  return {
    number: numMatch ? parseInt(numMatch[1], 10) : null,
    intent: !!numMatch || wantsTracking
  }
}

async function responderAcompanhamentoWhatsapp({ tenantId, phone, text, msgIds = [], cfg = {} }) {
  const info = waTrackingTextInfo(text)
  if (!info.intent || !tenantId || !phone) return false

  const inst = _waInstanceFor(tenantId, cfg)
  const offset = parseInt(cfg?.order_num_offset || 0) || 0
  const phoneWhere = phoneLookupSql('phone')
  const phoneArgs = phoneLookupArgs(phone)
  let pedido = null

  if (info.number) {
    // IMPORTANTE: order_num só é gravado no banco sob demanda (em certas ações
    // específicas) — um pedido novíssimo pode ainda estar com order_num NULL
    // no momento em que o cliente pergunta pelo WhatsApp. O número que o
    // cliente vê/digita, porém, já é calculado (id - offset) mesmo sem estar
    // gravado. Buscar só por "order_num=?" nesse caso não acha o pedido de
    // hoje (coluna NULL não bate) e podia devolver um pedido antigo do mesmo
    // cliente que, por coincidência, tem esse número gravado de verdade (o
    // contador de número reinicia todo dia, então números se repetem entre
    // dias diferentes). Por isso comparamos o número EXIBIDO de cada pedido
    // recente (gravado ou calculado, com a mesma fórmula usada em toda a
    // parte) e priorizamos o mais recente que bater.
    const candidatos = db.prepare(`
      SELECT id,order_num,client,status,total,taxa,items,addr,pag,troco,created_at
      FROM orders
      WHERE tenant_id=? AND ${phoneWhere}
      ORDER BY id DESC
      LIMIT 100
    `).all(tenantId, ...phoneArgs)
    // Com a numeração zerando todo dia, o mesmo número existe em vários dias.
    // Procura primeiro nos pedidos das últimas 36h; só olha os mais antigos
    // se não achar nada recente com esse número.
    const recente = c => Date.now() - _dataPedidoMs(c.created_at) <= 36 * 3600 * 1000
    pedido = candidatos.find(c => recente(c) && numeroPedidoComOffset(c, offset) === info.number)
      || candidatos.find(c => numeroPedidoComOffset(c, offset) === info.number) || null
  } else {
    pedido = db.prepare(`
      SELECT id,order_num,client,status,total,taxa,items,addr,pag,troco,created_at
      FROM orders
      WHERE tenant_id=? AND ${phoneWhere}
      ORDER BY id DESC
      LIMIT 1
    `).get(tenantId, ...phoneArgs)
  }

  // Pedido já cancelado — não faz sentido o robô responder com a barra de
  // progresso completa (Recebido > Em preparo > ... > Entregue) pra um
  // pedido que nunca passou por esses passos de verdade. "Entregue" fica
  // de fora dessa checagem de propósito: é o final feliz normal de quase
  // todo pedido, e é comum o cliente confirmar "chegou?" logo depois — aí
  // sim faz sentido o robô responder confirmando.
  if (pedido && String(pedido.status || '').toLowerCase() === 'cancelado') {
    log('🔇', `[wa_track] Pedido #${pedido.id} está cancelado — não responde acompanhamento automático`)
    return false
  }

  let resposta = ''
  if (pedido) {
    const statusRaw = String(pedido.status || '').toLowerCase()
    const pagRaw = String(pedido.pag || '').toLowerCase()
    const pendenteOnline = statusRaw === 'aguardando_cartao' || (statusRaw === 'aguardando_pix' && pagRaw !== 'pix_manual')
    const orderNumber = pedido.order_num
      ? String(pedido.order_num).padStart(3, '0')
      : (pendenteOnline ? '' : String(atribuirOrderNumSeNecessario(tenantId, pedido.id) || numeroPedidoPad(pedido, offset)).padStart(3, '0'))

    try {
      db.prepare("UPDATE orders SET wa_track=1 WHERE id=? AND tenant_id=? AND COALESCE(wa_track,0)=0").run(pedido.id, tenantId)
    } catch(e) {
      log('⚠️', '[wa_track] falha ao ativar no rastreio:', e.message)
    }

    resposta = buildOrderTrackingMessage({
      order: pedido,
      storeName: cfg?.store_name || 'Restaurante',
      orderNumber,
      includeTrackingNote: true
    })
    log('✅', `[wa_track] Pedido #${pedido.id} ativado por solicitação de acompanhamento no WhatsApp`)
  } else if (info.number) {
    resposta = `🔎 Não encontrei o pedido *#${String(info.number).padStart(3, '0')}* aqui pra esse número de WhatsApp. Confere se o número do pedido está certo, ou chama a loja que a gente te ajuda!`
  } else {
    resposta = '🔎 Não encontrei nenhum pedido recente pra esse número de WhatsApp. Se você fez o pedido com outro número, chama a loja que a gente confere pra você!'
  }

  try {
    for (const id of msgIds.filter(Boolean)) await markAsRead(phone, id, inst)
    await sleep(800 + Math.floor(Math.random() * 900))
    await sendWA(phone, resposta, inst, Math.min(6000, 1200 + resposta.length * 32))
  } catch(e) {
    log('❌', '[wa_track] erro ao responder acompanhamento:', e.message)
  }
  return true
}

function parseRow(table, row, opts={}) {
  if (!row) return row
  const out = { ...row }
  const jf  = JSON_FIELDS[table]
  if (jf) for (const f of jf) { if (f in out) out[f] = jsonParse(out[f]) }
  for (const f of BOOL_FIELDS) { if (f in out) out[f] = out[f] === 1 || out[f] === true }
  // ia_config guarda a chave da OpenAI e o token do Mercado Pago do tenant,
  // mas fica de fora do JSON_FIELDS de propósito (não é parseado acima) —
  // assim ele nunca sai como objeto pronto pra usar sem passar por aqui.
  // O painel do gestor só precisa dos campos de configuração do robô
  // (ativo, textos, toggles); a chave de verdade só deve sair pelo admin,
  // que já usa uma rota própria e autenticada (/api/admin-backup/ia-config)
  // — essa rota chama parseRow com {raw:true} pra não perder o valor.
  if (table === 'store_config' && !opts.raw && typeof out.ia_config === 'string' && out.ia_config) {
    try {
      const ia = JSON.parse(out.ia_config)
      if (ia && typeof ia === 'object') {
        delete ia.openai_key
        delete ia.mp_token
        delete ia.mp_public_key
        out.ia_config = JSON.stringify(ia)
      }
    } catch(e) {}
  }
  // Remove colunas sensíveis do output (a menos que seja chamada interna com {raw:true})
  if (!opts.raw) {
    const strip = STRIP_FROM_OUTPUT[table]
    if (strip) for (const f of strip) delete out[f]
  }
  return out
}

function sanitize(v) {
  if (v === undefined || v === null || v === '') return null
  if (v === true) return 1; if (v === false) return 0; return v
}

function serialize(table, body) {
  const out = { ...body }
  // sys_users: nunca aceita senha_hash vindo do cliente (não dá pra saber
  // se foi calculado com o esquema forte certo) — só senha em texto puro,
  // que o servidor mesmo hasheia com scrypt antes de gravar.
  if (table === 'sys_users') {
    delete out.senha_hash
    if (out.senha) { out.senha_hash = hashPassword(String(out.senha)); delete out.senha }
  }
  const jf  = JSON_FIELDS[table]
  if (jf) for (const f of jf) { if (f in out && typeof out[f] !== 'string') out[f] = JSON.stringify(out[f]) }
  return out
}

function buildWhere(params, cols, tenantId, table) {
  const conds = [], vals = [], colSet = new Set(cols)
  if (tenantId && !NO_TENANT_FILTER.has(table)) { conds.push('"tenant_id" = ?'); vals.push(tenantId) }
  for (const [key, val] of params.entries()) {
    if (['_single','select','order','limit','offset','_tenant'].includes(key)) continue
    if (!colSet.has(key) && key !== 'or') continue
    let m
    if (key === 'or') {
      const parts = val.replace(/^\(|\)$/g,'').split(','), orC = []
      for (const p of parts) { const pm=p.match(/^(\w+)\.(eq|neq)\.(.+)$/); if(pm&&colSet.has(pm[1])){orC.push(`"${pm[1]}" ${pm[2]==='eq'?'=':'!='} ?`);vals.push(pm[3])} }
      if (orC.length) conds.push(`(${orC.join(' OR ')})`); continue
    }
    if ((m=val.match(/^eq\.(.+)$/)))   { let v=m[1]==='null'?null:m[1]; if(v==='true')v=1;else if(v==='false')v=0;else if(v==='0')v=0;else if(v==='1')v=1; conds.push(`"${key}" = ?`);  vals.push(v); continue }
    if ((m=val.match(/^neq\.(.+)$/)))  { let v=m[1]; if(v==='true')v=1;else if(v==='false')v=0; conds.push(`"${key}" != ?`); vals.push(v); continue }
    if ((m=val.match(/^like\.(.+)$/))) { conds.push(`"${key}" LIKE ?`); vals.push(m[1]); continue }
    if ((m=val.match(/^ilike\.(.+)$/))){ conds.push(`LOWER("${key}") LIKE LOWER(?)`); vals.push(m[1]); continue }
    if ((m=val.match(/^gte\.(.+)$/)))  { conds.push(`"${key}" >= ?`); vals.push(m[1]); continue }
    if ((m=val.match(/^lte\.(.+)$/)))  { conds.push(`"${key}" <= ?`); vals.push(m[1]); continue }
    if ((m=val.match(/^gt\.(.+)$/)))   { conds.push(`"${key}" > ?`);  vals.push(m[1]); continue }
    if ((m=val.match(/^lt\.(.+)$/)))   { conds.push(`"${key}" < ?`);  vals.push(m[1]); continue }
    if (val==='not.is.null') { conds.push(`"${key}" IS NOT NULL`); continue }
    if (val==='is.null')     { conds.push(`"${key}" IS NULL`);     continue }
    if ((m=val.match(/^in\.\((.+)\)$/))) { const items=m[1].split(',').map(s=>s.trim()); conds.push(`"${key}" IN (${items.map(()=>'?').join(',')})`); vals.push(...items); continue }
  }
  return { WHERE: conds.length ? `WHERE ${conds.join(' AND ')}` : '', vals }
}

function buildOrder(str, cols) {
  if (!str) return ''
  const colSet = new Set(cols)
  const parts  = str.split(',').map(p => { const[c,d]=p.trim().split('.'); return colSet.has(c)?`"${c}" ${d==='desc'?'DESC':'ASC'}`:null }).filter(Boolean)
  return parts.length ? `ORDER BY ${parts.join(', ')}` : ''
}

function getTenantId(req, params) { return req.headers['x-tenant-id'] || params.get('_tenant') || null }

// Confirma que quem está pedindo os dados de um customer_id específico é
// de fato aquele cliente — reaproveita o mesmo esquema de token usado em
// /api/favoritos e /api/customer-orders (token = base64 de
// "customerId:tenantId:prefixoDoHashDaSenha"). Sem isso, o filtro
// "customer_id=eq.X" sozinho não provava nada — qualquer um podia trocar
// o X e ler o endereço salvo de outro cliente.
function _validarTokenClienteServer(tid, cid, req) {
  const auth = req.headers['authorization'] || ''
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : null
  if (!token) return false
  try {
    const decoded = Buffer.from(token, 'base64').toString()
    const [tkCid, tkTid, tkHashPrefix] = decoded.split(':')
    if (String(tkCid) !== String(cid) || String(tkTid) !== String(tid)) return false
    const custRow = db.prepare('SELECT senha_hash FROM customers WHERE id=? AND tenant_id=?').get(cid, tid)
    if (!custRow || !custRow.senha_hash || custRow.senha_hash.slice(0, 16) !== tkHashPrefix) return false
    return true
  } catch (e) { return false }
}

// ── Taxa administrativa ("Receber na minha conta" no admin) ──
// O pedido cujo Pix caiu na conta da plataforma é a taxa administrativa:
// depois de finalizado/entregue ele some do histórico, dos relatórios e do
// total de vendas do gestor, e não gera movimento no caixa. Enquanto está em
// andamento continua no kanban normalmente (a loja ainda prepara e entrega).
let _temColViaPlat = false
// O Pix que pagou a TAXA DE SERVIÇO (via_taxa_servico=1) não some: é venda
// normal da loja, só que o dinheiro abateu a taxa (aparece explicado no gestor).
function _sqlEscondeTaxaAdm(alias = '') {
  if (!_temColViaPlat) {
    try { db.prepare('SELECT via_plataforma FROM pagamentos_pix LIMIT 0').all(); _temColViaPlat = true } catch { return '' }
  }
  const a = alias ? alias + '.' : ''
  return `NOT (${a}status IN ('finalizado','entregue') AND ${a}id IN (SELECT CAST(pp.order_id AS INTEGER) FROM pagamentos_pix pp
    WHERE pp.tenant_id=${a}tenant_id AND COALESCE(pp.via_plataforma,0)=1 AND COALESCE(pp.via_taxa_servico,0)=0 AND pp.status='aprovado' AND pp.order_id IS NOT NULL))`
}
function _pedidoEhTaxaAdm(tid, orderId) {
  if (!tid || !orderId) return false
  try {
    return !!db.prepare(`SELECT 1 FROM pagamentos_pix WHERE tenant_id=? AND CAST(order_id AS INTEGER)=? AND COALESCE(via_plataforma,0)=1 AND COALESCE(via_taxa_servico,0)=0 AND status='aprovado' LIMIT 1`).get(tid, Number(orderId))
  } catch { return false }
}
// Movimento "Pedido #N – Cliente" de um pedido da taxa administrativa? (o gestor
// grava o movimento ao finalizar; aqui o servidor descarta)
function _movimentoEhTaxaAdm(tid, desc) {
  const m = String(desc || '').match(/^Pedido #(\S+)\s+(?:[–-]\s*)?(.*)$/)
  if (!tid || !m) return false
  // A numeração do pedido recomeça todo dia: antes bastava o NÚMERO bater
  // com um pedido da taxa dos últimos 3 dias e a venda normal de hoje com o
  // mesmo número (ex.: #6) sumia do caixa. Agora: só pedidos da taxa das
  // últimas 20 h e, quando a descrição traz o nome, o cliente tem que bater.
  const norm = v => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase()
  const cliDesc = norm(m[2])
  try {
    const rows = db.prepare(`SELECT * FROM orders WHERE tenant_id=? AND datetime(created_at) >= datetime('now','-20 hours')
      AND id IN (SELECT CAST(order_id AS INTEGER) FROM pagamentos_pix WHERE tenant_id=? AND COALESCE(via_plataforma,0)=1 AND COALESCE(via_taxa_servico,0)=0 AND status='aprovado' AND order_id IS NOT NULL)`).all(tid, tid)
    return rows.some(o => {
      let n = ''
      try { n = String(numeroPedidoServidor(tid, o) || '') } catch {}
      const numBate = m[1] === n || m[1] === String(o.order_num || '') || m[1] === String(o.id)
      if (!numBate) return false
      return !cliDesc || norm(o.client || 'Cliente') === cliDesc
    })
  } catch { return false }
}

async function handleREST(req, res, table, params, body) {
  const cols = TABLE_COLS[table]
  if (!cols) return send(res, 404, { error: 'Tabela não encontrada' })
  if (table === 'tenants' && req.method === 'GET') {
    // Preço promocional/personalizado vencido volta pro valor geral antes de listar
    try {
      db.prepare(`
        UPDATE tenants SET valor_mensalidade=NULL, valor_mensalidade_expira_em=NULL
        WHERE valor_mensalidade IS NOT NULL
          AND valor_mensalidade_expira_em IS NOT NULL
          AND date(valor_mensalidade_expira_em) < date('now')
      `).run()
    } catch (e) {}
  }
  const tenantId        = getTenantId(req, params)
  const tenantScoped    = cols.includes('tenant_id') && !NO_TENANT_FILTER.has(table)
  // ISOLAMENTO TOTAL: qualquer operação (inclusive GET) numa tabela com tenant_id
  // exige x-tenant-id/_tenant. Sem isso, buildWhere() não filtraria por tenant
  // e a query devolveria/afetaria linhas de TODOS os tenants misturadas.
  // Antes só PATCH/DELETE eram bloqueados — GET sem tenant vazava pedidos/mesas
  // de outras lojas quando a sessão do cliente ainda não tinha carregado o tenant_id.
  if (tenantScoped && !tenantId) {
    return send(res, 400, { error: 'x-tenant-id obrigatório' })
  }
  // Tabelas de plataforma (contas de gestor, tenants, auditoria): exigem
  // sessão de admin válida em QUALQUER método, sem exceção.
  if (ADMIN_ONLY_TABLES.has(table) && !validarSessaoAdmin(req)) {
    return send(res, 401, { error: 'Sessão de administrador inválida ou ausente' })
  }
  // Demais tabelas do painel (tudo que não é escrita segura do cardápio
  // público): POST/PATCH/DELETE exigem sessão de gestor válida do próprio
  // tenant. Antes bastava saber o tenant_id (visível no cardápio público)
  // pra criar/editar/apagar qualquer coisa — cardápio, estoque, mesas, etc.
  // Garçom fecha a mesa pelo app dele e lança o recebimento no caixa
  // ("Mesa N - Recebido pelo garcom"). Ele não tem login de gestor, então
  // esse lançamento era recusado e a venda da mesa nunca entrava no caixa.
  // Liberado só INSERIR movimento de mesa — ler, editar e apagar continuam
  // exigindo o gestor.
  const _garcomLancaCaixa = table === 'movimentos' && req.method === 'POST' &&
    /^Mesa\s/i.test(String((body && body.description) || '')) &&
    !!(() => { try {
      const tk = (req.headers['authorization'] || '').startsWith('Bearer ') ? req.headers['authorization'].slice(7) : ''
      const gs = tk ? db.prepare('SELECT tenant_id, ts FROM garcom_sessions WHERE token=?').get(tk) : null
      return gs && (Date.now() - gs.ts <= GARCOM_SESSION_TTL) && (!tenantId || String(gs.tenant_id) === String(tenantId))
    } catch (_) { return false } })()
  if (!ADMIN_ONLY_TABLES.has(table) && !CUSTOMER_WRITABLE_TABLES.has(table) &&
      ['POST','PATCH','DELETE'].includes(req.method) && !_garcomLancaCaixa &&
      !validarSessaoGestor(req, tenantId, table)) {
    return send(res, 401, { error: 'Sessão de gestor inválida ou expirada. Faça login novamente.' })
  }
  // Leitura de "orders" sem sessão de gestor: só libera quando é uma busca
  // exata por um id específico (é assim que o próprio cliente acompanha o
  // pedido dele, sem precisar logar — ver cardapio-tracking.js e
  // cardapio-auth.js). Sem esse id exato, seria uma listagem/busca ampla —
  // aí sim precisa de sessão, senão dava pra ler todos os pedidos (e os
  // dados de cliente dentro deles) de qualquer loja só sabendo o tenant_id,
  // que não é secreto (aparece pra qualquer visitante do cardápio público).
  // try/catch com "falha aberta": se algo inesperado der erro aqui dentro,
  // deixa passar em vez de derrubar a tela inteira do gestor (relatórios,
  // kanban, etc.) — só registra no log pra investigar depois. Prefiro uma
  // checagem de segurança falhando silenciosamente a quebrar o painel.
  try {
    if (table === 'orders' && req.method === 'GET' && !validarSessaoGestor(req, tenantId, table)) {
      const idFiltro = params.get('id') || ''
      const idExato = /^eq\.\d+$/.test(idFiltro)
      if (!idExato) {
        return send(res, 401, { error: 'Sessão de gestor inválida ou expirada. Faça login novamente.' })
      }
    }
  } catch(e) { log('⚠️', 'checagem de leitura de orders falhou, liberando:', e.message) }
  // "customers": sem sessão de gestor, só libera busca por telefone exato
  // (é o que o checkout usa pra ver se aquele telefone já é cliente antes
  // de pedir login — não expõe endereço nem senha, só contagem de pedidos).
  // Nunca libera listagem sem filtro (dump da base toda de clientes).
  try {
    if (table === 'customers' && req.method === 'GET' && !validarSessaoGestor(req, tenantId, table)) {
      const phoneExato = /^eq\./.test(params.get('phone') || '')
      if (!phoneExato) {
        return send(res, 401, { error: 'Sessão de gestor inválida ou expirada. Faça login novamente.' })
      }
    }
  } catch(e) { log('⚠️', 'checagem de leitura de customers falhou, liberando:', e.message) }
  // "customer_enderecos" guarda endereço de casa — mais sensível, então
  // aqui exige prova de verdade de que quem está pedindo é o próprio
  // cliente dono do endereço (reaproveita o token que já existe pra
  // favoritos), não só "sabia o número certo pra por no filtro".
  try {
    if (table === 'customer_enderecos' && req.method === 'GET' && !validarSessaoGestor(req, tenantId, table)) {
      const customerIdFiltro = (params.get('customer_id') || '').match(/^eq\.(\d+)$/)
      const idFiltro = (params.get('id') || '').match(/^eq\.(\d+)$/)
      let cidParaValidar = customerIdFiltro?.[1] || null
      if (!cidParaValidar && idFiltro) {
        // Busca por id do próprio endereço (não do cliente) — descobre de
        // quem é esse endereço antes de decidir se libera.
        const end = db.prepare('SELECT customer_id FROM customer_enderecos WHERE id=? AND tenant_id=?').get(idFiltro[1], tenantId)
        cidParaValidar = end?.customer_id || null
      }
      if (!cidParaValidar || !_validarTokenClienteServer(tenantId, cidParaValidar, req)) {
        return send(res, 401, { error: 'Não autorizado.' })
      }
    }
  } catch(e) { log('⚠️', 'checagem de leitura de customer_enderecos falhou, liberando:', e.message) }
  if (FINANCE_REST_RULES[table]?.has(req.method) && !validarFinanceAccess(req, tenantId)) {
    return sendFinanceLocked(res)
  }
  const { WHERE, vals } = buildWhere(params, cols, tenantId, table)
  const isSingle        = req.headers['prefer']?.includes('single') || params.get('_single') === 'true'

  if (req.method === 'GET') {
    const ORDER  = buildOrder(params.get('order') || '', cols)
    const limit  = parseInt(params.get('limit') || '1000')
    const offset = parseInt(params.get('offset') || '0')
    const sel    = params.get('select')
    let selectCols = '*'
    if (sel) { const valid=sel.split(',').map(s=>s.trim().split(':')[0]).filter(c=>cols.includes(c)||c==='*'); if(valid.length) selectCols=valid.map(c=>c==='*'?'*':`"${c}"`).join(', ') }

    if (table === 'store_config' && tenantId) {
      try {
        let row = db.prepare('SELECT * FROM store_config WHERE tenant_id=?').get(tenantId)
        if (!row) { db.prepare('INSERT OR IGNORE INTO store_config (tenant_id) VALUES (?)').run(tenantId); row = db.prepare('SELECT * FROM store_config WHERE tenant_id=?').get(tenantId) }
        return send(res, 200, isSingle ? parseRow(table, row) : [parseRow(table, row)])
      } catch(e) { return send(res, 400, { error: e.message }) }
    }
    if (table === 'sys_users' && sel?.includes('tenants')) {
      const rows   = db.prepare(`SELECT u.*,t.nome as t_nome,t.plano as t_plano,t.ativo as t_ativo,t.expires_at as t_expires_at FROM sys_users u LEFT JOIN tenants t ON u.tenant_id=t.id ${WHERE} ${ORDER} LIMIT ? OFFSET ?`).all(...vals,limit,offset)
      const mapped = rows.map(r=>{const{t_nome,t_plano,t_ativo,t_expires_at,...u}=r;u.tenants={nome:t_nome,plano:t_plano,ativo:t_ativo===1,expires_at:t_expires_at};return parseRow(table,u)})
      return send(res, 200, isSingle ? (mapped[0]||null) : mapped)
    }
    if (table === 'tenants' && sel?.includes('sys_users')) {
      const rows   = db.prepare(`SELECT * FROM tenants ${WHERE} ${ORDER} LIMIT ? OFFSET ?`).all(...vals,limit,offset)
      const cntStmt = db.prepare('SELECT COUNT(*) as c FROM sys_users WHERE tenant_id=?')
      const mapped = rows.map(r=>{const c=cntStmt.get(r.id);r.sys_users=Array(c?.c||0).fill({});return parseRow(table,r)})
      return send(res, 200, isSingle ? (mapped[0]||null) : mapped)
    }
    // Taxa administrativa: pedido finalizado some das listagens do gestor
    // (busca exata por id continua achando — é o acompanhamento do cliente)
    let WHERE2 = WHERE
    // Cupons gerados pela roleta e pela raspadinha são de uso único de quem
    // ganhou: não entram na lista pública do cardápio nem na lista de cupons
    // do gestor (a tela de cada uma mostra os números dela).
    if (table === 'cupons') {
      const _condR = `COALESCE(origem,'') NOT IN ('roleta','raspadinha','link')`
      WHERE2 = WHERE ? `${WHERE} AND ${_condR}` : `WHERE ${_condR}`
    }
    if (table === 'orders' && !/^eq\.\d+$/.test(params.get('id') || '')) {
      const _cond = _sqlEscondeTaxaAdm()
      if (_cond) WHERE2 = WHERE ? `${WHERE} AND ${_cond}` : `WHERE ${_cond}`
    }
    try {
      if (isSingle) { const row=db.prepare(`SELECT ${selectCols} FROM "${table}" ${WHERE2} ${ORDER} LIMIT 1`).get(...vals); return send(res,row?200:406,row?parseRow(table,row):{error:'Not found'}) }
      return send(res, 200, db.prepare(`SELECT ${selectCols} FROM "${table}" ${WHERE2} ${ORDER} LIMIT ? OFFSET ?`).all(...vals,limit,offset).map(r=>parseRow(table,r)))
    } catch(e) { return send(res, 400, { error: e.message }) }
  }

  if (req.method === 'POST') {
    const isUpsert  = req.headers['prefer']?.includes('resolution=merge-duplicates')
    const returnRep = req.headers['prefer']?.includes('return=representation')
    try {
      const payload = serialize(table, body)
      // Segurança: para tabelas com tenant_id, SEMPRE força o tenant_id do header.
      // Isso previne que um cliente injete tenant_id no body para escrever em outro tenant.
      if (tenantId && !NO_TENANT_FILTER.has(table)) {
        if (payload.tenant_id && payload.tenant_id !== tenantId) {
          return send(res, 403, { error: 'tenant_id do body não bate com o header' })
        }
        payload.tenant_id = tenantId
      }

      // Taxa administrativa: o movimento "Pedido #N" desse pedido não entra no caixa
      if (table === 'movimentos' && !isUpsert && String(payload.tipo || 'entrada') === 'entrada' &&
          _movimentoEhTaxaAdm(tenantId, payload.description)) {
        return send(res, 201, returnRep ? { ...payload, id: 0 } : { id: 0 })
      }

      let orderReqId = ''
      if (table === 'orders') {
        const rawReqId = String(payload.client_request_id || '').trim()
        if (/^[A-Za-z0-9._:-]{12,128}$/.test(rawReqId)) {
          orderReqId = rawReqId
          payload.client_request_id = orderReqId
          const orderReqTid = tenantId || payload.tenant_id
          if (orderReqTid) {
            const existing = db.prepare('SELECT * FROM orders WHERE tenant_id=? AND client_request_id=?').get(orderReqTid, orderReqId)
            if (existing) {
              if (parseInt(existing.wa_track || 0) !== 1 && clienteIniciouWhatsappRecentemente(orderReqTid, existing.phone || payload.phone)) {
                try {
                  db.prepare('UPDATE orders SET wa_track=1 WHERE id=? AND tenant_id=?').run(existing.id, orderReqTid)
                  existing.wa_track = 1
                  log('✅', `[wa_track] Pedido #${existing.id} ativado por conversa recente no WhatsApp`)
                } catch(e) { log('⚠️', '[wa_track] falha ao ativar pedido existente:', e.message) }
              }
              log('↩️', `Pedido idempotente reutilizado tenant=${existing.tenant_id} order_id=${existing.id} order_num=${existing.order_num || ''}`)
              return send(res, 200, returnRep ? parseRow(table, existing) : { id: existing.id })
            }
          }
        } else {
          delete payload.client_request_id
        }

        const orderTid = tenantId || payload.tenant_id
        const autoTrack = clienteIniciouWhatsappRecentemente(orderTid, payload.phone)
        payload.wa_track = autoTrack ? 1 : 0
        if (autoTrack) {
          log('✅', `[wa_track] Novo pedido será acompanhado: cliente iniciou conversa no WhatsApp nas últimas ${waInboundOptInHours()}h`)
        }
      }

      // ── Validação server-side para orders ────────────────────────────────
      // Previne: (a) bypass de bairros_bloqueados via API direta;
      //          (b) downgrade de taxa fixa via cliente malicioso;
      //          (c) cobrança indevida em retirada/mesa.
      if (table === 'orders' && tenantId) {
        // Loja fechada: recusa o pedido no servidor mesmo que o front (JS do
        // cardápio) não tenha bloqueado — ver isLojaAbertaServer() acima.
        // IMPORTANTE: só aplica pra pedidos que vêm do cardápio público
        // (marcados com origem_pedido='cardapio_publico' pelo cardapio-checkout.js).
        // PDV (gestor-caixa), garçom/salão e mesa NÃO mandam esse campo — o
        // gestor tem que poder lançar pedido internamente mesmo com o
        // cardápio online marcado como fechado. origem_pedido não é coluna
        // real da tabela, então é descartado automaticamente antes do INSERT.
        if (payload.origem_pedido === 'cardapio_publico') {
          // Conta bloqueada por falta de pagamento (inativa ou plano vencido)
          // — o cardápio público não pode continuar aceitando pedido novo
          // nessa situação, mesmo que a loja esteja "aberta" no horário.
          // PDV/garçom/mesa não passam por aqui (não mandam origem_pedido),
          // então o gestor ainda consegue fechar pedidos que já estavam em
          // andamento fisicamente, só o cardápio online é que para.
          const _tenantAtivo = db.prepare('SELECT ativo, expires_at FROM tenants WHERE id=?').get(tenantId)
          if (_tenantAtivo) {
            const _venceu = _tenantAtivo.expires_at && new Date(_tenantAtivo.expires_at + 'T23:59:59') < new Date()
            if (_tenantAtivo.ativo === 0 || _venceu) {
              return send(res, 503, { error: 'Loja temporariamente indisponível. Tente novamente mais tarde.' })
            }
          }

          // Horário escolhido pelo cliente: precisa cair dentro do
          // funcionamento da loja (ex.: loja que fecha 12h no sábado não
          // aceita pedido agendado pra 16h do sábado).
          const _agCfg = _agendamentoConfigServer(tenantId)
          if (payload.scheduled_for && _agCfg.escolher_horario) {
            const _vAg = _validarHorarioAgendado(tenantId, payload.scheduled_for, _agCfg)
            if (!_vAg.ok) return send(res, 422, { error: _vAg.motivo })
            payload.scheduled_for = new Date(payload.scheduled_for).toISOString()
          }

          // Agendado para um dia de recesso (página aberta antes de a loja programar)
          const _recAg = payload.scheduled_for && !_agCfg.escolher_horario ? _recessoServer(tenantId) : null
          if (_recAg && !isNaN(new Date(payload.scheduled_for)) && _recessoBarraDia(_recAg, _ymdBrasilia(new Date(payload.scheduled_for)), _ymdBrasilia())) {
            return send(res, 422, { error: `A loja estará de recesso de ${_ymdCurto(_recAg.inicio)} a ${_ymdCurto(_recAg.fim)}. Atualize a página para ver quando dá para pedir.` })
          }

          const _chk = isLojaAbertaServer(tenantId)
          // De recesso, só entra agendado se a loja liberou essa opção
          if (!_chk.aberto && _chk.recesso && !_chk.recesso.agendar) return send(res, 503, { error: _chk.motivo })
          if (!_chk.aberto) {
            // Loja fechada — mas se o cliente confirmou um pedido AGENDADO no
            // modal de loja fechada (scheduled_for preenchido) e o gestor não
            // desativou esse recurso, deixa passar mesmo assim. Com a escolha
            // de horário ligada, o agendamento também vale com a loja fechada.
            const ehAgendado = !!payload.scheduled_for && (_permiteAgendamentoServer(tenantId) || _agCfg.escolher_horario)
            if (!ehAgendado) {
              return send(res, 503, { error: _chk.motivo || 'Loja fechada no momento.' })
            }
          }

          // ── Validação de preço (só pedido do cardápio público) ──────────
          // Não dá pra recalcular o preço exato aqui: tem item por peso/kg,
          // kit montado, meio a meio de pizza, adicionais e preço escondido
          // — cada um calcula diferente, e refazer tudo isso no servidor sem
          // testar direito arriscaria travar pedido legítimo por engano.
          // Em vez disso, dois cuidados que são seguros pra qualquer caso:
          //   1) todo item precisa existir de verdade no cardápio da loja
          //      (barra item inventado do zero);
          //   2) um item SEM nenhuma opção de customização (sem adicional,
          //      sem peso, sem kit — o caso mais simples) não pode chegar
          //      com menos da metade do preço cadastrado; nesse caso
          //      específico não existe motivo legítimo pro valor ser tão
          //      menor, então é o sinal mais seguro de manipulação.
          try {
            const orderItems = Array.isArray(payload.items) ? payload.items
              : (typeof payload.items === 'string' ? JSON.parse(payload.items) : [])
            for (const it of orderItems) {
              if (it?.id == null) continue // item avulso sem id de catálogo (ex: taxa extra) — não valida
              const catalogItem = db.prepare('SELECT name, price, item_type, custom_groups, cat, cat_key, allow_half, status FROM menu_items WHERE id=? AND tenant_id=?').get(it.id, tenantId)
              if (!catalogItem) {
                return send(res, 422, { error: `Item "${it.name || it.id}" não existe mais no cardápio.` })
              }
              // Produto pausado ou esgotado no gestor não entra (cardápio aberto
              // há muito tempo, tablet da loja sem o aviso em tempo real...)
              if (['pausado', 'esgotado'].includes(catalogItem.status)) {
                return send(res, 422, { error: `"${catalogItem.name}" acabou agora. Tire do pedido para continuar.` })
              }
              const isKg = catalogItem.item_type === 'kg'
              let temGrupos = false
              try { temGrupos = !!(JSON.parse(catalogItem.custom_groups || '[]')?.length) } catch(e) {}
              // Escolha OBRIGATÓRIA (ex.: TAMANHO): o item tem que chegar com a escolha feita e,
              // se as opções têm preço, com pelo menos o valor da opção mais barata.
              // (Antes passava: a macarronada saiu a R$ 0,00 pela faixa "Adicionar ao pedido".)
              // Pizza, kit, açougue e item por kg têm regras próprias e ficam de fora.
              try {
                let _gCat = []; try { _gCat = JSON.parse(catalogItem.custom_groups || '[]') || [] } catch (e) {}
                const _TIPOS_PROPRIOS = ['pizza_sizes', 'cortes', 'preparos', 'ocasiao', 'armazenamento', 'pesos', 'porcao_ref', 'kit_itens', 'kit_categorias']
                const _catTxt = String(catalogItem.cat_key || catalogItem.cat || '').toLowerCase()
                const _ehPizza = catalogItem.item_type === 'pizza' || !!catalogItem.allow_half || _catTxt.includes('pizza') || _gCat.some(g => g && g.tipo === 'pizza_sizes')
                if (!isKg && !_ehPizza && Array.isArray(_gCat)) {
                  const _txt = String(it.obs || '') + ' ' + String(it.name || '')
                  let _minOpcoes = 0
                  for (const g of _gCat) {
                    if (!g || g.required !== true || _TIPOS_PROPRIOS.includes(g.tipo)) continue
                    const _nomeG = String(g.nome || '').trim(); if (!_nomeG) continue
                    if (!_txt.includes(_nomeG + ':')) {
                      return send(res, 422, { error: `Escolha "${_nomeG}" de ${catalogItem.name || it.name || 'um item'} antes de finalizar o pedido.` })
                    }
                    const _precos = (Array.isArray(g.opcoes) ? g.opcoes : []).map(o => parseFloat(o && o.preco) || 0)
                    if (_precos.length) _minOpcoes += Math.min(..._precos)
                  }
                  if (_minOpcoes > 0 && (parseFloat(it.price) || 0) + 0.01 < _minOpcoes) {
                    return send(res, 422, { error: `Preço de "${it.name || 'item'}" não confere com as opções escolhidas.` })
                  }
                }
              } catch (e) { log('⚠️', 'validação de escolha obrigatória falhou:', e.message) }
              if (!isKg && !temGrupos) {
                const precoCatalogo = parseFloat(catalogItem.price) || 0
                const precoPedido   = parseFloat(it.price) || 0
                if (precoCatalogo > 0 && precoPedido < precoCatalogo * 0.5) {
                  return send(res, 422, { error: `Preço de "${it.name || 'item'}" não confere com o cardápio.` })
                }
              }
            }
          } catch(e) { log('⚠️', 'validação de preço falhou:', e.message) }

          // Pedido mínimo: antes só o cardápio conferia (dava pra burlar mandando
          // o pedido direto). Mesma conta do cardápio: soma dos itens, antes do
          // cupom; delivery sempre, retirada só com a chave ligada no gestor.
          try {
            const _scMin = db.prepare('SELECT pedido_minimo, pedido_minimo_retirada FROM store_config WHERE tenant_id=?').get(tenantId)
            const _minimo = parseFloat(_scMin?.pedido_minimo) || 0
            if (_minimo > 0 && !payload.mesa_num) {
              const _addrMin = String(payload.addr || '').trim()
              const _ehRetirada = /^Retirada\b/i.test(_addrMin)
              const _aplica = _ehRetirada ? !!_scMin.pedido_minimo_retirada : _addrMin.length > 0
              if (_aplica) {
                const _itensMin = Array.isArray(payload.items) ? payload.items
                  : (typeof payload.items === 'string' ? JSON.parse(payload.items) : [])
                const _soma = _itensMin.filter(i => !(i && i.taxa_servico_pix === true)).reduce((s, i) => s + (parseFloat(i?.price) || 0) * (parseFloat(i?.qty) || 1), 0)
                if (_soma + 0.005 < _minimo) {
                  return send(res, 422, { error: `Pedido mínimo ${_ehRetirada ? 'para retirada' : 'para delivery'}: R$ ${_minimo.toFixed(2).replace('.', ',')}` })
                }
              }
            }
          } catch(e) { log('⚠️', 'validação de pedido mínimo falhou:', e.message) }

          // Taxa de serviço do Pix (paga pelo cliente): o servidor garante o
          // item com o valor certo quando o pagamento é Pix e tira quando não é
          try { if (handleRoutes.taxaPixClienteAplicar) handleRoutes.taxaPixClienteAplicar(db, tenantId, payload) }
          catch (e) { log('⚠️', 'taxa de serviço do Pix falhou:', e.message) }
        }

        const addrRaw = String(payload.addr || '').trim()
        const isMesa     = (payload.mesa_num != null && payload.mesa_num !== '') || /^Mesa\b/i.test(addrRaw)
        const isRetirada = /^Retirada\b/i.test(addrRaw)
        const isDelivery = !isMesa && !isRetirada && addrRaw.length > 0

        if (!isDelivery) {
          // Mesa ou retirada: nunca cobra taxa de entrega
          payload.taxa = 0
          if (isRetirada) {
            try {
              const scR = db.prepare('SELECT delivery_fee_config FROM store_config WHERE tenant_id=?').get(tenantId)
              const cfgR = scR?.delivery_fee_config ? jsonParse(scR.delivery_fee_config) : {}
              if (deliveryPausaAtiva(cfgR, 'retirada')) {
                return send(res, 503, { error: 'Retirada temporariamente pausada pela loja. Tente delivery ou aguarde alguns minutos.' })
              }
            } catch (e) { log('⚠️', 'checagem de pausa de retirada falhou:', e.message) }
          }
        } else {
          try {
            const sc = db.prepare('SELECT delivery_fee_config FROM store_config WHERE tenant_id=?').get(tenantId)
            const cfg = sc?.delivery_fee_config ? jsonParse(sc.delivery_fee_config) : {}

            // Pausa de delivery: rejeita pedidos novos (considera prazo e
            // se essa modalidade específica realmente está na pausa)
            if (deliveryPausaAtiva(cfg, 'delivery')) {
              return send(res, 503, { error: 'Delivery temporariamente pausado pela loja. Tente retirada ou mesa, ou aguarde alguns minutos.' })
            }

            // Bloqueio: bairro do endereço bate com lista de bairros_bloqueados
            const bloqueados = Array.isArray(cfg.bairros_bloqueados) ? cfg.bairros_bloqueados : []
            if (bloqueados.length) {
              const norm = s => String(s||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim()
              // Endere\u00e7o = "Rua, n\u00famero, Bairro, complemento, Ref: ...". Ignora o
              // nome da rua e a refer\u00eancia: quem mora na "Rua Planalto" de um
              // bairro atendido n\u00e3o pode ser recusado por o Planalto estar bloqueado.
              const _partes = norm(addrRaw.replace(/,?\s*Ref:.*$/i, '')).split(',').map(t => t.trim()).filter(Boolean)
              const addrNorm = _partes.length > 1 ? _partes.slice(1).join(', ') : norm(addrRaw)
              for (const bb of bloqueados) {
                const bbNorm = norm(bb)
                if (bbNorm && new RegExp(`(^|[^a-z0-9])${bbNorm.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}([^a-z0-9]|$)`).test(addrNorm)) {
                  return send(res, 403, { error: `Bairro "${bb}" não é atendido pela loja.` })
                }
              }
            }

            // Os 3 bloqueios de "config incompleta" abaixo (422) só valem pro
            // cardápio público. Pedido criado pelo próprio gestor/PDV/garçom
            // (origem_pedido não vem preenchido nesses casos) precisa continuar
            // podendo lançar entrega manual mesmo pra bairro fora da lista ou
            // com a taxa ainda não configurada — é uma decisão da loja, não
            // um bug. Sem essa distinção, isso quebraria o PDV interno.
            const _origemPublica = payload.origem_pedido === 'cardapio_publico'

            // Config nunca foi salva de verdade pra essa loja (delivery_fee_config
            // vazio no banco). O painel do gestor mostra "Fixo, R$5" por padrão
            // mesmo nesse caso, então o dono pode achar que está configurado
            // quando na real não está. Sem essa checagem, nenhum dos branches
            // abaixo (fixo/por_bairro/por_km) entra em ação e o servidor aceita
            // de graça o que o cliente mandar.
            if (_origemPublica && !['fixo', 'por_km', 'por_bairro'].includes(cfg.tipo)) {
              return send(res, 422, { error: 'A taxa de entrega ainda não foi configurada pela loja.' })
            }

            // Entrega grátis legítima: cupom de frete válido desta loja (e do
            // próprio cliente, se for voucher) ou o prêmio "frete grátis" do
            // cartão fidelidade que o cliente já ganhou. Nesses casos a taxa 0
            // que veio do cardápio é a certa. Antes a trava abaixo trocava por
            // a taxa cheia: o cliente via "entrega grátis" e pagava sem taxa,
            // mas a comanda e o motoboy cobravam a taxa.
            const _freteGratisOk = (() => {
              if ((parseFloat(payload.taxa) || 0) > 0.004) return false
              const _dig = v => String(v || '').replace(/\D/g, '')
              const _telPed = _dig(payload.phone)
              try {
                const _code = String(payload.cupom_code || '').trim().toUpperCase()
                if (_code) {
                  const cup = db.prepare(`SELECT * FROM cupons WHERE tenant_id=? AND UPPER(code)=? AND ativo=1`).get(tenantId, _code)
                  const tipoCup = cup ? String(cup.type || cup.tipo || '').toLowerCase() : ''
                  if (cup && tipoCup === 'frete') {
                    let vale = true
                    if (cup.expires_at && String(cup.expires_at).trim()) {
                      const exp = new Date(String(cup.expires_at).replace(' ', 'T') + (String(cup.expires_at).includes('Z') ? '' : 'Z'))
                      if (!isNaN(exp) && exp.getTime() < Date.now()) vale = false
                    }
                    const telCup = _dig(cup.cliente_phone)
                    if (vale && telCup && !(_telPed && _telPed.slice(-8) === telCup.slice(-8))) vale = false
                    if (vale) return true
                  }
                }
              } catch (_) {}
              try {
                const _sc = db.prepare('SELECT stamp_config FROM store_config WHERE tenant_id=?').get(tenantId)
                const _st = (() => { try { return JSON.parse(_sc?.stamp_config || '{}') } catch { return {} } })()
                if (_st.ativo && _st.recompensa_tipo === 'frete_gratis' && _st.meta_compras && _telPed) {
                  const _pr = db.prepare(`SELECT compras, ultimo_resgate FROM stamp_progress WHERE tenant_id=? AND ${phoneLookupSql('phone')} ORDER BY id DESC LIMIT 1`).get(tenantId, ...phoneLookupArgs(_telPed))
                  if (_pr && ((_pr.compras || 0) - (_pr.ultimo_resgate || 0)) >= parseInt(_st.meta_compras || 10)) return true
                }
              } catch (_) {}
              return false
            })()

            // Anti-downgrade: taxa fixa não pode ser menor que o configurado
            if (cfg.tipo === 'fixo') {
              const taxaConf  = parseFloat(cfg.valor) || 0
              const taxaEnvio = parseFloat(payload.taxa) || 0
              if (taxaEnvio < taxaConf && !_freteGratisOk) payload.taxa = taxaConf
            }
            // por_bairro — se algum bairro cadastrado bate, força a taxa correta.
            // Se a lista estiver vazia OU nenhum bairro do endereço bater, a
            // loja está com a área de entrega mal configurada (ou o cliente
            // digitou um endereço fora da área) — ANTES isso deixava passar
            // com a taxa que o cliente mandou (podendo ser R$0). Agora recusa
            // o pedido do cardápio público em vez de aceitar de graça
            // silenciosamente (pedido do gestor/PDV segue liberado).
            else if (cfg.tipo === 'por_bairro') {
              const bairrosCfg = Array.isArray(cfg.bairros) ? cfg.bairros : []
              if (!bairrosCfg.length) {
                if (_origemPublica) return send(res, 422, { error: 'A área de entrega ainda não foi configurada pela loja para cobrança por bairro.' })
              } else {
                const norm = s => String(s||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim()
                // O endere\u00e7o chega como "Rua, n\u00famero, Bairro, Ref: ...". Compara
                // primeiro com cada trecho entre v\u00edrgulas (sem a refer\u00eancia):
                // antes procurava o nome em qualquer lugar, e "Rua Planalto, 10,
                // Centro" era cobrado com a taxa do Planalto (maior que a da tela).
                const addrNorm = norm(addrRaw)
                const trechos = norm(addrRaw.replace(/,?\s*Ref:.*$/i, '')).split(',').map(t => t.trim()).filter(Boolean)
                let achado = bairrosCfg.find(b => norm(b.bairro) && trechos.includes(norm(b.bairro)))
                if (!achado) {
                  // Sem trecho id\u00eantico: usa o nome mais completo que aparece
                  // (assim "Centro Norte" n\u00e3o \u00e9 confundido com "Centro").
                  achado = bairrosCfg
                    .filter(b => norm(b.bairro) && addrNorm.includes(norm(b.bairro)))
                    .sort((a, b) => norm(b.bairro).length - norm(a.bairro).length)[0]
                }
                let bateu = false
                if (achado) {
                  bateu = true
                  const taxaConf = parseFloat(achado.taxa) || 0
                  if ((parseFloat(payload.taxa)||0) < taxaConf && !_freteGratisOk) payload.taxa = taxaConf
                }
                if (!bateu && _origemPublica) {
                  return send(res, 422, { error: 'Não foi possível confirmar a taxa de entrega para o bairro informado. Confira o endereço ou fale com a loja.' })
                }
              }
            }
            // por_km: não há como recalcular a distância sem GPS no servidor,
            // mas se a loja nem tem faixas cadastradas é config incompleta —
            // isso não deve virar entrega grátis por acidente no cardápio público.
            else if (cfg.tipo === 'por_km') {
              if (!_areaEntrega.temAreaConfigurada(cfg) && _origemPublica) {
                return send(res, 422, { error: 'A área de entrega ainda não foi configurada pela loja para cobrança por distância.' })
              }
              // Com o ponto do mapa, refaz a conta da taxa aqui (mesmo arquivo
              // do cardápio): fora da área ou região bloqueada é recusado, e
              // taxa menor que a certa é corrigida. Taxa 0 fica como veio
              // (cupom/cartão fidelidade de frete grátis zeram no cardápio).
              const _pLat = parseFloat(payload.entrega_lat), _pLng = parseFloat(payload.entrega_lng)
              if (_areaEntrega.pontoValido(_pLat, _pLng)) {
                const _loja = db.prepare('SELECT store_lat, store_lng FROM store_config WHERE tenant_id=?').get(tenantId) || {}
                const _calc = _areaEntrega.calcular(cfg, { lat: _loja.store_lat, lng: _loja.store_lng }, { lat: _pLat, lng: _pLng })
                if (!_calc.ok && !_calc.semLoja) {
                  if (_origemPublica) return send(res, 422, { error: _calc.motivo || 'Endereço fora da área de entrega.' })
                } else if (_calc.ok) {
                  const _enviada = parseFloat(payload.taxa) || 0
                  if (_enviada > 0 && _enviada + 0.005 < _calc.taxa) payload.taxa = _calc.taxa
                }
              } else {
                delete payload.entrega_lat; delete payload.entrega_lng
                if (_origemPublica && Array.isArray(cfg.areas) && cfg.areas.some(a => a && a.tipo === 'bloqueio')) {
                  // Loja marcou lugares onde não entrega: sem o ponto não dá para conferir
                  return send(res, 422, { error: 'Marque no mapa onde a entrega deve chegar para confirmar a área de entrega.' })
                }
              }
            }
          } catch(e) { log('⚠️', 'validação de delivery falhou:', e.message) }
        }
      }
      // ─────────────────────────────────────────────────────────────────────

      if (table === 'store_config') {
        if (Object.prototype.hasOwnProperty.call(payload, 'order_auto_reset_daily') &&
            !Object.prototype.hasOwnProperty.call(payload, 'order_auto_reset_last_date')) {
          const ativoReset = payload.order_auto_reset_daily === true || payload.order_auto_reset_daily === 1 || payload.order_auto_reset_daily === '1'
          if (ativoReset) payload.order_auto_reset_last_date = brasiliaDateString()
        }
        // Proteção contra apagar openai_key/mp_token sem querer: como esses
        // campos agora nunca saem pra fora em GET (ver parseRow acima), o
        // painel do gestor faz "lê ia_config, muda só os toggles/textos,
        // regrava tudo" — sem essa camada aqui, essa regravação salvaria
        // ia_config SEM a chave (porque o gestor nunca a recebeu), apagando
        // a configuração da IA daquela loja sem ninguém pedir isso.
        // Só entra em ação quando a requisição vem com x-tenant-id (é assim
        // que o painel do GESTOR sempre chama) — o admin, que legitimamente
        // precisa poder apagar uma chave, usa uma rota própria autenticada
        // (/api/admin-backup/ia-config) que nunca passa por aqui.
        if (tenantId && Object.prototype.hasOwnProperty.call(payload, 'ia_config')) {
          try {
            const incoming = typeof payload.ia_config === 'string' ? JSON.parse(payload.ia_config) : payload.ia_config
            const existente = db.prepare('SELECT ia_config FROM store_config WHERE tenant_id=?').get(tenantId)
            const atual = existente?.ia_config ? JSON.parse(existente.ia_config) : {}
            if (incoming && typeof incoming === 'object') {
              for (const campoSegredo of ['openai_key', 'mp_token', 'mp_public_key']) {
                if (!(campoSegredo in incoming) && atual[campoSegredo] !== undefined) {
                  incoming[campoSegredo] = atual[campoSegredo]
                }
              }
              // Escolha de pagamento (PIX manual x online, chave manual, cartão)
              // só muda pelas rotas próprias (/api/pix/gestor-config e admin).
              // Aqui vale sempre o que está no banco: se o painel regravar o
              // ia_config com uma cópia vazia ou antiga (ex.: a leitura falhou
              // na hora de salvar o robô), a loja não perde o "Manual" nem a
              // chave e não cai sozinha no PIX online da conta geral.
              for (const campoPag of CAMPOS_PAGAMENTO_IA) {
                if (atual[campoPag] !== undefined) incoming[campoPag] = atual[campoPag]
                else delete incoming[campoPag]
              }
              payload.ia_config = JSON.stringify(incoming)
            }
          } catch(e) { log('⚠️', 'merge ia_config falhou:', e.message) }
        }
        const scTid = tenantId || payload.tenant_id
        if (!scTid) return send(res, 400, { error: 'tenant_id obrigatório' })
        payload.tenant_id = scTid
        // Trava crítica: mesmo motivo do proxy /api/evo/instance/create —
        // nunca deixar dois tenants apontarem pro mesmo evo_instance,
        // senão o webhook de um sobrescreve o do outro e mensagens de
        // uma loja passam a ser respondidas com a marca de outra.
        if (Object.prototype.hasOwnProperty.call(payload, 'evo_instance') && payload.evo_instance) {
          const _donoAtual = db.prepare(
            `SELECT tenant_id FROM store_config WHERE evo_instance=? AND tenant_id!=? LIMIT 1`
          ).get(payload.evo_instance, scTid)
          if (_donoAtual) {
            return send(res, 409, {
              error: `O nome de instância "${payload.evo_instance}" já está em uso por outra loja. Escolha um nome exclusivo.`
            })
          }
        }
        const keys = Object.keys(payload).filter(k=>cols.includes(k))
        const setClause = keys.filter(k=>k!=='tenant_id').map(k=>`"${k}"=excluded."${k}"`).join(', ')
        db.prepare(`INSERT INTO store_config (${keys.map(k=>`"${k}"`).join(',')}) VALUES (${keys.map(()=>'?').join(',')}) ON CONFLICT(tenant_id) DO UPDATE SET ${setClause}`).run(...keys.map(k=>sanitize(payload[k])))
        const row = db.prepare('SELECT * FROM store_config WHERE tenant_id=?').get(scTid)
        if (Object.prototype.hasOwnProperty.call(payload, 'ofertas_programadas')) _ofertasLogoDepois(scTid)
        marcarDirty(); return send(res, 200, parseRow(table, row))
      }
      const keys = Object.keys(payload).filter(k=>cols.includes(k))
      if (!keys.length) return send(res, 400, { error: 'Sem campos válidos' })
      let stmt
      if (isUpsert) {
        const upd = keys.filter(k=>k!=='id'&&k!=='tenant_id').map(k=>`"${k}"=excluded."${k}"`).join(', ')
        stmt = db.prepare(`INSERT INTO "${table}" (${keys.map(k=>`"${k}"`).join(',')}) VALUES (${keys.map(()=>'?').join(',')}) ON CONFLICT${table==='mesas'?'(tenant_id,num)':'(id)'} DO UPDATE SET ${upd}`)
      } else {
        stmt = db.prepare(`INSERT INTO "${table}" (${keys.map(k=>`"${k}"`).join(',')}) VALUES (${keys.map(()=>'?').join(',')})`)
      }
      let info
      try {
        info = stmt.run(...keys.map(k=>sanitize(payload[k])))
      } catch(e) {
        if (table === 'orders' && orderReqId && /UNIQUE constraint failed/i.test(e.message || '')) {
          const orderReqTid = tenantId || payload.tenant_id
          if (orderReqTid) {
            const existing = db.prepare('SELECT * FROM orders WHERE tenant_id=? AND client_request_id=?').get(orderReqTid, orderReqId)
            if (existing) {
              log('↩️', `Pedido idempotente reutilizado apos corrida tenant=${existing.tenant_id} order_id=${existing.id} order_num=${existing.order_num || ''}`)
              return send(res, 200, returnRep ? parseRow(table, existing) : { id: existing.id })
            }
          }
        }
        throw e
      }

      // ── Auto-assign order_num sequencial por tenant (atômico via transação) ──
      // Race: 2 pedidos simultâneos podem ler o mesmo MAX e gerar order_num duplicado.
      // Solução: executar SELECT MAX + UPDATE dentro de uma transação BEGIN IMMEDIATE.
      // SQLite + better-sqlite3 serializa as transações, então duas threads concorrentes
      // esperam uma a outra — sem duplicação.
      if (table === 'orders' && info.lastInsertRowid) {
        const _tid = tenantId || payload.tenant_id
        if (_tid && !pedidoOnlineAguardandoPagamento(payload)) {
          try {
            const txFn = db.transaction((tenantId, rowid) => {
              const next = proximoOrderNum(tenantId)
              db.prepare('UPDATE orders SET order_num=? WHERE rowid=?').run(next, rowid)
              return next
            })
            txFn(_tid, info.lastInsertRowid)
          } catch(e) { log('⚠️', 'order_num atômico falhou:', e.message) }
        }
      }
      // ────────────────────────────────────────────────────────────────────

      const rawForEmit = db.prepare(`SELECT * FROM "${table}" WHERE rowid=?`).get(info.lastInsertRowid)
      const parsedForEmit = rawForEmit ? parseRow(table, rawForEmit) : null
      if (table === 'orders' && rawForEmit) aplicarBaixaEstoquePedido(tenantId || payload.tenant_id, rawForEmit, 'order-create')
      let inserted = null
      if (returnRep) {
        if (table==='sys_users'&&rawForEmit) { const t=db.prepare('SELECT nome,plano,ativo,expires_at FROM tenants WHERE id=?').get(rawForEmit.tenant_id); inserted=parseRow(table,{...rawForEmit,tenants:t?{nome:t.nome,plano:t.plano,ativo:t.ativo===1,expires_at:t.expires_at}:null}) }
        else inserted = parsedForEmit
      }
      if (SSE_TABLES.has(table)) emit(tenantId||payload.tenant_id, table, parsedForEmit||payload, 'INSERT')
      if (table === 'orders' && rawForEmit) chatNotifyOrderCreated(rawForEmit)

      // ── Salva/atualiza o cliente em "customers" a partir de QUALQUER pedido ──
      // Antes só existia registro em customers quando o cliente criava conta
      // (com senha, no cardápio) ou quando o cashback rodava — um pedido comum
      // (cardápio público, PDV, mesa/garçom ou "Novo Pedido" lançado pelo gestor)
      // não gravava nada, então o autocomplete de clientes ficava vazio mesmo
      // depois de várias vendas. Aqui cobre os 4 canais de uma vez, porque
      // todos passam pelo mesmo INSERT genérico em "orders".
      if (table === 'orders' && rawForEmit && rawForEmit.phone) {
        try {
          const _tidCust = tenantId || payload.tenant_id
          const _phoneDigits = String(rawForEmit.phone || '').replace(/\D/g, '')
          if (_tidCust && _phoneDigits) {
            const _existingCust = db.prepare(
              `SELECT id, name, addr FROM customers WHERE tenant_id=? AND ${phoneLookupSql('phone')}`
            ).get(_tidCust, ...phoneLookupArgs(_phoneDigits))
            const _nomeCust = String(rawForEmit.client || '').trim()
            if (_existingCust) {
              // Só atualiza nome/endereço se o pedido trouxe algo real e diferente do que já tinha —
              // não sobrescreve um nome já cadastrado com "Cliente" (placeholder genérico).
              const _novoNome = (_nomeCust && _nomeCust !== 'Cliente' && _nomeCust !== _existingCust.name) ? _nomeCust : null
              // Pedido de retirada/mesa traz o endereço da LOJA (ou nada) — não pode
              // virar o endereço salvo do cliente (era oferecido depois como "a
              // entrega ainda é em Retirada — ...?").
              const _addrEhDoCliente = !!rawForEmit.addr && !/^\s*retirada\b/i.test(String(rawForEmit.addr)) && !rawForEmit.mesa_num
              const _novoAddr = (_addrEhDoCliente && rawForEmit.addr !== _existingCust.addr) ? rawForEmit.addr : null
              if (_novoNome || _novoAddr) {
                db.prepare('UPDATE customers SET name=COALESCE(?,name), addr=COALESCE(?,addr) WHERE id=?')
                  .run(_novoNome, _novoAddr, _existingCust.id)
              }
            } else {
              // ON CONFLICT como rede de segurança só pra corrida entre 2 pedidos
              // simultâneos com o MESMO telefone dígito-a-dígito — a checagem por
              // variante (com/sem o 9) já foi feita acima pelo SELECT com phoneLookupSql.
              db.prepare(`
                INSERT INTO customers (tenant_id,name,phone,addr) VALUES (?,?,?,?)
                ON CONFLICT(tenant_id,phone) DO UPDATE SET
                  name = CASE WHEN excluded.name <> 'Cliente' THEN excluded.name ELSE customers.name END,
                  addr = COALESCE(excluded.addr, customers.addr)
              `).run(_tidCust, _nomeCust || 'Cliente', _phoneDigits, (rawForEmit.addr && !/^\s*retirada\b/i.test(String(rawForEmit.addr)) && !rawForEmit.mesa_num) ? rawForEmit.addr : null)
            }
          }
        } catch(e) { log('⚠️', 'Upsert customers no pedido falhou:', e.message) }
      }

      // Notificacao "Pedido Recebido" na criacao do pedido.
      // Para pix_manual, o bloco pix_cobranca abaixo ja envia a comanda com itens/total
      // junto da chave PIX; aqui evitamos duplicar e tratamos os demais pagamentos.
      if (table === 'orders' && rawForEmit && rawForEmit.phone && rawForEmit.pag !== 'pix_manual' && !pedidoOnlineAguardandoPagamento(rawForEmit)) {
        const _ord = rawForEmit
        const _tid = _ord.tenant_id
        setImmediate(async () => {
          try {
            const cfg   = db.prepare('SELECT evo_instance, evo_automacoes, order_num_offset, store_name FROM store_config WHERE tenant_id=?').get(_tid)
            const inst  = _waInstanceFor(_tid, cfg)
            const auto  = (() => { try { return JSON.parse(cfg?.evo_automacoes||'{}') } catch { return {} } })()
            const recAuto = auto['recebido'] || {}
            if (recAuto.on === false) { log('⏭️','Automacao recebido desligada'); return }
            // Pedido feito pelo robô do WhatsApp: o próprio robô já confirmou na conversa.
            if (_ord.canal === 'voz_whatsapp') { avisoPedidoReservar(_tid, _ord.id, 'recebido'); return }
            const trackingAtivo = parseInt(_ord.wa_track || 0) === 1
            if (!trackingAtivo) {
              log('🔕', `[anti-ban] Pulando comanda do pedido #${_ord.id} — cliente não ativou tracking via WhatsApp`)
              return
            }
            // Usa a mesma lógica de atribuição por tenant que o resto do
            // sistema usa — evita o cálculo antigo (id - offset), que era
            // GLOBAL entre todos os restaurantes da plataforma, não por
            // tenant, e por isso mostrava número errado nessa mensagem
            // automática (disparada antes do order_num ser gravado).
            const numeroReal = atribuirOrderNumSeNecessario(_tid, _ord.id) || numeroPedidoPad(_ord, parseInt(cfg?.order_num_offset) || 0)
            const idStr  = String(numeroReal).padStart(3, '0')
            const nome   = _ord.client || 'Cliente'
            const items  = (() => {
              try {
                return (JSON.parse(_ord.items) || []).map(i => {
                  const base = `${i.qty || 1}x ${i.name || 'Item'}`
                  return i.obs ? `${base} (${i.obs})` : base
                }).join('\n')
              } catch { return '' }
            })()
            const total = (parseFloat(_ord.total||0) + parseFloat(_ord.taxa||0)).toFixed(2).replace('.',',')
            const loja  = cfg?.store_name || 'Restaurante'
            const msgPadrao = `🏪 *${loja}*\n${'-'.repeat(20)}\n\n📥 *Pedido recebido - #${idStr}*\n\nOlá, *${nome.split(' ')[0]}*! Recebemos seu pedido.\n\n*Itens*\n${items || 'Itens do pedido'}\n\n*Total:* R$ ${total}\n\nEm breve confirmaremos por aqui.`
            const msgFinal = recAuto.msg ? fillVars(recAuto.msg, { nome, id: idStr, itens: items, total, loja, endereco: _ord.addr || '', mesa: String(_ord.mesa_num || '') }) : msgPadrao
            if (!avisoPedidoReservar(_tid, _ord.id, 'recebido')) return
            const r = await sendWA(_ord.phone, msgFinal, inst, _autoDelayMs())
            if (r.ok) log('📤', `Comanda recebido enviada → ${_ord.phone} pedido #${idStr}`)
            else      { avisoPedidoLiberar(_tid, _ord.id, 'recebido'); log('⚠️', `Comanda recebido falhou WA → ${_ord.phone}`) }
          } catch(e) { log('❌','Erro notif recebido:', e.message) }
        })
      }

      // ── Notificação WhatsApp para PIX manual ─────────────────────────────
      if (table === 'orders' && rawForEmit && rawForEmit.pag === 'pix_manual') {
        const _ord = rawForEmit
        const _tid = _ord.tenant_id
        setImmediate(async () => {
          try {
            const cfg    = db.prepare('SELECT evo_instance, evo_automacoes, ia_config, order_num_offset, store_name FROM store_config WHERE tenant_id=?').get(_tid)
            const inst   = _waInstanceFor(_tid, cfg)
            const auto   = (() => { try { return JSON.parse(cfg?.evo_automacoes||'{}') } catch { return {} } })()
            const ia     = (() => { try { return JSON.parse(cfg?.ia_config||'{}') } catch { return {} } })()
            const trackingAtivo = parseInt(_ord.wa_track || 0) === 1
            if (!trackingAtivo) {
              log('🔕', `[anti-ban] Pulando comanda PIX manual do pedido #${_ord.id} — cliente não ativou tracking via WhatsApp`)
              return
            }
            const pixAuto = auto['pix_cobranca'] || {}
            if (pixAuto.on === false) { log('⏭️','Automação pix_cobranca desligada'); return }
            // Loja por porcentagem: Pix só online, a chave manual não é enviada
            if (handleRoutes.pixSoOnlineTenant && handleRoutes.pixSoOnlineTenant(db, _tid, MP_TOKEN)) { log('⏭️', `PIX manual não enviado: loja ${_tid} é por porcentagem (Pix só online)`); return }
            // Pedido feito pelo robô do WhatsApp: o robô já mandou a chave Pix na conversa.
            if (_ord.canal === 'voz_whatsapp') { avisoPedidoReservar(_tid, _ord.id, 'pix_cobranca'); return }
            const numeroRealP = atribuirOrderNumSeNecessario(_tid, _ord.id) || numeroPedidoPad(_ord, parseInt(cfg?.order_num_offset) || 0)
            const idStr   = String(numeroRealP).padStart(3, '0')
            const nome    = _ord.client || 'Cliente'
            const items   = (()=>{ try{ return (JSON.parse(_ord.items)||[]).map(i=>`${i.qty}x ${i.name}`).join(', ') }catch{ return '' } })()
            const total   = (parseFloat(_ord.total||0) + parseFloat(_ord.taxa||0)).toFixed(2).replace('.',',')
            const chavePix  = ia.pix_key_manual || ''
            const tipoChave = ia.pix_key_manual_tipo || 'aleatoria'
            if (!chavePix) { log('⚠️','PIX manual: chave não configurada para tenant', _tid); return }
            const lojaP   = cfg?.store_name || 'Restaurante'
            const _nomeP = nome.split(' ')[0]
            // Emoji da loja conforme tipo de produto (açaí/pizza/etc)
            const _tntP    = db.prepare("SELECT segmento FROM tenants WHERE id=?").get(_tid)
            const _segP    = _tntP?.segmento || 'restaurante'
            const _emP     = detectarCategoriaPedido(items, _segP).lojaEmoji
            const msgPadrao = `${_emP} *${lojaP}*\n${'-'.repeat(20)}\n\n💠 *PIX manual - Pedido #${idStr}*\n\nOlá, *${_nomeP}*! Recebemos seu pedido.\n\n*Itens*\n${(items||'').split(', ').map(i=>'• '+i).join('\n')}\n\n*Total:* R$ ${total}\n\nPara confirmar, faça o PIX:\n*Tipo:* ${tipoChave}\n*Chave:* ${chavePix}\n\nAssim que o pagamento for confirmado, seguimos com o preparo.`
            const msgFinal  = pixAuto.msg ? fillVars(pixAuto.msg, { nome, id: idStr, itens: items, total, chave_pix: chavePix, tipo_chave: tipoChave }) : msgPadrao
            if (!avisoPedidoReservar(_tid, _ord.id, 'pix_cobranca')) return
            const r = await sendWA(_ord.phone, msgFinal, inst, _autoDelayMs())
            if (!r.ok) avisoPedidoLiberar(_tid, _ord.id, 'pix_cobranca')
            if (r.ok) log('📤', `PIX manual notificado → ${_ord.phone} pedido #${idStr}`)
            else       log('⚠️', `PIX manual falhou envio WA → ${_ord.phone}`)
          } catch(e) { log('❌','Erro notif PIX manual:', e.message) }
        })
      }
      // ─────────────────────────────────────────────────────────────────────

      marcarDirty(); return send(res, 201, returnRep ? inserted : { id: info.lastInsertRowid })
    } catch(e) { return send(res, 400, { error: e.message }) }
  }

  if (req.method === 'PATCH') {
    try {
      const payload = serialize(table, body)
      // Segurança: nunca deixa o payload reassignar tenant_id.
      // WHERE já filtra por tenant_id via buildWhere(), então remover do payload é suficiente.
      if (!NO_TENANT_FILTER.has(table) && 'tenant_id' in payload && payload.tenant_id !== tenantId) {
        delete payload.tenant_id
      }
      // "orders" é escrita liberada pro cardápio público (cliente cria o
      // próprio pedido sem logar), mas o id do pedido é só um número
      // sequencial — bem fácil de adivinhar. Sem sessão de gestor, o PATCH
      // só pode mexer nos 2 campos que o cardápio realmente usa (total, ao
      // aplicar cashback; pag, quando cai no modo Pix manual) — nunca em
      // status, itens, cliente, endereço, etc. Antes dava pra reescrever um
      // pedido de OUTRO cliente inteiro só sabendo o número dele.
      if (table === 'orders' && !validarSessaoGestor(req, tenantId, table)) {
        const camposPermitidos = new Set(['total', 'pag', 'id', 'tenant_id'])
        const camposExtras = Object.keys(payload).filter(k => !camposPermitidos.has(k))
        if (camposExtras.length) {
          return send(res, 403, { error: 'Alteração não permitida sem sessão de gestor.' })
        }
      }
      // Segurança: bloqueia tentativa de cancelar pedido via PATCH genérico.
      // Cancelamento deve passar pelos endpoints dedicados:
      //   - /api/order-status (gestor muda status livremente dentro do tenant)
      //   - /api/customer-cancel-order (cliente cancela o próprio pedido com validação)
      // Outros status (entregue, mesa_aberta, finalizado, etc.) continuam permitidos via PATCH —
      // o gestor precisa deles pra finalizar comanda de mesa, reabrir mesa, etc.
      if (table === 'orders' && payload.status === 'cancelado') {
        delete payload.status
      }
      const keys    = Object.keys(payload).filter(k=>cols.includes(k))
      if (!keys.length) return send(res, 400, { error: 'Sem campos válidos' })
      if (table === 'store_config') {
        if (Object.prototype.hasOwnProperty.call(payload, 'order_auto_reset_daily') &&
            !Object.prototype.hasOwnProperty.call(payload, 'order_auto_reset_last_date')) {
          const ativoReset = payload.order_auto_reset_daily === true || payload.order_auto_reset_daily === 1 || payload.order_auto_reset_daily === '1'
          if (ativoReset) payload.order_auto_reset_last_date = brasiliaDateString()
        }
        const pTid = tenantId || payload.tenant_id || vals[0] || null
        if (!pTid) return send(res, 400, { error: 'tenant_id obrigatório' })
        const upsertKeys = [...new Set([...Object.keys(payload).filter(k=>cols.includes(k)),'tenant_id'])].filter(k=>cols.includes(k))
        if (!payload.tenant_id) payload.tenant_id = pTid
        const setClause = upsertKeys.filter(k=>k!=='tenant_id').map(k=>`"${k}"=excluded."${k}"`).join(', ')
        db.prepare(`INSERT INTO store_config (${upsertKeys.map(k=>`"${k}"`).join(',')}) VALUES (${upsertKeys.map(()=>'?').join(',')}) ON CONFLICT(tenant_id) DO UPDATE SET ${setClause}`).run(...upsertKeys.map(k=>sanitize(payload[k]??(k==='tenant_id'?pTid:null))))
        const row = db.prepare('SELECT * FROM store_config WHERE tenant_id=?').get(pTid)
        if (Object.prototype.hasOwnProperty.call(payload, 'ofertas_programadas')) _ofertasLogoDepois(pTid)
        const parsed = parseRow(table, row); emit(pTid, table, parsed, 'UPDATE'); marcarDirty(); return send(res, 200, parsed)
      }
      // Coleta IDs antes do UPDATE para poder re-SELECT depois (o WHERE original pode não casar após o UPDATE)
      const _idsAntes = SSE_TABLES.has(table) && cols.includes('id')
        ? db.prepare(`SELECT "id" FROM "${table}" ${WHERE}`).all(...vals).map(r => r.id)
        : [];
      const _statusAntes = (table === 'orders' && Object.prototype.hasOwnProperty.call(payload, 'status') && cols.includes('id'))
        ? db.prepare(`SELECT id,status FROM "${table}" ${WHERE}`).all(...vals)
        : [];
      const _statusAntesMap = new Map(_statusAntes.map(r => [r.id, r.status]))
      const _reavaliarEstoque = table === 'orders' && (
        Object.prototype.hasOwnProperty.call(payload, 'status') ||
        Object.prototype.hasOwnProperty.call(payload, 'items')
      )
      db.prepare(`UPDATE "${table}" SET ${keys.map(k=>`"${k}"=?`).join(', ')} ${WHERE}`).run(...keys.map(k=>sanitize(payload[k])),...vals)
      if (_statusAntes.length) {
        for (const r of _statusAntes) {
          registrarStatusPedido(tenantId || payload.tenant_id, r.id, r.status, payload.status, {
            actor_type: 'sistema',
            origem: 'rest-patch'
          })
        }
      }
      if (SSE_TABLES.has(table) && _idsAntes.length) {
        // Emite SSE para cada row atualizada com dados completos
        for (const _rid of _idsAntes) {
          const updatedRow = db.prepare(`SELECT * FROM "${table}" WHERE "id"=?`).get(_rid);
          if (updatedRow) {
            if (_reavaliarEstoque) aplicarBaixaEstoquePedido(updatedRow.tenant_id || tenantId || payload.tenant_id, updatedRow, _statusAntesMap.has(_rid) ? 'rest-patch' : 'rest-patch-items')
            if (table === 'orders' && _statusAntesMap.has(_rid) && _statusAntesMap.get(_rid) !== updatedRow.status) {
              chatNotifyOrderStatus(updatedRow.tenant_id || tenantId || payload.tenant_id, updatedRow, _statusAntesMap.get(_rid), updatedRow.status)
            }
            emit(tenantId||payload.tenant_id, table, parseRow(table, updatedRow), 'UPDATE');
          }
        }
      } else if (SSE_TABLES.has(table)) {
        // Fallback: tenta re-SELECT com WHERE original
        const updatedRow = db.prepare(`SELECT * FROM "${table}" ${WHERE} LIMIT 1`).get(...vals);
        if (updatedRow && _reavaliarEstoque) aplicarBaixaEstoquePedido(updatedRow.tenant_id || tenantId || payload.tenant_id, updatedRow, 'rest-patch')
        if (table === 'orders' && updatedRow && Object.prototype.hasOwnProperty.call(payload, 'status')) {
          chatNotifyOrderStatus(updatedRow.tenant_id || tenantId || payload.tenant_id, updatedRow, null, updatedRow.status)
        }
        emit(tenantId||payload.tenant_id, table, updatedRow?parseRow(table,updatedRow):payload, 'UPDATE');
      }

      marcarDirty(); return send(res, 200, { updated: 1 })
    } catch(e) { return send(res, 400, { error: e.message }) }
  }

  if (req.method === 'DELETE') {
    if (!WHERE) return send(res, 400, { error: 'DELETE sem filtro não permitido' })
    try {
      // "categories" tem FK em menu_items.category_id sem ON DELETE, então excluir uma
      // categoria com itens vinculados por esse campo numérico quebra com FOREIGN KEY
      // constraint failed. Os itens continuam existindo (por isso desvincula, não apaga).
      if (table === 'categories') {
        const idsParaExcluir = db.prepare(`SELECT id FROM "categories" ${WHERE}`).all(...vals).map(r => r.id)
        if (idsParaExcluir.length) {
          const placeholders = idsParaExcluir.map(() => '?').join(',')
          db.prepare(`UPDATE "menu_items" SET category_id = NULL WHERE category_id IN (${placeholders})`).run(...idsParaExcluir)
        }
      }
      const info = db.prepare(`DELETE FROM "${table}" ${WHERE}`).run(...vals)
      if (SSE_TABLES.has(table)) emit(tenantId, table, {}, 'DELETE')
      marcarDirty(); return send(res, 200, { deleted: info.changes })
    } catch(e) { return send(res, 400, { error: e.message }) }
  }
}

function handleTenantInfo(params) {
  const slug=params.get('slug'), id=params.get('id'), useDefault=params.get('default')
  if (!slug&&!id&&!useDefault) return { error: 'Informe slug ou id' }
  const t = slug ? db.prepare('SELECT id,nome,slug FROM tenants WHERE slug=? AND ativo=1').get(slug)
    : id ? db.prepare('SELECT id,nome,slug FROM tenants WHERE id=? AND ativo=1').get(id)
    : db.prepare('SELECT id,nome,slug FROM tenants WHERE ativo=1 ORDER BY id ASC LIMIT 1').get()
  if (!t) return { error: 'Restaurante não encontrado' }
  const cfg = db.prepare('SELECT store_name,store_descricao,store_logo_url,store_banner_url,store_banners,store_cor,store_cor_texto,store_tema,cats_carrossel,store_tempo_entrega,store_tempo_retirada,store_avaliacao,store_whatsapp,promo_banner_ativo,promo_banners,tablet_splash_bg_url FROM store_config WHERE tenant_id=?').get(t.id)
  // Troca o logo salvo como base64 (texto gigante embutido) por uma URL de
  // verdade, só nessa resposta pro cardápio público — assim o navegador do
  // cliente consegue guardar a imagem em cache entre visitas, em vez de
  // baixar aquele texto gigante de novo toda hora. Não mexe em nada da
  // tela do gestor (que usa outro caminho e precisa do base64 de verdade
  // pra edição).
  if (cfg?.store_logo_url?.startsWith?.('data:')) cfg.store_logo_url = logoUrlServer(t.id)
  return { ...t, branding: cfg || {} }
}

// ════════════════════════════════════════════════════════
// UPLOAD DE IMAGENS
// ════════════════════════════════════════════════════════
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024 // 10 MB
const ALLOWED_EXT = new Set(['.jpg','.jpeg','.png','.webp','.gif','.bmp','.mp4','.webm'])

// ── Fotos HEIC (padrão do iPhone) ────────────────────────────────────────
// O iPhone abre HEIC, mas Android/Chrome/computador não: a foto subia com
// nome .jpg, por dentro era HEIC, e no cardápio ficava quebrada. Agora toda
// foto HEIC que chega vira JPG antes de salvar, e as que já tinham subido são
// consertadas ao iniciar (ver _consertarFotosHeic).
const _MARCAS_HEIC = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs', 'mif1', 'msf1'])
function _ehHeic(buf) {
  if (!buf || buf.length < 12) return false
  if (buf.toString('latin1', 4, 8) !== 'ftyp') return false
  const marca = buf.toString('latin1', 8, 12).toLowerCase()
  if (marca === 'avif' || marca === 'avis') return false // AVIF os navegadores abrem
  if (_MARCAS_HEIC.has(marca)) return true
  // marcas compatíveis listadas depois (ex.: "mif1 ... heic")
  return /heic|heix|hevc/.test(buf.toString('latin1', 16, Math.min(buf.length, 48)).toLowerCase())
}
async function _heicParaJpeg(buf) {
  if (!_ehHeic(buf)) return buf
  let conv
  try { conv = require('heic-convert') } catch (e) { throw new Error('Foto em formato HEIC do iPhone: envie em JPG (no iPhone, Ajustes > Câmera > Formatos > "Mais compatível").') }
  try {
    const saida = await conv({ buffer: buf, format: 'JPEG', quality: 0.86 })
    return Buffer.from(saida)
  } catch (e) {
    // Tem foto "HEIC" que na verdade é AVIF: o navegador abre, então guarda como veio
    if (buf.toString('latin1', 8, 12).toLowerCase() === 'mif1') return buf
    throw new Error('Não consegui converter esta foto do iPhone. Envie em JPG ou tire um print da foto.')
  }
}
// Conserta as fotos HEIC que subiram antes desta correção (uma vez por
// foto: depois de convertida ela vira JPG e não entra mais aqui)
async function _consertarFotosHeic() {
  let arquivos = []
  try { arquivos = fs.readdirSync(UPLOADS_DIR).filter(f => /\.(jpe?g|png|webp|gif|bmp)$/i.test(f)) } catch (e) { return }
  let ok = 0, falha = 0
  for (const f of arquivos) {
    const caminho = path.join(UPLOADS_DIR, f)
    try {
      const fd = fs.openSync(caminho, 'r'); const cab = Buffer.alloc(48)
      fs.readSync(fd, cab, 0, 48, 0); fs.closeSync(fd)
      if (!_ehHeic(cab)) continue
      const jpeg = await _heicParaJpeg(fs.readFileSync(caminho))
      if (_ehHeic(jpeg)) { falha++; continue }
      // Grava a versão boa com NOME NOVO e troca nos produtos/categorias/loja:
      // o celular de quem já abriu o cardápio guardou a foto quebrada por 30
      // dias; com outro nome ele baixa de novo. O arquivo antigo também vira
      // JPG, para qualquer outro lugar que ainda aponte para ele.
      const novo = f.replace(/\.[^.]+$/, '') + '-ok.jpg'
      fs.writeFileSync(path.join(UPLOADS_DIR, novo), jpeg)
      fs.writeFileSync(caminho + '.tmp', jpeg); fs.renameSync(caminho + '.tmp', caminho)
      _trocarReferenciaFoto('/' + f, '/' + novo)
      ok++
      await new Promise(r => setImmediate(r)) // não trava o servidor
    } catch (e) { falha++ }
  }
  if (ok || falha) log('🖼️', `Fotos HEIC do iPhone convertidas para JPG: ${ok}${falha ? ` (não deu em ${falha})` : ''}`)
}
function _trocarReferenciaFoto(velho, novo) {
  const campos = [
    ['menu_items', 'image_url'], ['categories', 'image_url'],
    ['store_config', 'store_logo_url'], ['store_config', 'store_banner_url'], ['store_config', 'store_banners'],
    ['store_config', 'promo_banners'], ['store_config', 'promo_banner_image_url'], ['store_config', 'tablet_splash_bg_url'],
  ]
  // só troca quando é exatamente esse arquivo (termina no nome, ou seguido de aspas/?)
  for (const [t, c] of campos) {
    try {
      db.prepare(`UPDATE ${t} SET ${c}=REPLACE(${c}, ?, ?) WHERE ${c} LIKE ? OR ${c} LIKE ? OR ${c} LIKE ?`)
        .run(velho, novo, '%' + velho, '%' + velho + '"%', '%' + velho + '?%')
    } catch (e) {}
  }
  try { marcarDirty() } catch (e) {}
}
setTimeout(() => { _consertarFotosHeic().catch(() => {}) }, 25 * 1000)

function handleUpload(req, res) {
  return new Promise(resolve => {
    const chunks = []
    let total = 0
    let abortado = false
    req.on('data', c => {
      total += c.length
      if (total > MAX_UPLOAD_BYTES) {
        abortado = true
        try { req.destroy() } catch(_) {}
        try { res.statusCode = 413; res.end(JSON.stringify({ error: 'Arquivo muito grande (máx 10MB)' })) } catch(_) {}
        resolve()
        return
      }
      chunks.push(c)
    })
    req.on('end', async () => {
      if (abortado) return
      try {
        const buffer   = Buffer.concat(chunks)
        const ct       = req.headers['content-type'] || ''
        const boundary = ct.split('boundary=')[1]
        // Sanitiza nome do arquivo — path.basename remove diretórios, também remove .. e barras residuais
        const urlBaseRaw = path.basename((req.url||'').split('?')[0])
        const urlBase = urlBaseRaw.replace(/[^a-zA-Z0-9._-]/g, '_') // limita charset
        const hasExt   = /\.(jpg|jpeg|png|webp|gif|mp4|webm)$/i.test(urlBase)
        const _ensureAllowedExt = (n) => {
          const e = path.extname(n).toLowerCase()
          return ALLOWED_EXT.has(e)
        }
        let fname      = hasExt ? urlBase : `${Date.now()}-${Math.random().toString(36).slice(2)}.jpg`
        if (!_ensureAllowedExt(fname)) fname = `${Date.now()}-${Math.random().toString(36).slice(2)}.jpg`
        if (!boundary) {
          const body = JSON.parse(buffer.toString()), ext=(body.mime||'image/jpeg').split('/')[1]||'jpg'
          const safeExt = ALLOWED_EXT.has('.'+ext.toLowerCase()) ? ext.toLowerCase() : 'jpg'
          if (!hasExt) fname = `${Date.now()}-${Math.random().toString(36).slice(2)}.${safeExt}`
          // Valida tamanho do base64 decodificado
          const decoded = Buffer.from(body.data,'base64')
          if (decoded.length > MAX_UPLOAD_BYTES) { resolve(send(res, 413, { error: 'Arquivo muito grande (máx 10MB)' })); return }
          fs.writeFileSync(path.join(UPLOADS_DIR, fname), await _heicParaJpeg(decoded))
        } else {
          const raw   = buffer.toString('binary')
          const parts = raw.split('--'+boundary).filter(p=>p.includes('filename='))
          if (parts.length) {
            const [head,...bodyParts] = parts[0].split('\r\n\r\n')
            const fnMatch = head.match(/filename="([^"]+)"/)
            if (!hasExt&&fnMatch) {
              const rawExt = path.extname(fnMatch[1]).toLowerCase() || '.jpg'
              const ext = ALLOWED_EXT.has(rawExt) ? rawExt : '.jpg'
              fname=`${Date.now()}-${Math.random().toString(36).slice(2)}${ext}`
            }
            if (!_ensureAllowedExt(fname)) { resolve(send(res, 400, { error: 'Extensão não permitida' })); return }
            fs.writeFileSync(path.join(UPLOADS_DIR, fname), await _heicParaJpeg(Buffer.from(bodyParts.join('\r\n\r\n').replace(/\r\n$/,''),'binary')))
          } else { fs.writeFileSync(path.join(UPLOADS_DIR, fname), await _heicParaJpeg(buffer)) }
        }
        log('📸', `Upload: ${fname}`)
        const url = `/uploads/${fname}`
        resolve(send(res, 200, { url, publicUrl: url }))
      } catch(e) { log('❌','Upload error:',{error:e.message}); resolve(send(res, 400, { error: e.message })) }
    })
  })
}

// ════════════════════════════════════════════════════════
// WHATSAPP
// ════════════════════════════════════════════════════════
function sleep(ms) { return new Promise(r => setTimeout(r, ms)) }
function fillVars(tpl, vars) { let t=tpl; for(const[k,v]of Object.entries(vars))t=t.replaceAll(`{${k}}`,v??''); return t }

const BUTCHERBOX_BASE_URL = (process.env.BUTCHERBOX_BASE_URL || 'https://butcherbox.evocrm.sbs').replace(/\/+$/, '')

function linkCardapioTenant(tid) {
  let slug = '', segmento = ''
  try {
    const row = db.prepare('SELECT slug,segmento FROM tenants WHERE id=?').get(tid)
    slug = row?.slug || ''
    segmento = row?.segmento || ''
  } catch {}
  // Lojas do segmento açougue usam o domínio próprio (butcherbox), em vez
  // do domínio genérico da plataforma — mesmo caminho/parâmetros, só muda
  // a "casa" pra combinar com a marca que o cliente reconhece.
  const base = segmento === 'acougue' ? BUTCHERBOX_BASE_URL : PUBLIC_BASE_URL
  // Link mandado pro cliente continua no formato ?slug= (mais familiar).
  // Isso NÃO reabre o problema de apps instalados se confundindo: o que
  // resolve aquilo é o start_url/scope de DENTRO do manifesto (que
  // continua usando /l/<slug> só internamente) — uma vez que o cliente
  // clica em "Instalar", o app passa a usar o endereço do manifesto, não
  // o link original que ele recebeu.
  // Link curto: https://dominio/<slug>. Os links antigos (index.html?slug=)
  // continuam abrindo normalmente. Slug com caractere diferente, ou igual a
  // um nome usado pelo sistema, segue no formato antigo.
  if (_slugServeLinkCurto(slug)) return `${base}/${slug}`
  const param = slug
    ? `slug=${encodeURIComponent(slug)}`
    : `tenant=${encodeURIComponent(tid || '')}`
  return `${base}/index.html?${param}`
}

// Nomes que não podem virar link curto de loja (são páginas/rotas do sistema)
const _SLUG_RESERVADO = new Set(['admin', 'gestor', 'login', 'api', 'app', 'garcom', 'entregador', 'cozinha', 'kds', 'tv', 'app-tv', 'app-tablet',
  'totem', 'site', 'l', 'c', 'cardapio', 'uploads', 'webhook', 'sse', 'mobile', 'outdoor', 'index', 'estimafood', 'indicador',
  'vissetv', 'marca-vissetv', 'bf-assets', 'node_modules', 'data', 'favicon', 'manifest', 'robots', 'sitemap', '_global', 'system'])
function _slugServeLinkCurto(slug) {
  const s = String(slug || '')
  return /^[A-Za-z0-9][A-Za-z0-9_-]{1,79}$/.test(s) && !_SLUG_RESERVADO.has(s.toLowerCase()) &&
    !fs.existsSync(path.join(__dirname, s))
}

function aplicarLinkCardapioMensagem(text, linkCardapio) {
  let out = String(text || '')
  const hosts = new Set(['estimafood.evocrm.sbs'])
  try {
    const host = new URL(PUBLIC_BASE_URL).host
    if (host) hosts.add(host)
  } catch {}
  for (const host of hosts) {
    const esc = host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    // (?![...]) no fim: não mexe num link que continua com um caminho (ex.: o
    // link curto https://dominio/<slug>), senão ele ficava com o slug repetido.
    out = out.replace(new RegExp(`https?://${esc}(?:/(?:index\\.html)?)?(?:\\?(?:slug|tenant)=[A-Za-z0-9._~-]+)?(?![A-Za-z0-9._~%/-])`, 'gi'), linkCardapio)
    out = out.replace(new RegExp(`(^|[^/])\\b${esc}(?:/(?:index\\.html)?)?(?:\\?(?:slug|tenant)=[A-Za-z0-9._~-]+)?(?![A-Za-z0-9._~%/-])`, 'gi'), (_, prefix) => `${prefix}${linkCardapio}`)
  }
  return out
}

function fillVarsComLinkCardapio(tpl, tid, vars = {}) {
  const linkCardapio = linkCardapioTenant(tid)
  return aplicarLinkCardapioMensagem(fillVars(tpl, {
    ...vars,
    link: linkCardapio,
    link_cardapio: linkCardapio,
    cardapio_link: linkCardapio,
  }), linkCardapio)
}

// ══════════════════════════════════════════════════════════════
// Emojis por contexto do pedido — detecta categoria pelos itens
// ══════════════════════════════════════════════════════════════
// O sistema só tem 2 segmentos no banco (restaurante|acougue), então
// açaiteria/pizzaria/hamburgueria caem em "restaurante" e pegam emojis
// genéricos (🍽️ 👨‍🍳) que ficam estranhos. Esse helper detecta o tipo
// de comida pelos NOMES dos itens e devolve emojis apropriados.
function detectarCategoriaPedido(itemsStr, segmento) {
  if (segmento === 'acougue') {
    return { emojis: ['🥩','🔪','⚖️','🍖','🥓'], lojaEmoji: '🥩' }
  }
  const txt = String(itemsStr || '').toLowerCase()
  // Açaí / sorveteria
  if (/\baça[ií]|\baca[ií]|sorvete|milkshake|açaiteria|açaí na tigela|tigelinha|cremoso|frozen|gelato/.test(txt)) {
    return { emojis: ['🍧','🍨','🥥','🍓','🍌'], lojaEmoji: '🍧' }
  }
  // Pizza
  if (/\bpizz/.test(txt)) {
    return { emojis: ['🍕','🔥','🧀','🍅','✨'], lojaEmoji: '🍕' }
  }
  // Hamburgueria / lanches
  if (/\b(hamb[uú]rguer|hamburgueria|burger|x-|cheese|smash|artesanal|lanche)\b/.test(txt)) {
    return { emojis: ['🍔','🍟','🥤','🔥','✨'], lojaEmoji: '🍔' }
  }
  // Sushi / japonês
  if (/\b(sushi|sashimi|temaki|hot roll|combinado|yakisoba|japon)/.test(txt)) {
    return { emojis: ['🍣','🍱','🍤','🥢','✨'], lojaEmoji: '🍣' }
  }
  // Doces / confeitaria
  if (/\b(bolo|brigadeiro|doce|confeitaria|cupcake|torta|brownie|p[aã]o de mel|pudim)\b/.test(txt)) {
    return { emojis: ['🧁','🍰','🍫','🍪','✨'], lojaEmoji: '🍰' }
  }
  // Cafeteria
  if (/\b(caf[eé]|cappuccino|expresso|latte|moccacino|chocolate quente)\b/.test(txt)) {
    return { emojis: ['☕','🥐','🍩','✨','💛'], lojaEmoji: '☕' }
  }
  // Pastelaria / salgados
  if (/\b(pastel|coxinha|salgado|esfiha|esfirra|kibe|enroladinho|empada)\b/.test(txt)) {
    return { emojis: ['🥟','🌭','🔥','⚡','✨'], lojaEmoji: '🥟' }
  }
  // Comida saudável / saladas / fitness
  if (/\b(salada|fit|saud[aá]vel|natural|wrap|low\s*carb|vegano|vegetariano|bowl)\b/.test(txt)) {
    return { emojis: ['🥗','🥑','🥕','💚','✨'], lojaEmoji: '🥗' }
  }
  // Bebidas / sucos
  if (/\b(suco|smoothie|vitamina|drink|coquetel|caipirinha|cerveja|chopp)\b/.test(txt)) {
    return { emojis: ['🥤','🍹','🍓','✨','💧'], lojaEmoji: '🥤' }
  }
  // Marmita / comida caseira / executivo
  if (/\b(marmita|prato feito|pf|executivo|caseir[ao]|self.service|self.serv)\b/.test(txt)) {
    return { emojis: ['🍱','🍚','🍲','✨','💛'], lojaEmoji: '🍱' }
  }
  // Default genérico (restaurante)
  return { emojis: ['🍽️','👨‍🍳','🔥','⚡','✨'], lojaEmoji: '🍽️' }
}

// Sentinela usado no lugar do nome da instancia Evolution quando a loja usa WuzAPI —
// nunca colide com um nome de instancia de verdade (Evolution nao aceita ":" no nome).
const WUZAPI_SENTINEL = '__WUZAPI__:'

// Decide, por loja, o que passar como "inst" pro sendWA: nome da instancia Evolution
// (comportamento de sempre) ou o sentinela que desvia pra WuzAPI.
function _waInstanceFor(tenantId, cfg) {
  if (tenantId) {
    try {
      if (_tenantWa.isWuzapi(tenantId)) return WUZAPI_SENTINEL + tenantId
    } catch(e) {}
  }
  return cfg?.evo_instance || EVO_INST
}

// Mostra "digitando..." antes de mandar uma mensagem via WuzAPI, pra não
// parecer resposta instantânea de robô — mesmo padrão já usado no bot de
// cobrança (suporte-vendas-bot.js). Na Evolution API isso já é nativo (via
// delay+presence:'composing' na própria chamada de sendText), então esse
// helper só se aplica ao branch WuzAPI, que não tem esse recurso embutido.
async function _wuzDigitando(tenantId, phone, delayMs) {
  try { await _tenantWa.sendPresence(tenantId, phone) } catch (e) {}
  const delay = typeof delayMs === 'number' ? Math.max(0, delayMs) : 1200
  if (delay) await new Promise(r => setTimeout(r, Math.min(delay, 2500)))
}

async function sendWA(phone, text, inst, delayMs, opc = {}) {
  if (typeof inst === 'string' && inst.startsWith(WUZAPI_SENTINEL)) {
    const tenantId = inst.slice(WUZAPI_SENTINEL.length)
    await _wuzDigitando(tenantId, phone, delayMs)
    const _fimEnvio = _tenantWa.marcarEnvio(tenantId, phone, text)
    try {
      const r = await _tenantWa.sendText(tenantId, phone, text, { semPrevia: !!opc.semPrevia })
      const id = typeof r === 'string' ? r : (r?.Id || r?.id || null)
      if (id) _tenantWa.markBotSent(id)
      try {
        const num = phone.replace(/\D/g,'')
        const number = num.startsWith('55') ? num : `55${num}`
        const jid = `${number}@s.whatsapp.net`
        const msgId = id || `wz-${Date.now()}`
        const payload = JSON.stringify({ key:{ remoteJid:jid, id:msgId, fromMe:true }, messageTimestamp: Math.floor(Date.now()/1000), message:{ conversation:text } })
        db.prepare('INSERT OR IGNORE INTO wa_messages (tenant_id, remote_jid, msg_id, payload, from_me, ts) VALUES (?,?,?,?,1,?)')
          .run(tenantId, jid, msgId, payload, Math.floor(Date.now()/1000))
        marcarDirty()
      } catch(e) { log('⚠️','sendWA(wuz) log falhou:', e.message) }
      log('📤',`Enviado (WuzAPI) para ${phone}`)
      return { ok:true, data:{ id } }
    } catch(e) { log('❌','Erro WA (WuzAPI):',{error:e.message}); return { ok:false, error:e.message } }
    finally { _fimEnvio() }
  }
  const instance = inst || EVO_INST
  const num      = phone.replace(/\D/g,'')
  const number   = num.startsWith('55') ? num : `55${num}`
  const headers  = { 'Content-Type':'application/json', apikey: EVO_KEY }
  const delay    = typeof delayMs === 'number' ? Math.max(0, delayMs) : 1000
  const body     = { number, text, delay, linkPreview: false }
  // Avisa que é o robô mandando: sem isso, o eco desta mensagem parecia ser o
  // gestor e o robô ficava 30 min mudo para o cliente
  const _tidEvo = _tenantDaInstancia(instance)
  const _fimEnvio = _tidEvo ? _tenantWa.marcarEnvio(_tidEvo, number, text) : () => {}
  try {
    const r = await fetch(`${EVO_URL}/message/sendText/${instance}`, { method:'POST', headers, body:JSON.stringify(body) })
    const data = await r.json().catch(()=>({}))
    log('📬', `sendWA [${r.status}]:`, JSON.stringify(data).slice(0,200))
    if (r.ok) { _tenantWa.markBotSent(data?.key?.id); log('📤',`Enviado para ${number}`); return { ok:true, data } }
    const legacyBody = { number, textMessage: { text }, options: { delay, presence:'composing', linkPreview:false } }
    const r2   = await fetch(`${EVO_URL}/message/sendText/${instance}`, { method:'POST', headers, body:JSON.stringify(legacyBody) })
    const data2 = await r2.json().catch(()=>({}))
    if (r2.ok) { _tenantWa.markBotSent(data2?.key?.id); log('📤',`Enviado para ${number} (retry)`); return { ok:true, data:data2 } }
    return { ok:false, data:data2 }
  } catch(e) { log('❌','Erro WA:',{error:e.message}); return { ok:false, error:e.message } }
  finally { _fimEnvio() }
}

// Loja dona de uma instância da Evolution
function _tenantDaInstancia(instance) {
  try { return db.prepare('SELECT tenant_id FROM store_config WHERE evo_instance=? LIMIT 1').get(instance)?.tenant_id || '' } catch (e) { return '' }
}

// Envia uma imagem (ex: QR Code do PIX) via Evolution API.
// imageBase64 aceita tanto data URL completa ("data:image/png;base64,...")
// quanto o base64 puro — normaliza antes de enviar.
async function sendWAImage(phone, imageBase64, caption, inst) {
  if (typeof inst === 'string' && inst.startsWith(WUZAPI_SENTINEL)) {
    const tenantId = inst.slice(WUZAPI_SENTINEL.length)
    let _fimEnvio = () => {}
    try {
      await _wuzDigitando(tenantId, phone)
      _fimEnvio = _tenantWa.marcarEnvio(tenantId, phone, caption || '')
      const r = await _tenantWa.sendImage(tenantId, phone, imageBase64, caption)
      const id = typeof r === 'string' ? r : (r?.Id || r?.id || null)
      if (id) _tenantWa.markBotSent(id)
      log('📤',`Imagem enviada (WuzAPI) para ${phone}`)
      return { ok:true, data:{ id } }
    } catch(e) { log('❌','Erro WA imagem (WuzAPI):',{error:e.message}); return { ok:false, error:e.message } }
    finally { _fimEnvio() }
  }
  const instance = inst || EVO_INST
  const num      = phone.replace(/\D/g,'')
  const number   = num.startsWith('55') ? num : `55${num}`
  const headers  = { 'Content-Type':'application/json', apikey: EVO_KEY }
  const media    = String(imageBase64 || '').replace(/^data:image\/\w+;base64,/, '')
  if (!media) return { ok:false, error:'imagem vazia' }
  const body = { number, mediatype:'image', mimetype:'image/png', media, caption: caption || '', fileName: 'pix-qrcode.png' }
  const _tidEvo = _tenantDaInstancia(instance)
  const _fimEnvio = _tidEvo ? _tenantWa.marcarEnvio(_tidEvo, number, caption || '') : () => {}
  try {
    const r = await fetch(`${EVO_URL}/message/sendMedia/${instance}`, { method:'POST', headers, body:JSON.stringify(body) })
    const data = await r.json().catch(()=>({}))
    log('📬', `sendWAImage [${r.status}]:`, JSON.stringify(data).slice(0,200))
    if (r.ok) { _tenantWa.markBotSent(data?.key?.id); log('📤',`Imagem enviada para ${number}`); return { ok:true, data } }
    return { ok:false, data }
  } catch(e) { log('❌','Erro WA imagem:',{error:e.message}); return { ok:false, error:e.message } }
  finally { _fimEnvio() }
}

// Envia lista/botões interativos nativos do WhatsApp — só existe pra WuzAPI hoje
// (Evolution/Baileys não tem esse envio implementado aqui). Usado pelo catálogo
// interativo do pedido por voz (categorias, itens, sabores de pizza). Retorna
// false (em vez de lançar) quando o envio falha ou o tenant não é WuzAPI, pra
// quem chamou poder cair de volta pro texto simples sem quebrar o fluxo.
async function sendWAList(phone, inst, opts) {
  if (typeof inst !== 'string' || !inst.startsWith(WUZAPI_SENTINEL)) return false
  const tenantId = inst.slice(WUZAPI_SENTINEL.length)
  try {
    await _wuzDigitando(tenantId, phone)
    const _fimEnvio = _tenantWa.marcarEnvio(tenantId, phone, null)
    const r = await _tenantWa.sendList(tenantId, phone, opts).finally(_fimEnvio)
    const id = typeof r === 'string' ? r : (r?.Id || r?.id || null)
    if (id) _tenantWa.markBotSent(id)
    return true
  } catch (e) { log('⚠️', '[VOZ] sendList falhou:', e.message); return false }
}
async function sendWAButtons(phone, inst, opts) {
  if (typeof inst !== 'string' || !inst.startsWith(WUZAPI_SENTINEL)) return false
  const tenantId = inst.slice(WUZAPI_SENTINEL.length)
  try {
    await _wuzDigitando(tenantId, phone)
    const _fimEnvio = _tenantWa.marcarEnvio(tenantId, phone, null)
    const r = await _tenantWa.sendButtons(tenantId, phone, opts).finally(_fimEnvio)
    const id = typeof r === 'string' ? r : (r?.Id || r?.id || null)
    if (id) _tenantWa.markBotSent(id)
    return true
  } catch (e) { log('⚠️', '[VOZ] sendButtons falhou:', e.message); return false }
}
// Carrossel nativo (cartões com foto + botão). Se a WuzAPI não tiver o
// endpoint (404/405), não tenta de novo por 30 minutos.
let _waCarrosselOffAte = 0
async function sendWACarousel(phone, inst, opts) {
  if (typeof inst !== 'string' || !inst.startsWith(WUZAPI_SENTINEL)) return false
  if (Date.now() < _waCarrosselOffAte) { log('ℹ️', '[VOZ] carrossel pausado: a WuzAPI respondeu que não tem o envio de carrossel (tenta de novo em até 30 min)'); return false }
  const tenantId = inst.slice(WUZAPI_SENTINEL.length)
  try {
    await _wuzDigitando(tenantId, phone)
    const _fimEnvio = _tenantWa.marcarEnvio(tenantId, phone, null)
    const r = await _tenantWa.sendCarousel(tenantId, phone, opts).finally(_fimEnvio)
    const id = typeof r === 'string' ? r : (r?.Id || r?.id || null)
    if (id) _tenantWa.markBotSent(id)
    return true
  } catch (e) {
    if (e.status === 404 || e.status === 405) _waCarrosselOffAte = Date.now() + 30 * 60 * 1000
    log('⚠️', '[VOZ] sendCarousel falhou:', e.message)
    return false
  }
}

// Mensagem com o link do cardápio. PADRÃO: texto normal com o link.
// O card com botão "Cardápio completo" ficou DESLIGADO: em vários celulares o
// WhatsApp descartava a mensagem em silêncio (a WuzAPI dizia "enviado", o
// cliente não recebia nada, nem a saudação, que ia dentro do card).
// Para voltar a usar o botão: variável de ambiente WA_BOTAO_CARDAPIO=1.
//
// Mensagem com botão é instável no WhatsApp (não é a API oficial): às vezes a
// WuzAPI diz "enviado" e o aparelho do cliente não mostra nada. Por isso:
//  - se a WuzAPI der erro ou não devolver o ID da mensagem, vai o link em texto;
//  - se o cardápio já foi com botão para este cliente nas últimas 12 horas
//    (ele pediu de novo = provavelmente não apareceu), vai o link em texto.
const _cardapioComBotao = new Map() // "loja:telefone" -> quando foi o botão
const CARDAPIO_BOTAO_JANELA = 12 * 3600 * 1000
async function sendWALinkCardapio(phone, inst, tenantId, texto, link, delayMs, extras = []) {
  const chaveBotao = `${tenantId}:${String(phone || '').replace(/\D/g, '').slice(-11)}`
  const ultimoBotao = _cardapioComBotao.get(chaveBotao)
  const jaFoiComBotao = !!ultimoBotao && Date.now() - ultimoBotao < CARDAPIO_BOTAO_JANELA
  if (_cardapioComBotao.size > 5000) { const lim = Date.now() - CARDAPIO_BOTAO_JANELA; for (const [k, t] of _cardapioComBotao) if (t < lim) _cardapioComBotao.delete(k) }
  const usaBotao = process.env.WA_BOTAO_CARDAPIO === '1' && link && String(texto || '').includes(link) &&
    typeof inst === 'string' && inst.startsWith(WUZAPI_SENTINEL) && !jaFoiComBotao
  if (jaFoiComBotao && link && String(texto || '').includes(link)) log('ℹ️', `Cardápio de novo para ${phone}: agora vai o link em texto (o botão pode não ter aparecido no aparelho do cliente)`)
  if (usaBotao) {
    const esc = link.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    // "Cardápio: <link>" numa linha só some inteira (o botão já diz isso);
    // nas frases, sai só o link e os dois-pontos antes dele.
    const corpo = String(texto)
      .replace(new RegExp(`(^|\\n)[ \\t]*[^\\n:]{0,20}:[ \\t]*${esc}[ \\t]*(?=\\n|$)`, 'g'), '$1')
      .replace(new RegExp(`[ \\t]*:?[ \\t]*(?:\\n[ \\t]*)?${esc}[ \\t]*`, 'g'), ' ')
      .replace(/[ \t]+\n/g, '\n').replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim()
    let imagem
    try {
      const arq = await Promise.race([_ogGerar(tenantId), new Promise(r => setTimeout(() => r(null), 25000))])
      if (arq && fs.existsSync(arq)) imagem = ogImagemUrl(tenantId)
      else log('⚠️', `Card do cardápio sem imagem (ainda não ficou pronta) [${tenantId}]`)
    } catch (e) {}
    await _wuzDigitando(tenantId, phone, delayMs)
    try {
      setTimeout(_tenantWa.marcarEnvio(tenantId, phone, null), 60000)
      const r = await _tenantWa.sendButtons(tenantId, phone, {
        text: corpo || 'Confira nosso cardápio',
        image: imagem,
        buttons: [{ type: 'url', id: 'abrir_cardapio', text: 'Cardápio completo', url: link }, ...extras]
      })
      const id = typeof r === 'string' ? r : (r?.Id || r?.id || null)
      if (!id) throw new Error('a WuzAPI não confirmou o envio (sem ID da mensagem)')
      _tenantWa.markBotSent(id)
      _cardapioComBotao.set(chaveBotao, Date.now())
      try {
        const num = phone.replace(/\D/g, '')
        const number = num.startsWith('55') ? num : `55${num}`
        const jid = `${number}@s.whatsapp.net`
        const msgId = id || `wz-${Date.now()}`
        const payload = JSON.stringify({ key: { remoteJid: jid, id: msgId, fromMe: true }, messageTimestamp: Math.floor(Date.now() / 1000), message: { conversation: texto } })
        db.prepare('INSERT OR IGNORE INTO wa_messages (tenant_id, remote_jid, msg_id, payload, from_me, ts) VALUES (?,?,?,?,1,?)')
          .run(tenantId, jid, msgId, payload, Math.floor(Date.now() / 1000))
        marcarDirty()
      } catch (e) {}
      log('📤', `Cardápio com botão (WuzAPI) para ${phone} [id ${id}]`)
      return { ok: true }
    } catch (e) {
      log('⚠️', 'Botão do cardápio falhou, mandando link em texto:', e.message)
      return sendWA(phone, texto, inst, 0)
    }
  }
  return sendWA(phone, texto, inst, delayMs)
}

// Marca mensagem do cliente como "lida" (✓✓ azul) na Evolution API.
// Faz parte do fluxo humanizado: leitura → pausa → digitando → resposta.
// Falha silenciosamente se o endpoint não estiver disponível ou o ID
// for inválido — não bloqueia a resposta principal.
async function markAsRead(phone, msgId, inst) {
  if (!msgId) return
  if (typeof inst === 'string' && inst.startsWith(WUZAPI_SENTINEL)) return // WuzAPI: sem endpoint de leitura ainda — no-op silencioso
  const instance = inst || EVO_INST
  const num      = phone.replace(/\D/g,'')
  const number   = num.startsWith('55') ? num : `55${num}`
  const headers  = { 'Content-Type':'application/json', apikey: EVO_KEY }
  try {
    await fetch(`${EVO_URL}/chat/markMessageAsRead/${instance}`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        readMessages: [{ remoteJid: `${number}@s.whatsapp.net`, fromMe: false, id: msgId }]
      })
    })
  } catch(e) { /* silencioso — endpoint pode não existir em algumas versões */ }
}

// Helper: delay variável pra notificações automáticas (0.8s a 3.0s).
// Evita padrão de bot: hoje cada notificação saía com delay fixo de 1s,
// fazendo o WhatsApp identificar facilmente o número como automatizado.
// Cada chamada retorna um valor levemente diferente, então mesmo quando
// 5 status do pedido saem em sequência, cada um tem latência única.
function _autoDelayMs() {
  return 800 + Math.floor(Math.random() * 2200)
}

const _anivLast = new Map()
async function checarAniv() {
  const tenants = db.prepare("SELECT id FROM tenants WHERE ativo=1").all()
  for (const t of tenants) {
    try {
      const cfg  = db.prepare("SELECT evo_automacoes,evo_aniv_last,evo_instance FROM store_config WHERE tenant_id=?").get(t.id)
      if (!cfg) continue
      const auto = jsonParse(cfg.evo_automacoes)||{}, ca=auto['aniversario']||{}
      if (ca.on===false) continue
      const now   = new Date(new Date().toLocaleString('en-US',{timeZone:'America/Sao_Paulo'}))
      const today = `${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`
      const hora  = `${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}`
      if (_anivLast.get(t.id)===today||cfg.evo_aniv_last===today) continue
      if (hora<(auto._aniv_hora||'09:00')) continue
      _anivLast.set(t.id, today)
      const deF  = db.prepare("SELECT name,phone FROM fidelidade WHERE tenant_id=? AND birthday IS NOT NULL AND phone IS NOT NULL").all(t.id).filter(c=>c.birthday?.slice(5)===today)
      const deC  = db.prepare("SELECT name,phone FROM customers WHERE tenant_id=? AND birthday IS NOT NULL AND phone IS NOT NULL").all(t.id).filter(c=>c.birthday?.slice(5)===today)
      const seen = new Set(deF.map(c=>c.phone))
      const anivs = [...deF,...deC.filter(c=>!seen.has(c.phone))]
      if (!anivs.length) { db.prepare("UPDATE store_config SET evo_aniv_last=? WHERE tenant_id=?").run(today,t.id); continue }
      const inst = _waInstanceFor(t.id, cfg)
      // Envia aniversários com delay variável entre cada cliente (3-7s)
      // pra não disparar 50 mensagens em rajada quando há muitos aniversariantes.
      // Antes: sleep fixo de 1.5s = padrão detectável de bot.
      for (const c of anivs) {
        await sendWA(c.phone, fillVars(ca.msg,{nome:c.name}), inst, _autoDelayMs())
        await sleep(3000 + Math.floor(Math.random() * 4000))  // 3-7s entre cada cliente
      }
      db.prepare("UPDATE store_config SET evo_aniv_last=? WHERE tenant_id=?").run(today,t.id)
      log('🎂',`Aniversários tenant ${t.id}: ${anivs.length} enviados`)
    } catch(e) { log('❌',`Erro aniv ${t.id}:`,{error:e.message}) }
  }
}

// ════════════════════════════════════════════════════════
// FOLLOW-UP PEDIDO PERDIDO
// ════════════════════════════════════════════════════════
// Cliente mandou mensagem no WhatsApp mas não fez pedido em 10 min → manda follow-up.
// Roda a cada 60s. Busca contatos cuja última mensagem no wa_messages é do cliente
// (from_me=0) há 10-15 minutos, e que não criaram pedido nem receberam resposta depois.
// Idempotente via tabela wa_followup_sent (UNIQUE por tenant+phone+anchor_ts).
async function checarPedidoPerdido() {
  const tenants = db.prepare("SELECT id FROM tenants WHERE ativo=1").all()
  const agora = Math.floor(Date.now()/1000)
  const janelaIni = agora - 15*60  // não olha mais longe que 15min atrás
  const janelaFim = agora - 10*60  // última msg precisa ter pelo menos 10min
  for (const t of tenants) {
    try {
      const cfg = db.prepare("SELECT evo_automacoes, evo_instance FROM store_config WHERE tenant_id=?").get(t.id)
      if (!cfg) continue
      const auto = jsonParse(cfg.evo_automacoes)||{}
      const pp   = auto['pedido_perdido']||{}
      if (pp.on === false) continue                  // desligado
      if (!pp.msg || !pp.msg.trim()) continue        // sem template configurado
      if (isLojaAbertaServer(t.id).recesso) continue // de recesso: não chama o cliente pra pedir
      const inst = _waInstanceFor(t.id, cfg)
      // Pega, por JID, a última mensagem (maior ts) dentro da janela, só se for do cliente (from_me=0)
      const rows = db.prepare(`
        SELECT w.remote_jid, w.ts, w.from_me
        FROM wa_messages w
        WHERE w.tenant_id = ?
          AND w.ts BETWEEN ? AND ?
          AND w.ts = (
            SELECT MAX(w2.ts) FROM wa_messages w2
            WHERE w2.tenant_id = w.tenant_id AND w2.remote_jid = w.remote_jid
          )
          AND w.from_me = 0
      `).all(t.id, janelaIni, janelaFim)
      if (!rows.length) continue
      for (const r of rows) {
        const jid   = r.remote_jid
        const phone = jid.replace('@s.whatsapp.net','').replace('@c.us','')
        if (!phone || !/^\d{10,15}$/.test(phone)) continue
        // Idempotência: já enviou pra este cliente nesta janela?
        const already = db.prepare(
          "SELECT 1 FROM wa_followup_sent WHERE tenant_id=? AND phone=? AND tipo='pedido_perdido' AND anchor_ts=?"
        ).get(t.id, phone, r.ts)
        if (already) continue
        // Cliente já pediu depois da mensagem? (compara ISO->epoch)
        const pedidoRecente = db.prepare(`
          SELECT 1 FROM orders
          WHERE tenant_id=? AND phone=?
            AND CAST(strftime('%s', created_at) AS INTEGER) >= ?
        `).get(t.id, phone, r.ts)
        if (pedidoRecente) continue
        // Pausa humana ativa? (gestor assumiu via WA ou chat — mesma lógica da IA)
        const pausaKey = `pausa:${t.id}:${phone}`
        const pausaAt  = _pausaHumano.get(pausaKey)
        if (pausaAt && (Date.now()-pausaAt) < 30*60*1000) continue
        // Envia
        const nomeRow = db.prepare("SELECT name FROM customers WHERE tenant_id=? AND phone=? ORDER BY id DESC LIMIT 1").get(t.id, phone)
        const nome = (nomeRow?.name || '').split(' ')[0] || 'tudo bem'
        const texto = fillVarsComLinkCardapio(pp.msg, t.id, { nome })
        const r2 = await sendWA(phone, texto, inst)
        // Marca como enviado mesmo em falha pra não ficar tentando infinitamente
        try {
          db.prepare(
            "INSERT OR IGNORE INTO wa_followup_sent (tenant_id, phone, tipo, anchor_ts) VALUES (?,?,?,?)"
          ).run(t.id, phone, 'pedido_perdido', r.ts)
          marcarDirty()
        } catch(e) {}
        log(r2.ok?'💤':'⚠️', `[FOLLOWUP] pedido_perdido ${phone} tenant=${t.id} ok=${r2.ok}`)
        await sleep(1500)
      }
    } catch(e) { log('❌','[FOLLOWUP] erro tenant '+t.id+':',{error:e.message}) }
  }
  // Limpa registros com mais de 7 dias
  try {
    db.prepare("DELETE FROM wa_followup_sent WHERE sent_at < datetime('now','-7 days')").run()
  } catch(e) {}
}

const processed = new Set()
setInterval(() => { if (processed.size > 5000) processed.clear() }, 60 * 60 * 1000)

function registrarStatusPedido(tid, orderId, oldStatus, newStatus, meta = {}) {
  if (!tid || !orderId || !newStatus || oldStatus === newStatus) return
  try {
    db.prepare(`INSERT INTO order_status_history
      (tenant_id, order_id, old_status, new_status, actor_type, actor_id, actor_name, origem, note)
      VALUES (?,?,?,?,?,?,?,?,?)`).run(
        tid,
        orderId,
        oldStatus || null,
        newStatus,
        meta.actor_type || 'gestor',
        meta.actor_id || null,
        meta.actor_name || null,
        meta.origem || 'order-status',
        meta.note || null
      )
    marcarDirty()
  } catch(e) {
    log('⚠️', 'Historico de status falhou:', e.message)
  }
}

function chatNormalizePhone(value) {
  return String(value || '').replace(/\D/g, '')
}

function chatPhoneMatches(saved, incoming) {
  const a = chatNormalizePhone(saved)
  const b = chatNormalizePhone(incoming)
  if (!a || !b) return false
  return a === b || a.slice(-8) === b.slice(-8)
}

function chatStatusLabel(status) {
  return ({
    aguardando_pix: 'Aguardando PIX',
    aguardando_cartao: 'Aguardando cartao',
    analise: 'Em analise',
    producao: 'Em preparo',
    pronto: 'Pedido pronto',
    saiu: 'Saiu para entrega',
    entregue: 'Entregue',
    finalizado: 'Finalizado',
    cancelado: 'Cancelado',
    mesa_aberta: 'Mesa aberta'
  })[String(status || '')] || String(status || 'Status')
}

function chatBrasiliaTime(dateLike) {
  const raw = String(dateLike || '').trim()
  const iso = raw ? raw.replace(' ', 'T') : ''
  const d = iso ? new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? iso : iso + 'Z') : new Date()
  const valid = Number.isFinite(d.getTime()) ? d : new Date()
  return valid.toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'America/Sao_Paulo'
  })
}

function chatStatusClientText(order, status) {
  const label = chatStatusLabel(status)
  const num = numeroPedidoChat({ ...order, status }, { fallback: true })
  const prefix = num ? `Pedido #${num}` : 'Seu pedido'
  const when = chatBrasiliaTime()
  const details = ({
    aguardando_pix: 'Estamos aguardando a confirmacao do pagamento via PIX para seguir com o pedido.',
    aguardando_cartao: 'Estamos aguardando a confirmacao do pagamento no cartao para seguir com o pedido.',
    analise: 'Recebemos seu pedido e a loja ja vai conferir as informacoes.',
    producao: 'Seu pedido foi confirmado e ja esta em preparo.',
    pronto: 'Seu pedido esta pronto. Se for retirada, pode se dirigir a loja; se for entrega, ele seguira para o envio.',
    saiu: 'Seu pedido saiu para entrega. Fique atento ao telefone e ao endereco informado.',
    entregue: 'Seu pedido foi marcado como entregue. Obrigado pela preferencia.',
    finalizado: 'Seu pedido foi finalizado. Agradecemos pela preferencia.',
    cancelado: 'Seu pedido foi cancelado. Se tiver qualquer duvida, fale com a loja por aqui.'
  })[String(status || '')] || `Seu pedido foi atualizado para: ${label}.`
  return `${prefix} atualizado: ${label}.\n${details}\nAtualizado as ${when} (horario de Brasilia).`
}

function chatOrderItemsText(order) {
  try {
    const items = Array.isArray(order?.items) ? order.items : JSON.parse(order?.items || '[]')
    return (items || [])
      .filter(i => i && i.item_status !== 'cancelado' && i.status !== 'cancelado')
      .map(i => {
        const qty = i.qty || i.quantity || 1
        const name = i.name || i.nome || 'Item'
        const obs = String(i.obs || '').trim()
        return obs ? `${qty}x ${name} (${obs})` : `${qty}x ${name}`
      })
      .join(', ')
  } catch {
    return ''
  }
}

function chatOrderPublic(order) {
  if (!order) return null
  const num = numeroPedidoChat(order, { fallback: true })
  return {
    id: order.id,
    order_num: order.order_num || null,
    num: num || null,
    client: order.client || '',
    phone: order.phone || '',
    addr: order.addr || '',
    status: order.status || '',
    status_label: chatStatusLabel(order.status),
    pag: order.pag || '',
    total: parseFloat(order.total || 0),
    taxa: parseFloat(order.taxa || 0),
    items_text: chatOrderItemsText(order),
    created_at: order.created_at || null,
    updated_at: order.updated_at || null
  }
}

function chatThreadPublic(thread, order = null) {
  const publicOrder = order ? chatOrderPublic(order) : null
  let lastMessage = thread?.last_message || ''
  const publicNum = publicOrder?.num || ''
  const internalId = Number(order?.id || thread?.order_id || 0)
  if (publicNum && internalId && Number(publicNum) !== internalId) {
    lastMessage = String(lastMessage).replace(new RegExp(`(Pedido\\s*#)${internalId}(\\b)`, 'gi'), `$1${publicNum}$2`)
  } else if (!publicNum && internalId) {
    lastMessage = String(lastMessage).replace(new RegExp(`Pedido\\s*#${internalId}\\b`, 'gi'), 'Pedido')
  }
  if (!thread) return null
  return {
    id: thread.id,
    tenant_id: thread.tenant_id,
    order_id: thread.order_id,
    order_num: order ? (publicOrder?.order_num || null) : (thread.order_num || null),
    client: thread.client || '',
    phone: thread.phone || '',
    status: thread.status || 'open',
    last_message: lastMessage,
    last_sender: thread.last_sender || '',
    last_at: thread.last_at || thread.updated_at || thread.created_at || null,
    unread_store: parseInt(thread.unread_store || 0),
    unread_client: parseInt(thread.unread_client || 0),
    created_at: thread.created_at || null,
    updated_at: thread.updated_at || null,
    order: publicOrder
  }
}

function chatMessagePublic(row, order = null) {
  if (!row) return null
  let body = row.body || ''
  let publicNum = order ? numeroPedidoChat(order, { fallback: true }) : ''
  const orderId = Number(order?.id || row.order_id || 0)
  if (!publicNum && orderId && row.tenant_id) {
    try {
      const msgOrder = db.prepare('SELECT id,tenant_id,order_num,status,pag FROM orders WHERE id=? AND tenant_id=?').get(orderId, row.tenant_id)
      publicNum = numeroPedidoChat(msgOrder, { fallback: true })
    } catch {}
  }
  if (publicNum && orderId && Number(publicNum) !== orderId) {
    body = String(body).replace(new RegExp(`(Pedido\\s*#)${orderId}(\\b)`, 'gi'), `$1${publicNum}$2`)
  } else if (!publicNum && orderId) {
    body = String(body).replace(new RegExp(`Pedido\\s*#${orderId}\\b`, 'gi'), 'Pedido')
  }
  return {
    id: row.id,
    tenant_id: row.tenant_id,
    thread_id: row.thread_id,
    order_id: row.order_id,
    sender: row.sender,
    author_name: row.author_name || '',
    body,
    kind: row.kind || 'text',
    created_at: row.created_at || null
  }
}

function chatEnsureThreadFromOrder(order, override = {}) {
  if (!order?.tenant_id || !order?.id) return null
  const phone = chatNormalizePhone(override.phone || order.phone)
  if (!phone) return null
  const client = String(override.client || order.client || '').trim()
  const hasOrderNumField = Object.prototype.hasOwnProperty.call(order, 'order_num')
  const incomingOrderNum = hasOrderNumField ? (order.order_num || null) : undefined
  const existing = db.prepare('SELECT * FROM order_chat_threads WHERE tenant_id=? AND order_id=? ORDER BY id DESC LIMIT 1').get(order.tenant_id, order.id)
  if (existing) {
    const threadOrderNum = hasOrderNumField ? incomingOrderNum : (existing.order_num || null)
    db.prepare(`UPDATE order_chat_threads
      SET order_num=?,
          client=CASE WHEN ?!='' THEN ? ELSE client END,
          phone=CASE WHEN ?!='' THEN ? ELSE phone END,
          updated_at=datetime('now')
      WHERE id=? AND tenant_id=?`)
      .run(threadOrderNum, client, client, phone, phone, existing.id, order.tenant_id)
  } else {
    db.prepare(`INSERT INTO order_chat_threads
      (tenant_id, order_id, order_num, client, phone, updated_at)
      VALUES (?,?,?,?,?,datetime('now'))`)
      .run(order.tenant_id, order.id, incomingOrderNum || null, client, phone)
  }
  return db.prepare('SELECT * FROM order_chat_threads WHERE tenant_id=? AND order_id=?').get(order.tenant_id, order.id)
}

function chatEnsureThreadFromLead(tenantId, override = {}) {
  const tid = String(tenantId || '').trim()
  const phone = chatNormalizePhone(override.phone)
  if (!tid || !phone) return null
  const client = String(override.client || '').trim()
  const existing = db.prepare(`SELECT * FROM order_chat_threads
    WHERE tenant_id=? AND order_id=0 AND phone=?
    ORDER BY id DESC LIMIT 1`).get(tid, phone)
  if (existing) {
    db.prepare(`UPDATE order_chat_threads
      SET client=CASE WHEN ?!='' THEN ? ELSE client END,
          updated_at=datetime('now')
      WHERE id=? AND tenant_id=?`)
      .run(client, client, existing.id, tid)
    return db.prepare('SELECT * FROM order_chat_threads WHERE id=? AND tenant_id=?').get(existing.id, tid)
  }
  const ins = db.prepare(`INSERT INTO order_chat_threads
    (tenant_id, order_id, order_num, client, phone, status, updated_at)
    VALUES (?,0,NULL,?,?, 'open', datetime('now'))`).run(tid, client, phone)
  return db.prepare('SELECT * FROM order_chat_threads WHERE id=? AND tenant_id=?').get(ins.lastInsertRowid, tid)
}

function chatBroadcastMessage(thread, message, order = null) {
  if (!thread || !message) return
  const payload = {
    thread: chatThreadPublic(thread, order),
    message: chatMessagePublic(message, order),
    order: chatOrderPublic(order)
  }
  const tid = thread.tenant_id
  sseBroadcast(`chat-rt:${tid}`, 'chat:message', payload)
  const phone = chatNormalizePhone(thread.phone)
  if (phone) {
    sseBroadcast(`chat-client:${tid}:${thread.order_id || 0}:${phone}`, 'chat:message', payload)
    if (Number(thread.order_id || 0) !== 0) sseBroadcast(`chat-client:${tid}:0:${phone}`, 'chat:message', payload)
  }
}

function chatAddMessageFromOrder(order, opts = {}) {
  if (!order?.tenant_id || !order?.id) return null
  const body = String(opts.body || '').trim()
  if (!body) return null
  try {
    const thread = chatEnsureThreadFromOrder(order, opts)
    if (!thread) return null
    const sender = ['client','store','system'].includes(opts.sender) ? opts.sender : 'system'
    const kind = ['text','status','system'].includes(opts.kind) ? opts.kind : 'text'
    if (opts.skipDuplicate) {
      const dup = db.prepare(`SELECT id FROM order_chat_messages
        WHERE tenant_id=? AND order_id=? AND sender=? AND kind=? AND body=?
        ORDER BY id DESC LIMIT 1`).get(order.tenant_id, order.id, sender, kind, body)
      if (dup) return null
    }
    const author = String(opts.author_name || '').trim()
    const ins = db.prepare(`INSERT INTO order_chat_messages
      (tenant_id, thread_id, order_id, sender, author_name, body, kind)
      VALUES (?,?,?,?,?,?,?)`)
      .run(order.tenant_id, thread.id, order.id, sender, author, body.slice(0, 1200), kind)
    const msg = db.prepare('SELECT * FROM order_chat_messages WHERE id=?').get(ins.lastInsertRowid)
    const incStore = sender === 'client' ? 1 : 0
    const incClient = sender === 'client' ? 0 : 1
    db.prepare(`UPDATE order_chat_threads
      SET last_message=?, last_sender=?, last_at=datetime('now'), updated_at=datetime('now'),
          unread_store=COALESCE(unread_store,0)+?,
          unread_client=COALESCE(unread_client,0)+?
      WHERE id=? AND tenant_id=?`)
      .run(msg.body, sender, incStore, incClient, thread.id, order.tenant_id)
    const updatedThread = db.prepare('SELECT * FROM order_chat_threads WHERE id=? AND tenant_id=?').get(thread.id, order.tenant_id)
    marcarDirty()
    chatBroadcastMessage(updatedThread, msg, order)
    return { thread: updatedThread, message: msg }
  } catch(e) {
    log('WARN', 'Chat interno falhou:', e.message)
    return null
  }
}

function chatAddMessageToThread(thread, opts = {}, order = null) {
  if (!thread?.tenant_id || !thread?.id) return null
  const body = String(opts.body || '').trim()
  if (!body) return null
  try {
    const sender = ['client','store','system'].includes(opts.sender) ? opts.sender : 'system'
    const kind = ['text','status','system','assistant'].includes(opts.kind) ? opts.kind : 'text'
    if (opts.skipDuplicate) {
      const dup = db.prepare(`SELECT id FROM order_chat_messages
        WHERE tenant_id=? AND thread_id=? AND sender=? AND kind=? AND body=?
        ORDER BY id DESC LIMIT 1`).get(thread.tenant_id, thread.id, sender, kind, body)
      if (dup) return null
    }
    const author = String(opts.author_name || '').trim()
    const orderId = parseInt(thread.order_id || order?.id || 0, 10) || 0
    const ins = db.prepare(`INSERT INTO order_chat_messages
      (tenant_id, thread_id, order_id, sender, author_name, body, kind)
      VALUES (?,?,?,?,?,?,?)`)
      .run(thread.tenant_id, thread.id, orderId, sender, author, body.slice(0, 1200), kind)
    const msg = db.prepare('SELECT * FROM order_chat_messages WHERE id=?').get(ins.lastInsertRowid)
    const incStore = sender === 'client' ? 1 : 0
    const incClient = sender === 'client' ? 0 : 1
    db.prepare(`UPDATE order_chat_threads
      SET last_message=?, last_sender=?, last_at=datetime('now'), updated_at=datetime('now'),
          unread_store=COALESCE(unread_store,0)+?,
          unread_client=COALESCE(unread_client,0)+?
      WHERE id=? AND tenant_id=?`)
      .run(msg.body, sender, incStore, incClient, thread.id, thread.tenant_id)
    const updatedThread = db.prepare('SELECT * FROM order_chat_threads WHERE id=? AND tenant_id=?').get(thread.id, thread.tenant_id)
    marcarDirty()
    chatBroadcastMessage(updatedThread, msg, order)
    return { thread: updatedThread, message: msg }
  } catch(e) {
    log('WARN', 'Chat interno falhou:', e.message)
    return null
  }
}

function chatNotifyOrderCreated(order) {
  if (!order?.phone) return null
  const num = numeroPedidoChat(order, { fallback: true })
  const body = num
    ? `Pedido #${num} recebido pela loja.`
    : 'Pedido recebido pela loja. Aguardando confirmacao do pagamento.'
  return chatAddMessageFromOrder(order, {
    sender: 'system',
    kind: 'status',
    body,
    skipDuplicate: true
  })
}

function chatNotifyOrderStatus(tid, order, oldStatus, newStatus) {
  if (!order?.phone || !newStatus || oldStatus === newStatus) return null
  const withTid = { ...order, tenant_id: order.tenant_id || tid, status: newStatus }
  return chatAddMessageFromOrder({ ...order, tenant_id: order.tenant_id || tid, status: newStatus }, {
    sender: 'system',
    kind: 'status',
    body: chatStatusClientText(withTid, newStatus),
    skipDuplicate: true
  })
}

// Pedido nesses status já consumiu o estoque. 'mesa_aberta' entra aqui porque a
// comanda de mesa fica aberta durante todo o atendimento: sem isso a bebida só
// saía do estoque quando a mesa pagava a conta.
const STATUS_BAIXA_ESTOQUE = new Set(['producao','pronto','saiu','entregue','finalizado','mesa_aberta'])
// Pedido cancelado devolve ao estoque o que já tinha sido baixado por ele.
const STATUS_DEVOLVE_ESTOQUE = new Set(['cancelado'])

function _estoqueNum(v, fallback = 0) {
  const n = typeof v === 'string' ? parseFloat(v.replace(',', '.')) : parseFloat(v)
  return Number.isFinite(n) ? n : fallback
}

function _estoqueRound(v) {
  return Math.round((_estoqueNum(v) + Number.EPSILON) * 10000) / 10000
}

function _parseOrderItemsEstoque(items) {
  if (Array.isArray(items)) return items
  try {
    const parsed = items ? JSON.parse(items) : []
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function _estoqueNormName(v) {
  return String(v || '')
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function _orderItemProductId(item) {
  const raw = item?.menu_item_id ?? item?.product_id ?? item?.produto_id ?? item?.id ?? null
  const s = String(raw ?? '').trim()
  if (!/^\d+$/.test(s)) return null
  const n = parseInt(s, 10)
  return n > 0 ? n : null
}

// Datas do SQLite vêm como 'YYYY-MM-DD HH:MM:SS' em UTC; as do navegador, em ISO.
function _estoqueMs(v) {
  const s = String(v || '').trim()
  if (!s) return 0
  const t = Date.parse(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s) ? s.replace(' ', 'T') + 'Z' : s)
  return Number.isFinite(t) ? t : 0
}

// Unidades de cada produto que o pedido tem agora (sem os itens cancelados).
// Pizza meio a meio chega como "Sabor A / Sabor B": conta metade para cada sabor.
function _estoqueLinhasDoPedido(tid, order) {
  const rawItems = _parseOrderItemsEstoque(order.items)
    .filter(i => i && !i.cancelado && i.status !== 'cancelado' && i.item_status !== 'cancelado')
  if (!rawItems.length) return []
  const orderMs = _estoqueMs(order.created_at)
  let nameToId = null
  const idPorNome = (nome) => {
    if (!nameToId) {
      nameToId = new Map()
      for (const p of db.prepare('SELECT id,name FROM menu_items WHERE tenant_id=?').all(tid)) {
        const key = _estoqueNormName(p.name)
        if (key) nameToId.set(key, nameToId.has(key) ? null : p.id)
      }
    }
    return nameToId.get(_estoqueNormName(nome)) || null
  }
  const linhas = []
  for (const item of rawItems) {
    const qty = _estoqueNum(item.qty ?? item.quantity ?? item.qtd ?? 1, 1)
    if (!(qty > 0)) continue
    const ms = _estoqueMs(item.added_at) || orderMs
    const nome = String(item.name || item.nome || '')
    if (nome.includes(' / ')) {
      const partes = nome.split(' / ').map(p => p.trim()).filter(Boolean)
      const ids = partes.map(idPorNome)
      if (partes.length > 1 && ids.every(Boolean)) {
        for (const pid of ids) linhas.push({ productId: pid, qty: qty / partes.length, ms })
        continue
      }
    }
    const productId = _orderItemProductId(item) || idPorNome(nome)
    if (productId) linhas.push({ productId, qty, ms })
  }
  return linhas
}

// Deixa o estoque de acordo com o que o pedido tem AGORA. Pode ser chamada
// quantas vezes for preciso para o mesmo pedido: ela compara o que já foi
// baixado com o que o pedido pede e lança só a diferença.
//   - item acrescentado depois (comanda de mesa, "adicionar item") -> baixa o que faltava
//   - item cancelado ou retirado                                  -> devolve
//   - pedido cancelado                                            -> devolve tudo
// Cada pedido tem no máximo uma linha de 'saida' e uma de 'estorno' por
// ingrediente/produto (é o que a UNIQUE da tabela permite); prod_qty guarda
// quantas unidades do produto a linha cobre.
function aplicarBaixaEstoquePedido(tid, order, origem = 'pedido') {
  if (!tid || !order?.id) return { baixados: 0, ignorado: true }
  const status = String(order.status || '')
  const consome = STATUS_BAIXA_ESTOQUE.has(status)
  const devolve = STATUS_DEVOLVE_ESTOQUE.has(status)
  if (!consome && !devolve) return { baixados: 0, ignorado: true }
  try {
    const existentes = db.prepare(
      "SELECT * FROM estoque_movimentos WHERE tenant_id=? AND order_id=? AND tipo IN ('saida','estorno')"
    ).all(tid, order.id)
    if (devolve && !existentes.length) return { baixados: 0 }

    const linhas = consome ? _estoqueLinhasDoPedido(tid, order) : []
    const productIds = [...new Set(linhas.map(l => l.productId))]
    const receitas = productIds.length ? db.prepare(`
      SELECT r.item_id, r.estoque_id, r.qty, r.created_at
      FROM estoque_receitas r
      JOIN estoque e ON e.id = r.estoque_id AND e.tenant_id = r.tenant_id
      WHERE r.tenant_id=? AND r.ativo=1 AND COALESCE(r.qty,0) > 0
        AND r.item_id IN (${productIds.map(() => '?').join(',')})
    `).all(tid, ...productIds) : []
    if (!receitas.length && !existentes.length) return { baixados: 0 }

    const estados = new Map()
    const estado = (estoqueId, itemId) => {
      const k = `${estoqueId}:${itemId == null ? '' : itemId}`
      if (!estados.has(k)) estados.set(k, { estoque_id: estoqueId, item_id: itemId == null ? null : itemId, saida: null, estorno: null, receita: null })
      return estados.get(k)
    }
    for (const m of existentes) estado(m.estoque_id, m.item_id)[m.tipo] = m
    for (const r of receitas) estado(r.estoque_id, r.item_id).receita = r

    const numPedido = numeroPedidoChat(order, { fallback: true }) || order.id
    const ajustes = []
    for (const s of estados.values()) {
      const fichaQty = s.receita ? _estoqueNum(s.receita.qty) : 0
      const saidaQty = s.saida ? _estoqueNum(s.saida.qty) : 0
      const estornoQty = s.estorno ? _estoqueNum(s.estorno.qty) : 0
      const netQty = _estoqueRound(saidaQty - estornoQty)
      const linhasProd = linhas.filter(l => l.productId === s.item_id)
      const totalUn = _estoqueRound(linhasProd.reduce((a, l) => a + l.qty, 0))

      // Baixas lançadas antes de existir prod_qty: deduz as unidades pela ficha.
      let saidaUn = s.saida ? _estoqueNum(s.saida.prod_qty) : 0
      const saidaAntiga = !!s.saida && !(saidaUn > 0) && saidaQty > 0
      if (saidaAntiga) saidaUn = fichaQty > 0 ? _estoqueRound(saidaQty / fichaQty) : (totalUn || 1)
      const estornoUn = s.estorno ? _estoqueNum(s.estorno.prod_qty) : 0
      const netUn = _estoqueRound(saidaUn - estornoUn)

      let wantUn = 0
      if (consome) {
        if (s.receita) {
          // O vínculo vale para o que foi vendido depois que ele foi criado:
          // ligar um produto ao estoque não desconta as vendas antigas.
          const desde = _estoqueMs(s.receita.created_at)
          const novasUn = _estoqueRound(linhasProd.reduce((a, l) => a + ((!desde || !l.ms || l.ms >= desde - 1000) ? l.qty : 0), 0))
          wantUn = s.saida ? Math.max(novasUn, Math.min(netUn, totalUn)) : novasUn
        } else {
          // A ficha foi removida depois da baixa: só resta devolver o que sair do pedido.
          wantUn = Math.min(netUn, totalUn)
        }
      }
      const deltaUn = _estoqueRound(wantUn - netUn)
      if (deltaUn > 0 && fichaQty > 0) {
        ajustes.push({ s, tipo: 'saida', un: deltaUn, qty: _estoqueRound(deltaUn * fichaQty), saidaUn, saidaAntiga,
          note: `Pedido #${numPedido}` })
      } else if (deltaUn < 0) {
        const porUn = netUn > 0 ? netQty / netUn : fichaQty
        const qty = wantUn <= 0 ? netQty : _estoqueRound(-deltaUn * porUn)
        if (qty > 0) ajustes.push({ s, tipo: 'estorno', un: _estoqueRound(-deltaUn), qty, saidaUn, saidaAntiga,
          note: devolve ? `Pedido #${numPedido} cancelado` : `Pedido #${numPedido}: item retirado` })
      }
    }
    if (!ajustes.length) return { baixados: 0 }

    const tx = db.transaction((rows) => {
      const stockStmt = db.prepare('SELECT id,qty FROM estoque WHERE id=? AND tenant_id=?')
      const updateStmt = db.prepare("UPDATE estoque SET qty=?, updated_at=datetime('now') WHERE id=? AND tenant_id=?")
      const insertStmt = db.prepare(`INSERT INTO estoque_movimentos
        (tenant_id, estoque_id, order_id, item_id, tipo, qty, prod_qty, saldo_antes, saldo_depois, origem, note, updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,datetime('now'))`)
      const somaStmt = db.prepare(`UPDATE estoque_movimentos
        SET qty=?, prod_qty=?, saldo_antes=?, saldo_depois=?, origem=?, note=?, updated_at=datetime('now') WHERE id=?`)
      const unStmt = db.prepare('UPDATE estoque_movimentos SET prod_qty=? WHERE id=?')
      const stocks = new Map()
      const movs = []
      let baixados = 0, devolvidos = 0
      for (const a of rows) {
        const stock = stockStmt.get(a.s.estoque_id, tid)
        if (!stock) continue
        const before = _estoqueRound(stock.qty)
        const after = _estoqueRound(a.tipo === 'saida' ? before - a.qty : before + a.qty)
        const atual = a.s[a.tipo]
        let movId
        if (atual) {
          const unAtual = a.tipo === 'saida' ? a.saidaUn : _estoqueNum(atual.prod_qty)
          somaStmt.run(_estoqueRound(_estoqueNum(atual.qty) + a.qty), _estoqueRound(unAtual + a.un), before, after, origem || 'pedido', a.note, atual.id)
          movId = atual.id
        } else {
          movId = insertStmt.run(tid, a.s.estoque_id, order.id, a.s.item_id, a.tipo, a.qty, a.un, before, after, origem || 'pedido', a.note).lastInsertRowid
        }
        // linha antiga de saída sem prod_qty: grava as unidades deduzidas para as próximas contas
        if (a.tipo === 'estorno' && a.saidaAntiga && a.s.saida) unStmt.run(a.saidaUn, a.s.saida.id)
        updateStmt.run(after, a.s.estoque_id, tid)
        stocks.set(a.s.estoque_id, true)
        movs.push({ id: movId, novo: !atual })
        if (a.tipo === 'saida') baixados++; else devolvidos++
      }
      return {
        baixados, devolvidos,
        updatedStocks: [...stocks.keys()].map(id => db.prepare('SELECT * FROM estoque WHERE id=? AND tenant_id=?').get(id, tid)).filter(Boolean),
        movs: movs.map(m => ({ row: db.prepare('SELECT * FROM estoque_movimentos WHERE id=?').get(m.id), novo: m.novo })).filter(m => m.row)
      }
    })

    const result = tx(ajustes)
    if (result.movs.length) {
      marcarDirty()
      for (const stock of result.updatedStocks) emit(tid, 'estoque', parseRow('estoque', stock), 'UPDATE')
      for (const m of result.movs) emit(tid, 'estoque_movimentos', parseRow('estoque_movimentos', m.row), m.novo ? 'INSERT' : 'UPDATE')
    }
    return { baixados: result.baixados, devolvidos: result.devolvidos }
  } catch(e) {
    log('⚠️', 'Baixa automatica de estoque falhou:', e.message)
    return { baixados: 0, error: e.message }
  }
}

// Entrada, saída e ajuste feitos à mão pelo gestor. A conta é feita aqui, em
// cima do saldo que está no banco (e não do que a tela tinha na memória), para
// não atropelar uma baixa de pedido que tenha chegado no mesmo instante.
function estoqueMovimentarManual(tid, body) {
  const estoqueId = parseInt(body.estoque_id, 10)
  const tipo = String(body.tipo || '')
  if (!estoqueId) return { status: 400, error: 'Selecione o item' }
  if (!['entrada', 'saida', 'ajuste'].includes(tipo)) return { status: 400, error: 'Tipo de movimentação inválido' }
  const stock = db.prepare('SELECT * FROM estoque WHERE id=? AND tenant_id=?').get(estoqueId, tid)
  if (!stock) return { status: 404, error: 'Item não encontrado' }
  const before = _estoqueRound(stock.qty)
  let after, qty, cost = _estoqueNum(stock.cost)
  if (tipo === 'ajuste') {
    const novo = _estoqueNum(body.novo_saldo, NaN)
    if (!Number.isFinite(novo) || novo < 0) return { status: 400, error: 'Informe a quantidade contada' }
    after = _estoqueRound(novo)
    qty = _estoqueRound(Math.abs(after - before))
    if (!(qty > 0)) return { status: 200, ok: true, estoque: parseRow('estoque', stock), movimento: null }
  } else {
    qty = _estoqueRound(_estoqueNum(body.qty))
    if (!(qty > 0)) return { status: 400, error: 'Informe a quantidade' }
    if (tipo === 'saida' && qty > before) return { status: 400, error: `Quantidade maior que o disponível (${before} ${stock.unit || ''})`.trim() }
    after = _estoqueRound(tipo === 'entrada' ? before + qty : before - qty)
    const custoTotal = _estoqueNum(body.custo_total)
    if (tipo === 'entrada' && custoTotal > 0) cost = Math.round((custoTotal / qty) * 10000) / 10000
  }
  const note = String(body.note || '').trim().slice(0, 200) || null
  const movId = db.transaction(() => {
    db.prepare("UPDATE estoque SET qty=?, cost=?, updated_at=datetime('now') WHERE id=? AND tenant_id=?").run(after, cost, estoqueId, tid)
    return db.prepare(`INSERT INTO estoque_movimentos
      (tenant_id, estoque_id, order_id, item_id, tipo, qty, prod_qty, saldo_antes, saldo_depois, origem, note, updated_at)
      VALUES (?,?,NULL,NULL,?,?,0,?,?,'manual',?,datetime('now'))`).run(tid, estoqueId, tipo, qty, before, after, note).lastInsertRowid
  })()
  const updated = db.prepare('SELECT * FROM estoque WHERE id=? AND tenant_id=?').get(estoqueId, tid)
  const mov = db.prepare('SELECT * FROM estoque_movimentos WHERE id=?').get(movId)
  marcarDirty()
  emit(tid, 'estoque', parseRow('estoque', updated), 'UPDATE')
  emit(tid, 'estoque_movimentos', parseRow('estoque_movimentos', mov), 'INSERT')
  return { status: 200, ok: true, estoque: parseRow('estoque', updated), movimento: parseRow('estoque_movimentos', mov) }
}

// Histórico das movimentações + ritmo de saída por venda nos últimos 7 dias
// (é o que permite a tela dizer "dura cerca de N dias").
function estoqueListarMovimentos(tid, params) {
  const limit = Math.min(Math.max(parseInt(params.get('limit') || '150', 10) || 150, 1), 500)
  const estoqueId = parseInt(params.get('estoque_id') || '0', 10) || 0
  const movimentos = db.prepare(`
    SELECT m.id, m.estoque_id, m.order_id, m.item_id, m.tipo, m.qty, m.saldo_antes, m.saldo_depois, m.origem, m.note,
           COALESCE(m.updated_at, m.created_at) AS quando,
           e.name AS estoque_nome, e.unit, mi.name AS produto
    FROM estoque_movimentos m
    LEFT JOIN estoque e ON e.id = m.estoque_id AND e.tenant_id = m.tenant_id
    LEFT JOIN menu_items mi ON mi.id = m.item_id AND mi.tenant_id = m.tenant_id
    WHERE m.tenant_id=? ${estoqueId ? 'AND m.estoque_id=?' : ''}
    ORDER BY COALESCE(m.updated_at, m.created_at) DESC, m.id DESC
    LIMIT ?
  `).all(...(estoqueId ? [tid, estoqueId, limit] : [tid, limit]))
  const consumo = db.prepare(`
    SELECT estoque_id,
           SUM(CASE tipo WHEN 'saida' THEN qty WHEN 'estorno' THEN -qty ELSE 0 END) AS qtd,
           MIN(created_at) AS desde
    FROM estoque_movimentos
    WHERE tenant_id=? AND tipo IN ('saida','estorno') AND COALESCE(origem,'') <> 'manual'
      AND created_at >= datetime('now','-7 days')
    GROUP BY estoque_id
  `).all(tid)
  let hoje = 0
  const desdeMs = _estoqueMs(params.get('hoje_desde'))
  if (desdeMs) {
    const corte = new Date(desdeMs).toISOString().replace('T', ' ').slice(0, 19)
    hoje = db.prepare('SELECT COUNT(*) AS c FROM estoque_movimentos WHERE tenant_id=? AND COALESCE(updated_at, created_at) >= ?').get(tid, corte).c
  }
  return { movimentos, consumo, hoje }
}

async function handleOrderStatus(req, res) {
  const body = await readBody(req)
  const { order_id, new_status } = body
  const tid = body.tenant_id || req.headers['x-tenant-id']
  if (!order_id||!new_status||!tid) return send(res,400,{ok:false,error:'order_id, new_status e tenant_id obrigatórios'})
  try {
    const order = db.prepare("SELECT * FROM orders WHERE id=? AND tenant_id=?").get(order_id,tid)
    if (!order) return send(res,404,{ok:false,error:'Pedido não encontrado'})
    const oldStatus = order.status
    db.prepare("UPDATE orders SET status=?, updated_at=datetime('now') WHERE id=? AND tenant_id=?").run(new_status,order_id,tid)
    // Saiu para entrega: a entrega que já estava com um entregador ("atribuída")
    // passa para "em rota" — continua no app do entregador, agora a caminho.
    if (new_status === 'saiu' && oldStatus !== 'saiu') {
      try {
        const r = db.prepare(`UPDATE entregas SET status='em_rota', saiu_at=COALESCE(saiu_at, datetime('now')), updated_at=datetime('now')
          WHERE tenant_id=? AND order_id=? AND status='atribuida'`).run(tid, order_id)
        if (r.changes) {
          const ent = db.prepare('SELECT * FROM entregas WHERE tenant_id=? AND order_id=?').get(tid, order_id)
          try { sseBroadcast(`entregas-rt:${tid}`, 'entregas:UPDATE', { entrega: ent, order_id }) } catch (_) {}
        }
      } catch (_) { /* tabela de entregas pode não existir em base antiga */ }
    }
    // Pedido cancelado não pode entrar no financeiro de forma nenhuma. Faz isso aqui
    // no servidor (não depende do gestor estar com a área financeira destravada no
    // navegador) — remove de vez qualquer entrada já lançada pra esse pedido.
    if (new_status === 'cancelado' && oldStatus !== 'cancelado') {
      try {
        const cfgCanc = db.prepare('SELECT order_num_offset FROM store_config WHERE tenant_id=?').get(tid)
        const numCanc = numeroPedidoComOffset(order, cfgCanc?.order_num_offset)
        db.prepare(`DELETE FROM movimentos WHERE tenant_id=? AND tipo='entrada' AND (description LIKE ? OR description LIKE ?)`)
          .run(tid, `Pedido #${numCanc} –%`, `Pedido #${numCanc} -%`)
      } catch(e) { log('warn', '[order-status] remoção do movimento financeiro falhou:', e.message) }
    }
    if (!pedidoOnlineAguardandoPagamento({ ...order, status: new_status }) && !order.order_num) {
      try { atribuirOrderNumSeNecessario(tid, order_id) } catch(e) { log('âš ï¸', 'order_num ao mudar status falhou:', e.message) }
    }
    registrarStatusPedido(tid, order_id, oldStatus, new_status, {
      actor_type: body.actor_type || 'gestor',
      actor_id: body.actor_id || null,
      actor_name: body.actor_name || null,
      origem: body.origem || 'kanban',
      note: body.note || null
    })
    const updated = db.prepare("SELECT * FROM orders WHERE id=? AND tenant_id=?").get(order_id,tid)
    aplicarBaixaEstoquePedido(tid, updated, body.origem || 'kanban')
    chatNotifyOrderStatus(tid, updated, oldStatus, new_status)
    emit(tid,'orders',parseRow('orders',updated),'UPDATE')
    send(res,200,{ok:true,order:parseRow('orders',updated)})

    // ── PIX manual confirmado pelo gestor ─────────────────────────────────
    if (new_status === 'analise' && oldStatus === 'aguardando_pix' && order.pag === 'pix_manual') {
      setImmediate(async () => {
        try {
          const cfg    = db.prepare('SELECT evo_instance, evo_automacoes, order_num_offset, store_name FROM store_config WHERE tenant_id=?').get(tid)
          const _tnt   = db.prepare("SELECT segmento FROM tenants WHERE id=?").get(tid)
          const _seg   = _tnt?.segmento || 'restaurante'
          const inst   = _waInstanceFor(tid, cfg)
          const auto   = (() => { try { return JSON.parse(cfg?.evo_automacoes||'{}') } catch { return {} } })()
          const pixConf = auto['pix_confirmado'] || {}
          if (pixConf.on === false) { log('⏭️','Automação pix_confirmado desligada'); return }
          if (parseInt(order.wa_track || 0) !== 1) {
            log('🔕', `[anti-ban] Pulando pix_confirmado do pedido #${order.id} — cliente não ativou tracking via WhatsApp`)
            return
          }
          const numeroRealPC = atribuirOrderNumSeNecessario(tid, order.id) || numeroPedidoPad(order, parseInt(cfg?.order_num_offset) || 0)
          const idStr  = String(numeroRealPC).padStart(3, '0')
          const nome   = order.client || 'Cliente'
          const items  = (()=>{ try{ return (JSON.parse(order.items)||[]).map(i=>`${i.qty}x ${i.name}`).join(', ') }catch{ return '' } })()
          const total  = (parseFloat(order.total||0)+parseFloat(order.taxa||0)).toFixed(2).replace('.',',')
          const lojaC = cfg?.store_name || 'Restaurante'
          const _nomePOk = nome.split(' ')[0]
          // Emojis baseados nos itens reais (açaí/pizza/etc.) em vez de fixo 🍳
          const _categPix    = detectarCategoriaPedido(items, _seg)
          const _emHeader    = _categPix.lojaEmoji
              const msgPad = `${_emHeader} *${lojaC}*\n${'-'.repeat(20)}\n\n✅ *Pagamento confirmado*\n\nOlá, *${_nomePOk}*! Recebemos o PIX do pedido *#${idStr}*.\n\n*Itens*\n${(items||'').split(', ').map(i=>'• '+i).join('\n')}\n\n*Total:* R$ ${total}\n\nSeu pedido já entrou em preparo.`
          const msgFin = pixConf.msg ? fillVars(pixConf.msg, { nome, id: idStr, itens: items, total }) : msgPad
          if (!avisoPedidoReservar(tid, order.id, 'pagamento_confirmado')) { log('🔕', `[wa] pagamento confirmado do pedido #${idStr} já tinha sido avisado`); return }
          const r = await sendWA(order.phone, msgFin, inst, _autoDelayMs())
          if (!r.ok) avisoPedidoLiberar(tid, order.id, 'pagamento_confirmado')
          if (r.ok) log('📤', `PIX manual confirmado notificado → ${order.phone} #${idStr}`)
        } catch(e) { log('❌','Erro notif pix_confirmado manual:', e.message) }
      })
    }
    // ─────────────────────────────────────────────────────────────────────

    // ── Recompensas (cashback + pontos + carimbinho) ─────
    // ANTES: cada programa enviava sua PRÓPRIA mensagem WhatsApp ao
    // finalizar pedido. Cliente recebia 3 msgs em rajada (1 cashback +
    // 1 pontos + 1 carimbinho) → padrão de bot que faz o WhatsApp banir.
    //
    // AGORA: cada programa CALCULA + faz UPDATE no banco normalmente,
    // mas só ALIMENTA o array `_recompensas`. No fim do bloco, mandamos
    // UMA mensagem única consolidada com tudo que o cliente ganhou.
    // Reduz volume em 66% pra clientes que têm múltiplos programas ativos.
    if (['finalizado','entregue'].includes(new_status) && !['finalizado','entregue'].includes(oldStatus)) {
      try {
        const cfg    = db.prepare('SELECT cashback_config, evo_automacoes, evo_instance, fid_config, stamp_config, store_name FROM store_config WHERE tenant_id=?').get(tid)
        const inst   = _waInstanceFor(tid, cfg)
        const auto   = (() => { try { return JSON.parse(cfg?.evo_automacoes||'{}') } catch { return {} } })()
        // CRÍTICO: declara `nome` aqui no escopo do bloco. Antes dessa correção,
        // todas as mensagens WA de cashback/pontos/carimbinho referenciavam `nome`
        // sem que ela estivesse declarada — ReferenceError silenciado pelo try/catch
        // → nenhuma mensagem chegava ao cliente.
        const nome   = (order.client || 'Cliente').split(' ')[0]
        // Detecta categoria do pedido pelos itens (açaí/pizza/hambúrguer/etc)
        // pra que os emojis das mensagens batam com o tipo de comida.
        const _tnt   = db.prepare("SELECT segmento FROM tenants WHERE id=?").get(tid)
        const _seg   = _tnt?.segmento || 'restaurante'
        const itemsStr = (() => { try { return (JSON.parse(order.items)||[]).map(i=>`${i.qty}x ${i.name}`).join(', ') } catch { return '' } })()
        const _categB  = detectarCategoriaPedido(itemsStr, _seg)
        const _lojaEmojiB = _categB.lojaEmoji  // ex: 🍧 açaí, 🍕 pizza, 🍔 hamb

        // Acumulador de recompensas que serão enviadas em UMA msg só
        const _recompensas = []  // [{ tipo, linha }, ...]

        // ── Cashback ────────────────────────────────────
        const cbCfg  = (() => { try { return JSON.parse(cfg?.cashback_config||'{}') } catch { return {} } })()
        if (cbCfg.ativo && cbCfg.pct > 0 && order.phone) {
          const total  = parseFloat(order.total||0)
          const minPed = parseFloat(cbCfg.min_pedido||0)
          if (total >= minPed) {
            const credito = parseFloat((total * cbCfg.pct / 100).toFixed(2))
            const phoneClean = order.phone.replace(/\D/g,'')
            const phoneSql   = phoneLookupSql('phone')
            const cust    = db.prepare(`SELECT id, cashback_saldo FROM customers WHERE tenant_id=? AND ${phoneSql} ORDER BY id DESC LIMIT 1`).get(tid, ...phoneLookupArgs(phoneClean))
            let novoSaldo = credito  // fallback para cliente novo
            if (cust) {
              db.prepare('UPDATE customers SET cashback_saldo=COALESCE(cashback_saldo,0)+? WHERE id=?').run(credito, cust.id)
              const updated = db.prepare('SELECT cashback_saldo FROM customers WHERE id=?').get(cust.id)
              novoSaldo = parseFloat(parseFloat(updated?.cashback_saldo||0).toFixed(2))
            } else {
              db.prepare(`INSERT INTO customers (tenant_id,name,phone,cashback_saldo) VALUES (?,?,?,?)
                          ON CONFLICT(tenant_id,phone) DO UPDATE SET cashback_saldo=COALESCE(cashback_saldo,0)+excluded.cashback_saldo`)
                .run(tid, order.client||order.phone, phoneClean, credito)
            }
            // Só ADICIONA na mensagem consolidada se gestor não desligou notif de cashback
            const cbAuto = auto['cashback'] || {}
            if (cbAuto.on !== false) {
              _recompensas.push({
                tipo: 'cashback',
                linha: `💰 *Cashback:* R$ ${credito.toFixed(2).replace('.',',')}\n*Saldo atual:* R$ ${novoSaldo.toFixed(2).replace('.',',')}`
              })
            }
            marcarDirty()
            log('💰', `Cashback R$${credito} creditado → ${order.phone} (pedido #${order_id})`)
          }
        }

        // ── Fidelidade pontos ────────────────────────────
        // Só roda se o gestor ATIVOU explicitamente (ativo === true).
        const fidCfg     = (() => { try { return JSON.parse(cfg?.fid_config||'{}') } catch { return {} } })()
        const ptsPorReal = parseFloat(fidCfg.pts_por_real || 0)
        const fidAtivo   = fidCfg.ativo === true && ptsPorReal > 0
        if (fidAtivo && order.phone) {
          const phoneClean = order.phone.replace(/\D/g,'')
          const phone8 = phoneClean.slice(-8)
          let fid = db.prepare("SELECT id, pts, max_pts, name FROM fidelidade WHERE tenant_id=? AND substr(replace(replace(phone,'+',''),' ',''), -8) = ?").get(tid, phone8)
          if (!fid) {
            const meta = parseInt(fidCfg.meta_pts || 500)
            db.prepare('INSERT OR IGNORE INTO fidelidade (tenant_id,name,phone,pts,max_pts,orders_count,resgates) VALUES (?,?,?,0,?,0,0)')
              .run(tid, order.client || phoneClean, phoneClean, meta)
            fid = db.prepare("SELECT id, pts, max_pts, name FROM fidelidade WHERE tenant_id=? AND substr(replace(replace(phone,'+',''),' ',''), -8) = ?").get(tid, phone8)
          }
          if (fid) {
            const totalVal  = parseFloat(order.total||0) + parseFloat(order.taxa||0)
            const ptosGanhos = Math.floor(totalVal * ptsPorReal)
            if (ptosGanhos > 0) {
              const novosPts = (fid.pts || 0) + ptosGanhos
              const meta     = fid.max_pts || 500
              db.prepare('UPDATE fidelidade SET pts=?, orders_count=orders_count+1 WHERE id=?').run(novosPts, fid.id)
              log('⭐', `Fidelidade +${ptosGanhos} pts → ${order.phone} (pedido #${order_id})`)
              const ptAuto = auto['pontos'] || {}
              if (ptAuto.on !== false) {
                const faltam = Math.max(0, meta - novosPts)
                _recompensas.push({
                  tipo: 'pontos',
                  linha: faltam > 0
                    ? `⭐ *Pontos:* +${ptosGanhos}\n*Saldo atual:* ${novosPts} pontos\n*Faltam:* ${faltam} pontos para a recompensa`
                    : `⭐ *Pontos:* +${ptosGanhos}\n🎁 *Recompensa desbloqueada*\nResgate no próximo pedido`
                })
              }
            }
          }
        }

        // ── Cartão Fidelidade (Carimbinho) ─────────────
        const stampCfg = (() => { try { return JSON.parse(cfg?.stamp_config||'{}') } catch { return {} } })()
        if (stampCfg.ativo && order.phone) {
          const phoneCleanS = order.phone.replace(/\D/g,'')
          db.prepare(`INSERT INTO stamp_progress (tenant_id,phone,compras,ultimo_resgate)
            VALUES (?,?,1,0) ON CONFLICT(tenant_id,phone) DO UPDATE SET compras=compras+1`)
            .run(tid, phoneCleanS)
          log('🃏', `Carimbinho +1 → ${order.phone} (pedido #${order_id})`)

          const stAuto = auto['carimbinho'] || auto['stamp'] || {}
          if (stAuto.on !== false) {
            const prog = db.prepare('SELECT compras, ultimo_resgate FROM stamp_progress WHERE tenant_id=? AND phone=?').get(tid, phoneCleanS)
            const compras       = prog?.compras || 0
            const ultimoResgate = prog?.ultimo_resgate || 0
            const desdeResgate  = compras - ultimoResgate
            const meta          = parseInt(stampCfg.meta_compras || 10)
            const faltam        = Math.max(0, meta - desdeResgate)
            const elegivel      = desdeResgate >= meta
            // Texto da recompensa
            let recompensaTxt = 'sua recompensa'
            const tipoR = stampCfg.recompensa_tipo || 'pedido_gratis'
            const valR  = parseFloat(stampCfg.recompensa_valor || 0)
            if (tipoR === 'pedido_gratis')      recompensaTxt = 'um *pedido grátis*'
            else if (tipoR === 'frete_gratis')  recompensaTxt = '*frete grátis*'
            else if (tipoR === 'percent' && valR > 0) recompensaTxt = `*${valR.toFixed(0).replace('.0','')}% de desconto*`
            else if (tipoR === 'fixo' && valR > 0)    recompensaTxt = `*R$ ${valR.toFixed(2).replace('.',',')} de desconto*`
            _recompensas.push({
              tipo: 'carimbo',
              linha: elegivel
                ? `🎟️ *Cartão fidelidade completo*\n*Progresso:* ${desdeResgate}/${meta}\nVocê ganhou ${recompensaTxt}`
                : `🎟️ *Carimbos:* ${desdeResgate}/${meta}\n*Faltam:* ${faltam} para ganhar ${recompensaTxt}`
            })
          }
        }

        // ── ENVIO CONSOLIDADO ─────────────────────────
        // 1 mensagem só, com tudo que o cliente ganhou. Substitui as 3 antigas.
        if (_recompensas.length > 0 && order.phone) {
          const trackingAtivo = parseInt(order.wa_track || 0) === 1
          if (!trackingAtivo) {
            log('🔕', `[anti-ban] Pulando recompensas do pedido #${order_id} — cliente não ativou tracking via WhatsApp`)
            return
          }
          if (!pedidoRecenteParaAviso(order)) {
            log('🔕', `[wa] Pulando mensagem de recompensas do pedido #${order_id} — pedido antigo (a recompensa foi creditada normalmente)`)
            return
          }
          const lojaNome  = cfg?.store_name || 'Restaurante'
          const linhasRec = _recompensas.map(r => r.linha).join('\n')
          const msgFinal  = _recompensas.length === 1
            ? `${_lojaEmojiB} *${lojaNome}*\n\n🎉 *${nome}, você ganhou uma recompensa!*\n\n${linhasRec}\n\nUse no próximo pedido.`
            : `${_lojaEmojiB} *${lojaNome}*\n\n🎉 *${nome}, seu pedido foi finalizado!*\n\nVocê ganhou:\n\n${linhasRec}\n\nUse no próximo pedido.`
          setImmediate(async () => {
            try {
              // Delay humanizado pra evitar padrão de bot (rajada de 1s fixo).
              // Notificações de fidelidade: 1.5s a 4s, com variação aleatória.
              const _delay = 1500 + Math.floor(Math.random() * 2500)
              if (!avisoPedidoReservar(tid, order.id, 'recompensas')) return
              const r = await sendWA(order.phone, msgFinal, inst, _delay)
              if (!r?.ok) avisoPedidoLiberar(tid, order.id, 'recompensas')
              if (r?.ok) log('📤', `WA recompensas (${_recompensas.map(r=>r.tipo).join('+')}) → ${order.phone}`)
              else       log('⚠️', `WA recompensas FALHOU → ${order.phone}:`, r?.error || 'sem detalhe')
            } catch(e) { log('⚠️', `WA recompensas ERROR → ${order.phone}:`, e.message) }
          })
        }
      } catch(cbErr) { log('⚠️', 'Cashback/Fidelidade/Stamp erro:', cbErr.message, '|', cbErr.stack?.split('\n')[1]?.trim() || '') }
    }
    if (order.phone&&oldStatus!==new_status) {
      setImmediate(async () => {
        try {
          const cfg   = db.prepare("SELECT evo_instance,evo_automacoes,store_name,order_num_offset FROM store_config WHERE tenant_id=?").get(tid)
          const _tnt  = db.prepare("SELECT segmento FROM tenants WHERE id=?").get(tid)
          const _seg  = _tnt?.segmento || 'restaurante'
          const inst  = _waInstanceFor(tid, cfg)
          const auto  = jsonParse(cfg?.evo_automacoes)||{}
          const offset= parseInt(cfg?.order_num_offset)||0
          const loja  = cfg?.store_name || (_seg==='acougue' ? 'Açougue' : 'Restaurante')
          const numeroRealSC = atribuirOrderNumSeNecessario(tid, order.id) || numeroPedidoPad(order, offset)
          const nome  = order.client||'Cliente', idStr=String(numeroRealSC).padStart(3, '0')
          // Formata cada item com seus adicionais (kit, meio-meio, grupos como TEMPERADO,
          // obs livre). Antes mostrava só "qty x nome" — cliente não via o que escolheu.
          // Formato do obs: "Forma de preparo: X | TEMPERADO: a, b | Kit: it1 · it2 | obs livre"
          const items = (()=>{
            try {
              return (JSON.parse(order.items)||[]).map(i => {
                let linha = `• ${i.qty}x ${i.name}`
                const obs = String(i.obs||'').trim()
                if (!obs) return linha
                const partes = obs.split(' | ').map(s => s.trim()).filter(Boolean)
                const detalhes = []
                for (const p of partes) {
                  // "Kit: a · b" → lista os itens do kit
                  if (/^kit\s*:/i.test(p)) {
                    const itensKit = p.replace(/^kit\s*:\s*/i, '').split(' · ').filter(Boolean)
                    if (itensKit.length) detalhes.push('  _Inclui:_ ' + itensKit.join(', '))
                  }
                  // "Meio a meio · sabor1 + sabor2"
                  else if (/^meio a meio/i.test(p)) {
                    const sabores = p.replace(/^meio a meio\s*·?\s*/i, '').trim()
                    if (sabores) detalhes.push('  _½ + ½:_ ' + sabores)
                  }
                  // "Nome do grupo: opção1, opção2" (TEMPERADO, Adicionais, etc.)
                  else if (/^[^:]{1,40}:/.test(p)) {
                    detalhes.push('  ↳ ' + p)
                  }
                  // Obs livre digitada pelo cliente
                  else {
                    detalhes.push('  _Obs:_ ' + p)
                  }
                }
                return detalhes.length ? linha + '\n' + detalhes.join('\n') : linha
              }).join('\n')
            } catch { return '' }
          })()
          // Detecta tipo de entrega real do pedido. Antes só olhava Mesa/Balcão e
          // qualquer outra coisa (incluindo "Retirada — [Filial]") caía em Entrega,
          // fazendo o cliente que pediu pra retirar receber mensagem de entrega.
          const _addrLower = (order.addr||'').toLowerCase()
          const isDelivery = (order.addr||'').includes('Mesa')
                ? '🪴 Mesa'
                : /^retirada\b/i.test(order.addr||'') || _addrLower.includes('balc')
                  ? '🏪 Retirada'
                  : '🛵 Entrega'
          const total = (parseFloat(order.total||0)+parseFloat(order.taxa||0)).toFixed(2).replace('.',',')
          const vars  = {nome,id:idStr,itens:items,total,endereco:order.addr||'',mesa:String(order.mesa_num||''),tipo_entrega:isDelivery,loja}
          const tipoAuto = {analise:'recebido',producao:'confirmado',pronto:'pronto',saiu:'entrega',entregue:'entrega',cancelado:'cancelado',finalizado:'avaliacao'}[new_status]
          const ct = tipoAuto?(auto[tipoAuto]||{}):{} 
          // Emojis por categoria do pedido (detecta açaí/pizza/hambúrguer/etc
          // pelos itens; se não bater nada, cai em emojis genéricos de restaurante).
          const _categ      = detectarCategoriaPedido(items, _seg)
          const _lojaEmoji  = _categ.lojaEmoji
          const cab = `${_lojaEmoji} *${loja}*\n${'-'.repeat(20)}`
          const _primeiroNome = nome.split(' ')[0]
          const _tipoLocal = isDelivery==='🛵 Entrega'
            ? '🛵 Seu pedido sairá para entrega em breve!'
            : isDelivery==='🪴 Mesa'
            ? '🪴 Pode ficar à vontade, logo trazemos até você!'
            : '🏪 Pode retirar no balcão quando quiser!'
          // Em preparo ainda não dá para retirar: só avisa que vai chamar quando ficar pronto
          const _tipoLocalPreparo = isDelivery==='🏪 Retirada'
            ? '🏪 Assim que ficar pronto, avisamos por aqui para você retirar no balcão.'
            : _tipoLocal
          const msgPadrao = {}
          const rodLimpo = '\n\n_Dúvidas? É só responder esta mensagem._'
          const msgPadraoOrganizado = {
            analise: `${cab}\n\n📥 *Pedido recebido - #${idStr}*\n\nOlá, *${_primeiroNome}*! Recebemos seu pedido.\n\n*Itens*\n${items}\n\n*Total:* R$ ${total}\n\nEm breve confirmaremos por aqui.${rodLimpo}`,
            producao: `${cab}\n\n✅ *Pedido confirmado - #${idStr}*\n\nOlá, *${_primeiroNome}*! Seu pedido já está em preparo.\n\n*Itens*\n${items}\n\n*Total:* R$ ${total}\n\n${_tipoLocalPreparo}${rodLimpo}`,
            pronto: `${cab}\n\n🔔 *Pedido pronto - #${idStr}*\n\n*${_primeiroNome}*, seu pedido está pronto.\n\n${_tipoLocal}${rodLimpo}`,
            saiu: `${cab}\n\n🛵 *Saiu para entrega - #${idStr}*\n\n*${_primeiroNome}*, seu pedido está a caminho.\n\n*Endereço*\n${order.addr || ''}\n\nFique de olho por aí.${rodLimpo}`,
            entregue: `${cab}\n\n✅ *Pedido entregue - #${idStr}*\n\n*${_primeiroNome}*, obrigado pela preferência.\n\nEsperamos que tenha gostado. Até a próxima!`,
            cancelado: `${cab}\n\n⚠️ *Pedido cancelado - #${idStr}*\n\nOlá, *${_primeiroNome}*. Infelizmente seu pedido foi cancelado.\n\nSe tiver alguma dúvida, responda esta mensagem que vamos ajudar.`,
            finalizado: `${cab}\n\n⭐ *Pedido finalizado - #${idStr}*\n\n*${_primeiroNome}*, obrigado por escolher a ${loja}.\n\nSua opinião ajuda muito a gente melhorar.`,
          }
          let msgFinal = null
          // ── ENVIO DE STATUS — opt-in via WhatsApp ─────────────
          // Estrategia anti-ban: a loja so envia atualizacao de pedido se o
          // pedido tiver wa_track=1. Isso acontece quando:
          //   1) o cliente clicou em "Acompanhar pedido pelo WhatsApp" e enviou
          //      a mensagem; ou
          //   2) o cliente iniciou conversa com a loja no WhatsApp nas ultimas
          //      horas e depois fez o pedido com o mesmo telefone.
          //
          // Nenhum status fura a trava. Sem contexto iniciado pelo cliente, a
          // loja nao inicia conversa pelo WhatsApp.
          const _trackingAtivo = parseInt(order.wa_track || 0) === 1

          if (ct.on===false) { log('⏭️',`Automação "${tipoAuto}" desligada`) }
          else if (!_trackingAtivo) {
            log('🔕', `[anti-ban] Pulando "${new_status}" do pedido #${idStr} — cliente não ativou tracking via WhatsApp`)
          }
          else if (!pedidoRecenteParaAviso(order)) {
            log('🔕', `[wa] Pulando "${new_status}" do pedido #${idStr} — pedido antigo (feito há mais de ${process.env.WA_STATUS_MAX_HORAS || 6}h)`)
          }
          else if (ct.on&&ct.msg) { msgFinal=fillVars(ct.msg,vars) }
          else { msgFinal=msgPadraoOrganizado[new_status]||msgPadrao[new_status]||null }
          if (msgFinal) {
            const _motivo = avisoStatusRedundante(tid, order.id, new_status)
            if (_motivo) { log('🔕', `[wa] aviso "${new_status}" do pedido #${idStr} não enviado: ${_motivo}`); msgFinal = null }
          }
          if (msgFinal) {
            const _pkey = `${order.id}_${new_status}`
            if (new_status==='finalizado') {
              const min=Math.max(1,parseInt(auto._aval_minutos||1,10)||1)
              // Adiciona ao set ANTES do setTimeout para bloquear duplicações imediatas
              if (processed.has(_pkey)) return
              processed.add(_pkey)
              log('⏳',`Avaliação agendada em ${min}min para #${idStr}`)
              setTimeout(async()=>{ const cfgNow=db.prepare("SELECT evo_automacoes FROM store_config WHERE tenant_id=?").get(tid); if((jsonParse(cfgNow?.evo_automacoes)||{})['avaliacao']?.on===false) { processed.delete(_pkey); return }
                if (!avisoPedidoReservar(tid, order.id, 'st_finalizado')) return
                const r = await sendWA(order.phone,msgFinal,inst,_autoDelayMs()); if (!r?.ok) avisoPedidoLiberar(tid, order.id, 'st_finalizado') },min*60*1000)
            } else {
              // Não manda na hora: espera alguns segundos e manda só o status em
              // que o pedido parou (cliques duplos e mudanças rápidas viram 1 aviso).
              const _msgSt = msgFinal
              agendarAvisoStatus(tid, order.id, new_status, async () => {
                const r = await sendWA(order.phone, _msgSt, inst, _autoDelayMs())
                return !!r?.ok
              })
            }
          }
        } catch(e) { log('❌',`Erro WA order-status #${order_id}:`,{error:e.message}) }
      })
    }
  } catch(e) { log('❌','Erro order-status:',{error:e.message}); send(res,500,{ok:false,error:e.message}) }
}

// ════════════════════════════════════════════════════════
// AGENTE IA
// ════════════════════════════════════════════════════════
const _msgBuffer   = new Map()
const _iaLoopGuard = new Map()
const _iaRespostas = new Map() // "loja:telefone" -> quando o robô respondeu
function _iaRespondeu(tenantId, phone) {
  const k = `${tenantId}:${phone}`, agora = Date.now()
  _iaRespostas.set(k, [...(_iaRespostas.get(k) || []).filter(t => agora - t < 20 * 60 * 1000), agora])
  if (_iaRespostas.size > 5000) for (const [kk, l] of _iaRespostas) if (!l.some(t => agora - t < 20 * 60 * 1000)) _iaRespostas.delete(kk)
}
// Cliente pedindo o cardápio (aceita os erros de digitação mais comuns)
const _RE_PEDE_CARDAPIO = /(card[aá]?p[ií]?[oa]s?\b|cadap[ií]o|cardaip|\bmenu\b|\bfome\b|\bpedir\b|\bfazer\s+(um\s+|o\s+|meu\s+|outro\s+|novo\s+)*pedido|\btem\s+o\s+que\b|\bt[ãa]o\s+servindo\b|\bpode\s+fazer\b|\b(manda|mande|mandar|envia|envie|enviar|passa|passe|qual)\b.{0,15}\blink\b|\b(lista|tabela)\s+de\s+pre[çc]os?\b)/i

function _iaNormBotText(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/https?:\/\/\S+/g, ' link ')
    .replace(/[^\p{L}\p{N}\s#]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function _iaLooksLikeAutoReply(text) {
  const raw = String(text || '').trim()
  const n = _iaNormBotText(raw)
  if (!n) return false

  const patterns = [
    /\bpor favor selecione (a )?opcao (desejada|desejado)\b/,
    /\bselecione (uma|a) opcao\b/,
    /\bescolha (uma|a) opcao\b/,
    /\bdigite (uma|a|o numero da) opcao\b/,
    /\binforme (uma|a) opcao\b/,
    /\bqual opcao deseja\b/,
    /\bopcao (invalida|nao reconhecida|incorreta)\b/,
    /\bresponda (com|informando) (o )?(numero|opcao)\b/,
    /\bpara continuar (digite|escolha|selecione)\b/,
    /\bmenu (principal|inicial|de atendimento)\b/,
    /\batendimento (automatico|eletronico|virtual)\b/,
    /\bassistente virtual\b/,
    /\bsou (um )?(bot|robo|atendente virtual)\b/,
    /\bnao entendi (sua )?(resposta|mensagem)\b/,
    /\bopcoes? disponiveis\b/
  ]
  if (patterns.some(re => re.test(n))) return true

  const lines = raw.split(/\r?\n/).map(s => s.trim()).filter(Boolean)
  const numbered = lines.filter(s => /^(\d+|[*)-])[\).\-\s]/.test(s)).length
  return numbered >= 2 && /\b(menu|opcao|opcoes|escolha|selecione|digite)\b/.test(n)
}

function _iaAutoLoopDecision(tenantId, phone, text) {
  const now = Date.now()
  const key = `ia-loop:${tenantId}:${phone}`
  const prev = _iaLoopGuard.get(key)
  if (prev?.muteUntil && prev.muteUntil > now) {
    return { ignore: true, pause: false, reason: 'anti-loop ativo' }
  }

  const norm = _iaNormBotText(text)
  const botLike = _iaLooksLikeAutoReply(text)
  const sameRecent = !!(prev && prev.norm === norm && now - prev.lastAt < 20 * 60 * 1000)
  const burstRecent = !!(prev && now - prev.lastAt < 90 * 1000)
  const count = sameRecent ? (prev.count || 1) + 1 : 1
  const burst = burstRecent ? (prev.burst || 1) + 1 : 1
  // Conversa em círculo é robô contra robô: só existe se ELE responde a cada
  // resposta NOSSA. Cliente que escreve picado ("oi" / "boa noite" / "queria ver"
  // / "o cardápio") manda 5 mensagens sem nenhuma resposta no meio: antes isso
  // era tomado por robô e ele ficava 1 hora sem receber nada.
  const respostas = (_iaRespostas.get(`${tenantId}:${phone}`) || []).filter(t => now - t < 20 * 60 * 1000).length
  const repeatedAutoLoop = sameRecent && count >= 3 && norm.length >= 10 && respostas >= 2
  const burstLoop = burst >= 5 && respostas >= 3
  const shouldPause = botLike || repeatedAutoLoop || burstLoop

  _iaLoopGuard.set(key, {
    norm,
    count,
    burst,
    lastAt: now,
    muteUntil: shouldPause ? now + 60 * 60 * 1000 : 0
  })

  if (!shouldPause) return { ignore: false }
  return {
    ignore: true,
    pause: true,
    reason: botLike ? 'mensagem automatica detectada' : repeatedAutoLoop ? 'mensagem repetida em loop' : 'rajada de mensagens'
  }
}
// Pausa da IA — agora persistente no banco (ia_pausa) pra sobreviver
// a reinícios do servidor. A interface é compatível com Map (.set/.get/.keys/.size)
// pra não quebrar o resto do código que já usa essa variável.
const _pausaHumano = {
  set(key, ts) {
    // key vem como "pausa:tenantId:phone" — extrai os 2 últimos pedaços
    const parts = String(key).split(':')
    if (parts.length < 3) return
    const phone = parts.pop(); const tid = parts.pop()
    try {
      db.prepare('INSERT INTO ia_pausa (tenant_id,phone,pausado_em) VALUES (?,?,?) ON CONFLICT(tenant_id,phone) DO UPDATE SET pausado_em=excluded.pausado_em')
        .run(tid, phone, Math.floor(ts))
    } catch (e) { log('⚠️','[PAUSA] erro ao gravar:', e.message) }
  },
  get(key) {
    const parts = String(key).split(':')
    if (parts.length < 3) return undefined
    const phone = parts.pop(); const tid = parts.pop()
    try {
      const row = db.prepare('SELECT pausado_em FROM ia_pausa WHERE tenant_id=? AND phone=?').get(tid, phone)
      return row?.pausado_em
    } catch { return undefined }
  },
  delete(key) {
    const parts = String(key).split(':')
    if (parts.length < 3) return
    const phone = parts.pop(); const tid = parts.pop()
    try { db.prepare('DELETE FROM ia_pausa WHERE tenant_id=? AND phone=?').run(tid, phone) } catch {}
  },
  // Usados só pelo log de debug
  keys() {
    try {
      return db.prepare('SELECT tenant_id, phone FROM ia_pausa ORDER BY pausado_em DESC LIMIT 20').all()
        .map(r => `pausa:${r.tenant_id}:${r.phone}`)
    } catch { return [] }
  },
  get size() {
    try { return db.prepare('SELECT COUNT(*) AS c FROM ia_pausa').get().c } catch { return 0 }
  },
}

// Limpa pausas mais antigas que 24h (gestor com pausaMin máximo de 12h aprox)
// Roda a cada 1h pra não inchar a tabela com pausas já vencidas.
setInterval(() => {
  try {
    const cutoff = Date.now() - 24*60*60*1000
    const r = db.prepare('DELETE FROM ia_pausa WHERE pausado_em < ?').run(cutoff)
    if (r.changes > 0) log('🧹', `[PAUSA] Limpou ${r.changes} pausa(s) antiga(s) do banco`)
  } catch {}
}, 60*60*1000)
// Limite de uso do pedido por voz — REMOVIDO por pedido do Antnoi (28/09):
// cliente mandando vários áudios seguidos vinha sendo bloqueado com "Você
// enviou muitos áudios em pouco tempo...". Função sempre libera agora; o
// log de uso (voz_uso_log) continua sendo gravado normalmente, então dá pra
// reativar o limite depois só voltando o count check aqui, se precisar.
const VOZ_LIMITE_POR_HORA = 8
function _vozDentroDoLimite(tenantId, phone) {
  return true
}
function _vozRegistrarUso(tenantId, phone) {
  try { db.prepare('INSERT INTO voz_uso_log (tenant_id,phone,ts) VALUES (?,?,?)').run(tenantId, phone, Date.now()) } catch (e) {}
}
// Limpa logs de uso com mais de 24h — só serve pra checagem da última hora,
// não precisa guardar histórico.
setInterval(() => {
  try {
    const cutoff = Date.now() - 24 * 60 * 60 * 1000
    const r = db.prepare('DELETE FROM voz_uso_log WHERE ts < ?').run(cutoff)
    if (r.changes > 0) log('🧹', `[VOZ] Limpou ${r.changes} log(s) de uso antigo(s)`)
  } catch {}
}, 60 * 60 * 1000)

// ── Matching de bairro (portado de cardapio-cart.js) ─────────────────────
// Mesma lógica usada no cardápio pra bater o bairro digitado com a lista
// cadastrada pelo gestor — exato, depois substring, depois fuzzy. Usada aqui
// pra dar uma PRÉVIA de taxa no fluxo de voz antes de confirmar o pedido; a
// validação final e oficial continua sendo feita pelo endpoint de criação
// de pedido (handleREST), que já revalida tudo de novo.
function _normBairro(s) {
  return (s || '').toString().trim().toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
}
function _levenshtein(a, b) {
  if (a === b) return 0
  if (!a.length) return b.length
  if (!b.length) return a.length
  const m = a.length, n = b.length
  const dp = Array.from({ length: m + 1 }, (_, i) => [i, ...new Array(n).fill(0)])
  for (let j = 0; j <= n; j++) dp[0][j] = j
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost)
    }
  }
  return dp[m][n]
}
function _matchBairro(digitadoRaw, bairrosLista) {
  if (!digitadoRaw || !Array.isArray(bairrosLista) || !bairrosLista.length) return null
  const digitado = _normBairro(digitadoRaw)
  if (!digitado) return null
  const exato = bairrosLista.find(b => _normBairro(b.bairro || b) === digitado)
  if (exato) return exato
  const subset = bairrosLista.filter(b => {
    const cad = _normBairro(b.bairro || b)
    return cad.includes(digitado) || digitado.includes(cad)
  })
  if (subset.length === 1) return subset[0]
  const distancias = bairrosLista
    .map(b => ({ b, d: _levenshtein(digitado, _normBairro(b.bairro || b)) }))
    .sort((a, b) => a.d - b.d)
  const melhor = distancias[0], segundoMelhor = distancias[1]
  if (melhor) {
    const tamanhoMin = Math.min(digitado.length, _normBairro(melhor.b.bairro || melhor.b).length)
    const tolerancia = tamanhoMin >= 5 ? 2 : 1
    if (melhor.d <= tolerancia && (!segundoMelhor || segundoMelhor.d > melhor.d)) return melhor.b
  }
  return null
}

// ── Rascunho de pedido por voz (aguardando confirmação) ──────────────────
function _vozSalvarDraft(tenantId, phone, dados) {
  try {
    db.prepare('INSERT OR REPLACE INTO voz_pedidos_pendentes (tenant_id,phone,dados,ts,lembrete_em) VALUES (?,?,?,?,NULL)')
      .run(tenantId, phone, JSON.stringify(dados), Date.now())
    try { _vozFalhas.delete(`${tenantId}:${phone}`) } catch (e) {}
  } catch (e) { log('❌', '[VOZ] Falha ao salvar rascunho:', e.message) }
}
function _vozLerDraft(tenantId, phone) {
  try {
    const row = db.prepare('SELECT dados, ts FROM voz_pedidos_pendentes WHERE tenant_id=? AND phone=?').get(tenantId, phone)
    if (!row) return null
    // Rascunho expira em 30min sem resposta (com lembrete aos 10min) — evita
    // confirmar/cancelar um pedido antigo por engano
    if (Date.now() - row.ts > _VOZ_EXPIRA_MS) { _vozApagarDraft(tenantId, phone); return null }
    return JSON.parse(row.dados)
  } catch (e) { return null }
}
// Retorna true só se REALMENTE apagou uma linha — usado como trava contra
// duas mensagens "sim" duplicadas (reenvio de rede do WhatsApp) chegarem
// quase juntas e criarem o pedido duas vezes. Só quem apaga de verdade
// segue em frente; o outro encontra o rascunho já removido e para ali.
function _vozApagarDraft(tenantId, phone) {
  try { return db.prepare('DELETE FROM voz_pedidos_pendentes WHERE tenant_id=? AND phone=?').run(tenantId, phone).changes > 0 } catch (e) { return false }
}
setInterval(() => {
  try {
    const cutoff = Date.now() - 60 * 60 * 1000
    const r = db.prepare('DELETE FROM voz_pedidos_pendentes WHERE ts < ?').run(cutoff)
    if (r.changes > 0) log('🧹', `[VOZ] Limpou ${r.changes} rascunho(s) de pedido expirado(s)`)
  } catch {}
}, 60 * 60 * 1000)

// ── Pedido parado no meio ────────────────────────────────────────────
// 10 min sem resposta: lembra o cliente (com os itens e botões Continuar /
// Cancelar). 30 min: o pedido expira e o cliente é avisado, com o botão
// "Fazer novo pedido". Antes sumia em silêncio e o cliente voltava
// respondendo "sim" a um pedido que não existia mais.
const _VOZ_LEMBRETE_MS = 10 * 60 * 1000
const _VOZ_EXPIRA_MS = 30 * 60 * 1000
function _vozTocarDraft(tenantId, phone) {
  try { db.prepare('UPDATE voz_pedidos_pendentes SET ts=?, lembrete_em=NULL WHERE tenant_id=? AND phone=?').run(Date.now(), tenantId, phone) } catch (e) {}
}
let _vozLembreteRodando = false
setInterval(async () => {
  if (_vozLembreteRodando) return
  _vozLembreteRodando = true
  try {
    let rows = []
    try { rows = db.prepare('SELECT tenant_id, phone, dados, ts, lembrete_em FROM voz_pedidos_pendentes WHERE ts < ?').all(Date.now() - _VOZ_LEMBRETE_MS) } catch (e) { return }
    for (const r of rows) {
      try {
        let d = {}
        try { d = JSON.parse(r.dados) } catch (e) {}
        const temItens = Array.isArray(d.itens) && d.itens.length > 0
        const liberado = !!_vozLiberadaRow(r.tenant_id)?.voz_ativo
        const pausado = _vozPausadoParaHumano(r.tenant_id, r.phone)
        const inst = _waInstanceFor(r.tenant_id, db.prepare('SELECT evo_instance FROM store_config WHERE tenant_id=?').get(r.tenant_id))
        if (Date.now() - r.ts > _VOZ_EXPIRA_MS) {
          if (_vozApagarDraft(r.tenant_id, r.phone) && temItens && r.lembrete_em && liberado && !pausado) {
            await _vozEnviarOpcoes(r.phone, inst, {
              titulo: 'Pedido',
              texto: 'Seu pedido expirou por falta de resposta. Quando quiser, é só mandar uma mensagem ou um áudio que eu monto de novo.',
              buttonText: 'Escolher',
              rows: [{ id: '__novo', title: 'Fazer novo pedido' }]
            })
            log('⌛', `[VOZ] Pedido parado expirou — ${r.phone} [${r.tenant_id}]`)
          }
          continue
        }
        if (r.lembrete_em || !temItens || !liberado || pausado) continue
        db.prepare('UPDATE voz_pedidos_pendentes SET lembrete_em=? WHERE tenant_id=? AND phone=?').run(Date.now(), r.tenant_id, r.phone)
        const linhas = d.itens.map(i => `${i.qty}x ${i.name}`).join('\n')
        await _vozEnviarOpcoes(r.phone, inst, {
          titulo: 'Seu pedido',
          texto: `Seu pedido ainda está aqui:\n${linhas}\n\nQuer continuar?`,
          buttonText: 'Escolher',
          rows: [{ id: '__continuar', title: 'Continuar pedido' }, { id: '__cancelar_pedido', title: 'Cancelar pedido' }]
        })
        log('⏰', `[VOZ] Lembrete de pedido parado enviado — ${r.phone} [${r.tenant_id}]`)
      } catch (e) { log('⚠️', '[VOZ] lembrete erro:', e.message) }
    }
  } finally { _vozLembreteRodando = false }
}, 60 * 1000)

// Tenta resolver a taxa de entrega a partir de um texto de bairro falado,
// contra a configuração de entrega da loja. Só cobre 'fixo' e 'por_bairro' —
// 'por_km' depende de GPS, que não existe no fluxo de voz, então esses casos
// (e config incompleta) retornam suportado:false pra o fluxo pedir pro
// cliente terminar pelo cardápio normal em vez de arriscar uma taxa errada.
function _vozResolverTaxa(feeConfig, bairroTexto) {
  const cfg = feeConfig || {}
  if (cfg.tipo === 'fixo') {
    return { suportado: true, resolvido: true, taxa: parseFloat(cfg.valor ?? cfg.value ?? 0) || 0, addrLabel: bairroTexto || null }
  }
  if (cfg.tipo === 'por_bairro') {
    const bairros = Array.isArray(cfg.bairros) ? cfg.bairros : []
    if (!bairros.length) return { suportado: false }
    if (!bairroTexto) return { suportado: true, resolvido: false, sugestoes: [] }
    const match = _matchBairro(bairroTexto, bairros)
    if (match) return { suportado: true, resolvido: true, taxa: parseFloat(match.taxa) || 0, addrLabel: match.bairro }
    const sugestoes = bairros
      .map(b => ({ nome: b.bairro, d: _levenshtein(_normBairro(bairroTexto), _normBairro(b.bairro)) }))
      .sort((a, b) => a.d - b.d).slice(0, 3).map(s => s.nome)
    return { suportado: true, resolvido: false, sugestoes }
  }
  return { suportado: false }
}

const _lastDayMsg  = new Map() // rastreia primeira msg do dia: "tenant:phone" → "YYYY-MM-DD"

// Inicia (ou avança) a confirmação de um pedido por voz: dado o que a IA já
// extraiu do áudio, tenta resolver a taxa de entrega e manda a mensagem
// certa pro cliente — ou pede o bairro, ou já pede a confirmação final.
// Resolve se o PIX é online (Mercado Pago) ou manual (chave copia-e-cola)
// pra esse tenant — chama o mesmo endpoint que o cardápio usa (/api/pix/config)
// e aplica a MESMA fórmula de decisão do front, pra nunca divergir do que o
// cardápio normal já faz.
async function _vozResolverModoPix(tenantId) {
  try {
    const r = await fetch(`http://localhost:${PORT}/api/pix/config`, { headers: { 'x-tenant-id': tenantId } })
    const d = await r.json().catch(() => ({}))
    if (!r.ok) return { online: false, manualDisponivel: false }
    const temChaveManual = !!(d.pix_key_manual && String(d.pix_key_manual).trim())
    const online = d.pix_ativo_gestor === true || (d.pix_ativo_definido !== true && d.mp_configurado === true && !temChaveManual)
    return { online, manualDisponivel: temChaveManual, chave: d.pix_key_manual, tipo: d.pix_key_manual_tipo, banco: d.pix_key_manual_banco }
  } catch (e) { return { online: false, manualDisponivel: false } }
}

// ── Catálogo interativo por voz (WuzAPI): listas/botões nativos do WhatsApp
// pra navegar categorias/itens e montar pizza meio a meio, em vez de só texto.
// Só roda pra tenant no WuzAPI (sendWAList/sendWAButtons não existem na Evolution
// aqui) — tenant na Evolution continua no fluxo 100% em texto de sempre.
function _vozEhWuzapi(tenantId) {
  try { return _tenantWa.isWuzapi(tenantId) } catch (e) { return false }
}

// Extrai id/texto de uma resposta de lista ou botão do WhatsApp (mesmo padrão
// já usado no bot de vendas do admin — suporte-vendas-bot.js:choiceFrom/textFrom).
function _waChoiceFrom(message) {
  if (!message) return null
  const nf = message.interactiveResponseMessage?.nativeFlowResponseMessage
  if (nf) {
    try {
      const p = JSON.parse(nf.paramsJSON || nf.paramsJson || '{}')
      if (p.id) return String(p.id)
    } catch {}
  }
  return message.listResponseMessage?.singleSelectReply?.selectedRowID
    || message.listResponseMessage?.singleSelectReply?.selectedRowId
    || message.buttonsResponseMessage?.selectedButtonID
    || message.buttonsResponseMessage?.selectedButtonId
    || message.templateButtonReplyMessage?.selectedID
    || message.templateButtonReplyMessage?.selectedId
    || null
}
function _waTextFrom(message) {
  if (!message) return ''
  return String(
    message.conversation ||
    message.extendedTextMessage?.text ||
    message.imageMessage?.caption ||
    message.videoMessage?.caption ||
    message.listResponseMessage?.title ||
    message.buttonsResponseMessage?.selectedDisplayText ||
    message.templateButtonReplyMessage?.selectedDisplayText ||
    ''
  ).trim()
}
// Conversa com mensagens temporárias, "ver uma vez" etc.: o conteúdo vem
// dentro de outra mensagem. Tira de dentro.
function _waDesembrulhar(message) {
  let m = message
  for (let i = 0; i < 5 && m; i++) {
    const dentro = m.ephemeralMessage?.message || m.viewOnceMessage?.message || m.viewOnceMessageV2?.message ||
      m.viewOnceMessageV2Extension?.message || m.documentWithCaptionMessage?.message || m.deviceSentMessage?.message
    if (!dentro) break
    m = dentro
  }
  return m
}

// ── Quem recebeu o cardápio e por que não recebeu (Robô > Agente IA) ──
function _roboRegistrar(tenantId, phone, nome, resultado, motivo) {
  try {
    const agora = Date.now()
    // o mesmo motivo para o mesmo cliente só entra de novo depois de 10 min
    const ult = db.prepare('SELECT resultado, motivo, ts FROM wa_robo_log WHERE tenant_id=? AND phone=? ORDER BY id DESC LIMIT 1').get(tenantId, phone)
    if (ult && ult.resultado === resultado && ult.motivo === motivo && agora - ult.ts < 10 * 60 * 1000) return
    db.prepare('INSERT INTO wa_robo_log (tenant_id,phone,nome,resultado,motivo,ts) VALUES (?,?,?,?,?,?)').run(tenantId, phone, String(nome || '').slice(0, 60), resultado, motivo, agora)
    if (Math.random() < 0.02) db.prepare('DELETE FROM wa_robo_log WHERE ts < ?').run(agora - 7 * 24 * 3600 * 1000)
  } catch (e) {}
}

// Manda o link e confere se foi. Se a conexão falhar, tenta mais duas vezes
// (sem o card do link, que é o que mais demora no envio).
async function _enviarLinkComInsistencia(enviar, reenviar, quem) {
  let r = await enviar()
  for (const espera of [4000, 20000]) {
    if (r?.ok) return true
    log('🔁', `[IA] link do cardápio não foi para ${quem}, tentando de novo em ${espera / 1000}s`)
    await sleep(espera)
    r = await reenviar()
  }
  return !!r?.ok
}

// Só cumprimento? ("oi", "oi, boa noite", "olá tudo bem?")
const _CUMPR = new Set('oi oie oii oiii oiiii ola olaa hey hi hello bom boa dia tarde noite e ai eai opa salve fala alo tudo td bem blz beleza com voce voces vc vcs pessoal gente amigo amiga querida querido moca moco por'.split(' '))
function _soCumprimento(txt) {
  const p = String(txt || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean)
  return p.length > 0 && p.length <= 10 && p.every(x => _CUMPR.has(x)) && /\b(oi+e?|ola+|hey|hi|hello|opa|salve|alo|eai|e ai|bom dia|boa tarde|boa noite)\b/.test(p.join(' '))
}

// Contato que o WhatsApp mandou SEM o número (só um código @lid). Antes era
// ignorado em silêncio. Manda a saudação com o link, uma vez por dia (ou
// quando ele pede o cardápio), respondendo no próprio código.
const _lidEspera = new Set()
async function _roboContatoOculto(tenantId, jid, msg, nome) {
  if (!_vozEhWuzapi(tenantId)) return
  const cfg = db.prepare('SELECT ia_config,store_name FROM store_config WHERE tenant_id=?').get(tenantId)
  if (!(jsonParse(cfg?.ia_config) || {}).ativo || _vozPausadoParaHumano(tenantId, jid)) return
  const hoje = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10), k = `${tenantId}:${jid}`
  if (_lidEspera.has(k) || (_lastDayMsg.get(k) === hoje && !_soCumprimento(msg) && !_RE_PEDE_CARDAPIO.test(msg))) return
  const lg = _iaAutoLoopDecision(tenantId, jid, msg)
  if (lg.ignore) return
  _lidEspera.add(k)
  try {
    await sleep(3000 + Math.floor(Math.random() * 2000))
    if (_vozPausadoParaHumano(tenantId, jid)) return
    const ab = isLojaAbertaServer(tenantId)
    const texto = `Olá! 😊 Seja bem-vindo(a) ao *${cfg.store_name || 'Restaurante'}*!${ab.aberto ? '' : `\n⚠️ ${ab.motivo || 'No momento estamos fechados.'}`}\nNosso cardápio completo está aqui: ${linkCardapioTenant(tenantId)}`
    const manda = opc => async () => {
      const fim = _tenantWa.marcarEnvio(tenantId, jid, texto)
      try { const id = await _tenantWa.sendText(tenantId, jid, texto, opc); _tenantWa.markBotSent(id); return { ok: true } }
      catch (e) { log('⚠️', `[IA] contato oculto ${jid}: ${e.message}`); return { ok: false } } finally { fim() }
    }
    const ok = await _enviarLinkComInsistencia(manda({}), manda({ semPrevia: true }), jid)
    if (ok) { _lastDayMsg.set(k, hoje); _iaRespondeu(tenantId, jid) }
    _roboRegistrar(tenantId, jid, nome, ok ? 'enviado' : 'falhou', ok ? 'Contato com número oculto' : 'O WhatsApp não aceitou o envio')
  } finally { _lidEspera.delete(k) }
}

// Mesma configuração de tamanho/meio-a-meio já usada no cardápio web e no chat
// de acompanhamento (custom_groups com tipo 'pizza_sizes'/'tamanhos_pizza') —
// duplicado aqui (em vez de importar de routes.js) pra não criar dependência
// cruzada entre os dois arquivos.
function _vozPizzaSizes(item) {
  let groups = []
  try { groups = item?.custom_groups ? JSON.parse(item.custom_groups) : [] } catch {}
  const g = (Array.isArray(groups) ? groups : []).find(x => x && (x.tipo === 'pizza_sizes' || x.tipo === 'tamanhos_pizza') && Array.isArray(x.tamanhos))
  if (!g) return null
  const tamanhos = g.tamanhos.map(t => ({
    key: String(t.key || t.nome || '').toUpperCase(),
    nome: String(t.nome || t.label || t.key || ''),
    preco: parseFloat(t.preco ?? t.price ?? t.valor ?? 0) || 0
  })).filter(t => t.key && t.preco >= 0)
  if (!tamanhos.length) return null
  return { regra: String(g.regra_meio || g.regra || 'maior').toLowerCase(), tamanhos }
}
function _vozPizzaSizePrice(item, sizeKey) {
  const cfg = _vozPizzaSizes(item)
  if (!cfg) return { price: parseFloat(item?.price) || 0, label: null, regra: 'maior' }
  const t = cfg.tamanhos.find(x => x.key === String(sizeKey || '').toUpperCase()) || cfg.tamanhos[0]
  return { price: t ? t.preco : (parseFloat(item?.price) || 0), label: t ? t.nome : null, regra: cfg.regra }
}
function _vozEhPizza(item) {
  if (!item) return false
  if (item.item_type === 'pizza') return true
  if (_vozPizzaSizes(item)) return true
  const catTxt = `${item.cat || ''} ${item.cat_key || ''}`.toLowerCase()
  return catTxt.includes('pizza')
}
// IMPORTANTE: o cardápio (gestor-cardapio.js, fonte da verdade) liga item à
// categoria pelo NOME — "menu_items.cat_key" (ou o texto "cat") tem que bater
// com "categories.name" — NUNCA por "categories.id". Não existe FK numérica
// de verdade em uso hoje (category_id fica sempre vazio na prática). O bug
// original comparava cat_key com c.id (um número contra um texto, nunca
// batia), por isso nenhuma categoria aparecia no catálogo por voz mesmo
// quando a loja tinha itens cadastrados normalmente.
// Status de item também segue o admin: 'esgotado' e 'pausado' ficam de fora
// (mantemos 'inativo' também na lista só por segurança, caso apareça em
// dado antigo).
const _VOZ_STATUS_INDISPONIVEL = ['esgotado', 'pausado', 'inativo']
// Produto ou categoria que o gestor escondeu do cardápio do cliente
// ("Onde aparece" → cardapio_oculto = 1) também fica de fora do robô do
// WhatsApp. "t" é o nome/apelido da tabela menu_items na consulta.
function _vozSqlVisivelCliente(t = 'menu_items') {
  return ` AND COALESCE(${t}.cardapio_oculto,0)=0 AND NOT EXISTS (SELECT 1 FROM categories hc WHERE hc.tenant_id=${t}.tenant_id AND COALESCE(hc.cardapio_oculto,0)=1 AND (hc.id=${t}.category_id OR hc.name=${t}.cat_key OR (COALESCE(${t}.cat_key,'')='' AND hc.name=${t}.cat)))`
}
function _vozItemOcultoCliente(tenantId, item) {
  if (!item) return true
  if (Number(item.cardapio_oculto) === 1) return true
  try {
    return !!db.prepare(`SELECT 1 FROM categories WHERE tenant_id=? AND COALESCE(cardapio_oculto,0)=1 AND (id=? OR name=? OR (?='' AND name=?)) LIMIT 1`)
      .get(tenantId, item.category_id ?? -1, item.cat_key || '', item.cat_key || '', item.cat || '')
  } catch { return false }
}

// Pizza fica de fora da extração por IA (_vozItemEhComplexo exclui — preço
// varia demais com tamanho/meio-a-meio pra confiar só no áudio), então
// "quero uma pizza de carne de sol" sempre caía no catálogo do zero, mesmo
// o cliente já tendo dito o sabor. Aqui casa o texto transcrito direto com
// o NOME de uma pizza do cardápio, pra pular direto pro fluxo de pizza
// (tamanho/meio-a-meio) já com o sabor certo, sem reperguntar o óbvio.
// Exige bater 100% das palavras "fortes" (>=4 letras) do sabor no texto —
// prefere não arriscar (cai no catálogo normal) a adicionar sabor errado.
function _vozCasarPizzaPorNome(tenantId, texto) {
  const norm = _normBairro(texto)
  if (!norm) return null
  const pizzas = db.prepare(`
    SELECT * FROM menu_items
    WHERE tenant_id=? AND (status IS NULL OR status NOT IN (${_VOZ_STATUS_INDISPONIVEL.map(() => '?').join(',')}))${_vozSqlVisivelCliente()}
  `).all(tenantId, ..._VOZ_STATUS_INDISPONIVEL).filter(_vozEhPizza)
  let melhor = null, melhorScore = 0
  for (const p of pizzas) {
    const nomeSabor = _normBairro(p.name.replace(/^pizza\s*/i, ''))
    const palavras = nomeSabor.split(/\s+/).filter(w => w.length >= 4)
    if (!palavras.length) continue
    const bate = palavras.filter(w => norm.includes(w)).length
    const score = bate / palavras.length
    if (bate > 0 && score > melhorScore) { melhor = p; melhorScore = score }
  }
  return melhorScore >= 1 ? melhor : null
}
// Detecta sinal EXPLÍCITO de meio a meio (2 sabores) no texto — sem esse
// sinal, um sabor só mencionado (ex: "pizza de calabresa") é sempre tratado
// como pizza INTEIRA, sem perguntar "inteira ou meio a meio" depois. Critério
// deliberadamente estreito (poucos padrões bem claros) pra não arriscar tratar
// como meio a meio um pedido que era só inteira mesmo.
function _vozTemSinalMeioAMeio(texto) {
  const norm = _normBairro(texto)
  if (!norm) return false
  if (/meio\s*a\s*meio/.test(norm)) return true
  if (/\bmeio\b.*\bmeio\b/.test(norm)) return true
  if (/\bmeia\b.*\bmeia\b/.test(norm)) return true
  if (/\bmetade\b.*\bmetade\b/.test(norm)) return true
  if (/\b(dois|2)\s+sabores\b/.test(norm)) return true
  return false
}
// Só chamada quando _vozTemSinalMeioAMeio já deu true — tenta achar o 2º
// sabor (outro lado) entre os "irmãos" (mesma categoria) do 1º sabor já
// casado, com o mesmo critério rigoroso de _vozCasarPizzaPorNome (bate 100%
// das palavras fortes do nome). Não achando, quem chamou pergunta só isso
// (pula a pergunta "inteira ou meio a meio", que já foi respondida pelo sinal
// no texto — falta só qual é o outro sabor).
function _vozDetectarSegundoSaborNoTexto(tenantId, item1, texto) {
  const norm = _normBairro(texto)
  if (!norm) return null
  const siblings = _vozPizzaSiblings(tenantId, item1)
  let melhor = null, melhorScore = 0
  for (const p of siblings) {
    const nomeSabor = _normBairro(p.name.replace(/^pizza\s*/i, ''))
    const palavras = nomeSabor.split(/\s+/).filter(w => w.length >= 4)
    if (!palavras.length) continue
    const bate = palavras.filter(w => norm.includes(w)).length
    const score = bate / palavras.length
    if (bate > 0 && score > melhorScore) { melhor = p; melhorScore = score }
  }
  return melhorScore >= 1 ? melhor : null
}
// Tenta achar o TAMANHO da pizza já dito no texto (ex: "pizza grande de
// calabresa") — casa contra o NOME real de cada tamanho configurado pro item
// (nunca um valor fixo tipo "grande"/"média", porque cada tenant nomeia do
// seu jeito, ex: "Família", "Gigante", "Broto"). Só decide se achar
// exatamente 1 tamanho batendo — 0 ou 2+ batendo é ambíguo, pergunta como já
// era (mais seguro que arriscar tamanho errado, que muda o preço).
function _vozDetectarTamanhoNoTexto(item, texto) {
  const cfg = _vozPizzaSizes(item)
  if (!cfg) return null
  const norm = _normBairro(texto)
  if (!norm) return null
  const bateram = cfg.tamanhos.filter(t => {
    const nomeNorm = _normBairro(t.nome).replace(/\(.*?\)/g, '').trim()
    if (!nomeNorm) return false
    const escapado = nomeNorm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp(`\\b${escapado}\\b`).test(norm)
  })
  return bateram.length === 1 ? bateram[0].key : null
}
function _vozCategoriasAtivas(tenantId) {
  return db.prepare(`
    SELECT c.id, c.name, c.label
    FROM categories c
    WHERE c.tenant_id=? AND (c.ativo IS NULL OR c.ativo=1) AND COALESCE(c.cardapio_oculto,0)=0
      AND EXISTS (
        SELECT 1 FROM menu_items m
        WHERE m.tenant_id=c.tenant_id AND (m.category_id=c.id OR m.cat_key=c.name OR m.cat=c.name)
          AND (m.status IS NULL OR m.status NOT IN (${_VOZ_STATUS_INDISPONIVEL.map(() => '?').join(',')}))${_vozSqlVisivelCliente('m')}
      )
    ORDER BY c.sort_order, c.id
  `).all(tenantId, ..._VOZ_STATUS_INDISPONIVEL)
}
// Identifica a categoria de bebidas do cardápio (pelo nome/label) pra poder
// oferecer proativamente depois que o cliente adiciona um item de comida —
// se a loja não tiver uma categoria assim configurada, simplesmente não há
// o que sugerir.
function _vozCategoriaBebidas(tenantId) {
  const cats = _vozCategoriasAtivas(tenantId)
  return cats.find(c => /bebida|refrigerante|refresco|suco\b|drink|cerveja|chopp/i.test(`${c.name} ${c.label || ''}`)) || null
}
function _vozItemEhDaCategoria(item, cat) {
  return !!item && !!cat && (item.category_id === cat.id || item.cat_key === cat.name || item.cat === cat.name)
}
// ── Pergunta de disponibilidade ("tem pratinho?", "vocês tem sobremesa?")
// ────────────────────────────────────────────────────────────────────────
// Reconhece uma PERGUNTA sobre se um item existe/está disponível — bem
// diferente de um PEDIDO ("quero um pratinho"). Só casa um padrão simples e
// comum ("(vocês) tem <algo>?"); frase longa ou fora desse padrão não entra
// aqui (cai no fluxo normal de pedido/extração por IA).
const _VOZ_PERGUNTA_TEM_RE = /^(?:e\s+)?(?:voc[eê]s?\s+)?(?:ainda\s+)?tem\s+(.+?)\s*\??$/i
function _vozDetectarPerguntaDisponibilidade(texto) {
  const t = String(texto || '').trim()
  if (!t || t.length > 60) return null // frase curta e direta — evita casar frases longas de pedido
  const m = t.match(_VOZ_PERGUNTA_TEM_RE)
  if (!m) return null
  let nome = m[1].trim()
    .replace(/^(a[íi]|um|uma|uns|umas)\s+/i, '')
    .replace(/\bno card[aá]pio\b/gi, '')
    .replace(/[?!.]+$/g, '')
    .trim()
  if (!nome || nome.split(/\s+/).length > 6) return null
  return nome
}
// Busca o nome perguntado contra TODO o cardápio do tenant (inclui item
// pausado/esgotado — só pra saber que existe mas não pode ser oferecido
// agora, sem revelar esse detalhe pro cliente). Match exato tem
// prioridade; senão aceita nome contido/contendo (ex: "coca" bate com
// "Coca-Cola 1L").
function _vozBuscarDisponibilidade(tenantId, nomePerguntado) {
  const todos = db.prepare('SELECT id, name, price, status, cardapio_oculto, category_id, cat, cat_key FROM menu_items WHERE tenant_id=?').all(tenantId)
    .map(it => _vozItemOcultoCliente(tenantId, it) ? { ...it, status: 'pausado' } : it)
  const norm = _normBairro(nomePerguntado)
  if (!norm) return null
  let parcial = null
  for (const it of todos) {
    const nomeNorm = _normBairro(it.name)
    if (!nomeNorm) continue
    if (nomeNorm === norm) return { item: it, disponivel: !_VOZ_STATUS_INDISPONIVEL.includes(it.status) }
    if (!parcial && (nomeNorm.includes(norm) || norm.includes(nomeNorm))) parcial = it
  }
  return parcial ? { item: parcial, disponivel: !_VOZ_STATUS_INDISPONIVEL.includes(parcial.status) } : null
}
// Se o texto for uma pergunta de disponibilidade, responde na hora (sem
// mexer no carrinho) e retoma o pedido de onde estava (mostra os botões de
// novo) — chamado só quando já existe um pedido em andamento (draft com
// item(ns) ou estado pendente), que é quando essa pergunta tende a surgir
// ("lembrei que também tem X"). Item pausado/esgotado/inexistente sempre
// responde "não temos" (o cliente não precisa saber que está pausado).
// Retorna true se tratou (quem chamou deve parar ali); false se não era
// uma pergunta desse tipo.
async function _vozResponderPerguntaDisponibilidade(tenantId, phone, inst, draft, texto) {
  const nome = _vozDetectarPerguntaDisponibilidade(texto)
  if (!nome) return false
  const achado = _vozBuscarDisponibilidade(tenantId, nome)
  if (achado?.disponivel) {
    await sendWA(phone, `Sim, temos! 😉 *${achado.item.name}* — R$${_fmtR$(achado.item.price)}`, inst)
  } else {
    await sendWA(phone, `No momento não temos "${nome}" 🙏`, inst)
  }
  await _vozOferecerMaisItens(tenantId, phone, inst, draft || { itens: [] })
  return true
}
// Verifica se o rascunho já tem algum item da categoria de bebidas — evita
// oferecer bebida de novo pra quem já colocou uma no pedido.
function _vozPedidoJaTemBebida(tenantId, draft, catBebida) {
  return (draft.itens || []).some(it => _vozItemEhDaCategoria(_vozItemPorId(tenantId, it.id), catBebida))
}
// Mostra o carrossel/lista de bebidas como sugestão (upsell) depois que o
// cliente já tem pelo menos um item de comida no pedido. Retorna true se
// mandou a oferta (quem chamou deve parar ali e esperar a resposta); false
// se não tinha o que oferecer (sem categoria de bebida, sem itens, já
// ofertado antes nesse pedido, ou o cliente já colocou bebida).
async function _vozOfertarBebidaSeAplicavel(tenantId, phone, inst, draft) {
  if (draft._bebidaOferecida) return false
  const catBebida = _vozCategoriaBebidas(tenantId)
  if (!catBebida) return false
  if (_vozPedidoJaTemBebida(tenantId, draft, catBebida)) return false
  const itensBebida = _vozItensDaCategoria(tenantId, catBebida.id)
  if (!itensBebida.length) return false
  await _vozListarItensCategoria(tenantId, phone, inst, { ...draft, _bebidaOferecida: true }, catBebida.id, {
    titulo: 'Bebidas',
    texto: 'Quer aproveitar e já pedir uma bebida pra acompanhar? 🥤',
    voltarLabel: 'Não, obrigado',
    semCards: true
  })
  return true
}
function _vozItensDaCategoria(tenantId, catId) {
  const cat = db.prepare('SELECT id, name FROM categories WHERE tenant_id=? AND id=?').get(tenantId, catId)
  const catName = cat?.name || '__none__'
  return db.prepare(`
    SELECT * FROM menu_items
    WHERE tenant_id=? AND (category_id=? OR cat_key=? OR cat=?)
      AND (status IS NULL OR status NOT IN (${_VOZ_STATUS_INDISPONIVEL.map(() => '?').join(',')}))${_vozSqlVisivelCliente()}
    ORDER BY name
  `).all(tenantId, catId, catName, catName, ..._VOZ_STATUS_INDISPONIVEL)
}
function _vozPizzaSiblings(tenantId, item) {
  const catKey = item.cat_key || null
  const catLabel = item.cat || null
  return db.prepare(`
    SELECT * FROM menu_items
    WHERE tenant_id=? AND id<>? AND (cat_key=? OR cat=?)
      AND (status IS NULL OR status NOT IN (${_VOZ_STATUS_INDISPONIVEL.map(() => '?').join(',')}))${_vozSqlVisivelCliente()}
    ORDER BY name
  `).all(tenantId, item.id, catKey, catLabel, ..._VOZ_STATUS_INDISPONIVEL)
}
function _vozItemPorId(tenantId, itemId) {
  return db.prepare('SELECT * FROM menu_items WHERE tenant_id=? AND id=?').get(tenantId, itemId)
}
// Casa a resposta do cliente (toque na lista/botão OU texto digitado — número
// da opção ou nome parecido) contra uma lista de opções mostrada. Usado em
// todos os passos novos do catálogo interativo, no mesmo espírito de robustez
// que o resto do fluxo de voz já tem pros passos em texto puro.
function _vozResolverEscolha(msgRaw, choiceId, opcoes) {
  if (choiceId) {
    const hit = opcoes.find(o => o.id === choiceId)
    if (hit) return hit
  }
  const digitado = String(msgRaw || '').trim()
  const idx = parseInt(digitado, 10)
  if (idx >= 1 && idx <= opcoes.length && /^\d+$/.test(digitado)) return opcoes[idx - 1]
  const norm = _normBairro(digitado)
  if (norm) {
    const exact = opcoes.find(o => _normBairro(o.label) === norm)
    if (exact) return exact
    const partial = opcoes.find(o => _normBairro(o.label).includes(norm) || norm.includes(_normBairro(o.label)))
    if (partial) return partial
  }
  return null
}
const _fmtR$ = v => (parseFloat(v) || 0).toFixed(2).replace('.', ',')
// Fotos de itens (image_url) são gravadas como caminho relativo (ex:
// "/uploads/xxx.jpg") — funciona no cardápio web (mesmo domínio), mas o
// WhatsApp (Evolution/WuzAPI) precisa de uma URL pública completa pra baixar
// a imagem; sem isso o envio falha em silêncio (só o "digitando" aparece).
// Já vem absoluta (http/https) → mantém como está.
function _vozUrlAbsoluta(tenantId, url) {
  const u = String(url || '')
  if (/^https?:\/\//i.test(u)) return u
  let segmento = ''
  try { segmento = db.prepare('SELECT segmento FROM tenants WHERE id=?').get(tenantId)?.segmento || '' } catch {}
  const base = segmento === 'acougue' ? BUTCHERBOX_BASE_URL : PUBLIC_BASE_URL
  return `${base}${u.startsWith('/') ? '' : '/'}${u}`
}

// Ponto único de decisão "botão vs lista" pra TODO o catálogo interativo —
// categorias, itens, sabores de pizza, grupos de adicional. Até 3 opções vai
// de BOTÃO (mais rápido de tocar, mais "profissional"); mais que isso vai de
// LISTA (o WhatsApp não permite mais de 3 botões). Se o envio falhar por
// qualquer motivo (ou o tenant não for WuzAPI), cai pro texto numerado de
// sempre — nunca deixa o cliente sem next step.
async function _vozEnviarOpcoes(phone, inst, { titulo, texto, rows, buttonText }) {
  let ok = false
  if (rows.length && rows.length <= 3) {
    ok = await sendWAButtons(phone, inst, { text: texto, buttons: rows.map(r => ({ id: r.id, text: r.title })) })
  } else if (rows.length) {
    ok = await sendWAList(phone, inst, { title: titulo, text: texto, buttonText: buttonText || 'Ver opções', sections: [{ title: titulo, rows }] })
  }
  if (!ok) {
    const txt = rows.map((r, i) => `${i + 1}. ${r.title}${r.description ? ` (${r.description})` : ''}`).join('\n')
    await sendWA(phone, `${texto}\n${txt}\n\nResponda com o número da opção.`, inst)
  }
  return ok
}

// Manda o detalhamento do pedido atual — item a item, com preço, e o total —
// toda vez que o fluxo passa por aqui com item(ns) já resolvido(s) (seja um
// item novo reconhecido por áudio/texto, seja um escolhido no catálogo
// interativo). Assim o cliente sempre vê exatamente o que foi entendido e
// quanto cada coisa custa, sem precisar perguntar.
async function _vozEnviarResumoItens(phone, inst, itens) {
  const linhas = (itens || []).map(it => {
    const obsTxt = it.obs ? ` (${it.obs})` : ''
    return `${it.qty}x ${it.name}${obsTxt} — R$${_fmtR$(it.price * it.qty)}`
  }).join('\n')
  const total = (itens || []).reduce((s, it) => s + it.price * it.qty, 0)
  await sendWA(phone, `✅ Pedido atualizado:\n\n${linhas}\n\n*Total: R$${_fmtR$(total)}*`, inst)
}

// Abre a lista "qual item remover" — usado tanto na edição depois da
// confirmação final quanto na tela de decisão "adicionar/remover/finalizar"
// no meio do catálogo interativo.
async function _vozIniciarRemoverItem(tenantId, phone, inst, draftSemMeta) {
  const itens = draftSemMeta.itens || []
  if (!itens.length) {
    await _vozOferecerMaisItens(tenantId, phone, inst, draftSemMeta)
    return
  }
  const opcoesRm = itens.map((it, idx) => ({ id: `rm:${idx}`, label: `${it.qty}x ${it.name}` }))
  opcoesRm.push({ id: '__voltar', label: 'Voltar' })
  _vozSalvarDraft(tenantId, phone, { estado: 'aguardando_remover_item', ...draftSemMeta, meta: { opcoes: opcoesRm } })
  await _vozEnviarOpcoes(phone, inst, {
    titulo: 'Remover item',
    texto: 'Qual item você quer remover?',
    buttonText: 'Ver itens',
    rows: opcoesRm.map(o => ({ id: o.id, title: o.label.slice(0, 24) }))
  })
}
// Depois de remover (ou voltar sem remover): se tipo/endereço/pagamento já
// tinham sido resolvidos antes (edição depois da confirmação final), volta
// pro resumo final; senão (edição no meio do catálogo, antes de chegar lá),
// volta pra tela normal de "adicionar mais / finalizar".
async function _vozVoltarAposRemover(tenantId, phone, inst, draft) {
  if (draft.addr) { await _vozMontarConfirmacaoFinal(tenantId, phone, inst, draft) } else { await _vozOferecerMaisItens(tenantId, phone, inst, draft) }
}

// Lista de categorias + "Finalizar pedido" — ponto de entrada/retorno do
// catálogo interativo. Sempre que chega aqui, todos os itens já ditos no
// áudio (e grupos deles) já estão resolvidos — isso só oferece ADICIONAR mais.
async function _vozOferecerMaisItens(tenantId, phone, inst, draftIn) {
  const { estado: _e, meta: _m, ...draft } = draftIn
  // "addr" só existe se tipo/endereço/pagamento JÁ tinham sido resolvidos
  // antes (edição depois da confirmação: "Não" → "Adicionar item") — nesse
  // caso nunca volta a perguntar isso de novo, só refaz o resumo final com
  // os itens atuais (relevante quando não há catálogo interativo disponível
  // aqui embaixo, ex: loja Evolution/sem categoria).
  if (!_vozEhWuzapi(tenantId)) {
    if (draft.addr) { await _vozMontarConfirmacaoFinal(tenantId, phone, inst, draft) } else { await _vozResolverTipoEEndereco(tenantId, phone, inst, draft) }
    return
  }
  const cats = _vozCategoriasAtivas(tenantId)
  if (!cats.length) {
    if (draft.addr) { await _vozMontarConfirmacaoFinal(tenantId, phone, inst, draft) } else { await _vozResolverTipoEEndereco(tenantId, phone, inst, draft) }
    return
  }
  const jaTemItens = draft.itens?.length > 0
  if (!jaTemItens) {
    // Pedido ainda vazio — não faz sentido oferecer "Finalizar pedido" (não
    // tem nada pra finalizar ainda), então já mostra a lista de categorias
    // direto, sem a etapa de decisão abaixo.
    await _vozListarCategorias(tenantId, phone, inst, draft)
    return
  }
  // Antes de qualquer outra coisa, manda o detalhamento item a item + total
  // — assim o cliente sempre vê o que foi entendido/adicionado e o preço de
  // cada item, sem precisar perguntar "quanto ficou".
  await _vozEnviarResumoItens(phone, inst, draft.itens)
  // Já tem item(ns) no pedido: em vez de misturar "Finalizar pedido" dentro
  // da mesma lista de categorias (confunde o cliente — ele via uma lista só
  // com tudo junto), primeiro pergunta com BOTÕES separados e claros: um
  // pra ver as categorias e adicionar mais, outro pra remover algo, outro
  // pra fechar o pedido.
  // Antes disso, se ainda não ofertou bebida nesse pedido e o cliente ainda
  // não tem nenhuma no carrinho, sugere uma vez (upsell) — só continua pra
  // tela de decisão se não tinha bebida pra oferecer.
  if (await _vozOfertarBebidaSeAplicavel(tenantId, phone, inst, draft)) return
  const opcoesDecisao = [
    { id: '__adicionar', label: 'Adicionar item' },
    { id: '__remover', label: 'Remover item' },
    { id: '__finalizar', label: 'Finalizar pedido' }
  ]
  _vozSalvarDraft(tenantId, phone, { estado: 'aguardando_decisao_itens', ...draft, meta: { opcoes: opcoesDecisao } })
  await _vozEnviarOpcoes(phone, inst, {
    titulo: 'Cardápio',
    texto: 'Quer adicionar mais alguma coisa?',
    buttonText: 'Escolher',
    rows: opcoesDecisao.map(o => ({ id: o.id, title: o.label }))
  })
}

// Mostra a lista de categorias pra escolher o que adicionar — usada tanto
// quando o pedido ainda está vazio (ver acima) quanto depois que o cliente
// toca "Adicionar item" na tela de decisão.
async function _vozListarCategorias(tenantId, phone, inst, draft) {
  const cats = _vozCategoriasAtivas(tenantId)
  const opcoes = cats.map(c => ({ id: `cat:${c.id}`, label: c.label || c.name }))
  opcoes.push({ id: '__voltar', label: 'Voltar' })
  _vozSalvarDraft(tenantId, phone, { estado: 'aguardando_mais_itens', ...draft, meta: { opcoes } })
  const rows = cats.map(c => ({ id: `cat:${c.id}`, title: (c.label || c.name).slice(0, 24) }))
  rows.push({ id: '__voltar', title: '⬅️ Voltar' })
  await _vozEnviarOpcoes(phone, inst, {
    titulo: 'Cardápio',
    texto: draft.itens?.length ? 'Escolha uma categoria:' : 'O que você vai querer? Escolha uma categoria.',
    buttonText: 'Ver categorias',
    rows
  })
}

// Carrossel de produtos do pedido pelo WhatsApp: cada produto vira um
// cartão com foto, nome, preço, descrição curta e um único botão
// "Adicionar". O WhatsApp aceita até 10 cartões por carrossel; categoria
// maior vai em mais de um (até 30 produtos; o resto fica só na lista).
// Retorna true se mandou ao menos um carrossel. Se a WuzAPI não aceitar
// carrossel, manda as fotos com legenda (sem botão), que abrem em qualquer
// WhatsApp, e a lista logo depois resolve a escolha.
async function _vozEnviarCarrosselItens(tenantId, phone, inst, itens, catNome) {
  if (!itens.length) return false
  let cor = ''
  try { cor = db.prepare('SELECT store_cor FROM store_config WHERE tenant_id=?').get(tenantId)?.store_cor || '' } catch {}
  const urlAbsoluta = u => _vozUrlAbsoluta(tenantId, u)
  const cards = []
  for (const i of itens.slice(0, 30)) {
    let foto = null
    try { foto = await _waCardFoto.fotoCartao(i, { uploadsDir: UPLOADS_DIR, cor, urlAbsoluta }) } catch {}
    if (!foto) continue
    const nome = String(i.name || '').replace(/[*_~]/g, '').trim()
    let preco = ''
    if (!i.hide_price) {
      const antigo = parseFloat(i.price_old)
      preco = (parseFloat(i.price) || 0) > 0 && antigo > (parseFloat(i.price) || 0) ? `~R$ ${_fmtR$(antigo)}~  R$ ${_fmtR$(i.price)}` : `R$ ${_fmtR$(i.price)}`
    }
    let corpo = `*${nome}*` + (preco ? `\n${preco}` : '')
    const desc = String(i.description || '').replace(/\s+/g, ' ').trim()
    const sobra = 160 - corpo.length - 1
    if (desc && sobra > 20) corpo += `\n${desc.length > sobra ? desc.slice(0, sobra - 1).trimEnd() + '…' : desc}`
    cards.push({ image: foto, text: corpo.slice(0, 160), buttons: [{ id: `item:${i.id}`, text: 'Adicionar' }] })
  }
  if (!cards.length) return false
  let enviou = false
  for (let k = 0; k < cards.length; k += 10) {
    const lote = cards.slice(k, k + 10)
    const intro = k === 0
      ? `${catNome ? `*${String(catNome).replace(/[*_~]/g, '')}*\n` : ''}Deslize para o lado e toque em *Adicionar* no que você quiser.`
      : 'Mais opções:'
    const ok = await sendWACarousel(phone, inst, { text: intro, cards: lote })
    if (ok) { enviou = true; continue }
    if (enviou) break // um lote já foi; o resto fica na lista
    // Carrossel recusado: fotos com legenda (só produtos que têm foto)
    for (const i of itens.filter(x => x.image_url).slice(0, 10)) {
      const precoTxt = i.hide_price ? '' : `R$ ${_fmtR$(i.price)}`
      const desc = String(i.description || '').trim()
      const legenda = `*${i.name}*${precoTxt ? `\n${precoTxt}` : ''}${desc ? `\n${desc}` : ''}`
      try { await sendWAImage(phone, _vozUrlAbsoluta(tenantId, i.image_url), legenda, inst) } catch {}
    }
    return false
  }
  return enviou
}

// Destaques nas boas-vindas: depois do link do cardápio, quem manda "bom dia"
// (ou a primeira mensagem do dia) recebe um carrossel com os produtos em
// destaque da loja — marcados um a um ou de uma categoria marcada inteira
// como destaque, igual à faixa "Destaques" do cardápio. Cada cartão tem
// foto com selo ("OFERTA -17%" quando tem preço antigo maior, senão
// "DESTAQUE"), nome, preço e o botão "Ver no cardápio", que abre o cardápio
// já com o produto aberto (&produto=ID). Só para WuzAPI. No máximo uma vez a
// cada 6 horas por cliente, para não repetir a cada "oi".
const _destaquesEnviados = new Map()
async function _enviarDestaquesSaudacao(tenantId, phone, inst, linkCardapio) {
  if (process.env.WA_DESTAQUES_SAUDACAO === '0') { log('ℹ️', `[DESTAQUES] desligado (WA_DESTAQUES_SAUDACAO=0) [${tenantId}]`); return false }
  // A loja pode desligar em Robô > Agente IA > "Mandar os Mais vendidos nas boas-vindas"
  try {
    const c = db.prepare('SELECT ia_config FROM store_config WHERE tenant_id=?').get(tenantId)
    const ia = c?.ia_config ? JSON.parse(c.ia_config) : {}
    if (ia.destaques_saudacao === false) { log('ℹ️', `[DESTAQUES] desligado pela loja no gestor [${tenantId}]`); return false }
  } catch (e) {}
  if (typeof inst !== 'string' || !inst.startsWith(WUZAPI_SENTINEL)) { log('ℹ️', `[DESTAQUES] não enviado: loja não está na WuzAPI (carrossel só funciona nela) [${tenantId}]`); return false }
  if (!linkCardapio) { log('ℹ️', `[DESTAQUES] não enviado: loja sem link do cardápio [${tenantId}]`); return false }
  const chave = `${tenantId}:${String(phone || '').replace(/\D/g, '')}`
  const ultimo = _destaquesEnviados.get(chave)
  if (ultimo && Date.now() - ultimo < 6 * 3600 * 1000) { log('ℹ️', `[DESTAQUES] não enviado: ${phone} já recebeu nas últimas 6h [${tenantId}]`); return false }
  let itens = []
  try {
    const catsPromo = db.prepare('SELECT id, name FROM categories WHERE tenant_id=? AND COALESCE(promo,0)=1 AND COALESCE(ativo,1)<>0').all(tenantId)
    const ids = catsPromo.map(c => c.id)
    const nomes = catsPromo.map(c => c.name)
    const marcas = (lista, campo) => lista.length ? ` OR ${campo} IN (${lista.map(() => '?').join(',')})` : ''
    itens = db.prepare(`
      SELECT * FROM menu_items
      WHERE tenant_id=?
        AND (COALESCE(destaque,0)=1${marcas(ids, 'category_id')}${marcas(nomes, 'cat_key')}${marcas(nomes, 'cat')})
        AND (status IS NULL OR status NOT IN (${_VOZ_STATUS_INDISPONIVEL.map(() => '?').join(',')}))${_vozSqlVisivelCliente()}
      ORDER BY COALESCE(destaque,0) DESC, COALESCE(sort_order, 999999), name
      LIMIT 10
    `).all(tenantId, ...ids, ...nomes, ...nomes, ..._VOZ_STATUS_INDISPONIVEL)
  } catch (e) { log('⚠️', '[DESTAQUES] busca falhou:', e.message); return false }
  if (!itens.length) { log('ℹ️', `[DESTAQUES] não enviado: a loja não tem produto marcado como destaque (nem categoria em destaque) [${tenantId}]`); return false }
  _destaquesEnviados.set(chave, Date.now())
  if (_destaquesEnviados.size > 5000) _destaquesEnviados.delete(_destaquesEnviados.keys().next().value)

  let cor = ''
  try { cor = db.prepare('SELECT store_cor FROM store_config WHERE tenant_id=?').get(tenantId)?.store_cor || '' } catch {}
  const urlAbsoluta = u => _vozUrlAbsoluta(tenantId, u)
  let temOferta = false
  // Prepara as fotos todas ao mesmo tempo (os downloads correm juntos), com
  // limite de 25s: o que não ficar pronto a tempo fica de fora desta vez e
  // termina de ser preparado por trás (fica guardado para o próximo cliente).
  const t0 = Date.now()
  const prontos = await Promise.all(itens.map(async i => {
    const antigo = parseFloat(i.price_old), atual = parseFloat(i.price) || 0
    const pct = !i.hide_price && antigo > atual && atual > 0 ? Math.round((1 - atual / antigo) * 100) : 0
    const selo = pct > 0 ? `OFERTA -${pct}%` : 'MAIS VENDIDO'
    let foto = null
    try {
      foto = await Promise.race([
        _waCardFoto.fotoCartao(i, { uploadsDir: UPLOADS_DIR, cor, urlAbsoluta, selo }),
        new Promise(r => setTimeout(() => r(null), 25000))
      ])
    } catch (e) { log('⚠️', `[DESTAQUES] foto de "${i.name}" falhou: ${e.message}`) }
    return { i, antigo, atual, pct, foto }
  }))
  const cards = []
  for (const { i, antigo, atual, pct, foto } of prontos) {
    if (!foto) continue
    if (pct > 0) temOferta = true
    const nome = String(i.name || '').replace(/[*_~]/g, '').trim()
    const preco = i.hide_price ? '' : (pct > 0 ? `~R$ ${_fmtR$(antigo)}~  *R$ ${_fmtR$(atual)}*` : `R$ ${_fmtR$(atual)}`)
    let corpo = `*${nome}*` + (preco ? `\n${preco}` : '')
    const desc = String(i.description || '').replace(/\s+/g, ' ').trim()
    const sobra = 160 - corpo.length - 1
    if (desc && sobra > 20) corpo += `\n${desc.length > sobra ? desc.slice(0, sobra - 1).trimEnd() + '…' : desc}`
    cards.push({
      image: foto,
      text: corpo.slice(0, 160),
      // Botão de RESPOSTA (o mesmo tipo do carrossel do marketing, que chega
      // em qualquer WhatsApp). Botão de link dentro de carrossel o WhatsApp
      // descarta sem avisar. Ao tocar, _destaqueResponderToque manda o link.
      // Um botão só por cartão. (Os ids nunca podem se repetir no carrossel:
      // o WhatsApp recusa tudo com "duplicate reply id".)
      buttons: [{ id: `destaque:${i.id}`, text: 'Quero este' }]
    })
  }
  log('🔎', `[DESTAQUES] fotos prontas: ${cards.length} de ${itens.length} em ${((Date.now() - t0) / 1000).toFixed(1)}s, enviando para ${phone} [${tenantId}]`)
  if (!cards.length) { _destaquesEnviados.delete(chave); log('⚠️', `[DESTAQUES] não enviado: nenhuma foto de cartão ficou pronta (${itens.length} produtos) [${tenantId}]`); return false }
  const intro = temOferta
    ? `🔥 *Ofertas e mais vendidos da casa*\nOs preferidos dos nossos clientes. Toque em *Quero este* no que te deu vontade 😋`
    : `🔥 *Os mais vendidos da casa*\nOs preferidos dos nossos clientes. Toque em *Quero este* no que te deu vontade 😋`
  await sleep(1200 + Math.floor(Math.random() * 800))
  const ok = await sendWACarousel(phone, inst, { text: intro, cards })
  if (ok) log('🤖', `[DESTAQUES] ${cards.length} cartões → ${phone} [${tenantId}]`)
  else { _destaquesEnviados.delete(chave); log('⚠️', `[DESTAQUES] a WuzAPI recusou o carrossel para ${phone} (veja a linha "sendCarousel falhou" acima) [${tenantId}]`) }
  return !!ok
}

// Cliente tocou em "Ver no cardápio" num cartão de destaque: responde com o
// botão de link que abre o cardápio já com aquele produto aberto. É o mesmo
// tipo de mensagem do "Abrir cardápio" das boas-vindas.
async function _destaqueResponderToque(tenantId, phone, inst, itemId) {
  const item = itemId === 'cardapio' ? null : _vozItemPorId(tenantId, itemId)
  const base = linkCardapioTenant(tenantId)
  const link = item ? `${base}${base.includes('?') ? '&' : '?'}produto=${encodeURIComponent(item.id)}` : base
  const nome = item ? String(item.name || '').replace(/[*_~]/g, '').trim() : ''
  const texto = item
    ? `Ótima escolha! 😋\n*${nome}*\nToque em *Pedir agora* para abrir no cardápio.`
    : itemId === 'cardapio'
      ? 'Aqui está o nosso *cardápio completo*, com todos os produtos. Toque abaixo para abrir.'
      : 'Esse produto não está mais disponível. Toque abaixo para ver o cardápio completo.'
  if (typeof inst === 'string' && inst.startsWith(WUZAPI_SENTINEL)) {
    try {
      await _wuzDigitando(tenantId, phone, 900)
      setTimeout(_tenantWa.marcarEnvio(tenantId, phone, null), 60000)
      const r = await _tenantWa.sendButtons(tenantId, phone, {
        text: texto,
        buttons: [{ type: 'url', id: 'abrir_produto', text: item ? 'Pedir agora' : 'Cardápio completo', url: link }]
      })
      const id = typeof r === 'string' ? r : (r?.Id || r?.id || null)
      if (id) _tenantWa.markBotSent(id)
      log('🤖', `[DESTAQUES] toque em "${nome || (itemId === 'cardapio' ? 'Cardápio completo' : itemId)}" → link enviado para ${phone} [${tenantId}]`)
      return
    } catch (e) { log('⚠️', '[DESTAQUES] botão do link falhou, mandando o link em texto:', e.message) }
  }
  await sendWA(phone, `${texto.replace('Toque em *Pedir agora* para abrir no cardápio.', 'Abra no cardápio:').replace('Toque abaixo para abrir.', 'Abra aqui:')}\n${link}`, inst)
}

// Lista os itens de uma categoria (ou, se for categoria de pizza, os sabores
// disponíveis pra montar a pizza) — passo seguinte a escolher uma categoria.
async function _vozListarItensCategoria(tenantId, phone, inst, draft, catId, opts = {}) {
  const itens = _vozItensDaCategoria(tenantId, catId)
  if (!itens.length) { await _vozOferecerMaisItens(tenantId, phone, inst, draft); return }
  const ehPizza = itens.some(_vozEhPizza)
  const opcoes = itens.map(i => ({ id: `item:${i.id}`, label: i.name }))
  opcoes.push({ id: '__voltar', label: opts.voltarLabel || 'Voltar às categorias' })
  _vozSalvarDraft(tenantId, phone, { estado: 'aguardando_categoria_item', ...draft, meta: { opcoes, catId, ehPizza } })
  const rows = itens.map(i => {
    const precoTxt = i.hide_price ? '' : `R$${_fmtR$(i.price)}`
    // Título mostra nome + preço (limite do WhatsApp é 24 caracteres) — o
    // preço sempre aparece por completo, e o nome é truncado se precisar de
    // espaço, pra não cortar o valor no meio.
    const title = precoTxt
      ? `${i.name.slice(0, Math.max(0, 24 - precoTxt.length - 1)).trimEnd()} ${precoTxt}`.slice(0, 24)
      : i.name.slice(0, 24)
    // Descrição fica livre pros ingredientes/detalhes do produto (72
    // caracteres do WhatsApp), sem precisar dividir espaço com o preço.
    const desc = String(i.description || '').trim()
    return {
      id: `item:${i.id}`,
      title,
      description: desc.slice(0, 72)
    }
  })
  rows.push({ id: '__voltar', title: opts.voltarLabel ? opts.voltarLabel.slice(0, 24) : '⬅️ Voltar às categorias' })
  // Antes da lista, mostra os produtos da categoria num carrossel (cartões
  // com foto, nome, preço e o botão "Adicionar"), igual ao do robô de
  // marketing. O botão manda o mesmo id da lista (item:ID), então tocar no
  // cartão ou na lista dá no mesmo. opts.semCards pula o carrossel e manda
  // só a lista (ex: upsell de bebida).
  let enviouCarrossel = false
  if (!opts.semCards) {
    const cat = db.prepare('SELECT name FROM categories WHERE tenant_id=? AND id=?').get(tenantId, catId)
    enviouCarrossel = await _vozEnviarCarrosselItens(tenantId, phone, inst, itens, cat?.name || '')
  }
  await _vozEnviarOpcoes(phone, inst, {
    titulo: opts.titulo || (ehPizza ? 'Escolha o sabor' : 'Itens'),
    texto: opts.texto || (enviouCarrossel
      ? (ehPizza ? 'Se preferir, escolha o sabor pela lista:' : 'Se preferir, escolha pela lista:')
      : (ehPizza ? 'Toque no primeiro sabor da pizza:' : 'Toque no item que você quer:')),
    buttonText: 'Ver opções',
    rows
  })
}

// Pizza: escolhido o 1º sabor, pergunta o tamanho (se a pizza tiver tamanhos
// configurados) antes de seguir. "extra" carrega o que já foi decidido a
// partir do texto do cliente (ver _vozResolverPizzaCasada): meioDecidido=true
// → já sabe que é inteira (não pergunta meio a meio depois); item2Id → já
// sabe o 2º sabor; aguardaSabor2 → sabe que é meio a meio mas falta o 2º
// sabor; soObrigatorios → pizza veio de texto/áudio (não do catálogo manual),
// então adicional opcional não mencionado não é perguntado no final.
async function _vozPizzaPerguntarTamanho(tenantId, phone, inst, draft, item, extra) {
  const meta = extra || {}
  const cfg = _vozPizzaSizes(item)
  if (!cfg) { await _vozPizzaProximoPassoAposTamanho(tenantId, phone, inst, draft, { ...meta, item1Id: item.id, sizeKey: null }); return }
  const opcoes = cfg.tamanhos.map(t => ({ id: `tam:${t.key}`, label: t.nome }))
  _vozSalvarDraft(tenantId, phone, { estado: 'aguardando_pizza_tamanho', ...draft, meta: { ...meta, opcoes, item1Id: item.id } })
  await _vozEnviarOpcoes(phone, inst, {
    titulo: 'Tamanho',
    texto: `Qual tamanho da pizza *${item.name}*?`,
    buttonText: 'Ver tamanhos',
    rows: opcoes.map(o => ({ id: o.id, title: o.label }))
  })
}
// Depois do tamanho resolvido (achado no texto ou respondido por botão),
// decide o próximo passo: se já sabe o 2º sabor ou já sabe que é inteira
// (vindo do texto do cliente), pula direto pra fechar o item; se sabe que é
// meio a meio mas falta o 2º sabor, pula a pergunta "inteira ou meio a meio"
// e pergunta só o 2º sabor; senão (nada detectado no texto, ex: catálogo
// manual), segue perguntando inteira/meio a meio como sempre.
async function _vozPizzaProximoPassoAposTamanho(tenantId, phone, inst, draft, meta) {
  if (meta.item2Id) {
    await _vozPizzaFinalizarItem(tenantId, phone, inst, draft, meta)
  } else if (meta.meioDecidido) {
    await _vozPizzaFinalizarItem(tenantId, phone, inst, draft, { ...meta, item2Id: null })
  } else if (meta.aguardaSabor2) {
    await _vozPizzaListarSegundoSabor(tenantId, phone, inst, draft, meta)
  } else {
    await _vozPizzaPerguntarMeio(tenantId, phone, inst, draft, meta)
  }
}

async function _vozPizzaPerguntarMeio(tenantId, phone, inst, draft, meta) {
  const opcoes = [{ id: 'inteira', label: 'Pizza inteira (1 sabor)' }, { id: 'meio', label: 'Meio a meio (2 sabores)' }]
  _vozSalvarDraft(tenantId, phone, { estado: 'aguardando_pizza_meio', ...draft, meta: { opcoes, ...meta } })
  await _vozEnviarOpcoes(phone, inst, {
    titulo: 'Inteira ou meio a meio',
    texto: 'Quer a pizza inteira de um sabor só, ou meio a meio (2 sabores)?',
    buttonText: 'Escolher',
    rows: opcoes.map(o => ({ id: o.id, title: o.label }))
  })
}

async function _vozPizzaListarSegundoSabor(tenantId, phone, inst, draft, meta) {
  const item1 = _vozItemPorId(tenantId, meta.item1Id)
  const siblings = item1 ? _vozPizzaSiblings(tenantId, item1) : []
  if (!siblings.length) {
    // Sem outro sabor cadastrado na mesma categoria — segue como pizza inteira mesmo.
    await _vozPizzaFinalizarItem(tenantId, phone, inst, draft, { ...meta, item2Id: null })
    return
  }
  const opcoes = siblings.map(i => ({ id: `item:${i.id}`, label: i.name }))
  _vozSalvarDraft(tenantId, phone, { estado: 'aguardando_pizza_sabor2', ...draft, meta: { opcoes, ...meta } })
  await _vozEnviarOpcoes(phone, inst, {
    titulo: 'Segundo sabor',
    texto: 'E o outro lado, qual sabor?',
    buttonText: 'Ver sabores',
    rows: opcoes.map(o => ({ id: o.id, title: o.label.slice(0, 24) }))
  })
}

// Fecha o item de pizza (inteira ou meio a meio) com o mesmo formato de nome/
// preço/obs já usado no resto do sistema (cardápio web e chat de acompanhamento):
// preço = maior das duas metades (ou média, conforme regra_meio), nome
// "Pizza <tamanho> meia X / meia Y", obs "Tamanho: X. Meio a meio."
async function _vozPizzaFinalizarItem(tenantId, phone, inst, draft, meta) {
  const item1 = _vozItemPorId(tenantId, meta.item1Id)
  const item2 = meta.item2Id ? _vozItemPorId(tenantId, meta.item2Id) : null
  if (!item1) { await _vozOferecerMaisItens(tenantId, phone, inst, draft); return }
  const p1 = _vozPizzaSizePrice(item1, meta.sizeKey)
  let name, price, obs
  if (item2) {
    const p2 = _vozPizzaSizePrice(item2, meta.sizeKey)
    const regra = p1.regra || p2.regra || 'maior'
    price = regra === 'media' ? ((p1.price + p2.price) / 2) : Math.max(p1.price, p2.price)
    const label = p1.label || p2.label
    name = `Pizza${label ? ' ' + label : ''} meia ${item1.name.replace(/^pizza\s*/i, '')} / meia ${item2.name.replace(/^pizza\s*/i, '')}`
    obs = `${label ? `Tamanho: ${label}. ` : ''}Meio a meio.`
  } else {
    price = p1.price
    name = item1.name
    obs = p1.label ? `Tamanho: ${p1.label}.` : ''
  }
  // soObrigatorios=true (pizza veio de texto/áudio, não do catálogo manual):
  // só grupo obrigatório (ex: Borda) vira pendência — adicional opcional que
  // o cliente não mencionou não é perguntado, ele já descreveu o pedido.
  const gruposIA = Array.isArray(meta.escolhasIA) ? _vozResolverGruposIA(item1, meta.escolhasIA) : null
  const gruposFaltando = gruposIA ? gruposIA.gruposFaltando : (meta.soObrigatorios ? _vozGruposDoItem(item1).filter(g => g.required) : _vozGruposDoItem(item1))
  const novoItem = { id: item1.id, qty: Math.max(1, parseInt(meta.qty) || 1), name, price, obs, gruposFaltando, ...(gruposIA ? { gruposResolvidos: gruposIA.gruposResolvidos } : {}) }
  const itensAtualizados = [...(draft.itens || []), novoItem]
  await _vozProcessarGruposPendentes(tenantId, phone, inst, { ...draft, itens: itensAtualizados, meta: undefined })
}
// Ponto de entrada quando uma pizza foi casada por NOME no texto
// (_vozCasarPizzaPorNome) — antes, sempre perguntava tamanho e depois SEMPRE
// "inteira ou meio a meio?", mesmo o cliente já tendo dito só 1 sabor (ex:
// "quero uma pizza de calabresa"). Agora tenta resolver o máximo possível a
// partir do próprio texto: tamanho (se o nome do tamanho aparecer no texto) e
// meio a meio (só com sinal explícito — sem sinal, 1 sabor mencionado = pizza
// inteira, sem perguntar). Como o cliente já descreveu o pedido, marca
// soObrigatorios=true pra também não perguntar adicional opcional.
async function _vozResolverPizzaCasada(tenantId, phone, inst, draft, item1, textoOriginal) {
  const sizeKeyDetectado = _vozDetectarTamanhoNoTexto(item1, textoOriginal)
  const temSinalMeio = _vozTemSinalMeioAMeio(textoOriginal)
  const item2Detectado = temSinalMeio ? _vozDetectarSegundoSaborNoTexto(tenantId, item1, textoOriginal) : null
  const metaBase = {
    item1Id: item1.id,
    item2Id: item2Detectado ? item2Detectado.id : null,
    meioDecidido: !temSinalMeio,
    aguardaSabor2: temSinalMeio && !item2Detectado,
    soObrigatorios: true
  }
  if (sizeKeyDetectado || !_vozPizzaSizes(item1)) {
    await _vozPizzaProximoPassoAposTamanho(tenantId, phone, inst, draft, { ...metaBase, sizeKey: sizeKeyDetectado })
  } else {
    await _vozPizzaPerguntarTamanho(tenantId, phone, inst, draft, item1, metaBase)
  }
}

// Item comum (não-pizza) escolhido na lista de uma categoria — adiciona ao
// rascunho e, se tiver grupo (obrigatório OU adicional opcional), pergunta
// antes de seguir — todo grupo é perguntado, opcional sempre com opção de
// recusar ("Não quero"/"Sem adicional").
// Pizza que o cliente pediu por áudio/texto mas faltou o tamanho ou o 2º
// sabor: pergunta só isso (botões/lista) e segue com o que já foi dito.
async function _vozIniciarPizzaPendente(tenantId, phone, inst, draftIn, p) {
  // Sem o "estado"/"meta" antigos: senão o rascunho era salvo na etapa
  // errada e sumia na resposta seguinte.
  const { estado: _e, meta: _m, ...draft } = draftIn
  const item1 = _vozItemPorId(tenantId, p.item1Id)
  if (!item1) { await _vozProcessarGruposPendentes(tenantId, phone, inst, draft); return }
  const metaBase = {
    item1Id: item1.id, item2Id: p.item2Id || null,
    meioDecidido: !p.aguardaSabor2, aguardaSabor2: !!p.aguardaSabor2,
    soObrigatorios: true, qty: p.qty || 1, escolhasIA: p.escolhasIA || []
  }
  if (p.sizeKey || !_vozPizzaSizes(item1)) await _vozPizzaProximoPassoAposTamanho(tenantId, phone, inst, draft, { ...metaBase, sizeKey: p.sizeKey || null })
  else await _vozPizzaPerguntarTamanho(tenantId, phone, inst, draft, item1, metaBase)
}

async function _vozAdicionarItemComum(tenantId, phone, inst, draft, item) {
  const novoItem = {
    id: item.id, qty: 1, name: item.name, price: parseFloat(item.price) || 0, obs: '',
    gruposFaltando: _vozGruposDoItem(item)
  }
  const itensAtualizados = [...(draft.itens || []), novoItem]
  await _vozProcessarGruposPendentes(tenantId, phone, inst, { ...draft, itens: itensAtualizados, meta: undefined })
}

// Todos os grupos de opções (custom_groups) de um item que fazem sentido
// perguntar por voz/texto — obrigatórios (ex: Borda, precisa escolher 1) E
// opcionais (ex: Adicionais, pode recusar) — excluindo os tipos especiais de
// pizza (tratados à parte por _vozPizzaSizes). 'radio' = escolhe 1 opção;
// 'checkbox' = pode escolher várias (até 'max'), uma de cada vez.
function _vozGruposDoItem(item) {
  let grupos = []
  try { grupos = item?.custom_groups ? JSON.parse(item.custom_groups) : [] } catch {}
  if (!Array.isArray(grupos)) return []
  return grupos
    .filter(g => g && !['pizza_sizes', 'tamanhos_pizza', 'cortes', 'pesos'].includes(g?.tipo) && Array.isArray(g.opcoes) && g.opcoes.length)
    .map(g => {
      // Opção com "dias" customizado (ex: só sexta/sábado) some do WhatsApp
      // fora desse dia — mesma regra de disponibilidade do gestor/cardápio
      // web, pra nunca oferecer aqui algo que lá estaria escondido.
      const hojeIdx = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' })).getDay()
      return {
        nome: String(g.nome || 'Opções'),
        tipo: g.tipo === 'checkbox' ? 'checkbox' : 'radio',
        required: !!g.required,
        max: parseInt(g.max) || (g.tipo === 'checkbox' ? g.opcoes.length : 1),
        opcoes: g.opcoes
          .filter(o => !Array.isArray(o.dias) || o.dias.length !== 7 || o.dias[hojeIdx])
          .map(o => ({ nome: String(o.nome || ''), preco: parseFloat(o.preco) || 0 }))
          .filter(o => o.nome)
      }
    })
    .filter(g => g.opcoes.length)
}

// Fila de pendências de grupo (obrigatório ou opcional) ainda sem resposta —
// pega o primeiro item da lista que ainda tem grupo pendente.
function _vozProximaPendenciaGrupo(itens) {
  for (let idx = 0; idx < itens.length; idx++) {
    const it = itens[idx]
    if (it.gruposFaltando && it.gruposFaltando.length) return { itemIndex: idx, item: it, grupo: it.gruposFaltando[0] }
  }
  return null
}

// Manda a pergunta do grupo atual como BOTÕES (até 3 opções — mais rápido de
// tocar) ou LISTA (mais de 3), sempre com opção de recusar quando o grupo não
// é obrigatório. Pra grupo 'checkbox' (multi-escolha), cada toque adiciona
// uma opção e reenvia a mesma pergunta com o que já foi escolhido marcado,
// até o cliente tocar em "Concluir" ou atingir o máximo de opções do grupo.
async function _vozPerguntarGrupo(tenantId, phone, inst, draft, item, grupo) {
  _vozSalvarDraft(tenantId, phone, { estado: 'aguardando_grupo', ...draft })
  const fmt = v => (parseFloat(v) || 0).toFixed(2).replace('.', ',')
  let rows, textoPergunta
  if (grupo.tipo === 'checkbox') {
    const selecionados = grupo._selecionados || []
    const restantes = grupo.opcoes.filter(o => !selecionados.some(s => s.nome === o.nome))
    const totalQty = selecionados.reduce((s, x) => s + x.qty, 0)
    const podeAddMais = restantes.length && totalQty < grupo.max
    // Primeiro convite (nada escolhido ainda) de um grupo OPCIONAL com muitas
    // opções (viraria uma lista longa): pergunta antes com 2 botões de
    // verdade — "Adicionar" abre a lista de opções, "Sem adicional" já
    // resolve o grupo — em vez de enfiar o "Sem adicional" como só mais uma
    // linha no fim de uma lista grande, onde o cliente pode nem perceber
    // que essa saída existe (fica escondida atrás de "Ver opções").
    if (!grupo.required && !selecionados.length && !grupo._listaAberta && restantes.length > 3) {
      const textoConvite = `Pro *${item.name}*, quer adicionar algo em *${grupo.nome.toLowerCase()}*?`
      const ok = await sendWAButtons(phone, inst, {
        text: textoConvite,
        buttons: [{ id: '__abrir_grupo', text: '➕ Adicionar' }, { id: '__concluir', text: '🚫 Sem adicional' }]
      })
      if (!ok) await sendWA(phone, `${textoConvite}\n1. Adicionar\n2. Sem adicional\n\nResponda com o número da opção.`, inst)
      return
    }
    const resumo = selecionados.length ? `Já escolhido: ${selecionados.map(s => `${s.qty > 1 ? s.qty + 'x ' : ''}${s.nome}`).join(', ')}.\n` : ''
    textoPergunta = `${resumo}Pro *${item.name}*, quer adicionar algo em *${grupo.nome.toLowerCase()}*?`
    rows = podeAddMais ? restantes.map(o => ({ id: `op:${o.nome}`, title: o.nome.slice(0, 24), description: o.preco > 0 ? `+R$${fmt(o.preco)}` : 'Grátis' })) : []
    rows.push({ id: '__concluir', title: selecionados.length ? '✅ Concluir' : '🚫 Sem adicional' })
  } else {
    textoPergunta = `Pro seu *${item.name}*, qual *${grupo.nome.toLowerCase()}*?`
    rows = grupo.opcoes.map(o => ({ id: `op:${o.nome}`, title: o.nome.slice(0, 24), description: o.preco > 0 ? `+R$${fmt(o.preco)}` : '' }))
    if (!grupo.required) rows.push({ id: '__nenhum', title: '🚫 Não quero' })
  }
  let ok = false
  if (rows.length <= 3) ok = await sendWAButtons(phone, inst, { text: textoPergunta, buttons: rows.map(r => ({ id: r.id, text: r.title })) })
  else ok = await sendWAList(phone, inst, { title: grupo.nome, text: textoPergunta, buttonText: 'Ver opções', sections: [{ title: grupo.nome, rows }] })
  if (!ok) {
    const txt = rows.map((r, i) => `${i + 1}. ${r.title}${r.description ? ` (${r.description})` : ''}`).join('\n')
    await sendWA(phone, `${textoPergunta}\n${txt}\n\nResponda com o número da opção${grupo.tipo === 'checkbox' ? ' (pode escolher mais de uma, uma de cada vez)' : ''}.`, inst)
  }
}

function _vozTiposEntregaDisponiveis(tenantId) {
  const sc = db.prepare('SELECT tipos_entrega, delivery_fee_config FROM store_config WHERE tenant_id=?').get(tenantId)
  let tipos = ['delivery', 'retirada', 'mesa']
  try { const p = sc?.tipos_entrega ? JSON.parse(sc.tipos_entrega) : null; if (Array.isArray(p) && p.length) tipos = p } catch {}
  // "mesa" não é suportado por voz — não dá pra saber em qual mesa física
  // o cliente está sem ele digitar/mostrar isso de outra forma.
  tipos = tipos.filter(t => t === 'delivery' || t === 'retirada')
  // Pausa rápida de delivery (o gestor liga/desliga isso na hora, ex: "muito
  // cheio agora") — o cardápio já remove "delivery" das opções nesse caso,
  // então o voz precisa respeitar a mesma pausa, senão aceita pedido que a
  // loja não quer aceitar naquele momento.
  try {
    const feeConfig = sc?.delivery_fee_config ? JSON.parse(sc.delivery_fee_config) : {}
    if (deliveryPausaAtiva(feeConfig, 'delivery')) tipos = tipos.filter(t => t !== 'delivery')
    if (deliveryPausaAtiva(feeConfig, 'retirada')) tipos = tipos.filter(t => t !== 'retirada')
  } catch {}
  return tipos
}

// Acha a unidade de retirada pelo que o cliente disse: número da opção,
// nome ("principal", "no varejo") ou parte do endereço ("rua A").
function _vozCasarPontoRetirada(pontos, txt) {
  const bruto = String(txt || '').trim()
  if (!bruto || !pontos?.length) return null
  if (/^\d+$/.test(bruto)) { const i = parseInt(bruto, 10); return (i >= 1 && i <= pontos.length) ? pontos[i - 1] : null }
  const t = _normBairro(bruto)
  if (!t) return null
  const exato = pontos.find(p => _normBairro(p.nome) === t || _normBairro((p.nome || '') + ' — ' + (p.endereco || '')) === t)
  if (exato) return exato
  const porNome = pontos.filter(p => { const n = _normBairro(p.nome); return n && (t.includes(n) || (t.length >= 3 && n.includes(t))) })
  if (porNome.length === 1) return porNome[0]
  const porEnd = pontos.filter(p => { const e = _normBairro(p.endereco || ''); return e && t.length >= 4 && (e.includes(t) || t.includes(e)) })
  if (porEnd.length === 1) return porEnd[0]
  return null
}

function _vozPontosRetirada(tenantId) {
  const sc = db.prepare('SELECT store_address, pickup_addresses FROM store_config WHERE tenant_id=?').get(tenantId)
  let pontos = []
  try { pontos = sc?.pickup_addresses ? JSON.parse(sc.pickup_addresses) : [] } catch {}
  const todos = []
  if (sc?.store_address) todos.push({ nome: 'Principal', endereco: sc.store_address })
  if (Array.isArray(pontos)) pontos.forEach(p => todos.push({ nome: p.nome || 'Filial', endereco: p.endereco || '' }))
  return todos
}

// Cliente começou um pedido novo mas ainda não tem nenhum item nesse
// rascunho (áudio/texto sem item reconhecido) — se ele já pediu antes,
// oferece repetir o último pedido com um botão sim/não, em vez de abrir o
// catálogo do zero direto. "Não" (ou sem pedido anterior/item disponível)
// cai no catálogo normal, igual antes.
async function _vozOferecerRepetirPedido(tenantId, phone, inst, draft) {
  if (!_vozEhWuzapi(tenantId)) { await _vozOferecerMaisItens(tenantId, phone, inst, draft); return }
  const ultimoPedido = db.prepare(`
    SELECT items FROM orders
    WHERE tenant_id=? AND ${phoneLookupSql('phone')} AND items IS NOT NULL AND items<>'[]'
    ORDER BY id DESC LIMIT 1
  `).get(tenantId, ...phoneLookupArgs(phone))
  let itensAntigos = []
  try { itensAntigos = ultimoPedido?.items ? JSON.parse(ultimoPedido.items) : [] } catch {}
  // Revalida cada item contra o cardápio atual — preço/disponibilidade podem
  // ter mudado, ou o item pode ter sido removido; só repete o que ainda existe.
  const itensValidos = []
  for (const it of (itensAntigos || [])) {
    if (!it?.id) continue
    const atual = _vozItemPorId(tenantId, it.id)
    if (!atual || _VOZ_STATUS_INDISPONIVEL.includes(atual.status) || _vozItemOcultoCliente(tenantId, atual)) continue
    itensValidos.push({ id: atual.id, name: atual.name, qty: it.qty || 1, price: atual.price, obs: it.obs || '' })
  }
  if (!itensValidos.length) { await _vozOferecerMaisItens(tenantId, phone, inst, draft); return }
  const resumo = itensValidos.map(i => `${i.qty}x ${i.name}`).join(', ')
  const opcoes = [{ id: 'sim', label: 'Sim, repetir' }, { id: 'nao', label: 'Não, pedido novo' }]
  _vozSalvarDraft(tenantId, phone, { estado: 'aguardando_repetir_pedido', ...draft, meta: { opcoes, itensRepetir: itensValidos } })
  await _vozEnviarOpcoes(phone, inst, {
    titulo: 'Repetir pedido',
    texto: `Quer repetir seu último pedido (${resumo})?`,
    buttonText: 'Escolher',
    rows: opcoes.map(o => ({ id: o.id, title: o.label }))
  })
}

// "draftExistente" é o rascunho JÁ salvo pra esse telefone (se houver) no
// momento em que esse áudio/texto chegou — ex: catálogo aberto esperando
// categoria, item já escolhido, endereço/pagamento já resolvidos etc. Existe
// pra cobrir o caso de o cliente mandar um SEGUNDO áudio/texto no meio de um
// pedido que já estava em andamento: sem isso, esse pedido em andamento era
// simplesmente ignorado e tudo recomeçava do zero — inclusive voltando a
// oferecer "repetir o último pedido", que o cliente já tinha respondido
// "não" (motivo do bug relatado: repete a pergunta de repetir pedido depois
// que o cliente já abriu o catálogo e mandou um novo áudio).
async function _vozIniciarConfirmacao(tenantId, phone, inst, extraido, textoOriginal, draftExistente) {
  const emAndamento = !!(draftExistente?.itens?.length || draftExistente?.estado)
  const itensBase = draftExistente?.itens || []
  // Contexto já resolvido antes (se houver) prevalece sobre o que esse novo
  // áudio eventualmente tenha dito de novo — ex: já sabe o bairro/endereço,
  // não é pra esse áudio novo sobrescrever isso com null.
  const base = emAndamento ? {
    tipo_pedido: draftExistente.tipo_pedido ?? extraido.tipo_pedido,
    addr: draftExistente.addr,
    taxa: draftExistente.taxa,
    bairro_nome: draftExistente.bairro_nome,
    forma_pagamento: draftExistente.forma_pagamento ?? extraido.forma_pagamento,
    troco: draftExistente.troco !== undefined ? draftExistente.troco : extraido.troco,
    observacao_geral: draftExistente.observacao_geral ?? extraido.observacao_geral,
    rua_numero: draftExistente.rua_numero ?? extraido.rua_numero,
    ponto_retirada: draftExistente.ponto_retirada ?? extraido.ponto_retirada,
    nome_cliente: draftExistente.nome_cliente ?? extraido.nome_cliente,
    referencia: draftExistente.referencia !== undefined ? draftExistente.referencia : extraido.referencia,
    finalizar: !!extraido.finalizar
  } : {
    tipo_pedido: extraido.tipo_pedido,
    forma_pagamento: extraido.forma_pagamento,
    observacao_geral: extraido.observacao_geral,
    troco: extraido.troco,
    rua_numero: extraido.rua_numero,
    ponto_retirada: extraido.ponto_retirada,
    nome_cliente: extraido.nome_cliente,
    referencia: extraido.referencia,
    finalizar: !!extraido.finalizar
  }
  if (base.troco === undefined) delete base.troco // sem valor = ainda vai perguntar
  if (base.referencia === undefined) delete base.referencia
  // Loja no WuzAPI: tenta casar o texto com o SABOR de uma pizza (pizza
  // fica de fora da extração por IA — ver _vozCasarPizzaPorNome) — SEMPRE,
  // mesmo quando o áudio já reconheceu outros itens junto (ex: "quero uma
  // pizza de carne de sol com borda de catupiry e um refrigerante de 1
  // litro" — o refrigerante é reconhecido normalmente pela IA, mas a pizza
  // só é achada aqui). Se achar, os outros itens já reconhecidos entram
  // como base do pedido e a pizza segue seu próprio fluxo (tamanho/meio-a-
  // meio); ao terminar, _vozPizzaFinalizarItem retoma esses itens e resolve
  // os grupos pendentes deles também, então nada se perde.
  const _filaPizza = [...(draftExistente?.pizzas_pendentes || []), ...(extraido.pizzas_pendentes || [])]
  if (_filaPizza.length) base.pizzas_pendentes = _filaPizza
  const pizzaCasada = (_vozEhWuzapi(tenantId) && textoOriginal && !extraido.usou_pizza_ia) ? _vozCasarPizzaPorNome(tenantId, textoOriginal) : null
  // Reconhecimento PARCIAL: pelo menos 1 item (comum ou pizza) foi
  // reconhecido, mas a IA também sinalizou algo que não achou no cardápio
  // (ex: "coca de 1 litro" não existe) — sem isso, esse aviso era
  // descartado em silêncio e o cliente nunca ficava sabendo que uma parte
  // do que ele pediu não entrou. Não dispara aqui quando NENHUM item foi
  // reconhecido, porque nesse caso o "nao_entendido" já entra embutido na
  // mensagem de "Não consegui identificar..." mais abaixo.
  const teveAlgumItem = !!pizzaCasada || extraido.itens.length > 0 || _filaPizza.length > 0
  if (teveAlgumItem && extraido.nao_entendido) {
    await sendWA(phone, `⚠️ ${extraido.nao_entendido}`, inst)
  }
  if (pizzaCasada) {
    await _vozResolverPizzaCasada(tenantId, phone, inst, { itens: [...itensBase, ...extraido.itens], bairro: extraido.bairro, ...base }, pizzaCasada, textoOriginal)
    return
  }
  if (!extraido.itens.length && !(extraido.pizzas_pendentes || []).length) {
    // "Pode finalizar" / "é só isso" sem item novo, com itens já no carrinho:
    // vai direto pro fechamento (entrega/retirada, pagamento...).
    if (emAndamento && base.finalizar && itensBase.length) {
      const draftFim = { ...draftExistente, ...base, itens: itensBase, bairro: draftExistente.bairro ?? extraido.bairro }
      delete draftFim.estado; delete draftFim.meta; delete draftFim.finalizar
      if (draftFim.addr) await _vozMontarConfirmacaoFinal(tenantId, phone, inst, draftFim)
      else await _vozResolverTipoEEndereco(tenantId, phone, inst, draftFim)
      return
    }
    if (_vozEhWuzapi(tenantId)) {
      if (emAndamento) {
        // Pedido já em andamento — não faz sentido oferecer repetir o
        // ÚLTIMO pedido de novo (o cliente já está montando um pedido
        // NOVO); só reabre o catálogo de onde ele parou, com os itens que
        // já tinha escolhido preservados.
        await _vozOferecerMaisItens(tenantId, phone, inst, { itens: itensBase, bairro: extraido.bairro, ...base })
        return
      }
      // Sem sabor de pizza reconhecido e sem pedido em andamento — oferece
      // repetir o último pedido (ver _vozOferecerRepetirPedido) antes de
      // abrir o catálogo do zero.
      await _vozOferecerRepetirPedido(tenantId, phone, inst, { itens: [], bairro: extraido.bairro, ...base })
      return
    }
    const motivo = extraido.nao_entendido ? ` (${extraido.nao_entendido})` : ''
    await sendWA(phone, `Não consegui identificar nenhum item do cardápio no seu áudio${motivo}. Pode tentar de novo ou escrever o pedido?`, inst)
    return
  }
  await _vozProcessarGruposPendentes(tenantId, phone, inst, { itens: [...itensBase, ...extraido.itens], bairro: extraido.bairro, ...base })
}

// Pergunta, um de cada vez, qualquer grupo (obrigatório OU adicional opcional)
// que o áudio/texto não tenha esclarecido — só segue pro tipo de pedido/
// endereço quando TODOS os itens já tiverem todo grupo resolvido (preço final
// fechado). "gruposResolvidos" sempre no formato {nome, escolhas:[{nome,preco,qty}]}
// — escolhas vazio = cliente recusou o adicional opcional.
async function _vozProcessarGruposPendentes(tenantId, phone, inst, draft) {
  const pend = _vozProximaPendenciaGrupo(draft.itens)
  if (pend) {
    await _vozPerguntarGrupo(tenantId, phone, inst, draft, pend.item, pend.grupo)
    return
  }
  if (Array.isArray(draft.pizzas_pendentes) && draft.pizzas_pendentes.length) {
    const [prox, ...resto] = draft.pizzas_pendentes
    await _vozIniciarPizzaPendente(tenantId, phone, inst, { ...draft, pizzas_pendentes: resto }, prox)
    return
  }
  // Todos os grupos resolvidos — fecha o preço final de cada item (base +
  // extras escolhidos) e monta a descrição pro resumo/comanda.
  const itensFinal = draft.itens.map(it => {
    const extras = (it.gruposResolvidos || []).reduce((s, g) => s + g.escolhas.reduce((s2, e) => s2 + e.preco * e.qty, 0), 0)
    const fmt = v => v.toFixed(2).replace('.', ',')
    const obsGrupos = (it.gruposResolvidos || [])
      .filter(g => g.escolhas.length)
      .map(g => `${g.nome}: ${g.escolhas.map(e => `${e.qty > 1 ? e.qty + 'x ' : ''}${e.nome}${e.preco > 0 ? ` (+R$${fmt(e.preco * e.qty)})` : ''}`).join(', ')}`)
      .join(' · ')
    return { id: it.id, name: it.name, qty: it.qty, price: it.price + extras, obs: [obsGrupos, it.obs].filter(Boolean).join(' | ') }
  })
  const draftCompleto = {
    itens: itensFinal, bairro: draft.bairro, tipo_pedido: draft.tipo_pedido,
    forma_pagamento: draft.forma_pagamento, observacao_geral: draft.observacao_geral,
    addr: draft.addr, taxa: draft.taxa, troco: draft.troco, bairro_nome: draft.bairro_nome,
    rua_numero: draft.rua_numero, ponto_retirada: draft.ponto_retirada, nome_cliente: draft.nome_cliente,
    referencia: draft.referencia, finalizar: draft.finalizar
  }
  for (const k of Object.keys(draftCompleto)) if (draftCompleto[k] === undefined) delete draftCompleto[k]
  // Se o cliente já disse EXPLICITAMENTE o tipo de entrega nesse mesmo
  // áudio/texto (ex: pedido "completo" numa mensagem só: itens + "pra
  // entrega"/"pra retirar") E o endereço ainda não tinha sido resolvido
  // antes, trata como pedido fechado e já segue direto pra resolver
  // endereço/pagamento — sem obrigar a tocar "Finalizar pedido" à toa
  // antes. NÃO faz isso quando "addr" já existe (isso só acontece na
  // edição depois da confirmação — "Não" → "Adicionar item" — onde ainda
  // faz sentido oferecer o catálogo de novo, pra poder acrescentar mais de
  // um item antes de finalizar). Se ele não disse nada sobre entrega/
  // retirada, também continua oferecendo o catálogo, como sempre foi.
  if (!draft.addr && (draft.tipo_pedido === 'delivery' || draft.tipo_pedido === 'retirada' || draft.tipo_pedido === 'mesa' || draft.finalizar)) {
    await _vozResolverTipoEEndereco(tenantId, phone, inst, draftCompleto)
    return
  }
  if (draft.addr && draft.finalizar) {
    const { finalizar: _f, ...semFim } = draftCompleto
    await _vozMontarConfirmacaoFinal(tenantId, phone, inst, semFim)
    return
  }
  // IMPORTANTE: preserva addr/taxa/troco/bairro_nome quando já existirem —
  // isso acontece quando esse item está sendo adicionado DEPOIS da
  // confirmação (cliente clicou "Não" → "Adicionar item"), caso em que
  // tipo/endereço/pagamento já foram resolvidos antes e não podem se perder
  // aqui, senão o "Finalizar pedido" acabaria repetindo essas perguntas.
  await _vozOferecerMaisItens(tenantId, phone, inst, draftCompleto)
}

// Resolve tipo de pedido (entrega/retirada) e, a partir dele, o
// endereço/taxa — depois segue pra forma de pagamento.
async function _vozResolverTipoEEndereco(tenantId, phone, inst, draftIn) {
  // Descarta qualquer "estado"/"meta" residual que tenha vindo grudado no
  // draft (mesma proteção já aplicada em _vozContinuarPagamento/_vozPedirRuaNumero)
  // — sem isso, um _vozSalvarDraft mais abaixo pode gravar o estado errado.
  const { estado: _e, meta: _m, finalizar: _fim, ...draft } = draftIn
  const tiposDisp = _vozTiposEntregaDisponiveis(tenantId)
  if (!tiposDisp.length) {
    await sendWA(phone, 'No momento o pedido por voz não está disponível pra essa loja. Fale com o atendente ou use o cardápio.', inst)
    return
  }
  if (draft.tipo_pedido === 'mesa') {
    await sendWA(phone, 'Pedido por voz ainda não funciona pra quem já está numa mesa do restaurante — chame o garçom ou use o cardápio/totem da mesa.', inst)
    return
  }
  let tipo = draft.tipo_pedido
  if (!tipo) {
    if (tiposDisp.length === 1) {
      tipo = tiposDisp[0]
    } else {
      const opcoesTipo = [{ id: 'delivery', label: 'Entrega' }, { id: 'retirada', label: 'Retirada' }]
      _vozSalvarDraft(tenantId, phone, { estado: 'aguardando_tipo_entrega', ...draft, meta: { opcoes: opcoesTipo } })
      await _vozEnviarOpcoes(phone, inst, {
        titulo: 'Entrega ou retirada',
        texto: 'Vai ser entrega ou retirada?',
        buttonText: 'Escolher',
        rows: opcoesTipo.map(o => ({ id: o.id, title: o.label }))
      })
      return
    }
  }
  if (!tiposDisp.includes(tipo)) {
    await sendWA(phone, `Essa loja não trabalha com ${tipo === 'delivery' ? 'entrega' : 'retirada'} no momento. Pode ser ${tiposDisp.includes('delivery') ? 'entrega' : 'retirada'}?`, inst)
    return
  }
  if (tipo === 'retirada') {
    const pontos = _vozPontosRetirada(tenantId)
    if (pontos.length > 1) {
      // O cliente já disse a unidade (no áudio/texto do pedido)? Usa direto.
      const jaDita = draft.ponto_retirada ? _vozCasarPontoRetirada(pontos, draft.ponto_retirada) : null
      if (jaDita) {
        const addrRet = ['Retirada', jaDita.endereco || jaDita.nome].filter(Boolean).join(' — ')
        await _vozContinuarPagamento(tenantId, phone, inst, { ...draft, tipo_pedido: 'retirada', addr: addrRet, taxa: 0 })
        return
      }
      const opcoesPr = pontos.map((p, i) => ({ id: `pr:${i}`, label: p.nome + (p.endereco ? ' — ' + p.endereco : '') }))
      _vozSalvarDraft(tenantId, phone, { estado: 'aguardando_ponto_retirada', ...draft, tipo_pedido: tipo, meta: { opcoes: opcoesPr } })
      await _vozEnviarOpcoes(phone, inst, {
        titulo: 'Retirada',
        texto: 'De qual unidade vai ser a retirada?',
        buttonText: 'Ver unidades',
        rows: pontos.map((p, i) => ({ id: `pr:${i}`, title: p.nome.slice(0, 24), description: (p.endereco || '').slice(0, 72) }))
      })
      return
    }
    const addr = pontos.length === 1 ? ['Retirada', pontos[0].endereco].filter(Boolean).join(' — ') : 'Retirada no balcão'
    await _vozContinuarPagamento(tenantId, phone, inst, { ...draft, tipo_pedido: 'retirada', addr, taxa: 0 })
    return
  }
  // delivery — pedido mínimo só vale pra entrega (mesma regra do cardápio)
  const sc = db.prepare('SELECT delivery_fee_config, pedido_minimo FROM store_config WHERE tenant_id=?').get(tenantId)
  const pedidoMinimo = parseFloat(sc?.pedido_minimo) || 0
  const subtotalCheck = draft.itens.reduce((s, i) => s + i.price * i.qty, 0)
  if (pedidoMinimo > 0 && subtotalCheck < pedidoMinimo) {
    const fmt = v => v.toFixed(2).replace('.', ',')
    const faltamTxt = `O pedido mínimo pra entrega é R$${fmt(pedidoMinimo)} — faltam R$${fmt(pedidoMinimo - subtotalCheck)}.`
    // IMPORTANTE: NUNCA chamar _vozOferecerMaisItens daqui de volta — se a loja
    // não tiver nenhuma categoria ativa, _vozOferecerMaisItens cai de novo em
    // _vozResolverTipoEEndereco, que cai de novo aqui (mínimo ainda não
    // atingido), e assim por diante: um loop infinito síncrono mandando a
    // mesma mensagem sem parar (foi exatamente isso que travou o teste).
    // Por isso aqui SEMPRE só manda uma mensagem e salva estado — nunca
    // volta a chamar uma função que possa reentrar neste mesmo bloco.
    const cats = _vozEhWuzapi(tenantId) ? _vozCategoriasAtivas(tenantId) : []
    if (cats.length) {
      // Sem "Finalizar pedido" aqui de propósito — o pedido ainda está
      // ABAIXO do mínimo, então finalizar não é uma opção válida nesse
      // momento (só repetiria essa mesma mensagem). _vozListarCategorias
      // não chama de volta pra _vozResolverTipoEEndereco, então continua
      // seguro contra o loop descrito acima.
      await sendWA(phone, faltamTxt, inst)
      await _vozListarCategorias(tenantId, phone, inst, { ...draft, tipo_pedido: 'delivery' })
    } else {
      // Sem categoria interativa disponível (não-WuzAPI, ou WuzAPI sem
      // cardápio configurado) — manda o link do cardápio pra ele escolher e
      // dizer/escrever o que mais quer, sem precisar adivinhar os itens.
      // IMPORTANTE: precisa salvar um novo estado aqui — sem isso o rascunho
      // ficava parado no estado anterior (ex: "aguardando_tipo_entrega"), e a
      // próxima mensagem do cliente (dizendo o que mais ele quer) era lida
      // pelo handler errado ("Não entendi — responda entrega ou retirada").
      _vozSalvarDraft(tenantId, phone, { estado: 'aguardando_pedido_minimo', ...draft, tipo_pedido: 'delivery' })
      const linkCardapio = linkCardapioTenant(tenantId)
      await sendWA(phone, `${faltamTxt} Dá uma olhada no cardápio e me diga o que mais você quer: ${linkCardapio}`, inst)
    }
    return
  }
  // Cliente recorrente com endereço salvo (de um pedido anterior) e ainda
  // não disse o bairro nesse pedido — em vez de perguntar tudo de novo, só
  // confirma se ainda é o mesmo endereço (sim/não), poupando ele de digitar
  // tudo de novo. Só entra aqui uma vez (segue "aguardando_bairro" normal
  // depois de um "não", sem voltar a perguntar reaproveitamento).
  if (!draft.bairro) {
    const _custEndRow = db.prepare(`SELECT addr, last_bairro FROM customers WHERE tenant_id=? AND ${phoneLookupSql('phone')} ORDER BY id DESC LIMIT 1`).get(tenantId, ...phoneLookupArgs(phone))
    if (_custEndRow?.addr && _custEndRow?.last_bairro && !/^\s*retirada\b/i.test(String(_custEndRow.addr))) {
      const opcoes = [{ id: 'sim', label: 'Sim, esse mesmo' }, { id: 'nao', label: 'Não, outro endereço' }]
      _vozSalvarDraft(tenantId, phone, { estado: 'aguardando_confirma_endereco', ...draft, tipo_pedido: 'delivery', meta: { opcoes, addrSalvo: _custEndRow.addr, bairroSalvo: _custEndRow.last_bairro } })
      await _vozEnviarOpcoes(phone, inst, {
        titulo: 'Endereço',
        texto: `A entrega ainda é em *${_custEndRow.addr}*?`,
        buttonText: 'Confirmar',
        rows: opcoes.map(o => ({ id: o.id, title: o.label }))
      })
      return
    }
  }
  const feeConfig = sc?.delivery_fee_config ? jsonParse(sc.delivery_fee_config) : {}
  const resTaxa = _vozResolverTaxa(feeConfig, draft.bairro)
  if (!resTaxa.suportado) {
    await sendWA(phone, 'No momento o pedido por voz só calcula entrega por bairro ou taxa fixa. Pode finalizar pelo cardápio da loja ou prefere retirada?', inst)
    return
  }
  if (!resTaxa.resolvido) {
    const sugestoesTxt = resTaxa.sugestoes?.length ? ` Você quis dizer: ${resTaxa.sugestoes.join(', ')}?` : ''
    await _vozPerguntarBairro(tenantId, phone, inst, { ...draft, tipo_pedido: 'delivery' }, draft.bairro ? `Não encontrei esse bairro na nossa área de entrega.${sugestoesTxt} Qual o bairro?` : 'Pra qual bairro é a entrega?')
    return
  }
  await _vozPedirRuaNumero(tenantId, phone, inst, { ...draft, tipo_pedido: 'delivery', bairroLabel: resTaxa.addrLabel || draft.bairro, taxa: resTaxa.taxa })
}

// Depois do bairro resolvido (só serve pra calcular a taxa), pede rua e
// número pra fechar o endereço completo — sem isso o entregador só saberia
// o bairro, que não é suficiente pra achar a casa. Segue o mesmo padrão de
// pergunta livre (texto) já usado pro bairro, já que é campo aberto.
// Endereço de entrega completo: rua + NÚMERO + ponto de referência. Se o
// cliente já disse tudo (no áudio/texto), não pergunta de novo; se faltou o
// número ou a referência, pergunta só o que falta.
function _vozTemNumeroCasa(txt) {
  return /\d/.test(String(txt || '')) || /\b(s\/?n|sem n[uú]mero|sem numero)\b/i.test(String(txt || ''))
}
function _vozTemReferencia(txt) {
  return /\b(perto|pr[oó]xim[oa]|em frente|ao lado|refer[eê]ncia|esquina|vizinho|atr[aá]s|depois d|antes d|casa (azul|verde|amarela|branca|rosa|vermelha))\b/i.test(String(txt || ''))
}
// Pergunta o bairro: em lista (com a taxa) quando a loja cobra por bairro e
// tem até 10; senão por texto. O cliente pode tocar ou escrever/falar o nome.
async function _vozPerguntarBairro(tenantId, phone, inst, draftIn, texto) {
  const { estado: _e, meta: _m, ...draft } = draftIn
  let fee = {}
  try { fee = jsonParse(db.prepare('SELECT delivery_fee_config FROM store_config WHERE tenant_id=?').get(tenantId)?.delivery_fee_config) || {} } catch (e) {}
  const bloqueados = new Set((Array.isArray(fee.bairros_bloqueados) ? fee.bairros_bloqueados : []).map(b => _normBairro(b?.bairro || b)))
  const bairros = fee.tipo === 'por_bairro' && Array.isArray(fee.bairros)
    ? fee.bairros.filter(b => b && b.bairro && !bloqueados.has(_normBairro(b.bairro))) : []
  if (bairros.length && bairros.length <= 10) {
    const opcoes = bairros.map((b, i) => ({ id: `bairro:${i}`, label: String(b.bairro) }))
    _vozSalvarDraft(tenantId, phone, { estado: 'aguardando_bairro', ...draft, meta: { opcoes } })
    await _vozEnviarOpcoes(phone, inst, {
      titulo: 'Bairro', texto: texto + ' (se não estiver na lista, escreva o nome)', buttonText: 'Ver bairros',
      rows: bairros.map((b, i) => ({ id: `bairro:${i}`, title: String(b.bairro).slice(0, 24), description: `Taxa R$${_fmtR$(b.taxa)}` }))
    })
    return
  }
  _vozSalvarDraft(tenantId, phone, { estado: 'aguardando_bairro', ...draft })
  await sendWA(phone, texto, inst)
}

async function _vozPedirRuaNumero(tenantId, phone, inst, draftIn) {
  const { estado: _e, meta: _m, ...draft } = draftIn
  if (draft.rua_numero && !_vozTemNumeroCasa(draft.rua_numero)) {
    _vozSalvarDraft(tenantId, phone, { estado: 'aguardando_numero_casa', ...draft, meta: { opcoes: [{ id: 'sn', label: 'Sem número' }] } })
    await _vozEnviarOpcoes(phone, inst, {
      titulo: 'Número', texto: `Qual o *número* da casa na ${draft.rua_numero}?`, buttonText: 'Escolher',
      rows: [{ id: 'sn', title: 'Sem número' }]
    })
    return
  }
  if (draft.rua_numero && draft.referencia === undefined) {
    if (_vozTemReferencia(draft.rua_numero)) {
      draft.referencia = ''
    } else {
      _vozSalvarDraft(tenantId, phone, { estado: 'aguardando_referencia', ...draft, meta: { opcoes: [{ id: 'sem_ref', label: 'Não tem referência' }] } })
      await _vozEnviarOpcoes(phone, inst, {
        titulo: 'Referência', texto: 'Tem algum *ponto de referência*? Escreva aqui (ex: "perto da praça", "casa azul de portão branco").', buttonText: 'Escolher',
        rows: [{ id: 'sem_ref', title: 'Não tem referência' }]
      })
      return
    }
  }
  if (draft.rua_numero) {
    const refTxt = String(draft.referencia || '').trim()
    const addr = [draft.rua_numero, draft.bairroLabel].filter(Boolean).join(' - ') + (refTxt ? ` (Ref.: ${refTxt})` : '')
    const { bairroLabel, rua_numero, referencia, ...draftLimpo } = draft
    // Guarda o nome do bairro (sem número/rua) separado do endereço completo
    // — é isso que fica salvo em customers.last_bairro pra poder reaproveitar
    // o endereço num pedido futuro (ver _vozResolverTipoEEndereco).
    await _vozContinuarPagamento(tenantId, phone, inst, { ...draftLimpo, addr, bairro_nome: bairroLabel || draft.bairro_nome })
    return
  }
  _vozSalvarDraft(tenantId, phone, { estado: 'aguardando_rua_numero', ...draft })
  await sendWA(phone, 'Qual é a rua e o número da entrega? (ex: "Rua das Flores, 123")', inst)
}

async function _vozContinuarPagamento(tenantId, phone, inst, draftIn) {
  const { estado: _e, meta: _m, ...draft } = draftIn
  if (!draft.forma_pagamento) {
    const pixInfo = await _vozResolverModoPix(tenantId)
    const opcoes = [
      { id: 'dinheiro', label: 'Dinheiro' },
      { id: 'credito', label: 'Cartão de Crédito' },
      { id: 'debito', label: 'Cartão de Débito' }
    ]
    if (pixInfo.online || pixInfo.manualDisponivel) opcoes.push({ id: 'pix', label: 'Pix' })
    _vozSalvarDraft(tenantId, phone, { estado: 'aguardando_pagamento', ...draft, meta: { opcoes } })
    await _vozEnviarOpcoes(phone, inst, {
      titulo: 'Pagamento',
      texto: 'Como prefere pagar?',
      buttonText: 'Ver formas de pagamento',
      rows: opcoes.map(o => ({ id: o.id, title: o.label }))
    })
    return
  }
  // Cliente falou só "cartão" (comum por áudio, sem dizer qual) — confirma
  // se é crédito ou débito antes de fechar, pro gestor já receber certo.
  if (draft.forma_pagamento === 'cartao') {
    const opcoes = [{ id: 'credito', label: 'Crédito' }, { id: 'debito', label: 'Débito' }]
    _vozSalvarDraft(tenantId, phone, { estado: 'aguardando_tipo_cartao', ...draft, meta: { opcoes } })
    await _vozEnviarOpcoes(phone, inst, {
      titulo: 'Cartão',
      texto: 'É cartão de crédito ou débito?',
      buttonText: 'Escolher',
      rows: opcoes.map(o => ({ id: o.id, title: o.label }))
    })
    return
  }
  // Pagamento em dinheiro: o cardápio sempre pergunta troco no checkout —
  // replica aqui antes de fechar o resumo, pra não deixar o entregador sem
  // saber se precisa levar troco.
  if (draft.forma_pagamento === 'dinheiro' && draft.troco === undefined) {
    const totalTroco = (draft.itens || []).reduce((s, i) => s + (parseFloat(i.price) || 0) * (i.qty || 1), 0) + (parseFloat(draft.taxa) || 0)
    const notas = [10, 20, 50, 100, 200].filter(v => v > totalTroco).slice(0, 2)
    const opcoes = [{ id: 'nao', label: 'Não precisa' }, ...notas.map(v => ({ id: `v:${v}`, label: `Troco p/ R$ ${v}` }))]
    _vozSalvarDraft(tenantId, phone, { estado: 'aguardando_troco', ...draft, meta: { opcoes } })
    await _vozEnviarOpcoes(phone, inst, {
      titulo: 'Troco',
      texto: 'Precisa de troco? Se for outro valor, é só escrever (ex: "troco pra 70").',
      buttonText: 'Escolher',
      rows: opcoes.map(o => ({ id: o.id, title: o.label }))
    })
    return
  }
  await _vozMontarConfirmacaoFinal(tenantId, phone, inst, draft)
}

// Monta e envia o resumo final (itens + entrega/retirada + pagamento) e
// salva o rascunho no estado "aguardando_confirmacao".
async function _vozMontarConfirmacaoFinal(tenantId, phone, inst, draft) {
  const subtotal = draft.itens.reduce((s, i) => s + i.price * i.qty, 0)
  const taxa = parseFloat(draft.taxa) || 0
  // Taxa de serviço do Pix (paga pelo cliente), se a loja tiver
  const _feePix = draft.forma_pagamento === 'pix' && handleRoutes.taxaPixCliente ? handleRoutes.taxaPixCliente(db, tenantId) : 0
  const total = Math.round((subtotal + taxa + _feePix) * 100) / 100
  const fmt = v => v.toFixed(2).replace('.', ',')
  const listaItens = draft.itens.map(i => `${i.qty}x ${i.name}${i.obs ? ` (${i.obs})` : ''}`).join('\n')
  const pagLabelMap = { pix: 'PIX', credito: 'Cartão de Crédito (na entrega)', debito: 'Cartão de Débito (na entrega)', dinheiro: 'Dinheiro na entrega' }
  let pagLabel = pagLabelMap[draft.forma_pagamento] || 'Dinheiro na entrega'
  if (draft.tipo_pedido === 'retirada') pagLabel = pagLabel.replace('na entrega', 'na retirada')
  if (draft.forma_pagamento === 'dinheiro' && draft.troco) {
    pagLabel += draft.troco === -1 ? ' (precisa de troco, valor a combinar)' : ` (troco para R$${fmt(draft.troco)})`
  }
  const linhaEntrega = draft.tipo_pedido === 'retirada'
    ? `Retirada: ${draft.addr}`
    : `Entrega: ${draft.addr}${taxa > 0 ? `\nTaxa de entrega: R$${fmt(taxa)}` : ''}`
  const opcoes = [{ id: 'sim', label: 'Sim' }, { id: 'nao', label: 'Não' }]
  _vozSalvarDraft(tenantId, phone, {
    estado: 'aguardando_confirmacao',
    itens: draft.itens,
    tipo_pedido: draft.tipo_pedido,
    addr: draft.addr,
    bairro_nome: draft.bairro_nome || null,
    taxa,
    forma_pagamento: draft.forma_pagamento,
    troco: draft.troco ?? null,
    observacao_geral: draft.observacao_geral,
    meta: { opcoes }
  })
  await _vozEnviarOpcoes(phone, inst, {
    titulo: 'Confirmar pedido',
    texto: `🎙️ Confirma seu pedido?\n\n${listaItens}\n\n${linhaEntrega}\nSubtotal: R$${fmt(subtotal)}${_feePix > 0 ? `\nTaxa de serviço: R$${fmt(_feePix)}` : ''}\n*Total: R$${fmt(total)}*\nPagamento: ${pagLabel}`,
    buttonText: 'Confirmar',
    rows: opcoes.map(o => ({ id: o.id, title: o.label }))
  })
}

// Cria o pedido de verdade — reaproveita o MESMO endpoint que o cardápio
// público usa (self-call HTTP interno), pra herdar de graça todas as
// validações que já existem lá (bairro bloqueado, delivery pausado, loja
// fechada, etc.), em vez de duplicar essa lógica aqui.
async function _vozCriarPedido(tenantId, phone, inst, draft, nomeCliente) {
  let subtotal = draft.itens.reduce((s, i) => s + i.price * i.qty, 0)
  let total = subtotal + (parseFloat(draft.taxa) || 0)
  const fmt = v => v.toFixed(2).replace('.', ',')
  const items = draft.itens.map(i => ({ id: i.id, qty: i.qty, name: i.name, price: i.price, cat: '', cat_key: '', obs: i.obs || '' }))
  const reqId = 'vzc_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10)

  // Resolve forma de pagamento ANTES de criar o pedido, pra já gravar com o
  // pag/status certo (evita ficar corrigindo depois com PATCH em cascata).
  let pixInfo = { online: false, manualDisponivel: false }
  const querPix = draft.forma_pagamento === 'pix'
  if (querPix) pixInfo = await _vozResolverModoPix(tenantId)
  // credito/debito seguem o mesmo valor usado pelo cardápio público (ver
  // routes.js) pra que o gestor exiba o badge certo (ex: "CRÉDITO") igual a
  // um pedido feito pelo cardápio normal.
  let pag = (draft.forma_pagamento === 'credito' || draft.forma_pagamento === 'debito') ? draft.forma_pagamento : 'dinheiro'
  let status = 'analise'
  if (querPix && pixInfo.online) { pag = 'pix'; status = 'aguardando_pix' }
  else if (querPix && pixInfo.manualDisponivel) { pag = 'pix_manual'; status = 'aguardando_pix' }
  else if (querPix) {
    pag = 'dinheiro'
    await sendWA(phone, 'Não consegui gerar PIX pra essa loja no momento — vou registrar seu pedido como pagamento na entrega (dinheiro). Se preferir, fale com a loja.', inst)
  }
  // Taxa de serviço do Pix (paga pelo cliente), se a loja tiver: entra como
  // item do pedido e já vai no valor do Pix
  const _feePixVoz = (pag === 'pix' || pag === 'pix_manual') && handleRoutes.taxaPixCliente ? handleRoutes.taxaPixCliente(db, tenantId) : 0
  if (_feePixVoz > 0) {
    items.push({ id: null, qty: 1, name: 'Taxa de serviço', price: _feePixVoz, cat: '', cat_key: '_taxa_servico_pix', obs: '', taxa_servico_pix: true })
    subtotal = Math.round((subtotal + _feePixVoz) * 100) / 100
    total = Math.round((total + _feePixVoz) * 100) / 100
  }

  const body = {
    tenant_id: tenantId,
    client_request_id: reqId,
    origem_pedido: 'cardapio_publico',
    canal: 'voz_whatsapp',
    client: nomeCliente || 'Cliente WhatsApp',
    phone,
    addr: draft.addr,
    items,
    total: subtotal,
    taxa: draft.taxa,
    status,
    pag,
    ...(pag === 'dinheiro' && draft.troco ? { troco: draft.troco } : {}),
    // Ativa o acompanhamento automático via WhatsApp — é o que já faz o
    // sistema mandar sozinho a mensagem de "pagamento confirmado" pro
    // cliente quando o gestor aprovar o PIX manual (ver /api/order-status).
    // Sem isso, essa notificação automática nem dispara.
    wa_track: 1,
    time: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
  }
  let data
  try {
    const r = await fetch(`http://localhost:${PORT}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-tenant-id': tenantId },
      body: JSON.stringify(body)
    })
    data = await r.json().catch(() => ({}))
    if (!r.ok) {
      log('❌', `[VOZ] Falha ao criar pedido [${tenantId}] ${phone}:`, data?.error || r.status)
      await sendWA(phone, `Não consegui finalizar seu pedido automaticamente: ${data?.error || 'erro desconhecido'}. Por favor finalize pelo cardápio da loja ou fale com o atendente.`, inst)
      return
    }
  } catch (e) {
    log('❌', '[VOZ] erro na criação do pedido:', e.message)
    await sendWA(phone, 'Tive um problema técnico ao finalizar seu pedido. Por favor finalize pelo cardápio da loja ou fale com o atendente.', inst)
    return
  }
  // O POST em /api/orders não devolve "order_num" pronto (ele só é
  // atribuído depois, sob demanda) — por isso aqui caía no "data.id", que é
  // o ID interno da tabela (ex: 27095), diferente do número sequencial da
  // loja (#002) que a notificação automática do pedido mostra. Chama a
  // MESMA função que o resto do sistema usa (_iaPedNum, gestor, etc.) pra
  // garantir consistência — sempre o número sequencial da loja, nunca o ID interno.
  const _offsetCfgVoz = db.prepare('SELECT order_num_offset FROM store_config WHERE tenant_id=?').get(tenantId)
  const numero = String(atribuirOrderNumSeNecessario(tenantId, data?.id) || numeroPedidoPad(data, parseInt(_offsetCfgVoz?.order_num_offset) || 0) || data?.id).padStart(3, '0')

  // Grava o bairro pra próxima vez que esse cliente pedir por voz poder
  // reaproveitar o endereço (pergunta só "ainda é nesse endereço?", sim/não,
  // em vez de pedir tipo/bairro/rua/número tudo de novo). Só faz sentido pra
  // entrega (retirada não tem bairro do cliente).
  if (draft.tipo_pedido === 'delivery' && draft.bairro_nome) {
    try {
      db.prepare(`UPDATE customers SET last_bairro=? WHERE tenant_id=? AND ${phoneLookupSql('phone')}`).run(draft.bairro_nome, tenantId, ...phoneLookupArgs(phone))
    } catch (e) { log('❌', '[VOZ] Falha ao salvar last_bairro:', e.message) }
  }

  if (pag === 'dinheiro' || pag === 'credito' || pag === 'debito') {
    await sendWA(phone, `✅ Pedido #${numero} confirmado! Já caiu no sistema da loja e logo começa a ser preparado.`, inst)
    return
  }

  if (pag === 'pix') {
    try {
      const pr = await fetch(`http://localhost:${PORT}/api/pix/criar`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-tenant-id': tenantId },
        body: JSON.stringify({ order_id: data.id, valor: total, client: nomeCliente || 'Cliente WhatsApp', phone })
      })
      const pd = await pr.json().catch(() => ({}))
      if (pr.ok && pd?.qr_code) {
        await sendWA(phone, `✅ Pedido #${numero} confirmado! Segue o PIX pra pagamento — R$${fmt(total)}${_feePixVoz > 0 ? ` (já com R$${fmt(_feePixVoz)} de taxa de serviço)` : ''}:`, inst)
        await new Promise(res2 => setTimeout(res2, 1000))
        await sendWA(phone, pd.qr_code, inst)
        if (pd.qr_code_base64) await sendWAImage(phone, pd.qr_code_base64, `📱 QR Code PIX — R$${fmt(total)}`, inst)
        return
      }
      log('⚠️', `[VOZ] PIX online falhou [${tenantId}] pedido#${numero}:`, pd?.error || pr.status)
    } catch (e) { log('⚠️', '[VOZ] erro ao gerar PIX online:', e.message) }
    // Online falhou — cai pro manual se existir, senão avisa e mantém "aguardando_pix"
    // (a loja consegue ver e resolver manualmente pelo painel).
    if (pixInfo.manualDisponivel) {
      try {
        await fetch(`http://localhost:${PORT}/api/orders?id=eq.${data.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', 'x-tenant-id': tenantId },
          body: JSON.stringify({ pag: 'pix_manual' })
        })
      } catch (e) {}
      await _vozEnviarPixManual(phone, inst, numero, total, pixInfo, _feePixVoz)
      return
    }
    await sendWA(phone, `✅ Pedido #${numero} confirmado, mas não consegui gerar o PIX automaticamente. A loja vai te enviar os dados de pagamento em instantes.`, inst)
    return
  }

  if (pag === 'pix_manual') {
    await _vozEnviarPixManual(phone, inst, numero, total, pixInfo, _feePixVoz)
  }
}

async function _vozEnviarPixManual(phone, inst, numero, total, pixInfo, feePix = 0) {
  const fmt = v => v.toFixed(2).replace('.', ',')
  await sendWA(phone,
    `✅ Pedido #${numero} confirmado! Pague via PIX:\n\nChave (${pixInfo.tipo || 'aleatória'}): ${pixInfo.chave}\n${pixInfo.banco ? `Banco: ${pixInfo.banco}\n` : ''}Valor: R$${fmt(total)}${feePix > 0 ? ` (já com R$${fmt(feePix)} de taxa de serviço)` : ''}\n\n📎 Depois de pagar, me envie o comprovante aqui. Seu pedido só entra em preparo depois que a loja confirmar o pagamento — você recebe uma mensagem assim que isso acontecer.`,
    inst)
}

// ── Pedido por voz (WhatsApp) — download + transcrição ──────────────────
// Baixa o áudio de uma mensagem do WhatsApp via Evolution API. Mesma chamada
// já usada em /api/wa/media (routes.js) pro atendente ouvir áudio no painel
// manualmente — aqui é a versão automática, chamada pelo robô.
async function baixarMidiaWhatsapp(tenantId, messageId, remoteJid) {
  try {
    if (_tenantWa.isWuzapi(tenantId)) {
      const row = db.prepare('SELECT payload FROM wa_messages WHERE tenant_id=? AND msg_id=?').get(tenantId, messageId)
      const payload = row?.payload ? JSON.parse(row.payload) : null
      const media = payload?.message?.audioMessage
      if (!media) return null
      const r = await _tenantWa.downloadMedia(tenantId, 'audio', media)
      if (!r) return null
      return { base64: r.base64 || r.data, mimetype: r.mimetype || r.mimeType || 'audio/ogg' }
    }
    const cfg  = db.prepare('SELECT evo_instance FROM store_config WHERE tenant_id=?').get(tenantId)
    const inst = cfg?.evo_instance || EVO_INST
    const r = await fetch(`${EVO_URL}/chat/getBase64FromMediaMessage/${inst}`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json', apikey: EVO_KEY },
      body:    JSON.stringify({ message: { key: { id: messageId, remoteJid } }, convertTo: 'base64', convertToMp4: false }),
      signal: AbortSignal.timeout(30000)
    })
    const data = await r.json().catch(() => ({}))
    if (!r.ok || !(data.base64 || data.data)) return null
    return { base64: data.base64 || data.data, mimetype: data.mimetype || data.mimeType || 'audio/ogg' }
  } catch (e) { log('❌', '[VOZ] Falha ao baixar áudio:', e.message); return null }
}

// Transcreve o áudio via Whisper (OpenAI). Usa a chave própria do tenant se
// ele tiver cadastrado uma (mesmo campo openai_key do painel do gestor/admin,
// hoje sem uso porque o robô de texto virou determinístico), senão cai pra
// chave global da plataforma (OPENAI_API_KEY no ambiente) — o custo da
// transcrição já está embutido no valor do add-on cobrado do tenant.
// Resolve a chave OpenAI a usar pra um tenant: chave própria dele (mesmo
// campo do painel do gestor/admin, hoje sem uso porque o robô de texto virou
// determinístico) ou, na falta dela, a chave global da plataforma — o custo
// já está embutido no valor do add-on de voz cobrado do tenant.
function _resolverOpenAIKey(tenantId) {
  try {
    const cfg = db.prepare('SELECT ia_config FROM store_config WHERE tenant_id=?').get(tenantId)
    const ia  = jsonParse(cfg?.ia_config) || {}
    if (ia.openai_key) return ia.openai_key
    // Chave própria do tenant não existe — cai pra chave global da plataforma,
    // a mesma salva na tela "Agente IA" do admin (tenant_id='_global'). É o
    // mesmo lugar que o resto do sistema já usa como fallback de IA.
    const cfgG = db.prepare("SELECT ia_config FROM store_config WHERE tenant_id='_global'").get()
    const iaG  = jsonParse(cfgG?.ia_config) || {}
    return iaG.openai_key || process.env.OPENAI_API_KEY || null
  } catch (e) { return process.env.OPENAI_API_KEY || null }
}

// Pedido por IA (voz e texto no WhatsApp) liberado para a loja: add-on ligado
// pelo admin (tenants.voz_ativo, entra na cobrança) OU teste grátis criado com a
// atendente com IA, só até o último dia do teste (não entra em cobrança nenhuma).
// Depois do teste, só o admin liga de novo. O admin também pode liberar um
// teste para um cliente que já existe (tenants.ia_teste_ate), sem cobrança.
// A própria loja pode desligar os pedidos pelo WhatsApp (texto e áudio) na aba
// Robô > Agente IA (ia_config.pedido_whatsapp = false). Desligado, o robô volta
// a mandar o link do cardápio, como numa loja sem esse recurso.
function _vozPedidoDesligadoPelaLoja(tenantId) {
  try {
    const c = db.prepare('SELECT ia_config FROM store_config WHERE tenant_id=?').get(tenantId)
    const ia = c?.ia_config ? JSON.parse(c.ia_config) : {}
    return ia.pedido_whatsapp === false
  } catch (e) { return false }
}
function _vozLiberadaRow(tenantId) {
  const r = _vozLiberadaPeloAdmin(tenantId)
  if (r?.voz_ativo && _vozPedidoDesligadoPelaLoja(tenantId)) return { voz_ativo: 0, desligado_pela_loja: true }
  return r
}
function _vozLiberadaPeloAdmin(tenantId) {
  try {
    const t = db.prepare('SELECT * FROM tenants WHERE id=?').get(tenantId)
    if (!t) return null
    if (t.voz_ativo) return { voz_ativo: 1 }
    const hojeBR = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10)
    if (t.ia_teste_ate && String(t.ia_teste_ate).slice(0, 10) >= hojeBR) return { voz_ativo: 1, teste: true }
    try {
      const g = db.prepare("SELECT 1 AS ok FROM testes_gratis WHERE tenant_id=? AND ia_teste=1 AND status IN ('ativo','convertido') AND expira_em >= ? LIMIT 1").get(tenantId, hojeBR)
      if (g) return { voz_ativo: 1, teste: true }
    } catch (e) { /* tabela de testes ainda não existe */ }
    return { voz_ativo: 0 }
  } catch (e) { return null }
}

async function transcreverAudioWhatsapp(base64, mimetype, tenantId) {
  try {
    const apiKey = _resolverOpenAIKey(tenantId)
    if (!apiKey) { log('⚠️', `[VOZ] Sem chave OpenAI configurada (tenant nem global) — tenant=${tenantId}`); return null }
    const buffer = Buffer.from(String(base64 || ''), 'base64')
    if (!buffer.length) return null
    const ext  = String(mimetype || '').includes('mp4') ? 'mp4' : 'ogg'
    const form = new FormData()
    form.append('file', new Blob([buffer], { type: mimetype || 'audio/ogg' }), `audio.${ext}`)
    form.append('model', 'whisper-1')
    form.append('language', 'pt')
    // Mesma correção já usada no backup pro Telegram: enviar o FormData/Blob
    // direto pro fetch nativo do Node pode truncar o upload — serializa num
    // Buffer fixo com Content-Length explícito antes de mandar.
    const formResponse = new Response(form)
    const contentType  = formResponse.headers.get('content-type')
    const bodyBuf       = Buffer.from(await formResponse.arrayBuffer())
    const r = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': contentType, 'Content-Length': String(bodyBuf.length) },
      body: bodyBuf,
      signal: AbortSignal.timeout(30000)
    })
    const data = await r.json().catch(() => ({}))
    if (!r.ok) { log('❌', '[VOZ] Whisper erro:', data?.error?.message || r.status); return null }
    return String(data?.text || '').trim() || null
  } catch (e) { log('❌', '[VOZ] Falha na transcrição:', e.message); return null }
}

// Extrai itens + bairro a partir do texto transcrito, usando o cardápio real
// do tenant como contexto — a IA só pode escolher item_id que exista na lista
// enviada (nunca inventa item nem preço; o preço final sempre vem do catálogo,
// nunca do que a IA disser). Retorna null se a chamada falhar por completo.
// Detecta itens complexos demais pra montar preço com segurança por voz:
// pizza com tamanho/meio-a-meio variável e açougue por peso/corte. Esses
// continuam de fora — cliente pede pelo cardápio normal. Grupo genérico
// obrigatório (ex: "Borda", "Molho") NÃO entra aqui — esses agora são
// perguntados por voz em vez de excluídos.
function _vozItemEhComplexo(item) {
  if (item.item_type === 'kg' || item.item_type === 'pizza') return true
  let grupos = []
  try { grupos = item.custom_groups ? JSON.parse(item.custom_groups) : [] } catch {}
  if (Array.isArray(grupos) && grupos.some(g => ['pizza_sizes', 'tamanhos_pizza', 'cortes', 'pesos'].includes(g?.tipo))) return true
  const catTxt = `${item.cat || ''} ${item.cat_key || ''}`.toLowerCase()
  if (catTxt.includes('pizza')) return true
  return false
}

// Grupos genéricos obrigatórios de um item (ex: Borda) — exclui os tipos
// especiais já tratados por _vozItemEhComplexo (não deveriam sobrar aqui,
// mas filtra de novo por segurança).
function _vozGruposObrigatorios(item) {
  let grupos = []
  try { grupos = item.custom_groups ? JSON.parse(item.custom_groups) : [] } catch {}
  if (!Array.isArray(grupos)) return []
  return grupos.filter(g => g?.required === true && !['pizza_sizes', 'tamanhos_pizza', 'cortes', 'pesos'].includes(g?.tipo) && Array.isArray(g.opcoes) && g.opcoes.length)
}

// Aplica as escolhas que a IA entendeu (ex: "borda catupiry") nos grupos do
// item. Grupo obrigatório sem escolha fica pendente (o robô pergunta depois).
function _vozResolverGruposIA(item, escolhasIAraw) {
  const gruposTotais = _vozGruposDoItem(item)
  const escolhasIA = Array.isArray(escolhasIAraw) ? escolhasIAraw : []
  const gruposResolvidos = [] // [{nome, escolhas:[{nome,preco,qty}]}]
  const gruposFaltando = []   // [{nome, tipo, required, max, opcoes:[{nome,preco}]}]
  for (const g of gruposTotais) {
    if (g.tipo === 'checkbox') {
      const matches = escolhasIA.filter(e => _normBairro(e?.grupo || '') === _normBairro(g.nome))
      const escolhas = matches
        .map(e => g.opcoes.find(o => _normBairro(o.nome) === _normBairro(e?.opcao || '')))
        .filter(Boolean)
        .map(o => ({ nome: o.nome, preco: parseFloat(o.preco) || 0, qty: 1 }))
      if (escolhas.length) gruposResolvidos.push({ nome: g.nome, escolhas })
      else if (g.required) gruposFaltando.push(g)
    } else {
      const escolha = escolhasIA.find(e => _normBairro(e?.grupo || '') === _normBairro(g.nome))
      const opcaoMatch = escolha ? g.opcoes.find(o => _normBairro(o.nome) === _normBairro(escolha.opcao || '')) : null
      if (opcaoMatch) gruposResolvidos.push({ nome: g.nome, escolhas: [{ nome: opcaoMatch.nome, preco: parseFloat(opcaoMatch.preco) || 0, qty: 1 }] })
      else if (g.required) gruposFaltando.push(g)
    }
  }
  return { gruposResolvidos, gruposFaltando }
}
// Tamanho da pizza dito pelo cliente ("grande", "G", "família") → chave do tamanho
function _vozCasarTamanhoPizza(item, txt) {
  const cfg = _vozPizzaSizes(item)
  if (!cfg || !txt) return null
  const t = _normBairro(txt)
  const hit = cfg.tamanhos.find(x => _normBairro(x.key) === t || _normBairro(x.nome) === t)
    || cfg.tamanhos.find(x => _normBairro(x.nome).includes(t) || t.includes(_normBairro(x.nome)))
  return hit ? hit.key : null
}
// Monta a pizza pronta (preço pelo tamanho e regra do meio a meio da loja)
function _vozMontarPizza(item1, item2, sizeKey, qty, escolhasIA) {
  const p1 = _vozPizzaSizePrice(item1, sizeKey)
  let name, price, obs
  if (item2) {
    const p2 = _vozPizzaSizePrice(item2, sizeKey)
    const regra = p1.regra || p2.regra || 'maior'
    price = regra === 'media' ? ((p1.price + p2.price) / 2) : Math.max(p1.price, p2.price)
    const label = p1.label || p2.label
    name = `Pizza${label ? ' ' + label : ''} meia ${item1.name.replace(/^pizza\s*/i, '')} / meia ${item2.name.replace(/^pizza\s*/i, '')}`
    obs = `${label ? `Tamanho: ${label}. ` : ''}Meio a meio.`
  } else {
    price = p1.price
    name = item1.name + (p1.label ? ` (${p1.label})` : '')
    obs = p1.label ? `Tamanho: ${p1.label}.` : ''
  }
  const { gruposResolvidos, gruposFaltando } = _vozResolverGruposIA(item1, escolhasIA)
  return { id: item1.id, name, price, qty: Math.max(1, parseInt(qty) || 1), obs, gruposResolvidos, gruposFaltando }
}

async function extrairPedidoDeTexto(tenantId, texto) {
  try {
    const apiKey = _resolverOpenAIKey(tenantId)
    if (!apiKey) { log('⚠️', `[VOZ] Sem chave OpenAI pra extração — tenant=${tenantId}`); return null }
    // Exclui itens vendidos por peso (açougue) ou de preço escondido (o real
    // está nos adicionais) — não dá pra cobrar certo só com o preço base.
    // Grupos obrigatórios genéricos (ex: Borda) NÃO excluem mais o item —
    // eles entram no contexto da IA pra ela tentar capturar a escolha, ou o
    // sistema pergunta depois se não veio no áudio.
    const itensRaw = db.prepare(`SELECT id,name,price,item_type,custom_groups,hide_price,cat,cat_key FROM menu_items WHERE tenant_id=? AND (status IS NULL OR status NOT IN (${_VOZ_STATUS_INDISPONIVEL.map(() => '?').join(',')}))${_vozSqlVisivelCliente()}`).all(tenantId, ..._VOZ_STATUS_INDISPONIVEL)
    const itensAtivos = itensRaw.filter(i => {
      if (i.hide_price) return false
      if (_vozItemEhComplexo(i)) return false
      return true
    })
    const pizzasRaw = itensRaw.filter(i => !i.hide_price && i.item_type !== 'kg' && _vozEhPizza(i))
    const pizzasCtx = pizzasRaw.map(i => {
      const sz = _vozPizzaSizes(i)
      const grupos = _vozGruposDoItem(i)
      const base = { id: i.id, sabor: i.name }
      if (sz) base.tamanhos = sz.tamanhos.map(t => ({ chave: t.key, nome: t.nome }))
      if (grupos.length) base.grupos = grupos.map(g => ({ nome: g.nome, tipo: g.tipo, obrigatorio: g.required, opcoes: g.opcoes.map(o => o.nome) }))
      return base
    })
    if (!itensAtivos.length && !pizzasCtx.length) return { itens: [], bairro: null, tipo_pedido: null, forma_pagamento: null, observacao_geral: null, nao_entendido: itensRaw.length ? 'Todos os itens do cardápio precisam de alguma escolha (sabor, tamanho, peso) que ainda não dá pra fazer por áudio.' : 'Cardápio vazio ou não configurado.' }
    const cardapioCtx = itensAtivos.map(i => {
      const grupos = _vozGruposDoItem(i)
      const base = { id: i.id, nome: i.name, preco: parseFloat(i.price) || 0 }
      if (grupos.length) base.grupos = grupos.map(g => ({ nome: g.nome, tipo: g.tipo, obrigatorio: g.required, opcoes: g.opcoes.map(o => ({ nome: o.nome, preco_extra: parseFloat(o.preco) || 0 })) }))
      return base
    })
    const sysPrompt = [
      'Você extrai pedidos de restaurante a partir de um texto transcrito de áudio de WhatsApp.',
      'Responda APENAS com um JSON válido, sem nenhum texto fora do JSON, no formato:',
      '{"itens":[{"item_id":123,"qty":1,"obs":"","escolhas":[{"grupo":"Borda","opcao":"Catupiry"}]}],"rua_numero":null,"referencia":null,"unidade_retirada":null,"troco_para":null,"sem_troco":false,"nome_cliente":null,"finalizar":false,"pizzas":[{"sabores":[10,11],"tamanho":"G","qty":1,"meio_a_meio":true,"escolhas":[]}],"bairro":"nome do bairro ou null","tipo_pedido":"delivery|retirada|mesa|null","forma_pagamento":"dinheiro|pix|cartao|credito|debito|null","observacao_geral":"texto ou null","nao_entendido":"texto ou null"}',
      'Regras: use SOMENTE item_id que existam na lista de cardápio fornecida — nunca invente um id.',
      'Cada item pode ter "grupos" no cardápio fornecido. Grupo com "obrigatorio":true PRECISA de 1 opção escolhida — se o cliente já disse no áudio (ex: "borda catupiry"), preencha em "escolhas" usando o nome EXATO da opção fornecida; se não disse, deixe sem nenhuma entrada pra esse grupo (o sistema pergunta depois). Grupo com "obrigatorio":false é um ADICIONAL opcional — só preencha "escolhas" pra ele se o cliente pediu explicitamente (ex: "com bacon extra"); NUNCA invente uma escolha pra um adicional que ele não mencionou.',
      'Grupo com "tipo":"checkbox" aceita MAIS DE UMA opção — se o cliente pediu duas coisas desse grupo, repita uma entrada em "escolhas" pra cada uma, todas com o mesmo "grupo". Grupo "tipo":"radio" aceita só 1 opção.',
      'Se o cliente mencionar algo que não existe no cardápio, não invente um item parecido: descreva em "nao_entendido".',
      'PIZZAS ficam numa lista separada ("pizzas_cardapio") e NUNCA vão em "itens": cada pizza pedida vira uma entrada em "pizzas" com "sabores" (1 id = pizza inteira; 2 ids = meio a meio), "tamanho" (a "chave" de um dos tamanhos daquela pizza, se o cliente disse — ex: "grande" → a chave do tamanho Grande; senão null), "qty", "meio_a_meio" (true se o cliente disse meio a meio, mesmo que só tenha dito 1 sabor) e "escolhas" (borda etc., no mesmo formato dos itens). Ex: "uma grande meio calabresa meio frango com borda de catupiry".',
      'Se o cliente não falar bairro/endereço, deixe "bairro" como null.',
      'Se o cliente disser que vai buscar/retirar, "tipo_pedido"="retirada". Se disser que é pra entregar/mandar em casa, "tipo_pedido"="delivery". Se disser que está numa mesa do restaurante, "tipo_pedido"="mesa". Se não falar nada sobre isso, deixe null.',
      'Se o cliente não falar forma de pagamento, deixe "forma_pagamento" como null — não assuma dinheiro por padrão. Se ele disser "cartão" de forma genérica sem dizer crédito ou débito, use "cartao" (o sistema pergunta depois qual dos dois); se ele já disser explicitamente "crédito" ou "débito", use "credito" ou "debito".',
      'Se o cliente disser o bairro, coloque em "bairro". Se disser a rua e o número da casa (ex: "rua das flores 123"), coloque em "rua_numero" (sem o bairro); se não disser, null.',
      'Se for retirada e o cliente disser em qual unidade vai buscar, coloque em "unidade_retirada" o texto EXATO de uma das "unidades_retirada" fornecidas; se não disser, null.',
      'Se o cliente disser que precisa de troco pra um valor (ex: "troco pra 50"), coloque o número em "troco_para". Se disser que não precisa de troco, "sem_troco":true.',
      'Se o cliente disser o próprio nome (ex: "meu nome é Ana"), coloque em "nome_cliente"; senão null.',
      'Se o cliente disser um ponto de referência do endereço (ex: "perto da praça"), coloque em "referencia"; senão null.',
      '"finalizar":true quando o cliente deixa claro que é só isso e quer fechar o pedido (ex: "só isso", "pode fechar", "quero finalizar", "pode mandar") ou quando, junto com os itens, já informa entrega/retirada ou forma de pagamento. Se só pediu itens, false.',
      '"obs" é só pra observação daquele item específico (ex: "sem cebola"), não pro pedido inteiro.'
    ].join(' ')
    const _pontosRet = _vozPontosRetirada(tenantId).map(p => p.nome + (p.endereco ? ' — ' + p.endereco : ''))
    const userPrompt = JSON.stringify({ texto_transcrito: texto, cardapio: cardapioCtx, pizzas_cardapio: pizzasCtx, unidades_retirada: _pontosRet })
    const r = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        temperature: 0,
        response_format: { type: 'json_object' },
        messages: [{ role: 'system', content: sysPrompt }, { role: 'user', content: userPrompt }]
      }),
      signal: AbortSignal.timeout(30000)
    })
    const data = await r.json().catch(() => ({}))
    if (!r.ok) { log('❌', '[VOZ] Extração erro:', data?.error?.message || r.status); return null }
    let parsed
    try { parsed = JSON.parse(data?.choices?.[0]?.message?.content || '{}') } catch { return null }
    const mapaCardapio = new Map(itensAtivos.map(i => [i.id, i]))
    const itens = (Array.isArray(parsed.itens) ? parsed.itens : [])
      .map(it => {
        const item = mapaCardapio.get(parseInt(it.item_id))
        if (!item) return null // ignora qualquer id que a IA tenha inventado
        const qty = Math.max(1, parseInt(it.qty) || 1)
        const { gruposResolvidos, gruposFaltando } = _vozResolverGruposIA(item, it.escolhas)
        return {
          id: item.id, name: item.name, price: parseFloat(item.price) || 0, qty,
          obs: String(it.obs || '').slice(0, 200),
          gruposResolvidos, gruposFaltando
        }
      })
      .filter(Boolean)
    // Pizzas: completas viram item; faltando tamanho (ou o 2º sabor) entram na
    // fila e o robô pergunta só o que falta, uma por vez, com botões.
    const mapaPizzas = new Map(pizzasRaw.map(i => [i.id, i]))
    const pizzasPendentes = []
    for (const pz of (Array.isArray(parsed.pizzas) ? parsed.pizzas : [])) {
      const sab = (Array.isArray(pz?.sabores) ? pz.sabores : []).map(x => mapaPizzas.get(parseInt(x))).filter(Boolean)
      if (!sab.length) continue
      const [s1, s2] = sab
      const qty = Math.max(1, parseInt(pz.qty) || 1)
      const sizeKey = _vozCasarTamanhoPizza(s1, pz.tamanho)
      const faltaTamanho = !!_vozPizzaSizes(s1) && !sizeKey
      const faltaSabor2 = !s2 && pz.meio_a_meio === true
      if (faltaTamanho || faltaSabor2) {
        pizzasPendentes.push({ item1Id: s1.id, item2Id: s2 ? s2.id : null, sizeKey, qty, aguardaSabor2: faltaSabor2, escolhasIA: Array.isArray(pz.escolhas) ? pz.escolhas : [] })
      } else {
        itens.push(_vozMontarPizza(s1, s2 || null, sizeKey, qty, pz.escolhas))
      }
    }
    const formaPagValida = ['dinheiro', 'pix', 'cartao', 'credito', 'debito'].includes(parsed.forma_pagamento) ? parsed.forma_pagamento : null
    const tipoPedidoValido = ['delivery', 'retirada', 'mesa'].includes(parsed.tipo_pedido) ? parsed.tipo_pedido : null
    return {
      itens,
      bairro: parsed.bairro ? String(parsed.bairro).slice(0, 80) : null,
      tipo_pedido: tipoPedidoValido,
      forma_pagamento: formaPagValida,
      observacao_geral: parsed.observacao_geral ? String(parsed.observacao_geral).slice(0, 300) : null,
      nao_entendido: parsed.nao_entendido ? String(parsed.nao_entendido).slice(0, 300) : null,
      rua_numero: parsed.rua_numero ? String(parsed.rua_numero).slice(0, 140) : null,
      ponto_retirada: parsed.unidade_retirada ? String(parsed.unidade_retirada).slice(0, 140) : null,
      troco: parsed.sem_troco === true ? null : (parseFloat(parsed.troco_para) > 0 ? parseFloat(parsed.troco_para) : undefined),
      nome_cliente: parsed.nome_cliente ? String(parsed.nome_cliente).slice(0, 60) : null,
      referencia: parsed.referencia ? String(parsed.referencia).slice(0, 140) : undefined,
      pizzas_pendentes: pizzasPendentes,
      usou_pizza_ia: Array.isArray(parsed.pizzas) && parsed.pizzas.length > 0,
      finalizar: parsed.finalizar === true
    }
  } catch (e) { log('❌', '[VOZ] Falha na extração do pedido:', e.message); return null }
}

// Processa uma resposta (texto digitado OU áudio transcrito) contra um
// rascunho de pedido por voz já em andamento (vozDraft.estado). Extraído do
// dispatcher do webhook pra poder ser chamado tanto pelo fluxo de texto
// (síncrono) quanto pelo de áudio (assíncrono) — antes, um áudio chegando
// no meio do pedido (ex: respondendo "entrega ou retirada?") ignorava esse
// estado inteiro e reiniciava o pedido do zero. Retorna true se algum
// estado bateu e a resposta já foi enviada; false se não achou estado
// correspondente (o chamador decide o que fazer nesse caso).
// ═══════════════════════════════════════════════════════════════════════
// RESPOSTA LIVRE NO MEIO DO PEDIDO (texto ou áudio)
// O cliente não precisa tocar no botão nem digitar o número da opção: pode
// responder do jeito dele ("vou buscar na principal", "pode ser no pix",
// "é só isso, pode fechar", "põe mais uma coca"). Quando a resposta não é um
// toque/número/palavra simples, a IA interpreta a mensagem olhando a
// pergunta atual e as opções, e o fluxo segue normalmente a partir daí.
// Também aproveita qualquer informação que o cliente já adiantar (forma de
// pagamento, endereço, unidade, troco, nome) pra não perguntar de novo.
// ═══════════════════════════════════════════════════════════════════════
// ── Atendente humano, "não entendi" repetido e repetir a pergunta ─────────
const _VOZ_RE_ATENDENTE = /\b(atendente|atendimento humano|falar com (algu[eé]m|uma pessoa|um humano|humano|a loja|o dono|a dona|gente|o gerente|uma atendente|um atendente)|pessoa de verdade|quero (um )?humano)\b/i
// O gestor está atendendo esse cliente (respondeu pelo celular ou o cliente
// pediu atendente): o robô do pedido fica quieto até a pausa acabar.
function _vozPausadoParaHumano(tenantId, phone) {
  const at = _pausaHumano.get(`pausa:${tenantId}:${phone}`)
  if (!at) return false
  let pausaMin = 30
  try { const g = jsonParse(db.prepare("SELECT ia_config FROM store_config WHERE tenant_id='_global'").get()?.ia_config) || {}; pausaMin = g.pausa_min || 30 } catch (e) {}
  return (Date.now() - at) < pausaMin * 60 * 1000
}
async function _vozChamarAtendente(tenantId, phone, inst, d, motivo) {
  _pausaHumano.set(`pausa:${tenantId}:${phone}`, Date.now())
  const resumo = d?.itens?.length ? d.itens.map(i => `${i.qty}x ${i.name}`).join(', ') : ''
  _vozApagarDraft(tenantId, phone)
  let nomeLoja = ''
  try { nomeLoja = db.prepare('SELECT store_name FROM store_config WHERE tenant_id=?').get(tenantId)?.store_name || '' } catch (e) {}
  await sendWA(phone, `Certo! Já chamei alguém da equipe${nomeLoja ? ` da *${nomeLoja}*` : ''}. Em instantes vão te responder por aqui.`, inst)
  try { sseBroadcast(`wa-alerta:${tenantId}`, 'wa:atendimento', { phone, motivo, resumo, timestamp: Date.now() }) } catch (e) {}
  log('🤝', `[VOZ] Cliente ${phone} pediu atendente [${tenantId}] (${motivo})${resumo ? ' — carrinho: ' + resumo : ''}`)
}
// Na 1ª vez que não entende, avisa normalmente. Na 2ª seguida na mesma etapa,
// em vez de repetir "não entendi", oferece saídas em botões.
const _vozFalhas = new Map()
async function _vozNaoEntendi(tenantId, phone, inst, d, texto) {
  const k = `${tenantId}:${phone}`
  const ant = _vozFalhas.get(k)
  const n = (ant && ant.estado === d?.estado && Date.now() - ant.t < 15 * 60 * 1000 ? ant.n : 0) + 1
  _vozFalhas.set(k, { n, estado: d?.estado, t: Date.now() })
  _vozTocarDraft(tenantId, phone)
  if (n < 2) { await sendWA(phone, texto, inst); return }
  _vozFalhas.delete(k)
  await _vozEnviarOpcoes(phone, inst, {
    titulo: 'Como seguir',
    texto: 'Acho que não estou conseguindo te entender. Como prefere seguir?',
    buttonText: 'Escolher',
    rows: [{ id: '__repetir', title: 'Tentar de novo' }, { id: '__atendente', title: 'Falar com atendente' }, { id: '__cardapio', title: 'Pedir pelo cardápio' }]
  })
}
// Mostra de novo a pergunta da etapa atual (com os botões/lista dela)
async function _vozReperguntar(tenantId, phone, inst, d) {
  _vozTocarDraft(tenantId, phone)
  try { _vozFalhas.delete(`${tenantId}:${phone}`) } catch (e) {}
  const { meta, estado, ...semMeta } = d
  if (estado === 'aguardando_grupo') {
    const pend = _vozProximaPendenciaGrupo(d.itens || [])
    if (pend) { await _vozPerguntarGrupo(tenantId, phone, inst, d, pend.item, pend.grupo); return }
  }
  if (estado === 'aguardando_confirmacao') { await _vozMontarConfirmacaoFinal(tenantId, phone, inst, semMeta); return }
  if (estado === 'aguardando_mais_itens') { await _vozListarCategorias(tenantId, phone, inst, semMeta); return }
  if (estado === 'aguardando_decisao_itens') { await _vozOferecerMaisItens(tenantId, phone, inst, semMeta); return }
  const opcoes = _vozOpcoesDoEstado(tenantId, d)
  const pergunta = _VOZ_PERGUNTA_ESTADO[estado] || 'Pode repetir, por favor?'
  if (opcoes.length) {
    await _vozEnviarOpcoes(phone, inst, {
      titulo: 'Pedido', texto: pergunta, buttonText: 'Ver opções',
      rows: opcoes.slice(0, 10).map(o => ({ id: o.id, title: String(o.label).slice(0, 24), description: String(o.label).length > 24 ? String(o.label).slice(24, 96) : undefined }))
    })
    return
  }
  await sendWA(phone, pergunta, inst)
}

// Mensagens digitadas em sequência no meio do pedido (ver handleIAWebhook)
const _VOZ_BUFFER_MS = 2500
const _vozBufTxt = new Map()
async function _vozProcessarBufferTxt(tenantId, phone, cfg) {
  const k = `${tenantId}:${phone}`
  const b = _vozBufTxt.get(k)
  if (!b) return
  _vozBufTxt.delete(k)
  if (b.timer) clearTimeout(b.timer)
  const texto = b.msgs.join('\n')
  const d = _vozLerDraft(tenantId, phone)
  if (!d || _vozPausadoParaHumano(tenantId, phone)) return
  const inst = _waInstanceFor(tenantId, cfg)
  if (await _vozResponderPerguntaDisponibilidade(tenantId, phone, inst, d, texto)) return
  await _vozTratarEstadoPendente(tenantId, phone, inst, d, texto, null, cfg)
}

// Confere, na hora de criar o pedido, se a loja continua aberta e se os itens
// ainda estão disponíveis (não esgotaram, não foram pausados nem escondidos
// do cardápio). Se algo mudou, avisa o cliente e mostra o resumo atualizado
// (com os botões de confirmar) em vez de criar um pedido errado.
async function _vozRevalidarAntesDeCriar(tenantId, phone, inst, d) {
  const ab = isLojaAbertaServer(tenantId)
  if (!ab.aberto) {
    _vozApagarDraft(tenantId, phone)
    await sendWA(phone, `${ab.motivo || 'A loja acabou de fechar.'} Seu pedido não foi enviado.${ab.recesso && !ab.recesso.agendar ? '' : ` Se quiser agendar, é só finalizar pelo cardápio: ${linkCardapioTenant(tenantId)}`}`, inst)
    return null
  }
  const removidos = []
  const itens = (d.itens || []).filter(it => {
    let row = null
    try { row = db.prepare('SELECT * FROM menu_items WHERE tenant_id=? AND id=?').get(tenantId, it.id) } catch (e) {}
    const ok = !!row && !_VOZ_STATUS_INDISPONIVEL.includes(row.status) && !_vozItemOcultoCliente(tenantId, row)
    if (!ok) removidos.push(it.name)
    return ok
  })
  if (!removidos.length) return d
  const { meta, estado, ...semMeta } = d
  const nomes = removidos.join(', ')
  log('🧾', `[VOZ] Item indisponível na confirmação (${nomes}) — ${phone} [${tenantId}]`)
  if (!itens.length) {
    await sendWA(phone, `Poxa, *${nomes}* acabou de esgotar e o pedido ficou vazio. Escolha outra coisa:`, inst)
    await _vozListarCategorias(tenantId, phone, inst, { ...semMeta, itens: [] })
    return null
  }
  await sendWA(phone, `Poxa, *${nomes}* acabou de esgotar e saiu do seu pedido. Confira como ficou:`, inst)
  await _vozMontarConfirmacaoFinal(tenantId, phone, inst, { ...semMeta, itens })
  return null
}

const _VOZ_PERGUNTA_ESTADO = {
  aguardando_tipo_entrega: 'Vai ser entrega ou retirada?',
  aguardando_ponto_retirada: 'De qual unidade vai ser a retirada?',
  aguardando_bairro: 'Qual o bairro da entrega?',
  aguardando_rua_numero: 'Qual a rua e o número da entrega?',
  aguardando_numero_casa: 'Qual o número da casa?',
  aguardando_referencia: 'Tem algum ponto de referência do endereço?',
  aguardando_pagamento: 'Como prefere pagar?',
  aguardando_tipo_cartao: 'O cartão é de crédito ou débito?',
  aguardando_troco: 'Precisa de troco?',
  aguardando_troco_valor: 'Troco pra quanto?',
  aguardando_nome: 'Qual o seu nome?',
  aguardando_confirmacao: 'Confirma o pedido?',
  aguardando_editar_pedido: 'O que quer fazer com o pedido: adicionar item, remover item ou cancelar?',
  aguardando_remover_item: 'Qual item quer remover?',
  aguardando_repetir_pedido: 'Quer repetir o último pedido?',
  aguardando_confirma_endereco: 'A entrega ainda é no endereço salvo?',
  aguardando_decisao_itens: 'Quer adicionar mais alguma coisa, remover item ou finalizar o pedido?',
  aguardando_mais_itens: 'Escolha uma categoria do cardápio.',
  aguardando_categoria_item: 'Escolha um item desta categoria.',
  aguardando_grupo: 'Escolha uma opção/adicional para o item.',
  aguardando_pizza_tamanho: 'Qual o tamanho da pizza?',
  aguardando_pizza_meio: 'Pizza inteira ou meio a meio?',
  aguardando_pizza_sabor2: 'Qual o segundo sabor da pizza?'
}

function _vozOpcoesDoEstado(tenantId, d) {
  if (d.estado === 'aguardando_ponto_retirada') {
    return _vozPontosRetirada(tenantId).map((p, i) => ({ id: `pr:${i}`, label: p.nome + (p.endereco ? ' — ' + p.endereco : '') }))
  }
  if (d.estado === 'aguardando_grupo') {
    const pend = _vozProximaPendenciaGrupo(d.itens || [])
    if (!pend) return []
    const g = pend.grupo
    const ops = (g.opcoes || []).map(o => ({ id: `op:${o.nome}`, label: o.nome }))
    if (g.tipo === 'checkbox') ops.push({ id: '__concluir', label: 'Concluir / sem adicional' })
    else if (!g.required) ops.push({ id: '__nenhum', label: 'Não quero' })
    return ops
  }
  if (d.estado === 'aguardando_confirmacao') return d.meta?.opcoes || [{ id: 'sim', label: 'Sim' }, { id: 'nao', label: 'Não' }]
  return Array.isArray(d.meta?.opcoes) ? d.meta.opcoes : []
}

// Respostas curtas e diretas o próprio fluxo já entende sem IA (rápido e sem custo)
function _vozRespostaDireta(tenantId, d, msg, opcoes, cfg, audio) {
  const t = String(msg || '').trim()
  if (!t) return true
  if (/^\d{1,2}$/.test(t)) return true
  const curta = t.length <= 30
  switch (d.estado) {
    case 'aguardando_pedido_minimo': return true // já usa a extração de itens
    case 'aguardando_bairro': {
      if (audio) return false
      const fee = cfg?.delivery_fee_config ? jsonParse(cfg.delivery_fee_config) : {}
      try { return !!_vozResolverTaxa(fee, t).resolvido } catch { return false }
    }
    case 'aguardando_rua_numero': return !audio && t.length <= 80 && !/\b(bairro|pix|cart[aã]o|dinheiro|retir|troco|finaliz)/i.test(t)
    case 'aguardando_nome': return !audio && t.split(/\s+/).length <= 4 && !/\b(nome|sou|chamo|pedido)\b/i.test(t)
    case 'aguardando_numero_casa': return t.length <= 40 && (_vozTemNumeroCasa(t) || /^sem n/i.test(t))
    case 'aguardando_referencia': return !audio
    case 'aguardando_troco_valor': return /^\D{0,12}\d+([.,]\d+)?\D{0,12}$/.test(t)
    case 'aguardando_tipo_entrega': if (curta && /\b(entrega|delivery|retirada|retirar|buscar)\b/i.test(t)) return true; break
    case 'aguardando_pagamento': if (curta && /\b(pix|d[eé]bito|cr[eé]dito|cart[aã]o|dinheiro)\b/i.test(t)) return true; break
    case 'aguardando_tipo_cartao': if (curta && /\b(d[eé]bito|cr[eé]dito)\b/i.test(t)) return true; break
    case 'aguardando_troco': case 'aguardando_confirmacao': case 'aguardando_repetir_pedido': case 'aguardando_confirma_endereco':
      if (t.length <= 15 && /^(sim|s|n[aã]o|n|ok|isso|pode|confirmo|confirma|certo|correto)\b/i.test(t)) return true
      break
  }
  return t.length <= 40 && !!_vozResolverEscolha(t, null, opcoes)
}

async function _vozInterpretarRespostaIA(tenantId, d, msg, opcoes) {
  try {
    const apiKey = _resolverOpenAIKey(tenantId)
    if (!apiKey) return null
    const pontos = _vozPontosRetirada(tenantId)
    const sys = [
      'Você interpreta a resposta de um cliente no meio de um pedido de delivery pelo WhatsApp (texto digitado ou áudio transcrito).',
      'Responda APENAS com JSON válido no formato:',
      '{"opcao_id":null,"acao":"responder","remover_itens":[],"adicionar_texto":null,"tipo_pedido":null,"unidade_retirada":null,"bairro":null,"rua_numero":null,"numero_casa":null,"referencia":null,"forma_pagamento":null,"troco_para":null,"sem_troco":false,"nome":null,"confirma":null}',
      'opcao_id: se a mensagem escolhe uma das "opcoes" da pergunta atual (pelo nome, número, posição como "a primeira", sinônimo ou descrição), devolva o "id" EXATO dela; senão null. Nunca invente id.',
      'acao: "atendente" quando quer falar com uma pessoa da loja; "responder" quando responde a pergunta; "adicionar_itens" quando pede produto(s) novo(s) pro pedido; "finalizar" quando diz que é só isso / quer fechar o pedido; "remover_item" quando quer tirar um item; "cancelar" quando quer cancelar o pedido inteiro; "nao_entendi" quando não dá pra saber.',
      'Se a mensagem pede itens E diz pra finalizar, use "adicionar_itens".',
      'Para tirar itens do pedido use "remover_item" e liste em "remover_itens" os nomes EXATOS de "itens_no_pedido" (sem o "1x"). Para trocar um item por outro ("troca o suco por uma coca") use "trocar_item", com o que sai em "remover_itens" e o que entra em "adicionar_texto" (ex: "uma coca").',
      'Se a pergunta é se quer adicionar mais alguma coisa e o cliente diz que não / é só isso, use "finalizar".',
      'Extraia também qualquer informação que o cliente der, mesmo que não tenha sido perguntada: tipo_pedido ("delivery" ou "retirada"), unidade_retirada (texto EXATO de uma das unidades_retirada), bairro, rua_numero (rua e número, sem o bairro), numero_casa (só o número, ou "s/n"), referencia (ponto de referência do endereço; "" se o cliente disse que não tem), forma_pagamento ("dinheiro","pix","credito","debito" ou "cartao" quando não disse qual), troco_para (número) ou sem_troco (true), nome (o nome da pessoa, só se ela disser), confirma (true para sim/confirmo, false para não).',
      'Campos não mencionados ficam null (sem_troco fica false).'
    ].join(' ')
    const user = JSON.stringify({
      pergunta_atual: _VOZ_PERGUNTA_ESTADO[d.estado] || d.estado,
      opcoes: (opcoes || []).slice(0, 40).map(o => ({ id: o.id, texto: o.label })),
      itens_no_pedido: (d.itens || []).map(i => `${i.qty}x ${i.name}`),
      unidades_retirada: pontos.map(p => p.nome + (p.endereco ? ' — ' + p.endereco : '')),
      mensagem_do_cliente: String(msg || '').slice(0, 800)
    })
    const r = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model: 'gpt-4o-mini', temperature: 0, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: sys }, { role: 'user', content: user }] }),
      signal: AbortSignal.timeout(20000)
    })
    const data = await r.json().catch(() => ({}))
    if (!r.ok) { log('❌', '[VOZ] Interpretação erro:', data?.error?.message || r.status); return null }
    return JSON.parse(data?.choices?.[0]?.message?.content || '{}')
  } catch (e) { log('❌', '[VOZ] Falha na interpretação:', e.message); return null }
}

// Devolve { tratado:true } quando já resolveu tudo, ou { msg, msgChoiceId }
// (a resposta "traduzida") pra seguir no fluxo normal da etapa.
async function _vozPreInterpretar(tenantId, phone, inst, d, msg, msgChoiceId, cfg, opts = {}) {
  if (msgChoiceId || !String(msg || '').trim()) return { msg, msgChoiceId }
  if (!d?.estado || !_VOZ_PERGUNTA_ESTADO[d.estado]) return { msg, msgChoiceId }
  const opcoes = _vozOpcoesDoEstado(tenantId, d)
  // Troco dito junto ("dinheiro, troco pra 50" / "não preciso de troco"): guarda já
  if (d.troco === undefined && d.estado !== 'aguardando_troco' && d.estado !== 'aguardando_troco_valor') {
    const mTroco = String(msg).match(/troco\s*(?:pra|para|de)?\s*(?:r\$)?\s*(\d+(?:[.,]\d+)?)/i)
    if (mTroco) d.troco = parseFloat(mTroco[1].replace(',', '.'))
    else if (/\b(sem troco|n[aã]o (?:preciso|precisa) de troco|n[aã]o precisa troco)\b/i.test(String(msg))) d.troco = null
  }
  // "Quer adicionar mais alguma coisa?" → "não" / "só isso" = finalizar
  if (d.estado === 'aguardando_decisao_itens' && opcoes.some(o => o.id === '__finalizar') &&
      /^\s*(n[aã]o|nao|n|s[oó] isso|[eé] s[oó] isso|pode fechar|fecha|finaliza|t[aá] bom assim|s[oó])\b/i.test(String(msg)) &&
      !/\b(mais|tamb[eé]m|adiciona|p[oõ]e|quero)\b/i.test(String(msg))) {
    return { msg, msgChoiceId: '__finalizar' }
  }
  if (_vozRespostaDireta(tenantId, d, msg, opcoes, cfg, opts.audio)) return { msg, msgChoiceId }
  const ia = await _vozInterpretarRespostaIA(tenantId, d, msg, opcoes)
  if (!ia) return { msg, msgChoiceId }
  log('🧠', `[VOZ] Interpretado [${tenantId}] ${phone} (${d.estado}): "${String(msg).slice(0, 60)}" → ${JSON.stringify(ia).slice(0, 220)}`)
  const acao = String(ia.acao || 'responder')

  // Guarda o que o cliente adiantou (sem sobrescrever o que já tinha)
  const forma = ['dinheiro', 'pix', 'credito', 'debito', 'cartao'].includes(ia.forma_pagamento) ? ia.forma_pagamento : null
  if (forma && !d.forma_pagamento && d.estado !== 'aguardando_pagamento' && d.estado !== 'aguardando_tipo_cartao') d.forma_pagamento = forma
  if (['delivery', 'retirada'].includes(ia.tipo_pedido) && !d.tipo_pedido && d.estado !== 'aguardando_tipo_entrega') d.tipo_pedido = ia.tipo_pedido
  if (ia.unidade_retirada && !d.ponto_retirada) d.ponto_retirada = String(ia.unidade_retirada).slice(0, 140)
  if (ia.rua_numero && !d.rua_numero && d.estado !== 'aguardando_rua_numero') d.rua_numero = String(ia.rua_numero).slice(0, 140)
  if (ia.bairro && !d.bairro && d.estado !== 'aguardando_bairro') d.bairro = String(ia.bairro).slice(0, 80)
  if (ia.nome && !d.nome_cliente) d.nome_cliente = String(ia.nome).slice(0, 60)
  if (typeof ia.referencia === 'string' && d.referencia === undefined && d.estado !== 'aguardando_referencia') d.referencia = ia.referencia.slice(0, 140)
  if (d.troco === undefined && d.estado !== 'aguardando_troco' && d.estado !== 'aguardando_troco_valor') {
    if (ia.sem_troco === true) d.troco = null
    else if (parseFloat(ia.troco_para) > 0) d.troco = parseFloat(ia.troco_para)
  }

  const temOp = id => opcoes.some(o => o.id === id)
  const ESTADOS_PROPRIO_CANCELAR = ['aguardando_confirmacao', 'aguardando_editar_pedido']
  if (acao === 'atendente') { await _vozChamarAtendente(tenantId, phone, inst, d, 'cliente pediu no meio do pedido'); return { tratado: true } }

  if (acao === 'cancelar') {
    if (d.estado === 'aguardando_confirmacao') return { msg, msgChoiceId: 'nao' }
    if (d.estado === 'aguardando_editar_pedido' && temOp('cancelar')) return { msg, msgChoiceId: 'cancelar' }
    if (!ESTADOS_PROPRIO_CANCELAR.includes(d.estado)) return { msg: 'cancelar', msgChoiceId: null }
  }

  // Tirar / trocar item (vale inclusive na tela de "Confirma seu pedido?")
  const removerNomes = (Array.isArray(ia.remover_itens) ? ia.remover_itens : []).map(x => _normBairro(String(x || '').replace(/^\d+\s*x\s*/i, ''))).filter(Boolean)
  if ((acao === 'trocar_item' || acao === 'remover_item') && removerNomes.length && d.itens?.length) {
    const restantes = [...d.itens]
    const tirados = []
    for (const x of removerNomes) {
      const idx = restantes.findIndex(it => { const n = _normBairro(it.name); return n === x || n.includes(x) || x.includes(n) })
      if (idx >= 0) { tirados.push(restantes[idx].name); restantes.splice(idx, 1) }
    }
    if (tirados.length) {
      const { meta, estado, ...semMeta } = d
      const novo = { ...semMeta, itens: restantes }
      if (acao === 'trocar_item' && ia.adicionar_texto) {
        let ex = null
        try { ex = await extrairPedidoDeTexto(tenantId, String(ia.adicionar_texto)) } catch (e) {}
        if (ex && (ex.itens.length || ex.pizzas_pendentes?.length)) {
          await sendWA(phone, `Certo, tirei: ${tirados.join(', ')}.`, inst)
          await _vozIniciarConfirmacao(tenantId, phone, inst, { ...ex, tipo_pedido: null, forma_pagamento: null, finalizar: !!novo.addr }, String(ia.adicionar_texto), novo)
          return { tratado: true }
        }
      }
      if (!restantes.length) {
        await sendWA(phone, `Tirei ${tirados.join(', ')} e o pedido ficou vazio. Escolha o que vai querer:`, inst)
        await _vozListarCategorias(tenantId, phone, inst, novo)
        return { tratado: true }
      }
      await sendWA(phone, `Certo, tirei: ${tirados.join(', ')}.`, inst)
      if (novo.addr) await _vozMontarConfirmacaoFinal(tenantId, phone, inst, novo)
      else await _vozOferecerMaisItens(tenantId, phone, inst, novo)
      return { tratado: true }
    }
  }

  if (acao === 'adicionar_itens') {
    let extraido = null
    try { extraido = await extrairPedidoDeTexto(tenantId, msg) } catch (e) {}
    // Já estava no fim (endereço e pagamento resolvidos): volta direto pro resumo
    if (extraido && d.addr) extraido.finalizar = true
    if (extraido?.itens?.length || extraido?.pizzas_pendentes?.length) {
      await _vozIniciarConfirmacao(tenantId, phone, inst, extraido, msg, d)
      return { tratado: true }
    }
  }

  if (acao === 'remover_item') {
    if (temOp('__remover')) return { msg, msgChoiceId: '__remover' }
    if (temOp('remover')) return { msg, msgChoiceId: 'remover' }
    if (d.itens?.length) {
      const { meta, estado, ...semMeta } = d
      await _vozIniciarRemoverItem(tenantId, phone, inst, semMeta)
      return { tratado: true }
    }
  }

  if (acao === 'finalizar') {
    if (temOp('__finalizar')) return { msg, msgChoiceId: '__finalizar' }
    if (d.estado === 'aguardando_confirmacao') return { msg, msgChoiceId: 'sim' }
    const estadosItem = ['aguardando_mais_itens', 'aguardando_categoria_item', 'aguardando_decisao_itens', 'aguardando_editar_pedido', 'aguardando_remover_item']
    if (estadosItem.includes(d.estado) && d.itens?.length) {
      const { meta, estado, ...semMeta } = d
      if (semMeta.addr) await _vozMontarConfirmacaoFinal(tenantId, phone, inst, semMeta)
      else await _vozResolverTipoEEndereco(tenantId, phone, inst, semMeta)
      return { tratado: true }
    }
  }

  // Resposta direta da pergunta atual
  if (ia.opcao_id && temOp(ia.opcao_id)) {
    // Adicional (checkbox) ainda na tela de "Adicionar / Sem adicional": abre a lista
    if (d.estado === 'aguardando_grupo' && String(ia.opcao_id).startsWith('op:')) {
      const pend = _vozProximaPendenciaGrupo(d.itens || [])
      if (pend?.grupo?.tipo === 'checkbox') pend.grupo._listaAberta = true
    }
    return { msg, msgChoiceId: ia.opcao_id }
  }
  switch (d.estado) {
    case 'aguardando_tipo_entrega':
      if (['delivery', 'retirada'].includes(ia.tipo_pedido)) return { msg, msgChoiceId: ia.tipo_pedido }
      break
    case 'aguardando_ponto_retirada': {
      const pontos = _vozPontosRetirada(tenantId)
      const p = ia.unidade_retirada ? _vozCasarPontoRetirada(pontos, ia.unidade_retirada) : null
      if (p) return { msg, msgChoiceId: `pr:${pontos.indexOf(p)}` }
      break
    }
    case 'aguardando_bairro':
      if (ia.rua_numero && !d.rua_numero) d.rua_numero = String(ia.rua_numero).slice(0, 140)
      if (ia.bairro) return { msg: String(ia.bairro), msgChoiceId: null }
      break
    case 'aguardando_rua_numero':
      if (ia.rua_numero) return { msg: String(ia.rua_numero), msgChoiceId: null }
      break
    case 'aguardando_numero_casa': {
      const n = ia.numero_casa || (String(ia.rua_numero || '').match(/\d+[a-zA-Z]?/) || [])[0]
      if (n) return { msg: String(n), msgChoiceId: null }
      break
    }
    case 'aguardando_referencia':
      if (typeof ia.referencia === 'string') return { msg: ia.referencia || 'não', msgChoiceId: null }
      if (ia.confirma === false) return { msg: 'não', msgChoiceId: null }
      break
    case 'aguardando_pagamento':
      if (forma === 'cartao') {
        const { meta, estado, ...semMeta } = d
        await _vozContinuarPagamento(tenantId, phone, inst, { ...semMeta, forma_pagamento: 'cartao' })
        return { tratado: true }
      }
      if (forma) return { msg: forma === 'credito' ? 'crédito' : forma === 'debito' ? 'débito' : forma, msgChoiceId: temOp(forma) ? forma : null }
      break
    case 'aguardando_tipo_cartao':
      if (forma === 'credito' || forma === 'debito') return { msg, msgChoiceId: forma }
      break
    case 'aguardando_troco':
      if (ia.sem_troco === true || ia.confirma === false) return { msg, msgChoiceId: 'nao' }
      if (parseFloat(ia.troco_para) > 0) return { msg: String(parseFloat(ia.troco_para)), msgChoiceId: null }
      if (ia.confirma === true) return { msg, msgChoiceId: 'sim' }
      break
    case 'aguardando_troco_valor':
      if (parseFloat(ia.troco_para) > 0) return { msg: String(parseFloat(ia.troco_para)), msgChoiceId: null }
      if (ia.sem_troco === true) return { msg: '0', msgChoiceId: null }
      break
    case 'aguardando_nome':
      if (ia.nome) return { msg: String(ia.nome), msgChoiceId: null }
      break
    case 'aguardando_confirmacao': case 'aguardando_repetir_pedido': case 'aguardando_confirma_endereco':
      if (ia.confirma === true) return { msg, msgChoiceId: 'sim' }
      if (ia.confirma === false) return { msg, msgChoiceId: 'nao' }
      break
  }
  return { msg, msgChoiceId }
}

async function _vozTratarEstadoPendente(tenantId, phone, inst, vozDraft, msg, msgChoiceId, cfg, opts = {}) {
  // Saídas que valem em qualquer etapa (botões de ajuda/lembrete ou pedido de atendente)
  {
    const t0 = String(msg || '').trim()
    if (msgChoiceId === '__atendente' || (!msgChoiceId && _VOZ_RE_ATENDENTE.test(t0))) {
      await _vozChamarAtendente(tenantId, phone, inst, vozDraft, 'cliente pediu no meio do pedido'); return true
    }
    if (msgChoiceId === '__cardapio') {
      _vozApagarDraft(tenantId, phone)
      await sendWA(phone, `Sem problemas! Aqui está o cardápio, lá você monta o pedido com calma: ${linkCardapioTenant(tenantId)}`, inst)
      return true
    }
    if (msgChoiceId === '__repetir' || msgChoiceId === '__continuar') { await _vozReperguntar(tenantId, phone, inst, vozDraft); return true }
    if (msgChoiceId === '__cancelar_pedido') {
      if (_vozApagarDraft(tenantId, phone)) await sendWA(phone, 'Pedido cancelado. Quando quiser, é só mandar uma mensagem ou um áudio que eu monto de novo.', inst)
      return true
    }
  }
  // Resposta livre (texto/áudio): interpreta antes de seguir na etapa
  try {
    const pre = await _vozPreInterpretar(tenantId, phone, inst, vozDraft, msg, msgChoiceId, cfg, opts)
    if (pre?.tratado) return true
    if (pre) { msg = pre.msg; msgChoiceId = pre.msgChoiceId }
  } catch (e) { log('⚠️', '[VOZ] pré-interpretação falhou:', e.message) }
  const msgNorm = msg.trim().toLowerCase()
  // Comando global de cancelamento — funciona em QUALQUER etapa do pedido já
  // em andamento (escolhendo item, adicional, endereço, pagamento etc.),
  // digitado ou por áudio transcrito: apaga o rascunho inteiro e convida o
  // cliente a começar de novo. Não entra nas telas que já têm seu próprio
  // fluxo de cancelar (confirmação final e "editar pedido"), que de
  // propósito oferecem um passo a mais (editar em vez de cancelar direto)
  // antes de desistir — não queremos pular esse cuidado ali.
  const _estadosComCancelarProprio = ['aguardando_confirmacao', 'aguardando_editar_pedido']
  if (!msgChoiceId && !_estadosComCancelarProprio.includes(vozDraft.estado) && /^(cancela|cancelar)\b/i.test(msgNorm)) {
    if (_vozApagarDraft(tenantId, phone)) {
      await sendWA(phone, 'Pedido cancelado! ✅ Quando quiser começar de novo, é só mandar um áudio contando o que você quer, ou escrever aqui mesmo.', inst)
    }
    return true
  }
  if (vozDraft.estado === 'aguardando_grupo') {
    const pend = _vozProximaPendenciaGrupo(vozDraft.itens)
    if (!pend) { _vozApagarDraft(tenantId, phone); return true }
    const grupo = pend.grupo
    if (grupo.tipo === 'checkbox') {
      const selecionados = grupo._selecionados || []
      const restantes = grupo.opcoes.filter(o => !selecionados.some(s => s.nome === o.nome))
      // Espelha a mesma condição do convite de 2 botões em _vozPerguntarGrupo
      // — enquanto essa tela está de pé, as opções válidas são só essas 2,
      // não a lista inteira de itens (que ainda nem foi mostrada).
      const naGate = !grupo.required && !selecionados.length && !grupo._listaAberta && restantes.length > 3
      const opcoesResp = naGate
        ? [{ id: '__abrir_grupo', label: 'Adicionar' }, { id: '__concluir', label: 'Sem adicional' }]
        : [
            ...restantes.map(o => ({ id: `op:${o.nome}`, label: o.nome })),
            { id: '__concluir', label: selecionados.length ? 'Concluir' : 'Sem adicional' }
          ]
      const escolha = _vozResolverEscolha(msg, msgChoiceId, opcoesResp)
      if (!escolha) {
        await _vozNaoEntendi(tenantId, phone, inst, vozDraft, `Não entendi — toque numa opção pra *${grupo.nome}* ou responda com o número dela.`, inst)
        return true
      }
      if (escolha.id === '__abrir_grupo') {
        const grupoAtualizado = { ...grupo, _listaAberta: true }
        const itensAtualizados = vozDraft.itens.map((it, idx) => idx !== pend.itemIndex ? it : {
          ...it, gruposFaltando: [grupoAtualizado, ...it.gruposFaltando.slice(1)]
        })
        await _vozPerguntarGrupo(tenantId, phone, inst, { ...vozDraft, itens: itensAtualizados }, itensAtualizados[pend.itemIndex], grupoAtualizado)
        return true
      }
      if (escolha.id === '__concluir') {
        const itensAtualizados = vozDraft.itens.map((it, idx) => idx !== pend.itemIndex ? it : {
          ...it,
          gruposFaltando: it.gruposFaltando.slice(1),
          gruposResolvidos: [...(it.gruposResolvidos || []), { nome: grupo.nome, escolhas: selecionados }]
        })
        await _vozProcessarGruposPendentes(tenantId, phone, inst, { ...vozDraft, itens: itensAtualizados })
      } else {
        const opDef = grupo.opcoes.find(o => o.nome === escolha.id.slice(3))
        const jaTem = selecionados.find(s => s.nome === opDef.nome)
        const novosSelecionados = jaTem
          ? selecionados.map(s => s.nome === opDef.nome ? { ...s, qty: s.qty + 1 } : s)
          : [...selecionados, { nome: opDef.nome, preco: opDef.preco, qty: 1 }]
        const grupoAtualizado = { ...grupo, _selecionados: novosSelecionados }
        const itensAtualizados = vozDraft.itens.map((it, idx) => idx !== pend.itemIndex ? it : {
          ...it, gruposFaltando: [grupoAtualizado, ...it.gruposFaltando.slice(1)]
        })
        await _vozPerguntarGrupo(tenantId, phone, inst, { ...vozDraft, itens: itensAtualizados }, itensAtualizados[pend.itemIndex], grupoAtualizado)
      }
      return true
    }
    // radio — 1 escolha só, com "Não quero" quando o grupo não é obrigatório
    const opcoesResp = [
      ...grupo.opcoes.map(o => ({ id: `op:${o.nome}`, label: o.nome })),
      ...(grupo.required ? [] : [{ id: '__nenhum', label: 'Não quero' }])
    ]
    const escolha = _vozResolverEscolha(msg, msgChoiceId, opcoesResp)
    if (!escolha) {
      const opcoesTxt = grupo.opcoes.map(o => o.nome).join(', ')
      await _vozNaoEntendi(tenantId, phone, inst, vozDraft, `Não entendi. Opções pra *${grupo.nome}*: ${opcoesTxt}${grupo.required ? '' : ' (ou "não quero")'}`, inst)
      return true
    }
    const escolhas = escolha.id === '__nenhum' ? [] : (() => {
      const o = grupo.opcoes.find(x => x.nome === escolha.id.slice(3))
      return o ? [{ nome: o.nome, preco: o.preco, qty: 1 }] : []
    })()
    const itensAtualizados = vozDraft.itens.map((it, idx) => idx !== pend.itemIndex ? it : {
      ...it,
      gruposFaltando: it.gruposFaltando.slice(1),
      gruposResolvidos: [...(it.gruposResolvidos || []), { nome: grupo.nome, escolhas }]
    })
    await _vozProcessarGruposPendentes(tenantId, phone, inst, { ...vozDraft, itens: itensAtualizados })
    return true
  }
  // ── Catálogo interativo (WuzAPI): categorias → itens/sabores → pizza ──
  if (vozDraft.estado === 'aguardando_mais_itens') {
    const escolha = _vozResolverEscolha(msg, msgChoiceId, vozDraft.meta?.opcoes || [])
    if (!escolha) {
      await _vozNaoEntendi(tenantId, phone, inst, vozDraft, 'Não entendi — toque numa opção da lista ou responda com o número dela.', inst)
      return true
    }
    // IMPORTANTE: também descarta o "estado" antigo aqui (não só "meta") —
    // sem isso, a função chamada a seguir salva o rascunho com {estado:'X',
    // ...draftSemMeta}, e como o spread vem DEPOIS do literal, um estado
    // antigo sobrevivendo em draftSemMeta sobrescreveria o novo por engano,
    // e a próxima resposta do cliente seria lida pelo handler errado.
    const { meta, estado: _estadoAntigo, ...draftSemMeta } = vozDraft
    if (escolha.id === '__voltar') {
      // Volta pra tela de decisão (2 botões: Adicionar item / Finalizar pedido)
      await _vozOferecerMaisItens(tenantId, phone, inst, draftSemMeta)
    } else if (escolha.id.startsWith('cat:')) {
      await _vozListarItensCategoria(tenantId, phone, inst, draftSemMeta, escolha.id.slice(4))
    }
    return true
  }
  // ── Decisão: adicionar mais um item ou finalizar o pedido ──
  if (vozDraft.estado === 'aguardando_decisao_itens') {
    const escolha = _vozResolverEscolha(msg, msgChoiceId, vozDraft.meta?.opcoes || [])
    if (!escolha) {
      await _vozNaoEntendi(tenantId, phone, inst, vozDraft, 'Não entendi — toque numa opção da lista ou responda com o número dela.', inst)
      return true
    }
    const { meta, estado: _estadoAntigo, ...draftSemMeta } = vozDraft
    if (escolha.id === '__adicionar') {
      await _vozListarCategorias(tenantId, phone, inst, draftSemMeta)
    } else if (escolha.id === '__remover') {
      await _vozIniciarRemoverItem(tenantId, phone, inst, draftSemMeta)
    } else if (escolha.id === '__finalizar') {
      if (!draftSemMeta.itens?.length) {
        await sendWA(phone, 'Você ainda não escolheu nenhum item — toque em "Adicionar item" pra começar.', inst)
        return true
      }
      // "addr" só existe se tipo/endereço/pagamento JÁ tinham sido
      // resolvidos antes (ex: cliente clicou "Não" na confirmação e
      // depois "Adicionar item") — nesse caso não repete essas perguntas,
      // só volta direto pro resumo final com os itens atualizados.
      if (draftSemMeta.addr) {
        await _vozMontarConfirmacaoFinal(tenantId, phone, inst, draftSemMeta)
      } else {
        await _vozResolverTipoEEndereco(tenantId, phone, inst, draftSemMeta)
      }
    }
    return true
  }
  if (vozDraft.estado === 'aguardando_categoria_item') {
    const escolha = _vozResolverEscolha(msg, msgChoiceId, vozDraft.meta?.opcoes || [])
    if (!escolha) {
      await _vozNaoEntendi(tenantId, phone, inst, vozDraft, 'Não entendi — toque numa opção da lista ou responda com o número dela.', inst)
      return true
    }
    const { meta, estado: _estadoAntigo, ...draftSemMeta } = vozDraft
    if (escolha.id === '__voltar') {
      await _vozOferecerMaisItens(tenantId, phone, inst, draftSemMeta)
    } else if (escolha.id.startsWith('item:')) {
      const item = _vozItemPorId(tenantId, escolha.id.slice(5))
      if (!item) { await _vozOferecerMaisItens(tenantId, phone, inst, draftSemMeta); return true }
      if (meta?.ehPizza || _vozEhPizza(item)) {
        await _vozPizzaPerguntarTamanho(tenantId, phone, inst, draftSemMeta, item)
      } else {
        await _vozAdicionarItemComum(tenantId, phone, inst, draftSemMeta, item)
      }
    }
    return true
  }
  if (vozDraft.estado === 'aguardando_pizza_tamanho') {
    const escolha = _vozResolverEscolha(msg, msgChoiceId, vozDraft.meta?.opcoes || [])
    if (!escolha) {
      await _vozNaoEntendi(tenantId, phone, inst, vozDraft, 'Não entendi o tamanho — toque numa opção ou responda com o número dela.', inst)
      return true
    }
    const { meta, estado: _estadoAntigo, ...draftSemMeta } = vozDraft
    await _vozPizzaProximoPassoAposTamanho(tenantId, phone, inst, draftSemMeta, {
      item1Id: meta.item1Id, sizeKey: escolha.id.slice(4), item2Id: meta.item2Id,
      meioDecidido: meta.meioDecidido, aguardaSabor2: meta.aguardaSabor2, soObrigatorios: meta.soObrigatorios, qty: meta.qty, escolhasIA: meta.escolhasIA
    })
    return true
  }
  if (vozDraft.estado === 'aguardando_pizza_meio') {
    const escolha = _vozResolverEscolha(msg, msgChoiceId, vozDraft.meta?.opcoes || [])
    if (!escolha) {
      await _vozNaoEntendi(tenantId, phone, inst, vozDraft, 'Não entendi — a pizza vai ser inteira de um sabor só, ou meio a meio?', inst)
      return true
    }
    const { meta, estado: _estadoAntigo, ...draftSemMeta } = vozDraft
    if (escolha.id === 'meio') {
      await _vozPizzaListarSegundoSabor(tenantId, phone, inst, draftSemMeta, { item1Id: meta.item1Id, sizeKey: meta.sizeKey, soObrigatorios: meta.soObrigatorios, qty: meta.qty, escolhasIA: meta.escolhasIA })
    } else {
      await _vozPizzaFinalizarItem(tenantId, phone, inst, draftSemMeta, { item1Id: meta.item1Id, sizeKey: meta.sizeKey, item2Id: null, soObrigatorios: meta.soObrigatorios, qty: meta.qty, escolhasIA: meta.escolhasIA })
    }
    return true
  }
  if (vozDraft.estado === 'aguardando_pizza_sabor2') {
    const escolha = _vozResolverEscolha(msg, msgChoiceId, vozDraft.meta?.opcoes || [])
    if (!escolha || !escolha.id.startsWith('item:')) {
      await _vozNaoEntendi(tenantId, phone, inst, vozDraft, 'Não entendi — toque no sabor do outro lado da pizza, ou responda com o número dele.', inst)
      return true
    }
    const { meta, estado: _estadoAntigo, ...draftSemMeta } = vozDraft
    await _vozPizzaFinalizarItem(tenantId, phone, inst, draftSemMeta, { item1Id: meta.item1Id, sizeKey: meta.sizeKey, item2Id: escolha.id.slice(5), soObrigatorios: meta.soObrigatorios, qty: meta.qty, escolhasIA: meta.escolhasIA })
    return true
  }
  if (vozDraft.estado === 'aguardando_tipo_entrega') {
    let tipo = null
    if (/\bentrega\b|\bdelivery\b/i.test(msgNorm)) tipo = 'delivery'
    else if (/\bretirad|\bretirar\b|\bbuscar\b/i.test(msgNorm)) tipo = 'retirada'
    const escolha = !tipo ? _vozResolverEscolha(msg, msgChoiceId, vozDraft.meta?.opcoes || []) : null
    if (escolha?.id === 'delivery' || escolha?.id === 'retirada') tipo = escolha.id
    if (!tipo) {
      await _vozNaoEntendi(tenantId, phone, inst, vozDraft, 'Não entendi — toque numa opção ou responda *entrega* ou *retirada*.', inst)
      return true
    }
    const { meta, estado: _estadoAntigo, ...draftSemMeta } = vozDraft
    await _vozResolverTipoEEndereco(tenantId, phone, inst, { ...draftSemMeta, tipo_pedido: tipo })
    return true
  }
  if (vozDraft.estado === 'aguardando_ponto_retirada') {
    const pontos = _vozPontosRetirada(tenantId)
    let ponto = null
    if (msgChoiceId && /^pr:\d+$/.test(msgChoiceId)) ponto = pontos[parseInt(msgChoiceId.slice(3), 10)] || null
    if (!ponto) ponto = _vozCasarPontoRetirada(pontos, msg)
    if (!ponto) {
      const nomes = pontos.map((p, i) => `${i + 1}. ${p.nome}`).join('\n')
      await _vozNaoEntendi(tenantId, phone, inst, vozDraft, `Não entendi em qual unidade — pode tocar numa opção ou dizer o nome dela?\n${nomes}`, inst)
      return true
    }
    const addr = ['Retirada', ponto.endereco || ponto.nome].filter(Boolean).join(' — ')
    const { meta, estado: _estadoAntigo, ...draftSemMeta } = vozDraft
    await _vozContinuarPagamento(tenantId, phone, inst, { ...draftSemMeta, addr, taxa: 0 })
    return true
  }
  // Cliente respondendo se quer repetir o último pedido (ver
  // _vozOferecerRepetirPedido) — sim entra com os itens já prontos no
  // catálogo (que já pergunta, via botão "Finalizar pedido" x categoria,
  // se quer adicionar mais alguma coisa); não abre o catálogo do zero.
  if (vozDraft.estado === 'aguardando_repetir_pedido') {
    const { meta, estado: _estadoAntigo, ...draftSemMeta } = vozDraft
    const escolha = _vozResolverEscolha(msg, msgChoiceId, meta?.opcoes || [])
    if (escolha?.id === 'sim') {
      await _vozOferecerMaisItens(tenantId, phone, inst, { ...draftSemMeta, itens: meta?.itensRepetir || [] })
      return true
    }
    if (escolha?.id === 'nao') {
      await _vozOferecerMaisItens(tenantId, phone, inst, { ...draftSemMeta, itens: [] })
      return true
    }
    await _vozNaoEntendi(tenantId, phone, inst, vozDraft, 'Não entendi — toque numa opção ou responda *sim* ou *não*.', inst)
    return true
  }
  // Endereço salvo de um pedido anterior — cliente confirmando (sim/não)
  // se ainda mora lá (ver _vozResolverTipoEEndereco).
  if (vozDraft.estado === 'aguardando_confirma_endereco') {
    const { meta, estado: _estadoAntigo, ...draftSemMeta } = vozDraft
    const escolha = _vozResolverEscolha(msg, msgChoiceId, meta?.opcoes || [])
    if (escolha?.id === 'sim') {
      const feeConfig = cfg.delivery_fee_config ? jsonParse(cfg.delivery_fee_config) : {}
      const resTaxa = _vozResolverTaxa(feeConfig, meta.bairroSalvo)
      if (resTaxa.suportado && resTaxa.resolvido) {
        await _vozContinuarPagamento(tenantId, phone, inst, { ...draftSemMeta, addr: meta.addrSalvo, bairro_nome: meta.bairroSalvo, taxa: resTaxa.taxa })
      } else {
        _vozSalvarDraft(tenantId, phone, { estado: 'aguardando_bairro', ...draftSemMeta, tipo_pedido: 'delivery' })
        await sendWA(phone, 'Não consegui confirmar a taxa desse endereço salvo — pode me dizer o bairro de novo?', inst)
      }
      return true
    }
    if (escolha?.id === 'nao') {
      await _vozPerguntarBairro(tenantId, phone, inst, { ...draftSemMeta, tipo_pedido: 'delivery' }, 'Sem problemas! Pra qual bairro é a entrega?')
      return true
    }
    await _vozNaoEntendi(tenantId, phone, inst, vozDraft, 'Não entendi — toque numa opção ou responda *sim* ou *não*.', inst)
    return true
  }
  if (vozDraft.estado === 'aguardando_bairro') {
    if (msgChoiceId && /^bairro:\d+$/.test(msgChoiceId)) {
      const o = (vozDraft.meta?.opcoes || []).find(x => x.id === msgChoiceId)
      if (o) msg = o.label
    }
    const feeConfig = cfg.delivery_fee_config ? jsonParse(cfg.delivery_fee_config) : {}
    const resTaxa = _vozResolverTaxa(feeConfig, msg.trim())
    const { meta, estado: _estadoAntigo, ...draftSemMeta } = vozDraft
    if (resTaxa.suportado && resTaxa.resolvido) {
      await _vozPedirRuaNumero(tenantId, phone, inst, { ...draftSemMeta, bairroLabel: resTaxa.addrLabel, taxa: resTaxa.taxa })
    } else {
      const sugestoesTxt = resTaxa.sugestoes?.length ? ` Você quis dizer: ${resTaxa.sugestoes.join(', ')}?` : ''
      await _vozNaoEntendi(tenantId, phone, inst, vozDraft, `Não encontrei esse bairro na nossa área de entrega.${sugestoesTxt} Pode confirmar o nome do bairro?`, inst)
    }
    return true
  }
  // Depois do bairro, pede rua e número pra fechar o endereço completo
  // (usado no pedido e na impressão pro gestor, igual ao cardápio normal).
  if (vozDraft.estado === 'aguardando_rua_numero') {
    const ruaNumero = msg.trim().slice(0, 140)
    if (!ruaNumero || ruaNumero.length < 4) {
      await _vozNaoEntendi(tenantId, phone, inst, vozDraft, 'Não peguei direito — pode escrever a rua e o número da entrega? (ex: "Rua das Flores, 123")', inst)
      return true
    }
    const { meta, estado: _estadoAntigo, ...draftSemMeta } = vozDraft
    await _vozPedirRuaNumero(tenantId, phone, inst, { ...draftSemMeta, rua_numero: ruaNumero })
    return true
  }
  // Faltou o número da casa
  if (vozDraft.estado === 'aguardando_numero_casa') {
    const t = msgChoiceId === 'sn' ? 'sem número' : msg.trim()
    if (!t || !_vozTemNumeroCasa(t)) {
      await _vozNaoEntendi(tenantId, phone, inst, vozDraft, 'Não peguei o número — pode mandar só o número da casa? (ou "sem número")', inst)
      return true
    }
    const numero = /\b(s\/?n|sem n[uú]mero|sem numero)\b/i.test(t) ? 's/n' : (t.match(/\d+[a-zA-Z]?/) || [t])[0]
    const { meta, estado: _estadoAntigo, ...draftSemMeta } = vozDraft
    const resto = t.replace(/^\D*\d+[a-zA-Z]?\s*[,.-]?\s*/, '').trim() // "123, perto do mercado" → referência junto
    const novo = { ...draftSemMeta, rua_numero: `${draftSemMeta.rua_numero}, ${numero}` }
    if (resto && _vozTemReferencia(resto) && novo.referencia === undefined) novo.referencia = resto.slice(0, 140)
    await _vozPedirRuaNumero(tenantId, phone, inst, novo)
    return true
  }
  // Ponto de referência (opcional — "não" segue sem)
  if (vozDraft.estado === 'aguardando_referencia') {
    const t = msg.trim()
    const semRef = msgChoiceId === 'sem_ref' || !t || /^(n[aã]o|nao|n|sem|nenhum|nada|n[aã]o tem)\b/i.test(t)
    const { meta, estado: _estadoAntigo, ...draftSemMeta } = vozDraft
    await _vozPedirRuaNumero(tenantId, phone, inst, { ...draftSemMeta, referencia: semRef ? '' : t.slice(0, 140) })
    return true
  }
  // Pedido abaixo do mínimo pra entrega — o cliente disse o que mais
  // quer adicionar (texto livre), extrai os itens novos e junta com os
  // que já estavam no rascunho, depois refaz a checagem do mínimo.
  if (vozDraft.estado === 'aguardando_pedido_minimo') {
    const { meta, estado: _estadoAntigo, ...draftSemMeta } = vozDraft
    let extraido = null
    try { extraido = await extrairPedidoDeTexto(tenantId, msg) } catch (e) { log('❌', '[VOZ] Falha ao extrair item extra:', e.message) }
    const novosItens = extraido?.itens?.length ? extraido.itens : []
    if (!novosItens.length) {
      await _vozNaoEntendi(tenantId, phone, inst, vozDraft, 'Não consegui identificar um item novo nessa mensagem — pode dizer o que mais você quer adicionar? (ex: "mais uma coca-cola")', inst)
      return true
    }
    if (extraido.nao_entendido) {
      await sendWA(phone, `⚠️ ${extraido.nao_entendido}`, inst)
    }
    await _vozProcessarGruposPendentes(tenantId, phone, inst, {
      ...draftSemMeta,
      itens: [...(draftSemMeta.itens || []), ...novosItens]
    })
    return true
  }
  if (vozDraft.estado === 'aguardando_pagamento') {
    const { meta, estado: _estadoAntigo, ...draftSemMeta } = vozDraft
    const escolha = _vozResolverEscolha(msg, msgChoiceId, meta?.opcoes || [])
    let forma = escolha?.id
    if (!forma) {
      // Fallback pra quem digitar livre sem tocar no botão/lista.
      if (/\bpix\b/i.test(msgNorm)) forma = 'pix'
      else if (/\bd[eé]bito\b/i.test(msgNorm)) forma = 'debito'
      else if (/\bcr[eé]dito\b|\bcart[aã]o\b/i.test(msgNorm)) forma = 'credito'
      else if (/\b(dinheiro|especie|espécie|cash)\b/i.test(msgNorm)) forma = 'dinheiro'
    }
    if (!forma || !['dinheiro', 'credito', 'debito', 'pix'].includes(forma)) {
      await _vozNaoEntendi(tenantId, phone, inst, vozDraft, 'Não entendi — toque numa opção ou responda *dinheiro*, *crédito*, *débito* ou *pix*.', inst)
      return true
    }
    await _vozContinuarPagamento(tenantId, phone, inst, { ...draftSemMeta, forma_pagamento: forma })
    return true
  }
  if (vozDraft.estado === 'aguardando_tipo_cartao') {
    const { meta, estado: _estadoAntigo, ...draftSemMeta } = vozDraft
    const escolha = _vozResolverEscolha(msg, msgChoiceId, meta?.opcoes || [])
    let forma = escolha?.id
    if (!forma) {
      if (/\bd[eé]bito\b/i.test(msgNorm)) forma = 'debito'
      else if (/\bcr[eé]dito\b/i.test(msgNorm)) forma = 'credito'
    }
    if (!forma) {
      await _vozNaoEntendi(tenantId, phone, inst, vozDraft, 'Não entendi — toque numa opção ou responda *crédito* ou *débito*.', inst)
      return true
    }
    await _vozContinuarPagamento(tenantId, phone, inst, { ...draftSemMeta, forma_pagamento: forma })
    return true
  }
  if (vozDraft.estado === 'aguardando_troco') {
    const { meta, estado: _estadoAntigo, ...draftSemMeta } = vozDraft
    const escolha = _vozResolverEscolha(msg, msgChoiceId, meta?.opcoes || [])
    if (escolha?.id === 'nao' || /^n[aã]o\b|^nao\b|sem troco/i.test(msgNorm)) {
      await _vozMontarConfirmacaoFinal(tenantId, phone, inst, { ...draftSemMeta, troco: null })
      return true
    }
    if (escolha?.id && /^v:\d+$/.test(escolha.id)) {
      await _vozMontarConfirmacaoFinal(tenantId, phone, inst, { ...draftSemMeta, troco: parseFloat(escolha.id.slice(2)) })
      return true
    }
    if (escolha?.id === 'sim' || (!escolha && /^(sim|s|preciso|quero)\b/i.test(msgNorm) && !/\d/.test(msgNorm))) {
      _vozSalvarDraft(tenantId, phone, { estado: 'aguardando_troco_valor', ...draftSemMeta })
      await sendWA(phone, 'Troco pra quanto? (ex: "50")', inst)
      return true
    }
    // Fallback pra quem já manda o valor direto sem tocar no botão (ex: "pra 50 reais")
    const valorMatch = msg.match(/(\d+[.,]?\d*)/)
    if (valorMatch) {
      await _vozMontarConfirmacaoFinal(tenantId, phone, inst, { ...draftSemMeta, troco: parseFloat(valorMatch[1].replace(',', '.')) })
      return true
    }
    await _vozNaoEntendi(tenantId, phone, inst, vozDraft, 'Não entendi — toque numa opção ou responda *sim* ou *não*.', inst)
    return true
  }
  if (vozDraft.estado === 'aguardando_troco_valor') {
    const { meta, estado: _estadoAntigo, ...draftSemMeta } = vozDraft
    const valorMatch = msg.match(/(\d+[.,]?\d*)/)
    const troco = valorMatch ? parseFloat(valorMatch[1].replace(',', '.')) : -1
    await _vozMontarConfirmacaoFinal(tenantId, phone, inst, { ...draftSemMeta, troco })
    return true
  }
  if (vozDraft.estado === 'aguardando_nome') {
    const nomeDigitado = msg.trim().slice(0, 60)
    if (!nomeDigitado || nomeDigitado.length < 2) {
      await _vozNaoEntendi(tenantId, phone, inst, vozDraft, 'Não peguei seu nome — pode escrever de novo?', inst)
      return true
    }
    if (!(await _vozRevalidarAntesDeCriar(tenantId, phone, inst, vozDraft))) return true
    if (_vozApagarDraft(tenantId, phone)) {
      await _vozCriarPedido(tenantId, phone, inst, vozDraft, nomeDigitado)
    }
    return true
  }
  if (vozDraft.estado === 'aguardando_confirmacao') {
    const { meta, estado: _estadoAntigo, ...draftSemMeta } = vozDraft
    // Fallback pros regexes antigos cobre quem digita "sim"/"não" direto
    // sem tocar no botão (ex: reenvio antigo, ou cliente digitando mesmo).
    const _simRegex = /^(sim|s|confirmo|confirma|isso|ok|pode|correto|certo)\b/i
    const _naoRegex = /^(n[aã]o|nao|n|cancela|cancelar|errado)\b/i
    const escolha = _vozResolverEscolha(msg, msgChoiceId, meta?.opcoes || [{ id: 'sim', label: 'Sim' }, { id: 'nao', label: 'Não' }])
    const ehSim = escolha?.id === 'sim' || (!escolha && _simRegex.test(msgNorm))
    const ehNao = escolha?.id === 'nao' || (!escolha && _naoRegex.test(msgNorm))
    if (ehSim) {
      // Entre o começo e o "sim" a loja pode ter fechado ou um item esgotado
      if (!(await _vozRevalidarAntesDeCriar(tenantId, phone, inst, vozDraft))) return true
      // IMPORTANTE: NÃO usa mais o "pushName" (nome que o cliente colocou
      // no perfil do próprio WhatsApp, às vezes um apelido/emoji/nome de
      // grupo) — só usa um nome que o PRÓPRIO cliente já confirmou aqui
      // antes (gravado em customers.name por um pedido anterior). Assim,
      // na primeira vez ele é sempre perguntado, e nas próximas nunca
      // mais, porque já tem o nome real salvo.
      const _custNomeRow = db.prepare(`SELECT name FROM customers WHERE tenant_id=? AND ${phoneLookupSql('phone')} ORDER BY id DESC LIMIT 1`).get(tenantId, ...phoneLookupArgs(phone))
      const nomeCli = (_custNomeRow?.name && _custNomeRow.name !== 'Cliente') ? _custNomeRow.name : (draftSemMeta.nome_cliente || null)
      if (!nomeCli) {
        // Primeira vez desse telefone (ou só tem o placeholder genérico
        // "Cliente") — pergunta o nome, em vez de criar o pedido com
        // "Cliente WhatsApp" genérico no kanban do gestor.
        _vozSalvarDraft(tenantId, phone, { ...draftSemMeta, estado: 'aguardando_nome' })
        await sendWA(phone, 'Qual seu nome, por favor?', inst)
      } else if (_vozApagarDraft(tenantId, phone)) {
        // Só segue se REALMENTE apagou agora — protege contra mensagem "sim"
        // duplicada (reenvio de rede do WhatsApp) criar o pedido 2x.
        await _vozCriarPedido(tenantId, phone, inst, vozDraft, nomeCli)
      }
    } else if (ehNao) {
      // Em vez de cancelar direto, oferece editar o pedido (adicionar ou
      // remover item) antes de desistir de vez.
      const opcoesEdit = [
        { id: 'adicionar', label: 'Adicionar item' },
        { id: 'remover', label: 'Remover item' },
        { id: 'cancelar', label: 'Cancelar pedido' }
      ]
      _vozSalvarDraft(tenantId, phone, { estado: 'aguardando_editar_pedido', ...draftSemMeta, meta: { opcoes: opcoesEdit } })
      await _vozEnviarOpcoes(phone, inst, {
        titulo: 'Editar pedido',
        texto: 'Sem problemas! O que você quer fazer?',
        buttonText: 'Escolher',
        rows: opcoesEdit.map(o => ({ id: o.id, title: o.label }))
      })
    } else {
      await _vozNaoEntendi(tenantId, phone, inst, vozDraft, 'Não entendi — toque numa opção ou responda *sim* ou *não*.', inst)
    }
    return true
  }
  if (vozDraft.estado === 'aguardando_editar_pedido') {
    const { meta, estado: _estadoAntigo, ...draftSemMeta } = vozDraft
    const escolha = _vozResolverEscolha(msg, msgChoiceId, meta?.opcoes || [])
    if (escolha?.id === 'adicionar') {
      await _vozOferecerMaisItens(tenantId, phone, inst, draftSemMeta)
      return true
    }
    if (escolha?.id === 'remover') {
      await _vozIniciarRemoverItem(tenantId, phone, inst, draftSemMeta)
      return true
    }
    if (escolha?.id === 'cancelar') {
      if (_vozApagarDraft(tenantId, phone)) {
        await sendWA(phone, 'Pedido cancelado. Se quiser, mande outro áudio ou fale com a loja.', inst)
      }
      return true
    }
    await _vozNaoEntendi(tenantId, phone, inst, vozDraft, 'Não entendi — toque numa opção da lista.', inst)
    return true
  }
  if (vozDraft.estado === 'aguardando_remover_item') {
    const { meta, estado: _estadoAntigo, ...draftSemMeta } = vozDraft
    const escolha = _vozResolverEscolha(msg, msgChoiceId, meta?.opcoes || [])
    if (!escolha) {
      await _vozNaoEntendi(tenantId, phone, inst, vozDraft, 'Não entendi — toque numa opção da lista ou responda com o número dela.', inst)
      return true
    }
    if (escolha.id === '__voltar') {
      await _vozVoltarAposRemover(tenantId, phone, inst, draftSemMeta)
      return true
    }
    const idx = parseInt(escolha.id.slice(3))
    const itensNovos = (draftSemMeta.itens || []).filter((_, i) => i !== idx)
    if (!itensNovos.length) {
      if (_vozApagarDraft(tenantId, phone)) {
        await sendWA(phone, 'Seu pedido ficou sem nenhum item — pedido cancelado. Se quiser, mande outro áudio ou fale com a loja.', inst)
      }
      return true
    }
    await _vozVoltarAposRemover(tenantId, phone, inst, { ...draftSemMeta, itens: itensNovos })
    return true
  }
  return false
}

// Estados do catálogo interativo onde um áudio deve tentar reconhecer um
// ITEM NOVO (ver _vozIniciarConfirmacao/_vozCasarPizzaPorNome) em vez de só
// responder a pergunta pendente — porque nesses estados é mais natural o
// cliente falar o nome de um produto do que repetir a opção exibida.
// "aguardando_grupo" (escolher/recusar um adicional) FICA DE FORA desse
// grupo de propósito — nesse estado, o cliente falando o nome do adicional
// por áudio (ex: "quero um adicional de queijo") já é resolvido certinho
// por _vozTratarEstadoPendente, que casa o texto contra as opções REAIS do
// grupo (e avisa quando o adicional pedido não existe entre as opções,
// listando as que existem) — não precisa (nem faz sentido) tentar reconhecer
// um item novo aqui.
const _VOZ_ESTADOS_ITEM = ['aguardando_mais_itens', 'aguardando_categoria_item', 'aguardando_pizza_tamanho', 'aguardando_pizza_meio', 'aguardando_pizza_sabor2']

// ── Mensagem repetida do cliente ─────────────────────────────────────
// A mesma mensagem do WhatsApp às vezes chega DUAS vezes (a WuzAPI reenviando,
// ou o número ligado na conexão antiga e na nova ao mesmo tempo). O robô de
// pedidos é uma conversa em etapas: a cópia era tratada já na etapa seguinte
// e respondia "Não entendi", bagunçando o pedido. Cada mensagem tem um código
// único do WhatsApp — o mesmo código só é atendido uma vez (guardado 30 min).
const _iaMsgVistas = new Map()
function _iaMsgJaVista(tenantId, msgId, origem) {
  const k = tenantId + ':' + msgId
  const agora = Date.now()
  const antes = _iaMsgVistas.get(k)
  if (antes && agora - antes.t < 30 * 60 * 1000) {
    log('🔁', `[IA] Mensagem repetida ignorada ${msgId} [${tenantId}] — chegou por ${origem}, a primeira veio por ${antes.origem}`)
    return true
  }
  _iaMsgVistas.set(k, { t: agora, origem })
  if (_iaMsgVistas.size > 5000) {
    for (const [kk, v] of _iaMsgVistas) if (agora - v.t > 30 * 60 * 1000) _iaMsgVistas.delete(kk)
  }
  return false
}

// Número central que avisa os gestores de pedido agendado (escolhido no admin).
// Guardado em cache por 1 min para não ler o banco a cada mensagem.
let _numAvisoAgendCache = { t: 0, num: '' }
function _ehNumeroAvisoAgendamento(jidOuFone) {
  try {
    if (Date.now() - _numAvisoAgendCache.t > 60 * 1000) {
      const c = db.prepare("SELECT ia_config FROM store_config WHERE tenant_id='_global'").get()
      const g = c?.ia_config ? JSON.parse(c.ia_config) : {}
      _numAvisoAgendCache = { t: Date.now(), num: String(g?.aviso_agend_wuz?.numero || '').replace(/\D/g, '') }
    }
    const central = _numAvisoAgendCache.num
    if (!central) return false
    const d = String(jidOuFone || '').split('@')[0].split(':')[0].replace(/\D/g, '')
    if (!d) return false
    // compara DDI+DDD e os últimos 8 dígitos (ignora o 9 a mais/a menos)
    return d.slice(0, 4) === central.slice(0, 4) && d.slice(-8) === central.slice(-8)
  } catch { return false }
}

const _MSG_SEM_TEXTO = '[mensagem sem texto]'
function _roboPedidoRecente(tenantId, phone) {
  if (!phone) return false
  try { return !!db.prepare(`SELECT 1 FROM orders WHERE tenant_id=? AND ${phoneLookupSql('phone')} AND created_at >= datetime('now','-3 hours') LIMIT 1`).get(tenantId, ...phoneLookupArgs(phone)) } catch (e) { return false }
}

async function handleIAWebhook(req, res) {
  const body = req._parsedBody !== undefined ? req._parsedBody : await readBody(req)
  const upath = new URL(req.url,`http://x`).pathname
  let tenantId = null
  if (upath.startsWith('/webhook/whatsapp')) tenantId = upath.split('/')[3]||null
  else { const slug=upath.split('/')[2]||null; if(slug){const row=db.prepare("SELECT id FROM tenants WHERE slug=? OR id=?").get(slug,slug);tenantId=row?.id||null} }
  tenantId = tenantId||req.headers['x-tenant-id']||null
  try {
    // _waTextFrom também cobre resposta de lista/botão (title/selectedDisplayText),
    // não só texto puro — sem isso, um toque numa lista/botão do catálogo
    // interativo (aguardando_mais_itens etc.) chegava aqui como msg vazio e
    // era descartado logo no "if (!msg||!from)" abaixo.
    if (body?.data?.message) body.data.message = _waDesembrulhar(body.data.message)
    let msg      = _waTextFrom(body?.data?.message)
    const nomeCli = body?.data?.pushName || ''
    const msgChoiceId = _waChoiceFrom(body?.data?.message)
    const data   = body?.data || {}
    const from   = [data?.key?.remoteJid, data?.key?.remoteJidAlt, data?.key?.participant, data?.key?.participantAlt, data?.participant, data?.sender].find(j => phoneUtils.cleanWhatsappJid(j)) || data?.key?.remoteJid || ''
    const fromMe = body?.data?.key?.fromMe||false
    const msgId  = body?.data?.key?.id || null  // usado pra marcar como lida (visto azul)
    // Mensagem vinda do número central de avisos (pedido agendado): é aviso
    // da plataforma para o gestor, o robô da loja não responde.
    if (!fromMe && from && _ehNumeroAvisoAgendamento(from)) {
      send(res, 200, { ok: true, ignorado: 'numero de avisos da plataforma' }); return
    }
    if (!fromMe && msgId && tenantId && _iaMsgJaVista(tenantId, msgId, req._origemWebhook || 'evolution')) {
      send(res, 200, { ok: true, repetida: true }); return
    }
    // Se mensagem foi enviada pelo próprio gestor via WhatsApp, registra pausa da IA
    if (fromMe && from && tenantId) {
      const phone = phoneUtils.cleanWhatsappJid(from)
      if (phone) {
        const cfg2   = db.prepare("SELECT ia_config FROM store_config WHERE tenant_id=?").get(tenantId)
        const ia2    = jsonParse(cfg2?.ia_config)||{}
        const pausaKey2 = `pausa:${tenantId}:${phone}`
        // O eco do próprio robô e a saudação automática do WhatsApp Business não pausam
        if (ia2.ativo && _tenantWa.foiGestor(tenantId, phone, msgId, msg, _vozPausadoParaHumano(tenantId, phone))) {
          _pausaHumano.set(pausaKey2, Date.now())
          log('👤', `[PAUSA] Gestor enviou via WA — IA pausada para ${phone} [${tenantId}]`)
        }
      }
      send(res,200,{ok:true}); return
    }
    // ── Pedido por voz (WhatsApp) ────────────────────────────────────
    // Mensagem de áudio (voice note) do cliente — só processa se o tenant
    // tiver o add-on ativado pelo admin (tenants.voz_ativo). Sem isso,
    // mantém o comportamento de sempre: áudio é ignorado (msg vazio cai
    // no early-return logo abaixo).
    const audioMsg = body?.data?.message?.audioMessage || null
    if (!msg && audioMsg && from && tenantId) {
      const phoneVoz = phoneUtils.cleanWhatsappJid(from)
      const tRow = phoneVoz ? _vozLiberadaRow(tenantId) : null
      if (phoneVoz && tRow?.voz_ativo && !_vozPausadoParaHumano(tenantId, phoneVoz)) {
        send(res, 200, { ok: true, voz: true }) // responde rápido — processa em background
        ;(async () => {
          try {
            const cfgV = db.prepare("SELECT ia_config,evo_instance,store_name,store_descricao,store_whatsapp,store_tempo_entrega,store_tempo_retirada,delivery_fee_config,horarios_config,store_open,order_num_offset FROM store_config WHERE tenant_id=?").get(tenantId)
            const inst = _waInstanceFor(tenantId, cfgV)
            if (msgId) await markAsRead(phoneVoz, msgId, inst)
            if (!_vozDentroDoLimite(tenantId, phoneVoz)) {
              log('🚫', `[VOZ] Limite de áudios/hora atingido — ${phoneVoz} [${tenantId}]`)
              await sendWA(phoneVoz, 'Você enviou muitos áudios em pouco tempo 🙏 Aguarde alguns minutos ou escreva seu pedido, por favor.', inst)
              return
            }
            _vozRegistrarUso(tenantId, phoneVoz)
            // Carrega ANTES de processar o áudio — se já tiver um rascunho
            // de pedido em andamento (catálogo aberto, item já escolhido
            // etc.), esse áudio entra NELE em vez de reiniciar o pedido do
            // zero (ver _vozIniciarConfirmacao).
            const draftExistente = _vozLerDraft(tenantId, phoneVoz)
            const media = await baixarMidiaWhatsapp(tenantId, msgId, from)
            if (!media?.base64) {
              await sendWA(phoneVoz, 'Não consegui baixar seu áudio 😕 Pode tentar reenviar ou escrever o pedido?', inst)
              return
            }
            const texto = await transcreverAudioWhatsapp(media.base64, media.mimetype, tenantId)
            if (!texto) {
              await sendWA(phoneVoz, 'Não consegui entender o áudio 😕 Pode tentar de novo ou escrever o pedido?', inst)
              return
            }
            log('🎙️', `[VOZ] Transcrito [${tenantId}] ${phoneVoz}: "${texto}"`)
            // Cliente perguntando pelo status de um PEDIDO JÁ FEITO (ex:
            // "cadê meu pedido?", "meu pedido já saiu?", "#011") por ÁUDIO —
            // mesmo tratamento que já existia só pro texto digitado (ver
            // responderAcompanhamentoWhatsapp). Roda ANTES do fluxo de novo
            // pedido/pergunta de disponibilidade: se a intenção for essa,
            // não faz sentido tentar casar o áudio contra o cardápio.
            if (await responderAcompanhamentoWhatsapp({ tenantId, phone: phoneVoz, text: texto, msgIds: [], cfg: cfgV })) return
            // Pergunta de disponibilidade ("tem pratinho?") no meio de um
            // pedido em andamento — responde na hora, sem mexer no carrinho,
            // e retoma de onde estava (mostra os botões de novo). Só checa
            // isso quando já existe pedido em andamento (draft com itens ou
            // estado pendente) — é quando essa pergunta tende a surgir.
            const emAndamentoVoz = !!(draftExistente?.itens?.length || draftExistente?.estado)
            if (emAndamentoVoz && await _vozResponderPerguntaDisponibilidade(tenantId, phoneVoz, inst, draftExistente, texto)) return
            // Se já tem um rascunho esperando uma resposta SIMPLES (ex:
            // "entrega ou retirada?", bairro, forma de pagamento, sim/não da
            // confirmação) — não estado de navegação por item/categoria —
            // trata esse áudio como a resposta a essa pergunta pendente, em
            // vez de reiniciar o pedido do zero. Sem isso, um áudio
            // respondendo "entrega" enquanto o bot esperava exatamente essa
            // resposta era ignorado e o pedido inteiro recomeçava.
            if (draftExistente?.estado && !_VOZ_ESTADOS_ITEM.includes(draftExistente.estado)) {
              const tratado = await _vozTratarEstadoPendente(tenantId, phoneVoz, inst, draftExistente, texto, null, cfgV, { audio: true })
              if (tratado) return
            }
            // Checa loja aberta ANTES de gastar a chamada de extração — evita o
            // cliente passar por todo o fluxo (itens, bairro, pagamento) só pra
            // descobrir no final que a loja está fechada. Agendamento não é
            // suportado por voz ainda; nesse caso, direciona pro cardápio.
            const _abertaChk = isLojaAbertaServer(tenantId)
            if (!_abertaChk.aberto) {
              await sendWA(phoneVoz, `${_abertaChk.motivo || 'Loja fechada no momento.'}${_abertaChk.recesso && !_abertaChk.recesso.agendar ? '' : ' Se quiser agendar o pedido, finalize pelo cardápio da loja.'}`, inst)
              return
            }
            const extraido = await extrairPedidoDeTexto(tenantId, texto)
            if (!extraido) {
              await sendWA(phoneVoz, 'Entendi o áudio, mas tive um problema pra montar o pedido. Pode tentar de novo ou escrever?', inst)
              return
            }
            await _vozIniciarConfirmacao(tenantId, phoneVoz, inst, extraido, texto, draftExistente)
          } catch (e) { log('❌', '[VOZ] erro no processamento do áudio:', e.message) }
        })()
        return
      }
      // Sem o pedido por voz, o áudio não é entendido. Mas se for o PRIMEIRO
      // contato do dia, o cliente recebe as boas-vindas com o link, igual a quem
      // escreve. Quem já tem pedido recente está falando do pedido: fica com o gestor.
      if (phoneVoz && !tRow?.voz_ativo && !_roboPedidoRecente(tenantId, phoneVoz)) msg = _MSG_SEM_TEXTO
      else { send(res, 200, { ok: true }); return }
    }
    // Figurinha como primeiro contato: mesma coisa
    if (!msg && !msgChoiceId && body?.data?.message?.stickerMessage && from && tenantId && !_roboPedidoRecente(tenantId, phoneUtils.cleanWhatsappJid(from))) msg = _MSG_SEM_TEXTO

    // ── Comprovante de PIX manual (imagem) enviado pelo cliente ──────
    // Só reconhece/responde se houver um pedido por voz dele aguardando
    // esse pagamento — não interfere em nenhum outro fluxo de imagem.
    const imageMsg = body?.data?.message?.imageMessage || null
    if (!msg && imageMsg && from && tenantId) {
      const phoneImg = phoneUtils.cleanWhatsappJid(from)
      if (phoneImg) {
        const pedidoPix = db.prepare(`
          SELECT id FROM orders
          WHERE tenant_id=? AND phone=? AND status='aguardando_pix' AND pag='pix_manual' AND canal='voz_whatsapp'
          ORDER BY id DESC LIMIT 1
        `).get(tenantId, phoneImg)
        if (pedidoPix) {
          const cfgImg = db.prepare('SELECT evo_instance FROM store_config WHERE tenant_id=?').get(tenantId)
          await sendWA(phoneImg, '📎 Recebi seu comprovante! Assim que a loja confirmar o pagamento, seu pedido entra em preparo e eu te aviso por aqui.', _waInstanceFor(tenantId, cfgImg))
          send(res, 200, { ok: true, voz: true }); return
        }
      }
    }

    if ((!msg && !msgChoiceId)||!from) { send(res,200,{ok:true}); return }
    const phone = phoneUtils.cleanWhatsappJid(from)
    if (!phone) {
      send(res,200,{ok:true})
      if (tenantId && !fromMe && String(from).endsWith('@lid')) _roboContatoOculto(tenantId, from, msg, nomeCli).catch(e => log('⚠️', '[IA] contato oculto:', e.message))
      return
    }
    if (!tenantId) { send(res,200,{ok:true}); return }
    const cfg = db.prepare("SELECT ia_config,evo_instance,store_name,store_descricao,store_whatsapp,store_tempo_entrega,store_tempo_retirada,delivery_fee_config,horarios_config,store_open,order_num_offset FROM store_config WHERE tenant_id=?").get(tenantId)
    if (!cfg) { send(res,200,{ok:true}); return }
    // ── Toque em "Ver no cardápio" num cartão de destaque (boas-vindas) ──
    if (msgChoiceId && /^destaque:(\d+|cardapio(:\d+)?)$/.test(msgChoiceId)) {
      const _alvo = msgChoiceId.slice('destaque:'.length)
      await _destaqueResponderToque(tenantId, phone, _waInstanceFor(tenantId, cfg), _alvo.startsWith('cardapio') ? 'cardapio' : _alvo)
      send(res, 200, { ok: true, destaque: true }); return
    }
    // ── Pedido por voz: resposta a um rascunho pendente ──────────────
    // Tem prioridade sobre tudo (acompanhamento, robô determinístico) porque
    // é uma mini-conversa curta e já em andamento — uma resposta tipo "sim"
    // aqui não deve cair no roteador normal por engano.
    let vozDraft = _vozLerDraft(tenantId, phone)
    if (vozDraft && _vozPausadoParaHumano(tenantId, phone)) vozDraft = null
    if (!vozDraft && !_vozPausadoParaHumano(tenantId, phone)) {
      const _iaCfgAt = jsonParse(cfg.ia_config) || {}
      const _roboAtivo = !!_iaCfgAt.ativo || !!_vozLiberadaRow(tenantId)?.voz_ativo
      if (_roboAtivo && (msgChoiceId === '__atendente' || _VOZ_RE_ATENDENTE.test(String(msg || '')))) {
        await _vozChamarAtendente(tenantId, phone, _waInstanceFor(tenantId, cfg), null, 'cliente pediu atendente')
        send(res, 200, { ok: true, atendente: true }); return
      }
      if (msgChoiceId === '__novo' && _vozLiberadaRow(tenantId)?.voz_ativo) {
        await _vozOferecerRepetirPedido(tenantId, phone, _waInstanceFor(tenantId, cfg), { itens: [] })
        send(res, 200, { ok: true, voz: true }); return
      }
    }
    // Loja desligou os pedidos pelo WhatsApp com um pedido em andamento:
    // descarta o rascunho e segue como conversa normal.
    if (vozDraft && _vozLiberadaRow(tenantId)?.desligado_pela_loja) { _vozApagarDraft(tenantId, phone); vozDraft = null }
    if (vozDraft) {
      const inst = _waInstanceFor(tenantId, cfg)
      // Texto digitado no meio do pedido: espera um pouco e junta com o que
      // vier em seguida ("quero um x-tudo" + "e uma coca" + "pra entrega")
      // antes de interpretar — senão cada pedaço caía numa pergunta diferente.
      const _bufK = `${tenantId}:${phone}`
      if (msg && !msgChoiceId && _VOZ_PERGUNTA_ESTADO[vozDraft.estado]) {
        const b = _vozBufTxt.get(_bufK) || { msgs: [] }
        b.msgs.push(String(msg))
        if (b.timer) clearTimeout(b.timer)
        b.timer = setTimeout(() => { _vozProcessarBufferTxt(tenantId, phone, cfg).catch(e => log('⚠️', '[VOZ] buffer erro:', e.message)) }, _VOZ_BUFFER_MS)
        _vozBufTxt.set(_bufK, b)
        send(res, 200, { ok: true, voz: true, aguardando: true }); return
      }
      // Tocou num botão logo depois de digitar: trata o texto antes do toque
      if (msgChoiceId && _vozBufTxt.has(_bufK)) {
        await _vozProcessarBufferTxt(tenantId, phone, cfg)
        vozDraft = _vozLerDraft(tenantId, phone)
        if (!vozDraft) { send(res, 200, { ok: true, voz: true }); return }
      }
      // Pergunta de disponibilidade ("tem pratinho?") no meio de um pedido
      // em andamento — mesma lógica do áudio (ver acima): responde na hora
      // e retoma o pedido de onde estava, antes de tentar casar a
      // mensagem contra o estado pendente.
      const emAndamentoTxt = !!(vozDraft.itens?.length || vozDraft.estado)
      if (emAndamentoTxt && msg && !msgChoiceId && await _vozResponderPerguntaDisponibilidade(tenantId, phone, inst, vozDraft, msg)) {
        send(res,200,{ok:true, voz:true}); return
      }
      if (await _vozTratarEstadoPendente(tenantId, phone, inst, vozDraft, msg, msgChoiceId, cfg)) {
        send(res,200,{ok:true, voz:true}); return
      }
    }
    if (await responderAcompanhamentoWhatsapp({ tenantId, phone, text: msg, msgIds: msgId ? [msgId] : [], cfg })) {
      const pendingBufKey = `buf:${tenantId}:${phone}`
      if (_msgBuffer.has(pendingBufKey)) {
        try { clearTimeout(_msgBuffer.get(pendingBufKey).timer) } catch {}
        _msgBuffer.delete(pendingBufKey)
      }
      send(res,200,{ok:true, tracking:true}); return
    }
    const ia = jsonParse(cfg.ia_config)||{}
    if (!ia.ativo) { send(res,200,{ok:true}); return }
    const cfgGlobal = db.prepare("SELECT ia_config FROM store_config WHERE tenant_id='_global'").get()
    const iaG = jsonParse(cfgGlobal?.ia_config)||{}
    // Chave OpenAI não é mais necessária — IA usa roteador determinístico.
    // Mantemos apenas configs de buffer/quebra/pausa que ainda fazem sentido.
    const bufferSeg=iaG.buffer_seg||3, quebraLen=iaG.quebra_linha||0, pausaMin=iaG.pausa_min||30
    const pausaKey=`pausa:${tenantId}:${phone}`, pausaAt=_pausaHumano.get(pausaKey)
    log('🔍', `[PAUSA-DEBUG] Webhook — from JID: "${from}" → phone extraído: "${phone}" | tenantId: "${tenantId}"`)
    log('🔍', `[PAUSA-DEBUG] Webhook — pausaKey verificada: "${pausaKey}"`)
    log('🔍', `[PAUSA-DEBUG] Webhook — pausaAt encontrado: ${pausaAt || 'NÃO ENCONTRADO'} | pausaMin config: ${pausaMin}min`)
    log('🔍', `[PAUSA-DEBUG] Webhook — chaves ativas no _pausaHumano: [${[..._pausaHumano.keys()].join(', ')||'nenhuma'}]`)
    if (pausaAt&&(Date.now()-pausaAt)<pausaMin*60*1000) { log('🔇',`IA bloqueada (humano ativo) — ${phone} [${tenantId}]`); _roboRegistrar(tenantId, phone, nomeCli, 'pulado', `Atendente respondeu há menos de ${pausaMin} min`); send(res,200,{ok:true}); return }
    const bufKey=`buf:${tenantId}:${phone}`
    const loopGuard = _iaAutoLoopDecision(tenantId, phone, msg)
    if (loopGuard.ignore) {
      if (_msgBuffer.has(bufKey)) {
        try { clearTimeout(_msgBuffer.get(bufKey).timer) } catch {}
        _msgBuffer.delete(bufKey)
      }
      if (loopGuard.pause) _pausaHumano.set(pausaKey, Date.now())
      _roboRegistrar(tenantId, phone, nomeCli, 'pulado', 'Parece outro robô respondendo (evita conversa em círculo)')
      log('[IA]', `[anti-loop] Silenciando ${phone} [${tenantId}] - ${loopGuard.reason}: "${String(msg).slice(0, 120)}"`)
      send(res,200,{ok:true, ignored:true, reason:loopGuard.reason}); return
    }
    const histKey=`conv:${tenantId}:${phone}:hist`
    if (!_msgBuffer.has(histKey)) _msgBuffer.set(histKey,[])
    const convHist = _msgBuffer.get(histKey)
    if (_msgBuffer.has(bufKey)) clearTimeout(_msgBuffer.get(bufKey).timer)
    const msgs    = _msgBuffer.has(bufKey) ? _msgBuffer.get(bufKey).msgs    : []
    const msgIds  = _msgBuffer.has(bufKey) ? _msgBuffer.get(bufKey).msgIds  : []
    msgs.push(msg)
    if (msgId) msgIds.push(msgId)
    const timer = setTimeout(async () => {
      _msgBuffer.delete(bufKey)
      const pausaNow=_pausaHumano.get(pausaKey)
      if (pausaNow&&(Date.now()-pausaNow)<pausaMin*60*1000) { log('🔇',`IA bloqueada no timer (humano assumiu durante buffer) — ${phone} [${tenantId}]`); _roboRegistrar(tenantId, phone, nomeCli, 'pulado', 'Atendente respondeu primeiro'); return }
      log('🔍', `[PAUSA-DEBUG] Timer — pausaKey: "${pausaKey}" | pausaNow: ${pausaNow || 'NÃO ENCONTRADO'} — IA vai responder`)
      const msgFull=msgs.join('\n'), inst=_waInstanceFor(tenantId, cfg), nomeLoja=cfg.store_name||'Restaurante'

      // ── DETECÇÃO DE MENSAGEM SENSÍVEL ─────────────────────────────────
      // Tópicos onde a IA SEMPRE alucina ou piora a situação: reclamações,
      // pedido de reembolso, problemas com pagamento, ameaças de processo.
      // Nesses casos, melhor pausar a IA e avisar que um atendente humano
      // vai responder. Isso evita respostas erradas e protege o relacionamento
      // com o cliente.
      const _msgLower = msgFull.toLowerCase()
      const _palavrasReembolso = /\b(reembolso|estorno|devolu[çc][ãa]o|devolver|dinheiro\s+de\s+volta|quero\s+meu\s+dinheiro|me\s+devolva|estornar|me\s+ressarc|reclama[çc][ãa]o|procon|justi[çc]a|advogado|processar|processo)\b/i
      const _palavrasUrgencia = /\b(urgente|p[eé]ssimo|p[eé]ssima|horr[ií]vel|nojento|absurd|cad[eê]\s+meu|cancelei?\s+(meu|o)|fraude|golpe|enrolad)\b/i
      // Cliente pode estar frustrado mas a mensagem ser curta — checa por
      // sinais combinados: reclamação + valor R$ ou + reembolso + status pedido
      const _temReembolso = _palavrasReembolso.test(_msgLower)
      const _temUrgencia  = _palavrasUrgencia.test(_msgLower)

      if (_temReembolso || _temUrgencia) {
        log('⚠️', `[IA] Mensagem sensível detectada de ${phone} — pausando IA e avisando atendente humano. Motivo: ${_temReembolso ? 'reembolso/reclamação' : 'urgência/frustração'}`)
        // Pausa IA por 24h pra atendente humano resolver — não quer IA
        // tentando "ajudar" durante a resolução.
        _pausaHumano.set(pausaKey, Date.now())
        // Avisa o cliente que um atendente humano vai responder.
        const _msgPausa = _temReembolso
          ? 'Entendi sua mensagem. Vou chamar um atendente para te ajudar com isso pessoalmente. Em instantes alguém da loja vai te responder.'
          : 'Recebi sua mensagem. Um atendente vai te responder em instantes.'
        try {
          // Mesmo fluxo humano: marca como lida → pausa → digitando → envia
          if (msgId) await markAsRead(phone, msgId, inst)
          await sleep(800 + Math.floor(Math.random() * 1200))
          const _delayPausa = Math.min(6000, 1200 + Math.floor(Math.random()*800) + _msgPausa.length * 38)
          await sendWA(phone, _msgPausa, inst, _delayPausa)
          log('🤝', `[IA] Aviso de escalação enviado pra ${phone}`)
        } catch (e) { log('⚠️', `[IA] Falha ao enviar aviso de escalação: ${e.message}`) }
        // Avisa o gestor pelo SSE — aparece no painel WhatsApp como prioridade
        try {
          sseBroadcast(`wa-alerta:${tenantId}`, 'wa:atendimento_urgente', {
            phone,
            motivo: _temReembolso ? 'reembolso' : 'urgencia',
            mensagem: msgFull.slice(0, 200),
            timestamp: Date.now()
          })
        } catch {}
        // Salva no histórico pra contexto
        convHist.push({ role: 'user', content: msgFull }, { role: 'assistant', content: _msgPausa })
        if (convHist.length > 20) convHist.splice(0, convHist.length - 20)
        _msgBuffer.set(histKey, convHist)
        return
      }

      // ── Detecção: primeira msg do dia e saudação avulsa ──
      const _hoje = new Date(new Date().toLocaleString('en-US',{timeZone:'America/Sao_Paulo'})).toISOString().split('T')[0]
      const _dayKey = `${tenantId}:${phone}`
      const _isPrimeiraMsgDia = _lastDayMsg.get(_dayKey) !== _hoje
      _lastDayMsg.set(_dayKey, _hoje)
      const _saudacaoRegex = /^\s*(oi|olá|ola|hey|hi|hello|bom\s*dia|boa\s*(tarde|noite)|e\s*a[ií]|eai|opa|salve|fala|alo|alô|tudo\s*bem|td\s*bem|blz|beleza)\s*[!.,?☺😊🙂👋🤗]*\s*$/i
      const _isSoSaudacao = _saudacaoRegex.test(msgFull.trim()) || _soCumprimento(msgFull)
      const _horaAtual = new Date(new Date().toLocaleString('en-US',{timeZone:'America/Sao_Paulo'})).getHours()
      const _saudacaoHora = _horaAtual >= 5 && _horaAtual < 12 ? 'Bom dia' : _horaAtual >= 12 && _horaAtual < 18 ? 'Boa tarde' : 'Boa noite'
      // ════════════════════════════════════════════════════════════════
      // ROTEADOR DETERMINÍSTICO (sem OpenAI)
      // ────────────────────────────────────────────────────────────────
      // A IA respondia QUALQUER pergunta via OpenAI, gerando padrão de
      // chatbot que faz o WhatsApp banir o número da loja. Agora ela
      // responde APENAS 4 coisas, sempre com texto curto e padronizado:
      //
      //   1. STATUS DO PEDIDO     (cliente citou pedido)
      //   2. CUPONS ATIVOS        ("cupom" / "promoção" / "desconto")
      //   3. HORÁRIO              ("que horas abrem" / "tão aberto")
      //   4. LINK DO CARDÁPIO     (saudação / primeira msg / "cardápio")
      //
      // Se a loja estiver FECHADA, qualquer resposta de saudação/cardápio
      // já inclui aviso "fechado, abrimos [próximo horário]" automatico.
      //
      // Para QUALQUER outro assunto, a IA fica em silêncio — o gestor
      // responde manualmente. Isso reduz drasticamente a interação
      // automatizada e evita banimento.
      // ════════════════════════════════════════════════════════════════
      // ════════════════════════════════════════════════════════════════
      // ── PEDIDO POR TEXTO (add-on de voz) — checado ANTES dos 4 intents
      // abaixo. Motivo: o intent [4] (saudação/cardápio) dispara pra
      // QUALQUER primeira mensagem do dia, não importa o conteúdo — sem
      // checar pedido antes, "quero um x-tudo" como primeira mensagem do
      // dia nunca vira pedido, sempre cai só no link do cardápio.
      // Reaproveita o MESMO pipeline do áudio (extração + confirmação); só
      // segue se a IA achar pelo menos 1 item de verdade, senão passa a
      // vez pro roteador normal (saudação/status/cupom/horário/silêncio).
      const _tRowTxt = _vozLiberadaRow(tenantId)
      if (_tRowTxt?.voz_ativo && msgFull !== _MSG_SEM_TEXTO && _vozDentroDoLimite(tenantId, phone)) {
        const _abertaChkTxt = isLojaAbertaServer(tenantId)
        if (_abertaChkTxt.aberto) {
          const extraidoTxt = await extrairPedidoDeTexto(tenantId, msgFull)
          if (extraidoTxt && extraidoTxt.itens.length > 0) {
            _vozRegistrarUso(tenantId, phone)
            log('🎙️', `[VOZ-TXT] Pedido por texto detectado [${tenantId}] ${phone}: "${msgFull.slice(0, 80)}"`)
            await _vozIniciarConfirmacao(tenantId, phone, inst, extraidoTxt, msgFull, vozDraft)
            return
          }
          // Zero itens reconhecidos, mas o texto deixa clara a intenção de
          // fazer um PEDIDO NOVO agora (ex: "quero pedir uma pizza", "to com
          // fome", "quero fazer um pedido") — pra loja no WuzAPI, abre o
          // catálogo por lista em vez de deixar a mensagem cair no roteador
          // normal (que só manda o link). Fica igual ao que já acontece
          // quando isso vem por áudio (mesma função, mesmo ponto de entrada).
          // Regex deliberadamente mais estreita que a do link de cardápio —
          // "cardápio"/"menu" sozinhos continuam só mandando o link (o link
          // mostra foto/promoção melhor que a lista do WhatsApp); só intenção
          // explícita de PEDIR abre o catálogo, pra não interceptar mensagem
          // ambígua tipo só "cardápio?" ou pergunta de horário.
          // "um?" batia só "u"/"um" seguido IMEDIATAMENTE de "pedido" — não
          // reconhecia frases naturais tipo "quero fazer um NOVO pedido"
          // (bem comum logo depois de fechar um pedido). Trocado por
          // "(um\s+)?(novo\s+)?" pra aceitar palavra(s) no meio, e somado
          // "novo pedido"/"outro pedido" soltos como intenção própria.
          const _intencaoPedidoNovo = /\b(quero\s+pedir|fazer\s+(um\s+)?(novo\s+)?pedido|quero\s+fazer\s+(um\s+)?(novo\s+)?pedido|novo\s+pedido|outro\s+pedido|mais\s+um\s+pedido|t[oô]\s+com\s+fome|estou\s+com\s+fome|quero\s+comprar|posso\s+pedir)\b/i
          if (!_isSoSaudacao && _vozEhWuzapi(tenantId) && _intencaoPedidoNovo.test(msgFull)) {
            _vozRegistrarUso(tenantId, phone)
            log('🎙️', `[VOZ-TXT] Intenção de pedido sem item reconhecido — abrindo catálogo [${tenantId}] ${phone}: "${msgFull.slice(0, 80)}"`)
            await _vozOferecerRepetirPedido(tenantId, phone, inst, { itens: [], bairro: null, tipo_pedido: null, forma_pagamento: null, observacao_geral: null })
            return
          }
        }
      }
      // ════════════════════════════════════════════════════════════════
      const linkCardapio=linkCardapioTenant(tenantId)
      let _botaoPedirAqui = false
      let _mandarDestaques = false // boas-vindas: carrossel de destaques depois do link
      const agora=new Date(new Date().toLocaleString('en-US',{timeZone:'America/Sao_Paulo'})), diasSemana=['dom','seg','ter','qua','qui','sex','sab'], diaHoje=diasSemana[agora.getDay()], horaMin=agora.getHours()*60+agora.getMinutes()
      // ── Helpers para pedido ──
      const _offsetCfg = db.prepare("SELECT order_num_offset FROM store_config WHERE tenant_id=?").get(tenantId)
      const _iaOffset  = parseInt(_offsetCfg?.order_num_offset) || 0
      const _iaPedNum  = (p) => {
        const status = String(p?.status || '').toLowerCase()
        const pag = String(p?.pag || '').toLowerCase()
        if (p?.order_num) return String(p.order_num).padStart(3, '0')
        if (status === 'aguardando_cartao' || (status === 'aguardando_pix' && pag !== 'pix_manual')) return ''
        return String(atribuirOrderNumSeNecessario(tenantId, p.id) || numeroPedidoPad(p, _iaOffset)).padStart(3, '0')
      }
      const _phoneArgs  = phoneLookupArgs(phone)
      const _phoneWhere = phoneLookupSql('phone')
      const _tempoDecorrido = (ts) => {
        if (!ts) return ''
        const t = new Date(String(ts).includes('Z') ? ts : ts.replace(' ','T')+'Z').getTime()
        if (isNaN(t)) return ''
        const min = Math.floor((Date.now() - t) / 60000)
        if (min < 1) return 'agora há pouco'
        if (min < 60) return `há ${min}min`
        const h = Math.floor(min / 60), m = min % 60
        return m > 0 ? `há ${h}h${m}min` : `há ${h}h`
      }
      const _statusCurto = {
        aguardando_pix:    '⏳ Aguardando pagamento PIX',
        aguardando_cartao: '⏳ Aguardando pagamento (cartão)',
        analise:           '⏳ Em análise',
        producao:          '👨‍🍳 Em preparo',
        pronto:            '✅ Pronto para retirada/entrega',
        saiu:              '🛵 Saiu para entrega',
        entregue:          '🎉 Entregue',
        cancelado:         '❌ Cancelado — qualquer dúvida fale com a loja',
        finalizado:        '✅ Finalizado'
      }

      // ── Detecção de intenção ──
      const _msgL      = msgFull.toLowerCase()
      const _msgNum    = msgFull.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      const _numMatch  = msgFull.match(/#\s*\*?\s*(\d{1,6})\s*\*?/) || _msgNum.match(/pedido\s*(?:n(?:umero|ro|o)?\.?\s*)?[*#:]?\s*(\d{1,6})/i) || _msgNum.match(/numero\s*(?:do\s+pedido)?\s*[*#:]?\s*(\d{1,6})/i)
      const _kwPedido  = /\b(acompanhar\s+(meu\s+|o\s+)?pedido|rastrear\s+(meu\s+|o\s+)?pedido|rastrei?o\s+(do\s+)?pedido|meu\s+pedido|fiz\s+(um\s+)?pedido|acabei\s+de\s+(fazer|pedir)|j[aá]\s+(fiz|pedi)\s+(meu\s+|um\s+)?pedido|pedido\s+(j[aá]|saiu|chegou|t[aá]|est[aá]|ainda|atrasou|atrasado|demorando|pronto|sair[aá]|sai)|me\s+avisa\s+(quando\s+)?(estiver|tiver|ficar)\s+pronto|me\s+avise\s+(quando\s+)?(estiver|tiver|ficar)\s+pronto|avis(a|e)\s+(quando\s+)?(estiver|tiver|ficar)\s+pronto|quando\s+(estiver|tiver|ficar)\s+pronto|status\s+(do\s+)?pedido|cad[eê]\s+(meu|o)\s+pedido|onde\s+(est[aá]|t[aá])\s+(meu|o)\s+pedido|quanto\s+(tempo|falta)|saiu\s+(da|para|pra)\s+entrega|j[aá]\s+saiu)\b/i
      const _kwCupom   = /\b(cupom|cupons|promo[çc][ãa]o|promo[çc][õo]es|desconto|descontos|oferta|ofertas)\b/i
      const _kwCardapio= _RE_PEDE_CARDAPIO
      const _kwHorario = /\b(hor[aá]rio|que\s+horas?|que\s+hora|abre|abrem|fecha|fecham|fechou|fecharam|fechad|abriu|abriram|t[ãa]o?\s+aberto|est[ãa]o?\s+aberto|aberto\s+(agora|hoje)|funciona|funcionam|funcionando|atendem|atendendo|trabalha|trabalham|at[eé]\s+que\s+horas?|de\s+que\s+horas?)\b/i

      // ── Loja aberta? + próximo horário de abertura ──
      const horariosCfg = jsonParse(cfg.horarios_config) || {}
      const diaConfig = horariosCfg[diaHoje]
      const _flagAberto = (v) => {
        if (v === false || v === 0) return false
        if (typeof v === 'string') {
          const s = v.trim().toLowerCase()
          if (s === 'false' || s === '0' || s === 'fechado') return false
        }
        return true
      }
      const _horarioAtivoCfg = (dc) => {
        if (!dc) return false
        if (dc.ativo === true || dc.ativo === 1) return true
        if (typeof dc.ativo === 'string') {
          const s = dc.ativo.trim().toLowerCase()
          return s === 'true' || s === '1' || s === 'sim'
        }
        return false
      }
      const _horaMinCfg = (v) => {
        const raw = String(v || '').trim().toLowerCase().replace(/\s+/g, '')
        const m = raw.match(/^(\d{1,2})(?:(?::|h)(\d{1,2}))?h?$/)
        if (!m) return null
        const hh = parseInt(m[1], 10)
        const mm = m[2] === undefined ? 0 : parseInt(m[2], 10)
        if (hh === 24 && mm === 0) return 1440
        if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null
        return hh * 60 + mm
      }
      // Normaliza o cfg do dia numa lista de janelas [{abertura,fechamento}].
      // Compatível com o formato antigo (abertura/fechamento direto no dia).
      const _janelasCfg = (dc) => {
        if (!dc) return []
        if (Array.isArray(dc.janelas) && dc.janelas.length) return dc.janelas
        if (dc.abertura || dc.fechamento) return [{ abertura: dc.abertura, fechamento: dc.fechamento }]
        return []
      }
      const _horarioAbertoCfg = (dc, minAtual, deOntem) => {
        if (!_horarioAtivoCfg(dc)) return false
        const janelas = _janelasCfg(dc)
        if (!janelas.length) return false
        return janelas.some(j => {
          const abertura = _horaMinCfg(j.abertura) ?? 0
          const fechamento = _horaMinCfg(j.fechamento) ?? 1439
          if (abertura === fechamento) return true
          if (fechamento > abertura) return !deOntem && minAtual >= abertura && minAtual < fechamento
          return deOntem ? minAtual < fechamento : minAtual >= abertura
        })
      }
      // Texto tipo "das 11:00 às 14:30 e das 18:00 às 23:00" (junta as janelas)
      const _horarioTxtCfg = (dc) => {
        const janelas = _janelasCfg(dc)
        if (!janelas.length) return null
        return janelas.map(j => `das ${j.abertura} às ${j.fechamento}`).join(' e ')
      }
      let lojaAbertaAgora = _flagAberto(cfg.store_open)
      let horarioHojeStr = null  // ex: "das 11:00 às 14:30 e das 18:00 às 23:00"
      if (_horarioAtivoCfg(diaConfig)) {
        horarioHojeStr = _horarioTxtCfg(diaConfig)
      }
      if (lojaAbertaAgora && Object.keys(horariosCfg).length) {
        const idxAgora = agora.getDay()
        const hojeAberto = _horarioAbertoCfg(horariosCfg[diasSemana[idxAgora]], horaMin, false)
        const ontemAberto = _horarioAbertoCfg(horariosCfg[diasSemana[(idxAgora + 6) % 7]], horaMin, true)
        lojaAbertaAgora = hojeAberto || ontemAberto
        if (!horarioHojeStr && ontemAberto) {
          const dcOntem = horariosCfg[diasSemana[(idxAgora + 6) % 7]]
          horarioHojeStr = _horarioTxtCfg(dcOntem)
        }
      }

      // Próximo horário de abertura (caso loja esteja fechada)
      // — usado tanto na resposta de "que horas abrem" quanto no aviso de
      //   "loja fechada" inserido em saudação/cardápio.
      const _diasNome = { dom:'domingo', seg:'segunda', ter:'terça', qua:'quarta', qui:'quinta', sex:'sexta', sab:'sábado' }
      let proxAberturaStr = null  // ex: "hoje às 18h" / "amanhã às 18h" / "sexta às 18h"
      if (Object.keys(horariosCfg).length) {
        const idxHoje = agora.getDay()
        const _rec = _recessoServer(tenantId), _hojeYmd = _ymdBrasilia()
        busca:
        for (let i = 0; i < 7; i++) {
          // Chegou num dia de recesso sem achar abertura: só abre na volta
          if (_diaNoRecesso(_rec, _ymdMais(_hojeYmd, i))) { proxAberturaStr = _recessoVolta(_rec, horariosCfg) || null; break }
          const idx = (idxHoje + i) % 7
          const dia = diasSemana[idx]
          const dc = horariosCfg[dia]
          if (!_horarioAtivoCfg(dc)) continue
          const janelas = _janelasCfg(dc)
          if (!janelas.length) continue
          if (i === 0) {
            // Hoje — pega a primeira janela cuja abertura ainda não passou
            // (cobre o caso de almoço/jantar: fechado às 15h, abre de novo às 18h)
            for (const j of janelas) {
              const aberturaMin = _horaMinCfg(j.abertura) ?? 0
              if (horaMin < aberturaMin) { proxAberturaStr = `hoje às ${j.abertura}`; break busca }
            }
          } else {
            const nome = i === 1 ? 'amanhã' : _diasNome[dia]
            proxAberturaStr = `${nome} às ${janelas[0].abertura}`
            break
          }
        }
      }
      // De recesso: o aviso e a resposta de horário dizem até quando e quando volta
      const _chkRecesso = isLojaAbertaServer(tenantId)
      const _txtRecesso = !_chkRecesso.aberto && _chkRecesso.recesso ? _chkRecesso.motivo : ''
      if (!_chkRecesso.aberto) lojaAbertaAgora = false
      // Aviso curto de "fechado" pra prefixar respostas de cardápio/saudação
      const _avisoFechado = _txtRecesso ? `⚠️ ${_txtRecesso}` : !lojaAbertaAgora
        ? `⚠️ No momento estamos fechados${proxAberturaStr ? ` — abrimos ${proxAberturaStr}` : ''}.`
        : ''

      // ── Helper: sorteia uma variação ──
      // Reduz padrão de bot — se a resposta da IA é sempre IDÊNTICA, fica
      // detectável. Cada intenção tem 3 variações; escolhemos uma aleatória.
      const _pickOne = (arr) => arr[Math.floor(Math.random() * arr.length)]

      // ── Decisão: o que responder ──
      let resposta = null

      // [1] PEDIDO ─────────────────────────────────────────────
      if (_numMatch || _kwPedido.test(_msgL)) {
        let ped = null
        if (_numMatch) {
          const n = parseInt(_numMatch[1])
          const realId = n + _iaOffset
          // Pedido recente (36h) com esse número primeiro — a numeração zera todo
          // dia em muitas lojas, então o mesmo número existe em dias diferentes.
          ped = db.prepare(`SELECT id,order_num,client,status,total,taxa,items,addr,pag,troco,created_at FROM orders WHERE tenant_id=? AND ${_phoneWhere} AND order_num=? AND created_at >= datetime('now','-36 hours') ORDER BY id DESC LIMIT 1`).get(tenantId, ..._phoneArgs, n)
          if (!ped) ped = db.prepare(`SELECT id,order_num,client,status,total,taxa,items,addr,pag,troco,created_at FROM orders WHERE tenant_id=? AND ${_phoneWhere} AND order_num=? ORDER BY id DESC LIMIT 1`).get(tenantId, ..._phoneArgs, n)
          if (!ped) ped = db.prepare(`SELECT id,order_num,client,status,total,taxa,items,addr,pag,troco,created_at FROM orders WHERE tenant_id=? AND ${_phoneWhere} AND id=? AND (order_num IS NULL OR order_num=0) LIMIT 1`).get(tenantId, ..._phoneArgs, realId)
        } else {
          // Sem número citado — pega o pedido mais recente do cliente
          ped = db.prepare(`SELECT id,order_num,client,status,total,taxa,items,addr,pag,troco,created_at FROM orders WHERE tenant_id=? AND ${_phoneWhere} ORDER BY id DESC LIMIT 1`).get(tenantId, ..._phoneArgs)
        }
        if (ped && String(ped.status || '').toLowerCase() === 'cancelado') {
          // Mesmo motivo do acompanhamento automático: não faz sentido mostrar
          // a barra de progresso completa pra um pedido que foi cancelado e
          // nunca passou por esses passos de verdade.
          ped = null
        }
        if (ped) {
          const pedNum = _iaPedNum(ped)
          const td = _tempoDecorrido(ped.created_at)

          // ── ATIVA TRACKING DESTE PEDIDO ────────────────────────
          // Cliente perguntou sobre o pedido (geralmente clicou no botão
          // "Acompanhar pelo WhatsApp"). A partir de agora, esse pedido
          // tem `wa_track=1` e a loja PASSA a enviar atualizações de
          // status (em produção, pronto, saiu, entregue) automaticamente,
          // sem o cliente perguntar de novo.
          // Se o pedido já está com tracking ativo, o UPDATE é noop.
          try {
            db.prepare("UPDATE orders SET wa_track=1 WHERE id=? AND tenant_id=? AND COALESCE(wa_track,0)=0").run(ped.id, tenantId)
          } catch(e) { log('⚠️', '[wa_track] falha ao ativar:', e.message) }

          resposta = buildOrderTrackingMessage({
            order: ped,
            storeName: cfg?.store_name || 'Restaurante',
            orderNumber: pedNum,
            elapsedText: td,
            includeTrackingNote: true
          })
        } else {
          if (_numMatch) {
            const nInfo = String(parseInt(_numMatch[1])).padStart(3, '0')
            resposta = _pickOne([
              `🔎 Não encontrei o pedido *#${nInfo}* pra esse WhatsApp. Confere o número ou chama a loja que a gente te ajuda!`,
              `🔎 Não achei o pedido *#${nInfo}* vinculado a esse número. Se precisar, um atendente confere pra você.`,
              `🔎 Esse pedido *#${nInfo}* não apareceu aqui pra esse WhatsApp. Confere o número e me chama de novo!`
            ])
          } else {
          resposta = _pickOne([
            `🔎 Não encontrei nenhum pedido seu por aqui. Bora fazer um novo? 😋 ${linkCardapio}`,
            `🔎 Não achei pedido recente seu. Dá uma olhada no cardápio: ${linkCardapio}`,
            `🔎 Não encontrei pedido seu por aqui. Cardápio completo: ${linkCardapio}`
          ])
          }
        }
      }
      // [2] CUPONS / PROMOÇÕES ─────────────────────────────────
      else if (_kwCupom.test(_msgL)) {
        const cupons = db.prepare("SELECT code,type,value,min_order FROM cupons WHERE tenant_id=? AND ativo=1 AND (expires_at IS NULL OR expires_at > datetime('now')) LIMIT 5").all(tenantId)
        if (cupons.length) {
          const lista = cupons.map(cp => {
            const desc = cp.type === 'percent' ? `${cp.value}%` : `R$ ${parseFloat(cp.value).toFixed(2).replace('.',',')}`
            const min = parseFloat(cp.min_order||0) > 0 ? ` (mín. R$ ${parseFloat(cp.min_order).toFixed(2).replace('.',',')})` : ''
            return `• *${cp.code}* — ${desc} de desconto${min}`
          }).join('\n')
          resposta = _pickOne([
            `Cupons ativos:\n${lista}\n\nFaça seu pedido: ${linkCardapio}`,
            `Temos esses cupons agora:\n${lista}\n\nCardápio: ${linkCardapio}`,
            `Cupons disponíveis:\n${lista}\n\nPra usar é só fazer o pedido: ${linkCardapio}`
          ])
        } else {
          resposta = _pickOne([
            `No momento não temos cupons ativos. Confira o cardápio: ${linkCardapio}`,
            `Sem cupons ativos por enquanto. Cardápio aqui: ${linkCardapio}`,
            `Agora não temos cupons. Dá uma olhada no cardápio: ${linkCardapio}`
          ])
        }
      }
      // [3] HORÁRIO DE FUNCIONAMENTO ───────────────────────────
      else if (_kwHorario.test(_msgL)) {
        if (_txtRecesso) {
          resposta = `${_txtRecesso}\nCardápio: ${linkCardapio}`
        } else if (lojaAbertaAgora && horarioHojeStr) {
          resposta = _pickOne([
            `Hoje funcionamos ${horarioHojeStr}. Estamos abertos agora ✅\nCardápio: ${linkCardapio}`,
            `Hoje atendemos ${horarioHojeStr}. Aberto agora ✅\nCardápio: ${linkCardapio}`,
            `Horário de hoje: ${horarioHojeStr}. Aberto agora ✅\n${linkCardapio}`
          ])
        } else if (horarioHojeStr && _horarioAtivoCfg(diaConfig)) {
          // Hoje atende mas está fora do horário (já fechou ou ainda não abriu)
          const fechSuffix = proxAberturaStr ? `\nNo momento estamos fechados — abrimos ${proxAberturaStr}.` : '\nNo momento estamos fechados.'
          resposta = _pickOne([
            `Hoje funcionamos ${horarioHojeStr}.${fechSuffix}\nCardápio: ${linkCardapio}`,
            `Atendemos hoje ${horarioHojeStr}.${proxAberturaStr ? `\nAgora estamos fechados — voltamos ${proxAberturaStr}.` : '\nNo momento estamos fechados.'}\nCardápio: ${linkCardapio}`,
            `Horário de hoje: ${horarioHojeStr}.${fechSuffix}\n${linkCardapio}`
          ])
        } else if (proxAberturaStr) {
          // Hoje não atende
          resposta = _pickOne([
            `Hoje estamos fechados.\nAbrimos ${proxAberturaStr}.\nCardápio: ${linkCardapio}`,
            `Hoje não atendemos.\nVoltamos ${proxAberturaStr}.\nCardápio: ${linkCardapio}`,
            `Fechado hoje. Abrimos ${proxAberturaStr}.\n${linkCardapio}`
          ])
        } else {
          // Sem config de horário no banco
          resposta = `Confira nosso cardápio: ${linkCardapio}`
        }
      }
      // [4] SAUDAÇÃO / PRIMEIRA MSG / CARDÁPIO ─────────────────
      else if (_isPrimeiraMsgDia || _isSoSaudacao || _kwCardapio.test(_msgL)) {
        const nomeLojaFmt = `*${nomeLoja}*`
        const aviso = _avisoFechado ? `\n${_avisoFechado}` : ''
        // Só menciona "pode pedir por áudio" se o add-on de voz estiver ativo
        // pra ESSE tenant (tenants.voz_ativo) — cliente de loja sem o add-on
        // nunca deve ver essa opção, senão manda áudio e o sistema ignora
        // (comportamento de sempre quando voz_ativo=0/null).
        const _vozHint = _tRowTxt?.voz_ativo
          ? '\n\n🎙️ Ou, se preferir, me manda um *áudio* ou escreve aqui o que você quer, que eu já monto seu pedido por aqui mesmo!'
          : ''
        // Com o pedido pelo WhatsApp ligado, as boas-vindas ganham também o
        // botão "Pedir por aqui" (abre as categorias na própria conversa).
        _botaoPedirAqui = !!_vozHint && (_isPrimeiraMsgDia || _isSoSaudacao) && _vozEhWuzapi(tenantId)
        if (_isPrimeiraMsgDia || _isSoSaudacao) {
          _mandarDestaques = true
          resposta = _pickOne([
            `${_saudacaoHora}! 😊 Seja muito bem-vindo(a) ao ${nomeLojaFmt}!${aviso}\nDá uma olhadinha no nosso cardápio, tem coisa boa esperando por você: ${linkCardapio}`,
            `${_saudacaoHora}! 👋 Que bom te ver por aqui! Aqui é a ${nomeLojaFmt}.${aviso}\nConfira nosso cardápio e escolhe o que mais te agradar: ${linkCardapio}`,
            `${_saudacaoHora}! 🍽️ Bem-vindo(a) ao ${nomeLojaFmt} — vai ser um prazer te atender!${aviso}\nNosso cardápio completo está aqui: ${linkCardapio}`
          ]) + _vozHint
        } else {
          resposta = _pickOne([
            `${aviso ? aviso + '\n' : ''}Claro! 😋 Aqui está nosso cardápio: ${linkCardapio}`,
            `${aviso ? aviso + '\n' : ''}Segue nosso cardápio completinho: ${linkCardapio}`,
            `${aviso ? aviso + '\n' : ''}Aqui está, dá uma olhada: ${linkCardapio} 🍽️`
          ])
        }
      }
      // [5] OUTRAS MENSAGENS — SILÊNCIO ────────────────────────
      // Não responde. Deixa o atendente humano cuidar. Isso reduz
      // drasticamente o volume de mensagens automáticas e protege
      // contra banimento do número no WhatsApp.
      else {
        log('🔇', `[IA] Fora do escopo — silêncio | ${phone} [${tenantId}] | "${msgFull.slice(0, 80)}"`)
        _roboRegistrar(tenantId, phone, nomeCli, 'pulado', 'Já recebeu hoje e escreveu outro assunto')
        return
      }

      // ── Envio ──
      try {
        // Quebra de linha por largura, se configurada
        if (quebraLen > 0 && resposta.length > quebraLen) {
          const words = resposta.split(' ')
          let linha = '', result = []
          for (const w of words) {
            if ((linha + ' ' + w).trim().length > quebraLen) { result.push(linha.trim()); linha = w }
            else linha = (linha + ' ' + w).trim()
          }
          if (linha) result.push(linha)
          resposta = result.join('\n')
        }

        // ── Fluxo humano: ler → pausar → digitar → enviar ──
        // 1) Marca a(s) mensagem(ns) como lida(s) — cliente vê o ✓✓ azul.
        //    Se cliente mandou várias msgs no buffer, marca todas.
        for (const id of msgIds) {
          await markAsRead(phone, id, inst)
        }
        // 2) Pausa curta de "leitura" — pessoa leu, agora vai pensar/digitar.
        //    Antes do "digitando..." aparecer, dá uns segundos pra parecer real.
        await sleep(800 + Math.floor(Math.random() * 1200))  // 0.8s–2.0s

        // 3) Delay humanizado ("digitando..." aparece e a msg chega no fim).
        //    Bot é detectado quando responde sempre com mesma latência.
        //    Aqui simulamos uma pessoa digitando: ~40ms por caractere, mais um
        //    tempo base de "leitura/pensamento", com variação aleatória.
        //    Cap em 6s pra não parecer travado.
        const _baseLeitura = 1200 + Math.floor(Math.random() * 800)  // 1.2s–2.0s
        const _porChar     = 35 + Math.floor(Math.random() * 15)      // 35-50ms
        const _humanDelay  = Math.min(6000, _baseLeitura + resposta.length * _porChar)

        // Boas-vindas: PRIMEIRO o carrossel com os Mais vendidos e DEPOIS a
        // mensagem com o link do cardápio completo — assim a última mensagem
        // que o cliente vê é a do link (não parece que só existem aqueles itens).
        let _carrosselFoi = false
        if (_mandarDestaques) {
          log('🔎', `[DESTAQUES] boas-vindas, preparando carrossel para ${phone} [${tenantId}]`)
          try { _carrosselFoi = await _enviarDestaquesSaudacao(tenantId, phone, inst, linkCardapio) } catch (e) { log('⚠️', '[DESTAQUES]', e.message) }
        }
        // Se o carrossel já foi, o "digitando..." do link é curto (o cliente já esperou)
        const _delayLink = _carrosselFoi ? 1500 + Math.floor(Math.random() * 800) : _humanDelay
        const _foi = await _enviarLinkComInsistencia(
          () => sendWALinkCardapio(phone, inst, tenantId, resposta, linkCardapio, _delayLink, _botaoPedirAqui ? [{ id: '__novo', text: 'Pedir por aqui' }] : []),
          () => sendWA(phone, resposta, inst, 0, { semPrevia: true }), phone)
        if (!_foi) {
          // Não chegou: a próxima mensagem dele ainda conta como a primeira do dia
          _lastDayMsg.delete(_dayKey)
          log('❌', `[IA] link do cardápio NÃO foi para ${phone} depois de 3 tentativas [${tenantId}]`)
          _roboRegistrar(tenantId, phone, nomeCli, 'falhou', 'O WhatsApp não aceitou o envio (3 tentativas)')
          return
        }
        _iaRespondeu(tenantId, phone)
        _roboRegistrar(tenantId, phone, nomeCli, 'enviado', resposta.includes(linkCardapio) ? 'Cardápio enviado' : 'Respondeu sobre o pedido')
        log('🤖', `IA → ${phone} (delay ${_delayLink}ms): ${resposta.slice(0, 60).replace(/\n/g,' ')}`)
        convHist.push({ role: 'user', content: msgFull }, { role: 'assistant', content: resposta })
        if (convHist.length > 20) convHist.splice(0, convHist.length - 20)
        _msgBuffer.set(histKey, convHist)
      } catch (e) { log('❌', '[IA] erro envio:', e.message) }
    }, bufferSeg*1000)
    _msgBuffer.set(bufKey,{msgs,msgIds,timer})
  } catch(e){log('❌','Webhook error:',e.message)}
  send(res,200,{ok:true})
}

// ════════════════════════════════════════════════════════
// HTTP SERVER
// ════════════════════════════════════════════════════════
const MIME = {'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp','.ico':'image/x-icon','.svg':'image/svg+xml','.json':'application/json','.mp4':'video/mp4','.webm':'video/webm'}

function send(res, status, data) {
  const body = JSON.stringify(data)
  res.setHeader('Content-Type','application/json')
  const ae = res.req?.headers?.['accept-encoding']||''
  if (body.length>1024&&ae.includes('gzip')) {
    zlib.gzip(body,(err,buf)=>{ if(err){res.writeHead(status);res.end(body);return}; res.setHeader('Content-Encoding','gzip');res.setHeader('Vary','Accept-Encoding');res.writeHead(status);res.end(buf) }); return
  }
  res.writeHead(status); res.end(body)
}

const MAX_BODY_BYTES = 8 * 1024 * 1024 // 8MB — protege a memória do processo contra POST/PATCH gigantes
function readBody(req, maxBytes) {
  const limit = maxBytes || MAX_BODY_BYTES
  return new Promise((ok, err) => {
    let b = '', bytes = 0, aborted = false
    req.on('data', c => {
      if (aborted) return
      bytes += c.length
      if (bytes > limit) {
        aborted = true
        req.destroy()
        err(new Error('Corpo da requisição excede o limite permitido'))
        return
      }
      b += c
    })
    req.on('end', () => { if (!aborted) { try { ok(b ? JSON.parse(b) : {}) } catch { ok({}) } } })
    req.on('error', err)
  })
}

const etagCache = new Map()
function getEtag(fpath) {
  const mtime=fs.statSync(fpath).mtimeMs, cached=etagCache.get(fpath)
  if(cached&&cached.mtime===mtime) return cached.etag
  const etag='"'+crypto.createHash('md5').update(fs.readFileSync(fpath)).digest('hex')+'"'
  etagCache.set(fpath,{mtime,etag}); return etag
}

function _escHtmlAttr(s) {
  return String(s || '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]))
}

// O logo da loja é salvo como data URL (base64) direto no banco — bom pra
// exibir dentro do próprio app (funciona liso num <img src="data:...">),
// mas inútil pra WhatsApp/Instagram gerarem prévia de link, porque esses
// crawlers precisam baixar a imagem de uma URL de verdade, não aceitam um
// data URI gigante dentro da tag og:image. Essa rota "destrava" isso,
// decodificando o base64 e servindo como um arquivo de imagem normal.
function logoUrlServer(tenantId) {
  return `${PUBLIC_BASE_URL}/api/store-logo/${encodeURIComponent(tenantId)}.png`
}
function _handleStoreLogo(req, res, upath) {
  const m = upath.match(/^\/api\/store-logo\/([^/]+)\.(png|jpg|jpeg|webp)$/)
  if (!m) return false
  try {
    const tenantId = decodeURIComponent(m[1])
    const row = db.prepare('SELECT store_logo_url FROM store_config WHERE tenant_id=?').get(tenantId)
    const dataUrl = row?.store_logo_url || ''
    const match = /^data:(image\/[a-zA-Z+]+);base64,(.+)$/.exec(dataUrl)
    if (!match) { res.writeHead(404); res.end('Sem logo'); return true }
    const buf = Buffer.from(match[2], 'base64')
    res.setHeader('Content-Type', match[1])
    res.setHeader('Cache-Control', 'public, max-age=3600')
    res.writeHead(200)
    res.end(buf)
  } catch (e) { res.writeHead(500); res.end('Erro') }
  return true
}

// ── Imagem do card do link do cardápio (1200x630) ─────────────────────
// Quando o link do cardápio é enviado no WhatsApp, o card mostra esta
// imagem: foto de capa da loja, logo, nome e descrição. É gerada uma vez
// (Chromium do Puppeteer) e guardada em arquivo; só é gerada de novo quando
// nome, descrição, logo, capa ou cor da loja mudam (o "hash" muda junto).
const _OG_VERSAO = '3'
const _ogGerando = new Map()
function _ogDadosLoja(tid) {
  const t = db.prepare('SELECT id,nome FROM tenants WHERE id=?').get(tid)
  if (!t) return null
  const cfg = db.prepare('SELECT store_name,store_descricao,store_logo_url,store_banner_url,store_cor FROM store_config WHERE tenant_id=?').get(tid) || {}
  const d = {
    nome: cfg.store_name || t.nome || 'Cardápio',
    descricao: cfg.store_descricao || 'Confira o cardápio digital e faça seu pedido online.',
    logo: cfg.store_logo_url || '',
    capa: cfg.store_banner_url || '',
    cor: /^#[0-9a-f]{3,8}$/i.test(cfg.store_cor || '') ? cfg.store_cor : '#f97316'
  }
  d.hash = crypto.createHash('sha1').update([_OG_VERSAO, d.nome, d.descricao, d.logo, d.capa, d.cor].join('|')).digest('hex').slice(0, 12)
  return d
}
function ogImagemUrl(tid, base) {
  const d = _ogDadosLoja(tid)
  return d ? `${base || PUBLIC_BASE_URL}/api/og-image/${encodeURIComponent(tid)}-${d.hash}.jpg` : ''
}
function _ogArquivo(tid, hash) {
  return path.join(UPLOADS_DIR, `og_${String(tid).replace(/[^\w-]/g, '')}_${hash}.jpg`)
}
// Converte a imagem da loja em data URL antes de abrir no Chromium (assim
// ele não depende de internet nem fica esperando um site lento):
// arquivo da pasta de uploads é lido do disco; endereço http é baixado.
async function _ogImgSrc(u) {
  u = String(u || '')
  if (!u) return ''
  if (u.startsWith('data:')) return u
  const m = u.match(/^(?:https?:\/\/[^/]+)?\/(?:uploads|storage\/v1\/object\/public)\/.*?([^/?#]+)(?:[?#].*)?$/)
  if (m) {
    const f = path.join(UPLOADS_DIR, path.basename(m[1]))
    if (fs.existsSync(f)) {
      const ext = path.extname(f).toLowerCase()
      const tipo = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : ext === '.svg' ? 'image/svg+xml' : ext === '.gif' ? 'image/gif' : 'image/jpeg'
      return `data:${tipo};base64,${fs.readFileSync(f).toString('base64')}`
    }
  }
  const url = u.startsWith('/') ? PUBLIC_BASE_URL + u : u
  if (!/^https?:\/\//i.test(url)) return ''
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(6000) })
    if (!r.ok) return ''
    const tipo = (r.headers.get('content-type') || 'image/jpeg').split(';')[0]
    if (!/^image\//.test(tipo)) return ''
    const buf = Buffer.from(await r.arrayBuffer())
    return buf.length ? `data:${tipo};base64,${buf.toString('base64')}` : ''
  } catch (e) { return '' }
}
function _ogFonte(peso) {
  try { return `data:font/woff2;base64,${fs.readFileSync(path.join(__dirname, 'fonts', `outfit-${peso}.woff2`)).toString('base64')}` } catch (e) { return '' }
}
// Fundo: a foto de capa; sem capa, a própria logo ampliada e desfocada;
// sem logo também, um degradê na cor da loja.
function _ogHtml(d, logo, capa) {
  const esc = _escHtmlAttr
  const f800 = _ogFonte(800), f500 = _ogFonte(500)
  const inicial = esc((d.nome || '?').trim().charAt(0).toUpperCase())
  const fundoImg = capa || logo
  const desfoca = !capa && !!logo
  return `<!doctype html><html><head><meta charset="utf-8"><style>
${f800 ? `@font-face{font-family:OgF;font-weight:800;src:url(${f800})}` : ''}
${f500 ? `@font-face{font-family:OgF;font-weight:500;src:url(${f500})}` : ''}
*{margin:0;padding:0;box-sizing:border-box}
html,body{width:1200px;height:630px;overflow:hidden}
body{font-family:OgF,'Liberation Sans',Arial,sans-serif;color:#fff;position:relative;background:${d.cor}}
.capa{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.capa.blur{inset:-90px;width:1380px;height:810px;filter:blur(44px) saturate(1.35) brightness(.9)}
.fundo{position:absolute;inset:0;background:${fundoImg
    ? (desfoca
      ? 'linear-gradient(90deg,rgba(8,10,20,.8) 0%,rgba(8,10,20,.55) 50%,rgba(8,10,20,.2) 100%)'
      : 'linear-gradient(90deg,rgba(8,10,20,.88) 0%,rgba(8,10,20,.72) 48%,rgba(8,10,20,.25) 100%)')
    : `radial-gradient(900px 700px at 85% 20%,rgba(255,255,255,.22),transparent 60%),linear-gradient(135deg,${d.cor},#111827)`}}
.box{position:absolute;left:72px;top:0;bottom:0;right:72px;display:flex;align-items:center;gap:48px}
.logo{width:250px;height:250px;border-radius:50%;background:#fff;border:8px solid #fff;box-shadow:0 24px 60px rgba(0,0,0,.5);overflow:hidden;flex-shrink:0;display:grid;place-items:center;font-weight:800;font-size:120px;color:${d.cor}}
.logo img{width:100%;height:100%;object-fit:cover}
.txt{min-width:0}
.n{font-weight:800;font-size:72px;line-height:1.05;letter-spacing:-1px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;text-shadow:0 4px 24px rgba(0,0,0,.5)}
.d{font-weight:500;font-size:34px;line-height:1.3;margin-top:18px;color:rgba(255,255,255,.9);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;text-shadow:0 2px 12px rgba(0,0,0,.45)}
</style></head><body>
${fundoImg ? `<img class="capa${desfoca ? ' blur' : ''}" src="${esc(fundoImg)}">` : ''}<div class="fundo"></div>
<div class="box"><div class="logo">${logo ? `<img src="${esc(logo)}">` : inicial}</div>
<div class="txt"><div class="n">${esc(d.nome)}</div><div class="d">${esc(d.descricao)}</div></div></div>
</body></html>`
}
// Uma imagem por vez: abrir vários Chromium juntos num servidor pequeno
// deixava a geração lenta (e a mensagem saía sem a imagem).
let _ogFila = Promise.resolve()
async function _ogGerar(tid) {
  // OG_IMAGEM=0 no EasyPanel desliga o Chrome escondido (servidor com pouca
  // memória): o link compartilhado passa a mostrar a logo da loja.
  if (String(process.env.OG_IMAGEM || '') === '0') return null
  const d = _ogDadosLoja(tid)
  if (!d) return null
  const arq = _ogArquivo(tid, d.hash)
  if (fs.existsSync(arq)) return arq
  if (_ogGerando.has(arq)) return _ogGerando.get(arq)
  const p = _ogFila.then(async () => {
    if (fs.existsSync(arq)) return arq
    let puppeteer
    try { puppeteer = require('puppeteer') } catch (e) { return null }
    const [logo, capa] = await Promise.all([_ogImgSrc(d.logo), _ogImgSrc(d.capa)])
    const browser = await puppeteer.launch({
      headless: true,
      executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu']
    })
    try {
      const page = await browser.newPage()
      await page.setViewport({ width: 1200, height: 630, deviceScaleFactor: 1 })
      await page.setContent(_ogHtml(d, logo, capa), { waitUntil: 'load', timeout: 12000 }).catch(() => {})
      await page.evaluate(() => document.fonts.ready).catch(() => {})
      const buf = await page.screenshot({ type: 'jpeg', quality: 86 })
      fs.mkdirSync(UPLOADS_DIR, { recursive: true })
      fs.writeFileSync(arq + '.tmp', buf); fs.renameSync(arq + '.tmp', arq)
      // apaga as versões antigas desta loja
      try {
        const pre = path.basename(_ogArquivo(tid, 'x')).replace(/x\.jpg$/, '')
        for (const f of fs.readdirSync(UPLOADS_DIR)) if (f.startsWith(pre) && f !== path.basename(arq)) fs.unlinkSync(path.join(UPLOADS_DIR, f))
      } catch (e) {}
      return arq
    } finally { await browser.close().catch(() => {}) }
  }).catch(e => { log('⚠️', 'Imagem do card do cardápio falhou:', e.message); return null })
    .finally(() => _ogGerando.delete(arq))
  _ogFila = p.catch(() => {})
  _ogGerando.set(arq, p)
  return p
}
// ── Fotos reduzidas (miniaturas) ─────────────────────────────────────────
// Gera uma vez e guarda em uploads/_mini; nas próximas vezes só entrega.
// Larguras fixas para não gerar uma versão por pixel pedido.
let _sharp = null
try { _sharp = require('sharp'); _sharp.concurrency(1); _sharp.cache(false) } catch (e) { _sharp = null }
const _MINI_LARGURAS = [160, 320, 480, 720, 1080]
const _miniGerando = new Map()
async function _fotoMini(fpath, fname, largPedida) {
  if (!_sharp) return null
  try {
    const larg = _MINI_LARGURAS.find(l => l >= largPedida) || _MINI_LARGURAS[_MINI_LARGURAS.length - 1]
    const dir = path.join(UPLOADS_DIR, '_mini')
    const mini = path.join(dir, `${larg}_${fname.replace(/\.[^.]+$/, '')}.webp`)
    if (fs.existsSync(mini) && fs.statSync(mini).mtimeMs >= fs.statSync(fpath).mtimeMs) return mini
    if (_miniGerando.has(mini)) return await _miniGerando.get(mini)
    const p = (async () => {
      fs.mkdirSync(dir, { recursive: true })
      await _sharp(fpath, { failOn: 'none', animated: false })
        .rotate().resize({ width: larg, withoutEnlargement: true })
        .webp({ quality: 78 }).toFile(mini + '.tmp')
      fs.renameSync(mini + '.tmp', mini)
      return mini
    })().catch(e => { log('⚠️', `Miniatura de ${fname} falhou: ${e.message}`); return null })
      .finally(() => _miniGerando.delete(mini))
    _miniGerando.set(mini, p)
    return await p
  } catch (e) { return null }
}

// Banners do cardápio gravados como texto base64 dentro da config da loja
// (jeito antigo) viram arquivos na pasta de uploads. Um vídeo de banner em
// base64 passava do limite de 8MB e fazia TODO "Salvar alterações" do
// cardápio público dar erro 502 — além de pesar no carregamento do cardápio
// e na memória do servidor. Roda uma vez ao ligar; loja já convertida é pulada.
function _migrarBannersBase64() {
  const extDe = { 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mp4', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' }
  const paraArquivo = (dataUrl, tid, i) => {
    const m = String(dataUrl).match(/^data:([\w/+.-]+);base64,([\s\S]+)$/)
    if (!m) return null
    const ext = extDe[m[1].toLowerCase()] || (m[1].startsWith('video/') ? 'mp4' : 'jpg')
    const nome = `banner-${String(tid).replace(/[^\w-]/g, '')}-${Date.now()}-${i}.${ext}`
    fs.mkdirSync(UPLOADS_DIR, { recursive: true })
    fs.writeFileSync(path.join(UPLOADS_DIR, nome), Buffer.from(m[2], 'base64'))
    return `/uploads/${nome}`
  }
  let lojas = []
  try {
    lojas = db.prepare(`SELECT tenant_id, store_banners, store_banner_url FROM store_config
      WHERE store_banners LIKE '%"data:%' OR store_banner_url LIKE 'data:%'`).all()
  } catch (e) { log('⚠️', 'Converter banners: ' + e.message); return }
  for (const l of lojas) {
    try {
      const trocados = new Map() // mesmo base64 → mesmo arquivo
      let banners = []
      try { banners = JSON.parse(l.store_banners || '[]') } catch (e) { banners = [] }
      if (!Array.isArray(banners)) banners = []
      banners = banners.map((b, i) => {
        if (!b || typeof b.url !== 'string' || !b.url.startsWith('data:')) return b
        const url = trocados.get(b.url) || paraArquivo(b.url, l.tenant_id, i)
        if (!url) return b
        trocados.set(b.url, url)
        return { ...b, url }
      })
      let principal = l.store_banner_url
      if (typeof principal === 'string' && principal.startsWith('data:')) {
        principal = trocados.get(principal) || paraArquivo(principal, l.tenant_id, 'p') || principal
      }
      db.prepare('UPDATE store_config SET store_banners=?, store_banner_url=? WHERE tenant_id=?')
        .run(JSON.stringify(banners), principal, l.tenant_id)
      marcarDirty()
      log('🖼️', `Banners da loja ${l.tenant_id} convertidos em arquivo (${trocados.size})`)
    } catch (e) { log('⚠️', `Converter banners da loja ${l.tenant_id}: ${e.message}`) }
  }
}
// Mesma coisa para fotos de produto e de categoria gravadas como base64: o
// app do garçom e o cardápio baixavam todas de uma vez ao abrir.
function _migrarFotosBase64() {
  const extDe = { 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' }
  for (const tabela of ['menu_items', 'categories']) {
    let linhas = []
    try { linhas = db.prepare(`SELECT id, tenant_id, image_url FROM ${tabela} WHERE image_url LIKE 'data:image/%'`).all() } catch (e) { continue }
    let n = 0
    for (const l of linhas) {
      try {
        const m = String(l.image_url).match(/^data:(image\/[\w+.-]+);base64,([\s\S]+)$/)
        if (!m) continue
        const nome = `${tabela === 'menu_items' ? 'item' : 'cat'}-${String(l.tenant_id).replace(/[^\w-]/g, '')}-${l.id}-${Date.now()}.${extDe[m[1].toLowerCase()] || 'jpg'}`
        fs.mkdirSync(UPLOADS_DIR, { recursive: true })
        fs.writeFileSync(path.join(UPLOADS_DIR, nome), Buffer.from(m[2], 'base64'))
        db.prepare(`UPDATE ${tabela} SET image_url=? WHERE id=?`).run(`/uploads/${nome}`, l.id)
        n++
      } catch (e) { log('⚠️', `Converter foto ${tabela} ${l.id}: ${e.message}`) }
    }
    if (n) { marcarDirty(); log('🖼️', `${n} foto(s) de ${tabela === 'menu_items' ? 'produto' : 'categoria'} convertidas em arquivo`) }
  }
}
setTimeout(() => { _migrarBannersBase64(); _migrarFotosBase64() }, 3000)

// Deixa a imagem pronta das lojas que usam WuzAPI logo depois que o
// servidor sobe — assim a primeira mensagem do dia já sai com ela.
setTimeout(async () => {
  try {
    const lojas = db.prepare(`SELECT t.id FROM tenants t JOIN store_config s ON s.tenant_id=t.id WHERE t.ativo=1 AND s.whatsapp_provider='wuzapi'`).all()
    for (const l of lojas) await _ogGerar(l.id).catch(() => {})
    if (lojas.length) log('🖼️', `Imagens do card do cardápio prontas (${lojas.length} lojas)`)
  } catch (e) { log('⚠️', 'Preparar imagens do card falhou:', e.message) }
}, 45000)
async function _handleOgImage(req, res, upath) {
  const m = upath.match(/^\/api\/og-image\/(.+)-([0-9a-f]{12})\.jpg$/)
  if (!m) return false
  const tid = decodeURIComponent(m[1])
  const arq = await _ogGerar(tid)
  if (arq && fs.existsSync(arq)) {
    res.setHeader('Content-Type', 'image/jpeg')
    res.setHeader('Cache-Control', 'public, max-age=604800')
    res.writeHead(200); fs.createReadStream(arq).pipe(res); return true
  }
  // Sem Chromium disponível: usa a logo da loja (ou o ícone padrão)
  const d = _ogDadosLoja(tid)
  const logo = d?.logo || ''
  const destino = logo.startsWith('data:') ? logoUrlServer(tid) : (logo ? (logo.startsWith('/') ? PUBLIC_BASE_URL + logo : logo) : `${PUBLIC_BASE_URL}/favicon-cardapio.png`)
  res.writeHead(302, { Location: destino }); res.end()
  return true
}

// O que a rota de arquivos estáticos (no fim do servidor) se recusa a entregar.
// Uploads não passam por ela: saem por /uploads/, direto da pasta de uploads.
const _ESTATICO_BLOQUEADO = new RegExp([
  '(^|/)(data|\\.dev-data|node_modules|\\.git|\\.github|app-tv-android|app-tablet-android)(/|$)',
  '\\.(jks|keystore|kts|gradle)$',
  '\\.(db|db-wal|db-shm|sqlite|sqlite3|sql|log|env|bak)$',
  '^/?(server|routes|site-admin|marketing-flows|suporte-vendas-bot|tenant-wa|wuzapi|order-message|phone-utils|limpar-links-externos|limpar-movimentos-cancelados|tv-indoor|outdoor|outdoor-cobranca|fotos-externas|wa-card-foto|estima|estima-dados|hub-connector)\\.js$',
  '^/?(package|package-lock|site-padrao)\\.json$',
  '^/?(Dockerfile|nixpacks\\.toml)$'
].join('|'), 'i')

function serveStatic(req,res,fpath,ext) {
  try {
    const etag=getEtag(fpath), isHtml=ext==='.html', isScript=['.js','.css'].includes(ext)
    res.setHeader('Cache-Control',(isHtml||isScript)?'no-cache':'public, max-age=604800, immutable')
    res.setHeader('ETag',etag)
    if(req.headers['if-none-match']===etag){res.writeHead(304);res.end();return}
    res.setHeader('Content-Type',MIME[ext]||'text/plain')
    if(['.html','.js','.css'].includes(ext)){
      const content=fs.readFileSync(fpath), ae=req.headers['accept-encoding']||''
      if(ae.includes('gzip')){zlib.gzip(content,(err,buf)=>{if(err){res.writeHead(200);res.end(content);return};res.setHeader('Content-Encoding','gzip');res.setHeader('Vary','Accept-Encoding');res.writeHead(200);res.end(buf)});return}
      res.writeHead(200);res.end(content);return
    }
    // Vídeo: atende pedido de trecho (Range). Sem isto o navegador não deixa avançar nem
    // voltar o vídeo, e o Safari do iPhone pode se recusar a tocar.
    if(ext==='.mp4'||ext==='.webm'){
      const tam=fs.statSync(fpath).size
      res.setHeader('Accept-Ranges','bytes')
      const rg=/^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range||'').trim())
      if(rg&&(rg[1]||rg[2])){
        const ini=rg[1]?parseInt(rg[1],10):Math.max(0,tam-parseInt(rg[2],10))
        const fim=(rg[1]&&rg[2])?Math.min(parseInt(rg[2],10),tam-1):tam-1
        if(ini>fim||ini>=tam){res.setHeader('Content-Range',`bytes */${tam}`);res.writeHead(416);res.end();return}
        res.setHeader('Content-Range',`bytes ${ini}-${fim}/${tam}`)
        res.setHeader('Content-Length',fim-ini+1)
        res.writeHead(206);fs.createReadStream(fpath,{start:ini,end:fim}).pipe(res);return
      }
      res.setHeader('Content-Length',tam)
    }
    res.writeHead(200);fs.createReadStream(fpath).pipe(res)
  } catch{res.writeHead(404);res.end('Not found')}
}

// ── Ícones padrão de açougue (cortes/preparo) — compartilhados por TODOS
// os tenants, servidos como arquivo estático de cardapio/img/. Editáveis
// só pelo superadmin (não por tenant). _iconesVersion muda a cada upload
// e a cada reinício do servidor, servindo de cache-buster (os arquivos
// estáticos têm cache de 7 dias no navegador — sem isso, a troca de um
// ícone não apareceria pra quem já tinha visitado o cardápio antes).
let _iconesVersion = Date.now()
const ICONES_PADRAO_VALIDOS = new Set([
  'cortes/bifefino.png',
  'cortes/bifegrosso.png',
  'cortes/bifemedio.png',
  'cortes/cubos.png',
  'cortes/espeto.png',
  'cortes/grelha.png',
  'cortes/inteira.png',
  'cortes/moida-2x.png',
  'cortes/peca.png',
  'cortes/picado.png',
  'cortes/postas.png',
  'cortes/strogonoff.png',
  'cortes/tiras.png',
  'cortes/tirinhas.png',
  'tags/airfryer.png',
  'tags/churrasco.png',
  'tags/dia_a_dia.png',
  'tags/ensopado.png',
  'tags/espeto.png',
  'tags/forno.png',
  'tags/frigideira.png',
  'tags/grellhar.png',
  'tags/panela.png',
  'tags/smoker.png',
  'tags/wind.png',
  'ocasiao/churrasco.png',
  'ocasiao/dia_a_dia.png',
  'ocasiao/final_semana.png',
  'ocasiao/festas.png',
  'ocasiao/especial.png',
  'ocasiao/semana.png',
])
// Vídeos das "Formas de preparo" (tags) — recurso exclusivo dessa seção,
// não existe pra cortes. Um único arquivo por preparo (sem variante
// claro/escuro: filmagem real não faz sentido invertida pro tema escuro).
const ICONES_VIDEO_TAGS_KEYS = ['airfryer','churrasco','dia_a_dia','ensopado','espeto','forno','frigideira','grellhar','panela','smoker','wind']
const ICONES_VIDEO_VALIDOS = new Set(ICONES_VIDEO_TAGS_KEYS.map(k => `tags/${k}.mp4`))
for (const v of ICONES_VIDEO_VALIDOS) ICONES_PADRAO_VALIDOS.add(v)
const MAX_ICONE_VIDEO_BYTES = 10 * 1024 * 1024 // 10MB
// Corpo em base64 fica ~37% maior que o arquivo original + folga pro resto do JSON
const MAX_ICONE_VIDEO_BODY_BYTES = Math.ceil(MAX_ICONE_VIDEO_BYTES * 1.4) + 64 * 1024

const server = http.createServer(async (req,res) => {
  res.req = req
  res.setHeader('Access-Control-Allow-Origin','*')
  res.setHeader('Access-Control-Allow-Methods','GET,POST,PATCH,DELETE,OPTIONS')
  res.setHeader('Access-Control-Allow-Headers','Content-Type,Prefer,apikey,Authorization,x-tenant-id,x-finance-auth,x-user-id')
  if(req.method==='OPTIONS'){res.writeHead(200);res.end();return}
  // Sincronia entre aparelhos do gestor: toda alteração salva com sucesso
  // avisa as telas abertas da mesma loja (celular ↔ computador) para
  // recarregarem a página que estiver aberta.
  if(req.method!=='GET'&&req.method!=='HEAD'&&req.headers['x-tenant-id']){
    const _gsTid=String(req.headers['x-tenant-id']), _gsOrigem=String(req.headers['x-rt-origem']||'').slice(0,40)
    res.on('finish',()=>{ if(res.statusCode<400) _gestorSyncAvisar(_gsTid, req.url, _gsOrigem) })
  }

  const url    = new URL(req.url,`http://localhost:${PORT}`)
  const upath  = url.pathname.replace(/\/$/,'')||'/'
  const params = url.searchParams

  // Rate limit global básico por IP — não se aplica a SSE (conexão longa) nem
  // a arquivos estáticos, só a chamadas de API. Mitiga flood/DoS simples.
  if (upath.startsWith('/api/') || upath.startsWith('/rest/v1/')) {
    if (!checkRateLimit('flood:' + clientIp(req), 300, 60 * 1000)) {
      send(res, 429, { error: 'Muitas requisições. Tente novamente em instantes.' }); return
    }
  }

  if(upath.startsWith('/sse/')){sseSubscribe(decodeURIComponent(upath.slice(5)),res);return}
  if(req.method==='GET'&&upath==='/api/tenant-info'){const info=handleTenantInfo(params);send(res,info.error?404:200,info);return}


  if(req.method==='POST'&&upath==='/api/finance-auth/verify'){
    const tid=req.headers['x-tenant-id']||''
    if(!tid){send(res,400,{error:'x-tenant-id obrigatorio'});return}
    const body=await readBody(req)
    const senha=String(body.senha||'')
    if(!senha){send(res,400,{error:'Informe a senha'});return}
    // Usa a MESMA verificação do login normal (verifyPassword), que aceita
    // tanto o formato novo (scrypt$salt$hash) quanto o legado (SHA256 puro).
    // Antes comparava só SHA256 direto na query — funcionava apenas
    // enquanto a senha nunca tivesse sido migrada; assim que o gestor
    // logava uma vez no painel (o que migra a senha pro formato novo),
    // a senha "parava de funcionar" aqui mesmo estando correta.
    const candidatos=db.prepare(`
      SELECT id,nome,email,role,tenant_id,senha_hash
      FROM sys_users
      WHERE tenant_id=? AND ativo=1
        AND role IN ('gestor','admin','superadmin')
      ORDER BY CASE role WHEN 'gestor' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END
    `).all(tid)
    const user=candidatos.find(u=>verifyPassword(senha,u.senha_hash))
    if(!user){send(res,401,{error:'Senha do gestor incorreta'});return}
    if(precisaMigrarHash(user.senha_hash)){
      try{ db.prepare('UPDATE sys_users SET senha_hash=? WHERE id=?').run(hashPassword(senha),user.id) }catch(_){}
    }
    const access=criarFinanceAccess(user, body.user_id || req.headers['x-user-id'] || '')
    send(res,200,{ok:true,token:access.token,expires_at:access.expires_at,ttl_ms:access.ttl_ms,authorized_by:user.nome||'Gestor'})
    return
  }

  // ── Manifest PWA dinâmico para o garçom (por tenant) ──
  if(req.method==='POST'&&upath==='/api/pwa-install'){
    try {
      const body = await readBody(req)
      const slug = String(body.slug || '').trim()
      const deviceId = String(body.device_id || '').trim().slice(0, 64)
      if (!slug || !deviceId) { send(res, 400, { error: 'Dados incompletos' }); return true }
      const t = db.prepare('SELECT id FROM tenants WHERE slug=? AND ativo=1').get(slug)
      if (!t) { send(res, 404, { error: 'Loja não encontrada' }); return true }
      // Garante a tabela também aqui (camada extra) — se por qualquer
      // motivo ela não tiver sido criada na inicialização, cria agora em
      // vez de falhar. CREATE TABLE IF NOT EXISTS é seguro de rodar toda
      // vez, não recria nem apaga nada se já existir.
      db.exec(`CREATE TABLE IF NOT EXISTS pwa_installs (id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id TEXT NOT NULL, device_id TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now')), UNIQUE(tenant_id, device_id))`)
      // UNIQUE(tenant_id,device_id) evita contar o mesmo aparelho 2x se o
      // evento de instalação disparar mais de uma vez por qualquer motivo.
      db.prepare('INSERT OR IGNORE INTO pwa_installs (tenant_id, device_id) VALUES (?,?)').run(t.id, deviceId)
      send(res, 200, { ok: true })
    } catch(e) { send(res, 500, { error: e.message }) }
    return true
  }
  if(req.method==='GET'&&upath==='/api/manifest-cardapio'){
    const tid=params.get('tenant')||''
    const slug=params.get('slug')||''
    let t=null
    if(slug) t=db.prepare('SELECT id,nome,slug,segmento FROM tenants WHERE slug=? AND ativo=1').get(slug)
    else if(tid) t=db.prepare('SELECT id,nome,slug,segmento FROM tenants WHERE id=? AND ativo=1').get(tid)
    const cfg=t?db.prepare('SELECT store_name,store_cor,store_logo_url FROM store_config WHERE tenant_id=?').get(t.id):null
    const nome=cfg?.store_name||t?.nome||'Cardápio'
    const cor=cfg?.store_cor||'#f97316'
    const baseAtual = t?.segmento==='acougue' ? BUTCHERBOX_BASE_URL : PUBLIC_BASE_URL
    // Se o logo estiver salvo como base64 no banco, usa a rota que serve
    // como imagem de verdade — o manifest precisa de uma URL de ícone
    // confiável (data URI funciona instável em ícone de PWA instalado).
    const logoRaw = cfg?.store_logo_url || ''
    const logo = logoRaw.startsWith('data:') ? logoUrlServer(t.id) : (logoRaw || `${baseAtual}/favicon-cardapio.png`)
    // start_url/scope usam /l/<slug> — um CAMINHO de verdade, diferente
    // por loja. Isso é o que realmente evita a colisão entre apps
    // instalados: o Android decide se um link abre dentro de um app já
    // instalado com base no CAMINHO da URL, não no que vem depois do "?".
    // Com todas as lojas em /index.html?slug=X, o caminho era idêntico
    // pra todo mundo e um app instalado "roubava" o link de outra loja.
    const startSlug=t?.slug||slug||tid
    const startUrl=startSlug?`/l/${encodeURIComponent(startSlug)}`:`/index.html`
    const manifest={
      id:startUrl,
      name:nome,
      short_name:nome.length>12?nome.substring(0,12):nome,
      description:`Cardápio digital — ${nome}`,
      start_url:startUrl,
      scope:startUrl,
      display:'standalone',
      background_color:'#f8f9fb',
      theme_color:cor,
      orientation:'portrait-primary',
      icons:[
        {src:logo,sizes:'192x192',type:'image/png',purpose:'any'},
        {src:logo,sizes:'512x512',type:'image/png',purpose:'any maskable'}
      ]
    }
    res.writeHead(200,{'Content-Type':'application/manifest+json','Cache-Control':'no-cache'})
    res.end(JSON.stringify(manifest))
    return
  }
  if(req.method==='GET'&&upath==='/api/manifest-garcom'){
    const tid=params.get('t')||params.get('tenant')||''
    const slug=params.get('slug')||''
    let t=null
    if(tid) t=db.prepare('SELECT id,nome,slug FROM tenants WHERE id=? AND ativo=1').get(tid)
    else if(slug) t=db.prepare('SELECT id,nome,slug FROM tenants WHERE slug=? AND ativo=1').get(slug)
    const cfg=t?db.prepare('SELECT store_name,store_logo_url FROM store_config WHERE tenant_id=?').get(t.id):null
    const nome=cfg?.store_name||t?.nome||'Garçom'
    const logo=cfg?.store_logo_url||'/favicon-garcom.png'
    const startSlug=t?.slug||slug||tid
    const startUrl=startSlug?`/garcom.html?t=${startSlug}`:`/garcom.html`
    const manifest={
      name:`${nome} — Garçom`,
      short_name:nome.length>12?nome.substring(0,12):nome,
      description:`App do garçom — ${nome}`,
      start_url:startUrl,
      display:'standalone',
      background_color:'#111113',
      theme_color:'#111113',
      orientation:'portrait-primary',
      icons:[
        {src:logo,sizes:'512x512',type:'image/png',purpose:'any maskable'}
      ]
    }
    res.writeHead(200,{'Content-Type':'application/manifest+json','Cache-Control':'no-cache'})
    res.end(JSON.stringify(manifest))
    return
  }
  if(req.method==='GET'&&upath==='/api/tenant-slug'){const tid=req.headers['x-tenant-id']||params.get('tenant_id')||'';if(!tid){send(res,400,{error:'x-tenant-id obrigatório'});return};const row=db.prepare('SELECT slug FROM tenants WHERE id=?').get(tid);send(res,200,{slug:row?.slug||'',link:row?linkCardapioTenant(tid):''});return}
  if(req.method==='GET'&&upath==='/api/tenant-info-gestor'){const tid=req.headers['x-tenant-id']||params.get('tenant_id')||'';if(!tid){send(res,400,{error:'x-tenant-id obrigatório'});return};const row=db.prepare('SELECT id,nome,slug,plano,ativo,expires_at,valor_mensalidade,valor_mensalidade_expira_em,COALESCE(cobranca_pct,0) AS cobranca_pct FROM tenants WHERE id=?').get(tid);if(!row){send(res,404,{error:'Tenant não encontrado'});return};const cfg=db.prepare('SELECT store_name FROM store_config WHERE tenant_id=?').get(tid);send(res,200,{...row,store_name:cfg?.store_name||row.nome||''});return}

  // ── Histórico de pedidos (busca com filtros) ──
  if(req.method==='GET'&&upath==='/api/historico-pedidos'){
    const tid=req.headers['x-tenant-id']||params.get('tenant_id')||''
    if(!tid){send(res,400,{error:'x-tenant-id obrigatório'});return}
    const q=params.get('q')||'', status=params.get('status')||'', de=params.get('de')||'', ate=params.get('ate')||'', page=parseInt(params.get('page')||'1'), limit=parseInt(params.get('limit')||'50')
    let where='tenant_id=?', vals=[tid]
    { const _c=_sqlEscondeTaxaAdm(); if(_c) where+=' AND '+_c }
    if(status){where+=' AND status=?';vals.push(status)}
    // Datas do filtro = dias de Brasília (UTC-3). O banco grava em UTC no
    // formato "AAAA-MM-DD HH:MM:SS"; antes o filtro usava "AAAA-MM-DDT…", que
    // na comparação de texto deixava de fora o próprio dia (filtrar 01/12 a
    // 01/12 trazia 0 pedidos). Aceita "AAAA-MM-DD" com ou sem hora junto.
    const _diaBR=(v,soma)=>{const m=String(v).match(/^(\d{4})-(\d{2})-(\d{2})/);if(!m)return null;return new Date(Date.UTC(+m[1],+m[2]-1,+m[3]+soma,3,0,0)).toISOString().replace('T',' ').slice(0,19)}
    const _de=de?_diaBR(de,0):null, _ate=ate?_diaBR(ate,1):null
    if(_de){where+=' AND created_at>=?';vals.push(_de)}
    if(_ate){where+=' AND created_at<?';vals.push(_ate)}
    if(q){where+=' AND (client LIKE ? OR phone LIKE ? OR id=? OR order_num=?)';vals.push(`%${q}%`,`%${q}%`,parseInt(q)||0,parseInt(q)||0)}
    const total=db.prepare(`SELECT COUNT(*) as cnt FROM orders WHERE ${where}`).get(...vals)?.cnt||0
    const rows=db.prepare(`SELECT id,order_num,client,phone,addr,items,total,taxa,pag,troco,status,mesa_num,garcom_nome,cupom_code,cupom_desc,created_at FROM orders WHERE ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`).all(...vals,limit,(page-1)*limit)
    rows.forEach(r=>{try{r.items=JSON.parse(r.items)}catch{}})
    // Pedido cujo Pix foi usado para pagar a taxa de serviço: quanto abateu e quanto ficou faltando
    if(rows.some(r=>String(r.pag||'').toLowerCase().startsWith('pix'))&&handleRoutes.taxaServicoRepasses){
      try{
        const porPedido=new Map()
        for(const x of handleRoutes.taxaServicoRepasses(db,tid).values()) if(x.order_id) porPedido.set(Number(x.order_id),x)
        rows.forEach(r=>{const x=porPedido.get(Number(r.id)); if(x) r.taxa_repasse={valor:x.valor,faltava:x.faltava,falta_depois:x.falta_depois}})
      }catch{}
    }
    send(res,200,{orders:rows,total,page,pages:Math.ceil(total/limit)})
    return
  }

  // ── Excluir pedido do histórico (irreversível) ──
  // Protegido pela senha do gestor (mesma trava da área financeira, x-finance-auth).
  // Remove o pedido por completo E qualquer lançamento financeiro (movimentos)
  // ligado a ele, pra garantir que nunca mais conte em nenhum relatório —
  // seja o pedido cancelado, entregue ou finalizado.
  if(req.method==='POST'&&upath==='/api/historico-pedidos/excluir'){
    const tid=req.headers['x-tenant-id']||params.get('tenant_id')||''
    if(!tid){send(res,400,{error:'x-tenant-id obrigatório'});return}
    const finAuth=validarFinanceAccess(req,tid)
    if(!finAuth){sendFinanceLocked(res);return}
    const body=await readBody(req)
    const orderId=parseInt(body.order_id)||0
    if(!orderId){send(res,400,{error:'order_id obrigatório'});return}
    try{
      const order=db.prepare('SELECT * FROM orders WHERE id=? AND tenant_id=?').get(orderId,tid)
      if(!order){send(res,404,{error:'Pedido não encontrado'});return}

      const cfg=db.prepare('SELECT order_num_offset FROM store_config WHERE tenant_id=?').get(tid)
      const numPedido=numeroPedidoComOffset(order,cfg?.order_num_offset)

      // Remove qualquer movimento financeiro ligado a esse pedido (entrada original
      // e eventuais estornos), pra não sobrar rastro nenhum no financeiro.
      const movsApagados=db.prepare(
        `DELETE FROM movimentos WHERE tenant_id=? AND (
           (tipo='entrada' AND (description LIKE ? OR description LIKE ?))
           OR (description LIKE ?)
         )`
      ).run(tid, `Pedido #${numPedido} –%`, `Pedido #${numPedido} -%`, `Estorno — Pedido #${numPedido}%`)

      // Reverte estatísticas do cliente, se contabilizadas
      if(order.customer_id){
        const valorPago=parseFloat(order.total||0)+parseFloat(order.taxa||0)
        db.prepare(`UPDATE customers SET orders_count = MAX(0, orders_count - 1),
                    total_spent = MAX(0, total_spent - ?) WHERE id=?`).run(valorPago,order.customer_id)
      }

      db.prepare('DELETE FROM order_status_history WHERE tenant_id=? AND order_id=?').run(tid,orderId)
      db.prepare('DELETE FROM orders WHERE id=? AND tenant_id=?').run(orderId,tid)

      // Log de auditoria em arquivo — quem excluiu, quando, e o que foi removido.
      try{
        const linha=`${new Date().toISOString()} | tenant=${tid} | user=${req.headers['x-user-id']||finAuth.session_user_id||'?'} | pedido #${numPedido} (id=${orderId}) | status_era=${order.status} | valor=R$${(parseFloat(order.total||0)+parseFloat(order.taxa||0)).toFixed(2)} | movimentos_removidos=${movsApagados.changes}\n`
        fs.appendFileSync(path.join(path.dirname(DB_PATH),'exclusoes-pedidos.log'),linha)
      }catch(e){ log('⚠️','[hist-excluir] log de auditoria falhou:',e.message) }

      marcarDirty()
      sseBroadcast(`orders-rt:${tid}`,'orders:DELETE',{id:orderId})
      send(res,200,{ok:true,movimentos_removidos:movsApagados.changes})
    }catch(e){ send(res,500,{error:e.message}) }
    return
  }

  // ── Exportar relatório CSV completo ──
  if(req.method==='GET'&&upath==='/api/exportar-relatorio'){
    const tid=req.headers['x-tenant-id']||params.get('tenant_id')||''
    if(!tid){send(res,400,{error:'x-tenant-id obrigatório'});return}
    if(!validarFinanceAccess(req,tid)){sendFinanceLocked(res);return}
    const de=params.get('de')||'', ate=params.get('ate')||''
    if(!de||!ate){send(res,400,{error:'Informe de e ate'});return}
    const _cTaxa=_sqlEscondeTaxaAdm()
    const orders=db.prepare(`SELECT id,order_num,client,phone,addr,items,total,taxa,pag,status,mesa_num,garcom_nome,created_at FROM orders WHERE tenant_id=? AND created_at>=? AND created_at<=? ${_cTaxa?'AND '+_cTaxa:''} ORDER BY created_at ASC`).all(tid,de,ate+'T23:59:59.999Z')
    const movs=db.prepare(`SELECT id,description,tipo,val,pag,time,created_at FROM movimentos WHERE tenant_id=? AND created_at>=? AND created_at<=? ORDER BY created_at ASC`).all(tid,de,ate+'T23:59:59.999Z')
    const contas=db.prepare(`SELECT id,descricao,valor,vencimento,categoria,status,pago_em FROM contas_pagar WHERE tenant_id=? AND vencimento>=? AND vencimento<=? ORDER BY vencimento ASC`).all(tid,de,ate)
    const entregas=db.prepare(`
      SELECT e.id,e.order_id,e.status,e.valor_pedido,e.valor_receber,e.comissao,e.recebido,e.problema,
             e.assigned_at,e.saiu_at,e.entregue_at,e.created_at,
             o.order_num,o.client,o.phone,o.addr,o.pag,
             d.nome as entregador_nome
      FROM entregas e
      LEFT JOIN orders o ON o.id=e.order_id AND o.tenant_id=e.tenant_id
      LEFT JOIN entregadores d ON d.id=e.entregador_id AND d.tenant_id=e.tenant_id
      WHERE e.tenant_id=? AND e.created_at>=? AND e.created_at<=?
      ORDER BY e.created_at ASC
    `).all(tid,de,ate+'T23:59:59.999Z')
    const rotas=db.prepare(`
      SELECT r.id,r.status,r.pedidos_count,r.total_pedidos,r.dinheiro_previsto,r.comissao_total,
             r.iniciado_em,r.finalizado_em,r.obs,r.created_at,
             d.nome as entregador_nome
      FROM rotas_entrega r
      LEFT JOIN entregadores d ON d.id=r.entregador_id AND d.tenant_id=r.tenant_id
      WHERE r.tenant_id=? AND r.created_at>=? AND r.created_at<=?
      ORDER BY r.created_at ASC
    `).all(tid,de,ate+'T23:59:59.999Z')
    const estoqueMovs=db.prepare(`
      SELECT m.id,m.tipo,m.qty,m.saldo_antes,m.saldo_depois,m.origem,m.note,m.created_at,
             e.name as ingrediente,e.unit,
             mi.name as produto,
             o.order_num,o.client
      FROM estoque_movimentos m
      LEFT JOIN estoque e ON e.id=m.estoque_id AND e.tenant_id=m.tenant_id
      LEFT JOIN menu_items mi ON mi.id=m.item_id AND mi.tenant_id=m.tenant_id
      LEFT JOIN orders o ON o.id=m.order_id AND o.tenant_id=m.tenant_id
      WHERE m.tenant_id=? AND m.created_at>=? AND m.created_at<=?
      ORDER BY m.created_at ASC
    `).all(tid,de,ate+'T23:59:59.999Z')
    orders.forEach(r=>{try{r.items=JSON.parse(r.items)}catch{}})
    send(res,200,{orders,movimentos:movs,contas_pagar:contas,entregas,rotas_entrega:rotas,estoque_movimentos:estoqueMovs})
    return
  }

  if(upath==='/status'){send(res,200,{ok:true,uptime:Math.floor(process.uptime()),db:'sqlite-multitenant',version:'4.0.0',backup:fs.existsSync(BACKUP_PATH)?fs.statSync(BACKUP_PATH).mtime:null});return}
  if(req.method==='POST'&&upath==='/api/order-status'){await handleOrderStatus(req,res);return}

  // ── Estoque: entrada/saída/ajuste manual e histórico ─────
  if(upath==='/api/estoque/movimentar'||upath==='/api/estoque/movimentos'){
    const tid=req.headers['x-tenant-id']||params.get('tenant_id')||''
    if(!tid){send(res,400,{error:'x-tenant-id obrigatório'});return}
    if(!validarSessaoGestor(req,tid,'estoque')){send(res,401,{error:'Sessão de gestor inválida ou expirada. Faça login novamente.'});return}
    try{
      if(req.method==='GET'&&upath==='/api/estoque/movimentos'){send(res,200,estoqueListarMovimentos(tid,params));return}
      if(req.method==='POST'&&upath==='/api/estoque/movimentar'){
        const r=estoqueMovimentarManual(tid,await readBody(req))
        const st=r.status||200; delete r.status
        send(res,st,r);return
      }
    }catch(e){log('⚠️','/api/estoque:',e.message);send(res,500,{error:'Não foi possível concluir a movimentação'});return}
    send(res,405,{error:'Método não permitido'});return
  }

  // ── Adicionais esgotados (global por tenant) ─────────────
  // Normaliza nome (lowercase + trim + sem acento) para garantir match independente de digitação
  const _normAddon = (s) => String(s||'').toLowerCase().trim().normalize('NFD').replace(/[\u0300-\u036f]/g,'')
  if(upath==='/api/addons-esgotados'){
    const tid=req.headers['x-tenant-id']||params.get('tenant_id')||''
    if(!tid){send(res,400,{error:'x-tenant-id obrigatório'});return}
    if(req.method==='GET'){
      // Público — qualquer um pode consultar (cardápio precisa)
      const rows=db.prepare('SELECT nome_norm,nome_original FROM addons_esgotados WHERE tenant_id=?').all(tid)
      send(res,200,{esgotados:rows.map(r=>r.nome_norm),items:rows});return
    }
    if(req.method==='POST'){
      const body=await readBody(req)
      const nome=String(body.nome||'').trim()
      if(!nome){send(res,400,{error:'nome obrigatório'});return}
      const norm=_normAddon(nome)
      db.prepare('INSERT OR IGNORE INTO addons_esgotados (tenant_id,nome_norm,nome_original) VALUES (?,?,?)').run(tid,norm,nome)
      emit(tid,'addons_esgotados',{nome_norm:norm,nome_original:nome},'INSERT')
      marcarDirty();send(res,200,{ok:true,nome_norm:norm});return
    }
    if(req.method==='DELETE'){
      const nome=params.get('nome')||(await readBody(req).catch(()=>({}))).nome||''
      if(!nome){send(res,400,{error:'nome obrigatório'});return}
      const norm=_normAddon(nome)
      db.prepare('DELETE FROM addons_esgotados WHERE tenant_id=? AND nome_norm=?').run(tid,norm)
      emit(tid,'addons_esgotados',{nome_norm:norm},'DELETE')
      marcarDirty();send(res,200,{ok:true});return
    }
  }

  // ── Cashback ─────────────────────────────────────────────
  if(upath==='/api/cashback/config'){
    const tid=req.headers['x-tenant-id']||params.get('tenant_id')||''
    if(!tid){send(res,400,{error:'x-tenant-id obrigatório'});return}
    if(req.method==='GET'){
      const cfg=db.prepare('SELECT cashback_config FROM store_config WHERE tenant_id=?').get(tid)
      const parsed=(() => { try { return JSON.parse(cfg?.cashback_config||'{}') } catch { return {} } })()
      send(res,200,parsed);return
    }
    if(req.method==='POST'||req.method==='PATCH'){
      const body=await readBody(req)
      const cfgStr=JSON.stringify({ativo:!!body.ativo,pct:parseFloat(body.pct)||0,min_pedido:parseFloat(body.min_pedido)||0,validade_dias:parseInt(body.validade_dias)||0})
      db.prepare('INSERT INTO store_config (tenant_id,cashback_config) VALUES (?,?) ON CONFLICT(tenant_id) DO UPDATE SET cashback_config=excluded.cashback_config').run(tid,cfgStr)
      marcarDirty();send(res,200,{ok:true});return
    }
  }
  if(req.method==='GET'&&upath==='/api/cashback/saldo'){
    const tid=req.headers['x-tenant-id']||params.get('tenant_id')||''
    const phone=(params.get('phone')||'').replace(/\D/g,'')
    if(!tid||!phone){send(res,400,{error:'tenant_id e phone obrigatórios'});return}
    const phoneSql = phoneLookupSql('phone')
    const cust=db.prepare(`SELECT cashback_saldo FROM customers WHERE tenant_id=? AND ${phoneSql} ORDER BY id DESC LIMIT 1`).get(tid,...phoneLookupArgs(phone))
    send(res,200,{saldo:parseFloat(cust?.cashback_saldo||0)});return
  }
  if(req.method==='POST'&&upath==='/api/cashback/usar'){
    const tid=req.headers['x-tenant-id']||params.get('tenant_id')||''
    const body=await readBody(req)
    const phone=(body.phone||'').replace(/\D/g,'')
    const valor=parseFloat(body.valor)||0
    if(!tid||!phone||valor<=0){send(res,400,{error:'Parâmetros inválidos'});return}
    const phoneSql = phoneLookupSql('phone')
    const cust=db.prepare(`SELECT id,cashback_saldo FROM customers WHERE tenant_id=? AND ${phoneSql} ORDER BY id DESC LIMIT 1`).get(tid,...phoneLookupArgs(phone))
    if(!cust){send(res,404,{error:'Cliente não encontrado'});return}
    // Atômico: só decrementa se o saldo ainda for >= valor (evita race condition)
    const info = db.prepare('UPDATE customers SET cashback_saldo=cashback_saldo-? WHERE id=? AND tenant_id=? AND cashback_saldo>=?').run(valor, cust.id, tid, valor)
    if (info.changes === 0) {
      const atual = db.prepare('SELECT cashback_saldo FROM customers WHERE id=?').get(cust.id)
      send(res, 400, { error: 'Saldo insuficiente', saldo: parseFloat(atual?.cashback_saldo||0) })
      return
    }
    const updated = db.prepare('SELECT cashback_saldo FROM customers WHERE id=?').get(cust.id)
    marcarDirty();send(res,200,{ok:true,saldo_restante:parseFloat(updated?.cashback_saldo||0)});return
  }
  if(req.method==='POST'&&upath==='/api/cashback/ajustar'){
    const tid=req.headers['x-tenant-id']||params.get('tenant_id')||''
    const body=await readBody(req)
    const custId=parseInt(body.customer_id)||0
    const valor=parseFloat(body.valor)||0
    if(!tid||!custId){send(res,400,{error:'Parâmetros inválidos'});return}
    db.prepare('UPDATE customers SET cashback_saldo=MAX(0,cashback_saldo+?) WHERE id=? AND tenant_id=?').run(valor,custId,tid)
    const updated=db.prepare('SELECT cashback_saldo FROM customers WHERE id=?').get(custId)
    marcarDirty();send(res,200,{ok:true,saldo:parseFloat(updated?.cashback_saldo||0)});return
  }

  // ── Cartão Fidelidade (Carimbinho) ──────────────────
  if (upath === '/api/stamp/config') {
    const tid = req.headers['x-tenant-id'] || ''
    if (!tid) { send(res, 400, { error: 'tenant_id obrigatório' }); return }
    if (req.method === 'GET') {
      const row = db.prepare('SELECT stamp_config FROM store_config WHERE tenant_id=?').get(tid)
      const cfg = (() => { try { return JSON.parse(row?.stamp_config||'{}') } catch { return {} } })()
      send(res, 200, cfg); return
    }
    if (req.method === 'POST') {
      const body = await readBody(req)
      db.prepare('INSERT INTO store_config (tenant_id,stamp_config) VALUES (?,?) ON CONFLICT(tenant_id) DO UPDATE SET stamp_config=excluded.stamp_config')
        .run(tid, JSON.stringify(body))
      marcarDirty(); send(res, 200, { ok: true }); return
    }
  }

  if (req.method === 'GET' && upath === '/api/stamp/check') {
    const tid   = req.headers['x-tenant-id'] || ''
    const phone = (params.get('phone') || '').replace(/\D/g,'')
    if (!tid || !phone) { send(res, 400, { error: 'tenant_id e phone obrigatórios' }); return }
    const row = db.prepare('SELECT stamp_config FROM store_config WHERE tenant_id=?').get(tid)
    const cfg = (() => { try { return JSON.parse(row?.stamp_config||'{}') } catch { return {} } })()
    if (!cfg.ativo || !cfg.meta_compras) { send(res, 200, { ativo: false }); return }
    const phoneSql = phoneLookupSql('phone')
    const prog = db.prepare(`SELECT compras, ultimo_resgate FROM stamp_progress WHERE tenant_id=? AND ${phoneSql} ORDER BY id DESC LIMIT 1`).get(tid, ...phoneLookupArgs(phone))
    const compras = prog?.compras || 0
    const ultimoResgate = prog?.ultimo_resgate || 0
    const comprasDesdeResgate = compras - ultimoResgate
    const meta = parseInt(cfg.meta_compras || 10)
    const elegivel = comprasDesdeResgate >= meta
    send(res, 200, {
      ativo: true,
      compras: comprasDesdeResgate,
      meta,
      elegivel,
      recompensa_tipo: cfg.recompensa_tipo || 'pedido_gratis',
      recompensa_valor: parseFloat(cfg.recompensa_valor || 0)
    }); return
  }

  if (req.method === 'POST' && upath === '/api/stamp/usar') {
    const tid  = req.headers['x-tenant-id'] || ''
    const body = await readBody(req)
    const phone = (body.phone || '').replace(/\D/g,'')
    if (!tid || !phone) { send(res, 400, { error: 'tenant_id e phone obrigatórios' }); return }
    const phone8 = phone.slice(-8)
    db.prepare(`INSERT INTO stamp_progress (tenant_id,phone,compras,ultimo_resgate) VALUES (?,?,0,0)
      ON CONFLICT(tenant_id,phone) DO UPDATE SET ultimo_resgate=compras`)
      .run(tid, phone)
    marcarDirty(); send(res, 200, { ok: true }); return
  }

  // ── Fidelidade (pontos): consulta de saldo pro cardápio público ──
  // Os pontos já eram somados a cada pedido finalizado (ver finishOrderById
  // / rota de confirmação), mas não existia nenhum jeito do CLIENTE ver
  // esse saldo no cardápio — só aparecia numa mensagem de WhatsApp depois
  // do pedido. Essa rota espelha exatamente o /api/stamp/check.
  if (req.method === 'GET' && upath === '/api/fidelidade/saldo') {
    const tid   = req.headers['x-tenant-id'] || ''
    const phone = (params.get('phone') || '').replace(/\D/g,'')
    if (!tid || !phone) { send(res, 400, { error: 'tenant_id e phone obrigatórios' }); return }
    const row = db.prepare('SELECT fid_config FROM store_config WHERE tenant_id=?').get(tid)
    const cfg = (() => { try { return JSON.parse(row?.fid_config||'{}') } catch { return {} } })()
    const ptsPorReal = parseFloat(cfg.pts_por_real || 0)
    if (!cfg.ativo || !(ptsPorReal > 0)) { send(res, 200, { ativo: false }); return }
    const phone8 = phone.slice(-8)
    const fid = db.prepare("SELECT pts, max_pts FROM fidelidade WHERE tenant_id=? AND substr(replace(replace(phone,'+',''),' ',''), -8) = ?").get(tid, phone8)
    const pts  = fid?.pts || 0
    const meta = fid?.max_pts || parseInt(cfg.meta_pts || 500)
    const faltam   = Math.max(0, meta - pts)
    const elegivel = pts >= meta
    send(res, 200, { ativo: true, pts, meta, faltam, elegivel, recompensa_reais: parseFloat(cfg.recompensa_reais || 0) }); return
  }

  // ── Fidelidade (pontos): troca dos pontos por desconto no pedido ──
  // Chamado pelo cardápio logo depois de criar o pedido em que o cliente
  // escolheu "Usar R$ X de desconto". Desconta a meta de pontos do saldo
  // de forma atômica (só se ainda tiver pontos suficientes).
  if (req.method === 'POST' && upath === '/api/fidelidade/usar') {
    const tid  = req.headers['x-tenant-id'] || ''
    const body = await readBody(req)
    const phone = String(body.phone || '').replace(/\D/g,'')
    if (!tid || !phone) { send(res, 400, { error: 'tenant_id e phone obrigatórios' }); return }
    try {
      const row = db.prepare('SELECT fid_config FROM store_config WHERE tenant_id=?').get(tid)
      const cfg = (() => { try { return JSON.parse(row?.fid_config||'{}') } catch { return {} } })()
      const recompensa = parseFloat(cfg.recompensa_reais || 0)
      if (!cfg.ativo || !(parseFloat(cfg.pts_por_real || 0) > 0) || !(recompensa > 0)) { send(res, 400, { error: 'Programa de pontos inativo' }); return }
      const phone8 = phone.slice(-8)
      const fid = db.prepare("SELECT id, pts, max_pts FROM fidelidade WHERE tenant_id=? AND substr(replace(replace(phone,'+',''),' ',''), -8) = ?").get(tid, phone8)
      const meta = parseInt(fid?.max_pts || cfg.meta_pts || 500, 10)
      if (!fid || !(meta > 0)) { send(res, 400, { error: 'Pontos insuficientes' }); return }
      const info = db.prepare('UPDATE fidelidade SET pts = pts - ?, resgates = COALESCE(resgates,0) + 1 WHERE id = ? AND pts >= ?').run(meta, fid.id, meta)
      if (!info.changes) { send(res, 400, { error: 'Pontos insuficientes' }); return }
      const atual = db.prepare('SELECT pts FROM fidelidade WHERE id=?').get(fid.id)
      log('⭐', `Fidelidade: ${phone} trocou ${meta} pts por R$ ${recompensa.toFixed(2)}${body.order_id ? ' (pedido ' + body.order_id + ')' : ''}`)
      marcarDirty()
      send(res, 200, { ok: true, valor: recompensa, pts_usados: meta, pts_restante: atual?.pts || 0 }); return
    } catch(e) { send(res, 500, { error: e.message }); return }
  }

  // ── Fidelidade: sync automático ao cadastrar/logar ───
  if (req.method === 'POST' && upath === '/api/fidelidade/sync') {
    const tid = req.headers['x-tenant-id'] || ''
    const body = await readBody(req)
    const { phone, name } = body
    if (!tid || !phone) { send(res, 400, { error: 'tenant_id e phone obrigatórios' }); return }
    try {
      const phone8 = phone.replace(/\D/g,'').slice(-8)
      // Verifica se já está no programa
      const jaExiste = db.prepare('SELECT id FROM fidelidade WHERE tenant_id=? AND phone LIKE ?').get(tid, `%${phone8}%`)
      if (!jaExiste) {
        const cfg    = db.prepare('SELECT fid_config FROM store_config WHERE tenant_id=?').get(tid)
        const fidCfg = (() => { try { return JSON.parse(cfg?.fid_config||'{}') } catch { return {} } })()
        const meta   = parseInt(fidCfg.meta_pts || 500)
        db.prepare('INSERT OR IGNORE INTO fidelidade (tenant_id,name,phone,pts,max_pts,orders_count,resgates) VALUES (?,?,?,0,?,0,0)')
          .run(tid, name || phone, phone.replace(/\D/g,''), meta)
        marcarDirty()
        log('⭐', `Fidelidade: ${name||phone} cadastrado automaticamente (${tid})`)
        send(res, 200, { ok: true, novo: true }); return
      }
      send(res, 200, { ok: true, novo: false }); return
    } catch(e) { send(res, 500, { error: e.message }); return }
  }

  // ── Cupom: validação server-side (anti-fraude) ──────────────
  // Frontend valida e calcula desconto, mas pode ser burlado. Este endpoint
  // (a) confirma que o cupom existe, está ativo, não expirado e tem usos disponíveis
  // (b) decrementa uses_left atomicamente quando consume=true (chamado ao criar pedido)
  // (c) retorna os dados oficiais (type, value, min_order) pra que o frontend recalcule
  if (req.method === 'POST' && upath === '/api/cupom/validar') {
    const tid  = req.headers['x-tenant-id'] || ''
    const body = await readBody(req)
    const code = (body.code || '').trim().toUpperCase()
    const consume = !!body.consume
    const subtotal = parseFloat(body.subtotal || 0)
    if (!tid || !code) { send(res, 400, { ok:false, error:'tenant_id e code obrigatórios' }); return }
    try {
      const cup = db.prepare(`SELECT * FROM cupons
        WHERE tenant_id=? AND UPPER(code)=? AND ativo=1`).get(tid, code)
      if (!cup) { send(res, 200, { ok:false, error:'Cupom inválido' }); return }
      // Cupom só de um cliente (voucher): confere o telefone. Sem telefone
      // ainda (cliente só aplicou no carrinho), deixa aplicar e confere de
      // novo no fechamento do pedido, quando o telefone já foi digitado.
      const _soDig = v => { const d = String(v || '').replace(/\D/g, ''); return d.startsWith('55') && d.length > 11 ? d.slice(2) : d }
      const _telCupom = _soDig(cup.cliente_phone)
      const _telCli = _soDig(body.phone)
      if (_telCupom) {
        const bate = _telCli && (_telCli === _telCupom || _telCli.slice(-8) === _telCupom.slice(-8))
        if (_telCli && !bate) { send(res, 200, { ok:false, error:'Este cupom é exclusivo de outro cliente' }); return }
        if (!_telCli && (consume || body.checkout)) { send(res, 200, { ok:false, error:'Informe seu telefone para usar este cupom' }); return }
      }
      // Produto grátis: confere se o produto ainda existe
      if (cup.type === 'produto' && cup.produto_id) {
        const it = db.prepare('SELECT id, name FROM menu_items WHERE id=? AND tenant_id=?').get(cup.produto_id, tid)
        if (!it) { send(res, 200, { ok:false, error:'O produto deste cupom não está mais no cardápio' }); return }
        if (!cup.produto_nome) cup.produto_nome = it.name
      }
      // Prêmio da raspadinha: o cliente tem o tempo que o gestor configurou
      // (contado de quando ganhou) para fazer o pedido. 1 minuto de folga para
      // quem já estava finalizando quando o relógio zerou.
      if (cup.origem === 'raspadinha') {
        try {
          const rc = db.prepare('SELECT raspadinha_config FROM store_config WHERE tenant_id=?').get(tid)
          const cfgR = rc && rc.raspadinha_config ? JSON.parse(rc.raspadinha_config) : {}
          const minR = parseInt(cfgR.validade_min, 10) || ((parseInt(cfgR.validade_horas, 10) || 24) * 60)
          const jg = db.prepare('SELECT fim_em FROM raspadinha_jogos WHERE tenant_id=? AND cupom_code=?').get(tid, cup.code)
          if (jg && jg.fim_em) {
            const lim = new Date(String(jg.fim_em).replace(' ', 'T') + 'Z').getTime() + minR * 60000 + 60000
            if (Date.now() > lim) { send(res, 200, { ok:false, error:'O tempo para usar o prêmio da raspadinha acabou' }); return }
          }
        } catch (_) {}
      }
      // Expiração
      if (cup.expires_at && String(cup.expires_at).trim()) {
        const exp = new Date(String(cup.expires_at).replace(' ', 'T') + (String(cup.expires_at).includes('Z') ? '' : 'Z'))
        if (!isNaN(exp.getTime()) && exp.getTime() < Date.now()) {
          send(res, 200, { ok:false, error:'Cupom expirado' }); return
        }
      }
      // Pedido mínimo
      if (cup.min_order && subtotal && subtotal < parseFloat(cup.min_order)) {
        send(res, 200, { ok:false, error:`Pedido mínimo de R$ ${parseFloat(cup.min_order).toFixed(2)}`, min_order: parseFloat(cup.min_order) }); return
      }
      // Usos disponíveis
      const usesLeft = (cup.uses_left === null || cup.uses_left === undefined) ? -1 : parseInt(cup.uses_left)
      if (usesLeft !== -1 && usesLeft <= 0) {
        send(res, 200, { ok:false, error:'Cupom esgotado' }); return
      }
      // Se for pra consumir, decrementa atomicamente (só se ainda houver usos)
      if (consume && usesLeft !== -1) {
        const upd = db.prepare('UPDATE cupons SET uses_left=uses_left-1 WHERE id=? AND tenant_id=? AND uses_left>0').run(cup.id, tid)
        if (upd.changes === 0) {
          // Outro pedido consumiu o último uso entre o SELECT e o UPDATE
          send(res, 200, { ok:false, error:'Cupom esgotado' }); return
        }
        marcarDirty()
        log('🎟️', `Cupom ${cup.code} usado (tenant=${tid}, restam ${usesLeft - 1})`)
      }
      send(res, 200, {
        ok: true,
        code: cup.code,
        type: cup.type,
        value: parseFloat(cup.value || 0),
        min_order: parseFloat(cup.min_order || 0),
        uses_left: usesLeft === -1 ? -1 : (consume ? usesLeft - 1 : usesLeft),
        produto_id: cup.produto_id || null,
        produto_nome: cup.produto_nome || null,
        exclusivo: !!_telCupom,
        cliente_nome: _telCupom ? (cup.cliente_nome || null) : null
      })
      return
    } catch(e) {
      log('❌', '/api/cupom/validar erro:', e.message)
      send(res, 500, { ok:false, error:'Erro interno' }); return
    }
  }

  // ── Rotas especiais — todas em routes.js ───────────────────────────────────
  const _routeCtx = { upath, params, db, send, readBody, log, sseBroadcast, marcarDirty,
    validarSessaoAdmin, criarSessaoAdmin, validarSessaoGestor, criarSessaoGestor, criarSessaoGarcom,
    hashPassword, verifyPassword, precisaMigrarHash, checkRateLimit, clientIp,
    loginRateLimited, registrarLoginFalho,
    validarFinanceAccess, fazerBackup, restaurarBackup, enviarBackupTelegram, TABELAS_BACKUP, getTenantId,
    MP_TOKEN, TAXA_PIX, BACKUP_PATH, UPLOADS_DIR,
    EVO_URL, EVO_KEY, EVO_INST, sendWA, sendWAImage, fillVars, sleep, checarAniv, handleIAWebhook, _pausaHumano,
    aplicarBaixaEstoquePedido,
    chatNormalizePhone, chatPhoneMatches, chatStatusLabel, chatOrderPublic, chatThreadPublic, chatMessagePublic,
    chatEnsureThreadFromOrder, chatEnsureThreadFromLead, chatAddMessageFromOrder, chatAddMessageToThread,
    deliveryPausaAtiva, linkCardapioTenant, isLojaAbertaServer,
    proximoOrderNum, parseRow,
    emit }
  try {
    if (upath.startsWith('/api/tv/') && await tvIndoor.handle(req, res, _routeCtx)) return
    if (upath.startsWith('/api/estima/') && await estima.handle(req, res, _routeCtx)) return
    if (upath.startsWith('/api/outdoor/') && await outdoor.handle(req, res, _routeCtx)) return
    if (await handleRoutes(req, res, _routeCtx)) return
  } catch(e) {
    log('❌', `handleRoutes exception [${req.method} ${upath}]:`, e.message)
    if (!res.writableEnded) send(res, 500, { error: 'Erro interno do servidor', detail: e.message })
    return
  }

  // Rotas especiais — não passam pelo REST engine genérico
  // (inclui rotas dos arquivos routes-*.js + as tratadas diretamente aqui)
  const _specialApis=new Set(['/api/tenant-info','/api/manifest-garcom','/api/manifest-cardapio','/api/pwa-install','/api/tenant-slug','/api/tenant-info-gestor','/api/order-status','/api/estoque/movimentar','/api/estoque/movimentos','/api/addons-esgotados','/api/customer-register','/api/customer-login','/api/customer-orders','/api/tempo-estimado','/api/criar-tenant','/api/backup','/api/restore','/api/admin-login','/api/gestor-login','/api/gestor-logout','/api/admin-logout','/api/ia-humano-assumiu','/api/rastreio-wa','/api/backup-completo-gestor','/api/pix/criar','/api/pix/status','/api/pix/vincular','/api/pix/config','/api/pix/gestor-config','/api/carteira','/api/saques/solicitar','/api/saques/meus','/api/admin/saques','/api/admin/saques/atualizar','/api/admin/mp-config','/api/gestor/mp-config','/api/admin/pix-toggle','/api/cashback/config','/api/cashback/saldo','/api/cashback/usar','/api/cashback/ajustar','/api/stamp/config','/api/stamp/check','/api/stamp/usar','/api/fidelidade/sync','/api/fidelidade/saldo','/api/fidelidade/usar','/api/cupom/validar','/api/cartao/criar','/api/cartao/status','/api/cartao/public-key','/api/garcom-login','/api/entregador-login','/api/entregador/me','/api/entregador/entregas','/api/entregador/disponiveis','/api/entregador/adicionar-entregas','/api/entregador/entregas/ordem','/api/entregador/status','/api/entregador/mensagem','/api/entregador/localizacao','/api/radio/send','/api/radio/garcons','/api/radio/messages','/api/radio/audio/','/api/tenant-segmento','/api/print','/api/printers','/api/print-queue/heartbeat','/api/print-queue/pending','/api/print-queue/status','/api/print-queue/job','/api/print-queue/pdf','/api/historico-pedidos','/api/historico-pedidos/excluir','/api/exportar-relatorio','/api/entregadores/salvar','/api/entregas/dashboard','/api/entregas/atribuir','/api/entregas/status','/api/rotas-entrega/criar','/api/rotas-entrega/status','/api/order-status-history','/api/icones-version','/api/admin/icone-padrao','/api/favoritos','/api/favoritos/toggle'])
  if((upath.startsWith('/api/')&&!_specialApis.has(upath)&&!upath.startsWith('/api/evo')&&!upath.startsWith('/api/radio/audio/')&&!upath.startsWith('/api/store-logo/')&&!upath.startsWith('/api/og-image/'))||upath.startsWith('/rest/v1/')){
    try {
      const table=upath.split('/')[upath.startsWith('/rest/v1/')?3:2],body=['POST','PATCH'].includes(req.method)?await readBody(req):{}
      await handleREST(req,res,table,params,body)
    } catch(e) {
      if (!res.writableEnded) send(res, e.message?.includes('excede o limite') ? 413 : 500, { error: e.message || 'Erro interno' })
    }
    return
  }

  if(req.method==='POST'&&upath.startsWith('/storage/v1/object/')){
    // Upload requer x-tenant-id ou sessão admin válida
    const uploadTid = req.headers['x-tenant-id']
    if (!uploadTid && !validarSessaoAdmin(req)) { send(res,401,{error:'Não autorizado'}); return }
    await handleUpload(req,res); return
  }

  if(req.method==='DELETE'&&upath.startsWith('/storage/v1/object/')){
    // Exclusão definitiva do arquivo em disco — requer x-tenant-id ou sessão admin válida
    const delTid = req.headers['x-tenant-id']
    if (!delTid && !validarSessaoAdmin(req)) { send(res,401,{error:'Não autorizado'}); return }
    const fname = path.basename(upath.split('?')[0]).replace(/[^a-zA-Z0-9._-]/g, '_')
    // Segurança: um tenant só pode apagar arquivo com o próprio prefixo (ex: 7_1699999999.mp4)
    if (delTid && !fname.startsWith(`${delTid}_`)) { send(res,403,{error:'Arquivo não pertence a este tenant'}); return }
    try {
      const fpath = path.join(UPLOADS_DIR, fname)
      if (fs.existsSync(fpath)) fs.unlinkSync(fpath)
      log('🗑️', `Upload removido: ${fname}`)
      send(res,200,{ok:true})
    } catch(e) { send(res,500,{error:e.message}) }
    return
  }

  if(req.method==='GET'&&upath==='/api/icones-version'){
    // videoTags: quais "formas de preparo" têm vídeo customizado no lugar
    // do ícone estático — usa a CHAVE DE ARQUIVO (ex.: "grellhar"), porque
    // o admin.html também consome esse mesmo endpoint e casa por essa
    // chave. O cardápio do cliente (cardapio-acougue.js) é quem faz a
    // conversão pro id real do preparo ("grelhar") do lado dele.
    const videoTags = ICONES_VIDEO_TAGS_KEYS.filter(k => fs.existsSync(path.join(ICONES_PADRAO_DIR,'tags',`${k}.mp4`)))
    // photoTags: preparos cujo admin já subiu uma FOTO real (PNG) no lugar do
    // ícone padrão (linha preta simples) — o front usa isso pra não aplicar
    // o filtro brightness(0)+invert(1) (pensado só pro ícone de linha) em
    // cima de uma foto colorida, senão ela vira um quadrado branco.
    const photoTags = ICONES_VIDEO_TAGS_KEYS.filter(k => fs.existsSync(path.join(ICONES_PADRAO_DIR,'tags',`${k}.png`)))
    send(res,200,{version:_iconesVersion,videoTags,photoTags}); return
  }


  if(req.method==='POST'&&upath==='/api/admin/icone-padrao'){
    if (!validarSessaoAdmin(req)) { send(res,401,{error:'Não autorizado'}); return }
    try {
      const body = await readBody(req, MAX_ICONE_VIDEO_BODY_BYTES)
      const arquivo = String(body.arquivo||'')
      if (!ICONES_PADRAO_VALIDOS.has(arquivo)) { send(res,400,{error:'Ícone inválido'}); return }
      const ehVideo = ICONES_VIDEO_VALIDOS.has(arquivo)
      const base64 = String(body.data||'').split(',').pop()
      const buffer = Buffer.from(base64,'base64')
      if (!buffer.length) { send(res,400,{error: ehVideo ? 'Vídeo vazio' : 'Imagem vazia'}); return }
      const limiteBytes = ehVideo ? MAX_ICONE_VIDEO_BYTES : 2*1024*1024
      if (buffer.length > limiteBytes) { send(res,413,{error: ehVideo ? 'Vídeo muito grande (máx 10MB)' : 'Imagem muito grande (máx 2MB)'}); return }
      // Aceita PNG ou JPEG — checa os bytes de verdade do arquivo (não o
      // nome), porque o arquivo sempre é salvo com nome ".png" pra combinar
      // com o resto do sistema (que espera essa extensão em todo lugar),
      // mesmo quando o conteúdo enviado é um JPEG de verdade.
      if (!ehVideo) {
        const ehPng  = buffer.length >= 8 && buffer[0]===0x89 && buffer[1]===0x50 && buffer[2]===0x4E && buffer[3]===0x47
        const ehJpeg = buffer.length >= 3 && buffer[0]===0xFF && buffer[1]===0xD8 && buffer[2]===0xFF
        if (!ehPng && !ehJpeg) { send(res,400,{error:'Envie uma imagem PNG ou JPEG válida'}); return }
      }
      // Grava no volume persistente (ICONES_PADRAO_DIR), não em cardapio/img —
      // essa pasta faz parte do código-fonte e some a cada novo deploy.
      const fpath = path.join(ICONES_PADRAO_DIR,arquivo)
      fs.mkdirSync(path.dirname(fpath), { recursive: true })
      fs.writeFileSync(fpath, buffer)
      _iconesVersion = Date.now()
      log('🖼️', `${ehVideo ? 'Vídeo' : 'Ícone'} padrão atualizado por admin: ${arquivo}`)
      send(res,200,{ok:true,version:_iconesVersion})
    } catch(e) { send(res,e.message?.includes('excede o limite') ? 413 : 500,{error:e.message}) }
    return
  }

  if(req.method==='DELETE'&&upath==='/api/admin/icone-padrao'){
    if (!validarSessaoAdmin(req)) { send(res,401,{error:'Não autorizado'}); return }
    try {
      const body = await readBody(req)
      const arquivo = String(body.arquivo||(req.headers['x-arquivo']||''))
      // Só permite remover vídeos (a remoção de imagem padrão não faz
      // sentido — sempre tem que existir um ícone base pra cada preparo).
      if (!ICONES_VIDEO_VALIDOS.has(arquivo)) { send(res,400,{error:'Arquivo inválido'}); return }
      const fpath = path.join(ICONES_PADRAO_DIR,arquivo)
      if (fs.existsSync(fpath)) fs.unlinkSync(fpath)
      _iconesVersion = Date.now()
      log('🗑️', `Vídeo padrão removido por admin: ${arquivo}`)
      send(res,200,{ok:true,version:_iconesVersion})
    } catch(e) { send(res,500,{error:e.message}) }
    return
  }

  // Serve ícones padrão de açougue: se o admin já customizou, o arquivo
  // persistido em ICONES_PADRAO_DIR tem prioridade; senão cai pro arquivo
  // padrão do código-fonte via rota estática genérica, mais abaixo.
  if(req.method==='GET'&&upath.startsWith('/cardapio/img/')){
    const rel = upath.slice('/cardapio/img/'.length)
    if (ICONES_PADRAO_VALIDOS.has(rel)) {
      const customPath = path.join(ICONES_PADRAO_DIR, rel)
      if (fs.existsSync(customPath)) {
        // O arquivo sempre é salvo com nome ".png" (pra combinar com o resto
        // do sistema), mesmo quando o admin subiu um JPEG de verdade — então
        // não dá pra confiar na extensão do nome pra saber o tipo de
        // verdade. Lê só os primeiros bytes (rápido) pra descobrir se é PNG
        // ou JPEG e mandar o Content-Type certo pro navegador.
        let extReal = path.extname(customPath)
        if (extReal === '.png') {
          try {
            const fd = fs.openSync(customPath, 'r')
            const head = Buffer.alloc(3)
            fs.readSync(fd, head, 0, 3, 0)
            fs.closeSync(fd)
            if (head[0] === 0xFF && head[1] === 0xD8 && head[2] === 0xFF) extReal = '.jpg'
          } catch(e) {}
        }
        serveStatic(req,res,customPath,extReal); return
      }
    }
  }


  if(req.method==='GET'&&(upath.startsWith('/uploads/')||upath.startsWith('/storage/v1/object/public/'))){
    const fname=path.basename(upath),fpath=path.join(UPLOADS_DIR,fname)
    // Versão reduzida da foto (?w=480): foto de celular de 4000px no tamanho
    // original pesa no 4G do cliente e derruba o Chrome do celular do garçom
    // (cada foto ocupa ~48MB de memória). Sem o sharp instalado, entrega a original.
    const _wMini = parseInt(new URL(req.url, 'http://x').searchParams.get('w'), 10)
    if (_wMini > 0 && /\.(jpe?g|png|webp|gif|bmp)$/i.test(fname) && fs.existsSync(fpath)) {
      const mini = await _fotoMini(fpath, fname, _wMini)
      if (mini) {
        res.setHeader('Content-Type','image/webp');res.setHeader('Cache-Control','public, max-age=2592000')
        res.writeHead(200);fs.createReadStream(mini).pipe(res);return
      }
    }
    if(fs.existsSync(fpath)){
      const ext=path.extname(fpath).toLowerCase()
      res.setHeader('Content-Type',MIME[ext]||'application/octet-stream');res.setHeader('Cache-Control','public, max-age=2592000')
      // Vídeo: entrega por trechos (Range). Vídeo gravado no celular guarda o
      // índice no fim do arquivo; sem trechos o Chrome não consegue tocar e o
      // banner/vídeo do produto some (o Safari do iPhone também exige isso).
      if(ext==='.mp4'||ext==='.webm'){
        const tam=fs.statSync(fpath).size
        res.setHeader('Accept-Ranges','bytes')
        const rg=/^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range||'').trim())
        if(rg&&(rg[1]||rg[2])){
          const ini=rg[1]?parseInt(rg[1],10):Math.max(0,tam-parseInt(rg[2],10))
          const fim=(rg[1]&&rg[2])?Math.min(parseInt(rg[2],10),tam-1):tam-1
          if(ini>fim||ini>=tam){res.setHeader('Content-Range',`bytes */${tam}`);res.writeHead(416);res.end();return}
          res.setHeader('Content-Range',`bytes ${ini}-${fim}/${tam}`)
          res.setHeader('Content-Length',fim-ini+1)
          res.writeHead(206);fs.createReadStream(fpath,{start:ini,end:fim}).pipe(res);return
        }
        res.setHeader('Content-Length',tam)
      }
      res.writeHead(200);fs.createReadStream(fpath).pipe(res)
    }
    else{res.writeHead(404);res.end('Not found')}
    return
  }

  // ── Página pública de captura de leads via link de indicação ──
  // /indicacao/CODIGO → serve indicacao.html (a página lê o código da URL
  // e busca info do indicador via /api/indicacao/info/{codigo})
  if(req.method==='GET'&&upath.startsWith('/indicacao/')){
    const fpath=path.join(__dirname,'indicacao.html')
    if(fs.existsSync(fpath)){serveStatic(req,res,fpath,'.html');return}
  }

  // ── Página da oferta Black Friday (para os anúncios) ──
  if(req.method==='GET'&&(upath==='/blackfriday'||upath==='/blackfriday/'||upath==='/black-friday')){
    const fpath=path.join(__dirname,'blackfriday.html')
    if(fs.existsSync(fpath)){serveStatic(req,res,fpath,'.html');return}
  }

  // ── TV indoor: player para TV com navegador (sem o app Android) ──
  // ── Outdoor: painel do anunciante ──
  if(req.method==='GET'&&(upath==='/outdoor'||upath==='/outdoor/')){
    const fpath=path.join(__dirname,'outdoor.html')
    if(fs.existsSync(fpath)){serveStatic(req,res,fpath,'.html');return}
  }
  // ── Tela da cozinha (KDS): pedidos em preparo em tempo real ──
  if(req.method==='GET'&&(upath==='/cozinha'||upath==='/cozinha/')){
    const fpath=path.join(__dirname,'cozinha.html')
    if(fs.existsSync(fpath)){serveStatic(req,res,fpath,'.html');return}
  }
  if(req.method==='GET'&&(upath==='/tv'||upath==='/tv/')){
    const fpath=path.join(__dirname,'tv.html')
    if(fs.existsSync(fpath)){serveStatic(req,res,fpath,'.html');return}
  }
  // ── Cupom por link (Marketing → Cupom por link) ──
  // /c/<token>: conta quem abriu e manda para o cardápio da loja com o cupom
  // (?cupom=CODIGO&lk=token). O cardápio guarda o cupom e ele entra sozinho
  // no carrinho. Robôs de pré-visualização (WhatsApp, Instagram...) não contam.
  if(req.method==='GET'&&/^\/c\/[\w-]{4,40}\/?$/.test(upath)){
    const token=upath.split('/')[2]
    let destino='/'
    try{
      const lk=db.prepare('SELECT * FROM cupom_links WHERE token=?').get(token)
      const tn=lk?db.prepare('SELECT slug FROM tenants WHERE id=?').get(lk.tenant_id):null
      if(lk&&tn&&tn.slug){
        destino='/'+encodeURIComponent(tn.slug)
        if(lk.ativo){
          destino+='?cupom='+encodeURIComponent(lk.cupom_code||'')+'&lk='+encodeURIComponent(token)
          const ua=String(req.headers['user-agent']||'')
          const robo=/bot|crawl|spider|preview|facebookexternalhit|whatsapp|telegram|slack|discord|skype|curl|wget|headless/i.test(ua)
          if(!robo&&req.method==='GET'){
            const ck=String(req.headers.cookie||'').match(/(?:^|;\s*)ef_v=([\w-]{6,40})/)
            const vis=ck?ck[1]:require('crypto').randomBytes(9).toString('base64url')
            if(!ck) res.setHeader('Set-Cookie',`ef_v=${vis}; Path=/; Max-Age=31536000; SameSite=Lax`)
            db.prepare(`INSERT INTO cupom_link_visitas (tenant_id, link_id, visitante, tipo) VALUES (?, ?, ?, 'clique')`).run(lk.tenant_id,lk.id,vis)
            marcarDirty()
          }
        }
      }
    }catch(e){ log('❌','/c/ link de cupom:',e.message) }
    res.writeHead(302,{Location:destino,'Cache-Control':'no-store'}); res.end(); return
  }
  // App Android do tablet da mesa (Cardápio de Mesa): estimafood-mesa.apk na raiz ou nos uploads
  if(req.method==='GET'&&(upath==='/app-tablet'||upath==='/app-tablet.apk')){
    const fpath=['estimafood-mesa.apk','app-tablet.apk'].flatMap(n=>[path.join(UPLOADS_DIR,n),path.join(__dirname,n)]).find(f=>fs.existsSync(f))
    if(!fpath){ res.writeHead(404,{'Content-Type':'text/html; charset=utf-8'}); res.end('<meta name="viewport" content="width=device-width"><p style="font-family:sans-serif;padding:24px">O app do tablet ainda não está disponível. Fale com a EstimaFood.</p>'); return }
    res.setHeader('Content-Type','application/vnd.android.package-archive')
    res.setHeader('Content-Disposition','attachment; filename="cardapio-de-mesa.apk"')
    res.setHeader('Content-Length',fs.statSync(fpath).size)
    res.setHeader('Cache-Control','no-cache')
    fs.createReadStream(fpath).pipe(res); return
  }
  // App Android da TV (VisseTV): coloque o vissetv.apk na pasta de uploads
  // (ou na pasta do projeto) e a TV baixa por este endereço curto
  if(req.method==='GET'&&(upath==='/app-tv'||upath==='/app-tv.apk')){
    const fpath=['vissetv.apk','estimafood-tv.apk'].flatMap(n=>[path.join(UPLOADS_DIR,n),path.join(__dirname,n)]).find(f=>fs.existsSync(f))
    if(fpath){
      res.setHeader('Content-Type','application/vnd.android.package-archive')
      res.setHeader('Content-Disposition','attachment; filename="vissetv.apk"')
      res.setHeader('Content-Length',fs.statSync(fpath).size)
      res.setHeader('Cache-Control','no-cache')
      res.writeHead(200);fs.createReadStream(fpath).pipe(res);return
    }
    res.writeHead(404,{'Content-Type':'text/plain; charset=utf-8'});res.end('O app da TV ainda não foi colocado no servidor.');return
  }

  if(req.method==='GET'&&(upath==='/admin'||upath==='/admin/')){
    const fpath=path.join(__dirname,'admin.html')
    if(fs.existsSync(fpath)){serveStatic(req,res,fpath,'.html');return}
  }

  if(req.method==='GET'&&(upath==='/indicador'||upath==='/indicador/')){
    const fpath=path.join(__dirname,'indicador.html')
    if(fs.existsSync(fpath)){serveStatic(req,res,fpath,'.html');return}
  }

  if(req.method==='GET'&&(upath==='/entregador'||upath==='/entregador/')){
    const fpath=path.join(__dirname,'entregador.html')
    if(fs.existsSync(fpath)){serveStatic(req,res,fpath,'.html');return}
  }

  // ── Cardápio público: favicon/preview de link com a cara da loja ──────
  // WhatsApp, Instagram etc. leem as tags og:* e o favicon direto do HTML
  // (não executam JS), então isso só pode ser feito aqui no servidor,
  // antes de mandar o arquivo — trocando os placeholders por dados reais
  // da loja (nome, descrição, logo) com base no slug/tenant do link.
  if (req.method === 'GET' && upath.startsWith('/api/store-logo/')) {
    if (_handleStoreLogo(req, res, upath)) return
  }
  if (req.method === 'GET' && upath.startsWith('/api/og-image/')) {
    if (await _handleOgImage(req, res, upath)) return
  }

  const _lPathMatch = upath.match(/^\/l\/([^/]+)\/?$/)
  // Link curto da loja: /<slug>
  const _curtoMatch = !_lPathMatch && req.method === 'GET' ? upath.match(/^\/([A-Za-z0-9][A-Za-z0-9_-]{1,79})\/?$/) : null
  const _slugCurto = _curtoMatch && _slugServeLinkCurto(_curtoMatch[1]) ? _curtoMatch[1] : ''
  if (req.method === 'GET' && (upath === '/' || upath === '/index.html' || _lPathMatch || _slugCurto)) {
    const slugQ = _lPathMatch ? decodeURIComponent(_lPathMatch[1]) : (_slugCurto || params.get('slug') || '')
    const tenantQ = params.get('tenant') || ''
    let t = null
    if (slugQ) t = db.prepare('SELECT id,nome,slug,segmento FROM tenants WHERE slug=? AND ativo=1').get(slugQ)
    else if (tenantQ) t = db.prepare('SELECT id,nome,slug,segmento FROM tenants WHERE id=? AND ativo=1').get(tenantQ)
    if (t) {
      try {
        const cfg = db.prepare('SELECT store_name,store_descricao,store_logo_url FROM store_config WHERE tenant_id=?').get(t.id)
        const nome = _escHtmlAttr(cfg?.store_name || t.nome || 'Cardápio')
        const descricao = _escHtmlAttr(cfg?.store_descricao || 'Confira o cardápio digital e faça seu pedido online.')
        const baseAtual = t.segmento === 'acougue' ? BUTCHERBOX_BASE_URL : PUBLIC_BASE_URL
        // Se o logo foi salvo como data URL (base64), usa a rota que serve
        // ele como arquivo de verdade — data URI não funciona em og:image.
        // Se já for uma URL normal (http/https), usa direto.
        const logoRaw = cfg?.store_logo_url || ''
        const logo = logoRaw.startsWith('data:')
          ? _escHtmlAttr(logoUrlServer(t.id))
          : (logoRaw ? _escHtmlAttr(logoRaw.startsWith('/') ? baseAtual + logoRaw : logoRaw) : `${baseAtual}/favicon-cardapio.png`)
        const pageUrl = _escHtmlAttr(linkCardapioTenant(t.id))
        // Card do link (WhatsApp etc.): imagem larga com capa, logo e nome.
        // Já começa a gerar agora, pra ficar pronta quando pedirem a imagem.
        const ogImg = _escHtmlAttr(ogImagemUrl(t.id, baseAtual) || logo)
        _ogGerar(t.id).catch(() => {})
        let html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf-8')
        html = html.replace(/<!--OG_FAVICON-->[\s\S]*?<!--\/OG_FAVICON-->/, `<link rel="icon" type="image/png" href="${logo}">`)
        html = html.replace(/<!--OG_MANIFEST-->[\s\S]*?<!--\/OG_MANIFEST-->/, `<link rel="manifest" href="/api/manifest-cardapio?slug=${encodeURIComponent(t.slug || t.id)}"><link rel="apple-touch-icon" href="${logo}">`)
        html = html.replace(/<!--OG_TITLE-->[\s\S]*?<!--\/OG_TITLE-->/, `<title>${nome}</title>`)
        html = html.replace(/<!--OG_TAGS-->[\s\S]*?<!--\/OG_TAGS-->/, [
          `<meta property="og:type" content="website">`,
          `<meta property="og:title" content="${nome}">`,
          `<meta property="og:description" content="${descricao}">`,
          `<meta property="og:site_name" content="${nome}">`,
          `<meta property="og:image" content="${ogImg}">`,
          `<meta property="og:image:type" content="image/jpeg">`,
          `<meta property="og:image:width" content="1200">`,
          `<meta property="og:image:height" content="630">`,
          `<meta property="og:url" content="${pageUrl}">`,
          `<meta name="twitter:card" content="summary_large_image">`,
          `<meta name="twitter:title" content="${nome}">`,
          `<meta name="twitter:description" content="${descricao}">`,
          `<meta name="twitter:image" content="${ogImg}">`
        ].join('\n'))
        // Link curto: o cardápio (lado do navegador) lê a loja pelo ?slug=.
        // Troca o endereço na barra antes de qualquer script rodar.
        if (_slugCurto) {
          const destino = JSON.stringify('/index.html?slug=' + encodeURIComponent(t.slug))
          html = html.replace('<head>', `<head><script>try{history.replaceState(null,'',${destino}+(location.search?'&'+location.search.slice(1):'')+location.hash)}catch(e){location.replace(${destino})}</script>`)
        }
        res.setHeader('Content-Type', 'text/html; charset=utf-8')
        res.setHeader('Cache-Control', 'no-cache')
        res.writeHead(200)
        res.end(html)
        return
      } catch (e) { log('⚠️', 'Falha ao injetar preview do cardápio:', e.message) }
    }
  }

  if(req.method==='GET'){
    const fname=upath==='/'?'index.html':upath.slice(1),fpath=path.join(__dirname,fname)
    // Banco de dados, backups, código do servidor e configuração nunca saem como
    // arquivo estático. Sem isto, /data/estima.db (o banco inteiro) e /server.js
    // podiam ser baixados por qualquer pessoa, sem login.
    if(_ESTATICO_BLOQUEADO.test(fname)){res.writeHead(404);res.end('Not found');return}
    if(fs.existsSync(fpath)&&!fname.includes('..')){serveStatic(req,res,fpath,path.extname(fpath));return}
  }


  send(res,404,{ok:false,error:`Rota não encontrada: ${req.method} ${upath}`})
})

try { tvIndoor.init({ db, log, UPLOADS_DIR }) } catch (e) { log('⚠️', '[TV] não iniciou: ' + e.message) }
try { estima.init({ db, log }) } catch (e) { log('⚠️', '[ESTIMA] não iniciou: ' + e.message) }
try { outdoor.init({ db, log, UPLOADS_DIR }, tvIndoor) } catch (e) { log('⚠️', '[OUTDOOR] não iniciou: ' + e.message) }
server.listen(PORT,()=>{
  log('🚀',`Servidor rodando na porta ${PORT}`)
  log('🏢',`Multi-tenant · SQLite`)
})


setInterval(checarAniv,60000)
setTimeout(checarAniv,5000)

setInterval(checarPedidoPerdido, 60000)
setTimeout(checarPedidoPerdido, 15000)

function shutdown(){fazerBackup(true);db.close();server.close();process.exit(0)}
process.on('SIGTERM',shutdown)
process.on('SIGINT',shutdown)
