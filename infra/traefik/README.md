# Traefik da VPS

O Traefik é a borda de **todas** as stacks da VPS (`galaxie-sports` e as outras em `/docker`): TLS do Let's Encrypt por
HTTP-01, redirecionamento 80 → 443 e roteamento pelos labels dos contêineres (`exposedbydefault=false`, então só entra
quem tem `traefik.enable=true`). Roda em `network_mode: host`; nenhuma stack publica porta.

[`compose.yml`](compose.yml) é o arquivo da VPS (`/docker/traefik/docker-compose.yml`), lido em 29/10/2026, com o
**access log** e o **resolver DNS-01** a mais. O `.env` de lá tem `ACME_EMAIL` e, com o resolver, `CF_DNS_API_TOKEN`
([`env.example`](env.example)). Os certificados ficam no
volume `traefik_traefik-letsencrypt` (`acme.json`): não apague, senão todo domínio pede certificado de novo e o Let's
Encrypt limita a 5 por semana por conjunto de domínios.

## O que está aqui e o que está em outro lugar

| Peça | Onde |
|---|---|
| Configuração estática (entrypoints, ACME HTTP-01 e DNS-01, provider Docker, access log) | este `compose.yml`, na VPS em `/docker/traefik` |
| Opções de TLS (`sniStrict`) | [`dynamic.yml`](dynamic.yml), ao lado do compose na VPS |
| Acesso ao Docker | serviço `docker-proxy` deste `compose.yml` (abaixo) |
| Routers e serviços do Galaxie Sports | labels em [`infra/vps-telemetry/compose.yml`](../vps-telemetry/compose.yml) (`gsports-*`) |
| Compressão (gzip e br) e nova tentativa | middlewares `gsports-compress` e `gsports-retry`, por labels na stack do Galaxie Sports, ligados por `EDGE_MIDDLEWARES` no `.env` dela (abaixo) |
| Routers das outras stacks | nos composes delas, fora deste repositório (não mexer) |
| Firewall (`ufw`), SSH, Docker | [docs/runbooks/bootstrap-vps.md](../../docs/runbooks/bootstrap-vps.md) |

## IP do cliente (`X-Forwarded-For`)

Cada proxy acrescenta à **direita** do `X-Forwarded-For` o endereço que conectou nele; o que vem à esquerda foi
escrito pelo próprio cliente e pode ser inventado. A cadeia hoje:

1. **Traefik** (este `compose.yml`): sem `forwardedHeaders.trustedIPs` nos entrypoints, ele descarta o
   `X-Forwarded-For` que chega de fora e grava só o endereço que conectou nele.
