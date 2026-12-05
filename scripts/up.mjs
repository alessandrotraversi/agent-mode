#!/usr/bin/env node
// npm run up: sobe o Balcão inteiro DESTA cópia (clone ou worktree).
//
//  1. instala dependências (npm ci, respeitando os lockfiles) se faltarem
//  2. ativa o hook de pre-commit (git config core.hooksPath .githooks)
//  3. sobe o Postgres da cópia (docker compose -p balcao-<id>) numa porta livre
//  4. aplica as migrations e a seed (idempotente)
//  5. sobe API, worker e front em portas livres, com anexos em .balcao/uploads
//  6. espera tudo responder e imprime os endereços
//
// Pode rodar de novo sem derrubar: reinicia os processos desta cópia e
// reaproveita portas, banco e anexos. Para derrubar: npm run down.

import { spawn, spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { compose, DIR_ESTADO, encerrarGrupo, escolherPorta, gravarEstado, identidade, lerEstado, RAIZ } from './lib/copia.mjs'

const id = identidade()
const estado = lerEstado()
const passo = (msg) => console.log(`\n» ${msg}`)

function falhar(msg) {
  console.error(`\nERRO: ${msg}`)
  process.exit(1)
}

function rodar(cmd, args, { cwd = RAIZ, env = {}, silencioso = false } = {}) {
  const r = spawnSync(cmd, args, { cwd, env: { ...process.env, ...env }, stdio: silencioso ? 'pipe' : 'inherit', encoding: 'utf8' })
  if (r.status !== 0) {
    if (silencioso) process.stderr.write((r.stdout || '') + (r.stderr || ''))
    falhar(`comando falhou (${r.status}): ${cmd} ${args.join(' ')} [em ${path.relative(RAIZ, cwd) || '.'}]`)
  }
  return r.stdout
}

// ------------------------------------------------------------------ 0. pré-requisitos

passo(`Balcão: subindo a cópia ${id.id} (${RAIZ})`)
const [maior] = process.versions.node.split('.').map(Number)
if (maior < 22) falhar(`Node.js 22 ou superior é necessário (atual: ${process.version})`)
if (spawnSync('docker', ['compose', 'version'], { stdio: 'ignore' }).status !== 0) falhar('docker compose não encontrado. Instale o Docker e deixe o daemon rodando.')
if (spawnSync('docker', ['info'], { stdio: 'ignore' }).status !== 0) falhar('o daemon do Docker não está respondendo (docker info falhou).')

// ------------------------------------------------------------------ 1. dependências

const hashLock = (dir) => crypto.createHash('sha1').update(fs.readFileSync(path.join(RAIZ, dir, 'package-lock.json'))).digest('hex')
for (const dir of ['.', 'api', 'web']) {
  const marca = path.join(RAIZ, dir, 'node_modules', '.balcao-lock')
  const hash = hashLock(dir)
  const atual = fs.existsSync(marca) ? fs.readFileSync(marca, 'utf8') : ''
  if (atual !== hash) {
    passo(`instalando dependências de ${dir === '.' ? 'raiz (ferramentas dos gates)' : dir + '/'} com npm ci`)
    rodar('npm', ['ci', '--no-audit', '--no-fund', '--loglevel=error'], { cwd: path.join(RAIZ, dir) })
    fs.writeFileSync(marca, hash)
  }
}
passo('gerando o Prisma Client')
rodar(path.join(RAIZ, 'api/node_modules/.bin/prisma'), ['generate'], { cwd: path.join(RAIZ, 'api'), silencioso: true })

// ------------------------------------------------------------------ 2. hook do git

if (spawnSync('git', ['rev-parse', '--git-dir'], { cwd: RAIZ, stdio: 'ignore' }).status === 0) {
  spawnSync('git', ['config', 'core.hooksPath', '.githooks'], { cwd: RAIZ })
  for (const h of fs.readdirSync(path.join(RAIZ, '.githooks'))) fs.chmodSync(path.join(RAIZ, '.githooks', h), 0o755)
}

// ------------------------------------------------------------------ 3. processos antigos desta cópia

const anteriores = estado.processos || {}
if (Object.keys(anteriores).length) passo('reiniciando os processos desta cópia que ainda estavam no ar')
for (const [nome, pid] of Object.entries(anteriores)) await encerrarGrupo(pid, nome)
estado.processos = {}
gravarEstado(estado)

// ------------------------------------------------------------------ 4. Postgres da cópia

passo('subindo o Postgres desta cópia')
const reservadas = new Set()
let portaDb = null
try {
  const atual = compose(id, ['port', 'db', '5432']).trim()
  const m = atual.match(/:(\d+)\s*$/m)
  if (m) portaDb = Number(m[1]) // container desta cópia já está no ar: mantém a porta
} catch {
  portaDb = null
}
if (!portaDb) portaDb = await escolherPorta(estado.portas?.db, 5432, reservadas)
reservadas.add(portaDb)

const envCompose = { BALCAO_DB_PORT: String(portaDb), BALCAO_DB_NAME: id.banco }
try {
  compose(id, ['up', '-d', '--wait', 'db'], envCompose, { stdio: 'inherit' })
} catch {
  // versões antigas do compose não têm --wait
  compose(id, ['up', '-d', 'db'], envCompose, { stdio: 'inherit' })
}
let pronto = false
for (let i = 0; i < 90 && !pronto; i++) {
  try {
    // -h 127.0.0.1: só responde quando o Postgres definitivo (TCP) está no ar
    compose(id, ['exec', '-T', 'db', 'pg_isready', '-h', '127.0.0.1', '-U', 'balcao', '-d', id.banco], envCompose)
    pronto = true
  } catch {
    await new Promise((r) => setTimeout(r, 1000))
  }
}
if (!pronto) falhar(`o Postgres não ficou pronto. Veja: docker compose -p ${id.projetoCompose} logs db`)

const DATABASE_URL = `postgresql://balcao:balcao@localhost:${portaDb}/${id.banco}`

// ------------------------------------------------------------------ 5. migrations e seed

passo('aplicando migrations')
for (let tentativa = 1; ; tentativa++) {
  const r = spawnSync(path.join(RAIZ, 'api/node_modules/.bin/prisma'), ['migrate', 'deploy'], {
    cwd: path.join(RAIZ, 'api'),
    env: { ...process.env, DATABASE_URL },
    encoding: 'utf8',
  })
  if (r.status === 0) {
    console.log((r.stdout || '').trim().split('\n').slice(-1)[0])
    break
  }
  if (tentativa >= 5) {
    process.stderr.write((r.stdout || '') + (r.stderr || ''))
    falhar('prisma migrate deploy falhou')
  }
  await new Promise((res) => setTimeout(res, 2000))
}
passo('carregando a seed (idempotente)')
rodar(path.join(RAIZ, 'api/node_modules/.bin/tsx'), ['prisma/seed.ts'], { cwd: path.join(RAIZ, 'api'), env: { DATABASE_URL } })

// ------------------------------------------------------------------ 6. API, worker e front

const portaApi = await escolherPorta(estado.portas?.api, 4000, reservadas)
reservadas.add(portaApi)
const portaWeb = await escolherPorta(estado.portas?.web, 5173, reservadas)
reservadas.add(portaWeb)

const API_URL = `http://localhost:${portaApi}`
const WEB_URL = `http://localhost:${portaWeb}`
fs.mkdirSync(id.anexos, { recursive: true })
fs.mkdirSync(id.logs, { recursive: true })

const envApi = {
  NODE_ENV: 'development',
  DATABASE_URL,
  PORT: String(portaApi),
  API_PUBLIC_URL: API_URL,
  CORS_ORIGIN: WEB_URL,
  UPLOAD_DIR: id.anexos,
  JWT_SECRET: process.env.JWT_SECRET || 'dev-secret',
  AI_MODE: process.env.AI_MODE || 'fake',
  OPENAI_API_KEY: process.env.OPENAI_API_KEY || '',
  TRIAGE_INTERVAL_MS: process.env.TRIAGE_INTERVAL_MS || '2000',
}

// api/.env espelha esta cópia para quem rodar comandos à mão (npm run seed, prisma studio).
// Só é reescrito se não existir ou se foi gerado por esta subida.
const arqEnv = path.join(RAIZ, 'api/.env')
const MARCA_ENV = '# gerado por npm run up'
if (!fs.existsSync(arqEnv) || fs.readFileSync(arqEnv, 'utf8').startsWith(MARCA_ENV)) {
  const linhas = Object.entries({ ...envApi, OPENAI_API_KEY: '' }).map(([k, v]) => `${k}=${v}`)
  fs.writeFileSync(arqEnv, `${MARCA_ENV} (cópia ${id.id}); será sobrescrito na próxima subida\n${linhas.join('\n')}\n`)
} else {
  console.log('  aviso: api/.env foi escrito à mão e não foi tocado; os processos desta cópia usam as variáveis da subida.')
}

function iniciar(nome, cmd, args, cwd, env) {
  const log = path.join(id.logs, `${nome}.log`)
  const fd = fs.openSync(log, 'a')
  fs.writeSync(fd, `\n===== ${new Date().toISOString()} npm run up =====\n`)
  const p = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, detached: true, stdio: ['ignore', fd, fd] })
  p.unref()
  fs.closeSync(fd)
  estado.processos[nome] = p.pid
  gravarEstado(estado)
  return p.pid
}

