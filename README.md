# Reporta Cotia

Plataforma acadêmica web e mobile para registrar problemas urbanos de Cotia, acompanhar sua análise e dar visibilidade às ocorrências aprovadas. Reúne cidadãos, moderação e análise de indicadores em uma API compartilhada, com histórico das decisões e proteção da localização pública.

**Autores:** Guilherme Bispo e Marcos Palacio.

## Aplicações e documentação

- [Frontend publicado na Vercel](https://reporta-cotia.vercel.app/)
- [Backend no Azure App Service](https://reporta-cotia-api-d4bgdeemd6gcgada.brazilsouth-01.azurewebsites.net/)
- [Swagger/OpenAPI](https://reporta-cotia-api-d4bgdeemd6gcgada.brazilsouth-01.azurewebsites.net/api-docs/)
- [Guia mobile](mobile/README.md) e [guia Web](frontend/README.md)
- [Arquitetura](docs/ARQUITETURA.md) · [Infraestrutura](docs/INFRAESTRUTURA.md) · [Segurança](docs/SEGURANCA.md) · [Testes](docs/TESTES.md) · [Deploy e recuperação](docs/DEPLOY.md)

Os endereços são os ambientes informados pelo responsável. Sua disponibilidade não foi consultada nesta revisão documental. O aplicativo mobile é instalado no dispositivo a partir do build EAS; compartilha a API Azure com a Web.

## Objetivos e funcionalidades

- Registrar denúncias com categoria, endereço, coordenadas opcionais e até quatro imagens; corrigir e excluir registros próprios quando permitido.
- Consultar ocorrências aprovadas, filtros, detalhes, comunidade e indicadores; acompanhar privadamente denúncias pendentes/rejeitadas e seus motivos.
- Comentar, responder, curtir e compartilhar, com autoria e regras de publicação verificadas pelo backend.
- Moderar, rejeitar, aprovar, reabrir e acompanhar resolução/setor, mantendo histórico transacional.
- Oferecer boards pessoal, comunitário e analítico; a Web disponibiliza moderação, administração, exportação XLSX e auditorias conforme permissão.
- No mobile: rascunhos locais, câmera/galeria, GPS em uso, compartilhamento nativo e notificações de atualização. Não há painel administrativo mobile; o mapa interativo fica na Web e o app oferece abertura externa.
- Proteger imagens no Blob e generalizar dados geográficos públicos. Autorização persistente push é independente da expiração natural da sessão, sem conceder acesso autenticado à API.

## Perfis

| Papel | Responsabilidade |
| --- | --- |
| `CITIZEN` | Publicações próprias, interações e indicadores permitidos |
| `MODERATOR` | Fila de moderação, decisões, censura, resolução e histórico autorizado |
| `ANALYST` | Análise completa e exportação conforme permissões |
| `ADMIN` | Gestão de usuários/papéis, auditorias e demais funções autorizadas |

Papéis são cumulativos e permissões são consultadas no banco. A interface não substitui autorização no servidor. Exclusão de conta preserva denúncias aprovadas sem autoria; denúncias aprovadas não são apagadas pelo autor.

## Tecnologias e arquitetura

Web: React 19, React Router, Axios, Leaflet/OpenStreetMap. Mobile: React Native, Expo SDK 57, TypeScript, React Navigation e SecureStore. Backend: Node.js, Express 5, Sequelize 6, PostgreSQL, JWT, bcrypt, Multer, Sharp, Swagger e SDKs Azure. Testes: Jest, Supertest e Testing Library. Versões exatas e comandos estão nos `package.json`/lockfiles de cada pacote.

Web na Vercel usa proxy `/api`; mobile conecta diretamente por HTTPS. API no App Service usa Neon com TLS, Blob privado e Transactional Outbox. Os três WebJobs publicam/consomem Queue e entregam push via Expo/FCM v1. EAS compila o mobile e GitHub Actions valida/publica o backend Linux. [Diagrama e fluxos](docs/ARQUITETURA.md).

```text
Reporta_Cotia/
├── backend/       API, models, migrations, adaptadores, scripts e WebJobs
├── frontend/      aplicação Web React e proxy Vercel
├── mobile/        aplicativo React Native/Expo
├── docs/          documentação oficial e contratos especializados
└── .github/       workflows e validadores do artefato
```

## Execução local

Requisitos: Node.js 24 LTS e npm, PostgreSQL local compatível com o CI PostgreSQL 18 e Git. Android Studio/SDK/adb são necessários para emulador/build nativo local, não para instalar um APK já gerado no celular. Cada pacote tem instalação independente:

```sh
npm ci --prefix backend
npm ci --prefix frontend
npm ci --prefix mobile
```

Copie [backend/.env.example](backend/.env.example) para `backend/.env`. Configure banco **local**, senha e `JWT_SECRET` aleatório privado; mantenha `DB_SYNC=false`, `DB_SYNC_ALTER=false`, Queue/push desligados e `IMAGE_STORAGE_PROVIDER=local` para começar sem serviços externos. O exemplo usa porta 8081, Web em 3000 e banco de loopback. Não use credenciais/URLs de produção para desenvolvimento ou testes.

Em um banco local novo destinado ao projeto, revisar e aplicar migrations com `npm run db:migrate` na pasta `backend`. Banco restaurado/existente exige conferir histórico primeiro; não executar seed ou sync como correção automática. `npm run seed` é opcional para demonstração em desenvolvimento autorizado, nunca no banco publicado.

Em `frontend/.env.local`, configurar `REACT_APP_API_URL=http://localhost:8081`. Para mobile, configurar `API_BASE_URL=http://IP_DO_COMPUTADOR:8081` e `API_TIMEOUT_MS=15000` em `mobile/.env.development.local`, conforme [acesso pelo aparelho](mobile/README.md). Esses endereços são exemplos locais, não as URLs de produção.

Em terminais separados:

```sh
npm start --prefix backend
npm start --prefix frontend
npm run start:dev-client --prefix mobile
```

Web local: `http://localhost:3000`; API/saúde: `http://localhost:8081/`; Swagger: `http://localhost:8081/api-docs/`. Para fluxos compatíveis com Expo Go, usar `npm run start:lan` em `mobile`; push remoto requer development build/APK com Firebase correspondente.

## Testes e manutenção

```sh
npm test --prefix backend -- --runInBand
npm test --prefix frontend -- --watchAll=false --runInBand
npm run check --prefix mobile
```

[TESTES.md](docs/TESTES.md) distingue evidências históricas, testes isolados e homologação física pendente. Esta revisão não executa builds nem publica recursos. O APK com push persistente informado em compilação ainda precisa da validação física específica; a limpeza documental não exige outro build/deploy.

Operação especializada: [boards](docs/boards/README.md), [indicadores](docs/analytics/catalogo.md), [carga analítica](docs/analytics/operacao.md), [política geográfica](docs/geography/README.md) e [migração de imagens legadas](docs/legacy-images/README.md). Cloudinary não é requisito da arquitetura atual; sua compatibilidade é apenas legada. O envio real de redefinição de senha usa Resend configurado no backend, não no cliente.
