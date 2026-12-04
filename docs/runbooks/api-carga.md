# API em pico: teste de carga do ao vivo e do SSE (#85)

Num pico de audiência (clássico, final, Pan), os widgets leem a lista de jogos ao vivo (`GET /v1/events/live`) e os
backends dos clientes seguem as mudanças pelo SSE (`GET /v1/stream`). Este runbook diz como medir os dois juntos e
registra a primeira medição, com os gargalos achados.

Metas usadas como limite do teste:

| O quê | Meta | De onde vem |
|---|---|---|
| `/v1/events/live`, p95 | ≤ 150 ms | NFR de latência com cache quente ([02-arquitetura.md](../02-arquitetura.md)) |
| `/v1/events/live`, p99 | ≤ 1 s | SLO `api-latencia` ([14-slos-e-error-budget.md](../14-slos-e-error-budget.md)) |
| `/v1/events/live`, erro | < 1% | |
| SSE: conexão até o `ready`, p95 | ≤ 1 s | |
| SSE: mudança gravada até chegar ao cliente, p95 | ≤ 3 s | o change feed fecha lotes por segundo |

## O roteiro

`infra/load/api-picos.js` roda dois cenários ao mesmo tempo:

- **live**: taxa fixa de requisições (`RATE`, padrão 10 mil por segundo) no `/v1/events/live`, misturando idioma
  (pt-BR, en, es-AR), fuso e esporte, como os widgets pedem. Mede a latência e a fração servida do cache da API
  (`live_cache_hit`, pelo header `x-galaxie-cache`).
- **stream**: `STREAMS` conexões SSE (padrão 1.000), cada uma com o token curto (`POST /v1/stream/token`, como o
  backend do cliente faz para o navegador). Mede o tempo até o `ready` (`stream_ready_ms`) e a entrega de cada mudança
  (`stream_delivery_ms`, do `occurred_at` gravado pelo Postgres até o evento chegar). Cada conexão fica
  `STREAM_MINUTES` aberta e reconecta. Recusa por teto conta em `stream_full`.

O k6 sai com erro quando um limite da tabela acima falha.

## Rodar

Regras: **só com tenant de teste** e **fora do horário de jogos**. O teste ocupa as mesmas cópias da API, o mesmo
Valkey e o mesmo Postgres da produção.

1. Tenant de teste com uma chave secreta **`live`**. A chave `gs_test_…` tem limite fixo de 60 req/min por rota
   (`TEST_KEY_RATE_LIMIT_PER_MINUTE`) e não serve para carga. O limite por minuto do tenant precisa caber a taxa:
   10 mil req/s são 600 mil req/min.

   ```bash
   pnpm --filter @galaxie/api tenant:create --slug carga --plan enterprise --env live \
     --rate-limit 2000000 --daily-quota none --label carga
   ```

2. Teto do SSE. Cada tenant abre até `min(SSE_MAX_CONNECTIONS_PER_TENANT, faixa core_data.sse_connections)`
   conexões: 100 por padrão, e acima disso o stream responde 429. Cada cópia da API abre até `SSE_MAX_CONNECTIONS`
   (1.000) somando todos os tenants, e acima disso responde 503. Para mais de 100 conexões são precisos **os dois**: uma
   exceção de faixa para o tenant de teste, com validade curta, e o `SSE_MAX_CONNECTIONS_PER_TENANT` da cópia acima do
   alvo (só a exceção não basta, porque vale o menor dos dois):

   ```sql
   insert into billing.tenant_override (tenant_id, kind, key, value, reason, granted_by, valid_until)
   values ('<tenant>', 'tier', 'core_data.sse_connections', 1000, 'teste de carga #85', '<você>', now() + interval '1 day');
   ```

   **Na produção**, as conexões do teste dividem o teto da cópia com os clientes reais. Use `STREAMS` bem abaixo de
   `SSE_MAX_CONNECTIONS` menos as conexões abertas na hora (`galaxie_sse_connections_open` no Prometheus, somado entre as cópias), ou rode contra
   uma cópia separada. Com uma cópia só e `STREAMS=1000`, os clientes reais levam 503 durante o teste.

3. Monte o k6 com SSE (o k6 puro não lê SSE):

   ```bash
   go install go.k6.io/xk6/cmd/xk6@latest
   xk6 build --with github.com/phymbert/xk6-sse@v0.2.0
   ```

