# Build e publicação do aplicativo mobile

O aplicativo está em `mobile/`, é gerenciado pelo Expo SDK 58 e usa EAS Build. Os arquivos nativos `AndroidManifest.xml`, `Info.plist` e `build.gradle` são gerados pelo prebuild do Expo durante a compilação; permissões, identificadores, ícones e splash ficam declarados em `mobile/app.json`.

## Pré-requisitos

- Node.js 22.12 ou superior e npm.
- Uma conta Expo/EAS e `eas-cli` (`npm install --global eas-cli`).
- Para submissão: contas de desenvolvedor Google Play e Apple, identificador criado no App Store Connect e credenciais de assinatura.
- A API de staging precisa estar publicada. Cadastre sua URL em `EXPO_PUBLIC_API_URL` no ambiente EAS `preview` antes de gerar builds `staging` ou `preview`; esses perfis falham explicitamente se a URL não estiver definida.

## Instalação e execução local

```powershell
cd mobile
npm install
npx expo install --fix
npx expo start
```

Para apontar para uma API local ou outra instalação, copie `.env.example` para `.env` e ajuste `EXPO_PUBLIC_API_URL`. Em dispositivo físico, use o endereço de rede acessível do computador; `localhost` no telefone aponta para o próprio telefone.

## Vincular o projeto EAS

```powershell
cd mobile
npx eas login
npx eas init
```

Após `eas init`, o UUID do projeto fica associado à configuração Expo. Para desenvolvimento local, copie-o também para `EAS_PROJECT_ID` no `.env`; o UUID permite gerar tokens Expo Push válidos. Não versione `.env` nem credenciais. Configure `EXPO_PUBLIC_API_URL` no ambiente EAS `preview` com o endereço real da API de homologação.

## Build de homologação

Os perfis `staging` e `preview` usam a API de staging, IDs de aplicativo separados da produção e geram APK Android/IPA iOS para distribuição interna:

```powershell
cd mobile
npx eas build --profile staging --platform android
npx eas build --profile staging --platform ios
npx eas build --profile preview --platform android
npx eas build --profile preview --platform ios
```

Para distribuição iOS interna, selecione os dispositivos provisionados quando solicitado. O EAS pode solicitar credenciais de assinatura na primeira compilação.

## Build de produção

```powershell
cd mobile
npx eas build --profile production --platform android
npx eas build --profile production --platform ios
```

O Android produz AAB para a Play Store; iOS produz IPA para App Store Connect. O EAS gerencia versionamento remoto de build conforme configurado. Depois de revisar o artefato e os metadados das lojas:

```powershell
npx eas submit --profile production --platform android
npx eas submit --profile production --platform ios
```

O EAS solicitará o app Apple no App Store Connect na primeira submissão iOS. Para Android, prepare a conta de serviço do Google Play no EAS ou carregue o AAB manualmente no Play Console.

## Push e credenciais

- A permissão é solicitada em tempo de execução; no Android 13+ o sistema exibe a autorização `POST_NOTIFICATIONS`, e no iOS o alerta de permissão do sistema.
- Notificações remotas devem ser testadas em dispositivo físico com build EAS (não apenas no simulador).
- Configure as credenciais FCM v1 no projeto EAS para Android e uma chave APNs para iOS. Nenhuma chave ou arquivo `google-services.json` é versionado; se o fluxo escolhido exigir esse arquivo, forneça-o ao EAS como variável de arquivo `GOOGLE_SERVICES_JSON`.
- O app registra o Expo Push Token em `PUT /users/push-subscriptions`, atualiza categorias em `PATCH /users/push-subscriptions/preferences` e remove o dispositivo em `DELETE /users/push-subscriptions`. Execute `npm run db:migrate` no backend antes de publicar.
- Mudanças de moderação e andamento enviam atualizações aos dispositivos com `reportUpdates` habilitado. O evento não inclui título, descrição ou endereço da denúncia no texto visível da notificação.
- Toques em notificações com `data.reportId` (ou `data.denunciaId`) abrem os detalhes; `data.screen: "indicators"` e `data.screen: "notification-settings"` abrem as seções correspondentes. Links `reportacotia://reports/<id>`, `reportacotia://indicators` e `reportacotia://settings/notifications` também são aceitos.

## Assets e IDs de loja

Os assets de ícone, adaptive icon e splash estão em `mobile/assets/`. Produção usa `br.com.reportacotia.app`; homologação usa `br.com.reportacotia.app.staging` em Android e iOS. Confirme disponibilidade e propriedade dos identificadores antes da publicação. Atualize os dados da loja, política de privacidade, capturas de tela e textos de permissão antes da submissão.
