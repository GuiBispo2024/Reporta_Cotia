# Migração controlada de imagens legadas

Auditoria em **02/12/2026**, branch `mrcatt`. Foi autorizado e executado **somente dry-run com leitura do Neon**. Não houve upload, exclusão no Storage, atualização de registros, alteração de infraestrutura, migration/seed operacional, notificação ou evento Queue. Não houve commit/push. A migração real permanece pendente de revisão e autorização.

## Resultado da auditoria

Inventário confirmado: **18 arquivos**, **1.410.725 bytes** (~1,35 MiB), **7 JPEG e 11 WebP**, sem itens especiais ignorados. Foram lidos apenas id e campos de imagem das denúncias/perfis; a auditoria complementar dos recibos leu suas respostas em memória, sem gravar conteúdo pessoal no relatório. A consulta utilizou transação `REPEATABLE READ` com `SET TRANSACTION READ ONLY` no PostgreSQL e timeout de leitura.

| Resultado do snapshot | Quantidade |
| --- | ---: |
| Arquivos locais distintos referenciados | **9** |
| Arquivos sem referência reconhecida nesse snapshot | **9** |
| Denúncias com referências locais | **3** |
| Perfis com avatar local | **1** |
| Ocorrências locais em `Denuncia.imageUrl` | **3** |
| Ocorrências locais em `Denuncia.imageUrls` | **7** |
| Ocorrências locais em `User.avatarUrl` | **1** |
| Ocorrências já Azure nos campos principais | **7** |
| Campos principais vazios | **9** |
| Referências principais padrão / externas / inválidas encontradas | **0 / 0 / 0** |
| Objetos planejados em `denuncias/` | **8** |
| Objetos planejados em `perfis/` | **1** |
| Registros bloqueados | **0** |

Ocorrências de campos não equivalem a arquivos únicos: uma imagem pode estar em `imageUrl` e na coleção. O plano transforma nove fontes, totalizando **746.207 bytes originais**, em **705.722 bytes WebP planejados**. Os nove arquivos sem referência reconhecida totalizam 664.518 bytes; permanecem locais e não são migrados nem excluídos. São candidatos a órfãos conforme o snapshot, não uma autorização de descarte.

O campo adicional relevante é **`ReportSubmission.response.denuncia.imageUrl/imageUrls`**, usado no replay de idempotência. A leitura complementar não encontrou referência local adicional (uma ocorrência vazia). O script preserva esses recibos históricos; se uma execução futura encontrar imagens locais/valores inválidos neles, **bloqueia a aplicação para revisão específica**, em vez de alterar silenciosamente o contrato de replay. Histórico de moderação contém geografia/status, não uma coleção de imagens a migrar; payloads Queue e modelos push trabalham com identificadores e não precisam de alteração.

O resultado corresponde à leitura de 02/12, não a uma garantia de que registros permanecerão iguais até a autorização. A aplicação compara novamente os campos sob lock.

## Manifesto para revisão

Manifesto final local (ignorado pelo Git):

```text
.local/legacy-images/manifest-final-2026-12-02.json
```

Contém identidade da migração, fingerprint do destino PostgreSQL sem senha/URL, endpoint/container, nomes e hashes das fontes, hashes/tamanhos convertidos, UUIDs reservados e referências antes/depois por registro. As quatro alterações permanecem em estado **pending**; nenhum objeto foi enviado. Não inclui nome, e-mail, localização, senha ou tokens de sessão. Referências inválidas com query/credenciais são omitidas e bloqueadas. Restrinja acesso à pasta: modo 0700/0600 é solicitado em POSIX; no Windows revise as ACLs locais.

Foi gerado um manifesto preliminar antes da auditoria complementar. **Use apenas `manifest-final-2026-12-02.json`** nos comandos abaixo. A validação atual rejeita o formato preliminar sem auditoria de recibos. Não edite os UUIDs ou snapshots manualmente e não versione manifestos. Guarde uma cópia privada para auditoria antes da aplicação; o mesmo arquivo final é atualizado atomicamente durante a retomada.

## Implementação e segurança

