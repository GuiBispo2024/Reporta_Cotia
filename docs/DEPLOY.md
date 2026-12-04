# Deploy, diagnóstico e recuperação

Este é um procedimento operacional de referência. A consolidação documental não executa os comandos abaixo nem autoriza alterações remotas. Confirmar destino, responsável e autorização antes de backup remoto, migrations, alterações de configuração, publicação, replay ou operações de dados. Nunca imprimir `.env`, App Settings, connection strings, service accounts ou tokens para diagnosticar uma falha.

## Frontend Vercel

O projeto usa `frontend/` como raiz, instalação reprodutível e build `npm run build`, com saída `build/`. O código de produção usa proxy `/api`; [vercel.json](../frontend/vercel.json) encaminha à API Azure e preserva fallback da SPA. `REACT_APP_API_URL` seleciona a API no desenvolvimento. Não colocar segredos em variáveis `REACT_APP_*`: elas entram no bundle público.

Após uma publicação autorizada, validar login/cookie de mesma origem, navegação direta em rotas da SPA, chamadas `/api`, imagens privadas e CORS. Configuração atual do provedor deve ser conferida pelo operador; este repositório não comprova qual execução está publicada.

## Backend Azure App Service

Alvo informado: `reporta-cotia-api`, resource group `rg-reporta-cotia`, Linux B1, Node 24 LTS. A raiz do pacote é o conteúdo de `backend`, com `package.json`, `index.js`, fontes, migrations, imagens padrão, `App_Data` e `node_modules` Linux. O comando de início é `npm start`; a API usa `PORT` do ambiente, com fallback local 8081. Inicialização não executa sync, migration ou seed.

O workflow [deploy-backend-azure.yml](../.github/workflows/deploy-backend-azure.yml) é `workflow_dispatch`, com guard para `GuiBispo2024/Reporta_Cotia` e `refs/heads/mrcatt`. OIDC usa os secrets `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID`, `id-token: write` e audience `api://AzureADTokenExchange`. A federação é por branch, sem GitHub Environment. Migrar futuramente para `main` exige alterar tanto o guard do workflow quanto o subject da credencial federada; não basta renomear a branch na interface.

O build em Ubuntu/Node 24 executa `npm ci --omit=dev --no-audit --no-fund`, valida dependências e transformação Sharp, shells/WebJobs e conteúdo permitido. O ZIP preserva links internos e permissões Linux; não copiar módulos Windows. A extração de teste roda fora do checkout e recusa dependências resolvidas em ancestrais, `NODE_PATH` ou fora do pacote. A validação é repetida no ZIP baixado antes do login Azure.

Artefatos: `backend-linux-COMMIT_SHA`, contendo `backend-linux.zip` e SHA-256, retenção configurada de três dias. O job deploy compara checksum, faz preflight, publica o mesmo ZIP sem remontagem/build remoto e verifica a saúde HTTPS/PostgreSQL. Nenhuma migration é executada pelo workflow.

Preflight espera Always On, Node 24 Linux, agente Kudu ativo (`WEBSITE_SKIP_RUNNING_KUDUAGENT=false`), `BUILD_FLAGS=Off`, `SCM_DO_BUILD_DURING_DEPLOYMENT=false`, `ENABLE_ORYX_BUILD=false`, sem configuração conflitante de Run From Package/build customizado e sem SCM Basic Auth. Ele valida, não corrige o ambiente. Variáveis da aplicação e identidades estão em [Infraestrutura](INFRAESTRUTURA.md).

Quando houver autorização para publicar, selecionar o commit revisado de `mrcatt` e acionar manualmente Actions → Deploy backend to Azure. Alternativa do operador:

```sh
gh workflow run deploy-backend-azure.yml --repo GuiBispo2024/Reporta_Cotia --ref mrcatt
```

## Banco e migrations controladas

Antes de qualquer escrita, conferir a branch Neon, banco, backup e histórico. `DATABASE_URL` é da aplicação/pooler; `DATABASE_URL_DIRECT` é do endpoint direto da mesma branch/banco. O CLI não carrega segredos automaticamente no shell de ferramentas PostgreSQL. Diagnóstico próprio, somente leitura, executado em `backend` após autorização de acesso:

```sh
npm run db:diagnose
npm run db:diagnose -- --migrations
```

O diagnóstico não inicia API/workers nem cria `SequelizeMeta`; informa destino sem senha, TLS e divergências do histórico. Saída 0: conhecido em dia; 2: histórico ausente/pendente/desconhecido requer revisão; 1: falha de configuração/conexão. Não inserir/apagar linhas de `SequelizeMeta` para esconder divergência, nem usar seeds/sync para corrigir banco restaurado.

Somente após revisar migrations pendentes, backup e destino, aplicar com `npm run db:migrate` pelo operador autorizado, usando conexão direta. Arquivos já registrados não devem ser reaplicados. Publicar API e workers compatíveis com o schema de forma coordenada. Não executar `db:migrate:undo`, `sync({force:true})` ou `sync({alter:true})` como recuperação padrão.

### Autorização persistente push

[202612030001-persistent-push-authorization.js](../backend/migrations/202612030001-persistent-push-authorization.js) acrescenta campos de autorização, versão de preferências e `PushRevocations`. Muda a FK de `PushDevices.sessionId` para `SET NULL`/`CASCADE` e executa explicitamente `DROP NOT NULL` no PostgreSQL dentro da transação. O gerador Sequelize omite esse comando quando `changeColumn` inclui `REFERENCES`. Legados não recebem consentimento persistente automaticamente.

