# Workers como WebJobs contínuos

Preparação em **02/12/2026**, branch `mrcatt`, para o App Service Linux **reporta-cotia-api / rg-reporta-cotia**, Node 24, B1. Não houve acesso a banco/Storage/Expo reais, consumo de mensagens, notificação, alteração remota, deploy, commit ou push. Flags de produção não foram alteradas. A migração de imagens informada como concluída pelo usuário não foi repetida; suas alterações locais anteriores foram preservadas.

## Auditoria e arquitetura

| Processo existente | Responsabilidade e garantias mantidas |
| --- | --- |
| `npm run queue:publish` | Publica outbox usando transação, lock e `skipLocked`; envia antes de marcar. Uma interrupção pode duplicar entrega, sem prometer exactly-once. Retry por evento exponencial até 1 hora. Não recria filas. |
| `npm run queue:worker` | Recebe uma mensagem por vez, visibility 120 s; inventaria referências, sem transformar Blob. Deduplica por eventId e serializa denúncia. Até 5 tentativas transitórias, backoff de visibilidade até 300 s; quarentena em PostgreSQL antes de apagar a mensagem. |
| `npm run notifications:worker` | Push Outbox independente. Leases de 60 s; recuperação de claims interrompidos, até 5 tentativas de envio e 12 de receipts, backoff até 1 hora. Envio de resultado ambíguo permanece `unknown`, sem reenvio cego; confirmação Expo não prova visualização no aparelho. |

O Queue Client existente usa **DefaultAzureCredential**, endpoint HTTPS e retries do SDK (até 3 tentativas, timeout de 15 s por tentativa). Publisher necessita Storage Queue Data Message Sender e consumidor Storage Queue Data Message Processor no escopo da fila. A identidade de runtime é a Managed Identity do App Service, não a identidade OIDC de deploy. Push usa Expo HTTP/fetch e, quando necessário, `EXPO_ACCESS_TOKEN`; Firebase/FCM v1 permanecem no EAS, sem Account Keys ou credenciais Firebase no ZIP.

Entrypoints e dependências foram inspecionados. Todos reutilizam o PostgreSQL central com TLS e os módulos de produção do site. As regras de processamento de Queue e push não foram reconstruídas.

## Compatibilidade e estrutura

