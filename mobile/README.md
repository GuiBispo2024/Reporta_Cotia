# Reporta Cotia Mobile

Aplicativo React Native/Expo SDK 57 com TypeScript, integrado à mesma API da Web. A API fica no Azure; o binário Android é gerado/distribuído por EAS e executado no aparelho. [Visão geral](../README.md), [segurança](../docs/SEGURANCA.md) e [testes](../docs/TESTES.md).

## Estrutura e funcionalidades

`App.tsx` organiza providers; `src/navigation` contém stacks/abas; `screens` e `components` apresentam a interface; `context` controla sessão/push; `services` valida contratos HTTP/armazenamento; `config` e `utils` resolvem ambiente/erros; `theme` e `assets` compartilham a identidade visual Web. Não alterar manualmente arquivos gerados de ícones sem conferir sua fonte.

Disponíveis: cadastro/login/recuperação de senha, perfil/avatar/segurança da conta, feed e filtros, comunidade, detalhes/histórico, envio com até quatro fotos, rascunhos, GPS opcional, comentários/respostas, curtidas, compartilhamento e Minhas denúncias com indicadores pessoais. Exclusão de denúncias usa o endpoint da API, confirmação e atualização da lista; aprovadas não são excluídas pelo autor. Conta excluída preserva aprovadas sem autoria. Administração, moderação, dashboards completos e exportações ficam na Web.

As abas são Início, Comunidade, Denunciar, Minhas e Conta, conforme autenticação; Denunciar pode encaminhar ao login. O app não possui mapa nativo interno: apresenta pontos autorizados e abertura em mapa externo. Compartilhamento Android exige confirmação do usuário para registrar a intenção; isso não comprova entrega ao destinatário.

## Preparar desenvolvimento

Node 24 LTS/npm e `npm ci` nesta pasta. Para usar a API local, criar `.env.development.local` (ignorado):

```dotenv
API_BASE_URL=http://IP_DO_COMPUTADOR:8081
API_TIMEOUT_MS=15000
```

Substituir o IP e a porta pelos do backend. Aparelho e computador devem estar na mesma rede, com API acessível e firewall liberado na rede privada. `localhost` no celular aponta para o próprio celular; Android Emulator recebe tradução de loopback para `10.0.2.2` pelo código. Metro usa porta 8082 nos scripts LAN.

```sh
npm run start:dev-client
```

Usar o development build instalado para Fast Refresh. Para funções compatíveis com Expo Go SDK 57: `npm run start:lan`. O QR do Metro abre o JavaScript no cliente; não instala o APK. Push remoto não funciona no Expo Go. APK staging/production é independente do Metro. Mudança de configuração/módulo nativo exige binário compatível; esta tarefa documental não altera módulos/configuração.

Se houver timeout, conferir separadamente saúde da API no navegador do aparelho, URL embutida, Wi-Fi/firewall e se o QR corresponde ao cliente instalado. O erro `adb ENOENT` afeta instalação automática no emulador; um APK pronto pode ser instalado manualmente no Android físico.

## Ambientes e perfis

Precedência em `config/environment.cjs`: processo/EAS > `.env.<APP_ENV>.local` > `.env.<APP_ENV>`. `APP_ENV` seleciona ambiente e não deve ser substituído por `NODE_ENV`. Os scripts do projeto usam `EXPO_NO_DOTENV=1`; não misturar carregadores de ambiente. Staging/production exigem HTTPS e recusam credenciais/query/fragmento na URL.

| Perfil EAS | Ambiente EAS | APP_ENV | Artefato/identificação Android |
| --- | --- | --- | --- |
| `development` | `development` | `development` | Dev client interno; `br.com.reportacotia.app.development` |
| `staging` | `preview` | `staging` | APK interno; `br.com.reportacotia.app.staging` |
| `production` | `production` | `production` | AAB; `br.com.reportacotia.app` |

`development-simulator` estende development para simulador iOS. Nome principal é Reporta Cotia, com sufixos para teste. O ícone usa a logo Web original, amarelo `#e6b84a` e foreground adaptativo com transparência; geração determinística está em `scripts/generate-app-icons.cjs`. `npm run assets:sync` sincroniza marca/ilustrações/Bootstrap Icons; preservar [licença MIT dos ícones](assets/brand/BOOTSTRAP-ICONS-LICENSE.txt).

