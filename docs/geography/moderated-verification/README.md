# Verificação geográfica moderada — relatório técnico

Data: 29/11/2026. Branch: `mrcatt`. Implementação local, sem commit, push, deploy ou build remoto. Alterações locais anteriores preservadas.

## 1. Resumo executivo

A moderação pode registrar ou revogar uma verificação geográfica persistida. Denúncias aprovadas com verificação atual disponibilizam efetivamente quatro casas decimais nas respostas públicas individuais. As demais usam duas casas. A decisão não é inferida pela categoria nem pela aprovação comum. Coordenadas originais permanecem armazenadas.

## 2. Limitação anterior

O backend tinha arredondamento e clientes preparados para duas/quatro casas, mas faltava uma classificação confiável persistida. Todos os casos reais recebiam duas casas. O [relatório anterior](../README.md) permanece como registro histórico dessa etapa.

## 3. Modelagem

`Denuncia.locationDisclosureStatus`: `protected` (padrão) ou `public_verified`. `locationVerification`: JSON com `moderatorId`, `verifiedAt` e `fingerprint`. O fingerprint SHA-256 vincula a decisão ao par de coordenadas e ao endereço, bairro, categoria, título e descrição. Normalização de espaços/caixa e representação numérica equivalente evita invalidações apenas cosméticas. A normalização para sete casas acompanha o tipo existente `DECIMAL(10,7)` e serve ao fingerprint/snapshot; não regrava coordenadas.

Verificação ausente, inválida, desconhecida, incompleta ou com fingerprint divergente falha conservadoramente: duas casas. A representação pública também exige status `aprovada`. O fingerprint é controle de versão, não assinatura contra administradores com acesso direto ao banco.

## 4. Migration

`backend/migrations/202611290001-add-moderated-location-disclosure.js` adiciona os dois campos e `DenunciaHistoricos.geography` JSON, dentro de transação. CHECK restringe os estados e exige metadados nulos para protegido e não nulos para verificado. O serviço valida o conteúdo dos metadados. Não altera latitude, longitude, ENUM de histórico ou tabelas de notificações. Nenhum `sync({ alter/force })` é usado na aplicação.

## 5. Compatibilidade

Registros antigos recebem `protected` e metadados nulos. Novas criações também. Nenhuma categoria ou aprovação antiga promove registros. Testes de migration verificaram preservação literal dos DECIMAL no PostgreSQL e a sequência up/down/up com dados sintéticos.

## 6. Permissões

O endpoint existente `PATCH /denuncia/:id/moderar` e o serviço exigem `moderation.review` para decidir. `moderation.view` permite consultar dados necessários à conferência, sem autorizar escrita. `denuncia.audit.view` permite consultar o histórico geográfico. Visitante, autor e cidadão não podem promover precisão por criação/edição ou payload administrativo. Os campos administrativos são explicitamente rejeitados nesses fluxos. Autenticação e perfis existentes não foram substituídos.

## 7. Verificação

Abrir os detalhes na moderação, selecionar “Local público verificado”, conferir coordenadas originais e o ponto no mapa, fornecer justificativa objetiva (10–1000 caracteres) e marcar a confirmação explícita de privacidade. O backend verifica coordenadas válidas e o token da versão conferida. O botão isolado salva apenas a classificação. Para pendentes, “Verificar localização e aprovar” combina as duas decisões numa única transação. A aprovação comum continua protegida por padrão.

## 8. Revogação

Selecionar “Localização protegida” e salvar. Limpa metadados ativos, registra evento e restaura duas casas nas próximas respostas públicas. É possível revogar sem coordenadas válidas. Repetir a mesma decisão atual é idempotente e não cria histórico duplicado.

## 9. Invalidação automática

Mudanças efetivas no par geográfico, remoção das coordenadas, endereço, bairro, categoria, título ou descrição invalidam a decisão dentro da mesma transação de edição. A revisão de censura também invalida quando muda o contexto publicado. Há histórico com snapshot do contexto verificado e causa; na edição do autor também fica registrado o fingerprint do novo contexto. Representações numéricas equivalentes e normalizações cosméticas não invalidam. O fluxo existente continua permitindo edição do autor apenas quando a denúncia está rejeitada.

