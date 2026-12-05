# Arquitetura da API

```
main.ts (composição)          jobs/triage-worker.ts (composição do worker)
   │  monta repositories → services → createApp(services)
   ▼
http/ ──► services/ ──► repositories/ ──► @prisma/client
  │           │  └────► domain/ (tipos, AppError, regras puras)
  │           └── recebe por injeção: ReplySuggester / Classifier (integrations/)
  └──► domain/, config/
integrations/ ──► openai (modo openai) ou classificação fake por palavras-chave
config/env.ts ──► único leitor de process.env (zod, com padrões)
```

- **main.ts** é a única peça que importa de todas as camadas. A camada HTTP recebe os serviços prontos
  (`createApp(services)`), por isso nenhuma rota precisa importar `repositories/`.
- **http/** traduz HTTP: valida entrada com os schemas dos serviços, chama o serviço, serializa a saída.
  O usuário autenticado fica em `res.locals.user` e é lido com `currentUser(res)`.
- **services/** contém as regras: permissões, transições de status, validação, limites de anexo.
  Erros saem como `AppError(status, code, message)`, que o `errorHandler` converte em `{ error, message }`.
  O upload recebe um `UploadedFile` do domínio (não o tipo do multer) e a pasta de anexos por construtor.
- **repositories/** expõem interfaces com tipos do domínio; a implementação usa Prisma.
- **integrations/ai-client.ts** escolhe entre fake e OpenAI por `AI_MODE`. O worker injeta
  `classifyTicket` no `TriageService`; a sugestão de resposta injeta `suggestReply` no `SuggestionService`.
- **worker** é outro processo: `TriageService.runOnce()` em laço, a cada `TRIAGE_INTERVAL_MS`.

No front, `web/src/config/env.ts` é o único leitor de `import.meta.env` (URL da API) e
`web/src/api/types.ts` replica os tipos do contrato HTTP, sem importar nada de `api/`.
