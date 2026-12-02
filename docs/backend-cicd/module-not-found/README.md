# MODULE_NOT_FOUND: auditoria e validação isolada do ZIP

## Diagnóstico e limites da evidência

O log fornecido confirma que `/home/site/wwwroot/app.js` foi encontrado e que seu primeiro `require('dotenv')` falhou no runtime. **Não comprova, sozinho, onde a árvore de dependências foi perdida ou se há um problema de permissão/link no destino.** Não houve acesso ao GitHub Actions/Kudu/Azure nesta investigação; o ZIP da execução que falhou não foi fornecido. Não se afirma que o pacote local seja esse mesmo artefato.

Constatações locais:

- `dotenv` é dependência de produção (`^17.2.3`, lock resolvido **17.4.2**, sem flag dev).
- Manifest e lockfile v3 coincidem. As 17 dependências diretas continuam em produção; não houve atualização nem mudança de classificação.
- O ZIP local de referência, produzido na preparação anterior, contém **`node_modules/dotenv/package.json` e `node_modules/dotenv/lib/main.js`** na raiz correta. O filtro não remove dotenv nem os opcionais do Sharp. Esse ZIP Windows serve apenas para testar a política, não deve ser enviado ao App Service Linux.
- A cópia isolada de instalação de produção da etapa anterior permite carregar as 17 dependências e transformar Sharp. O lock possui os opcionais Linux x64 de Sharp/libvips. Não se reutilizaram módulos Windows no workflow Linux.
- Allowlist inclui `node_modules`; `.env`, uploads e testes raiz continuam fora. Links npm internos são preservados com `verbatimSymlinks`/`zip -y` e conferidos contra escapes.
- Os dois jobs referem o mesmo artefato identificado pelo SHA do commit; o ZIP baixado tem checksum conferido e é exatamente o caminho passado para `az webapp deploy`. Não há novo empacotamento no job deploy.

**Falha confirmada na automação anterior:** a inspeção após extrair o ZIP verificava estrutura/segurança, mas não carregava dependências. O carregamento ocorria apenas antes do staging, usando resolução Node que podia alcançar ancestrais ou instalações externas. Isso permitia falso positivo de validação. A correção fecha essa lacuna; a causa específica da ausência no wwwroot ainda exige comparação do artefato real com o destino.

## Correção aplicada

- `.github/scripts/backend-runtime.cjs`: restringe resolução CommonJS e ESM aos caminhos reais dentro do artefato; permite built-ins Node. Filtra caminhos de busca ancestrais e rejeita resultados fora da raiz, inclusive via links. Valida todas as dependências declaradas, com mensagem controlada que identifica módulo/código da falha; mantém verificações de sintaxe, Swagger e transformação Sharp.
- `.github/scripts/backend-package.cjs`: depois de integridade/nomes, extrai o ZIP em diretório temporário fora do checkout, inspeciona conteúdo e executa o validador em processo Node novo, com cwd no artefato e `NODE_PATH`/`NODE_OPTIONS` removidos. Não importa servidor nem workers. Só considera o ZIP válido após esse processo terminar com sucesso; falha é propagada. A guarda de resolução também rejeita módulos globais residuais do Node.
- Novo `.github/scripts/backend-artifact.test.cjs`: regressões de dependências ausentes, fallback ancestral/NODE_PATH, transitive externa e árvore interna; teste real do ZIP com Sharp quando `BACKEND_TEST_ZIP` é informado.
- `.github/workflows/deploy-backend-azure.yml`: executa os testes de isolamento e, obrigatoriamente depois de criar o ZIP, o teste com `BACKEND_TEST_ZIP` apontando para o arquivo real. O teste do ZIP não fica ignorado nessa etapa. A mesma validação completa é repetida no job deploy antes do login OIDC.
- Este relatório e link no guia de CI/CD. `azure-backend.cjs` e os testes de política anteriores foram auditados e preservados, assim como `validate.yml`, OIDC, configurações e código backend/Web/mobile.