passo('subindo API, worker de triagem e front')
const tsx = path.join(RAIZ, 'api/node_modules/.bin/tsx')
iniciar('api', tsx, ['watch', path.join(RAIZ, 'api/src/main.ts')], path.join(RAIZ, 'api'), envApi)
const pidWorker = iniciar('worker', tsx, [path.join(RAIZ, 'api/src/jobs/triage-worker.ts')], path.join(RAIZ, 'api'), envApi)
iniciar('web', path.join(RAIZ, 'web/node_modules/.bin/vite'), ['--port', String(portaWeb), '--strictPort', '--host', 'localhost'], path.join(RAIZ, 'web'), {
  VITE_API_URL: API_URL,
})

estado.copia = id.id
estado.portas = { api: portaApi, web: portaWeb, db: portaDb }
estado.urls = { api: API_URL, web: WEB_URL, banco: DATABASE_URL }
estado.anexos = id.anexos
estado.projetoCompose = id.projetoCompose
gravarEstado(estado)

async function esperar(nome, url, ok) {
  for (let i = 0; i < 120; i++) {
    try {
      const res = await fetch(url)
      if (ok(res)) return
    } catch {
      // ainda subindo
    }
    await new Promise((r) => setTimeout(r, 500))
  }
  falhar(`${nome} não respondeu em ${url}. Veja .balcao/logs/${nome}.log`)
}
await esperar('api', `${API_URL}/api/health`, (r) => r.status === 200)
await esperar('web', WEB_URL, (r) => r.status === 200)
await new Promise((r) => setTimeout(r, 500))
try {
  process.kill(pidWorker, 0)
} catch {
  falhar('o worker de triagem caiu logo depois de subir. Veja .balcao/logs/worker.log')
}

const rel = (p) => path.relative(RAIZ, p)
console.log(`
Balcão no ar — cópia ${id.id}
  API      ${API_URL}   (saúde: ${API_URL}/api/health)
  Front    ${WEB_URL}
  Banco    ${DATABASE_URL}
           container do projeto compose ${id.projetoCompose}
  Anexos   ${id.anexos}
  Worker   pid ${pidWorker}, triagem a cada ${envApi.TRIAGE_INTERVAL_MS} ms, IA ${envApi.AI_MODE}
  Logs     ${rel(id.logs)}/{api,worker,web}.log
  Estado   ${rel(path.join(DIR_ESTADO, 'estado.json'))}

Contas: admin@balcao.dev / Admin@123 · agente@balcao.dev / Agente@123 · cliente@balcao.dev / Cliente@123
Caixa-preta: cd blackbox && npm ci && API_URL=${API_URL} npm test
Derrubar esta cópia: npm run down
`)
