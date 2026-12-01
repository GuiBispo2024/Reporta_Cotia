# Auditoria de segurança e preparação para deploy

Data: **01/12/2026**, branch **mrcatt**. Escopo: dependências de produção do backend, preparação do processo HTTP e inventário exclusivamente local. Alterações anteriores da integração Neon, Blob, Queue, push, Web e mobile foram preservadas. Não houve conexão ao Neon, operação real na Azure, comando operacional de migration/seed, commit, push ou deploy. Os testes utilizam seus bancos descartáveis e mocks.

## Resultado da auditoria

Comando: `npm audit --omit=dev --json`, usando o registro npm e o lockfile local. Antes: **10 dependências vulneráveis**, sendo **2 críticas, 3 altas e 5 moderadas**. Depois: **zero vulnerabilidades de produção reportadas**, código de saída 0. Essa conclusão corresponde ao catálogo consultado nesta data; não é garantia de ausência de falhas nem cobre dependências de desenvolvimento, frontend ou mobile.

| Dependência | Antes → depois | Cadeia afetada / decisão |
| --- | --- | --- |
| body-parser | 2.3.0 → **2.4.0** | Direta e Express; DoS com corpo comprimido. Versão direta fixada. |
| proxy-addr | 2.0.7 → **2.0.8** | Express; spoofing de IP em configuração de proxy confiável. Patch dentro da faixa existente. |
| cross-spawn | 7.0.6 → **7.1.2** | Swagger → glob → foreground-child; injeção em batch Windows. Atualização compatível na família 7; a cadeia de produção deixa de usá-lo com o novo glob. Continua no lock para ferramentas de desenvolvimento. |
| fast-uri | 3.1.6 → **3.1.9** | Swagger → swagger-parser → ajv; normalização/confusão de URI. Patch na família 3. |
| brace-expansion | 2.1.4 → **2.1.7**; 5.0.9 → **5.1.2** | ExcelJS → archiver → readdir-glob → minimatch; Swagger → glob → minimatch. DoS de expansão/recursão. Override restrito à família 2, mantendo as outras APIs. Família 1 também recebeu patch compatível 1.1.21 → 1.1.22. |
| glob | Swagger: 11.1.0 → **14.0.6** | Override exclusivamente em swagger-jsdoc; corrige cancelamento de travessia e expansão em ignore. Versões antigas de outras cadeias não foram substituídas globalmente. |
| minimatch | Swagger: 10.2.6 → **11.0.10** | Override restrito ao glob do Swagger; DoS por amplificação de padrões. Famílias 3/5 usadas pelo ExcelJS preservadas. |
| moment | 2.30.1 → **2.31.0** | Sequelize e moment-timezone; path traversal com locale não textual. Atualização dentro da faixa existente. |
| qs | 6.16.0 → **6.17.1** | Express e body-parser; DoS em stringify com entradas específicas. Família 6 preservada. |
| swagger-jsdoc | **6.3.0 mantido** | O aviso era herdado de glob. Mantido o gerador e substituída somente a cadeia afetada. |

Não foi usado `npm audit fix`, `--force` ou atualização geral. Express **5.2.1**, Sequelize **6.37.8**, Sharp **0.35.5**, Multer **2.5.0** e SDKs Azure Identity **4.14.1**, Blob **12.34.0**, Queue **12.32.0** mantiveram suas versões instaladas. Nenhuma alteração em regras de negócio ou processamento de imagens foi necessária.

A troca de major de glob/minimatch é uma exceção avaliada, confinada ao Swagger: o consumidor utiliza `glob.sync` com padrão local fixo de controladores, API disponível na versão corrigida. Foram conferidos descoberta dos **50 caminhos**, esquema Bearer e resposta HTTP da documentação, além da suíte completa. Não se modificou a resolução de arquivos do ExcelJS. Reavaliar esses overrides quando o swagger-jsdoc adotar versões corrigidas oficialmente.