- Novo `backend/scripts/migrateLegacyImages.js`: modos dry-run (padrão), apply, verify e rollback, parsing estrito de flags, lock de execução por manifesto e saída somente agregada.
- Novos `backend/storage/legacyMigration.js` e `legacyMigrationAdapters.js`: plano, classificação, validação, hashes, persistência transacional e adaptações locais/Blob.
- `backend/utils/upload.js`: processamento existente extraído para `processImage`, reutilizado tanto pelo upload normal como pela migração, sem mudar limites ou qualidade.
- `backend/storage/images.js`: parâmetro opcional de chave previamente reservada; chamadas normais continuam gerando UUID. Mantém container privado, DefaultAzureCredential, cache e `ifNoneMatch: '*'`.
- `backend/package.json`: comandos npm. `.gitignore`: exclusão de `.local/legacy-images/`. Novos testes `backend/tests/unit/legacy-image-migration.test.js`, este relatório e link no README.

Não foi adicionada dependência. Não houve alteração de workflows, frontend/mobile, schema, regras de autenticação, geolocalização, FCM ou funcionamento dos workers.

O procedimento exige provider Azure e **exatamente** `https://streportacotiaacad01.blob.core.windows.net`, container privado `denuncias`; manifesto de outro banco/Storage é rejeitado. Reutiliza a conexão central Neon com TLS e o adaptador Blob/DefaultAzureCredential existente. No computador local, autenticação futura usa Azure CLI (`az login`, assinatura correta), nunca Account Keys. Dry-run não autentica nem consulta Azure.

Preserve `PUBLIC_API_URL` e `LEGACY_IMAGE_ORIGINS` usados no diagnóstico: referências locais absolutas só são reconhecidas para as origens explicitamente permitidas pelo adaptador existente. Alterar essa configuração pode bloquear a validação do manifesto; não ampliar a allowlist arbitrariamente para contornar uma falha.

Fontes aceitas são arquivos regulares diretamente sob `backend/uploads`, sem traversal, symlinks ou raiz simbólica. O processamento mantém JPEG/PNG/WebP de até 5 MiB e 25 MP, valida assinatura/decodificação, aplica orientação e converte a WebP qualidade 85. A integridade remota é comparada ao **WebP convertido**, não ao JPEG original: SHA-256 e tamanho do stream baixado devem coincidir antes de alterar referências. Os originais não são regravados.

## Idempotência, concorrência e interrupções

1. Dry-run cria plano local, incluindo UUIDs, sem escrita remota. Mesmo arquivo/finalidade reutiliza uma entrada; não há deduplicação por hash nem compartilhamento novo entre avatar e denúncia.
2. Apply valida destino, formato, snapshots e hashes de origem/conversão. Persiste o manifesto com fsync e rename antes da primeira operação remota.
3. Consulta a chave reservada: se hash/tamanho já coincidem, reutiliza o upload anterior. Caso contrário tenta criar com `ifNoneMatch: '*'`; nunca sobrescreve. Upload de resultado ambíguo é reconciliado pela leitura do mesmo UUID; conteúdo diferente bloqueia a execução.
4. Só após verificar os objetos atualiza cada registro em transação curta com `SELECT FOR UPDATE`, comparação dos campos anteriores e escrita **apenas** dos campos de imagem. Atualização usa `hooks:false`, `individualHooks:false`, `silent:true`; não chama serviços que produzem outbox/push nem altera timestamps/geografia/status.
5. Se uma resposta falhar depois do commit e antes do manifesto, a retomada reconhece os campos já convertidos e confirma o estado. Mudança concorrente ou exclusão de registro bloqueia a execução; não sobrepõe edição do usuário.

Atomicidade é **por registro**, incluindo juntos `imageUrl`/`imageUrls`, não uma transação distribuída global entre Blob e PostgreSQL. Se falhar no meio, registros anteriores podem estar concluídos e outros pendentes. Objetos sem referência ficam conhecidos pelo manifesto para retomada; não há exclusão compensatória automática. Use sempre o mesmo manifesto para retomar. Manifestos diferentes têm UUIDs diferentes e podem deixar objetos extras, embora o CAS impeça sobrescrita das referências.

Há lock exclusivo `manifesto.json.lock`. Se o processo for encerrado à força, confirme que ele não está mais rodando, preserve cópia do manifesto e só então remova o **lock local específico**, nunca os originais ou chaves Blob. Arquivos `.tmp-*` remanescentes não substituem automaticamente o manifesto confirmado. Proteção contra interrupção de processo não substitui backup do manifesto/volume contra falhas físicas.

## Comandos exatos

