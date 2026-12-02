# CI/CD do backend para Azure App Service

Atualização de workers: [WebJobs contínuos no mesmo App Service](../webjobs/README.md). O ZIP passa a incluir os três jobs, preservando flags desabilitadas e exigindo agente Kudu Linux na configuração revisada.

Correção posterior: [MODULE_NOT_FOUND e validação isolada do ZIP](module-not-found/README.md). A extração agora inclui carregamento obrigatório das dependências do próprio artefato e transformação Sharp, tanto no build quanto no deploy.

Implementação local na branch `mrcatt`. **Nenhum commit, push, login Azure, deploy ou teste contra serviços remotos foi executado.** O workflow disponibiliza o pacote Linux antes do login; sua primeira execução real depende das etapas abaixo.

## Auditoria e arquivos

O único workflow existente, `.github/workflows/validate.yml`, foi inspecionado e permanece intacto: testes backend, PostgreSQL descartável para migrations, Web e mobile. O backend usa CommonJS, `npm start` → `node index.js`, porta dinâmica `PORT` e encerramento controlado. Não há hook próprio de instalação que execute migrations/seeds. Os caminhos necessários ao runtime estão dentro de `backend`; referências relativas dos modelos também permanecem nesse diretório.

As dependências de runtime estão em `dependencies`. Jest, Supertest, SQLite e sequelize-cli são ferramentas de teste/operação em desenvolvimento; não são necessários à API PostgreSQL, publisher ou workers em produção. Os scripts de migrations existentes não são executados pelo deploy e a CLI de migrations não integra a instalação de produção. Nenhuma dependência ou lockfile foi atualizada nesta tarefa.

O lockfile v3 corresponde aos manifests e contém os opcionais Linux x64 do Sharp/libvips. Sharp é a dependência nativa crítica; bcryptjs é JavaScript. As versões instaladas de Sharp/SDKs e o requisito Node aceitam Node 24. A compatibilidade efetiva Linux será verificada no runner por instalação limpa e transformação de imagem, não inferida dos binários Windows.

A inspeção dos nomes rastreados não encontrou chave privada, dump, arquivo de conta Firebase ou `.env` backend real rastreado. Há `backend/.env.example` com placeholders e três arquivos `.env` mobile com apenas `API_BASE_URL` e `API_TIMEOUT_MS`; eles não entram no pacote. A verificação de conteúdo procurou padrões de credenciais sem imprimir valores. Não se trata de uma varredura completa do histórico Git.

Arquivos criados:

- `.github/workflows/deploy-backend-azure.yml`.
- `.github/scripts/backend-runtime.cjs`: carregamento das dependências, sintaxe, Swagger e transformação Sharp.
- `.github/scripts/backend-package.cjs`: allowlist de staging, filtro de arquivos/credenciais e conferência do ZIP.
- `.github/scripts/azure-backend.cjs`: preflight de leitura e teste HTTPS com tentativas limitadas.
- `.github/scripts/backend-deploy.test.cjs`: testes locais com dados sintéticos, sem Azure ou PostgreSQL.
- Este documento. O README principal recebeu um link.

## Estrutura do workflow

Somente `workflow_dispatch`, repositório `GuiBispo2024/Reporta_Cotia` e ref `refs/heads/mrcatt`. Concurrency única para `reporta-cotia-api`, sem cancelar implantação em curso. Dois jobs em `ubuntu-24.04`, Node 24, timeout de 20 minutos por job:

1. **build:** cache npm pelo lockfile; `npm ci --omit=dev --no-audit --no-fund` dentro de backend, preservando opcionais e scripts nativos; `npm ls --omit=dev`; verificações offline; staging, ZIP, checksum e artefato com retenção de **3 dias**.
2. **deploy:** baixa e confere novamente o ZIP; login OIDC; preflight de configuração sem escrita; Azure CLI publica exclusivamente no App Service existente; testa saúde HTTPS.

