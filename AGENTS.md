# AGENTS.md — Balcão

Central de chamados: API Express + Prisma + Postgres em `api/`, worker de triagem em
`api/src/jobs/triage-worker.ts` (processo separado da API) e front React + Vite em `web/`.
Este arquivo é só o índice. O detalhe está em `docs/`. Se algo aqui estiver errado, `npm run gates` acusa (G14).

## Subir e derrubar (cada clone ou worktree é uma cópia isolada)
- `npm run up`: instala dependências, sobe o Postgres desta cópia, migra, carrega a seed e sobe API, worker e front.
  Imprime API, front, banco e pasta de anexos. Pode rodar de novo sem derrubar.
- `npm run down`: derruba só o que esta cópia subiu. `npm run down -- --limpar` também apaga banco e anexos.
- O up cria `.balcao/` na cópia: endereços e pids em `.balcao/estado.json`, logs em `.balcao/logs/`.
  Detalhes: `docs/ambiente.md`.
- Nunca fixe porta, URL ou pasta no código, nem mate processo pela porta. Use `npm run down`.
- A IA roda em modo fake (sem chave). `[falha-ia]` no título do chamado força falha na triagem.

## Provar que nada quebrou
- `npm run gates`: roda todas as regras e termina com uma linha por violação (`ID arquivo detalhe`).
  O hook `.githooks/pre-commit` roda os mesmos gates em todo commit e `.githooks/pre-push` em todo push.
  Nunca use `--no-verify`: se um gate acusa algo que ainda não existe, crie no mesmo commit.
- Contrato HTTP: `cd blackbox && npm ci`, depois `API_URL=<API da cópia> npm test`
  (a URL sai no `npm run up`). Rotas, corpos, status e códigos de erro não mudam.
- Teste unitário fica ao lado do código (`api/src/**/*.test.ts`) e não usa banco.
- Gate vermelho se corrige no código. Supressão (`eslint-disable`, `@ts-ignore`, `@ts-expect-error`,
  `@ts-nocheck`) e exclusão de arquivo nas configurações são proibidas.

## Regras de camada da API (gates G4 a G13, detalhe em `docs/gates.md`)
- `api/src/main.ts` é a raiz de composição: só ele junta repositories, services, integrations e http.
- `api/src/http/` (rotas, middlewares): usa services e domain. Nunca `@prisma/client` nem `api/src/repositories/`.
- `api/src/services/`: regras de negócio. Nunca express, multer nem `api/src/http/`, nem só para tipo.
  Erro com status HTTP é `AppError` de `api/src/domain/errors.ts`.
- `api/src/repositories/`: único lugar com `@prisma/client`.
- `api/src/integrations/`: único lugar com `openai`.
- `api/src/domain/`: tipos e regras puras, sem importar pacote nem outra camada.
- Variável de ambiente só em `api/src/config/env.ts` e `web/src/config/env.ts`.
- `web/` nunca importa de `api/`: tipos do contrato ficam em `web/src/api/types.ts`.
- Sem import circular, sem arquivo, export ou dependência sem uso.

## Contas da seed (a seed é idempotente)
- admin: admin@balcao.dev / Admin@123
- atendente: agente@balcao.dev / Agente@123
- cliente: cliente@balcao.dev / Cliente@123

## Dependências
- Instalação é com `npm ci` (o `npm run up` já faz). `npm install` reescreve metadados do lockfile.
- Para mudar dependência: `npm install <pacote>` ou `npm uninstall <pacote>` na pasta certa, e revise o diff do lockfile.

## Onde está o detalhe
- `docs/ambiente.md`: isolamento das cópias, estado, logs e problemas comuns.
- `docs/gates.md`: cada regra, a ferramenta, as regras próprias e como testar os gates.
- `docs/arquitetura.md`: camadas, fluxo de uma requisição e do worker.
- `docs/incidentes.md`: erros de agentes e a mudança de harness que impede a repetição.
- `kit-gates/README.md` e `harness/kit-variantes/`: kits que plantam violações para testar os gates.
