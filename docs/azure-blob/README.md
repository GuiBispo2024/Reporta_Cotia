# Auditoria e recuperação do Azure Blob Storage

Atualização posterior: a [auditoria final de segurança](../security-deploy/README.md) corrigiu as dez dependências vulneráveis mencionadas neste relatório histórico. Consulte-a para o estado atual das dependências e a preparação de deploy.

Relatório de 1 de dezembro de 2026, branch `mrcatt`. Nenhuma conexão ao Neon, operação real de Blob/Queue/push, migration, commit, merge, push ou deploy foi executada nesta etapa. O `.env` existente foi preservado.

## 1. Estado inicial e origem

O checkout tinha upload local/Cloudinary e publicação estática de `/uploads`, sem o adaptador Blob e sem autorização por denúncia na leitura desses arquivos. A estrutura original foi localizada em `eee36657` (`feat(storage): add private Azure Blob image adapter and authorized reads`), na branch de infraestrutura `feat/azure-cloud-infrastructure`. O upload atual correspondia ao pai desse commit, desconsiderando finais de linha. Isso demonstra ausência da alteração neste checkout; não prova, isoladamente, que houve remoção posterior deliberada.

A recuperação foi seletiva. Foram reutilizados o adaptador, o controlador e os testes originais, com ajustes para a arquitetura atual. Não houve merge integral nem reconstrução paralela do armazenamento.

## 2. Arquivos desta etapa

- Recuperados/adaptados: `backend/storage/images.js`, `backend/controllers/ImageController.js`, `backend/utils/upload.js`, `backend/tests/unit/image-storage.test.js`, `backend/tests/integration/image-access.test.js`.
- Adicionados: `backend/storage/references.js`, `backend/scripts/diagnoseImages.js`, `backend/tests/unit/image-diagnostic.test.js`, `backend/tests/setupEnvironment.js`.
- Integração: `backend/app.js`, `backend/package.json`, `backend/package-lock.json`, `backend/.env.example`, este relatório e link no README principal.
- Web: novos `ManagedImage.jsx`, `managedImagePath.js` e teste; uso em `ImageCarousel`, `UserAvatar`, `EditarDenuncia`, `EditarPerfil`.
- Mobile: novo `ManagedImage.tsx` e teste; integração em `ReportImages`, `ReportCard`, `AuthContext`, `imageUrl` e teste de autenticação.

As alterações dos clientes são necessárias: imagens HTML/nativas anteriores não encaminhavam o Bearer exigido para imagens privadas. O layout foi preservado. As demais alterações já existentes no diretório de trabalho, incluindo Neon, Queue, push e modelos, foram mantidas. Configuração central de banco, migrations, geolocalização, Firebase e FCM não foram modificados nesta recuperação.

## 3. Arquitetura e validação

Fluxo: formulário → Multer em memória → validação de assinatura JPEG/PNG/WebP → Sharp → WebP → SDK Blob → referência na API → PostgreSQL. Limites: 5 MiB por arquivo, até quatro imagens de denúncia, 25 milhões de pixels. SVG e formatos não raster aceitos são rejeitados antes da decodificação. Nomes UUID e condição `ifNoneMatch: '*'` evitam sobrescrita.

O container existente indicado por `AZURE_IMAGE_CONTAINER` contém os prefixos `denuncias/` e `perfis/`; eles não são containers separados. Não há criação automática de container. O SDK verifica suas propriedades e recusa acesso público. Novos registros recebem `/media/azure/denuncias/<uuid>.webp` ou `/media/azure/perfis/<uuid>.webp`, eventualmente com a origem da API. Não são geradas SAS nem URLs públicas do Blob.

Produção exige provedor remoto explícito e não aceita `local`. Erros do Blob retornam erro controlado, sem fallback em disco. O SDK usa até três tentativas e timeout por tentativa de 15 segundos. Cloudinary permanece como compatibilidade legada; em desenvolvimento sua autodetecção anterior foi preservada.

## 4. Autenticação e autorização

`DefaultAzureCredential` atende Azure CLI local e Managed Identity no App Service. A identidade da API precisa de **Storage Blob Data Contributor**, preferencialmente no escopo do container existente, para leitura, gravação e exclusão. Não são necessárias chaves de conta ou SAS. Identidade atribuída pelo usuário pode exigir `AZURE_CLIENT_ID`.

A API verifica as referências persistidas antes de abrir o arquivo. Denúncias aprovadas são públicas; pendentes/rejeitadas exigem autor ou permissão existente `moderation.view`. Referência compartilhada com denúncia privada exige autorização para todas as denúncias correspondentes. Avatares seguem o contrato público existente. Arquivo sem referência autorizada retorna 404. `/uploads` legado passa pelo mesmo controle, sem servidor estático público. Respostas usam `no-store`, `nosniff` e variação por Authorization.

