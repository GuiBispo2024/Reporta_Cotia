# Contratos dos boards

O board acompanha as denúncias; mudanças de status continuam nos fluxos de moderação autorizados. Este guia descreve contratos implementados na branch `mrcatt`.

Consulte o [catálogo](../analytics/catalogo.md) e a [operação analítica](../analytics/operacao.md) para fontes e horários: o resumo/categorias públicos são operacionais; séries/métricas usam a carga. Cartões, mapas, exportação e operação da moderação consultam dados atuais.

## API

`GET /community` é uma leitura anônima mínima de aprovadas atuais, com indicadores/categorias e até 500 pontos autorizados. O router `/boards` é autenticado. No board público e em `/boards/public/indicators`, resumo e categorias usam dados operacionais aprovados atuais (`summarySource=live`, `summaryGeneratedAt`); séries e demais distribuições permanecem na carga analítica. A [política geográfica](../geography/README.md) rege coordenadas e endereços das projeções públicas, sem modificar originais no banco.

- `GET /boards/mine`: requer sessão; consulta apenas denúncias do usuário autenticado.
- `GET /boards/public`: requer `dashboard.public.view`; apresenta somente denúncias aprovadas e indicadores comunitários por categoria, setor, bairro e localização.
- `GET /boards/analytics`: requer `dashboard.full.view`; consulta todas as denúncias e distribuições por categoria, setor e bairro.
- `GET /boards/public/heatmap`: requer `dashboard.public.view`; retorna somente células geográficas agregadas de denúncias aprovadas.
- `GET /boards/analytics/heatmap`: requer `dashboard.full.view`; retorna células agregadas do recorte analítico, incluindo estados privados sem expor registros individuais.
- `GET /boards/public/map-points`: requer `dashboard.public.view`; carrega sob demanda até 500 denúncias aprovadas com coordenadas e dados públicos para abertura dos detalhes.
- `GET /boards/analytics/map-points`: requer `dashboard.full.view`; carrega sob demanda até 500 denúncias autorizadas do recorte analítico para abertura dos detalhes no próprio board.
- `GET /boards/analytics/export`: requer `dashboard.full.view` e `dashboard.export`; exporta em XLSX os registros do recorte analítico, respeitando categoria, setor, bairro e período.
- `GET /boards/analytics/export-history`: requer `dashboard.audit.view`; consulta a auditoria paginada das exportações, ordenada por data mais recente ou mais antiga.

Parâmetros opcionais: `categoria`, `setorResponsavel`, `bairro`, `dataInicio`, `dataFim`, `column`, `page` (a partir de 1) e `limit` (1–50, padrão 8). As datas usam o formato `AAAA-MM-DD`, são inclusivas e filtram pela data de cadastro da denúncia. A paginação é independente por coluna. Sem `column`, todas as colunas são retornadas; com `column`, apenas a coluna solicitada é carregada. Os indicadores sempre consideram o conjunto filtrado completo.

Colunas: `pendente` (em moderação), `aberta`, `em_andamento`, `resolvida` e `rejeitada`. As três colunas de andamento incluem somente denúncias aprovadas. A taxa de resolução divide as resolvidas pelas aprovadas, sem incluir pendentes e rejeitadas.

Os cartões incluem título, descrição, localização, bairro, categoria, setor, estados, datas e motivo da rejeição. Denúncias antigas sem bairro permanecem disponíveis nos cartões, mas não entram na distribuição analítica por bairro. Textos originais de censura, credenciais e dados pessoais do autor não são retornados. O ID de usuário informado na URL não altera o escopo pessoal. Os novos endpoints de indicadores não retornam esses cartões ou endereços.

As respostas principais dos boards não incluem coordenadas. Os dados geográficos são fornecidos exclusivamente pelos endpoints de mapa de calor, já agrupados em células com no mínimo três denúncias e sem identificadores, títulos ou endereços.

As mesmas visões incluem `metrics`, com o tempo médio em horas até a primeira decisão de moderação e entre a aprovação e a resolução. Cada média informa também o tamanho da amostra e considera somente denúncias com o histórico necessário para o cálculo. Os filtros ativos são respeitados.

Somente o board analítico inclui `moderation`, com denúncias pendentes, aprovadas e rejeitadas, total de denúncias e comentários atualmente censurados e os cinco principais motivos de rejeição. Esses indicadores respeitam todos os filtros ativos e não expõem o conteúdo original censurado.

Quando `dataInicio` e `dataFim` são informadas no board analítico, a resposta inclui `comparison`. O período selecionado é comparado automaticamente com o intervalo imediatamente anterior de mesma duração. A comparação mantém os filtros de categoria, setor e bairro e apresenta variações de volume, aprovações, resoluções, rejeições e taxa de resolução.