O ZIP continua com `package.json`, lockfile, `index.js`, `app.js`, `.sequelizerc`, fontes, migrations não executadas, imagens padrão, código dos workers e `node_modules` Linux diretamente na raiz. Não há mudança de formato, Oryx, manifest artificial ou `WEBSITE_RUN_FROM_PACKAGE`.

## Particularidades Azure e hipóteses

A [documentação oficial de ZIP Deploy](https://learn.microsoft.com/en-us/azure/app-service/deploy-zip) estabelece que o pacote pronto é extraído em `/home/site/wwwroot` no Linux e não exige build remoto. Ela não estabelece uma exclusão geral de `node_modules` nesse formato.

O fluxo otimizado **de build Oryx** pode usar `node_modules.tar.gz` e `oryx-manifest.toml`, conforme [a equipe App Service](https://azure.github.io/AppService/2025/07/09/node-optimization.html) e [a documentação Oryx](https://github.com/microsoft/Oryx/blob/main/doc/hosts/appservice.md). A ausência de manifest, no fluxo atual sem build Oryx e com diretório expandido, não demonstra a causa do erro. Não é motivo para reativar Oryx ou fabricar um manifest.

Classificar antes de qualquer nova alternativa:

1. **Ausente no ZIP real:** comparar o SHA e listar seu conteúdo. Se dotenv/outras dependências faltarem, erro de build/staging ou artefato escolhido incorretamente; a nova validação deve interromper a publicação.
2. **Presente no ZIP, ausente em wwwroot:** conferir execução/commit/artefato selecionado, histórico da implantação, término da extração, possível implantação concorrente ou resíduos/configuração do destino. O pacote validado não comprova a extração no Azure.
3. **Presente em wwwroot, inacessível ao Node:** verificar permissões, link quebrado, caminho real, arquivos de entrada/exports incompletos, cwd e ambiente do runtime. Não resolver com instalação global nem com NODE_PATH apontando para outro pacote.

Não há evidência suficiente para mudar o formato do ZIP. `WEBSITE_RUN_FROM_PACKAGE` não foi ativado: introduz montagem somente leitura e exige avaliação das necessidades de escrita e futuros WebJobs, conforme [a documentação](https://learn.microsoft.com/en-us/azure/app-service/deploy-run-package).

## Inspeção somente leitura do wwwroot

Após autorização para inspeção remota, usar Portal → App Service → Advanced Tools/Kudu, console disponível para o serviço. Abrir pelo Portal, sem presumir hostname SCM e sem habilitar Basic Auth. Nenhum comando abaixo foi executado nesta etapa. Não listar `.env`, app settings, tokens ou conteúdo de credenciais.

```sh
cd /home/site/wwwroot
pwd
ls -ld node_modules node_modules/dotenv node_modules/dotenv/lib
ls -l package.json package-lock.json app.js index.js node_modules/dotenv/package.json node_modules/dotenv/lib/main.js
readlink -f node_modules
readlink -f node_modules/dotenv
stat -c '%A %U:%G %n' node_modules node_modules/dotenv node_modules/dotenv/lib/main.js
```

Se houver Node disponível nessa console, executar apenas resolução, sem carregar app/index nem conectar banco:

```sh
node --version
node -e 'const {createRequire}=require("node:module"); const r=createRequire("/home/site/wwwroot/package.json"); for(const m of Object.keys(r("./package.json").dependencies)){try{console.log(m,r.resolve(m))}catch(e){console.log(m,e.code);process.exitCode=1}}'
```

A console SCM e o container de runtime podem ter usuários/ambientes diferentes. Se a árvore estiver presente e a resolução passar no SCM, repetir a inspeção no runtime por SSH do Portal quando acessível, sem mudar startup para manter o container vivo. Não considerar sucesso no SCM como prova de acessibilidade no processo da API. Em container que cai imediatamente, preservar logs e comparar arquivos primeiro.

Baixar o artefato **da execução que falhou** pelo GitHub Actions. Num ambiente Linux confiável:

```sh
sha256sum --check backend-linux.zip.sha256
unzip -Z1 backend-linux.zip | grep '^node_modules/dotenv/'
# Usar os validadores do commit corrigido, com Node 24:
node .github/scripts/backend-package.cjs zip /caminho/absoluto/backend-linux.zip
```

O checksum comprova que se inspecionou o arquivo correspondente ao manifesto; comparar o run/commit com o histórico Azure. Não copiar node_modules manualmente nem executar npm install no wwwroot para esconder a divergência.

## Validações e nova execução

Resultado local: **11 testes aprovados, zero falhas, zero ignorados**, com `node --test .github/scripts/backend-artifact.test.cjs .github/scripts/backend-deploy.test.cjs` e `BACKEND_TEST_ZIP` apontando para o ZIP local de referência. O teste completo extraiu o arquivo, validou seus 17.730 arquivos e executou o novo processo isolado: todas as dependências diretas carregaram e a transformação Sharp passou. A execução levou cerca de 103 segundos no Windows x64/Node 24.14.0. O teste sem `BACKEND_TEST_ZIP` ignora apenas esse caso; o workflow informa a variável obrigatoriamente depois da criação do arquivo.

Também passaram verificações sintáticas dos helpers, parse YAML, conferência de revalidação nos dois jobs, igualdade manifest/lockfile e `git diff --check`. A primeira carga da cópia isolada de produção também passou sob a guarda de resolução. Não foi repetida a suíte de funcionalidades backend (414 testes anteriores): não houve alteração de runtime da aplicação; as mudanças afetam apenas os validadores CI/CD. Os workflows de testes permanecem intactos.

Não foram executados testes contra Azure, banco Neon, Blob, Queue ou Firebase. Notificações usam o provider Expo HTTP/fetch do Node; não foi necessário adicionar SDK Firebase ao backend. O carregamento cobre todas as dependências diretas, suas transitivas carregadas e a transformação nativa Sharp, sem emitir requisições de entrega. A instalação limpa com hooks, extração e execução **Linux** e a presença efetiva em wwwroot ainda dependem do GitHub Actions e da inspeção autorizada do destino. Não foi criado um novo ZIP Linux localmente.

Comandos de revisão/commit/push, **não executados**:

```powershell
git diff --check
git add .github/scripts/backend-runtime.cjs .github/scripts/backend-package.cjs .github/scripts/backend-artifact.test.cjs .github/workflows/deploy-backend-azure.yml docs/backend-cicd/README.md docs/backend-cicd/module-not-found/README.md
git diff --cached --stat
git commit -m "ci: validate backend dependencies inside extracted deployment ZIP"
git push origin mrcatt
```

Após revisão e push, confirmar os testes existentes verdes e executar **Actions → Deploy backend to Azure → Run workflow → mrcatt**, ou:

```powershell
gh workflow run deploy-backend-azure.yml --repo GuiBispo2024/Reporta_Cotia --ref mrcatt
gh run list --repo GuiBispo2024/Reporta_Cotia --workflow deploy-backend-azure.yml --limit 5
```

O workflow já chegou ao deploy segundo o relato; não é necessário refazer OIDC. Conferir no build a mensagem **Extracted ZIP: all production dependencies loaded inside artifact; Sharp memory transform passed** e o teste real do ZIP aprovado. O deploy só prossegue depois de repetir essa validação no arquivo baixado. Se o mesmo MODULE_NOT_FOUND ocorrer com o ZIP comprovadamente válido, investigar as classes 2/3 acima antes de outra publicação. A execução real e a saúde PostgreSQL permanecem pendentes, sem aprovação implícita para deploy nesta tarefa.
