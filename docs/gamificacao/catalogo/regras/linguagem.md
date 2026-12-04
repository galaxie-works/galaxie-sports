# Linguagem de regras das Conquistas

Extensão mínima e declarativa da regra que o motor (`packages/game-rules`, `achievements.ts`) lê hoje. O que já existe continua igual; o resto é proposta, e cada operador novo diz o que o motor precisa guardar a mais. O JSON Schema está em [regra.schema.json](regra.schema.json) e é o que o [validador](../_validar.mjs) aplica.

## 1. O que o motor entende hoje

```json
{ "input": "prediction", "kind": "exact_score|winner|quantity", "correct": true, "fullHit": true }
{ "input": "participation", "action": "watched|poll|trivia|consumption" }
```

Cada entrada aceita soma 1 no progresso da Conquista (vitalício e, se `seasonal`, da temporada), e o Degrau sai quando a contagem chega ao limite.

**Desde a #1277:** também `{ "input": "moment", ... }` com os fatos `football.*` da seção 3.3 (`@galaxie/game-rules`, `moments.ts`). A varredura do fim do jogo avalia cada Perfil com presença uma vez por jogo (`game.moment_counted`), depois da janela de correção. Regra com parte que o motor não lê (outros fatos) nunca conta.

**Desde a #1279:** o `where` (seção 4) conta nas três entradas (`where.ts`). A varredura monta o contexto do jogo (`core.event`: esporte, `derby_id`, participantes, `starts_at`; `core.competition.type`; `core.stage.kind`) e do torcedor (`fan.profile.favorite_team_id`, fuso do programa). `knockout` cobre `playoff`, `knockout_round`, `round_of_128` a `round_of_16`, `quarter_final`, `semi_final`, `third_place` e `final`. `local_hour` é meio aberta (inclui `from`, exclui `to`: o jogo às 06:00 conta em 06:00–12:00, não em 00:00–06:00) e cruza a meia-noite quando `from` > `to`. Time do coração escolhido depois do início do jogo não vale para ele (`favorite_playing` e `favorite`). Fases fora do `knockout`: a final da NBA Cup é `cup_final` (decide a copa dentro da temporada regular, #1680), e o pós-temporada da NCAA ("Bowls") é `bowl` (#1682). As Finais da NBA são `final` (jogo de pós-temporada entre as conferências). Limitações conhecidas: o provedor não separa o College Football Playoff dos outros bowls, então nenhum jogo universitário conta como playoff; e o play-in da NBA ainda vem como `playoff`, porque o provedor não o marca (#1680). Sem contexto (voto em enquete, jogo apagado), regra com `where` não conta. Chave de `where` fora da lista nunca conta. A 0210 ligou 46 das 69 Conquistas que só esperavam o `where`. Ficaram inativas, com o motivo: as 18 de Palpite em esporte que ainda não tem Palpite no app (`PREDICTION_SPORTS`; #904), as 3 de F1 que contariam treino e classificação como corrida (#1679), `nba.predictions.final_winner` (#1680) e `handball.loyalty.tournament_games` (#1681). A 0259 liga as 3 de F1, com `where.session` (`race` em `races_watched`; `race` e `sprint` nas de horário), e `nba.predictions.final_winner`, depois que as Finais da NBA passaram a ser `final`; e `handball.loyalty.tournament_games`, porque os torneios de seleções do handebol (`national_teams` no `config/competitions/handball.yaml`) passaram a ser `tournament`.

