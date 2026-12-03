# Reporta Cotia Web

Aplicação React 19 com React Router, Axios e Leaflet. [Aplicação publicada](https://reporta-cotia.vercel.app/), [guia principal](../README.md), [arquitetura](../docs/ARQUITETURA.md) e [testes](../docs/TESTES.md).

## Desenvolvimento

Usar Node 24 LTS e npm. Instalar com `npm ci` nesta pasta. Criar `.env.local` com `REACT_APP_API_URL=http://localhost:8081`, apontando para um backend local configurado separadamente. Executar `npm start`; a interface abre em `http://localhost:3000`. `npm test -- --watchAll=false --runInBand` executa os testes e `npm run build` gera `build/`.

Em produção, o cliente usa `/api`. [vercel.json](vercel.json) encaminha para a API Azure e faz fallback para a SPA. O proxy de mesma origem permite o cookie de refresh; não usar URLs diretas de outro site para contornar esse fluxo. `REACT_APP_*` entra no bundle público e não deve conter segredos. [Deploy](../docs/DEPLOY.md) documenta Vercel, CORS e validação pós-publicação.

## Funcionalidades e acesso

Feed público, filtros, detalhes, interações, criação/edição/exclusão permitida, conta/avatar e recuperação de senha. Moderação, resolução, verificação geográfica, histórico, gestão de papéis e auditorias exigem as permissões da API. Os [boards](../docs/boards/README.md) reúnem visão pessoal/comunitária/analítica e exportações; consultar também o [catálogo de indicadores](../docs/analytics/catalogo.md).

Access JWT/perfil ficam em memória; refresh usa cookie HttpOnly. A sessão expira por inatividade/limite absoluto e não deve ser prolongada por consultas automáticas. Papéis exibidos no cliente não substituem autorização no backend. Imagens privadas são obtidas pela API confiável e URLs temporárias em memória são revogadas ao trocar sessão/desmontar.

## Interface e identidade

Menu recolhível, navegação inferior no celular, áreas seguras e controles de toque mantêm a mesma solução responsiva. Mapa interativo é da Web, com pontos públicos autorizados; a [política geográfica](../docs/geography/README.md) diferencia aproximação e verificação moderada. A logo original é [reporta-cotia-logo.svg](public/reporta-cotia-logo.svg); não redesenhar nem distorcer ao derivar assets mobile.

Manifest e ícones permitem identificação no navegador, mas não oferecem funcionamento offline ou push Web. Para homologação, conferir fonte ampliada, teclado, foco, contraste, navegação por gestos e cliques duplicados, além de login, cookie/proxy e autorização de imagens. Testes automatizados e build não são aprovação visual ou física. Esta revisão documental não executou nova homologação.