O campo `trend` apresenta a quantidade mensal de denúncias nos últimos 12 meses que possuem registros no recorte consultado. No board analítico, `categoryTrend` distribui esses mesmos meses por categoria, incluindo totais e zeros para meses sem registros. A interface combina essa evolução com gráficos de situação, categorias mais recorrentes e bairros com mais denúncias.

Cada resposta inclui `generatedAt`, a hora da resposta. Nos boards comunitário e analítico, a interface mostra `lastUpdatedAt`, que corresponde à última carga concluída e não muda ao recarregar a página. Antes da primeira carga, `status=not_processed` e a interface informa que os indicadores aguardam processamento. O board pessoal mantém a data de consulta operacional.

## Fontes e privacidade

O resumo e categorias públicos usam aprovadas atuais (`summarySource=live`); séries e métricas mantêm a carga analítica. A visão analítica usa indicadores persistidos e cartões operacionais. Consulte o [catálogo](../analytics/catalogo.md), a [operação da carga](../analytics/operacao.md) e a [política geográfica](../geography/README.md) para diferenças de recorte, tempo e precisão. `GET /community` é uma consulta anônima distinta dos boards autenticados.

## Interface

- `/meu-board`: board pessoal, também acessível em “Minhas denúncias” e na aba “Boards” do navbar.
- `/boards/comunidade`: visão das denúncias aprovadas para cidadãos, com filtros e distribuições por categoria, setor, bairro e localização.
- `/boards/analitico`: destino da aba “Boards” para analistas e demais contas com `dashboard.full.view`. A visão analítica também oferece acesso ao board pessoal.
- O board analítico apresenta uma seção operacional da moderação com volumes de decisões, conteúdos censurados e principais motivos de rejeição. Essa seção não é enviada pelo endpoint público.
- Ao informar as duas datas, o board analítico mostra o período atual ao lado do período anterior equivalente. Quando o período anterior não possui registros, a variação percentual é apresentada como “Sem base anterior”.
- A evolução por categoria apresenta até 12 meses em uma tabela responsiva, permitindo identificar aumento, redução ou ausência de denúncias em cada categoria.
- Detalhes em janela navegável por teclado; no board analítico, registros privados são consultados nessa janela. O link público é oferecido somente para denúncias aprovadas.
- Filtros por categoria, setor, bairro e período, contagens por situação e distribuições por categoria, setor, bairro e localização. Cada coluna tem “Carregar mais” e informa quantos registros estão visíveis.
- A aba “Boards” leva cidadãos ao board comunitário e contas com `dashboard.full.view` ao board analítico.
- Contas com `dashboard.export` podem baixar uma planilha XLSX do board analítico. O arquivo utiliza os filtros aplicados, inclui o bairro, preserva acentos, dimensiona as colunas, fixa o cabeçalho, oferece autofiltro e apresenta datas no horário de Cotia. Campos privados de revisão de censura não são incluídos.
- Cada planilha gerada com sucesso registra na auditoria o usuário responsável, o formato XLSX, os filtros utilizados, a quantidade de registros e a data. O arquivo e seu conteúdo não são armazenados no histórico.
- A permissão `dashboard.audit.view` é atribuída por padrão somente ao perfil `ADMIN`. Analistas mantêm as permissões de visualizar e exportar o board, mas não consultam a auditoria global.
- `/administracao/historico-exportacoes`: tela administrativa responsiva para consultar responsável, filtros, quantidade, formato e data de cada exportação. O acesso aparece no cabeçalho do board analítico somente com `dashboard.audit.view`.
- As visões comunitária e analítica permitem alternar entre mapa de calor, pontos agrupados e denúncias individuais sobre a base cartográfica do OpenStreetMap. As duas primeiras recebem somente células aproximadas e contagens. Os dados individuais são consultados sob demanda ao escolher “Denúncias”; no mapa público, somente registros aprovados são retornados.
- Na visualização “Denúncias”, cada marcador apresenta a situação por cor e abre no próprio board o mesmo modal de detalhes disponível nos cartões. O endpoint limita o resultado aos 500 registros mais recentes e orienta o uso dos filtros quando houver mais pontos.
- O mapa possui controles de zoom em português, navegação por teclado, instrução acessível, reajuste ao redimensionar a tela e animações reduzidas conforme a preferência do sistema. Em telas pequenas, legenda, resumo e mapa são reorganizados sem rolagem horizontal.
- No celular e com texto ampliado, as colunas são empilhadas. Os boards usam os temas e recursos globais de acessibilidade.

Os boards não permitem arraste de cartões nem edição de status. Resolução e moderação usam seus fluxos autorizados próprios. Resultados de testes e homologação são documentados separadamente em [TESTES.md](../TESTES.md).
