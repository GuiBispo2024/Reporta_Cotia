# Precisão geográfica pública — tarefa complementar

> Registro histórico da tarefa anterior. A pendência de classificação descrita abaixo foi resolvida pela [verificação geográfica moderada](moderated-verification/README.md), que documenta a implementação atual, os testes e a migration ainda pendente no banco do projeto.

## Resultado e pendência explícita

Implementação na branch `mrcatt`, preservando a entrega anterior de geolocalização. A política foi centralizada e a inconsistência do mapa de calor público foi corrigida. **A liberação efetiva de quatro casas decimais permanece pendente de uma decisão sobre classificação confiável dos locais. A política solicitada não está integralmente concluída.**

O modelo atual não identifica, de forma estruturada e verificada, se uma coordenada corresponde a via/espaço público, propriedade privada ou localização pessoal. Não há confirmação geográfica específica de um moderador nem vínculo com um inventário validado de infraestrutura pública. A aprovação existente autoriza a publicação da denúncia, não comprova que a posição GPS está em local público. Nenhum campo novo foi inventado para presumir essa autorização e nenhuma migration foi executada.

Conforme a exceção expressa da tarefa, todos os registros atuais permanecem indeterminados para essa classificação e usam duas casas decimais na representação pública. A constante de quatro casas e a operação matemática estão preparadas, mas **não há registro nem endpoint que conceda elegibilidade de quatro casas nesta implementação**. Não existe teste de integração alegando elegibilidade inexistente. Os testes com quatro casas são exclusivamente de arredondamento matemático e de consumo de um contrato sintético autorizado pela API.

## Auditoria e categorias reais

A fonte de categorias é `backend/utils/validateDenuncia.js`:

- Buraco e pavimentação;
- Iluminação pública;
- Limpeza urbana;
- Saneamento;
- Água e esgoto;
- Trânsito e sinalização;
- Árvore e área verde;
- Outros.

Uma categoria como Iluminação pública pode coexistir com GPS capturado dentro da casa do cidadão. Rua, bairro, descrição, nome da categoria e título são textos livres, não evidência de natureza pública. Nenhuma expressão textual, inteligência artificial, aprovação genérica, parâmetro de URL ou flag enviada pelo cliente é utilizada para conceder precisão adicional. Registros sensíveis, desconhecidos e indeterminados recebem o padrão conservador de duas casas; a implementação não afirma distinguir automaticamente esses três contextos.

`backend/utils/publicGeography.js` concentra agora:

- `PUBLIC_GEOGRAPHY_PRECISION`: infraestrutura pública 4, sensível 2, padrão 2;
- `publicCoordinatePrecision`: decisão conservadora do modelo atual, sempre padrão 2 enquanto não houver classificação confiável;
- `roundCoordinates`: validação estrita do par e arredondamento de uma precisão interna suportada;
- `approximateCoordinates`: compatibilidade com os consumidores existentes, usando a decisão central;
- `publicLocation`: coordenadas autorizadas e metadados `locationApproximate: true`, `locationPrecision`;
- `PUBLIC_GEOGRAPHY_PRIVACY`: metadados comuns às respostas públicas;
- projeção pública de endereço, bairro, textos originais censurados e motivo de rejeição, preservada.

`roundCoordinates` não é um endpoint nem uma autorização: nenhum parâmetro HTTP decide seu argumento de precisão. A opção 4 não é fornecida por nenhum caminho público atual. A aplicação da política continua somente na leitura/serialização, nunca na gravação.

## Fluxo e superfícies auditadas

