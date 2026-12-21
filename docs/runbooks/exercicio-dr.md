# Backup e recuperação de desastre (DR): política, ensaio e exercício

Política de backup do Postgres, o que roda sozinho (verificador, ensaio mensal e alertas), o que o NAS do dono faz, e
o roteiro do exercício completo, com o registro dos exercícios feitos. O procedimento operacional (restore real e
rollback) está em [infra/backup/README.md](../../infra/backup/README.md).

> **Desenho novo desde 17/11/2026** ([docs/16 · Implantação](../16-implantacao.md), épico #1304): o Postgres de
> produção tem uma réplica física em streaming no NAS, e o dump diário e o de pré-deploy nascem no NAS, a partir da
> réplica; na VPS fica um dump semanal. A operação da réplica (primeira sincronização, falhas, volta atrás) fica no
> runbook `replica-no-nas.md`, que vem do #1311. Até a execução (#1312), o dump diário ainda roda na VPS como
> transição; o que este runbook descreve desse fluxo está marcado como **histórico (até 11/2026)**.

## Objetivos

| Métrica | Alvo | Observação |
|---|---|---|
| RPO (perda máxima de dados) | 24 h | Dump diário (no NAS, a partir da réplica; até 11/2026, `BACKUP_TIME` 03:30 UTC na VPS). Perdida só a VPS, a réplica no NAS fica segundos atrás; o RPO de 24 h vale para erro que a réplica copia (um `DELETE` errado). O `raw` perdido pode ser rebuscado no fornecedor, mas custa cota |
| RTO (tempo até a API voltar) | 2 h | Do incidente declarado à API respondendo `/health/db` com o banco restaurado (inclui baixar o dump do NAS ou subir uma VPS nova) |
| Ensaio de restauração | Mensal, automático | No NAS: `drill.sh` da stack `nas-replica`, dia 2 (abaixo, "Ensaio no NAS"); o `restore-drill.sh` da VPS deve ficar desligado (`RESTORE_DRILL_DAY=off` no `.env` da VPS; o padrão do compose ainda é o dia 1) porque o disco dela não cabe 2x o banco (#2297); o CI roda o ciclo completo em banco descartável (`infra/backup/e2e-test.sh`) |
| Exercício completo | Trimestral, manual | Roteiro abaixo, com a API subindo sobre o banco restaurado |

## Política de retenção (3-2-1, avô-pai-filho)

Desenho novo ([docs/16](../16-implantacao.md); nomes e valores conforme o PR da réplica, #1307 a #1310):

| Camada | Onde | O que | Quem mantém |
|---|---|---|---|
| 1 | NAS da Galaxie (fora da VPS) | Réplica física em streaming do Postgres (hot standby) e os dumps diários e de pré-deploy feitos a partir dela, com a rotação 7 diários + 4 semanais + 6 mensais e o recibo `.nas_last_dump` na VPS | stack `nas-replica` |
| 2 | Volume `backups` da VPS | Dump semanal, só o último (`BACKUP_KEEP_DAILY=1` desde 16/12/2026; pior caso: NAS e disco da VPS perdidos na mesma semana) e os prefixos do S3 que o NAS copia. O que ocupa o disco e como liberar: [disco-da-vps.md](disco-da-vps.md) | serviço `backup` |
| 3 | Provedor da VPS | Backup da VPS inteira | provedor da VPS |
| opcional | Fora de casa (S3 compatível, por rclone) | Cópia dos dumps do NAS, desligada por padrão (#1310) | stack `nas-replica` |

### Histórico (até 11/2026)

Três cópias, em dois lugares diferentes, uma fora da VPS, com o dump nascendo na VPS:

| Camada | Onde | O que | Retenção | Quem mantém |
|---|---|---|---|---|
| 1 | Volume `backups` da VPS | Dump diário (`pg_dump -Fc`, zstd; cifrado com age, `.dump.age`, com `BACKUP_AGE_RECIPIENTS`) + `.sha256` | 3 dumps diários (`BACKUP_KEEP_DAILY=3`, por contagem: com o backup parado, nada some) | serviço `backup` |
| 2 | NAS do dono (fora da VPS) | Cópia dos dumps (cifrados: o NAS nunca tem a chave) e `.sha256` | 7 diários + 4 semanais + 6 mensais | stack `galaxie-sports-backup-nas` no NAS (abaixo) |
| 1 e 2, com a réplica no NAS ([replica-no-nas.md](replica-no-nas.md)) | O dump diário passa a ser feito **no NAS**, a partir da réplica física (stack `nas-replica`), direto em `daily/` com a mesma rotação; a VPS fica com um dump **semanal** (`BACKUP_DAYS=0`; 3 guardados até 16/12/2026, 1 desde então, `BACKUP_KEEP_DAILY=1`, [disco-da-vps.md](disco-da-vps.md)) para o pior caso, e o NAS deixa o recibo `.nas_last_dump` na VPS | idem | `dump.sh` da stack `nas-replica`; `nas-pull.sh` com `NAS_DUMPS_FROM_REPLICA=1` (ligado junto com a stack) só copia os assets |
| 3 | Provedor da VPS | Backup semanal da VPS inteira (a API da Hostinger mostrou 2 pontos em 04/11/2026; não há snapshot) | a do provedor | provedor da VPS |

A cópia para um S3 externo (`BACKUP_S3_*`) continua opcional e pode somar uma camada. O bucket remoto guarda tudo: sem regra de
ciclo de vida, nem para os dumps (decisão de 02/11/2026); a rotação é só a local (por quantidade) e a do NAS. Os assets do bucket do RustFS (escudos, logos enviados no painel) têm cópia à
parte, nos mesmos dois lugares: [Assets do S3](#assets-do-s3). O backup do provedor recupera a VPS inteira de uma vez, mas não substitui o dump: é uma imagem do
disco, sem conferência de que o banco nele está íntegro.

### Cópia no NAS

> No desenho novo, o `nas-pull` deixa de copiar dumps (eles já nascem no NAS) e fica com os prefixos do S3 e o recibo
> `.nas_last_pull` (#1309). Os passos de dump abaixo valem até a execução da réplica (#1312).

Roda no NAS desde 26/10/2026, na stack `galaxie-sports-backup-nas` do Portainer do NAS (ambiente `local`), com o
compose [infra/nas-backup/compose.yml](../../infra/nas-backup/compose.yml) e o script
[infra/nas-backup/nas-pull.sh](../../infra/nas-backup/nas-pull.sh). Um container `alpine` com `crond` roda o script às
05:15 e às 17:15 UTC (`NAS_PULL_CRON`; a das 17:15 é a reserva) e na partida. Cada execução:

1. **Lista** os dumps do volume `backups` da VPS e, para cada dia UTC dos últimos 7 (`NAS_KEEP_DAILY`, o mesmo número da rotação abaixo), **baixa** o dump mais recente
   daquele dia com o `.sha256`, se o NAS ainda não o tem (`rsync --partial`: uma cópia interrompida continua de onde
   parou). O NAS guarda um dump por dia. Se a VPS tiver um mais novo do mesmo dia (o backup roda também na partida do
   serviço, a cada deploy), o novo substitui o anterior depois de conferido.
2. **Confere** o sha256 de cada dump baixado antes de movê-lo para `daily/`. Se não conferir, apaga a cópia e falha.
3. **Faz a rotação** avô-pai-filho por hardlink, sem duplicar espaço: `daily/` fica com os 7 dias mais recentes,
   `weekly/` com o último dump de cada semana ISO (4 semanas; normalmente o de domingo) e `monthly/` com o último de
   cada mês (6 meses). A rotação conta dumps, não idade: com a cópia parada, nada some.
4. **Deixa o recibo** `.nas_last_pull` no volume da VPS, mas só quando o próprio dump mais recente da VPS está
   guardado e conferido. Com `BACKUP_NAS_RECEIPT=true`, que é o padrão do compose da VPS desde este PR, o verificador acusa
   cópia do NAS com mais de 26 h (alerta `BackupCheckFailed`).

**Onde fica, no NAS** (`NAS_BACKUP_PATH`, hoje `/volume1/Docker/galaxie-sports-backups`): `daily/`, `weekly/`,
`monthly/` (dumps e `.sha256`), `incoming/` (cópia em andamento), `ssh/` (chaves e `known_hosts`), `nas-pull.sh`
(cópia do script do repositório) e `last_run.txt`, com o resultado da última execução.

**Acesso à VPS**: duas chaves ed25519 geradas no próprio NAS (`ssh/pull_ed25519` e `ssh/receipt_ed25519`), que nunca
saem de lá. No `authorized_keys` do root da VPS, cada uma tem `restrict` e um comando fixo:

```text
command="/usr/bin/rrsync -ro /var/lib/docker/volumes/galaxie-sports_backups/_data",restrict ssh-ed25519 ... galaxie-nas-pull
command="touch /var/lib/docker/volumes/galaxie-sports_backups/_data/.nas_last_pull",restrict ssh-ed25519 ... galaxie-nas-receipt
```

A primeira só lista e lê a pasta dos backups: escrever, sair da pasta, rodar comando e abrir shell são recusados
(conferido na instalação). A segunda só toca o recibo, qualquer que seja o comando pedido. O host da VPS é conferido
pelo `ssh/known_hosts` (`StrictHostKeyChecking=yes`). Se a VPS for recriada, atualize esse arquivo com a chave nova
(`ssh-keyscan -t ed25519 <vps>`, conferida pelo console do provedor).

**Operação**:

- Estado: `last_run.txt` na pasta, ou o log do container `galaxie-sports-backup-nas-backup-nas-1` no Portainer do NAS.
  Na VPS: `ls -la --time-style=full-iso /var/lib/docker/volumes/galaxie-sports_backups/_data/.nas_last_pull`.
- Rodar já: reinicie o container (`NAS_PULL_ON_START=true`) ou, no console dele, `. /etc/nas-pull.env; sh /data/nas-pull.sh`.
- Atualizar o script: copie `infra/nas-backup/nas-pull.sh` para a pasta do NAS. O compose roda o arquivo da pasta, então
  não precisa refazer a stack.
- Restaurar a partir do NAS: copie o dump e o `.sha256` para o volume `backups` da VPS (ou de uma VPS nova) e siga
  [Cenários de desastre](#cenários-de-desastre-e-resposta).
- Trocar as chaves: gere outras em `ssh/` no NAS, substitua as linhas `galaxie-nas-*` no `authorized_keys` da VPS e
  reinicie o container.
- Desligar a cópia: pare a stack no NAS e ponha `BACKUP_NAS_RECEIPT=false` no `.env` da VPS. Senão, o alerta dispara em
  26 h.
- Com os dumps feitos no NAS a partir da réplica ([replica-no-nas.md](replica-no-nas.md)): `NAS_DUMPS_FROM_REPLICA=1`
  na stack e a `nas-lib.sh` (rotação 7/4/6, compartilhada com o `dump.sh` da réplica) ao lado do `nas-pull.sh` na pasta.
  O script deixa de puxar dumps e continua com os assets do S3 e o recibo `.nas_last_pull`; a chave de recibo passa a
  rodar o `galaxie-nas-receipt` da VPS (instalado pelo `preparar-replica.sh`), que aceita `pull` e `dump …`.

### Assets do S3

O dump não leva o bucket `galaxie-sports-assets` do RustFS (serviço `s3` da stack). Levantamento de 02/11/2026, só
leitura, direto no volume `s3data` da VPS (148,4 mil objetos, 5,55 GiB), com a origem de cada prefixo conferida em
`core.asset`:

| Prefixo | Objetos | Tamanho | Mudou em 7 dias | Quem grava | Se perder |
|---|---:|---:|---:|---|---|
| `api-sports/` (`football` 129.150 · `basketball` 1.843 · `volley` 1.078 · demais esportes e bandeiras) | 136.226 | 3,84 GiB | 2.610 | `assets:mirror`: espelho da CDN de mídia do fornecedor (origem `provider`) | Reconstituível: `assets:mirror` rebaixa da CDN (fora da cota) a partir de `core.asset.source_url`. Leva horas e depende da CDN estar no ar |
| `commons/f1/` e `commons/people/` | 2.384 | 1,47 GiB | 0 | `assets:commons`: fotos de pilotos, carros e pessoas da Wikimedia Commons (origem `commons`) | Reconstituível pela rede (`commons://` em `core.asset.source_url`). Parcial: a escolha das fotos fica no banco e nos manifestos, que o dump e o repositório guardam |
| `acervo/football/` (`teams`, `leagues`) | 8.849 | 200 MiB | 8.272 (importação em curso) | `assets:acervo`: escudos do pacote licenciado e as variantes geradas (64/128/256, SVG/PNG/WebP) | Reconstituível: o pacote tem cópia fora da VPS (OneDrive) e reimportar regera tudo, com as mesmas chaves (id + hash). Leva horas; barato de copiar |
| `wikimedia/` | 175 | 20 MiB | 0 | Sem gravador no código atual: 175 linhas de `core.asset` de origem `commons` apontam para ele (versão anterior da importação de fotos) | Só se reconstitui rebaixando da Commons, sem rotina que faça isso hoje: **copie** |
| `broadcasters/` | 742 | 32 MiB | 12 | `official-logos` (SVG baixado) **e** o upload do painel (Ajustes → Grades e ofertas, `logo-upload.ts`: 14 uploads hoje, `painel://` em `core.asset.source_url`) | **Precisa de cópia**: o logo enviado à mão não existe em outro lugar, e o prefixo mistura os dois |
| `platforms/` | 23 | 350 KiB | 2 | `platform-logos` (origem `commons`) **e** o upload do painel | **Precisa de cópia**, pelo mesmo motivo |
| `competitions/` | 1 | 6 KiB | 0 | `competition-logos` | Reconstituível, mas custa nada copiar |
| `tasks/` (pacotes da fila de tarefas) | | | | Saiu deste bucket: mora no bucket privado `galaxie-sports-tasks` (#587; abaixo) | — |

**O que copiar** (`BACKUP_S3_SYNC_PREFIXES` na VPS e `NAS_S3_PREFIXES` no NAS, a mesma lista): o que é insubstituível
(`broadcasters`, `platforms`, `wikimedia`) mais o que é pequeno e encurta muito o RTO (`competitions`, `commons/people`,
`acervo`): 9,8 mil objetos e cerca de 260 MiB.

```text
BACKUP_S3_SYNC_PREFIXES=broadcasters platforms competitions wikimedia commons/people acervo
```

**Bucket das tarefas** (`galaxie-sports-tasks`, `S3_TASKS_BUCKET`; #587): os pacotes do acervo e os relatórios da fila
(`tasks/<id>/`) ficam num bucket privado, sem leitura anônima e fora do Traefik. O pacote licenciado tem cópia fora da VPS
(OneDrive), mas o manifesto e o relatório gravados pela tarefa não. Copie com `BACKUP_S3_SYNC_TASKS_BUCKET=true`: o
`s3-sync.sh` leva o bucket inteiro para `s3/tasks-bucket/` do volume (e `tasks/` do remoto, se houver), no mesmo recibo
([infra/backup/README.md › Bucket das tarefas](../../infra/backup/README.md#bucket-das-tarefas)). No NAS, acrescente
`tasks-bucket` a `NAS_S3_PREFIXES`: ele puxa `s3/tasks-bucket/` como qualquer prefixo.

Fora da lista, de propósito: `api-sports/` (3,84 GiB e 136 mil objetos, uma listagem completa por execução, e é só espelho
da CDN) e `commons/f1/` (1,47 GiB de fotos que a Commons devolve). Ficam por conta do `assets:mirror` e do
`assets:commons`. Se mudar de ideia, são só mais entradas na lista (`api-sports/football` e assim por diante), medindo antes
o `mem_limit` do serviço `backup` e o disco do volume.

**Como funciona** (`infra/backup/s3-sync.sh`; variáveis em [infra/backup/README.md](../../infra/backup/README.md#assets-do-s3-rustfs)):

1. Depois de cada dump (e na partida do serviço, se o recibo estiver velho), cada prefixo é espelhado do RustFS para
   `s3/<prefixo>/` no volume `backups` (`aws s3 sync`, só o que mudou, sem apagar) e dali para o bucket remoto, em
   `assets/<prefixo>/` (`BACKUP_S3_SYNC_DEST_PREFIX`). O prefixo `assets/` é irmão do dos dumps. O bucket remoto guarda
   tudo: sem regra de ciclo de vida, nem para os dumps (decisão de 02/11/2026); para guardar versões de objetos
   sobrescritos, ligue o versionamento do bucket.
2. O NAS puxa `s3/<prefixo>/` pela mesma chave só de leitura dos dumps (o `rrsync -ro` já enxerga o volume inteiro) para
   `$NAS_BACKUP_PATH/s3/<prefixo>/`, sem rotação: os objetos são endereçados pelo conteúdo e nada é apagado
   (`NAS_S3_DELETE=true` espelha). O recibo `.nas_last_pull` só é tocado com os assets copiados.
3. O verificador (`backup-check.sh`) exige o recibo `.s3_last_sync` com no máximo 26 h quando `BACKUP_S3_SYNC_PREFIXES`
   está definido: sync que falha ou para vira `BackupCheckFailed`, e o motivo está no job `s3-sync` de `ops.job_run`
   (3 falhas seguidas também acendem `JobFailingRepeatedly`). Falha do sync não derruba o backup do banco.

**Ligar (uma vez, com o OK do Wagner):** ponha `BACKUP_S3_SYNC_PREFIXES` no `.env` da VPS e rode `docker compose -f compose.dados.yml up -d --no-deps backup`: a partida já faz o primeiro
sync. Confira com `docker compose -f compose.dados.yml exec backup s3-sync.sh` (termina com a contagem de objetos) e
`aws s3 ls s3://<bucket>/assets/ --recursive --summarize`. No NAS, ponha `NAS_S3_PREFIXES` (a mesma lista) na stack,
copie o `nas-pull.sh` novo e reinicie o contêiner; o `last_run.txt` passa a citar os assets. O volume `backups` da VPS
cresce o tamanho da lista (260 MiB acima).

**Restaurar um prefixo no RustFS** (VPS nova ou bucket perdido). Do bucket remoto, de dentro do contêiner `backup` (ele
tem as chaves dos dois lados), com o `s3-init` da stack já executado (ele cria o bucket e a leitura pública de objetos):

```bash
# 1. do bucket remoto para o volume (pule se o volume já tem s3/<prefixo>/)
docker compose -f compose.dados.yml exec backup sh -c 'aws ${BACKUP_S3_ENDPOINT:+--endpoint-url $BACKUP_S3_ENDPOINT} s3 sync \
  s3://$BACKUP_S3_BUCKET/${BACKUP_S3_SYNC_DEST_PREFIX:-assets}/broadcasters/ /backups/s3/broadcasters/'
# 2. do volume para o RustFS (chaves do RustFS)
docker compose -f compose.dados.yml exec backup sh -c 'AWS_ACCESS_KEY_ID=$S3_ACCESS_KEY AWS_SECRET_ACCESS_KEY=$S3_SECRET_KEY \
  aws --endpoint-url $S3_ENDPOINT s3 sync /backups/s3/broadcasters/ s3://$S3_BUCKET/broadcasters/'
```

Repita com cada prefixo. Com a cópia só no NAS, traga o `s3/<prefixo>/` do NAS para `/backups/s3/<prefixo>/` (`docker cp`
ou `rsync`) e rode só o passo 2. Depois, a página do time volta a mostrar o escudo (conferência no
[roteiro](#roteiro-do-exercício-completo), passo 6).

### Dumps cifrados (age)

Com `BACKUP_AGE_RECIPIENTS` no `.env` da VPS, o dump sai do contêiner só cifrado com [age](https://age-encryption.org)
(`galaxie_sports_<data>.dump.age`), para o volume, o NAS e o S3.

- **Durante o backup.** O dump em claro existe só enquanto a execução roda: o `pg_restore --list` confere o arquivo, o
  `age` cifra e o claro é apagado. O `.sha256` é o do arquivo cifrado.
- **No NAS.** O NAS guarda o `.age` como veio. Ele nunca tem uma chave privada, então a cópia de 12 meses de lá não se
  lê sem a chave de recuperação.

- **Obrigatória (#2252).** Sem `BACKUP_AGE_RECIPIENTS`, o diário e o pré-migrate falham em vez de gravar em claro. O
  mesmo vale para o dump do NAS, com `DUMP_AGE_RECIPIENTS`. Para um dump em claro de propósito (ambiente de teste, sem
  dado real): `BACKUP_REQUIRE_AGE=false` na VPS ou `DUMP_REQUIRE_AGE=false` no NAS. Exceção: o
  dump `pre-sync` das rodadas NAS → produção (`infra/ops/sync/`) segue em claro, só com `core` e `multisport`.
- **A trava só vale com o compose novo.** O deploy comum não leva o compose do backup. Aplicar nesta ordem:
  1. NAS: conferir que a stack `nas-replica` tem `DUMP_AGE_RECIPIENTS` e `DRILL_AGE_IDENTITY` preenchidas; atualizar o
     `dump.sh` da pasta e o compose da stack; rodar `/dump.sh` e `/drill.sh` uma vez.
  2. VPS: levar o `compose.dados.yml`, trocar a imagem pelo `dados-backup.yml` e recriar só o serviço `backup`.
  3. VPS, conferir: `docker compose -f compose.dados.yml exec backup sh -c 'echo $BACKUP_REQUIRE_AGE'` diz `true`.

**As duas chaves:**

| chave | pública | privada | para quê |
| --- | --- | --- | --- |
| recuperação | em `BACKUP_AGE_RECIPIENTS` | **só com o Wagner**, fora da VPS e do NAS | restaurar quando a VPS se perdeu |
| ensaio | em `BACKUP_AGE_RECIPIENTS` | `BACKUP_AGE_IDENTITY` no `.env` da VPS | ensaio mensal, `restore.sh` e a conferência de cada dump |

A chave do ensaio na VPS não abre nada que a VPS já não tenha: quem controla a VPS tem o banco vivo. Ela existe para o
ensaio mensal provar que o arquivo guardado decifra e restaura, e cada backup confere na hora que o `.age` decifra. Por
isso ela é obrigatória com a cifragem ligada: `BACKUP_AGE_RECIPIENTS` sem `BACKUP_AGE_IDENTITY` faz o backup falhar
(alerta), em vez de gravar um dump que ninguém confere.

**Ligar (uma vez, com o OK do Wagner):**
1. **Chave de recuperação, na máquina do Wagner** (nunca na VPS): rodar `age-keygen -o galaxie-backup-recuperacao.key`.
   O comando mostra a chave pública (`age1…`). Para instalar o `age`: `winget install FiloSottile.age` no Windows ou
   `brew install age` no macOS.
2. **Guardar a chave privada de recuperação** em dois lugares:
   - no gerenciador de senhas do Wagner, como nota segura `Galaxie Sports, chave de recuperação dos backups`, com o
     conteúdo do arquivo;
   - numa cópia offline (pendrive ou papel com o `AGE-SECRET-KEY-1…`), guardada junto dos outros documentos da
     empresa.

   Depois, apague o arquivo da máquina. Sem essa chave, os dumps do NAS não se leem. A chave nunca vai para a VPS, o
   NAS, o repositório ou o chat.
3. **Chave do ensaio, na VPS:** rode `docker compose -f compose.dados.yml run --rm --no-deps --entrypoint age-keygen backup </dev/null`.
   - A linha `AGE-SECRET-KEY-1…` vai em `BACKUP_AGE_IDENTITY=` no `.env`.
   - A linha `# public key: age1…` vai em `BACKUP_AGE_RECIPIENTS`.
4. **Destinatários e recriação.** Ponha `BACKUP_AGE_RECIPIENTS=<pública da recuperação>,<pública do ensaio>` no `.env`
   e rode `docker compose -f compose.dados.yml up -d --no-deps backup` e depois `docker compose -f compose.dados.yml exec backup backup.sh`, para já ter um dump
   cifrado. A partida só faz backup quando o último tem mais de `BACKUP_ON_START_MIN_AGE_H` horas.
5. **Conferência:**
   - `docker compose -f compose.dados.yml exec backup sh -c 'ls -l /backups | tail -3'` tem de mostrar o `.dump.age` mais recente;
   - `docker compose -f compose.dados.yml exec backup restore-drill.sh` tem de terminar OK;
   - no dia seguinte, o `last_run.txt` do NAS tem de citar o `.dump.age`.

**Restaurar com a chave de recuperação (VPS perdida):** copie o `.dump.age` e o `.sha256` do NAS. Depois:
1. `sha256sum -c galaxie_sports_<data>.dump.age.sha256`
2. `age -d -i galaxie-backup-recuperacao.key -o galaxie_sports_<data>.dump galaxie_sports_<data>.dump.age`
3. Ponha o `.dump` no volume `backups` e siga os [Cenários de desastre](#cenários-de-desastre-e-resposta).

Outra opção: rode o `restore.sh` com `BACKUP_AGE_IDENTITY` igual à chave de recuperação, só durante a restauração.

**Transição:** os dumps em claro de antes continuam no NAS até a rotação apagá-los, em 7 dias (diários), 4 semanas
e 6 meses (mensais). Para acabar com eles antes, apague `daily/`, `weekly/` e `monthly/*.dump` no NAS (os `.dump.age`
ficam).

## O que roda sozinho

O serviço `backup` (`infra/backup/entrypoint.sh`) agenda, em UTC:

| Quando | Script | O que faz | Registro (`ops.job_run`) e alerta |
|---|---|---|---|
| Diário, `BACKUP_TIME` (03:30) e na partida; só nos dias de `BACKUP_DAYS`, se definida (o semanal da VPS com a réplica no NAS) | `backup.sh` | Dump, `pg_restore --list`, `.sha256`, cópia S3 opcional, mantém os `BACKUP_KEEP_DAILY` mais recentes (1 na VPS; 7 é o padrão da imagem) | `pg-backup` → `BackupStale` (`pg-backup` sem sucesso há 26 h e `nas-dump` há 32 h) |
| Diário no NAS, a partir da réplica (`DUMP_CRON`, 03:30) e sob demanda ([replica-no-nas.md](replica-no-nas.md)) | `dump.sh` da stack `nas-replica` | O mesmo dump, em `daily/` do NAS, com recibo `.nas_last_dump` na VPS; o `backup-check.sh` (`BACKUP_DUMP_SOURCE=nas`) registra cada recibo como `nas-dump` | `nas-dump` → `NasDumpStale` (sem recibo novo há 32 h) |
| Depois de cada dump, com `BACKUP_S3_SYNC_PREFIXES` (às `BACKUP_TIME` nos dias sem dump de `BACKUP_DAYS`, e na partida, se o recibo estiver velho) | `s3-sync.sh` | Assets do RustFS → volume (`s3/`) → bucket remoto (`assets/`), sem apagar | `s3-sync` → `BackupCheckFailed` (recibo velho) e `JobFailingRepeatedly` (3 falhas) |
| A cada `BACKUP_CHECK_INTERVAL_H` (6 h) e depois de cada dump | `backup-check.sh` | Quando passa, renova `.last_check_ok`, que o healthcheck da imagem cobra. Último dump com no máximo 26 h (com `BACKUP_DUMP_SOURCE=nas`: o recibo `.nas_last_dump` do NAS ou o dump local, o mais novo, com até 26 h, e o dump local com até `BACKUP_LOCAL_MAX_AGE_H`, 8 dias); com `BACKUP_NAS_RECEIPT=true`, recibo do NAS com no máximo 26 h; com o sync dos assets ligado, o recibo `.s3_last_sync` com no máximo 26 h | `backup-check` → `BackupCheckFailed` (1ª falha) |
| Dia `RESTORE_DRILL_DAY` (1) de cada mês, depois do dump (ou, no NAS, dia 2 pelo `drill.sh`; abaixo) | `restore-drill.sh` | Restaura o dump mais recente em `<banco>_drill_<data>` (nunca o de produção), confere e apaga | `pg-restore-drill` → `RestoreDrillFailed` (1ª falha), `RestoreDrillStale` (sem sucesso há 35 dias) |

O ensaio confere: dump com no máximo 26 h e `.sha256` certo; espaço livre de pelo menos 2x o tamanho do banco no disco
dos volumes; `pg_restore` sem erro; migrations aplicadas no restaurado (> 0 e não mais que na produção); linhas em
`core.competition`, `core.event`, `raw.api_response` e `ops.job_run` (`RESTORE_DRILL_TABLES`); e última atualização de
partida até 72 h antes do dump (`RESTORE_DRILL_EVENT_MAX_AGE_H`). O resultado, com tempos e contagens, fica em
`ops.job_run.stats`. Avulso: `docker compose -f compose.dados.yml exec backup restore-drill.sh`. Banco temporário de um ensaio interrompido é
apagado no ensaio seguinte.

**Ensaio no NAS (#1623).** Com o banco grande, o ensaio da VPS não cabe no disco: precisa de 2x o banco livre (61 GB em
01/12, com 15 GB livres) e reprova por espaço. O ensaio passa a rodar no NAS: o `drill.sh` da stack `nas-replica` sobe
um Postgres **temporário** dentro do contêiner `dumper` (cluster novo, só socket, apagado no fim), restaura o dump mais
recente de `daily/` e faz as mesmas conferências (a contagem de migrations da produção vem da réplica). O resultado vai
à VPS pela chave de recibo (`drill …` → `.nas_last_drill`), e o `backup-check.sh` o grava em `ops.job_run` como o mesmo
job `pg-restore-drill`, com `stats.where = "nas"`: os alertas `RestoreDrillFailed` e `RestoreDrillStale` valem sem
mudança. Com o ensaio do NAS ligado, desligue o da VPS (`RESTORE_DRILL_DAY=off` no `.env` da VPS), senão ele continua
reprovando por espaço. Mensal (`DRILL_CRON`, dia 2 às 05:00 UTC) ou avulso: `docker exec nas-replica-dumper-1 /drill.sh`.
Dump cifrado só restaura com a chave privada **do ensaio** em `DRILL_AGE_IDENTITY` na stack do NAS: ela não abre nada
que o NAS já não tenha, porque a réplica viva está lá; a privada da recuperação continua fora do NAS. Variáveis e
detalhes em [replica-no-nas.md › Ensaio de restauração no NAS](replica-no-nas.md#ensaio-de-restauração-no-nas).

Os alertas (e os demais: disco acima de 85%, API fora, fila do change feed parada) saem do Prometheus e vão por e-mail
pelo Grafana quando o SMTP está configurado; sem SMTP, ficam visíveis no Grafana. Como ligar:
[infra/vps-telemetry/README.md §Alertas por e-mail](../../infra/vps-telemetry/README.md#alertas-por-e-mail).

## Roteiro do exercício completo

Nunca use `restore.sh --yes` com `PGDATABASE` apontando para o banco real fora de um incidente: a restauração real
**substitui** o banco. O exercício restaura num banco descartável.

1. **Dump** (somente leitura no banco de origem) com a imagem de backup do repositório:
   ```bash
   docker build -t galaxie-sports-backup:dev infra/backup
   docker volume create galaxie-dr-drill
   TS=$(date -u +%Y%m%dT%H%M%SZ)
   docker run --rm --network galaxie-sports_default -v galaxie-dr-drill:/backups \
     -e PGHOST=postgres -e PGUSER=galaxie -e PGPASSWORD=galaxie -e PGDATABASE=galaxie_sports \
     galaxie-sports-backup:dev pg_dump -Fc --no-owner --no-privileges \
     -f /backups/galaxie_drill_$TS.dump galaxie_sports
   ```
   Em staging, use o dump mais recente do volume `backups` (ou da cópia S3) em vez de gerar um novo — o exercício deve
   provar que **o backup que existe** é restaurável.
2. **Ensaio** (restaura em `galaxie_drill_restore_check`, confere e apaga):
   ```bash
   docker run --rm --network galaxie-sports_default -v galaxie-dr-drill:/backups \
     -e PGHOST=postgres -e PGUSER=galaxie -e PGPASSWORD=galaxie -e PGDATABASE=galaxie_drill \
     galaxie-sports-backup:dev restore.sh --verify latest
   ```
3. **Restauração real num alvo descartável**: crie um `galaxie_drill` vazio (simula o banco perdido) e rode
   `restore.sh --yes latest` com `PGDATABASE=galaxie_drill`. O script restaura em `galaxie_drill_restoring`, confere e
   troca pelo nome, guardando o anterior como `galaxie_drill_pre_restore_<data>`.
4. **Conferência**: compare as contagens (`core.competition`, `core.season`, `core.standing`, `raw.api_response`,
   `drizzle.__drizzle_migrations`) entre origem e restaurado; aplique as migrations pendentes
   (`runMigrations`/`pnpm db:migrate` com `DATABASE_URL` do banco restaurado).
5. **Prova de vida da API**: suba a API apontando para o banco restaurado e rode o smoke de carga
   ([tests/load](../../tests/load/README.md)) — respostas 200 do catálogo e do autoatendimento.
6. **Assets (S3)**: numa stack limpa (RustFS vazio, `s3-init` já rodou), restaure um prefixo do bucket remoto (ou do NAS)
   como em [Assets do S3](#assets-do-s3) (restaurar um prefixo) e confira pela API que o escudo próprio é servido. Use um
   time com escudo do acervo (`acervo`) e uma emissora com logo enviado no painel (`broadcasters`):
   ```bash
   ID=<id de um time com logo_source=acervo>
   URL=$(curl -s -H "x-galaxie-key: $API_KEY" "https://$API_DOMAIN/v1/teams/$ID" | jq -r .logo)
   curl -s -o /tmp/escudo -w '%{http_code} %{content_type} %{size_download}\n' "$URL"
   ```
   Tem de ser `200`, com `image/svg+xml` (ou `image/png`/`image/webp`) e tamanho maior que zero; sem a restauração do
   prefixo, o mesmo comando dá `404`. Para a integridade, o `sha256` do arquivo baixado começa com o hash que está no nome
   da chave. A página do time no site passa a mostrar o escudo próprio.
7. **Limpeza**: `DROP DATABASE galaxie_drill WITH (FORCE)` (e `_pre_restore_*`), `docker volume rm galaxie-dr-drill`, e o
   RustFS e o volume de assets descartáveis do passo 6.
8. **Registro**: acrescente uma linha na tabela abaixo (data, origem, tamanho, tempos, divergências, ações).

## Registro dos exercícios

| Data (UTC) | Ambiente | Dump | Tempos | Conferência | Resultado / ações |
|---|---|---|---|---|---|
| 2026-10-21 | Local (Docker Desktop, Postgres 17, banco de dev com 67 MB) | `pg_dump -Fc` 8,6 MiB + `.sha256` | dump ≤ 5 s · ensaio `--verify` 5 s · restauração real com troca de nome 5 s · migrations pendentes (0007) < 1 s | `core.competition` 1249 = 1249 · `core.season` 8781 = 8781 · `core.standing` 220 = 220 · `raw.api_response` 522 = 522 · migrations 7 = 7 (+1 aplicada depois) | **OK.** API do branch subiu sobre o banco restaurado; tenant criado pela API administrativa e smoke k6 de 30 s por cenário com 0% de erro (números no PR da issue #85). Ações: nenhuma bloqueante; repetir em staging com o dump real do volume `backups` e a cópia S3 quando a stack estiver no ar |

## Cenários de desastre e resposta

| Cenário | Resposta |
|---|---|
| Banco corrompido / `DROP` acidental | Pare API e ingestor → `restore.sh --yes latest` → confira → suba os serviços. Perda: desde o último dump |
| VPS perdida | Com a réplica no NAS em dia ([docs/16](../16-implantacao.md)), o banco perde só os segundos de atraso dela: o passo a passo de usá-la para subir a produção de novo fica no `replica-no-nas.md` (#1311). Sem a réplica: primeiro, o backup semanal do provedor da VPS (volta a VPS inteira de até uma semana antes). Sem ele: nova VPS → stack → copie o dump mais recente do NAS (com o `.sha256`) para o volume `backups` e rode `restore.sh --yes <dump>` (ou, com S3, `restore.sh --yes s3://...`; ele baixa e confere o `.sha256` e para sem ele, salvo `--no-checksum`) → DNS. Segredos vêm do secret store, não do disco perdido. Passo a passo (SSH, Docker, firewall, Traefik, stack): [bootstrap-vps.md](bootstrap-vps.md) |
| Valkey perdido | Sem restauração: cache e rate limit se reconstroem; contadores de uso do dia corrente voltam a partir do último consolidado em `api.usage_daily` (o flush usa `greatest`, nada regride) |
| Bucket de assets perdido | Primeiro, os prefixos com cópia ([Assets do S3](#assets-do-s3)): `broadcasters`, `platforms`, `acervo` e os demais da lista voltam do bucket remoto ou do NAS. O que ficou de fora se reconstitui: `assets:mirror` rebaixa a mídia da CDN (fora da cota), `assets:commons` as fotos da Commons e `assets:acervo` reimporta o pacote; `core.asset` guarda as URLs de origem |
| Vazamento de segredo | [SECURITY.md §Rotação de segredos](../../SECURITY.md#rotação-de-segredos) |