2. **Demo (Next)**: grava o endereço do socket quando o header não veio. `clientAddress`
   (`apps/demo/src/lib/cache/request-guard.ts`) usa o endereço mais à direita que não é o próprio host nem um dos
   CIDRs de `DEMO_TRUSTED_PROXIES` (#2114). Ele alimenta o teto de organizações por IP do cadastro, o IP gravado no
   aceite dos termos, o teto do painel do responsável e a porta loopback da revalidação.

Se o domínio passar pelo proxy da Cloudflare (nuvem laranja), o endereço que o Traefik vê é o da borda da Cloudflare,
e todo mundo divide poucos IPs nos tetos. Para valer o IP real nesse caso, os dois passos vão juntos:
`--entrypoints.websecure.forwardedHeaders.trustedIPs=<faixas da Cloudflare>` aqui (reinicia a borda: precisa do OK do
Wagner) e as mesmas faixas em `DEMO_TRUSTED_PROXIES` no `.env` da stack. As faixas oficiais estão em
`https://www.cloudflare.com/ips-v4` e `ips-v6`. Só o `DEMO_TRUSTED_PROXIES`, sem o Traefik, não muda nada: o Traefik
continua apagando o que a Cloudflare escreveu.

## Access log (precisa do OK do Wagner: reinicia a borda de todas as stacks)

JSON na saída do contêiner (`docker compose logs traefik`), girado em 5 × 20 MB. Leva status, duração, router, serviço,
host e IP do cliente. **Não leva o caminho** (`RequestPath`): ele inclui a query, e a query ainda pode trazer a chave do
SSE (`?key=`, aceita até 27/12/2026) e o token curto (`?token=`). Também não leva headers. Depois de 27/12/2026, sem a
chave na query, dá para voltar o caminho (o token dura 5 minutos); a decisão fica para lá.

Uso:

```bash
cd /docker/traefik
docker compose logs --since 1h traefik | grep '"RouterName":"gsports' | jq -r '"\(.DownstreamStatus) \(.Duration/1e6|floor)ms \(.RouterName)"' | sort | uniq -c | sort -rn | head
docker compose logs --since 1h traefik | jq -r 'select(.DownstreamStatus >= 500) | "\(.time) \(.DownstreamStatus) \(.RouterName)"'
```

### Aplicar

O `up -d` recria o contêiner: a borda fica fora por alguns segundos para todas as stacks (os certificados ficam no
volume). Fora de horário de jogo ao vivo.

```bash
cd /docker/traefik
cp docker-compose.yml docker-compose.yml.bak-$(date +%Y%m%d)
# copiar do repositório infra/traefik/compose.yml para docker-compose.yml e infra/traefik/dynamic.yml para dynamic.yml
# (o .env fica como está; sem o dynamic.yml, o Docker cria uma pasta no lugar dele)
docker compose config -q && docker compose up -d
```

### Conferir

```bash
docker compose ps                                    # Up
docker compose logs --since 2m traefik | grep -c RouterName   # > 0 depois de uma requisição
docker compose logs --since 2m traefik | grep -ciE 'key=|token='   # 0
curl -sS -o /dev/null -w '%{http_code}\n' https://$API_DOMAIN/health    # 200, certificado válido
```

E as outras stacks respondendo como antes (os hosts delas).

### Voltar

```bash
cd /docker/traefik && cp docker-compose.yml.bak-<data> docker-compose.yml && docker compose up -d
```

## Resolver DNS-01 para o certificado curinga (App da Comunidade, #1780; precisa do OK do Wagner: reinicia a borda)

O App da Comunidade atende `<slug>.community.galaxiesports.com`: um certificado curinga (`*.community…`), que o HTTP-01
não emite. O resolver `letsencrypt-dns` faz o desafio DNS-01 na Cloudflare com um token de API e guarda os
certificados em `acme-dns.json`, no mesmo volume (o `acme.json` do HTTP-01 não muda). Nenhum router usa o resolver até a
stack do Galaxie Sports ter `COMMUNITY_CERT_RESOLVER=letsencrypt-dns` no `.env`; sem o token, o Traefik sobe igual.

1. Cloudflare › My Profile › API Tokens › Create Token › "Edit zone DNS": permissões **Zone › Zone › Read** e **Zone › DNS › Edit** (o lego precisa das duas), recurso só a
   zona `galaxiesports.com`. Guardar o token só no `/docker/traefik/.env` da VPS (`CF_DNS_API_TOKEN=`, chmod 600).
2. Aplicar como o access log acima (`cp` de backup, copiar este `compose.yml` e o `dynamic.yml`, `docker compose config -q && docker
   compose up -d`), fora de horário de jogo.
3. Conferir: `docker compose exec traefik env | grep -c CF_DNS_API_TOKEN` (1) e, depois do passo da stack
   ([docs/runbooks/app-da-comunidade.md](../../docs/runbooks/app-da-comunidade.md)), `docker compose logs --since 10m
   traefik | grep -i acme` sem erro e o certificado `*.community.galaxiesports.com` no navegador.
4. Voltar: o `docker-compose.yml.bak-*`, como acima. O `acme-dns.json` pode ficar (só o resolver o lê).

## Acesso ao Docker, `sniStrict` e contêiner restrito (#2241, #2268, #2276, #2304)

O Traefik não monta mais o socket do Docker: lê os contêineres pelo `docker-proxy`, que só responde `GET` em contêineres,
redes, eventos e versão, e só no `127.0.0.1:2375` da VPS. Roda com a raiz só de leitura, sem ganhar privilégio e com 512 MB
de limite. Outro processo do host, ou contêiner na rede do host, ainda alcança essa porta e lê o ambiente dos contêineres,
com as senhas: é menos que o socket, que dava o host inteiro, mas não é segredo protegido. O `dynamic.yml` liga o `sniStrict`: pedido sem domínio, ou com um domínio sem certificado, é recusado no TLS.

Antes de aplicar, todo domínio da VPS precisa ter o certificado dele, inclusive os das outras stacks: com `sniStrict`, o que
hoje abre com o certificado padrão para de abrir.

```bash
cd /docker/traefik
cp docker-compose.yml docker-compose.yml.bak-$(date +%Y%m%d)
# copiar infra/traefik/compose.yml para docker-compose.yml e infra/traefik/dynamic.yml para dynamic.yml
docker compose config -q && docker compose up -d
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:2375/containers/json              # 200
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:2375/images/json                  # 403
curl -s -o /dev/null -w '%{http_code}\n' -X POST http://127.0.0.1:2375/containers/x/stop    # 403
curl -sk --resolve nao-existe.example:443:127.0.0.1 https://nao-existe.example/; echo $?   # 35: o TLS é recusado
```

Depois, os domínios de todas as stacks, como em Conferir. Voltar: o `docker-compose.yml.bak-*`, como acima, com
`docker compose up -d --remove-orphans` para tirar o `docker-proxy`.

## Certificado por DNS-01 nos outros domínios (#2294)

Cada domínio do Galaxie Sports escolhe o resolver no `.env` da stack (`API_CERT_RESOLVER`, `DEMO_CERT_RESOLVER`,
`ASSETS_CERT_RESOLVER`, `SMARTTV_CERT_RESOLVER`); sem a variável, segue no HTTP-01. O DNS-01 só serve para zona que está na
Cloudflare e que o `CF_DNS_API_TOKEN` alcança. Troque um domínio por vez, recrie os serviços dele e espere o certificado
novo aparecer antes do próximo.

## Compressão (gzip e br)

Testada em 29/10/2026 com o Traefik v3.7.16 numa stack descartável no NAS: JSON sai com `Content-Encoding: br` (ou
`gzip` para quem só aceita gzip) e ~5% do tamanho; `text/event-stream` (o SSE) passa sem compressão; o label de
middlewares vazio deixa o router como está; o mesmo middleware declarado igual em vários contêineres não dá conflito.

O middleware `gsports-compress` é declarado por labels na `api`, no `site`, no `console`, no `s3` e na `maintenance` (igual nos
cinco: some só se os cinco caírem) e só comprime os tipos de texto da lista (`includedcontenttypes`). Fica fora: SSE,
imagens já comprimidas e qualquer resposta que já venha com `Content-Encoding` (a demo, o Next.js, já comprime parte; a API
manda as respostas do cache acima de 1 KB já comprimidas em `br` ou `gzip`, feitas uma vez por cálculo, #1832).
Os routers `gsports-*` usam `middlewares=${EDGE_MIDDLEWARES:-}`: vazio, nada muda. O `env.example` já vem com os
dois ligados (#2238), como na produção.

Ligar (precisa do OK do Wagner; não reinicia o Traefik):

```bash
cd /docker/galaxie-sports
cp .env .env.bak-compress
sed -i '/^EDGE_MIDDLEWARES=/d' .env && echo 'EDGE_MIDDLEWARES=gsports-compress,gsports-retry' >> .env   # uma linha só, com os dois
docker compose up -d --no-deps api site console maintenance && docker compose -f compose.dados.yml up -d --no-deps s3   # recria os cinco (site, console e API ficam ~30 s na página de manutenção)
curl -sS -o /dev/null -D - -H 'Accept-Encoding: br, gzip' "https://$API_DOMAIN/v1/sports" -H "x-galaxie-key: $KEY" | grep -i content-encoding   # br
curl -sS -N -m 5 -o /dev/null -D - -H 'Accept-Encoding: br, gzip' "https://$API_DOMAIN/v1/stream?token=$TOKEN" | grep -ci content-encoding   # 0
```

Voltar: `cp .env.bak-compress .env` (ou deixar `EDGE_MIDDLEWARES=` vazio) e os mesmos dois comandos.
O próximo deploy já usa o `.env` como estiver.

## Nova tentativa (`gsports-retry`)

Declarado do mesmo jeito (labels iguais nos cinco serviços, o CI confere): até 2 tentativas, a primeira depois de
100 ms, **só quando a conexão com o contêiner falha** (recusada ou caída antes de o pedido sair); com resposta,
qualquer status, não tenta de novo. Serve à troca sem página de manutenção do deploy: o contêiner antigo da API ou da
demo para de aceitar conexão no SIGTERM, antes de o Traefik tirá-lo do balanceamento, e a requisição vai para o novo.

Um POST que já chegou ao serviço não se repete: quando os cabeçalhos do pedido saem, o Traefik desliga a nova tentativa
(conferido no código da 3.8.0, #2281). Não ligue `retryNonIdempotentMethod` com `status` neste middleware: aí um POST poderia
duplicar.

Ligar junto com a compressão: `EDGE_MIDDLEWARES=gsports-compress,gsports-retry` (mesmo `up -d` acima).

## Tempos limite

No `compose.yml`, explícitos desde o #2295, com os mesmos valores que o Traefik já usava por padrão:

| Limite | Valor | O quê |
| --- | --- | --- |
| `readTimeout` | 60 s | receber o pedido inteiro, com o corpo (upload do brandbook da Cosmos, até 20 MB: pede uns 3 Mbit/s de subida). A API corta antes, em 30 s |
| `writeTimeout` | sem limite | responder: o SSE do ao vivo e do chat fica aberto por horas, e o assistente da Cosmos, por minutos |
| `idleTimeout` | 180 s | conexão parada entre um pedido e outro |

Não há `responseHeaderTimeout` no caminho até o serviço. As tarefas da Cosmos só respondem no fim da chamada ao modelo, e um
limite de 30 s as cortaria no meio.

## Cabeçalhos de segurança e limite de login

Ficam nos aplicativos, e não aqui. API, site, console, smart TV e App da Comunidade mandam HSTS, `nosniff` e a trava de
iframe (conferido de fora em 20/12/2026); a página hospedada dos widgets abre em iframe de propósito, e um cabeçalho posto pela
borda em tudo a quebraria. O login limita por IP no Better Auth (3 códigos e 10 tentativas por minuto,
`apps/demo/src/lib/auth/server.ts`), e cada código aceita 5 tentativas. Com o domínio atrás da Cloudflare, o IP
que conta é o dela até o `trustedIPs` entrar (acima, #2282): várias pessoas dividem o mesmo limite.
