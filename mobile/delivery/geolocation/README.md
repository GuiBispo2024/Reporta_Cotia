# Finalização da geolocalização mobile

## Escopo e diagnóstico

Trabalho realizado em `mrcatt`. Não foi feito merge com `Notifications`, push, deploy, build remoto ou alteração da infraestrutura Azure. A auditoria inicial encontrou a árvore de trabalho limpa; nenhuma alteração anterior foi descartada. A identidade visual e os demais fluxos foram mantidos, alterando somente localização e o destino da antiga aba de mapa para Comunidade.

A aproximação pública tem causa comprovada: `backend/utils/publicGeography.js`, em `approximateCoordinates`, arredonda latitude/longitude a duas casas decimais (grade de 0,01 grau, aproximadamente 1 km em Cotia). `publicReport` também oculta endereço e bairro e sinaliza `locationApproximate`. `DenunciaService.buscarPorId` entrega originais ao autor/moderação autorizada e a versão generalizada aos demais visitantes. Essa política foi preservada: melhorar GPS não torna as coordenadas públicas exatas. O Google Maps recebe exatamente as coordenadas autorizadas que a API disponibilizou, nunca a posição atual de quem consulta.

O banco usa `DECIMAL(10,7)` nas duas coordenadas. As migrations `202608230001-add-civic-fields-to-denuncias.js` e `202608240001-repair-civic-fields-on-denuncias.js` e o modelo `Denuncia.js` confirmam essa definição. Sete casas decimais representam resolução da ordem de centímetros; não há evidência de perda relevante por esse tipo. Não foi criada migration e nenhum registro existente foi alterado manualmente.

Outras evidências da auditoria:

- O GPS usava `getCurrentPositionAsync(Accuracy.High)` com timeout de 15 s; não usava localização conhecida em cache explicitamente. A tela não tinha cancelamento lógico nem verificava timestamps.
- A precisão já era obtida, mas faltavam classificação, indicação de permissão aproximada e tentativa breve de melhorar um fix ruim.
- `parseReport` não normalizava strings `DECIMAL` do PostgreSQL. O validador do backend verificava limites isoladamente, aceitava coerções indevidas e não exigia o par.
- A URL nos detalhes já priorizava coordenadas, porém era construída dentro da tela e não oferecia fallback por endereço para registros antigos.
- Criação e correção compartilham `CreateReportScreen`; rascunhos armazenam as coordenadas como strings e os serviços enviam o par sem inversão. A correção usa PUT e confirma os dados com GET autorizado.
- O mapa interno dependia de `react-native-maps`, `NativeReportMap`, `ReportMap`, `CommunityScreen` e um plugin próprio de configuração Android. Sem logs do aparelho não é possível atribuir com certeza a tela preta a uma chave ou a um driver. Esses caminhos de renderização nativa foram removidos.

## Fluxo anterior e atual

Antes: GPS High → strings no estado/rascunho → JSON ou multipart → validação individual → `DECIMAL(10,7)` → resposta privada original ou pública generalizada → MapView interno e link por coordenadas.

Agora: permissão foreground e serviços habilitados → observação temporária Highest, posições atuais e precisão horizontal → melhor fix disponível em até 15 s, com remoção da inscrição → consulta reversa em até 5 s → strings no estado/rascunho e endereço associado → confirmação caso endereço e coordenadas divirjam → payload com par validado → backend rejeita par incompleto/tipos inválidos → mesmo `DECIMAL(10,7)` → mobile normaliza decimais → card compacto → URL oficial HTTPS do Google Maps.

A observação termina cedo quando a precisão estimada é de até 30 m. Se o prazo termina com uma posição menos precisa ou sem precisão conhecida, o cidadão pode continuar ou repetir a captura. Se nenhuma posição atual válida chegar, há erro acionável. A qualidade do GPS não é garantia de exatidão física. Permissões e consulta dos serviços também têm limites de espera; não existe acompanhamento em segundo plano.

A URL externa prioriza um par válido, inclusive zero e strings decimais, seguido de endereço/bairro com aviso de aproximação. Ausência total não oferece ação vazia. O link HTTPS oficial abre o aplicativo Maps quando disponível ou o navegador quando não instalado; falhas de abertura são apresentadas. Não exige chave nem API paga. O endereço exibido continua passando pelo filtro de números residenciais existente.

Cancelamento, desmontagem e novas tentativas descartam respostas tardias. A captura não substitui endereço digitado. Se a sugestão não corresponder ao endereço existente ou se o endereço mudar depois, a tela oferece confirmar, atualizar ou remover as coordenadas. A associação é persistida no rascunho; não é enviada como campo novo para a API. Metadados de precisão ficam apenas na sessão mobile.

## Inventário das alterações

Adicionados:

