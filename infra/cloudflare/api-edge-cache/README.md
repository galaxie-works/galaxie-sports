# api-edge-cache

Worker da Cloudflare que guarda na borda as respostas de leitura da API (#1257), na rota
`api.galaxiesports.com/v1/*`. A zona está no plano Free: a Cache Rule não aceita header na chave de cache e a
Cloudflare ignora o `Vary`, então uma regra "Cache Everything" serviria a resposta de uma chave a outra. O Worker monta
a chave ele mesmo e usa a Cache API.

## O que ele faz

| Requisição | Comportamento |
|---|---|
| Não é GET, SSE (`/stream`), com `Authorization` (torcedor), com `?key=`/`?token=` ou **sem chave da API** | Passa direto para a origem, sem olhar nem gravar a borda |
| GET de `/v1/*` com `x-galaxie-key` ou `x-galaxie-publishable-key` | Procura a cópia pela chave abaixo; sem cópia, busca na origem e guarda se a origem deixou |

- **Chave de cache:** URL com a query em ordem + SHA-256 da chave da API (secreta e publicável separadas) + o locale
  que a API usaria (o `Accept-Language` reduzido aos 9 locales da API) + o hash da origem da página (`Origin` ou
  `Referer`, que decidem o CORS e a validade da chave publicável). Nas rotas cujo handler não lê o fuso
  (`TZ_FREE_ROUTES` em `src/edge.ts`, #2177) o `?tz` sai da chave; o teste `src/tz-routes.test.ts` confere a lista
  contra os handlers de `apps/api/src`.
- **O que vai à borda:** só a resposta 200 que a origem marcou com `x-galaxie-edge-ttl` (regra em
  `apps/api/src/cache/edge.ts`: GET, TTL do recurso ≥ 1 h, nunca onde assistir, `no-store`,
  erro, `/internal`, admin ou SSE), com tags (`Cache-Tag` ou `surrogate-key`), sem `Set-Cookie`. A cópia dura o
  valor da marca, no máximo 15 min, mais a janela de cópia velha (até 60 s): uma chave revogada para de receber
  cópias nesse prazo.
  Exceção, o micro-cache: a lista ao vivo vai à borda por 1 s (#1832), o feed da sala do chat por 2 s (#978) e a
  agenda (`/v1/events`), o jogo e o lance a lance, as escalações e as estatísticas por até 5 s, nunca além do que
  resta do TTL da origem (#2176).
- **Exceção ao vivo: o feed do chat** (`/v1/chat/rooms/{jogo}/feed`, #978). O leitor sem login e a TV releem a sala
  a cada 2 s por ele, e a origem o marca com 2 s e a tag `chat-feed`. Como a chave inclui a chave publicável e a
  origem da página, cada site tem a sua cópia e a lista de origens da chave continua valendo; a origem recebe uma
  leitura por site a cada 2 s por data center, em vez de uma por torcedor. Conferir no deploy: duas leituras em
  menos de 2 s com a mesma chave e `Origin` → a segunda `HIT`.
- **Purge:** a cópia guarda o `Cache-Tag`; o `CloudflareCdnPurger` da API purga por tag quando o dado muda.
- **Cópia velha e rebanho (#2181):** a cópia guarda a hora em que foi gravada. Vencido o TTL, dentro do
  `stale-while-revalidate` da origem (no máximo 60 s e nunca maior que o TTL; os microcaches com TTL abaixo de
  60 s, como o placar ao vivo e o feed do chat, ficam sem janela), a borda serve a cópia velha (`STALE`) e revalida em segundo
  plano; se a origem não deixar mais guardar (chave recusada, recurso sumido, 200 sem marca), a cópia é apagada; com
  erro passageiro (5xx, 429, rede) ela fica até o fim da janela. Numa chave que já deu cópia (vencida ou purgada),
  as requisições do mesmo isolate esperam uma ida só à origem (até 10 s; depois, ou se a ida falhar ou não puder ser
  guardada, cada uma vai sozinha). Chaves que nunca deram cópia (ao vivo, agenda) não esperam umas pelas outras. O
  purge apaga a cópia: depois dele não há cópia velha.
- **`Age` (#2198):** HIT e STALE mandam a idade da cópia; o navegador desconta do `max-age` da origem.
- **Cliente:** IP (`x-real-ip`, que vira o `CF-Connecting-IP` da sub-requisição) e país (`CF-IPCountry`, lido pelo
  Shopping) seguem até a origem. Limite por minuto e cota não são contados no HIT (decisão de 16/11: sem limite de
  requisições por cliente).
- **Resposta:** `x-galaxie-edge-cache: HIT | STALE | MISS`; `If-None-Match` igual ao ETag → 304, da borda ou da origem.

## Testes

Fora do workspace pnpm (não é pacote do monorepo); usa o vitest e o typescript da raiz. No CI:
`.github/workflows/edge-cache.yml`, só quando esta pasta muda.

```bash
pnpm exec vitest run --root infra/cloudflare/api-edge-cache       # funções puras e o handler (Cache API e fetch simulados)
pnpm exec tsc -p infra/cloudflare/api-edge-cache/tsconfig.json    # typecheck
```

## Deploy (manual; push e PR nunca publicam)

Pré-requisito: a API em produção já com a versão que emite `x-galaxie-edge-ttl` e `Cache-Tag`.

**Pelo GitHub (recomendado, #2204):** Actions → "Worker de cache de borda" → **Run workflow** na `main`. Roda os
testes, espera a aprovação do ambiente `producao` e publica com `EDGE_VERSION` = SHA do commit. Precisa, no ambiente
`producao`, do secret `CLOUDFLARE_WORKERS_TOKEN` (**Workers Scripts: Edit** na conta e **Workers Routes: Edit** na
zona; não é o `CLOUDFLARE_PURGE_TOKEN`) e da var `CLOUDFLARE_ACCOUNT_ID`. Sem eles o job para com erro.

**Qual versão está no ar:** toda resposta que passa pelo Worker leva `x-galaxie-edge-version: <sha>` (HIT, MISS e o que
passa direto). Sem o header, o Worker no ar é anterior ao #2204 ou foi publicado à mão sem `--var`.

**À mão (alternativa):**

1. Entrar na conta: `npx wrangler login` (ou `CLOUDFLARE_API_TOKEN` com as permissões acima).
2. Nesta pasta: `npx wrangler deploy --var EDGE_VERSION:$(git rev-parse HEAD)`. O `wrangler.toml` cria a rota `api.galaxiesports.com/v1/*` na zona
   `galaxiesports.com`.
3. No painel (Workers Routes da zona), editar a rota e escolher **Fail open (proceed)**: passado o limite diário do
   plano Free dos Workers (100 mil requisições por dia, zera à meia-noite UTC), a requisição vai direto para a origem
   em vez de receber o erro 1027.
4. Conferir:
   - `curl -sI -H "x-galaxie-key: <chave de teste>" https://api.galaxiesports.com/v1/sports` duas vezes: a primeira
     `x-galaxie-edge-cache: MISS`, a segunda `HIT`.
   - Sem chave: nenhum `x-galaxie-edge-cache` (passa direto).
   - `/v1/events/live` com chave: sempre `MISS`.
   - Se toda resposta elegível sai `MISS`, o Worker não está vendo as tags (ver "A confirmar"): `npx wrangler tail`
     e conferir os headers que chegam da origem.
5. Purge: com o `CLOUDFLARE_ZONE_ID` e o `CLOUDFLARE_PURGE_TOKEN` em `/docker/galaxie-sports/.env` na VPS
   (`infra/vps-telemetry/env.example`, docs/05 §7.1), uma mudança na
   competição (`competition:<id>`) deve tirar a cópia: a próxima requisição volta `MISS`.

**Voltar atrás:** apagar a rota no painel (ou `npx wrangler delete`). A API segue igual; sem o Worker, a borda volta a
ser `DYNAMIC`.

## A confirmar no primeiro deploy

- **Tags no Worker.** A documentação diz que a Cloudflare tira o `Cache-Tag` antes de a resposta chegar ao Worker; por
  isso ele lê também o `surrogate-key`. Se nenhum dos dois chegar, o Worker não guarda nada (seguro, mas inútil) e a
  origem precisa mandar as tags num header próprio.
- **`ETag` no Worker.** Há relatos de a sub-requisição perder o `ETag` (compressão). Sem ele, o 304 não sai da borda
  (a resposta vem inteira); nada quebra.
- **Purge por tag na Cache API.** A documentação dos Workers lista o purge por tag como um dos que alcançam o que foi
  gravado pela Cache API (a cópia é por data center; o purge pela API é global). Conferir no passo 5.