| Etapa/superfície | Comportamento |
| --- | --- |
| Captura/formulário/rascunho | Mantém a implementação anterior de GPS atual, precisão estimada, cancelamento, confirmação de associação e persistência de rascunhos. |
| Criação e correção | `ReportSubmissionService`/`DenunciaService` e repositório preservam coordenadas originais; tipos continuam `DECIMAL(10,7)`. Sem alteração nesta tarefa. |
| Listas públicas `/denuncia`, paginação, `/denuncia/filter`, `/denuncia/public/user/:id` | `publicResults` → `publicReport` → `publicLocation`. Somente aprovadas e coordenadas da política central. |
| Detalhes `/denuncia/:id` | Autor ou `moderation.view` conserva a resposta privada original; demais usuários e visitantes recebem a projeção pública. Não houve alteração das condições de autorização. |
| Listagem por autor e moderação | `/denuncia/user/:id` exige autoria ou `moderation.view`; `/denuncia/moderacao` exige moderação. As restrições permanecem. |
| `/community` | Pontos mínimos aprovados passam por `publicLocation`; metadados saem da constante central. Não há endereço/bairro, dados privados nem aumento de precisão por autenticação. |
| Board público e pontos individuais | `publicReport` para registros/ponteiros; mesma política da listagem e dos detalhes públicos. |
| Mapa de calor público | Agora agrega diretamente na grade de duas casas da política central, mantendo mínimo de 3 denúncias por célula. Antes agregava com três casas, mais fino que os pontos individuais. Não há coordenadas originais em células. |
| Mapa e pontos analíticos | Regras anteriores preservadas, incluindo agregação analítica de três casas e acesso autenticado com `dashboard.full.view`. |
| Indicadores | Contagens agregadas e proteções de rótulos/bairros permanecem. Filtros públicos de endereço continuam recusando números/curingas. |
| Exportações | Permissões de dashboard completo/exportação permanecem exigidas. A projeção do repositório de exportação não contém latitude/longitude. |
| Compartilhamentos | Serviço/repositório retornam registros sociais e links para a denúncia, não coordenadas originais; consulta posterior passa pelas mesmas autorizações de detalhes. Não alterados. |
| Histórico e erros | Não adicionados campos geográficos. Denúncias privadas continuam com 404 nos acessos sem autorização; respostas de erro não recebem coordenadas. |
| Mobile externo | `externalMaps.ts` prioriza exatamente o par disponibilizado pela API; endereço autorizado é fallback. Não consulta GPS do visualizador nem tenta reconstruir posição privada. |
| Web | Leaflet/mapas existentes mantidos. Detalhes usam os valores da API para marcador e rótulo público, sem forçar novo arredondamento a duas casas. Coordenadas zero passam a ser aceitas; valores inválidos não produzem mapa. Não há geocodificação reversa das respostas públicas aproximadas. |

## Antes/depois e exemplos sintéticos

Coordenadas armazenadas de exemplo: `-23.6123456, -46.9876543`.

| Contexto | Antes | Depois |
| --- | --- | --- |
| Autor/moderação autorizada | Originais | Originais, sem alteração das regras |
| Detalhes/listagem pública indeterminada | `-23.61, -46.99` | Mesmo par; metadado `locationPrecision: 2` explícito |
| Comunidade/pontos do board | Duas casas, com regras/metadados repetidos | Mesma decisão central e mesmos metadados |
| Heatmap público | Grade de três casas, mínimo 3 registros | Grade de duas casas, mínimo 3 registros |
| Aritmética para futura elegibilidade confiável | Não centralizada para quatro casas | `-23.6123, -46.9877`, disponível apenas como função interna; **não habilitada para denúncias atuais** |
| `(0, 0)` | Aceito no backend; detalhes Web descartavam zeros | Aceito também no marcador dos detalhes Web |
| Par incompleto, ausente ou inválido | Proteção básica | Ambos os valores públicos ficam nulos; booleanos, hexadecimais e coerções indevidas são rejeitados pela projeção |

Casas decimais representam resolução numérica, não precisão efetiva do GPS nem garantia de anonimato. Não se deve apresentar nem mesmo quatro casas como posição exata.

## Impactos e inventário desta tarefa

Arquivos de implementação modificados:

- `backend/utils/publicGeography.js`;
- `backend/services/CommunityService.js`;
- `backend/services/BoardService.js`;
- `mobile/src/services/reportService.ts` — tipagem do metadado de precisão;
- `mobile/src/services/communityService.ts` — validação do contrato declarado pela API, compatível com representações de duas/quatro casas e respostas antigas; não escolhe categorias ou autoriza locais;
- `mobile/src/components/LocationCard.tsx` — aviso “Localização aproximada do problema urbano.”;
- `frontend/src/pages/DetalheDenuncia.jsx` — coordenadas válidas incluindo zero e rótulo que preserva o valor público recebido.

