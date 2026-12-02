# Correções mobile: ativação push e exclusão de denúncias

Branch `mrcatt`, revisão de **02/12/2026**. Implementação local, sem acesso à API/banco de produção, Azure, EAS ou dispositivo. Não foram enviados pushes, alteradas credenciais/infraestrutura/flags, executadas exclusões reais, commit, push, deploy ou build. As duas correções ficam no mesmo checkout para o próximo APK.

## 1. Notificações: diagnóstico confirmado e pendências

Confirmado no código anterior: a fila serial do `PushNotificationContext` aguardava chamadas nativas, SecureStore e API sem prazo próprio. Uma Promise que nunca concluísse mantinha `busy=true` e bloqueava as operações seguintes. AppState e listeners de token também podiam enfileirar novas verificações enquanto uma ativação estava em andamento. A fila de pushStorage tinha a mesma fragilidade. Havia guardas de sessão em alguns pontos, mas não após todas as etapas assíncronas.

**A etapa específica que travou no APK instalado não foi confirmada fisicamente.** FCM nativo, comunicação com Expo, permissões/canal, armazenamento ou API precisam ser distinguidos pelos novos diagnósticos. Não é correto afirmar que o APK estava sem Firebase apenas pelo spinner.

O perfil staging já está configurado com `environment: preview`, `APP_ENV=staging`, package `br.com.reportacotia.app.staging` e plugin expo-notifications/defaultChannel `reports`. `app.config.js` atribui `GOOGLE_SERVICES_JSON` a `android.googleServicesFile` quando presente e valida o package. A falha de configuração encontrada é que **ausência da variável era aceita inclusive no build remoto**. Agora builds Android remotos staging/produção falham explicitamente se faltar esse arquivo; leitura local de configuração permanece possível sem expor o secret.

