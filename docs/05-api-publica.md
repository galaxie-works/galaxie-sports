# 05 · API pública Galaxie Sports

A API tem **duas faces**:

1. **Espelho compatível** (`/mirror/{sport}/{endpoint}`) — mesma URL relativa, mesmos parâmetros e **o mesmo envelope** da api-sports. Quem já integrou a api-sports só troca a URL base e a chave.
2. **API canônica** (`/v1/...`) — orientada a evento, multiesporte, localizada e enriquecida (onde assistir, semântica, contexto, momentum).

Especificação formal: OpenAPI 3.1 gerada a partir dos schemas Zod de `packages/contracts` (biblioteca `zod-openapi`), servida em **`/openapi.json`**, com referência interativa (Scalar) em **`/docs`** — ambas públicas. O mesmo pacote exporta o cliente tipado `createGalaxieClient({ baseUrl, apiKey, locale })` usado pelo demo; os filtros de query têm o tipo de entrada do schema (enum, número ou texto; array só nas listas separadas por vírgula), então um valor que a API recusaria com 400 já falha na compilação. O CI valida o documento contra o schema oficial do OpenAPI 3.1.

## 1. Autenticação, tenants e limites

| Item | Regra |
|---|---|
| Autenticação | Header `x-galaxie-key: <chave do tenant>` (chaves rotacionáveis, escopos por módulo); no navegador, `x-galaxie-publishable-key` só para leitura (§1.3) |
| Tenant | Cada cliente tem plano (Core Data, Fan Experience, Live Intelligence, Enterprise), mercados ativos e esportes contratados |
| Rate limit | Por tenant e por rota; headers `x-ratelimit-limit`, `x-ratelimit-remaining`, `x-ratelimit-reset` |
| Locale | `Accept-Language` ou `?locale=` (pt-BR, es-AR, es-MX, es-CO, es-CL, es-PE, es-UY, es-EC, es neutro e en) |
| Fuso | `?tz=America/Sao_Paulo` (padrão UTC) |
| Cache | `ETag` + `Cache-Control` por tipo de recurso; `If-None-Match` retorna 304 |

### 1.1 Implementação (schema `api`)

**Chaves.** Formato `gs_<live|test>_<prefixo>_<segredo>_<checksum>` — prefixo de 12 caracteres hex (guardado em claro em `api.api_key.prefix` para localizar a chave), segredo de 32 bytes em base64url, guardado **só como hash scrypt com sal** (`scrypt$N$r$p$sal$hash`, via `node:crypto`), e CRC32 em 8 hex de tudo o que vem antes (erro de digitação e chave inventada → 401 sem consulta ao banco; scanners de segredos acham a chave sem falso positivo). O ambiente vale: prefixo diferente do ambiente gravado da chave → 401. A chave `gs_test_` tem o mesmo dado da produção, mas limite de 60 req/min por rota, nunca acima do `rate_limit_per_minute` do tenant (balde próprio, não consome o da produção) e uso contado à parte (`test:<rota>` em `/v1/account/usage`). Teto: 5 chaves secretas válidas por tenant e ambiente, contando as em período de graça (acima → 409 `CONFLICT`). Política completa: [politica-de-chaves.md](politica-de-chaves.md). A chave completa é exibida uma única vez, na criação. A verificação positiva fica em cache em memória por 60 s (revogação e mudança de plano valem em até 1 min). `last_used_at` é atualizado no máximo a cada 5 min.