4. Ensaio pequeno, depois a carga cheia. Uma máquina de carga com 4 vCPU gera por volta de 2 mil req/s desse endpoint.
   Para 10 mil, divida entre máquinas com `--execution-segment`:

   ```bash
   API_URL=https://api.galaxiesports.com GALAXIE_KEY=<chave live do tenant de teste> \
     RATE=300 STREAMS=100 RAMP=30s HOLD=2m ./k6 run infra/load/api-picos.js

   API_URL=https://api.galaxiesports.com GALAXIE_KEY=<chave> RATE=10000 STREAMS=200 \
     ./k6 run --execution-segment "0:1/5" --execution-segment-sequence "0,1/5,2/5,3/5,4/5,1" infra/load/api-picos.js
   ```

   Outras variáveis: `RAMP` (5m), `HOLD` (15m), `MAX_VUS` (4.000), `SPORTS` (football,basketball), `P95_MS` (150) e
   `P99_MS` (1000).

5. Sincronize o relógio da máquina de carga (NTP). A entrega do SSE compara o relógio do Postgres com o dela.
6. Registre o resultado no #85 ou na issue do gargalo: p95/p99 do live, `live_cache_hit`, `dropped_iterations`,
   entrega e `ready` do SSE, e a CPU da cópia da API.
7. Depois, revogue a exceção de faixa e a chave do tenant de teste.

## Primeira medição (04/12/2026, API local)

Ambiente: a API da `main` (e138e22) numa cópia só do Node, com Postgres 16 e Valkey locais e o k6 na mesma máquina
(4 vCPU, 15 GB). Base com 120 jogos ao vivo (60 de futebol e 60 de basquete). A resposta da lista ao vivo tem 88 KB sem
compressão. Para o SSE ter o que entregar, um script muda o placar de um jogo por segundo. Como o gerador divide a CPU
com a API, os números são um piso.

| Rodada | live: req/s servidas | cache | p95 | p99 | SSE |
|---|---|---|---|---|---|
| 1.000 req/s, sem mudanças | ~1.000 | 99,6% | 8 ms | 20 ms | — |
| 1.000 req/s, 1 mudança/s, 1.000 conexões SSE | ~1.000 | 82% | 198 ms | 306 ms | `ready` p95 158 ms; entrega p95 77 ms; 100% abertas |
| 2.000 req/s, sem mudanças | ~870 (27% não enviadas) | 96% | 1,8 s | 5,2 s | — |
| 2.500 req/s, 1 mudança/s, 500 conexões SSE | ~1.070 | 59% | 1,5 s | 2,2 s | `ready` p95 13,7 s; entrega p95 0,76 s |

### Gargalos

1. **Uma cópia da API serve por volta de 1 mil req/s da lista ao vivo.** Acima disso a fila cresce e a latência vai
   a segundos, com cache ou sem. A produção tem uma cópia. A meta de 10 mil req/s pede micro-cache na borda ou várias
   cópias: **#1832**. O Traefik ainda comprime cada resposta de 88 KB a cada requisição, porque o cache guarda o
   corpo sem compressão (no mesmo issue). Isso vale quando o `EDGE_MIDDLEWARES` da produção inclui o
   `gsports-compress`; a medição local não teve Traefik, então esse custo ainda não foi medido.
2. **Cada mudança de placar apaga a lista ao vivo inteira do cache.** As requisições esperam o recálculo em vez de
   levar a versão anterior: com uma mudança por segundo, o p95 sobe de 8 ms para ~200 ms a 1.000 req/s. Num jogo
   grande a lista muda o tempo todo. A proposta é servir STALE no purge, como já acontece no vencimento pelo TTL:
   **#1831**.
3. **SSE:** com 1.000 conexões e a API sem saturar, o `ready` e a entrega ficam muito abaixo das metas. Os limites são
   os tetos, que funcionam como esperado: 100 conexões por tenant (429 acima) e 1.000 por cópia (503 acima). Quando a
   cópia satura pela lista ao vivo, o SSE sofre junto (`ready` p95 de 13,7 s a 2.500 req/s), porque divide o mesmo
   processo. Separar o tempo real em outra cópia resolve isso; o caminho de réplicas do #1832 cobre.

### Ações

- #1831: servir STALE no purge das rotas com `staleSec`. É código da API e não depende de infra.
- #1832: decidir entre micro-cache na borda, réplicas e corpo comprimido no cache, e medir de novo contra o ambiente
  escolhido.
- Rodar este roteiro contra a produção (tenant de teste, fora de jogo) quando a produção estiver estável. A thread de
  operação cuida da VPS.
