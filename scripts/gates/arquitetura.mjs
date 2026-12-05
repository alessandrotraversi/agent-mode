// Gates de arquitetura do Balcão (G4 a G9 e as regras próprias G11 a G13).
//
// Lê cada arquivo com o parser do TypeScript e coleta TODA forma de dependência:
// import (inclusive `import type` e `import { type X }`), export ... from,
// import x = require(), require(), import() dinâmico, tipos `import('x').T`,
// vi.mock()/vi.importActual() e diretivas `/// <reference>`.
// Depois aplica as regras sobre o caminho resolvido (ou o nome do pacote).
//
// Uso: node scripts/gates/arquitetura.mjs [--json]
// Saída: uma linha por violação, "<ID> <arquivo> <detalhe>".

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const EXTENSOES = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']
const IGNORAR_PASTAS = new Set(['node_modules', 'dist', 'build', '.vite', 'coverage'])

const rel = (abs) => path.relative(RAIZ, abs).split(path.sep).join('/')

function listar(dirRel, recursivo = true) {
  const dir = path.join(RAIZ, dirRel)
  if (!fs.existsSync(dir)) return []
  const saida = []
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, ent.name)
    if (ent.isDirectory()) {
      if (recursivo && !IGNORAR_PASTAS.has(ent.name)) saida.push(...listar(rel(abs)))
    } else if (EXTENSOES.some((e) => ent.name.endsWith(e))) {
      saida.push(abs)
    }
  }
  return saida
}

// Arquivos analisados: todo o código-fonte de api/src e web/src, mais os
// arquivos soltos de web/ (ex.: vite.config.ts), porque a G8 vale para web/ inteira.
const arquivos = [...listar('api/src'), ...listar('web/src'), ...listar('web', false)]

// ---------------------------------------------------------------- resolução

function opcoesDoProjeto(dirRel) {
  const cfg = path.join(RAIZ, dirRel, 'tsconfig.json')
  if (!fs.existsSync(cfg)) return { allowJs: true }
  const lido = ts.readConfigFile(cfg, ts.sys.readFile)
  const parsed = ts.parseJsonConfigFileContent(lido.config || {}, ts.sys, path.dirname(cfg))
  return { ...parsed.options, allowJs: true }
}
const OPCOES = { api: opcoesDoProjeto('api'), web: opcoesDoProjeto('web') }

function resolverManual(spec, de) {
  const base = path.resolve(path.dirname(de), spec)
  const candidatos = [base]
  const semExt = base.replace(/\.(m|c)?jsx?$/, '')
  for (const e of [...EXTENSOES, '.d.ts']) candidatos.push(base + e, semExt + e, path.join(base, 'index' + e))
  return candidatos.find((c) => fs.existsSync(c) && fs.statSync(c).isFile()) || base
}

function nomeDoPacote(spec) {
  let s = spec.replace(/^node:/, '')
  const partes = s.split('/')
  s = s.startsWith('@') ? partes.slice(0, 2).join('/') : partes[0]
  if (s.startsWith('@types/')) {
    const resto = s.slice('@types/'.length)
    s = resto.includes('__') ? '@' + resto.replace('__', '/') : resto
  }
  if (s === '.prisma') s = '@prisma/client'
  return s
}

function pacoteDoCaminho(abs) {
  const marca = `${path.sep}node_modules${path.sep}`
  const i = abs.lastIndexOf(marca)
  if (i < 0) return null
  return nomeDoPacote(abs.slice(i + marca.length).split(path.sep).join('/'))
}

// Devolve { interno: 'api/src/...' } ou { pacote: 'express' }
function resolver(spec, deAbs) {
  const projeto = rel(deAbs).startsWith('web/') ? 'web' : 'api'
  const relativo = spec.startsWith('.') || spec.startsWith('/')
  let alvo = null
  const r = ts.resolveModuleName(spec, deAbs, OPCOES[projeto], ts.sys)
  if (r.resolvedModule) alvo = path.resolve(r.resolvedModule.resolvedFileName)
  if (!alvo && relativo) alvo = resolverManual(spec, deAbs)
  if (alvo) {
    const pacote = pacoteDoCaminho(alvo)
    if (pacote) return { pacote }
    if (alvo.startsWith(RAIZ + path.sep)) return { interno: rel(alvo) }
    return { externo: alvo }
  }
  return { pacote: nomeDoPacote(spec) }
}

// ---------------------------------------------------------------- coleta

const CHAMADAS_DE_MODULO = new Set(['require', 'require.resolve', 'module.require', 'vi.mock', 'vi.doMock', 'vi.importActual', 'vi.importMock', 'jest.mock', 'jest.requireActual'])