**Tenants e planos.** `api.tenant` guarda `plan`, `modules`, `markets` (países ISO2; vazio = todos), `sports` (vazio = todos), `rate_limit_per_minute` e `status` (`active`/`suspended`). Módulos: `core_data`, `where_to_watch`, `semantic`, `live_intelligence`, `multisport` e os add-ons `related_content` (fechado até a decisão do dono) e `odds`; e os módulos de engajamento do torcedor (#1018) `live_chat`, `communities`, `gamification`, `shopping` e `cosmos_ai`, que nenhum plano inclui (nem o Enterprise, cuja lista é explícita) e entram tenant a tenant por contrato. Cada módulo de engajamento tem faixas com teto da Galaxie em `api.tenant_module_limit` (registro em `packages/db/src/engage-modules.ts`; `GET`/`PUT /internal/admin/tenants/{id}/engage-modules` e `/module-limits`) e uso por mês em `api.module_usage_monthly` (torcedores distintos por HyperLogLog, pico de conexões, cliques e créditos, medidos no Valkey e consolidados a cada 5 min sem nunca diminuir). Cada chave pode restringir os módulos do tenant (`api.api_key.scopes`; `null` = herda).

| Plano | Módulos padrão |
|---|---|
| `core_data` | `core_data` |
| `fan_experience` | `core_data`, `where_to_watch`, `semantic` |
| `live_intelligence` | + `live_intelligence`, `multisport` |
| `enterprise` | todos |

Cada rota declara o módulo exigido (`/mirror` e o catálogo `/v1` exigem `core_data`). Chave sem o módulo → 403 `MODULE_NOT_IN_PLAN`; esporte fora de `sports` no espelho → 403 `MODULE_NOT_IN_PLAN`; país fora de `markets` (rotas por país, como onde assistir) → 403 `MARKET_NOT_IN_PLAN`.

**Cobertura de dados (#1763).** O plano diz *o que* o cliente recebe (módulos, limites); a cobertura diz *de onde* (quais competições). Ela se compõe de pacotes do catálogo (`config/catalog/coverage.yaml`) somados ao plano:

| Plano | Cobertura incluída |
|---|---|
| `core_data` | 1 país de liga (todas as ligas e copas nacionais dele) mais as copas continentais de clubes do continente dele |
| `fan_experience` | 3 países, na mesma regra |
| `live_intelligence`, `enterprise` | todas as competições |

- **Pacotes** que se compram sozinhos em Planos e módulos: país a mais (`football.country`, um item por país), região (`football.south_america`, `football.europe_top5`, `football.north_central_america`) e um pacote por esporte (`sport.nba`, `sport.basketball`, `sport.formula_1`…). O futebol inteiro (`football.world`) vem no Live Intelligence e no Enterprise; as copas de confederação avulsas (`football.uefa`, `football.conmebol`) e a liga avulsa são só por contrato (`billing.tenant_competition_grant` para a liga). Valores ficam em Ajustes › Planos e preços, nunca no código.
- **País de cobertura é o país da liga** (`core.competition.country_code`), não o país do torcedor (`markets`, usado no onde assistir).
- **Tenant sem cobertura definida** (`api.tenant.coverage` nulo; todo tenant anterior aos pacotes, ou que ainda não escolheu o país) **vê tudo, exatamente como antes**: mesmas respostas, mesma chave de cache. A cobertura passa a valer na primeira escolha de país ou compra de pacote.
- **Listas filtram sem erro:** `/v1/competitions`, `/v1/events` (e ao vivo), `/v1/countries/{code}/competitions`, `/v1/navigation`, `/v1/teams` e os eventos de time, `/v1/explore/*`, `/v1/search` e os clássicos próximos trazem só o que a cobertura alcança.
- **Rotas de item fora da cobertura respondem 403 `COMPETITION_NOT_IN_PLAN`:** `/v1/competitions/{id}/…` (por id ou slug) e `/v1/events/{id}/…` (inclusive `.ics`). Competição ou evento inexistente continua 404.
- **Tempo real:** SSE e webhooks não entregam mudança de competição fora da cobertura (mudança sem competição segue saindo).
- **`GET /v1/account`** devolve `tenant.coverage`: `null` = todas as competições; senão `{ packages, countries, competitions }`, onde `competitions` são as ligas por contrato (`<esporte>/<slug>`).
- **Cache:** quem tem cobertura definida ganha a chave de cobertura no `vary` da resposta; quem vê tudo fica na chave de sempre. Na borda, uma mudança de cobertura pode levar até o TTL da cópia (máx. 15 min) para aparecer.
- **Limites conhecidos:** as contagens por esporte da navegação e do Explorar seguem globais; ficha de time e de atleta não são restritas (são cadastro), só os eventos delas; o confronto direto pode trazer jogos passados de competição fora; hipismo e Olimpíadas ficam fora do recorte.

**Rate limit.** Janela fixa de 60 s por **tenant × rota** (padrão da rota, ex.: `GET /v1/competitions/:id`), com contadores no Valkey (`<prefixo>rl:<tenant>:<rota>`), compartilhados entre instâncias. Headers `x-ratelimit-limit`, `x-ratelimit-remaining`, `x-ratelimit-reset` (segundos) em toda resposta autenticada; 429 inclui `retry-after`. Se o Valkey cair, o limite é ignorado (*fail-open*) e o evento é registrado em log.

**Locale.** `?locale` (um dos 10 locales: os 8 mercados, o `es` neutro e `en`; outro valor → 400) tem precedência; senão `Accept-Language` (tag exata, ou só o idioma: `es` e `es-*` sem mercado próprio, como `es-ES` e `es-419`, → `es`, o espanhol neutro com tú, sem glossário nem gritos de mercado; `pt-*` → `pt-BR`, `en-*` → `en`); depois o idioma padrão da chave publicável (o site dela) e, sem ele, o do tenant (`api.tenant.default_locale` e `ops.publishable_key.default_locale`, #1445, migration 0200); por fim `pt-BR`. Trocar o padrão de um tenant vale em até 60 s (cache do autenticador) para respostas novas; o que já está no cache da borda (por chave) sai até o TTL. Na borda, pedido sem `?locale` nem `Accept-Language` compatível fica numa cópia própria (`default`), separada da de quem pediu `pt-BR`. A resposta traz `Content-Language`. **`en`** serve nomes, fases (`stage.name`, "Semi-finals · 1st leg"), stakes, `fan_tags`, rótulos de estatística e textos fixos em inglês; o texto livre da base semântica sai no idioma do clube (gritos: `copy_hints` do `text_locale` do próprio clube, depois `rallying_cries`; fatos com `text_locale`), e o cenário e o resumo de IA (`/v1/events/{id}/context?locale=en`) também são gerados em inglês (inglês americano), como os 8 mercados; o cache é por locale (`vary` no locale e linhas por `(tipo, locale)` em `enrich.event_context`), sem fallback entre idiomas; a exceção é o `es` neutro, sem geração própria, que lê o texto do `es-AR` (o `locale` de cada texto diz de onde veio). Textos i18n do banco seguem a cadeia `es-XX → es → en` (`pt-BR → pt → en`); sem correspondência, cai no nome oficial. **Nome de competição não se traduz:** competição nacional sai com o nome no idioma do próprio país em qualquer locale (Copa do Brasil, Premier League, Primera División; país sem idioma mapeado usa o rótulo `en` e, sem ele, o nome do fornecedor), e só as continentais e mundiais seguem a cadeia acima (Copa Sul-Americana em pt-BR, Copa Sudamericana em es) — regra e mapa país → idioma em `packages/geo/src/language.ts`; o apelido continua localizado. Textos livres da base semântica (fatos, mascote, origem de clássico) seguem `es-XX → es → original`, com `text_locale` na resposta ([docs/06 §3.3](06-semantica-e-conteudo.md#33-textos-livres-por-idioma)). **Fuso:** `?tz` aceita qualquer fuso IANA (inválido → 400); instantes saem em ISO 8601 com o offset do fuso (padrão UTC, sufixo `Z`).

**Chave local para desenvolvimento:**

```bash
pnpm --filter @galaxie/api tenant:create --slug demo-local --plan enterprise --label dev
# padrões do modelo do plano (config/catalog/plans.yaml, §1.2); ajustes: --markets BR,AR --sports football
# --rate-limit 600 --daily-quota 50000|none --scopes core_data --env live
```

### 1.2 Onboarding, autoatendimento e uso

**Modelos de plano** — [`config/catalog/plans.yaml`](../config/catalog/plans.yaml) define, para cada plano comercial (Trial, Core Data, Fan Experience, Live Intelligence, Enterprise — docs/01 §6), os módulos, mercados e esportes padrão, `rateLimitPerMinute`, `dailyRequestQuota` (aplicada ao uso de produção: aviso a partir de 80%, 429 `QUOTA_EXCEEDED` acima de 110%; `null` = sem cota), o ambiente da chave inicial e `trial` (plano com prazo: os dias vêm de `TRIAL_DAYS` em Ajustes, 30 por padrão, sem SSE nem webhooks; [política](politica-de-chaves.md)). O arquivo é validado na subida da API (Zod e consistência do catálogo). Plano não é enum no código (#1447): plano novo é uma entrada nova no yaml e vale para o admin, a CLI e o painel sem deploy de código; a ordem do arquivo é a escada de upgrade da loja, o código só exige o plano `trial` (tabela de limites do teste) e exatamente um plano com `signup: true` (o do cadastro em autoatendimento). Mudar o arquivo não altera tenants existentes (use `applyTemplate`).

**API administrativa** — `/internal/admin/*`, só registrada quando `ADMIN_KEY_HASHES` está definida. Exige a chave administrativa no header `x-galaxie-admin-key` (`gs_admin_<32 bytes>`; gere com `pnpm --filter @galaxie/api admin:key`, que imprime a chave **uma vez** e o hash `sha256$...` para o ambiente) e, com `ADMIN_IP_ALLOWLIST` (IPs/CIDRs), responde **404** fora da allowlist. O proxy público já devolve 404 para `/internal/*` (o router do Traefik em [`infra/vps-telemetry/compose.yml`](../infra/vps-telemetry/compose.yml) não inclui `/internal` nem `/metrics`); o acesso é pela rede privada/VPN. Respostas `no-store`, sem CORS. Corpo e parâmetros validados com Zod (`.strict()`: campo desconhecido → 400).

| Rota | Uso |
|---|---|
| `GET /internal/admin/plans` | Modelos de plano carregados |
| `POST /internal/admin/tenants` | Onboarding: `{ slug, name, plan, modules?, markets?, sports?, rateLimitPerMinute?, dailyRequestQuota?, key?: { label?, scopes?, env?, expiresAt? } \| false }` → 201 com o tenant e a **chave exibida uma única vez**; slug repetido → 409 `CONFLICT` |
| `GET /internal/admin/tenants?status=&plan=&limit=&offset=` | Lista |
| `GET /internal/admin/tenants/{id\|slug}` | Tenant + metadados das chaves (nunca hash/segredo) |
| `PATCH /internal/admin/tenants/{id\|slug}` | Plano, módulos, mercados, esportes, limites, `status` (`suspended` bloqueia todas as chaves); `applyTemplate: true` reaplica o modelo do plano antes dos demais campos |
| `POST /internal/admin/tenants/{id}/keys` | Emite chave (escopos ⊆ módulos do tenant); 5 válidas por ambiente → 409 `CONFLICT` |
| `POST /internal/admin/tenants/{id}/keys/{keyId}/rotate` | Nova chave (mesmo rótulo/escopos/ambiente/validade); a antiga expira em `graceSeconds` (padrão 86400; 0 = revoga já; máx. 7 dias). Chave já rotacionada ou ambiente com 5 chaves válidas (com graça 0 a antiga não conta) → 409 `CONFLICT` |
| `POST /internal/admin/tenants/{id}/keys/{keyId}/revoke` | Revoga |
| `GET /internal/admin/tenants/{id}/usage?from=&to=` | Uso por dia e rota (dias UTC; padrão últimos 7; máx. 92) |
| `GET /internal/admin/tenants/{id}/key-events?limit=` | Auditoria das chaves: emissão, rotação, revogação e migração, com quem fez (sem segredos) |
| `GET /internal/admin/usage?from=&to=` | Total por tenant no período |
| `POST /internal/admin/usage/flush` | Força a consolidação Valkey → Postgres |

```bash
curl -X POST http://localhost:8080/internal/admin/tenants \
  -H "x-galaxie-admin-key: $GALAXIE_ADMIN_KEY" -H 'content-type: application/json' \
  -d '{"slug":"portal-esportivo","name":"Portal Esportivo","plan":"fan_experience","markets":["BR","AR"]}'
```

**Autoatendimento do tenant** — `/v1/account/*` exige uma chave válida, mas nenhum módulo (todo tenant gerencia a própria conta). Respostas `no-store`; documentadas no OpenAPI (tag *Conta*).

| Rota | Uso |
|---|---|
| `GET /v1/account` | Plano, módulos, mercados, esportes, limites e a chave em uso (`effectiveModules` = módulos ∩ escopos) |
| `GET /v1/account/keys` | Chaves do tenant (prefixo, rótulo, escopos, status, último uso) |
| `POST /v1/account/keys/rotate` | Rotaciona **a chave usada na requisição**: `{ graceSeconds? }` (padrão 86400) → 201 com a chave nova (exibida uma vez) |
| `GET /v1/account/usage?from=&to=` | Uso por dia e rota + `dailyRequestQuota` |

A chave nova herda o rótulo, os escopos, o ambiente e a **validade** (`expiresAt`) da antiga: rotacionar não estende o prazo de uma chave com validade (ex.: trial). Cada chave só é rotacionada uma vez: a antiga, já no período de graça, recebe 409 `CONFLICT` (quem tem só a chave vazada não gera outra a partir dela), e a rotação é recusada (409) quando o ambiente já tem 5 chaves válidas, contando as em graça (com `graceSeconds: 0` a antiga sai na hora e não conta) — revogue as que não usa.

Revogação, suspensão e mudança de plano valem em até 60 s (cache do autenticador por instância).

**Contadores de uso** — toda requisição autenticada incrementa um `Map` em memória (tenant × dia UTC × padrão de rota; sem I/O na requisição). A cada 1 s (`USAGE_FLUSH_MS`) o buffer agregado vira **um** pipeline de `HINCRBY` no Valkey (`<prefixo>usage:<dia>:<tenant>`, campo = rota; set `<prefixo>usage:<dia>:tenants`; TTL 4 dias). A cada 60 s (`USAGE_PERSIST_MS`) uma instância (trava `SET NX`) consolida em `api.usage_daily` todos os dias ainda retidos no Valkey (os 4 do TTL, para não perder uso se o Postgres ficar fora mais de um dia) com `greatest(...)` — idempotente e sem regredir se o Valkey for reiniciado. Cada hash tem uma **época** (`#epoca` = `<instante>-<aleatório>`, gravada antes do primeiro incremento); `api.usage_daily` guarda a época da última consolidação e `epoch_base`, o consolidado das épocas anteriores. Mesma época: `requests = greatest(requests, epoch_base + contador)` (idempotente; um AOF truncado que volte o contador não regride nem soma de novo; uma réplica ou rollback com a versão anterior, que grava `greatest(requests, contador)`, não faz o total crescer em dobro). Época mais nova (o Valkey perdeu o hash): `epoch_base := requests` e a contagem nova soma, em vez de o `greatest()` congelar o uso até o contador novo passar o antigo. Época mais velha que a gravada (snapshot atrasado): ignorada. A consolidação nunca escreve no Valkey; perde-se só o que foi contado e não consolidado antes da queda. Rollback para uma versão sem épocas: a consulta de uso antiga lê `#epoca` como rota e mostra total null para os dias ainda no Valkey (até 4 dias); a consolidação antiga não é afetada. As consultas combinam o consolidado com os contadores vivos. Em queda abrupta da instância perde-se no máximo o último segundo. A 10k req/s isso dá ~1 round-trip/s por instância.

### 1.3 Chave publicável (widgets no navegador)

O Galaxie Sports Builder gera widgets que a operadora instala no app dela como componente shadcn. Esses widgets chamam a API **do navegador do torcedor**, e a chave secreta (`x-galaxie-key`) não pode ir para lá: quem abre o DevTools leva a chave e o plano inteiro. Para isso existe a **chave publicável**, que é pública por definição e por isso alcança pouco.

| Item | Regra |
|---|---|
| Formato | `gs_pk_live_<32 bytes em base64url>` (produção) ou `gs_pk_test_...` (teste, `ops.publishable_key.env`); o banco guarda só o **sha256** (`ops.publishable_key.key_hash`) e um prefixo visível (`gs_pk_live_AbCd1234`) para a lista. A chave completa é exibida uma única vez, na criação. Prefixo diferente do ambiente gravado → 401 |
| Ambiente | A de teste só aceita origens `localhost`, `127.0.0.1` ou `[::1]` (qualquer porta); a de produção não aceita essas origens. Teto: 20 chaves publicáveis ativas por tenant |
| Header | `x-galaxie-publishable-key` (nunca por query string). Se a requisição trouxer também `x-galaxie-key`, vale a secreta |
| Alcance | Só `GET`/`HEAD` em rotas `/v1/*` que exigem módulo, com os módulos, mercados e esportes do tenant. Escrita, `/v1/account/*`, `/v1/stream` (SSE), `/mirror` e `/internal/*` → 403 `PUBLISHABLE_KEY_NOT_ALLOWED`. No OpenAPI, essas mesmas operações de leitura declaram `security` com `galaxieKey` **ou** `galaxiePublishableKey` (as demais só a secreta), então geradores de cliente oferecem o header publicável só onde ele vale |
| Origens | `allowed_origins` da chave: origem exata (`https://app.exemplo.com`; `http://localhost:3000` só na chave de teste) ou curinga de subdomínio (`https://*.exemplo.com`, que aceita `app.exemplo.com` e `a.b.exemplo.com`, mas não `exemplo.com`). Esquema e porta precisam bater. A API confere o `Origin` (ou, sem ele, a origem do `Referer`); fora da lista ou sem nenhum dos dois → 403 `ORIGIN_NOT_ALLOWED` |
| Widget | `widget_id` opcional prende a chave a um widget: a chave só alcança os módulos daquele tipo (`WIDGET_KIND_MODULES`: `match_card` e `where_to_watch` → `core_data` + `where_to_watch`; `live_list` e `standings` → `core_data`) e deixa de valer quando o widget é arquivado (arquivar revoga, na mesma transação, as chaves presas a ele: o painel passa a mostrá-las como revogadas) |
| Rate limit | Próprio, por **chave × IP** (todas as rotas somadas), janela de 60 s, padrão 60 req (`PUBLISHABLE_RATE_LIMIT_PER_MINUTE`), nunca acima de `rate_limit_per_minute` do tenant. Não consome o limite tenant × rota da chave secreta. Mesmos headers `x-ratelimit-*` e 429 `RATE_LIMITED` |
| CORS | A resposta só leva `Access-Control-Allow-Origin` (a própria origem, sem credenciais) quando a origem bateu com a chave usada. O preflight (`OPTIONS`, que chega sem chave) é respondido com `GET, HEAD` para as origens de alguma chave ativa, e nas rotas do torcedor também com o método da rota e o cabeçalho `Authorization` (§9.1); vale também sem `CORS_ORIGINS` |
| Revogação | `revoked_at`; vale em até 60 s (cache da verificação por instância, positivo e negativo). Chave revogada, inexistente ou de tenant suspenso → 401 `INVALID_KEY` |
| Uso | `last_used_at` atualizado no máximo a cada 5 min; as requisições entram nos contadores de uso do tenant (§1.2) |

**Tabelas** (migration `0028_builder_widgets`): `ops.widget` (tipo, nome, `version` que sobe a cada salvamento, `config` jsonb com tema, locale, mercado e recorte padrão, `archived_at`) e `ops.publishable_key`. Os helpers ficam em `@galaxie/db` (`packages/db/src/widgets.ts`): `listWidgets`, `getWidget`, `saveWidget`, `archiveWidget`, `createPublishableKey`, `listPublishableKeys`, `revokePublishableKey` e `verifyPublishableKey`.

```ts
const { id, key } = await createPublishableKey(db, {
  tenantId,
  name: 'App da Operadora Exemplo',
  allowedOrigins: ['https://app.exemplo.com', 'https://*.exemplo.com'],
});
// key = gs_pk_live_... — mostre uma vez; depois só o prefixo aparece em listPublishableKeys
```

```http
GET /v1/events?sport=football&date=2026-10-23
Origin: https://app.exemplo.com
x-galaxie-publishable-key: gs_pk_live_...
```

**O que a chave publicável não protege.** O `Origin` é confiável dentro de um navegador, mas qualquer script fora dele pode forjá-lo. A lista de origens impede que outro site use a chave da operadora nas páginas dele; não impede alguém de copiar a chave e chamar a API de um servidor. O que limita esse abuso é o alcance (só leitura, só o contrato do tenant) e o rate limit por IP. Se isso não basta para a operadora, a alternativa é o proxy abaixo.

**Alternativa: proxy pelo backend da operadora.** Em vez de chamar a Galaxie direto, o widget aponta a URL base para uma rota do próprio app da operadora, que repassa a requisição com a chave **secreta** guardada no servidor (o widget então não envia chave nenhuma: com `baseUrl` na mesma origem da página, como `/api/galaxie`, o `publishableKey` fica vazio e o header `x-galaxie-publishable-key` não vai):

```ts
// app/api/galaxie/[...path]/route.ts (Next.js) no app da Operadora Exemplo
export async function GET(req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  if (path[0] !== 'v1') return new Response('Not found', { status: 404 });
  const url = new URL(req.url);
  const res = await fetch(`https://api.galaxiesports.com/${path.join('/')}${url.search}`, {
    headers: {
      'x-galaxie-key': process.env.GALAXIE_API_KEY!,
      'accept-language': req.headers.get('accept-language') ?? 'pt-BR',
    },
  });
  return new Response(res.body, {
    status: res.status,
    headers: { 'content-type': res.headers.get('content-type') ?? 'application/json', 'cache-control': res.headers.get('cache-control') ?? 'no-store' },
  });
}
```

Com o proxy, a chave nunca sai do servidor, não há CORS (mesma origem) e a operadora aplica a autenticação e o rate limit dela própria. O custo é o tráfego passar pelo backend dela e consumir o limite tenant × rota da chave secreta (todos os torcedores atrás do mesmo IP do servidor), então vale cachear as respostas no proxy respeitando o `Cache-Control` da API. Restrinja o proxy a `GET` em `/v1/*`, como faz a chave publicável, para ele não virar uma porta aberta para a conta.

## 2. Espelho compatível — `/mirror`

> **Fora da superfície pública desde 04/12/2026 (#1845, decisão do Wagner):** o espelho deixava o fornecedor de dados dedutível. A rota só é registrada com `MIRROR_ROUTE=on` (uso interno), não está no OpenAPI nem no client, e `mirror` em `/v1/sports` e `/v1/navigation` sai sempre `null`. O que segue descreve o funcionamento interno.

```http
GET /mirror/football/fixtures?league=71&season=2026&round=Regular Season - 30
x-galaxie-key: gs_live_xxx
```

Resposta (mesmo envelope da api-sports):

```json
{
  "get": "fixtures",
  "parameters": { "league": "71", "season": "2026", "round": "Regular Season - 30" },
  "errors": [],
  "results": 10,
  "paging": { "current": 1, "total": 1 },
  "response": [ { "fixture": { "id": 1234567, "...": "..." }, "league": {}, "teams": {}, "goals": {}, "score": {} } ]
}
```

Extras do espelho (headers, sem alterar o corpo):

| Header | Significado |
|---|---|
| `x-galaxie-source` | `raw-hit` (resposta idêntica já obtida do fornecedor), `rebuilt` (montada a partir do `core`), `stale` (last-known-good) |
| `x-galaxie-fetched-at` | Quando o dado foi obtido do fornecedor |
| `x-galaxie-asset-base` | URL base do nosso CDN de assets (logos/bandeiras reescritos para o nosso storage) |

Esportes do espelho:

| Esporte | Prefixo | Fornecedor original |
|---|---|---|
| ![](images/sports/football.png) Futebol | `/mirror/football` | `v3.football.api-sports.io` |
| ![](images/sports/afl.png) AFL | `/mirror/afl` | `v1.afl.api-sports.io` |
| ![](images/sports/baseball.png) Beisebol | `/mirror/baseball` | `v1.baseball.api-sports.io` |
| ![](images/sports/basketball.png) Basquete | `/mirror/basketball` | `v1.basketball.api-sports.io` |
| ![](images/sports/formula-1.png) Fórmula 1 | `/mirror/formula-1` | `v1.formula-1.api-sports.io` |
| ![](images/sports/handball.png) Handebol | `/mirror/handball` | `v1.handball.api-sports.io` |
| ![](images/sports/hockey.png) Hóquei | `/mirror/hockey` | `v1.hockey.api-sports.io` |
| ![](images/sports/mma.png) MMA | `/mirror/mma` | `v1.mma.api-sports.io` |
| ![](images/sports/nba.png) NBA | `/mirror/nba` | `v2.nba.api-sports.io` |
| ![](images/sports/nfl.png) NFL | `/mirror/american-football` | `v1.american-football.api-sports.io` |
| ![](images/sports/rugby.png) Rúgbi | `/mirror/rugby` | `v1.rugby.api-sports.io` |
| ![](images/sports/volleyball.png) Vôlei | `/mirror/volleyball` | `v1.volleyball.api-sports.io` |

> O espelho **nunca** repassa a requisição ao fornecedor em tempo real. Se a combinação de parâmetros não existir no `raw` nem puder ser remontada do `core`, a resposta é `results: 0` com `x-galaxie-source: miss`. Nada é agendado (#2003): a combinação só passa a existir quando a ingestão regular a buscar.

Como funciona hoje (`apps/api/src/routes/mirror.ts`):

1. `GET /mirror/{sport}/{endpoint...}` — o endpoint pode ter barras (`/mirror/football/fixtures/headtohead?h2h=121-131`). Os parâmetros são normalizados com `normalizeParams` e a identidade é o mesmo `requestHash('api-sports', sport, endpoint, params)` usado pelo `ApiSportsClient` — a ordem dos parâmetros não importa.
2. **Hit** (`x-galaxie-source: raw-hit`): serve o `body` da resposta **mais recente com sucesso** (HTTP 2xx e `errors` vazio) em `raw.api_response` enquanto ela estiver dentro do frescor do endpoint (`ttlFor`: 10 s no ao vivo, 5 min na agenda do dia, 1 min por `id`, 24 h em referências, "para sempre" em temporadas e dias encerrados), com `x-galaxie-fetched-at`. Como o JSONB não preserva a ordem das chaves, o envelope volta na ordem da api-sports (`get, parameters, errors, results, paging, response`); objetos internos podem ter as chaves em outra ordem (mesmo JSON).
3. **Remontado** (`x-galaxie-source: rebuilt`): quando não há raw para a combinação — ou o raw passou do frescor e o `core` tem observação mais nova que ele —, partidas de futebol são remontadas de `core.football_fixture` (resumo `fixture/league/teams/goals/score` do fornecedor, na ordem de chaves da api-sports). `x-galaxie-fetched-at` = maior `last_valid_at` das partidas. Combinações remontáveis (`apps/api/src/routes/mirror-rebuild.ts`):
   - `fixtures?id=` e `fixtures?ids=` (até 20) — com `events`, `lineups`, `statistics` e `players` do detalhe (`[]` quando ainda não sincronizado);
   - `fixtures?live=all|<ligas>` — estado ao vivo do `core` (`live`, `break`, `suspended`), com `events`;
   - `fixtures?date=` ou `fixtures?league=&season=` / `fixtures?team=&season=`, com `round`, `status` (`FT-AET`), `from`/`to` e `timezone` opcionais;
   - `fixtures/headtohead?h2h=A-B`, com `last`, `league`, `season`, `status`, `date`, `from`/`to` e `timezone`.

   `timezone` converte `fixture.date` para o fuso (como o fornecedor). Outros parâmetros (`venue`, `next`, `last` fora do h2h…) e demais endpoints/esportes não são remontados. Remontagem sem nenhuma partida conta como *miss*.
4. **Last-known-good** (`x-galaxie-source: stale`): raw fora do frescor e nada mais novo no `core` — serve o raw com `x-galaxie-fetched-at` e fica no cache por no máximo 60 s.
5. **Miss** (`x-galaxie-source: miss`): envelope vazio (`parameters: []` quando não há parâmetros, como o fornecedor), em cache por 60 s para a repetição não voltar ao banco (o cliente pode guardar até ~2 min, com o `stale-while-revalidate`; um evento novo no core purga na hora). Antes do #2003 o miss gravava em `api.backfill_request`, mas nenhum serviço consumia essa fila; a gravação saiu.
6. Cache: TTL igual ao frescor do endpoint no cliente da api-sports (`ttlFor`, entre 15 s e 24 h); tags de purge `api_response:<request_hash>` (e `event` nas remontadas).
7. **Mídia**: com `ASSETS_PUBLIC_BASE_URL`, toda URL `media(-N).api-sports.io` do corpo é reescrita para o nosso CDN (`rewriteMediaUrls` de `@galaxie/apisports-client`: `<base>/api-sports/<caminho original>`, chave determinística do Asset Mirror) e `x-galaxie-asset-base` traz a base. URLs da lista de bloqueio (`config/assets/denylist.yaml`, ou `MEDIA_DENYLIST_PATH`) viram `null`; URLs fora da CDN do fornecedor ficam intactas.
8. Erros de autenticação/plano do espelho também saem em `application/problem+json` (§6), e não no formato de erro da api-sports.

## 3. API canônica — `/v1`

### 3.1 Catálogo

| Método e rota | Descrição |
|---|---|
| `GET /v1/sports` | Esportes disponíveis e cobertura |
| `GET /v1/countries` | Países, bandeiras, confederação |
| `GET /v1/countries/{code}` | País com confederação (código + nome localizado) e bandeira (§3.1.1) |
| `GET /v1/countries/{code}/competitions?sport=&max_tier=` | Competições do país por esporte e escopo: domésticas, continentais de clubes, seleção, mundiais (§3.1.1) |
| `GET /v1/navigation` | Menu da demo em uma chamada: 12 esportes (contagens, `has_data`) e países da navegação (§3.1.1) |
| `GET /v1/explore/summary` | Vitrine inicial em uma chamada: por esporte e por país, contadores, competições e clubes em destaque, ao vivo e o jogo de maior relevância (§3.1.2) |
| `GET /v1/explore/agenda?sport=&country=&competition=&day=&market=` | Os jogos dos próximos 7 dias que o resumo conta (mesma consulta): total, por dia, contagens para os filtros, destaques no mercado e os jogos de um dia (§3.1.3) |
| `GET /v1/competitions?sport=&country=&tier=` | Competições com apelidos (semântica) |
| `GET /v1/competitions/{id}` | Detalhe + temporadas |
| `GET /v1/competitions/{id}/seasons/{season}/standings` | Tabela/grupos; com regulamento de tabelas (Apertura/Clausura, anual, promedios), cada grupo traz `display_name`, `table`, `table_key`, `current` e `source` ([docs/rules §1.4](rules/README.md#14-tabelas-da-temporada-tables)). Sem regulamento, os grupos reservados do recálculo por fases também trazem `display_name`: `first_phase` (1ª fase), `annual` (tabela anual) e `unnamed:<n>` (grupo deduzido dos jogos) |
| `GET /v1/competitions/{id}/champions` | Galeria de campeões (#831): campeão de cada edição, da mais recente para trás (`?limit=` 1–200, padrão todas), a partir de `core.competition_title` (Wikidata conferido, com correções curadas); `champion` null quando o vencedor não está no catálogo (clube extinto), com o nome do Wikidata em `champion_name` (`core.competition_title.winner_name`) e a contagem em `unlisted_champions`. `ranking` (quem tem mais títulos: títulos, depois o título mais recente, depois o nome; empatados dividem a posição) só vem com `ranking_complete` = lista sem lacuna até a última edição (`core.competition_title_coverage`); o clube extinto entra na posição real pelo nome, com `participant` null. O importador `titulos:wikidata` publica a mudança só das competições que mudaram (purga `competition:<id>`). `?runner_up=true` traz o vice: o outro finalista da fase `final` da temporada (ida e volta inclusive) ou, sem final, o 2º da tabela única encerrada (todos os jogos encerrados, sem mata-mata) quando o 1º é o campeão; senão null. Competição sem lista devolve 200 com listas vazias. Cache do catálogo (24 h), tags `competition:<id>` e `competition_title` |
| `GET /v1/competitions/{id}/seasons/{season}/leaders` | Artilharia e líderes da temporada (#828): `category` = `goals` (padrão), `assists` ou `cards` (amarelos + vermelhos, contando o do segundo amarelo) e `limit` (até que posição, 1–50, padrão 10). Soma `core.person_season_stat` por jogador (quem trocou de time na temporada soma os dois; `team` é o time em que mais jogou), com foto e escudo. Empatados no valor dividem a posição (1, 2, 2, 4) e o corte é pela posição: quem empata com o último entra junto, até 50 linhas sem partir uma posição. Dentro da posição: nos cartões, mais vermelhos antes; depois menos jogos e menos minutos. Posição e ordem saem só do SQL. Só o futebol tem esses números (nos outros esportes `data` vem vazio). Cache de 1 h (tag `competition:<id>`; os números vêm da carga diária, sem change feed). `updated_at` é a última atualização da temporada. Usado pelo widget `competition_leaders` |
| `GET /v1/competitions/{id}/seasons/{season}/bracket` | Chaveamento do mata-mata (#829): fases (`rounds`, da primeira à final, com `kind` canônico e nome no idioma) e confrontos (`ties`) na ordem do chaveamento (os vencedores dos confrontos 1 e 2 se cruzam no 1º da fase seguinte). Cada confronto traz `home`/`away` (mandante da ida), `format` (`single`, `two_legs` ou `series` melhor de N nos playoffs de basquete, NBA, beisebol, hóquei e vôlei), as partidas (`legs`, com pênaltis), `aggregate` (ida e volta), `wins` (série), `penalties`, `winner_id` e `status`. Playoffs que o fornecedor divide por semana viram uma fase só, separada pela profundidade de cada time. Cache: 1 h, curto com jogo ao vivo ou começando em até 2 h (`eventsTtl`), tags `competition:<id>`, `standing:<season>` e `event` |
| `GET /v1/competitions/{id}/context` | O que está em jogo: líder, G4/G6, Z4, mata-mata, chaveamento, próximos confrontos decisivos |
| `GET /v1/venues/{id}` | Estádio/circuito/arena: nome atual (curadoria vence o fornecedor), `provider_name` (nome cru do fornecedor) e `former_names` (`{ name, from, until, origin, confidence }`: curadoria `high` primeiro, depois pistas do fornecedor `low`). `home_teams` são os times que mandam jogos ali (`{ id, name, logo, … }`), só dos esportes do plano |

Convenções implementadas:

- Listas completas: `{ "data": [...] }` (`/v1/sports`, `/v1/countries`). Listas paginadas: `{ "data": [...], "next_cursor": "..." | null }` — envie `?cursor=<next_cursor>`; `limit` de 1 a 200 (padrão 50). Detalhes são o objeto sem envelope.
- `/v1/competitions`: filtros `sport`, `country` (código, case-insensitive), `tier` (1–3) e `q` (≥ 2 caracteres; busca em nome oficial, slug, labels e apelidos da base semântica); ordenação por `tier`, nome oficial e id. Cada item traz `name` (localizado), `official_name`, `nicknames` (localizados), `country`, `logo` e `current_season`.
- `/v1/competitions/{id}` aceita **UUID ou slug** e traz `seasons` (mais recente primeiro), `trophy_nickname` e `external_ids` (só IDs de fontes abertas, como Wikidata, F1DB e FEI: o fornecedor comercial de dados não aparece na API pública, decisão de 04/12/2026, #1736).
- Standings: `{season}` é o ano (`2026`) ou `current`; tabela vazia → `groups: []` (a temporada existe, a tabela ainda não foi sincronizada). `updated_at` respeita `?tz`.
- Assets (`logo`, `flag`, `image`): `ASSETS_PUBLIC_BASE_URL` + `core.asset.storage_key` quando o asset já foi espelhado; senão, a `source_url` original.
- `GET /v1/competitions/{id}/context?season=current|AAAA` (padrão `current`) — o que está em jogo, a partir de `core.standing`, das partidas do `core` e do regulamento (`config/rules/<slug>.yaml`, [docs/rules](rules/README.md)):
  - `format` do regulamento (`league`, `cup`, `league_phase`, `groups_and_knockout`; `null` sem arquivo próprio);
  - `groups[]`: por tabela/grupo, `leader` e `zones` (`id`, `kind`, `label` localizado, faixa `from`–`to` e os times que estão nela agora). Sem regulamento, as zonas saem das faixas contíguas de `description` do fornecedor;
  - `bracket[]`: fases de mata-mata em ordem, com os confrontos (`participants`, `legs` com perna 1/2, `aggregate`, `winner_id` e `status` `scheduled`/`in_progress`/`decided`). Com regulamento de ida e volta, o confronto só é dado como decidido com as duas pernas no `core`; o vencedor sai do agregado, depois dos pênaltis da última perna e, por fim, do `winner` do fornecedor;
  - `decisive_events[]`: até 10 próximos jogos (não encerrados, a partir de 3 h atrás) com stakes decisivos (título, vaga, rebaixamento, eliminação, mata-mata) ou finais, por `importance`.

#### 3.1.1 Navegação por país (`apps/api/src/routes/v1/navigation.ts`)

Um país participa de confederações e de campeonatos que outros países também jogam (Libertadores e Sul-Americana para os dez da CONMEBOL). O modelo vem de dois arquivos versionados, validados por `packages/geo` (Zod + testes que cruzam com `config/competitions/*.yaml`):

- [`config/geo/confederations.yaml`](../config/geo/confederations.yaml) — as seis confederações com os 218 membros da FIFA (código de país da api-sports, incl. `GB-ENG`/`GB-SCT`/`GB-WLS`/`GB-NIR` e `XK`; código COI; nome `en`/`pt-BR`/`es`), as regiões dos catálogos dos outros esportes (`SOUTH-AMERICA` → CONMEBOL…) e a ordem dos 12 esportes. Os **países da navegação não ficam no YAML**: vêm do catálogo no banco, os que têm liga nacional do futebol no catálogo ativo (tier 1–2 de `core.competition`, sem estaduais e regionais), agrupados pela confederação deste arquivo (`packages/explore`, `countries.ts`). Ordem: confederação (a do arquivo), peso da liga principal no catálogo (tier, depois a posição em `featured`) e nome; no resumo da home, os jogos dos próximos 7 dias desempatam antes do nome. Hoje são 20: os 10 da CONMEBOL, México e EUA, Inglaterra, Espanha, Itália, Alemanha, França, Portugal e Holanda, e Arábia Saudita (AFC). Bélgica, Escócia e Turquia só têm ligas tier 3 (espelho) e ficam de fora até entrarem no catálogo.
- [`config/geo/competition-scope.yaml`](../config/geo/competition-scope.yaml) — por esporte, as competições internacionais com `scope` (`continental_clubs`, `national_teams`, `world_clubs`) e participantes (`confederations`, com `FIFA` = global, e/ou `countries`: convidados da Copa América, México e EUA na Leagues Cup). Competições fora do catálogo (Supercopa da UEFA, Intercontinental, Copa Ouro, Finalíssima) casam pelo `api_sports_id` em `core.provider_map`. `featured` dá a ordem editorial das domésticas (Brasileirão e Copa do Brasil antes dos estaduais), e a primeira de cada país é a liga principal: todo país com liga nacional no catálogo tem a primeira divisão ali (o teste de `packages/geo` cobra; sem ela, duas ligas do mesmo tier caíam no desempate por jogos no ano e a Liga Portugal 2 virava a liga principal de Portugal); `excluded` tira da navegação o que não tem recorte por país (amistosos de clubes, F1, MMA).

`pnpm --filter @galaxie/ingestor geo:seed` (também roda ao fim do `bootstrap:catalog`) grava em `core.country` a confederação, o código COI e os nomes pt-BR/es, preservando o `en` do fornecedor; é idempotente, não gasta cota e não cria país (os da navegação já existem: a liga do catálogo só é gravada com o país). A API usa o YAML como fallback (nome, confederação) quando o banco ainda não tem o dado.

| Rota | Resposta |
|---|---|
| `GET /v1/navigation` | `sports[]` — os 12 esportes na ordem do menu (futebol primeiro): `slug`, `name`, `competitions` (todos os tiers), `events`, `has_data` (há competição ou evento no banco), `mirror`; `countries[]` — países da navegação (do catálogo, acima) com `name`, `flag` e `confederation` (`code` + nome localizado); `confederations[]` — seções do menu (CONMEBOL, CONCACAF, UEFA e as outras que tiverem país) com os códigos dos países |
| `GET /v1/countries/{code}` | `code`, `name`, `ioc_code`, `flag`, `confederation` e `in_navigation` (tem liga nacional no catálogo). Código ISO2 ou extensão (`GB-ENG`), em qualquer caixa; fora do banco e do config/geo → 404 |
| `GET /v1/countries/{code}/competitions` | `country` + `sports[]` (futebol primeiro; só esportes com alguma competição), cada um com `groups[]` na ordem `domestic` → `continental_clubs` → `national_teams` → `world_clubs` (grupo vazio é omitido), com `label` localizado e `competitions[]` no formato de `/v1/competitions` + `scope` e `confederations`. Domésticas: `country_code` = país e `tier ≤ max_tier` (padrão 2 = catalogadas; 3 traz todo o espelho). Ordem no grupo: tier, posição editorial (ordem do arquivo de escopo ou `featured`) e nome |

Todas exigem `core_data`, aceitam `?locale`/`Accept-Language` (nomes de país e de confederação com a cadeia `es-XX → es → en`; nome de competição nacional sempre no idioma do país dela, §1.1) e ficam 24 h no cache (tags `country`, `competition`, `season`, `sport`). As contagens de eventos de `/v1/navigation` podem atrasar até o TTL (a rota não é purgada a cada evento).

```bash
curl -H "x-galaxie-key: $KEY" "http://localhost:8080/v1/countries/BR/competitions?sport=football&locale=pt-BR"
```

```json
{
  "country": { "code": "BR", "name": "Brasil", "ioc_code": "BRA", "flag": "https://cdn…/api-sports/flags/br.svg",
               "confederation": { "code": "CONMEBOL", "name": "CONMEBOL (América do Sul)" }, "in_navigation": true },
  "sports": [{
    "sport": { "slug": "football", "name": "Futebol" },
    "groups": [
      { "scope": "domestic", "label": "Competições nacionais", "competitions": ["Brasileirão Série A", "Copa do Brasil", "Campeonato Baiano", "…"] },
      { "scope": "continental_clubs", "label": "Copas continentais de clubes", "competitions": ["Libertadores", "Copa Sul-Americana", "Recopa Sul-Americana"] },
      { "scope": "national_teams", "label": "Seleção", "competitions": ["Copa do Mundo", "Eliminatórias Sul-Americanas", "Copa América", "…"] },
      { "scope": "world_clubs", "label": "Mundiais de clubes", "competitions": ["Mundial de Clubes", "FIFA Intercontinental Cup"] }
    ]
  }]
}
```

(Exemplo resumido: cada item de `competitions` é um objeto completo — `id`, `slug`, `name`, `official_name`, `nicknames`, `tier`, `country`, `logo`, `current_season`, `scope` e `confederations`.)

#### 3.1.2 Resumo da home "Explorar" (`apps/api/src/routes/v1/explore.ts`)

`GET /v1/explore/summary?locale=&tz=` alimenta a primeira tela da demo sem N+1: uma chamada traz, para os 12 esportes e os países da navegação (§3.1.1, do catálogo no banco; o job grava a lista junto com o resumo), tudo o que os cards mostram. As escolhas e as contas vêm pré-calculadas de `core.explore_summary` (#596; job `explore-summary` do ingestor, código em `packages/explore`, com as escolhas em funções puras e testadas); a rota lê numa consulta, aplica o recorte de esportes do plano e junta por id nomes, logos e os jogos em destaque (`apps/api/src/explore/summary.ts`). Com o pré-cálculo velho (mais de 30 min) segue servindo ele, com um aviso; sem pré-cálculo ou com ele acima de 24 h, faz a mesma conta na requisição: sete consultas em lote, nenhuma por esporte ou por país ([docs/04 §2.3](04-modelo-de-dados.md#23-derivados-para-leitura)).

| Campo | Conteúdo |
|---|---|
| `window` | `from`/`to` (UTC) da janela de próximos jogos: 7 dias a partir de agora |
| `sports[]` | Na ordem do menu: `competitions` (catálogo, tier 1–2), `participants` (times, seleções, pilotos, equipes ou lutadores no banco), `upcoming` (jogos que começam na janela, sem adiados, cancelados e abandonados), `live` (em andamento agora, com a regra de `/v1/events/live`: dado parado além do horário previsto não conta) e `top_competitions` (até 4: primeiro as que tiveram jogos nos últimos 12 meses, depois menor tier, maior `prestige` e mais jogos — `id`, `slug`, `sport`, `name` localizado, `type`, `tier`, `logo`) |
| `countries[]` | Na ordem do menu, com `name`, `flag` e `confederation`: `competitions` (domésticas catalogadas, todos os esportes), `main_competition` (a liga de futebol do país: só ligas, menor tier, ordem de `featured` em config/geo, depois mais jogos), `top_teams` (até 5 clubes de futebol do país: os da base semântica primeiro, depois a soma de `importance` dos jogos dos últimos 12 meses; com `logo` e `colors` do escudo), `upcoming` e `live` (jogos da competição do país ou com participante do país, o mesmo recorte de `/v1/events?country=`) e `highlight` |
| `countries[].highlight` | O próximo jogo (na janela) de maior relevância no mercado do país: `Event` completo, como em `/v1/events/{id}`, com `relevance.market` = código do país (bônus de §3.2 e docs/06 §3.2). A relevância empata muito (toda rodada da liga soma o mesmo bônus), então o desempate é: mais clubes de `top_teams` em campo, jogo da `main_competition` e, por fim, o mais cedo. `null` sem jogo do país na janela |
| `confederations[]` | Seções (CONMEBOL, CONCACAF, UEFA e as outras que tiverem país) com os códigos dos países, como em `/v1/navigation` |

Exige `core_data`. Os esportes do plano do tenant limitam os jogos contados e os destaques; o catálogo é o mesmo para todos. Cache de **60 s** (tags `sport`, `competition`, `country`, `asset`): de propósito sem a tag `event`, para um placar não purgar o resumo inteiro, então `upcoming` e `live` envelhecem no máximo um minuto. Em `es-AR`/`es-XX` os nomes seguem a cadeia `es-XX → es → en` (competição nacional: sempre no idioma do país dela, §1.1); `starts_at` do destaque respeita `?tz`.

```bash
curl -H "x-galaxie-key: $KEY" "http://localhost:8080/v1/explore/summary?locale=pt-BR&tz=America/Sao_Paulo"
```

```json
{
  "generated_at": "2026-10-22T19:54:29.317Z",
  "window": { "from": "2026-10-22T19:54:29.317Z", "to": "2026-10-29T19:54:29.317Z" },
  "sports": [
    { "slug": "football", "name": "Futebol", "competitions": 76, "participants": 9094, "upcoming": 378, "live": 3,
      "top_competitions": ["Liga dos Campeões", "Libertadores", "Copa do Mundo", "Liga Europa"] }
  ],
  "countries": [
    { "code": "BR", "name": "Brasil", "flag": "https://cdn…/flags/br.svg",
      "confederation": { "code": "CONMEBOL", "name": "CONMEBOL (América do Sul)" },
      "competitions": 18, "main_competition": "Brasileirão Série A",
      "top_teams": ["Palmeiras", "Flamengo", "Vasco DA Gama", "Fluminense", "Corinthians"],
      "upcoming": 51, "live": 1,
      "highlight": { "participants": ["Santos", "Palmeiras"], "starts_at": "2026-10-28T19:30:00-03:00",
                     "relevance": { "market": "BR", "score": 97, "bonus": 10, "reasons": ["team_from_market", "domestic_competition"] } } }
  ],
  "confederations": [{ "code": "CONMEBOL", "name": "CONMEBOL (América do Sul)", "countries": ["BR", "AR", "…"] }]
}
```

(Exemplo resumido: competições e clubes são objetos completos, e `highlight` é o `Event` inteiro.)

#### 3.1.3 Agenda dos próximos dias (`apps/api/src/explore/agenda.ts`)

`GET /v1/explore/agenda?locale=&tz=&sport=&country=&competition=&day=&market=&limit=&cursor=` lista os jogos que o resumo conta, com a **mesma consulta** (`selectWindowEvents`), a mesma janela (agora até +7 dias, fim exclusivo) e as mesmas regras: sem adiados, cancelados, abandonados e encerrados; `country` é a competição do país ou um participante do país. Sem filtro, `total` é a soma de `sports[].upcoming` do resumo; com `country=BR`, é o `countries[BR].upcoming`.

| Campo | Conteúdo |
|---|---|
| `total` | Jogos da janela com os filtros |
| `days[]` | Cada dia civil que a janela toca, no fuso `tz`, com a contagem (zero incluído) |
| `day` | O dia dos jogos em `data`: o pedido (`day`) ou o primeiro com jogos |
| `facets` | Contagens para os filtros (`sports`, `countries` da navegação, `competitions` com mais jogos), cada uma com os outros filtros aplicados |
| `highlights[]` | Até 6 jogos de maior relevância no mercado (`market`; sem mercado, maior importância), com `relevance`. A nota é a exata (a de `/v1/events/{id}`), calculada sobre os 30 jogos mais importantes da janela e os 30 mais importantes do país do mercado |
| `data[]` | Os jogos de `day`, por horário; `next_cursor` pagina dentro do dia |

Exige `core_data`; os esportes do plano limitam os jogos, como no resumo. Cache de **60 s**, como o resumo.

### 3.2 Eventos

| Método e rota | Descrição |
|---|---|
| `GET /v1/events?date=&from=&to=&sport=&competition=&team=&country=&status=&importance_min=&market=&relevance_min=&stakes=&include=` | Agenda multiesporte paginada por cursor, ordenada por `starts_at`, `importance` ou `relevance`; `include=broadcasts` traz o onde assistir de cada jogo no mercado |
| `GET /v1/events/live?sport=&competition=&market=&stakes=` | Eventos ao vivo |
| `GET /v1/events/{id}?market=&stakes=` | Evento completo: participantes, placar, estado, momentum, clássico, contexto, importância, relevância no mercado e em todos os mercados ativos (`relevance_by_market`) |
| `GET /v1/events/{id}/timeline` | Minuto a minuto: lances com peso de momento-chave, placar parcial, marcos do jogo e disputa de pênaltis cobrança a cobrança; instantes em UTC (§3.2.1) |
| `GET /v1/events/{id}/lineups` | Escalações e formação |
| `GET /v1/events/{id}/stats` | Estatísticas por time e jogador |
| `GET /v1/events/{id}/sidelined` | Desfalques de cada time: lesionados, suspensos e dúvidas, com motivo e previsão de volta |
| `GET /v1/events/{id}/where-to-watch?country=BR&region=SP` | Opções de transmissão (§4) |
| `GET /v1/events/{id}/context?locale=pt-BR` | Cenário pré-jogo / resumo pós-jogo gerado por IA, com fontes |
| `GET /v1/events/{id}.ics` | Arquivo de calendário |
| `GET /v1/events/{id}/h2h` | Histórico do confronto (do espelho, sem nova chamada) |
| `GET /v1/events/{id}/card` | Card de MMA da luta: card principal, preliminares e preliminares iniciais |
| `GET /v1/events/{id}/predictions` | Palpite do jogo (futebol): chances de cada resultado, linhas de gols e comparação dos times (§3.2.2) |
| `GET /v1/events/{id}/odds?market=` | Odds pré-jogo em consenso entre as casas, por mercado (módulo add-on `odds`; §3.2.2) |

**Temporada do jogo.** O evento traz `season` (`year`, `label`, `current`), ou `null` quando o catálogo não tem a temporada. `year` é o valor de `{season}` nas rotas `/v1/competitions/{id}/seasons/{season}/…`: a tela de um jogo passado abre a tabela daquela temporada, e não a atual (#2531).

**Datas da agenda.** `date`, `from` e `to` (também em `/v1/teams/{id}/events`) e `day` de `/v1/explore/agenda` aceitam só dias que existem no calendário: `2026-02-31`, `2026-04-31` ou `2026-02-29` (ano não bissexto) respondem 400 `INVALID_PARAMS` (`message: "date does not exist"` em `date`/`day`). Antes, a API normalizava a data e devolvia os jogos de outro dia (31/02 virava 03/03); o cliente que montava a data por conta própria precisa validá-la ou tratar o 400.

Exemplo de evento canônico:

```json
{
  "id": "0192c7e2-6c1f-7a33-9a51-5b3e0f7c2d10",
  "sport": "football",
  "competition": { "id": "…", "slug": "libertadores", "name": "CONMEBOL Libertadores", "nickname": "Glória Eterna" },
  "stage": { "kind": "semi_final", "leg": 2, "name": "Semifinal · Volta" },
  "starts_at": "2026-10-22T00:30:00Z",
  "status": "scheduled",
  "momentum": "today",
  "participants": [
    { "side": "home", "id": "0192c7e2-…-palmeiras", "name": "Palmeiras", "logo": "https://assets.galaxiesports.com/api-sports/football/teams/121.png?v=9879fc79",
      "nickname": "Verdão",
      "fan_tags": [{ "code": "advances_with_draw", "priority": 34, "text": { "pt-BR": "Avança com empate" } }],
      "cheer": { "text": "Avanti, Palestra!", "source_url": "https://pt.wikipedia.org/wiki/Sociedade_Esportiva_Palmeiras" } },
    { "side": "away", "id": "0192c7e2-…-fluminense", "name": "Fluminense", "logo": "https://assets.galaxiesports.com/api-sports/football/teams/124.png?v=1f0c2a7e",
      "nickname": "Tricolor",
      "fan_tags": [
        { "code": "needs_win_by_2", "priority": 31, "text": { "pt-BR": "Precisa vencer por 2 gols" } },
        { "code": "win_by_1_goes_to_penalties", "priority": 36, "text": { "pt-BR": "Vencer por 1 leva aos pênaltis" } }
      ],
      "cheer": null }
  ],
  "score": { "home": null, "away": null, "aggregate": { "home": 2, "away": 1 } },
  "venue": { "id": "…", "name": "Allianz Parque", "city": "São Paulo" },
  "referee": { "name": "Wilton Pereira Sampaio", "country": "Brazil" },
  "derby": null,
  "competition_context": ["semifinal", "knockout"],
  "stakes": [
    { "team": "home", "team_id": "0192c7e2-…-palmeiras", "code": "advances_with_draw", "text": { "pt-BR": "Avança com empate" },
      "phase": "pre_match", "salient": true },
    { "team": "away", "team_id": "0192c7e2-…-fluminense", "code": "needs_win_by_2", "text": { "pt-BR": "Precisa vencer por 2 gols para avançar direto" },
      "phase": "pre_match", "salient": true },
    { "team": "away", "team_id": "0192c7e2-…-fluminense", "code": "win_by_1_goes_to_penalties", "text": { "pt-BR": "Vitória por 1 gol leva a decisão aos pênaltis" },
      "phase": "pre_match", "salient": true }
  ],
  "data_freshness": { "last_valid_at": "2026-10-21T13:00:05Z", "is_stale": false }
}
```

> Os IDs de times acima são ilustrativos; os IDs reais vêm do `provider_map` após o bootstrap. Os códigos de `stakes` e seus textos nos 8 mercados e em `en` estão catalogados em [docs/rules](rules/README.md#catálogo-de-códigos); a tabela código → tag do torcedor (`fan_tags`), em [docs/rules/tags-torcedor.md](rules/tags-torcedor.md).

Convenções implementadas (`apps/api/src/routes/v1/events.ts`, montagem em `apps/api/src/events/builder.ts`):

- **Agenda** `GET /v1/events`: `{ data, next_cursor }`, `limit` 1–200 (padrão 50). `date` é o dia civil no fuso `tz` e tem precedência; `from`/`to` aceitam dia civil (início/fim inclusivo do dia no fuso) ou instante ISO 8601; **sem nenhum dos três, a agenda começa hoje** (no fuso). `competition` aceita UUID ou slug; `team` é o UUID do participante; `venue` é o UUID do local; `country` casa o país da competição **ou** de um participante; `status` é lista separada por vírgulas; `importance_min` 0–100. `order=starts_at` (padrão, crescente; cursor `starts_at,id`) ou `order=importance` (decrescente, depois horário; cursor `importance,starts_at,id`). Tenant com `sports` restritos só vê esses esportes; pedir outro → 403.
- **Onde assistir na lista** (`include=broadcasts` em `/v1/events` e `/v1/events/live`, #676): cada evento ganha `broadcasts: { country, status, channels[] }` no mercado (`market` ou o único do plano; sem mercado → 400), sem uma chamada por jogo. Exige o módulo `where_to_watch` (403 `MODULE_NOT_IN_PLAN`) e o mercado no plano (403 `MARKET_NOT_IN_PLAN`). `status` olha todas as regiões, como o detalhe sem `region`: `confirmed` (canais confirmados, com o canal do jogo pela mesma precedência do detalhe), `to_confirm` (detentores sem o jogo confirmado) ou `unknown` (nada gravado). `channels[]` são os nacionais, ou os regionais quando o jogo só tem esses, um por emissora/canal: `{ id, name, medium, logo, logo_dark }` (`id` da biblioteca ou, sem emissora conhecida, o da opção). Regiões, fontes, plataformas e os detentores sem opção gravada ficam em `GET /v1/events/{id}/where-to-watch`. O cache da lista passa a 60 s e é purgado pelas tags `where_to_watch:<evento>` e `broadcaster`. `/v1/teams/{id}/events` não aceita `include`. Valor desconhecido em `include` → 400.
- **Importância e relevância** (docs/06 §3.1 e §3.2): `importance` (0–100) é global, gravada pelo ingestor, com `importance_breakdown: { tier, phase, derby, decisive, prestige, flags }` (soma limitada a 100; `flags` ⊂ `title`, `relegation`, `elimination`, `qualification`; `null` em evento ainda não recalculado). `relevance: { market, score, bonus, reasons, details }` é calculada na requisição para o mercado de `market` (ISO2, qualquer caixa; inválido → 400) ou, sem ele, para o único mercado do plano do tenant; sem mercado, `null`. Bônus: +10 participante do país, +5 competição do país ou continental da confederação (globais não contam), +5 semifinal de mata-mata cuja outra semifinal tem um time do país (define o adversário dele na final ou, decidida a outra semi e com disputa de 3º lugar, no 3º lugar), teto 10; mais a audiência da competição no país (`config/geo/market-audience.yaml`, 0–40: liga nacional no próprio país +35, Premier League e LaLiga +20…), fora do teto; `bonus` = bônus do país + audiência (0–50) e `score = min(100, importance + bonus)`; `reasons` ⊂ `team_from_market`, `domestic_competition`, `continental_competition`, `decides_final_opponent`, `decides_third_place_opponent`, `market_audience` (lista que pode crescer: trate código desconhecido como genérico). `details[]` repete cada motivo com `points` (do motivo isolado; a soma pode passar do teto), `text` no locale da resposta e `participant` (`{ id, name }` do time da outra semifinal; `null` nos demais). No detalhe (`GET /v1/events/{id}`), `relevance_by_market[]` traz a mesma conta em todos os mercados ativos (`markets` de `config/geo/confederations.yaml` mais os do plano do tenant), da maior nota para a menor; nas listas é `null`. Nas listas (`/v1/events`, `/v1/teams/{id}/events`), `relevance_min` filtra e `order=relevance` ordena (decrescente, depois horário; cursor `relevance,starts_at,id`) — ambos exigem mercado (sem ele → 400). O mercado entra no `vary` do cache; não precisa estar entre os mercados do plano (a relevância usa só dados públicos do catálogo).
- **Jogo provisório** (docs/04 §3.4.1): anunciado oficialmente e ainda não publicado pelo fornecedor. Aparece em todas as listas como qualquer jogo, com `provisional: { announced_by, time_confirmed, sources[], note }` (nos demais, `null`). Com `time_confirmed: false`, só a data vale: `starts_at` traz o meio-dia no fuso do local e `status_detail` é `TBD` — mostre "horário a confirmar". Quando o fornecedor publica, o **mesmo `id`** vira oficial e `provisional` passa a `null`. Na busca, provisórios entram até 90 dias à frente (`event.provisional: true`); no Explorar, cada país traz até 2 em `announced[]`.
- **Ao vivo** `GET /v1/events/live`: `{ data }` (até 500) com `status` `live`, `break` ou `suspended`, por importância; TTL 10 s. A lista é "ao vivo de verdade": fica de fora o que o relógio dos eventos (`events-clock`, docs/04 §3.1) já teria encerrado — `live`/`break` **sem dado fresco** do fornecedor (`is_stale` ou última leitura há mais de 10 min) depois de `ends_at_expected` — e o `suspended` parado há mais de 24 h depois do fim previsto. Assim um job do relógio parado não deixa a lista cheia de jogos "ao vivo" com placar vazio. Ainda dentro da janela, um jogo que entrou em `live` só pelo horário (`temporal_fallback`, sem confirmação do fornecedor) aparece com `score` nulo e `data_freshness.is_stale: true`: o placar é desconhecido, não 0 × 0.
- **Evento**: `competition` com `nickname` (primeiro apelido de `semantic.competition_profile` no locale; `null` quando o perfil está abaixo do piso editorial `SEMANTIC_MIN_REVIEW_STATUS`, que vale também para o nome, §3.3.1) e `logo`; `stage.name` localizado (`core.stage.name`) com a perna — `Semifinal · Volta` / `Semifinales · Vuelta`. A perna vem do confronto: duas partidas do mesmo par na mesma fase (a mais antiga é a ida); com regulamento de jogo único, não há perna. `score` traz `halftime`, `extratime`, `penalty` e `aggregate` (só no jogo de volta, com a ida encerrada: ida + placar atual da volta, nos lados da volta). `participants[]` com `logo`, `nickname` (primeiro apelido da base semântica) e `winner`; `clock` e `status_detail` do fornecedor; `importance` gravada pelo ingestor; `momentum` calculado no fuso pedido (docs/04 §3.2).
- **`derby`**: `{ slug, name (localizado), intensity }` de `core.event.derby_id`.
- **`venue`** e **`referee`** (lista e detalhe): `venue` = `{ id, name, city }` de `core.venue` (estádio e cidade) ou `null`; `referee` = árbitro principal de `core.football_fixture.referee` (`fixture.referee` da api-sports, "Nome, País"), separado em `{ name, country }` — `country` é o trecho depois da última vírgula, como o fornecedor escreve (ex.: `Brazil`), ou `null` sem sufixo. Sem escala (ou fora do futebol) → `null`.
- **`competition_context`**: `regular` (pontos corridos/grupos/fase de liga), `knockout`, `semifinal`, `final`, `playoff` (pela fase), `derby`, `lead` (um dos dois é o 1º da tabela), `title`/`relegation` (quando algum stake trata disso).
- **`stakes`**: só para competições **com regulamento próprio** em `config/rules` (sem arquivo, nada é afirmado). Mata-mata (antes e durante o jogo): `knockoutStakes` com as regras da fase (`knockout_round` "1st Round" → `first_round` no YAML); a volta exige a ida encerrada no `core`. Pontos corridos: `leagueMatchStakes` com a tabela de `core.standing` (o grupo que contém os dois times; com dois rótulos de grupo para a mesma liga, vale o de mais jogos somados) e os demais jogos da mesma rodada. Cada item traz **`phase`** e **`salient`**:
  - **Saliência** (padrão): para cada time, no máximo 3 códigos por fase, os mais relevantes; o improvável sai. Um código de briga (título, rebaixamento, eliminação, vaga) só fica se a distância do time para ela, em pontos, cabe em `max(3, ⅓ × pontos em disputa)` (pontos em disputa = jogos restantes × pontos da vitória): com 7 rodadas por jogar, o 2º colocado a 34 pontos do Z4 não "ainda corre risco de rebaixamento" e o 12º a 15 pontos do G4 não "ainda pode garantir a Libertadores". "Garante ao menos X" sai quando há título ou vaga melhor em jogo. Ordem: decididos > decisivos > disputas > situação ([regra completa e testes](rules/README.md#35-saliência-o-que-mostrar-para-cada-time)). Mata-mata e `both` não são cortados. **`?stakes=all`** devolve a lista completa do motor, com `salient: true` nos escolhidos (os códigos não mudam; o cache varia por esse parâmetro). `competition_context` (`title`, `relegation`) segue a lista saliente.
  - **Jogo encerrado de pontos corridos**: o que estava em jogo (`phase: "pre_match"`, com a tabela de **antes** do jogo: a atual menos este jogo e os que começaram no mesmo instante ou depois) e o que o resultado mudou (`phase: "result"`, tabela de antes + só este jogo): posição (`moved_up_to_13` "Subiu para o 13º lugar", `stayed_at_17`), zona (`climbed_out_of_relegation`, `dropped_into_relegation`, `entered_sudamericana`, `left_libertadores_group_stage`, `took_the_lead`), garantias e perdas matemáticas (`clinched_title`, `clinched_safety`, `relegation_confirmed`, `lost_title_chance`, `lost_sudamericana_chance`…) e distância para as zonas depois do jogo (`points_behind_sudamericana_1` "Fica a 1 ponto da vaga para a Sul-Americana", `points_above_relegation_5`, `points_below_safety_2`, `points_behind_leader_2`, `points_ahead_at_top_3`; [catálogo](rules/README.md#catálogo-de-códigos), [regra](rules/README.md#34-jogo-encerrado-o-que-o-resultado-mudou)). Se a tabela atual não bate com os resultados encerrados da temporada (tabela desatualizada), nada é afirmado: `[]`. Mata-mata encerrado continua sem stakes (o desfecho do confronto está no resumo pós-jogo). Ex.: Vasco 3 × 2 Corinthians (rodada 32 de 2026) → Vasco `at_risk_of_relegation` (antes), `moved_up_to_13`, `points_behind_sudamericana_1`, `points_above_relegation_5` (resultado); Corinthians `at_risk_of_relegation`, `points_below_safety_2`, `stayed_at_17`.
  - Demais regras: `text` traz só o locale da resposta. Dados incompatíveis com o regulamento (ex.: mais jogos que o previsto) → `[]`. Cada stake traz `team_id` (o `participants[].id` do lado em `team`; `null` quando `team` é `both`), para o cliente agrupar por time sem depender do mando. **Final** (o confronto decide o título, `decides_title`): ninguém avança, quem vence é campeão; os códigos de avançar saem nas variantes de título (`needs_win_for_title` "Vitória no tempo normal dá o título", `wins_title_with_draw` "Empate dá o título", `needs_win_by_2_for_title`…; [catálogo](rules/README.md#catálogo-de-códigos)). Fora da final, os códigos não mudam. **"Busca o tetra"**: em final ou jogo que pode dar o título, cada time com contagem confiável ganha `seeks_title_{n}` (n = título buscado: `seeks_title_4` "Busca o tetracampeonato" / "Va por el tetracampeonato"), com `titles: { won, seasons, source: "wikidata" }` (ex.: `{ "won": 3, "seasons": ["1999", "2020", "2021"] }`). Os títulos vêm de `core.competition_title` (Wikidata P1346 por edição, com correções curadas documentadas) e só contam se decididos antes da partida, com o time ligado ao QID do Wikidata e a lista de campeões completa até a temporada anterior; senão, o código não sai ([regras](rules/README.md#33-histórico-busca-o-tetra)).
- **`participants[].fan_tags`** (tags do torcedor; só antes e durante o jogo): até 3 rótulos curtos (~30 caracteres), do ponto de vista de quem torce para aquele time, derivados dos `stakes` por uma tabela fixa (`fanTags` em `@galaxie/rules`; tabela completa em [docs/rules/tags-torcedor.md](rules/tags-torcedor.md)) — nada é gerado livremente. Cada item: `code` (o stake de origem), `priority` (menor = mais importante) e `text` no locale da resposta. Stakes `both` valem para os dois participantes; tags de texto idêntico são fundidas (fica a mais relevante); ordem por faixa: título (10–19) > rebaixamento (20–29) > eliminação/classificação no mata-mata (30–39) > vaga continental/acesso (40–49) > demais (50+). Em pontos corridos, as tags de mera possibilidade exigem proximidade real na tabela (`core.standing`): "Na briga pelo título" só até max(6, rodadas restantes) do líder; "Luta contra o rebaixamento" e as tags de permanência ("Vitória garante a permanência", "Pode se salvar hoje", "Livre do rebaixamento") só na zona ou até 6 pontos acima do primeiro time dentro dela; "De olho na X" só até max(6, rodadas restantes) do último time dentro da zona. Os `stakes` continuam matemáticos e as tags decisivas ("Pode ser campeão hoje", "Vencer ou cair") valem sempre ([regras](rules/tags-torcedor.md#relevância-para-o-torcedor-pontos-corridos)). Sem stakes (jogo encerrado, competição sem regulamento) → `[]`. Exemplos: `in_title_race` → "Na briga pelo título" / "En la pelea por el título"; `at_risk_of_relegation` → "Luta contra o rebaixamento"; `can_qualify_for_libertadores_group_stage` → "De olho na Libertadores"; `qualifies_for_sudamericana` → "Garantido na Sul-Americana".
- **`participants[].cheer`**: grito curto da torcida, da base semântica (`semantic.team_profile`, o mesmo perfil do `nickname`): primeiro `copy_hints.<locale>.cheer` (locale exato, o locale do próprio clube quando é o mesmo idioma — gritos do Boca em es-AR também para es-MX — e depois o idioma; pt-BR não cai para espanhol), depois `rallying_cries`. Só passa texto aprovado por `checkChant` sem erro nem aviso — letra de hino ou canção nunca é servida. `{ text, source_url? }` (`source_url` = primeira fonte do perfil) ou `null`. Como o `nickname`, não aplica o piso editorial de `SEMANTIC_MIN_REVIEW_STATUS`.
- **Card personalizado pelo clube do torcedor**: o parceiro que conhece o clube do usuário (perfil, favorito) escolhe o participante pelo `id` e monta o card de chamada da partida com `fan_tags[0]` (ou as três) e, se houver, o `cheer`. Em Palmeiras × RB Bragantino (rodada 32 de 2026), o torcedor do Palmeiras vê "Na briga pelo título" e "Avanti, Palestra!"; o do Bragantino, 9 pontos acima do Z4, não recebe "Luta contra o rebaixamento" (fica com o grito "Vamos, Massa Bruta!"), enquanto o do Vitória, 5 pontos acima, recebe. As frases completas (`stakes` filtrados por `team_id`) servem para o detalhe do card.
- **`/timeline`** (minuto a minuto, §3.2.1): `core.event_incident` na ordem do fornecedor (`sequence`), com `team` (lado e logo), `player`/`assist` (`id` do `core.person`, ou `null` com o nome do fornecedor; foto, camisa e posição da escalação) e `comments`; mais `kind`, `clock`, `occurred_at`, peso de momento-chave, placar parcial, marcos e disputa de pênaltis. Os campos antigos continuam iguais (mudança aditiva).
- **`venue.timezone`** (lista e detalhe): fuso IANA do local, quando conhecido — país do local (ou, sem ele, do mandante e da competição) e, nos países com vários fusos (Brasil, México, EUA…), a cidade. Sem certeza → `null`. É só conveniência de exibição: nenhum instante da API depende dele.
- **`/lineups`** e **`/stats`**: do detalhe da partida (`core.football_fixture.detail`); IDs do fornecedor resolvidos para os nossos via `provider_map` (times e pessoas, com foto). Sem detalhe sincronizado: `available: false` e listas vazias. NBA, basquete, futebol americano, AFL e MMA: de `core.sport_event_detail.detail` (`box_score` e `team_stats`, #2704), ver abaixo. Outros esportes: `available: false`.
- **`/sidelined`** (desfalques, issue #830; futebol e, com as regras de "Desfalques no futebol americano" abaixo, futebol americano; outros esportes `available: false`): junta duas fontes sem chamar o fornecedor. (1) A lista do jogo (`injuries`), que fica só no `raw`: entre as requisições que cobrem o jogo (`injuries?fixture=`, `injuries?date=` do dia do jogo em UTC, como pede o sync diário, e `injuries?league&season` da carga das temporadas), vale só a resposta mais recente, inteira (a lista refeita tira quem voltou; somar respostas antigas traria desfalques que acabaram), filtrada por `fixture.id`; uma resposta vazia de `injuries?fixture=` conta como lista publicada, mas as do dia e da liga só valem se trouxerem algum item do jogo (elas listam só os jogos com lista, das ligas com cobertura de lesões); `type` "Questionable" vira `status: "doubtful"`, o resto `"out"`. (2) O histórico `core.person_sidelined` (`sidelined?players`) dos jogadores do elenco atual, aberto na data do jogo: começou até ela e termina nela ou depois; sem fim, vale por 120 dias do início. O histórico só entra se o fornecedor foi consultado (`sidelined`) nos últimos 14 dias; parado, ele fica de fora e vale só a lista do jogo. O mesmo jogador nas duas fontes fica com a do jogo (`source: "match"`) e herda `since`/`until` do histórico. `category` (`injury`, `suspension`, `illness`, `other`) sai do texto do fornecedor; `reason` é o texto cru e `reason_label` o motivo no locale (os comuns traduzidos; desconhecido em pt/es vira a categoria). Ordem: fora antes de dúvida, a volta mais distante (ou sem previsão) primeiro, depois o nome. Antes do início do jogo, a resposta bem-sucedida mais recente decide mesmo sem o jogo: a lista mais antiga deixa de valer e o jogo fica sem lista. Depois do início, vale a resposta bem-sucedida mais recente que contém o jogo (a última foto dele). `available: false` = nenhuma lista do fornecedor que cubra o jogo e nenhum afastamento em aberto nos elencos (desconhecido, não "nenhum desfalque"); histórico encerrado não é cobertura. Cada item de `teams` tem o seu `available`: sem lista do jogo, o time sem afastamento em aberto vem `false` mesmo que o adversário tenha. Cache 1 h (5 min a menos de 24 h do jogo), tags `event:<id>`, `participant:<id>` e `roster`.
- **Estatísticas de time no `/stats`** (`teams[].statistics[]`, mudança aditiva): cada item mantém `type` e `value` crus do fornecedor e ganha `code` (código estável), `label` (rótulo no locale da resposta: pt-BR, espanhol e inglês de fallback), `numeric` (`"54%"` → 54, `"0.64"` → 0.64; `null` sem número) e `source`. A normalização fica em `@galaxie/providers` (`normalizeTeamStatistics`) e é a mesma que o agente de resumo pós-jogo lê. Tipos do fornecedor ainda não mapeados vêm com `code: null` e `label` = `type`. Sem "Passes %" mas com passes certos e totais, a API acrescenta `pass_accuracy_pct` com `source: "derived"` (certos ÷ totais, arredondado; `type` repete o código). Códigos:

  | `code` | `type` da api-sports | Rótulo (pt-BR) |
  |---|---|---|
  | `possession_pct` | Ball Possession | Posse de bola |
  | `shots_total` | Total Shots | Chutes |
  | `shots_on_goal` | Shots on Goal | Chutes no gol |
  | `shots_off_goal` | Shots off Goal | Chutes para fora |
  | `shots_blocked` | Blocked Shots | Chutes bloqueados |
  | `shots_inside_box` | Shots insidebox | Chutes dentro da área |
  | `shots_outside_box` | Shots outsidebox | Chutes de fora da área |
  | `xg` | expected_goals | Gols esperados (xG) |
  | `goals_prevented` | goals_prevented | Gols evitados |
  | `passes_total` | Total passes | Passes |
  | `passes_accurate` | Passes accurate | Passes certos |
  | `pass_accuracy_pct` | Passes % (ou derivada) | Precisão de passe |
  | `corners` | Corner Kicks | Escanteios |
  | `free_kicks` | Free Kicks | Tiros livres |
  | `fouls` | Fouls | Faltas |
  | `offsides` | Offsides | Impedimentos |
  | `yellow_cards` | Yellow Cards | Cartões amarelos |
  | `red_cards` | Red Cards | Cartões vermelhos |
  | `saves` | Goalkeeper Saves | Defesas |

  Exemplo: `{ "type": "Ball Possession", "value": "54%", "code": "possession_pct", "label": "Posse de bola", "numeric": 54, "source": "provider" }`.
- **Box score da NBA no `/stats` e no `/lineups`** (#2705, mudança aditiva): `players[].players[].statistics` traz os códigos `minutes`, `points`, `field_goals_made`/`_attempted`, `three_pointers_made`/`_attempted`, `free_throws_made`/`_attempted`, `rebounds_offensive`/`_defensive`/`_total`, `assists`, `steals`, `blocks`, `turnovers`, `fouls` e `plus_minus`, mais `starter` (titular), `position` e `comment` (ex.: não jogou) quando houver. `teams[].statistics[]` é a linha do time (`source: "provider"`) quando ela foi coletada; o que ela não traz é a soma dos jogadores, com `source: "derived"`: os mesmos códigos (sem `minutes` e `plus_minus`) e os aproveitamentos `field_goal_pct`, `three_point_pct` e `free_throw_pct` (convertidos ÷ tentados, uma casa). O `/lineups` separa titulares (`start_xi`) e banco (`substitutes`), sem `formation`, `coach`, `number` nem `grid`; sem os titulares identificados nos dois times, `available: false`, e o `starter` não vem no `/stats` do time em que eles não se conhecem.
- **Estatística por jogo dos outros esportes no `/stats`** (#2704, mudança aditiva). Só aparece o que existe para o jogo: código sem valor não vem, em vez de vir zero. Tempos em segundos.
  - **Basquete** (#2706): os códigos da NBA. Os jogadores vêm sem `steals`, `blocks`, `turnovers`, `fouls`, `plus_minus` e sem a divisão dos rebotes; a linha do time tem todos eles, menos `points`, que é a soma dos jogadores. O `/lineups` separa titulares e banco.
  - **NBA, linha do time** (#2716): além dos códigos do box score, `fast_break_points`, `points_in_paint`, `second_chance_points`, `points_off_turnovers`, `biggest_lead` e `longest_run` (nem todo jogo tem).
  - **Futebol americano** (#2707): times com `first_downs`, `third_downs_made`/`_attempted`, `fourth_downs_made`/`_attempted`, `plays_total`, `yards_total`, `passing_yards`, `pass_completions`, `pass_attempts`, `rushing_yards`, `rushing_attempts`, `red_zone_made`/`_attempted`, `penalties`, `penalty_yards`, `turnovers`, `interceptions`, `fumbles_recovered`, `sacks` e `possession_time`. Cada jogador é uma linha só, com os códigos das funções em que atuou (passe, corrida, recepção, defesa, retornos, chutes). Sem titulares: `/lineups` com `available: false`.
  - **AFL** (#2708): times e jogadores com `goals`, `behinds`, `assists`, `disposals`, `kicks`, `handballs`, `marks`, `tackles`, `hitouts` e `clearances`; `free_kicks` no time, `free_kicks_for`/`_against` e `number` (camisa) no jogador. O nome do jogador depende do elenco já sincronizado; sem ele, `person.id` é `null` e `person.name` vem vazio.
  - **MMA** (#2710): cada lutador é um item de `teams`, com `strikes_total`, `strikes_head`, `strikes_body`, `strikes_legs`, `strikes_power`, `takedowns_landed`/`_attempted`, `submission_attempts`, `knockdowns` e `control_time`. `players` vem vazio.
- **Lances fora do futebol no `/timeline`** (#2709, #2704, mudança aditiva): futebol americano (só pontuações), hóquei (gols e penalidades) e AFL (gols e behinds) usam o mesmo formato, com os `kind` `touchdown`, `field_goal`, `safety`, `goal`, `behind` e `penalty`. `game_period` traz o período (`q1`, `p2`, `ot`) e `minute` conta dentro dele; no futebol americano `minute` é `null` e `clock.display` mostra o tempo que falta ("Q1 6:15"). `detail` traz a descrição da jogada, em inglês, ou o motivo da penalidade; `assists` lista todas as assistências quando há mais de uma. `score_after` só aparece quando o parcial fecha com o placar final (na AFL, o behind forçado pela defesa não entra na lista, então ele costuma vir `null`). No hóquei o jogador vem só com o nome (`id: null`); na AFL, o jogador depende do elenco já sincronizado. Sem marcos (`markers`), bandeiras nem narração.
- **Paradas e melhor volta na F1** (#2711, mudança aditiva): em `participants[].result`, `pit_stops` (`stop`, `lap`, `time`) e `best_lap` (`rank`, `lap`, `time`, `avg_speed` em km/h). Ausentes enquanto não forem coletados.
- **Temporada fora do futebol** (#2704, mudança aditiva):
  - `/v1/teams/{id}/statistics`: basquete, beisebol, handebol, hóquei, rúgbi e vôlei trazem `record` e `goals` (casa, fora, total e média), em que `goals` é o placar do esporte (pontos, corridas, sets). NBA e AFL trazem só `record.played.total` e `statistics[]` (`code`, `label`, `total`, `average`). Os blocos que o esporte não tem vêm `null` ou vazios. A contagem de jogos é a da fonte e pode incluir pré-temporada e playoffs.
  - `/v1/teams/{id}/squad?season=`: basquete, futebol americano e AFL, com `stats: null` (os números ficam no perfil da pessoa).
  - `/v1/people/{id}/overview`: `stats[].statistics` traz os totais por código na NBA (soma dos jogos, com pré-temporada e playoffs) e no futebol americano. Nesses esportes, dos campos fixos só valem `appearances` e `minutes`, e só quando maiores que zero.
- **Desfalques no futebol americano** (#2726): `/sidelined` do time traz a lista atual, coletada há no máximo 8 dias; a do jogo, só nos próximos 10 dias, porque a fonte não guarda a lista de jogos passados. Sem lista recente, `available: false`.
- **Ficha do lutador** (#2734, mudança aditiva): `fighter` em `/v1/teams/{id}`, com apelido, nascimento, altura, peso, alcance, base, categoria, academia e cartel (`record`, `null` quando a fonte não tem).
- **`/h2h?limit=`** (1–50, padrão 10): confrontos **encerrados** entre os dois participantes no `core` (qualquer competição), do mais recente ao mais antigo. Inclui o próprio evento quando ele já terminou: na página de um jogo encerrado, ele está na lista e entra no `summary`, para a barra de vitórias não contradizer o placar da página; antes do apito final (agendado ou ao vivo), o confronto é só o histórico anterior. `summary` (`played`, `draws`, `wins`/`goals` por time; `scope: database`) considera todos os confrontos da base, não só os `limit` da lista. Nunca chama o fornecedor.
- **`/card`** (só MMA; demais esportes → 404): a noite de lutas (fase `fight_card`) da luta, com `card` (`id`, `name`, `starts_at`, `ends_at`) e `fights` (eventos completos) na ordem de exibição — luta principal, card principal, preliminares, preliminares iniciais. Toda luta de MMA traz `fight`: `card`, `segment` (`main_card`/`prelims`/`early_prelims`, pelos blocos de horário do fornecedor e `is_main`), `main_event` (os dois sobrenomes no nome do card), `weight_class` (`code` do fornecedor e nome no locale) e `result` (`method` canônico — `ko`, `submission`, `decision_unanimous`, `decision_split`, `decision_majority`, `disqualification`, `draw`, `no_contest`, `other` —, `method_name` no locale, `detail`, `round`, `time`, `scorecards`; null até o desfecho chegar). Os cantos saem em ordem (`corner_red`, `corner_blue`), o `/h2h` conta vitórias pelo `winner` e a forma do lutador (`/teams/{id}/overview`) usa o vencedor e o método.
- **`/{id}.ics`**: `text/calendar` (RFC 5545) com um `VEVENT`: `UID <id>@galaxiesports.com`, `DTSTART`/`DTEND` em UTC (`starts_at` e `ends_at_expected`), `SUMMARY` "Mandante × Visitante · Competição", `LOCATION`, `STATUS` (`CANCELLED` para cancelado/abandonado, `TENTATIVE` para adiado), linhas CRLF dobradas em 75 octetos. O título segue o locale; os horários não dependem de `tz`.
- **`/context?locale=&kind=scenario|recap`** (módulo `live_intelligence`; `apps/api/src/routes/v1/event-context.ts`): cenário pré-jogo e resumo pós-jogo dos agentes de IA (docs/07 §2.3), lidos de `enrich.event_context` por `readEventContext` (`@galaxie/db`, a mesma leitura dos agentes): a versão vigente por tipo no locale pedido, ignorando as rejeitadas pela revisão editorial — sem fallback entre locales (a copy é por mercado; locale sem texto → `data: []`). Cada item traz `text`, `sentences`, `origin` (`llm` aprovado pelos guardrails ou `fallback` determinístico), `model`, `confidence`, `review_status` (`auto`/`reviewed`), `generated_at` (no `tz`), `fits` (TV/mobile/web) e `sources` (core, regulamento com URL). Sem `kind`, os dois tipos. Evento inexistente → 404; esporte fora do plano → 403. TTL 1 h, purgado por `event.context_published` (tags `event_context:<id>` e `event:<id>`) e, quando a revisão rejeita um texto que já estava no ar, pelo tópico interno `event_context.rejected` (mesmas tags; não vai para SSE nem webhooks).
- **`context` no detalhe**: para tenants com `live_intelligence`, `GET /v1/events/{id}` traz `context: { scenario, recap }` (texto vigente no locale, `origin` e `generated_at`, ou `null`) — uma consulta indexada a mais; para os demais planos o campo não aparece (a resposta em cache varia por isso).
- **Cache**: detalhe com TTL de 10 s se ao vivo ou começando em até 2 h, 5 min se agendado e 1 h se encerrado; agenda até 5 min. No pico, `/v1/events`, `/v1/events/live`, `/v1/events/:id` e a tabela (`/standings`) recalculam uma vez por vencimento: quem chega durante o recálculo recebe o valor anterior por alguns segundos (`x-galaxie-cache: STALE`, `Cache-Control: no-cache`; janela de 5 s no ao vivo e no detalhe, 30 s na agenda, 60 s na tabela), e requisições simultâneas sem cache esperam um único load. Um purge apaga a entrada na hora: depois de uma mudança, o valor anterior nunca é servido. Tags `event:<id>` (e `event` nas listas): `publishChange(db, { entityType: 'event', entityId })` purga. O plano do tenant (esporte) é verificado também quando a resposta vem do cache.

### 3.2.1 Minuto a minuto (`GET /v1/events/{id}/timeline`) e instantes em UTC

**Regra de tempo da API.** Instantes absolutos são RFC 3339 / ISO 8601. Na timeline, todos saem em **UTC com sufixo `Z`** (`occurred_at`, `data_freshness.last_valid_at`, `generated_at`), qualquer que seja o `tz` pedido. O **relógio de jogo** vem em campos separados e independentes de fuso — `clock: { period, minute, extra_minute, display }` (`45+2'` → `minute: 45`, `extra_minute: 2`). O evento traz o fuso IANA do local (`venue.timezone`, e `venue_timezone` na timeline) só para exibição. Nas listas e no detalhe do evento, `starts_at` continua seguindo `tz` (padrão `UTC`). Quem vende ou distribui o minuto a minuto deve guardar o UTC e converter só na tela.

**Resposta** (schema `EventTimeline` no OpenAPI):

| Campo | O quê |
|---|---|
| `status`, `status_detail`, `live`, `clock`, `score` | Estado atual do jogo (`live` = `starting`, `live`, `break` ou `suspended`) |
| `incidents[]` | Lances na ordem do jogo (`sequence` crescente; para "mais novo primeiro", inverta no cliente) |
| `incidents[].kind` | `goal`, `own_goal`, `penalty_goal`, `penalty_missed`, `yellow_card`, `second_yellow`, `red_card`, `substitution`, `var`, `shootout_scored`, `shootout_missed`, `other`. O fornecedor não separa pênalti perdido de defendido: os dois são `penalty_missed`. O segundo amarelo é derivado (vermelho para quem já tinha amarelo) |
| `incidents[].clock` | `period` (`first_half`, `second_half`, `extra_time_first`, `extra_time_second`, `penalty_shootout`), `minute`, `extra_minute`, `display`. Na disputa de pênaltis não há minuto |
| `incidents[].occurred_at`, `occurred_at_source` | Instante UTC (abaixo) |
| `incidents[].weight`, `key_moment`, `flags` | Peso do momento (0–100): **decisivo 100** > pênalti (convertido ou perdido) 80 > vermelho/segundo amarelo 70 > VAR que muda ou confirma gol, pênalti ou vermelho 65 > gol 60 > VAR em andamento ou de decisão trocada 50 > cobrança na disputa e vermelho confirmado pelo VAR 45 > outro VAR 40 (`var_outcome`, abaixo) > amarelo 30 > substituição 10. `key_moment` = peso ≥ 60 (é o filtro "só os principais"). `flags`: `opener`, `go_ahead`, `equalizer` e `decisive` — o gol da vitória (o do vencedor que o pôs à frente de vez) ou a cobrança que decidiu os pênaltis, **só com o jogo encerrado**. O gol anulado pelo VAR não recebe nenhuma (abaixo) |
| `incidents[].narration` | Frase pronta do lance no idioma da resposta (`locale`/`Accept-Language`: pt, es ou en; #1167), montada só com o que o lance traz: tipo, autor, assistência, time, bandeiras do placar, `score_after`, `disallowed` e `var_outcome`. Ex.: "Palmeiras marca! Estêvão abre o placar. Assistência de Raphael Veiga. Palmeiras 1 x 0 Fluminense." e "VAR anula o gol de John Arias por impedimento. Segue 1 x 1." Sem IA: não diz nada que o evento não tenha ("de cabeça", "golaço"). A variação entre frases do mesmo tipo é fixa pelo `sequence`, então a mesma leitura dá sempre a mesma frase. As frases são editáveis por idioma em Ajustes → Produtos → Lance a lance (tabela `ops.narration_template`, migration 0158). O painel só aceita os marcadores de cada frase, e a mudança chega à timeline em até 1 minuto: a API lê as frases editadas a cada 60 s, e a versão delas entra na chave do cache. Null quando não há o que dizer com segurança (lance `other`, substituição sem os dois nomes) |
| `incidents[].var_outcome` | Veredito canônico do VAR (só nos lances `var`; null nos demais), com o texto do fornecedor mantido em `detail`: `goal_cancelled` ("Goal cancelled", "Goal Disallowed", "Goal Disallowed - video review"), `goal_disallowed_offside`, `goal_disallowed_foul`, `goal_disallowed_handball`, `goal_confirmed`, `goal_under_review`, `penalty_awarded`, `penalty_confirmed`, `penalty_cancelled`, `card_upgrade`, `card_upgrade_confirmed`, `card_upgrade_cancelled`, `card_reviewed`, `red_card_confirmed`, `red_card_cancelled`, `decision_changed` ("Original decision changed") e `other` (texto novo ou ausente). A lista cobre todo `detail` de VAR já visto no espelho; texto novo dispara o alerta `VarDetailUnknown`. Peso: 65 para o que muda ou confirma gol, pênalti ou vermelho (inclui `card_upgrade`); 50 para `goal_under_review` e `decision_changed`; 45 para `red_card_confirmed` (o vermelho já está na lista); 40 para `card_reviewed`, `card_upgrade_cancelled` e `other` |
| `incidents[].disallowed`, `cancelled_by` | Gol anulado pelo VAR que continua na lista do fornecedor: `disallowed: true` e, em `cancelled_by`, o `sequence` do lance de VAR que o anulou (`Goal cancelled`, `Goal Disallowed - offside`...). O gol fica na timeline com `flags` vazio, `score_after` e `scoring_team` nulos e peso de VAR comum (40, fora dos momentos-chave: o momento-chave é o próprio VAR). Cada VAR anula no máximo um gol do mesmo time, a até 5 minutos, de preferência do mesmo jogador; VAR que traz um autor que não marcou nessa janela é de um gol que a fonte já apagou e não derruba o gol de outro. Com o placar conhecido, o gol só cai se o time tiver mais gols na lista que no placar (o VAR também chega quando a fonte já apagou o gol, e aí o gol válido de minutos antes não pode cair); no ao vivo, cai na leitura em que o placar cai. No gol contra, a convenção do lado (acima) é a que fecha o placar sem os gols anulados. Assim o `score_after` do último gol bate com `score`. `false`/null nos demais lances. Os widgets tiram o gol anulado da lista de gols do card e o mostram riscado no minuto a minuto |
| `incidents[].score_after`, `scoring_team` | Placar depois do gol e o time que somou o gol (`scoring_team`, com `side`). Na disputa, o placar da disputa e quem converteu. `team` é o time do lance como o fornecedor manda: no gol contra pode ser o do jogador ou o beneficiado. Com o jogo em andamento, `team` é tratado como o beneficiado (o placar parcial chega antes dos lances e não serve de prova: o lado não troca entre leituras); com o jogo encerrado, vale a convenção que reproduz o placar final (sem nenhuma exata, a que menos passa dele; empate, o beneficiado), o que pode corrigir o lado uma vez no apito final. As bandeiras (`go_ahead`, `decisive`...) valem para `scoring_team` |
| `incidents[].player_in`, `player_out` | Substituição: quem entra e quem sai. O fornecedor manda quem sai em `player` e quem entra em `assist`; se a escalação disser o contrário (reserva em `player`, titular em `assist`), a API corrige |
| `player`, `assist`, `player_in`, `player_out` | `TimelinePerson`: `id` do core (ou `null`), nome, `photo`, `number` e `position` (G, D, M, F) da escalação, quando sincronizada |
| `markers[]` | Marcos derivados do estado: `kickoff`, `halftime`, `second_half`, `end_of_regulation`, `extra_time`, `penalty_shootout`, `full_time` — com `clock` (onde acontecem) e instante quando conhecido. A prorrogação só aparece com evidência (código `ET`/`AET`, lance nela ou gol de prorrogação); `extratime: 0 × 0` sozinho não basta |
| `shootout` | `first_kicker` (quem bateu primeiro), `score`, `winner_side` e `kicks[]`: `order`, `round` (cobrança do time), cobrador, `scored` (✓/✗), placar corrido e `decisive` |
| `venue_timezone`, `data_freshness`, `generated_at` | Fuso do local; última leitura válida do fornecedor; quando a resposta foi montada |

**Como sai o `occurred_at` (UTC, precisão de minuto).** Em ordem de preferência:

1. `clock`: **início do período + relógio de jogo**. O início do 1º e do 2º tempo vem do fornecedor (`fixture.periods`, em `core.football_fixture.summary`) ou, sem ele, do log de estados (`core.event_state_log`): a transição confirmada pelo fornecedor para `1H`, `2H` ou `ET` (o Live Poller registra a hora real em que observou a mudança). Só vale a fronteira de verdade: `2H`/`ET` saindo de um intervalo observado e `1H` até 30 min depois do horário marcado — se o poller pegou o jogo já no meio, essa primeira observação não vira início de período. O lance no minuto `m` (+`e`) de um período que começa no minuto-base `b` (0, 45, 90, 105) recebe `início + (m − b − 1 + e)` minutos — o começo daquele minuto de jogo.
2. `observed`: sem início de período, a primeira gravação do lance pela Galaxie (do UUIDv7 da linha), **só** se o jogo foi acompanhado ao vivo (o fornecedor confirmou um estado em andamento) e até 5 min depois do apito final observado. É um limite superior (o lance aconteceu até ali).
3. Sem nenhum dos dois (jogo importado depois de encerrado, como uma carga histórica): `null`. A API não inventa horário a partir do horário marcado.

Os marcos usam a mesma fonte: `kickoff`/`second_half` do fornecedor (`provider`) ou observados; `halftime`, `end_of_regulation` (intervalo `BT`), `extra_time` e `full_time` (encerramento observado vindo de um estado em andamento) só quando o Live Poller os viu (`observed`).

**Gol anulado sem VAR na fonte.** Quando o fornecedor só apaga o gol, sem mandar o VAR, e o gol fica fora da timeline com o placar do lado tendo caído, a timeline ganha um lance `type: "var"`, `detail: "Goal cancelled"` com o minuto, o time e o jogador do gol. Ele leva cerca de 45 s para aparecer (o gol que a fonte apaga e devolve em seguida não vira lance) e sai se o gol voltar ou se o fornecedor mandar o VAR dele. Vem depois do último lance do mesmo minuto; o `sequence` fica fora da sequência do fornecedor (a partir de 100000).

**Tempo real.** A timeline tem TTL de 10 s ao vivo e 1 h encerrada, e é purgada pelas mesmas mudanças do evento (tag `event:<id>`). Para atualizar sem polling, assine `GET /v1/stream?events=<id>&topics=score,status,incidents` (§5.1) e releia a timeline a cada mudança; a demo faz isso e mantém uma verificação completa a cada 30 s (15 s se o SSE cair).

### 3.2.2 Palpite e odds (`apps/api/src/routes/v1/markets.ts`)

O espelho diário (`sync:mirror`) busca `/predictions?fixture=` e `/odds?fixture=` (nos outros esportes, `/odds?game=`) para os jogos das próximas 48 h com cobertura, uma vez por dia; o `afterFetch` do job grava em `core.event_prediction` e `core.event_odds` (docs/04 §2.4). A reconstrução a partir do raw é o `normalize:markets`. Jogo, times e casas pelos nossos IDs; mercados e seleções com chaves nossas.

- **`/predictions`** (módulo `core_data`): `home` / `away` (`ParticipantRef`), `prediction` e `updated_at` (no `tz`). `prediction` traz `winner` (`side`, `participant_id`, `win_or_draw` = o palpite é "vence ou empata"; `null` quando não aponta ninguém), `probabilities` (`home`, `draw`, `away` em pontos percentuais, 0–100), `goals` (`total`, `home`, `away`: `{ side: over|under, line }`, a linha de gols), `comparison` (lista em ordem fixa: `form`, `attack`, `defense`, `poisson`, `h2h`, `goals`, `total`, cada um com `home` e `away` em 0–100) e `recent_form` (últimos 5 jogos de cada time: aproveitamento, ataque, defesa e gols). O conselho em texto livre do fornecedor fica guardado, mas não sai: está em inglês, e o texto nos idiomas do cliente é montado a partir dos campos. Sem palpite ainda, `prediction: null` (200). Evento inexistente → 404; esporte fora do plano → 403.
- **`/odds?market=`** (módulo add-on `odds`, em todos os mercados): odds decimais pré-jogo em consenso entre as casas. `markets` traz, por mercado e seleção, `average` (média), `best` (maior odd) e `bookmakers` (quantas casas oferecem); `bookmakers` no topo é quantas casas têm odds para o jogo. **As casas não são identificadas** (decisão do dono, 07/11): o nome fica no banco e não sai na API nem nos widgets. Mercados com chave nossa: `match_winner`, `double_chance`, `draw_no_bet`, `both_teams_score`, `goals_over_under`, `first_half_winner`, `second_half_winner`, `exact_score`, `asian_handicap`, `handicap_result`, `goals_over_under_first_half`, `home_total_goals`, `away_total_goals`; seleções `home`, `draw`, `away`, `home_draw`, `home_away`, `draw_away`, `over`, `under`, `yes`, `no` ou o placar (`2:1`), com `line` quando o mercado tem linha. Os demais mercados do fornecedor ficam guardados e não saem. `market` filtra (separados por vírgula). Sem o módulo `odds`, 403. O widget de odds traz o aviso de jogo responsável ligado por padrão (o cliente pode desligar no Builder).
- **Cache**: 1 h nas duas (a busca é diária), com a tag `event:<id>`.

### 3.3 Times, atletas e semântica

| Método e rota | Descrição |
|---|---|
| `GET /v1/teams?sport=&country=&competition=&q=` | Busca de times/seleções |
| `GET /v1/teams/{id}` | Detalhe do time (estádio, país, cores e gradiente sugerido, IDs externos) |
| `GET /v1/teams/{id}/overview?season=` | Posição no torneio, forma recente (últimos 5), últimos resultados, próximo jogo + onde assistir; com `season`, o time naquele ano |
| `GET /v1/teams/{id}/events?from=&to=` | Jogos do time |
| `GET /v1/teams/{id}/squad?season=` | Elenco e comissão técnica |
| `GET /v1/teams/{id}/sidelined` | Desfalques atuais do time (histórico aberto hoje e a lista do próximo jogo em até 10 dias) |
| `GET /v1/teams/{id}/statistics?competition=&season=` | Estatísticas do time na competição e temporada: jogos, vitórias, empates e derrotas em casa e fora, gols (média, faixa de minuto, linhas), forma, sequências, maiores placares, jogos sem sofrer gol e sem marcar, pênaltis, formações e cartões por faixa de minuto |
| `GET /v1/teams/{id}/transfers?direction=&days=&limit=` | Vai e vem do mercado: contratações e saídas do time no período |
| `GET /v1/competitions/{id}/transfers?direction=&days=&limit=` | Vai e vem do mercado dos times do campeonato |
| `GET /v1/teams/{id}/career` | F1: carreira do piloto ou do construtor (temporada a temporada, temporada atual com o bloco da sprint, títulos, vitórias, poles, pódios, top 10, abandonos, melhor resultado e melhor largada com a contagem, número do carro, pintura da equipe na época, nascimento, primeira e última corrida, equipes e companheiros) |
| `GET /v1/teams/{id}/traits` | F1: traços do piloto calculados do F1DB (pistas preferidas com o critério, sábado × domingo com o rótulo, duelo com os companheiros por temporada e na carreira, abandonos, pontos por largada, sequências e o nível do perfil) |
| `GET /v1/teams/{id}/editorial?min_review_status=` | F1: perfil editorial do piloto (bio, estilo, pontos fortes, momentos marcantes e rivalidades), cada item com a fonte; módulo `semantic` |
| `GET /v1/sports/formula-1/legends?limit=` | F1: as lendas (campeões mundiais e os 20 com mais vitórias e com mais GPs), por títulos e vitórias, cada uma com a temporada marcante (equipe, pintura da época, número e o carro ao fundo) e o retrato |
| `GET /v1/teams/{id}/photos?role=&season=` | Fotos de licença livre (Wikimedia Commons), cada uma com `credit` (autor, licença, links e a linha pronta) |
| `GET /v1/teams/{id}/semantic?locale=` | Cartão de identidade: apelidos, mascote, torcida, gritos, estádio, rivais, fatos, dicas de copy do mercado |
| `GET /v1/teams/{id}/rivals?locale=` | Rivais e clássicos do time (segmentação/CRM) |
| `GET /v1/derbies?country=&team=` | Clássicos |
| `GET /v1/derbies/upcoming?days=7&country=` | Clássicos dos próximos dias (eventos com `derby_id`) |
| `GET /v1/derbies/{slug}` | Clássico + retrospecto calculado dos eventos do `core` |
| `GET /v1/glossary?locale=&category=` | Glossário esportivo por mercado ("secar", "hinchar por", "le voy al", "hacer fuerza"…) |
| `GET /v1/people/{id}` | Jogador/técnico/piloto |
| `GET /v1/search?q=&types=&sport=&limit=` | Busca global: times, competições, jogos, pessoas, estádios e países por nome e apelido (§3.6) |
| `GET /v1/copy?locale=&sport=&intent=&tone=&affinity_type=&affinity_source=&momentum=&context=&team=&rival=&minutes=` | Microcopy sugerida (badges, chamadas) respeitando `copy_permission` |

**Nome de exibição dos times** (`apps/api/src/teams/display-name.ts`). O `name` de um time é o mesmo em todas as respostas (evento, listas, classificação, contexto, busca, perfil, pessoa) e depende do `locale`:

1. Time com perfil na base semântica no piso editorial (`SEMANTIC_MIN_REVIEW_STATUS`): o rótulo do idioma (`labels`, cadeia es-AR → es → en) ou, sem rótulo, o nome curto curado (`names.short`). É o mesmo nome de `/v1/teams/{id}/semantic` e dos gritos da torcida ("São Paulo", não "Sao Paulo").
2. Sem perfil (ou abaixo do piso): o nome do fornecedor com o corretor de acentos (`teams/accents.ts`). O corretor só troca palavras inteiras de uma lista fixa por idioma, e só quando o país do time é de língua portuguesa (BR, PT, AO, MZ…) ou espanhola (ES e América hispânica). Ex.: "Gremio" → "Grêmio", "Leon" → "León". Pilotos, lutadores e atletas não passam pelo corretor.

O nome do fornecedor segue em `provider_name` (times de evento, `TeamSummary`, `ParticipantRef`, `ExploreTeam` e o confronto direto). `GET /v1/teams?q=` e `/v1/search` acham o time com e sem acento.

#### 3.3.1 Implementação da semântica (`apps/api/src/routes/v1/semantic.ts` e `copy.ts`)

- **Módulo `semantic`** em todas as rotas desta tabela a partir de `/v1/teams/{id}/semantic` (planos `fan_experience`, `live_intelligence` e `enterprise`). As demais rotas de times ficam com `/v1/teams` (#32).
- **`{id}` de time** aceita o UUID do participante (`core.participant`, ligado por `semantic.team_profile.participant_id`) ou o slug do perfil (`palmeiras`). Clássico usa o slug (`choque-rei`).
- **Piso editorial (`review_status`).** Cada item da base tem `draft`, `reviewed` ou `approved`. A API serve só itens com status ≥ ao mínimo efetivo = o maior entre o piso do servidor e `?min_review_status=` — o cliente **endurece, nunca afrouxa**. Piso do servidor: variável `SEMANTIC_MIN_REVIEW_STATUS` (padrão **`approved`**, o de produção; em desenvolvimento local use `draft`, já que toda a base ainda está em revisão). Listas filtram; detalhe abaixo do piso → 404 com `detail` explicando o motivo. Um piso por tenant fica para quando houver configuração por tenant no schema `api`.
- **Perfil da competição** (`semantic.competition_profile`: rótulo, apelidos e `trophy_nickname`): o piso do servidor vale em toda a API que o lê — catálogo e busca de competições, navegação, `/v1/search`, evento, contexto competitivo, campanhas e tabela do time, pessoa e explorar (`apps/api/src/competitions/profile.ts`). Abaixo do piso, a competição sai com o rótulo do catálogo (`core.competition.labels`) ou o nome do fornecedor, sem apelidos nem troféu, e a busca não casa pelos apelidos dela. O status é o que o seed grava (com as decisões do painel de revisão por cima do YAML) e o que o painel atualiza na hora. Os agentes de IA (`services/ai-agents/src/context/event-core.ts`) usam o rótulo do perfil só quando ele está `approved`. O validador recusa apelido igual ao rótulo do mesmo idioma (`nickname-is-label`), que repetiria o nome em `competition.nickname`.
- **Locale.** Nomes de time/clássico seguem `labels` com a cadeia `es-XX → es → en`; `copy_hints` usa o locale, o do próprio clube quando é o mesmo idioma e o idioma (`es-MX → es-AR do Boca → es`); o glossário, só o locale e o idioma; nunca outro idioma — exceto `en`, que não tem grito próprio e cai nos `copy_hints` do idioma do clube (`text_locale`: "Avanti, Palestra!" para o Palmeiras, "¡Dale, Bo!" para o Boca). Fatos (`identity`), `mascot`, `colors` e `fans` do cartão do time e `origin`/`trivia` do clássico vêm, campo a campo, da tradução do locale, depois da do idioma (`data/knowledge/i18n`, só as que atingem o piso editorial) e por fim do original do YAML; `text_locale` diz de onde veio o texto principal — diferente do pedido quando o mercado ainda não tem tradução publicada ([docs/06 §3.3](06-semantica-e-conteudo.md#33-textos-livres-por-idioma)). `/v1/copy` usa a biblioteca do locale e, sem copy nela, a do idioma (`es-XX` → `es` neutro; `en` tem biblioteca própria, #2219); nunca outro idioma (copy é localizada pela intenção, não traduzida).
- **`/v1/derbies`**: lista completa (`{ data }`), por intensidade e slug; `country` casa o país de qualquer um dos dois times; `team` inexistente → 404.
- **`/v1/derbies/upcoming`**: eventos com `core.event.derby_id` entre agora e `days` dias (1–30, padrão 7), sem encerrados/cancelados/adiados; o clássico em andamento (`starting`, `live`, `break`, `suspended`) segue na lista até o apito final; `live`, `break` e `suspended` usam a mesma regra de "ao vivo de verdade" de `/v1/events/live`, e um `starting` (que o `/v1/events/live` não traz) sai 3 h depois do horário se o início não for confirmado; cache de agenda (5 min). Vazia enquanto não houver eventos futuros sincronizados.
- **`/v1/derbies/{slug}`**: retrospecto **calculado só de `core.event`** (status `finished`, placar presente, os dois participantes em qualquer mando) — nunca chama o provedor. Traz vitórias e gols por time, empates, até 3 maiores goleadas (saldo → gols → mais recente), últimos 5, primeiro/último confronto e `next_event`. Pênaltis aparecem em `penalties`, mas o jogo conta como empate. Sem os dois times ligados ao `core`, `retrospect.available = false`. TTL 1 h (muda a cada clássico encerrado).
- **`/v1/teams/{id}/rivals`**: rivais declarados no perfil + clássicos que incluem o time, com `derby`, `intensity` e `mutual` (os dois se declaram rivais); rival abaixo do piso é omitido e clássico abaixo dele vira `derby: null`.
- **`/v1/glossary`**: lido de `data/knowledge/glossary/<locale>.yaml` (validado por `pnpm knowledge:validate`), carregado uma vez por processo; pasta configurável por `KNOWLEDGE_DIR` (padrão: `data/knowledge` do repositório). Cada termo traz `requires` (`declared_rival`/`declared_affinity`) — a mesma regra do `copy_permission`.
- **`/v1/copy`**: templates de `semantic.copy_template` (seed da base) escolhidos por `selectCopy` (`packages/knowledge`). `affinity_source=inferred` → só `inform` tom 1; rivalidade só com `affinity_type=rival&affinity_source=explicit`. `team`/`rival` (UUID ou slug) preenchem `{team}`, `{nickname}` (apelido do mercado) e `{rival}`; `minutes` preenche `{minutes}`; com algum deles, templates com placeholder sem valor são descartados e `text` vem pronto; sem nenhum, `text` é `null` e o cliente preenche o `template`. `variant` é uma semente opaca para variar entre equivalentes — **nunca** envie dado pessoal. Sem template compatível, `selection: null` (200).
- **Cache**: 24 h (`semantic`) com `ETag`/304; tags `derby:<id>`, `team_profile:<slug>`, `derby`, `team_profile`, `copy_template`, `glossary`. O seed semântico ainda não publica no change feed: até lá, mudanças na base valem ao fim do TTL.

Convenções implementadas (`apps/api/src/routes/v1/teams.ts`):

- `GET /v1/teams`: `{ data, next_cursor }` ordenado por nome; `q` (≥ 2 caracteres) busca em nome, nome curto, código e apelidos/nomes/rótulos da base semântica, sem diferença de caixa nem de acento ("gremio" acha "Gremio" e "Grêmio"); `competition` (UUID ou slug) = times com jogos na competição. Cada item traz `nicknames` da base semântica (vazio sem perfil).
- **Logos do acervo customizado** (flag `ASSETS_CUSTOM_LOGOS` da operação, padrão desligada): ligada, todo `logo` de time e de competição (eventos, busca, navegação, classificação, elencos...) vem do acervo em alta quando há mapeamento, e as `colors` do time saem desse escudo. `Team` e `Competition` (detalhe) dizem a origem em `logo_source`: `provider`, `acervo` ou `null` sem logo. Com `logo_source` = `acervo`, `logo_formats` traz o mesmo escudo em `svg`, `png` e `webp` (o formato que o pacote não tiver vem null); nos demais logos é null. `logo_sizes` traz o PNG e o WebP nos tamanhos fixos `64`, `128`, `256` e `512` px (quadrados, o escudo encaixado sem corte e a sobra transparente). Cada tamanho tem de fato o lado anunciado: o `512` é o `png`/`webp` de `logo_formats` quando ele já é 512×512; senão é gerado do SVG do pacote (ou do PNG, quando maior que 512). Escudo sem fonte desse tamanho não é ampliado: o tamanho vem null, como qualquer tamanho que não houver, e o campo inteiro é null fora do acervo. A troca não muda a URL de quem não tem logo no acervo ([runbooks/acervo-de-logos.md](runbooks/acervo-de-logos.md)).
- `GET /v1/teams/{id}`: resumo + `country_ref` localizado, `founded`, `venue` (estádio da casa, com imagem e nome curado), `colors`, `external_ids` (só fontes abertas, #1736) e `former_names` (nomes anteriores do time derivados dos jogos do fornecedor, `origin: provider`, `confidence: low`; variações de grafia não contam e os nomes da base semântica vencem).
- `former_names` com `confidence: low` (origem `provider`) são **pistas** para busca e casamento de nomes, não fato confirmado editorialmente (podem ser casa provisória ou nome de torneio): nunca substituem o nome atual e não devem ser exibidos ao usuário final como fato. Para exibir, use só `confidence: high` (curadoria).
- Estádio em evento, time e `/v1/venues/{id}`: o nome curado da base semântica vence o do fornecedor (ex.: "Nubank Parque" no lugar de "Allianz Parque", que a api-sports ainda manda em `/teams`); jogos anteriores à troca também mostram o nome atual ([04 — nomes de estádios](04-modelo-de-dados.md#nomes-de-estádios-e-times-curadoria--fornecedor)).
- **`colors`** (também em `overview.team`): cores extraídas do escudo espelhado, sem chamada externa ([03 §7.2](03-ingestao-e-economia-de-chamadas.md#72-cores-dos-times-paleta-do-escudo)) — `primary` (cor predominante, `#rrggbb`), `secondary` (segunda cor com matiz distinto, ou `null`), `monochrome` (escudo preto/branco: `primary` vira o cinza neutro `#3a3a3a`) e `gradient`, o **gradiente sugerido** pronto para CSS: `linear-gradient(9deg, #000 0%, <primary> 100%)`. `null` enquanto o escudo não foi espelhado ou não é um PNG decodificável. Exemplo (Palmeiras): `{ "primary": "#006937", "secondary": null, "monochrome": false, "gradient": "linear-gradient(9deg, #000 0%, #006937 100%)" }`.
- `GET /v1/teams/{id}/overview`: em uma chamada, `team`, `standings` (por competição, a temporada atual ou a mais recente com tabela do time), `competitions` (campanha em cada competição, abaixo), `form` (últimos 5 encerrados, do mais recente ao mais antigo; placar do ponto de vista do time; empate decidido nos pênaltis usa o `winner` do fornecedor), `last_events` (5), `live_event` e `next_event` (próximo `scheduled`/`starting` a partir de 3 h atrás), todos no formato de evento de §3.2 (com stakes). Onde assistir do próximo jogo entra com a issue de onde assistir.
- **Temporada (`?season=`, overview)**: aditivo — sem o parâmetro, nada muda. Com o ano (`season.year` do banco), o overview mostra o time **naquele ano**: `standings` e `competitions` só das temporadas daquele ano (a campanha de cada competição, sem o corte de 12 meses: campeão, vice, eliminado ou posição final), `form` e `last_events` com os últimos encerrados daquele ano; `live_event` e `next_event` só vêm na temporada corrente (nas demais, `null`). Ano sem jogos do time devolve 200 com as listas vazias; ano fora de 1900–2100 ou não numérico, 400. A resposta sempre traz:
  - `season`: o ano pedido (`null` sem o parâmetro);
  - `seasons`: os anos com jogos do time, do mais recente ao mais antigo — `{ year, labels, events, has_incidents, current }`, para o seletor oferecer só anos que existem. `labels` são os rótulos do fornecedor das temporadas daquele ano (`["2020", "2020/21"]`), `has_incidents` diz se algum jogo tem lances, `current` marca a temporada corrente (a mais recente marcada como atual pelo fornecedor; sem nenhuma, a mais recente).
  - **Anos que cruzam o calendário**: o ano é sempre o `season.year` do banco, o **início** da temporada. Ligas europeias 2025/26 entram em `season=2025`; competições de ano único (Brasileirão 2025) em `season=2025`; temporadas deslocadas (Brasileirão 2020/21, jogado até fevereiro de 2021) ficam no ano de início, junto com o Paulista 2020. Os jogos seguem a temporada a que pertencem, não a data: `season=2020` inclui a final do Brasileirão 2020/21 em 2021.
- **`competitions`** (overview): a **campanha** do time na temporada atual (ou, sem ela, na mais recente) de cada competição — inclusive copas sem tabela; temporadas que não são a atual só entram se o time jogou nelas nos últimos 12 meses. Ordem: em disputa (`campaign.ongoing`) primeiro, depois a atividade mais recente. Cada item: `competition`, `season`, `group` (tabela do time, quando a fase tem tabela) e `campaign`:
  - `status`: `champion` (venceu a final, ou terminou em 1º uma liga de pontos corridos encerrada cujo regulamento define campeão), `runner_up`, `third_place` (venceu a disputa de 3º), `in_progress` (ainda na disputa), `eliminated`, `league` (liga de pontos corridos em andamento) e `finished_league` (liga encerrada, posição final). Perder a disputa de 3º = `eliminated` com `stage_kind: third_place` e `rank: 4`.
  - `stage_kind`: em `in_progress`, a fase atual — quem venceu a semifinal e ainda não tem a final marcada já aparece `final` ("Na final"); nos demais, a fase em que a campanha se decidiu.
  - `label` e `detail`: textos fixos (sem geração livre) no locale da resposta, no formato dos stakes (`{ "pt-BR": "Na final" }`); `detail` traz o confronto decisivo com adversário e placar do ponto de vista do time (`Final contra Novorizontino (3–1 no agregado)`, `Derrota para Chelsea (1–2)`, `Eliminou Fluminense nas semifinais (2–2 no agregado, 5–3 nos pênaltis)`, `Contra Estudiantes L.P. (ida: 0–0)`) ou posição e pontos nas fases de tabela (`2º lugar · 11 pts`). Nomes de clubes vão sem artigo (o gênero do nome não está na base). Textos em pt-BR, es (es-AR com "alargue"; demais es-* com "tiempo extra") e en.
  - `rank`/`points`: posição e pontos na fase de tabela (grupo, liga); `opponent`: adversário do confronto decisivo, do último vencido ou do que está em disputa; `decided_by_event_id`: último jogo do confronto que decidiu (ou classificou), `null` enquanto em disputa.
  - Regras (`apps/api/src/teams/campaign.ts`, funções puras): as fases do time são ordenadas por profundidade (`qualifying` < `regular`/`group`/`league_phase` < `playoff` < `knockout_round` < `round_of_128` … `semi_final` < `third_place` < `final`; no mesmo tipo, `core.stage.order`) e vale a mais profunda. Em mata-mata, o confronto (`groupTies`/`goalsOf` do montador de eventos) é decidido pelo **agregado por participante** (os mandos se invertem na volta), depois pelo regulamento (`tieOutcome` de `@galaxie/rules`: gol fora — na prorrogação só se `away_goals_in_extra_time` — e vantagem do empate em jogo único), depois pelos pênaltis (`score.penalty`) e, por fim, pelo `winner` do fornecedor; sem como decidir, segue `in_progress`. Em fase de tabela: com jogo pendente do time = em disputa; se a temporada já tem fase mais profunda sem o time = eliminado; liga pura (sem fases de confronto e `format: league` no regulamento, ou competição `league` sem regulamento) encerrada (nenhum jogo pendente na temporada) = `champion` (1º) ou `finished_league`.
- `GET /v1/teams/{id}/events`: mesmos filtros, ordenação e cursor da agenda (§3.2), sem janela padrão (sem `from`/`to`, todo o histórico em ordem crescente).
- `GET /v1/teams/{id}/career` (só F1, piloto ou construtor): calculado do core (F1DB + api-sports). Corrida = sessão `Race` (sprint fora); pole = 1º na classificação do GP; volta mais rápida = o piloto do `fastest_lap` da corrida; pódio só com chegada numérica. `seasons` traz a posição e os pontos do campeonato, as equipes (ou os pilotos, no construtor) e o `car` da temporada quando há foto no acervo; `highlight` é o carro de destaque do piloto (temporada mais marcante, curadoria no acervo), para o topo da página com o `portrait` na frente. Título só conta temporada encerrada (`final`): ano anterior ao atual ou já passado o último GP do calendário (`season.end_date`, que o F1DB traz mesmo com os GPs futuros fora da base). 404 fora da F1.
  - **Página de piloto** (os números da página oficial): `totals` traz `top10`, `dnfs` (abandono = DNF; desclassificação não conta), `best_finish` e `best_grid` com a contagem (`{ position: 1, count: 8 }` = "1 (x8)"; largada dos boxes não conta) e `sprint` (corridas, pontos, vitórias, pódios, poles e top 10; pole da sprint = 1º na classificação dela, de 2023 em diante; sem pontos no resultado, a tabela da época pela posição). Cada `seasons[]` tem os mesmos campos do ano e `number` (o número do carro mais usado nas sessões; sem ele, o permanente de 2014 em diante). `current_season` é a temporada corrente (a mais recente com corrida disputada) quando o piloto correu nela, e null para as lendas. `profile` (só piloto): primeiro nome e sobrenome, número permanente, data, local e país de nascimento (F1DB). `competition` dá o slug do campeonato para o link dos resultados de cada ano.
  - **Cores da equipe por época:** `seasons[].teams[].livery` (piloto) é a pintura curada em `data/knowledge/formula-1/liveries.yaml` (a McLaren de 1988 é vermelha e branca; a de 2024, papaia), com a fonte; null quando a época não está curada (use `colors`, do escudo). Respeita o piso editorial da semântica (`SEMANTIC_MIN_REVIEW_STATUS`). A equipe principal do ano vem primeiro.
- `GET /v1/sports/formula-1/legends` (o carrossel "Legendary"): o mesmo critério do escopo `lendas` do acervo da Commons (docs/runbooks/fotos-commons.md): todo campeão mundial (só temporada encerrada) e os 20 com mais vitórias e com mais GPs; `criteria` diz por quê (`titles`, `wins`, `races`). Ordem: títulos, vitórias, GPs e nome — objetiva, a mesma para todo cliente e idioma, e um campeão novo entra sozinho. GPs, vitórias e pódios contam como em `/career` (o card e a página do piloto mostram os mesmos números). `highlight` é a temporada marcante: a do carro de destaque do acervo ou, sem ele, a de título com mais vitórias (sem título, a de mais vitórias; empate, a mais recente), de preferência uma com foto do carro; traz a equipe principal do ano com a pintura da época e `constructor_name` (o nome do construtor sem o patrocinador de hoje), o número do carro e o `car` — nunca CC BY-SA, porque o card recorta a foto; null quando não há foto compatível (use a cor da equipe e o número). `active` = correu na temporada atual. `limit` corta na ordem. Cache de 1 h (tags `standing` e `asset`).
- `GET /v1/teams/{id}/career`, `profile` do piloto: além do nascimento e do número, `full_name`, `nicknames`, `death` (data, idade, local, acidente, causa e `race`, o GP que o F1DB marca como fatal), `family` (parentes pilotos, do F1DB) e `other_wins` (Indianápolis e Le Mans), com `sources` (F1DB e o item do Wikidata). Critérios no [runbook](runbooks/f1-perfil-editorial.md).
- `GET /v1/teams/{id}/traits` (só piloto de F1) e `GET /v1/teams/{id}/editorial`: critérios, níveis (lenda, regular, básico) e o fluxo de geração e revisão no [runbook do perfil editorial](runbooks/f1-perfil-editorial.md). O perfil editorial é lido de `data/knowledge/formula-1/editorial/<locale>.yaml` como o glossário (edições e decisões do painel por cima, tag de cache `f1_editorial`) e segue `es-XX → es → pt-BR`; `{id}` aceita o UUID do piloto ou o slug `f1-<id do F1DB>`.
- `GET /v1/teams/{id}/photos`: acervo de fotos de licença livre ([runbook](runbooks/fotos-commons.md)). Retrato primeiro, depois o carro de destaque (`highlight_car`), ação e carros por temporada. **Exibir a foto exige o crédito** (`credit.text` ou os campos separados, com os links): é a condição das licenças CC BY e CC BY-SA.
- `GET /v1/teams/{id}/squad?season=`: sem `season`, o elenco atual (`core.roster.season_id` nulo); com o ano, os elencos de temporadas daquele ano. `players`, `coaches`, `staff`, ordenados por posição (goleiro → atacante), número e nome; pessoa com `age` calculada.
- `GET /v1/teams/{id}/sidelined` (no futebol; o futebol americano segue "Desfalques no futebol americano"): as mesmas regras de `/v1/events/{id}/sidelined`, com a data de hoje (`as_of`, UTC) e a lista do fornecedor só do próximo jogo do time (até 10 dias, `next_event_id`), só os jogadores dele. `available: false` quando o próximo jogo não tem lista e o elenco não tem afastamento em aberto. Cache 1 h, tags `participant:<id>`, `roster` e `event:<próximo jogo>`.
- `GET /v1/teams/{id}/statistics?competition=&season=` (#893): o agregado da temporada do time em `core.team_season_stat`, que o espelho (`sync:mirror`) busca na api-sports (`teams/statistics`) a cada 7 dias nas competições de tier 1 e a cada 14 no tier 2 (as de tier 3 ou mais não são buscadas) e o `afterFetch` normaliza no nosso formato (contagens, sem os percentuais em texto; placares vistos pelo time; forma do mais recente ao mais antigo). Sem filtros, a temporada mais recente e, nela, a competição em que o time mais jogou; `competition` aceita UUID ou slug. `available` lista todas as competições e temporadas com dado (para seletores). `data: null` quando não há (esporte sem o dado, hoje só o futebol tem; temporada não coletada). `updated_at` é a coleta do fornecedor; uma resposta mais antiga nunca sobrescreve a gravada. Cache de 6 h (tags `participant:<id>`, `team_season_stat`).
- `GET /v1/teams/{id}/transfers` e `GET /v1/competitions/{id}/transfers` (#832): de `core.person_transfer`, da mais recente para trás. `direction` = `all` (padrão), `in` (chegou) ou `out` (saiu); `days` = período (padrão 180, até 3650); `limit` = até 100 (padrão 20). No campeonato, os times são os da temporada atual (ou da mais recente com jogos) e a direção é do ponto de vista do campeonato (troca entre dois times dele = `in`; com `direction=out`, toda saída de um deles). Cada item: pessoa com foto, data, `kind` (`loan`, `loan_return`, `free`, `fee` com o valor em `fee`, `transfer` ou null), o texto original em `type` e os clubes de origem e destino (`id` nulo quando o clube não está no catálogo). Cache de 1 h, tags `roster`, `participant:<id>` (os times do recorte e os clubes de origem e destino), `person:<id>` (cada jogador listado) e, no campeonato, `competition:<id>`.
- `GET /v1/people/{id}`: dados de `core.person`, foto, `age`, `teams` (elencos, atual primeiro) e `external_ids` (só fontes abertas, #1736).
- Cache: times e pessoas 24 h, elenco 1 h, overview/jogos até 5 min (10 s se houver jogo ao vivo ou começando); tags `participant:<id>`, `person:<id>`, `roster`, `event`.

### 3.4 Olimpíadas e Pan-Americano

| Método e rota | Descrição |
|---|---|
| `GET /v1/multisport/games?type=OG,PAN&year=&season=&status=` | Edições (Olimpíadas de Verão/Inverno, Pan-Americano) |
| `GET /v1/multisport/games/{slug}` | Edição |
| `GET /v1/multisport/games/{slug}/medals?sort=gold\|total&region=latam&noc=` | Quadro de medalhas |
| `GET /v1/multisport/games/{slug}/schedule?date=&sport=&noc=&medal_only=&tz=` | Agenda por dia/modalidade/país (paginada por cursor) |
| `GET /v1/multisport/games/{slug}/events/{id}` | Prova: fases, unidades, resultados e medalhas |
| `GET /v1/multisport/games/{slug}/nocs/{noc}/athletes` | Delegação |
| `GET /v1/multisport/games/{slug}/today/{noc}?date=&tz=` | "Brasil hoje" / "Argentina hoy" |
| `GET /v1/multisport/history/medals?noc=BRA,ARG&type=OG,PAN&season=` | Histórico de medalhas por país |

#### 3.4.1 Implementação (`apps/api/src/routes/v1/multisport.ts`)

- **Módulo `multisport`** (planos `live_intelligence` e `enterprise`). Países pelo código COI (`BRA`, `CHI`, `URU`…), case-insensitive; `noc` aceita lista separada por vírgula no histórico.
- **Regra de qualidade (docs/08 §6.4) — escolha: resposta sinalizada, não erro.** Quadro, ranking, medalhas do dia e histórico só são publicados quando `games.medal_data_quality` é `complete` ou `partial`. Fora disso a resposta é **200** com `data_quality: { level, coverage, publishable: false, notice }` e `data: []` (no histórico, a edição já iniciada vai para `withheld`, com ou sem medalha do CON carregada; as futuras ficam de fora; `withheld` traz as 10 mais recentes e `withheld_total`, quantas são). Motivos: o cliente renderiza "indisponível" sem tratar erro, a resposta é cacheável e não há como exibir número errado (a lista vem vazia). `partial` sai com `notice` localizado ("Quadro parcial: cobertura de 95,7%…"). `unknown` (sem referência para medir) e edições futuras também não publicam.
- **Quadro**: view `multisport.medal_table` (derivada, sem revogadas); `rank` é a posição no critério pedido (`sort=gold` padrão COI ou `total`), empates dividem a posição; `region=latam` filtra `LATAM_NOCS` mantendo as posições globais. `sources` traz fonte e licença (Wikidata, CC0) para atribuição.
- **Agenda**: unidades (`multisport.unit`) da edição, por início; `date` é o dia **local** no `tz` pedido ou, sem `tz`, no fuso da sede; `sport` aceita código do esporte ou da disciplina (ODF); `noc` filtra unidades com resultado/participante do CON; `medal_only=true` só unidades de medalha. Vazia enquanto a agenda oficial não é carregada (hoje não há fonte de agenda).
- **Delegação** (`basis: medals_and_results`): atletas derivados das medalhas (individuais e integrantes de equipes) e dos resultados, por ouro → prata → bronze → nome. A lista oficial de inscritos é follow-up.
- **"Hoje"**: unidades do dia com o CON e medalhas com `awarded_at` no dia (só se publicável); `medal_chances` e `where_to_watch` vêm `null` (reservados). Sem `date`, "hoje" é calculado no fuso (`tz` ou da sede).
- **Cache**: edições e histórico 24 h; quadro 24 h (encerrada), 60 s (em andamento) ou 1 h (futura); agenda, provas e "hoje" 5 min; delegação 1 h. Tags `games:<id>`, `medal_table:<id>`, `medal`, `unit`.
- **#78**: os torneios coletivos (futebol, basquete, vôlei, handebol…) ficam ligados à edição por `multisport.games_competition` e seus jogos são eventos comuns do `core` (listados por `/v1/events`, #31, pela competição); quando houver agenda por unidade, a ligação unidade ↔ evento canônico sai em `core_event_id`.

### 3.6 Busca global (`apps/api/src/routes/v1/search.ts`)

`GET /v1/search?q=&types=&sport=&limit=&locale=` — módulo `core_data`. Uma chamada para a caixa de busca dos clientes (a demo usa no ⌘K):

| Parâmetro | Regra |
|---|---|
| `q` | 2 a 80 caracteres, sem diferença de caixa nem de acento (`verdao` = `Verdão`). Com 2 caracteres, só casa no começo de uma palavra (`br` acha Brasil, não Gibraltar). |
| `types` | Lista separada por vírgula de `team`, `competition`, `event`, `person`, `venue`, `country` (padrão: todos). |
| `sport` | Só times, competições, jogos e pessoas desse esporte (estádios e países ficam de fora). Sem ele, valem os esportes do plano. |
| `limit` | Máximo **por tipo**, 1–20 (padrão 5). |

Onde cada tipo procura:

- `team`: nome de exibição (§3.3), nome do fornecedor, `short_name`, `code` e, da base semântica (`semantic.team_profile`), nomes oficial/curto/sigla, `labels` por locale e apelidos; também os nomes anteriores derivados dos jogos.
- `competition`: nome localizado (`labels` do catálogo e da base semântica), nome do fornecedor, slug, apelidos por locale e apelido do troféu. Traz `slug`.
- `event`: jogos ao vivo (a mesma regra de `/v1/events/live`) e agendados dos próximos 14 dias dos 8 melhores times encontrados; o jogo herda o casamento do time. `event` traz `starts_at`, `status`, `live`, competição e participantes (casa primeiro).
- `person`: nome, nome completo (`first_name` + `last_name`) e sobrenome; `detail` é o time do elenco mais recente.
- `venue`: nome curado (vence o do fornecedor), nome do fornecedor, apelidos e nomes anteriores (curadoria e fornecedor); a cidade não conta como nome.
- `country`: nome em todos os locales; código ISO e sigla do COI só por inteiro (`bra`).

Resposta: `{ "q": "verdao", "data": [SearchResult…] }`, uma lista só. Cada item tem `type`, `id` (código em `country`), `name` no locale, `match` (`exact` · `prefix` · `contains`), `matched` (o apelido, sigla ou nome anterior que casou; `null` quando foi o próprio nome), `sport`, `country`, `image` (escudo, logo, foto, imagem do estádio ou bandeira) e `detail` (país do time ou da competição, time da pessoa, cidade do estádio, competição do jogo, confederação do país).

Ordem: primeiro o nível do casamento (exato, começo do nome ou de uma palavra, trecho); no empate, a ordem de `types` e a relevância dentro do tipo — times com perfil na base semântica, depois o melhor tier e o número de jogos no último ano; competições por tier e prestígio; pessoas com elenco e foto; estádios curados e por capacidade.

Implementação: o SQL pré-seleciona até 40 candidatos por tipo com um regex `~*` em que cada letra vira uma classe com as variantes acentuadas (sem a extensão `unaccent`; dobrar cada linha com `translate` custava ~10× mais) e ordena pelo nível do casamento; o JS confirma o casamento e escolhe o apelido (`apps/api/src/search/match.ts`). Cache: 24 h (`catalog`) sem jogos; 5 min (`schedule`) quando `types` inclui `event` (o padrão). O smoke test pós-deploy (`infra/vps-telemetry/smoke.mjs`) confere que `verdao` acha o Palmeiras.

## 4. Onde assistir

```http
GET /v1/events/{id}/where-to-watch?country=BR&region=SP&locale=pt-BR
```

```json
{
  "event_id": "0192c7e2-…",
  "country": "BR",
  "status": "resolved",
  "message": null,
  "options": [
    {
      "id": "…",
      "provider": "Emissora de TV aberta X",
      "channel": "Canal X",
      "medium": "free_tv",
      "access_model": "free",
      "region": null,
      "confidence": 0.97,
      "status": "confirmed",
      "last_verified_at": "2026-10-21T12:00:00Z",
      "sources": [ { "publisher": "Organizador da competição", "url": "https://…" } ],
      "logo": "https://assets.…/broadcasters/3f2a….svg",
      "logo_dark": "https://assets.…/broadcasters/9c1e….svg"
    }
  ],
  "to_confirm": [],
  "updated_at": "2026-10-21T12:00:00Z"
}
```

Regras de contrato:

| Regra | Comportamento |
|---|---|
| Sem informação confiável | `status: "unknown"`, `options: []` e `message` localizada ("Não temos as informações de transmissão ainda.") — o evento **continua** existindo |
| Detentores conhecidos, jogo ainda não alocado | `options: []` e `to_confirm` com os detentores de direitos do país ("canal a confirmar"); some assim que alguma opção for confirmada |
| Conflito entre fontes ou confiança < limiar | Opção **omitida** (registrada internamente como `omitted`) |
| Mesma plataforma vinda de várias fontes | Deduplicada; fontes agregadas em `sources` |
| Correção aceita (inclusão/remoção) | Propagada ao cliente em **≤ 5 min** (purge de cache + SSE + webhook `where_to_watch.changed`). O trigger de `enrich.broadcast_option` publica a mudança no change feed sem depender do writer; purge das tags `where_to_watch:<evento>` e `event:<evento>` em < 1 s (§5, §7.1) |
| Ordenação | A API ordena por `medium`/confiança; a **ordenação final por direito de acesso do usuário** (incluído, ativação, upgrade, extra, externo) é responsabilidade do cliente, que conhece o assinante |
| Limite de exibição | A API retorna todas as opções válidas; recomenda-se exibir até 4 |

### 4.1 Implementação

- **Rota:** `GET /v1/events/{id}/where-to-watch?country=BR[&region=SP][&locale=][&tz=]` (`apps/api/src/routes/v1/where-to-watch.ts`). Exige o módulo `where_to_watch` e o país em `tenant.markets` (`MARKET_NOT_IN_PLAN`); evento inexistente → 404. `country` é ISO2 (case-insensitive); país fora dos 8 mercados responde `unknown`.
- **O que sai:** só a versão vigente com `status: confirmed` de cada opção (`enrich.broadcast_option` com `superseded_by` nulo). `pending` (0,5–0,7, emissora desconhecida), `omitted` (conflito) e `retracted` (removida) ficam só internamente. Campos extras em relação ao exemplo acima: `provider_id` (id do dicionário `config/broadcasters/<iso2>.yaml`) e `watch_url`.
- **Logo e "a confirmar":** cada opção traz `logo` (URL do nosso storage quando já espelhado; senão a origem; `null` sem logo com origem conhecida) e `logo_dark` (versão para fundo escuro, do acervo oficial; `null` = usar `logo`). Quando o acervo oficial tem o logo do canal da opção (ex.: ESPN 2), `logo`/`logo_dark` são os do canal. `to_confirm` lista os detentores de direitos sem o jogo garantido (status interno `probable`), só quando `options` está vazio.
- **Região:** com `region`, devolve as nacionais (`region: null`) + as daquela UF/praça; sem `region`, todas (cada uma com seu `region`).
- **Ordenação:** `free_tv`, `youtube`, `streaming_free`, `pay_tv`, `streaming_svod`, `official_app`, `radio`; depois confiança e nome.
- **Sem informação confiável:** `status: "unknown"`, `options: []`, `message` no locale (pt-BR: "Não temos as informações de transmissão ainda."; es-*: "Todavía no tenemos la información de transmisión.").
- **Cache:** TTL 60 s, tags `where_to_watch:<evento>` e `event:<evento>`. Toda mudança visível publica `where_to_watch.changed` no `ops.change_feed` (`entity_type = where_to_watch`, `entity_id = <evento>`, `payload.country`), o que purga Valkey + CDN em segundos (LISTEN/NOTIFY; ≤ 5 s pela varredura) e alimenta SSE/webhook (#34/#35). O teste de integração `apps/api/test/where-to-watch.integration.test.ts` mede a propagação de uma remoção editorial (meta ≤ 5 min; na prática < 1 s).

### 4.1.1 Biblioteca de emissoras — `/v1/broadcasters`

| Rota | O que devolve |
|---|---|
| `GET /v1/broadcasters[?country=BR]` | `{data: Broadcaster[]}` — emissoras de TV aberta, TV paga e streaming do onde assistir (filtro por país) |
| `GET /v1/broadcasters/{id}` | Uma emissora (404 se não existir) |

`Broadcaster`: `id` (o mesmo `provider_id` das opções), `name`, `aliases`, `kind` (`free_tv` · `pay_tv` = TV paga distribuída por cabo/satélite/IPTV · `streaming` · `radio`), `countries`, `channels`, `website`, `markets[]` (`country`, `name`, `medium`, `access_model`, `channels` por país), `logo` (`url`, `dark_url`, `source_url`, `source_page`, `license`) ou `null`, e `channel_logos[]` (`channel`, `url`, `dark_url`: logos dos canais da emissora). Exige o módulo `where_to_watch`; cache de catálogo (24 h). A biblioteca é sincronizada de `config/broadcasters/<iso2>.yaml` pelo job `wtw-rights`. O logo vem do **acervo oficial de logos** (`_official_logos.yaml`: versões clara e escura em SVG, e logos de canal, gravados no nosso storage pelo `assets:official-logos`; `source_url` = `acervo-oficial://<nó>`); sem logo no acervo, de `_logos.yaml` (arquivos da Wikimedia Commons ligados à emissora pelo Wikidata, espelhados pelo `assets:mirror`). Uso nominativo, só para identificar a emissora.

### 4.1.2 Grade de canais e ofertas — `availability` e `/v1/platforms`

A resposta do onde assistir traz o bloco aditivo **`availability`**: além de quem tem o direito, em que operadora ou streaming e em que plano o canal está (`apps/api/src/lineup/availability.ts`, consultas da grade em `@galaxie/db`).

- `free_tv[]` e `pay_tv_channels[]`: os canais das opções publicadas (`{id, name, logo, logo_dark}`, sem repetir praças).
- `platforms[]`: `{platform: {id, slug, name, kind, country, broadcaster_id, logo, logo_dark, logo_credit}, plans: [{id, name, access, via_channels[], included_services[]}]}` — `kind` = `pay_tv_operator` · `vmvpd` · `telco_bundle` · `streaming`; `access` do plano = `included` quando algum canal do jogo vem no plano, senão `addon`; `included_services` são os streamings inclusos (o adicional pago fica de fora). Logo da plataforma: o asset dela (`assets:platform-logos`, [07 §2.2.2](07-ia-tempo-real-e-enriquecimento.md#222-grade-de-canais-e-ofertas-das-plataformas)) — o da biblioteca com o mesmo site oficial, com a versão escura do acervo, ou o da Wikimedia Commons; senão, o da entrada dela na biblioteca (`broadcaster_id`); senão, `null` (a demo mostra as iniciais). `logo_credit` (`LogoCredit`: `source`, `title`, `page_url`, `author`, `license`, `license_url`, `attribution_required`, `attribution` — a atribuição pedida pelo autor, quando há — e o `text` pronto, ex. "Logo: Wikimedia Commons · Public domain"; com `attribution`, "Logo: <attribution> · <licença>") vem quando o logo é da Commons; com `attribution_required`, o crédito vai junto do logo.
- `channel_status`: `confirmed` ou `to_confirm`. Com o canal do jogo **a confirmar** (nenhuma opção publicada, só detentores dos direitos em `to_confirm`), `free_tv`, `pay_tv_channels` e `platforms` são os dos detentores no país e as plataformas que carregam esses canais — não o canal do jogo; o cliente deve dizer isso (a demo e o widget mostram o aviso "Canal deste jogo a confirmar").
- `match_channel` (`MatchChannel`): o **canal deste jogo**, por momento do jogo — o que a página deve dizer antes, durante e depois:
  - `phase`: `pre` (antes; inclui adiado) · `live` (em andamento, intervalo, paralisado) · `post` (encerrado);
  - `state`: `confirmed` (há canal confirmado para este jogo) · `to_confirm` (antes ou ao vivo, sem canal confirmado) · `not_confirmed` (encerrado e o canal nunca foi confirmado);
  - `headline` e `hint`, já no idioma pedido: antes com canal "Passa em Globo e Premiere"; ao vivo "Ao vivo em Premiere"; encerrado "Transmitido por Premiere" ou "Não confirmamos o canal deste jogo"; sem canal, "Canal deste jogo a confirmar" — com o `hint` "O canal do jogo sai mais perto da partida." **só antes do jogo** (ao vivo e encerrado, `hint = null`);
  - `channels[]` (`ConfirmedChannel`): `{id, name, logo, logo_dark, channel, medium, confirmed_at, post_match, source}` — `confirmed_at` é a primeira confirmação, `post_match = true` quando a confirmação foi refeita depois do jogo (quem de fato transmitiu) e `source` (`ConfirmedChannelSource`: `publisher`, `url`, `excerpt`, `kind` = `official` · `press` · `editorial` · `rights`) é a melhor fonte (oficial vale mais que imprensa; `rights` = a tabela de direitos garante o jogo, ex. detentor exclusivo).
  Os canais vêm das opções publicadas e do **canal do jogo** gravado pelo job `wtw-channel` (`enrich.match_channel`, [07 §2.2.4](07-ia-tempo-real-e-enriquecimento.md#224-canal-do-jogo)): canal confirmado ali que ainda não era opção publicada entra em `options` (e em `free_tv`/`pay_tv_channels`) como `confirmed`, e o "a confirmar" sai. Reprise não é inventada: a demo, depois do jogo, só aponta os vídeos relacionados que já existem ([12](12-conteudo-relacionado.md)).
- `your_operator`: a operadora do próprio tenant (`api.tenant.operator_platform_id`), com os planos em que o jogo está (`plans: []` = não está na grade dela); `null` quando o tenant não é operadora.
- **Regra por tenant:** com operadora e `show_other_operators = false`, `platforms` traz só a própria operadora e os streamings; com `true`, ou sem operadora (outros tenants e a demo), todas, a do tenant primeiro.
- **Piso editorial:** `LINEUP_MIN_REVIEW_STATUS` (`draft` | `reviewed` | `approved`, padrão `approved`; painel Ajustes → Produtos → Grades e ofertas, aba Ajustes), no mesmo padrão do `SEMANTIC_MIN_REVIEW_STATUS`.
- **Cache:** a operadora do tenant (e o filtro dela) entra no `vary`; tags `platform` e `platform:<id>` somadas às do onde assistir.

| Rota | O que devolve |
|---|---|
| `GET /v1/platforms[?country=BR]` | `{data: Platform[]}` — plataformas acima do piso, com a mesma regra por tenant |
| `GET /v1/platforms/{id}/lineup` | `{platform, plans: [{id, name, channels[], services[]}]}` (canais e streamings com `access`); 404 se não existe, está abaixo do piso ou é concorrente escondida do tenant; 403 se o país não está nos mercados |

### 4.1.3 Lista de canais do cliente — `client_channels` e `/v1/channel-list`

O cliente manda **só a lista de canais** dele (um M3U ou os nomes, um por linha) e o onde assistir passa a dizer em quais desses canais o jogo passa. **Nunca pedimos o EPG**: o guia de programação é licenciado ao cliente pelo fornecedor dele. Do M3U só o nome do `#EXTINF` (e o `group-title`) é lido; URL de stream, `tvg-id`, logo e qualquer dado de EPG são descartados na leitura (o portal corta as URLs já no navegador).

O casamento é feito contra **todas as emissoras dos mercados do tenant** (cada emissora × país é um "direito"), uma vez, no envio — não a cada jogo. Código primeiro, IA só nas sobras, validador depois ([07 §2.2.3](07-ia-tempo-real-e-enriquecimento.md#223-lista-de-canais-do-cliente)). Cada emissora sai com um tipo de casamento:

| `match` | Quando |
|---|---|
| `exact` | O canal é a emissora no país. Praça e afiliada não são modeladas (a geolocalização é da operadora): "BR: \|SP\| GLOBO HD", "GLOBO RJ" e "RBS TV" casam todos como `exact` com a Globo, e **todos entram** |
| `generic_feed` | Sinal pan-regional (ou de outro país) da emissora, sem o feed do país na lista — ex.: "ESPN HD" sem prefixo para a ESPN do Chile e da Colômbia |
| `name_mismatch` | Mesma marca com sufixo diferente — ex.: "CL: CHILEVISION SPORTS" para o sinal aberto Chilevisión (marca de praça não conta como sufixo); vem com `note` para o cliente conferir |
| `not_in_list` | Nenhum canal da lista leva a emissora (direito só de streaming nunca casa `exact` com canal linear; canal "VOD" nunca casa) |

**No onde assistir:** com a lista do tenant **confirmada**, cada item de `options[]` e de `to_confirm[]` ganha `client_channels: [{index, name, match}]` — os canais da lista (posição e nome como o cliente mandou) que levam aquela emissora no país do pedido. `[]` = a emissora tem o jogo, mas não está na lista; sem lista confirmada, o campo não vem. Quando a opção tem canal com número de feed ("ESPN 2"), os canais da lista com o mesmo feed vêm primeiro. A lista confirmada entra no `vary` do cache (por tenant e confirmação).

| Rota (chave secreta; módulo `where_to_watch`) | O que faz |
|---|---|
| `GET /v1/channel-list` | A lista (`channels[]`), o casamento proposto (`matches[]`: `{country, provider_id, provider, access, match, channels[{index, name}], origin, note}`) e o confirmado (`confirmed_matches`), com `status` (`review` · `confirmed`) e `ai_status` (`not_needed` · `pending` · `done` · `failed`); 404 sem lista |
| `PUT /v1/channel-list` | `{content, format?: m3u\|text, default_country?}` — envia ou substitui (até 2 MB e 5.000 canais; nomes repetidos são descartados). A resposta traz `duplicates` (repetidos descartados) e `truncated` (canais além dos 5.000 que ficaram de fora; 0 = lista inteira), como o aviso do portal. O casamento por código sai na resposta; as sobras vão para a IA (`ai_status: pending`). Correções feitas no portal seguem valendo para os canais de mesmo nome. `default_country` vale para os canais sem país no nome nem no grupo |
| `POST /v1/channel-list/reprocess` | Refaz o casamento com o dicionário de emissoras e os mercados atuais (mesma lista, mesmas correções). Sem mudança, a confirmação continua |
| `POST /v1/channel-list/confirm` | O casamento proposto passa a ser o servido em `client_channels` |

Respostas com `Cache-Control: no-store`; a chave publicável não acessa (403 `PUBLISHABLE_KEY_NOT_ALLOWED`), e a secreta de teste só lê: enviar, reprocessar e confirmar respondem 403 `LIVE_KEY_REQUIRED`, porque a lista vale para os widgets no ar (#2015). A versão confirmada continua servida até a próxima confirmação, mesmo com a lista em revisão. Tabela `api.tenant_channel_list` (uma linha por tenant, migration `0033_lista_canais_cliente`); funções em `@galaxie/db/channel-lists`.

### 4.2 Rotas internas (correção editorial, auditoria e métricas)

Mesmo guard de `/internal/admin`: `x-galaxie-admin-key` validada contra `ADMIN_KEY_HASHES` e allowlist `ADMIN_IP_ALLOWLIST` (sem hashes configurados, as rotas respondem 503) e `x-galaxie-actor` com o handle interno de quem age (`[a-z0-9._-]`, sem e-mail) — gravado na trilha `enrich.broadcast_correction`. Respostas com `Cache-Control: no-store`.

| Método e rota | Efeito |
|---|---|
| `GET /internal/where-to-watch/events/{id}?country=BR[&history=true]` | Versões vigentes (todos os status), últimas execuções do agente e, com `history`, todas as versões e a trilha de correções |
| `POST /internal/where-to-watch/events/{id}/options` | Inclui opção `confirmed` (confiança 1,00, `produced_by = editorial:<handle>`): `{country, region?, provider, provider_id?, channel?, medium, access_model, watch_url?, evidence?[{url, excerpt}], reason, reported_at?}` |
| `PATCH /internal/where-to-watch/options/{optionId}` | Corrige a versão vigente (nova versão editorial; versão desatualizada → 409 `CONFLICT`) |
| `DELETE /internal/where-to-watch/options/{optionId}` | Remove (`{reason, reported_at?}`): nova versão `retracted` editorial |
| `POST /internal/where-to-watch/events/{id}/rerun` | Enfileira reexecução do agente (`{country, mode?: full\|revalidate, reason}`) → 202 |
| `GET /internal/where-to-watch/audits` · `POST /internal/where-to-watch/audits/{auditId}` | Fila de auditoria amostral e veredito (`{verdict: correct\|incorrect\|unsure, note?}`) |
| `GET /internal/where-to-watch/metrics[?format=prometheus][&days=30][&countries=BR,AR]` | Métricas e metas de docs/07 §4 (JSON ou formato de texto do Prometheus) |

Versões editoriais **travam** a chave (região × emissora × meio): o agente não as sobrescreve nem as retrai. A blocklist editorial também vale para inclusões e correções (400). `reported_at` (quando o erro foi reportado) alimenta a métrica de tempo de correção.

## 5. Tempo real

| Mecanismo | Rota | Uso |
|---|---|---|
| **SSE** | `GET /v1/stream?events=<ids>&topics=score,status,incidents,where_to_watch` | Cards ao vivo na TV/web sem recarregar |
| **Webhooks** | Configurados por tenant | `event.status_changed`, `event.score_changed`, `event.incident_added`, `where_to_watch.changed`, `event.context_published` — assinados com HMAC-SHA256 |
| **Polling** | `GET /v1/events/live` com `ETag` | Clientes simples |

**Tópicos** (nome curto em `?topics=` → nome completo no SSE/webhook) e o módulo do plano exigido:

| Curto | Tópico | Quando | Módulo |
|---|---|---|---|
| `status` | `event.status_changed` | Mudou `status`, `status_detail` ou o relógio (`clock`) do evento | `core_data` |
| `score` | `event.score_changed` | Mudou o placar | `core_data` |
| `incidents` | `event.incident_added` | Lance novo na timeline (gol, cartão, VAR...) | `core_data` |
| `where_to_watch` | `where_to_watch.changed` | Opção de transmissão incluída, corrigida ou removida | `where_to_watch` |
| `context` | `event.context_published` | Cenário/resumo de IA publicado ou revisado | `live_intelligence` |

**Payload** (`data:` do SSE e corpo do webhook — schema `RealtimeChange` no OpenAPI), compacto: o evento, o tópico, os campos que mudaram e os novos valores. Para o estado completo, use a rota REST do evento.

```json
{
  "id": "1042",
  "topic": "event.score_changed",
  "event_id": "0192c7e2-6c1f-7a33-9a51-5b3e0f7c2d10",
  "sport": "football",
  "competition_id": "0192c7e1-…",
  "changed": ["score"],
  "data": { "score": { "home": 1, "away": 0 } },
  "occurred_at": "2026-10-21T22:47:12.345Z"
}
```

`data` por tópico: `status`/`status_detail`/`clock` (+ `previous.status`); `score` (+ `previous.score`); `incidents: [{ id, sequence, minute, extra, type, detail, participant_id, person_id }]`; `countries: ["BR"]` (países afetados — recortados aos mercados do tenant); `contexts: [{ locale, kind, review_status }]`; `added`/`removed`/`changed` (ids dos vídeos) no conteúdo relacionado.

**Gol anulado (`goal_cancelled`).** Quem mostrou "GOL!" recebe um sinal explícito para desfazer: `data.goal_cancelled: true` no `event.incident_added` quando o lance novo é um VAR de gol anulado (`Goal cancelled`, `Goal Disallowed - ...`), do fornecedor ou inferido pela Galaxie quando a fonte apaga o gol sem mandar o VAR (sequence a partir de 100000, depois de o gol ficar 45 s fora da timeline). Só o lance confirma a anulação: o placar do fornecedor oscila sozinho (resposta atrasada, gol que volta), então o `event.score_changed` não leva o sinal, só o placar novo e o anterior (`previous.score`). O campo só aparece quando é `true`. Na REST, a timeline marca o gol com `disallowed` (§3.2.1).

```json
{
  "topic": "event.incident_added",
  "changed": ["incidents"],
  "data": {
    "incidents": [{ "sequence": 100000, "minute": 62, "type": "var", "detail": "Goal cancelled" }],
    "goal_cancelled": true
  }
}
```

**Ao vivo (Live Poller, #55) — sem tópico próprio.** O poller (`services/ingestor/src/live`) aplica cada tick pela normalização, que grava `core.event` e `core.event_incident`; os triggers de captura publicam então `event.score_changed`, `event.status_changed` e `event.incident_added` — o mesmo caminho de qualquer outro writer, uma vez só por mudança. O sinal `topic = live` que o poller também publica no change feed (gol, encerramento, fonte *stale*/recuperada) é **interno**: purga as tags `live`, `competition:<id>` e `season:<id>` e serve à operação, mas não sai no SSE nem nos webhooks (não é um tópico público), o que evita entregas duplicadas. A fonte fora do ar não gera mudança pública: o último placar válido fica e `data_freshness.is_stale` aparece na REST. Medido (teste `tests/integration/test/live-sse.integration.test.ts`: `fixtures?live=` falso → `LivePoller.tick` → cliente SSE): gol no stream em ~80 ms (meta ≤ 5 s).

