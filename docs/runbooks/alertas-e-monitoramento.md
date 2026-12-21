# Alertas e monitoramento: push, resumo diário, issue no GitHub e monitor externo

> `$VPS` nos comandos é o alvo SSH da produção, sem IP no repositório: `VPS="$(gh variable get VPS_SSH_TARGET --env producao)"` (`root@<ip>`).

Como os alertas de produção chegam ao dono, o que cada um quer dizer e como ligar os canais. Desde o lote 1 da
auditoria de 28/10/2026.

## Visão geral

| Camada | Onde roda | O que vê | Canal |
|---|---|---|---|
| Prometheus + Grafana | Na própria VPS | Banco, jobs, ao vivo, IA, backup, disco, processo da API | Push (ntfy) na hora para o crítico; resumo diário por e-mail para o resto; uma issue no GitHub por alerta |
| Workflow de deploy | GitHub Actions | Deploy falho, cancelado ou travado (teto de 45 min) | Push (ntfy) pelo mesmo tópico |
| Produção atrasada | GitHub Actions (`producao-atrasada.yml`, a cada 2 h) | A versão no ar atrás da main há mais de 2 h, sem deploy rodando (deploy verde sem publicar, trava presa) | Issue `alerta` e push (ntfy) |
| Monitor externo | Better Stack (fora da VPS) | Site e API vistos da internet; a VPS inteira fora do ar. Página pública em status.galaxie.works | E-mail (e app da Better Stack) |

O alertador mora na mesma VPS que vigia: se a VPS cair, ele cai junto. Por isso o monitor externo é parte do desenho,
não um extra.

## Os 5 sinais graves (push na hora)

Só alerta `severity: critical` vira push. Cada um tem o rótulo `sinal`, que aparece na notificação.

