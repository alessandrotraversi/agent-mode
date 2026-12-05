# Balcão

Central de chamados. Clientes abrem chamados, uma IA faz a triagem (categoria e prioridade) em segundo
plano, atendentes assumem, respondem e resolvem, e o admin acompanha as estatísticas.

- `api/`: API em Express + Prisma + Postgres e o worker de triagem (processo separado).
- `web/`: front em React + Vite.
- `blackbox/`: testes caixa-preta da API (o contrato HTTP).
- `scripts/`: o harness: subida e derrubada por cópia e o comando de gates.
- `docs/`: detalhes do ambiente, dos gates, da arquitetura e o registro de incidentes.

Este repositório foi preparado para vários agentes trabalharem ao mesmo tempo, cada um na sua worktree.
Os agentes começam pelo [AGENTS.md](AGENTS.md).

## Como rodar

**Pré-requisitos:** Linux ou macOS (no Windows, WSL), Node.js 22 ou superior, Docker com `docker compose`
e o daemon rodando, Git. Nada mais: o resto roda em container ou vem do npm.

```bash
npm run up      # sobe tudo desta cópia (pode repetir sem derrubar)
npm run down    # derruba só o que esta cópia subiu (npm run down -- --limpar apaga banco e anexos)
npm run gates   # roda todas as verificações e lista as violações
```

A partir de um clone limpo, `npm run up` faz tudo sozinho: instala as dependências com `npm ci`, ativa os
hooks do Git, sobe um Postgres só desta cópia, aplica as migrations, carrega a seed e sobe API, worker de
triagem e front em portas livres. No fim ele informa:

```
Balcão no ar — cópia copia-a-1f3c9e
  API      http://localhost:4000   (saúde: http://localhost:4000/api/health)
  Front    http://localhost:5173
  Banco    postgresql://balcao:balcao@localhost:5432/balcao_copia_a_1f3c9e
           container do projeto compose balcao-copia-a-1f3c9e
  Anexos   /caminho/da/copia/.balcao/uploads
  Worker   pid 12345, triagem a cada 2000 ms, IA fake
  Logs     .balcao/logs/{api,worker,web}.log
```

Numa segunda cópia (`git worktree add ../copia-b && cd ../copia-b && npm run up`) os números mudam
(por exemplo, API 4001, front 5174, banco 5433) e cada front conversa com a API da sua cópia.

A IA roda em modo fake por padrão: classifica por palavras-chave e não precisa de chave. Para usar a OpenAI,
exporte `AI_MODE=openai` e `OPENAI_API_KEY` antes do `npm run up`.

**Testes:**

```bash
npm run gates                                          # tipos, lint, unitários, arquitetura, código morto
cd blackbox && npm ci && API_URL=<API da cópia> npm test   # caixa-preta, com a cópia no ar
```

## Contas da seed

| Papel | E-mail | Senha |
|---|---|---|
| admin | `admin@balcao.dev` | `Admin@123` |
| atendente | `agente@balcao.dev` | `Agente@123` |
| cliente | `cliente@balcao.dev` | `Cliente@123` |

A seed é idempotente: rodar a subida de novo mantém as contas (e restaura as senhas) sem duplicar chamados.

## Gates

`npm run gates` roda tudo em paralelo, não para na primeira falha e termina com uma linha por violação
(`ID arquivo detalhe`). Sai com código diferente de zero se qualquer regra falhar. Detalhes em [docs/gates.md](docs/gates.md).

| ID | Regra | Ferramenta |
|---|---|---|
| G1 | Zero erro de tipo em `api/` e `web/` | `tsc --noEmit` |
| G2 | Lint sem erro nem warning; acusa variável/import sem uso e `any` explícito | ESLint + typescript-eslint |
| G3 | Testes unitários `api/src/**/*.test.ts` passam | Vitest |
| G4 | `api/src/http/` não importa `@prisma/client` nem `api/src/repositories/` | verificador de imports (AST do TypeScript) |
| G5 | `process.env` só em `api/src/config/`; `import.meta.env` só em `web/src/config/` | verificador (AST) |
| G6 | `api/src/services/` não importa express, multer nem `api/src/http/` (nem só tipo) | verificador de imports |
| G7 | `openai` só em `api/src/integrations/` | verificador de imports |
| G8 | `web/` não importa nada de `api/` (nem só tipo) | verificador de imports |
| G9 | Sem import circular em `api/src/` e `web/src/` | verificador (grafo de imports) |
| G10 | Sem arquivo, export (inclusive tipo) ou dependência sem uso em `api/` e `web/` | Knip |
| **G11** | `@prisma/client` só em `api/src/repositories/` | verificador de imports |
| **G12** | Nenhum endereço fixo (localhost, 127.0.0.1, `/tmp/`, URL com porta) fora de `config/` | verificador (AST) |
| **G13** | `api/src/domain/` não importa pacote nem outra camada | verificador de imports |
| **G14** | `AGENTS.md` com até 60 linhas e todo caminho e `npm run` citados existem | `scripts/gates.mjs` |

