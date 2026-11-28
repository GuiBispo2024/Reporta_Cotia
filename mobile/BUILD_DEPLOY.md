# Build e distribuição do Reporta Cotia Mobile

O app usa Expo SDK 58, React Native, Expo Router e EAS Build. AndroidManifest.xml, Info.plist e Gradle são gerados pelo prebuild com base em app.json, app.config.js e plugins Expo; não edite os arquivos nativos gerados diretamente.

## Ambientes

- Homologação: perfis staging/preview, IDs Android/iOS com sufixo .staging e canal staging/preview. Gera APK para distribuição interna e build iOS ad hoc. A URL da API é obrigatória no ambiente EAS preview.
- Produção: IDs br.com.reportacotia.app, canal production e API https://reporta-cotia.onrender.com. Gera AAB para Play Store e build para App Store Connect.
- Ícones e splash ficam em assets/ dentro do projeto Expo para que o EAS os inclua.

## Configuração inicial

1. Instale Node.js, npm e EAS CLI (npm install --global eas-cli).
2. No diretório mobile, execute npm install, eas login e eas init.
3. Disponibilize o UUID do EAS como EAS_PROJECT_ID localmente e no ambiente de build. Ele é necessário para tokens Expo Push.
4. Para push Android standalone, configure GOOGLE_SERVICES_JSON com o caminho ao google-services.json do Firebase, configure credenciais FCM v1 no EAS e não comite esse arquivo. Use um app Firebase para cada package Android. Para iOS, configure a chave APNs no EAS Credentials para os App IDs de cada ambiente.
5. Cadastre o endereço real da API de homologação como `EXPO_PUBLIC_API_URL` no ambiente EAS `preview`. Os perfis staging/preview não têm uma URL fictícia embutida e falham se a variável estiver ausente.

Push usa Expo Push Service, dispositivo físico e credenciais válidas. O token Expo é guardado no SecureStore e registrado em `PUT /users/push-subscriptions`; as preferências são sincronizadas em `PATCH /users/push-subscriptions/preferences`. Alterações de moderação e andamento enviam push aos dispositivos com a categoria correspondente habilitada. Execute `npm run db:migrate` no backend antes de publicar.

## Gerar builds

    cd mobile
    npm install
    eas build:configure
    eas build --platform android --profile staging
    eas build --platform ios --profile staging
    eas build --platform all --profile production

O APK staging serve para distribuição interna. O AAB de produção é o artefato Android para a loja. Build iOS interno requer dispositivo registrado e perfil válido; build de produção requer certificado e perfil App Store. EAS pode solicitar credenciais no primeiro build.

## Enviar às lojas

1. Crie os apps no Play Console e App Store Connect com os identificadores de produção.
2. Configure credenciais Play Console no EAS e execute eas submit --platform android --profile production. O perfil usa a faixa internal.
3. Associe App Store Connect, informe o ID numérico do app se solicitado e execute eas submit --platform ios --profile production.
4. Revise política de privacidade, classificação indicativa, capturas de tela e declarações de privacidade/permissões antes da revisão das lojas.

## Variáveis e credenciais manuais

- EXPO_PUBLIC_API_URL: URL real da API no ambiente EAS `preview` para staging/preview; produção usa a URL pública de produção.
- EAS_PROJECT_ID: UUID retornado por eas init.
- GOOGLE_SERVICES_JSON (se usado), credenciais Firebase FCM v1 e chave APNs: notificações push em builds de loja.
- Certificados de assinatura e contas Play Console/App Store Connect: builds e submissão.
- O mobile não embute segredo de API.
