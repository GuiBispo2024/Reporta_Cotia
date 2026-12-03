# Testes e homologação

## Evidências e limites

Esta consolidação é documental: não executou novamente suítes funcionais, Expo Doctor, builds, workflows, consultas remotas ou notificações. Contagens abaixo são resultados históricos informados, não uma medição atual de cobertura ou aprovação do APK em compilação.

| Evidência informada | Resultado histórico |
| --- | --- |
| Backend completo | 465 testes automatizados aprovados |
| Mobile completo | 287 testes automatizados aprovados |
| Homologação manual Web anterior | 28 testes aprovados, conforme relato do responsável |
| Homologação manual mobile anterior | 26 testes aprovados, conforme relato do responsável |

Os resultados manuais anteriores não comprovam o novo ciclo persistente push. Não há ficha física nova nesta consolidação. Os arquivos de testes continuam sendo a fonte do escopo atual: [backend/tests](../backend/tests/), [frontend/tests](../frontend/tests/) e [mobile/tests](../mobile/tests/). A quantidade de casos varia com parametrizações; não estimá-la contando arquivos ou declarações `test`. Não foi calculado percentual de cobertura.

## Comandos locais

Instalar por `npm ci` em cada pacote, usando o lockfile correspondente. Os comandos abaixo são referências; não foram executados nesta tarefa.

| Pasta | Comando | Escopo |
| --- | --- | --- |
| `backend` | `npm test -- --runInBand` | Suíte Jest completa |
| `backend` | `npm run test:unit -- --runInBand` | Unitários de serviços, segurança, adaptadores, configuração e processos |
| `backend` | `npm run test:integration -- --runInBand` | Rotas, autorização, transações, armazenamento, filas e migrations |
| `backend` | `npm run test:all -- --runInBand` | Suíte com relatório de cobertura, sem percentual prometido |
| `frontend` | `npm test -- --watchAll=false --runInBand` | Componentes, contratos, sessão, autorização e navegação |
| `mobile` | `npm run check` | TypeScript, configuração de ambiente/Firebase e Jest |
| `mobile` | `npm test -- PushNotificationContext pushStorage AuthContext` | Ciclo push, concorrência e autenticação |
| Raiz | `node --test .github/scripts/backend-deploy.test.cjs .github/scripts/backend-webjobs.test.cjs .github/scripts/backend-artifact.test.cjs` | Política e validadores CI/CD sem deploy |

O teste real do ZIP requer `BACKEND_TEST_ZIP` apontando para o artefato Linux; sem essa variável, esse caso é optativo. O workflow de deploy a fornece após criar o pacote. `npm run build` no frontend e `npm run export` no mobile são validações de compilação separadas; export Hermes não é APK instalado. `npx expo-doctor`, executado em `mobile`, pode precisar de rede e deve ter seu resultado registrado por execução, não reutilizado como aprovação permanente.

## Isolamento

- `backend/tests/setupEnvironment.js` define `NODE_ENV=test`, armazenamento local, Queue e entrega push desabilitados. A configuração central ignora URLs de produção e usa SQLite `:memory:`. Transportes reais são bloqueados; casos Azure/Expo usam mocks.
- Testes que usam `sync({ force: true })` limitam-se a bancos de teste descartáveis. Não executar suas preparações manualmente em banco operacional.
- O bootstrap de migrations aceita `MIGRATIONS_TEST_URL` somente após validação de destino local descartável e banco vazio. No CI, o serviço PostgreSQL 18 é separado do Neon. Não informar uma URL de produção para testes.
- Mocks mobile simulam permissões, FCM/Expo, SecureStore, API, timeouts e AppState. Não comprovam entrega pelo sistema operacional ou instalação nativa.
- `npm run smoke:api` no mobile e `db:diagnose` no backend fazem leituras reais se configurados com um destino remoto; exigem autorização do ambiente e não integram a suíte offline padrão.

## Cobertura funcional existente

Backend cobre RBAC/autoria, sessões, expiração/refresh/reutilização, redefinição de senha, moderação/histórico, privacidade geográfica, uploads/leitura de imagens, comprovantes idempotentes, outbox, ACK/redelivery/quarentena, leases, encerramento gracioso, schema e diagnóstico seguro. Frontend cobre interfaces, permissões, mapas, comentários, boards e autenticação. Mobile cobre formulários, rascunhos, fotos, GPS, contratos, erros, exclusão de denúncias, sessão, navegação e registro push.

A migration persistente tem teste de inserção com `sessionId=NULL`, exclusão de sessão expirada sem excluir dispositivo, preservação do consentimento e ausência de promoção de legados. O teste de geração SQL PostgreSQL verifica `DROP NOT NULL` e ações da FK na mesma transação, sem conectar. Esse teste não substitui o ensaio real no PostgreSQL de homologação. Procedimento em [Deploy](DEPLOY.md).

Os testes de notificações preservam os quatro eventos (`aprovada`, `rejeitada`, `em_andamento`, `resolvida`), versões, expiração simulada após 16 minutos/9 horas/24 horas, revogações, limpeza de sessões, reinstalação e resultados tardios. Não enviam push real.

## GitHub Actions

[validate.yml](../.github/workflows/validate.yml) roda em push/pull request: backend com cobertura e bootstrap PostgreSQL 18; testes/build Web; check, Expo Doctor e export mobile com URL de teste. [deploy-backend-azure.yml](../.github/workflows/deploy-backend-azure.yml) é manual e restrito a `mrcatt`: instalação Linux de produção, validadores de dependências/Sharp, WebJobs e ZIP, checksum, OIDC, preflight, deploy e saúde. Presença do YAML não comprova execução verde: conferir run, commit e artefato no GitHub após autorização.

## Homologação física pendente do push persistente

Em ambiente e contas de homologação, após concluir o APK informado como em compilação:

1. Conferir versão/ambiente, `br.com.reportacotia.app.staging`, API HTTPS, Firebase do package e migração efetiva; autenticar e ativar explicitamente. Não promover dispositivos antigos diretamente no banco.
2. Atualizar uma denúncia de teste nas quatro modalidades, conferindo evento, delivery, ticket/receipt e recebimento no Android. Distinguir `provider_confirmed` de visualização física.
3. Validar app em segundo plano/fechado e sessão naturalmente expirada após 15 minutos, 8 horas e 24 horas. O push pode continuar autorizado; abrir detalhes exige login e autoria.
4. Testar logout, troca de conta, desativação local/global, alteração de senha, revogação e reutilização de refresh em ambiente controlado. Aguardar/reconciliar operações pendentes; mensagens já aceitas pelo provedor podem chegar após a revogação.
5. Testar offline, timeouts, resultados tardios, interrupção/reabertura e reinstalação. Confirmar retirada pendente, ausência de ativação silenciosa e proteção contra uma compensação antiga.
6. Registrar aparelho, Android, versão do APK/commit, horário, permissões, etapa, resultado esperado/observado e IDs técnicos sanitizados. Não anexar JWT, tokens push completos ou credenciais.

Para regressão visual/funcional: larguras lógicas 320, 360, 390, 412 e 480; fonte ampliada, TalkBack, teclado, áreas seguras, navegação Android e fotos indisponíveis. Conferir listagem/detalhes, comentários/respostas, exclusão permitida com cancelamento/erro, perfil, rascunhos, GPS, envio e compartilhamento. São critérios de verificação, não declarações de aprovação nova.
