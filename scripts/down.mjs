#!/usr/bin/env node
// npm run down: derruba tudo que o npm run up DESTA cópia iniciou
// (API, worker, front e o container do Postgres). Outras cópias não são tocadas.
//
//   npm run down               mantém o volume do banco e os anexos
//   npm run down -- --limpar   apaga também o volume do banco e .balcao/uploads

import fs from 'node:fs'
import { compose, encerrarGrupo, gravarEstado, identidade, lerEstado } from './lib/copia.mjs'

const id = identidade()
const estado = lerEstado()
const limpar = process.argv.includes('--limpar')

console.log(`» Balcão: derrubando a cópia ${id.id}`)
for (const [nome, pid] of Object.entries(estado.processos || {})) {
  if (!(await encerrarGrupo(pid, nome))) console.log(`  ${nome}: já não estava rodando`)
}
estado.processos = {}
gravarEstado(estado)

try {
  compose(id, ['down', ...(limpar ? ['--volumes'] : [])], { BALCAO_DB_PORT: String(estado.portas?.db || 5432), BALCAO_DB_NAME: id.banco }, { stdio: 'inherit' })
  console.log(`  parado: Postgres (projeto compose ${id.projetoCompose})${limpar ? ', volume apagado' : ''}`)
} catch (err) {
  console.error(`  aviso: docker compose down falhou: ${err.message.split('\n')[0]}`)
  process.exitCode = 1
}
if (limpar) fs.rmSync(id.anexos, { recursive: true, force: true })
console.log('» pronto. Subir de novo: npm run up')