### 5.1 SSE — `GET /v1/stream`

```http
GET /v1/stream?events=<id>,<id>&topics=score,status,incidents
x-galaxie-key: gs_live_xxx
Last-Event-ID: 1041
```

| Parâmetro | Regra |
|---|---|
| `events` | Até 200 IDs de evento (vírgula). Vazio = todos os eventos do contrato |
| `competitions`, `sports` | Filtros adicionais (até 50 competições, 20 esportes); esporte fora do contrato → 403 |
| `topics` | Nomes curtos ou completos; padrão: todos os do plano. Tópico de módulo não contratado → 403 `MODULE_NOT_IN_PLAN` |
| `Last-Event-ID` / `?last_event_id=` | Retoma: reenvia do `ops.change_feed`, em ordem, as mudanças após esse ID (até 5000; acima disso chega `event: replay_truncated` com `reason: "max_replay"` e o cliente deve recarregar o estado pela REST). O change feed guarda `CHANGE_FEED_RETENTION_DAYS` dias (padrão 7; job `change-feed-prune` do ingestor, que mantém a última mudança de cada entidade e o que os webhooks ainda não leram). ID anterior ao que a retenção já apagou (`ops.change_feed_prune`): o que restou é reenviado e chega `replay_truncated` com `reason: "retention"` |
| `?token=` | Token curto (5 min) para o `EventSource` do navegador, que não envia headers: `POST /v1/stream/token` (abaixo) |
| `?key=` | **Obsoleto** desde 28/10/2026, aceito até 27/12/2026 (depois, 401): a chave secreta na URL (ver abaixo) |