Todos a partir de `backend`. O dry-run efetivamente executado foi:

```powershell
npm run images:migrate:dry-run -- --manifest ../.local/legacy-images/manifest-final-2026-12-02.json
```

Esse caminho já existe e será protegido contra sobrescrita. Para obter novo snapshot sem alterar o plano revisado:

```powershell
npm run images:migrate:dry-run -- --manifest ../.local/legacy-images/manifest-nova-revisao.json
```

**Somente após revisão do manifesto final e autorização explícita**, aplicar/retomar o plano de hoje:

```powershell
az login
# Selecionar a assinatura autorizada se a CLI estiver em outra assinatura.
npm run images:migrate -- --apply --authorize-remote-writes --manifest ../.local/legacy-images/manifest-final-2026-12-02.json
```

O npm `images:migrate` sem `--apply` permanece dry-run. Apply e rollback sem `--authorize-remote-writes` são rejeitados antes de abrir banco ou Storage. Essa flag é uma barreira técnica, não substitui a autorização do usuário. Nunca execute estas operações em NODE_ENV=test; o CLI bloqueia esse modo. A identidade CLI deve ter somente as permissões necessárias e o container continuar privado.

## Validação posterior e rollback

Após apply autorizado, o modo abaixo faz leituras de PostgreSQL/Blob, sem alteração:

```powershell
npm run images:migrate:verify -- --manifest ../.local/legacy-images/manifest-final-2026-12-02.json
```

Exige todos os registros concluídos (ou revertidos), confere referências atuais e hashes dos objetos para registros migrados. Se um registro mudou depois, relata divergência. Depois verificar no Web/mobile: avatar, denúncia com uma/várias imagens, acesso autor/moderador e acesso público apenas a aprovadas; conferir que os originais continuam presentes e que não houve novos eventos na Queue/Push Outbox. Essa homologação não foi executada agora.

Rollback de referências, **com autorização própria de escrita**:

```powershell
npm run images:migrate:rollback -- --authorize-remote-writes --manifest ../.local/legacy-images/manifest-final-2026-12-02.json
npm run images:migrate:verify -- --manifest ../.local/legacy-images/manifest-final-2026-12-02.json
```

Confere origem/hash e restaura snapshots por registro em transação, comparando com os valores migrados. Também reconcilia registros pendentes cujo commit possa ter precedido a gravação do manifesto. É idempotente, preserva novas edições e **não apaga objetos Blob nem arquivos originais**. Um manifesto revertido não pode ser aplicado de novo: gerar/revisar outro plano se necessário.

**Limite operacional importante:** rollback restaura referências `/uploads`, mas o App Service não possui necessariamente os arquivos locais. Manter originais no computador permite reverter dados, não torna automaticamente as imagens disponíveis no runtime Azure. Antes de autorizar rollback, confirmar como o ambiente atenderá esses caminhos ou aceitar explicitamente a indisponibilidade legada. Limpeza futura de objetos sem referência exige inventário e autorização separados.

## Testes

Os testes novos usam mocks, sem Neon/Azure: dry-run sem escrita, sucesso, falha de upload, resultado ambíguo, falha DB, commit antes do manifesto, repetição, conflito, rollback, caminhos inválidos, arquivo inexistente, referência já migrada, padrão, origem alterada, alvo errado, conteúdo remoto diferente, streams de integridade, SQL read-only/locks e ausência de hooks/timestamps. Recibos locais bloqueiam aplicação para revisão.

A suíte completa final passou com **430 testes / 55 suítes**, sem falhas, em cerca de 97 segundos. Inclui 16 testes novos e os testes existentes de upload, autorização de imagens, transações, autenticação, geolocalização e notificações nos ambientes isolados. Também passaram a validação do manifesto final com a configuração de origens correta, `git diff --check` e a conferência de que os 18 arquivos originais mantêm nomes, tamanhos e SHA-256. Não foram executadas migrations/seeds operacionais; testes existentes utilizam seus bancos descartáveis e mocks.

## Pendências para autorizar a migração real

Revisar o manifesto final privado, aprovar os nove objetos/quatro registros, confirmar a identidade CLI/RBAC e janela de execução, preservar cópia do manifesto e originais. O teste real Blob informado pelo usuário não substitui a verificação de integridade que será feita por objeto pelo script. Nenhum apply, verify remoto ou rollback foi executado nesta tarefa.
