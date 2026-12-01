# Azure Queue Storage — recuperação controlada

Relatório técnico de 01/12/2026, branch `mrcatt`. Objetivo: recuperar a fila de denúncias sem comprometer o banco restaurado e preparar a apresentação de 05/12/2026. Não houve acesso ao Neon, alteração de SequelizeMeta, execução remota de migration/seed/sync, rollback, mensagem Azure, push real, commit, merge, deploy ou troca de branch.

## Causa e evidências Git

A migration foi localizada na branch local **feat/azure-cloud-infrastructure**, commit **7ade34ac**, de 25/11/2026 às 19:36:16 -03:00 (`feat/teste de envio para azure`). O nome do arquivo contém 15/11, mas sua introdução no histórico disponível ocorreu no commit de 25/11. Seu pai é eee36657, de 15/11/2026, que adiciona o adaptador Blob; a branch partiu de main em 6eafe68c, anterior às evoluções atuais de mrcatt.

O commit 7ade34ac não é ancestral de mrcatt e não há ocorrência da migration no histórico desta branch, nem commit de exclusão dela. O reflog registra a troca de feat/azure-cloud-infrastructure para mrcatt em 25/11/2026 às 19:43:06 -03:00. Portanto, a evidência aponta para **código de uma branch não integrado à outra**, não para uma remoção posterior comprovada. A intenção humana dessa separação não pode ser deduzida do Git.

O banco restaurado conter o registro dessa migration enquanto o checkout não continha o arquivo é compatível com essa divergência de origens. O estado remoto informado pelo usuário foi aceito como contexto; não foi consultado novamente. Não é possível afirmar quando o remoto recebeu a migration somente pelo histórico Git.

Foram auditadas todas as refs locais e remote-tracking disponíveis, seu histórico/reflog, stash e objetos recuperáveis. Não houve fetch de remotos. A busca do caminho no histórico com --all/--reflog encontrou 7ade34ac. Foram examinados 41 commits inacessíveis apontados por git fsck, sem outra ocorrência dessa migration. O stash **917749a8** (25/11/2026 às 19:41:24 -03:00) tem 7ade34ac como base e preserva os mesmos componentes de fila examinados. Não foi aplicado ou removido.

O merge integral foi descartado: a branch de infraestrutura usa base anterior e não contém os componentes atuais de sessões, comprovantes idempotentes, Push Outbox e classificação geográfica. O commit também inclui backups e grande quantidade de artefatos mobile/dependências; eles não foram recuperados nem usados como fonte de dados.

## Componentes recuperados e adaptações

Dez arquivos foram inicialmente copiados, byte a byte, do commit 7ade34ac. Migration, schema, eventos, processamento e modelo agregador permanecem idênticos ao original. As adaptações são restritas à integração transacional atual, execução operacional e testes.

| Arquivo | Origem/adaptação |
|---|---|
| backend/migrations/202611150001-create-denuncia-queue.js | Original exato |
| backend/queue/schema.js | Original exato |
| backend/queue/events.js | Original exato; envelope/flag |
| backend/queue/processing.js | Original exato; publisher, processamento e consumo |
| backend/models/Queue.js | Original exato; usa models/db/db compartilhado |
| backend/queue/client.js | Original + bloqueio absoluto de transporte real em NODE_ENV=test |
| backend/scripts/queueProcess.js | Original adaptado: modo explícito, --once, polling configurável, logs seguros, import sem execução e testes de sinais |
| backend/scripts/replayQueueEvent.js | Original adaptado: exige --confirm-replay antes de carregar o banco |
| backend/tests/unit/queue.test.js | Testes originais e novas proteções |
| backend/tests/integration/queue-outbox.test.js | Teste original e compatibilidade com comprovantes/transações atuais |

Adicionado backend/tests/unit/queue-process.test.js. Modificados backend/models/rel.js (exportação dos modelos), services/DenunciaService.js (somente integração na criação), package.json/lockfile (scripts e SDKs), .env.example e documentação. O repositório já suporta transaction no método create do repositório; não foi substituído pelo código antigo. A assinatura atual de DenunciaService.create foi preservada.