Uma rodada intermediária testou glob 13.0.7, que ainda tinha o aviso de `ignore`; a versão final 14.0.6 é a correção indicada pelo [advisory do mantenedor](https://github.com/isaacs/node-glob/security/advisories/GHSA-qxr8-q827-836c). Outros avisos prioritários: [proxy-addr](https://github.com/advisories/GHSA-jqcg-44mw-7w3h), [body-parser](https://github.com/advisories/GHSA-27r3-jxmh-p828) e [cross-spawn](https://github.com/advisories/GHSA-ghv9-86vm-4v8m). A severidade usada na contagem é a do resultado npm.

## Arquivos desta revisão

- `backend/package.json` e `backend/package-lock.json`: atualização direta e overrides direcionados; lock das transitivas corrigidas.
- `backend/index.js` e novo `backend/utils/gracefulShutdown.js`: encerramento HTTP controlado.
- Novos testes `backend/tests/unit/graceful-shutdown.test.js`, `backend/tests/unit/swagger-compat.test.js`; extensão de `backend/tests/integration/cors.routes.test.js`.
- Novo `backend/scripts/inventoryLegacyImages.js`: leitura local e saída JSON com tamanho, SHA-256 e metadados, sem gravar nas imagens, seguir symlinks ou acessar serviços.
- Este relatório e links/observações de atualização nos relatórios anteriores e README principal.

O diretório já continha alterações de tarefas anteriores; a lista acima não atribui essas mudanças anteriores a esta auditoria. `.env` e credenciais foram preservados.

## Verificações de execução

`npm start` continua executando `node index.js`. A API usa `process.env.PORT || 8081`, portanto aceita a porta fornecida pelo App Service. Autentica o banco antes de ouvir; não executa sync, migrations ou seeds na inicialização. Publisher de denúncias, consumidor e entrega push permanecem processos independentes.

Foi corrigida a lacuna de encerramento: SIGTERM/SIGINT interrompem novas conexões HTTP, aguardam requisições em curso, param a atualização analítica e fecham o pool Sequelize. Sinais repetidos não duplicam a limpeza. Falha em parar analytics ainda permite fechar o banco; falhas de limpeza marcam saída não zero. Um prazo de **25 segundos** encerra processo travado com código 1. O prazo de término da infraestrutura deverá ser maior que esse limite. Queue e push mantêm seus tratamentos anteriores, sem alteração nesta tarefa.

CORS usa lista explícita e `credentials: true`; produção não libera localhost automaticamente nem aceita `*` como substituto da origem. Testes verificam preflight permitido/negado. CORS não substitui autenticação. Configure `CORS_ORIGINS` e `FRONTEND_URL` com HTTPS e origens reais antes da publicação. Não copie os exemplos localhost para produção.

O tratamento existente de erros mantém mensagens genéricas para falhas desconhecidas e não devolve stack, SQL ou credenciais; erros conhecidos usam o contrato AppError. Multer tem tratamento próprio. Erros de parsing que não são AppError seguem a resposta genérica atual, sem mudança de contrato nesta revisão. Logs mantêm apenas identificação/código controlados. O rate limit atual é em memória por instância; escalonamento horizontal exige proteção complementar no ingresso se necessário.

## Configuração para Azure App Service

Conforme a [documentação oficial de Node no App Service](https://learn.microsoft.com/en-us/azure/app-service/configure-language-nodejs), a aplicação precisa ouvir `PORT` e ter suas dependências instaladas no ambiente de destino. Nenhuma configuração Azure foi aplicada nesta tarefa.

1. Publicar posteriormente o conteúdo de `backend` como raiz da aplicação, contendo `package.json` e lockfile, sem `.env`, arquivos de credenciais ou `node_modules` Windows. Alternativa de monorepo: configurar explicitamente o diretório de trabalho; não executar `npm start` na raiz errada.
2. Usar runtime Node compatível com `engines` (**>=22.12.0**) e dependências corrigidas. A validação local foi em **Node 24.14.0 / npm 11.9.0**. Para equivalência, escolher Node 24 x64 disponível no App Service; conferir as opções do serviço no momento da publicação. Reconstruir dependências nativas no SO de destino, especialmente Sharp; não copiar binários Windows para Linux.
3. Instalar de forma reprodutível com `npm ci --omit=dev`, usando o lockfile, no ambiente de build de destino; não usar `--ignore-scripts` indiscriminadamente no deploy de módulos nativos. As instalações locais desta revisão usaram `--ignore-scripts` para evitar hooks e preservaram os binários existentes. Nenhum `npm ci` foi executado sobre o ambiente atual.
4. Com raiz backend, comando de início **`npm start`** (ou `node index.js`). Deixar o App Service fornecer `PORT`; o valor 8081 é apenas fallback local. Não anexar migrations, seeds ou workers ao comando HTTP. Usar HTTPS Only e manter segredos em Application Settings/gestão de segredos, nunca no artefato.
5. Configurar `NODE_ENV=production`, `JWT_SECRET` forte, `CORS_ORIGINS`, `FRONTEND_URL` e `PUBLIC_API_URL` HTTPS. Configurar `TRUST_PROXY` apenas para IPs/sub-redes efetivamente confiáveis da topologia escolhida, nunca ativar confiança irrestrita para resolver rate limit. Sem isso, o código usa o endereço do peer e clientes podem compartilhar limite no proxy. Revalidar spoofing de X-Forwarded-For em homologação.
6. Preservar as configurações já auditadas: `DATABASE_URL` pooled, `DATABASE_URL_DIRECT` apenas para operações autorizadas, `DB_SSL_REJECT_UNAUTHORIZED=true`, `DB_POOL_MIN=0`, `DB_SYNC=false`, `DB_SYNC_ALTER=false`; demais parâmetros conforme [Neon](../neon/README.md). Não executar diagnóstico remoto ou migração como parte automática desta entrega.
7. Preservar `IMAGE_STORAGE_PROVIDER=azure`, `AZURE_STORAGE_BLOB_ENDPOINT`, `AZURE_IMAGE_CONTAINER`, `PUBLIC_API_URL` e, se necessário, `LEGACY_IMAGE_ORIGINS`. Habilitar posteriormente a Managed Identity/RBAC do container existente conforme [Blob](../azure-blob/README.md). Não depender do disco efêmero para novas imagens.
8. Configurar separadamente publisher `npm run queue:publish`, consumidor `npm run queue:worker` e push `npm run notifications:worker`, com variáveis, identidade e segredos mínimos de cada responsabilidade. `AZURE_QUEUE_ENABLED` e `PUSH_DELIVERY_ENABLED` só devem ser habilitados após homologação autorizada. Conferir endpoints, fila, polling e risco de manter Neon acordado nos relatórios respectivos. Não criar vários consumidores por acidente junto de cada processo HTTP.

**Sessão Web entre domínios:** o refresh cookie existente é `Secure`, HttpOnly, host-only e `SameSite=Lax` em produção. Uma página em `*.vercel.app` chamando diretamente `*.azurewebsites.net` é cross-site e pode não enviar o cookie de refresh. CORS sozinho não resolve. Preservar a arquitetura atual com proxy/rewrite da API pelo domínio Web, ou usar domínios HTTPS sob o mesmo site, validando login/refresh/logout. Não foi relaxado SameSite nem alterada a autenticação nesta revisão. Mobile usa o transporte próprio existente.

O endpoint `/` verifica o banco e pode acordar o Neon. Health checks/Always On e reconciliação analítica periódica podem impedir ou reduzir a suspensão e consumir a cota; publisher também consulta periodicamente a outbox. Avaliar os intervalos e requisitos de disponibilidade para a apresentação. Não se presume que App Service contínuo equivale a Neon suspenso sem custo. Não foram alterados health checks, timers ou regras analíticas nesta revisão.

## Testes e limites

A suíte completa foi executada com `npm test -- --runInBand`: **414 testes aprovados, 54 suítes aprovadas**, sem testes falhos, em 86,9 segundos. Foi usada a configuração isolada existente (SQLite descartável, transporte Azure mockado, Queue/push reais desabilitados). Os cinco testes adicionais exercitam drenagem, prazo e falha de encerramento, geração/HTTP do Swagger e CORS em produção. Também passaram os testes existentes de autenticação, consultas/exportações, geolocalização, Neon, Queue, Blob e push, dentro de seus ambientes isolados.

Web e mobile não foram alterados e não tiveram suas suítes repetidas: os resultados anteriores são 107 e 249 testes aprovados, respectivamente. Nenhuma API de produção foi iniciada nem foram executados workers reais. Testes locais não comprovam runtime Linux, identidade Azure ou conectividade Neon reais.

## Inventário local e proposta de migração

Executado: `node scripts/inventoryLegacyImages.js`, a partir de `backend`. Resultado: **18 arquivos**, **1.410.725 bytes** (aproximadamente 1,35 MiB), sete JPEG e onze WebP; nenhum symlink ou item especial foi seguido. O inventário apenas leu bytes/metadados. Metadados reconhecidos não equivalem a decodificação integral ou validação visual de conteúdo.

Há quatro JPEG com SHA-256 idêntico e três WebP de 44 bytes com 2×2 pixels e mesmo hash. São candidatos a revisão; não se conclui que sejam descartáveis ou órfãos. Sem consulta autorizada às referências, não sabemos quais são avatares, denúncias, arquivos sem uso ou recursos compartilhados. Nenhum arquivo foi removido ou convertido.

Proposta posterior, a executar somente com autorização explícita para leitura de referências e escrita remota:

1. Preservar cópia local e manifesto completo com hash; coletar referências do banco em leitura autorizada, incluindo `imageUrl`, `imageUrls`, `avatarUrl` e origens legadas. Classificar relações e manter objetos compartilhados.
2. Criar plano revisável `arquivo antigo → referências → finalidade → nova chave → hash de origem → status`, com dry-run, sem publicar mensagens/push. Não deduplicar apenas por hash sem revisar privacidade e regras de autorização.
3. Validar conteúdo e limites em homologação. Para preservar o contrato atual `/media/azure/...uuid.webp`, converter JPEG a WebP usando o mesmo processamento aprovado; registrar hash do original e do resultado separadamente. WebP elegível pode manter seus bytes. Não copiar JPEG sob extensão/content-type WebP. Conversões futuras precisam de aprovação; nenhuma foi feita agora.
4. Gravar novos UUIDs no container privado existente, com condições para não sobrescrever, sem tornar container público, sem SAS persistente. Verificar bytes/hash resultantes antes de alterar referência. Guardar manifesto para retomada idempotente e compensação.
5. Após aprovação do plano, atualizar apenas as referências dos registros revisados em transações pequenas, com comparação ao valor anterior para evitar concorrência e sem mudar status, geolocalização, outboxes ou gerar eventos inadvertidos. Preservar ordenação e coerência de `imageUrl`/`imageUrls`. Falha antes de confirmar permite limpar somente o novo objeto sem referência; falha de limpeza fica no manifesto.
6. Validar leitura anônima/autor/moderador, privacidade, avatar e Web/mobile; manter os originais durante janela acordada de reversão. Excluir arquivos antigos ou objetos órfãos somente em etapa específica autorizada. Não ativar coleta automática baseada em ausência presumida no banco.

## Parecer

As dez dependências inicialmente apontadas deixaram de constar na auditoria de produção, com versões principais sensíveis preservadas e overrides restritos onde necessário. O processo HTTP foi preparado para encerramento no App Service. A publicação permanece condicionada ao resultado dos testes abaixo, homologação do runtime/identidade/integrações, configuração segura de proxy e sessão Web, e execução autorizada do plano de acervo legado. Não há aprovação implícita para deploy nem evidência de operação real na Azure nesta revisão.

## Manifesto dos arquivos locais

Os nomes abaixo são relativos a `backend/uploads`; SHA-256 representa os bytes originais nesta auditoria.

| Arquivo | Bytes | Formato e dimensões | SHA-256 |
| --- | ---: | --- | --- |
| 1787609689248-4bb8da97-eeb7-4ba9-9f19-780123490e85.jpg | 175207 | jpeg 1920×1200 | 887df7cc6825e73e799cb77c8b1c66d8eb01fa52bfeabd8b5da3bfb93492570c |
| 1787616100613-26b0c582-36c5-4e5f-9634-107e3aaaa34a.jpg | 175207 | jpeg 1920×1200 | 887df7cc6825e73e799cb77c8b1c66d8eb01fa52bfeabd8b5da3bfb93492570c |
| 1787787022609-c3659564-cdab-4eb2-b648-6fd2787d6f1a.jpg | 175207 | jpeg 1920×1200 | 887df7cc6825e73e799cb77c8b1c66d8eb01fa52bfeabd8b5da3bfb93492570c |
| 1788394694558-12102753-8ac9-4942-b3b2-4d078e81c588.jpg | 48006 | jpeg 512×512 | 58b390ebcef2ae3a2e89c3696c37b88de3e0bcf1a43a47c3e1deb5c7bb2bcefe |
| 1788631006554-be7fb949-07aa-4e4d-a514-ef2b94bb60fa.jpg | 45987 | jpeg 512×512 | 6df92b8cb81dabae0a4c1725031d1f8b58d4d22c288c1797538a258f79e88cd8 |
| 1788644028716-e140455b-9a23-4655-884f-e8905d5e8d79.jpg | 44772 | jpeg 512×512 | 4856e9c8b3012a01430bb9b9716b8f9ca13888e6b32056ad1dca699c5b3cc5b9 |
| 1788720940439-6a8de9bd-5a57-4414-b0cb-4168372a8e82.jpg | 175207 | jpeg 1920×1200 | 887df7cc6825e73e799cb77c8b1c66d8eb01fa52bfeabd8b5da3bfb93492570c |
| 1791044841441-10281002-f9b0-49c1-b69f-0b716a8d70cb.webp | 40186 | webp 757×186 | 4597d665b3bcdd08e62eb5627888ebfac70fc2af4118b928a04cca65d133649c |
| 1791044841529-cf8b89bd-7c85-4c80-9005-17fe5310c408.webp | 31920 | webp 498×823 | a9fc14f73f9e403ef45353afdf4383bb1f08770b653c4ee732ec27543323e69a |
| 1791044841619-955cdd78-8e05-4d1b-94af-b11464db0192.webp | 33624 | webp 487×882 | d74987f7cde605db0a2f44743186942f1376b84b2d3f539646cf1ee509569655 |
| 1791044841713-b5a0788e-fe1d-4dbb-bdbc-948c02eadaab.webp | 31016 | webp 495×837 | c3c715ba456d47c527a01bd1c972a8d043980fdf80a9958cab95588e6faa53f8 |
| 1791048623024-c560c8a3-42d5-47be-ad9c-7f878418620e.webp | 26764 | webp 512×512 | cd2d8660b3f8b333dce8802f865ae3be936d123e21e242b4eaa7691f64710d0a |
| 1791648262682-c269133d-b90d-41d1-aa27-963d17c8a7c7.webp | 53588 | webp 899×2048 | 7b5e6bff09406b3c92f0e11ac91aa96c1c0123084acbe478dfe5840def4688de |
| 1791648262961-0264f8c4-c58e-4109-8147-3ab010154eee.webp | 80700 | webp 720×1280 | 3c147b9015cf0e4d6d3d65c08ac5deec06312dd204816bae598bf4a73484353e |
| 1791648263541-fe0f183d-8342-459a-9f1d-4b9102ca2401.webp | 273202 | webp 899×2048 | 7fe42d7ea3880163483f067fb4c679c751bc92e6a98a94a6aa29918f8003d085 |
| 1794762131054-ddbed51b-194e-4da7-87fd-95529d093a49.webp | 44 | webp 2×2 | a80822a46a310aee0c03f4db809c6643fb9d7a04814dca52902fb5aded37a776 |
| 1794762269637-3d943cff-d33e-42b4-8226-771a917ebf3c.webp | 44 | webp 2×2 | a80822a46a310aee0c03f4db809c6643fb9d7a04814dca52902fb5aded37a776 |
| 1794771651237-4fdaba42-43fc-403c-b5d9-04843f4a0af2.webp | 44 | webp 2×2 | a80822a46a310aee0c03f4db809c6643fb9d7a04814dca52902fb5aded37a776 |

