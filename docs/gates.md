# Gates

`npm run gates` (código em `scripts/gates.mjs`) roda todas as checagens em paralelo, nunca para na
primeira falha e termina com a lista de violações, uma por linha:

```
G4 api/src/http/routes/stats.ts  importa api/src/repositories/prisma.ts (api/src/http/routes/stats.ts:2)
G10 api/package.json  dependência sem uso: lodash
```

Sai com código 1 se houver qualquer violação. `npm run gates -- --only G1,G2` roda só algumas regras.

## As regras

| ID | Invariante | Ferramenta |
|---|---|---|
| G1 | Zero erro de tipo em `api/` (src, prisma, test) e `web/` | `tsc --noEmit` de cada projeto |
| G2 | Lint sem erro nem warning em `api/` e `web/` inteiras; acusa variável/import sem uso e `any` explícito | ESLint 10 + typescript-eslint (`eslint.config.mjs`), `--max-warnings 0` |
| G3 | Testes unitários `api/src/**/*.test.ts` passam | Vitest (relatório JSON, um arquivo por linha) |
| G4 | `api/src/http/` não importa `@prisma/client` nem `api/src/repositories/` | verificador de imports (`scripts/gates/arquitetura.mjs`) |
| G5 | `process.env` só em `api/src/config/`; `import.meta.env` só em `web/src/config/` | verificador (AST) |
| G6 | `api/src/services/` não importa express, multer nem `api/src/http/`, nem só tipo | verificador de imports |
| G7 | `openai` só em `api/src/integrations/` | verificador de imports |
| G8 | Nada em `web/` importa de `api/`, nem só tipo | verificador de imports |
| G9 | Sem import circular em `api/src/` e `web/src/` (inclui ciclos só de tipo) | verificador (grafo + Tarjan) |
| G10 | Sem arquivo, export (inclusive tipo) ou dependência sem uso em `api/` e `web/` | Knip 6 (`api/knip.json`, `web/knip.json`) |
| G11 | `@prisma/client` só em `api/src/repositories/` (regra própria) | verificador de imports |
| G12 | Sem endereço fixo (localhost, 127.0.0.1, `/tmp/`, URL com porta) em `api/src` e `web/src` fora de `config/` (regra própria) | verificador (AST, literais de texto) |
| G13 | `api/src/domain/` não importa pacote nem outra camada (regra própria) | verificador de imports |
| G14 | `AGENTS.md` com no máximo 60 linhas, e todo caminho e todo `npm run` citados existem (regra própria) | `scripts/gates.mjs` |

Também viram violação (G1 ou G2) os comentários de supressão em `api/src` e `web/src`:
`eslint-disable`, `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`. O ESLint roda com
`noInlineConfig`, então um comentário `eslint-disable` não desliga nada. Nenhuma configuração exclui
arquivo dessas pastas. As únicas exceções são as que a própria regra define (`config/` na G5 e na G12).

### Por que um verificador próprio para G4 a G9

As regras G6 e G8 contam imports só de tipo, e o mesmo acoplamento aparece escrito de vários jeitos.
O verificador lê cada arquivo com o parser do TypeScript e coleta toda forma de dependência:
`import` e `import type`, `import { type X }`, `export ... from` e `export type * from`, `import x = require()`,
`require()`, `import()` dinâmico, tipos `import('x').T`, `vi.mock()` e `/// <reference>`. O caminho é
resolvido com a resolução de módulos do TypeScript (tsconfig de cada projeto). As regras olham o
arquivo resolvido ou o nome do pacote (com `@types/` e subcaminhos normalizados), não o texto do import.
Para a G5 ele também segue apelidos: `process['env']`, `const { X } = process.env`,
`globalThis.process.env`, `import { env } from 'node:process'`, `import.meta['env']`,
`const { VITE_X } = import.meta.env`.

## Regras próprias: motivação

- **G11, Prisma só em repositories.** O worker de triagem criava um `PrismaClient` próprio, com a URL
  lida direto do ambiente. Era um segundo caminho até o banco, fora da G4 (que só olha `http/`). Com duas
  cópias rodando, foi o tipo de leitura solta que fazia um processo falar com o banco errado.
- **G12, nenhum endereço fixo.** Na primeira tentativa com duas worktrees, tudo que tinha endereço fixo
  virou conflito: `http://localhost:4000` em três lugares do front, CORS preso em `localhost:5173`,
  anexos em `/tmp/balcao/uploads` (a cópia B lia os arquivos da A). O endereço vem da configuração.
- **G13, domínio puro.** `AppError` e os tipos que services e rotas compartilham moram em `domain/`.
  Se o domínio importar express ou Prisma, as regras G4 e G6 ficam contornáveis por tabela.
- **G14, o AGENTS.md não mente.** O CLAUDE.md original mandava rodar `npm run migrate`, que não existe,
  e apontava pastas inexistentes. Documentação que não é verificada desatualiza.

## Exemplos de violação das regras próprias

Ficam no formato do kit, em `kit-gates/violacoes/G11-*`, `G12-*` e `G13-*`. Cada um planta um arquivo novo,
roda os gates e desfaz. Para aplicar (com `git status` limpo):

```bash
bash kit-gates/verificar.sh . "npm run gates" G11
bash kit-gates/verificar.sh . "npm run gates" G12
bash kit-gates/verificar.sh . "npm run gates" G13
```

A G14 mexe num arquivo existente, então o exemplo é um patch:

```bash
git apply harness/violacoes-proprias/G14-agents-cita-comando-inexistente.patch
npm run gates          # falha com "G14 AGENTS.md ... script "migrate" não existe"
git checkout -- AGENTS.md
```

## Testar os próprios gates

- `bash kit-gates/verificar.sh . "npm run gates"`: o kit oficial (G1 a G10) e os exemplos G11 a G13.
- `bash harness/kit-variantes/verificar.sh . "npm run gates"`: 39 variantes das mesmas regras escritas
  de outro jeito (tipo inline, `require`, `import()`, re-export, `.tsx`, ciclo só de tipo, ciclo de três,
  dependência sem uso no front etc.). Rode as duas suítes sempre que mexer numa configuração de gate:
  uma opção errada desliga uma regra sem aviso.

## Hook de pre-commit

`.githooks/pre-commit` roda `node scripts/gates.mjs --only G1,G2,...,G14`, ou seja, tipos (G1) e lint (G2)
mais todas as outras regras (cerca de 5 s). `.githooks/pre-push` roda todos os gates de novo antes do push,
para barrar commits que entraram com `--no-verify`. O `npm run up` ativa os dois com `git config core.hooksPath .githooks`.