As alterações recentes de Neon, push/mobile e reorganização de modelos foram preservadas. Não foi importado o adaptador Blob da branch antiga: o consumidor recuperado trabalha com referências persistidas e não precisa alterar o fluxo atual de upload. Se o adaptador Blob dessa outra branch também for necessário para a apresentação, sua integração deve ser conferida separadamente, sem presumir que um merge de Queue o incluiu.

## Migration e banco restaurado

Blob Git da migration: **1eceb38e3a6989b3e9a21b8b13b92ba1103be246**. A recuperação foi comparada ao arquivo original e produz o mesmo hash. O schema auxiliar do qual ela depende também foi restaurado sem alterações.

Cria DenunciaOutbox, DenunciaImageProcessing e DenunciaQuarantine, com timestamps e índice publishedAt/availableAt. Não altera tabelas de denúncias, geografia, usuários, sessões ou notificações. Os modelos originais não definem FKs para a denúncia: preservam rastros de processamento mesmo quando ela é removida. A ligação é lógica por denunciaId; a exclusão gera tratamento REPORT_MISSING no consumidor, sem apagar a auditoria.

Há agora **31 arquivos de migration conhecidos no checkout**. Como o usuário informou que esse nome já consta em SequelizeMeta, ele deverá passar a ser reconhecido pelo diagnóstico. Isso não significa que a migration foi reaplicada, nem constitui nova validação do schema remoto. Não foi alterado qualquer registro de histórico. A compatibilidade de origem foi demonstrada pelo arquivo original idêntico e pelo bootstrap de todas as migrations em SQLite isolado; divergências manuais de schema remoto ainda exigiriam auditoria autorizada.

**Não executar db:migrate, db:migrate:undo ou seed para resolver esta inconsistência.** O down original é destrutivo para as tabelas de fila; foi preservado como parte do arquivo histórico, mas não executado. Futuras mudanças de schema devem usar outra migration, revisão e autorização próprias.

## Arquitetura final e regras preservadas

```mermaid
flowchart LR
  A[API autenticada] --> T[Transação existente de envio]
  T --> D[Denúncia pendente]
  T --> R[Comprovante idempotente]
  T --> O[DenunciaOutbox]
  O --> P[Publisher independente]
  P --> Q[Azure Queue Storage]
  Q --> W[Worker consumidor]
  W --> I[DenunciaImageProcessing]
  W --> X[DenunciaQuarantine]
  S[Transição de status] --> N[Push Outbox separada]
```

Com AZURE_QUEUE_ENABLED=true, criar denúncia e gravar o evento são parte da mesma transação. Quando ReportSubmissionService já abriu a transação, ela é reutilizada; chamadas diretas recebem uma transação gerenciada. Falha de outbox desfaz denúncia; falha do comprovante desfaz denúncia e evento. Repetir a mesma chave de envio recupera o resultado existente sem recriar outbox. A API não chama Azure. Ausência/falha do Azure não bloqueia o POST por dependência de rede.

Flag false/ausente mantém o fluxo sem criar novos eventos de Queue. Não há backfill automático de denúncias antigas. Eventos da outbox já existentes ficam disponíveis ao publisher quando os processos forem habilitados.

O envelope original contém somente type=denuncia.created, version=1, eventId UUID v4, denunciaId e occurredAt. Não contém identidade do cidadão, endereço, coordenadas, referências de imagem ou credenciais. Nenhum endpoint público novo foi criado.

**Escopo real do consumidor original:** inventário das referências atuais de imagem. Registra contagem de referências únicas, status inventoried e data, sem baixar/comprimir/transformar imagens ou comprovar integridade dos bytes. Mantém imageUrls como prioridade e imageUrl como legado. Não muda moderação, resolução, geografia, permissões ou blobs. O inventário reflete o momento do consumo, não um snapshot da criação; alterações posteriores não geram eventos nesta etapa.

Push permanece independente: suas tabelas, provider, credenciais Firebase/FCM e worker não foram alterados. Criação/inventário de Queue não emitem push de status; a suíte completa conserva a regressão de geografia/moderação/notificações.

