# Finalização das notificações push — relatório e operação

29/11/2026. Branch `mrcatt`. Nenhum envio real, build remoto, deploy, push ou alteração de credenciais foi realizado.

## 1. Resumo executivo

Implementação auditada e corrigida, preservando outbox, worker e navegação existentes. Testes comprovam registro, consentimento, persistência, rollback, concorrência, tickets e receipts com transporte simulado. **Recebimento Android permanece pendente**. Existem bloqueios de configuração comprovados; não se declara sucesso operacional sem aparelho.

## 2. Estado inicial

Git estava limpo no início: o trabalho geográfico anterior já integrava o estado atual do repositório. Não houve troca de branch ou descarte de arquivos. Já existiam registro por sessão, preferências, outbox transacional e consumidor independente, além do tratamento mobile de cold start.

## 3. Arquitetura encontrada

Mobile → registro autenticado → PushPreferences/PushDevices. Transição efetiva de denúncia → NotificationEvents/NotificationDeliveries na mesma transação → worker → Expo → FCM → Android. O toque carrega type/eventId; a API resolve o destino pela identidade autenticada. Azure Queue de denúncias e Push Outbox PostgreSQL são independentes. Não se importou arquitetura da branch Notifications.

## 4. Diagnóstico da causa

Bloqueios locais comprovados: não há aparelho registrado e o worker está desabilitado. O build local não recebe GOOGLE_SERVICES_JSON. No EAS, o identificador development está sem FCM v1; production não tem credenciais configuradas. Esses bloqueios impedem o fluxo, independentemente das correções de código. Não foi possível examinar o APK instalado para afirmar em qual chamada nativa ele falha; o primeiro avanço verificável é concluir o registro de um dispositivo sintético após corrigir a configuração.

Correções necessárias de código: detectar canal Android bloqueado; retirar indicação antiga de ativação após falha; classificar erro de SecureStore corretamente; rejeitar token vazio localmente; consultar receipts já aceitos mesmo após logout/remoção do aparelho, sem reenviar nem invalidar versão nova do token.

## 5. Evidências observadas

- Diagnóstico somente de leitura do PostgreSQL local: quatro tabelas presentes, migrations de outbox e geografia registradas, zero registros nas quatro tabelas, zero aparelhos habilitados e workerEnabled=false.
- `node scripts/processNotifications.js --once`: status=disabled, sem contato com Expo.
- EAS project:info autenticado: @diguide/reporta-cotia-mobile, UUID bc1021f7-4e1a-4cfe-90d7-9b2a97e1bb90 confirmado.
- EAS credentials, development: br.com.reportacotia.app.development, FCM v1 “None assigned yet”. Production: br.com.reportacotia.app, “No credentials set up yet”. As consultas foram encerradas antes de qualquer ação de gerenciamento.
- Staging local estrito falha por API não configurada e cliente Firebase ausente. Development resolve a API LAN configurada; production resolve https://reporta-cotia.onrender.com.

Contagens são do instante auditado e não demonstram estado de banco remoto. Uma consulta EAS coincidiu com npm ci e falhou; a repetição após reinstalação confirmou o projeto.

## 6. Expo/EAS

UUID existente preservado. SDK 57.0.33; notifications 57.0.25. Plugin ativo agora declara defaultChannel=reports; dev-client preservado. Staging gera APK interno independente do Metro; production gera AAB.

| APP_ENV | Android package | Ambiente EAS |
|---|---|---|
| development | br.com.reportacotia.app.development | development |
| staging | br.com.reportacotia.app.staging | preview |
| production | br.com.reportacotia.app | production |

EXPO_PROJECT_ID e GOOGLE_SERVICES_JSON são variáveis do processo/build. Arquivos locais de ambiente usados pelo loader da API não devem ser presumidos como fonte dessas duas variáveis. Nenhum projeto foi criado ou conta alterada.

## 7. Firebase

