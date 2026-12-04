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

- `slug`: `demo`; `brand_name`: `Galaxie Sports`; `login_url`: `https://<host da demo>/community-handoff`.
  No desenvolvimento, `login_url` aceita http só em `localhost`/`*.localhost` (#1808), por exemplo
  `http://localhost:3000/community-handoff`.
- `publishable_key`: chave publicável de produção da demo, com a origem do app.

Perfil `13_17` entra e só lê e reage (regras do chat e das Comunidades); `under13` não entra.

## 4. Endereço e certificado

Todos os clientes ficam em `<slug>.community.galaxiesports.com`. Um registro DNS curinga
(`*.community.galaxiesports.com`) aponta para a VPS, e um certificado curinga cobre todos os subdomínios. O
Universal SSL da Cloudflare só cobre um nível (`*.galaxiesports.com`), então o curinga de dois níveis sai pelo
Traefik com desafio DNS (token da Cloudflare só com edição de DNS da zona) e o registro fica sem proxy (nuvem
cinza), ou pelo Advanced Certificate Manager da Cloudflare, se o proxy for necessário.