- `mobile/src/utils/coordinates.ts`: conversão estrita e validação reutilizável.
- `mobile/src/services/externalMaps.ts`: prioridade e URL externa, tratamento de falhas.
- `mobile/src/components/LocationCard.tsx`: endereço, coordenadas, avisos e abertura externa.
- `mobile/tests/externalMaps.test.ts`, `LocationCard.test.tsx`, `locationCapture.test.ts`, `location-config.test.cjs`.
- `backend/tests/unit/geolocation.test.js`, `backend/tests/integration/geolocation.test.js`.
- Este relatório.

Modificados:

- Mobile: `locationService.ts`, `reportService.ts`, `draftService.ts`, `useReportDraft.ts`; `CreateReportScreen.tsx`, `ReportDetailScreen.tsx`, `CommunityScreen.tsx`; `MainTabs.tsx`, `types.ts`; `app.config.js`, `package.json`, `package-lock.json`, `README.md`.
- Testes mobile: `flows.test.tsx`, `mobileServices.test.ts`, `drafts.test.ts`, `CommunityScreen.test.tsx`, `ReportDetailScreen.test.tsx`, `navigation.test.tsx`.
- Backend: `validateDenuncia.js`, `DenunciaService.js` para validar par/tipos e normalizar dados antes da gravação. Modelos, migrations, controllers e repositories não precisaram de mudança.

Removidos:

- `mobile/src/components/ReportMap.tsx`, `NativeReportMap.tsx`, `mobile/plugins/withReportMaps.cjs`.
- Testes antigos `ReportMap.test.tsx`, `maps-config.test.cjs`, `location.test.ts`; cobertura substituída pelos testes de localização externa, configuração e captura.
- Dependências `react-native-maps` e seu dependente exclusivo `@types/geojson` no lockfile. Nenhuma atualização de SDK ou de versões das demais dependências.

A aba `Map` virou `Community`, preservando indicadores, filtros, paginação e acesso aos detalhes. Não há rotas sem destino. Expo perdeu apenas o plugin de mapas e o indicador `mapsAndroidConfigured`. `GOOGLE_MAPS_ANDROID_API_KEY` não é mais lida pelo mobile. EAS, identificadores, deep links, Firebase/FCM, notificações, SecureStore, câmera e permissões foreground foram preservados. `mobile/eas.json` não foi alterado. Arquivos de ambiente versionados e workflows não tinham outra referência à chave removida. Roteiros antigos de entrega continuam como histórico, não como instruções atuais.

## Validação e limites

Resultados reais executados nesta tarefa:

| Verificação | Resultado |
| --- | --- |
| `npm ci --no-audit --no-fund` no mobile | Aprovado: 843 pacotes instalados pelo lockfile. Foi necessário permitir acesso do npm ao cache fora do workspace. |
| `npm run check` no mobile | Aprovado na execução final: TypeScript sem erros, 6 testes de configuração, 33 suítes Jest e 231 testes aprovados. Os 2 testes de rede real da suíte `api.integration.test.ts` permaneceram ignorados por padrão; não são contados como aprovados. |
| Primeira execução de `check` | Encontrou 2 falhas de testes: espera insuficiente pela limpeza da inscrição nativa criada tardiamente e expectativa antiga de ausência de link para endereço sem GPS. Os testes foram ajustados para esperar a conclusão assíncrona e validar o novo fallback. A execução completa foi repetida e passou. |
| Backend: geolocalização unitária, serviço de denúncias, integração geolocalização, comunidade, rotas de denúncias e submissões | 6 suítes, 52 testes aprovados. |
| Backend: geolocalização unitária, notificações, integridade e paginação/validação | 4 suítes, 44 testes aprovados. Há sobreposição da suíte unitária de geolocalização entre as duas rodadas; os números não devem ser somados como testes únicos. |
| Frontend: `BoardMap`, `PublicGeography`, `AccessibleForms`, `App` | 4 suítes, 11 testes aprovados. Mapa e privacidade Web preservados. |
| PostgreSQL local, somente leitura | `information_schema.columns` confirmou precisão 10/escala 7 para latitude e longitude. `SELECT CAST` com coordenadas sintéticas confirmou sete casas decimais sem inversão; o driver retornou ambas como `string`, justificando a normalização mobile. Nenhuma denúncia real foi inserida ou alterada nesse teste. |
| Expo config CLI: development e production | Aprovados; GPS/notificações preservados e plugin de mapas ausente. |
| Expo config CLI: staging | Aprovado com `API_BASE_URL=https://staging.example.invalid` exclusivamente no processo de validação. A configuração não foi gravada, publicada ou usada como servidor de homologação; a URL real continua necessária. |
| `npm run export -- --output-dir .expo/geolocation-export` | Aprovado: bundles Hermes Android e iOS, respectivamente 1121 e 1124 módulos, cerca de 2,7 MB por bundle. Não gera APK/AAB/IPA. |
| `npx expo-doctor` | **20/21**, exit code 1 por versões patch mais novas recomendadas de 8 pacotes existentes. Sem upgrade ou exclusão artificial das verificações. |
| `git diff --check` e busca de referências de mapas no código/configuração/lockfile | Aprovados; nenhum import/dependência/plugin de mapas nativos restante. Avisos locais de conversão LF/CRLF não indicaram erro de whitespace. |