## Retentativa, concorrência e idempotência

- Publisher seleciona uma linha pendente com FOR UPDATE SKIP LOCKED, envia antes de marcar publishedAt e mantém tudo numa transação. TTL Azure original é ilimitado. Falha conserva o evento e incrementa attempts/availableAt com backoff exponencial limitado a uma hora, sem limite total de tentativas.
- Queda após envio e antes do commit pode duplicar a publicação. A garantia é **pelo menos uma vez**, não exatamente uma vez. O publisher mantém transação/conexão ocupadas durante I/O Azure; isso exige supervisão e dimensionamento de pool/timeouts.
- Consumidor recebe uma mensagem por vez, visibilidade de 120 segundos. Bloqueia a denúncia durante o inventário e usa eventId como PK do resultado. O resultado e a chave idempotente são gravados na mesma transação, antes do ACK.
- Falha transitória adia visibilidade com backoff até 300 segundos; na quinta entrega falha o evento vai para quarentena. Envelope inválido, denúncia ausente e referências inválidas são permanentes. Quarentena inválida preserva somente digest SHA-256 e metadados, sem guardar texto bruto não confiável. Envelope válido contém somente os IDs técnicos acima.
- Mensagem só é apagada após persistência do resultado/quarentena. Falha na exclusão permite redelivery idempotente. Se o banco estiver indisponível para gravar quarentena, não há ACK. Queue Storage não oferece DLQ automática; DenunciaQuarantine cumpre essa função no fluxo recuperado.

A visibilidade não é renovada. Processamento muito demorado pode receber nova entrega; lock/PK protegem efeitos duplicados. Não foram adicionados limites globais de retenção ou limpeza. A idempotência depende da preservação dos registros. O replay intencional cria outra identidade de evento e mantém o registro de quarentena original.

## Banco centralizado e ambiente

API, publisher e worker importam models/db/db.js, que usa config/createDatabase.js e config/database.js. Não há outra string de conexão ou construtor Sequelize no módulo de Queue. Portanto, usam DATABASE_URL pooled, TLS e pool já preparados para Neon; DATABASE_URL_DIRECT fica para operações administrativas autorizadas. A conexão existente foi informada como validada pelo usuário; não foi aberta nesta tarefa.

Adicionar/mesclar no ambiente, sem substituir o .env atual:

```dotenv
AZURE_QUEUE_ENABLED=false
AZURE_STORAGE_QUEUE_ENDPOINT=https://yourstorageaccount.queue.core.windows.net
AZURE_DENUNCIA_QUEUE=denuncia-processing
AZURE_QUEUE_POLL_MS=1000
```

Quando houver autorização de operação real, habilitar a flag na API, publisher e consumidor e usar o endpoint/fila **já existentes**. O polling aceita 1000–900000 ms. O endpoint aceita HTTPS Azure público, sem SAS/account key/connection string. O cliente não cria fila/conta/container. Configuração inválida falha sem imprimir valores sensíveis.

Autenticação é DefaultAzureCredential, como no original: Azure CLI em desenvolvimento ou identidade gerenciada na Azure. Para identidade gerenciada atribuída pelo usuário, AZURE_CLIENT_ID pode selecionar a identidade. Não colocar segredos nos clientes Web/mobile nem versionar credenciais. Conceder RBAC adequado no escopo da fila: Storage Queue Data Message Sender ao publisher e Storage Queue Data Message Processor ao consumidor. Blob usa permissões independentes.

SDKs da implementação original registrados explicitamente: @azure/identity 4.14.1 e @azure/storage-queue 12.32.0. Não foi adicionado o SDK Blob nem atualizada uma versão preexistente de dependência; tslib permanece 2.8.1, passando de opcional a requerido pelos novos SDKs. O lockfile foi atualizado seletivamente. O npm reportou 24 vulnerabilidades no conjunto auditado (16 moderadas, 6 altas, 2 críticas); esse total não demonstra que foram introduzidas pela fila. Não se executou audit fix/force ou atualização geral. Revisão de dependências para publicação permanece necessária.

## Comandos de execução e encerramento

