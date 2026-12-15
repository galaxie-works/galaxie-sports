# 04 · Modelo de dados

Banco: **PostgreSQL 17** com seis schemas — `raw`, `core`, `semantic`, `enrich`, `ops` e `api`. Migrations em `packages/db` (Drizzle).

## 1. `raw` — respostas brutas (bronze)

Toda chamada à api-sports é gravada **antes** de qualquer transformação. É o que nos permite reconstruir o banco inteiro, servir o espelho compatível e nunca pagar duas vezes pela mesma informação.

```sql
create table raw.api_response (
  id              bigserial primary key,
  provider        text not null default 'api-sports',
  sport           text not null,              -- football, basketball, formula-1...
  api_version     text not null,              -- v3, v1, v2
  endpoint        text not null,              -- /fixtures, /leagues...
  params          jsonb not null,             -- parâmetros normalizados (ordenados)
  request_hash    text not null,              -- sha256(sport+endpoint+params)
  page            int  not null default 1,
  status_code     int  not null,
  results         int,                        -- campo "results" do envelope
  errors          jsonb,                      -- campo "errors" do envelope
  body            jsonb not null,             -- envelope completo {get, parameters, errors, results, paging, response}
  body_hash       text not null,              -- sha256 do body (dedupe na gravação)
  quota_remaining int,                        -- header x-ratelimit-requests-remaining
  fetched_at      timestamptz not null default now(), -- primeira vez que este corpo chegou
  last_seen_at    timestamptz,                -- última vez que o mesmo corpo voltou (null = só em fetched_at)
  seen_count      int  not null default 1,    -- quantas vezes o corpo chegou
  retention       text not null default 'keep', -- keep | live (§1.1)
  job_id          text                        -- job que originou a chamada
);
create index on raw.api_response (provider, sport, endpoint, request_hash, fetched_at desc);
create index on raw.api_response (sport, coalesce(last_seen_at, fetched_at));             -- frescor (métrica)
create index on raw.api_response (coalesce(last_seen_at, fetched_at)) where retention = 'live'; -- retenção
```

- O **espelho compatível** (`/mirror/...`) responde servindo o `body` mais recente para o mesmo `request_hash` — ou remontando a resposta a partir do `core` quando a combinação de parâmetros nunca foi pedida ao fornecedor.
- O frescor (cache do cliente, espelho, `--plan` dos jobs, métrica `galaxie_raw_last_fetched_timestamp_seconds`) conta por `coalesce(last_seen_at, fetched_at)`: um corpo repetido não vira linha nova, mas conta como resposta recente.

### 1.1 Retenção dos dados que crescem

Decisão de 28/10/2026 (lote 6 da auditoria de produção). Operação: [runbook de retenção](runbooks/retencao-de-dados.md).

**`raw.api_response`**

- **Dedupe na gravação:** um corpo igual ao da última resposta da mesma requisição (mesmo `request_hash`, mesmo status e mesmo `body_hash`) não grava linha nova; a última linha ganha `last_seen_at` e `seen_count`. Um corpo que volta depois de outro diferente (A, B, A) grava de novo: compara só com a última.
- **Ao vivo, 30 dias:** o cliente da api-sports grava `retention = 'live'` em toda chamada de prioridade LIVE (o poll `fixtures?live=` e os detalhes `fixtures?id=` da confirmação e da reconciliação). O job diário `data-retention` apaga as linhas `live` cujo último "visto em" passou de 30 dias, **menos a última resposta de sucesso de cada requisição**: o reprocessamento e o espelho continuam achando o estado final do jogo.
- **Diário, catálogo, temporada e detalhe: para sempre** (`retention = 'keep'`).
- O histórico gravado antes da dedupe é arrumado uma vez pelo `raw:compactar-historico` (classifica e junta as repetidas; idempotente).

**Tabelas de operação** (job `data-retention`, regras em `services/ingestor/src/ops/ops-retention.ts`)

