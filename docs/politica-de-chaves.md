# Política de chaves de API

**Decidida em 2026-10-26**, com base na prática de mercado (Stripe, Twilio, GitHub). Antes ela era uma proposta
(#356). Cada seção diz a regra, por que ela é assim e onde está no código.

Status: as 6 decisões estão no ar. Ficam de fora o programa de parceiros do secret scanning e o alerta de uso
anômalo (§5).

## As 6 decisões

| # | Decisão | Por quê |
|---|---|---|
| 1 | Chave de teste: mesmo dado da produção, limite de 60 req/min por rota (nunca acima do limite do tenant) e uso contado à parte. Lê tudo, mas não muda a configuração que vale no ar (#2015) | Não existe sandbox de dados esportivos; o que o cliente precisa é separar o tráfego de desenvolvimento, como o modo teste da Stripe |
| 2 | Publicável de teste `gs_pk_test_`, aceita só em `localhost`/`127.0.0.1`/`[::1]` | A chave de produção nunca precisa listar `localhost`, que qualquer um roda na própria máquina |
| 3 | Teto por tenant: 5 secretas por ambiente e 20 publicáveis, contando as em período de graça | Basta para rotação e um serviço por chave; um teto baixo limita o estrago de uma conta comprometida |
| 4 | Trial de 30 dias (`TRIAL_DAYS`), e o acesso de toda chave decidido pelo estado do tenant (`api.tenant.state`) | Avaliação com prazo e custo previsíveis; o fim do trial, a suspensão e o cancelamento valem para todas as chaves do tenant, com o código do motivo ([ciclo de vida](runbooks/ciclo-de-vida-do-tenant.md)) |
| 5 | Cota diária aplicada: aviso a partir de 80% e 429 `QUOTA_EXCEEDED` a partir de 110%; `enterprise` sem cota | Cota só exibida não protege a infraestrutura nem o contrato; a folga de 10% evita cortar no limite exato |
| 6 | Formato de chave com checksum e padrão cadastrado no secret scanning do GitHub | O checksum permite achar chave vazada sem falso positivo, como nos tokens do GitHub |

## 1. Tipos de chave

| Tipo | Formato | Onde | Escopo |
|---|---|---|---|
| Secreta de produção | `gs_live_<prefixo 12 hex>_<segredo 43>_<crc32 8 hex>` | Só no backend do cliente | Módulos do plano ∩ escopos da chave |
| Secreta de teste | `gs_test_..._<crc32>` | Desenvolvimento e homologação | Igual, com 60 req/min por rota (ou o limite do tenant, se menor) e uso à parte |
| Publicável de produção | `gs_pk_live_<segredo 43>` | Navegador, nas origens cadastradas (sem `localhost`) | Leitura `/v1`, módulos do widget |
| Publicável de teste | `gs_pk_test_<segredo 43>` | Navegador em `localhost`, `127.0.0.1` ou `[::1]` | Igual |

- **O ambiente vale.** Uma chave cujo prefixo diverge do ambiente gravado responde 401
  (`apps/api/src/auth/authenticator.ts`; `verifyPublishableKey` em `packages/db/src/widgets.ts`).
- **Checksum.** O CRC32 de `gs_<env>_<prefixo>_<segredo>` (`apps/api/src/auth/keys.ts`) recusa erro de digitação e
  chave inventada sem consultar o banco.
  - Trocar `gs_test_` por `gs_live_` no texto também invalida a chave.
  - O formato antigo (sem checksum) é lido só para as chaves emitidas antes (`api_key.key_format = 1`), até a migração.
- **Chave secreta de teste:**
  - balde de rate limit próprio (`test:<tenant>:<rota>`), com 60 por minuto, sem consumir o da produção;
  - uso gravado como `test:<rota>` (`apps/api/src/server.ts`), separado do de produção e fora da cota;
  - lê o mesmo que a de produção, mas não muda a configuração que os widgets e as salas servem no ar: enviar,
    reprocessar ou confirmar a lista de canais, gravar ID externo de transmissão, `PUT /v1/chat/config` e
    `PATCH /v1/chat/rooms/{jogo}` e `PUT /v1/community-app/site` respondem 403 `LIVE_KEY_REQUIRED` (#2015; `assertLiveKey` em
    `apps/api/src/auth/live-key.ts`). Como não há dado separado de teste, uma escrita de homologação trocaria o que o
    torcedor vê em produção.
- **Publicável de teste:**
  - criada com `env: 'test'` (`ops.publishable_key.env`);
  - a criação recusa origens fora de `localhost`;
  - a publicável de produção recusa `localhost` na criação (`originsOutsideEnv`).

- **Cobertura de dados vale para todas as chaves** do tenant (secretas e publicáveis, produção e teste): a chave não
  amplia nem estreita a cobertura, só os módulos (escopos). Competição fora dela some das listas e responde 403
  `COMPETITION_NOT_IN_PLAN` nas rotas de item; SSE e webhooks entregam só o que ela alcança, mesmo que o filtro do
  endpoint peça mais ([05 §1.1](05-api-publica.md#11-implementação-schema-api), Cobertura).

## 2. Emissão e teto

- **Secreta:** a operação emite.
  - Onboarding: `POST /internal/admin/tenants`.
  - Chave nova: `POST /internal/admin/tenants/{id}/keys`.
  - CLI: `pnpm --filter @galaxie/api tenant:create`.
- **O cliente:** rotaciona a chave em uso (`POST /v1/account/keys/rotate`).
- **Publicável:** o cliente cria no painel do cliente da demo (**Chaves publicáveis**), escolhendo produção ou teste.
- **Teto de secretas:** 5 válidas por tenant e ambiente, contando as que estão em período de graça
  (`MAX_SECRET_KEYS_PER_ENV`, `apps/api/src/admin/tenants.ts`).
  - Vale na emissão administrativa, no `tenant:create` e na rotação. Na rotação com `graceSeconds: 0`, a antiga
    sai na hora e não conta.
  - Acima do teto: 409 `CONFLICT`.
- **Teto de publicáveis:** 20 ativas por tenant (`MAX_PUBLISHABLE_KEYS_PER_TENANT`). Acima: erro na criação.

## 3. Rotação, expiração, revogação e trial

- **Rotação:**
  - a chave nova herda rótulo, escopos, ambiente e validade;
  - a antiga vale por `graceSeconds` (padrão 24 h, máximo 7 dias);
  - cada chave só é rotacionada uma vez (409).
- **Expiração:**
  - a secreta não tem validade por padrão; pode ser definida na emissão;
  - a publicável não expira.
- **Revogação:** pela operação (`.../keys/{keyId}/revoke`) ou pelo painel (publicável). Vale em até 60 s, inclusive em
  stream SSE aberto.
- **Trial e estado do tenant** ([ciclo de vida](runbooks/ciclo-de-vida-do-tenant.md)): o cadastro nasce em `trial` com
  `api.tenant.trial_ends_at = agora + TRIAL_DAYS` (o plano `trial` legado de `config/catalog/plans.yaml`, `trial: true`, com os mesmos dias,
  só `core_data`, segue até os tenants que o têm migrarem).
  - Depois do prazo, nenhuma chave do tenant autentica: 401 `TRIAL_EXPIRED` com `upgrade_url` (secreta ou publicável),
    já antes do job `tenant.lifecycle` gravar `trial_expired`. Em `pending_review`, `rejected`, `suspended` (402
    `SUBSCRIPTION_SUSPENDED`) e `cancelled` a resposta também diz o motivo, só para quem provou ter a chave.
  - Trocar um plano com prazo por um pago (`PATCH /internal/admin/tenants/{id}` com `plan`) tira o prazo e leva o
    tenant a `active`. O plano `trial` legado (decisão 13 do brief da F3: fica até os tenants que o têm migrarem) só
    entra em tenant em `trial` ou `draft`; fora disso o `PATCH` responde 409 `CONFLICT`, porque o prazo nunca valeria.
  - Sem tempo real (`PLANS_WITHOUT_REALTIME`): `/v1/stream` responde 403 `MODULE_NOT_IN_PLAN`, o cadastro de webhook é
    recusado e o worker não enfileira entregas do tenant.
  - Webhooks só em `active` e `past_due` (`TENANT_STATES_WITH_WEBHOOKS`): no estado `trial` o SSE funciona, mas o worker
    não entrega webhooks (doc 02 da plataforma, tabela "O trial"); a entrega que já estava na fila vai para a DLQ com
    `tenant em trial: sem webhooks`.

## 4. Limites e cota

- **Os limites valem pelos direitos** (`entitlements().limits`, plataforma comercial F3): o que a API aplica é o
  limite por minuto e a cota dos direitos do tenant, que normalmente são as colunas `rate_limit_per_minute` e
  `daily_request_quota`, mas na conta em `trial` são o menor entre elas e o modelo `trial` do catálogo (60 por minuto,
  5 mil por dia; `config/catalog/plans.yaml`). `/v1/account` devolve os efetivos.
- **Rate limit:**
  - secreta: `rate_limit_per_minute` do plano, por tenant × rota;
  - secreta de teste: 60 por rota, em balde próprio;
  - publicável: 60 por chave × IP;
  - ao estourar: 429 `RATE_LIMITED` com `retry-after` e `x-ratelimit-*`. A requisição recusada não conta no uso nem na
    cota (#2002); a recusada pela cota não gasta o limite por minuto.
- **Tentativas de autenticação fora do cache:** 60 por minuto por IP e por prefixo (`AUTH_ATTEMPTS_PER_MINUTE`).
- **Cota diária** (`api.tenant.daily_request_quota`; `QuotaGuard` em `apps/api/src/usage/quota.ts`):
  - toda resposta de chave de produção com cota traz `x-galaxie-quota-limit` e `x-galaxie-quota-remaining`;
  - a partir de 80%, `x-galaxie-quota-warning: <uso>%` e um evento no log (`quota.warning`, uma vez por tenant e dia);
  - acima de 110%: 429 `QUOTA_EXCEEDED` com `retry-after` até a virada do dia UTC, e evento `quota.exceeded`; a
    requisição recusada não conta. **Na chave publicável** (widgets), o excesso até 3× a cota passa e conta como
    excedente (evento `quota.overage`; plataforma comercial, #1137); só acima desse teto ela também toma o 429, para
    que uma chave pública não gere excedente sem limite. Os dois tipos de chave somam no mesmo contador do tenant;
  - só o uso de produção conta: a chave de teste fica fora, e a publicável conta como produção;
  - `enterprise` não tem cota (`dailyRequestQuota: null`);
  - o total do dia é o uso consolidado em `api.usage_daily` somado ao contador do Valkey, a mesma leitura do
    `/v1/account/usage`, relida a cada 5 s, uma por tenant de cada vez. Se o Valkey perder o hash do dia, o uso já
    consolidado continua contando: perde-se só o último minuto ainda não consolidado, não a franquia do dia. O corte
    é aproximado, e a folga de 10% cobre isso. Com o Valkey ou o Postgres fora, a cota não bloqueia (fail-open, como
    o rate limit);
  - a aplicação é por processo: cada um soma só as próprias requisições entre duas releituras. Hoje a API roda num
    processo só. Com N réplicas, o furo pode chegar a N vezes o tráfego de uma janela (5 s de releitura mais 1 s de
    flush), e o caminho seria reservar cada requisição com um `INCR` atômico no Valkey;
  - a API não envia e-mail: o aviso por e-mail fica com quem consome os logs.

## 5. Logs e vazamento

- **Nunca se loga a chave.** O serializer de requisição não inclui headers, `?key=` é mascarado e o suporte usa o
  prefixo.
- **Auditoria** (`api.api_key_event`): emissão, rotação, revogação e migração, de chave secreta ou publicável.
  - Cada evento grava quem fez (`admin`, `tenant`, `cli:<comando>`, `panel:<id do usuário>`, `widget`), quando e o
    prefixo, nunca o segredo.
  - O evento é gravado na mesma transação da mudança.
  - Consulta: `GET /internal/admin/tenants/{id}/key-events?limit=`.
- **No repositório:** o gitleaks do CI tem uma regra própria para o formato com checksum (`.gitleaks.toml`, regra
  `galaxie-api-key`).
- **Secret scanning do GitHub** é configuração da organização, não código. Cadastre o padrão customizado assim:
  1. GitHub → organização → **Settings** → **Code security** → **Global settings** → **Custom patterns** → **New
     pattern**. É preciso ter o GitHub Advanced Security, ou o Secret Protection, habilitado na organização.
  2. Nome: `Galaxie Sports API key`. Formato do segredo (regex):
     `gs_(live|test)_[0-9a-f]{12}_[A-Za-z0-9_-]{43}_[0-9a-f]{8}` (o mesmo de `API_KEY_SCAN_PATTERN` em
     `apps/api/src/auth/keys.ts`).
  3. Antes do segredo: `\A|[^0-9A-Za-z_-]`. Depois: `\z|[^0-9A-Za-z_-]`.
  4. Em **Test string**, cole uma chave gerada em desenvolvimento (`tenant:create --env test`) e confira que ela é
     encontrada inteira. Depois salve e publique o padrão (**Publish pattern**).
  5. Habilite **Push protection** para o padrão: um push com a chave é bloqueado antes de entrar no repositório.
  6. Alerta encontrado: revogue a chave pelo prefixo (`POST /internal/admin/tenants/{id}/keys/{keyId}/revoke`) e
     avise o cliente.
- **Fora daqui:** o programa de parceiros do secret scanning, que avisa de chaves em qualquer repositório público, e o
  alerta de uso anômalo. Os dois precisam de um endpoint público e de um volume que ainda não existe.

## 6. Migração do estado atual

As chaves emitidas antes desta política têm o formato antigo. Para as anteriores à 0007, o ambiente gravado pode estar
errado (C18). A decisão é revogar e reemitir com `pnpm --filter @galaxie/api keys:migrate` (`--plan` primeiro).
Passo a passo, o que quebra e a ordem segura: [`docs/runbooks/migracao-de-chaves.md`](runbooks/migracao-de-chaves.md).