Permissão global `contents: read`; somente o job deploy recebe `id-token: write`. Não há GitHub Environment: adicioná-lo mudaria o subject federado. Não há deploy em push nem inicialização de publisher/worker/push. O processo analítico interno já existente da API permanece como antes.

Actions oficiais consultadas: [checkout 7.0.1](https://github.com/actions/checkout/releases/tag/v7.0.1), [setup-node 7.1.0](https://github.com/actions/setup-node/releases/tag/v7.1.0), [upload-artifact 7.0.2](https://github.com/actions/upload-artifact/releases/tag/v7.0.2), [download-artifact 8.0.2](https://github.com/actions/download-artifact/releases/tag/v8.0.2) e [Azure Login 3.1.0](https://github.com/Azure/login/releases/tag/v3.1.0). Referências usam tags de versão específicas; não SHA imutável. O workflow antigo mantém suas versões anteriores.

## Pacote e verificações

Raiz do ZIP: `package.json`, `package-lock.json`, `index.js`, `app.js`, `.sequelizerc`, `node_modules` Linux e diretórios de código/configuração, migrations, imagens padrão e workers. A pasta intermediária `backend/` não entra. `seed/` e scripts operacionais permanecem disponíveis como código; nada os executa automaticamente.

Somente os diretórios explicitamente permitidos são copiados. Frontend, mobile, testes raiz, uploads de usuários, coverage, `.env*`, metadados Git e arquivos fora da allowlist ficam fora. READMEs não necessários ao runtime são omitidos, inclusive de dependências; licenças são preservadas. Arquivos ocultos necessários, incluindo `.sequelizerc` e arquivos npm, são mantidos. Links npm são preservados e conferidos contra escapes da raiz.

O scanner rejeita caminhos absolutos, `..`, arquivos de credenciais, chaves, dumps, backups, arquivos compactados inesperados e padrões de conteúdo de conta de serviço, material PEM, DSN com senha e chave/SAS de Storage. A chave pública conhecida do emulador Azurite presente no SDK Azure tem uma exceção exata; exemplos PEM truncados sem material não são tratados como chave real. Não são impressos valores detectados. A inspeção é heurística, não substitui revisão de segredos; arquivos reais `.env` nunca são copiados.

O ZIP passa por teste de integridade, inspeção de nomes/duplicatas, extração temporária e nova inspeção de conteúdo, manifests e dependências. O SHA-256 acompanha o artefato e é validado no job deploy. Os módulos essenciais são carregados sem importar `index.js` nem iniciar a API. Sharp gera WebP de uma imagem sintética, rotaciona e verifica dimensões/formato inteiramente em memória. JavaScript próprio é conferido com `node --check`. Nenhum banco, Blob, Queue ou Firebase é consultado durante o build.

## OIDC e configuração Azure

Secrets de repositório já previstos: `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID`. A identidade dedicada `reporta-cotia-github-deploy` autentica por federação:

```text
issuer:   https://token.actions.githubusercontent.com
subject:  repo:GuiBispo2024/Reporta_Cotia:ref:refs/heads/mrcatt
audience: api://AzureADTokenExchange
```

Usa `azure/login` com esses três campos, sem Client Secret, Publish Profile ou Basic Auth. A identidade de deploy e a identidade de runtime são responsabilidades diferentes. O papel Website Contributor deve permanecer no escopo de `reporta-cotia-api`.

O preflight confirma assinatura, App Service Linux correto, runtime Node 24, `npm start`, Always On, `SCM_DO_BUILD_DURING_DEPLOYMENT=false`, ausência/desativação de `ENABLE_ORYX_BUILD` e ausência de comandos de build/PROJECT conflitantes. `WEBSITE_RUN_FROM_PACKAGE` ativo também bloqueia este fluxo de ZIP extraído para revisão. Exige Azure CLI >=2.61 e política SCM Basic Auth Publishing Credentials desabilitada, consultada somente em leitura: isso impede fallback para credenciais de publicação e mantém o deploy via Microsoft Entra, conforme a [documentação Azure](https://learn.microsoft.com/en-us/azure/app-service/deploy-authentication-types). Obtém `defaultHostName` real, incluindo eventuais sufixos regionais. Consultas de app settings filtram apenas opções de build e não imprimem seus valores. Nenhuma configuração é corrigida automaticamente.

Se necessário, **após revisão e autorização**, os comandos de correção são:

```powershell
az webapp config appsettings set -g rg-reporta-cotia -n reporta-cotia-api --settings SCM_DO_BUILD_DURING_DEPLOYMENT=false ENABLE_ORYX_BUILD=false --output none
az webapp config set -g rg-reporta-cotia -n reporta-cotia-api --startup-file 'npm start' --always-on true --linux-fx-version 'NODE|24-lts' --output none
# Somente se a política SCM estiver habilitada e a alteração for aprovada:
az resource update -g rg-reporta-cotia --namespace Microsoft.Web --resource-type basicPublishingCredentialsPolicies --parent sites/reporta-cotia-api --name scm --api-version 2022-03-01 --set properties.allow=false --output none
```

Não remova configurações conflitantes sem revisar sua finalidade. O workflow apenas relata a divergência. Nenhum comando altera banco/JWT/Blob/Queue/push, plano B1 ou cria recurso. A [CLI oficial de deploy](https://learn.microsoft.com/en-us/cli/azure/webapp#az-webapp-deploy) envia o ZIP pronto com `--type zip --clean true --restart true --async false`, timeout de 600.000 ms, sem Oryx. `--clean true` substitui os arquivos publicados: o pacote exclui uploads locais, portanto a implantação não preserva arquivos de usuário em `wwwroot/uploads`. O acervo local e sua migração devem permanecer conforme o [plano de imagens legadas](../security-deploy/README.md), sem depender desse diretório na Azure.

## Primeiro acionamento

Após revisar o diff, os comandos para **somente estas alterações** são:

```powershell
git switch mrcatt
git diff --check
git add .github/workflows/deploy-backend-azure.yml .github/scripts/backend-package.cjs .github/scripts/backend-runtime.cjs .github/scripts/azure-backend.cjs .github/scripts/backend-deploy.test.cjs docs/backend-cicd/README.md README.md
git diff --cached --stat
git commit -m "ci: prepare backend Linux deployment to Azure with OIDC"
git push origin mrcatt
```

Não foram executados. Evite `git add .` para não incluir material alheio à tarefa. O push executará as validações existentes; confirme o resultado verde para esse commit antes do primeiro deploy manual. O novo workflow não impõe dependência automática sobre o workflow de testes separado.

**Registro inicial no GitHub:** para disponibilizar `workflow_dispatch`, o arquivo precisa existir na branch padrão, conforme a [documentação GitHub](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow). A referência local `origin/HEAD` aponta para `origin/main`, onde este workflow ainda não está presente no histórico disponível; não foi consultado o remoto nesta etapa. Apenas o push em mrcatt pode não exibir “Run workflow”/pode resultar em 404 na CLI. Nesse caso, registrar por PR revisado somente o workflow na branch padrão; não realizar merge integral ou mudar a branch padrão automaticamente. O guard continua impedindo build/deploy fora de `mrcatt`; scripts são obtidos do checkout da ref escolhida.

No repositório → **Actions → Deploy backend to Azure → Run workflow → branch mrcatt**. Revise o commit e execute. Alternativa após o registro:

```powershell
gh workflow run deploy-backend-azure.yml --repo GuiBispo2024/Reporta_Cotia --ref mrcatt
gh run list --repo GuiBispo2024/Reporta_Cotia --workflow deploy-backend-azure.yml --limit 5
gh run watch RUN_ID --repo GuiBispo2024/Reporta_Cotia --exit-status
```

O job deploy publica de fato e a verificação posterior de `/` consulta o PostgreSQL por meio da API. O health check tenta no máximo 12 vezes, timeout de 10 segundos por requisição e intervalo de 10 segundos; exige HTTP 200, `name=Reporta Cotia API`, `status=ok`, `database=connected`. Não segue redirects. Falha marca workflow vermelho, sem rollback automático.

## Diagnóstico e alternativa manual

- Falha em `azure/login`: conferir os três secrets, subject exato/case, branch mrcatt, issuer/audience, ausência de Environment e tempo de propagação. Não substituir por senha ou token persistente. Falha de RBAC após login: conferir Website Contributor no recurso correto. Não imprimir JWT OIDC nem executar listagens indiscriminadas de app settings.
- Build: abrir o step de `npm ci`, árvore, transformação Sharp ou pacote. A instalação é limpa no Linux; não enviar node_modules Windows. Avisos de depreciação são diferentes de erro de instalação.
- Deploy/runtime: Portal Azure → App Service → **Deployment Center / logs de implantação** e **Log stream**. CLI: `az webapp log deployment list -g rg-reporta-cotia -n reporta-cotia-api`; selecionar a implantação e usar `az webapp log deployment show -g rg-reporta-cotia -n reporta-cotia-api --deployment-id ID`. Log stream pode exigir logging previamente habilitado; não habilitado automaticamente aqui. Não confundir timeout do runtime com erro de instalação Oryx.

Em Actions → execução → **Artifacts**, baixar `backend-linux-COMMIT_SHA` (retenção de três dias). Extrair o invólucro de artefato para obter `backend-linux.zip` e `backend-linux.zip.sha256`; não recompactar o conteúdo no Windows. O artefato permanece disponível se OIDC/preflight/deploy falhar após build válido. Alternativa CLI:

```powershell
gh run download RUN_ID --repo GuiBispo2024/Reporta_Cotia --name backend-linux-COMMIT_SHA --dir artifact
Get-FileHash artifact/backend-linux.zip -Algorithm SHA256
Get-Content artifact/backend-linux.zip.sha256
# Comparar o hash antes de prosseguir. Após autorização para deploy:
az login
az account set --subscription SUA_ASSINATURA
# Conferir previamente startup/Always On/build remoto como descrito acima.
az webapp deploy -g rg-reporta-cotia -n reporta-cotia-api --src-path artifact/backend-linux.zip --type zip --clean true --restart true --async false --timeout 600000 --output none
$hostname = az webapp show -g rg-reporta-cotia -n reporta-cotia-api --query defaultHostName -o tsv
Invoke-RestMethod -Uri "https://$hostname/" -TimeoutSec 10
```

Verifique os mesmos campos de saúde. A alternativa usa a identidade Azure CLI do operador, sem Client Secret/Publish Profile/Basic Auth. Não reconstrua o ZIP, não ative Oryx, migrations, workers ou Push Delivery para contornar falha.

## Evidências locais e pendências

Executados localmente: parse do YAML e conferência de guards/permissões, verificações sintáticas dos helpers, cinco testes com mocks, carga de módulos e transformação Sharp em memória no Windows x64/Node 24.14.0. Foi realizada instalação de produção numa cópia isolada, com lockfile e opcionais, sem alterar o backend original; nessa instalação local foi usado `--ignore-scripts`. O workflow Linux utiliza o comando exigido **sem** essa opção. Árvore de produção e staging aprovados; pacote filtrado com **17.730 arquivos**. Um ZIP de teste local Windows (~49 MB) passou por integridade, nomes, extração e nova varredura; esse arquivo **não é o artefato Linux para deploy**. Nenhuma validação local importou o servidor ou abriu conexão remota.

Ainda dependem da execução no GitHub/Azure: `npm ci` com hooks no Ubuntu 24.04, binários Linux do Sharp no App Service, ZIP efetivamente produzido no Linux, OIDC/RBAC, configurações reais de build/startup/Always On, deploy e saúde PostgreSQL. Não se afirma que esses itens passaram. Os workflows existentes não foram alterados e não tiveram suas suítes completas repetidas nesta tarefa de automação sem alteração de runtime.