Mensagens: `id:` (ID da mudança), `event:` (tópico), `data:` (JSON). O stream começa com `retry: 3000` e, depois da retomada, `event: ready` com `{ "last_event_id": "...", "topics": [...] }`. Heartbeat a cada 15 s (comentário `: hb <ts>`), que mantém proxies e balanceadores com a conexão aberta. A cada heartbeat a chave é revalidada (cache de 60 s do autenticador): chave revogada ou expirada, tenant suspenso ou módulo/esporte retirado do plano encerram o stream com `event: access_revoked` (`{ code, message, detail }`) — a reconexão do `EventSource` recebe então o 401/403. A resposta leva os mesmos headers de segurança e de CORS (`CORS_ORIGINS`) das demais rotas, então `EventSource` de outra origem autorizada funciona. Aberto com o token curto (`?token=`), o stream também leva `Access-Control-Allow-Origin` para a origem da página quando ela está na lista de alguma chave publicável ativa do mesmo tenant (#1700): o cliente autoriza o site dele criando a chave publicável, sem pedir à Galaxie. Origem de outro tenant ou fora das listas: o stream abre, sem CORS, e o navegador bloqueia.

**No navegador: token curto (`POST /v1/stream/token`).** O `EventSource` nativo não envia headers. A chave secreta
nunca vai ao navegador: o **seu backend** troca a chave (no header) por um token de 5 minutos, e o navegador abre o
stream com `?token=`.

```http
POST /v1/stream/token
x-galaxie-key: gs_live_xxx

201 Created
cache-control: no-store
{ "data": { "token": "gst_…", "expires_at": "2026-10-28T12:05:00.000Z", "expires_in": 300 } }
```

- O token só abre o `/v1/stream` do tenant e da chave que o pediram. Não serve para outra rota, não emite outro token
  e não leva o segredo da chave. É assinado pela API: o `STREAM_TOKEN_SECRET` é o mesmo em todas as instâncias. Em
  produção a API não sobe sem ele; fora dela, cada processo sorteia o seu, e o token deixa de valer ao reiniciar.
- Os 5 minutos são para **abrir** o stream. O stream aberto continua e é revalidado pela chave a cada heartbeat, como
  com o header: chave revogada encerra em até 60 s.
- **Reconexão.** Depois de um erro, o `EventSource` tenta de novo com a mesma URL, e um token vencido recebe 401 (o
  `EventSource` desiste). Feche, peça outro token e reabra com `?last_event_id=` (um `EventSource` novo não reenvia o
  `Last-Event-ID`):

```js
let ultimo;
async function conectar() {
  // /stream-token: rota do SEU backend, que chama POST /v1/stream/token com a chave no header
  const { token } = await (await fetch('/stream-token', { method: 'POST' })).json();
  const retomar = ultimo ? `&last_event_id=${ultimo}` : '';
  const es = new EventSource(`${API}/v1/stream?events=${id}&topics=score,status&token=${token}${retomar}`);
  es.addEventListener('event.score_changed', (e) => {
    ultimo = e.lastEventId;
    atualizarPlacar(JSON.parse(e.data));
  });
  es.onerror = () => {
    es.close();
    setTimeout(conectar, 3000);
  };
}
conectar();
```

**`?key=` (obsoleto).** A chave secreta na query fica em histórico do navegador, logs de proxies/CDN e no `Referer`.
Continua aceita até **27/12/2026**, e a resposta leva `Deprecation: @1793145600`,
`Sunset: Sun, 27 Dec 2026 00:00:00 GMT` e `Link: </docs>; rel="deprecation"`. A API registra um aviso por tenant por
dia (`sse.query_key_deprecated`), para o time da Galaxie avisar quem ainda usa. A partir de 27/12/2026 00:00 UTC
(decisão de 02/12/2026, #1649), `/v1/stream?key=` responde `401 INVALID_KEY` com o detalhe dizendo para trocar
para o token curto; o corte liga sozinho pela data, sem deploy. A API remove `key=` e `token=` dos
próprios logs. `?key=` e `?token=` só valem para `/v1/stream`. No servidor ou em apps, use o header `x-galaxie-key`
(ex.: `fetch` lendo o stream).

**Limites e robustez.**

- **Conexões por tenant:** no máximo `SSE_MAX_CONNECTIONS_PER_TENANT` (padrão 100) simultâneas, somando todas as instâncias (lease por conexão no Valkey, renovado no heartbeat; expira sozinho se a instância cair), ou menos quando a faixa `core_data.sse_connections` dos direitos do tenant é menor (5 na conta em `trial`, pelo modelo `trial` de `config/catalog/plans.yaml`). Acima → 429 `RATE_LIMITED` com `retry-after: 30`. A abertura também conta no rate limit da rota.
- **Conexões por instância:** cada processo da API aceita no máximo `SSE_MAX_CONNECTIONS` (padrão 1000) streams, somando todos os tenants. Acima → 503 `DEGRADED` com `retry-after` entre 15 e 44 s (espalhado, para os recusados não voltarem juntos); enquanto isso, o estado sai pela API REST. Métricas: `galaxie_sse_connections_open` e `galaxie_sse_connections_rejected_total{reason}`; alerta `SseProcessLimitReached`.
- **Backpressure:** se o cliente não consome (socket cheio), as mensagens ficam numa fila de até 1 MiB; estourou, a conexão é derrubada e o cliente retoma pelo `Last-Event-ID` — um cliente lento nunca segura memória da API.
- **Entrega:** pelo menos uma vez, em ordem de ID na prática; a mesma mudança não é repetida numa conexão (deduplicação por ID). Clientes devem tratar mudanças como idempotentes pelo `id`.

**Arquitetura (fan-out horizontal).**

```mermaid
flowchart LR
  W[Writers<br/>ingestor · agentes · editorial] --> T[(core.event · event_incident<br/>enrich.broadcast_option · event_context)]
  T -- triggers --> CF[(ops.change_feed)]
  CF -- NOTIFY ops_change_feed --> R[Relay<br/>1 instância líder]
  R -- PUBLISH stream:changes --> V[(Valkey)]
  V --> A1[API 1 · SSE] & A2[API 2 · SSE] & A3[API n · SSE]
  CF --> WK[Worker de webhooks] --> CL[Endpoints dos clientes]
  CF --> P[Purge de cache · CDN]
```

1. **Captura** (migration `0006_realtime`): triggers em `core.event` (status/detalhe/relógio → `event.status_changed`; placar → `event.score_changed`), `core.event_incident` (INSERT → `event.incident_added`; lances de eventos que começaram há mais de 2 dias — carga histórica — não notificam), `enrich.broadcast_option` (INSERT/UPDATE/DELETE → `where_to_watch.changed`; só reverificar `last_verified_at` não notifica) e `enrich.event_context` (publicado/revisado → `event.context_published`; texto no ar que a revisão rejeita → `event_context.rejected`, tópico interno que só purga o cache, migration `0049`) e a grade de canais e ofertas (`enrich.platform`, `platform_plan`, `plan_channel`, `plan_service`, `platform_addon`: INSERT/UPDATE/DELETE → `lineup` com `platform:<id>`, tópico interno que purga `/v1/platforms` e o onde assistir; só colunas de controle, como `seen_at`, `updated_at`, `proposed_change`, `sources` e as páginas de planos, não notificam; migration `0050`). Todos chamam `ops.publish_change()`, a mesma função usada por `publishChange()` no app: a mesma (tópico, entidade) publicada várias vezes **na mesma transação** vira uma linha só, com os payloads fundidos (listas acumulam). O NOTIFY sai no commit.
2. **Relay**: uma instância por vez (lease `<prefixo>stream:relay` no Valkey, 10 s) lê o change feed — acordada pelo NOTIFY e por varredura a cada 1 s — e publica cada mudança pública no canal `<prefixo>stream:changes`. O cursor tolera IDs que ficam visíveis fora de ordem (transações lentas) e pula lacunas definitivas após 10 s.
3. **Hub**: toda instância assina o canal e entrega às suas conexões, aplicando filtros e o contrato do tenant (módulos, esportes, mercados). Sem Valkey, cada instância é seu próprio relay (desenvolvimento).

**Latência medida** (testes de integração, Postgres + Valkey locais): mudança no banco → mensagem SSE em ~10–20 ms com NOTIFY; ~1 s só com a varredura (sem NOTIFY). Meta: ≤ 5 s. Troca de líder do relay (instância caiu): até 10 s.

### 5.2 Webhooks

Cadastro (por enquanto via CLI de administração; a API de autoatendimento é um follow-up):

```bash
pnpm --filter @galaxie/api webhook create --tenant demo-local --url https://cliente.example/hooks/galaxie \
  --topics score,status,where_to_watch [--events <ids>] [--competitions <ids>] [--sports football]
# exibe o segredo whsec_... uma única vez
pnpm --filter @galaxie/api webhook list [--tenant demo-local]
pnpm --filter @galaxie/api webhook disable|enable --id <endpoint>
pnpm --filter @galaxie/api webhook dlq [--id <endpoint>]
pnpm --filter @galaxie/api webhook replay --id <endpoint> | --deliveries <ids>
pnpm --filter @galaxie/api webhook seal-secrets   # cifra segredos legados / recifra após rotacionar a KEK
```

URL: `https://` (http só para `localhost`, ou com `--allow-http`), sem credenciais, sem IP privado/link-local/reservado. Na entrega, destino cujo DNS resolve para rede privada, loopback ou link-local (metadata) falha a tentativa (`BlockedTargetError`; `WEBHOOK_ALLOW_PRIVATE_TARGETS=true` só em desenvolvimento). Sem `--topics`, o endpoint recebe todos os tópicos do plano; filtros e contrato do tenant valem como no SSE, inclusive a cobertura de dados: `--competitions` de fora da cobertura é aceito no cadastro, mas nada dele é entregue (§1.1, Cobertura). Endpoint desativado, tenant fora dos estados que entregam ou plano sem webhooks: as entregas pendentes vão para a DLQ sem envio, com `last_error` em código estável e frase em inglês (#2004): `endpoint_disabled`, `tenant_suspended`, `tenant_trial`, `tenant_inactive` (com o estado no fim da frase) ou `plan_without_webhooks`. O módulo do tópico também é conferido na hora de entregar, não só no enfileiramento: o payload fica congelado na fila e as retentativas duram horas, então a entrega de um módulo que o tenant perdeu nesse meio-tempo vai para a DLQ com `module_not_in_plan` (#2016). Destino bloqueado na entrega: `BlockedTargetError: target_blocked: …`; segredo que não abre do nosso lado: `WebhookSecretError: secret_unavailable: …` (não conta para o circuit breaker).

**Requisição** — `POST` com o corpo `RealtimeChange` (acima) e os headers:

| Header | Valor |
|---|---|
| `x-galaxie-signature` | `t=<unix segundos>,v1=<hex de HMAC-SHA256(segredo, "<t>.<corpo bruto>")>` |
| `x-galaxie-event` | Tópico |
| `x-galaxie-delivery` | ID da entrega |
| `x-galaxie-attempt` | Tentativa (1, 2, ...) |
| `idempotency-key` | `<endpoint>:<id da mudança>` — igual em todas as tentativas; descarte duplicatas por ela |
| `user-agent` | `galaxie-sports-webhooks/0.1` |

**Retentativas e DLQ.** Qualquer resposta fora de 2xx (inclusive redirecionamentos, que não são seguidos) ou timeout de 10 s é falha. Retentativa exponencial: 10 s, 20 s, 40 s... (±20% de jitter, teto de 1 h), até 10 tentativas (~2,5 h); depois a entrega vai para a **DLQ** (`status = dead` em `api.webhook_delivery`), listável e reenfileirável pela CLI. O corpo fica congelado no enfileiramento: retentativas reenviam exatamente o mesmo JSON (a assinatura é refeita com o `t` do envio). Um endpoint que passa 24 h só falhando, com pelo menos 3 entregas na DLQ, é desativado automaticamente (o portal mostra o motivo; reative e reenvie a DLQ depois de corrigir), e cada endpoint recebe no máximo 600 entregas por minuto. Configuração do worker: `WEBHOOK_MAX_ATTEMPTS`, `WEBHOOK_RETRY_BASE_MS`, `WEBHOOK_TIMEOUT_MS`, `WEBHOOK_BREAKER_HOURS`, `WEBHOOK_ENDPOINT_RATE_PER_MIN`.

**Worker** — processo separado da API (`pnpm --filter @galaxie/api webhooks:worker`), para que endpoints lentos nunca disputem recursos com as requisições. Pode rodar em mais de uma instância: o enfileiramento (cursor em `api.webhook_cursor`) e a reivindicação de entregas usam `FOR UPDATE SKIP LOCKED`, e cada entrega é única por (endpoint, mudança). Latência medida (local): mudança → POST no endpoint em ~20–60 ms.

**Verificação da assinatura (Node):**

```js
import { createHmac, timingSafeEqual } from 'node:crypto';

/** Verifica `x-galaxie-signature` sobre o corpo BRUTO (antes de JSON.parse). */
export function verifyGalaxieSignature(rawBody, header, secret, toleranceSec = 300) {
  const parts = Object.fromEntries(header.split(',').map((p) => p.trim().split('=', 2)));
  const t = Number(parts.t);
  if (!Number.isInteger(t) || !parts.v1) return false;
  if (Math.abs(Date.now() / 1000 - t) > toleranceSec) return false; // proteção contra replay
  const expected = createHmac('sha256', secret).update(`${t}.${rawBody}`).digest();
  const received = Buffer.from(parts.v1, 'hex');
  return received.length === expected.length && timingSafeEqual(expected, received);
}

// Express: app.post('/hooks/galaxie', express.raw({ type: 'application/json' }), (req, res) => {
//   if (!verifyGalaxieSignature(req.body.toString('utf8'), req.get('x-galaxie-signature'), SECRET))
//     return res.sendStatus(401);
//   const change = JSON.parse(req.body);   // deduplique por req.get('idempotency-key')
//   res.sendStatus(204);                   // responda rápido; processe de forma assíncrona
// });
```

O segredo fica em `api.webhook_endpoint.secret` **cifrado** (AES-256-GCM) com a KEK `WEBHOOK_SIGNING_SECRET`, que fica fora do banco; só o worker o decifra, para assinar. `webhook create` exige a KEK no ambiente; endpoints antigos com o segredo em texto puro continuam sendo entregues e são cifrados por `pnpm --filter @galaxie/api webhook seal-secrets` (detalhes, comportamento sem KEK, rotação da KEK e `WEBHOOK_REJECT_PLAINTEXT_SECRETS`: SECURITY.md › Webhooks). Recomendado recriar os endpoints legados: o segredo antigo esteve em texto puro e segue nos backups até o fim da retenção. Rotação do segredo do endpoint: cadastre um novo endpoint, migre o receptor e desative o antigo.

## 6. Erros

Formato RFC 9457 (`application/problem+json`):

```json
{ "type": "https://docs.galaxiesports.com/errors/quota", "title": "Plano não inclui o módulo where_to_watch", "status": 403, "code": "MODULE_NOT_IN_PLAN" }
```

| Código | Situação |
|---|---|
| 400 `INVALID_PARAMS` | Parâmetro inválido |
| 401 `INVALID_KEY` | Chave ausente/inválida (também quando o segredo está errado num tenant sem acesso: o estado do cliente não vaza pelo prefixo) |
| 401 `TENANT_PENDING_REVIEW` | Cadastro em provisionamento ou na fila de revisão da equipe ([ciclo de vida do tenant](runbooks/ciclo-de-vida-do-tenant.md)) |
| 401 `TENANT_REJECTED` | Cadastro recusado pela equipe |
| 401 `TRIAL_EXPIRED` | O trial acabou sem contratação; `upgrade_url` leva a Planos e módulos |
| 402 `SUBSCRIPTION_SUSPENDED` | Assinatura suspensa (cobrança ou equipe); `upgrade_url` leva a Planos e módulos |
| 401 `TENANT_CANCELLED` | Conta cancelada: os dados ficam pelo prazo de guarda, as chaves não autenticam |
| 403 `MODULE_NOT_IN_PLAN` / `MARKET_NOT_IN_PLAN` | Recurso fora do contrato |
| 403 `COMPETITION_NOT_IN_PLAN` | Competição (ou evento dela) fora da cobertura de dados do plano e dos pacotes (§1.1, Cobertura); listas não dão erro, só filtram |
| 403 `ORIGIN_NOT_ALLOWED` | Chave publicável usada de uma origem fora da lista dela (ou sem `Origin`/`Referer`), §1.3 |
| 403 `PUBLISHABLE_KEY_NOT_ALLOWED` | Chave publicável em rota que ela não alcança (escrita, `/v1/account`, SSE, espelho), §1.3 |
| 403 `LIVE_KEY_REQUIRED` | Chave secreta de teste numa escrita de configuração que vale no ar: lista de canais, ID externo de transmissão, `PUT /v1/chat/config`, `PATCH /v1/chat/rooms/{jogo}`, `PUT /v1/community-app/site` (#2015). Conteúdo (enquetes, trivia, bolões) segue aceitando a chave de teste |
| 403 `FAN_AGE_RESTRICTED` | O portão de idade recusou a ação (faixa, comprovação ou responsável contra a ficha do país); o motivo vem em `age_gate`, §9 |
| 404 `NOT_FOUND` | Entidade inexistente |
| 409 `CONFLICT` | Conflito com o estado atual (ex.: slug de tenant já existente; rotas internas de correção quando a versão corrigida não é mais a vigente) |
| 413 `INVALID_PARAMS` | Corpo acima do limite (`API_BODY_LIMIT`, padrão 64 KiB) |
| 429 `RATE_LIMITED` | Limite do tenant, ou muitas tentativas de autenticação com chaves não verificadas por IP/prefixo (`AUTH_ATTEMPTS_PER_MINUTE`, padrão 60; SECURITY.md) |
| 429 `QUOTA_EXCEEDED` | Uso de produção do dia passou de 110% da cota diária do plano; `retry-after` até a virada do dia UTC. A partir de 80%, as respostas trazem `x-galaxie-quota-warning`; toda resposta com cota traz `x-galaxie-quota-limit` e `x-galaxie-quota-remaining` ([política](politica-de-chaves.md#4-limites-e-cota)) |
| 503 `DEGRADED` | Raro: só quando nem last-known-good existe |
| 503 `MAINTENANCE` | Stack em atualização (deploy ou reinício, segundos): quem responde é o serviço de manutenção na frente da API, com `Retry-After: 30`; tente de novo depois dele (infra/vps-telemetry/README.md › Página de manutenção) |
| 500 `INTERNAL_ERROR` | Erro inesperado (registrado em log) |

`type` segue `https://docs.galaxiesports.com/errors/<código-em-kebab-case>` (ex.: `.../errors/module-not-in-plan`); `instance` é o caminho da requisição; `INVALID_PARAMS` traz `errors: [{ path, message }]`. Rotas inexistentes também respondem 404 `NOT_FOUND` em `application/problem+json`. Erros nunca são cacheados (`Cache-Control: no-store`).

## 7. TTLs de cache recomendados

| Recurso | TTL (CDN) | Invalidação ativa |
|---|---|---|
| Países, competições, times, venues, navegação (`/v1/navigation`, `/v1/countries/{code}/*`) | 24 h | Na sincronização diária |
| Resumo da home (`/v1/explore/summary`) | 60 s | Não (lê o pré-calculado, refeito no minuto seguinte a uma mudança de jogo e a cada 10 min) |
| Elencos, tabelas | 1 h | Ao fim de cada rodada |
| Estatísticas do time na temporada (`/v1/teams/{id}/statistics`) | 6 h | Não (o espelho renova a cada 7 dias no tier 1 e a cada 14 no tier 2) |
| Agenda do dia | 5 min | Mudança de horário/status |
| Evento ao vivo | 5–15 s | Mudança de placar/estado (push) |
| Onde assistir | 60 s | Correção aceita (purge) |
| Cenário/resumo de IA (`/v1/events/{id}/context`) | 1 h | Nova geração ou revisão (`event.context_published`) |
| Palpite e odds (`/v1/events/{id}/predictions`, `/odds`) | 1 h | Não (busca diária) |
| Semântica (clássicos, perfis, glossário, copy) | 24 h (retrospecto do clássico: 1 h) | Merge de PR na base / novo seed |
| Quadro de medalhas | 24 h (edição encerrada) · 60 s (em andamento) · 1 h (futura) | Nova carga/QA de medalhas |
| Assets (imagens) | 30 dias, imutável por hash | Nova versão = nova URL (`?v=` com o início do sha256 de `core.asset`) |

### 7.1 Implementação

- **Cache de respostas no Valkey** (`<prefixo>cache:<hash>`): chave = método + caminho + query validada pelo schema da rota (parâmetro desconhecido não entra, então `?x=<aleatório>` não fura o cache) + locale resolvido (+ fuso quando a resposta tem instantes). Respostas independem do tenant. Sem Valkey (ou com falha), a resposta sai direto do banco.
- **Deploy limpa o cache de respostas** (`infra/vps-telemetry/deploy.sh`: `gs:cache:*` e `gs:tag:*`, depois do seed da base semântica). Toda mudança de forma ou de regra de uma resposta (ex.: o nome de exibição dos times, §3.3) só aparece por inteiro depois dessa limpeza; sem ela, respostas antigas seguem servidas até o TTL (até 24 h).
- **Headers:** `ETag` (sha1 do corpo), `Cache-Control: public, max-age=min(TTL, 300), s-maxage=TTL, stale-while-revalidate=…` (o navegador revalida em ≤ 5 min; a CDN usa o TTL cheio e é purgada ativamente), `Vary: Accept-Language, x-galaxie-key, x-galaxie-publishable-key, Accept-Encoding` (a resposta depende do tenant, que vem de uma das duas chaves), `Content-Encoding: br` ou `gzip` conforme o `Accept-Encoding` quando o corpo passa de 1 KB (comprimido uma vez quando a resposta é montada, não a cada requisição; nesse caso o `ETag` sai fraco, `W/"…"`, e vale para o 304 igual), `surrogate-key` com as tags da resposta (separadas por espaço; acima de 8 KB, só as de coleção), `Cache-Tag` com as mesmas tags no formato da Cloudflare (separadas por vírgula, só ASCII imprimível sem espaço, até 1.024 caracteres por tag; acima de 4 KB, só as de coleção; a Cloudflare o tira antes de chegar ao cliente), `x-galaxie-edge-ttl` nas respostas que podem ir à borda (abaixo) e `x-galaxie-cache: HIT|MISS`. `If-None-Match` igual ao ETag → 304 sem corpo.
- **Tags de purge:** entidade `<tipo>:<id>` e coleção `<tipo>`. Ex.: detalhe da competição → `competition:<id>`; lista de competições → `competition`, `season`, `competition_profile`, `country`; tabela → `standing:<season_id>`, `competition:<id>`; venue → `venue:<id>`; espelho → `api_response:<request_hash>`.
- **Change feed:** mudanças em `core.event`, `core.event_incident`, `enrich.broadcast_option`, `enrich.event_context` e na grade de canais e ofertas (`enrich.platform`, `platform_plan`, `plan_channel`, `plan_service`, `platform_addon`) chegam ao `ops.change_feed` sozinhas, por triggers (§5.1). Os demais writers que alteram dado servido pela API chamam `publishChange(db, { topic, entityType, entityId, payload? })` (`@galaxie/db`), que usa a mesma função `ops.publish_change()` (deduplicada por transação) e faz `pg_notify('ops_change_feed', id)`. Entidades dos triggers: `event:<id>` (estado, placar, lances), `where_to_watch:<event_id>` (+ `event:<event_id>`) e `event_context:<event_id>` (+ `event:<event_id>`); a grade publica o tópico interno `lineup` com `platform:<id>` (purga `/v1/platforms` e o onde assistir). A API escuta o canal (LISTEN) e também varre a tabela a cada 5 s (cobre writers que não notificam), com o mesmo cursor tolerante a lacunas do SSE (id menor que comita depois de um maior ainda é purgado); cada mudança purga as tags `<entityType>:<entityId>`, `<entityType>` e `payload.tags` no Valkey e na CDN. Propagação típica: < 1 s com NOTIFY, ≤ 5 s só com a varredura — dentro do SLA de 5 min do onde assistir.
- **Corrida entre carga e purge:** cada purge incrementa `<prefixo>purge-seq` e marca as tags (`<prefixo>purged:<tag>`, 5 min). O MISS lê essa marca antes do load e a gravação (script atômico no Valkey) é recusada se alguma tag da resposta foi purgada no meio: a resposta pode ter sido lida antes da mudança, então sai com `no-cache` e a próxima requisição monta de novo. No HIT, o `Cache-Control` usa o que resta do TTL com que a entrada foi gravada (o do load: 10 s ao vivo), nunca o TTL da rota.
- **Cache de borda (Cloudflare, #1257):** a zona está no plano Free e a Cloudflare ignora o `Vary`, então não há Cache Rule genérica: um Worker na rota `api.galaxiesports.com/v1/*` (`infra/cloudflare/api-edge-cache`, deploy à mão) guarda as respostas pela Cache API, com chave = URL com a query em ordem + SHA-256 da chave da API (`x-galaxie-key` ou `x-galaxie-publishable-key`) + locale resolvido do `Accept-Language` + origem da página. Sem chave, `Authorization` (torcedor), SSE ou método que não é GET, passa direto e não grava nada.
  - **O que vai à borda** (`apps/api/src/cache/edge.ts`, função pura testada): só GET 200 de `/v1/*` com `Cache-Control: public`, TTL do recurso ≥ 1 h (catálogo, jogos encerrados, tabelas, histórico) e fora de ao vivo, `/v1/events/live`, agenda do dia, presença, onde assistir, guia e lista de canais, `/v1/platforms`, conta, torcedor, chat, moderação, loja, rotas `fan`/`admin` e SSE. A API marca essas respostas com `x-galaxie-edge-ttl` = o que resta do TTL, **no máximo 15 min**: toda cópia da borda é de uma chave, e uma chave revogada (ou um plano que perdeu um módulo) para de recebê-las nesse prazo. Um hook `onSend` confere a marca de novo em toda resposta: erro (401, 403, 429, 5xx), 304, `no-store`, `/internal`, admin e SSE nunca saem com ela. **Exceção, micro-cache da lista ao vivo (#1832):** `/v1/events/live` vai à borda por **1 s** (marca `x-galaxie-edge-ttl: 1`, teto aplicado também no hook), para a Cloudflare absorver o pico e a origem receber no máximo uma requisição por segundo de cada cópia da borda; um gol pode levar até 1 s a mais para quem lê pela borda (além do `max-age` do `Cache-Control`, que o navegador já respeitava antes). Só caminhos liberados aceitam o micro-cache: outra rota que peça `edgeMicroSec` não recebe a marca. A resposta servida como `STALE` (`no-cache`) nunca vai.
  - **Por que um header próprio:** a Cloudflare não repassa o `Cloudflare-CDN-Cache-Control` adiante e a Cache API só lê o `Cache-Control`; o Worker grava a cópia com `Cache-Control: public, max-age=<marca>`, devolve ao cliente o `Cache-Control` e o `Vary` originais e tira a marca.
  - **Uso e cota:** o HIT na borda não chega à origem e não é contado no limite por minuto nem na cota diária (decisão de 16/11: sem limite de requisições por cliente).
- **CDN (purge):** interface `CdnPurger.purgeTags(tags)`. Com `CLOUDFLARE_ZONE_ID` e `CLOUDFLARE_PURGE_TOKEN` (token só com Zone → Cache Purge; no `.env` da VPS, `/docker/galaxie-sports/.env`, modelo em `infra/vps-telemetry/env.example`), vale o `CloudflareCdnPurger` (`POST /zones/{zone_id}/purge_cache` com `tags`); sem as duas, o `NoopCdnPurger`. As tags entram numa fila sem repetição e saem em lotes de até 100 (o limite por chamada), no ritmo do plano Free (5 chamadas por minuto, limite da conta; `CLOUDFLARE_PURGE_REQUESTS_PER_MINUTE` muda), coleções primeiro. Rede, timeout (10 s) e 5xx voltam para a fila com espera crescente; 429 espera o `Retry-After`; outro 4xx descarta o lote com o erro da Cloudflare no log. Nunca lança (o purge do Valkey e o cursor do change feed seguem) e o token nunca vai para o log. Fila acima de 10 000 tags descarta as de entidade mais antigas; a cópia vence pelo teto de 15 min. O candidato do deploy (`api-candidate`) não purga a CDN.

## 8. Versionamento

- `/v1` estável; mudanças incompatíveis vão para `/v2` com 6 meses de convivência.
- Campos novos podem ser adicionados a qualquer momento (clientes devem ignorar campos desconhecidos).
- O CI compara o OpenAPI do PR com o da `main` (`.github/workflows/openapi.yml`, oasdiff): rota, parâmetro ou campo removido, tipo trocado ou parâmetro novo obrigatório falha o PR. Quebra de propósito só com o rótulo `quebra-de-contrato`, e aí ela entra na nota de versão e no aviso aos tenants.
- O espelho `/mirror` segue a versão do fornecedor (`v3` futebol, `v1`/`v2` demais) — mudança de versão do fornecedor gera um novo prefixo (`/mirror/football-v4`).

## 9. Identidade do torcedor (`/v1/fans`)

A identidade única do torcedor nos módulos de engajamento (#937): Chat ao vivo, Comunidades, Gamificação, Shop the game e Cosmos AI usam o mesmo token. O servidor do cliente pede um token curto (`gft_`) com a chave secreta e o entrega ao widget ou app. Só exige um módulo de engajamento no plano (§1.1).

**O que o Galaxie guarda.** Só o id da Conta e do Perfil no sistema do cliente (pseudônimos), Apelido, avatar, faixa etária, país, idioma, time do coração e se o Titular da Conta é adulto. Nunca e-mail, documento, telefone, senha ou data de nascimento: campo fora da lista é 400. O cliente é o controlador dos dados e o Galaxie o operador (#1022). Tabelas no schema `fan` (`account`, `profile`, `erasure_log`, `wallet`, `points_ledger`, `presence_window`), escritas só pela API; agentes de IA e ingestor não leem esse schema.

**Conta e Perfil.** Uma Conta (`externalAccountId`) pode ter vários Perfis (`externalProfileId`), cada um com a própria faixa. O Perfil palpita, pontua e escreve; o Prêmio vai para o Titular da Conta, e sem `holderAdult: "yes"` ele fica pendente com o cliente. Pedir um token de novo para o mesmo Perfil atualiza Apelido, avatar, faixa, país e idioma, sem criar outro Perfil.

**Faixas etárias** (iguais em todos os módulos):

| Faixa | Pode |
|---|---|
| `under13` | Recebe token, mas toda rota social responde 403 `FAN_AGE_RESTRICTED` |
| `13`, `14_15`, `16_17` | Ler, palpitar, votar, trivia, ganhar pontos e conquistas, com a autorização e a comprovação que a ficha do país pedir. Não escreve texto livre e não resgata |
| `18plus` | Tudo |

O token leva a faixa larga (`under13`, `13_17`, `18plus`); o portão de idade usa a fina, para os limites de 14 e 16 anos da ficha por país. `13_17` ainda é aceito no pedido do token e vale como `13`, a mais restritiva.

**Comprovação de idade e responsável (#1105).** O pedido do token pode trazer dois blocos opcionais, sempre sem data de nascimento, documento ou foto (campo fora da lista é 400):

- `ageAssurance: { method, at, provider? }`: `self` (declarada), `estimated` (estimativa) ou `verified` (verificação), a data e quem comprovou. Sem o bloco, vale `self`.
- `guardian: { status, consentId?, linkedAccount? }`: `none`, `pending`, `granted` ou `revoked`. Com `consentId`, a prova da autorização fica no Galaxie; sem ele, fica com o cliente (contrato), e a autorização entra na auditoria como "autorização declarada pelo cliente".

O `GET /v1/fans/me` devolve `age_band_detail`, `age_assurance`, `guardian` e `age_status`, o que falta para o Perfil usar os recursos sociais no país dele, pela ficha por país:

| `age_status` | Quer dizer |
|---|---|
| `blocked` | Abaixo da idade para participar |
| `needs_guardian` | Falta a autorização do responsável ou o vínculo com a conta dele |
| `needs_verification` | A comprovação está abaixo da que a ficha pede (no Brasil, estimativa) |
| `read_only` | Participa, mas não escreve |
| `can_write` | Participa e escreve |

**Portão de idade (#1106).** Toda rota do torcedor passa pelo mesmo portão no servidor, em todos os módulos: com a faixa, a comprovação e o responsável do Perfil, contra a ficha do país do token (o país que o seu servidor informou, nunca o do IP; o torcedor que viaja continua na ficha dele). Recusa é 403 `FAN_AGE_RESTRICTED` com o motivo e o que fazer para liberar:

```json
{ "code": "FAN_AGE_RESTRICTED", "age_gate": { "reason": "guardian_consent", "next": "guardian_consent" } }
```

| `age_gate.reason` | Quer dizer | `next` |
|---|---|---|
| `under_min_age` | Abaixo da idade para participar (13, ou mais se a ficha pedir) | |
| `adult_only` | Recurso só para 18+: escrever texto livre, resgatar, marketplace, receber Prêmio, contato direto, marketing (mesmo com opt-in), conteúdo restrito | |
| `frozen` | A faixa desceu de `18plus` e vale como menor até comprovar a idade | `verify_age` |
| `guardian_consent` | Falta a autorização do responsável para a idade no país | `guardian_consent` |
| `guardian_link` | Falta vincular a conta à do responsável | `guardian_link` |
| `daily_limit` | O menor usou o limite de uso por dia que o responsável escolheu (começa em 2 horas): só lê até o dia seguinte, no fuso da ficha do país. Os palpites já enviados continuam valendo (#1111) | |
| `age_assurance` | A comprovação está abaixo da que o país pede para o recurso (no Brasil, estimativa; conteúdo restrito, verificação) | `verify_age` |
| `not_in_country` | A ficha do país não libera o recurso (marketplace desligado) | |
| `no_policy` | O país não tem ficha: só o adulto lê | |

O portão relê o Perfil e a ficha a cada ação, com um cache de até 5 segundos: a autorização revogada vale em até 5 segundos, sem esperar o token vencer. Para revogar, peça um token novo para o Perfil com `guardian.status: "revoked"`; o token antigo para de valer em até 5 segundos. Denunciar, bloquear, ver as próprias punições e apelar não dependem da autorização nem da comprovação: só ficam fora os abaixo da idade para participar. O texto livre que vai junto (`note` da denúncia, `statement` da apelação) é escrita: quem não escreve manda sem ele. As `capabilities` do `GET /v1/fans/me` são o que o portão libera hoje, e o próprio `GET /v1/fans/me` fica aberto para o cliente ver o estado. Com limite de uso por dia escolhido pelo responsável, o `GET /v1/fans/me` traz `daily_limit` (`minutes`, `used_minutes` e `reached`; `null` sem limite) e, quando o limite acaba, as `capabilities` ficam só com `read`. Consultar o `/me` não conta minuto de uso. Um adulto do Brasil sem o bloco `ageAssurance` (vale `self`) não participa até mandar a estimativa.

**Verificação de idade da Galaxie (#1109, módulo `age_verification`, pago por verificação).** O cliente que não tem verificação própria contrata o módulo, e a Galaxie verifica pelo Didit. Quem já tem a própria continua mandando `ageAssurance` no token. O fluxo é adaptativo: começa pela estimativa pelo rosto, com prova de vida, e quem fica na dúvida perto dos 18 passa para o documento, com o rosto do documento comparado à selfie.

1. O widget (o `<AgeCheck>`, que o `<FanGate>` mostra sozinho; ver §9.1) mostra o aviso de biometria e colhe o consentimento. Depois chama `POST /v1/fans/me/age-verification` com `returnUrl` (https; query e fragmento não vão ao provedor) e `consent: { givenAt, textVersion }`, e recebe `url` e `expires_at`.
2. O torcedor faz a verificação na tela do provedor e volta para o `returnUrl`.
3. O provedor avisa a API pelo webhook assinado. A API lê a decisão na API do provedor (nunca no corpo do aviso), grava só a faixa e o caminho, e apaga no provedor as imagens, o documento e o template do rosto.
4. O `GET /v1/fans/me/age-verification` devolve a última verificação: `status` (`pending`, `approved`, `declined`, `review`, `abandoned`, `expired`) e `method` (`estimated` ou `verified`).

**Caminho só por documento, sem rosto (#1842).** Quem recusa a biometria facial também se verifica: o consentimento do rosto precisa ser livre (LGPD art. 11), então recusar nunca bloqueia. Com `DIDIT_DOCUMENT_WORKFLOW_ID` configurado (um workflow do Didit só de documento, sem selfie, prova de vida nem comparação facial), o `GET /v1/fans/me/age-verification` traz `methods: ["face", "document"]` e o `POST` aceita `method: "document"` sem `consent`. Aprovado, vale `verified`; cobra como documento. Sem a variável, `methods` traz só `face` e `method: "document"` responde 503. O `method` padrão é `face`, que continua exigindo `consent`. O mesmo vale para o responsável: a página mostra os caminhos em `verification_methods` e o `POST /v1/guardian-consent/verify` aceita `method: "document"`.

**Aviso v2 (#1855).** O `GET /v1/fans/me/age-verification` traz `client: { name, privacy_url }` para o aviso dizer quem oferece a verificação e onde ver a política de privacidade do cliente (`privacy_url` é a URL https que o cliente grava no painel, em Integração → Chaves; null sem ela, e o aviso sai sem o item de direitos). A página do responsável recebe o mesmo em `privacy_url`. O consentimento do rosto gravado pelo widget passa a ter `textVersion: "v2"`. Detalhes e a conferência da conta da Didit em [docs/runbooks/verificacao-de-idade.md](runbooks/verificacao-de-idade.md).

**Desligada nos EUA e no Canadá (#1857).** A ficha do país diz se a verificação da Galaxie abre (`galaxieAgeVerification`). Ficha sem o campo segue a entidade: desligada nos países da LLC (EUA e Canadá) até o aval jurídico, ligada na Ltda e na `DEFAULT` (quem vem de fora continua comprovando a idade; cliente da LLC, cujo país principal está desligado, fica desligado também para quem vem de fora). Desligada, o `GET` traz `methods: []`, o `POST` responde 403 `FAN_AGE_RESTRICTED` com `age_gate.reason: "not_in_country"` antes de chamar o provedor (nada é aberto nem cobrado), e a página do responsável mostra `verification: "unavailable"`. Lá o cliente comprova a idade no próprio sistema e manda o resultado no token (`ageAssurance`). A Galaxie religa mudando a ficha em Ajustes, sem deploy; o cliente pode desligar no país dele (endurecer), nunca religar.

Aprovada, o Perfil passa a `age_assurance` `estimated` ou `verified`, com o provedor `galaxie:didit`. O token seguinte mantém essa comprovação, mesmo que o cliente mande uma mais fraca. O cliente não pode mandar `provider` começando com `galaxie:` (400). Data de nascimento, idade estimada, foto e documento nunca são guardados nem devolvidos. Limite: 5 verificações por Perfil em 24 h (429). Só o Perfil declarado adulto faz (menor recebe 403): a verificação comprova 18+ e não muda a faixa, então o menor passaria o rosto pelo provedor sem ganhar nada. O caminho do menor é o responsável. Sem o módulo no plano, 403. Faltando qualquer uma de `DIDIT_API_KEY`, `DIDIT_WORKFLOW_ID` e `DIDIT_WEBHOOK_SECRET` (Ajustes → Credenciais → Verificação de idade, ou .env; valem ao reiniciar a API), a abertura e o webhook respondem 503; o `GET` continua mostrando a última verificação.

Cobrança: cada verificação decidida (aprovada, recusada ou em revisão) entra no uso do mês como `age_checks_estimate` ou `age_checks_document`. Abandonada e expirada sem passo cobrável não contam.

**Padrão protetivo para menores (#1107).** Para `13`, `14_15`, `16_17` (e a faixa congelada), em todos os países, o servidor já começa no modo mais protetivo, como pede o ECA Digital:

- o Perfil fica privado para os outros torcedores (`visibility` vem tudo `private`, e o `PATCH /v1/fans/me` que tenta abrir responde 403 `adult_only`, recusando o pedido inteiro; o que estava aberto volta ao padrão no próximo token); os outros veem só o Apelido;
- sem foto própria: o `avatarUrl` de um menor não é guardado nem devolvido, e o widget mostra um avatar do catálogo;
- sem contato direto, marketing (mesmo com opt-in), publicidade direcionada nem conteúdo restrito (o portão recusa `directContact`, `receiveMarketing` e `viewRestrictedContent` como `adult_only`);
- recomendação só pelo contexto (jogo, time escolhido), localização só pelo país do token, e a Cosmos não analisa emoção nem comportamento de menor para fins comerciais.

O `GET /v1/fans/me` de um menor traz `minor_protections`, a lista dessas proteções com o texto no idioma do torcedor (pt-BR, es, en, fr-CA) e `guardian_can_relax`, as que o responsável pode desligar pelo painel dele (Idade 8, #1111), com o que muda em `relaxed`. Para adulto, a lista vem vazia. Ao completar 18 nada muda sozinho: o torcedor escolhe o que liga. Os Perfis de menores que já existiam antes do #1107 tiveram a foto e a visibilidade zeradas pela migration `0159_menor_padrao`, para que uma escolha pública antiga não volte aos 18.

Faixa que desce de `18plus` para menor no mesmo Perfil congela as ações de adulto (escrever e resgatar) e abre um caso na fila de moderação do cliente (`age_band_downgrade`). Subir de faixa é normal. A congelada não volta a adulto só porque o token voltou a dizer `18plus`: precisa de `ageAssurance` `estimated` ou `verified` com `at` depois do congelamento (e não no futuro). Aí o Perfil volta a adulto e o caso da fila é fechado como resolvido (#1110).

**Mudança de faixa (#1110).** O cliente reemite o token com a faixa nova (aniversário ou correção); o Galaxie não guarda data de nascimento, e a auditoria registra só a troca (`age.band_changed`, de qual faixa para qual). Ao passar de `parentalConsentUnder` ou de `guardianLinkRequiredUnder` da ficha, o portão deixa de pedir a autorização ou o vínculo na hora (a prova da autorização continua guardada pelo prazo da Idade 9). Aos 18 libera escrever e resgatar conforme a ficha, mas o Perfil continua privado e sem foto até o torcedor escolher. Se o país do token muda, vale a ficha do país novo: uma autorização dispensada no Brasil aos 16 volta a ser pedida no México.

**O que o cliente precisa ter antes de ligar a idade (#1113).** Checklist do guia do cliente; o contrato (B11) traz o mesmo.

- **Política de privacidade publicada em https e cadastrada** no painel (Integração → Chaves). Sem ela, a verificação de idade e o fluxo do responsável não ligam (503). A política precisa ter:
  - uma seção sobre menores (o que eles podem fazer, o que fica guardado e por quanto tempo);
  - uma seção sobre a verificação de idade, nomeando a Galaxie Sports e a Didit como operadoras que tratam os dados em nome do cliente.
- **Canal de direitos do titular.** É por onde o torcedor e o responsável pedem acesso, correção e exclusão. O cliente é o controlador: o pedido chega a ele, e a Galaxie apoia pela API (exclusão do Perfil, revogação da autorização).
- **Base legal.** Definida pelo cliente em cada país, para a verificação de idade e para a autorização do responsável.
- **Responsabilidade pelo `guardian.status` declarado.** O cliente que manda `guardian.status: "granted"` sem `consentId` guarda a prova da autorização e responde por ela. Com o fluxo hospedado da Galaxie, a prova fica no Galaxie.
- **Idioma.** O e-mail e a página do responsável saem no idioma do Perfil (pt-BR, espanhol com os termos do país, inglês e francês do Québec). Para torcedores do Québec, use `locale: "fr-CA"` no token e o widget em `fr`. O link do e-mail leva `?lang=` com esse idioma (`pt`, `es`, `en` ou `fr`), e a página abre nele mesmo que o navegador de quem abre esteja em outro (#1983).
- **Autorização que acabou.** Depois que a autorização dada pelo link deixa de valer (o responsável ou o adolescente revogou, o país mudou ou o cliente mandou a dele), `POST /v1/guardian-consent/view` responde 409 `CONFLICT`, e a página diz que a autorização não vale mais em vez de "link inválido" (#1983). Link desconhecido, já usado ou vencido continua 404.
- **Biometria própria nos EUA.** O cliente que usa a própria estimativa facial responde pelas leis estaduais de biometria. A verificação da Galaxie fica desligada nos EUA e no Canadá.

**Rotas.**

| Rota | Quem chama | Autenticação |
|---|---|---|
| `POST /v1/fans/tokens` | Servidor do cliente | Chave secreta (`x-galaxie-key`). A publicável recebe 403 |
| `GET /v1/fans/me` | Widget ou app | `Authorization: Bearer gft_…` |
| `PATCH /v1/fans/me` | Widget ou app | Token do torcedor. Muda só a visibilidade (`avatar`, `favorite_team`, `level`, `badges`; menor só fecha) e o time do coração |
| `GET /v1/fans/me/wallet` | Widget ou app | Token do torcedor. Pontos e Saldo, um item por país de programa |
| `GET /v1/fans/me/wallet/ledger` | Widget ou app | Token do torcedor. Extrato do programa (`country`, padrão o do Perfil), paginado por `before` |
| `DELETE /v1/fans/{externalAccountId}/profiles/{externalProfileId}` | Servidor do cliente | Chave secreta. Idempotente (204) |
| `POST /v1/fans/me/presence` | Widget ou app | Token do torcedor. Sinal de presença ao vivo, a cada 30 s com o jogo na tela |
| `GET /v1/events/{eventId}/presence` | Widget ou app | Token do torcedor. Quantos torcedores do cliente estão no jogo agora |
| `POST /v1/moderation/reports` | Widget ou app | Token do torcedor. Denúncia de conteúdo ou Perfil, com motivo |
| `GET /v1/fans/me/blocks` | Widget ou app | Token do torcedor. Perfis bloqueados |
| `PUT` e `DELETE /v1/fans/me/blocks/{profileId}` | Widget ou app | Token do torcedor. Bloqueia e desbloqueia (204, idempotente) |
| `GET /v1/fans/me/sanctions` | Widget ou app | Token do torcedor. Punições do Perfil, com as apelações |
| `POST /v1/fans/me/sanctions/{sanctionId}/appeals` | Widget ou app | Token do torcedor. Apelação (uma por etapa) |
| `POST /v1/fans/me/age-verification` | Widget ou app | Token do torcedor. Abre a verificação de idade da Galaxie (módulo `age_verification`) |
| `GET /v1/fans/me/age-verification` | Widget ou app | Token do torcedor. A última verificação de idade do Perfil |

**Token.** HMAC-SHA256 com `FAN_TOKEN_SECRET` (mínimo 32 caracteres, o mesmo em todas as instâncias). Sem o segredo, as rotas do torcedor respondem 503. O token leva o tenant, os ids internos da Conta e do Perfil, a faixa, o país, o idioma, o Titular adulto, a superfície (`web` ou `store_app`), o `kid` e a expiração. Verificar não consulta o banco. Validade padrão de 15 minutos, em `FAN_TOKEN_TTL_SECONDS` (painel, Ajustes → Engajamento → Identidade do torcedor; 60 a 3600). Para trocar o segredo sem derrubar quem está logado, mova o atual para `FAN_TOKEN_SECRET_PREVIOUS` e ponha o novo em `FAN_TOKEN_SECRET`; depois de uma validade, apague o anterior. Limite de 120 requisições por minuto por Perfil.

**Exclusão.** O `DELETE` anonimiza o Perfil (some o id do cliente, o Apelido, o avatar e o time do coração; a linha fica para o que ele escreveu apontar para "torcedor excluído"), grava `fan.erasure_log` para repetir a exclusão depois de um restore e invalida na hora os tokens já emitidos (marca no Valkey por 1 hora, o maior prazo de um token). Se o torcedor voltar, o próximo token cria um Perfil novo. Conteúdo dos módulos (mensagens, posts, palpites, conquistas) entra na mesma exclusão quando cada módulo chegar; o da moderação já entra (#953).

**Carteira de pontos (#938).** Uma por Perfil e programa (cliente + país), em `fan.wallet` e `fan.points_ledger`. **Pontos** só sobem (palpites, conquistas, presença, enquetes, trivia) e definem Nível e Ranking; o **Saldo** saiu do produto junto com o resgate (#1632) e da API no #1733 (`balance`, `balance_delta`, `balance_after` e a capacidade `redeem`); as colunas saem do banco num PR `contrair` depois do deploy. Compra e clique na loja nunca dão pontos (o banco recusa a origem `shopping`); pontos não se compram, não se transferem e não viram dinheiro. `13_17` ganha Pontos; `under13` fica fora (403). Os módulos lançam pelo serviço interno `creditPoints` e `revertPoints` (`@galaxie/db`): cada evento de origem lança uma vez só (reprocessar devolve o mesmo lançamento) e o estorno tira os Pontos inteiros. Evento estornado não credita mais, nem quando o estorno chega antes do crédito; o recálculo de um palpite usa um id de evento novo. O extrato é append-only, com o valor depois de cada lançamento. Na exclusão do Perfil, a carteira e o extrato saem junto.

**Presença ao vivo (#906).** O widget, ou o app do cliente pelo mesmo contrato, manda `POST /v1/fans/me/presence` com o `eventId` e `visible` (`document.visibilityState`) a cada `heartbeat_s` (30 s) enquanto o jogo está na tela. O servidor grava janelas de presença em `fan.presence_window` pelo relógio do banco; o relógio do aparelho nunca vale (campo a mais no corpo é 400). Só conta com a aba visível e o jogo começando, ao vivo ou no intervalo (fora disso, 409). Sem toque do torcedor por 15 minutos o sinal deixa de contar (`interaction_needed`) até chegar um sinal com `interacted: true`; o `interaction_due` avisa um minuto antes. Sumir e voltar não zera esse relógio: a janela nova herda o último toque no jogo. O `interacted` é a palavra do widget, uma barreira contra aba esquecida e robô simples, não contra quem forja o sinal. Cada Perfil conta presença em até 3 jogos ao mesmo tempo (`FAN_PRESENCE_MAX_GAMES` no painel, de 1 a 10; o cliente só pode baixar, em `engage.presence_limit`; a tela do painel do cliente chega com o grupo Engajamento); acima disso, `too_many_games`. Um módulo pergunta "estava lá no minuto do gol" com `wasPresentAt` (`@galaxie/db`): vale a janela que começou antes do lance e durou até ele, então quem abre o app depois não ganha o lance. A contagem de presentes por jogo (sinal nos últimos 90 s) fica no Valkey, por cliente, para a sala do chat e o painel. Na exclusão do Perfil, as janelas saem junto; fora isso, ficam 90 dias depois do último sinal (a API apaga de hora em hora). `under13` fica fora (403).

**Denúncia, bloqueio e apelação (#953).** A denúncia, o conteúdo segurado pelo filtro, a sugestão da Cosmos e a apelação entram na mesma fila do cliente (`engage.moderation_case`), por gravidade (ameaça e ódio no topo); nenhum módulo cria outra fila. O torcedor denuncia o mesmo conteúdo uma vez (a segunda responde `duplicate`), não denuncia o próprio conteúdo (409) e faz até 20 denúncias por hora (429). Com três denunciantes diferentes a mensagem, o comentário ou o post fica oculto até a revisão; Perfil e comportamento não se ocultam. O texto denunciado vem do módulo, nunca de quem denuncia. O bloqueio vale nos dois sentidos, só entre Perfis do mesmo cliente. A Escada de punições (Advertência, Silenciar, Suspensão, Expulsão, Banimento) é aplicada pela equipe do cliente; o Silêncio oculto não aparece para o torcedor e não aceita apelação. Cada punição aceita uma apelação, julgada por quem não aplicou; se a resposta veio da Cosmos, cabe uma segunda, julgada por uma pessoa da equipe com `moderation.appeal.second` ou, sem ninguém, pela fila da Galaxie. Prazo padrão de 72 horas. Toda ação grava o registro de auditoria (`engage.moderation_audit`), que só cresce (o banco recusa UPDATE, DELETE e TRUNCATE). O conteúdo removido e as decisões saem pelos relógios da ficha do país (`removedContentDays` e `moderationDecisionsDays`); na exclusão do Perfil, o conteúdo dele, as observações das denúncias e os bloqueios saem na hora, e as decisões ficam sem o conteúdo. Sem ficha do país para o torcedor, a denúncia e a apelação respondem 503. `under13` fica fora (403).

**Exemplo em Node** (no servidor do cliente):

```js
const res = await fetch('https://api.galaxiesports.com/v1/fans/tokens', {
  method: 'POST',
  headers: { 'x-galaxie-key': process.env.GALAXIE_KEY, 'content-type': 'application/json' },
  body: JSON.stringify({
    externalAccountId: user.accountId,
    externalProfileId: user.profileId,
    nickname: user.nickname,
    // faixa, nunca a idade nem a data de nascimento
    ageBand: user.age >= 18 ? '18plus' : user.age >= 16 ? '16_17' : user.age >= 14 ? '14_15' : user.age >= 13 ? '13' : 'under13',
    ageAssurance: { method: 'estimated', at: user.ageCheckedAt, provider: 'Estimador X' },
    // menor com autorização guardada por você: sem consentId, a prova é sua
    guardian: user.isMinor ? { status: 'granted', linkedAccount: true } : undefined,
    country: 'BR',
    locale: 'pt-BR',
    holderAdult: account.holderIsAdult ? 'yes' : 'no',
  }),
});
const { data } = await res.json(); // data.token vai para o widget; peça outro antes de data.expires_in
```

**Exemplo em PHP:**

```php
$ch = curl_init('https://api.galaxiesports.com/v1/fans/tokens');
curl_setopt_array($ch, [
  CURLOPT_POST => true,
  CURLOPT_RETURNTRANSFER => true,
  CURLOPT_HTTPHEADER => ['x-galaxie-key: ' . getenv('GALAXIE_KEY'), 'content-type: application/json'],
  CURLOPT_POSTFIELDS => json_encode([
    'externalAccountId' => $user->accountId,
    'externalProfileId' => $user->profileId,
    'nickname' => $user->nickname,
    'ageBand' => '18plus',
    'country' => 'BR',
    'locale' => 'pt-BR',
    'holderAdult' => 'yes',
  ]),
]);
$token = json_decode(curl_exec($ch), true)['data']['token'];
```

**Apelido e moderação (#969):** o `nickname` passa pelo filtro de texto da Galaxie (ódio, ameaça, assédio, conteúdo sexual, palavrão, aposta, link e dado pessoal, inclusive com grafia trocada como `m4c4c0`) mais os termos que o cliente acrescentou. Qualquer achado recusa a emissão com `400 INVALID_PARAMS` e `errors[0].path = "nickname"`, com um aviso curto para mostrar ao torcedor. As listas base ficam em Ajustes → Conformidade → Moderação; mudança chega à API em até 60 s.

### 9.1 O token no widget, no embed e no app (#1020)

O caminho é sempre o mesmo: o servidor do site pede o token com a chave secreta (exemplos acima) e entrega só o token ao navegador ou ao app. A chave publicável nunca emite token, e a chave secreta nunca vai para o navegador.

**No navegador**, o widget manda o token em `Authorization: Bearer` junto da chave publicável do site (`x-galaxie-publishable-key`). A API confere a origem da página contra a chave e exige que o cliente da chave seja o do token: token de outro cliente recebe 401 (`Token de outro cliente.`). A chave e a origem são conferidas antes do token, então qualquer 401 (token vencido, inválido ou de outro cliente) leva o CORS da origem conferida, e o widget consegue ler a recusa e pedir outro token. Só a chave publicável do site leva o token: chave presa a um widget recebe 403 (`PUBLISHABLE_KEY_NOT_ALLOWED`), e o widget mostra o recurso do torcedor como indisponível, sem pedir outro token. O preflight libera `Authorization` e o método de cada rota do torcedor (inclusive `PATCH`) para as origens de alguma chave ativa. Do servidor ou do app nativo, sem chave publicável, vale só o token.

**O que o widget mostra.** Lê `GET /v1/fans/me` e usa as `capabilities` que o portão de idade libera: sem token, "Entre para participar" (com o botão "Entrar" quando o site trata o login); `13_17`, só leitura onde o recurso escreve; `under13`, recurso indisponível; `18plus`, tudo. Token recusado ou vencido mostra "Sua sessão terminou". Com uma função que busca token novo, o widget pede outro um minuto antes de vencer e de novo se a API recusar (recusas ao mesmo tempo dividem um pedido). Quando o torcedor entra ou sai sem recarregar a página, o site dispara `galaxie:fan-token-changed` no `document` (ou chama `useFanSession().refresh()` no React, `el.refreshFanToken()` no embed), e os widgets pedem o token de novo.

**Estado de idade no embed (#1105).** O `<galaxie-widget>` mostra o `age_status` do torcedor no atributo `fan-status` e dispara `galaxie:fan-status` (sobe até o documento, `detail.status`) quando ele muda, para o site abrir a autorização do responsável (`needs_guardian`) ou a comprovação de idade (`needs_verification`). Sem torcedor, o atributo some e `detail.status` vem `null`. No React, o mesmo valor está em `useFanSession().me?.age_status`.

```js
document.addEventListener('galaxie:fan-status', (e) => {
  if (e.detail.status === 'needs_guardian') abrirAutorizacaoDoResponsavel();
  if (e.detail.status === 'needs_verification') abrirComprovacaoDeIdade();
});
```

**Verificação de idade no widget (#1109).** Com o módulo `age_verification` no plano, o widget cuida sozinho do adulto em `needs_verification`. Onde o recurso pede mais do que o Perfil pode, ele mostra:

- o aviso de biometria;
- a caixa de consentimento, obrigatória;
- o botão "Verificar idade".

O clique abre a verificação do provedor na mesma aba. No fim, o provedor devolve o torcedor à origem e ao caminho da página, sem query nem fragmento. Página que depende deles, como um app com rota no `#`, precisa ter um widget no caminho. Na volta, o widget confere o resultado por até 2 minutos. Aprovado, relê o Perfil e libera o recurso. Recusado, abandonado ou vencido, oferece "Tentar de novo". Em revisão, pede para voltar mais tarde. No limite de 5 em 24 horas, avisa e não oferece outra tentativa.

O consentimento vai com a versão do texto mostrado (`AGE_CHECK_CONSENT_VERSION`, hoje `v2`).

Sem o módulo, sem as chaves do provedor, com um Perfil que não pode (403 ou 503) ou numa página fora de https, o widget só pede a idade, e o site segue com a comprovação dele pelo evento acima. No React, o mesmo componente é o `<AgeCheck>`.

**HTML puro (embed).** A função na página vale para todos os widgets; o atributo `fan-token` serve para um token fixo. O clique em "Entrar" dispara o evento `galaxie:fan-sign-in`. A função é lida na hora de cada pedido, então pode ser definida depois do `embed.js`.

```html
<script src="https://sports.galaxie.works/embed.js" async></script>
<script>
  window.galaxieSports = {
    // seu servidor chama POST /v1/fans/tokens e devolve só o token
    getFanToken: () =>
      fetch('/minha-api/token-galaxie', { method: 'POST', credentials: 'include' })
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => j && j.token),
  };
  document.addEventListener('galaxie:fan-sign-in', () => location.assign('/entrar'));
  // login (ou logout) sem recarregar a página: avise os widgets
  // document.dispatchEvent(new Event('galaxie:fan-token-changed'));
</script>
<galaxie-widget widget="<id do widget>" key="gs_pk_live_..."></galaxie-widget>
```

**Versão fixa com SRI (#2185).** O `/embed.js` é a URL padrão: muda a cada versão, com cache de uma hora, para uma correção chegar ao portal no mesmo dia. Quem exige `integrity` (CSP ou política de fornecedores) usa a URL de versão fixa. Os bytes dela nunca mudam (cache de um ano, `immutable`), e o navegador recusa o script se o hash não bater. A atualização fica com o cliente: trocar versão e hash no snippet. As últimas 10 versões continuam no ar (`EMBED_KEEP_VERSIONS`).
- O Builder mostra esse snippet pronto, na opção "versão fixa com hash SRI".
- `<SITE_URL>/embed/versions.json` lista cada versão com o hash.
- O `/embed.js` devolve a versão e o hash do que está no ar nos cabeçalhos `x-galaxie-embed-version` e `x-galaxie-embed-integrity`.

```html
<script src="https://sports.galaxie.works/embed/v/<versão>/embed.js" integrity="sha384-..." crossorigin="anonymous" async></script>
```

**React (componente do registry).**

```tsx
<GalaxieWidgetProvider
  baseUrl="https://api.galaxiesports.com"
  publishableKey="gs_pk_live_..."
  theme={theme}
  locale="pt-BR"
  getFanToken={() => fetch('/api/token-galaxie', { method: 'POST' }).then((r) => (r.ok ? r.json() : null)).then((j) => j?.token ?? null)}
  onFanSignIn={() => router.push('/entrar')}
>
  {/* recursos do torcedor dentro de <FanGate need="write">…</FanGate>; useFanSession() dá o status e o fetch com o token */}
</GalaxieWidgetProvider>
```

**App (WebView).** O app já tem o login: busca o token no servidor dele e injeta a função antes de a página carregar. Para o widget em app de loja, peça o token com `surface: "store_app"`.

```kotlin
// Android: AppBridge é um @JavascriptInterface cujo fanToken() devolve o token (ou null)
webView.evaluateJavascript(
  "window.galaxieSports = { getFanToken: () => window.AppBridge.fanToken() };", null)
```

```swift
// iOS 14+ (WKWebView): registre o handler com WKScriptMessageHandlerWithReply; o postMessage devolve uma Promise com o token
let js = "window.galaxieSports = { getFanToken: () => window.webkit.messageHandlers.fanToken.postMessage(null) };"
webView.configuration.userContentController.addUserScript(
  WKUserScript(source: js, injectionTime: .atDocumentStart, forMainFrameOnly: true))
```

**No site Galaxie (demo).** O site Galaxie é cliente de si mesmo: no menu do usuário, "Perfil de torcedor" pede apelido, faixa etária e país (sem data de nascimento) e `POST /api/fan/token` emite o token com a chave do tenant da demo, só para a própria demo (mesma origem) e sem nome ou e-mail do login. O apelido passa pelo filtro da moderação já ao salvar; o filtro usa o idioma que vai no token, como a API. Se a API ainda assim recusar o apelido no primeiro token depois de salvar (pelas listas do cliente ou de Ajustes, que a demo não confere, ou porque a pessoa trocou o idioma da demo antes), a rota responde 409 `fan_nickname_rejected` (sem perfil completo, 409 `fan_profile_missing`); as telas que levam a pessoa ao perfil em cada caso chegam com o chat (#985) e o bolão (#945).

Ainda não: tópico `fan.profile.deleted` pelo outbox (#1023).

## 10. Chat ao vivo (`/v1/chat`)

A Sala do Jogo (#915, #959): uma sala por jogo e por cliente, criada no primeiro acesso. Torcidas de clientes diferentes nunca se misturam (o banco recusa mensagem de um cliente na sala de outro). Exige o módulo `live_chat`.

**Ler é livre.** `GET /v1/chat/rooms/{jogo}` devolve o estado, a janela, os ajustes e as últimas mensagens (quantidade em `CHAT_HISTORY_ON_JOIN`). No navegador vai com a chave publicável, sem login; a resposta sai com `cache-control: no-store` e `x-robots-tag: noindex` (mensagens fora dos buscadores). O id do jogo é o mesmo de `/v1/events/{id}`.

**Estados.** `scheduled` (ainda não abriu), `open`, `frozen` (congelada pela moderação), `read_only_peak` (só leitura para quem entra, pico do plano estourado, D6) e `closed` (encerrada, só leitura). A sala abre `CHAT_ROOM_OPEN_BEFORE_MINUTES` antes do início e fecha `CHAT_ROOM_CLOSE_AFTER_MINUTES` depois do fim (o apito, ou o fim previsto se o jogo atrasar). Jogo adiado ou cancelado fecha a sala.

**Enviar.** `POST /v1/chat/rooms/{jogo}/messages` com o token `gft_`. Só `18plus` escreve; `13_17` e `under13` recebem 403 `FAN_AGE_RESTRICTED`. Sala fora de `open` ou punição ativa (Silenciar na sala, Suspensão, Banimento) responde 409 com o motivo em `errors` (`path: refusal`). A mensagem passa pela base de regras (#969): link de fora, dado pessoal e aposta voltam com 400 e o aviso no idioma do torcedor; abuso e Silêncio oculto ficam só para o autor (`status: held`). Modo lento: 429 com `Retry-After`. O texto é apagado pelo relógio de conteúdo da ficha do país (#954).

**Ajustes.** Com a chave secreta de produção (a de teste recebe 403 `LIVE_KEY_REQUIRED`): `PATCH /v1/chat/rooms/{jogo}` congela, reabre e muda modo lento e rigor da sala; `GET`/`PUT /v1/chat/config` mudam o padrão do cliente (janela, modo lento, rigor) dentro do teto da Galaxie. `null` volta ao padrão. Rigor `strict` recusa também o palavrão leve.

**Anti-flood.** Vale por torcedor, em todas as salas do cliente. Quem passa de 10 mensagens em 60 s, ou manda a mesma mensagem 3 vezes em 60 s (sem contar caixa e espaços; texto com menos de 12 caracteres, como "GOL", não entra na repetição), fica 3 min sem enviar (só conta a mensagem que passou do modo lento e do filtro): `429` com `retry-after` em segundos, `refusal: flood` e o aviso no idioma do torcedor. O cliente muda os dois números em `PUT /v1/chat/config` (`floodMaxPerMinute` de 3 a 60, `floodBlockSeconds` de 30 a 1800; `null` volta ao padrão da Galaxie). Não há modo escudo: torcida organizada escreve normalmente, e o que se barra é a enxurrada.

**Receber em lotes (#964).** `GET /v1/chat/rooms/{jogo}/stream` é um SSE da sala: ao abrir vem `chat.state` (estado; `read_only_peak` quando a faixa estourou) e `ready` com `last_event_id`; depois, um `chat.batch` por lote (um por segundo por instância), com `id:` = `<época>-<lote>` e as mensagens aprovadas. Nunca sai uma mensagem por vez. Entre instâncias, os lotes passam pelo Valkey: quem está ligado em outra instância vê as mesmas mensagens; lote perdido no pub/sub é emendado pelo histórico. Reconexão: `Last-Event-ID` (ou `?last_event_id=`) reenvia os lotes perdidos do histórico curto (120 lotes por sala); se não dá para emendar (buraco fora do histórico, numeração recomeçada porque o Valkey perdeu a sequência), vem `chat.reset` e o widget relê a sala pelo GET. Ler é livre como no GET; no navegador use um cliente SSE sobre `fetch`, com a chave publicável no header (a chave nunca vai na URL), até 20 streams por chave publicável e IP. A fila de cada sala guarda no máximo 2000 mensagens: acima disso saem as mais antigas do lote (continuam no banco e no GET).

**O jogo dentro do chat (#965).** Gol (com time, escudo, autor e placar), cartão vermelho, VAR, início, intervalo e fim viram mensagens de sistema da sala, com o texto pronto em pt-BR, es e en. Chegam no SSE como `chat.game` (na abertura, a lista inteira com `snapshot: true`; depois, cada lote do jogo) e no GET em `game_messages`. Gol anulado pelo VAR não some: a mensagem do gol volta com o mesmo id e `cancelled: true`, e entra uma mensagem de VAR. Mensagem do jogo não se denuncia nem se apaga; o cliente escolhe os tipos em `PUT /v1/chat/config` (`eventKinds`; `null` = todos, lista vazia desliga). Amarelo, substituição, pênalti perdido e cobranças da disputa de pênaltis não entram. As mensagens seguem a linha do tempo inteira do jogo (lance que muda de posição ou é regravado pelo fornecedor não duplica nem some), só nascem com o jogo ao vivo (detalhe que chega depois do fim não despeja o jogo no chat) e o placar do gol é contado pela própria linha do tempo. Mudança de tipos vale para os streams em até 30 s. Futebol primeiro; nos outros esportes valem início, intervalo e fim.

**Mensagem fixada (#973).** O GET da sala traz `pinned`: a mensagem que a moderação do cliente fixou no topo, no mesmo formato das outras, ou `null`. Só aparece enquanto for pública e o autor não tiver sido excluído. A troca da fixada ainda não sai no SSE: o widget a vê ao reler a sala.

**Reações (#967).** `POST /v1/chat/rooms/{jogo}/reactions` com `{"reaction": "fire"}` (seis fixas: `fire` 🔥, `clap` 👏, `shock` 😱, `laugh` 😂, `angry` 😡, `ball` ⚽), com o token `gft_`. A reação não é texto: quem tem 13 a 17 anos também reage (portão de idade, `react`); menor de 13 não. Não vira mensagem: soma num contador no Valkey e sai agregada a cada segundo no SSE como `chat.reactions` (`delta` do segundo e `total` do jogo; na abertura, o total com `snapshot: true`), e o GET da sala traz o total em `reactions`. Até 5 por segundo por torcedor (balde próprio, que não gasta a cota das outras rotas do torcedor); acima disso a reação é descartada sem erro (`202` com `accepted: false`, que também vale para o contador fora do ar). Com várias instâncias, uma só fecha cada segundo; o widget usa o maior `total` visto por reação (eventos de instâncias diferentes podem chegar fora de ordem). O total some 24 h depois da última reação da sala. Sala ainda fechada ou encerrada: 409. Banimento e suspensão no cliente também barram a reação (409 com `refusal: sanctioned`); sala congelada continua aceitando. Por ora valem as seis para todos os clientes; a escolha por cliente entra com a configuração da sala.

**Patrocínio da sala (#985).** `GET /v1/chat/rooms/{jogo}/sponsor` (chave publicável, sem login) e `GET /v1/chat/rooms/{jogo}/sponsor/me` (token `gft_`) devolvem a faixa do patrocinador, a mensagem fixada e a cor da marca, ou `data: null`. O patrocinador vem do cadastro do cliente (#1021). Vale o mais específico: a sala do jogo, depois a competição, depois todas as salas do cliente; dentro do mesmo nível, o mais novo. Quem vê segue `sponsorVisible`: bebida alcoólica só para maiores de 18; menor só onde a ficha do país permite publicidade a menor. Sem login a idade é desconhecida, então vale a regra do menor no país principal do cliente. Cada pessoa (torcedor, ou chave e IP sem login) conta uma impressão por sala e patrocinador a cada 5 minutos, no relatório de #1021.

**Enquete na sala (#984).** A enquete da Sala do Jogo é a do motor das Comunidades (#947): o servidor do cliente lança com `POST /v1/polls` (`fixture_id`, sem `community_id`), o painel do cliente lança pela sala, e a regra automática do jogo também. O torcedor vota com `POST /v1/polls/{id}/votes` (13 a 17 vota; um voto por pessoa, sem trocar; sem dinheiro, odds nem prêmio comprado), e o voto dá Pontos de participação na carteira da base quando o cliente tem a Gamificação. No SSE da sala, `chat.polls` vem na abertura (as 5 enquetes mais novas, `snapshot: true`) e `chat.poll` chega em até 2 s quando a enquete é lançada, fechada ou recebe voto, sempre com a enquete inteira e o resultado agregado (no máximo uma vez por segundo por enquete, mesmo com milhares de votos), inclusive quando a enquete fecha pelo prazo (`closes_at`). Com várias instâncias, leituras podem chegar fora de ordem: o stream já descarta a mais velha (fechada não reabre, aberta não perde voto), e quem lê por outro caminho aplica a mesma regra. O stream é igual para todos, então `my_option_id` vem `null`: o voto de cada um vem na resposta do voto e em `GET /v1/polls/{id}`.

**Destaques do anfitrião (#968).** Quem tem a permissão "Conduzir a Sala do Jogo como anfitrião" (`chat.host`, Moderador para cima por padrão, configurável pelo Dono no quadro de cargos) publica no painel da sala um recado curto (até 280 caracteres) que vai ao topo da sala com o selo de anfitrião e o nome da marca, nunca o da pessoa da equipe. O texto passa pela base de regras do cliente, como a enquete. `GET /v1/chat/rooms/{fixtureId}` e o feed trazem `highlights` (os 5 mais novos no ar, do mais novo ao mais antigo; o primeiro vai no topo), e o SSE manda `chat.highlights` com a lista inteira na abertura (`snapshot: true`) e a cada destaque publicado ou tirado do ar, em até 2 s: o cliente troca a lista. A mesma permissão lança e fecha as enquetes da sala.

**Pico (D6).** Vale para o cliente inteiro, como a faixa. A faixa `live_chat.peak_connections` do cliente conta as conexões do stream em todas as instâncias. Acima dela ninguém fica sem ler: a conexão entra com `chat.state: read_only_peak` e, enquanto houver conexões excedentes, só escreve quem já vinha escrevendo (mensagem nos últimos 10 minutos); quem chegou depois recebe 409 com `refusal: room_read_only_peak`. A conexão excedente tenta a vaga de novo a cada heartbeat; com vaga, recebe `chat.state` com o estado real, e o pico some quando não há mais excedentes. O pico fica registrado no log da API (um aviso por cliente por minuto) para o painel.

**Pedido ao responsável pelo widget (#1108, #1113).** Para o adolescente com `age_status` `needs_guardian`, o widget mostra por padrão só o aviso. Com `guardianRequest` no `GalaxieWidgetProvider` (React) ou o atributo `guardian-request` no embed, ele oferece o pedido pelo fluxo da Galaxie: um aviso curto (para que serve, o que vai no e-mail, o que fica guardado, o que nunca pode antes dos 18 e como cancelar), o e-mail do responsável e `POST /v1/fans/me/guardian-consent`. Onde a ficha do país pede para ouvir o menor, a API recusa sem a resposta dele e o widget pergunta "você quer participar?" (sim ou ainda não sei, sem texto livre). Depois do envio, mostra até quando o link vale; com o pedido negado, a data a partir da qual pode pedir de novo (30 dias). Se o pedido não sai (503: falta configuração, falta a política de privacidade ou o e-mail não saiu), mostra um erro e deixa tentar de novo; sem o módulo (403), volta ao aviso padrão. Com o widget aberto, o pedido pendente confere a resposta a cada minuto e ao voltar à aba: autorizado, relê a sessão sem recarregar a página. Vale também no chat ao vivo. Ligue só quando o site não tiver o próprio fluxo de autorização. Com a autorização dada por esse fluxo, o adolescente que esbarra num recurso de escrita vê também "cancelar a autorização": o widget pede confirmação, chama `DELETE /v1/fans/me/guardian-consent` e relê a sessão (#1909). Depois disso, `GET /v1/fans/me/guardian-consent` responde `status: "revoked"` (autorizado, mas a autorização deste pedido não vale mais: cancelada pelo link ou pelo adolescente, caída com a troca de país ou trocada pela do cliente; valor novo no enum da resposta) e o pedido pode ser feito de novo na hora. Sem `guardianRequest`, quem espera a autorização vê "falta a autorização de quem é responsável por você", não o aviso de menor de 13. Se o `getFanToken` do site não responde em 15 segundos, o widget mostra o aviso de erro em vez de "Carregando" e tenta de novo a cada 15 segundos.

**Na smart TV (#983).** Controle remoto não digita, então na TV o widget do chat vira uma faixa só leitura: `tv` no React (`<LiveChat tv joinUrl="https://clube.com/jogo/{event}" />`) ou `mode="tv"` e `join-url` no embed. Ele lê o feed cacheável sem a sessão do torcedor (só as mensagens que foram ao ar), com letras grandes, a margem segura da TV (`--gs-tv-safe`, padrão `5vh 5vw`) e a conversa em altura fixa (`height`, cortando as mais antigas em cima), sem campo de escrever, botões, denúncia nem voto: reações e enquete aparecem só com a contagem e o resultado. O patrocínio segue a regra de quem não entrou. O `joinUrl` (só http/https; `{event}` troca pelo id do jogo) vira o QR code "Participe pelo celular", que abre a sala no site ou app do cliente. O QR é gerado no próprio widget, sem dependência nem chamada externa.

## 11. Shopping (`/v1/shop`, módulo `shopping`)

`GET /v1/shop/{kind}/{id}?country=BR&event=<uuid>&origin=site&lang=pt-BR` devolve os produtos oficiais de uma entidade da página (`kind`: `participant` para time, seleção, atleta ou piloto; `competition`; `person`), por loja de afiliado ligada, com preço, imagem (da própria loja) e a data e a hora da consulta (`fetched_at`, cache de no máximo 24 h). Sem produto, a lista vem vazia e o bloco não deve aparecer.

- **Botão "Comprar":** `buy_url` aponta para a rota de cliques da API (`/go/shop/<id>`), assinado e com validade de 24 h. Link sem assinatura, copiado para outro site depois de vencer ou adulterado vai para a loja sem código de afiliado e não conta. Ela registra o clique sem dado pessoal e redireciona para a loja com o link do programa de afiliado. Abra sempre fora do app (navegador do sistema ou app da loja), nunca em WebView.
- **Aviso:** `disclosure: "affiliate"`. O aviso "links de parceiros: podemos receber comissão" é obrigatório onde os produtos aparecem.
- **Destino:** só os tenants da própria Galaxie (`SHOP_GALAXIE_TENANT_IDS`) recebem produtos. Para os demais, a resposta é 200 com a lista vazia até o widget do Builder (#925) trazer a matriz loja × caminho e o código de cada cliente. Por isso o código de afiliado da Galaxie nunca chega a domínio de cliente.
- **Clique e compra nunca viram ponto**, selo ou prêmio: nada daqui chega à carteira do torcedor nem ao motor de conquistas.
