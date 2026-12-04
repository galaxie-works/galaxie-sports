# App da Comunidade (#1029) e a demo como primeiro cliente (#1026)

O App da Comunidade (`apps/community`) é o app das Comunidades de cada cliente, com a marca dele, hospedado pela
Galaxie. Um só serviço atende todos os clientes: o host do pedido diz qual site mostrar, sempre
`<slug>.<COMMUNITY_APP_DOMAIN>` (em produção, `clube.community.galaxiesports.com`). Não há domínio do próprio cliente
(decisão do Wagner em 04/12/2026).

## 1. Chave do app (uma vez por ambiente)

```bash
pnpm --filter @galaxie/api community-app:key
```

Mostra a chave `gs_app_…` e o hash dela.

| Onde | Variável | Valor |
| --- | --- | --- |
| API | `COMMUNITY_APP_DOMAIN` | domínio base dos subdomínios (ex.: `community.galaxiesports.com`) |
| API | `COMMUNITY_APP_KEY_HASHES` | o hash (vários, separados por vírgula, para trocar a chave sem parar) |
| API | `COMMUNITY_APP_IP_ALLOWLIST` | opcional: IPs do serviço do app |
| App | `GALAXIE_API_URL` | URL interna da API (ex.: `http://api:8080`) |
| App | `GALAXIE_PUBLIC_API_URL` | URL pública da API (ex.: `https://api.galaxiesports.com`) |
| App | `GALAXIE_APP_KEY` | a chave `gs_app_…` |

Sem `COMMUNITY_APP_KEY_HASHES`, as rotas internas do app nem sobem na API.

## 2. Site de um cliente

Com a chave secreta do cliente (módulo `communities`):

1. Criar uma chave publicável de produção, sem widget, com a origem `https://<slug>.<COMMUNITY_APP_DOMAIN>` na lista.
2. `PUT /v1/community-app/site` com `slug`, `brand_name`, `primary_color`, `login_url`, `publishable_key` e, com o
   módulo `shopping`, `shop_widget_id` (widget "Shopping" do Builder).
3. No login dele, o servidor do cliente pede os tokens `gft_` da Conta (`POST /v1/fans/tokens`), troca por um código em
   `POST /v1/community-app/handoffs` e redireciona para a `url` devolvida.