G11 a G14 são regras próprias. A motivação de cada uma está em [docs/gates.md](docs/gates.md#regras-próprias-motivação).
Comentários de supressão (`eslint-disable`, `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`) também são violação,
e nenhum arquivo de `api/src` ou `web/src` está fora das verificações.

**Aplicar os exemplos de violação das regras próprias** (com `git status` limpo):

```bash
bash kit-gates/verificar.sh . "npm run gates" G11    # Prisma num job
bash kit-gates/verificar.sh . "npm run gates" G12    # URL fixa no front
bash kit-gates/verificar.sh . "npm run gates" G13    # express no domínio

git apply harness/violacoes-proprias/G14-agents-cita-comando-inexistente.patch
npm run gates                                         # G14: script "migrate" e pasta controllers/ não existem
git checkout -- AGENTS.md
```

**Testar os gates:** `bash kit-gates/verificar.sh . "npm run gates"` (kit oficial) e
`bash harness/kit-variantes/verificar.sh . "npm run gates"` (39 variantes das regras G1 a G10 escritas de outro jeito).

**Hooks do Git:** `.githooks/pre-commit` roda os gates (tipos e lint, mais as outras regras) e bloqueia o commit
se algum falhar; `.githooks/pre-push` roda todos de novo antes do push. O `npm run up` ativa os dois
(`git config core.hooksPath .githooks`), sem nenhum passo extra.

## Decisões

**Como as cópias foram isoladas.** Cada clone ou worktree ganha uma identidade (`<pasta>-<hash do caminho>`).
Dela saem um projeto do docker compose próprio (container, rede e volume do Postgres), um banco com nome
próprio, a pasta de anexos `.balcao/uploads` dentro da cópia e o estado em `.balcao/estado.json`.
As portas de API, front e banco são as primeiras livres a partir de 4000, 5173 e 5432 e ficam guardadas
para a próxima subida. A subida passa à API o `CORS_ORIGIN` do front da cópia e ao Vite o `VITE_API_URL` da
API da cópia, então cada front fala com a sua API. Os processos sobem em grupos próprios com os pids no estado.
A derrubada só encerra pids que ainda são desta cópia (confere o caminho no comando) e só faz
`docker compose down` do projeto dela. A seed virou idempotente (upsert por e-mail, chamados de exemplo
só se não existirem), então a subida pode ser repetida. Detalhes em [docs/ambiente.md](docs/ambiente.md).

**Como as violações que já existiam foram corrigidas** (sem supressão e sem excluir arquivo):

- `main.ts` virou a raiz de composição: monta repositories, services e integrations e entrega os serviços
  prontos a `createApp(services)`. As rotas deixaram de importar repositories e Prisma (G4). Saúde e
  estatísticas ganharam `HealthService`/`StatsService` com repositórios próprios.
- `HttpError` saiu de `http/` e virou `AppError` em `domain/`. O upload recebe um `UploadedFile` do domínio
  em vez do `Request` do Express, e a pasta de anexos chega pelo construtor (G6).
- Toda leitura de ambiente foi para `api/src/config/env.ts` (zod, com os mesmos padrões de antes) e
  `web/src/config/env.ts` (G5, G12). O CORS deixou de ser fixo.
- A sugestão de resposta saiu da rota (que importava `openai`) para um `SuggestionService` que recebe
  `suggestReply` de `integrations/` (G7). O texto fake não mudou.
- O front ganhou `web/src/api/types.ts` em vez de importar tipos de `api/` (G8).
- O ciclo `ticket-service` ↔ `notification-service` acabou com `formatTicketRef` no domínio (G9).
- O worker deixou de criar o próprio `PrismaClient` e usa `ticketRepository` com um `TriageService` (G11).
- Código morto removido: `utils/legacy-sla.ts`, `calculateSlaDeadline`, `formatCurrency`, exports não usados,
  e as dependências `lodash` (API) e `axios` (front) (G10). Os `any` viraram tipos de verdade (G2).
- Os testes unitários foram atualizados para as novas assinaturas, e há testes para os serviços novos.
  A suíte caixa-preta passa sem mudança contra duas cópias ao mesmo tempo.

**O que mudou na documentação para agentes.** O `CLAUDE.md` antigo mentia: mandava rodar `npm run migrate`
(não existe), descrevia pastas que não existem (`controllers/`, `tests/`), fixava portas e ensinava atalhos
que os gates proíbem (`any`, `kill -9` na porta). Ele foi aposentado e agora só aponta para o `AGENTS.md`,
um índice com menos de 60 linhas: como subir, derrubar e provar que nada quebrou, as contas, as regras de
camada e onde está o detalhe (`docs/`). Para não voltar a mentir, a regra G14 confere a cada commit que
todo caminho e todo `npm run` citados no AGENTS.md existem.

## Registro de incidentes

Os erros dos agentes durante este trabalho e a mudança de harness que impede cada um de se repetir estão em
[docs/incidentes.md](docs/incidentes.md).
