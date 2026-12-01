# PostgreSQL Neon — integração e relatório técnico

> Atualização posterior: a fila de denúncias e a migration antes ausentes foram localizadas e recuperadas seletivamente. Consulte a [auditoria e recuperação do Azure Queue](../azure-queue-recovery/README.md). O diagnóstico local e as limitações abaixo registram o estado anterior à recuperação; a configuração centralizada de banco foi preservada.

Entrega local em 01/12/2026, branch `mrcatt`. A pedido do usuário, **não houve conexão ao Neon**. O arquivo .env existente não foi alterado. Não houve escrita no banco remoto/local da aplicação, reaplicação de migrations, seed, publicação Azure, commit ou push. O único acesso ao banco existente foi o diagnóstico PostgreSQL local, em transação somente de leitura.

## Configuração encontrada e alterações

Já existia DATABASE_URL em models/db/db.js e na CLI, mas o parser de URI do Sequelize podia sobrescrever dialectOptions.ssl. O certificado só era validado quando DB_SSL_REJECT_UNAUTHORIZED=true; o padrão anterior permitia ignorar essa validação. A aplicação também tinha caminho de inicialização com sync/alter condicionado por flags.

Agora config/database.js resolve URL/campos legados, TLS e pool num objeto único. createDatabase.js constrói Sequelize com esse objeto, sem passar a URI novamente ao construtor. API, serviços, analytics, worker push e demais módulos que importam models/db/db.js ou models/rel.js usam a mesma configuração. A CLI de migrations usa o mesmo parser, selecionando URL direta. A inicialização não sincroniza schema; DB_SYNC=true e DB_SYNC_ALTER=true são recusados fora de testes.

Não foram encontrados neste checkout processos independentes de publisher da outbox Azure ou de consumo de denúncias. Não foi criada arquitetura substituta nem alterado Blob/Queue. Esses processos, caso estejam em outro serviço/repositório, precisam importar a mesma configuração ou receber as mesmas variáveis; sua integração efetiva permanece pendente de acesso ao código. O worker push e o analytics presentes foram auditados.

Durante a tarefa, Analytics.js e Notifications.js foram movidos externamente para models/Reporta_Cotia_Tables. Essa reorganização foi preservada; duas importações em models/rel.js foram corrigidas para os novos caminhos, sem alteração de schema ou definição de modelos.

## Arquivos desta entrega

Adicionados:

- backend/.env.example — somente placeholders, sem credenciais reais.
- backend/config/createDatabase.js — construtor compartilhado.
- backend/scripts/diagnoseDatabase.js — identidade, TLS e histórico somente de leitura.
- backend/tests/unit/database-diagnostic.test.js — diagnóstico restrito e proteção de dados.
- Este relatório.

Modificados:

- backend/config/database.js e config/config.js — configuração única e CLI direta.
- backend/models/db/db.js — uso do construtor por objeto.
- backend/models/rel.js — referências dos modelos reorganizados durante o trabalho.
- backend/index.js — remoção de sincronização automática e erro de início sem detalhes sensíveis.
- backend/package.json — comando db:diagnose.
- backend/tests/unit/database-config.test.js — precedência, TLS, pooling, erros e isolamento.
- backend/tests/integration/migrations-bootstrap.test.js — bloqueio de alvo remoto e de query overrides no teste PostgreSQL opcional.
- README principal — link operacional.

As alterações locais anteriores de push/mobile e .gitignore foram preservadas. Nenhuma dependência ou lockfile mudou nesta tarefa. Geolocalização, migrations existentes, regras de autorização, outbox, FCM e Azure Storage não foram modificados por esta entrega.

## Variáveis e configuração exata do .env

Editar **somente as configurações de banco** em backend/.env. Não substituir o arquivo pelo exemplo: ele pode conter segredos JWT, Azure e demais configurações existentes. Não enviar URLs reais no chat ou colocá-las no Git.

Copiar no painel Neon as URLs pooled e direta da **mesma branch/endpoint e database**. Para este adaptador usar sslmode=verify-full, com usuário/senha codificados para URL. Exemplos abaixo são fictícios:

```dotenv
NODE_ENV=development
DATABASE_URL="postgresql://APP_ROLE:URL_ENCODED_PASSWORD@ep-example-pooler.us-east-2.aws.neon.tech/neondb?sslmode=verify-full"
DATABASE_URL_DIRECT="postgresql://MIGRATION_ROLE:URL_ENCODED_PASSWORD@ep-example.us-east-2.aws.neon.tech/neondb?sslmode=verify-full"
DB_SYNC=false
DB_SYNC_ALTER=false
DB_SSL_REJECT_UNAUTHORIZED=true
DB_POOL_MAX=5
DB_POOL_MIN=0
DB_POOL_IDLE_MS=10000
DB_POOL_ACQUIRE_MS=60000
DB_CONNECT_TIMEOUT_MS=15000
DB_APPLICATION_NAME=reporta-cotia-local
```

Manter as demais variáveis já existentes. Remover DB_SSL=false se estiver presente ao mudar para Neon; pode deixar DB_SSL sem definição, pois conexões remotas exigem TLS automaticamente. Remover NODE_TLS_REJECT_UNAUTHORIZED=0. Não usar --url na CLI para contornar o parser centralizado. As URLs têm prioridade sobre DB_HOST/DB_PORT/DB_NAME/DB_USER/DB_PASS. DB_PASSWORD continua alias de DB_PASS. A URL direta só é usada para purpose=migration; não altera o destino da API. Configurar DATABASE_URL_DIRECT exige também DATABASE_URL, para impedir fallback acidental da API ao banco local.

Para voltar ao PostgreSQL local: deixar as duas URLs sem definição e manter DB_HOST=localhost, DB_PORT, DB_NAME, DB_USER e DB_PASS existentes; usar NODE_ENV=development. TLS é opcional apenas no loopback de desenvolvimento. Testes NODE_ENV=test ignoram URLs/campos de produção e usam SQLite :memory:.

| Variável | Uso/padrão |
|---|---|
| DATABASE_URL | Aplicação; URL pooled recomendada para Neon |
| DATABASE_URL_DIRECT | CLI/migrations e diagnóstico --migrations; endpoint direto |
| DB_HOST/DB_PORT/DB_NAME/DB_USER/DB_PASS | Alternativa PostgreSQL sem URL; porta 5432 |
| DB_SSL | Automático; remoto/Neon/production sempre com TLS |
| DB_SSL_REJECT_UNAUTHORIZED | Somente true é aceito quando configurado |
| DB_SSL_CA_FILE | Opcional: caminho de CA confiável privada; não usar para ignorar certificado |
| DB_POOL_MAX / DB_POOL_MIN | 5 / 0 por processo |
| DB_POOL_IDLE_MS / DB_POOL_ACQUIRE_MS | 10000 / 60000 |
| DB_CONNECT_TIMEOUT_MS | 15000, considerando retomada do compute |
| DB_APPLICATION_NAME | Identificação técnica sem segredos; reporta-cotia por padrão |

## SSL/TLS e compatibilidade

TLS mínimo 1.2, rejectUnauthorized=true, confiança padrão do Node e validação do hostname pelo driver pg. Certificado inválido deve causar falha. Para CA privada legítima, configurar DB_SSL_CA_FILE; erros não imprimem caminho/conteúdo. sslmode=require e verify-ca continuam com validação estrita de certificado/hostname nesta implementação; não rebaixam a política. URLs com ssl=..., sslrootcert=..., parâmetros desconhecidos/duplicados ou tentativas de desativar TLS são recusadas.

**Channel binding:** o Sequelize 6 instalado filtra os parâmetros encaminhados a pg e não oferece neste caminho garantia de channel_binding=require. O parser recusa esse parâmetro em vez de ignorá-lo silenciosamente. Se a string copiada do Neon contiver esse requisito, usar a variante acima com sslmode=verify-full sem channel_binding para TLS autenticado, ou avaliar separadamente um adaptador que implemente esse requisito adicional. Esta entrega não afirma suporte a SCRAM channel binding. Não se alterou a configuração do servidor Neon.

