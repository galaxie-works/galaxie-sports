# @galaxie/widgets

Widgets React da Galaxie Sports e o gerador do item de registry shadcn usado pelo **Galaxie Sports Builder**.
A operadora monta o widget com a identidade dela na demo e instala no app dela com `npx shadcn add <url>`.

| `kind`             | Componente        | No registry              | Props obrigatórias          | Rota da API (módulo)                                          |
| ------------------ | ----------------- | ------------------------ | --------------------------- | ------------------------------------------------------------- |
| `match_card`       | `MatchCard`       | `GalaxieMatchCard`       | `eventId`                   | `/v1/events/{id}`                                             |
| `live_list`        | `LiveList`        | `GalaxieLiveList`        | —                           | `/v1/events`, `/v1/events/live`                               |
| `standings`        | `StandingsTable`  | `GalaxieStandingsTable`  | `competitionId`             | `/v1/competitions/{id}/seasons/{s}/standings`                 |
| `where_to_watch`   | `WhereToWatch`    | `GalaxieWhereToWatch`    | `eventId`, `market`         | `/v1/events/{id}/where-to-watch` (`where_to_watch`)           |
| `ai_context`       | `AiContext`       | `GalaxieAiContext`       | `eventId`                   | `/v1/events/{id}/context` (`live_intelligence`)               |
| `match_stakes`     | `MatchStakes`     | `GalaxieMatchStakes`     | `eventId`                   | `/v1/events/{id}` (stakes, `fan_tags`, `cheer`)               |
| `head_to_head`     | `HeadToHead`      | `GalaxieHeadToHead`      | `eventId`                   | `/v1/events/{id}/h2h`                                         |
| `team_schedule`    | `TeamSchedule`    | `GalaxieTeamSchedule`    | `teamId`                    | `/v1/teams/{id}/events`                                       |
| `sidelined`        | `Sidelined`       | `GalaxieSidelined`       | `eventId` ou `teamId`       | `/v1/events/{id}/sidelined`, `/v1/teams/{id}/sidelined`       |
| `team_card`        | `TeamCard`        | `GalaxieTeamCard`        | `teamId`                    | `/v1/teams/{id}/overview`                                     |
| `team_squad`       | `TeamSquad`       | `GalaxieTeamSquad`       | `teamId`                    | `/v1/teams/{id}/squad`, `/v1/teams/{id}`                      |
| `match_prediction` | `MatchPrediction` | `GalaxieMatchPrediction` | `eventId`                   | `/v1/events/{id}/predictions`                                 |
| `match_odds`       | `MatchOdds`       | `GalaxieMatchOdds`       | `eventId`                   | `/v1/events/{id}/odds` (módulo `odds`)                        |
| `team_stats`       | `TeamStats`       | `GalaxieTeamStats`       | `teamId`                    | `/v1/teams/{id}/statistics`, `/v1/teams/{id}`                 |
| `transfer_market`  | `TransferMarket`  | `GalaxieTransferMarket`  | `teamId` ou `competitionId` | `/v1/teams/{id}/transfers`, `/v1/competitions/{id}/transfers` |
| `bracket`          | `Bracket`         | `GalaxieBracket`         | `competitionId`             | `/v1/competitions/{id}/seasons/{s}/bracket`                   |

Sem módulo indicado, a rota é do `core_data`. Uma chave publicável presa a um widget só alcança os módulos do
tipo dele (`WIDGET_KIND_MODULES` em `@galaxie/db`); o tenant sem o módulo vê o aviso de 403 no lugar do widget.

Os componentes só dependem de React (18 ou 19), não usam Tailwind nem Next e buscam os dados na API pública
(`/v1/...`) com a chave publicável. Têm estados de carregamento, erro (com o 403 de chave sem o módulo
explicado) e vazio, e o placar e os jogos do dia fazem polling leve (30 s com jogo ao vivo, pausado com a aba
escondida). O SSE `/v1/stream` não aceita a chave publicável (o `EventSource` não manda header).

## Instalação pelo registry (app da operadora)

```bash
npx shadcn@latest add https://<demo>/r/<widget>.json
```

O item instala dois arquivos em `components/galaxie/`:

- `galaxie-core.tsx`: núcleo comum (tema, textos, cliente da API, provider). É igual em todos os widgets: na
  segunda instalação o shadcn pula o arquivo por ser idêntico;
