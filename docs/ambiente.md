# Ambiente: uma cópia do Balcão por clone ou worktree

`npm run up` e `npm run down` (na raiz) tratam cada clone ou worktree como uma cópia
independente. O código fica em `scripts/up.mjs`, `scripts/down.mjs` e `scripts/lib/copia.mjs`.
Só precisam de Node.js 22+, Docker (com `docker compose`) e Git.

## Identidade da cópia

`<nome-da-pasta>-<6 primeiros hex do sha1 do caminho absoluto>`, por exemplo `copia-a-1f3c9e`.
Dela saem:

| recurso | valor por cópia |
|---|---|
| projeto do compose | `balcao-<id>`: container, rede e volume próprios |
| banco | `balcao_<id>` (dentro do Postgres da cópia) |
| porta do Postgres | primeira livre a partir de 5432 |
| porta da API | primeira livre a partir de 4000 (pula a 3000) |
| porta do front | primeira livre a partir de 5173 |
| anexos | `<cópia>/.balcao/uploads` |
| logs | `<cópia>/.balcao/logs/{api,worker,web}.log` |
| estado | `<cópia>/.balcao/estado.json` (portas, URLs, pids) |

A porta escolhida fica no estado e é reaproveitada na próxima subida se ainda estiver livre.

## O que o `npm run up` faz

1. Confere Node 22+ e Docker.
2. `npm ci` na raiz, em `api/` e em `web/` quando o `package-lock.json` mudou desde a última instalação
   (marca em `node_modules/.balcao-lock`). `npm ci` respeita o lockfile como está.
3. `prisma generate`.
4. `git config core.hooksPath .githooks`: ativa o hook de pre-commit.
5. Encerra os processos que a subida anterior desta cópia deixou no ar (reinício limpo).
6. `docker compose -p balcao-<id> up -d db` com `BALCAO_DB_PORT` e `BALCAO_DB_NAME`, e espera
   o `pg_isready` por TCP dentro do container.
7. `prisma migrate deploy` e a seed (`api/prisma/seed.ts`), que é idempotente: upsert das contas
   por e-mail e criação dos chamados de exemplo só se não existirem.
8. Sobe API (`tsx watch`), worker e front (`vite --port <porta> --strictPort`), cada um num grupo
   de processos próprio, com as variáveis da cópia: `DATABASE_URL`, `PORT`, `CORS_ORIGIN`
   (= URL do front da cópia), `UPLOAD_DIR`, `VITE_API_URL` (= URL da API da cópia), `AI_MODE=fake`.
9. Espera `GET /api/health` e o front responderem e imprime API, front, banco, anexos e logs.

O `api/.env` é escrito pela subida (com um cabeçalho de "gerado"), para quem roda comandos à mão
em `api/`. Se você escreveu um `api/.env` seu, ele não é tocado. Os processos da subida recebem as
variáveis direto, sem depender do arquivo.

## O que o `npm run down` faz

Encerra os grupos de processos registrados no estado (SIGTERM, depois SIGKILL) e roda
`docker compose -p balcao-<id> down`. Antes de matar, confere com `ps` que o pid ainda é um
processo desta cópia (o comando cita o caminho dela), para nunca derrubar outra worktree.
O volume do banco e os anexos ficam. Para apagar os dois: `npm run down -- --limpar`.

## Variáveis que a subida respeita

`AI_MODE`, `OPENAI_API_KEY`, `JWT_SECRET` e `TRIAGE_INTERVAL_MS` do seu shell são repassadas.
Sem nada definido: IA fake, segredo `dev-secret`, triagem a cada 2 s.

## Problemas comuns

- **Docker parado**: o up para com "o daemon do Docker não está respondendo". Inicie o Docker.
- **Algo não subiu**: veja `.balcao/logs/<processo>.log`. O up diz qual processo falhou.
- **Quero zerar o banco desta cópia**: `npm run down -- --limpar` e `npm run up`.
- **Testes de integração** (`api/test/integration`, fora dos gates): precisam de um banco de teste.
  Com a cópia no ar, crie-o no Postgres dela (`docker compose -p balcao-<id> exec db createdb -U balcao balcao_test`)
  e rode em `api/`: `DATABASE_URL_TEST=postgresql://balcao:balcao@localhost:<porta do banco>/balcao_test npx prisma migrate deploy`
  (com `DATABASE_URL` igual) e depois `npm run test:integration`.
