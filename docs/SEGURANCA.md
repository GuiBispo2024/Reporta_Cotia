# Segurança e privacidade

Este documento descreve os controles implementados; testes automatizados não substituem homologação do ambiente e do APK. Não publicar credenciais ou logs contendo dados pessoais.

## Identidade, sessões e autorização

Senhas são armazenadas como hash bcrypt. Access JWT assinado em HS256 dura 5 minutos, inclui sessão e versão de credenciais, e é validado com emissor/audiência definidos. `JWT_SECRET` precisa de pelo menos 32 caracteres aleatórios fora dos testes; valores de exemplo devem ser substituídos no ambiente privado.

Sessões têm 15 minutos de inatividade e limite absoluto de 8 horas. Refresh e consultas automáticas não prolongam inatividade; atividade explícita válida pode atualizá-la. O servidor impõe os prazos. Refresh tokens são aleatórios, armazenados como SHA-256 no banco, rotacionados a cada renovação e vinculados à família da sessão. Reutilização revoga a família e desativa autorizações push da conta.

Web mantém access token/perfil em memória e refresh em cookie HttpOnly, host-only, SameSite=Lax e Secure em produção. A Web publicada usa proxy `/api` de mesma origem. Mobile guarda refresh/prazos no SecureStore; access token/perfil ficam em memória. Senhas não são persistidas. Falhas temporárias não devem retirar consentimento push como se fossem logout.

`POST /users/session/end` revoga explicitamente a sessão. O logout legado `/users/logout` invalida versões da conta. Troca de e-mail/senha exige senha atual e invalida sessões anteriores; redefinição por token de uso único também altera a versão. A limpeza `sessions:prune` remove sessões expiradas e refresh tokens associados, preservando autorizações push persistentes válidas e conservando o efeito de revogações de segurança.

RBAC usa papéis cumulativos `CITIZEN`, `MODERATOR`, `ANALYST`, `ADMIN`, consultando permissões atuais no banco. Rotas protegidas verificam permissões e autoria; o cliente não concede autorização escondendo botões. `CITIZEN` é obrigatório, autodespromoção de administrador é bloqueada e a última conta administradora é preservada. Mudanças de papéis e exportações possuem auditorias próprias.

## Autorização persistente push

`PushDevice` guarda instalação, versão, consentimento (`enabled`, `grantedAt`), versão de credenciais (`pushTokenVersion`) e hash da capacidade de revogação. A sessão associada registra origem, sem limitar temporalmente o consentimento persistente. A FK aceita NULL e usa `ON DELETE SET NULL`; `authorizationSessionId` permite revogar pela origem mesmo após a limpeza da sessão.

| Evento | Efeito |
| --- | --- |
| Expiração natural por inatividade/limite absoluto | Limpa acesso à API; preserva autorização push válida |
| Access token expirado | Não revoga consentimento; acesso autenticado depende de renovação/sessão válida |
| Logout explícito, troca de conta ou desativação voluntária | Revoga o vínculo pertinente e cancela entregas pendentes |
| Alteração/redefinição de credenciais ou logout global | Desativa vínculos e invalida a versão autorizada |
| Reutilização de refresh | Revoga a família e desativa dispositivos da conta |
| Revogação administrativa | Revoga por sessão de origem ou versão da conta, conforme o serviço autorizado |
| Reinstalação | Não herda ativação automaticamente; reaproveitamento de token exige consentimento explícito da mesma conta autenticada |

Registrar/ativar ou consultar preferências exige sessão válida. A capacidade aleatória no SecureStore permite apenas `POST /notifications/revoke`, sem JWT; não lê dados, não ativa dispositivos, não troca contas e não renova sessão. O backend armazena seu hash. O endpoint é idempotente e sujeito ao limitador global. Registros temporários em `PushRevocations` impedem reativação por registros atrasados; retenção de 48 horas não é validade do consentimento push. A limpeza usa o comando de sessões existente.

Registro condicional usa versões de dispositivo e preferências; compensação antiga não deve atingir versão posterior. Logout offline mantém revogação pendente e informa a falha; troca de conta depende da confirmação da retirada anterior. Falha de armazenamento não impede tentar a revogação já conhecida no servidor. Não há garantia de revogação remota imediata sem conectividade nem de recolher mensagens já aceitas pelo provedor.

Fanout e worker verificam consentimento, conta, versão e autorização antes de gerar/enviar entregas. Payload contém somente tipo/ID do evento e mensagem genérica. Clicar exige autenticação e resolução do evento pela API, com autoria; uma notificação não concede acesso à denúncia.

Registros legados não são promovidos automaticamente. O APK anterior trata expiração como logout e continuará causando revogação legítima. A nova implementação depende do APK atualizado e ativação explícita. O build informado em andamento e os testes físicos após 15 minutos, 8 horas e 24 horas não são considerados concluídos por esta documentação.

## Entradas, imagens e geografia

- Middlewares validam entradas, paginação, UUIDs, autoria e permissões. Erros desconhecidos têm resposta genérica; o logger de erros não imprime corpo, headers, SQL ou binds. CORS tem lista explícita; não substitui autenticação. O limitador é em memória por instância.
- Upload aceita JPEG/PNG/WebP, até quatro imagens de denúncia, 5 MiB por arquivo e 25 MP; Sharp reencoda WebP. Nome UUID, validação de caminho e criação condicional evitam traversal/sobrescrita. Não aceitar URLs fornecidas pelo cliente como upload.
- Blob é privado. A API autoriza referências gerenciadas em `/media/azure/...` e `/uploads/...`: aprovadas seguem acesso público; privadas exigem autor ou permissão existente. Referências compartilhadas exigem autorização para todos os registros pertinentes. Avatares seguem o contrato público. Arquivos sem referência autorizada retornam 404.
- Clientes enviam credenciais somente à API confiável para imagens gerenciadas. Cache é restringido; bytes já baixados não podem ser revogados retroativamente. URLs externas/Cloudinary legadas têm limitações próprias e não se tornam privadas pelo adaptador Azure.
- Geografia pública usa projeção conservadora e remove metadados de auditoria, endereço/bairro livres e campos originais de censura. Coordenadas originais não são arredondadas no banco. A precisão maior exige revisão explícita, conforme a [política geográfica](geography/README.md).
- Aproximação geográfica não anonimiza título, descrição ou fotografia; moderação continua necessária. A abertura de mapa externo transmite ao provedor o ponto autorizado pelo usuário/API.

## Transporte, identidades e segredos

PostgreSQL remoto/Neon usa TLS com certificado verificado; não desabilitar validação para resolver conexão. Serviços Azure usam Managed Identity/`DefaultAzureCredential` e RBAC, sem Account Keys no aplicativo. A identidade de runtime é distinta da identidade federada OIDC usada pelo GitHub Actions.

OIDC evita Publish Profile/Client Secret no deploy; a credencial federada é vinculada ao repositório/branch `mrcatt`. Segredos ficam em configurações privadas do serviço e GitHub/EAS conforme finalidade. `GOOGLE_SERVICES_JSON` é arquivo de configuração do app Android no build EAS; a service account FCM v1 pertence às credenciais de push do EAS e nunca ao código mobile, ZIP backend ou documentação.

Os `.env` públicos versionados do mobile devem conter somente URL/timeout. Valores de `extra` do Expo são públicos. Variáveis do processo/EAS têm precedência; revisar o destino efetivo antes de compilar. Backups, manifestos de migração e logs podem conter informações sensíveis: guardar fora do repositório/artefato com acesso restrito. Consulte [Deploy](DEPLOY.md) para validação do pacote e recuperação sem sobrescrever produção.
