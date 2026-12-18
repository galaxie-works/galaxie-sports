# 17 · Screens

**Estado:** proposta aprovada, em desenvolvimento ([épico #2541](https://github.com/galaxie-works/galaxie-sports/issues/2541)). As decisões do dono do produto estão em §9.

## 1. O que é

Um **widget** mostra uma coisa: o placar, os lances, a formação. Uma **Screen** é uma tela montada com vários widgets: a operadora arrasta os blocos no Builder, organiza em colunas e abas, publica e usa a mesma Screen em todos os jogos.

Exemplo que guia o desenho:

1. A plataforma da operadora tem um carrossel "O que passou". Cada card é um jogo e guarda o `event_id` dele, já cruzado com a programação da operadora.
2. O card mostra placar e gols com autores. Isso o widget `match_card` já faz, com a opção `showGoals` ligada e o atributo `event-id`.
3. O torcedor clica no card e a plataforma abre um painel lateral. Dentro dele há um snippet só: a Screen, com o `event_id` daquele jogo.
4. A Screen mostra os times lado a lado com o placar e, abaixo, as abas **Minuto a minuto**, **Estatísticas** e **Formação**.

O painel lateral, o carrossel e o cruzamento com a programação são da plataforma da operadora. A Galaxie entrega o conteúdo do painel.

## 2. O que já existe e o que falta

| Peça | Hoje | Falta |
|---|---|---|
| Widgets de jogo | 49 tipos em `@galaxie/widgets`, com opções de conteúdo por tipo | Nada: a Screen usa os mesmos componentes |
| Jogo na hora do embed | `event-id` no `<galaxie-widget>` troca o jogo salvo | O mesmo atributo valendo para todos os blocos da Screen |
| Configuração pública | `/e/<id>.json`, sem segredo, cache de 60 s | Rota equivalente para a Screen publicada |
| Tema da marca | `ops.widget_theme`, aplicado a vários widgets | A Screen seguir o tema uma vez, para todos os blocos |
| Requisições iguais | `sharedGet` junta os pedidos iguais **em voo** | Reaproveitar a resposta ao trocar de aba |
| Publicação | Salvar o widget já muda o que está no ar; `version` é só um contador | Rascunho, publicação e volta a uma versão anterior |
| Campeonato e times do jogo | O evento traz `competition.id` e os participantes | A Screen repassar esses ids aos blocos |
| Temporada do jogo | O evento **não** traz a temporada; a tabela usa `season=current` | Campo aditivo no evento. Sem ele, a tabela de um jogo de temporada passada sairia com a temporada atual |

## 3. Modelo de dados

Duas tabelas novas em `ops`. A migration só expande.

**`ops.screen`**: a Screen e o rascunho.

| Coluna | Papel |
|---|---|
| `id` (UUID v7) | O `screen_id` do snippet. Não muda quando a Screen é editada ou publicada |
| `tenant_id` | Dono. Apagar o tenant apaga as Screens |
| `name` | Nome no Builder |
| `draft` (jsonb) | O documento em edição (§4) |
| `draft_revision` | Sobe a cada gravação. Gravar com revisão antiga é recusado, para duas pessoas não se sobrescreverem |
| `published_version` | A versão no ar; nulo enquanto nunca foi publicada |
| `created_by`, `created_at`, `updated_at`, `archived_at` | Como em `ops.widget` |

**`ops.screen_version`**: o que já foi publicado. Chave `(screen_id, version)`, com `document`, `published_by` e `published_at`. A linha nunca é alterada. Voltar a uma versão antiga publica uma cópia dela com número novo, então o histórico fica linear.

Não entra como mais um `kind` de `ops.widget`: widget tem um tipo, uma entidade e opções planas, e a chave presa a widget, o registry e a contagem de uso dependem disso.

## 4. O documento da Screen

```jsonc
{
  "schema": 1,
  "context": "event",
  "sport": "football",
  "locale": "pt-BR",
  "market": "BR",
  "brandThemeId": "…",
  "theme": { },
  "blocks": [
    { "id": "b1", "type": "widget", "kind": "match_card", "options": { "showGoals": true } },
    {
      "id": "b2",
      "type": "tabs",
      "tabs": [
        { "id": "t1", "label": { "pt-BR": "Minuto a minuto" }, "blocks": [{ "id": "b3", "type": "widget", "kind": "match_timeline" }] },
        { "id": "t2", "label": { "pt-BR": "Estatísticas" }, "blocks": [{ "id": "b4", "type": "widget", "kind": "match_stats" }] },
        { "id": "t3", "label": { "pt-BR": "Formação" }, "blocks": [{ "id": "b5", "type": "widget", "kind": "lineups" }] }
      ]
    }
  ]
}
```

**Tipos de bloco**

- `widget`: um tipo do catálogo com as opções dele. A configuração fica na própria Screen. "Trazer um widget salvo" copia as opções.
- `widget_ref`: aponta para um widget salvo. Só para `shop_the_game` e `channel_guide`, em que a API lê lojas e canais pelo id do widget e esses dados não podem sair no JSON público.
- `columns`: duas ou três colunas, que viram uma só em largura pequena. A quebra usa a largura do contêiner, não a da janela: o painel lateral é estreito mesmo num monitor grande.
- `tabs`: abas com blocos dentro.

**Limites:** 30 widgets, 8 abas por grupo, sem abas dentro de abas, colunas dentro de aba permitidas, 64 KB por documento. Um único `parseScreen` em `@galaxie/widgets` confere o documento no salvamento, na publicação e no embed. Bloco de tipo desconhecido é ignorado na leitura, para um `embed.js` antigo em cache não derrubar a página.

## 5. De onde cada bloco tira os dados

O snippet manda só o `event_id`. A Screen lê `/v1/events/{id}` uma vez e monta o contexto:

| O bloco precisa de | Recebe |
|---|---|
| Jogo | O `event_id` do snippet |
| Campeonato | `event.competition.id`, na temporada do jogo |
| Time | Mandante ou visitante, escolhido no bloco |
| Outra entidade | Um id fixo escolhido no Builder |

Assim, "Tabela" mostra o campeonato daquele jogo e "Elenco do mandante" mostra o time certo, sem a operadora mandar mais nada.

Os contextos são `event`, `competition` e `team` (#2545). Um contexto `none` (por exemplo, uma tela de "Jogos do dia") cabe no mesmo formato e fica para depois.

### 5.1 Screen de campeonato e de time (#2545)

- **Screen de campeonato:** o snippet manda `competition-id`. A Screen lê `/v1/competitions/{id}` uma vez, e os blocos de campeonato (Jogos do campeonato, tabela, chaveamento) recebem esse id. Bloco que exige um jogo não é montado.
- **Screen de time:** o snippet manda `team-id`. Os blocos de time recebem o time (vínculo `{ "from": "team" }`).
- **O jogo abre dentro da Screen** (decisão do dono, 16/12/2026). O documento leva `eventScreenId`, que aponta para uma Screen de jogo publicada da mesma marca (a publicação confere isso). Na Screen de campeonato ou de time, tocar num jogo de Jogos do campeonato abre essa Screen de jogo no lugar, com "Voltar". A lista fica montada e escondida, então a volta cai na mesma rodada e aba, e nada dela atualiza enquanto o jogo está aberto.
- **Rodada atual primeiro, tabela em aba** (decisão do dono, 16/12/2026). Jogos do campeonato abre na rodada da data corrente; o modelo pronto de campeonato (#2537) põe a tabela numa aba.
- Sem `eventScreenId`, os jogos não abrem (ou seguem o link do widget, se a marca configurou um).
- Quem abre o jogo: Jogos do campeonato (Screen de campeonato) e Agenda do time (Screen de time).
- A Screen de jogo aberta por dentro **não conta outra visualização**: é a mesma Screen aberta pelo torcedor (regra de 15/12, uma por Screen aberta). Se o dono preferir contar cada jogo aberto, é uma troca de um parâmetro (`countView`).
- Abrir um jogo não entra no histórico do navegador: o voltar do navegador sai da página. A página que quiser isso ouve `galaxie:screen-navigate` e cuida do histórico.
- `eventScreenId` é conferido ao publicar e de novo ao servir `/s/<id>.json`: Screen de jogo de outra marca, arquivada ou fora do ar sai do documento, e os jogos param de abrir (a Screen continua no ar).
- **Deploy:** o `embed.js` antigo em cache não conhece os contextos novos e mostra "indisponível" para Screens de campeonato ou de time. Purgar o `/embed.js` na Cloudflare logo depois do deploy.

**Como a operadora chega ao `event_id`:** `GET /v1/events` com data, time ou campeonato devolve o id, que não muda. O cruzamento com a programação continua do lado dela: não pedimos a grade de programação (docs/05 §4.1.3).

## 6. O snippet

```html
<script src="https://<plataforma>/embed.js" async></script>

<galaxie-screen screen="SCREEN_ID" event-id="EVENT_ID" key="gs_pk_live_…"></galaxie-screen>
```

- O mesmo `embed.js` registra os dois elementos; quem usa `<galaxie-widget>` não muda nada.
- `locale`, `market`, `fan-token` e `guardian-request` valem como no widget.
- Trocar `event-id` no elemento atualiza a Screen sem recarregar a página: a plataforma pode manter um painel só e trocar o jogo a cada clique.
- Screen de campeonato: `<galaxie-screen screen="SCREEN_ID" competition-id="COMPETITION_ID" …>`; Screen de time: `team-id="TEAM_ID"`.
- Eventos para a página, que sobem até o documento: `galaxie:screen-ready`, `galaxie:screen-tab` (aba aberta), `galaxie:screen-error` (com o motivo) e `galaxie:screen-navigate` (jogo aberto dentro da Screen de campeonato ou de time, em `openEventId`; `null` ao voltar). O detalhe leva `eventId` e, quando houver, `competitionId` ou `teamId`. A aba trocada dentro do jogo aberto leva também `openEventId`. Motivos de `galaxie:screen-error`: `screen_unavailable`, `event_not_found`, `competition_not_found` e `team_not_found` (este também quando falta o atributo do tipo da Screen).
- Jogo ausente ou inexistente mostra **um** aviso na Screen, não um por bloco.

**Configuração:** `GET /s/<id>.json` devolve só a versão publicada, no molde de `/e/<id>.json`: pública, sem segredo, cache de 60 s. Screen sem publicação ou arquivada responde 404. A base da API passa pela mesma conferência (`trustedApiBase`) do widget.

**Contrato:** tudo é aditivo. `/v1` ganha a temporada no evento. Um `GET /v1/screens/{id}` para apps nativos e TV fica para quando esses clientes renderizarem Screens.

## 7. Desempenho, uso e segurança

- Um Shadow DOM, um provedor e um tema para a Screen inteira.
- Todas as abas montam ao abrir a Screen, para saber quais têm dado (aba vazia some). As fechadas consultam a API uma vez e não se atualizam sozinhas; a atualização automática vale só para a aba aberta e volta ao abrir outra aba. Pedidos iguais entre blocos saem uma vez só.
- **Visualização:** a Screen aberta para um jogo conta uma visualização (`screen:1` no sinal de `/v1/widgets/views`, no `core_data`). Os widgets dentro dela não contam; trocar de jogo conta outra.
- Abas seguem o padrão de acessibilidade: setas, Home e End, foco visível e rótulos.
- Erro num bloco fica no bloco; o resto da Screen continua.
- **Módulos:** a Screen não dá acesso novo. Cada rota confere o plano como hoje. O Builder avisa ao colocar um bloco de módulo que o plano não tem.
- **Chave:** vale a chave publicável da marca, presa às origens. Chave presa a uma Screen (#2539, coluna `screen_id` de `ops.publishable_key`) alcança só a união dos módulos dos widgets da versão publicada, os blocos e os widgets salvos que ela usa; a Screen de jogo ligada (`eventScreenId`), que abre com a mesma chave, também conta. Publicar uma versão nova muda os módulos na hora, sem trocar a chave. Arquivar a Screen revoga as chaves presas a ela, e a chave não fica presa a um widget e a uma Screen ao mesmo tempo. Cria-se em Chaves, escolhendo a Screen no campo Widget. Chave presa a um **widget** não abre uma Screen.
- **Arquivar:** arquivar um widget usado por `widget_ref` avisa quais Screens o usam.

## 8. No Builder

O Builder ganha a área **Screens** ao lado de **Widgets**, com três partes: catálogo de blocos à esquerda, tela ao centro e opções do bloco selecionado à direita.

- Arrastar do catálogo para a tela, entre colunas e para dentro de uma aba, com `@dnd-kit`, que a demo já usa. Tudo também funciona pelo teclado.
- As opções de cada bloco reaproveitam o `WidgetOptionsEditor`.
- Prévia com os cenários do torcedor (#2557): dados de exemplo (com o estado do jogo: antes, ao vivo ou encerrado) ou reais (busca de um jogo, campeonato ou time), tamanho (desktop, tablet, celular), idioma e plano ("sem o módulo X" tira os widgets dele, e a aba vazia some). O jogo da lista abre dentro da prévia, como no portal. A prévia não conta visualização.
- Checagem antes de publicar, sem impedir: lista os blocos que ficam vazios em algum cenário (widget de outro esporte, módulo fora do plano, lance a lance e estatísticas antes do jogo).
- Modelos prontos (#2537, revisto com o dono em 15/12/2026): ao criar a Screen, **Começar de** vem em **Modelo pronto** (ou **Tela vazia**), um por tipo:
  - **Campeonato** (o principal): abas Rodada (Jogos do campeonato, aberto na rodada da data corrente), Tabela, Artilharia e Mata-mata. Cria junto a Screen de jogo do modelo, já publicada e ligada em "Ao tocar num jogo".
  - **Jogo**: placar no topo e abas Minuto a minuto (lance a lance e chat), Estatísticas, Escalações e Pré-jogo (contagem, confronto direto, desfalques e onde assistir). A aba sem dado some, então a mesma tela serve antes, durante e depois do jogo.
  - **Time**: cartão do time no topo e abas Agenda (os jogos abrem a Screen de jogo, se houver uma ligada), Elenco e Estatísticas.
  - Os rótulos das abas vêm dos textos do widget (`screen.tabs`), nos quatro idiomas. Os modelos só usam vínculos automáticos, sem id fixo nem widget salvo, então valem para qualquer campeonato, jogo ou time.
- Bloco de widget que depende de um módulo de engajamento que a marca não contratou (Chat ao vivo, Comunidades, Gamificação, Shopping) ganha o aviso **Fora do plano** no editor. O modelo pronto já sai sem esses widgets (e sem a aba que ficaria vazia). No portal, o chat sem a sala da marca conta como bloco sem dado: a aba some quando é o único bloco dela.

## 9. Decisões do dono do produto (15/12/2026)

| # | Pergunta | Decisão |
|---|---|---|
| 1 | Salvar já muda o que está no ar, ou existe rascunho e publicação? | Rascunho, botão Publicar e volta a versões anteriores (§3) |
| 2 | Quantas visualizações uma Screen conta na faixa de capacidade? | Uma por abertura, seja qual for o número de blocos ou de abas abertas |
| 3 | Layout em blocos (colunas e abas) ou posição livre? | Blocos, colunas e abas |
| 4 | O que fazer com a aba que não tem dado naquele jogo? | Esconder a aba. Se todas ficarem vazias, o grupo de abas some |

Premissa, se não houver decisão contrária: Screens fazem parte do Builder em todos os planos, e quem limita o conteúdo são os módulos.

## 10. Etapas

1. **Base:** tabelas, documento e validação, temporada no evento.
2. **No ar:** componente da Screen, `<galaxie-screen>` e `/s/<id>.json`, contagem de uso.
3. **Builder:** lista, editor de arrastar e soltar, prévia com jogo real, publicação e versões, modelos prontos.
4. **Entrega:** guia do snippet, exemplo do carrossel com painel lateral na demo, E2E.
5. **Depois:** instalação por registry, apps nativos e TV, outros contextos.

## 11. Riscos

| Risco | Como tratar |
|---|---|
| Muitos blocos visíveis geram muitas chamadas por abertura | Abas fechadas sem atualização automática, juntar pedidos iguais e medir as chamadas por abertura no teste do modelo "Jogo encerrado" |
| `embed.js` cresce para todos, inclusive quem só usa widget | Medir no PR; se pesar, carregar a parte de Screens só quando houver `<galaxie-screen>` na página |
| Esporte do jogo diferente do da Screen | Bloco que não vale para o esporte não é montado (`WIDGET_CATALOG[kind].sports`) |
| Mudança de formato do documento | Campo `schema`, com conversão na leitura |
