# Imagens legadas: diagnóstico, migração e recuperação

Runbook especializado para [migrateLegacyImages.js](../../backend/scripts/migrateLegacyImages.js). Não é uma instrução para repetir uma migração já concluída. O estado do acervo atual deve ser conferido no destino autorizado; contagens de auditorias anteriores são snapshots históricos, não um inventário vigente. [Armazenamento](../ARQUITETURA.md) e [Deploy](../DEPLOY.md).

## Antes de operar

O script usa PostgreSQL central, `DefaultAzureCredential`, processamento Sharp e o adaptador privado existente. O destino permitido no código é `https://streportacotiaacad01.blob.core.windows.net`, container `denuncias`; não provisiona recursos nem usa Account Keys. Preservar `PUBLIC_API_URL`/`LEGACY_IMAGE_ORIGINS`, que reconhecem referências locais autorizadas. Não ampliar origens para contornar bloqueios.

Inspeciona `backend/uploads`, campos `imageUrl`, `imageUrls`, `avatarUrl` e referências históricas em `ReportSubmission.response.denuncia`. Diferencia local, já migrado, padrão, externo, inválido, inexistente e candidato a órfão. Referências problemáticas em comprovantes bloqueiam a aplicação para revisão; o script não reescreve silenciosamente o contrato idempotente. Arquivo sem referência não recebe autorização automática de migração/exclusão.

Fontes devem ser arquivos regulares sob a raiz autorizada, sem traversal/symlinks. Valida JPEG/PNG/WebP, tamanho/decodificação e conversão WebP conforme o serviço atual. Originais e imagens padrão são preservados. Não executa migrations/seeds, não cria eventos de Queue ou push e não chama serviços de negócio para atualizar imagens.

## Diagnóstico e manifesto

Em `backend`, `node scripts/inventoryLegacyImages.js` inventaria somente arquivos locais. `npm run images:diagnose` verifica configuração sem banco/Azure; `--remote-read` consulta propriedades do container e exige autorização remota. Nenhum desses comandos foi executado nesta consolidação.

Dry-run de migração consulta o banco em leitura e grava manifesto **local**, sem upload ou atualização remota. Exige autorização para ler o destino, inclusive se houver URLs reais no `.env`:

```sh
npm run images:migrate:dry-run -- --manifest ../.local/legacy-images/plano-revisado.json
```

Usar caminho novo para cada diagnóstico; manifesto existente é protegido contra sobrescrita. Manter fora de `backend`, pois não deve entrar no artefato. Ele contém snapshots antes/depois, UUIDs reservados, hashes/tamanhos, fingerprint do destino e estado por registro. Não editar UUIDs/snapshots para forçar execução. Guardar cópia privada, restringir ACL e não versionar manifestos.

## Aplicação autorizada e retomada

Revisar bloqueios, registros/arquivos realmente referenciados, destino e manifesto. Autenticar Azure CLI/assinatura autorizada no computador local. Somente após autorização específica de escrita:

```sh
npm run images:migrate -- --apply --authorize-remote-writes --manifest ../.local/legacy-images/plano-revisado.json
```

Sem `--apply`, o comando continua dry-run. Apply/rollback exigem a flag de escrita; ela não substitui aprovação operacional. `NODE_ENV=test` é bloqueado neste CLI de dados; testes do mecanismo usam mocks.

O plano é persistido atomicamente antes do upload. UUIDs e criação `ifNoneMatch: '*'` impedem sobrescrita; upload já existente só é reutilizado se tamanho/hash coincidirem com o WebP convertido. Integridade é verificada antes de atualizar referências. Cada registro usa transação curta, lock e comparação do snapshot anterior; atualização não dispara hooks/outbox nem altera timestamps/geografia.

Falha após upload e antes do commit deixa objeto/manifesto conciliáveis; retomada usa **o mesmo manifesto**. Não apagar lock ativo ou criar novo plano para esconder interrupção. Confirmar que nenhum processo usa o manifesto antes de tratar um lock residual. Blob/PostgreSQL não têm transação distribuída; conflitos e conteúdo inesperado bloqueiam a execução.

## Validação e rollback controlado

Após aplicação autorizada:

```sh
npm run images:migrate:verify -- --manifest ../.local/legacy-images/plano-revisado.json
```

O verify lê banco/Blob, confere snapshots, hashes e registros concluídos/revertidos; não modifica referências. Testar visualmente denúncia/avatar com os acessos autorizados e preservar arquivos locais originais.

Rollback específico, após análise e autorização de escrita:

```sh
npm run images:migrate:rollback -- --authorize-remote-writes --manifest ../.local/legacy-images/plano-revisado.json
```

Restaura referências antigas somente se o registro ainda corresponde ao estado aplicado, preservando alterações concorrentes. Não trata restauração destrutiva do banco como solução e não promete coleta integral de órfãos. Conferir o acervo e os estados do manifesto antes de planejar qualquer exclusão posterior; não remover originais durante esta migração.