A [documentação Expo](https://docs.expo.dev/eas/environment-variables/) explica que variável do tipo arquivo se torna um caminho no runner. Conferir no painel EAS: nome `GOOGLE_SERVICES_JSON`, tipo **File**, ambiente **preview**, configuração de cliente Android contendo o package staging; não confundir com a conta de serviço FCM v1. [Secrets não ficam disponíveis na resolução local da configuração](https://docs.expo.dev/eas/environment-variables/usage/); isso não demonstra falha no build remoto. Não foi lido nem modificado o valor do secret, nem inspecionado o binário já instalado.

## 2. Correções do fluxo push

- Helper de prazo/cancelamento em `src/utils/pushAsync.ts`. Cada etapa verifica se usuário/sessão/geração continuam válidos antes de começar e ao concluir. Promise atrasada não continua o fluxo para salvar binding, atualizar UI ou iniciar registro depois de expirar.
- Prazos: armazenamento/canal/consulta de permissão 8 s; pedido interativo de permissão 30 s; token nativo 20 s; token Expo 20 s; API 15 s. Orçamento acumulado de 60 s por operação; eventual compensação de registro tem prazo próprio de até 15 s.
- Canal Android é preparado antes dos tokens. O token nativo é obtido explicitamente para separar diagnóstico FCM do registro Expo e passado a `getExpoPushTokenAsync`; somente o **ExpoPushToken** vai para o backend. Essa ordem segue o [SDK Expo Notifications](https://docs.expo.dev/versions/latest/sdk/notifications/).
- Requisições de preferências/registro/remoção recebem AbortSignal, timeout e identificação da conta já existente. Cliques equivalentes e eventos automáticos durante uma operação são coalescidos; disable invalida a operação anterior. Troca de conta, sessão e unmount abortam/inutilizam trabalhos antigos e liberam a fila.
- `busy` encerra em sucesso/erro/timeout/cancelamento, sem um finally antigo sobrescrever o estado de uma sessão nova. Mensagens distinguem armazenamento, configuração Firebase, token/Expo, permissão/canal e API.
- Diagnóstico JSON por etapa (`push-registration`, step, status, duração). Não inclui JWT, token Expo/nativo, instalação, usuário ou credenciais. O teste verifica que valores de token não aparecem nesses logs.
- SecureStore: leituras expiradas liberam a fila e não executam ações posteriores tardias. Escrita nativa não pode ser cancelada; uma escrita ainda pendente impede outra escrita concorrente e produz erro recuperável em vez de spinner infinito. Depois de sua conclusão, pode tentar novamente. Se a camada nativa nunca concluir, orientar reinício do aplicativo, sem afirmar sucesso de persistência.
- Desativação tenta revogar no servidor mesmo se falhar o tombstone local. Desativação global não tenta reaplicar um If-Match antigo após o backend incrementar versões. Retomada de remoção pendente consulta o estado atual antes de limpar/remover, sem reativar automaticamente.

Limite de rede: abortar o cliente não desfaz uma transação já recebida pelo servidor. Registro que retorna tardiamente recebe compensação de remoção por versão, na conta original, sem atualizar UI/binding; falha de compensação não produz falso sucesso. Uma resposta perdida pode exigir nova consulta/reconciliação. O backend continua validando conta/sessão/versão e o consentimento. Nenhuma garantia de rollback remoto ou exactly-once foi inventada.

`PUSH_DELIVERY_ENABLED=false` foi preservado. `NotificationController` e `NotificationService` não condicionam preferências ou cadastro de aparelho a essa flag; ela é avaliada no worker de envio. Portanto o APK pode registrar/ativar o aparelho com o worker desligado, mas não haverá entrega real até uma ativação posterior autorizada.

## 3. Exclusão: causa e paridade

Confirmado: o web chama `DELETE /denuncia/:id` a partir de Minhas; o mobile tinha listagem e edição, mas **não havia serviço DELETE nem botão de exclusão**. Não era falha Azure nem bloqueio de denúncias rejeitadas.

Regras do endpoint existente, preservadas:

| Caso | Ação no mobile |
| --- | --- |
| Proprietário + `denuncia.delete_own`, pendente | Pode confirmar exclusão. |
| Proprietário + permissão, rejeitada | Pode confirmar exclusão. |
| Aprovada, inclusive própria | Sem ação: backend preserva histórico público (409). |
| Outro proprietário ou sem permissão | Sem ação; backend continua autorizando cada DELETE. |
| Administrador de denúncia alheia | Sem exceção: endpoint exige autoria, não somente papel ADMIN. |

Novo `DeleteReportButton` reutiliza Button variant danger e Alert. Há confirmação/cancelamento, loading, trava síncrona de requisição duplicada, mensagem de sucesso e erros de API/sessão/permissão/rede. Prazo de 15 s encerra loading mesmo se o transporte não retornar; após timeout orienta atualizar a lista antes de repetir, pois o servidor pode ter concluído a exclusão. Resposta tardia não produz navegação/sucesso. Mudança de sessão cancela e impede atualização da UI antiga.

A ação aparece em **Minhas** e nos **detalhes**, conforme autorização. A listagem e o board pessoal são recarregados após sucesso, aproveitando a paginação existente. Nos detalhes, navega para `Main → MyReports`. O mobile faz somente o DELETE existente, sem acesso direto ao banco ou Blob.

## 4. Integridade no backend auditado

Não foi necessário alterar o backend. `DenunciaService.deletar` verifica autoria e preserva aprovadas. Pela configuração de models/migrations, comentários/replies, curtidas, compartilhamentos, histórico e eventos de notificação/deliveries usam suas cascatas existentes; recibos de envio têm denúncia anulada, e o serviço de replay retorna 410 para denúncia removida. Nenhuma retenção foi redefinida.

Após remover a linha, o fluxo existente solicita limpeza de imagens; o adaptador preserva objetos ainda referenciados por outros registros. **Limpeza Blob é de melhor esforço:** se falhar após a exclusão DB, pode restar objeto sem referência; a API privada não o serve como imagem autorizada. Não foi adicionada exclusão direta pelo cliente ou rotina de coleta.

Outbox/eventos Queue com identificadores históricos não são apagados pelo mobile. Se um evento pendente encontrar denúncia removida, o consumidor existente trata `REPORT_MISSING` com quarentena. Isso foi preservado. A auditoria não consultou constraints/dados reais do Neon; sua validação remota não faz parte desta tarefa.

## 5. Arquivos

Push: `src/context/PushNotificationContext.tsx`, `src/services/notificationService.ts`, `src/services/pushStorage.ts`, novo `src/utils/pushAsync.ts`, `app.config.js`, `config/androidPush.cjs`; testes `PushNotificationContext.test.tsx`, `pushStorage.test.ts`, `android-push-config.test.cjs`.

Exclusão: novo `src/components/DeleteReportButton.tsx`, `src/services/reportService.ts`, `src/screens/ReportsScreen.tsx`, `src/screens/ReportDetailScreen.tsx`; novo `tests/DeleteReportButton.test.tsx` e ajustes nos testes das duas telas. Este relatório reúne ambas as mudanças.

`NotificationSettings.tsx`, `eas.json`, controllers/serviços backend foram auditados e preservados. Não houve dependências novas, alteração de layout geral, geolocalização, autenticação ou web.

## 6. Testes executados

- `npm run check` em mobile: TypeScript aprovado, **7 testes de configuração aprovados**, **275 testes Jest aprovados em 35 suítes**. Dois testes de rede de uma suíte já ignorada permaneceram ignorados; não são testes executados contra produção.
- Backend: **67 testes aprovados em 4 suítes** (`notifications`, `denuncia.routes`, `denuncia.service`, `image-access`), com SQLite descartável/mocks, sem push ou Blob reais.
- `git diff --check` aprovado. Não houve export, EAS Build ou execução em dispositivo.

Novos cenários incluem Promises pendentes em armazenamento/API/canal/FCM/Expo, prazo do token, resultado tardio, retry, eventos concorrentes, cancelamento, logout/troca de conta, desativação global e remoção pendente. Exclusão cobre pendente/rejeitada, aprovada/não autorizado/admin alheio, confirmação/cancelamento, sucesso, refresh/lista/navegação, 403, timeout e duplicação. Os testes prévios de Firebase, consentimento e token nativo versus Expo continuam aprovados.

## 7. Verificação pontual de outras diferenças

| Classe | Resultado |
| --- | --- |
| Bloqueios funcionais tratados | Ausência de exclusão mobile; falta de prazo e recuperação da fila push. A causa nativa exata do APK anterior continua pendente de logs físicos. |
| Inconsistência relevante fora do escopo | `AccountSecurityScreen` afirma que exclusão de conta remove todas as denúncias; `UserRepository` preserva aprovadas sem autoria. Texto não foi alterado nesta tarefa, para não misturar exclusão de conta com exclusão de denúncia. |
| Diferença relevante para apresentação administrativa | Web possui rotas de moderação/gestão; não há telas equivalentes na navegação mobile inspecionada. Usar web para backoffice; não foi acrescentada administração no APK. |
| Melhorias opcionais | Expandir paridade de boards/exports e ergonomia administrativa no mobile exige escopo próprio. Não foram implementadas. |

A verificação foi pontual, não uma certificação de paridade integral em aparelho físico.

## 8. Antes do próximo APK

1. Revisar as duas correções e confirmar no EAS preview a variável de arquivo do cliente Android e o package staging. Não recriar projeto nem trocar credencial FCM v1. O novo guard só será comprovado no runner remoto durante build futuro.
2. **Gerar um novo APK staging para distribuir estas mudanças**: o APK já instalado não incorpora JavaScript/configuração alterados neste checkout. Se Firebase não foi compilado corretamente, é necessária reconstrução nativa; reload não corrige. Não foi configurado/publicado OTA nesta tarefa.
3. Quando autorizado pelo usuário, comando manual em mobile: `npx eas-cli build --platform android --profile staging`. Não foi executado.
4. Instalar o novo APK e abrir configurações de notificações: ativar com internet, negar/conceder permissão, desabilitar canal, trocar de conta e sair durante a operação. Testar offline/retorno da rede. Cada etapa deve concluir ou apresentar erro com botão recuperado; autorização do Android deve ocorrer somente após consentimento explícito.
5. Quando logs JS estiverem disponíveis no build, filtrar `push-registration` (por exemplo, `adb logcat -s ReactNativeJS | Select-String 'push-registration'` no PowerShell). Compartilhar somente esses registros sanitizados, nunca tokens/credenciais. Etapa `fcm-native-token` distingue registro Android de `expo-token`/`api-registration`.
6. Manter worker desligado: confirmar preferências/registro pelo fluxo autorizado, sem pedir envio de teste real. Uma validação de entrega ao aparelho exige outra autorização e ativação gradual do worker.
7. Em ambiente/conta de homologação autorizados, excluir denúncia sintética pendente/rejeitada, cancelar primeiro, confirmar depois, verificar lista/board e navegação; aprovada deve permanecer sem ação. Não usar denúncias reais de terceiros ou produção como teste automático.

Pendências reais: validação física, inspeção do build EAS/Firebase efetivamente incorporado e medição das etapas na rede do aparelho. Não se declarou Firebase ausente nem entrega push homologada apenas pelos testes locais.