O problema de sobrescrita de SSL por parâmetros da connection string é documentado pelo [node-postgres](https://node-postgres.com/features/ssl). Os testes instanciam o Sequelize real sem conectar e conferem que as opções TLS estritas sobrevivem ao construtor.

## Pooling, transações e migrations

DATABASE_URL usa o host com -pooler; DATABASE_URL_DIRECT usa o host sem esse sufixo. A CLI recusa endpoint Neon pooled e confere se a URL direta e a de aplicação apontam ao mesmo endpoint/database; o papel de migration pode ser diferente. Se somente DATABASE_URL direta estiver definida, a CLI pode usá-la. Não se cria outra configuração de banco específica por worker.

O pool Sequelize é local por processo; o PgBouncer Neon concentra as conexões de servidor. Somar pool.max de todas as instâncias e processos: três processos com máximo 5 permitem até 15 conexões cliente, sem representar necessariamente 15 conexões PostgreSQL de servidor. Ajustar workers leves para pool menor por suas variáveis, mantendo o mesmo DATABASE_URL. min=0 permite liberar conexões ociosas, mas não neutraliza consultas periódicas. [Sequelize: pool por processo](https://sequelize.org/docs/v6/other-topics/connection-pool/).

Neon usa transaction pooling, com limitações de estado de sessão. No código auditado, o lock do analytics é pg_try_advisory_xact_lock dentro da transação, não lock de sessão. Não foram encontrados LISTEN/NOTIFY, tabelas temporárias ou search_path customizado nos serviços auditados. Recomenda-se conexão direta para migrations/dump e operações que dependam de sessão. A compatibilidade no pooler real ainda precisa ser validada em homologação. [Documentação Neon](https://neon.com/docs/connect/connection-pooling).

**Banco restaurado:** não executar seed, sync ou db:migrate como primeiro diagnóstico. Preservar SequelizeMeta restaurado. O diagnóstico apenas compara nomes do histórico com arquivos locais; não comprova igualdade estrutural de todas as tabelas, índices, enums ou dados. Se o histórico estiver ausente/inconsistente, comparar dump/schema e origem das migrations antes de qualquer correção. Não inserir/remover registros de SequelizeMeta para forçar um resultado positivo. Qualquer escrita remota continua dependendo de autorização.

## Diagnóstico seguro e validação futura do Neon

Na pasta backend, após configurar privadamente as URLs:

```powershell
npm run db:diagnose
npm run db:diagnose -- --migrations
```

O primeiro valida a conexão da aplicação; o segundo seleciona a direta. O comando importa somente a configuração/construtor: **não inicia a API, analytics ou worker push**. Abre transação com SET TRANSACTION READ ONLY; consulta current_database, schema, transaction_read_only, server_version e SequelizeMeta existente. Não cria sequer a tabela de histórico se faltar. Mostra host/porta/database, TLS efetivo pelo stream do driver, pool, migrations conhecidas aplicadas/pendentes e contagem de registros desconhecidos. Não exibe usuário/senha, URL, JWT ou tokens. O handshake remoto só é considerado confirmado se o stream estiver criptografado e autorizado.

Saídas: 0 = histórico conhecido em dia; 2 = conexão concluída, histórico requer revisão (pendências, desconhecidos ou ausente); 1 = configuração/conexão/TLS falhou. A mensagem de configuração é segura; erros do driver usam categorias, sem dump do erro. Repetir diagnósticos acorda o compute, portanto não usá-los como polling permanente.

Para conferir o PostgreSQL local sem risco de selecionar remoto:

```powershell
npm run db:diagnose -- --local-only
```

Após revisar o relatório, reconciliar URLs e histórico; só então solicitar autorização para qualquer migration realmente pendente. Não se executou sequelize-cli db:migrate:status nesta auditoria: o caminho de metadados de ferramentas de migration pode criar/ajustar sua tabela. O diagnóstico próprio é a alternativa estritamente de leitura.

**Resultado local observado:** PostgreSQL 18.6 em loopback, schema public, transaction_read_only=on, TLS desabilitado somente por ser desenvolvimento local. Trinta arquivos de migration conhecidos aplicados, nenhum conhecido pendente e **um registro no histórico sem arquivo correspondente neste checkout**. O comando saiu com código 2, corretamente. Esse registro não foi alterado. O estado do Neon não foi consultado, por escolha expressa do usuário.

## Workers, suspensão e cota gratuita

O Neon Free suspende após cinco minutos sem atividade, segundo a documentação consultada; novas consultas reativam o compute. Consulta periódica pode impedir esse intervalo. Pooling reduz conexões, não o tempo ativo do compute. [Scale to Zero](https://neon.com/docs/introduction/scale-to-zero).

| Processo observado | Comportamento | Impacto provável |
|---|---|---|
| Worker push contínuo | Consulta banco a cada 5 s; inclusive recuperação de leases sem filas cheias | Mantém atividade recorrente mesmo sem notificações |
| Analytics da API | Carga ao iniciar, hooks após commits e reconciliação a cada 300 s | Recalcula/escreve periodicamente e pode impedir economia por suspensão |
| Saúde GET / | sequelize.authenticate consulta o banco | Probes frequentes também acordam/mantêm compute |
| Publisher/worker denúncias externos | Não localizados | Frequência e uso de banco precisam de auditoria própria |

Não se alteraram esses intervalos nesta tarefa para preservar comportamento existente. Para economizar, avaliar agendamento confiável de notifications:once em vez de worker contínuo, aceitando maior latência e garantindo lotes suficientes/receipts. Alterar analytics ou separar sua reconciliação exige decisão posterior. Pausar somente o push não garante suspensão se analytics/probes continuarem consultando.

O consumo é função de capacidade e tempo ativo; como ilustração, compute médio de 0,25 CU ativo 720 horas consome 180 CU-h. Isso não é a cota contratada nem uma previsão do projeto. Verificar limite/uso atuais no console Neon; não prometer operação gratuita contínua. Suspensão pode acrescentar latência de reconexão; indisponibilidade prolongada também prejudica janelas de receipts. Nenhum recurso/plano foi contratado ou alterado.

## Testes e preservação

Testes de configuração cobrem precedência das URLs, senhas codificadas fictícias, TLS estrito, bloqueio de downgrades, destino direto coerente, pool/timeouts, ausência de URL em erros, bloqueio de DDL e descarte de credenciais de produção em NODE_ENV=test. Testes do diagnóstico verificam transação somente leitura, ausência de criação de tabela de metadados, TLS efetivo e bloqueio remoto antes de conectar quando --local-only é usado.

O teste opcional de migrations PostgreSQL agora aceita somente loopback e nomes descartáveis migrations_test ou reporta_test_*, sem parâmetros de query que possam sobrescrever host/database. A suíte padrão usa SQLite em memória e provedores push simulados. Não foi executado teste PostgreSQL com criação de banco ou migração de dados nesta tarefa. Não houve envio real ao Expo.

Resultados observados: **46 suítes e 341 testes backend aprovados** na execução completa; **28 testes de configuração/diagnóstico aprovados** na verificação direcionada. A primeira execução completa foi impedida por imports antigos depois da reorganização externa dos modelos; as referências foram corrigidas preservando os arquivos movidos. O diagnóstico local saiu com código 2 pela entrada desconhecida do histórico, não por falha de conexão. Não houve teste de TLS/conexão real ao Neon, execução de CLI de migrations ou teste físico mobile nesta tarefa. Não foi necessário repetir testes Web/mobile, pois seus contratos e código não mudaram. Logs locais ficam em mobile/.expo/verification (ignorados pelo Git).

git diff --check aponta somente um CRLF na linha de ignore /credenciais_FireBase da alteração local anterior em .gitignore. Essa alteração preexistente foi preservada; as alterações desta entrega não têm erros de whitespace. Não foi alterada a configuração Git para ocultar o aviso.

## Pendências para Azure App Service

1. Configurar NODE_ENV=production e a mesma DATABASE_URL pooled em API e todos os processos de aplicação. Manter DB_SYNC/DB_SYNC_ALTER=false. Guardar credenciais nas configurações privadas/Key Vault, nunca em frontend/mobile/Git.
2. Disponibilizar DATABASE_URL_DIRECT somente ao processo autorizado de migrations/diagnóstico direto; não rodar migration automática a cada boot. Conferir que URLs apontam à mesma branch/base. Usuário de aplicação deve ter os privilégios necessários às funcionalidades, sem concessões remotas feitas nesta entrega.
3. Auditar o código dos processos de publisher/denúncias ausentes deste checkout e adotar o módulo compartilhado ou a mesma política TLS/configuração, sem conexões locais residuais.
4. Conferir saída de rede e eventuais regras de acesso Neon, região/latência, limites de conexões por instância e supervisão de workers. Manter configurações Blob/Queue e segredos FCM/Expo já existentes.
5. Escolher compromisso entre latência, consultas permanentes e cota Neon. Always On mantém o processo Azure, mas probes no endpoint de saúde com banco podem afetar scale-to-zero. Não se publicou serviço Azure.
6. Após autorização para operação de escrita, validar API/Web/mobile, transações de denúncia/outbox e workers em ambiente de teste. **Iniciar a API não é um diagnóstico somente de leitura:** analytics realiza processamento/escritas ao iniciar; workers e seeds também podem escrever. Nesta entrega só foi usado db:diagnose no banco existente.

O backend está preparado no código; a conexão real, o handshake TLS Neon, o histórico restaurado remoto e os processos externos ainda precisam ser validados pelo roteiro acima. Nenhuma afirmação de conexão operacional ao Neon é feita nesta entrega.