- `<nome-do-widget>.tsx`: o widget escolhido, com o tema salvo no Builder embutido (`GALAXIE_THEME`), exportando
  `Galaxie<Componente>`.

Também adiciona `NEXT_PUBLIC_GALAXIE_PUBLISHABLE_KEY` ao `.env.local` e as cores do tema como tokens
(`--gs-primary`…, ou seja, `bg-gs-primary` no Tailwind) no CSS global, para o resto da página acompanhar.

```tsx
import { GalaxieMatchCard } from '@/components/galaxie/placar-operadora-exemplo';

<GalaxieMatchCard />                                     // evento salvo no Builder, chave da env
<GalaxieMatchCard eventId={id} publishableKey="pk_..." /> // ou tudo por prop
<GalaxieMatchCard baseUrl="/api/galaxie" theme={{ primary: '#ff0055' }} />
```

Todas as versões aceitam `publishableKey`, `baseUrl` (ex.: um proxy no backend da operadora, docs/05 §1.3),
`locale` (`pt-BR`, `es`, `en`, `fr`; em `fr` os dados da API vêm em inglês até a API ter o francês), `market` (ISO2), `theme` (parcial, por cima do salvo) e `className`.
Com o proxy na mesma origem da página (`baseUrl` relativo, como `/api/galaxie`, ou a própria origem), a chave
pode ficar vazia: o widget chama sem o header `x-galaxie-publishable-key`. Base de outra origem sem chave mostra
o aviso de chave ausente, sem chamar a API.

Polling: 30 s com o jogo ao vivo, 1 min nos 30 min antes do início; jogo agendado mais longe acorda quando entra
nessa janela (no máximo a cada 6 h). Encerrado, adiado ou cancelado não atualiza mais.

## Embed HTML (qualquer site)

Para portais, WordPress e sites sem React: o script registra o elemento `<galaxie-widget>` e cada elemento
lê a configuração salva no Builder em `/e/<id>.json` (tema, idioma, mercado, entidade padrão e base da API).

```html
<script src="https://sports.galaxie.works/embed.js" async></script>
<galaxie-widget widget="<id do widget>" key="gs_pk_live_..."></galaxie-widget>
<!-- opcionais: event-id, competition-id, team-id, person-id (Ficha do jogador), locale, market -->
```

- O widget desenha num Shadow DOM: o CSS do tema do site não entra e o do widget não sai.
- As chamadas à API saem da página do portal, então a API confere a origem do site contra as origens
  permitidas da chave publicável. A chave copiada para outro domínio não funciona.
- Salvar o widget no Builder muda o visual em todos os sites (cache de 60 s na configuração).
- `scripts/build-embed.mjs` (no `build`) empacota `src/embed/entry.ts` com o React em `dist/embed.js` e
  exporta o mesmo texto em `@galaxie/widgets/embed-script` (`EMBED_SCRIPT`, `EMBED_VERSION`), que a rota
  `/embed.js` da demo serve. Cerca de 80 KB com gzip, quase tudo React.

## Uso como pacote (demo e Builder)

```tsx
import { DEFAULT_THEMES, GalaxieWidgetProvider, MatchCard, createPreviewFetch } from '@galaxie/widgets';

<GalaxieWidgetProvider
  baseUrl={apiUrl}
  publishableKey={key}
  theme={DEFAULT_THEMES.dark}
  locale="pt-BR"
  market="BR"
>
  <MatchCard eventId={id} />
</GalaxieWidgetProvider>;

// preview sem chave: dados de exemplo no lugar da API (ids em PREVIEW_IDS / WIDGET_CATALOG[kind].exampleProps)
<GalaxieWidgetProvider fetch={createPreviewFetch()} /* … */ />;
```

`WIDGET_CATALOG[kind]` traz nome e descrição em pt/es/en, props obrigatórias e opcionais e as props de exemplo.

## Exibição: TV, celular e site (#697, #699)

Os mesmos nomes valem em três lugares: atributo do `<galaxie-widget>`, prop `display` do `GalaxieWidgetProvider` e
a URL da página hospedada `/w/<id>`. Parâmetro inválido é ignorado e vale o salvo no Builder.