Arquivo cliente ausente na configuração local auditada. Console Firebase, aplicativos cadastrados, APIs habilitadas e conteúdo do APK instalado não foram verificados. O novo validador recusa arquivo ilegível, package divergente ou credencial privada no campo cliente. O app continua utilizável sem push configurado.

## 8. Credenciais FCM v1

Ausência confirmada no identificador development; production sem credenciais. Staging requer conferência própria. google-services.json configura o cliente Android na compilação; a conta de serviço FCM v1 é privada e autoriza envio pelo EAS. São arquivos diferentes. A chave privada não pertence ao APK, extra, EXPO_PUBLIC_*, Git ou logs. Regras adicionais de ignore cobrem nomes usuais desses arquivos no mobile.

## 9. Expo Push Token

Canal reports criado antes do pedido de permissão/token. O AndroidManifest da dependência declara POST_NOTIFICATIONS. Canal NONE impede registro e orienta abrir configurações; retorno ao foreground revalida permissões. Token obtido com getExpoPushTokenAsync({projectId}), validado e registrado. Listener de rotação pede novo token Expo, sem enviar token FCM bruto ao backend. Expo Go e UUID inválido são distinguidos sem executar registro nativo.

## 10. Registro de dispositivos

POST /notifications/devices recebe installationId, expoPushToken, platform e consent. Dono/sessão vêm da autenticação, sem aceitar userId/sessionId arbitrário. Resposta contém somente id, platform, enabled, version e lastSeenAt. A UI só habilita após confirmação do backend e gravação segura, reconfirmando a preferência e a mesma versão habilitada para cobrir desativação concorrente; falhas retiram ativação confirmada. Falha de SecureStore tenta compensar o registro no backend. Endpoints existentes foram mantidos.

## 11. Preferências

GET/PATCH /notifications/preferences atuam na conta autenticada. Desativação global desabilita aparelhos, incrementa versões e cancela entregas elegíveis. Ativar preferência não reativa todos os aparelhos silenciosamente. DELETE individual protege autoria/versão por If-Match. Em falha de rede, indicação local desativada/não confirmada não prova que o servidor recebeu uma desativação; sincronização precisa ser retomada.

## 12. Migrations

No banco local consultado, SequelizeMeta contém 202611140001-create-push-outbox.js e 202611290001-add-moderated-location-disclosure.js. Modelos, FKs, unicidade, índices e associação de sessão foram auditados. Não há migration nova ou execução no banco da aplicação nesta tarefa. O teste PostgreSQL cria banco aleatório local e aplica todas as migrations, removendo somente esse banco ao final. Não usa sync force/alter; setups históricos das suítes foram preservados.

## 13. Eventos

DenunciaService mantém aprovada, rejeitada, em_andamento e resolvida. Somente transições efetivas notificam; mudanças isoladas de motivo/setor não duplicam. Evento e entregas compartilham transação, com unicidade de histórico. Sem preferência/aparelho habilitado, pode haver evento sem entrega elegível. Comentários, curtidas, compartilhamentos e marketing não foram adicionados.

## 14. Push Outbox

Estados reais: pending, claimed, sending, accepted, checking, provider_confirmed, canceled, failed, unknown, receipt_unknown. Unicidade evento/aparelho; vínculo com versão; claim por update condicional; lease de 60 s; lote limitado e I/O sequencial. Recuperação: claimed volta a pending, sending interrompido vira unknown, checking volta a accepted. Resultado ambíguo não é reenviado automaticamente.

## 15. Worker

notifications:worker é contínuo; notifications:once processa um lote. Exige PUSH_DELIVERY_ENABLED=true; PUSH_BATCH_SIZE aceita 1–100, padrão 20. Novo envio revalida dono, versão, preferência, sessão, tokenVersion e denúncia. Receipt de mensagem já aceita continua após logout/remoção; DeviceNotRegistered antigo só invalida versão correspondente. Logs de início/transição incluem horário; transições trazem IDs técnicos e erro seguro. Nenhum worker real com envio foi habilitado nesta sessão.

