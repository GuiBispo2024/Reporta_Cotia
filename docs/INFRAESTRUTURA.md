# Infraestrutura

## Topologia utilizada

| Serviço | Responsabilidade |
| --- | --- |
| Vercel | Frontend React e proxy `/api` para a API; fallback das rotas da SPA |
| Azure App Service Linux B1, Node.js 24 | API Express e três WebJobs contínuos compartilhando o plano |
| Neon PostgreSQL | Dados operacionais, sessões, autorizações push, outboxes e análise |
| Azure Blob Storage | Container privado `denuncias`, conta `streportacotiaacad01`; prefixos de denúncias e perfis |
| Azure Queue Storage | Transporte dos eventos de criação de denúncias; fila configurada por `AZURE_DENUNCIA_QUEUE` |
| Managed Identity | Identidade de runtime para os SDKs Azure, via `DefaultAzureCredential` |
| GitHub Actions | Validação do monorepo e publicação manual do artefato Linux do backend via OIDC |
| Expo Application Services | Compilação e distribuição dos binários mobile; não hospeda a API |
| Expo Push Service e Firebase FCM v1 | Entrega de push Android; credenciais FCM v1 administradas no EAS |

Endereços publicados informados pelo responsável: [Web](https://reporta-cotia.vercel.app/), [API](https://reporta-cotia-api-d4bgdeemd6gcgada.brazilsouth-01.azurewebsites.net/) e [Swagger](https://reporta-cotia-api-d4bgdeemd6gcgada.brazilsouth-01.azurewebsites.net/api-docs/). Este guia descreve código/configuração do repositório e o contexto operacional informado; não certifica a disponibilidade dos ambientes remotos.

## PostgreSQL e TLS

A conexão é centralizada em [config/database.js](../backend/config/database.js), utilizada por API, publisher e workers. `DATABASE_URL` seleciona a conexão da aplicação; `DATABASE_URL_DIRECT` seleciona a conexão administrativa das migrations. No Neon, aplicação usa endpoint pooled e migrations/dump usam endpoint direto da mesma branch/banco. O resolvedor rejeita migrations pelo pooler Neon e destinos incompatíveis.

TLS é obrigatório para Neon, hosts remotos e produção: `rejectUnauthorized=true`, versão mínima TLS 1.2 e validação do certificado. `DB_SSL_REJECT_UNAUTHORIZED=false` e `NODE_TLS_REJECT_UNAUTHORIZED=0` são recusados. `DB_SSL_CA_FILE` permite uma CA confiável quando necessária. PostgreSQL local pode operar sem TLS exclusivamente em desenvolvimento de loopback.

`DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASS` são alternativa local; `DB_PASSWORD` é alias legado. Pool padrão: máximo 5, mínimo 0, idle 10 s e acquire 60 s. Cada processo tem seu próprio pool. Usar `DB_POOL_MAX`, `DB_POOL_MIN`, `DB_POOL_IDLE_MS`, `DB_POOL_ACQUIRE_MS`, `DB_CONNECT_TIMEOUT_MS` e `DB_APPLICATION_NAME` conforme capacidade; pooling não elimina o custo das consultas.

## WebJobs

Entradas em [backend/App_Data/jobs/continuous](../backend/App_Data/jobs/continuous/), com `run.sh` e `settings.job`. Executam `scripts/webjob.js` a partir da raiz do backend, usam Node 24 e reutilizam os módulos do site. Não instalam dependências nem executam migrations/seeds.

| Nome | Processo/CLI | Responsabilidade |
| --- | --- | --- |
| `queue-publisher` | `npm run queue:publish` | Publicar `DenunciaOutbox` e registrar a publicação após o envio |
| `queue-worker` | `npm run queue:worker` | Consumir, deduplicar, inventariar referências e colocar falhas permanentes em quarentena |
| `notifications-worker` | `npm run notifications:worker` | Entregar Push Outbox e verificar receipts do Expo |

`AZURE_QUEUE_ENABLED` controla a criação/publicação/consumo de Queue; `PUSH_DELIVERY_ENABLED` controla o envio push, não o cadastro do dispositivo nem a consulta de preferências. Com flag desligada, o launcher fica vivo e ocioso, sem carregar banco/SDK. Não iniciar cópias manuais dos mesmos processos junto aos WebJobs.

Os jobs são singleton por nome, mas compartilham memória disponível, CPU, configurações e identidade do App Service. SIGTERM/SIGINT e `WEBJOBS_SHUTDOWN_FILE` encerram o processamento; operações em curso são aguardadas e pools fechados. Orçamentos configurados: `stopping_wait_time=240` e `shutdownGraceTimeLimit=300`; isso não garante que a plataforma aguardará toda chamada externa.

### Retentativas e recuperação

- Publisher usa lock/`skipLocked`; envia antes do commit e aplica backoff exponencial até 1 hora, sem limite total de tentativas. Pode publicar duplicado após interrupção.
- Consumidor recebe uma mensagem por vez com visibilidade de 120 s, sem renovação automática; chave `eventId` e lock da denúncia protegem os efeitos. Falhas transitórias adiam visibilidade até 300 s; até a quinta entrega falha, ou em falha permanente, persiste `DenunciaQuarantine` antes do ACK. Não há DLQ automática neste fluxo.
- Push usa lease de 60 s, até 5 tentativas de envio e 12 consultas de receipt, com backoff até 1 hora. `unknown` exige análise; não é reenviado cegamente. Um receipt pode ser consultado após logout, sem novo envio.
- Replay de quarentena é uma operação explícita que cria outro evento e preserva a auditoria original. Consulte [Deploy e recuperação](DEPLOY.md).

## Identidades e variáveis

SDKs usam `DefaultAzureCredential`: Azure CLI autorizada localmente e Managed Identity no App Service. A identidade OIDC de deploy é diferente da identidade de runtime. Blob requer `Storage Blob Data Contributor`; publisher, `Storage Queue Data Message Sender`; consumidor, `Storage Queue Data Message Processor`, com o menor escopo aplicável. Não usar Account Keys para contornar RBAC.

| Grupo | Variáveis principais |
| --- | --- |
| API | `NODE_ENV`, `PORT`, `JWT_SECRET`, `CORS_ORIGINS`, `FRONTEND_URL`, `PUBLIC_API_URL`, `TRUST_PROXY` quando aplicável |
| Banco | `DATABASE_URL`, `DATABASE_URL_DIRECT` e parâmetros `DB_*` acima; `DB_SYNC=false`, `DB_SYNC_ALTER=false` |
| Blob | `IMAGE_STORAGE_PROVIDER=azure`, `AZURE_STORAGE_BLOB_ENDPOINT`, `AZURE_IMAGE_CONTAINER`; `LEGACY_IMAGE_ORIGINS` para origens históricas específicas |
| Queue | `AZURE_QUEUE_ENABLED`, `AZURE_STORAGE_QUEUE_ENDPOINT`, `AZURE_DENUNCIA_QUEUE`, `AZURE_QUEUE_POLL_MS` |
| Push | `PUSH_DELIVERY_ENABLED`, `PUSH_BATCH_SIZE`, `PUSH_POLL_MS`, `PUSH_IDLE_MAX_MS`; `EXPO_ACCESS_TOKEN` apenas quando exigido pelo projeto Expo |
| Identidade | `AZURE_CLIENT_ID` somente para selecionar Managed Identity atribuída pelo usuário; não confundir com o client-id OIDC do workflow |
| E-mail | `RESEND_API_KEY`, `RESET_EMAIL_FROM`, `FRONTEND_URL` |

As URLs de Blob/Queue são endpoints HTTPS sem SAS. Container/fila devem existir; o código não provisiona infraestrutura. O container é verificado como privado e não há fallback local em produção. Exemplo completo de configuração local em [backend/.env.example](../backend/.env.example); credenciais reais ficam fora do Git.

### Ajustes exclusivos dos WebJobs

| Variável | Padrão |
| --- | ---: |
| `WEBJOB_DB_POOL_MAX` | 1 por job, mínimo 0 |
| `WEBJOB_QUEUE_POLL_MS` | 10000 |
| `WEBJOB_PUSH_POLL_MS` | 30000 |
| `WEBJOB_IDLE_MAX_MS` | 60000 |
| `WEBJOB_PUSH_BATCH_SIZE` | 5 |

Fora do launcher, o CLI Queue usa base de 1 s e o push usa 5 s/lote 20. O backoff ocioso reduz consultas, mas não garante suspensão do Neon. Publisher/push consultam banco; analytics reconcilia a cada cinco minutos e `GET /` autentica no banco. Probes frequentes também mantêm atividade. Monitorar compute/cota no Neon e CPU/memória/latência no B1; não assumir operação gratuita ou custo zero por usar pooler. Não há preço ou franquia garantidos neste documento.

Always On, agente Kudu ativo e compatibilidade do runtime são verificados no fluxo de publicação. `Running` do job não prova aquisição de token, RBAC ou processamento: conferir logs sanitizados, outbox/quarentena e tickets/receipts. Procedimentos de publicação e manutenção estão em [DEPLOY.md](DEPLOY.md).