**Desde a #1280:** `count.distinct` e `count.streak` contam (`count.ts`). O `distinct` guarda as chaves vistas em `game.achievement_progress_key` e soma 1 por chave nova; jogo sem a chave (competição sem país, por exemplo) não conta. O `streak` guarda a sequência em `streak_len`/`streak_last` e o `count` acompanha: Degrau já concedido fica quando ela zera. O que zera cada unidade:
- `prediction`: Palpite fechado que está no alcance da Conquista (mesmo tipo, esporte e `where`, sem as condições de acerto) e errou. Palpite de outro esporte não mexe na sequência de um esporte; o da Conquista `common.*` mexe. Palpite anulado (jogo cancelado) não conta nem zera.
- `game`: jogo encerrado do time do coração entre o último contado e este, que não contou como assistido (menos de 2/3 ou nem abriu). Jogo cancelado ou adiado não zera.
- `day`: dia local sem jogo assistido. Dois jogos no mesmo dia contam um.
- `round`: rodada da fase regular (`core.stage.order`) pulada ou outra temporada; fase sem rodada numerada não conta nem zera. Cada liga tem a sua sequência (Palpite em outra liga não zera esta); o progresso é a maior em curso.
A 0211 ligou 45 das 60 Conquistas que só esperavam a contagem; as outras 15 são de Palpite em esporte que ainda não tem Palpite no app (#904).

**Desde a #1278:** os outros fatos de momento também contam (`score-moments.ts`): `score.result`, `score.comeback` e `score.period` pelas parciais de `core.event.score.periods` (vôlei soma sets; no beisebol a 9ª entrada sem a casa vale 0), `game.result` e `game.comeback` em todo esporte de time (no futebol, os fatos `football.*`), `baseball.no_hitter` pelo `breakdown.hits`, `race.result` pela classificação e pelo `result.grid`/`result.pits` de `core.event_participant`, e `fight.result` pelo `sport_event_detail.detail.result` (`won_type` do fornecedor normalizado: KO/TKO → `ko_tko`, SUB → `submission`, Points e as decisões → `decision`). O valor de cada parâmetro é conferido (`period` segue o fato: `1H`/`2H`/`ET` no futebol, `q4`, `ot2`, `last`... nos outros); fora disso, a regra fica sem suporte. As Conquistas desses fatos continuam inativas até a conferência contra jogos reais (#1276).

**Desde a #1284:** a linguagem ganhou a rodada 2, pedida pelos pacotes. Em `score.result`: `team_points_min`, `opponent_points_max`, `total_max`, `overtimes_min` e `walk_off`. Em `score.comeback`: `at: before_last`. Em `fight.result`: `round_min`. Novos: o fato `score.breakdown`, os fatos `football.team_stat` e `football.player_stat` (estatística de `core.football_fixture.detail`, com o lado pelo id do time no fornecedor), o filtro `predicted` no Palpite, `where.competition` e `count.streak` com `unit: event`. Nenhuma Conquista inativa foi ligada: as que usam estes parâmetros esperam a conferência contra jogos reais (#1276). Depois (#1703) vieram `where.gender` e `where.format` (pelo nome da competição) e, no `fight.result`, `finish`, `scheduled_rounds` e `last_round` (rounds programados pela luta principal ou de cinturão). `rugby.loyalty.sevens_weekend`, `mma.moments.final_round_finish` e `mma.moments.fifth_round_finish` ganharam a regra de verdade e seguem inativas até a conferência contra jogos reais (#1276).

## 2. A extensão: três partes em toda regra

```json
{
  "input": "prediction | participation | moment",
  "...": "campos da entrada",
  "where": { "...filtros, opcionais" },
  "count": { "mode": "each | distinct | streak", "...": "opcional; padrão each" }
}
```

- **`input`** diz qual fato dispara a regra (seção 3).
- **`where`** restringe a que jogos e a que situações a regra se aplica (seção 4). Vale para as três entradas.
- **`count`** diz como o progresso cresce (seção 5). Sem `count`, é `each`: soma 1 por entrada.

A regra conta **só o definitivo**: o Palpite quando fecha, o momento quando o jogo termina (depois da janela de correção), a participação quando entra. Nada provisório vira Degrau.

## 3. Entradas

### 3.1 `prediction` (existe)

| Campo | Tipo | Significado |
| --- | --- | --- |
| `kind` | `exact_score`, `winner`, `quantity` | tipo do Palpite; ausente = qualquer |
| `correct` | bool | só os certos (`true`) ou só os errados |
| `fullHit` | bool | só Acerto em cheio |
| `predicted` | `{ "home": int, "away": int }` | só Palpite de placar exato com este placar (`kind` ausente ou `exact_score`): "0 x 0 na mosca" é `{ "kind": "exact_score", "correct": true, "predicted": { "home": 0, "away": 0 } }` |

Dados: `fan.prediction`.

### 3.2 `participation` (existe)

| Campo | Tipo | Significado |
| --- | --- | --- |
| `action` | `watched`, `poll`, `trivia`, `consumption` | o sinal real |

Dados: `fan.participation` (hoje só `watched` emite sinal; `fan.presence` por trás).

### 3.3 `moment` (novo)

Um fato do jogo, detectável pelos dados do [contrato](contrato-dados.md), que conta para o torcedor **se ele tinha presença verificada**.

```json
{ "input": "moment", "fact": "football.goal", "params": { "team": "favorite", "in_extra": true },
  "presence": "at_moment" }
```

| Campo | Tipo | Significado |
| --- | --- | --- |
| `fact` | id da tabela abaixo | o fato |
| `params` | objeto | os parâmetros daquele fato (tabela abaixo); todos opcionais |
| `presence` | `at_moment`, `game` | `at_moment`: existe janela de `fan.presence` cobrindo o instante do lance (fatos com minuto; o instante sai do início do tempo confirmado pelo fornecedor no log de estados, e sem ele o lance não conta); `game`: presença em pelo menos 2/3 do jogo (fatos sem minuto, ou de fim de jogo). Padrão: `game` |

O instante do lance sai do `minute`/`extra` do lance e do `core.event_state_log` (o `live` real e as trocas de período). Fatos de resultado (`*.result`, `score.comeback`, `race.result`, `fight.result`) são sempre de fim de jogo: `presence` é `game`.

O parâmetro **`team`** aparece em quase todo fato e significa:

| Valor | Significado |
| --- | --- |
| `any` | qualquer um dos participantes (padrão) |
| `favorite` | o time do coração do torcedor (`fan.favorite_team_id` igual a um `event.participants[].participant_id`); se o time dele não joga, a regra não conta. Time escolhido depois do início do jogo (`fan.favorite_team_since > event.starts_at`) não vale para aquele jogo |
| `opponent` | o adversário do time do coração, no jogo em que o time dele joga |

#### Fatos

| `fact` | Esportes | Parâmetros | Semântica | Dados (`requires_data`) |
| --- | --- | --- | --- | --- |
| `football.goal` | football | `team`; `in_extra` (bool: `minute >= 90 and extra > 0`, ou `minute >= 45 and extra > 0` no 1º tempo); `min_minute`, `max_minute` (int); `period` (`1H`, `2H`, `ET`); `detail` (`normal`, `own_goal`, `penalty`); `decisive` (bool: o gol mudou o resultado final em relação ao placar antes dele: de derrota para empate, de empate para vitória); `equalizer` (bool: empatou); `winner` (bool: colocou o time na frente e assim terminou) | um gol válido que atende a todos os parâmetros. Não contam: a cobrança da disputa de pênaltis (`comments = penalty shootout`) e o gol anulado pelo VAR (só o lance `var` do fornecedor anula, e só quando a lista tem gol a mais que o placar). O gol contra vai para o time que o recebe pela convenção que fecha o placar final; se nenhuma fecha, não conta | `event.incidents.type=goal`, `event.incidents.minute`, `event.incidents.extra`, `event.incidents.detail`, `event.incidents.participant_id`, `event.score` |
| `football.hat_trick` | football | `team`; `min_goals` (int, padrão 3) | um jogador marcou `min_goals` gols válidos (`own_goal` não conta) no mesmo jogo | `event.incidents.type=goal`, `event.incidents.person_id`, `event.incidents.detail` |
| `football.penalty_missed` | football | `team` (quem perdeu) | lance `penalty_missed` no jogo (a cobrança da disputa de pênaltis não conta) | `event.incidents.type=penalty_missed` |
| `football.red_card` | football | `team` (quem recebeu) | lance `card` com `detail` `Red Card` ou `Second Yellow card` | `event.incidents.type=card`, `event.incidents.detail` |
| `football.var_goal_disallowed` | football | `team` (de quem era o gol) | lance `var` com `detail` que anula gol (`Goal cancelled`, `Goal Disallowed - *`), incluindo o inferido | `event.incidents.type=var`, `event.incidents.detail` |
| `football.comeback` | football | `team`; `from_behind_by` (int, padrão 2) | reconstruindo o placar pela sequência dos gols, o time esteve `from_behind_by` gols atrás e terminou vencendo (prorrogação inclusa, pênaltis não) | `event.incidents.type=goal`, `event.incidents.sequence`, `event.score` |
| `game.result` | todos os esportes de time (football e os de `score.result`) | `team`; `side` (`home`, `away`); `outcome`; `overtime` (bool: prorrogação, pênaltis ou shootout; no futebol `AET`/`PEN`; nos outros, período extra ou status final `OT`, `AOT`, `ET`, `AET`, `PT`, `AP`); `margin_min`, `margin_max` (int); `shutout` (bool: adversário 0; no futebol, sem sofrer gol); `total_min` (int) | resultado final, com a mesma semântica em todo esporte de time: é o fato das Conquistas **comuns** de fim de jogo | `event.status=finished`, `event.status_detail`, `event.score` |
| `game.comeback` | todos os esportes de time | `team`; `trailing_by_min` (int, em gols ou pontos do esporte) | o time esteve atrás por `trailing_by_min` (no futebol pela sequência dos gols; nos outros, ao fim de algum período) e venceu | `event.incidents` (futebol) ou `event.score.periods`, `event.score` |
| `football.result` | football | `team`; `side` (`home`, `away`: o time de `team` jogou nesse lado); `outcome` (`win`, `draw`, `loss`); `extra_time` (bool, `status_detail = AET` ou `PEN`); `penalties` (bool, `PEN`); `clean_sheet` (bool, o adversário não marcou); `margin_min` (int); `total_min` (int, gols somados); `scoreless` (bool, 0 x 0) | resultado final do jogo | `event.status=finished`, `event.status_detail`, `event.score` |
| `football.team_stat` | football | `team`; `stat` (`possession_pct`, `saves`, `shots_on_goal`, `corners`… os códigos estáveis de `@galaxie/providers`); `min`, `max` (número); `outcome`; `clean_sheet` (bool) | a estatística do time no jogo está na faixa (e o resultado, quando pedido, é o do `football.result`). Exige `stat` e um limite | `football.detail.statistics` |
| `football.player_stat` | football | `team` (o time do jogador); `stat` (`rating`, `minutes`, `goals`, `assists`, `saves`, `shots_total`, `shots_on`, `passes_key`, `tackles`, `penalty_saved`); `min`, `max` (número); `min_minutes` (int: minutos jogados) | algum jogador do time tem a estatística na faixa. Exige `stat` e um limite | `football.detail.players.games.rating`, `football.detail.players.games.minutes` |
| `score.result` | todos com placar por período (basketball, nba, american-football, baseball, hockey, volleyball, handball, rugby, afl) | `team`; `side` (`home`, `away`); `outcome`; `overtime` (bool: existe `ot`, `ot2`, `so` ou `extra` com valor); `shootout` (bool: `so`); `margin_min`, `margin_max` (int, diferença final; `margin_max` 3 = jogo decidido por até 3); `total_min` (int); `shutout` (bool: adversário 0); `sets` (`3-0`, `3-1`, `3-2`, só vôlei: sets vencidos); `period_sweep` (bool: venceu todos os períodos regulares); `team_points_min`, `opponent_points_max`, `total_max` (int); `overtimes_min` (int: períodos de prorrogação jogados, `ot`, `ot2`…); `walk_off` (bool, beisebol: o mandante venceu marcando na última entrada jogada sem estar na frente quando entrou para rebater nela) | resultado final | `event.status=finished`, `event.score`, `event.score.periods` |
| `score.comeback` | os mesmos de `score.result` | `team`; `trailing_by_min` (int, pontos ou gols); `at` (`any`, `last_regular`: estava atrás ao entrar no último período regular; `before_last`: ao entrar no último período jogado, prorrogação ou entrada extra inclusa) | o placar acumulado ao fim de algum período tinha o time atrás por `trailing_by_min` e ele venceu | `event.score.periods`, `event.score` |
| `score.period` | os mesmos de `score.result` | `team`; `period` (`q4`, `p3`, `h2`, `i9`, `s5`, `last` = último período regular, `any`); `points_min` (int, do time no período); `margin_min` (int, vantagem no período); `shutout` (bool: adversário 0 no período) | um período atende aos parâmetros | `event.score.periods` |
| `baseball.no_hitter` | baseball | `team` (a defesa que não cedeu rebatida) | `breakdown.<adversário>.hits = 0` com jogo `finished` | `event.score.breakdown.hits`, `event.status=finished` |
| `score.breakdown` | baseball, afl | `team`; `stat` (`hits`, `errors` no beisebol; `goals`, `behinds` no AFL); `min`, `max` (int); `of` (`team`, padrão, ou `opponent`: de quem é a estatística) | a estatística do placar está na faixa | `event.score.breakdown` |
| `race.result` | formula-1 | `driver` (`any` padrão, `favorite`: o piloto do coração do torcedor, que precisa estar classificado; `position_max` e `places_gained_min` passam a valer para ele, e `pole_to_win`, `winner_from_grid_min` e `pits_max` pedem que ele seja o vencedor); `position_max` (int: alguém terminou até essa posição… use `places_gained_min` para "veio de trás"); `places_gained_min` (int: `grid - position`); `pole_to_win` (bool: `grid = 1` e `position = 1`); `winner_from_grid_min` (int: o vencedor largou dessa posição ou pior); `finishers_min` (int: pilotos classificados; DNF, NC, DSQ e EX não contam aqui nem em `position_max`/`places_gained_min`); `pits_max` (int: o vencedor parou no máximo tantas vezes); `session` (lista de sessões que contam; padrão só `race`: treino, classificação e sprint nunca contam sem pedir, #1742) | o resultado da corrida atende aos parâmetros | `race.detail.results.position`, `race.detail.results.grid`, `race.detail.results.pits`, `race.detail.startinggrid.grid` |
| `fight.result` | mma | `fighter` (`any` padrão, `favorite`: o vencedor é o lutador do coração do torcedor); `won_type` (`ko_tko`, `submission`, `decision`); `round_max`, `round_min` (int); `minute_max` (`m:ss`: até esse tempo do round); `finish` (true: KO/TKO ou finalização, não decisão); `scheduled_rounds` (3 ou 5: luta programada para tantos rounds); `last_round` (true: terminou no último round programado) | o fim da luta atende aos parâmetros | `fight.detail.result.won_type`, `fight.detail.result.round`, `fight.detail.result.minute`; com `fighter: favorite`, `event.participants.result.winner` e `fan.favorite_person_id` |

`game.result` e `game.comeback` existem para as Conquistas comuns (uma regra, vários esportes, com `where.sport` quando quiser limitar). Nos pacotes de esporte, prefira o fato do esporte, que tem mais parâmetros.

`race.result` e `fight.result` não têm `team`: em F1 e MMA o torcedor torce por uma pessoa. O Perfil guarda o piloto ou lutador do coração em `fan.favorite_person_id` (#1286), e a Conquista "do seu piloto" ou "do seu lutador" usa `driver: favorite` ou `fighter: favorite`. Escolhido depois do início da corrida ou da luta, não vale para ela.

## 4. Filtros: `where`

Todos opcionais; combinam por **e**.

| Chave | Tipo | Significado | Dados |
| --- | --- | --- | --- |
| `sport` | lista de slugs | o jogo é de um desses esportes (redundante na Conquista de esporte, útil nas comuns) | `event.sport` |
| `competition_type` | lista de `league`, `cup`, `tournament` | | `event.competition.type` |
| `stage` | lista de `core.stage.kind` (`regular`, `group`, `round_of_16`, `quarter_final`, `semi_final`, `final`, `cup_final`, `bowl`, `race_weekend`…) ou o apelido `knockout` (= `playoff`, `knockout_round`, `round_of_128`, `round_of_64`, `round_of_32`, `round_of_16`, `quarter_final`, `semi_final`, `third_place`, `final`) | a fase do jogo | `event.stage.kind` |
| `session` | lista de `practice`, `qualifying`, `sprint_qualifying`, `sprint`, `race` | a sessão da F1 (cada sessão do GP é um jogo; sem o dado, não conta) | `race.summary.type` |
| `gender` | lista de `women`, `men` | a competição é feminina ou masculina, pela marca no nome do fornecedor (#1703) | `event.competition.name` |
| `format` | lista de `sevens`, `fifteens` | o formato do rugby (fora do rugby, não conta), pelo nome da competição (#1703) | `event.competition.name` |
| `derby` | `true` | clássico detectado | `event.derby_id` |
| `favorite_playing` | `true` | o time do coração do torcedor está no jogo | `fan.favorite_team_id`, `event.participants` |
| `local_hour` | `{ "from": "HH:MM", "to": "HH:MM" }` | hora local de `event.starts_at` no fuso do torcedor (`fan.time_zone`, #1286) ou, sem ele, no do programa (`program.time_zone`, o fuso do país do torcedor no cliente); a janela inclui `from` e exclui `to`, e pode cruzar a meia-noite (`from` 23:00, `to` 05:00) | `event.starts_at`, `program.time_zone` |
| `weekday` | lista de `mon`…`sun` | dia da semana local do jogo, no mesmo fuso de `local_hour` | `event.starts_at`, `fan.time_zone`, `program.time_zone` |
| `competition` | lista de `core.competition.id` | o jogo é de uma dessas competições (Conquista sazonal de uma liga, de um torneio) | `event.competition_id` |

O fuso do torcedor (`fan.time_zone`, IANA) chega no token do cliente ou no `PATCH /v1/fans/me` (#1286); sem ele, a hora local vem do fuso do programa, que é o do país. O fuso gravado é o de agora: um jogo antigo avaliado depois de uma mudança usa o novo (aproximação declarada). O mesmo fuso vale para as chaves de mês e dia da semana do `count.distinct` e para a sequência de dias; o teto diário de Pontos e o Ranking seguem no fuso do programa.

## 5. Contagem: `count`

| `mode` | Campos | Semântica | O que o motor precisa guardar a mais |
| --- | --- | --- | --- |
| `each` | — | soma 1 por entrada que casa (padrão; é o que existe) | nada |
| `distinct` | `key`: `competition`, `country`, `sport`, `team`, `stage`, `season`, `month`, `weekday` | o progresso é o número de valores diferentes de `key` entre as entradas que casaram ("palpite em 5 competições diferentes") | o conjunto de chaves já vistas por Perfil e Conquista (tabela nova `game.achievement_progress_key`, uma linha por chave; o `count` do progresso vira o tamanho do conjunto) |
| `streak` | `unit`: `round` (rodadas seguidas de uma competição), `game` (jogos seguidos do time do coração), `day` (dias seguidos), `prediction` (Palpites seguidos certos, na ordem de fechamento), `event` (eventos seguidos do alcance da regra: corridas, lutas) | o progresso é o tamanho da sequência atual; falhar a unidade zera a sequência; os Degraus são tamanhos de sequência | a sequência atual e a última unidade contada (`streak_len`, `streak_last`) no progresso; o Degrau concedido não se perde quando a sequência zera |

`key` de `distinct` usa: `competition` = `event.competition.id`; `country` = país da competição; `sport` = `event.sport`; `team` = o participante do jogo (os dois); `stage` = `event.stage.kind`; `season` = temporada do jogo; `month` = `AAAA-MM` local; `weekday` = dia local.

`unit` de `streak`: `round` só faz sentido em `competition_type` `league` (a rodada vem de `event.stage` com o número); `game` só com `favorite_playing`; `prediction` ignora jogos sem Palpite; `event` zera quando um evento encerrado do mesmo esporte e no `where` da regra ficou sem contar entre o último contado e este (com `where.competition`, só os dessas competições; mais de 2000 eventos no meio também zeram).

## 6. Exemplos

1. **Gol nos acréscimos do seu time, estando lá** (momento, repetível):

   ```json
   { "input": "moment", "fact": "football.goal", "params": { "team": "favorite", "in_extra": true, "period": "2H" },
     "presence": "at_moment" }
   ```

2. **Virada no último quarto, qualquer time, assistiu o jogo** (basquete):

   ```json
   { "input": "moment", "fact": "score.comeback", "params": { "team": "any", "trailing_by_min": 10, "at": "last_regular" },
     "presence": "game" }
   ```

3. **Placar exato num clássico** (acerto com filtro):

   ```json
   { "input": "prediction", "kind": "exact_score", "correct": true, "where": { "derby": true } }
   ```

4. **Explorador: Palpite em competições diferentes** (distinct):

   ```json
   { "input": "prediction", "count": { "mode": "distinct", "key": "competition" } }
   ```

5. **Na madrugada (antes "Madrugador"): assistiu jogo que começou entre 0h e 6h** (janela local):

   ```json
   { "input": "participation", "action": "watched", "where": { "local_hour": { "from": "00:00", "to": "06:00" } } }
   ```

6. **Rodadas seguidas palpitando** (streak):

   ```json
   { "input": "prediction", "where": { "competition_type": ["league"] }, "count": { "mode": "streak", "unit": "round" } }
   ```

7. **Nocaute no 1º round, assistiu a luta**:

   ```json
   { "input": "moment", "fact": "fight.result", "params": { "won_type": "ko_tko", "round_max": 1 }, "presence": "game" }
   ```

8. **Vitória saindo do fundo do grid**:

   ```json
   { "input": "moment", "fact": "race.result", "params": { "winner_from_grid_min": 10 }, "presence": "game" }
   ```

## 7. O que o motor precisa para rodar tudo isso

| Peça | Hoje | Para a linguagem inteira |
| --- | --- | --- |
| Entrada `moment` | não existe | o worker avalia os fatos no fim do jogo (depois da janela de correção) contra os Perfis com presença no jogo, e manda uma entrada por fato e Perfil |
| `where` | não existe | resolvido na montagem da entrada (o worker já tem o jogo, a fase, o clássico, o fuso do programa e o Perfil) |
| `count.distinct` | não existe | tabela de chaves vistas |
| `count.streak` | não existe | dois campos no progresso |
| Presença no instante | `fan.presence_window` existe; o instante do lance ainda não é calculado | função `minuteToInstant(event, minute, extra)` a partir do `event_state_log` |

Nada disso muda o que já foi concedido: a regra é versionada, e o Degrau e a Carta guardam a versão da época.
