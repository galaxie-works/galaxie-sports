# Estatística de jogador e lance a lance fora do futebol (#1285)

Levantamento de 03/12/2026 para o épico #1273. Pergunta: das Conquistas do Catálogo que estão inativas só porque
pedem `proposed.player_game_stats.*` ou `proposed.event.play_by_play`, quais o fornecedor (api-sports) consegue
destravar, a que custo de cota e com que trabalho nosso.

Fontes: o [levantamento da api-sports](../../../research/api-sports-outros-esportes.md) (endpoints e cota de cada API),
o catálogo do espelho em `packages/runtime-config/src/mirror.ts` (o que já baixamos depois do jogo) e os
`requires_data` do Catálogo. Os campos exatos de cada resposta ainda precisam ser conferidos contra o `raw` da
produção (a nuvem não alcança a base): ver "Antes de ligar".

## O que já existe

- **O módulo no painel já existe.** Ajustes → Operação → Espelho liga e desliga cada endpoint por esporte e tier, com
  o período e o orçamento de cota (`MIRROR_PERIODS_<API>`, `MIRROR_BUDGET_PERCENT`). Os endpoints de estatística por
  jogo ficam no grupo `por-jogo` e rodam depois do fim do jogo.
- **O espelho já baixa a estatística por jogo** de AFL, basquete, hóquei, NBA e futebol americano (lista abaixo). A
  resposta fica no `raw`, sem normalizar: o motor não lê nada disso.
- **No plano Free não chega nada útil.** O espelho tem 10 chamadas por dia por API no Free, e a api-sports está no
  Free desde 25/11 (#1711). Com o plano pago, o espelho usa até 20% da cota (teto de 50%).

## Esporte × endpoint × custo × Conquistas

Custo: chamadas por jogo encerrado. "Lote" = o endpoint aceita `ids=` com vários jogos numa chamada.

| Esporte | Endpoint (já no espelho?) | Custo | Conquistas que destrava | Situação |
| --- | --- | --- | --- | --- |
| NBA | `players/statistics?game=` (sim) | 1 por jogo | `nba.moments.fifty_points`, `ten_threes`, `triple_double` | **destrava**: pontos, 3 pontos, rebotes e assistências por jogador |
| NBA | — | — | `nba.moments.buzzer_beater` | **sem dado**: a API não tem lance a lance |
| Basquete | `games/statistics/players` (sim) | lote | `basketball.moments.fifty_points`, `ten_threes`, `triple_double` | **destrava**, nas ligas com `coverage.games.statistics.players` |
| Basquete | — | — | `basketball.moments.buzzer_beater` | **sem dado**: a API não tem lance a lance |
| Futebol americano | `games/statistics/players` (sim) | 1 por jogo | `american_football.moments.passer_300` | **destrava**: jardas de passe por jogador |
| Futebol americano | `games/events` (sim) | 1 por jogo | `pick_six`, `safety`, `walk_off_field_goal` | **provável**: os eventos trazem as pontuações; falta conferir se o tipo (interceptação, safety, field goal) e o tempo vêm no texto |
| Hóquei | `games/events` (sim) | 1 por jogo | `hockey.moments.hat_trick` | **destrava**: gols com o jogador |
| Hóquei | `games/events` (sim) | 1 por jogo | `penalty_shot_goal`, `shorthanded_goal`, `extra_attacker_tie` | **provável**: falta conferir se o gol traz a situação (pênalti, inferioridade, goleiro fora) |
| Hóquei | — | — | `hockey.results.goalie_40_saves` | **sem dado**: a API não tem estatística de jogador |
| AFL | `games/statistics/players` (sim) | 1 por jogo | `afl.moments.bag_of_five` | **destrava**: gols por jogador |
| Beisebol | — | — | `baseball.moments.cycle`, `grand_slam`, `perfect_game` | **sem dado**: só placar por entrada, hits e erros |
| Handebol | — | — | `handball.moments.buzzer_beater`, `keeper_wall`, `player_ten_goals`, `seven_metre_saved` | **sem dado**: só o placar |
| Rugby | — | — | `rugby.moments.after_the_siren`, `try_hat_trick`, `winning_drop_goal` | **sem dado**: só o placar |
| Vôlei | — | — | `volleyball.moments.thirty_points` | **sem dado**: só os pontos por set |

Resumo: são 29 Conquistas inativas por esse motivo.

| Situação | Quantas | Quais |
| --- | --- | --- |
| Destrava só com normalização | 9 | 3 da NBA, 3 do basquete, 1 do futebol americano, 1 do hóquei, 1 da AFL |
| Provável, depende de conferir os campos | 6 | 3 do futebol americano, 3 do hóquei |
| Sem dado no fornecedor | 14 | buzzer beater da NBA e do basquete, goleiro do hóquei, beisebol, handebol, rugby, vôlei |

## Proposta para o contrato e a linguagem

- **Caminho canônico.** `event.player_stats.<stat>` passa a ser a estatística de um jogador num jogo encerrado, com
  `participant_id` (o time) e `person_id`. Estatísticas: `points`, `three_pointers`, `rebounds`, `assists`,
  `passing_yards` e `goals`. Mora numa tabela nova normalizada a partir do `raw`, como o `core.event_incident` do
  futebol. Isso substitui `proposed.player_game_stats.*`.
- **Fato novo.**
  - `player_stat` recebe `stat`, `min` e, opcional, `team`. Quando a regra pede mais de uma estatística, cada uma tem
    o seu mínimo (triple-double = `points`, `rebounds` e `assists` com `min: 10`).
  - O fato conta quando **algum** jogador do jogo atinge o mínimo. Com `team: favorite`, só jogador do time do
    coração.
  - É o mesmo desenho do `football.player_stat` do #1741, que já lê a estatística do futebol.
- **Lance a lance.** `event.play_by_play` fica só para o futebol americano e o hóquei, os dois que têm `games/events`.
  Os tipos de lance dependem da conferência abaixo.
- **Sem dado no fornecedor.** As 14 ficam inativas com o motivo "o fornecedor não tem o dado". Elas só voltam se
  entrar outro fornecedor.

## Antes de ligar

1. **Conferir uma resposta real de cada endpoint.** Fica com a operação, que alcança a produção. São cinco:
   - `players/statistics?game=` da NBA;
   - `games/statistics/players` do basquete e da AFL;
   - `games/events` do futebol americano e do hóquei.

   Para cada um, anotar os campos e o par de jogos sim/não, como na
   [conferência dos momentos](../regras/conferencia.md).
2. **Plano pago da api-sports (#1711).** No Free, o espelho não baixa estatística de jogo nenhum.
3. **Decisão do dono por esporte e tier.** Nenhuma carga nova é ligada sem ela. O espelho já tem os endpoints
   ligados por padrão nos tiers 1 e 2, então a decisão é sobre a normalização e as Conquistas, não sobre a cota.