## 16. Tickets e receipts

Endpoints Expo: https://exp.host/--/api/v2/push/send e /getReceipts. Timeout 15 s, canal reports, TTL 900 s, mensagens genéricas e dados mínimos. Bearer adicional somente quando EXPO_ACCESS_TOKEN está definido. Ticket aceito agenda receipt após 15 min. Janela/limites terminam em receipt_unknown. Receipt ok confirma repasse ao serviço nativo, sem provar apresentação no aparelho. [Contrato oficial Expo](https://docs.expo.dev/push-notifications/sending-notifications/).

## 17. Tratamento de falhas

Mensagens distinguem permissão/canal, build incompatível, Project ID, Firebase, geração de token, API 404, sessão e armazenamento. Não exibem token ou credencial. DeviceNotRegistered invalida versão atual; InvalidCredentials/MismatchSenderId falham sem apagar token válido ou repetir indefinidamente. Rejeição HTTP 429/5xx permite backoff limitado; timeout ambíguo exige investigação antes de reenvio.

## 18. Navegação

Foreground respeita consentimento. Toques e última resposta de cold start usam parser comum e deduplicação por eventId. Intenção aguarda restauração/login/navegação pronta, então resolve na API. Outra conta, denúncia removida ou payload inválido não criam destino alternativo e URLs arbitrárias são ignoradas. Erro de rede mostra aviso para consultar Minhas denúncias; não se promete retomada automática desse toque. Geografia não muda durante navegação.

## 19. Logout e troca de conta

SecureStore conserva tombstone offline sem credencial antiga. Logout suprime foreground e tenta remover com versão/credencial anterior; próxima autenticação resolve pendência antes de nova ativação. Sessão revogada/expirada bloqueia novos envios no worker. Logout totalmente offline não comunica revogação imediata: podem chegar mensagens até comunicação/expiração. Mensagens já aceitas também podem chegar após revogação. O toque continua autorizado pela API.

## 20. Geolocalização preservada

Política pública, classificação persistida, migration, histórico e mapas externos não foram alterados. Regressões passaram: decisão geográfica isolada/revogação sem push; aprovação combinada com um evento normal; falha de histórico revertendo aprovação/outbox. Não foi instalado módulo de mapas.

## 21. Azure e hospedagem

README e ambiente production apontam API Render; não há evidência no repositório de deploy atual da API na Azure. A consulta pública de saúde pela ferramenta web não obteve resposta verificável. Blob/Queue não foram modificados e nenhum recurso foi criado.

