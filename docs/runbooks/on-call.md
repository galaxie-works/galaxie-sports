# Recebi um push, e agora?

O que fazer nos primeiros minutos depois de um push de alerta. Os canais, o roteamento e como ligar cada um estão em
[alertas e monitoramento](alertas-e-monitoramento.md); os SLOs e a política do orçamento, em
[docs/14](../14-slos-e-error-budget.md).

Convenções dos comandos: a VPS é `root@<vps>` (endereço no [runbook do deploy](deploy-pelo-github.md)), a stack fica em
`/docker/galaxie-sports`, e o Grafana abre pelo túnel
`ssh -L 3000:<IP do contêiner grafana>:3000 root@<vps>` em `http://localhost:3000`.

## Os primeiros 5 minutos, para qualquer push

1. **Leia o sinal** entre colchetes no título do push (`[api]`, `[ao-vivo]`, `[ia]`, `[backup-disco]`, `[deploy]`) e
   vá para a seção dele abaixo.
2. **O cliente está sentindo?** De fora da VPS:

   ```bash
   curl -sS -w '\n%{http_code} %{time_total}s\n' https://api.sports.galaxie.works/health/ready
   ```

   `200` com `"status":"ok"` = API, banco e Valkey de pé. `200` com `"status":"degraded"` = sem Valkey: a API serve,
   mas sem cache e com o limite em modo degradado. `503` = sem Postgres. Sem resposta = API ou VPS fora.
3. **Mudou alguma coisa?** O deploy mais recente costuma ser a causa:

   ```bash
   gh run list --workflow deploy.yml --limit 3
   ```

4. **Mitigue antes de consertar.** Voltar a versão, desligar uma flag no painel (Ajustes) ou pausar um job resolve mais
   rápido que achar o bug. O conserto vem depois, com calma.
5. **Anote a hora (UTC) de cada passo.** Vira a linha do tempo do postmortem.

## Push de diagnóstico (`Galaxie Sports: diagnostico #<issue>`)

Todo alerta que abre ou reabre issue dispara um diagnóstico só leitura da produção. Ele chega como um segundo push, logo
depois do alerta, com o resumo: uso do disco, alertas disparando, serviços com erro (reiniciando ou com
healthcheck reprovado; parado de propósito não conta), trava do deploy (`livre`/`ocupada`), backup (`ok`/`falha`) e o
arquivo. `?` é valor que o script não conseguiu ler.

