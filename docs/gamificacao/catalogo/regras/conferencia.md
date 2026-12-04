# Conferência dos fatos de momento contra jogos reais (#1276)

Rodada na produção em 03/12/2026, no commit `7163ef72`, só leitura, com o script
`conferencia-fatos-momento.sql`; o bloco 3 (gol contra) foi repetido com 30 dias (03/11 a 25/11): os 370 jogos com gol
contra fecham o placar e 5.141 de 5.179 sem gol contra também. Os dados da base estão parados desde 25/11 (ingestor), então a conferência vale
para o que entrou até essa data.

Regra (#910, #944): um fato só liga quando há na base pelo menos um jogo encerrado em que ele aconteceu (**sim**) e um
em que não aconteceu (**não**). Os ids abaixo são `core.event.id` da produção.

## Futebol (`event.incidents`)

| Fato | Sim | Não | Situação |
| --- | --- | --- | --- |
| `football.goal` nos acréscimos (`in_extra`) | `01a163b8-68bc-7a46-80da-c3e8d51c4d79` | `01a1b380-0db3-7472-ac0e-10ef75470e55` | conferido |
| `football.goal` de pênalti (`detail: penalty`) | `01a1ec25-4cb4-710f-bad5-450e5e84a926` | `01a1b380-0db3-7472-ac0e-10ef75470e55` | conferido |
| `football.goal` contra (`detail: own_goal`) | `01a163b8-951b-7de8-b410-3743f761b315` | `01a1b380-0db3-7472-ac0e-10ef75470e55` | conferido (bloco 3 com 30 dias: 370 de 370 jogos com gol contra fecham o placar; o `participant_id` é o time beneficiado) |
| `football.hat_trick` | `01a1af1e-4449-7467-b8d3-02b4c5a92e64` | `01a1b380-0db3-7472-ac0e-10ef75470e55` | conferido |
| `football.penalty_missed` | `01a163b8-7374-788f-96df-f5dc17779efa` | `01a1b380-0db3-7472-ac0e-10ef75470e55` | conferido |
| `football.red_card` | `01a163b8-a08e-78a8-90f8-7ed2e1faa422` | `01a1b380-0db3-7472-ac0e-10ef75470e55` | conferido; o motor passou a tirar o vermelho cancelado pelo VAR |
| `football.var_goal_disallowed` | `01a163b8-951b-7888-a674-81b81e36754a` | `01a1b380-0db3-7472-ac0e-10ef75470e55` | conferido |
| `football.comeback` (virada de 2) | `01a163b8-6225-7f76-962d-6d5c839f3b94` (casa), `01a15fba-f661-7b0a-a136-1fe1dc0c5fc6` (fora) | `01a15fba-f660-7096-9108-b6860e9d1633` | conferido |
| `football.result` `AET` | `01a1c7f1-659e-7f4b-b7ad-8fe2d92ae9bb` | `01a1b380-0db3-7472-ac0e-10ef75470e55` | conferido |
| `football.result` `PEN` | `01a1f645-f866-7dff-a0c4-5bfa300b89a0` | `01a1b380-0db3-7472-ac0e-10ef75470e55` | conferido |
| `football.result` 0x0 | `01a163b8-b2a3-730b-9cc3-d37a69957184` | `01a1b380-0db3-7472-ac0e-10ef75470e55` | conferido |
| `football.team_stat`, `football.player_stat` | — | — | **não conferidos** (o script ainda não lê `core.football_fixture.detail`) |

O que a base mostrou e o motor já trata:

- O gol contra vem como `type = own_goal` (7.725 nos últimos 400 dias), não como `goal` com detalhe.
- O VAR que anula gol aparece como `Goal cancelled` (2.177) e `Goal Disallowed` com ou sem sufixo, em caixas
  variadas (`- offside`, `- Foul`, `- handball`, `- video review`). O critério canônico (`GOAL_CANCELLING_VAR_DETAIL`)
  cobre todos.
- `Red card cancelled` aparece 189 vezes. Antes desta conferência o motor contava esse vermelho; agora o
  `validRedCards` o tira, com o mesmo critério de janela do gol anulado.
- Não há `Second Yellow card` na base: a expulsão por dois amarelos chega como `Red Card`.
- Instante do lance: dos 18.570 jogos de futebol encerrados, 11.739 têm `live` no `event_state_log` e todos têm
  `finished`. Nos outros 6.831, a presença `at_moment` usa o início previsto do jogo.

## Placar por período (`score.*`, `game.*`)

| Esporte | Jogos | Chaves | Prorrogação: sim | Prorrogação: não | Virada ao fim de período: sim | Virada: não | Situação |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Futebol americano | 672 | `q1..q4`, `ot` | `01a1fb77-64e2-7d53-b523-007be8fee941` | `01a205c2-31ba-7436-b9ce-0d594c892813` | `01a205c2-31ba-744d-af74-8ccdb878f92a` | `01a205c2-31ba-7fae-b6df-04c7d2227fc2` | conferido |
| Beisebol | 587 | `i1..i9`, `extra` | `01a1f128-40f5-7e92-9714-f8b9b8efeba0` | `01a20ae8-567d-792f-8205-c2e179e71c42` | `01a20ae8-567d-792f-8205-c2e179e71c42` | `01a20ae8-567d-740f-a1ff-b2f840ba0add` | conferido |
| Basquete | 6.724 | `q1..q4`, `ot` | `01a20ae8-616b-7138-8681-04d463662ce9` | `01a20ae8-616c-736e-9c9f-adeeea37eb1d` | `01a20ae8-616c-795d-bb23-97454f4f8847` | `01a20ae8-616c-736e-9c9f-adeeea37eb1d` | conferido |
| Handebol | 1.943 | `h1`, `h2`, `ot` | `01a1ec44-bc3c-7402-94ac-e7c5e0f416ee` | `01a20ae8-6796-7ff4-8c9c-169f98790deb` | `01a205c2-2324-7ccc-b136-2068dd459974` | `01a20ae8-6796-7ff4-8c9c-169f98790deb` | conferido |
| Hóquei | 4.116 | `p1..p3`, `ot`, `so` | `01a20ae8-6d1e-74c4-8c5d-eab762c82dd7` | `01a20ae8-6d1f-75b5-93ad-b49a451730a6` | `01a20ae8-6d1e-74c4-8c5d-eab762c82dd7` | `01a20ae8-6d1f-73ec-b1ff-bf58b6e1c3ed` | conferido |
| NBA | 253 | `q1..q4`, `ot` | `01a205c2-2f83-72d0-9408-f1df052c0ce8` | `01a20ae8-6f5c-740d-b97b-eed8cb08d40a` | `01a20ae8-6f5c-7d6a-814b-47b7df1be24d` | `01a20ae8-6f5c-740d-b97b-eed8cb08d40a` | conferido |
| Vôlei | 2.914 | `s1..s5` | não se aplica | `01a20ae8-743e-7dd8-a39f-662ef75f48c8` | — | — | **virada não conferida** (o bloco 4b não trouxe vôlei) |
| Rugby | — | — | — | — | — | — | **sem dado na base** |
| AFL | — | — | — | — | — | — | **sem dado na base** |

- `score.breakdown`: só o beisebol tem `breakdown` (587 de 587). No-hitter: sim `01a205c2-0802-7a99-8200-919a8fa1439c`.
  A AFL (`afl.detail.quarters`) não tem jogo na base.

## Fórmula 1 (`race.detail`) e MMA (`fight.detail.result`)

| Fato | Base | Sim | Não | Situação |
| --- | --- | --- | --- | --- |
| `race.result` por posição | `results` em 126 de 1.270 corridas | — | — | posição conferível; falta o par sim/não no script |
| `race.result` com `pole_to_win`, `winner_from_grid_min`, `places_gained_min` | nenhuma corrida com `startinggrid` | — | — | **sem dado**: fica inativa |
| `fight.result` `won_type: ko_tko` | 73 lutas com `result` | `01a16672-2a63-7fc8-8877-1f7744d5ebc3` (`TKO - Dr`, 3º round) | `01a16672-2a62-7a27-821d-87b789c25ab3` (`S Dec`) | conferido |
| `fight.result` `won_type: submission` | | `01a16672-2a62-7a2f-83f1-382f16b014cc` (`SUB`, 2º round) | `01a16672-2a62-7a27-821d-87b789c25ab3` | conferido |
| `fight.result` `won_type: decision` | | `01a16672-2a62-7a27-821d-87b789c25ab3` (`S Dec`), `01a16672-2a62-7a5a-88dc-d298b571416a` (`Points`) | `01a16672-2a63-7fc8-8877-1f7744d5ebc3` | conferido |

- `won_type` real: `KO`, `TKO - Dr`, `SUB`, `S Dec`, `M Dec`, `Points`. O motor passou a ler `TKO - Dr` como `ko_tko`.
  Os filtros `'KO/TKO'` e `'Decision%'` do script não acharam nada por isso, e o par acima saiu da amostra 5b.

## O que liga e o que fica inativo

A migration `0246_game_momentos_conferidos` liga as 119 Conquistas de momento cujo fato foi conferido (só as que ainda
tinham o motivo exato da importação) e troca o motivo das outras 40 pelo de cada caso:

- AFL (15) e rugby (12): a base ainda não tem jogo que confirme o fato.
- F1 por grid (8) e por par de corridas (2).
- Virada no vôlei (2).
- Segunda prorrogação no basquete fora da NBA (1): o fornecedor soma as prorrogações numa parcial só (`ot`).

O motor espera o complemento do fornecedor antes de avaliar o jogo (o desfecho da luta no MMA, a classificação na F1,
a estatística do futebol quando a regra usa): sem ele, o jogo volta na varredura seguinte, por até 48 h depois do fim.

Fica para a próxima rodada do script: `football.team_stat` e `football.player_stat`, que dependem de
`core.football_fixture.detail`. Nenhuma Conquista do Catálogo usa esses fatos hoje.
