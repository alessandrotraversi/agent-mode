#!/usr/bin/env node
// Gates do Balcão: roda TODAS as verificações (sem parar na primeira falha)
// e termina com a lista de violações, uma por linha: "<ID> <arquivo> [detalhe]".
// Sai com 1 se qualquer regra falhar.
//
// Uso:
//   npm run gates                      # tudo
//   npm run gates -- --only G1,G2      # só algumas regras (o hook usa isto)
//
// Regras e ferramentas: ver docs/gates.md.

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const BIN = (dir, nome) => path.join(RAIZ, dir, 'node_modules', '.bin', nome)
const relRaiz = (abs) => path.relative(RAIZ, abs).split(path.sep).join('/')

const args = process.argv.slice(2)
const iOnly = args.indexOf('--only')
const SO = iOnly >= 0 ? new Set(args[iOnly + 1].split(',').map((s) => s.trim().toUpperCase())) : null
const quer = (...ids) => !SO || ids.some((id) => SO.has(id))

function rodar(cmd, argv, { cwd = RAIZ, env = {} } = {}) {
  return new Promise((resolve) => {
    if (!fs.existsSync(cmd)) {
      resolve({ code: 127, out: `ferramenta não encontrada: ${relRaiz(cmd)} (rode npm run up ou npm ci)` })
      return
    }
    const p = spawn(cmd, argv, { cwd, env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1', ...env } })
    let out = ''
    p.stdout.on('data', (d) => (out += d))
    p.stderr.on('data', (d) => (out += d))
    p.on('error', (err) => resolve({ code: 127, out: String(err) }))
    p.on('close', (code) => resolve({ code: code ?? 1, out }))
  })
}

// ------------------------------------------------------------------ checagens
// Cada checagem devolve { nome, ok, log, violacoes: [{ id, arquivo, detalhe }] }

async function g1(projeto) {
  // Sem o Prisma Client gerado, o tsc acusa "no exported member" em tudo que usa o banco.
  // A causa é o ambiente, não o código: avisa em vez de induzir alguém a trocar tipos por any.
  if (projeto === 'api' && !fs.existsSync(path.join(RAIZ, 'api/node_modules/.prisma/client/schema.prisma'))) {
    return {
      nome: 'G1 tipos (api)',
      ok: false,
      log: '',
      violacoes: [{ id: 'G1', arquivo: 'api/prisma/schema.prisma', detalhe: 'Prisma Client não gerado: rode npm run up (ou npx prisma generate em api/). Não troque tipos por any.' }],
    }
  }
  const r = await rodar(BIN(projeto, 'tsc'), ['--noEmit', '--pretty', 'false', '-p', 'tsconfig.json'], { cwd: path.join(RAIZ, projeto) })
  const violacoes = []
  for (const linha of r.out.split('\n')) {
    const m = linha.match(/^(.+?)\((\d+),(\d+)\): error (TS\d+): (.*)$/)
    if (m) violacoes.push({ id: 'G1', arquivo: relRaiz(path.resolve(RAIZ, projeto, m[1])), detalhe: `${m[4]} ${m[5]} (linha ${m[2]})` })
    const g = linha.match(/^error (TS\d+): (.*)$/)
    if (g) violacoes.push({ id: 'G1', arquivo: `${projeto}/tsconfig.json`, detalhe: `${g[1]} ${g[2]}` })
  }
  if (r.code !== 0 && violacoes.length === 0) violacoes.push({ id: 'G1', arquivo: projeto, detalhe: `tsc falhou: ${r.out.trim().split('\n').slice(-3).join(' | ')}` })
  return { nome: `G1 tipos (${projeto})`, ok: r.code === 0, log: r.out, violacoes }
}

async function g2() {
  const r = await rodar(BIN('.', 'eslint'), ['api', 'web', '--format', 'json', '--max-warnings', '0', '--no-warn-ignored'])
  const violacoes = []
  let parsed = null
  try {
    parsed = JSON.parse(r.out.slice(r.out.indexOf('[')))
  } catch {
    parsed = null
  }
  for (const f of parsed || []) {
    for (const m of f.messages) {
      violacoes.push({ id: 'G2', arquivo: relRaiz(f.filePath), detalhe: `${m.ruleId || 'parse'}: ${m.message} (linha ${m.line})` })
    }
  }
  if (r.code !== 0 && violacoes.length === 0) violacoes.push({ id: 'G2', arquivo: 'eslint.config.mjs', detalhe: `eslint falhou: ${r.out.trim().split('\n').slice(-3).join(' | ')}` })
  return { nome: 'G2 lint (api, web)', ok: r.code === 0 && violacoes.length === 0, log: r.out, violacoes }
}

async function g3() {
  const saida = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gates-g3-')), 'vitest.json')
  const r = await rodar(BIN('api', 'vitest'), ['run', '--reporter=json', `--outputFile=${saida}`], { cwd: path.join(RAIZ, 'api') })
  const violacoes = []
  let rel = null
  try {
    rel = JSON.parse(fs.readFileSync(saida, 'utf8'))
  } catch {
    rel = null
  }
  for (const arq of rel?.testResults || []) {
    if (arq.status !== 'passed') {
      const falhos = (arq.assertionResults || []).filter((a) => a.status === 'failed').map((a) => a.title)
      violacoes.push({ id: 'G3', arquivo: relRaiz(arq.name), detalhe: falhos.length ? `falhou: ${falhos.join('; ')}` : (arq.message || 'suíte falhou').split('\n')[0] })
    }
  }
  if (r.code !== 0 && violacoes.length === 0) violacoes.push({ id: 'G3', arquivo: 'api', detalhe: `vitest falhou: ${r.out.trim().split('\n').slice(-3).join(' | ')}` })
  return { nome: 'G3 testes unitários (api)', ok: r.code === 0, log: r.out, violacoes }
}

async function arquitetura() {
  const r = await rodar(process.execPath, [path.join(RAIZ, 'scripts/gates/arquitetura.mjs'), '--json'])
  let lista = null
  try {
    lista = JSON.parse(r.out)
  } catch {
    lista = null
  }
  const violacoes = lista || [{ id: 'G4', arquivo: 'scripts/gates/arquitetura.mjs', detalhe: `verificador falhou: ${r.out.slice(-300)}` }]
  return { nome: 'G4-G9, G11-G13 arquitetura', ok: r.code === 0, log: r.out, violacoes }
}

const CATEGORIAS_KNIP = {
  files: 'arquivo sem uso',
  dependencies: 'dependência sem uso',
  devDependencies: 'devDependency sem uso',
  optionalPeerDependencies: 'peerDependency sem uso',
  unlisted: 'dependência usada e não declarada',
  exports: 'export sem uso',
  nsExports: 'export sem uso (namespace)',
  types: 'tipo exportado sem uso',
  nsTypes: 'tipo exportado sem uso (namespace)',
  duplicates: 'export duplicado',
}

async function g10(projeto) {
  const r = await rodar(BIN('.', 'knip'), ['--directory', projeto, '--reporter', 'json', '--no-progress', '--no-config-hints'])
  const violacoes = []
  let rel = null
  try {
    rel = JSON.parse(r.out.slice(r.out.indexOf('{')))
  } catch {
    rel = null
  }
  for (const f of rel?.files || []) violacoes.push({ id: 'G10', arquivo: `${projeto}/${f}`, detalhe: 'arquivo sem uso' })
  for (const issue of rel?.issues || []) {
    const arquivo = `${projeto}/${issue.file}`
    for (const [cat, rotulo] of Object.entries(CATEGORIAS_KNIP)) {
      if (cat === 'files') {
        if (issue.files === true || (Array.isArray(issue.files) && issue.files.length)) {
          if (!violacoes.some((v) => v.arquivo === arquivo && v.detalhe === 'arquivo sem uso')) violacoes.push({ id: 'G10', arquivo, detalhe: 'arquivo sem uso' })
        }
        continue
      }
      const itens = issue[cat]
      if (!Array.isArray(itens)) continue
      for (const it of itens.flat()) violacoes.push({ id: 'G10', arquivo, detalhe: `${rotulo}: ${it.name}` })
    }
  }
  if (r.code !== 0 && violacoes.length === 0) violacoes.push({ id: 'G10', arquivo: projeto, detalhe: `knip falhou: ${r.out.trim().split('\n').slice(-3).join(' | ')}` })
  return { nome: `G10 código morto (${projeto})`, ok: r.code === 0 && violacoes.length === 0, log: r.out, violacoes }
}

// Supressões não valem: o gate acusa o comentário em vez de obedecê-lo.
async function supressoes() {
  const violacoes = []
  const padrao = /eslint-disable|@ts-ignore|@ts-expect-error|@ts-nocheck|eslint\s+[a-z@/-]+\s*:\s*(off|0|warn|1)/
  const varrer = (dir) => {
    if (!fs.existsSync(dir)) return
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, ent.name)
      if (ent.isDirectory()) {
        if (ent.name !== 'node_modules') varrer(abs)
      } else if (/\.(m|c)?[jt]sx?$/.test(ent.name)) {
        fs.readFileSync(abs, 'utf8')
          .split('\n')
          .forEach((l, i) => {
            const m = l.match(padrao)
            if (m) violacoes.push({ id: m[0].includes('ts-') ? 'G1' : 'G2', arquivo: relRaiz(abs), detalhe: `comentário de supressão "${m[0]}" (linha ${i + 1})` })
          })
      }
    }
  }
  varrer(path.join(RAIZ, 'api/src'))
  varrer(path.join(RAIZ, 'web/src'))
  return { nome: 'G1/G2 sem supressões', ok: violacoes.length === 0, log: '', violacoes }
}