Os scripts `typecheck`, `test:config` e `test` foram executados pelo encadeamento de `check`. O Doctor recomendou patches mais novos para `expo` (57.0.33 → ~57.0.34), `expo-build-properties` (57.0.23 → ~57.0.24), `expo-constants` (57.0.24 → ~57.0.25), `expo-dev-client` (57.0.21 → ~57.0.22), `expo-image-manipulator` (57.0.22 → ~57.0.23), `expo-image-picker` (57.0.21 → ~57.0.22), `expo-location` (57.0.23 → ~57.0.24) e `expo-notifications` (57.0.25 → ~57.0.26). Essas versões já estavam no projeto antes desta tarefa. Não foram atualizadas, respeitando o escopo e a restrição de não alterar notificações/dependências sem necessidade. O ponto permanece para atualização de manutenção separada.

Os testes de integração padrão do backend usam SQLite isolado em memória; isso valida o fluxo dos serviços, inclusive gravação/recuperação/correção do par, mas não representa uma inserção de denúncia no PostgreSQL de produção. A checagem PostgreSQL local foi somente de esquema/conversão. Não foram executados comandos de alteração de dados de produção.

As funcionalidades de autenticação, denúncias, rascunhos, imagens, comentários, curtidas, compartilhamento, painel pessoal, navegação e notificações devem permanecer cobertas pela suíte mobile. O mapa Web e os arquivos de notificações não fazem parte desta alteração. O aceite operacional segue pendente de APK atualizado e teste real.

Parecer técnico: implementação e auditoria de geolocalização concluídas, com testes de código e bundles aprovados. Há ressalva de manutenção do Expo Doctor, e não foi comprovado build nativo nem comportamento em aparelho nesta execução. Não se promete localização exata ao público, pois isso violaria a política de privacidade preservada; coordenadas originais continuam disponíveis apenas aos acessos autorizados. A causa específica da tela preta no aparelho não foi reproduzida, mas toda renderização interna que a originava foi retirada do mobile. O aceite operacional definitivo depende do roteiro abaixo.

## Roteiro Android físico e APK

1. Em ambiente de desenvolvimento, use a API acessível pelo celular em `mobile/.env.development.local`. Computador e aparelho devem estar na mesma rede para o development client.
2. Dentro de `mobile`, gere **manualmente** `npx eas-cli build --platform android --profile development`, instale o novo APK e execute `npm run start:dev-client`. Nenhum build remoto foi iniciado nesta tarefa. Para APK com bundle embarcado, use o perfil `staging` com a URL HTTPS real de homologação configurada no ambiente EAS `preview`.
3. Como visitante, confira Início e Comunidade, indicadores/filtros/lista e detalhes. Não deve haver mapa interno, tela preta nem solicitação de GPS para consultar uma denúncia.
4. Autentique e abra Nova denúncia. Teste localização desativada, permissão negada, aproximada e precisa. Ao ar livre, capture e confira endereço, coordenadas e precisão estimada. Com sinal fraco, confirme o aviso e a possibilidade de continuar ou repetir.
5. Cancele durante a captura e saia da tela durante outra tentativa; o resultado tardio não pode sobrescrever o formulário. Confira que endereço já digitado foi preservado.
6. Mude o endereço após capturar: confirme que precisa confirmar, atualizar ou remover coordenadas. Feche/reabra para verificar o rascunho. Teste coordenadas zero, inválidas e par incompleto.
7. Envie uma denúncia no banco de teste, confira o protocolo e abra o Google Maps: o pin deve usar as coordenadas retornadas à conta autora. Compare com o local real, sem interpretar a estimativa de precisão como garantia.
8. Rejeite em moderação de teste, corrija e reenvie mantendo, alterando e removendo o par de coordenadas. Confira fotos e dados após o GET.
9. Abra uma denúncia antiga sem GPS e confira fallback textual com aviso. Teste com Google Maps desabilitado para verificar abertura pelo navegador e sem internet para conferir falha amigável.
10. Em outra conta/visitante, confira que o local continua aproximado por privacidade. Valide também login/cadastro, perfil, comentários/respostas, curtidas, compartilhamento, Minhas e fluxo de notificações já configurado.

Commit sugerido: `fix(mobile): improve GPS accuracy and replace internal map with external navigation`.

Referências: [Expo Location SDK 57](https://docs.expo.dev/versions/v57.0.0/sdk/location/), [Google Maps URLs](https://developers.google.com/maps/documentation/urls/get-started).