Web busca imagens gerenciadas pela instância confiável da API, cria URL em memória e a revoga na troca de sessão/desmontagem. Mobile associa o caminho reconhecido à API configurada e usa o token atual. Credenciais não são enviadas à origem arbitrária fornecida numa URL. Imagens externas e previews continuam com seu comportamento anterior. Cache HTTP é desabilitado; bytes já recebidos e capturas de tela não podem ser revogados retroativamente.

## 5. Persistência, compensação e Queue

Nenhum campo ou migration foi alterado. `imageUrl` e `imageUrls` continuam compatíveis com registros antigos e com o inventário do consumidor de denúncias. A criação mantém denúncia, recibo e Transactional Outbox na transação existente; falha no upload não cria evento. Push Outbox permanece independente.

Substituição/exclusão utiliza o adaptador correspondente. Antes de apagar uma imagem gerenciada, verifica-se se ainda há referência em denúncia ou perfil. Isso preserva imagens compartilhadas e uploads já confirmados no banco quando uma etapa posterior da resposta falha. Upload parcial e falha de persistência executam compensação dos objetos órfãos conhecidos.

Blob e PostgreSQL não possuem transação distribuída: falhas de rede, exclusão ou resultado ambíguo do upload podem deixar órfãos. A compensação é de melhor esforço, sem coleta durável automática nem nova fila/migration. Exclusão de conta e outros caminhos legados também precisam integrar um futuro inventário autorizado de órfãos. Não se promete limpeza integral de todo o acervo histórico.

O adaptador usa os modelos existentes e, portanto, a configuração central Neon já implementada. Não cria conexão paralela. As leituras protegidas e verificações de referências consultam o banco por demanda, podendo acordar o Neon; não foi introduzido polling periódico. Publisher/worker mantêm a configuração e os intervalos auditados no relatório de Queue.

## 6. Configuração exata

Mescle as linhas no `backend/.env`; não sobrescreva segredos, Neon, Queue ou push. Para desenvolvimento apenas local:

```dotenv
IMAGE_STORAGE_PROVIDER=local
```

Para usar o container privado já existente, localmente ou no App Service:

```dotenv
IMAGE_STORAGE_PROVIDER=azure
AZURE_STORAGE_BLOB_ENDPOINT=https://SUA_CONTA.blob.core.windows.net
AZURE_IMAGE_CONTAINER=denuncias
PUBLIC_API_URL=https://SUA_API.azurewebsites.net
# LEGACY_IMAGE_ORIGINS=http://localhost:8081,https://ANTIGA_API.example.com
# AZURE_CLIENT_ID=ID_DA_IDENTIDADE_ATRIBUIDA_PELO_USUARIO
```

Substitua a conta por seu nome real em minúsculas. O nome do container deve corresponder ao recurso existente. `PUBLIC_API_URL` é somente a origem, sem `/api`, credenciais, query ou fragmento; quando omitida as referências são relativas. Em produção, se preenchida, exige HTTPS. `LEGACY_IMAGE_ORIGINS` reconhece origens históricas específicas; não libera busca de URLs externas. Não inclua SAS em nenhuma dessas variáveis.

Localmente, autentique a identidade autorizada usando `az login` e selecione a assinatura correta com `az account set --subscription <ID>`. Esses comandos são instruções posteriores e não foram executados nesta etapa. Para testar upload local, use banco local descartável; não inicialize a API apontada para produção sem autorização.

No App Service, configure as mesmas variáveis em Application Settings, mantenha as variáveis Neon existentes, habilite Managed Identity e conceda o papel no container autorizado. Preserve HTTPS, CORS e a origem/proxy da API nos clientes. Use o comando de inicialização normal `npm start` no backend. Blob é usado pela API; não exige novo worker nem alteração no publisher de denúncias. Não dependa de `backend/uploads` para novos arquivos em produção.

## 7. Diagnóstico somente de leitura

Na pasta `backend`:

```powershell
npm run images:diagnose
```

Esse comando verifica configuração sem autenticar no Azure e sem acessar banco. Foi executado com sucesso: provedor Azure e configuração de endpoint/container reconhecidos; nenhuma leitura remota foi realizada. Não imprime segredos.

Somente após autorização para acesso remoto:

```powershell
npm run images:diagnose -- --remote-read
```

A opção faz exclusivamente `getProperties` do container e rejeita acesso público. Não cria recursos, lista objetos, lê banco, envia mensagens, faz upload ou exclui arquivos. Foi validada apenas com mock, não contra Azure real. Ela não comprova permissões efetivas de escrita/exclusão; isso exige homologação autorizada.