WebJobs Linux são suportados no stack não Alpine; Node 24 integrado é o alvo. O [guia oficial de execução](https://learn.microsoft.com/en-us/azure/app-service/webjobs-execution) descreve `App_Data/jobs/continuous`, `run.*`, singleton e encerramento. Mantivemos essa grafia exata no Linux, sem duplicar uma árvore alternativa em minúsculas.

```text
backend/App_Data/jobs/continuous/
  queue-publisher/{run.sh,settings.job}
  queue-worker/{run.sh,settings.job}
  notifications-worker/{run.sh,settings.job}
backend/scripts/webjob.js
```

Cada shell usa LF, shebang Bash, cwd `/home/site/wwwroot` e `exec node scripts/webjob.js <nome>`. O `exec` evita pai npm/shell retendo sinais. `REPORTA_APP_ROOT` existe apenas para um caminho alternativo explícito de homologação; produção usa a raiz padrão. Não instala pacotes, executa migrations/seeds ou inicia a API. Os três arquivos `settings.job` definem `is_singleton:true`, `stopping_wait_time:240` e `shutdownGraceTimeLimit:300`.

Singleton evita múltiplas instâncias do **mesmo WebJob** no escalonamento do site; não impede alguém de iniciar os mesmos scripts por SSH/CLI, outro App Service ou outro nome. Não mantenha processos manuais paralelos. Locks/leases/idempotência já existentes continuam sendo a proteção final contra concorrência e reinícios.

O launcher mantém jobs com flag desligada vivos e ociosos, registrando `disabled` uma vez, sem carregar banco ou SDK. Isso evita ciclos contínuos de saída/restart. Quando habilitado, chama os mesmos `main` existentes, com configuração apenas desse processo. O CLI normal dos workers continua disponível.

## Correções de ciclo de vida e polling

- Queue já aguardava operação em curso em SIGTERM/SIGINT. Foi acrescentado backoff ocioso limitado, opcional para o CLI; sem parâmetro extra, mantém o intervalo anterior.
- O processo de notificações carregava modelos antes de verificar a flag e não interrompia a espera de polling. Agora carrega banco/provider somente se habilitado, valida configuração, trata sinal durante autenticação/lote, aguarda o lote em curso e fecha o pool em `finally`. Foi mantida a semântica de entrega/receipts.
- O launcher observa `WEBJOBS_SHUTDOWN_FILE` a cada segundo e encaminha SIGTERM, como exige a [referência App Service](https://learn.microsoft.com/en-us/azure/app-service/reference-app-settings). Remove observador e handlers ao terminar.

Os tempos do settings.job são orçamento solicitado, não garantia de que o container/site aguardará tudo. Um batch push pode fazer várias requisições de até 15 s mais consultas. Se a plataforma matar antes, Queue depende da visibilidade/idempotência e push da recuperação de leases/estado unknown. A aplicação não promete perda zero no provedor ou encerramento instantâneo em chamada externa bloqueada. Homologar parada/restart no ambiente real.

## Pacote e CI/CD

`App_Data` entrou na allowlist do pacote e é obrigatório nos validadores. O staging aplica chmod 0755 aos launchers; CI também confere `bash -n`. `.gitattributes` garante LF. O validador exige exatamente os três jobs, entrypoints e singleton/grace, tanto no staging como após extrair o ZIP. A validação de dependências em processo isolado continua obrigatória, incluindo dotenv, Sharp e SDKs. Não existe cópia de node_modules por job nem busca em diretórios ancestrais.

ZIP contém uma única árvore de produção na raiz e os jobs em `App_Data`, preservados a cada publicação com `--clean true`. Não publique os jobs avulsos fora do repositório: uma publicação posterior pode apagá-los. `disable.job` de parada manual também não deve ser considerado proteção durável contra uma nova publicação limpa; para manutenção use flags/global stop em Application Settings.

OIDC, secrets, branch mrcatt, health check, pacote pronto e verificações de credenciais foram preservados. O preflight agora exige **BUILD_FLAGS=Off** e **WEBSITE_SKIP_RUNNING_KUDUAGENT=false**; não muda configurações. Mantém `SCM_DO_BUILD_DURING_DEPLOYMENT=false`, `ENABLE_ORYX_BUILD=false`, ausência de Run From Package conflitante e SCM Basic Auth desabilitado. O [quickstart oficial](https://learn.microsoft.com/en-us/azure/app-service/quickstart-webjobs) exige o Kudu agent para todos os apps Linux. Se houver divergência, o deploy para com uma instrução e a correção depende de autorização do operador.

## Configuração e limites de identidade

O App Service deve ter Always On ativo, Node 24 Linux e o agente Kudu ativo. O [guia oficial](https://learn.microsoft.com/en-us/azure/app-service/webjobs-create?tabs=linuxcode) informa que WebJobs compartilham o ambiente do app sem cobrança separada; ainda compartilham seus limites de CPU/memória.

As configurações existentes do site são herdadas pelo processo. O launcher verifica Node 24 e, para Queue em Azure (`WEBSITE_INSTANCE_ID`), exige presença de `IDENTITY_ENDPOINT`/`IDENTITY_HEADER` antes de carregar o worker. Somente presença booleana é registrada, nunca seus valores. **Isso não comprova aquisição de token ou RBAC.** A disponibilidade do endpoint no contexto efetivo Kudu/worker precisa ser homologada; autenticação bem-sucedida na API não é prova suficiente para o WebJob.

Os jobs são processos separados, mas compartilham as configurações e a identidade do mesmo App Service. Não existe isolamento de segredos/RBAC por job nesta proposta; os papéis da identidade são a união dos acessos do site. Não foi criada uma identidade ou serviço novo para cada processo.

Se `WEBJOB_MANAGED_IDENTITY_ENDPOINT_UNAVAILABLE` ocorrer, verificar agente/runtime/injeção de ambiente com o suporte do serviço; não copiar IDENTITY_HEADER, não exportar tokens da API, não instalar Azure CLI para fallback e não usar Storage Keys. Se o endpoint existe e o SDK recebe 403, revisar a identidade e papéis no escopo correto. `AZURE_CLIENT_ID` só seleciona uma identidade atribuída pelo usuário de **runtime**, quando aplicável; não colocar o client-id da identidade de deploy nos App Settings por engano.

Variáveis existentes: `DATABASE_URL`, parâmetros TLS/pool, `AZURE_QUEUE_ENABLED`, `AZURE_STORAGE_QUEUE_ENDPOINT`, `AZURE_DENUNCIA_QUEUE`, `PUSH_DELIVERY_ENABLED`, `EXPO_ACCESS_TOKEN` quando exigido. Não foram alteradas suas credenciais. As novas opções abaixo são overrides **dos WebJobs**, sem reduzir o pool da API:

| Variável | Padrão WebJob | Efeito |
| --- | ---: | --- |
| `WEBJOB_DB_POOL_MAX` | 1 | Máximo por worker, validado entre 1 e 5; min sempre 0. |
| `WEBJOB_QUEUE_POLL_MS` | 10000 | Intervalo base dos dois processos Queue. |
| `WEBJOB_PUSH_POLL_MS` | 30000 | Intervalo base de push. |
| `WEBJOB_IDLE_MAX_MS` | 60000 | Teto do backoff de polling vazio/erro; deve ser >= bases. |
| `WEBJOB_PUSH_BATCH_SIZE` | 5 | Lote push menor para B1 e shutdown. |

O CLI fora de WebJobs mantém seus defaults: Queue 1 s, push 5 s/lote 20. O CLI também aceita `AZURE_QUEUE_IDLE_MAX_MS`, `PUSH_POLL_MS` e `PUSH_IDLE_MAX_MS`, sem exigir novos parâmetros para uso anterior.

## Custos e capacidade

Com API `DB_POOL_MAX=5` e os três workers em 1, o teto teórico é **8 conexões de aplicação**, não 20; analytics compartilha o pool da API. É um teto, não consumo fixo; min 0 e fechamento/idle liberam conexões. Contam à parte conexões operacionais e outros clientes; pooling Neon não multiplica a cota gratuita nem elimina consultas.

Estimativa de planejamento, não benchmark: reservar inicialmente **80–180 MiB por worker** (240–540 MiB para os três), além da API, runtime/Kudu e picos Sharp da API. Não é consumo garantido ou medido em Azure. Cada processo tem heap e pool próprios; o consumer apenas inventaria referências e não processa imagens. CPU em repouso deve ser baixa por esperas assíncronas, mas backlogs e a API competem pelo mesmo B1. Medir Working Set, CPU, latência e event-loop antes de aumentar lote/pools. Nenhum limite de memória real foi medido nem plano aumentado. Em pressão, reduzir lote/conexões/atividade antes de considerar outra infraestrutura; não aplicar um NODE_OPTIONS global agressivo que prejudique a API.

Em repouso, após a rampa, cada job consulta no máximo aproximadamente uma vez por minuto com os defaults. Queue worker faz cerca de **1.440 receives vazios/dia**, contra 86.400 com polling de 1 s. Durante trabalho contínuo com base de 10 s pode fazer 8.640 receives/dia; SDK retry aumenta chamadas em falha. Publisher não chama Queue quando a outbox está vazia. Um evento normalmente acrescenta send + receive + delete, além de polling e possíveis retries/updateMessage. Não se trata de estimativa monetária de fatura.

**Polling a cada 60 s ainda mantém o Neon ativo.** O [scale-to-zero Neon](https://neon.com/docs/introduction/scale-to-zero) depende normalmente de cinco minutos sem consultas; publisher e push continuam consultando, analytics e health/Always On da API também podem impedir suspensão. Exemplo puramente aritmético: compute em 0,25 CU ligado 24 h consome 6 CU-h/dia (~180 em 30 dias). Isso não é a franquia contratada nem valor de cobrança do projeto. Monitorar a cota real e desligar processamento fora da janela necessária; reduzir polling não garante gratuidade. Para a apresentação, uma janela de algumas horas é mais previsível que deixar todo o pipeline ativo 24/7.

O perfil econômico admite até ~60 s de espera em cada estágio ocioso, não promete notificações instantâneas. Para a demonstração, considerar temporariamente base Queue 1 s, push 2 s e teto ocioso 5 s, lote 2; o receive vazio pode chegar a ~17.280/dia se esse perfil ficar ligado. A alteração de settings reinicia processos, então prepará-la antes do ensaio, com flags false, somente após autorização:

```powershell
az webapp config appsettings set -g rg-reporta-cotia -n reporta-cotia-api --settings WEBJOB_QUEUE_POLL_MS=1000 WEBJOB_PUSH_POLL_MS=2000 WEBJOB_IDLE_MAX_MS=5000 WEBJOB_PUSH_BATCH_SIZE=2 --output none
```

Após a janela, voltar aos valores econômicos ou parar os jobs. Não desligar/ligar o banco para economizar em meio a um teste de entrega.

## Publicação e ativação gradual — comandos posteriores

**Nada abaixo foi executado.** Revisar, versionar e enviar as alterações antes de acionar o workflow. Há alterações locais anteriores de migração neste checkout; não descartá-las nem incluí-las às cegas num commit dos WebJobs. As configurações reais ainda devem ser conferidas sem imprimir segredos.

1. Manter as flags false. Se a configuração atual exigir correção, estes comandos são apenas para execução **após autorização**, sem aumentar o plano:

```powershell
az webapp config appsettings set -g rg-reporta-cotia -n reporta-cotia-api --settings WEBSITE_SKIP_RUNNING_KUDUAGENT=false BUILD_FLAGS=Off SCM_DO_BUILD_DURING_DEPLOYMENT=false ENABLE_ORYX_BUILD=false AZURE_QUEUE_ENABLED=false PUSH_DELIVERY_ENABLED=false --output none
az webapp config set -g rg-reporta-cotia -n reporta-cotia-api --always-on true --output none
```

2. Validar existência da fila por uma identidade de operador autorizada em leitura; não criar fila nem enviar/consumir mensagens:

```powershell
az storage queue exists --account-name streportacotiaacad01 --name denuncia-processing --auth-mode login --query exists -o tsv
```

Usar o nome real de `AZURE_DENUNCIA_QUEUE` se diferente. Esta consulta usa a identidade CLI do **operador**, não comprova os papéis da Managed Identity do job; o papel Message Sender isolado pode não permitir consultar propriedades. Não ampliar RBAC para contornar diagnóstico inadequado.

3. Publicar o backend/ZIP completo com flags false pelo fluxo existente:

```powershell
gh workflow run deploy-backend-azure.yml --repo GuiBispo2024/Reporta_Cotia --ref mrcatt
gh run list --repo GuiBispo2024/Reporta_Cotia --workflow deploy-backend-azure.yml --limit 5
gh run watch RUN_ID --repo GuiBispo2024/Reporta_Cotia --exit-status
```

Confirmar API saudável, três jobs visíveis e logs `disabled`, sem banco carregado. `Running` do WebJob com log disabled significa launcher ocioso, não Queue ativa. Confirmar permissões 0755 e Node 24 no contexto real. Não rodar outro `npm run queue:*` em SSH.

4. Para homologação autorizada, revisar a quantidade de outbox/entregas pendentes antes de ativar. A flag é global: ela não seleciona somente um evento e poderá liberar backlog real. Se houver itens de outros usuários, não habilitar push para ensaio sem plano aprovado. Parar jobs, alterar flags e depois iniciar seletivamente, por API ARM com autenticação Microsoft Entra (sem Basic Auth):

```powershell
$siteId = az webapp show -g rg-reporta-cotia -n reporta-cotia-api --query id -o tsv
foreach ($job in @('queue-publisher','queue-worker','notifications-worker')) {
  az rest --method post --url "https://management.azure.com$siteId/continuouswebjobs/$job/stop?api-version=2024-11-01" --output none
}
az webapp config appsettings set -g rg-reporta-cotia -n reporta-cotia-api --settings AZURE_QUEUE_ENABLED=true PUSH_DELIVERY_ENABLED=false --output none
az rest --method post --url "https://management.azure.com$siteId/continuouswebjobs/queue-worker/start?api-version=2024-11-01" --output none
az rest --method post --url "https://management.azure.com$siteId/continuouswebjobs/queue-publisher/start?api-version=2024-11-01" --output none
```

A alteração de App Settings pode reiniciar a API e os jobs. Conferir novamente o estado; não confiar apenas em marcadores de parada no diretório limpo pelo deploy. Para manutenção global, `WEBJOBS_STOPPED=1` é um freio persistente de todos os jobs e exige remoção/0 antes de start. Não colocá-lo em 1 e esperar que start individual o sobreponha.

5. Só após autorização de teste real, criar uma denúncia sintética via API com Queue ativa/push inativo; confirmar um evento de outbox, publicação, inventário e ACK, sem mudança em Blob/geografia. Validar restart/redelivery pela deduplicação e eventual quarentena com dados sintéticos, não mensagens de usuários. Uma execução sem erro não prova idempotência de todas as falhas; os mocks cobrem as fronteiras localmente.

6. Para push, usar aparelho físico e usuário/dispositivo de teste com consentimento, sessão válida, preferências habilitadas e token Expo atual. Revisar backlog; então ativar e iniciar o job:

```powershell
az webapp config appsettings set -g rg-reporta-cotia -n reporta-cotia-api --settings PUSH_DELIVERY_ENABLED=true --output none
az rest --method post --url "https://management.azure.com$siteId/continuouswebjobs/notifications-worker/start?api-version=2024-11-01" --output none
```

Gerar transição de moderação autorizada da denúncia sintética; verificar evento/delivery/ticket/receipt e chegada no dispositivo. Não imprimir token push, JWT, payload pessoal ou EXPO_ACCESS_TOKEN. Não mexer em FCM v1 para corrigir um erro de processo.

## Monitoramento, parada e limitações

Monitoramento ARM somente leitura após autorização:

```powershell
az rest --method get --url "https://management.azure.com$siteId/continuouswebjobs?api-version=2024-11-01" --query 'value[].{name:name,status:properties.status}' -o table
```

Portal → App Service → WebJobs → selecionar job → logs; consultar status, ausência de restart storm, tempos, fila/backlog, duplicatas/quarentena e leases push. A disponibilidade da interface e o formato da resposta ARM precisam ser confirmados no ambiente. Se um comando CLI/Kudu pedir senha de publicação, não habilitar SCM Basic Auth: usar Portal autenticado/ARM e verificar RBAC. Referências: [ações de WebJobs ARM](https://learn.microsoft.com/en-us/rest/api/appservice/web-apps/start-continuous-web-job?view=rest-appservice-2024-11-01) e [CLI WebJobs](https://learn.microsoft.com/en-us/cli/azure/webapp/webjob/continuous).

Desativação controlada, sem apagar mensagens/dados:

```powershell
az webapp config appsettings set -g rg-reporta-cotia -n reporta-cotia-api --settings WEBJOBS_STOPPED=1 AZURE_QUEUE_ENABLED=false PUSH_DELIVERY_ENABLED=false --output none
```

Confirmar término dos lotes/status stopped. Para publicar/reinspecionar launchers em idle posteriormente, manter flags false e definir `WEBJOBS_STOPPED=0`. O marcador de shutdown é da plataforma: não apagar manualmente durante execução. Desativar Queue impede novas outboxes de denúncia pelo comportamento existente da flag; não é pausa isolada apenas do publisher. Revisar essa consequência antes de desligar em operação.

Limitações reais: share de CPU/memória e reinícios com a API; Linux não Alpine/agente obrigatório; MI deve ser validada no job; singleton não é exclusão global de processos manuais; polling mantém Neon acordado; entrega push ambígua não vira exactly-once; parar após enviar não consegue recolher uma notificação já entregue. Os períodos e identidades propostos exigem homologação, não foram validados remotamente.

## Arquivos e testes

Criados: seis arquivos sob `backend/App_Data`, `backend/scripts/webjob.js`, `.gitattributes`, `.github/scripts/backend-webjobs.cjs`, `.github/scripts/backend-webjobs.test.cjs`, `backend/tests/unit/notification-process.test.js` e este guia. Modificados nesta tarefa: scripts Queue/push, teste queue-process, `.env.example`, validadores package/runtime/azure, teste backend-deploy e workflow de deploy. Nenhuma dependência adicionada ou lockfile alterado por esta preparação.

Os testes cobrem estrutura/LF, roteamento, singleton, flags desligadas sem banco/SDK, shutdown por sinal/arquivo, pool por processo, falha de MI, polling/backoff e cleanup de conexões. A validação do ZIP continua verificando segredos, árvore de dependências isolada e Sharp; agora exige WebJobs também. Resultados finais são registrados abaixo. O que depende de Linux/App Service/MI/RBAC e ensaio físico continua pendente.

Resultados executados localmente:

- **Backend completo: 436 testes aprovados / 56 suítes**, cerca de 119 segundos, SQLite descartável/mocks; sem serviços reais.
- **CI/CD: 18 testes aprovados, zero ignorados**, com ZIP de teste local informado a `BACKEND_TEST_ZIP`, cerca de 118 segundos. Inclui os sete testes específicos de WebJobs e os testes anteriores de isolamento/segurança.
- Staging de produção com **17.740 arquivos** aprovado; árvore prod de uma instalação isolada anterior com mesmo lockfile, sem reutilizar node_modules de desenvolvimento. ZIP local Windows (~49 MB) passou por inspeção dos seis arquivos de jobs, integridade, extração, scanner, carga isolada das dependências e transformação Sharp. **Esse ZIP não deve ser publicado: o artefato de deploy deve ser gerado no Linux pelo workflow.**
- Bash `-n` e LF conferidos nos três launchers; YAML e permissões OIDC conferidos; `git diff --check` passou. O teste dos launchers foi repetido após acrescentar metadados não sensíveis ao log disabled.

Não foram executados novamente instalação Linux com hooks ou deploy. Continuam pendentes: confirmar flags false e configurações do site, definir o agente Kudu se necessário mediante autorização, publicar manualmente, conferir chmod/discovery/Node 24/MI no contexto real, medir B1, revisar backlog e homologar Queue e aparelho físico com autorização própria de escrita/envio. A apresentação está prevista para **05/12/2026**; não declarar o pipeline operacional só com os testes locais.