Entrada direta ou com confirmação (#1807): o botão "Entrar" do app passa pelo `/login` do próprio app, que grava um
cookie curto (`gca_login`, 10 min) e manda para o `login_url` com a mesma marca no `return_to` (o cliente devolve o
`return_to` sem mexer). Na volta, o `/entrar` entra direto só se o cookie e a marca do `return_to` forem iguais.
Sem isso (entrada iniciada no site do cliente, como o item "Comunidades" do menu da demo, ou um link de entrada que
outra pessoa mandou), o app mostra "Entrar como X?" com os Perfis da Conta e só troca a Conta do navegador se a
pessoa confirmar; "Não sou eu" encerra essa sessão na API.

## 3. A demo como cliente (#1026)

A "página de login do cliente" da demo é `https://<demo>/community-handoff`. A rota exige a sessão da demo (sem ela,
passa pelo login e volta), pede o perfil de torcedor quando falta, emite o token com a chave da demo e redireciona ao
app. No menu do usuário da demo, "Comunidades" leva para lá.

No tenant da demo:

- `slug`: `clube` em produção (`clube.community.galaxiesports.com`, decisão do Wagner); no desenvolvimento, `demo`.
  `brand_name`: `Galaxie Sports`; `login_url`: `https://<host da demo>/community-handoff`.
  No desenvolvimento, `login_url` aceita http só em `localhost`/`*.localhost` (#1808), por exemplo
  `http://localhost:3000/community-handoff`.
- `publishable_key`: chave publicável de produção da demo, com a origem do app.

Perfil `13_17` entra e só lê e reage (regras do chat e das Comunidades); `under13` não entra.

## 4. Endereço e certificado

Todos os clientes ficam em `<slug>.community.galaxiesports.com` (decisão do Wagner em 04/12/2026: sem borda e sem cache
da Cloudflare por enquanto). Um registro DNS curinga (`*.community.galaxiesports.com`) aponta para a VPS **sem proxy**
(DNS only, nuvem cinza), e o TLS termina na origem, no Traefik, com um certificado curinga. O Universal SSL da
Cloudflare só cobre um nível (`*.galaxiesports.com`) e o HTTP-01 não emite curinga: o certificado sai pelo resolver
DNS-01 do Traefik (`letsencrypt-dns`, [infra/traefik/README.md](../../infra/traefik/README.md)), com um token da
Cloudflare que só edita o DNS da zona. Se um dia o proxy da Cloudflare for necessário (borda, cache), o curinga de dois
níveis precisa do Advanced Certificate Manager.

Na stack ([infra/vps-telemetry/compose.yml](../../infra/vps-telemetry/compose.yml), serviço `community`):

- O contêiner sobe em todo deploy (imagem `galaxie-sports-community`, tag `TAG_COMMUNITY`, gravada pelo deploy como as
  outras), mas fica **sem router** até `COMMUNITY_APP_ROUTER=true` no `.env`. Assim o deploy da imagem não depende da
  Cloudflare nem do Traefik.
- O router casa `HostRegexp(^[a-z0-9-]+\.<COMMUNITY_APP_DOMAIN>$)` e pede o certificado `COMMUNITY_APP_DOMAIN` +
  `*.COMMUNITY_APP_DOMAIN` ao resolver de `COMMUNITY_CERT_RESOLVER` (padrão `letsencrypt-dns`).
- A API recebe a chave do app pela rede interna (`/internal/community-app`, que o Traefik não roteia). Com
  `COMMUNITY_APP_IP_ALLOWLIST=172.30.50.0/24`, só a sub-rede da stack chega lá (o IP do contêiner muda a cada troca).
- O app confia no `X-Forwarded-Host` do Traefik (que reescreve o do cliente): o contêiner não publica porta.

## 5. Pôr no ar (produção, uma vez)

Ordem, quem faz e como conferir. Os passos 2 e 4 reiniciam ou recriam contêineres: fora de horário de jogo, com o OK do
Wagner para o Traefik (reinicia a borda de todas as stacks).

1. **Imagem no ar** (deploy normal, sem mexer na VPS): depois do merge, o próximo deploy pelo Actions sobe o
   `community` sem router e grava `TAG_COMMUNITY` no `.env`. Conferir: `docker compose ps community` healthy. Se o
   pull falhar com 403/`denied`, o pacote `galaxie-sports-community` do GHCR precisa estar ligado ao repositório
   (GitHub › Packages › galaxie-sports-community › Package settings › Manage Actions access), como os outros.
2. **Traefik com o resolver DNS-01**: criar o token da Cloudflare (Zone › Zone › Read e Zone › DNS › Edit, só a zona
   `galaxiesports.com`), gravar em `/docker/traefik/.env` (`CF_DNS_API_TOKEN=`) e aplicar o `infra/traefik/compose.yml`
   ([infra/traefik/README.md](../../infra/traefik/README.md) › Resolver DNS-01).
3. **DNS**: na Cloudflare, registro `A` `*.community` → IP da VPS (o mesmo de `api.`), **DNS only**. Conferir:
   `dig +short clube.community.galaxiesports.com` devolve o IP da VPS (não um IP da Cloudflare).
4. **Chave e variáveis da stack**: `pnpm --filter @galaxie/api community-app:key` (numa máquina com o repositório) e,
   no `.env` da stack (chmod 600):

   ```bash
   COMMUNITY_APP_DOMAIN=community.galaxiesports.com
   COMMUNITY_APP_KEY_HASHES=<hash da saída>
   COMMUNITY_APP_KEY=gs_app_<chave da saída>
   COMMUNITY_APP_IP_ALLOWLIST=172.30.50.0/24
   COMMUNITY_APP_ROUTER=true
   COMMUNITY_CERT_RESOLVER=letsencrypt-dns
   ```

   Aplicar: `docker compose up -d --no-deps api community` (a API relê o domínio e o hash; o `community`, a chave e o
   router). A chave não vai para o repositório nem para a memória do projeto.
5. **Certificado**: `docker compose -f /docker/traefik/docker-compose.yml logs --since 10m traefik | grep -i acme` sem
   erro, e `curl -sSI https://clube.community.galaxiesports.com/robots.txt` com `200` e certificado válido (emissão
   em até ~2 min na primeira vez).
6. **Site do cliente da demo** (seção 3, com o `slug` `clube`): `PUT /v1/community-app/site` com a chave secreta da
   demo e uma chave publicável de produção com a origem `https://clube.community.galaxiesports.com`.
7. **Conferir de ponta a ponta**: na demo, menu do usuário › "Comunidades" leva a `clube.community…` já logado; um
   slug que não existe (`https://naoexiste.community.galaxiesports.com`) mostra a página de site não encontrado.

**Voltar**: `COMMUNITY_APP_ROUTER=false` e `docker compose up -d --no-deps community` tira o app do ar (o resto não
muda); `COMMUNITY_APP_KEY_HASHES=` vazio e `docker compose up -d --no-deps api` desliga as rotas internas na API. O
registro DNS e o resolver do Traefik podem ficar.