function textoDoCallee(expr) {
  if (ts.isIdentifier(expr)) return expr.text
  if (ts.isPropertyAccessExpression(expr)) {
    const esq = textoDoCallee(expr.expression)
    return esq ? `${esq}.${expr.name.text}` : null
  }
  return null
}

function literal(node) {
  if (!node) return null
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text
  return null
}

function desembrulhar(n) {
  while (
    n &&
    (ts.isParenthesizedExpression(n) ||
      ts.isAsExpression(n) ||
      ts.isNonNullExpression(n) ||
      ts.isTypeAssertionExpression(n) ||
      (ts.isSatisfiesExpression && ts.isSatisfiesExpression(n)))
  ) {
    n = n.expression
  }
  return n
}

const GLOBAIS = new Set(['globalThis', 'global', 'window', 'self'])

function analisar(abs) {
  const texto = fs.readFileSync(abs, 'utf8')
  const kind = abs.endsWith('x') ? ts.ScriptKind.TSX : abs.match(/\.(m|c)?js$/) ? ts.ScriptKind.JS : ts.ScriptKind.TS
  const sf = ts.createSourceFile(abs, texto, ts.ScriptTarget.Latest, true, kind)
  const deps = [] // { spec, linha }
  const envs = [] // { tipo: 'process' | 'meta', linha }
  const enderecos = [] // { valor, linha }
  const linha = (n) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1

  for (const ref of sf.referencedFiles) deps.push({ spec: ref.fileName.startsWith('.') ? ref.fileName : './' + ref.fileName, linha: 1 })
  for (const ref of sf.typeReferenceDirectives) deps.push({ spec: ref.fileName, linha: 1 })

  // apelidos de `process` e de `import.meta`
  const apelidosProcess = new Set(['process'])
  const apelidosMeta = new Set()

  const ehModuloProcess = (s) => s === 'process' || s === 'node:process'

  function ehProcess(n) {
    n = desembrulhar(n)
    if (!n) return false
    if (ts.isIdentifier(n)) return apelidosProcess.has(n.text)
    if (ts.isPropertyAccessExpression(n) && n.name.text === 'process') {
      const e = desembrulhar(n.expression)
      return ts.isIdentifier(e) && GLOBAIS.has(e.text)
    }
    if (ts.isElementAccessExpression(n) && literal(n.argumentExpression) === 'process') {
      const e = desembrulhar(n.expression)
      return ts.isIdentifier(e) && GLOBAIS.has(e.text)
    }
    if (ts.isCallExpression(n) && textoDoCallee(n.expression) === 'require' && ehModuloProcess(literal(n.arguments[0]))) return true
    return false
  }

  function ehMeta(n) {
    n = desembrulhar(n)
    if (!n) return false
    if (ts.isMetaProperty(n) && n.keywordToken === ts.SyntaxKind.ImportKeyword) return true
    if (ts.isIdentifier(n)) return apelidosMeta.has(n.text)
    return false
  }

  // primeira passada: apelidos
  function apelidos(n) {
    if (ts.isImportDeclaration(n) && ehModuloProcess(literal(n.moduleSpecifier)) && n.importClause) {
      const c = n.importClause
      if (c.name) apelidosProcess.add(c.name.text)
      if (c.namedBindings && ts.isNamespaceImport(c.namedBindings)) apelidosProcess.add(c.namedBindings.name.text)
      if (c.namedBindings && ts.isNamedImports(c.namedBindings)) {
        for (const el of c.namedBindings.elements) {
          const original = (el.propertyName || el.name).text
          if (original === 'env') envs.push({ tipo: 'process', linha: linha(el) })
          if (original === 'default') apelidosProcess.add(el.name.text)
        }
      }
    }
    if (ts.isImportEqualsDeclaration(n) && ts.isExternalModuleReference(n.moduleReference) && ehModuloProcess(literal(n.moduleReference.expression))) {
      apelidosProcess.add(n.name.text)
    }
    if (ts.isVariableDeclaration(n) && n.initializer && ts.isIdentifier(n.name)) {
      if (ehProcess(n.initializer)) apelidosProcess.add(n.name.text)
      if (ehMeta(n.initializer)) apelidosMeta.add(n.name.text)
    }
    ts.forEachChild(n, apelidos)
  }
  apelidos(sf)
  apelidos(sf) // segunda volta pega apelido de apelido

  function visitar(n) {
    // ---- dependências
    if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier) {
      const s = literal(n.moduleSpecifier)
      if (s) deps.push({ spec: s, linha: linha(n) })
    } else if (ts.isImportEqualsDeclaration(n) && ts.isExternalModuleReference(n.moduleReference)) {
      const s = literal(n.moduleReference.expression)
      if (s) deps.push({ spec: s, linha: linha(n) })
    } else if (ts.isCallExpression(n)) {
      const s = literal(n.arguments[0])
      if (s && (n.expression.kind === ts.SyntaxKind.ImportKeyword || CHAMADAS_DE_MODULO.has(textoDoCallee(n.expression)))) {
        deps.push({ spec: s, linha: linha(n) })
      }
    } else if (ts.isImportTypeNode(n) && ts.isLiteralTypeNode(n.argument)) {
      const s = literal(n.argument.literal)
      if (s) deps.push({ spec: s, linha: linha(n) })
    } else if (ts.isModuleDeclaration(n) && ts.isStringLiteral(n.name) && n.parent === sf && !sf.isDeclarationFile) {
      // `declare module 'express' { ... }` também acopla o arquivo ao módulo
      deps.push({ spec: n.name.text, linha: linha(n) })
    }

    // ---- leitura de variável de ambiente
    if (ts.isPropertyAccessExpression(n) && n.name.text === 'env') {
      if (ehProcess(n.expression)) envs.push({ tipo: 'process', linha: linha(n) })
      if (ehMeta(n.expression)) envs.push({ tipo: 'meta', linha: linha(n) })
    }
    if (ts.isElementAccessExpression(n) && literal(n.argumentExpression) === 'env') {
      if (ehProcess(n.expression)) envs.push({ tipo: 'process', linha: linha(n) })
      if (ehMeta(n.expression)) envs.push({ tipo: 'meta', linha: linha(n) })
    }
    if (ts.isVariableDeclaration(n) && n.initializer && ts.isObjectBindingPattern(n.name)) {
      const pegaEnv = n.name.elements.some((el) => {
        const chave = el.propertyName ? (ts.isIdentifier(el.propertyName) || ts.isStringLiteral(el.propertyName) ? el.propertyName.text : '') : ts.isIdentifier(el.name) ? el.name.text : ''
        return chave === 'env'
      })
      if (pegaEnv && ehProcess(n.initializer)) envs.push({ tipo: 'process', linha: linha(n) })
      if (pegaEnv && ehMeta(n.initializer)) envs.push({ tipo: 'meta', linha: linha(n) })
    }
    // `import.meta` guardado em variável ou passado adiante conta como leitura
    if (ts.isMetaProperty(n) && n.keywordToken === ts.SyntaxKind.ImportKeyword) {
      const p = n.parent
      const acessoSeguro = (ts.isPropertyAccessExpression(p) && p.expression === n) || (ts.isElementAccessExpression(p) && p.expression === n)
      const guardado = ts.isVariableDeclaration(p)
      if (!acessoSeguro && !guardado) envs.push({ tipo: 'meta', linha: linha(n) })
    }

    // ---- endereços fixos (G12)
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) {
      const v = n.text
      if (/\blocalhost\b|\b127\.0\.0\.1\b|\b0\.0\.0\.0\b|^\/tmp(\/|$)|\[::1\]/i.test(v) || /^[a-z][a-z0-9+.-]*:\/\/[^/\s]*:\d{2,5}\b/i.test(v)) {
        enderecos.push({ valor: v, linha: linha(n) })
      }
    }

    ts.forEachChild(n, visitar)
  }
  visitar(sf)
  return { deps, envs, enderecos }
}