## 8. Testes

Jest inicializa ambiente isolado com armazenamento local, Queue e entrega push desabilitados; transportes reais Blob/Cloudinary são bloqueados no modo de teste. Casos Azure usam mocks explícitos. Integração usa SQLite descartável e recusa outro dialeto antes de preparar tabelas. Nenhuma credencial de produção é usada.

Cobertura inclui formatos/tamanho, múltiplos uploads, autorização pública/autor/moderador, legado, referência órfã, revogação, substituição, exclusão, compensação e falha após gravação do avatar; diagnóstico sem rede e privado; transação/recibo/outbox e inventário de imagens no Queue.

Backend: **409 testes aprovados em 52 suítes** na execução completa `npm test -- --runInBand`. Web: **107 testes aprovados em 27 suítes**, build de produção aprovado. Mobile: TypeScript e verificações de configuração aprovados, **249 testes Jest aprovados em 34 suítes**, dois testes de rede ignorados em uma suíte; export Android/iOS aprovado. Export não é APK nem comprova execução física. Mudanças mobile são JavaScript/TypeScript, sem novo módulo nativo nesta etapa.

## 9. Dependências e vulnerabilidades

SDK oficial `@azure/storage-blob` 12.34.0; `@azure/identity` e `@azure/storage-queue` mantidos em 4.14.1 e 12.32.0. Atualizações direcionadas: Sharp 0.35.5 e Multer 2.5.0, com lockfile atualizado. Não foi executado `audit fix --force`.

Essas versões corrigem os avisos encontrados no caminho de upload: [Sharp/libvips e SVG](https://github.com/advisories/GHSA-wq5f-xc86-pv6w), [Multer e filtros assíncronos](https://github.com/advisories/GHSA-q7qp-rjg7-q26m), [Multer e arquivos órfãos](https://github.com/advisories/GHSA-3pph-fpjx-jg34). A rejeição de SVG antes do Sharp acrescenta proteção.

`npm audit --omit=dev` ainda informa **10 dependências vulneráveis: duas críticas, três altas e cinco moderadas**. Críticas: `cross-spawn` (cadeia `swagger-jsdoc → glob → foreground-child`) e `proxy-addr`; altas: `body-parser`, `brace-expansion`, `fast-uri`; moderadas: `glob`, `minimatch`, `moment`, `qs`, `swagger-jsdoc`. Não são um diagnóstico de exploração, mas impedem declarar a árvore de produção saneada. Exigem atualização direcionada e testes próprios antes da publicação. Nenhum aviso direto do SDK Blob permaneceu nessa auditoria. Não foram misturadas atualizações gerais com esta recuperação.

## 10. Acervo legado

Restaurar PostgreSQL no Neon não transfere arquivos locais. Referências `/uploads` só funcionam se o binário correspondente existir. Um App Service novo pode retornar 404 para esse acervo. É pendência obrigatória inventariar e copiar esses arquivos de forma autorizada, sem reescrever registros indiscriminadamente. Não foi feita leitura do acervo remoto nesta auditoria.

URLs Cloudinary legadas continuam externas; a API não consegue revogar um link público já distribuído pelo provedor. URLs diretas Azure/SAS históricas, caso existam, precisam de inventário e decisão específica; não são reescritas automaticamente. A proteção implementada aplica-se às referências gerenciadas reconhecidas.

## 11. Homologação posterior autorizada

1. Validar configuração, identidade, RBAC e propriedades privadas no container existente, em ambiente de homologação.
2. Fazer upload sintético de avatar e denúncia com uma/quatro imagens; conferir Web e aparelho físico.
3. Conferir anonimato, outro usuário, autor e moderador; aprovar, rejeitar e verificar nova leitura sem cache.
4. Substituir/remover imagens e avatar; confirmar que nenhum objeto referenciado por outro registro é removido.
5. Simular indisponibilidade do Blob e falha de persistência; conferir erro controlado, ausência de fallback e consistência de recibo/outbox. Repetir chave de idempotência e conferir evento único.
6. Validar inventário pelo consumidor de denúncias sem alterar sua responsabilidade; manter push desabilitado nesse ensaio.
7. Excluir somente os objetos sintéticos autorizados e conferir o plano de acervo legado. Esses passos modificam recursos e não foram executados.

## 12. Parecer

O código recuperado está integrado à arquitetura atual, com autorização, armazenamento privado e isolamento de testes. A liberação de produção depende de homologação real autorizada, RBAC/Managed Identity, tratamento do acervo legado e resolução das vulnerabilidades remanescentes. Não há comprovação de conectividade ou escrita reais no Blob nesta etapa. Nenhum recurso foi publicado.