O `down` foi intencionalmente bloqueado: retornar `NOT NULL`/cascata poderia invalidar ou apagar autorizações após limpeza de sessões. Recuperação exige correção para frente ou plano específico revisado, sem restaurar produção às cegas.

Se uma branch isolada de homologação já aplicou a versão anterior, não reaplicar a migration inteira. Após conferir endpoint/branch e autorizar o reparo, executar nela:

```sql
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE "PushDevices" ALTER COLUMN "sessionId" DROP NOT NULL;
COMMIT;
```

Conferir `information_schema.columns.is_nullable=YES` e a definição da FK com `ON DELETE SET NULL ON UPDATE CASCADE`. Isso não altera `SequelizeMeta`. Outra opção é criar branch de homologação a partir de estado anterior à migration e aplicar a versão corrigida uma vez; clonar um estado já migrado também copia seu histórico. A validação física do novo push permanece separada da correção de schema.

## Saúde e WebJobs

`GET /` retorna `status=ok`/`database=connected` quando autentica no PostgreSQL; falha retorna 503/degraded. O Swagger está em `/api-docs/`. Probes de saúde consultam o banco e podem manter o Neon ativo.

Conferir os três nomes `queue-publisher`, `queue-worker`, `notifications-worker`, flags, logs e identidade efetiva. `Running` não comprova processamento. Correlacionar outbox, tentativas, lease, quarentena, delivery e receipt por IDs técnicos; não registrar payloads privados. Flags desligadas mantêm os launchers ociosos. Não iniciar processos CLI duplicados, nem supor que `disable.job` avulso sobreviverá à próxima publicação limpa.

Para manutenção autorizada, preparar pausa das flags/processamento e aguardar operações em curso antes de atualizar schema/runtime. Restaurar somente a configuração previamente aprovada; não habilitar push real só para testar saúde. A [Infraestrutura](INFRAESTRUTURA.md) documenta polling, pools, shutdown e consumo.

Replay é excepcional: revisar causa e quarentena antes de usar `npm run queue:replay -- MESSAGE_ID --confirm-replay`, com o ID da mensagem em `DenunciaQuarantine`, não o ID da denúncia. Ele cria nova identidade de evento, não apaga a auditoria original. Não reprocessar automaticamente entregas push `canceled` ou envios `unknown`.

## Backup e restauração isolada

Usar ferramentas PostgreSQL compatíveis com o servidor, endpoint direto e TLS verificado. Configurar privadamente `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`, `PGSSLMODE=verify-full` e arquivo de senha protegido (`PGPASSFILE`) ou serviço PostgreSQL. Não colocar senha/URL completa na linha de comando, no histórico ou nos arquivos Markdown. Não copiar automaticamente o destino de produção para um procedimento de restauração.

Exemplo de backup autorizado, com destino privado fora do artefato:

```sh
pg_dump --format=custom --no-owner --no-acl --file=../.local/backups/reporta-cotia.dump
pg_restore --list ../.local/backups/reporta-cotia.dump
```

Criar antes a pasta privada e conferir permissões/ACL. Guardar dump e checksum com acesso restrito. `--list` valida leitura do catálogo, não comprova restauração íntegra. Para o ensaio, configurar outro endpoint/branch e banco vazio descartável, conferir novamente o destino e só então:

```sh
pg_restore --exit-on-error --no-owner --no-acl --dbname=reporta_cotia_restore_test ../.local/backups/reporta-cotia.dump
```

Conferir tabelas, contagens, `SequelizeMeta`, FKs, nulabilidade, transações e API isolada com envios/consumo reais desligados. Dump não inclui arquivos Blob nem configurações dos provedores; preservar separadamente inventário/manifestos e plano de recuperação desses recursos. Nunca usar restauração sobre produção ou `--clean` como primeiro passo de diagnóstico.

## Falhas de publicação

Preservar run/commit, checksum e logs sanitizados. Para `MODULE_NOT_FOUND`, comparar o artefato da execução que falhou com `/home/site/wwwroot`: arquivo ausente no ZIP, ausente após extração ou presente mas inacessível ao runtime são problemas diferentes. Conferir raiz, permissões e links; sucesso no console SCM não comprova acesso pelo processo HTTP.

Em ambiente Linux confiável, os validadores do mesmo commit podem inspecionar o ZIP sem iniciar serviços:

```sh
sha256sum --check backend-linux.zip.sha256
node .github/scripts/backend-package.cjs zip /caminho/absoluto/backend-linux.zip
```

Usar Portal → Log stream/Deployment Center e logs dos WebJobs. Não executar `npm install` manual no `wwwroot`, instalar módulos globais, copiar `node_modules` Windows, ativar Oryx ou expor App Settings para mascarar a falha. Reimplantar um artefato anterior validado exige avaliar compatibilidade com migrations já aplicadas; rollback de código não implica rollback de banco.

## Mobile e validação final

O [guia mobile](../mobile/README.md) descreve perfis EAS. Staging usa ambiente EAS `preview`, distribuição interna e APK; production usa AAB. `GOOGLE_SERVICES_JSON` deve corresponder ao package do build e FCM v1 deve estar configurado no EAS. O APK já informado como em compilação não é refeito por esta reorganização documental.

Após publicação autorizada, validar saúde, Swagger de mesma origem, login/refresh/logout, CORS/proxy, imagens privadas, permissões e processamento dos três jobs. Ensaiar backup/restauração isolada e conferir a migration push efetiva. No APK atualizado, autenticar e ativar explicitamente; seguir a [homologação de notificações persistentes](TESTES.md). Registrar resultados reais sem confundir mocks, export Hermes, provider receipt e recebimento físico.