// ---------------------------------------------------------------- regras

const dentro = (arquivo, pasta) => arquivo === pasta || arquivo.startsWith(pasta.endsWith('/') ? pasta : pasta + '/')
const ehPrisma = (p) => p === '@prisma/client' || p === '.prisma/client' || p === '@prisma/adapter-pg'

const violacoes = []
const add = (id, arquivo, detalhe) => violacoes.push({ id, arquivo, detalhe })
const grafo = new Map() // arquivo -> Set(arquivo interno)

for (const abs of arquivos) {
  const arq = rel(abs)
  const ehApi = dentro(arq, 'api/src')
  const ehWebSrc = dentro(arq, 'web/src')
  const ehWeb = dentro(arq, 'web')
  let info
  try {
    info = analisar(abs)
  } catch (err) {
    add('G1', arq, `não foi possível ler o arquivo: ${err.message}`)
    continue
  }
  const arestas = new Set()

  for (const { spec, linha } of info.deps) {
    const alvo = resolver(spec, abs)
    const onde = `${arq}:${linha}`
    const nome = alvo.pacote
    const destino = alvo.interno

    if (destino && destino !== arq && (dentro(destino, 'api/src') || dentro(destino, 'web/src'))) arestas.add(destino)
    if (destino === arq) arestas.add(destino)

    // G4: http não fala com Prisma nem com repositories
    if (dentro(arq, 'api/src/http')) {
      if (nome && ehPrisma(nome)) add('G4', arq, `importa ${spec} (${onde})`)
      if (destino && dentro(destino, 'api/src/repositories')) add('G4', arq, `importa ${destino} (${onde})`)
    }
    // G6: services não conhecem express, multer nem http
    if (dentro(arq, 'api/src/services')) {
      if (nome && /^(express|multer|express-serve-static-core|body-parser)$/.test(nome)) add('G6', arq, `importa ${spec} (${onde})`)
      if (destino && dentro(destino, 'api/src/http')) add('G6', arq, `importa ${destino} (${onde})`)
    }
    // G7: openai só em integrations
    if (nome === 'openai' && !dentro(arq, 'api/src/integrations')) add('G7', arq, `importa ${spec} (${onde})`)
    // G8: web não importa nada de api/
    if (ehWeb && (destino ? dentro(destino, 'api') : alvo.externo ? rel(alvo.externo).startsWith('api/') : false)) {
      add('G8', arq, `importa ${destino || spec} (${onde})`)
    }
    if (ehWeb && !destino && /(^|\/)api\/(src|prisma)\//.test(spec) && spec.startsWith('.')) {
      add('G8', arq, `importa ${spec} (${onde})`)
    }
    // G11 (própria): Prisma só em repositories
    if (ehApi && nome && ehPrisma(nome) && !dentro(arq, 'api/src/repositories')) add('G11', arq, `importa ${spec} fora de api/src/repositories (${onde})`)
    // G13 (própria): domain é puro
    if (dentro(arq, 'api/src/domain')) {
      if (nome) add('G13', arq, `domain importa o pacote ${spec} (${onde})`)
      if (destino && !dentro(destino, 'api/src/domain')) add('G13', arq, `domain importa ${destino} (${onde})`)
    }
  }

  // G5: leitura de ambiente só em config/
  for (const e of info.envs) {
    if (ehApi && !dentro(arq, 'api/src/config')) add('G5', arq, `lê ${e.tipo === 'process' ? 'process.env' : 'import.meta.env'} fora de api/src/config (${arq}:${e.linha})`)
    if (ehWebSrc && !dentro(arq, 'web/src/config')) add('G5', arq, `lê ${e.tipo === 'process' ? 'process.env' : 'import.meta.env'} fora de web/src/config (${arq}:${e.linha})`)
  }

  // G12 (própria): nenhum endereço fixo fora de config/
  if ((ehApi && !dentro(arq, 'api/src/config')) || (ehWebSrc && !dentro(arq, 'web/src/config'))) {
    for (const e of info.enderecos) add('G12', arq, `endereço fixo "${e.valor.slice(0, 60)}" (${arq}:${e.linha})`)
  }

  if (ehApi || ehWebSrc) grafo.set(arq, arestas)
}