| Atributo / URL  | Prop `display` | Valores                          | Efeito                                                  |
| --------------- | -------------- | -------------------------------- | ------------------------------------------------------- |
| `display`       | `screen`       | `web` (padrão), `mobile`, `tv`   | Preset de tela; `tv` aumenta tudo 1,7× (leitura a 3 m). |
| `scale`         | `scale`        | 0.5 a 4                          | Ajuste fino do tamanho; vale mais que o do preset.      |
| `transparent`   | `transparent`  | presente, `true`, `false`        | Cartão sem fundo nem borda, sobre o fundo/vídeo do app. |
| `refresh`       | `refresh`      | `auto`, `off` ou segundos (≥ 10) | `off` para a atualização; número é o intervalo mínimo.  |
| `primary-color` | `primaryColor` | `#rrggbb`                        | Só a cor principal, por cima do tema.                   |
| `page-size`     | `pageSize`     | 1 a 50                           | Itens por página em jogos do dia, agenda e classificação; sem ele, só a TV pagina.   |

```html
<galaxie-widget widget="<id>" key="gs_pk_live_..." display="tv" transparent refresh="60"></galaxie-widget>
```

```tsx
<GalaxieWidgetProvider baseUrl={api} publishableKey={key} theme={theme} locale="pt-BR" display={{ screen: 'tv' }}>
```