| Tabela | Guarda | Detalhe |
|---|---|---|
| `ops.change_feed` | 7 dias (job `change-feed-prune`) | Mantém a última mudança de cada entidade e nunca apaga acima do menor cursor: `api.webhook_cursor` (sempre) e o piso do GapCursor do cache da demo (`demo_auth.cache_feed_cursor`) e do purge da API (`api.change_feed_cursor`), enquanto eles retomariam dali (24 h) |
| `ops.llm_usage` | 90 dias por chamada | Antes de apagar, cada dia vira linha em `ops.llm_usage_daily` (dia, dia de orçamento, faixa, agente, provedor, modelo, tier, desfecho), que fica para sempre |
| `ops.job_run` | 90 dias | A última execução e o último sucesso de cada job ficam sempre (métricas e alerta de job falhando) |
| `ops.quota_ledger` | 90 dias de cota | O Governor só lê o dia corrente |
| `ops.job_request` | 30 dias depois de encerrado | Pedidos de "rodar agora" e tarefas da fila ([contrato](../packages/db/README.md#fila-de-tarefas)). Pendente e em execução ficam, inclusive a tarefa de concessão vencida, que ainda vai ser retomada |
| `ops.normalize_failure` | 90 dias depois de resolvida | Pendente e poison ficam |
| `api.webhook_delivery` | entregue: 30 dias; `dead`: 90 dias | Pendente fica |
| `api.access_error_daily` | 30 dias (por `day`) | Erros de acesso por tenant, para o diagnóstico de chaves (#1007) |
| `game.participation_daily` | 90 dias (por `day`) | Participação da Gamificação; o teto do dia e o "já contou?" das varreduras olham no máximo 48 h, e o progresso fica em `achievement_progress` (#2090) |
| `game.moment_counted` | 90 dias (por `counted_at`) | Jogo já avaliado para Conquista de momento; a varredura olha 48 h para trás (#2090) |
| `game.audit_log` | 5 anos (por `created_at`) | Auditoria da Gamificação: como a regra pontuou e quem ganhou; prazo decidido pelo Wagner em 06/12/2026 (#2090) |
| `engage.shop_click` | 13 meses por clique | Antes de apagar, cada dia (UTC) vira linha em `engage.shop_click_daily` com o total por jogo, entidade, produto, loja, origem, cliente, widget, país e idioma; o relatório da Loja lê os dois (#2090) |

Ficam para sempre, de propósito: `core.event_state_log` (a API pública mostra o histórico de estados do jogo; cresce com o número de jogos, não com o tempo), `ops.runtime_setting_log`, `api.api_key_event` e `semantic.review_log` (auditoria), `enrich.wtw_run` (o `run_key` é a trava que impede rodar de novo a mesma janela) e `enrich.related_run` (uma linha por jogo e janela). `ops.quality_*` é podado pelo próprio job `data-quality`.

O tamanho do banco e das maiores tabelas sai em `galaxie_db_database_bytes` e `galaxie_db_table_bytes{table}`; os alertas `DiskFillingUp` (crítico: o disco acaba em menos de 3 dias no ritmo atual) e `DatabaseGrowingFast` (aviso: mais de 1 GiB em 24 h) olham a tendência.

## 2. `core` — modelo normalizado

### 2.1 Entidades comuns (multiesporte)

```mermaid
erDiagram
  SPORT ||--o{ COMPETITION : tem
  COUNTRY ||--o{ COMPETITION : sedia
  COMPETITION ||--o{ SEASON : possui
  SEASON ||--o{ STAGE : divide
  STAGE ||--o{ EVENT : agenda
  EVENT ||--o{ EVENT_PARTICIPANT : envolve
  PARTICIPANT ||--o{ EVENT_PARTICIPANT : participa
  EVENT ||--o{ EVENT_STATE_LOG : historico
  EVENT }o--|| VENUE : local
  PARTICIPANT }o--o| VENUE : casa
  PARTICIPANT ||--o{ ROSTER : elenco
  PERSON ||--o{ ROSTER : integra
  EVENT ||--o{ EVENT_INCIDENT : momentos
  EVENT ||--o{ PROVIDER_MAP : mapeia
  PARTICIPANT ||--o{ PROVIDER_MAP : mapeia
  COMPETITION ||--o{ PROVIDER_MAP : mapeia
```

| Tabela | Campos-chave | Observação |
|---|---|---|
| `core.sport` | `slug`, `name_i18n` | football, basketball, formula-1, volleyball, olympics… |
| `core.country` | `iso2`, `name_i18n`, `flag_asset_id`, `confederation`, `ioc_code` | Inclui "World" e confederações; `confederation`, `ioc_code` e os nomes pt-BR/es vêm de `config/geo/confederations.yaml` (`geo:seed`) |
| `core.competition` | `id`, `sport`, `country_iso2`, `type` (league/cup/tournament/multisport), `tier`, `live_priority`, `prestige` (0–10, importância) | Liga, copa, GP de F1, evento de MMA, Jogos Olímpicos |
| `core.season` | `competition_id`, `label` ("2026", "2026/27"), `start`, `end`, `current` | |
| `core.stage` | `season_id`, `kind` (regular, group, round_of_16, quarter, semi, final, race_weekend…), `name_i18n`, `order` | Agrupa o calendário por fase/rodada/fim de semana de corrida |
| `core.event` | `id` (UUID nosso), `sport`, `stage_id`, `starts_at`, `ends_at_expected`, `status`, `status_detail`, `status_source`, `clock`, `score` (jsonb), `venue_id`, `last_valid_at`, `is_stale`, `source_provider`, `goal_watch` (jsonb, memória interna da inferência de gol anulado: nunca sai em resposta, não entra no change feed nem em `updated_at`) | **Entidade canônica** — ver §3 |
| `core.participant` | `id`, `kind` (club, national_team, athlete, driver, constructor, fighter), `name`, `short_name`, `country_iso2`, `logo_asset_id` | Times, seleções e atletas individuais |
| `core.event_participant` | `event_id`, `participant_id`, `side` (home/away/lane/grid), `result` | Suporta 2 lados (futebol) ou N (F1, atletismo) |
| `core.person` | `id`, `name`, `birth_date`, `birth_place`, `birth_country`, `nationality`, `height_cm`, `weight_kg`, `photo_asset_id` | Jogadores, técnicos, pilotos, lutadores |
| `core.roster` | `participant_id`, `person_id`, `season_id`, `role`, `number`, `position` | Elenco por temporada; `season_id` nulo = elenco atual (único com `NULLS NOT DISTINCT`) |
| `core.person_season_stat` | PK `person_id`, `participant_id`, `season_id`; `appearances`, `lineups`, `minutes`, `rating`, `goals`, `assists`, `yellow_cards`, `red_cards`..., `stats` (JSONB) | Números da pessoa por time e temporada (`players?league&season`); `stats` guarda o bloco `statistics[]` inteiro |
| `core.team_season_stat` | PK `participant_id`, `season_id`; `played`, `won`, `drawn`, `lost`, `goals_for`, `goals_against`, `clean_sheets`, `failed_to_score`, `form`, `stats` (JSONB), `observed_at` | Estatísticas do time na temporada de competição (`teams/statistics`, #893) no nosso formato: casa e fora, gols por faixa de minuto e linhas, sequências, maiores placares, pênaltis, formações e cartões. Forma do mais recente ao mais antigo; coleta mais antiga que `observed_at` não sobrescreve |
| `core.person_transfer` | `person_id`, `date`, `type`, `from_participant_id`, `to_participant_id`, `from_name`, `to_name` | Transferências (`transfers?team`) |
| `core.person_trophy` | `person_id`, `league`, `country`, `season`, `place` | Títulos (`trophies?players`); `season` nulo é a linha-resumo do fornecedor |
| `core.person_sidelined` | `person_id`, `type`, `start_date`, `end_date` | Lesões e suspensões (`sidelined?players` e `sidelined?coachs`) |
| `core.venue` | `id`, `name`, `city`, `country_iso2`, `capacity`, `surface`, `image_asset_id`, `name_seen_at`, `curated` (jsonb), `provider_former_names` (jsonb) | Estádios, circuitos, arenas. `name` é o nome do fornecedor (o do jogo mais recente vence o bloco `venue` de `/teams`, que não tem data e fica para trás numa troca de naming rights; `name_seen_at` = início do jogo em que foi visto). `curated` = nome atual, cidade, apelidos e nomes anteriores da base semântica, gravado pela reconciliação do seed — **vence o fornecedor em toda a API** (`venueDisplay` em `@galaxie/db`). `provider_former_names` = nomes anteriores derivados dos jogos (`names:derive`, abaixo) |
| `core.participant.provider_former_names` | jsonb `[{ name, from, until }]` | Nomes anteriores do time derivados dos jogos do fornecedor (ex.: "Dinamo Moscow" → "Dynamo"); expostos em `former_names` do time |
| `core.event_incident` | `event_id`, `minute`, `extra`, `type` (goal, card, subst, var, period…), `participant_id`, `person_id`, `detail` | Timeline e "momentos-chave". `sequence` a partir de 100000: lance inferido pela Galaxie (gol anulado sem VAR na fonte, ver [07 §2](07-ia-tempo-real-e-enriquecimento.md)) |
| `core.standing` | `season_id`, `group`, `participant_id`, `rank`, `points`, `form`, `description`, `source` | Tabelas e grupos; `source = computed` quando calculada localmente ([docs/rules](rules/README.md)) |
| `core.provider_map` | `entity_type`, `entity_id`, `provider`, `provider_id`, `sport` | Liga nossos IDs aos IDs da api-sports e de outras fontes. No futebol, técnico é `person/coach:<id>` e jogador é `person/<id>`: a api-sports tem espaços de ids separados para os dois |
| `core.asset` | `id`, `kind` (team_logo, league_logo, flag, venue, player, coach…), `source_url`, `storage_key`, `sha256`, `width`, `height`, `fetched_at`, `palette` (jsonb `{ version, dominant, secondary, monochrome }`, só `team_logo` PNG) | Espelho de mídia; `palette` alimenta o `colors` do Team ([03 §7.2](03-ingestao-e-economia-de-chamadas.md#72-cores-dos-times-paleta-do-escudo)) |

### 2.2 Tabelas específicas por esporte

Cada esporte mantém tabelas fiéis à estrutura da api-sports para os dados ricos, ligadas ao `core.event`.

> **Implementado no futebol (issue #22):** `core.football_fixture` guarda o resumo (`fixture`/`league`/`teams`/`goals`/`score`) e, em `detail` (JSONB), as partes do detalhe recebidas (`events`, `lineups`, `statistics`, `players`), mescladas por chave — o ao vivo traz só `events` e não apaga as escalações. Escalações e estatísticas ficam no JSONB até alguma consulta precisar de índice; a timeline vai para `core.event_incident` e as pessoas citadas para `core.person`. Quem jogou e quem dirigiu cada partida também fica fora do JSON, em `player_pids`/`coach_pids` (IDs do fornecedor, mantidos por trigger a cada escrita do detalhe; as linhas antigas são preenchidas pelo job `fixture-people`): o perfil da pessoa filtra as partidas por eles antes de abrir o `detail`. As tabelas abaixo são o alvo para quando houver consulta que justifique.

| Esporte | Tabelas |
|---|---|
| Futebol (v3) | `football_fixture`, `football_fixture_statistics`, `football_lineup`, `football_player_stats`, `football_injury`, `football_transfer`, `football_trophy`, `football_sidelined` (palpites e odds: `core.event_prediction` e `core.event_odds`, §2.4) |
| Basquete / NBA | `basketball_game`, `basketball_game_team_stats`, `basketball_player_stats` |
| Fórmula 1 | `f1_race`, `f1_driver_ranking`, `f1_team_ranking`, `f1_pitstop`, `f1_circuit` |
| MMA | `mma_fight`, `mma_fighter_record` |
| Vôlei, handebol, hóquei, rúgbi, beisebol, AFL, NFL | `<sport>_game` + estatísticas disponíveis |

> **Implementado nos outros 11 esportes (issue #25):** um espelho **genérico** em vez de uma tabela por esporte — `core.sport_event_detail` (`event_id`, `sport`, `provider`, `provider_event_id`, `kind` = `game`/`race`/`fight`, `summary` JSONB com o item do fornecedor, `detail` JSONB com as partes vindas de endpoints auxiliares e `detail_fetched_at`). O placar com parciais vai para `core.event.score` (`periods`, `breakdown`) e os N participantes para `core.event_participant`. As tabelas por esporte acima continuam como alvo para quando uma consulta pedir índice. Detalhes em §3.5.

### 2.4 Palpites e odds por jogo

Do `/predictions?fixture=` e do `/odds?fixture=` (nos outros esportes `/odds?game=`) da api-sports, gravados pelo `afterFetch` do espelho diário (`upsertMarkets` em `@galaxie/core-writer`; reconstrução pelo raw: `normalize:markets`). O dado fica inteiro, mas na nossa organização: jogo, times e casas pelos nossos IDs (resolvidos pelo `provider_map`), percentuais e odds como números, mercados e seleções com chaves nossas. Resposta vazia não apaga o último estado; resposta mais velha que a gravada não sobrescreve (`observed_at`). Migration 0074.

| Tabela | Campos-chave | Observação |
|---|---|---|
| `core.event_prediction` | PK `event_id`; `winner_participant_id`, `win_or_draw`, `prob_home` / `prob_draw` / `prob_away` (0–100), `goals` (jsonb `{ total, home, away }` com `{ side: over\|under, line }`), `comparison` (jsonb, chaves `form`, `attack`, `defense`, `poisson`, `h2h`, `goals`, `total`, cada uma `{ home, away }` em 0–100), `recent_form` (jsonb, últimos 5 jogos de cada time), `advice` e `winner_comment` (texto livre do fornecedor, em inglês: guardado, não sai na API), `observed_at` | Um palpite por jogo; a busca mais nova substitui |
| `core.bookmaker` | `id`, `name`, `slug` (único) | Casas de apostas; o ID do fornecedor fica no `provider_map` (`entity_type = 'bookmaker'`, por esporte). Casa de outra API com o mesmo nome é a mesma casa |
| `core.event_odds` | PK `event_id`, `bookmaker_id`; `markets` (jsonb `[{ key, provider_bet: { id, name }, selections: [{ key, line, price }] }]`), `source_updated_at`, `observed_at` | Foto mais recente das odds pré-jogo de cada casa no jogo. `key` do mercado é nossa (`match_winner`, `double_chance`, `goals_over_under`...; `null` nos mercados sem chave nossa, guardados com o nome do fornecedor). A foto nova substitui a anterior e tira as casas que sumiram; o histórico fica no raw |

### 2.3 Derivados para leitura

Tabelas calculadas a partir do core por um job, para a API não fazer conta pesada na requisição. Não são fonte de nada:
apagadas, o job grava de novo e a API, enquanto isso, calcula na hora.

| Tabela | Campos-chave | Observação |
|---|---|---|
| `core.explore_summary` | PK `sport`, `market`; `data` (jsonb), `generated_at` | Resumo da home "Explorar" (`/v1/explore/summary`, #596), por esporte e mercado (país): `('*','*')` traz a versão do formato e a janela de 7 dias; `(esporte,'*')` os números do esporte (competições, participantes, próximos, ao vivo, ids das competições em destaque); `('*',país)` liga principal e ids dos clubes em destaque; `(esporte,país)` próximos e ao vivo do país naquele esporte, o jogo de maior relevância no mercado (id, início, relevância com os códigos e pontos dos motivos, desempates) e os anunciados — só os pares com algum jogo. Sem idioma, tenant nem imagens: a API aplica o recorte de esportes do plano somando os esportes do plano e junta nomes, logos e eventos por id. O job `explore-summary` do ingestor (`@galaxie/explore`) reescreve tudo numa transação, com o mesmo `generated_at`, no minuto seguinte a uma mudança de jogo no change feed (status, importância, anunciado) e a cada 10 min. Mais de 30 min sem recálculo: a API segue servindo o resumo velho (aviso no log, alerta `ExploreSummaryStale`) e só volta à conta na requisição acima de 24 h ou sem resumo. Dezenas de linhas, sem retenção |

## 3. `core.event` — a entidade canônica

| Campo | Tipo | Descrição |
|---|---|---|
| `id` | uuid | ID estável nosso, independente de fornecedor e de canal |
| `sport` | text | |
| `competition_id`, `season_id`, `stage_id` | uuid | Contexto competitivo |
| `starts_at` | timestamptz | Horário oficial (UTC) |
| `ends_at_expected` | timestamptz | Fim previsto (por esporte: futebol +115 min, etc.) — base para o *fallback* temporal |
| `status` | enum | `scheduled`, `starting`, `live`, `break`, `finished`, `postponed`, `cancelled`, `suspended`, `abandoned` |
| `status_detail` | text | Código original do fornecedor (`1H`, `HT`, `2H`, `ET`, `P`, `FT`, `AET`, `PEN`, `PST`…) |
| `clock` | jsonb | `{ "minute": 67, "extra": null, "period": "2H" }` |
| `score` | jsonb | `{ "home": 1, "away": 0, "halftime": {...}, "extratime": null, "penalty": null, "aggregate": {"home": 3, "away": 1} }` |
| `last_valid_at` | timestamptz | Instante da última observação válida aplicada (o `fetched_at` do raw, não o relógio do processamento) |
| `is_stale` | bool | `true` quando servimos *last-known-good* (fonte falhou ou estado inferido pelo horário) |
| `status_source` | text | `provider` (o fornecedor confirmou) ou `temporal` (inferido pelo horário) |
| `source_provider` | text null | Provedor dono do estado atual — base da precedência entre provedores ([03 §8](03-ingestao-e-economia-de-chamadas.md)) |
| `importance` | int | Score 0–100 calculado (§3.3) |
| `importance_breakdown` | jsonb null | Componentes do score: `{ tier, phase, derby, decisive, prestige, leg, flags, stake_flags }` (§3.3) |
| `derby_id` | uuid null | Preenchido quando o confronto é um clássico da base semântica |

### 3.1 Máquina de estados e *last-known-good*

```mermaid
stateDiagram-v2
  [*] --> scheduled
  scheduled --> starting: T-10 min (temporal)
  starting --> live: fornecedor confirma início
  scheduled --> postponed
  scheduled --> cancelled
  live --> break: intervalo
  break --> live
  live --> finished: fornecedor confirma fim
  live --> suspended
  suspended --> live
  live --> finished: fallback temporal (ends_at_expected atingido e fonte indisponível)
  finished --> live: correção da fonte (prorrogação, pênaltis, atraso)
  finished --> [*]
```

Regras:

1. Se o fornecedor retornar erro (4xx/5xx), payload vazio ou nada novo, o evento **mantém o último estado válido** e `is_stale = true`.
2. Enquanto a fonte estiver indisponível, o ciclo temporal continua (`scheduled → starting → live`) pelo horário previsto.
3. Atingido `ends_at_expected` sem fonte, o evento pode ir a `finished` como *fallback*.
4. Quando a fonte normalizar, o estado válido **corrige** o card — inclusive `finished → live` (prorrogação, pênaltis, atraso, bandeira vermelha na F1).

Implementação (issue #26): lógica pura em `@galaxie/providers` (`initialState`, `applyObservation`, `tick`), persistida pelo ingestor (`upsertBatch`, `applyProviderFailure`, `advanceEventClock` — CLI `pnpm --filter @galaxie/ingestor events:clock`). Detalhes que o diagrama não mostra:

- **`starting` é nosso**: nenhum fornecedor tem esse estado. `NS`/`TBD` viram `scheduled` antes de T-10 e `starting` a partir de T-10 (avaliado no instante da observação). Com `NS` **fresco** depois do apito, o evento fica em `starting` (atraso no início).
- **Dado fresco** = última observação válida há no máximo 10 min e `is_stale = false`. Sem dado fresco, `starting → live` acontece no apito e `live`/`break → finished` em `ends_at_expected` (`reason = temporal_fallback`, `status_source = temporal`, `is_stale = true`).
- **Só observações mais novas contam**: uma observação com instante ≤ `last_valid_at` é descartada (`out_of_order`). Reprocessar o raw nunca desfaz o que veio depois — inclusive a inferência temporal.
- **Card nunca regride a estado inválido**: um evento que o **fornecedor** já deu como iniciado ou encerrado (`live`, `break`, `suspended`, `finished`) não volta ao pré-jogo sem mudança de `starts_at` (remarcação). Um estado inferido pelo horário pode ser corrigido para qualquer estado pela fonte.
- **Código desconhecido** é descartado (`unknown_status`); na criação, o evento entra pelo horário.
- **`ends_at_expected`** = início (o real, `fixture.periods.first`, se posterior ao oficial) + duração do esporte: futebol 115 min (+45 com prorrogação/pênaltis), basquete/NBA 135 (+20 na prorrogação), vôlei 120, handebol 105 (+25), hóquei 150 (+30), rúgbi 110 (+25), AFL 165 (+15), futebol americano 210 (+20), beisebol 180 (+40 com entradas extras) e F1 120 (a corrida; treinos 60, Q1/Q2/Q3 25 cada, sprint 60, sprint shootout 20 por parte). No MMA a duração é do **card**: cada luta termina com o bloco do card em que está (nº de lutas do bloco × 30 min, +15 se for o card principal). Demais 180.
- **`core.event_state_log.reason`**: `provider`, `temporal` (scheduled → starting), `temporal_fallback`, `correction` (finished → live ou estado inferido desfeito), `editorial`. O `occurred_at` das transições temporais é o instante-limite (T-10, apito, fim previsto), não o da execução.

Mapeamento dos códigos da api-sports football (`status.short`):

| Código | Estado | Código | Estado |
|---|---|---|---|
| `TBD`, `NS` | `scheduled`/`starting` (pelo horário) | `SUSP`, `INT` | `suspended` |
| `1H`, `2H`, `ET`, `P`, `LIVE` | `live` | `FT`, `AET`, `PEN`, `AWD`, `WO` | `finished` |
| `HT`, `BT` | `break` | `PST` / `CANC` / `ABD` | `postponed` / `cancelled` / `abandoned` |

### 3.2 Momentum temporal (calculado, não armazenado)

| Valor | Regra |
|---|---|
| `D-3+` | ≥ 3 dias civis para o início |
| `D-2`, `D-1` | 2 dias civis / véspera |
| `today` | mesmo dia civil e mais de 60 min para o início |
| `T-60`, `T-30`, `T-10` | 30–60, 10–30 e 0–10 min para o início |
| `starting` | horário oficial já passou e o fornecedor ainda não confirmou o início |
| `live` | em andamento (inclui intervalo e interrupção) |

Os dias são contados no **fuso IANA do cliente** (`America/Sao_Paulo`, `Europe/Madrid`…; fuso inválido cai em UTC); os minutos valem para qualquer fuso e têm precedência sobre os dias (23:30 de um jogo às 00:15 é `T-60`, não `D-1`). Eventos encerrados, adiados, cancelados ou abandonados não têm momentum. Função pura `momentum(event, now, tz)` em `@galaxie/providers` (issue #27).

O *momentum esportivo* (o que está em jogo) é independente: ver `competition_context` em [06](06-semantica-e-conteudo.md).

### 3.3 Importância

`importance = tier + fase + clássico × intensidade + decisão + prestígio`, limitado a 0–100 (função pura `importance()` em `@galaxie/providers`; o ingestor grava o resultado em `core.event.importance` e os componentes em `core.event.importance_breakdown`). Regras completas, sinais de decisão e a relevância por mercado em [06 §3.1–3.2](06-semantica-e-conteudo.md#31-importância-score-global):

| Componente | Pontos |
|---|---|
| Tier da competição | 1 → 40 · 2 → 25 · 3 → 10 · desconhecido → 5 |
| Fase (`core.stage.kind`) | final 30 · semi 22 · quartas 16 · oitavas 12 · playoff 10 · 3º lugar, 16 avos, rebaixamento 8 · grupos, fase de liga, fase eliminatória 6 · 32 avos 5 · pontos corridos 4 (+ até 6 na reta final) · 64 avos, outra 3 · preliminar 2 · amistoso 0 |
| Clássico | 6 × intensidade (1–5) da base semântica — `DerbyLookup`; padrão no upsert: `createDerbyLookup` de `@galaxie/knowledge` (pares de `semantic.derby` já semeados, uma consulta por lote) |
| Jogo de ida (ida e volta) | pontos da fase × 0,75 |
| Decisão | título 15 · rebaixamento 10 · eliminação 8 · vaga 6 (soma limitada a 20): mata-mata pela perna/final no upsert; tabela pelo motor de regras no recálculo |
| Prestígio | 0–10 de `core.competition.prestige` (campo `prestige` do catálogo `config/competitions`) |

Todo upsert de evento (normalização do raw, `afterFetch` dos jobs, ao vivo) consulta a base semântica do banco: o evento já é gravado com `derby_id` e a intensidade na importância. Com `derbyLookup: false` (busca desligada), o clássico e a importância já calculados são preservados. O upsert preserva os sinais da tabela (`stake_flags`) já gravados. `pnpm --filter @galaxie/ingestor events:importance [--esporte football] [--desde AAAA-MM-DD] [--ate AAAA-MM-DD] [--proximos-dias N] [--horizonte N] [--sem-catalogo] [--plan]` aplica o `prestige` do catálogo, recalcula `derby_id` (`assignEventDerbies`), os sinais da tabela dos jogos em aberto no horizonte (padrão 7 dias) e a importância com a mesma fórmula, só nas linhas que mudaram, e purga o cache desses eventos pelo change feed (tópico interno `event.importance_recomputed`). O scheduler roda o job `events-importance` de hora em hora para os próximos 7 dias.

### 3.4 Normalização raw → core (futebol, issue #22)

`pnpm --filter @galaxie/ingestor normalize:football [--tudo] [--relogio]` lê, para cada `request_hash`, a resposta **mais recente bem-sucedida** (HTTP 2xx e `errors` vazio) de `raw.api_response` — `fixtures` (temporada, dia, ao vivo, detalhe), `fixtures/headtohead`, `teams`, `players/squads`, `coachs`, `players`, `standings` — normaliza para o lote neutro de `@galaxie/providers` e grava no core numa transação por resposta. Zero chamadas ao fornecedor. Sem `--tudo`, processa só o que entrou depois do cursor em `ops.sync_cursor`; cada execução fica em `ops.job_run`. Resposta que falha segura o cursor (é tentada de novo na próxima execução) e fica em `ops.normalize_failure` com o erro e as tentativas; na 3ª falha seguida vira **poison** (`poisoned_at`, log `warn`) e o cursor segue sem ela, para um erro determinístico não fazer todo normalize reprocessar tudo acima dele. A poison é tentada de novo sozinha pelo incremental uma vez por dia (24 h depois da última falha), e `--reprocessar-falhas` tenta na hora todas as pendentes (depois da correção); quando passam, ou quando a requisição já tem resposta mais nova no raw, ficam com `resolved_at`. Falha resolvida que volta a falhar recomeça a contagem do zero (uma falha transitória isolada não vira poison).

- **IDs estáveis**: toda entidade é achada por `core.provider_map (provider, sport, entity_type, provider_id)`; IDs novos são UUID v7 gerados no processo.
- **Idempotência**: reprocessar o raw inteiro gera o mesmo estado, inclusive `updated_at` — cada upsert só toca a linha quando algum valor muda.
- **Coalesce**: `null` do fornecedor não apaga valor conhecido. Entidades citadas só como **referência** (time numa partida, jogador numa escalação ou no elenco, estádio da partida) apenas preenchem lacunas; o endpoint próprio (`teams`, `players`, `coachs`) é quem sobrescreve.
- **Competição/temporada/fase**: competições e temporadas ausentes do catálogo são criadas (tier 3; o bootstrap do catálogo continua dono de tier e slug). `league.round` vira `core.stage` (`kind`, nome pt-BR/es/en e ordem: "Regular Season - 12" → `regular`, "Rodada 12").
- **Timeline**: `event_incident.sequence` é a posição no array `events` do fornecedor; itens que somem do array saem. Vale a timeline do detalhe mais recente, mesmo que uma lista de partidas mais nova já tenha atualizado o estado.
- **Elenco atual** (`players/squads`, `coachs`): `season_id` nulo, único por participante/pessoa/papel (`NULLS NOT DISTINCT`); a resposta é uma fotografia — quem não está nela sai do elenco atual.
- **Classificação**: `standings` → `core.standing` com `source = 'provider'`.
- **Tipo do participante**: times vindos de partidas entram como `club` e não sobrescrevem `national_team` informado por `teams`.

### 3.4.1 Jogo provisório (anunciado, ainda sem o fornecedor)

A api-sports só publica uma partida quando o registro oficial dela fecha, às vezes dias depois do anúncio (a final da Libertadores 2026 foi anunciada para 28/11 no Centenário antes de existir no fornecedor). O **jogo provisório** cobre esse intervalo:

- **Curadoria versionada**: `config/fixtures/provisional.yaml` (schema zod em `services/ingestor/src/provisional/config.ts`, testado contra o arquivo do repositório): competição, temporada, fase **com o rótulo que o fornecedor vai usar** (`Final`), mandante e visitante pelo ID da api-sports (ou `winner_of` um confronto, resolvido pelos jogos encerrados), data, horário opcional, fuso, estádio, quem anunciou, fontes e `status` (`announced` | `cancelled`).
- **Gravação**: `pnpm --filter @galaxie/ingestor provisional:sync [--plan] [--chave …]` cria ou atualiza o `core.event` (idempotente, sem chamadas ao fornecedor) com `is_provisional = true`, `provisional` (jsonb: chave, quem anunciou, `timeConfirmed`, fontes, observação), `source_provider = 'galaxie-curated'` e **nenhum `provider_map`**. Sem horário, `starts_at` guarda o meio-dia no fuso do local (mesmo dia em todas as Américas) e `status_detail = 'TBD'`. A temporada passa a terminar no mínimo na data do jogo (o catálogo do fornecedor não a encolhe enquanto houver provisório aberto). Clássico e importância saem pelo mesmo recálculo do `events:importance`. Jogo que o fornecedor já publicou não vira provisório.
- **Junção**: na normalização (`upsertEvents`), um jogo do fornecedor ainda sem evento procura o provisório da **mesma competição e temporada**, com os **mesmos participantes** (qualquer mando) e data a **até 2 dias** (`matchProvisional`). O jogo oficial assume o evento: mesmo `event.id` (URLs, onde assistir, contexto e relevância ficam), ganha o `provider_map`, `is_provisional` vira `false` e `provisional` ganha `mergedAt`/`mergedProvider`/`mergedProviderEventId`. O casamento entre provedores (±3 h) ignora provisórios. Vale para qualquer caminho de carga (sync diário, bootstrap, raw importado de snapshot), porque todos passam por `upsertBatch`.

### 3.5 Normalização raw → core dos demais esportes (issues #25 e #16)

`pnpm --filter @galaxie/ingestor normalize:sports [--esporte basketball ...] [--tudo] [--relogio] [--detalhe]` faz o mesmo que o futebol (§3.4) para as 11 outras APIs, com um job e um cursor por esporte (`ops.job_run` `normalize:<esporte>`, `ops.sync_cursor` `normalize:core`/`<esporte>`). Normalizadores puros em `@galaxie/providers` (`api-sports/sports/*`), mesmo upsert idempotente do futebol.

| API | Endpoints normalizados | Vira no core |
|---|---|---|
| Basquete, beisebol, handebol, hóquei, rúgbi, vôlei, AFL, NFL | `games`, `games/h2h`, `standings`, `teams` | evento com mandante/visitante (`home`/`away`), placar total + parciais em `score.periods` (`q1`…`q4`/`ot`; `i1`…`i9`/`extra`; `p1`…`p3`/`ot`/`so`; `h1`/`h2`/`ot`/`ot2`; `s1`…`s5`) e `score.breakdown` (AFL goals/behinds, beisebol hits/errors); `week`/`round`/`stage` → `core.stage`; tabela → `core.standing` |
| NBA v2 | `games`, `standings`, `teams` | idem, com `visitors` → `away`, `linescore` → `q1`…/`ot1`…, `stage` numérico (1 pré-temporada, 2 regular, 3+ playoffs — a confirmar) e tabela por conferência |
| F1 | `races`, `rankings/races`, `rankings/startinggrid`, `rankings/drivers`, `rankings/teams` | cada **sessão** (treinos, Q1–Q3, sprint shootout, sprint, corrida) vira evento; o **GP** vira `core.stage` `race_weekend` (`grand-prix-<id>`) da temporada da competição sintética `world-championship`; o circuito é o `venue`; resultado e grid entram como **N participantes** `grid` (posição final em `position`; `result` com posição, tempo, voltas, grid, pits, gap, equipe e tempo de classificação); rankings → duas tabelas (`drivers`, `constructors`) |
| MMA | `fights`, `fights/results` | cada luta vira evento na competição sintética `all-fights`, com os cantos `corner_red` (= `first`) e `corner_blue` (= `second`, na ordem do fornecedor) e `result.winner`; a **categoria de peso** vira `core.stage` (`category-<nome>`, nome traduzido: "Peso-galo", "Peso pluma"…); o card (`slug`, `is_main`) fica no espelho; `fights/results` soma método, round e tempo em `detail.result` |

- **Complementos** (`rankings/races`, `rankings/startinggrid`, `fights/results`) não descrevem o estado do evento: não passam pela máquina de estados, só **mesclam** participantes (`result` somado, `position` nula não apaga a conhecida, nada é removido) e detalhe. O runner os processa depois das listas que criam os eventos.
- **IDs**: pilotos usam o prefixo `driver-<id>` em `core.provider_map` (os IDs de piloto e de equipe da F1 colidem); equipes, circuitos e competições sintéticas usam os mesmos IDs do catálogo (`bootstrap:sports`).
- **Logos**: só URLs de `media.api-sports.io` viram `core.asset` (a NBA v2 aponta para a Wikimedia). Pilotos e lutadores usam os tipos de asset `driver` e `fighter`.
- **Classificação sem pontos** (basquete, beisebol, NBA, NFL): `points` = vitórias; o hóquei soma vitórias/derrotas na prorrogação; pontos fracionados da F1 são arredondados (o valor exato fica no raw). Com mais de uma fase na mesma resposta, o grupo vira `"<fase> · <grupo>"`.

Mapeamento de status por esporte (`status.short`; sem código curto, vale o texto `status.long`):

| Esporte | Pré-jogo (`scheduled`/`starting`) | `live` | `break` | `finished` | Outros |
|---|---|---|---|---|---|
| Basquete | `NS` | `Q1`–`Q4`, `OT` | `HT`, `BT` | `FT`, `AOT`, `AWD` | `POST` adiado · `CANC` cancelado · `SUSP` suspenso · `ABD` abandonado |
| Beisebol | `NS` | `IN1`…`IN9` (e extras `IN10`+) | — | `FT` | `POST` · `CANC` · `INTR` suspenso · `ABD` |
| Hóquei | `NS` | `P1`–`P3`, `OT`, `PT` (shootout) | `BT` | `FT`, `AOT`, `AP` | `POST` · `CANC` · `INTR` · `ABD` · `AW` (decidido) |
| Handebol / rúgbi | `NS` | `1H`, `2H`, `ET`, `PT` | `HT`, `BT` | `FT`, `AET`, `AP`, `AW` | `POST` · `CANC` · `INTR` · `ABD` |
| Vôlei | `NS` | `S1`–`S5` | — | `FT`, `AW` | `POST` · `CANC` · `INTR` · `ABD` |
| AFL | `NS` | `Q1`–`Q4`, `ET` | `QT`, `HT`, `BT` | `FT`, `AET`, `AW` | `POST` · `CANC` · `INTR` · `ABD` |
| NFL/NCAA | `NS` | `Q1`–`Q4`, `OT` | `HT` | `FT`, `AOT`, texto `Final/OT` (sem código curto) | `PST`/`POST` · `CANC` · `SUSP`/`INTR` · `ABD` |
| NBA v2 | `short` 1 / `Scheduled` | `short` 2 / `In Play` | `In Play` com `halftime` ou `endOfPeriod` | `short` 3 / `Finished` | `Postponed` · `Canceled` |
| F1 (texto) | `Scheduled` | `Live` | — | `Completed` | `Postponed` · `Cancelled` |
| MMA | `NS`, `IN` (apresentação), `PF` (pré-luta), `WO` (walkout — no MMA não é W.O.) | `LIVE` | `EOR` (fim de round) | `FT` | `PST`/`POST` · `CANC` |

Códigos observados nas respostas capturadas: basquete `FT`/`AOT`/`CANC`; beisebol `FT`/`POST`/`ABD`/`CANC`; hóquei `FT`/`AOT`/`AP`/`CANC`; rúgbi `FT`/`AET`; vôlei `FT`/`CANC`; AFL `FT`/`CANC`; NFL `FT`/`NS`/`Final/OT`; MMA `FT`/`CANC`/`PF`/`NS`; F1 `Completed`; NBA `Scheduled`. Os demais vêm das specs oficiais ou do padrão da plataforma — código desconhecido é descartado (`unknown_status`) e o evento segue pelo horário.

## 4. `semantic` — base de conhecimento

Carregada a partir de [`data/knowledge`](../data/knowledge/SCHEMA.md) por `pnpm db:seed:semantic`. Desde a issue #44 a base tem pastas por esporte (`football/`, `basketball/`, `volleyball/`, `formula-1/`…): os perfis de outros esportes entram em `semantic.team_profile` com `kind` do arquivo (`club`, `driver`, `constructor`…), mas ainda **sem** vínculo com `core.participant` (o vínculo por `api_sports.team_id` e o `resolve:ids` são só do futebol).

| Tabela | Conteúdo |
|---|---|
| `semantic.team_profile` | Por `participant_id`: nomes, apelidos, mascote, demônimo da torcida, gritos, estádio e apelidos, fatos de identidade, `review_status`; `text_locale` (idioma dos textos livres) e `texts` (traduções de `data/knowledge/i18n`, [docs/06 §3.3](06-semantica-e-conteudo.md#33-textos-livres-por-idioma)) |
| `semantic.derby` | Clássicos: nome, aliases, labels por locale, escopo, intensidade (1–5), primeiro jogo, origem, curiosidades, `text_locale` e `texts` (traduções de origem e curiosidades) |
| `semantic.derby_team` | Times de cada clássico |
| `semantic.competition_profile` | Apelidos de competições ("Glória Eterna", "Orelhuda"…) |
| `semantic.copy_template` | Biblioteca de microcopy por `locale × sport × copy_intent × tone_intensity × confidence` |
| `semantic.source` | Fontes de cada fato (URL, data de consulta) |

## 5. `enrich` — saídas de IA e fontes externas

```sql
create table enrich.broadcast_option (
  id               uuid primary key,
  event_id         uuid not null references core.event(id),
  country_iso2     text not null,
  region           text,                     -- ex.: praça/afiliada regional
  provider_name    text not null,            -- nome da emissora/plataforma
  channel_name     text,
  medium           text not null,            -- free_tv | pay_tv | streaming_svod | streaming_free | youtube | official_app | radio
  access_model     text not null,            -- free | subscription | ppv | unknown
  url              text,
  language         text,
  status           text not null,            -- confirmed | probable | omitted | retracted
  confidence       numeric(3,2) not null,    -- 0.00–1.00
  evidence         jsonb not null,           -- [{url, excerpt(≤200 chars), fetched_at, publisher}]
  first_seen_at    timestamptz not null,
  last_verified_at timestamptz not null,
  produced_by      text not null,            -- agent:wtw@v3 | editorial:<user> | feed:<name>
  superseded_by    uuid
);

-- Implementado (migration 0006): broadcast_option ganhou broadcaster_id (id do dicionário),
-- source_kind, conflict, flags[], run_id, created_at (criação da versão) e superseded_at.
-- Versão vigente = superseded_by is null (remoção = versão 'retracted'). Tabelas novas:
--   enrich.wtw_run              execuções do agente por (evento, país, janela), run_key único
--   enrich.broadcast_correction trilha de correções editoriais (add/correct/remove/rerun)
--   enrich.broadcast_audit      fila de auditoria amostral (veredito humano)
--   ops.llm_usage               ledger de uso de LLM (orçamento diário de tokens de todos os agentes)
-- Migration 0015 (onde assistir por rodada):
--   enrich.broadcaster          biblioteca de emissoras (id do dicionário, tipo, países, canais, site,
--                               logo → core.asset kind broadcaster_logo, origem e licença do logo;
--                               migration 0022: logo_dark_asset_id e channel_logos — versão escura
--                               e logos dos canais, do acervo oficial de logos)
--   enrich.broadcast_rights     direitos pesquisados por competição × temporada × país (versionado;
--                               a tabela curada config/broadcast-rights sempre vence)
--   enrich.wtw_research         chamadas multi-mercado (direitos por temporada e alocação por rodada),
--                               com custo rateado por mercado (teto WTW_DAILY_USD_PER_MARKET)
-- Migration 0040 (canal do jogo):
--   enrich.match_channel        canal confirmado de cada jogo × país × emissora (detentor da biblioteca),
--                               com a melhor fonte (url, publisher, trecho, official|press, data), as
--                               evidências, a fase (pre|post), o momento (weekly, retry-3d, retry-1d,
--                               post, import; T-5d, T-48h e T-6h nas linhas antigas),
--                               a pesquisa (wtw_research kind channel), first_confirmed_at, confirmed_at,
--                               post_confirmed_at e a retirada (retracted_at/reason). Único por
--                               (event_id, country_code, broadcaster_id). Gravado só pelo validador.
-- Detalhes: docs/07 §2.2.1, §2.2.4 e §3.1.

create table enrich.event_context (
  event_id     uuid not null references core.event(id),
  locale       text not null,
  kind         text not null,               -- preview | scenario | recap | key_facts
  content      jsonb not null,              -- texto + fatos estruturados (ex.: "precisa empatar")
  sources      jsonb not null,
  model        text not null,
  confidence   numeric(3,2),
  review_status text not null default 'auto', -- auto | reviewed | rejected
  created_at   timestamptz not null default now(),
  primary key (event_id, locale, kind, created_at)
);
```

Conteúdo relacionado (migration 0014, [12 §6](12-conteudo-relacionado.md#6-modelo-de-dados-enrich)): `enrich.related_content` — um vídeo por evento × plataforma, só metadados e link/embed oficial, classificado por `content_type` (enum `enrich.related_content_type`) , `format` (`short` | `long`) e `aspect_ratio` (`16:9` | `9:16` | `4:3` | `1:1`), versionado como o onde assistir (`superseded_by`; status `published` | `pending` | `rejected` | `retracted` | `expired`) — e `enrich.related_run`, as execuções do agente com o ledger de cota do YouTube por dia do Pacífico (`quota_day`, `quota_units`).

## 6. `ops` — operação e cota

| Tabela | Uso |
|---|---|
| `ops.quota_ledger` | Uma linha por chamada ao fornecedor: `api`, `day_utc`, `priority` (BOOTSTRAP/DAILY/LIVE/ADHOC), `job_id`, `remaining_after` |
| `ops.quota_budget` | Orçamento planejado por `api × dia × prioridade` |
| `ops.sync_cursor` | Marca d'água por `(sport, endpoint, chave)` — ex.: último `fixtures?league=71&season=2026` sincronizado |
| `ops.job_run` | Execuções de jobs, duração, chamadas gastas, erros |
| `ops.normalize_failure` | Respostas do raw que a normalização não levou ao core: tentativas, último erro, `poisoned_at` (o cursor seguiu sem ela) e `resolved_at` (§3.4) |
| `ops.change_feed` | Mudanças publicadas (para SSE/webhooks e purge de cache/CDN) — gravadas por triggers (`core.event`, `core.event_incident`, `enrich.broadcast_option`, `enrich.event_context`) ou por `publishChange()`; ambos usam `ops.publish_change()`, que deduplica por transação e faz `pg_notify('ops_change_feed', id)` (docs/05 §5) |

## 6.1 `api` — tenants, chaves e a antiga fila do espelho

| Tabela | Uso |
|---|---|
| `api.tenant` | Cliente da API: `slug`, `plan`, `modules[]`, `markets[]` (vazio = todos), `sports[]` (vazio = todos), `rate_limit_per_minute`, `state` e `state_since` (máquina de estados da F3: `draft`, `pending_review`, `rejected`, `trial`, `trial_expired`, `active`, `past_due`, `suspended`, `cancelled`; só `transitionTenantState` de `@galaxie/billing` escreve), `status` (espelho: `suspended` só quando `state = 'suspended'`, até o PR `contrair`), `trial_ends_at` (prazo do estado `trial`) |
| `api.api_key` | Chaves do tenant: `prefix` (único, em claro), `secret_hash` (scrypt com sal), `scopes[]` (restringe módulos), `expires_at`, `revoked_at`, `last_used_at` |
| `api.backfill_request` | Combinações pedidas ao `/mirror` sem raw: `sport`, `endpoint`, `params`, `request_hash` (único), `priority` ADHOC, `status`, `hits`. Sem consumidor e sem gravação desde #2003 (a tabela fica para um `contrair`) |
| `api.webhook_endpoint` | Webhook de um tenant: `url`, `secret` (HMAC-SHA256), `topics[]` (vazio = todos do plano), `filters` (`events`/`competitions`/`sports`), `active` (docs/05 §5.2) |
| `api.webhook_delivery` | Uma entrega por (endpoint, mudança do change feed), única: `payload` congelado, `status` (`pending`/`delivered`/`dead` = DLQ), `attempts`, `next_retry_at`, `response_code`, `last_error` |
| `api.webhook_cursor` | Marca d'água do enfileirador de webhooks sobre `ops.change_feed` |

Regras de autenticação, planos e rate limit: [05 §1.1](05-api-publica.md#11-implementação-schema-api).

## 6.2 `billing` — organização e domínio (plataforma comercial, F2)

O schema `billing` nasceu na F1 (#1137) com o catálogo (`billing.catalog_version`, `billing.price`, `billing.tenant_override`; a estrutura do catálogo mora em `config/catalog/`, o preço é dado). A F2 (#1136, migration 0178) põe a organização acima da marca: quem assina e paga é a organização; a marca (`api.tenant`) tem plano, módulos, mercados e chaves.

| Tabela | Uso |
|---|---|
| `billing.organization` | Quem assina e paga: `slug` (único), `name`, `country` (ISO2), `currency` (`usd`/`brl`), `billing_entity` (`llc`/`ltda`), `capacity_tier` (C1–C4, padrão C1; a faixa é da organização e o pico é medido por marca), `locale`, `timezone`, dados de fatura (`legal_name`, `tax_id`, `billing_email`, `billing_address`), aceite dos termos (`terms_version`, `terms_accepted_at`, `terms_accepted_by`, `terms_accepted_ip`), `review_status` (`none`/`pending`/`approved`/`rejected`: e-mail grátis cai em revisão manual), `stripe_customer_id`, `is_galaxie` (cliente zero), `created_by` |
| `billing.organization_member` | Cargos que valem na organização inteira: `user_id` (usuário do console), `role` (`owner`/`billing`), `invited_by`, `invited_at`, `expires_at` (validade do convite), `accepted_at` (null = pendente); única por (organização, usuário) |
| `billing.domain` | Domínio de uma marca comprovado por TXT: `tenant_id`, `host` (minúsculas), `txt_token` (gerado, único), `verified_at`, `last_checked_at`, `last_error`; único por (marca, host) e um host comprovado pertence a uma marca só |
| `billing.staff_action` | Toda ação da equipe Galaxie sobre um `tenant_id` ou uma `organization_id` (pelo menos um): `actor`, `action`, `reason` (mínimo 5 caracteres), `payload`; só cresce, como `cosmos.staff_action` |
| `billing.tenant_state_event` | Histórico da máquina de estados do tenant (F3, migration 0185): `tenant_id`, `from_state` (null na criação), `to_state`, `cause` (`signup`, `provision`, `review`, `payment`, `clock`, `admin`, `request`, `migration`), `reason`, `actor`, `payload`; uma linha por transição, só cresce ([runbook](runbooks/ciclo-de-vida-do-tenant.md)) |
| `billing.module_trial` | Teste de um módulo ligado pela loja (F3, migration 0186): `organization_id`, `tenant_id`, `module`, `started_at`, `ends_at`, `started_by`; único por (organização, módulo): uma vez por módulo e organização. Os direitos do teste são `tenant_override` (`module_grant` e `tier` com o mínimo da faixa, `valid_until = ends_at`, `reason = 'module_trial'`) ([runbook](runbooks/ciclo-de-vida-do-tenant.md#o-teste-por-módulo-pela-loja)) |
| `billing.tenant_notification` | Registro de cada e-mail do ciclo de vida (F3, migration 0187): `tenant_id`, `kind` (`welcome`, `trial_reminder`, `trial_expired`, `module_trial_ending`, `suspended`, `cancelled`), `ref` (dia do lembrete, módulo, `state_since` ou vazio), `sent_at` (null = registrado sem entrega), `recipients[]`; único por (tenant, kind, ref): a linha é gravada antes do envio e é a idempotência ([runbook](runbooks/ciclo-de-vida-do-tenant.md#os-e-mails-do-ciclo-de-vida)) |

Na marca: `api.tenant.organization_id` (FK para a organização; nula só até a migration de dados, obrigatória num PR `contrair` futuro) e `api.tenant_member.invite_expires_at` (validade do convite, 7 dias; vencido não entra). Os cargos `developer` e `billing` entraram em `api.tenant_member` na migration 0177; a matriz de permissões deles (lista fixa, fora da Escada) está em `packages/engage/src/roles.ts`. A faixa de capacidade que vale é a da organização (`coalesce(organization.capacity_tier, tenant.capacity_tier)` em `@galaxie/billing`); o console e a tela Usuários e cargos estão descritos no [09 §2.4](09-app-demonstracao.md#24-painel-do-cliente-e-galaxie-sports-builder). A migration de dados da 0178 cria uma organização por marca existente (país pelo primeiro mercado, senão BR; moeda e entidade pela ficha do país; faixa da marca ou C1) e promove cada Dono de marca a Dono da organização; rodar de novo não cria nada a mais.

## 7. Convenções

- IDs próprios em **UUID v7**; IDs do fornecedor apenas em `provider_map` e nas tabelas espelho.
- Datas em UTC (`timestamptz`); conversão de fuso na API conforme `tz` do cliente.
- Textos multilíngues em `jsonb` (`{"pt-BR": "...", "es-AR": "..."}`), com *fallback* `es-AR → es` e `pt-BR`.
- Toda tabela de `enrich` e `semantic` tem `review_status` e fonte.

## Nomes de estádios e times (curadoria × fornecedor)

A api-sports não tem campo de nome anterior; cada partida guarda o nome do estádio e dos times como estavam no dia. Três camadas, da mais forte para a mais fraca:

1. **Curadoria** (`data/knowledge`, `stadium` do time: `name`, `nicknames`, `former_names: [{ name, until }]`, `api_sports_venue_id`). O seed (`pnpm db:seed:semantic`) liga cada estádio às linhas de `core.venue` — pelo `api_sports_venue_id` (via `core.provider_map`) ou, sem ele, entre o estádio-sede do time e os estádios dos jogos em que foi mandante, por nome (atual, apelidos ou anteriores × nome do fornecedor e nomes derivados) e cidade — e grava `core.venue.curated`. Estádio compartilhado (Maracanã, Castelão) recebe os dois perfis em `team_slugs`; nomes diferentes para a mesma linha viram conflito no relatório (fica o primeiro por slug).
2. **Nome atual do fornecedor**: na normalização, o nome visto no jogo mais recente vence; o de `/teams` (sem data) só substitui outro sem data.
3. **Histórico do fornecedor** (`pnpm --filter @galaxie/ingestor names:derive`): por estádio/time, os nomes distintos com primeira e última data vistas. Grafias do mesmo nome não contam (caixa, acentos, pontuação, letras que o NFD não decompõe, "Estádio/Stadium/Olímpico/FC", cidade no nome, troca de letras vizinhas como "LSK"/"LKS"); nome visto em menos de 2 jogos é ruído; troca só é aceita com períodos sucessivos, sem sobreposição, sem alternância e na mesma cidade (há IDs reaproveitados para estádios diferentes; o ID 0 nem chega ao core). O padrão A → B → A (casa provisória, nome de torneio, erro pontual) nunca vira troca, porque o período de A engloba o de B. O resto fica de fora e é contado no relatório.

**Jogos anteriores a uma troca de nome usam o nome atual** em toda a API (evento, estádio, time, agentes de IA); os nomes antigos ficam em `former_names` do estádio (`origin: curated | provider`, curadoria primeiro e cobrindo as grafias do fornecedor). Mostrar o nome do dia em jogos antigos é evolução futura.

**Confiança.** Cada item de `former_names` traz `confidence`: `high` (curadoria, confirmado editorialmente) ou `low` (derivado do fornecedor). Os derivados são **pistas**: úteis para busca e para casar nomes (a reconciliação da curadoria os usa como apelidos), mas não são fato confirmado — mesmo com as regras acima passam casos como o Camp Nou com "Estadi Olímpic Lluís Companys" (casa provisória sob o mesmo ID) e "Atlanta Stadium" (nome usado na Copa do Mundo). Por isso nunca substituem o nome atual (a única regra do fornecedor que mexe no nome atual é "o jogo mais recente vence") e a demo só exibe os de confiança `high`.

