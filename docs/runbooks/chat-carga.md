# Chat ao vivo: teste de carga, painel e alertas (#980)

O chat precisa aguentar 100 mil leitores e 2 mil escritores numa sala, com modo lento de 10 s, entregando cada
mensagem em até 3 s (p95). Este runbook diz o que medir, como rodar o teste e o que fazer quando um alerta dispara.

## O que a API mede

Cada cópia da API expõe no `/metrics` o chat das próprias conexões:

| Métrica | O que é |
|---|---|
| `galaxie_chat_viewers{tenant}` | Conexões do chat abertas, por tenant (cada conexão ouve uma sala) |
| `galaxie_chat_rooms_active` | Salas com pelo menos uma conexão |
| `galaxie_chat_room_viewers_max` | Conexões da sala mais cheia |
| `galaxie_chat_messages_total{outcome}` | Envios por resultado: `published`, `held` (só o autor vê) ou o motivo da recusa (`slow_mode`, `filtered`, `flood`, `bot`, `sanctioned`, `room_closed`, `peak`, `guidelines`, `too_long`, `age_band`, `profile_gone`) |
| `galaxie_chat_batches_total{mode}` | Lotes entregues às conexões, `normal` ou `crowd` (modo multidão, #979) |
| `galaxie_chat_delivery_seconds` | Da gravação da mensagem até o lote chegar às conexões da cópia |

Somadas no Prometheus, as gauges dão o total. A mesma sala em duas cópias conta duas vezes em salas e em lotes, e
uma vez em pessoas. A entrega medida na API para no servidor; a entrega até o navegador é a do k6 (`chat_delivery_ms`).

## Painel e alertas

- Painel **Galaxie Sports · Chat ao vivo** (`infra/observability/grafana/dashboards/galaxie-chat.json`): pessoas por
  tenant, sala mais cheia, envios por resultado, lotes por modo, recusas por motivo, erro do envio e latência.
- `ChatDeliverySlow`: p95 da entrega acima de 3 s por 5 min, com tráfego. Olhe os lotes por segundo (o hub fecha um lote
  por sala a cada segundo), se a sala entrou no modo multidão e a latência do Valkey. Cópia da API sem CPU também
  atrasa: veja a CPU do contêiner.
- `ChatSendErrors`: mais de 2% dos envios com 5xx por 5 min. Recusa pelas regras (429, 409, 422) fica fora da conta, no numerador e no total. Veja os
  logs da API com a rota do envio e o Postgres (o envio grava antes de pôr na fila).

Os dois são `warning`: saem no resumo diário e viram issue com o rótulo `alerta`
([alertas-e-monitoramento.md](alertas-e-monitoramento.md#issue-no-github-por-alerta)).

## Rodar o teste de carga

Regras: **só com tenant de teste** e **fora do horário de jogos** (o teste ocupa as mesmas cópias da API e o mesmo
Valkey da produção).

1. Crie (ou use) um tenant de teste com o módulo `live_chat` e uma chave secreta. Escolha um jogo cuja sala esteja
   aberta no horário do teste (ou abra a sala pelo painel).
2. Suba a faixa de conexões do tenant de teste para caber os leitores. Cada cópia da API aceita até 5 mil conexões do
   chat (acima disso 503): 100 mil leitores pedem 20 cópias. Com memória sobrando, suba o teto da cópia com
   `CHAT_SSE_MAX_CONNECTIONS` no ambiente da API (e reinicie a cópia); o limite por chave publicável e IP é
   `CHAT_SSE_MAX_PER_PUBLISHABLE_IP` (padrão 20), que a máquina de carga pode estourar se usar a chave publicável.
3. Monte o k6 com SSE (o k6 puro não lê SSE):

   ```bash
   go install go.k6.io/xk6/cmd/xk6@latest
   xk6 build --with github.com/phymbert/xk6-sse
   ```

4. Rode. Uma máquina abre por volta de 20 a 30 mil conexões; para 100 mil, divida entre máquinas com
   `--execution-segment` (cada uma roda uma fatia do mesmo cenário):

   ```bash
   API_URL=https://api.galaxiesports.com GALAXIE_KEY=<chave secreta do tenant de teste> FIXTURE_ID=<jogo> \
     ./k6 run --execution-segment "0:1/4" --execution-segment-sequence "0,1/4,2/4,3/4,1" infra/load/chat-carga.js
   ```

   Para um ensaio pequeno antes: `READERS=500 WRITERS=50 RAMP=1m HOLD=3m`.

   Os leitores se dividem como no produto: `FEED_SHARE` (padrão 0,9) relê o feed cacheável a cada 2 s, como quem lê
   sem login e a TV (#978), e o resto fica no SSE. O feed pede `TENANT_ID` (o tenant da chave) e, para passar pelo
   Worker de borda como um site de verdade, `FEED_KEY` (a chave publicável) e `FEED_ORIGIN` (uma origem cadastrada
   nela). Sem o Worker de cache publicado (#1257), todo feed vai à origem: 90 mil leitores a cada 2 s são 45 mil
   pedidos por segundo na API. Nesse caso, rode só o ensaio pequeno, ou `FEED_SHARE=0`.

   Os limites por chave valem no ensaio (#980, 06/12): a publicável aceita 60 pedidos por minuto **por IP**, que é um
   leitor de verdade, e a secreta, o `rateLimitPerMinute` do tenant (3.000 no galaxie). Cada leitor do feed pede 30
   por minuto. De uma máquina só:
   - use a chave secreta no feed (sem `FEED_KEY`) e suba o `rateLimitPerMinute` do tenant de teste para pelo menos
     `30 × leitores do feed × 1,2` durante o ensaio (450 leitores: 16.200), voltando ao valor de antes no fim;
   - a publicável com `FEED_ORIGIN` só faz sentido com os leitores espalhados por IPs (várias máquinas de carga), ou
     para conferir a borda com poucos leitores.

   O roteiro escolhe o cabeçalho pela chave (`gs_pk_…` vai em `x-galaxie-publishable-key`). O k6 falha se mais de 1%
   do feed voltar 429 (`chat_feed_limited`): nesse caso o ensaio não mediu o feed.

   Centenas de conexões SSE longas não saem de uma rede doméstica (o sistema recusa novas conexões antes da API
   sentir). Para o SSE em escala, use uma máquina de carga com rede de datacenter.

   O k6 mede também `chat_feed_delivery_ms` (aceite do #978: p95 até 4 s) e `chat_feed_edge`, a fração de respostas
   do feed servidas pela borda (`x-galaxie-edge-cache: HIT`, o cabeçalho que o Worker de cache grava). Com o Worker
   ligado, ela fica perto de 100%: a origem recebe cerca de 1 pedido por sala, por site e por data center a cada 2 s.
5. Durante o teste, acompanhe o painel do chat. No fim, o k6 sai com erro se algum limite falhar:
   `chat_delivery_ms` p95 abaixo de 3 s, menos de 2% de erro no envio e 98% das checagens certas.
6. Confira que o alerta dispara: no ensaio pequeno, aponte `SLOW_MODE_S=0` e `WRITERS` alto contra uma cópia só, ou
   pare o Valkey por um minuto, e veja o `ChatDeliverySlow` ficar pendente no Grafana (Alerting) e abrir a issue.
7. Registre o resultado como comentário no #980: p95 da entrega (stream e feed), fração do feed na borda, pessoas no
   pico, lotes por segundo e CPU das cópias.

O roteiro usa `created_at` da mensagem (relógio do Postgres) contra o relógio da máquina de carga: sincronize o
relógio (NTP) antes, ou a entrega sai deslocada.