Os `.env` versionados contêm configurações públicas, não credenciais. `mobile/.env.production` ainda contém um destino legado; não o tratar como endereço publicado atual. O destino vigente da API é `https://reporta-cotia-api-d4bgdeemd6gcgada.brazilsouth-01.azurewebsites.net`. Configurar/verificar `API_BASE_URL` e `API_TIMEOUT_MS` no processo/EAS apropriado antes de um build autorizado. Staging não inventa backend separado; apontar para produção exige decisão explícita do responsável.

Para inspecionar configuração local, sem compilar nem enviar build:

```sh
npm run config
npm run expo:env -- staging config --type public
```

A segunda chamada exige variáveis válidas de staging. `extra` é público: inclui ambiente/API, project ID EAS e, se configurado, `PUBLIC_WEB_URL`. Nunca incluir tokens de usuário, senhas ou credenciais de servidor.

## Sessão, imagens e geolocalização

Access token/perfil ficam em memória; refresh token e prazos ficam no SecureStore. Access dura 5 minutos; inatividade de 15 minutos e limite de 8 horas são impostos no servidor. Expiração natural devolve o acesso a visitante, sem remover consentimento push persistente. Troca de conta e logout explícito seguem o fluxo de revogação. A API continua exigindo autenticação para conteúdo privado, inclusive ao abrir uma notificação.

Fotos de câmera/galeria são preparadas no cliente e revalidadas pela API. Imagens privadas gerenciadas usam a origem da API confiável e credencial atual; URLs externas não recebem o JWT. Rascunhos e tentativas de envio preservam o formulário; confirmação só ocorre após resposta válida e comprovante idempotente.

GPS é solicitado apenas no formulário e enquanto em uso, sem rastreamento em segundo plano. Captura atual tem limite de 15 s e alvo estimado de 30 m; consulta reversa limita-se a 5 s e não sobrescreve endereço digitado. Preenchimento manual continua disponível. A precisão estimada não garante exatidão. Consultar feed/comunidade não solicita localização do leitor.

O cliente respeita `locationPrecision`/`locationApproximate` da API: duas casas como proteção padrão e quatro somente com verificação moderada válida. Não reconstrói coordenadas privadas ou geocodifica novamente um ponto público. [Política detalhada](../docs/geography/README.md).

## Push, Firebase e EAS

Ativação exige gesto explícito, permissões, canal Android, token nativo FCM/Expo e registro autenticado. Etapas têm timeouts, recuperação de `busy` e logs sanitizados, sem tokens completos. A autorização persistente usa a instalação, versão de credenciais e capacidade restrita à revogação no SecureStore. Expiração natural não chama logout/desativação; revogações explícitas e de segurança continuam efetivas. Logout offline retém retirada pendente e bloqueia troca de conta sem confirmação.

`PUSH_DELIVERY_ENABLED` é flag backend do worker: não bloqueia preferências ou cadastro do aparelho. Tokens/consentimento válidos não provam entrega enquanto o worker estiver desligado. Os quatro eventos são aprovação, rejeição, andamento e resolução. Payload é genérico; o ID do evento é resolvido pela API após login, sem acesso direto a dados privados pelo push.

`GOOGLE_SERVICES_JSON` no ambiente EAS deve ser um arquivo Android compatível com o package. O build Android remoto não development valida sua presença e recusa service account/chave privada. A credencial FCM v1 é cadastrada na configuração de push do EAS, separadamente; não entra no app nem no backend. Preservar `EXPO_PROJECT_ID`, projeto Firebase e pacotes existentes. Não versionar esses arquivos locais.

O APK anterior não implementa essa separação e ainda revoga na expiração. É necessário o APK atualizado e nova ativação explícita; não há promoção silenciosa de vínculos legados. O APK informado como em compilação ainda depende de [homologação física](../docs/TESTES.md). Não gerar outro build para esta consolidação documental.

Comandos de referência para uma futura compilação autorizada (não executados):

```sh
npx eas-cli build --platform android --profile development
npx eas-cli build --platform android --profile staging
npx eas-cli build --platform android --profile production
```

## Validação e limitações

`npm run check` reúne TypeScript, testes de ambiente/Firebase e Jest. `npx expo-doctor` valida compatibilidade; `npm run export` produz bundles, não prova instalação/recebimento físico. `npm run smoke:api` faz leituras reais e exige revisar/autorizar o destino. Resultados e roteiro Android estão em [TESTES.md](../docs/TESTES.md).

Dependências externas, rede, permissões do Android e configurações do build afetam GPS, câmera e push. Os testes com mocks não certificam layout físico, acessibilidade ou funcionamento em fabricantes diferentes. Não há garantias de entrega/leitura exatamente uma vez, limpeza integral de objetos órfãos ou revogação de uma mensagem já aceita pelo provedor.