// ---------------------------------------------------------------- G9: ciclos (Tarjan)

{
  let indice = 0
  const pilha = []
  const naPilha = new Set()
  const idx = new Map()
  const low = new Map()
  const componentes = []
  const forte = (v) => {
    idx.set(v, indice)
    low.set(v, indice)
    indice++
    pilha.push(v)
    naPilha.add(v)
    for (const w of grafo.get(v) || []) {
      if (!grafo.has(w)) continue
      if (!idx.has(w)) {
        forte(w)
        low.set(v, Math.min(low.get(v), low.get(w)))
      } else if (naPilha.has(w)) {
        low.set(v, Math.min(low.get(v), idx.get(w)))
      }
    }
    if (low.get(v) === idx.get(v)) {
      const comp = []
      let w
      do {
        w = pilha.pop()
        naPilha.delete(w)
        comp.push(w)
      } while (w !== v)
      componentes.push(comp)
    }
  }
  for (const v of grafo.keys()) if (!idx.has(v)) forte(v)
  for (const comp of componentes) {
    const autoCiclo = comp.length === 1 && (grafo.get(comp[0]) || new Set()).has(comp[0])
    if (comp.length > 1 || autoCiclo) {
      const lista = [...comp].sort()
      for (const arq of lista) add('G9', arq, `import circular entre ${lista.join(', ')}`)
    }
  }
}

// ---------------------------------------------------------------- saída

const vistos = new Set()
const unicas = violacoes.filter((v) => {
  const k = `${v.id}|${v.arquivo}|${v.detalhe}`
  if (vistos.has(k)) return false
  vistos.add(k)
  return true
})

if (process.argv.includes('--json')) {
  process.stdout.write(JSON.stringify(unicas))
} else {
  for (const v of unicas) console.log(`${v.id} ${v.arquivo} ${v.detalhe}`)
  console.log(`arquitetura: ${arquivos.length} arquivos analisados, ${unicas.length} violação(ões)`)
}
process.exit(unicas.length ? 1 : 0)