## 10. Concorrência

Revisão e edição usam a transação e o bloqueio de linha existentes no repositório (`FOR UPDATE` no PostgreSQL). Após adquirir o bloqueio, a revisão compara o token com o fingerprint atual. Uma decisão sobre conteúdo antigo retorna 409 `LOCATION_REVIEW_STALE`. A interface oferece atualização dos detalhes e exige nova confirmação. Falhas de histórico revertem os dados e a eventual aprovação/outbox.

O teste PostgreSQL descartável observou a revisão aguardando um bloqueio real em `pg_stat_activity`; após a edição concorrente, confirmou rejeição do token antigo e estado protegido. Referências: [Sequelize: transações](https://sequelize.org/docs/v6/other-topics/transactions/) e [PostgreSQL: bloqueios](https://www.postgresql.org/docs/current/explicit-locking.html).

## 11. Histórico administrativo

Reutiliza `DenunciaHistoricos` com `tipo=moderacao` e discriminador privado em `geography`: `location_disclosure_verified`, `location_disclosure_revoked`, `location_disclosure_reset`. Registra autor da decisão, data, motivo, contexto e coordenadas examinadas. Esses eventos são filtrados no backend para quem não possui auditoria, inclusive autor e moderador somente de leitura. As projeções públicas removem metadados ativos. O processamento analítico ignora eventos geográficos para não tratá-los como aprovações.

## 12. Interface Web

Formulário incorporado ao detalhe da moderação, com proteção como seleção inicial, estado atual visível, mapa externo, justificativa, confirmação, salvamento isolado/combinado, bloqueio de clique duplicado e erros sem sucesso otimista. Ausência de coordenadas impede verificar, mas permite proteger. A página administrativa de histórico identifica decisões geográficas e mostra o snapshot restrito. Os detalhes públicos mantêm os valores autorizados pela API, inclusive zero, sem arredondamento adicional nem geocodificação reversa pública.

## 13. Mobile

Reutiliza o cliente preparado na tarefa anterior para metadados de duas/quatro casas e avisos de aproximação. O teste novo cobre uma resposta comunitária mista com pontos protegidos e verificados, sem buscar coordenadas privadas. O botão de mapa externo usa os valores recebidos. Não foi reintroduzido mapa interno. Não há alteração de dependências, Expo SDK, permissões ou módulos nativos nesta tarefa; não é necessário novo APK por esta classificação.

## 14. Endpoints públicos e caches

Política comum em detalhes, listas, filtros, publicações por usuário, mapa comunitário, pontos e cards do board público. Cada registro informa sua `locationPrecision`; em mapas mistos, `privacy.coordinatePrecision` informa o máximo autorizado presente. Endereço/número/bairro continuam protegidos pela projeção anterior. Heatmap público permanece em duas casas e mínimo de três registros por célula; o analítico conserva sua política própria. Dados privados do autor e da moderação continuam originais nos endpoints já autorizados. Boards recebem `Cache-Control: no-store`, acompanhando denúncias e comunidade. Revogação vale para novas respostas; informações já copiadas, telas abertas ou terceiros não podem ser apagados retroativamente.

## 15. Exemplo sintético

| Contexto | Latitude | Longitude |
|---|---:|---:|
| Original persistido | -23.6123456 | -46.9876543 |
| Público protegido | -23.61 | -46.99 |
| Público aprovado e verificado | -23.6123 | -46.9877 |

Casas decimais indicam resolução numérica, sem garantia de exatidão física ou anonimato. GPS capturado na residência do cidadão deve continuar protegido, mesmo se a categoria for infraestrutura pública.

## 16. Evidência da habilitação efetiva

`location-disclosure.test.js` faz login de contas sintéticas, consulta o token administrativo, registra a decisão pelo endpoint real e consulta as superfícies públicas. Verifica quatro casas após a decisão e duas após revogação, sem metadados administrativos. O script PostgreSQL também chama o serviço real e comprova a mudança de precisão, além da concorrência. Não são apenas testes matemáticos com flags fictícias.

## 17. Preservação dos originais

Testes comparam as coordenadas persistidas antes/depois e o acesso original do autor/moderação. A migration não atualiza essas colunas. No PostgreSQL, a representação DECIMAL foi comparada como string durante up/down/up. Escritas normais continuam sujeitas à escala já existente do banco.

## 18. Notificações

Decisão geográfica isolada, revogação e revisão de censura não criam push. Aprovação combinada mantém o evento normal de aprovação, sem duplicação ao repetir. Falha na auditoria reverte também a aprovação e sua outbox. A arquitetura de NotificationService, Push Outbox, Worker, Azure Queue/Blob, Firebase e EAS não foi modificada. Testes verificam eventos persistidos; não foi enviado push a aparelho real.

## 19. Arquivos adicionados

- `backend/utils/locationDisclosure.js`: estado, snapshot, fingerprint e remoção de metadados.
- `backend/migrations/202611290001-add-moderated-location-disclosure.js`.
- `backend/scripts/verifyLocationDisclosurePostgres.js`: banco descartável local, dados sintéticos, migration e concorrência.
- `backend/tests/integration/location-disclosure.test.js` e `location-disclosure.migration.test.js`.
- `frontend/src/components/LocationDisclosureForm.jsx`.
- `frontend/tests/unit/LocationDisclosureForm.test.jsx` e `LocationDisclosureModeration.test.jsx`.
- Este relatório. O helper público e o teste `public-geography-policy.test.js` já estavam nas alterações locais anteriores e foram preservados/evoluídos.

## 20. Arquivos modificados

Backend: modelos `Denuncia`/`DenunciaHistorico`, `DenunciaService`, `CommunityService`, `BoardService`, `BoardRepository`, `DenunciaController`, `BoardController`, `publicGeography`, `validateDenuncia`, `analytics/process`, testes `boards.routes` e `denuncia.service`. Web: `Moderacao` e `HistoricoDenuncia`. Mobile: teste `communityService` e README. Documentação geográfica anterior recebeu aviso de atualização. Outras alterações locais de geolocalização/Web/Mobile já existentes foram mantidas; o diff total inclui esse trabalho anterior.

## 21. Testes adicionados e atualizados

Cobertura de autorização, confirmação, justificativa, coordenadas inválidas, token antigo, precisão real, privacidade dos metadados/histórico, padrões antigo/novo, revogação, cada campo de invalidação, equivalência numérica, censura, indicadores, rollback, duplicação de eventos e migration. Web cobre formulário, integração na moderação, somente leitura e auditoria. Mobile cobre resposta mista. As expectativas antigas do board público foram atualizadas para os pontos aproximados e as de serviço para o metadado explícito de precisão.

## 22. Resultados executados

| Verificação | Resultado observado |
|---|---|
| Backend completo: `npm test -- --runInBand` | 44 suítes, 303 testes aprovados |
| Web relevante: nove suítes de UI, acesso e mapas | 9 suítes, 44 testes aprovados |
| Web: `npm run build` | Compilação de produção concluída (`Compiled successfully`) |
| Mobile: `npm run check` | TypeScript sem erros; 6 testes de configuração e 236 testes Jest aprovados; 2 testes de rede ignorados |
| PostgreSQL local descartável | Migration up/down/up, CHECK, DECIMAL original, verificação real com quatro casas, ausência de push isolado, bloqueio de rollback com auditoria e concorrência real aprovados |
| Revisão de diff: `git diff --check` | Sem erros de whitespace; Git somente avisa da conversão LF/CRLF de dois arquivos mobile anteriores |

Logs locais ficam em `mobile/.expo/verification/` (ignorados pelo Git). A execução completa final do backend corrigiu expectativas antigas de contrato identificadas nas primeiras execuções. Uma execução inicial concorrente de várias suítes teve timeout no seed; a execução final completa passou sem ampliar o timeout. O build Web emitiu aviso de depreciação `fs.F_OK` da ferramenta, sem falha de compilação. Não foram atualizadas dependências por esse aviso.

## 23. Limitações

A moderação humana precisa conferir se a posição corresponde ao problema e não à pessoa. A verificação não consulta inventário municipal ou propriedade privada automaticamente. Não houve conferência visual interativa em navegador nem teste físico Android/iOS; testes de UI usam React Testing Library. Os dois testes mobile de rede real são opcionais e permaneceram ignorados no comando padrão. O banco real do projeto não recebeu a migration. Não se pode desfazer divulgação já observada por terceiros.

## 24. Pendências operacionais

Revisar o diff, aplicar a migration no ambiente escolhido e publicar API/Web pelo fluxo habitual. Evitar escritores antigos durante a transição: eles não produzem auditoria de invalidação, embora a leitura conservadora rejeite fingerprint divergente. Orientar moderadores sobre os critérios de privacidade e executar o roteiro abaixo. Nenhum push/deploy ou build remoto foi realizado.

## 25. Aplicação futura e rollback

1. Fazer backup e validar restauração no ambiente de homologação. Conferir branch/release, destino de banco e migrations pendentes, sem divulgar credenciais.
2. Pausar os escritores durante a janela e executar, na pasta `backend`, `npm run db:migrate` com a configuração do ambiente correto. O comando aplica todas as migrations pendentes; inspecioná-las antes.
3. Publicar a API compatível e a Web; reabrir as escritas e executar os smoke tests de protegido/verificado/revogado. Nenhuma alteração no banco de produção foi feita nesta entrega.
4. O `down` preserva coordenadas e foi testado antes de haver decisões geográficas. Após existir auditoria geográfica, ele bloqueia explicitamente: remover o marcador privado poderia tornar motivos administrativos visíveis como histórico comum em versões antigas. Fazer rollback da aplicação mantendo o schema é preferível; qualquer reversão de schema após uso exige plano coordenado de preservação da auditoria e filtragem pelo código anterior. Executar migrations/rollback somente com escritores parados.

Para repetir a prova isolada, executar `node scripts/verifyLocationDisclosurePostgres.js` em `backend` com PostgreSQL de loopback e credencial local com CREATE DATABASE. O script recusa produção/test e hosts remotos, cria nome aleatório, usa somente dados sintéticos e remove exclusivamente o banco que criou. Não migra o banco da aplicação.

## 26. Roteiro manual Web e Mobile

1. Criar denúncia sintética com coordenadas e aprovar normalmente. Como visitante, conferir duas casas nos detalhes/lista/comunidade e no link do mapa externo.
2. Entrar como moderador com escrita, abrir detalhes, escolher verificação. Sem justificativa ou checkbox, o envio deve ficar bloqueado. Conferir originais/mapa, justificar e confirmar; salvar.
3. Atualizar a visualização pública Web e a comunidade no mobile. Conferir quatro casas no payload e os mesmos valores no link externo. Autor/moderação continuam vendo originais; visitante não recebe motivo/token/metadados.
4. Proteger novamente, atualizar os clientes e conferir duas casas. Heatmap deve permanecer agregado em duas casas, sem célula com menos de três registros.
5. Abrir o detalhe em duas sessões de moderação. Em outro fluxo autorizado, rejeitar e editar endereço/coordenadas; tentar verificar na sessão antiga. Esperar conflito e usar “Atualizar detalhes para nova conferência”; confirmar novamente o contexto.
6. Verificar, rejeitar, alterar um campo relevante como autor e reenviar. A classificação deve voltar a protegida. Repetir com representação numérica equivalente e contexto igual: a verificação permanece.
7. Conferir histórico como auditor e como visitante/autor: evento geográfico somente para auditor. Conta apenas com leitura não deve receber controles de escrita e deve receber 403 em tentativa direta.
8. Conferir aprovação combinada de uma pendente, evento normal único e ausência de nova notificação ao apenas alterar precisão. No aparelho, validar abrir Google Maps com os valores do contexto público e privado, conforme acesso.

## 27. Parecer técnico

A classificação persistida e o fluxo administrativo estão implementados. A política de quatro casas é exercitada por decisões reais dos serviços/endpoints nos testes, preservando proteção padrão, coordenadas originais e heatmap. A disponibilização aos usuários depende da migration, publicação e validação manual do ambiente/aparelho. Sugestão de commit: `feat(geolocation): add moderated public location verification`.