Testes modificados:

- `backend/tests/unit/public-geography.test.js`;
- `backend/tests/integration/boards.routes.test.js`;
- `mobile/tests/communityService.test.ts`;
- `mobile/tests/LocationCard.test.tsx`;
- `frontend/tests/unit/PublicGeography.test.jsx`.

Arquivos adicionados: `backend/tests/integration/public-geography-policy.test.js` e este relatório. A documentação mobile recebeu um link para esta política complementar.

Nenhuma dependência, arquivo de mapa nativo, chave Google Maps, migration, campo persistido, autenticação, worker/outbox de push, configuração de Firebase, Azure Blob ou Azure Queue foi alterado. O mapa interno mobile continua removido. Não foi feito build remoto, push, publicação ou deploy. A árvore estava limpa no início; a entrega anterior permanece preservada no commit `3fc22fec`.

## Segurança e testes

A suíte unitária cobre todas as categorias reais, categorias desconhecidas, texto que alega local público e flags que tentam escolher precisão adicional; tudo permanece conservador. Cobre ainda strings decimais, negativos, zero, par incompleto, ausentes, limites, não finitos, tipos indevidos, preservação da fonte e operação matemática de quatro casas.

A nova integração verifica autor, moderador autorizado, visitante, usuário comum, tentativas por parâmetros HTTP, listagens, detalhes, comunidade, mapa público/heatmap, bloqueio da listagem privada, moderação e exportação. O banco isolado mantém os valores originais após as consultas. Os testes Web cobrem marcadores, permissões, aviso de aproximação e ausência de reverse geocoding público; o mobile testa as URLs com coordenadas originais/autorizadas, duas e quatro casas sintéticas, fallback e indisponibilidade.

Resultados executados:

- Backend direcionado: **9 suítes, 83 testes aprovados** — privacidade pública, geolocalização, serviços/rotas de comunidade, boards/heatmap, acesso e integridade.
- Web direcionado: **5 suítes, 32 testes aprovados** — `PublicGeography`, `BoardMap`, `PrivateRoute`, `ReportBoard`, `accessControl`.
- Mobile: `npm run check` aprovado — TypeScript sem erros, 6 testes de configuração e **33 suítes/235 testes Jest aprovados**. Os 2 testes de rede real permanecem ignorados por padrão e não são contados como aprovados.
- Exportação: `npm run export -- --output-dir .expo/public-geography-export` aprovado para Android e iOS, 1121/1124 módulos e aproximadamente 2,7 MB por bundle Hermes. Não foi gerado APK nem iniciado build remoto.
- `git diff --check` aprovado. Sem alterações em dependências, notificações, banco/migrations ou infraestrutura.

Os testes de persistência do backend usam SQLite isolado em memória. Nesta tarefa não foi executada escrita em PostgreSQL de produção nem nova auditoria física do GPS. A confirmação anterior do esquema PostgreSQL `DECIMAL(10,7)` permanece válida como evidência da tarefa anterior; o modelo e as migrations não foram alterados.

## Pendências e parecer técnico

Para habilitar quatro casas em denúncias reais, é necessária uma decisão de produto/dados sobre uma fonte confiável de classificação de espaço público. Uma possibilidade a avaliar separadamente é uma validação geográfica específica pela moderação, registrada e auditável, com comportamento conservador para registros existentes e revalidação após mudanças de coordenadas. Essa proposta não foi implementada nem autorizada implicitamente como novo campo nesta tarefa.

O critério “denúncias públicas elegíveis utilizarem quatro casas” está **pendente**, pois o modelo não permite demonstrar elegibilidade. Nenhuma categoria foi presumida segura. A centralização, consistência e reforço de privacidade foram implementados, mas a política de quatro casas **não está integralmente concluída**. Testes automatizados não substituem aceite de produto, classificação confiável nem validação operacional após deploy autorizado. Não é necessário novo APK por estas alterações; API e bundle precisam ser atualizados somente em publicação futura autorizada.

Mensagem de commit sugerida: `fix(geolocation): refine public coordinate precision while preserving privacy`.
