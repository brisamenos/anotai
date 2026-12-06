// Grava o backup.json numa linha de execução separada (worker_threads).
// O servidor principal continua atendendo pedidos, cardápio e WhatsApp
// normalmente enquanto o backup roda aqui. O arquivo gerado é o mesmo de antes:
// {"ts":"...","tabelas":{"tabela":[linhas...], ...}}
'use strict'
const { parentPort, workerData } = require('worker_threads')
const fs = require('fs')
const Database = require('better-sqlite3')

const { DB_PATH, BACKUP_PATH, TABELAS, LIMITE_TEXTO } = workerData
const BLOCO = 1000

function rodar() {
  const t0 = Date.now()
  const tmp = BACKUP_PATH + '.tmp'
  const db = new Database(DB_PATH, { readonly: true, fileMustExist: true })
  // Foto do banco congelada no instante em que o backup começa (WAL)
  db.exec('BEGIN')
  db.prepare('SELECT 1 FROM sqlite_master LIMIT 1').get()
  const fd = fs.openSync(tmp, 'w')
  let total = 0, bytes = 0
  const porTabela = []
  const escrever = txt => { fs.writeSync(fd, txt) }
  try {
    escrever(`{"ts":${JSON.stringify(new Date().toISOString())},"tabelas":{`)
    let primeiraTabela = true
    for (const t of TABELAS) {
      escrever(`${primeiraTabela ? '' : ','}${JSON.stringify(t)}:[`)
      primeiraTabela = false
      let primeiraLinha = true, bytesTabela = 0
      const gravar = rows => {
        if (!rows.length) return
        const txt = (primeiraLinha ? '' : ',') + rows.map(r => {
          if ('__rid' in r) delete r.__rid
          return JSON.stringify(r)
        }).join(',')
        primeiraLinha = false
        bytesTabela += txt.length
        total += rows.length
        escrever(txt)
      }
      try {
        // Textos enormes (imagens em base64 etc.) já saem nulos direto do banco,
        // sem serem carregados na memória — mesma regra de antes (> 50.000).
        const cols = db.prepare(`PRAGMA table_info("${t}")`).all().map(c => c.name)
        if (cols.length) {
          const sel = cols.map(c => {
            const q = '"' + String(c).replace(/"/g, '""') + '"'
            return `CASE WHEN typeof(${q})='text' AND length(${q})>${LIMITE_TEXTO} THEN NULL ELSE ${q} END AS ${q}`
          }).join(', ')
          let stmt = null
          try { stmt = db.prepare(`SELECT rowid AS __rid, ${sel} FROM "${t}" WHERE rowid > ? ORDER BY rowid LIMIT ${BLOCO}`) } catch (e) { stmt = null }
          if (stmt) {
            let ultimo = Number.MIN_SAFE_INTEGER
            for (;;) {
              const rows = stmt.all(ultimo)
              if (!rows.length) break
              ultimo = rows[rows.length - 1].__rid
              gravar(rows)
              if (rows.length < BLOCO) break
            }
          } else {
            // Tabela sem rowid: lê inteira (são tabelas pequenas)
            gravar(db.prepare(`SELECT ${sel} FROM "${t}"`).all())
          }
        }
      } catch (e) { /* tabela que não existe neste banco fica vazia, como antes */ }
      escrever(']')
      bytes += bytesTabela
      porTabela.push([t, bytesTabela])
    }
    escrever('}}')
    fs.closeSync(fd)
    fs.renameSync(tmp, BACKUP_PATH)
  } catch (e) {
    try { fs.closeSync(fd) } catch {}
    try { fs.unlinkSync(tmp) } catch {}
    throw e
  } finally {
    try { db.exec('COMMIT') } catch {}
    try { db.close() } catch {}
  }
  porTabela.sort((x, y) => y[1] - x[1])
  return { total, bytes, ms: Date.now() - t0, maiores: porTabela.slice(0, 3) }
}

try {
  parentPort.postMessage({ ok: true, info: rodar() })
} catch (e) {
  parentPort.postMessage({ ok: false, erro: e.message })
}