// G14 (própria): o AGENTS.md não mente. Até 60 linhas; todo caminho entre crases
// existe e todo `npm run <script>` existe no package.json da pasta citada.
async function g14() {
  const violacoes = []
  const arq = path.join(RAIZ, 'AGENTS.md')
  if (!fs.existsSync(arq)) return { nome: 'G14 AGENTS.md confiável', ok: false, log: '', violacoes: [{ id: 'G14', arquivo: 'AGENTS.md', detalhe: 'arquivo não existe' }] }
  const linhas = fs.readFileSync(arq, 'utf8').replace(/\n$/, '').split('\n')
  if (linhas.length > 60) violacoes.push({ id: 'G14', arquivo: 'AGENTS.md', detalhe: `tem ${linhas.length} linhas (máximo 60)` })
  const scripts = (dir) => {
    try {
      return JSON.parse(fs.readFileSync(path.join(RAIZ, dir, 'package.json'), 'utf8')).scripts || {}
    } catch {
      return {}
    }
  }
  linhas.forEach((linha, i) => {
    for (const [, trecho] of linha.matchAll(/`([^`]+)`/g)) {
      // comandos: "npm run x" (com "cd pasta &&" opcional)
      const cmd = trecho.match(/^(?:cd ([\w./-]+) && )?(?:[A-Z_]+=\S+ )*npm (?:run )?([\w:-]+)/)
      if (cmd) {
        const dir = cmd[1] || '.'
        const nome = cmd[2]
        if (!fs.existsSync(path.join(RAIZ, dir))) violacoes.push({ id: 'G14', arquivo: 'AGENTS.md', detalhe: `linha ${i + 1}: pasta ${dir} não existe` })
        else if (!['ci', 'install', 'uninstall', 'exec'].includes(nome) && !(nome in scripts(dir))) {
          violacoes.push({ id: 'G14', arquivo: 'AGENTS.md', detalhe: `linha ${i + 1}: script "${nome}" não existe em ${dir}/package.json` })
        }
        continue
      }
      // caminhos: contém "/" ou termina em extensão conhecida, sem espaços nem placeholders
      if (/\s|<|\*|^https?:|@/.test(trecho)) continue
      if (!/\/|\.(md|mjs|ts|tsx|json|yml|sh)$/.test(trecho)) continue
      const alvo = trecho.replace(/\/$/, '')
      if (alvo.startsWith('.balcao')) continue // criado pelo npm run up de cada cópia
      if (!fs.existsSync(path.join(RAIZ, alvo))) violacoes.push({ id: 'G14', arquivo: 'AGENTS.md', detalhe: `linha ${i + 1}: caminho ${trecho} não existe` })
    }
  })
  return { nome: 'G14 AGENTS.md confiável', ok: violacoes.length === 0, log: '', violacoes }
}

// ------------------------------------------------------------------ execução

const tarefas = []
if (quer('G1')) tarefas.push(g1('api'), g1('web'), supressoes())
else if (quer('G2')) tarefas.push(supressoes())
if (quer('G2')) tarefas.push(g2())
if (quer('G3')) tarefas.push(g3())
if (quer('G4', 'G5', 'G6', 'G7', 'G8', 'G9', 'G11', 'G12', 'G13')) tarefas.push(arquitetura())
if (quer('G10')) tarefas.push(g10('api'), g10('web'))
if (quer('G14')) tarefas.push(g14())

const inicio = Date.now()
const resultados = await Promise.all(tarefas)

let violacoes = resultados.flatMap((r) => r.violacoes)
if (SO) violacoes = violacoes.filter((v) => SO.has(v.id))
const vistos = new Set()
violacoes = violacoes.filter((v) => {
  const k = `${v.id} ${v.arquivo} ${v.detalhe}`
  return vistos.has(k) ? false : (vistos.add(k), true)
})
const ordem = (id) => Number(id.slice(1))
violacoes.sort((a, b) => ordem(a.id) - ordem(b.id) || a.arquivo.localeCompare(b.arquivo))

console.log('Gates do Balcão')
for (const r of resultados) {
  const n = r.violacoes.filter((v) => !SO || SO.has(v.id)).length
  console.log(`  ${n === 0 && r.ok ? 'ok  ' : 'FALHA'} ${r.nome}${n ? ` (${n})` : ''}`)
}
console.log(`  (${((Date.now() - inicio) / 1000).toFixed(1)}s)`)
console.log('')

if (violacoes.length === 0) {
  console.log('Nenhuma violação. Gates passaram.')
  process.exit(0)
}
console.log(`Violações (${violacoes.length}):`)
for (const v of violacoes) console.log(`${v.id} ${v.arquivo}${v.detalhe ? `  ${v.detalhe}` : ''}`)
process.exit(1)