Na pasta backend, **somente após autorização para acessar o banco e a fila de destino**:

```powershell
npm start
npm run queue:publish
npm run queue:worker
```

São três processos independentes; não iniciar worker dentro do servidor HTTP. Variantes para agendador:

```powershell
npm run queue:publish:once
npm run queue:worker:once
```

Cada once faz **uma tentativa de publicação ou uma recepção de até uma mensagem**, não drena backlog. Publisher pode terminar sem publicar se não há candidato ou se ele foi mantido para backoff; saída zero não comprova envio. Monitorar idade/attempts/availableAt da outbox e execução periódica. Consumidor once relata erro com saída não zero quando a iteração falha. As variantes contínuas fazem polling; SIGINT/SIGTERM interrompem novas iterações, acordam a espera, aguardam I/O em andamento e fecham o pool. Sinal durante autenticação impede o primeiro processamento. Supervisor precisa permitir conclusão ou aceitar retomada idempotente após término forçado; não há garantia de prazo máximo para um lock SQL remoto demorado.

Logs JSON têm componente, status e horário; consumidor inclui messageId técnico. Não imprimem payload bruto, popReceipt, URLs de banco ou exceção original. Falhas de configuração/iteração são códigos genéricos. Diagnóstico de atraso exige consultar metadados operacionais; não existe dashboard novo.

Replay, que **escreve na outbox** e deve ser autorizado separadamente:

```powershell
npm run queue:replay -- ID_DA_MENSAGEM --confirm-replay
```

Sem confirmação explícita o script falha antes de carregar o banco. Apenas envelopes válidos da quarentena são reprocessáveis; dados inválidos exigem investigação e reconstrução autorizada. Repetir o replay cria outra solicitação intencional.

## Testes e evidências

Os testes recuperados/ampliados usam transporte fake e SQLite em memória via NODE_ENV=test. O cliente real Azure recusa inicialização nesse ambiente mesmo se AZURE_QUEUE_ENABLED=true. Testes de processos usam dependências injetadas; não abrem conexão Neon. As migrations foram aplicadas somente no bootstrap de banco descartável em memória, nunca no banco restaurado.

Resultados observados: **28 testes direcionados em 4 suítes aprovados**; **368 testes em 49 suítes backend aprovados** na execução completa. Incluem criação/outbox atômicas, rollback do comprovante, repetição idempotente de envio, ausência de dados privados no envelope, inventário sem alteração da denúncia, ACK/redelivery/quarentena, backoff, modo once, SIGTERM e teste de bloqueio de rede Azure. Geografia, sessões, autorização, moderação, resolução e Push Outbox participam da suíte completa preservada.

Os testes de concorrência da fila verificam o uso dos locks/skipLocked e a idempotência; não se alega prova de concorrência real no Neon/PostgreSQL nesta tarefa. Não houve teste de RBAC, entrega Azure ou carga real. A compatibilidade final no pooler/infraestrutura precisa de validação autorizada. Logs locais em mobile/.expo/verification, ignorados pelo Git.

A instalação reproduzível foi conferida com npm ci. A primeira tentativa offline falhou por pacote ausente no cache; a execução normal concluiu. O npm atual bloqueou scripts de instalação não aprovados; foi reconstruído explicitamente somente sqlite3, dependência nativa já existente dos testes. Não foram aprovados scripts de telemetria ou alteradas políticas globais do npm. A execução final da suíte utiliza essa instalação do lockfile.

git diff --check aponta apenas o CRLF da linha preexistente /credenciais_FireBase no .gitignore, preservada da sessão anterior. As linhas adicionadas nesta recuperação estão sem erro de whitespace. A branch não foi trocada, e stash/index não foram aplicados/reiniciados.

## Hospedagem com baixo custo e impacto Neon