| Sinal | Alerta | Dispara quando |
|---|---|---|
| `api` | `ApiDown` | O Prometheus não raspa a API há 2 min |
| `api` | `WebDown` | O Prometheus não raspa o site ou o console há 5 min (o site caído mostra a página de manutenção, que parece no ar para quem olha só a API; #2247) |
| `api` (de fora) | Monitores da Better Stack | Site, API ou assets sem resposta para a internet |
| `api` (SLO) | `SloBurnRateFast` com `slo` `api-disponibilidade` ou `api-latencia` | A API gasta o orçamento de erro rápido demais: 2% dele em 1 h ou 5% em 6 h ([docs/14](../14-slos-e-error-budget.md)) |
| `api` | `HostMemoryCritical` | Memória real do host acima de 90% por 5 min, com só 2 GB de swap: o próximo passo é o kernel matar processo |
| `ao-vivo` | `LiveEventStale` | Jogo do plano do ao vivo (`coverage="poller"`) sem atualização há mais de 2 intervalos do poller, contados no máximo desde o apito. Jogo fora do catálogo ou de esporte sem ao vivo (`coverage="clock"`) não alerta: o relógio o põe em andamento pelo horário e a fonte só confirma na reconciliação ou na agenda D-1 |
| `ao-vivo` | `LiveTickGap` | Há jogo em andamento (janela do plano aberta) e o último tick do `live-run` (do `live-sports` fora do futebol), de qualquer cópia, passou de 60 s (7 min fora do futebol, que não tem reserva; ou de 2 intervalos do plano, quando o plano espaça mais) por 1 min. Meio-tempo, orçamento do dia e espera depois de erro da fonte não contam. Olha o runner parado, antes de o jogo ficar atrasado: deploy do `live` que não passou o bastão aparece aqui |
| `ia` | `AiCreditExhausted` | A checagem horária do crédito voltou `fail`: conta sem crédito (402, cota/billing) ou chave recusada (401/403) |
| `ia` | `AiSpendNearDailyBudget` | Gasto do dia de orçamento em 80% ou mais do `AI_DAILY_USD_BUDGET` efetivo |
| `backup-disco` | `BackupStale`, `NasDumpStale`, `BackupCheckFailed`, `RestoreDrillFailed`, `DiskFilling`, `DiskAlmostFull` | Backup atrasado (VPS sem dump há 26 h e NAS há 32 h), dump da réplica do NAS sem recibo novo há 32 h, só enquanto `BACKUP_DUMP_SOURCE=nas` ([replica-no-nas.md](replica-no-nas.md)), verificação ou ensaio falhando, disco acima de 80% (aviso) e de 85% (crítico): o que ocupa o disco e como liberar sem perder backup em [disco-da-vps.md](disco-da-vps.md) |
| `deploy` | Passo "Aviso por push" do `deploy.yml` | Deploy falhou, foi cancelado ou estourou o teto de 45 min |
| (alertador cego) | `DatasourceError` do Grafana | O Grafana não consegue consultar o Prometheus |

O push repete a cada 3 h enquanto o alerta durar e avisa quando resolve. Todo crítico também entra no resumo diário.

### Serviços fora do ar e serviços pausados (#2247)

`ServiceDown` (worker e webhooks) e `LiveDown` (nenhuma cópia do `live` no ar) são avisos do resumo diário, não push.
Os serviços parados por ordem do dono não alertam: o Prometheus lê `ALERT_PAUSED_SERVICES` (padrão
`live worker webhooks ingestor agents`, no `compose.obs.yml`) e o `entrypoint.sh` grava a série `galaxie_service_paused`
de cada um. A série cala tudo o que só dispara porque o serviço está parado: `ServiceDown`, `LiveDown`,
`WebhookWorkerDown`, `LiveEventStale` e `LiveTickGap` (live), `ExploreSummaryStale` (ingestor) e o
`SchedulerHeartbeatStale` e o `JobOverdue` dos componentes pausados. Os SLOs `ao-vivo` (live, sem amostra enquanto pausado) e `frescor-diario` (ingestor, conta o tempo pausado como ok) não gastam orçamento com o serviço pausado e não disparam `SloBurnRateFast`, `SloBurnRateSlow` nem `ErrorBudgetExhausted` enquanto o serviço está na lista. Falha de job que roda (`JobFailingRepeatedly`)
continua alertando. Religou um serviço? Tire-o da lista (variável no `.env` da VPS) e recrie o Prometheus: com o
mesmo SHA no ar o deploy termina em SKIP, então rode o deploy do obs com `FORCE=1` ou, na VPS,
`docker compose -f compose.obs.yml up -d prometheus`. Parou de novo, volte-o à lista do mesmo jeito. Para ver o que
está calado: `galaxie_service_paused` no Prometheus.
O primeiro passo de cada sinal está no [runbook de on-call](on-call.md).

### Alertas abertos há mais de 72 h (#2296)

O painel **Galaxie Sports · SLOs e orçamento de erro** (`galaxie-slo`) termina com a tabela "Alertas abertos há mais de
72 h": nome, gravidade, há quanto tempo a condição dura e os rótulos que separam um alvo do outro. Alerta que fica
vermelho por dias esconde o próximo. Para cada linha, resolva a causa, corrija a regra ou, se o serviço está parado por
ordem do dono, ponha-o em `ALERT_PAUSED_SERVICES`. A tabela vazia é o normal. A contagem zera se o Prometheus for
recriado sem o volume `promdata`, se ficar mais de 1 h fora do ar ou se os rótulos do alerta mudarem.

## Resumo diário (e-mail, 08:00 de Brasília)

O resto é `severity: warning` e sai num e-mail só, uma vez por dia, entre 08:00 e 08:15 de Brasília, com o que está
disparando naquela hora. O que disparou e resolveu de madrugada fica no histórico do Grafana, não no e-mail.

| Alerta | Quer dizer |
|---|---|
| `CpuStealHigh` | O provedor tira mais de 30% da CPU da VPS por 10 min (#2243) |
| `HostMemoryHigh` | Memória real do host acima de 80% por 10 min |
| `WebRestarted` | Site ou console começou de novo no mesmo contêiner nas últimas 24 h, quase sempre por falta de memória. Deploy e recriação não contam; `docker restart` e reinício da máquina contam (#2766) |
| `JobOverdue` | Job sem sucesso há mais de 2 intervalos da agenda efetiva (painel > env > padrão), com piso de 30 min; não conta enquanto há execução em andamento (o `live-run` fica no ar a janela inteira do ao vivo) |
| `SchedulerHeartbeatStale` | O scheduler do ingestor ou dos agentes não relata em `ops.runtime_env` há 10 min |
| `JobFailingRepeatedly` | Job com 3 falhas seguidas (saiu do push: o que importa nele já tem sinal próprio) |
| `ChangeFeedStalled` | Cache da demo, webhooks ou purge do cache da API (`api:cache-purge`) atrasados mais de 10 min (saiu do push pelo mesmo motivo) |
| `WebhookWorkerDown`, `WebhookDeadLetters`, `WebhookEndpointFailing`, `WebhookDeliverySlow` | Webhooks para clientes: worker parado (entrega vencida há 5 min), DLQ crescendo, endpoint com 5+ falhas seguidas, p95 acima de 30 s. O que fazer em cada um: [webhooks.md](webhooks.md#alertas) |
| `TarefaPendenteAntiga` | Tarefa da fila pronta há mais de 1 h sem worker pegar, por tipo: worker fora do ar ou tarefa longa na frente ([contrato](../../packages/db/README.md#fila-de-tarefas)) |
| `VarDetailUnknown` | Lance de VAR dos últimos 7 dias com um `detail` que o contrato não conhece (`galaxie_var_unknown_details`, rótulo `detail`): sai com `var_outcome = other`, peso 40 e o texto do fornecedor. Acrescente o texto em `VAR_DETAILS` (`packages/contracts/src/events.ts`) apontando para um veredito que já existe, e as traduções do demo e dos widgets (os testes cobram as duas). Um veredito novo em `VAR_OUTCOMES` (com peso em `VAR_OUTCOME_WEIGHT`, `apps/api/src/events/timeline.ts`) é valor novo de enum na resposta: o check de contrato acusa quebra e a decisão é do Wagner. VAR de gol anulado com texto novo já derruba o gol pela regra de prefixo |
| `ExploreSummaryStale` | Resumo da home Explorar (`core.explore_summary`) sem recálculo há mais de 30 min, ou nunca gravado: a API segue servindo o resumo velho (até 24 h; sem resumo ou acima disso monta a home na requisição, a consulta pesada que estoura o `statement_timeout`). Veja o job `explore-summary` ([pacote](../../packages/explore/README.md)) |
| `ChangeFeedGapAbandoned` | O SSE ou o purge do cache desistiu de um id do change feed (90 s e releitura sem ele): mudança pode ter faltado. Ids no log da API |
| `ApiRouteLatencyP99High` | Uma rota com tráfego (≥ 30 req/min) com p99 acima de 1 s por 15 min (fora `/metrics`, `/health`, `/internal`) |
| `ApiLatencyP95High` | p95 das rotas de cliente acima de 150 ms por 10 min, só com tráfego (≥ 0,2 req/s, fora `/metrics`, `/health`, `/internal`). Com menos que isso o cache do ao vivo (10 s) nunca está quente e o p95 seria a requisição mais lenta da janela (#450) |
| `SseProcessLimitReached` | O teto de streams SSE do processo (`SSE_MAX_CONNECTIONS`) estourou e clientes receberam 503 |
| `ChatDeliverySlow`, `ChatSendErrors` | Chat ao vivo: p95 da entrega (gravação até as conexões) acima de 3 s por 5 min, ou mais de 2% dos envios com 5xx. Painel e teste de carga: [chat-carga.md](chat-carga.md) |
| `AiCreditCheckStale` | A checagem de crédito não roda há 3 h (contêiner `agents` fora?) |
| `SloBurnRateSlow` | Um SLO gasta o orçamento devagar demais: 10% dele em 1 dia ou em 3 dias ([docs/14](../14-slos-e-error-budget.md)) |
| `SloBurnRateFast` com `slo="ao-vivo"` | Queima rápida do SLO do ao vivo (o push do ao vivo é o `LiveEventStale` e o `LiveTickGap`) |
| `ErrorBudgetExhausted` | O orçamento de 28 dias de um SLO acabou: vale a política de congelar features do componente |
| `RawEndpointOverdue` | Um endpoint da api-sports sem busca no raw além do período do mapa de frescor + 12 h ([docs/03 §11.1](../03-ingestao-e-economia-de-chamadas.md#111-mapa-de-frescor)), com o job que o renova no rótulo `job_name`. "Nenhuma busca no raw" = o endpoint nunca entrou na fila. Veja `ops.job_run` do job, os cursores do endpoint em `ops.sync_cursor` e a cota DAILY. Nos endpoints do `sync:mirror`, o período é o do painel (Ajustes → Dados → Espelho da api-sports, [docs/03 §11.5](../03-ingestao-e-economia-de-chamadas.md#115-espelho-configurável-pelo-painel)): período aumentado de propósito também muda o limite do alerta. Só alerta com o job que renova ligado (`galaxie_job_expected_interval_seconds`): rotina desligada no painel não tem quem busque (#1941) |
| `QuotaBelow20Percent`, `FootballRawStale`, `RestoreDrillStale`, `NodeExporterDown`, `MetricsCollectorDown` | Como antes |

Sem SMTP configurado, o resumo sai no push com prioridade baixa. Sem push configurado, o crítico sai por e-mail na
hora.

## Ligar o push (ntfy)

O ntfy.sh é gratuito e não pede conta: quem conhece o nome do tópico lê e publica nele. O nome é a senha, então ele
precisa ser longo e aleatório, e não vai para o repositório.

1. Gere o nome do tópico na sua máquina:

   ```bash
   echo "galaxie-$(openssl rand -hex 16)"
   ```

2. No celular, instale o app **ntfy** (iOS ou Android), toque em **+** e assine esse tópico no servidor `ntfy.sh`.
   No Android, deixe as notificações de prioridade alta tocarem mesmo no "Não perturbe", se quiser.
3. No `.env` da VPS (`/docker/galaxie-sports/.env`), acrescente:

   ```dotenv
   ALERT_NTFY_URL=https://ntfy.sh/galaxie-<o que o passo 1 gerou>
   ```

4. Recrie o Grafana e confira o log:

   ```bash
   cd /docker/galaxie-sports && docker compose -f compose.obs.yml up -d grafana && docker compose -f compose.obs.yml logs grafana | grep alertas
   ```

   Esperado: `alertas por push ligados (ntfy): crítico na hora`.
5. No GitHub, em Settings → Environments → `producao` → Secrets, crie `ALERT_NTFY_URL` com a mesma URL. É o aviso de
   deploy travado.

`ALERT_NTFY_TOKEN` só é necessário com servidor ntfy próprio ou tópico reservado (plano pago do ntfy.sh). Com ele, o
Grafana e o workflow mandam `Authorization: Bearer <token>`.

### Testar

- **Push do Grafana:** abra o Grafana pelo túnel (`ssh -L 3000:<IP do contêiner grafana>:3000 root@<vps>`, depois
  `http://localhost:3000`), vá em Alerting → Contact points → `push-imediato` → Test. Chega um push de prioridade alta.
- **Direto no tópico**, sem o Grafana (confere o app e o tópico):

  ```bash
  curl -H "Title: teste Galaxie" -d "push de teste" "$ALERT_NTFY_URL"
  ```

- **Deploy:** o passo só roda quando o deploy falha. Para conferir o secret, rode o mesmo `curl` acima com a URL do
  secret.

## Ligar o resumo por e-mail

No `.env` da VPS:

```dotenv
ALERT_EMAIL_TO=voce@exemplo.com          # vários: separados por ;
ALERT_EMAIL_FROM=alertas@exemplo.com     # remetente aceito pelo SMTP
ALERT_SMTP_HOST=smtp.exemplo.com:587     # host:porta; STARTTLS quando o servidor oferece
ALERT_SMTP_USER=alertas@exemplo.com
ALERT_SMTP_PASSWORD=<senha de app do SMTP>
```

Depois `docker compose -f compose.obs.yml up -d grafana` (log: `alertas por e-mail ligados`) e Alerting → Contact points →
`email-operacao` → Test.

## Issue no GitHub por alerta

Todo alerta do Grafana, crítico ou não, abre uma issue em `galaxie-works/galaxie-sports` na hora, e a issue fecha
sozinha quando o alerta resolve. É o registro do incidente no board e o ponto de partida para investigar. Não troca o
push nem o e-mail: os três canais correm juntos.

Como funciona: o contato `issue-github` do Grafana (`infra/observability/grafana/alerting/github.yml`) chama a API de
`workflow_dispatch` do workflow **Alerta do Grafana** (`.github/workflows/alerta-grafana.yml`) com o envio em JSON
(template `galaxie.github.payload`). A rota agrupa por nome de alerta (`alertname` e `prometheus_alert`): um envio traz
todos os alertas daquele nome, disparando e resolvidos, e vira um run só. Antes era um run por alerta, e em 05/12 os 96
`RawEndpointOverdue` resolvendo juntos encheram a fila do Actions na frente do CI (#1976). O workflow tem uma fila
única (`concurrency: alerta-grafana`) e roda `infra/ops/alerta-lote.sh`, que passa cada alerta do envio ao
`infra/ops/alerta-issue.sh`. Este, para cada alerta:

| Chega | Issue aberta do mesmo alerta? | Faz |
|---|---|---|
| `firing` | Não | Abre a issue |
| `firing` | Sim | Nada (o Grafana repete a cada 12 h) |
| `resolved` | Sim | Comenta a hora e fecha como concluída |
| `resolved` | Não | Nada |

"Mesmo alerta" é a fingerprint do Grafana (a mesma para os mesmos rótulos), guardada num comentário escondido no corpo
da issue (`<!-- alerta-grafana fingerprint=… -->`). Fechar a issue à mão antes de resolver é seguro: se o alerta
continuar disparando, abre outra em até 12 h.

Quando a série some em vez de voltar ao normal (endpoint que saiu do espelho, rotina desligada), o Grafana não manda o
`resolved` e a issue fica aberta. O workflow **Issues de alerta que sobraram** (`.github/workflows/alertas-sobras.yml`,
a cada 6 h, ou à mão) pede ao `diagnostico.sh` da VPS a lista dos alertas vivos do Prometheus (disparando ou pendentes) e
roda `infra/ops/alerta-sobras.sh`. O script fecha, com um comentário, a issue de alerta do Prometheus que não casa com
nenhum alerta vivo: mesmo nome e os rótulos do alerta iguais aos da tabela da issue. Fica de fora a issue mexida nas
últimas 2 h e a que não vem do Prometheus. Não fecha nada (e o workflow fica vermelho) quando o Prometheus não responde,
subiu há menos de 10 min ou ainda não avaliou todos os grupos de regras (logo depois de reiniciar ele devolve a lista
vazia), nem quando haveria mais de 10 issues para fechar de uma vez (`MAX_CLOSE`): aí a lista é mais suspeita que as
issues. Nesse caso confira os alertas no Prometheus e rode o workflow de novo (#1941).

Como reconhecer as issues:

- rótulo `alerta` (e `critico` também quando `severity=critical`);
- título `Alerta: <nome> [sinal] job=… serviço=…`, o mesmo texto da linha do push (ex.: `Alerta: ApiDown [api]`);
- autor `github-actions[bot]`.

Para listar as abertas: `gh issue list --label alerta --state open`.

### Ligar

1. No GitHub, crie um token em Settings → Developer settings → Personal access tokens → **Fine-grained tokens** →
   Generate new token:
   - Resource owner: `galaxie-works`; Repository access: **Only select repositories** → `galaxie-sports`;
   - Repository permissions: **Actions: Read and write** (Metadata: Read-only vem junto). Nada mais;
   - validade: até 1 ano, com lembrete para renovar.

   O token só dispara workflows deste repositório; não lê nem grava código. Ele fica só no `.env` da VPS.

   Disparar workflow inclui o Deploy e o Trem de merge, e o token é da mesma conta que dispara todo o resto. Por isso o
   disparo privilegiado pede a chave de disparo (secret `DEPLOY_DISPATCH_KEY` do ambiente `producao`, que o Grafana não
   tem). Com este token sozinho, nunca sai um SHA escolhido, `force=1` ou `skip_ci_check=1`, e nunca o Trem de merge,
   nem por um branch antigo (#2228; [deploy-pelo-github.md › Chave de disparo](deploy-pelo-github.md#chave-de-disparo)).
   O que sobra é o Deploy comum, que não é só o que o automático faria: publica o head verde da `main` por cima de uma
   volta de versão proposital, e `project=obs` publica o obs da `main` na hora (o automático também o publica, logo depois
   dos apps). Pedir a chave em todo disparo manual é decisão do dono.
2. No `.env` da VPS (`/docker/galaxie-sports/.env`):

   ```dotenv
   ALERT_GITHUB_TOKEN=github_pat_...
   # ALERT_GITHUB_REPO=galaxie-works/galaxie-sports   # padrão
   ```

3. Recrie o Grafana e confira o log:

   ```bash
   cd /docker/galaxie-sports && docker compose -f compose.obs.yml up -d grafana && docker compose -f compose.obs.yml logs grafana | grep alertas
   ```

   Esperado: `alertas no GitHub ligados (galaxie-works/galaxie-sports): uma issue por alerta`.

O workflow precisa estar na `main` antes do passo 3: o Grafana dispara a versão da `main`.

### Testar

- **Só o workflow:** Actions → Alerta do Grafana → Run workflow, com o payload abaixo. Abre a issue de teste; rode de
  novo trocando `firing` por `resolved` e ela fecha.

  ```json
  {"status":"firing","fingerprint":"00000000beef","name":"Teste","detail":"Teste [manual]","severity":"warning","summary":"Teste do canal","startsAt":"2026-10-29T12:00:00Z","endsAt":"0001-01-01T00:00:00Z","url":"","labels":{"prometheus_alert":"Teste"}}
  ```

- **Do Grafana ao GitHub:** pelo túnel, Alerting → Contact points → `issue-github` → Test. Abre uma issue com o alerta
  de teste do Grafana (feche à mão: o teste não manda o `resolved`).
- **Sem issue?** Veja o log do Grafana (`docker compose -f compose.obs.yml logs grafana | grep -i webhook`): 401 é token errado ou
  vencido; 403 é token sem Actions: write no repositório; 404 é o workflow fora da `main` ou repositório errado; 422 é
  input recusado. Depois, a execução em Actions → Alerta do Grafana.

## Reabertura e diagnóstico automático

- **Alerta que volta em até 24 h** reabre a issue fechada com a mesma fingerprint, em vez de abrir outra. Ele comenta
  "Disparou de novo" e conta as vezes no título (`(3×)`). Antes, um alerta que oscilava (ex.: `LiveEventStale` no fim
  de semana de 31/10) abria uma issue por ocorrência.
- **Ao abrir ou reabrir**, o `alerta-issue.sh` dispara o workflow **Diagnóstico de alerta** (`diagnostico.yml`), um
  diagnóstico **só leitura** da produção, com estas seções:
  - alertas disparando;
  - contêineres e disco;
  - a parte específica do alerta: plano do ao vivo e jogos parados, SLO por janela, execuções do job, p95 por rota e
    consultas lentas, gasto de IA, cota, disco ou backup.

  O relatório completo fica só na VPS, em `/root/diag/`; a issue recebe só um ponteiro e o resumo vai por push. Ver
  [Onde fica o diagnóstico](#onde-fica-o-diagnóstico-2227).

**Como a ponte funciona:**

- O workflow roda no ambiente `producao` com a chave `VPS_DIAG_SSH_KEY`.
- O script roda o SQL como `galaxie_diag` (`set role`; só leitura em `ops` e `core`, `pg_monitor`), nunca como
  superusuário, e cada chamada ao `docker compose` tem teto de 120 s: se o cliente cair, nada fica órfão (#2271).
- No `authorized_keys` da VPS, essa chave só roda `/docker/galaxie-sports/diagnostico.sh`
  (`command="…",restrict`: sem shell, sem PTY e sem túnel). O script é o `infra/vps-telemetry/diagnostico.sh`, e o
  deploy grava a versão do SHA publicado.
- O pedido (ex.: `JobFailingRepeatedly job=recap-run`) vai como texto, validado no workflow e no script, e só escolhe um
  bloco de consultas fixas. O SQL roda em transação somente leitura.

Rodar à mão, ou de uma sessão:

```bash
gh workflow run diagnostico.yml -f alerta="LiveEventStale sport=football" -f issue=513
```

Trocar a chave:

1. Gere um par novo e ponha a pública no `authorized_keys` com a mesma linha `command=…,restrict`. O backup de antes da
   primeira chave é `authorized_keys.bak-pre-diag-20261102`.
2. Rode `gh secret set VPS_DIAG_SSH_KEY --env producao < chave` e apague a linha antiga.

### Onde fica o diagnóstico (#2227)

O repositório é público, então o texto do diagnóstico não sai da VPS (decisão do dono em 16/12/2026, #2227). Antes, o
resumo ia comentado na issue e o log do job mostrava o tamanho; a issue chegou a trazer resultado de SQL, alertas,
disco, erros dos serviços, linhas do backup e dono e SHA da trava de deploy, um retrato da produção para qualquer um.

| Onde               | O que aparece                                                                                       |
| ------------------ | --------------------------------------------------------------------------------------------------- |
| VPS, `/root/diag/` | O relatório completo, em `<AAAAMMDDTHHMMSSZ>.txt` (UTC). Pasta `700`, arquivo `600`: só o root lê    |
| Push (ntfy)        | Título `Galaxie Sports: diagnostico #<issue>` (ou `manual`; ASCII, como o do deploy) e o resumo em linhas legíveis           |
| Issue (pública)    | Só o ponteiro: `Diagnóstico gravado na VPS em /root/diag/<ts>.txt (leitura só por SSH). Resumo enviado por push.` |
| Log do job         | Só se o arquivo foi gravado e, se o ssh falhou, uma categoria fixa (chave recusada, host key, sem conexão, tempo esgotado); nunca o texto do erro nem o resumo |

- **Retenção:** o próprio `diagnostico.sh` cria a pasta na primeira execução e guarda os **30** diagnósticos mais
  recentes (só os `<data>.txt`; outro arquivo na pasta fica); o mais velho sai a cada diagnóstico novo. Dois
  diagnósticos no mesmo segundo não se sobrescrevem: o segundo ganha o PID no nome. A gravação é atômica (temporário
  e link): disco cheio ou escrita truncada dão `arquivo=nao_gravado`, nunca um arquivo pela metade. A pasta antiga
  `diagnosticos/` na pasta da stack (o formato anterior) não é mais escrita e pode ser apagada à mão.
- **O resumo** é o único texto que o script imprime: linhas `chave=valor` estáveis, que o workflow ainda passa pelo
  filtro `infra/ops/diagnostico-resumo.sh` (chave fora da lista ou valor fora do formato não passa). Valor que o script
  não conseguiu ler sai como `?`.

  | Chave                     | Valor                                                                                 |
  | ------------------------- | ------------------------------------------------------------------------------------- |
  | `disco_pct`               | uso do disco `/`, em %                                                                |
  | `alertas_ativos`          | alertas disparando no Prometheus                                                      |
  | `servicos_com_erro`       | serviços reiniciando ou com healthcheck reprovado; `?` se algum dos três projetos não respondeu (parado de propósito não conta) |
  | `servicos_com_erro_nomes` | os nomes deles, separados por vírgula (vazio se nenhum)                               |
  | `trava_deploy`            | `livre` ou `ocupada` (sem dono nem SHA)                                               |
  | `backup`                  | `ok` (pg-backup com sucesso em 26 h ou dump do NAS em 32 h, a conta do `BackupStale`) ou `falha` |
  | `arquivo`                 | o caminho em `/root/diag/`                                                            |

  Exemplo (fictício) do corpo do push:

  ```text
  Alerta: DiskAlmostFull
  Disco: 91% usado
  Alertas disparando: 1
  Serviços com erro: 0
  Trava do deploy: livre
  Backup: ok (sucesso recente)
  Arquivo: /root/diag/20261216T210000Z.txt
  ```

- **Sem o secret `ALERT_NTFY_URL`** (ambiente `producao`, o mesmo do aviso de deploy), o push não sai: o log do job
  avisa e o comentário da issue diz para ler o arquivo. Se o ssh não chegar à VPS ou o pedido for recusado, a issue e
  o push dizem só que o diagnóstico não rodou.

Para ler (com o alvo da VPS em `$VPS`, como nos outros comandos deste runbook):

```bash
ssh "$VPS" 'ls -t /root/diag | head'
ssh "$VPS" 'cat /root/diag/20261216T210000Z.txt'
```

## Produção atrasada (`ProducaoAtrasada`)

Entre 30/10 e 02/11/2026 os deploys terminaram verdes sem publicar e ninguém soube até olhar a VPS. Este alerta avisa
quando a produção fica para trás da main por mais de 2 h com o deploy parado. Não é pelo Prometheus: o alertador da VPS
cairia junto com ela. Quem vigia é o workflow **Produção atrasada** (`.github/workflows/producao-atrasada.yml`), no
GitHub, a cada 2 h (`infra/ops/producao-atrasada.mjs`, testes em `producao-atrasada.test.mjs`). Com o limite de 2 h e a checagem a cada 2 h, o aviso chega até cerca de 4 h depois do merge que ficou de fora (#2264).

**Como decide:**

1. Calcula o `in-<hash>` esperado de cada imagem (`api`, `demo`, `ingestor`) no HEAD da main, com `infra/ops/image-hash.sh`,
   a mesma fórmula do `docker.yml` e do `deploy-gh.sh`.
2. Lê o que roda: `GET https://api.sports.galaxie.works/version` e `GET https://sports.galaxie.works/api/version`
   (`image_hash`). O ingestor não tem endpoint público; vale o que a release `deploy-*` mais recente diz que publicou.
3. Compara **hash, não SHA**. Merge que só muda docs, workflow ou a pasta de outra imagem não muda o hash, então não é
   atraso e não alerta.
4. O relógio das 2 h começa no **primeiro commit da main que mudou a imagem depois da versão que roda**, não no HEAD.
   Com merges em sequência, o relógio do HEAD reiniciaria a cada um e uma produção parada nunca alertaria.
5. Há execução do `deploy.yml` em andamento (criada há menos de 100 min): nada. O atraso está sendo resolvido.

**O que acontece:**

| Situação | Faz |
|---|---|
| Atraso de mais de 2 h, sem deploy rodando | Abre (ou reabre, se fechada há menos de 24 h) a issue `Alerta: ProducaoAtrasada` com o rótulo `alerta` (diagnóstico só leitura comentado) e manda o push pelo ntfy. A issue aberta não gera push novo a cada checagem |
| API, demo e ingestor lidos e no hash da main | Fecha a issue sozinha |
| Atraso de menos de 2 h, deploy rodando, ou alguma leitura falhou (`/version` fora do ar, release ilegível) | Nada: a issue aberta segue aberta até as três leituras baterem (API fora do ar é do `ApiDown`) |

O push usa os secrets `ALERT_NTFY_URL` e `ALERT_NTFY_TOKEN` do ambiente `producao`, os mesmos do aviso do `deploy.yml`.
Sem o secret, fica a issue e o e-mail do GitHub. Como não passa pelo Grafana, não entra no resumo diário por e-mail
(o resumo é só dos alertas do Grafana): o registro é a issue e o push.

**O que olhar quando dispara** (nesta ordem):

1. **Último run do `deploy.yml`:** `gh run list --workflow deploy.yml --limit 5`. Um run verde que não publicou
   (o passo "Deploy na VPS" diz `nada a publicar` ou o gate disse `go=false`) ou um run vermelho/cancelado diz onde
   parou. Run vermelho: o log do passo "Deploy na VPS" e o aviso por push de quando falhou.
2. **O CI e as imagens do HEAD:** `gh run list --branch main --limit 6`. Sem CI verde do HEAD o deploy automático não
   sai (o gate espera `ci.yml` e `docker.yml` verdes). Com merges mais rápidos que o CI, o gate pula commit após commit.
   Corrija a main ou dispare à mão: `gh workflow run deploy.yml`.
3. **`DEPLOY_AUTO`:** `gh variable list`. Sem `DEPLOY_AUTO=on` o deploy automático não roda (plano B ligado).
4. **A trava da VPS:** `ssh "$VPS" 'cat /docker/galaxie-sports/.deploy.lock/owner'`. Trava de deploy morto
   com mais de 90 min é tomada pelo próximo deploy; antes disso, o [runbook do deploy](deploy-pelo-github.md#plano-b-contingência)
   diz como liberar. O diagnóstico automático traz a trava e a imagem de cada serviço no relatório que fica na VPS
   (`/root/diag/`, ver [Onde fica o diagnóstico](#onde-fica-o-diagnóstico-2227)); o push diz só se a trava está ocupada.
5. **O que roda de fato:** `ssh "$VPS" 'cd /docker/galaxie-sports && docker compose ps -a --format "{{.Service}}: {{.Image}} ({{.Status}})"'`.
   Compare com o `image_hash` do `/version`. Contêiner com tag antiga e deploy verde: o swap falhou, ver o log do passo.
6. Publique de novo com `gh workflow run deploy.yml` (SHA já no ar precisa de `-f force=1` e da
   [chave de disparo](deploy-pelo-github.md#chave-de-disparo), `-f chave="$(cat <arquivo da chave>)"`). A issue fecha na checagem
   seguinte (até 30 min) quando a versão alcançar a main.

**Limites conhecidos:**

- O ingestor é lido da release `deploy-*`, não do processo. Ele reflete o que o último deploy publicou: um ingestor
  trocado ou parado à mão fora do deploy não aparece, e uma release que falhou ao ser publicada (`release não publicada`
  no passo "Notas de versão") pode dar falso atraso do ingestor. Se a release ficar ilegível de vez (formato das notas
  mudou; hoje é o marcador `galaxie-versions` no fim das notas), a execução avisa `ingestor sem leitura` e uma issue aberta não fecha sozinha: feche à mão e ajuste
  `ingestorDaRelease`.
- A versão que roda é procurada nos últimos 120 commits que mexeram na imagem. Fora disso (ou com uma tag que não veio
  do CI), o atraso é contado desde o commit mais antigo olhado e a mensagem diz "ou mais".
- Voltar versão de propósito (`deploy.yml` com `force=1` num SHA antigo) também é "atrás da main": passadas 2 h, o alerta
  abre. Faça um deploy da main ou feche a issue sabendo que ela reabre na checagem seguinte.
- A lista de pastas de cada imagem é a de hoje; se mudou entre a versão que roda e o HEAD, o cálculo no passado é
  aproximado (o hash do HEAD, que decide se há atraso, é exato).

**Testar:** `gh workflow run producao-atrasada.yml -f limite_min=1` trata um atraso de 1 min como alerta (abre a issue de
verdade, com push se o secret existir); só vale com a produção atrás da main. Sem atraso nenhum a execução termina em
"decisão: resolved". A decisão sai também no resumo da execução. Localmente, a leitura sem efeito colateral:
`GH_REPO=galaxie-works/galaxie-sports node infra/ops/producao-atrasada.mjs verificar` (só lê; sem `GITHUB_OUTPUT` não
abre issue nem manda push).

## Esquema do dev atrasado (`DevEsquemaAtrasado`)

O Postgres de **dev** mora no NAS da LAN: o Prometheus da VPS não o enxerga e o GitHub não entra na LAN, então este
sinal não passa pelo Grafana (não entra no resumo diário por e-mail) nem por workflow. Quem aplica as migrations no dev
é o `migrate` da stack do git no Portainer do NAS, a cada merge na main; quem confere é o comando
`pnpm --filter @galaxie/ingestor gs dev:esquema`, rodado da máquina de dev, que compara `drizzle.__drizzle_migrations`
com o journal da main e sai com 1 quando o dev está atrasado há mais de 24 h. Falha do `migrate` aparece como contêiner
com saída ≠ 0 na stack do Portainer. Estados, saída e o plano B (`infra/ops/migrate-dev.sh`):
[ambiente de dev › Esquema do dev atrasado](ambiente-de-dev.md#esquema-do-dev-atrasado-devesquemaatrasado).

## Monitor externo e página de status (Better Stack, plano gratuito)

Ligado em 29/10/2026 ([#430](https://github.com/galaxie-works/galaxie-sports/issues/430)). A conta é do dono, em
betterstack.com (Uptime). Nada disso roda na VPS: é o que continua de pé quando ela cai.

### Monitores

Todos do tipo **URL becomes unavailable**, checagem a cada 3 min, 4 regiões, confirmação de 1 min e aviso por e-mail.
O plano gratuito não tem o tipo Keyword; os `/health*` devolvem 503 quando falham, o que basta.

| Monitor | URL | Fora do ar quer dizer |
|---|---|---|
| Site | `https://sports.galaxie.works` | Site/demo fora |
| API viva | `https://api.sports.galaxie.works/health` | Processo da API fora ou VPS inteira fora |
| API pronta | `https://api.sports.galaxie.works/health/ready` | 503 sem Postgres (sem Valkey ainda responde 200 `degraded`) |
| API com banco | `https://api.sports.galaxie.works/health/db` | 503 sem Postgres |
| Assets | `https://assets.sports.galaxie.works/galaxie-sports-assets/api-sports/flags/br.svg` | Imagens (escudos, logos, bandeiras, fotos) fora |

O monitor dos assets usa a bandeira do Brasil do espelho da api-sports: a importação do acervo próprio só grava
chaves novas sob `acervo/` e não move nada desse prefixo. A demo é o próprio site (monitor "Site").

Para ser avisado no celular, instale o app da Better Stack com a mesma conta e marque "Push notification" em cada
monitor (se o plano gratuito oferecer; senão fica o e-mail).

### Heartbeat da IA

A IA para sem a API cair (conta sem crédito, chave recusada), então nenhum monitor de URL vê. A checagem horária de
crédito do serviço `agents` (`services/ingestor/src/scheduler/ai-credit.ts`) avisa um **Heartbeat** da Better Stack:
`pass` chama a URL, `fail` chama `<URL>/fail` (incidente na hora) e `warn` (rede, limite de taxa, IA desligada, sem
chave) não chama nada. Sem nenhuma chamada além do período mais a tolerância, a Better Stack abre o incidente sozinha.

- Better Stack: Heartbeats → Create, período de 1 hora e tolerância de 1 hora (um aviso isolado não acende a página).
- VPS: `AI_HEARTBEAT_URL=<URL do heartbeat>` no `.env` e `docker compose up -d agents`. A URL é um segredo (quem a
  tiver marca a IA como ok): só no `.env`, nunca no repositório.
- Só vê o provedor efetivo (`AI_PROVIDER`). A revisão da base semântica (`AI_REVIEW_PROVIDER`, padrão Gemini) e a
  pesquisa de direitos (`AI_RIGHTS_PROVIDER`) podem usar outra conta e não entram nessa checagem.

### Página de status

- Endereço: **https://status.galaxie.works** (o provisório da Better Stack fica em `*.betteruptime.com`).
- DNS na Hostinger (hPanel → Domínios → galaxie.works → DNS): `CNAME status → statuspage.betteruptime.com`. A Better
  Stack emite o certificado sozinha depois que vê o CNAME; o ✓ verde em Settings → Custom domain confirma.
- Seção **Services** (Structure), textos em inglês para o cliente, sem detalhe de bastidor:

  | Monitor | Public name | Explanation |
  |---|---|---|
  | `sports.galaxie.works` | Website | Galaxie Sports website and customer dashboard. |
  | `/health` | API | Availability of the Galaxie Sports REST API. |
  | `/health/ready` | API Services | Readiness of the API to serve data requests. |
  | `/health/db` | Data Storage | Storage for fixtures, results, standings and statistics. |
  | assets (`br.svg`) | Images & Media | Team crests, league logos, flags and player photos. |
  | heartbeat da IA | AI Enrichment | AI-powered match summaries, editorial context and where-to-watch insights. |

- O `/health/ready` responde 200 `degraded` com o Valkey fora, então "API Services" segue verde nesse caso (o
  monitor só vê disponibilidade). Por isso o texto público não promete cache.
- Incidente ou manutenção planejada: abra pela aba **Status updates** ou **Maintenance** da página, para o cliente ler
  o aviso lá em vez de só ver vermelho.

## Saúde da API: vivacidade e prontidão

| Endpoint | Confere | Quem usa | Falha quer dizer |
|---|---|---|---|
| `/health` | O processo responde (sem dependências) | Healthcheck do Docker, que decide se o Traefik manda tráfego e se o contêiner é reiniciado | Processo travado |
| `/health/ready` | Postgres (`select 1`) e Valkey (`PING`), 1,5 s cada | Monitor externo, diagnóstico | 503 sem Postgres; 200 `degraded` sem Valkey |
| `/health/db` | Postgres | Monitor externo (como antes) | 503 sem Postgres |

A escolha: o healthcheck do Docker olha só a vivacidade. Se olhasse o Postgres ou o Valkey, um soluço do Valkey tiraria
a API do Traefik (contêiner `unhealthy` sai da rota) e uma queda do banco reiniciaria a API em laço sem resolver nada.
A falta de dependência aparece no monitor externo (`/health/ready`) e nos alertas, não na rota.

### Auto-reinício (sem autoheal, sem socket do Docker)

O Docker só marca `unhealthy`; fora do Swarm, ninguém reinicia. O healthcheck das imagens da API, da demo e do
ingestor/agentes roda `infra/healthcheck/selfheal.mjs`, que conta as falhas seguidas e, passado o limite, encerra o
processo principal (SIGTERM e, 20 s depois, SIGKILL). O contêiner sai e o `restart: unless-stopped` sobe outro.

Travas contra laço:

- só age num processo que já passou no healthcheck alguma vez: a migration e os jobs avulsos (`docker compose run ...
  node dist/cli/...`) usam a mesma imagem, nunca respondem ao healthcheck e não podem ser encerrados no meio;
- espera 6 falhas seguidas (API e demo: ~1,5 min; live, ingestor e agents: ~3 min) e o processo ter pelo menos 2 min de vida;
- no máximo 3 reinícios em 30 min; depois disso só fica `unhealthy` e o alerta da camada de cima avisa;
- `SELFHEAL=off` no ambiente do serviço desliga o encerramento (fica só a marcação).

O que ele fez fica em `/tmp/selfheal.log` dentro do contêiner e no `docker inspect` (Health.Log):

```bash
docker compose exec api cat /tmp/selfheal.log
```

## CPU dos jobs por minuto

A VPS tem 2 vCPU, e o provedor limita o uso quando ela passa do teto (CPU roubada `st` alta no `top`). Em 17/11/2026,
com a CPU limitada a 30%, os três jobs do scheduler que rodam a cada minuto (cada execução é um processo Node novo)
somavam mais de 60 s de trabalho por minuto:

| Job | Duração por execução (17/11, CPU limitada) | O que custava |
|---|---|---|
| `events-clock` | 7 a 28 s | lia os 48 mil jogos `scheduled` pelo índice de status para achar os poucos que começam em 10 min |
| `explore-summary` | 9 a 49 s | contava jogo novo por `core.event.created_at` sem índice; com jogo ao vivo, refazia a conta inteira quase todo minuto |
| `postgame-close` | 11 a 43 s | quase todo o tempo era o Node carregando cliente do fornecedor, logger e normalização (~1,4 s de CPU de 2,3 s) antes de saber que não havia lista na vez |

O que mudou (PR "Perf: jobs por minuto e gameFacts sem varrer core.event", migration 0183):

- **Índices** (`-- galaxie:concurrently`, criados sem travar a escrita): `event_created_at_idx` e o parcial
  `event_open_starts_idx` (`starts_at` só dos jogos `scheduled`/`starting`/`live`/`break`/`suspended`).
- **`events-clock`**: os candidatos saem em páginas por `(starts_at, id)` com `order by` e `limit`, o que faz o
  Postgres ler pelo índice parcial (no dev: de 4.952 buffers e 33 a 48 ms para 58 buffers e 0,7 ms).
- **`explore-summary`**: freio `EXPLORE_MIN_INTERVAL_SEC` (painel › Agenda, padrão 180 s) e a conta de jogo novo pelo
  índice de `created_at` (de 874 buffers e 7,8 ms para 3 buffers e 0,08 ms); a configuração geográfica só é lida
  quando há conta.
- **`postgame-close`**: decide com o banco (pendentes e cursores, dezenas de ms) e só carrega cliente, logger e
  normalização quando há lista na vez (no dev: de 1,6 a 1,8 s para 1,2 a 1,3 s por execução ociosa).
- **Jobs de agentes e do ingestor sem workers paralelos**: o perfil `job` e o `live` de `createDb` mandam
  `max_parallel_workers_per_gather = 0` na partida da sessão (`DB_PARALLEL_WORKERS`, packages/db/src/client.ts); a API
  e a demo seguem com o do servidor. `DB_MAX_PARALLEL_WORKERS_PER_GATHER` no env troca numa CLI rodada à mão.
- **`related-run`**: `gameFacts` numa passada por tabela (`left join lateral`) em vez de sete subconsultas por jogo; a
  agenda padrão passou de 3 para 10 min (decisão do dono em 17/11).
- **`recap-run`**: uma consulta só compara o carimbo do insumo de cada jogo (`services/ai-agents/src/recap/input-stamp.ts`)
  com o da última montagem dos fatos; jogo sem mudança sai da fila sem consulta própria (no dev, 200 jogos: de 1.479
  consultas e 3,7 a 5,8 s por execução para 5 comandos e 0,18 s; a consulta do carimbo roda sem JIT, que sozinho
  custava 1,3 s de compilação nela). O carimbo vale `RECAP_INPUT_MAX_AGE_HOURS` (painel ›
  IA, padrão 6 h) e os mais velhos são apagados no fim de cada execução.

### Medir de novo

Duração por job nas últimas 24 h (o scheduler grava `stats.duration_ms` em cada execução):

```sql
select job, count(*) as execucoes,
       (percentile_cont(array[0.1, 0.5, 0.9]) within group (order by (stats->>'duration_ms')::numeric))::int[]
         as p10_p50_p90_ms,
       round(sum((stats->>'duration_ms')::numeric) / 1000 / 1440, 1) as s_por_minuto
  from ops.job_run
 where started_at > now() - interval '24 hours'
   and stats ? 'duration_ms'
   and job in ('events-clock', 'explore-summary', 'postgame-close', 'related-run', 'recap-run', 'wtw-channel')
 group by 1
 order by s_por_minuto desc;
```

`s_por_minuto` é o trabalho médio do job por minuto do dia: a soma dos jobs de minuto em minuto passar de 60 é o sinal
de que eles se acumulam. Para ver uma consulta, `EXPLAIN (ANALYZE, BUFFERS)` no banco de dev (cópia da produção) com
as datas do dado de lá; o número que importa é `Buffers` (páginas lidas), que não depende da CPU estar limitada. Antes
de medir na produção, confira o `st` no `top` (com CPU roubada alta, os tempos saem inflados).

## Métricas novas no `/metrics` da API

| Métrica | Fonte |
|---|---|
| `galaxie_service_last_report_timestamp_seconds{component}` | Último relato de cada serviço em `ops.runtime_env` |
| `galaxie_job_expected_interval_seconds{job_name,component}` | Maior intervalo da agenda efetiva do job (só jobs ligados) |
| `galaxie_ai_credit_check{status,provider}` | Última checagem do crédito (`ops.runtime_check`) |
| `galaxie_ai_credit_checked_timestamp_seconds` | Hora da última checagem |
| `galaxie_ai_spend_usd{budget_day}` | Gasto em US$ do dia de orçamento em `ops.llm_usage` (todos os agentes) |
| `galaxie_ai_daily_budget_usd` | Teto global efetivo (sem a série quando é `unlimited`) |
| `galaxie_webhook_*{endpoint,tenant}`, `galaxie_webhook_overdue_seconds` | Fila, DLQ, falhas, latência e atraso do worker dos webhooks (`api.webhook_delivery`; lista em [webhooks.md](webhooks.md#alertas)) |
| `galaxie_chat_viewers{tenant}`, `galaxie_chat_rooms_active`, `galaxie_chat_room_viewers_max`, `galaxie_chat_messages_total{outcome}`, `galaxie_chat_batches_total{mode}`, `galaxie_chat_delivery_seconds` | Chat ao vivo deste processo: conexões por tenant, salas, sala mais cheia, envios por resultado, lotes e entrega ([chat-carga.md](chat-carga.md)) |

O rótulo é `component`, não `service`: o scrape do Prometheus já põe `service="api"` em toda série da API.
