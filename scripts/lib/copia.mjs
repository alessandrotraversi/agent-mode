// Identidade e estado de UMA cópia do Balcão (um clone ou uma worktree).
// Tudo que a subida inicia fica registrado em .balcao/estado.json, para que
// a derrubada encerre só o que é desta cópia.

import { execFileSync, spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
export const DIR_ESTADO = path.join(RAIZ, '.balcao')
const ARQ_ESTADO = path.join(DIR_ESTADO, 'estado.json')

function slug(texto) {
  return (
    texto
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 24) || 'copia'
  )
}

// Nome da pasta + hash do caminho absoluto: duas worktrees nunca colidem.
export function identidade() {
  const real = fs.realpathSync(RAIZ)
  const hash = crypto.createHash('sha1').update(real).digest('hex').slice(0, 6)
  const id = `${slug(path.basename(real))}-${hash}`
  return {
    id,
    projetoCompose: `balcao-${id}`,
    banco: `balcao_${id.replace(/-/g, '_')}`,
    anexos: path.join(DIR_ESTADO, 'uploads'),
    logs: path.join(DIR_ESTADO, 'logs'),
  }
}

export function lerEstado() {
  try {
    return JSON.parse(fs.readFileSync(ARQ_ESTADO, 'utf8'))
  } catch {
    return {}
  }
}

export function gravarEstado(estado) {
  fs.mkdirSync(DIR_ESTADO, { recursive: true })
  fs.writeFileSync(ARQ_ESTADO, JSON.stringify(estado, null, 2) + '\n')
}

// ------------------------------------------------------------------ portas

function tentaOuvir(porta, host) {
  return new Promise((resolve) => {
    const srv = net.createServer()
    srv.once('error', (err) => resolve(err.code === 'EADDRNOTAVAIL' || err.code === 'EAFNOSUPPORT'))
    srv.once('listening', () => srv.close(() => resolve(true)))
    srv.listen({ port: porta, host, exclusive: true })
  })
}

export async function portaLivre(porta) {
  for (const host of ['127.0.0.1', '0.0.0.0', '::1', '::']) {
    if (!(await tentaOuvir(porta, host))) return false
  }
  return true
}

// Reaproveita a porta da subida anterior se ela estiver livre; senão procura
// a próxima livre a partir da base, pulando as que já foram reservadas agora.
export async function escolherPorta(preferida, base, reservadas) {
  if (preferida && !reservadas.has(preferida) && (await portaLivre(preferida))) return preferida
  for (let p = base; p < base + 500; p++) {
    if (p === 3000 || reservadas.has(p)) continue
    if (await portaLivre(p)) return p
  }
  throw new Error(`nenhuma porta livre entre ${base} e ${base + 500}`)
}

// ------------------------------------------------------------------ processos

export function vivo(pid) {
  if (!pid) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return err.code === 'EPERM'
  }
}

// Confere que o pid ainda é um processo DESTA cópia (o comando cita o caminho
// da cópia), para nunca matar processo de outra worktree se o pid for reciclado.
export function ehDestaCopia(pid) {
  if (!vivo(pid)) return false
  const r = spawnSync('ps', ['-ww', '-o', 'command=', '-p', String(pid)], { encoding: 'utf8' })
  return r.status === 0 && r.stdout.includes(RAIZ + path.sep)
}

export async function encerrarGrupo(pid, nome) {
  if (!ehDestaCopia(pid)) return false
  const sinal = (s) => {
    try {
      process.kill(-pid, s)
    } catch {
      try {
        process.kill(pid, s)
      } catch {
        // já saiu
      }
    }
  }
  sinal('SIGTERM')
  for (let i = 0; i < 50 && vivo(pid); i++) await new Promise((r) => setTimeout(r, 100))
  if (vivo(pid)) sinal('SIGKILL')
  console.log(`  parado: ${nome} (pid ${pid})`)
  return true
}

// ------------------------------------------------------------------ docker

export function compose(id, args, env = {}, opcoes = {}) {
  return execFileSync('docker', ['compose', '-f', path.join(RAIZ, 'docker-compose.yml'), '-p', id.projetoCompose, ...args], {
    cwd: RAIZ,
    env: { ...process.env, ...env },
    stdio: opcoes.stdio || ['ignore', 'pipe', 'pipe'],
    encoding: 'utf8',
  })
}
