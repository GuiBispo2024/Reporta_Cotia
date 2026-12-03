# Arquitetura do Reporta Cotia

O Reporta Cotia reúne registro, acompanhamento e moderação de ocorrências urbanas. Web e mobile usam a mesma API REST e as mesmas regras de autorização; o aplicativo instalado não hospeda o backend.

## Componentes e comunicação

```mermaid
flowchart LR
  W[Web React na Vercel] -->|/api - proxy de mesma origem| A[API Express no Azure App Service]
  M[Mobile React Native e Expo] -->|HTTPS e Bearer| A
  A --> D[(PostgreSQL Neon)]
  A --> B[Azure Blob privado]
  D --> P[WebJob queue-publisher]
  P --> Q[Azure Queue Storage]
  Q --> C[WebJob queue-worker]
  C --> D
  D --> N[WebJob notifications-worker]
  N --> E[Expo Push Service]
  E --> F[FCM v1 - Android]
  F --> M
```

O proxy está em [frontend/vercel.json](../frontend/vercel.json). Mobile acessa a origem HTTPS configurada em `API_BASE_URL`. O Swagger é servido em `/api-docs/`, com servidor relativo `/`; Bearer JWT e multipart usam a origem da própria documentação.

## Organização do código

| Camada backend | Responsabilidade |
| --- | --- |
| `controllers/` | Rotas Express, validação do transporte, autenticação e permissões |
| `services/` | Regras de negócio, autoria, transações e coordenação dos repositórios |
| `repositories/` | Consultas operacionais, filtros e paginação |
| `models/` | Entidades Sequelize, conexão central e associações em `rel.js` |
| `middlewares/` | JWT, RBAC, entradas, uploads, CORS, limites e erros |
| `storage/`, `queue/`, `notifications/` | Adaptadores e processamento externo |
| `analytics/` | Fatos, agregações, qualidade e atualização analítica |
| `migrations/`, `scripts/` | Evolução controlada de schema e ferramentas operacionais |

Frontend separa páginas, componentes, contexto de sessão e cliente HTTP. Mobile separa telas, navegação, contextos, serviços, utilitários e tema; serviços normalizam respostas e falhas antes de chegar às telas.

## Entidades e relacionamentos

- `User` tem denúncias, sessões, preferências/dispositivos push e vínculos cumulativos com `Role` e `Permission`; alterações de papéis têm auditoria própria.
- `Denuncia` relaciona autor, comentários/respostas, curtidas, compartilhamentos e `DenunciaHistorico`. `imageUrl` mantém compatibilidade com a capa e `imageUrls` contém a coleção; `avatarUrl` pertence ao perfil.
- `AuthSession` e `SessionRefreshToken` representam credenciais revogáveis da API. A autorização persistente push usa `PushDevice`, `PushPreference` e controle de revogação independente da expiração temporal da sessão.
- `ReportSubmission` guarda comprovantes de criação idempotente. `DenunciaOutbox`, `DenunciaImageProcessing` e `DenunciaQuarantine` atendem a fila de denúncias.
- `NotificationEvent` e `NotificationDelivery` formam a Push Outbox. `AnalyticsFacts`, `AnalyticsAggregates`, `AnalyticsRuns` e `AnalyticsStates` mantêm a carga analítica; `BoardExportHistory` registra exportações, sem guardar as planilhas.

As associações exatas e ações de exclusão estão em [models/rel.js](../backend/models/rel.js) e nas migrations. A exclusão de conta preserva denúncias aprovadas sem autoria. O autor pode excluir suas denúncias não aprovadas, conforme permissão; o mobile usa o endpoint existente, sem remover dados diretamente no banco ou Blob.

## Denúncias, moderação e acompanhamento

1. O cliente autenticado envia formulário e até quatro arquivos no campo multipart `imagens`. A API valida permissões, campos e imagens.
2. O upload passa por Multer em memória, validação de assinatura e Sharp; o adaptador grava WebP com nome UUID, sem sobrescrever objetos existentes.
3. Criação, comprovante idempotente e evento de Queue, quando habilitado, são persistidos na transação do envio. Falha na transação não publica o evento; objetos conhecidos sem referência recebem compensação de melhor esforço.
4. A denúncia começa pendente. Moderação aprova, rejeita ou reabre, com histórico transacional; resolução exige aprovação e registra andamento/setor. Salvar sem mudança efetiva não cria novo histórico.
5. Consultas públicas expõem aprovadas. Autor e moderação autorizada acessam os registros privados pertinentes. Comentários, respostas, curtidas e compartilhamentos seguem as regras de publicação e autoria.

`POST /denuncia` aceita `Idempotency-Key` UUID v4. Repetir chave/conteúdo recupera o comprovante sem duplicar denúncia/outbox; conteúdo diferente retorna conflito. `GET /denuncia/submissions/:key` permite ao autor conferir envio incerto; denúncia removida não é recriada pela mesma chave. No mobile, preservar rascunho, fotos e chave até confirmar o resultado; consultar Minhas denúncias antes de iniciar outro envio após perda de dados locais. Compartilhamento registra uma intenção confirmada pelo cliente; não comprova entrega na plataforma de destino.

## Processamento assíncrono e limites

O publisher lê a Transactional Outbox de denúncias, publica na Azure Queue e só depois marca o evento. Queda entre envio e commit pode duplicar mensagens: a garantia é pelo menos uma vez. O consumidor deduplica por `eventId`, inventaria referências atuais de imagem e confirma a mensagem após persistir resultado ou quarentena. Ele não comprime imagens nem baixa/processa bytes do Blob; essa transformação ocorre no upload da API.

A Push Outbox é independente da Queue de denúncias. Mudanças efetivas `aprovada`, `rejeitada`, `em_andamento` e `resolvida` geram eventos na transação da regra de negócio. O worker verifica destinatário, consentimento e versão antes do envio, consulta tickets/receipts e não repete automaticamente envios de resultado ambíguo. `provider_confirmed` confirma o provedor, não leitura no aparelho.

## Imagens, localização e análise

Blob tem container privado e prefixos `denuncias/` e `perfis/`. O banco guarda referências `/media/azure/...`; a API autoriza a leitura pelas referências persistidas. `/uploads` legado também passa pelo controlador de imagens. Não há transação distribuída Blob/PostgreSQL: compensação pode deixar órfãos em falhas; o [procedimento de imagens legadas](legacy-images/README.md) trata inventário e migração controlada. Cloudinary permanece apenas como compatibilidade legada do adaptador.

Originais geográficos permanecem restritos ao autor e aos fluxos autorizados. A projeção pública aplica duas casas, ou quatro para aprovadas com verificação moderada válida; não decide precisão apenas pela categoria. Consulte a [política geográfica](geography/README.md).

Analytics executa atualização agrupada após mudanças e reconciliação periódica, fora das requisições do painel. O board pessoal é operacional; séries/métricas analíticas vêm da carga. O resumo/categorias públicos usam aprovadas atuais, identificados por `summarySource=live`. Detalhes e exportações são operacionais e podem diferir do snapshot. Contratos: [boards](boards/README.md), [catálogo](analytics/catalogo.md) e [operação analítica](analytics/operacao.md).

Integrações externas: Azure Blob/Queue com Managed Identity, Neon com TLS, Expo/FCM para Android, EAS para builds, Resend para redefinição de senha e OpenStreetMap/Nominatim para mapas/geocodificação. Configuração e limites estão em [Infraestrutura](INFRAESTRUTURA.md) e [Segurança](SEGURANCA.md).