A escala usa `zoom` na raiz `.gs-root` (vale para todas as medidas). O modo de tela se chama `display`, e não
`screen`, porque `<galaxie-screen screen="<id>">` usa esse nome para o id da Screen. A variável `--gs-scale` dos
widgets de TV (faixa de placares, contagem regressiva, grade) continua valendo como ajuste próprio deles e se
multiplica com o zoom: quem já usava `--gs-scale: 1.7` deve voltar a 1 ao passar para `display=tv`. A letra da faixa de
placares segue a largura (`cqw`) e pode crescer menos que 1,7× entre os limites de 16 e 44 px; confira na TV. `display=tv`
não liga o chat de TV: para ele, continue usando `mode="tv"` (#983).

## Ações para o app (#700)

O widget avisa quando a pessoa escolhe algo. Nomes fixos: `game_selected`, `channel_selected`, `video_selected`,
`loaded` e `error`. Cada mensagem é um objeto:

```json
{
  "source": "galaxie-sports",
  "version": 1,
  "type": "channel_selected",
  "widget": { "id": "<id do widget>", "kind": "where_to_watch" },
  "data": {
    "event_id": "…",
    "channel_id": "…",
    "channel_name": "SporTV",
    "operator_channel": { "id": "sportv-hd", "number": "39" },
    "url": null
  }
}
```

`operator_channel` é o canal na grade da operadora (lista de canais confirmada, #702), para o app ir direto ao canal no
guia dele; `channel_id` é o id da emissora na biblioteca e `channel_name`, o nome mostrado na linha. `game_selected` traz o
jogo, os times, o horário e o campeonato; `video_selected`, o id, o título e o link. `error` traz o status HTTP e um código
fixo: `missing_key`, `invalid_key`, `forbidden`, `not_found`, `rate_limited`, `server_error`, `network_error`,
`invalid_response` ou `error`. `loaded` só sai com o conteúdo na tela (não junto do aviso de erro).

A página hospedada (`/w/<id>`) manda ainda `resized`, com `data.height` em pixels CSS, a cada mudança de altura do widget (0 quando ele se esconde): o
app ajusta a WebView ou o iframe dentro de uma tela com rolagem. Não sai em `display=tv`, que ocupa a tela inteira.

- **React:** `onAction={(action) => …}` no `GalaxieWidgetProvider`.
- **Embed:** evento DOM `galaxie:action` no `<galaxie-widget>` (sobe até o documento), com a ação no `detail`.
- **Página hospedada `/w/<id>` em WebView ou iframe:** repassa no formato de `deliverWidgetAction`, que manda por `postMessage` ao pai,
  `window.GalaxieBridge.postMessage(json)` (Android, `@JavascriptInterface`),
  `window.webkit.messageHandlers.galaxie.postMessage(obj)` (iOS) e `window.ReactNativeWebView.postMessage(json)`.

No `message` do iframe, confira `event.origin` (a origem da página hospedada) além do `source`, que qualquer página pode
imitar.

`navigation="app"` (atributo) ou `navigation: 'app'` (prop) faz o widget só avisar: nenhum link abre, o vídeo não toca
dentro do widget, e jogos e canais sem link viram botões que dá para escolher. O padrão, `widget`, abre o link como hoje e
avisa também.

## Listas em páginas na TV (#697)

Com `display="tv"`, as listas longas viram páginas em vez de rolar: jogos do dia (6 por página), agenda do time (6) e
tabela de classificação (10 linhas). Embaixo aparecem "‹ 1/3 ›", que o controle alcança pelas setas e troca com o OK.
No site e no celular a lista continua inteira, a não ser com `page-size`. Para listas próprias, use `<TvPaged total={n}>{(start, end) => …}</TvPaged>`
e `sliceGroups` quando a lista tem grupos.

## Controle remoto (#698)

Com `display="tv"` o widget anda pelo controle remoto sem código do app:

- **Setas** levam o foco ao item mais próximo naquela direção (linha de baixo, botão ao lado). Dentro de campo de texto,
  esquerda e direita continuam mexendo no cursor.
- **OK/Enter** abre o item com foco, como um clique; com `navigation="app"`, só manda a ação (`game_selected` etc.).
- **Voltar** (Escape, `GoBack`, Tizen 10009, webOS 461) manda a ação `back`, com `data` vazio, para o app fechar o
  widget ou voltar de tela. O widget não fecha sozinho.
- O primeiro item recebe o foco quando aparece, e o item com foco ganha contorno de 4 px na cor principal e cresce 4%.

Com vários widgets na mesma tela, as teclas valem para o que tem o foco; se o item com foco some (a lista ao vivo
atualizou), a próxima seta volta para perto de onde ele estava. App com navegação própria (setas e foco dele) desliga com
`remote-control="off"` (atributo) ou `remoteControl={false}` (prop). No site e no celular nada muda: o widget não
pega foco nem trata as teclas. As funções `nextFocusIndex` e `isBackKey` são exportadas para o app reaproveitar a mesma
regra fora do widget.

## Tema

`WidgetTheme = { primary, background, surface, foreground, mutedForeground, border, radius, fontFamily, density, mode }`.
`themeToCssVars(theme)` gera as CSS variables `--gs-*` que o provider aplica na raiz `.gs-root` (o widget não
depende do CSS global). Presets em `DEFAULT_THEMES`: `dark`, `light`, `emerald` e `sunset` (rótulos em
`THEME_PRESET_LABELS`). Para trocar um detalhe sem mexer no tema, sobrescreva a variable no CSS da página
(`.gs-root { --gs-radius: 4px }`).

## Chave publicável

A chave publicável vai no header `x-galaxie-publishable-key` e só vale para GET em `/v1/*`. Uma chave presa a
um widget libera só os módulos daquele tipo: com o módulo fora do plano a API responde 403 e o widget mostra
"Esta chave não libera este conteúdo". Nunca use a chave secreta (`x-galaxie-key`) no navegador.

## Gerador do item de registry

```ts
import { buildRegistryItem } from '@galaxie/widgets/registry'; // sem React, para rotas de servidor

const item = buildRegistryItem({
  kind: 'match_card',
  name: 'Placar Operadora Exemplo',
  theme,
  apiBaseUrl: 'https://api.galaxiesports.com',
  locale: 'pt-BR', // opcionais
  market: 'BR',
  defaults: { eventId },
});
// Response.json(item) numa rota /r/<id>.json → npx shadcn add <url>
```

Pela linha de comando (depois do build): `node scripts/registry-item.mjs match_card "Placar" --event <id> --out item.json`.

**De onde vêm os fontes.** O registry entrega código-fonte, então o conteúdo dos arquivos sai dos próprios
fontes do pacote: `scripts/embed-sources.mjs` lê `src/core/model.ts` + `src/core/react.tsx` (que viram o
`galaxie-core.tsx`) e `src/widgets/*.tsx` (com os imports trocados por `./galaxie-core`) e grava
`src/registry/sources.generated.ts`. O script roda antes de `build`, `typecheck` e `test`, e o arquivo gerado
fica fora do git, então não há cópia manual para envelhecer. Regras que o script valida: `model.ts` não importa
nada; `react.tsx` só importa de `react` e `./model.js`; os widgets só importam de `react` e de `../core`.
