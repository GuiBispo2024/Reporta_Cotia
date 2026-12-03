# Política geográfica e verificação moderada

Contrato especializado da projeção pública. Implementação em [publicGeography.js](../../backend/utils/publicGeography.js), [locationDisclosure.js](../../backend/utils/locationDisclosure.js), serviços de denúncias/boards/comunidade e migration `202611290001-add-moderated-location-disclosure.js`. [Arquitetura](../ARQUITETURA.md) e [Segurança](../SEGURANCA.md).

## Dados originais e divulgação

Latitude/longitude originais permanecem em `DECIMAL(10,7)`. Autor e fluxos administrativos autorizados consultam os valores originais; o arredondamento ocorre somente na representação pública. Sete casas representam resolução numérica, não precisão física do GPS.

| Contexto público | Precisão individual |
| --- | --- |
| Registro protegido, legado ou sem verificação válida | Duas casas decimais |
| Aprovada com `public_verified` e verificação atual | Quatro casas decimais |
| Verificação incompleta, fingerprint divergente ou status não aprovado | Proteção conservadora; registro privado não ganha publicação |
| Heatmap público | Duas casas, agregação e mínimo de três registros por célula |

`locationApproximate=true` sinaliza generalização; `locationPrecision` informa a resolução aplicada. Mapas mistos informam o máximo autorizado presente em `privacy.coordinatePrecision`. Categoria e aprovação comum não promovem precisão automaticamente.

Respostas públicas substituem localização livre por aviso de aproximação, removem bairro textual e metadados administrativos, inclusive originais de censura/motivo privado. O código também restringe buscas de localização com números/curingas e generaliza títulos de pontos públicos. Essa política é conservadora e pode afetar nomes legítimos de vias numeradas; não reconstruir endereço privado por geocodificação reversa no cliente.

## Verificação e permissões

`locationDisclosureStatus` é `protected` por padrão ou `public_verified`. `locationVerification` armazena moderador, data e fingerprint SHA-256 dos campos revisados. Registros antigos e novas criações começam protegidos. A migration impõe coerência entre status e presença de metadados; o serviço verifica o conteúdo.

`moderation.review` permite decidir pelo endpoint de moderação; `moderation.view` permite consultar para revisão, sem conceder escrita; `denuncia.audit.view` permite o histórico restrito. Campos administrativos não podem ser enviados pelo autor na criação/edição para promover precisão. A promoção para `public_verified` exige coordenadas válidas, justificativa de 10–1000 caracteres, confirmação explícita de privacidade e token de revisão atual. A justificativa não pode ser tratada como dado público.

O moderador confere o local e pode manter proteção, verificar ou revogar. A decisão e o snapshot restrito ficam no histórico na mesma transação; falha reverte a alteração. Mudança de endereço, bairro, coordenadas, categoria, título ou descrição invalida a revisão quando altera o fingerprint. Normalizações cosméticas e representações numéricas equivalentes não devem produzir falsa divergência. Fingerprint é controle de versão, não assinatura contra acesso direto ao banco.

Decisão geográfica isolada e revogação não criam push. Aprovação combinada mantém apenas seu evento normal. Clientes exibem os valores autorizados sem novo arredondamento que remova a resolução maior, nem consulta que reconstrua os originais.

## Privacidade e limites

Exemplo sintético: `-23.6123456, -46.9876543` pode virar `-23.61, -46.99` protegido ou `-23.6123, -46.9877` quando verificado e aprovado. Esses números não comprovam anonimato ou exatidão. Um GPS capturado na residência do cidadão deve continuar protegido mesmo se a categoria for infraestrutura pública.

Aproximação não anonimiza imagens/textos aprovados. Abertura em mapas externos envia o ponto disponível ao provedor; usuários devem revisar o que compartilham. Revogação e `no-store` afetam novas respostas, sem apagar capturas, bytes ou informações já recebidas por terceiros.

Web oferece revisão administrativa e mapa interativo; mobile consome a projeção e abre mapa externo, sem solicitar GPS na consulta da comunidade. No formulário mobile, posição em uso é opcional e pode ser removida; localização manual permanece disponível.

## Verificação operacional

Em ambiente autorizado, conferir duas casas antes da decisão, quatro após revisão válida, retorno à proteção após revogação/alteração relevante, preservação dos originais e ausência de metadados privados nas superfícies públicas. Confirmar isolamento de permissões, concorrência/token de revisão e rollback de transação. Testes estão em `location-disclosure`, `public-geography-policy`, `boards.routes` e `communityService`; resultados físicos atuais devem ser registrados separadamente em [Testes](../TESTES.md).
