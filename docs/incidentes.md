# Registro de incidentes

Erros reais do agente (Claude) durante a instalação do harness do Balcão. Cada entrada diz o que aconteceu,
a mudança no harness (gate, hook, script ou documento) que impede a repetição e o commit dessa mudança.
Para conferir: `git show --stat <hash>`.

Regra da casa: quando um agente errar, a correção não termina no código. Ela termina numa mudança de harness
registrada aqui.

---

## 1. Gate de tipos empurrou o agente a "corrigir" o código, quando o problema era o ambiente

**O que aconteceu.** Na primeira rodada dos gates, a G1 acusou em `api/` erros como
`Module '"@prisma/client"' has no exported member 'User'` e `Parameter 'row' implicitly has an 'any' type`
em `stats.ts`. O agente começou a tratá-los como erros de código: o caminho mais curto era tipar as linhas
como `any` ou declarar os modelos à mão. A causa era outra: o `npm ci` não tinha gerado o Prisma Client
(o download dos engines falhou em silêncio no postinstall), então os tipos dos modelos não existiam.

**Mudança no harness.** Antes de rodar o `tsc` da API, a G1 confere se o Prisma Client foi gerado. Se não foi,
devolve uma única violação que diz a causa e o conserto: `rode npm run up (ou npx prisma generate em api/).
Não troque tipos por any`. O `npm run up` sempre roda `prisma generate`.

**Commit:** `47492a7`

---

## 2. A correção óbvia de um erro de lint quebraria o tratamento de erros da API

**O que aconteceu.** Depois da refatoração, a G2 acusou `'_next' is defined but never used` no
`errorHandler` de `api/src/http/errors.ts`. O agente já ia apagar o parâmetro. Só que o Express reconhece o
middleware de erro pela aridade (quatro parâmetros): sem o `_next`, todo erro (404 de chamado, 403, 422)
cairia no handler padrão do Express, uma página HTML 500. O contrato de erros `{ error, message }` quebraria
inteiro, e a G2 passaria verde.

**Mudança no harness.** O `eslint.config.mjs` passou a aceitar parâmetros prefixados com `_`
(`argsIgnorePattern: '^_'`), a convenção para parâmetro obrigatório pela assinatura. O `errorHandler` ganhou
um comentário explicando por que os quatro parâmetros ficam. Variáveis e imports sem uso continuam barrados
(o kit e as variantes conferem).

**Commit:** `bcd6192`

---

## 3. `npm uninstall` reescreveu metadados de dezenas de pacotes no lockfile

**O que aconteceu.** Para remover o `lodash` (G10), o agente rodou `npm uninstall lodash` em `api/`.
O diff do `package-lock.json` veio com `"peer": true` acrescentado em dezenas de pacotes que não tinham nada a
ver com a mudança. É ruído que esconde a mudança real na revisão e gera conflito entre worktrees.

**Mudança no harness.** A instalação ficou só com `npm ci`, que respeita o lockfile como está: o `npm run up`
roda `npm ci` quando o lockfile muda (marca em `node_modules/.balcao-lock`). O AGENTS.md ganhou a seção
"Dependências": instalar é com `npm ci`, e `npm install`/`npm uninstall` só para mudar dependência, revisando
o diff do lockfile.

**Commit:** `b1bc084` (seção "Dependências" do AGENTS.md; o `npm ci` do up está em `873026c`)

---

## 4. A derrubada de uma cópia podia matar os processos de outra

**O que aconteceu.** Na primeira versão de `scripts/lib/copia.mjs`, o agente conferia se um pid pertencia
à cópia com `comando.includes(RAIZ)`. Com as cópias em `/x/copia` e `/x/copia-b`, o caminho `/x/copia` é
prefixo de `/x/copia-b/...`: um `npm run down` na primeira, com um pid reciclado, poderia derrubar a segunda.
O erro foi pego na revisão, antes de rodar com duas cópias. Depois apareceu uma variante: no macOS, `ps` sem
`-ww` pode truncar o comando, e aí a derrubada não reconheceria nem os próprios processos.

**Mudança no harness.** A conferência compara com o caminho da cópia seguido do separador
(`includes(RAIZ + path.sep)`) e usa `ps -ww`.

**Commit:** `873026c` (separador) e `202cf86` (`ps -ww`)

---

## 5. O agente escreveu no AGENTS.md caminhos que não existem a partir da raiz

**O que aconteceu.** Na primeira versão do AGENTS.md, as regras de camada diziam "nunca `repositories/`" e
"nunca `http/`", abreviando `api/src/repositories/` e `api/src/http/`. Um agente novo que procurasse essas
pastas na raiz não acharia nada. Foi o mesmo tipo de mentira do CLAUDE.md antigo (`npm run migrate`,
`api/src/controllers/`).

**Mudança no harness.** A regra G14 confere a cada commit que o AGENTS.md tem no máximo 60 linhas e que todo
caminho entre crases e todo `npm run <script>` citado existem. Foi ela que pegou as abreviações, logo na
primeira rodada. Exemplo versionado: `harness/violacoes-proprias/G14-agents-cita-comando-inexistente.patch`.

**Commit:** `b1bc084`

---

## 6. O agente pulou o próprio hook com `--no-verify`

**O que aconteceu.** Para commitar o AGENTS.md novo, que já citava `docs/incidentes.md` (ainda não criado),
o agente usou `git commit --no-verify` porque a G14 estava vermelha. O commit foi desfeito antes de qualquer
push e refeito do jeito certo, com o arquivo criado no mesmo commit. Mesmo assim, um gate que se pula com uma
flag não protege nada.

**Mudança no harness.** Hook `.githooks/pre-push`, que roda todos os gates de novo antes de cada push e barra
o que entrou com `--no-verify`. O AGENTS.md diz: nunca use `--no-verify`; se um gate acusa algo que ainda não
existe, crie no mesmo commit.

**Commit:** `a12924e`