O relatório completo (SQL, logs, backup, dono e SHA da trava) fica só na VPS, porque o repositório e as issues são
públicos (#2227); a issue recebe só o caminho do arquivo. Para ler, pelo SSH:

```bash
ssh root@<vps> 'ls -t /root/diag | head'               # os mais recentes primeiro; ficam os 30 últimos
ssh root@<vps> 'cat /root/diag/<AAAAMMDDTHHMMSSZ>.txt'  # o nome vem no push e na issue
```

Detalhes (o que vai em cada lugar, as chaves do resumo, retenção) em
[alertas e monitoramento](alertas-e-monitoramento.md#onde-fica-o-diagnóstico-2227).

## Sinal por sinal

| Sinal | Alertas | Primeiro passo |
|---|---|---|
| `api` | `ApiDown`, `SloBurnRateFast` (`api-disponibilidade`, `api-latencia`), monitor externo | Ver se a API responde e se houve deploy; voltar a versão se o deploy for a causa |
| `ao-vivo` | `LiveEventStale`, `LiveTickGap` | Ver se o `live-run` está rodando e se a cota LIVE acabou. No painel "SLOs e orçamento de erro", a linha "Ritmo do ao vivo" mostra a idade do último tick, o intervalo através do deploy e quem é a líder |
| `ia` | `AiCreditExhausted`, `AiSpendNearDailyBudget` | Crédito: recarregar e "verificar agora". Gasto: ver o agente que mais gastou |
| `backup-disco` | `BackupStale`, `BackupCheckFailed`, `RestoreDrillFailed`, `DiskFilling`, `DiskAlmostFull` | Logs do contêiner `backup`; para disco, `df -h` (sem `prune`) |
| `deploy` | "Aviso por push" do `deploy.yml` | Abrir o run: ver se o deploy voltou sozinho para a versão anterior |
| (alertador cego) | `DatasourceError` do Grafana | Ver se o Prometheus está de pé |

### `api`: API fora ou queimando o orçamento

- **`ApiDown`** (o Prometheus não raspa a API há 2 min):

  ```bash
  ssh root@<vps> 'cd /docker/galaxie-sports && docker compose ps api && docker compose logs --tail 100 api'
  ```

  - Contêiner reiniciando em laço: os logs dizem o porquê (banco, variável faltando). Se começou com um deploy,
    volte a versão: `gh workflow run deploy.yml -f sha=<sha anterior> -f force=1 -f chave="$(cat <arquivo da chave>)"` (o SHA anterior está na release
    anterior).
  - Contêiner `healthy` e `curl` de fora com `200`: o problema é entre o Prometheus e a API (rede da stack,
    `METRICS_TOKEN`). O cliente não está sentindo; siga sem pressa.
  - Nada responde, nem o SSH: a VPS caiu. Painel do provedor; o roteiro de VPS perdida está no
    [runbook de DR](exercicio-dr.md#cenários-de-desastre-e-resposta).
- **`SloBurnRateFast`, `slo="api-disponibilidade"`** (5xx ou tempo fora acima de 7,2% na hora): no Grafana, painel
  "Cota, ingestão e API" → "Requisições por rota e status" mostra a rota dos 5xx. Depois:

  ```bash
  ssh root@<vps> 'cd /docker/galaxie-sports && docker compose logs --since 30m api | grep -E "\"statusCode\":5|\"level\":50" | tail -30'
  ```

  Começou num deploy: volte a versão. Uma rota só: veja se dá para desligar a feature no painel.
- **`SloBurnRateFast`, `slo="api-latencia"`** (mais de 6% a 14,4% das rotas principais acima de 1 s): quase sempre é o
  banco ou a VPS saturada.

  ```bash
  ssh root@<vps> 'docker stats --no-stream --format "table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}"'
  ```

  Um job pesado rodando à mão (`docker compose run ...`) é o suspeito número um: pare-o. Valkey fora deixa tudo sem
  cache (`/health/ready` responde `degraded`).

### `ao-vivo`: jogo do plano sem atualização

O push diz o esporte. No Grafana, painel "Cota, ingestão e API":

1. "Cota restante por API": cota LIVE do esporte em zero = o Live Scheduler não tem chamadas. Não há o que consertar
   até a virada do dia UTC; avise quem depende, se for jogo grande.
2. "Tempo desde o último sucesso" do `live-run` (a cada 5 min): parado = o scheduler do ingestor parou.

   ```bash
   ssh root@<vps> 'cd /docker/galaxie-sports && docker compose ps ingestor && docker compose logs --since 20m ingestor | grep -i live | tail -40'
   ```

3. Fonte fora (erros 5xx ou timeouts da api-sports no log): não há o que fazer do nosso lado além de registrar.

A queima do SLO `ao-vivo` não manda push: ela chega no resumo diário e diz se os atrasos do dia somaram demais.

### `ia`: conta sem crédito ou gasto perto do teto

- **`AiCreditExhausted`**: recarregue o saldo no AI Studio (ou troque a chave) e peça "verificar agora" em Ajustes →
  Plataforma → Status dos serviços (cartão do crédito da IA). Os agentes seguem no texto determinístico enquanto isso: nada quebra para o cliente, mas o conteúdo de
  IA para. Ver o [postmortem de 27/10](../postmortems/2026-10-27-ia-sem-credito.md).
- **`AiSpendNearDailyBudget`** (80% do teto do dia): em Ajustes → Plataforma → Status dos serviços, veja o gasto por agente. Um agente fora
  do normal (lote manual, laço de retentativa) tem o teto dele reduzido em Ajustes → Inteligência → IA interna. Não suba o teto sem saber quem gastou: o dia vira
  às 06:00 de Brasília e o alerta resolve sozinho.

### `backup-disco`: backup atrasado, verificação falhando ou disco cheio

- **`BackupStale` ou `BackupCheckFailed`**:

  ```bash
  ssh root@<vps> 'cd /docker/galaxie-sports && docker compose -f compose.dados.yml logs --tail 100 backup && docker compose -f compose.dados.yml exec -T backup ls -lt /backups | head'
  ```

  O `error` do job em Ajustes → Plataforma → Status dos serviços (jobs `pg-backup` e `backup-check`) diz qual parte falhou: dump, conferência
  ou recibo do NAS. Recibo do NAS atrasado: a stack `galaxie-sports-backup-nas` no Portainer do NAS parou. Com a réplica no NAS ([docs/16](../16-implantacao.md)), o dump diário nasce na stack `nas-replica`.
- **`NasDumpStale`** (ou `BackupCheckFailed` com "sem prova de backup recente"): o dump feito na réplica do NAS parou.
  No Portainer do NAS, `NAS_BACKUP_PATH/last_dump.txt` e os logs de `nas-replica-dumper-1`, `-postgres-1` e `-tunnel-1`;
  na VPS, `preparar-replica.sh --status` (slot, conexão, recibos). Cada parada e o que fazer:
  [replica-no-nas.md › Paradas](replica-no-nas.md#paradas). O semanal da VPS continua existindo enquanto isso, e a produção segue no ar nos dois casos.
- **`RestoreDrillFailed`**: o dump mais recente não restaurou. É sério, mas não urgente de madrugada: siga o
  [runbook de DR](exercicio-dr.md) no dia seguinte e confira se o dump de antes restaura.
- **`DiskFilling`** (aviso, acima de 80% por 30 min) e **`DiskAlmostFull`** (crítico, acima de 85%). Com o disco cheio o
  Postgres para em PANIC; o dump antes do migrate também recusa rodar sem deixar max(10% do disco, 5 GB) livres depois
  dele (#2232):

  ```bash
  ssh root@<vps> 'df -h && docker system df'
  ```

  Não rode `docker system prune` nem apague volume: os dumps e o banco estão lá. Imagens antigas dos serviços saem com o
  [`prune-images.sh`](../../infra/vps-telemetry/prune-images.sh) (fica a no ar e a anterior de cada um, também das de
  terceiros da stack); as de fora da lista dele, à mão, com `docker image rm`, só as sem contêiner; dumps antigos, pela rotação do serviço `backup`. O roteiro
  completo, com o que pode sair e em que ordem: [disco-da-vps.md](disco-da-vps.md).

### `deploy`: deploy falhou, foi cancelado ou travou

Abra o link do run no push (ou `gh run list --workflow deploy.yml --limit 3`) e procure as linhas `FAIL`:

- `deploy desfeito: ... de volta e a stack subiu de novo nela`: a produção já está na versão anterior. O cliente não
  sente nada; investigue a falha (o smoke diz o que quebrou) antes de repetir. Se cada merge vai falhar do mesmo jeito,
  desligue o `DEPLOY_AUTO` até a correção, como em 26/10
  ([postmortem](../postmortems/2026-10-26-deploy-tabelas-desfeito.md)).
- `rollback manual`: o deploy tinha migration nova e não voltou sozinho. Siga o comando que o log imprime; a versão
  nova pode estar no ar com problema, então trate como sinal `api`.
- Teto estourado ou cancelado: confira a trava na VPS antes de disparar de novo
  (`ssh root@<vps> 'cat /docker/galaxie-sports/.deploy.lock/owner'`) e o [runbook do deploy](deploy-pelo-github.md#plano-b-contingência).

### Alertador cego: `DatasourceError`

O Grafana não consegue consultar o Prometheus, então nenhum outro alerta chega.

```bash
ssh root@<vps> 'cd /docker/galaxie-sports && docker compose -f compose.obs.yml ps prometheus && docker compose -f compose.obs.yml logs --tail 50 prometheus'
```

Disco cheio derruba o Prometheus primeiro: confira `df -h`. Depois de subir, os alertas que estavam disparando voltam
em 1 a 2 min.

## Job manual longo: contêiner avulso, nunca `exec`

Regra: **`docker compose exec` só para olhar** (um `psql`, um `ls`, um `--plan` curto). Todo trabalho de mais de um
minuto (importação do acervo, carga histórica do #417, recálculo, normalização completa) roda como contêiner avulso:

```bash
cd /docker/galaxie-sports
docker compose run -d --no-deps --name <job> ingestor node dist/cli/<cli>.js <opções>
docker logs -f <job>                                                  # acompanhar; Ctrl+C sai só do log
docker logs <job> > /root/logs/<job>-$(date +%F).log 2>&1 && docker rm <job>   # no fim: guarda o log e remove
```

- **Por quê:** o deploy recria o contêiner do serviço `ingestor`, e um `exec` dentro dele morre junto, com o `/tmp`. Em
  02/11 a importação do acervo foi refeita do zero por isso. O contêiner do `run` é avulso (rótulo `oneoff` do compose):
  o deploy só troca os serviços da lista, com `--no-deps`, e não toca nele.
- **Nada de `nohup ... &` nem log em `/tmp`:** o log fica no Docker enquanto o contêiner existe e vai para `/root/logs/`
  no fim. Sem `--rm`, para o log sobreviver até você guardar.
- **Arquivo de entrada** (pacote, planilha) vai para o bucket privado das tarefas (`galaxie-sports-tasks`, sem leitura
  anônima), num prefixo aleatório `tasks/<id>/`, e o CLI lê de lá (ex.: `assets:acervo --pacote
  s3://galaxie-sports-tasks/tasks/<id>/…`). Nunca `docker compose cp` para dentro do contêiner, nem o bucket de assets.
- **Antes de um deploy no meio do job:** não precisa esperar. Se o próprio contêiner avulso cair (VPS reiniciou), rode
  de novo: os CLIs longos são idempotentes e retomam (cursores em `ops.sync_cursor`).
- O espelho de assets não é mais religado pelo deploy: roda só como job do scheduler (`assets-mirror`), com cursor por
  tipo de asset, e retoma de onde parou. Para rodar mais vezes por dia, mude `SCHEDULE_ASSETS_MIRROR` no painel
  (Ajustes → Plataforma → Agenda dos jobs), por exemplo `30 */3 * * *`.
- Os que já têm tipo na fila (acervo, espelho, carga histórica, backfills) vão para a fila, e o serviço `worker` os
  executa, drenando no deploy ([tarefas](tarefas.md#o-worker)). O contêiner avulso fica para o que ainda não tem tipo.

## Uso por contêiner (memória e CPU)

Medição do #533 para fechar `mem_limit` e `cpus` por serviço. Um coletor na VPS (`/root/stats/collect.sh`, cron de cada
minuto, só até 12/11/2026 UTC) grava o `docker stats` de todos os contêineres, com a hora em UTC, num CSV por dia:
`/root/stats/docker-stats-AAAA-MM-DD.csv`, com as colunas `hora,nome,uso / limite,% do limite,% de CPU` (CPU em % de
**uma** vCPU: 200% = as 2 vCPU cheias). O pico de verdade é em dia de rodada cheia (sábado e domingo).

```bash
ssh root@<vps> '/root/stats/summarize.sh'                                       # tudo desde o início
ssh root@<vps> 'DE=2026-11-07 ATE=2026-11-08 /root/stats/summarize.sh'          # só o fim de semana (dias UTC)
```

Sai uma linha por contêiner (limite, pico, p95 e média de memória em MiB, `uso/lim` = pico sobre o limite, pico, p95 e
média de CPU) e, no fim, a soma de todos por instante: o pico dessa soma é o que tem de caber nos 7,9 GB. Para a conta
direta do CSV, sem o script (pico de memória por contêiner, em MiB):

```bash
cat /root/stats/docker-stats-*.csv | awk -F, '{ split($3, u, " / "); m = u[1] + 0
  if (u[1] ~ /GiB/) m *= 1024; else if (u[1] ~ /KiB/) m /= 1024
  if (m > max[$2]) max[$2] = m } END { for (c in max) printf "%8.0f MiB  %s
", max[c], c }' | sort -rn
```

Contêiner fora da stack (`traefik`, `openobserve`, `galaxie-remote-*`) também aparece: divide a mesma RAM. Memória do
host sem o Docker (e a CPU dele, em janelas de 10 min) vem do `sar`: `sar -r -f /var/log/sysstat/saDD` (`DD` = o dia do
mês). Acabada a medição, apague a linha do cron (`crontab -e`) e guarde os CSVs; fonte dos scripts:
`infra/ops/vps-stats/`.

## Depois

- **Resolveu?** O push avisa quando o alerta resolve. Confira no painel "SLOs e orçamento de erro" quanto do orçamento
  o episódio gastou.
- **Postmortem** quando: o cliente sentiu por mais de 15 min, o episódio gastou 20% ou mais do orçamento de um SLO, ou
  houve perda de dado. Copie o [template](../postmortems/_template.md) para `docs/postmortems/AAAA-MM-DD-<assunto>.md`,
  sem culpados e com fonte em cada afirmação.
- **Alerta sem ação útil** (falso positivo, ou nada a fazer): ajuste o alerta no mesmo dia. Push que ninguém precisa
  ler ensina a ignorar push.
