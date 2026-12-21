# Carrossel com painel lateral: uma Screen para vários jogos (#2538)

O fluxo das Screens ([docs/17](../../docs/17-screens.md) §1): a plataforma tem um carrossel "O que passou", cada card
guarda o `event_id` do jogo, e o clique abre um painel lateral com **um snippet só**, a Screen, com o `event_id` daquele
jogo. O carrossel, o painel e o cruzamento com a grade são da plataforma; a Galaxie entrega o conteúdo do painel.

O `index.html` é a página inteira, sem build. O teste de ponta a ponta faz o mesmo caminho com o portal de teste
(`tests/e2e/fixtures/portal-screen.html` e `tests/e2e/tests/ui/widget.spec.ts`).

## Usar

1. No Builder, crie a Screen a partir do modelo **De jogo** e publique. Copie o id do snippet `<galaxie-screen screen="…">`.
2. No painel do cliente, crie uma chave publicável **de site**: de teste (`gs_pk_test_…`, com
   `http://localhost:<porta>`) para rodar na sua máquina, de produção (`gs_pk_live_…`) com o domínio da página.
3. Troque `SCREEN_ID`, a chave e a lista `JOGOS` no `index.html`.
4. Sirva a pasta: `npx serve examples/screens-carousel` (ou o servidor que já tiver) e abra no navegador.

## Achar o `event_id` dos jogos

Pela API, **no seu servidor** (com a chave secreta, que nunca vai para a página):

```http
GET /v1/events?sport=football&from=2026-12-14&to=2026-12-21&status=finished&market=BR
x-galaxie-key: <chave secreta>
```

Cada item traz `id` (o `event_id`), os times e o placar. Guarde o `id` junto do card do jogo na sua grade.

## O que a Screen avisa à página

Eventos que sobem até o `document`:

| Evento | Quando | `detail` |
|---|---|---|
| `galaxie:screen-ready` | a Screen desenhou o jogo | `screen`, `version`, `eventId` |
| `galaxie:screen-tab` | o torcedor abriu uma aba | `tab` e o jogo |
| `galaxie:screen-error` | jogo ausente ou inexistente, ou Screen não publicada | `reason` (`event_not_found`, `competition_not_found`, `team_not_found`, `screen_unavailable`) |
| `galaxie:screen-navigate` | numa Screen de campeonato ou de time, o torcedor abriu um jogo ou voltou à lista | `openEventId` (`null` na volta) |

Sem `event-id`, a Screen já avisa `event_not_found` ao carregar: ponha o `event-id` no primeiro clique, como o exemplo.

Trocar o `event-id` no mesmo elemento atualiza a Screen sem recarregar a página. Uma abertura conta uma visualização
da Screen, seja qual for o número de blocos e de abas.