Reaproveitar capacidade de App Service já contratada, se suportar os processos, usando WebJobs/processos supervisionados para publisher e consumidor. Não foi criado recurso ou custo. Verificar sistema operacional, plano, suporte e Always On; processo num serviço que dorme não garante progresso. WebJobs no mesmo App Service podem reaproveitar a instância, mas operação contínua confiável depende do plano/configuração; não se promete execução 24/7 gratuita. [Azure WebJobs](https://learn.microsoft.com/en-us/azure/app-service/webjobs-create).

O Neon suspende compute após período de inatividade; na documentação consultada o Free usa cinco minutos. Polling SQL recorrente pode impedir a suspensão; pooling não elimina esse consumo. [Neon Scale to Zero](https://neon.com/docs/introduction/scale-to-zero).

| Processo | Atividade ociosa | Impacto |
|---|---|---|
| Publisher contínuo, padrão 1 s | Transação/consulta da outbox a cada ciclo | Até cerca de 86.400 buscas/dia, desconsiderando duração; tende a manter compute ativo |
| Consumidor contínuo, fila vazia | Consulta Azure; após autenticação inicial, não consulta PostgreSQL por mensagem inexistente | Não mantém Neon ativo por si só; gera operações de Queue e ocupa processo Azure |
| Consumer once agendado | Autentica no banco a cada início, mesmo com fila vazia | Pode acordar Neon desnecessariamente |
| Push worker e analytics já existentes | Push a cada 5 s; analytics reconcilia a cada 300 s | Também impedem economia se continuarem ativos |
| Probes HTTP com banco | GET / autentica a conexão | Health checks frequentes também contam como atividade |

Para a apresentação, priorizar confiabilidade e janela de demonstração: iniciar os processos supervisionados somente durante o período autorizado e observar backlog/receipts. Para operação econômica, avaliar publisher once agendado com frequência e capacidade suficientes, ou aumentar polling aceitando latência. Um once a cada dez minutos processa no máximo uma nova linha por execução; não é solução de alta vazão. Parar somente Queue não garante suspensão por causa dos demais processos. Não foram alterados timers de push/analytics.

Estimativa ilustrativa, não medição nem franquia: compute médio 0,25 CU ativo 24 h/dia por 30 dias representa 180 CU-h. O tempo ativo total depende também da API, analytics, push, probes e retomadas. Conferir limites/uso reais no console Neon antes de prometer gratuidade. Pools são por processo; considerar API 5 + publisher 2 + consumidor 2 = até 9 conexões cliente por instância como ponto inicial de dimensionamento, sem mudar DATABASE_URL. min=0 libera ociosas. Publisher mantém conexão ocupada durante o envio; monitorar locks e tempo de transação.

## Pendências até a apresentação

1. Revisar o diff com as alterações locais anteriores e confirmar os recursos existentes (conta, fila, rede e RBAC). Não criar fila automaticamente.
2. Se autorizado, executar apenas diagnóstico de leitura para confirmar que a migration restaurada é reconhecida e que as três tabelas correspondem à origem. **Não reaplicá-la.**
3. Conferir que API e ambos os processos receberam o mesmo DATABASE_URL/ambiente e TLS verificado; preservar os segredos e configurações Neon/Firebase existentes.
4. Instalar dependências pelo lockfile no ambiente de publicação, revisar advisories e preparar supervisão/SIGTERM, acesso de rede, capacidade e orçamento.
5. Obter autorização específica para teste real com denúncia/conta sintéticas; observar criação de outbox, publicação, inventário e ACK, depois redelivery/falha transitória/quarentena, sem envolver usuários reais.
6. Conferir separadamente a disponibilidade do adaptador Blob requerido para a apresentação. Sua variante na branch de origem não foi importada por esta recuperação de Queue.
7. Validar Web/mobile no ambiente final e o compromisso de latência/custo. Não houve build mobile/Web ou deploy nesta tarefa, pois nenhum contrato de UI mudou.

A recuperação técnica está concluída e testada isoladamente. A validação operacional do Azure Queue com o banco restaurado permanece pendente de autorização e infraestrutura, sem resultado real inventado.
# Atualização posterior: Blob Storage

A recuperação independente do adaptador Blob foi concluída após esta auditoria. Consulte o [relatório de Blob Storage](../azure-blob/README.md) para o estado atual, testes e pendências de homologação. As observações abaixo sobre Blob ausente descrevem o momento da recuperação da fila.

