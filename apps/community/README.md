# App da Comunidade (`@galaxie/community`)

A casa das Comunidades de cada cliente (#1029), hospedada pela Galaxie com a marca e o endereço dele. É um app só,
multi-cliente: o host do pedido diz qual é o cliente.

## Como o torcedor entra

1. Sem sessão, o app manda para a página de login do cliente (`login_url` do site), com `return_to`.
2. Depois do login, o servidor do cliente pede um token `gft_` por Perfil da Conta (`POST /v1/fans/tokens`) e troca os
   tokens por um código de uso único (`POST /v1/community-app/handoffs`, 60 s).
3. O cliente redireciona para `https://<site>/entrar?code=gch_…`. O app troca o código por uma sessão de 30 dias
   (cookie httpOnly do host) e tira o código da URL.
4. Com um Perfil, ele já fica escolhido; com mais de um, o app pergunta (`/perfil`). Perfil menor de 13 não entra.
5. Os widgets pedem o `gft_` do Perfil em `/api/fan/token` (mesma origem); o app renova pela sessão, sem voltar ao
   cliente a cada 15 minutos.

O site de cada cliente (subdomínio, marca, cores, login) é gravado pelo cliente em `PUT /v1/community-app/site`. O
domínio do próprio cliente é ligado pela Galaxie (`PUT /internal/admin/tenants/:id/community-app/custom-host`).

## Ambiente

| Variável | O que é |
|---|---|
| `GALAXIE_API_URL` | URL interna da API (ex.: `http://api:8080`) |
| `GALAXIE_PUBLIC_API_URL` | URL pública da API, para o navegador (ex.: `https://api.galaxiesports.com`). Os widgets falam direto com ela, com a chave publicável do cliente |
| `GALAXIE_APP_KEY` | Chave do app (`gs_app_…`, de `pnpm --filter @galaxie/api community-app:key`). Só o hash vai para a API, em `COMMUNITY_APP_KEY_HASHES` |

Na API: `COMMUNITY_APP_DOMAIN` (domínio base dos subdomínios, ex.: `comunidade.galaxiesports.com`),
`COMMUNITY_APP_KEY_HASHES` e `COMMUNITY_APP_IP_ALLOWLIST`.

## Desenvolvimento

```bash
pnpm --filter @galaxie/community dev     # http://<slug>.localhost:3100, com COMMUNITY_APP_DOMAIN=localhost na API
pnpm --filter @galaxie/community test
```

## Telas

- `/`: as Comunidades do cliente, as do torcedor primeiro.
- `/c/<id>`: Feed (widget `CommunityFeed`), Jogos (com a Sala do Jogo quando o módulo de chat está ligado), Membros
  (só adultos na lista; menores contam no total) e Shopping (widget do Builder, nas Comunidades de time, campeonato ou
  atleta, com o módulo `shopping`).
- `/sala/<id do jogo>`: a Sala do Jogo (widget `LiveChat`).
- `/eu`: Meu Perfil e, com a Gamificação, a estante de Conquistas e o Ranking.

O navegador lê a API com a chave publicável do cliente (a origem do app fica na lista dela) e o token do torcedor, que
o app renova em `/api/fan/token`. Sem a chave publicável gravada no site, o app só mostra a entrada.