No destino definitivo, usar processo independente na capacidade existente. Em Azure App Service compatível, avaliar WebJob contínuo com Always On quando o plano permitir; alternativa é agendador confiável para notifications:once, dimensionando lotes/frequência. Suspensão atrasa mensagens/receipts e pode ultrapassar janelas; leases não recuperam confirmação de envio ambíguo. Não depender de visitas à API. [Azure WebJobs](https://learn.microsoft.com/en-us/azure/app-service/webjobs-create).

## 22. Arquivos adicionados

Backend: scripts/diagnoseNotifications.js, scripts/verifyNotificationsPostgres.js, tests/unit/expo-push-provider.test.js. Mobile: config/androidPush.cjs, scripts/check-push-config.cjs, tests/android-push-config.test.cjs. Este relatório operacional.

## 23. Arquivos modificados

Backend: notifications/worker.js, scripts/processNotifications.js, tests/integration/notifications.test.js. Mobile: .gitignore, app.config.js, package.json (script), src/context/PushNotificationContext.tsx, tests/PushNotificationContext.test.tsx, tests/location-config.test.cjs e README. Nenhum arquivo da política geográfica, autenticação, Blob ou Queue foi modificado.

## 24. Dependências

npm ci concluído com lockfile preservado, sem alteração de versões/SDK. Doctor 20/21 recomenda patches: expo 57.0.34, build-properties 57.0.24, constants 57.0.25, dev-client 57.0.22, image-manipulator 57.0.23, image-picker 57.0.22, location 57.0.24 e notifications 57.0.26. Não houve evidência de necessidade desses patches para as correções; não se atualizou tudo nem se suprimiu verificação. npm informou quatro vulnerabilidades (três moderadas, uma alta), sem audit fix/force. Também houve avisos transitivos de depreciação.

## 25. Testes adicionados

Mobile: ambiente incompatível, ID inválido, canal bloqueado, confirmação assíncrona do backend, desativação de preferência durante registro, sessão/falha após ativação, compensação de armazenamento, token inválido, registro rejeitado e retorno de configurações. Config: package/canal e rejeição de credencial privada/arquivo incompatível. Backend: registro HTTP/preferências, receipt após remoção, token antigo rotacionado, credenciais rejeitadas. Adaptador com fetch falso: endpoints, autenticação opcional, 401/429/503, timeout, tickets ambíguos e receipts. PostgreSQL prova transação/concorrência real com provedor falso.

## 26. Resultados reais

| Verificação | Resultado |
|---|---|
| Backend completo | 45 suítes, 314 testes aprovados |
| Push direcionado inicial | 22 aprovados; ampliação posterior incluída na suíte completa |
| npm ci mobile | Concluído; repetido com autorização após bloqueio do cache pelo sandbox |
| npm run check | TypeScript aprovado; 7 testes de configuração e 246 Jest aprovados; 2 de rede ignorados |
| Expo Doctor | 20/21, ressalva de patches |
| npm run export | Hermes Android e iOS exportados; não é APK |
| Web relevante | 9 suítes, 44 testes aprovados |
| PostgreSQL descartável | Migrations, registro, preferências, rollback, dedup, claim concorrente, ticket, receipt após remoção e autoria aprovados |
| Diagnóstico do banco | Somente leitura; tabelas/migrations presentes, contagens zero, worker desabilitado |
| EAS | Projeto confirmado; credenciais development/production consultadas sem alterações |
| Staging estrito | Falha esperada por API/cliente Firebase não prontos localmente |

typecheck/test:config/test foram executados por check, sem alegar segunda execução individual. Não houve build Web nesta tarefa, pois não mudou contrato HTTP compartilhado nem código Web. Logs locais em mobile/.expo/verification, ignorados pelo Git. git diff --check sem erros; aviso LF/CRLF de teste não é erro de whitespace.

## 27. Pendências externas

Cliente Firebase por package, projeto/APIs Firebase, FCM v1 por identificador, API_BASE_URL HTTPS no EAS preview/staging, migrations no banco remoto escolhido, worker supervisionado no mesmo banco, APK autorizado e aparelho físico.

## 28. Instruções Firebase

No projeto Firebase autorizado, conferir app Android do package escolhido (tabela acima), baixar google-services.json e disponibilizar como variável de arquivo GOOGLE_SERVICES_JSON do build correspondente. Localmente a variável contém caminho legível, não JSON bruto. Conferir project_number/project_id com a credencial de envio, habilitação FCM e restrições das APIs de registro/instalação e aplicativo. A conta de serviço FCM v1 deve ficar privada. [Procedimento oficial FCM/Expo](https://docs.expo.dev/push-notifications/fcm-credentials/).

## 29. Instruções EAS

Na pasta mobile: npx eas-cli whoami; npx eas-cli project:info. Para configurar com autorização: npx eas-cli credentials --platform android → perfil correto → Google Service Account → chave de push FCM v1 do projeto correspondente. Não substituir por FCM Legacy ou menu keystore. Configurar variáveis nos ambientes development/preview/production. EXPO_ACCESS_TOKEN de Enhanced Push Security fica só no worker e somente é necessário se essa proteção estiver habilitada; não é o token do aparelho.

## 30. Worker, diagnóstico e recuperação

Na pasta backend, conferir primeiro destino de banco e ambiente:

```powershell
node scripts/diagnoseNotifications.js
# Só em ambiente preparado e após autorizar envios:
$env:PUSH_DELIVERY_ENABLED = 'true'
$env:PUSH_BATCH_SIZE = '20'
npm run notifications:worker
# Alternativa de lote único com agendamento externo confiável:
npm run notifications:once
```

API/worker devem receber a mesma conexão de banco. once processa um lote e não agenda sua próxima execução. Supervisor reinicia falhas e entrega SIGTERM. Para prova sem Expo real: node scripts/verifyNotificationsPostgres.js (PostgreSQL local, CREATE DATABASE, banco temporário; recusa produção/host remoto). Antes de migrations em outro ambiente: backup, conferir destino e pendências, homologar e executar npm run db:migrate pelo responsável; não houve migração remota nesta tarefa.

Consultas somente de leitura, sem tokens/conteúdo privado:

```sql
SELECT name FROM "SequelizeMeta"
WHERE name IN ('202611140001-create-push-outbox.js',
               '202611290001-add-moderated-location-disclosure.js');
SELECT "platform", "enabled", COUNT(*) FROM "PushDevices"
GROUP BY "platform", "enabled";
SELECT "status", COUNT(*), MIN("nextAttemptAt") AS oldest_due
FROM "NotificationDeliveries" GROUP BY "status";
SELECT "id", "userId", "platform", "enabled", "version", "sessionId", "lastSeenAt"
FROM "PushDevices" ORDER BY "updatedAt" DESC LIMIT 20;
SELECT "id", "notificationEventId", "status", "attempts", "receiptAttempts",
       "nextAttemptAt", "leaseUntil", "lastError", "providerAcceptedAt", "providerConfirmedAt"
FROM "NotificationDeliveries" ORDER BY "createdAt" DESC LIMIT 20;
```

| Sintoma | Causa a conferir | Verificação |
|---|---|---|
| Indisponível | Expo Go/Project ID/build | Mensagem e check-push-config |
| Firebase não inicializado | Cliente/package | Configuração nativa e novo APK |
| Sem aparelho | Token/API/sessão/consentimento | POST/preferências/banco |
| Sem evento | Sem transição ou rollback | DenunciaService/histórico |
| Evento sem entrega | Preferência/aparelho desabilitado | Preferências/dispositivos |
| pending persistente | Worker suspenso/desabilitado/outro banco | Processo/variáveis/nextAttemptAt |
| failed | Ticket/credencial/token | lastError seguro |
| accepted sem aviso | FCM/permissão/canal/aparelho | Receipt e teste físico |
| unknown | Resposta perdida | Investigar, não reenviar cegamente |
| receipt_unknown | Janela/consultas esgotadas | Horários e disponibilidade |
| Toque não abre | Sessão/evento/autoria/rede | GET de evento e aviso do app |

Recuperar conectividade/credencial e supervisão, acompanhar leases/backoff. Não resetar unknown/accepted para pending indiscriminadamente nem editar versões de dispositivo. Mensagem aceita não pode ser cancelada com garantia.

## 31. APK definitivo

Antes: URL HTTPS real no EAS preview, cliente Firebase de br.com.reportacotia.app.staging, FCM v1, migrations e worker. Diagnóstico local, quando as variáveis de build também estiverem disponíveis localmente:

```powershell
node scripts/check-push-config.cjs staging --strict
```

Após checklist aprovado e autorização de build remoto:

```powershell
npx eas-cli build --platform android --profile staging
```

Não executado. Alteração nativa de canal/plugin e inclusão/correção de google-services exigem novo APK. Fast Refresh/Hermes não recompilam essa configuração. O APK final não está operacionalmente pronto enquanto os bloqueios externos persistirem.

## 32. Roteiro físico

Usar conta/denúncia sintéticas, moderador de teste e consentimento. Registrar horários/IDs técnicos/estados, sem token integral.

1. Instalar APK, login, Conta → Notificações → ativar; conceder permissão e conferir aparelho/sessão/versão/preferência no banco correto.
2. Criar denúncia e aprovar na Web; observar evento, entrega, accepted, recebimento Android, toque abrindo denúncia certa e receipt posterior.
3. Repetir rejeitada, em_andamento e resolvida, sem duplicações por transição/aparelho.
4. Repetir app aberto, background e encerrado; cold start deve aguardar sessão e resolver evento na API.
5. Bloquear canal/permissão no Android, retornar ao app e conferir remoção da ativação/orientação. Reativar explicitamente quando o vínculo tiver sido removido.
6. Desativar individual/global e conferir ausência de novos envios elegíveis. Logout/troca de conta não devem abrir dados da conta anterior.
7. Testar offline/logout e recuperação da pendência, respeitando limites de revogação e mensagens aceitas.
8. Somente com autorização separada, usar a [ferramenta oficial Expo](https://expo.dev/notifications) para um aparelho sintético, isolando Expo/FCM. Não substitui teste completo; nenhum envio manual ocorreu nesta tarefa.

## 33. Checklist de publicação

- [ ] Branch/diff revisados e geolocalização preservada.
- [ ] URL HTTPS real acessível pelo celular no ambiente EAS correto.
- [ ] Cliente/package Firebase, APIs e FCM v1 confirmados; segredos fora de cliente/Git.
- [ ] Migrations conferidas no banco correto, backup e plano de rollback; sem sync force/alter operacional.
- [ ] Worker supervisionado, mesma conexão da API e segurança Expo correspondente.
- [ ] Ressalva patch do Doctor revisada para release, sem trocar SDK.
- [ ] Build remoto autorizado, APK instalado e evidências físicas registradas.
- [ ] Ticket/receipt/toque/desativação/troca de conta validados.

## 34. Limitações e tabela de componentes

Sem aparelho físico controlado ou comprovação de recebimento. Console Firebase, banco remoto e hospedagem não foram administrados. Credenciais EAS somente consultadas; nenhum download/upload. Testes de UI usam mocks; exportação não prova inicialização Firebase. Nenhum dashboard ou endpoint público de diagnóstico foi criado.

| Componente | Status | Evidência | Pendência |
|---|---|---|---|
| Expo Project ID | Configurado e consultado | project:info | Nenhuma troca |
| Cliente Firebase | Pendente localmente | Arquivo ausente | Configuração por variante/APK |
| FCM v1 development | Pendente, ausência confirmada | credentials somente leitura | Associar chave autorizada |
| Credenciais production | Pendente, ausência confirmada | No credentials set up yet | Preparar variante |
| FCM staging | Pendente de conferência | Package definido | Conferir ambiente preview |
| Registro/preferências | Implementado; testado automaticamente | Mobile/HTTP/PostgreSQL | Aparelho real |
| Eventos/outbox | Implementado; testado automaticamente | Rollback/dedup/PostgreSQL | Ambiente alvo |
| Worker | Implementado; testado; local desabilitado | Claims/leases/disabled | Processo supervisionado habilitado |
| Tickets/receipts | Implementado; testado automaticamente | Fetch falso e PostgreSQL | Resposta real autorizada |
| Navegação/logout | Implementado; testado automaticamente | Mobile | Foreground/background/cold start físico |
| Geolocalização | Preservado; testado automaticamente | Regressão completa/Web | Roteiro físico |
| APK staging | Perfil implementado; configuração pendente | eas.json/diagnóstico estrito | URL/cliente/FCM/build autorizado |
| Entrega Android | Não validado operacionalmente | Sem evidência física alegada | Roteiro controlado |

## 35. Parecer técnico final

Correções e validação automatizada concluídas com arquitetura preservada. Bloqueios externos isolados com evidências locais e EAS; precisam ser resolvidos antes do APK e da declaração de funcionamento operacional. Sugestão de commit: `fix(notifications): finalize end-to-end mobile push notification delivery`.
